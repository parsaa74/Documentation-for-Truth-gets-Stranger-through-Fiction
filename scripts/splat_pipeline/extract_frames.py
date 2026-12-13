#!/usr/bin/env python3
"""Extract sharp, blur-filtered keyframes from Galopprennbahn Lumix/Sony video clips for 3DGS.

Usage:
  python3 scripts/splat_pipeline/extract_frames.py /path/to/clips/*.MOV \
      --out scripts/splat_pipeline/work/images --fps 1.5 --max-frames 260
"""
from __future__ import annotations

import argparse
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image


def laplacian_sharpness(img_path: Path) -> float:
    """Fast pure-numpy Laplacian variance sharpness metric (higher = sharper)."""
    im = Image.open(img_path).convert("L")
    im.thumbnail((640, 640))
    arr = np.asarray(im, dtype=np.float32)
    lap = (
        arr[1:-1, :-2] + arr[1:-1, 2:] + arr[:-2, 1:-1] + arr[2:, 1:-1] - 4.0 * arr[1:-1, 1:-1]
    )
    return float(lap.var())


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract sharp 3DGS frames from on-site footage.")
    parser.add_argument("inputs", nargs="+", type=Path, help="Video files (.MOV/.MP4) or folders of photos")
    parser.add_argument("--out", type=Path, default=Path("scripts/splat_pipeline/work/images"))
    parser.add_argument("--fps", type=float, default=1.5, help="Initial extraction fps from videos")
    parser.add_argument("--max-width", type=int, default=1920, help="Resize long edge for fast COLMAP/3DGS")
    parser.add_argument("--max-frames", type=int, default=260, help="Keep top N sharpest frames")
    args = parser.parse_args()

    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found on PATH. Install ffmpeg first.")

    args.out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="gs_frames_") as tmp:
        tmp_dir = Path(tmp)
        idx = 0
        for src in args.inputs:
            if src.is_dir():
                for p in sorted(src.glob("*")):
                    if p.suffix.lower() in {".jpg", ".jpeg", ".png"}:
                        shutil.copy2(p, tmp_dir / f"src_{idx:05d}{p.suffix.lower()}")
                        idx += 1
            elif src.is_file():
                prefix = tmp_dir / f"vid_{idx:03d}_%05d.jpg"
                cmd = [
                    "ffmpeg",
                    "-hide_banner",
                    "-loglevel",
                    "warning",
                    "-i",
                    str(src),
                    "-vf",
                    f"fps={args.fps},scale='min({args.max_width},iw)':-2",
                    "-q:v",
                    "2",
                    str(prefix),
                ]
                subprocess.run(cmd, check=True)
                idx += 1

        candidates = sorted(tmp_dir.glob("*.jp*g")) + sorted(tmp_dir.glob("*.png"))
        if not candidates:
            raise SystemExit("No frames extracted.")

        print(f"Scoring sharpness on {len(candidates)} candidate frames...")
        scored = [(laplacian_sharpness(p), p) for p in candidates]
        # Keep top sharpest frames while preserving temporal coverage
        if len(scored) > args.max_frames:
            # Drop the blurriest 25% first, then uniformly subsample to max_frames
            threshold = sorted(s for s, _ in scored)[int(len(scored) * 0.25)]
            sharp = [p for s, p in scored if s >= threshold]
            step = max(1, len(sharp) / args.max_frames)
            selected = [sharp[int(i * step)] for i in range(min(args.max_frames, len(sharp)))]
        else:
            selected = [p for _, p in scored]

        for n, p in enumerate(selected):
            dst = args.out / f"frame_{n:04d}.jpg"
            shutil.copy2(p, dst)

        print(f"Wrote {len(selected)} sharp frames to {args.out}")


if __name__ == "__main__":
    main()
