#!/usr/bin/env python3
"""Generate 16:9 2K stylized storyboard keyframes via Gemini Nano Banana 3."""

from __future__ import annotations

import argparse
import base64
import concurrent.futures
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from clip_specs import (  # noqa: E402
    API_BASE,
    CLIPS,
    DEFAULT_STORYBOARD_DIR,
    INTERACTIONS_ENDPOINT,
    PROTAGONIST_DESC,
    STYLE_BIBLE,
    ApiRequestError,
    guess_mime_type,
    http_download_bytes,
    http_json,
    interactions_headers,
    iter_model_output_items,
    load_gemini_api_key,
    select_clips,
)

PRIMARY_MODEL = "gemini-nano-banana-3"
FALLBACK_MODEL = "gemini-nano-banana-2.1"
FALLBACK_STATUSES = {404, 429, 500, 502, 503, 504}


def build_input_parts(clip: dict[str, Any]) -> list[dict[str, Any]]:
    """Load reference images as base64 parts followed by the combined keyframe prompt."""
    parts: list[dict[str, Any]] = []
    for ref_str in clip["refs"]:
        ref_path = Path(ref_str)
        if not ref_path.is_file():
            raise FileNotFoundError(f"Missing reference image: {ref_path}")
        raw = ref_path.read_bytes()
        parts.append(
            {
                "type": "image",
                "data": base64.b64encode(raw).decode("ascii"),
                "mime_type": guess_mime_type(ref_path, "image/jpeg"),
            }
        )

    prompt = f"{STYLE_BIBLE}\n\n{PROTAGONIST_DESC}\n\n{clip['keyframe_prompt']}"
    parts.append({"type": "text", "text": prompt})
    return parts


def request_keyframe(
    clip: dict[str, Any], api_key: str, timeout: int = 240
) -> tuple[bytes, str, str]:
    """Call Nano Banana 3 (with fallback & image_size retry) and return (bytes, mime, model)."""
    input_parts = build_input_parts(clip)
    headers = interactions_headers(api_key)

    models = [PRIMARY_MODEL, FALLBACK_MODEL]
    last_err: Exception | None = None

    for idx, model in enumerate(models):
        for include_size in (True, False):
            response_format: dict[str, str] = {
                "type": "image",
                "aspect_ratio": "16:9",
            }
            if include_size:
                response_format["image_size"] = "2K"

            payload = {
                "model": model,
                "input": input_parts,
                "response_format": response_format,
            }
            try:
                resp = http_json(
                    INTERACTIONS_ENDPOINT,
                    api_key=api_key,
                    method="POST",
                    payload=payload,
                    extra_headers=headers,
                    timeout=timeout,
                )
                raw_bytes, mime = extract_image_from_response(resp, api_key)
                return raw_bytes, mime, model
            except ApiRequestError as exc:
                last_err = exc
                err_lower = str(exc).lower()
                if include_size and exc.status == 400 and (
                    "image_size" in err_lower or "response_format" in err_lower
                ):
                    print(
                        f"[{clip['id']}] {model} rejected image_size; retrying without image_size.",
                        flush=True,
                    )
                    continue
                if idx == 0 and (
                    exc.status in FALLBACK_STATUSES
                    or (exc.status is not None and exc.status >= 500)
                ):
                    print(
                        f"[{clip['id']}] {model} returned status {exc.status}; "
                        f"falling back to {FALLBACK_MODEL}.",
                        flush=True,
                    )
                    break
                raise

    raise RuntimeError(f"[{clip['id']}] Keyframe generation failed: {last_err}")


def extract_image_from_response(
    resp: dict[str, Any], api_key: str
) -> tuple[bytes, str]:
    """Extract first image bytes and mime_type from model_output steps."""
    for item in iter_model_output_items(resp):
        if item.get("type") != "image":
            continue
        mime = str(item.get("mime_type") or "image/png")
        if item.get("data"):
            return base64.b64decode(item["data"]), mime
        if item.get("uri"):
            uri = str(item["uri"])
            if uri.startswith("files/"):
                uri = f"{API_BASE}/{uri}:download?alt=media"
            elif re.search(r"/files/[^/?:]+$", uri) and "alt=media" not in uri:
                uri = f"{uri}:download?alt=media"
            return http_download_bytes(uri, api_key=api_key, timeout=180), mime

    raise RuntimeError(f"No image output found in Interactions response keys: {list(resp.keys())}")


def probe_image_size(path: Path) -> tuple[int, int] | None:
    """Return (width, height) using ffprobe, or None if unavailable."""
    try:
        out = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height",
                "-of",
                "csv=p=0:s=x",
                str(path),
            ],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        w_str, h_str = out.split("x", 1)
        return int(w_str), int(h_str)
    except Exception:
        return None


def save_as_1080p_png(raw_bytes: bytes, mime: str, out_path: Path) -> None:
    """Save raw PNG if already 1920x1080, otherwise normalize to 1920x1080 PNG via ffmpeg."""
    ext = ".png" if "png" in mime.lower() else ".jpg"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        dir=out_path.parent, prefix=f".{out_path.stem}_", suffix=ext, delete=False
    ) as tmp:
        tmp.write(raw_bytes)
        tmp_path = Path(tmp.name)

    try:
        dims = probe_image_size(tmp_path)
        if "png" in mime.lower() and dims == (1920, 1080):
            tmp_path.replace(out_path)
            return

        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-i",
                str(tmp_path),
                "-vf",
                "scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080",
                "-frames:v",
                "1",
                str(out_path),
            ],
            check=True,
        )
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def _escape_drawtext(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace(":", "\\:")
        .replace("'", "\\'")
        .replace("%", "\\%")
    )


def build_contact_sheet(out_dir: Path) -> Path:
    """Build a crisp 3x2 labeled contact sheet (<out_dir>/storyboard_raw_sheet.jpg)."""
    sheet_path = out_dir / "storyboard_raw_sheet.jpg"
    tile_w, tile_h = 640, 360

    cmd: list[str] = ["ffmpeg", "-y", "-v", "error"]
    filter_parts: list[str] = []
    input_idx = 0

    for idx, clip in enumerate(CLIPS):
        img_path = out_dir / f"{clip['id']}.png"
        label = _escape_drawtext(clip["id"])
        if img_path.is_file():
            cmd.extend(["-i", str(img_path)])
            filter_parts.append(
                f"[{input_idx}:v]"
                f"scale={tile_w}:{tile_h}:force_original_aspect_ratio=decrease,"
                f"pad={tile_w}:{tile_h}:(ow-iw)/2:(oh-ih)/2:color=#14171c,"
                f"drawtext=text='{label}':x=12:y=12:fontsize=18:fontcolor=white:"
                f"box=1:boxcolor=black@0.68:boxborderw=6[v{idx}]"
            )
            input_idx += 1
        else:
            missing_lbl = _escape_drawtext(f"{clip['id']} (missing)")
            filter_parts.append(
                f"color=c=#181c22:s={tile_w}x{tile_h}:d=1,"
                f"drawtext=text='{missing_lbl}':x=(w-text_w)/2:y=(h-text_h)/2:"
                f"fontsize=18:fontcolor=#9aa4b2[v{idx}]"
            )

    slate_lbl = _escape_drawtext("Galopprennbahn Bremen · Storyboard 16:9")
    filter_parts.append(
        f"color=c=#11151b:s={tile_w}x{tile_h}:d=1,"
        f"drawtext=text='{slate_lbl}':x=(w-text_w)/2:y=(h-text_h)/2:"
        f"fontsize=18:fontcolor=#d6dde6[v5]"
    )

    layout = (
        f"0_0|{tile_w}_0|{tile_w * 2}_0|"
        f"0_{tile_h}|{tile_w}_{tile_h}|{tile_w * 2}_{tile_h}"
    )
    filter_parts.append(f"[v0][v1][v2][v3][v4][v5]xstack=inputs=6:layout={layout}[out]")

    cmd.extend(
        [
            "-filter_complex",
            ";".join(filter_parts),
            "-map",
            "[out]",
            "-frames:v",
            "1",
            "-q:v",
            "2",
            str(sheet_path),
        ]
    )
    subprocess.run(cmd, check=True)
    return sheet_path


def process_clip(
    clip: dict[str, Any], out_dir: Path, api_key: str, force: bool
) -> str:
    """Generate and save a single clip keyframe if needed."""
    out_path = out_dir / f"{clip['id']}.png"
    if out_path.is_file() and not force:
        return f"skipped (exists: {out_path})"

    raw_bytes, mime, model_used = request_keyframe(clip, api_key)
    save_as_1080p_png(raw_bytes, mime, out_path)
    return f"generated via {model_used} -> {out_path}"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate 16:9 2K storyboard keyframes with Gemini Nano Banana 3."
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path(DEFAULT_STORYBOARD_DIR),
        help="Output directory for <clip_id>.png and storyboard_raw_sheet.jpg.",
    )
    parser.add_argument(
        "--clips",
        default="all",
        help="Comma-separated clip IDs or 'all' (default: all).",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=3,
        help="Max concurrent requests (default: 3).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Regenerate even if <out_dir>/<clip_id>.png already exists.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    clips = select_clips(args.clips)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    api_key = load_gemini_api_key()

    workers = max(1, min(args.concurrency, len(clips)))
    errors: list[str] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        future_map = {
            pool.submit(process_clip, clip, args.out_dir, api_key, args.force): clip["id"]
            for clip in clips
        }
        for future in concurrent.futures.as_completed(future_map):
            cid = future_map[future]
            try:
                status = future.result()
                print(f"[{cid}] {status}", flush=True)
            except Exception as exc:
                errors.append(f"[{cid}] {exc}")
                print(f"[{cid}] ERROR: {exc}", file=sys.stderr, flush=True)

    sheet_path = build_contact_sheet(args.out_dir)
    print(f"[sheet] {sheet_path}", flush=True)
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
