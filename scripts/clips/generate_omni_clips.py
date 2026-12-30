#!/usr/bin/env python3
"""Generate 1080p 10s video+audio clips via Gemini Omni 1.2 Flash from storyboard frames."""

from __future__ import annotations

import argparse
import base64
import concurrent.futures
import json
import re
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from clip_specs import (  # noqa: E402
    API_BASE,
    DEFAULT_OMNI_OUT_DIR,
    DEFAULT_STORYBOARD_DIR,
    FILES_UPLOAD_ENDPOINT,
    INTERACTIONS_ENDPOINT,
    ApiRequestError,
    guess_mime_type,
    http_download_bytes,
    http_json,
    interactions_headers,
    iter_model_output_items,
    load_gemini_api_key,
    redact_secrets,
    select_clips,
)

OMNI_MODEL = "gemini-omni-1.2-flash"
INTERACTION_TIMEOUT_SEC = 900
FILE_POLL_TIMEOUT_SEC = 120
FILE_POLL_INTERVAL_SEC = 2.0

MANIFEST_LOCK = threading.Lock()


def upload_file_multipart(path: Path, api_key: str) -> dict[str, Any]:
    """Upload a local image via Gemini Files API multipart/related protocol."""
    if not path.is_file():
        raise FileNotFoundError(f"Missing input file for upload: {path}")

    mime_type = guess_mime_type(path, "image/png")
    raw_bytes = path.read_bytes()
    boundary = f"----GeminiMultipart{uuid.uuid4().hex}"
    meta_bytes = json.dumps({"file": {"display_name": path.name}}).encode("utf-8")

    body = (
        f"--{boundary}\r\n"
        "Content-Type: application/json; charset=UTF-8\r\n\r\n"
    ).encode("utf-8") + meta_bytes + (
        f"\r\n--{boundary}\r\n"
        f"Content-Type: {mime_type}\r\n\r\n"
    ).encode("utf-8") + raw_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

    headers = {
        "x-goog-api-key": api_key,
        "X-Goog-Upload-Protocol": "multipart",
        "Content-Type": f"multipart/related; boundary={boundary}",
    }
    req = urllib.request.Request(
        FILES_UPLOAD_ENDPOINT, data=body, headers=headers, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            return payload.get("file", payload)
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="replace")[:1000]
        except Exception:
            pass
        msg = redact_secrets(
            f"HTTP {exc.code} uploading {path.name}: {err_body}", api_key
        )
        raise ApiRequestError(exc.code, msg) from None
    except urllib.error.URLError as exc:
        msg = redact_secrets(
            f"Network error uploading {path.name}: {exc.reason}", api_key
        )
        raise ApiRequestError(None, msg) from None


def poll_file_active(
    file_name: str, api_key: str, timeout_sec: int = FILE_POLL_TIMEOUT_SEC
) -> dict[str, Any]:
    """Poll GET /v1beta/{file_name} until state == 'ACTIVE'."""
    normalized = file_name.lstrip("/")
    if not normalized.startswith("files/"):
        normalized = f"files/{normalized}"
    status_url = f"{API_BASE}/{normalized}"

    deadline = time.monotonic() + timeout_sec
    while True:
        info = http_json(status_url, api_key=api_key, method="GET", timeout=30)
        file_obj = info.get("file", info)
        state = str(file_obj.get("state") or "").upper()
        if state == "ACTIVE":
            return file_obj
        if state == "FAILED":
            raise RuntimeError(f"Gemini file processing failed for {normalized}: {file_obj}")
        if time.monotonic() >= deadline:
            raise TimeoutError(
                f"Timed out after {timeout_sec}s waiting for {normalized} (last state={state})"
            )
        time.sleep(FILE_POLL_INTERVAL_SEC)


def upload_and_wait_active(path: Path, api_key: str) -> dict[str, str]:
    """Upload a file and wait until ACTIVE, returning name, uri, and mime_type."""
    uploaded = upload_file_multipart(path, api_key)
    file_name = str(uploaded.get("name") or "")
    if not file_name:
        raise RuntimeError(f"Upload response missing file name for {path}: {uploaded}")

    state = str(uploaded.get("state") or "").upper()
    file_obj = uploaded if state == "ACTIVE" else poll_file_active(file_name, api_key)
    uri = str(file_obj.get("uri") or f"{API_BASE}/{file_name.lstrip('/')}")
    mime_type = str(file_obj.get("mimeType") or guess_mime_type(path, "image/png"))
    return {"name": file_name, "uri": uri, "mime_type": mime_type}


def extract_file_id_path(uri: str) -> str:
    """Extract 'files/<id>' from a Gemini Files URI."""
    match = re.search(r"(files/[A-Za-z0-9._-]+)", uri)
    if not match:
        raise ValueError(f"Could not extract files/<id> from video URI: {uri}")
    return match.group(1)


def extract_and_save_video(
    resp: dict[str, Any], out_path: Path, api_key: str
) -> str | None:
    """Find video output in Interactions response, poll/download if URI, and save MP4."""
    for item in iter_model_output_items(resp):
        if item.get("type") != "video":
            continue

        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = out_path.with_suffix(".tmp.mp4")

        if item.get("uri"):
            video_uri = str(item["uri"])
            file_rel = extract_file_id_path(video_uri)
            poll_file_active(file_rel, api_key, timeout_sec=FILE_POLL_TIMEOUT_SEC)
            download_url = f"{API_BASE}/{file_rel}:download?alt=media"
            video_bytes = http_download_bytes(download_url, api_key=api_key, timeout=300)
            tmp_path.write_bytes(video_bytes)
            tmp_path.replace(out_path)
            return video_uri

        if item.get("data"):
            tmp_path.write_bytes(base64.b64decode(item["data"]))
            tmp_path.replace(out_path)
            return None

    raise RuntimeError(
        f"No video output found in Interactions response keys: {list(resp.keys())}"
    )


def update_manifest(
    manifest_path: Path, clip_id: str, entry: dict[str, Any]
) -> None:
    """Thread-safely merge a clip entry into omni_manifest.json."""
    with MANIFEST_LOCK:
        manifest: dict[str, Any] = {"model": OMNI_MODEL, "clips": {}}
        if manifest_path.is_file():
            try:
                loaded = json.loads(manifest_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    manifest.update(loaded)
                    manifest.setdefault("clips", {})
            except json.JSONDecodeError:
                pass

        manifest["clips"][clip_id] = entry
        manifest["updated_at"] = datetime.now(timezone.utc).isoformat()
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = manifest_path.with_suffix(".tmp.json")
        tmp.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        tmp.replace(manifest_path)


def process_clip(
    clip: dict[str, Any],
    *,
    storyboard_dir: Path,
    out_dir: Path,
    api_key: str,
    resolution: str,
    duration: str,
    extra_refs: list[Path],
    force: bool,
) -> str:
    """Upload storyboard frame, call Gemini Omni 1.2 Flash, save MP4, record manifest."""
    clip_id = clip["id"]
    out_path = out_dir / f"{clip_id}_raw.mp4"
    if out_path.is_file() and not force:
        return f"skipped (exists: {out_path})"

    frame_path = storyboard_dir / f"{clip_id}.png"
    if not frame_path.is_file():
        raise FileNotFoundError(
            f"Missing storyboard frame {frame_path}. Run generate_storyboard.py first."
        )

    uploaded_frame = upload_and_wait_active(frame_path, api_key)

    extra_paths: list[Path] = []
    seen: set[Path] = set()
    for p in [*(Path(r) for r in clip.get("omni_refs", [])), *extra_refs]:
        resolved = p.resolve()
        if resolved not in seen:
            seen.add(resolved)
            extra_paths.append(p)

    uploaded_extras = [upload_and_wait_active(p, api_key) for p in extra_paths]

    input_items: list[dict[str, Any]] = [
        {
            "type": "image",
            "uri": uploaded_frame["uri"],
            "mime_type": uploaded_frame["mime_type"],
        }
    ]
    for extra in uploaded_extras:
        input_items.append(
            {
                "type": "image",
                "uri": extra["uri"],
                "mime_type": extra["mime_type"],
            }
        )

    prompt_text = f"{clip['omni_prompt']} Use this image as the starting frame."
    input_items.append({"type": "text", "text": prompt_text})

    payload = {
        "model": OMNI_MODEL,
        "input": input_items,
        "response_format": {
            "type": "video",
            "delivery": "uri",
            "aspect_ratio": "16:9",
            "resolution": resolution,
            "duration": duration,
        },
    }

    resp = http_json(
        INTERACTIONS_ENDPOINT,
        api_key=api_key,
        method="POST",
        payload=payload,
        extra_headers=interactions_headers(api_key),
        timeout=INTERACTION_TIMEOUT_SEC,
    )

    video_uri = extract_and_save_video(resp, out_path, api_key)
    interaction_id = resp.get("id") or resp.get("interaction_id")

    update_manifest(
        out_dir / "omni_manifest.json",
        clip_id,
        {
            "interaction_id": interaction_id,
            "model": OMNI_MODEL,
            "storyboard_frame": str(frame_path),
            "uploaded_frame_name": uploaded_frame["name"],
            "uploaded_frame_uri": uploaded_frame["uri"],
            "extra_refs": uploaded_extras,
            "video_uri": video_uri,
            "output_file": str(out_path),
            "resolution": resolution,
            "duration": duration,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
    )
    return f"generated (interaction_id={interaction_id}) -> {out_path}"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate 1080p 10s video+audio clips via Gemini Omni 1.2 Flash."
    )
    parser.add_argument(
        "--storyboard-dir",
        type=Path,
        default=Path(DEFAULT_STORYBOARD_DIR),
        help="Directory containing <clip_id>.png storyboard starting frames.",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path(DEFAULT_OMNI_OUT_DIR),
        help="Output directory for <clip_id>_raw.mp4 and omni_manifest.json.",
    )
    parser.add_argument(
        "--clips",
        default="all",
        help="Comma-separated clip IDs or 'all' (default: all).",
    )
    parser.add_argument(
        "--resolution",
        default="1080p",
        help="Target video resolution (default: 1080p).",
    )
    parser.add_argument(
        "--duration",
        default="10s",
        help="Target video duration (default: 10s).",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=2,
        help="Max concurrent Omni requests (default: 2).",
    )
    parser.add_argument(
        "--extra-refs",
        default="",
        help="Optional comma-separated extra character reference image paths.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Regenerate even if <out_dir>/<clip_id>_raw.mp4 already exists.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    clips = select_clips(args.clips)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    api_key = load_gemini_api_key()
    extra_refs = [
        Path(p.strip()) for p in args.extra_refs.split(",") if p.strip()
    ]

    workers = max(1, min(args.concurrency, len(clips)))
    errors: list[str] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        future_map = {
            pool.submit(
                process_clip,
                clip,
                storyboard_dir=args.storyboard_dir,
                out_dir=args.out_dir,
                api_key=api_key,
                resolution=args.resolution,
                duration=args.duration,
                extra_refs=extra_refs,
                force=args.force,
            ): clip["id"]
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

    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
