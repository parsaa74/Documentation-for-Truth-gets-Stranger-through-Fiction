#!/usr/bin/env python3
"""
FFmpeg HUD compositor for Galopprennbahn Bremen gameplay clips.

Modes:
  preview: Composites static HUD PNGs onto storyboard frames + builds 3x2 contact sheet.
  video:   Conforms source video to 1920x1080 @ 25fps, overlays HUD PNG sequence,
           preserves 48kHz stereo audio, writes H.264 MP4 and optional DNxHR HQ .mov.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

CLIPS = [
    ("clip01_bus_rennplatz", "01 · BSAG LINIE 25 · RENNPLATZ"),
    ("clip02_bird_watching", "02 · ORNITHOLOGY OPTICS · GRAUREIHER"),
    ("clip03_useful_plants", "03 · BOTANICAL SCANNER · SPITZWEGERICH"),
    ("clip04_ea_sports_golf", "04 · SHOTLINK 2027 · INFIELD GC HOLE 04"),
    ("clip05_npc_dialogue", "05 · NPC DIALOGUE · MAREN (GALOPPGARTEN)"),
]


def run_cmd(cmd: list[str]) -> None:
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Command failed ({res.returncode}): {' '.join(cmd)}\n{res.stderr}")


def find_storyboard_file(storyboard_dir: Path, clip_id: str) -> Path | None:
    for ext in (".png", ".jpg", ".jpeg", ".webp"):
        cand = storyboard_dir / f"{clip_id}{ext}"
        if cand.is_file():
            return cand
    return None


def has_audio_stream(video_path: Path) -> bool:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "a",
        "-show_entries",
        "stream=index",
        "-of",
        "json",
        str(video_path),
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if res.returncode != 0:
        return False
    data = json.loads(res.stdout or "{}")
    return bool(data.get("streams"))


def run_preview(storyboard_dir: Path, hud_dir: Path, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    comp_paths: list[tuple[Path, str]] = []

    for clip_id, label in CLIPS:
        bg_path = find_storyboard_file(storyboard_dir, clip_id)
        if bg_path is None:
            print(f"[warn] Missing storyboard image for {clip_id} in {storyboard_dir}; skipping", file=sys.stderr)
            continue
        hud_path = hud_dir / f"hud_{clip_id}.png"
        if not hud_path.is_file():
            print(f"[warn] Missing HUD PNG {hud_path}; skipping", file=sys.stderr)
            continue

        comp_path = out_dir / f"comp_{clip_id}.jpg"
        filter_complex = (
            "[0:v]scale=1920:1080:force_original_aspect_ratio=increase,"
            "crop=1920:1080,setsar=1,format=rgba[bg];"
            "[1:v]scale=1920:1080,format=rgba[hud];"
            "[bg][hud]overlay=0:0:format=auto,format=yuvj420p[out]"
        )
        run_cmd(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(bg_path),
                "-i",
                str(hud_path),
                "-filter_complex",
                filter_complex,
                "-map",
                "[out]",
                "-frames:v",
                "1",
                "-q:v",
                "2",
                str(comp_path),
            ]
        )
        comp_paths.append((comp_path, label))
        print(f"Composited {comp_path}")

    if not comp_paths:
        raise RuntimeError(f"No storyboard/HUD pairs found to composite in {storyboard_dir} & {hud_dir}")

    # Build labeled contact sheet: 2x2 for <=4 frames, 3x2 for 5+ frames
    sheet_path = out_dir / "storyboard_hud_sheet.jpg"
    inputs: list[str] = []
    filter_parts: list[str] = []

    for idx, (comp_path, label) in enumerate(comp_paths):
        inputs.extend(["-i", str(comp_path)])
        safe_lbl = label.replace(":", "\\:").replace("'", "\\'")
        filter_parts.append(
            f"[{idx}:v]scale=960:540,"
            f"drawbox=x=0:y=0:w=960:h=34:color=0x14191FD8:t=fill,"
            f"drawtext=text='{safe_lbl}':x=16:y=10:fontsize=15:fontcolor=0xF6F3EB"
            f"[t{idx}]"
        )

    cols = 2 if len(comp_paths) <= 4 else 3
    total_cells = cols * 2
    for pad_idx in range(len(comp_paths), total_cells):
        filter_parts.append(
            "color=c=0x14191F:s=960x540:d=1,"
            "drawbox=x=28:y=28:w=904:h=484:color=0xF6F3EB38:t=1,"
            "drawtext=text='GALOPPRENNBAHN BREMEN':x=64:y=190:fontsize=32:fontcolor=0xF6F3EB,"
            "drawtext=text='2027 PRESTIGE WEBGPU HUD SYSTEM':x=64:y=240:fontsize=18:fontcolor=0xE8B84B,"
            "drawtext=text='1920x1080 ALPHA · DOP10 BREMEN · SHOTLINK':x=64:y=282:fontsize=15:fontcolor=0xF6F3EBBF"
            f"[t{pad_idx}]"
        )

    if cols == 2:
        layout = "0_0|w0_0|0_h0|w0_h0"
    else:
        layout = "0_0|w0_0|w0+w1_0|0_h0|w0_h0|w0+w1_h0"

    stack_inputs = "".join(f"[t{i}]" for i in range(total_cells))
    filter_parts.append(
        f"{stack_inputs}xstack=inputs={total_cells}:layout={layout},format=yuvj420p[sheet]"
    )

    run_cmd(
        [
            "ffmpeg",
            "-y",
            *inputs,
            "-filter_complex",
            ";".join(filter_parts),
            "-map",
            "[sheet]",
            "-frames:v",
            "1",
            "-q:v",
            "2",
            str(sheet_path),
        ]
    )
    print(f"Built contact sheet {sheet_path}")


def run_video(
    video_path: Path,
    hud_seq: str,
    fps: int,
    out_mp4: Path,
    dnxhr_mov: Path | None,
) -> None:
    if not video_path.is_file():
        raise FileNotFoundError(f"Source video not found: {video_path}")
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    if dnxhr_mov is not None:
        dnxhr_mov.parent.mkdir(parents=True, exist_ok=True)

    audio_present = has_audio_stream(video_path)
    base_vf = (
        f"[0:v]fps={fps},scale=1920:1080:force_original_aspect_ratio=increase,"
        "crop=1920:1080,setsar=1,format=rgba[vbase];"
        "[1:v]scale=1920:1080,format=rgba[vhud];"
        "[vbase][vhud]overlay=0:0:shortest=1[vcomp]"
    )

    mp4_cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(video_path),
        "-framerate",
        str(fps),
        "-i",
        hud_seq,
        "-filter_complex",
        f"{base_vf};[vcomp]format=yuv420p[vout]",
        "-map",
        "[vout]",
    ]
    if audio_present:
        mp4_cmd.extend(
            ["-map", "0:a:0", "-af", "aresample=48000", "-ar", "48000", "-ac", "2", "-c:a", "aac", "-b:a", "256k"]
        )
    mp4_cmd.extend(
        [
            "-c:v",
            "libx264",
            "-crf",
            "16",
            "-preset",
            "slow",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(out_mp4),
        ]
    )
    run_cmd(mp4_cmd)
    print(f"Wrote MP4 {out_mp4}")

    if dnxhr_mov is not None:
        mov_cmd = [
            "ffmpeg",
            "-y",
            "-i",
            str(video_path),
            "-framerate",
            str(fps),
            "-i",
            hud_seq,
            "-filter_complex",
            f"{base_vf};[vcomp]format=yuv422p[vout]",
            "-map",
            "[vout]",
        ]
        if audio_present:
            mov_cmd.extend(
                ["-map", "0:a:0", "-af", "aresample=48000", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le"]
            )
        mov_cmd.extend(
            [
                "-c:v",
                "dnxhd",
                "-profile:v",
                "dnxhr_hq",
                "-pix_fmt",
                "yuv422p",
                str(dnxhr_mov),
            ]
        )
        run_cmd(mov_cmd)
        print(f"Wrote DNxHR HQ MOV {dnxhr_mov}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Composite 2027 HUD overlays onto Galopprennbahn Bremen clips.")
    parser.add_argument("--mode", required=True, choices=["preview", "video"])
    parser.add_argument("--storyboard-dir", type=Path)
    parser.add_argument("--hud-dir", type=Path)
    parser.add_argument("--out-dir", type=Path)
    parser.add_argument("--video", type=Path)
    parser.add_argument("--hud-seq", type=str)
    parser.add_argument("--fps", type=int, default=25)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--dnxhr", type=Path, default=None)
    args = parser.parse_args()

    if args.mode == "preview":
        if not (args.storyboard_dir and args.hud_dir and args.out_dir):
            parser.error("--mode preview requires --storyboard-dir, --hud-dir, and --out-dir")
        run_preview(args.storyboard_dir, args.hud_dir, args.out_dir)
    else:
        if not (args.video and args.hud_seq and args.out):
            parser.error("--mode video requires --video, --hud-seq, and --out")
        run_video(args.video, args.hud_seq, args.fps, args.out, args.dnxhr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
