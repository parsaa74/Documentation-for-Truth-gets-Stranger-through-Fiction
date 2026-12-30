#!/usr/bin/env python3
"""
One-command local finalizer for externally generated image-to-video clips
(e.g., Google AI Studio / Flow, Kling, Hailuo, Runway, Luma) using our
2027 WebGPU transparent HUD renderer + real Bremen field audio + Resolve exporter.

Place your raw downloaded MP4/MOV clips into a folder named:
  clip01_bus_rennplatz.mp4  (or clip01*.mp4)
  clip02_bird_watching.mp4  (or clip02*.mp4)
  clip03_useful_plants.mp4  (or clip03*.mp4)
  clip04_ea_sports_golf.mp4 (or clip04*.mp4)
  clip05_npc_dialogue.mp4   (or clip05*.mp4)

Then run:
  python3 scripts/clips/finalize_external_clips.py \
    --raw-dir ~/Downloads/galopp_raw \
    --out-dir ~/Videos/galopp_2027_final \
    --dnxhr --assemble-reel
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
FOLEY_DIR = REPO_ROOT / "assets" / "audio" / "foley"
VOICES_DE_DIR = REPO_ROOT / "assets" / "audio" / "voices" / "de"
RENDER_HUD = REPO_ROOT / "scripts" / "clips" / "render_hud.mjs"
COMPOSITE = REPO_ROOT / "scripts" / "clips" / "composite_clips.py"

CLIPS = [
    "clip01_bus_rennplatz",
    "clip02_bird_watching",
    "clip03_useful_plants",
    "clip04_ea_sports_golf",
    "clip05_npc_dialogue",
]


def ffprobe_duration(video_path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(video_path),
        ],
        text=True,
    ).strip()
    return max(1.0, float(out))


def find_raw_clip(raw_dir: Path, clip_id: str) -> Path | None:
    short = clip_id.split("_")[0]  # clip01..clip05
    for ext in ("mp4", "mov", "webm", "mkv"):
        exact = raw_dir / f"{clip_id}.{ext}"
        if exact.exists():
            return exact
    for pat in (f"{clip_id}*", f"{short}*"):
        matches = sorted(
            p for p in raw_dir.glob(pat)
            if p.is_file() and p.suffix.lower() in {".mp4", ".mov", ".webm", ".mkv"}
        )
        if matches:
            return matches[0]
    return None


def make_golf_impact_wav(out_wav: Path, duration: float, impact_t: float = 1.2) -> None:
    sr = 48000
    n = int(round(duration * sr))
    impact_idx = int(round(impact_t * sr))
    samples = bytearray()
    for i in range(n):
        t = (i - impact_idx) / sr
        v = 0.0
        if -0.18 <= t < 0.0:
            env = math.exp(-((t + 0.04) ** 2) / 0.004)
            v += 0.18 * env * math.sin(2 * math.pi * (240 + 420 * (t + 0.18)) * t)
        elif 0.0 <= t < 0.45:
            click = math.exp(-t / 0.012) * math.sin(2 * math.pi * 1850 * t)
            body = math.exp(-t / 0.045) * math.sin(2 * math.pi * 310 * t)
            air = math.exp(-t / 0.22) * math.sin(2 * math.pi * 115 * t)
            v += 0.55 * click + 0.45 * body + 0.22 * air
        s = max(-32767, min(32767, int(v * 32767)))
        samples += struct.pack("<hh", s, s)
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(bytes(samples))


def mix_bremen_audio(clip_id: str, duration: float, out_wav: Path, tmp_dir: Path) -> None:
    wind = FOLEY_DIR / "meadow_wind.ogg"
    birds = FOLEY_DIR / "bremen_birds.ogg"
    bus = FOLEY_DIR / "bus_airbrake.ogg"
    traffic = FOLEY_DIR / "bremen_traffic.ogg"
    pond = FOLEY_DIR / "pond_water.ogg"
    maren = VOICES_DE_DIR / "maren_intro_1_day.ogg"

    layers: list[tuple[Path, float, float]] = []  # (path, gain, delay_ms)
    if clip_id == "clip01_bus_rennplatz":
        layers = [(bus, 0.72, 200), (traffic, 0.42, 0), (wind, 0.32, 0)]
    elif clip_id == "clip02_bird_watching":
        layers = [(pond, 0.58, 0), (birds, 0.65, 350), (wind, 0.30, 0)]
    elif clip_id == "clip03_useful_plants":
        layers = [(wind, 0.48, 0), (birds, 0.40, 400)]
    elif clip_id == "clip04_ea_sports_golf":
        impact = tmp_dir / "golf_impact.wav"
        make_golf_impact_wav(impact, duration, impact_t=min(1.2, duration * 0.25))
        layers = [(impact, 0.90, 0), (wind, 0.45, 0), (birds, 0.25, 0)]
    else:
        layers = [(wind, 0.30, 0), (birds, 0.22, 0)]
        if maren.exists():
            layers.append((maren, 0.88, 300))

    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    fparts = []
    labels = []
    idx = 0
    for p, gain, delay_ms in layers:
        if not p.exists():
            continue
        cmd += ["-stream_loop", "-1", "-i", str(p)]
        lbl = f"[a{idx}]"
        chain = f"[{idx}:a]atrim=0:{duration:.3f},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume={gain:.3f}"
        if delay_ms > 0:
            chain += f",adelay={int(delay_ms)}|{int(delay_ms)}"
        fparts.append(chain + lbl)
        labels.append(lbl)
        idx += 1

    if not labels:
        subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-f", "lavfi", "-i", f"anullsrc=r=48000:cl=stereo:d={duration:.3f}",
                "-c:a", "pcm_s16le", str(out_wav),
            ],
            check=True,
        )
        return

    fc = ";".join(fparts) + f";{''.join(labels)}amix=inputs={len(labels)}:duration=first:normalize=0,atrim=0:{duration:.3f},afade=t=in:st=0:d=0.25,afade=t=out:st={max(0.1, duration-0.35):.3f}:d=0.35[aout]"
    subprocess.run(
        cmd + ["-filter_complex", fc, "-map", "[aout]", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(out_wav)],
        check=True,
    )


def main() -> int:
    ap = argparse.ArgumentParser(description="Composite 25fps 2027 HUD + Bremen audio onto external AI video clips.")
    ap.add_argument("--raw-dir", required=True, type=Path, help="Folder containing downloaded clip01..clip05 MP4/MOVs")
    ap.add_argument("--out-dir", required=True, type=Path, help="Destination folder for final MP4s & Resolve MOVs")
    ap.add_argument("--fps", type=int, default=25)
    ap.add_argument("--keep-audio", action="store_true", help="Keep original video audio instead of mixing Bremen foley")
    ap.add_argument("--dnxhr", action="store_true", help="Also export DaVinci Resolve DNxHR HQ .mov files")
    ap.add_argument("--assemble-reel", action="store_true", help="Stitch finished clips into a crossfaded showreel MP4")
    args = ap.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    finished: list[tuple[Path, float]] = []

    with tempfile.TemporaryDirectory(prefix="galopp_ext_") as td:
        tmp = Path(td)
        for cid in CLIPS:
            src = find_raw_clip(args.raw_dir, cid)
            if not src:
                print(f"[skip] No clip found for {cid} in {args.raw_dir}")
                continue

            dur = ffprobe_duration(src)
            print(f"\n=== Processing {cid} ({src.name}, {dur:.2f}s) ===")

            # 1. Render matching-duration 25fps transparent HUD sequence
            hud_dir = tmp / f"hud_{cid}"
            subprocess.run(
                [
                    "node", str(RENDER_HUD),
                    "--mode", "sequence",
                    "--clip", cid,
                    "--fps", str(args.fps),
                    "--duration", f"{dur:.3f}",
                    "--out", str(hud_dir),
                ],
                check=True,
            )

            # 2. Prepare audio-muxed source if mixing Bremen foley
            vid_for_comp = src
            if not args.keep_audio:
                wav_path = tmp / f"{cid}_mix.wav"
                mix_bremen_audio(cid, dur, wav_path, tmp)
                muxed = tmp / f"{cid}_muxed.mp4"
                subprocess.run(
                    [
                        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                        "-i", str(src), "-i", str(wav_path),
                        "-map", "0:v:0", "-map", "1:a:0",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest",
                        str(muxed),
                    ],
                    check=True,
                )
                vid_for_comp = muxed

            # 3. Composite transparent HUD & optionally export DNxHR HQ Resolve MOV
            final_mp4 = args.out_dir / f"{cid}_final.mp4"
            comp_cmd = [
                sys.executable, str(COMPOSITE),
                "--mode", "video",
                "--video", str(vid_for_comp),
                "--hud-seq", str(hud_dir / "frame_%04d.png"),
                "--fps", str(args.fps),
                "--out", str(final_mp4),
            ]
            if args.dnxhr:
                comp_cmd += ["--dnxhr", str(args.out_dir / f"{cid}_resolve.mov")]
            subprocess.run(comp_cmd, check=True)
            finished.append((final_mp4, dur))

        if args.assemble_reel and len(finished) >= 2:
            fade = 0.4
            cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
            for p, _ in finished:
                cmd += ["-i", str(p)]
            v_parts, a_parts = [], []
            cur_v, cur_a = "[0:v]", "[0:a]"
            offset = finished[0][1] - fade
            for i in range(1, len(finished)):
                nv = f"[v{i}]" if i < len(finished) - 1 else "[vout]"
                na = f"[a{i}]" if i < len(finished) - 1 else "[aout]"
                v_parts.append(f"{cur_v}[{i}:v]xfade=transition=fade:duration={fade}:offset={max(0.1, offset):.3f}{nv}")
                a_parts.append(f"{cur_a}[{i}:a]acrossfade=d={fade}:c1=tri:c2=tri{na}")
                cur_v, cur_a = nv, na
                offset += finished[i][1] - fade
            reel_path = args.out_dir / "galopprennbahn_2027_gameplay_reel.mp4"
            subprocess.run(
                cmd + [
                    "-filter_complex", ";".join(v_parts + a_parts),
                    "-map", "[vout]", "-map", "[aout]",
                    "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p", "-r", str(args.fps),
                    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                    "-movflags", "+faststart",
                    str(reel_path),
                ],
                check=True,
            )
            print(f"\n[reel] Saved {reel_path}")

    print(f"\nDone! Finalized {len(finished)} clip(s) into {args.out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
