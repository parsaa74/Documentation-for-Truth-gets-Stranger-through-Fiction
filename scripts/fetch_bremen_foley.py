#!/usr/bin/env python3
"""
Fetch & process genuine, open-licensed field recordings from Wikimedia Commons
for the Galopprennbahn Bremen spatial soundscape.

Strict licensing: ONLY CC0, Public Domain, CC BY, or CC BY-SA.
Strictly rejects NC, ND, GFDL-only, or unknown/copyrighted licenses.

Outputs seamless Opus .ogg loops / one-shots into:
  /home/parsa/projects/galopprennbahn-website/assets/audio/foley/
along with manifest.json for THIRD_PARTY_NOTICES.md attribution.
"""

from __future__ import annotations

import argparse
import array
import base64
import html
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

COMMONS_API = "https://commons.wikimedia.org/w/api.php"
USER_AGENT = (
    "GalopprennbahnBremenStudy/2.0 "
    "(https://github.com/parsaa74/Documentation-for-Truth-gets-Stranger-through-Fiction)"
)

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = REPO_ROOT / "assets" / "audio" / "foley"

# Filenames / titles to always reject (Wiktionary pronunciations, speech, music)
GLOBAL_REJECT_PATTERNS = [
    r"^File:(De|En|Fr|Nl|Es|It|Ru|Pl|Sv|Pt|Ja|Zh|Ko|Ar|He|Cs|Hu|Fi|Da|No|Tr|Uk|Ca|Eu|Gl|Ro|Bg|Hr|Sr|Sk|Sl|Lt|Lv|Et|El|Vi|Th|Id|Ms|Hi|Fa|La|Eo|Cy|Ga|Gd|Be|Hy|Ka|Az|Kk|Uz|Sq|Mk|Bs|Af|Sw|Is|Fo|Br|Oc|Wa|Lb|Fy|Nds|Bar|Als|Gsw|Pdc)-",
    r"^File:LL-Q\d+",
    r"^File:Q\d+-",
    r"pronunciation",
    r"spoken[ _]wikipedia",
    r"audiobook",
    r"podcast",
    r"interview",
    r"speech",
    r"lecture",
    r"symphony",
    r"sonata",
    r"concerto",
    r"opera",
    r"chorus",
    r"choir",
    r"piano",
    r"violin",
    r"guitar",
    r"orchestra",
    r"remix",
    r"anthem",
    r"song\.",
    r"melody",
    r"ringtone",
    r"synthesized",
    r"synth[ _]",
]
GLOBAL_REJECT_RE = re.compile("|".join(GLOBAL_REJECT_PATTERNS), re.IGNORECASE)

ALLOWED_AUDIO_EXTS = {".ogg", ".oga", ".wav", ".flac", ".mp3", ".opus", ".m4a"}


@dataclass
class FoleySpec:
    filename: str
    description: str
    loop: bool
    channels: int  # 1 = mono (3D HRTF point source), 2 = stereo (ambient bed)
    target_duration: float
    min_duration: float
    max_duration: float
    xfade: float = 1.5
    skip_head: float = 1.5
    prefer_calm_segment: bool = False
    queries: list[str] = field(default_factory=list)
    preferred_files: list[str] = field(default_factory=list)
    positive_terms: list[str] = field(default_factory=list)
    negative_terms: list[str] = field(default_factory=list)
    ai_prompt: str = ""


FOLEY_SPECS: list[FoleySpec] = [
    FoleySpec(
        filename="meadow_wind.ogg",
        description="Real gentle wind blowing through meadow grass, leaves, and open field",
        loop=True,
        channels=2,
        target_duration=14.0,
        min_duration=12.0,
        max_duration=16.0,
        xfade=1.5,
        skip_head=4.0,
        preferred_files=[
            "File:Het ruisen van de wind - SoundCloud - Beeld en Geluid.ogg",
            "File:Bourne woods windy 2020-05-05 0757.mp3",
            "File:Gentle breeze and birds singing.ogg",
        ],
        queries=[
            "intitle:Geluid wind filetype:audio",
            "wind trees filetype:audio",
            "wind leaves filetype:audio",
            "gentle breeze filetype:audio",
        ],
        positive_terms=["wind", "ruisen", "breeze", "grass", "meadow", "leaves", "trees", "field", "nature"],
        negative_terms=["storm", "gieren", "huilen", "hurricane", "siren", "music", "chime", "turbine", "organ", "flute", "horn", "instrument"],
        ai_prompt="Hyper-realistic stereo field recording of gentle North German breeze rustling tall meadow grass and willow leaves in Bremen, open-air binaural ambience, no birds, no speech.",
    ),
    FoleySpec(
        filename="bremen_rain.ogg",
        description="Real steady outdoor rainfall on leaves, wood, and ground (no heavy thunderclaps)",
        loop=True,
        channels=2,
        target_duration=14.0,
        min_duration=12.0,
        max_duration=16.0,
        xfade=1.5,
        skip_head=4.0,
        preferred_files=[
            "File:Regen met druipwater - SoundCloud - Beeld en Geluid.ogg",
            "File:Sound of light rainfall.ogg",
            "File:Rain (1).ogg",
            "File:Bourne woods rain 2020-05-10 0757.mp3",
        ],
        queries=[
            "steady rain nature filetype:audio",
            "rainfall outdoor filetype:audio",
            "rain sound recording filetype:audio",
            "intitle:Regen SoundCloud filetype:audio",
        ],
        positive_terms=["rain", "regen", "rainfall", "drizzle", "druipwater", "leaves", "garden", "forest", "outdoor"],
        negative_terms=["thunder", "onweer", "gewitter", "lightning", "storm", "train", "music", "song"],
        ai_prompt="Hyper-realistic stereo outdoor field recording of steady gentle rain falling on damp meadow grass, leaves, and weathered wooden roof in Bremen, no thunder, seamless loop.",
    ),
    FoleySpec(
        filename="horse_breathing.ogg",
        description="Real calm resting horse breathing and gentle soft snort acoustics",
        loop=True,
        channels=1,
        target_duration=10.0,
        min_duration=8.0,
        max_duration=12.0,
        xfade=1.5,
        skip_head=2.0,
        prefer_calm_segment=True,
        preferred_files=[
            "File:Horse sound effect.wav",
            "File:Het hinniken van een paard - SoundCloud - Beeld en Geluid.ogg",
            "File:Hinniken en steigeren van een paard - SoundCloud - Beeld en Geluid.ogg",
        ],
        queries=[
            "horse filetype:audio",
            "intitle:Geluid paard filetype:audio",
            "horse snort filetype:audio",
            "horse breathing filetype:audio",
        ],
        positive_terms=["horse", "paard", "pferd", "equus", "breath", "snort", "calm", "hinniken", "sound effect"],
        negative_terms=["gallop", "chase", "carriage", "jingle", "sleigh", "trough", "pronunciation", "distinction", "music"],
        ai_prompt="Hyper-realistic close mono field recording of a calm resting thoroughbred horse breathing slowly with a soft gentle nasal exhale and quiet snort in a still meadow.",
    ),
    FoleySpec(
        filename="bremen_birds.ogg",
        description="Real Northern European / German songbirds (Eurasian blackbird Turdus merula)",
        loop=True,
        channels=1,
        target_duration=15.0,
        min_duration=12.0,
        max_duration=18.0,
        xfade=1.5,
        skip_head=2.0,
        preferred_files=[
            "File:Common Blackbird song (Turdus merula).ogg",
            "File:Turdus merula - Common Blackbird XC125792.ogg",
            "File:Atmo – Vögel klar.mp3",
            "File:Turdus merula male song at dawn(20s).ogg",
        ],
        queries=[
            "Turdus merula song filetype:audio",
            "Fringilla coelebs song filetype:audio",
            "Eurasian blackbird song filetype:audio",
            "Atmo Vögel filetype:audio",
        ],
        positive_terms=["turdus merula", "blackbird", "amsel", "fringilla", "chaffinch", "song", "vögel", "morning", "dawn", "canopy"],
        negative_terms=["alarm", "crow", "seagull", "gull", "owl", "duck", "goose", "chicken", "rooster", "parrot", "traffic", "siren"],
        ai_prompt="Hyper-realistic mono field recording of Northern European morning songbirds in a Bremen park, Eurasian blackbird (Turdus merula) and chaffinch singing naturally from distant trees.",
    ),
    FoleySpec(
        filename="pond_water.ogg",
        description="Real gentle lake/pond water lapping quietly against shoreline reeds",
        loop=True,
        channels=1,
        target_duration=12.0,
        min_duration=10.0,
        max_duration=14.0,
        xfade=1.5,
        skip_head=4.0,
        preferred_files=[
            "File:Het kabbelen van water - SoundCloud - Beeld en Geluid.ogg",
            "File:Atmo – Ufer Wellen.mp3",
            "File:17650 thoschi issyk-kul.ogg",
            "File:On a pebble beach.ogg",
        ],
        queries=[
            "intitle:kabbelen water filetype:audio",
            "Atmo Ufer Wellen filetype:audio",
            "lake shore water filetype:audio",
            "pond water gentle filetype:audio",
        ],
        positive_terms=["kabbelen", "lake", "pond", "lapping", "ufer", "wellen", "shore", "reed", "ripple", "gentle", "calm", "water"],
        negative_terms=["waterfall", "rapids", "flush", "toilet", "faucet", "tap", "shower", "boil", "pour", "motorboat", "ocean", "storm"],
        ai_prompt="Hyper-realistic mono field recording of calm pond water lapping softly against shoreline and reeds in light breeze, subtle ripples, no loud splashing.",
    ),
    FoleySpec(
        filename="tower_projector.ogg",
        description="Real 16mm / 35mm / Super-8 mechanical film projector running (shutter flicker + cooling fan hum)",
        loop=True,
        channels=1,
        target_duration=10.0,
        min_duration=8.0,
        max_duration=12.0,
        xfade=1.5,
        skip_head=3.0,
        preferred_files=[
            "File:WWS Super8MovieProjector8211Projection.ogg",
            "File:WWS Super8MovieProjector8211Plugin.ogg",
        ],
        queries=[
            "film projector filetype:audio",
            "Super 8 projector filetype:audio",
            "16mm projector filetype:audio",
            "movie projector filetype:audio",
        ],
        positive_terms=["projector", "projektor", "super8", "super 8", "16mm", "35mm", "projection", "shutter", "cinema", "film", "mechanical"],
        negative_terms=["slide projector", "beep", "music", "dialogue", "narration", "speech", "trailer"],
        ai_prompt="Hyper-realistic mono field recording of an analog 16mm mechanical film projector running steadily inside a wooden broadcast booth, rhythmic 24fps shutter clatter and warm cooling fan hum.",
    ),
    FoleySpec(
        filename="bremen_traffic.ogg",
        description="Real distant European urban street / car tire road ambience (low, soft, non-honking)",
        loop=True,
        channels=2,
        target_duration=14.0,
        min_duration=12.0,
        max_duration=16.0,
        xfade=1.5,
        skip_head=4.0,
        preferred_files=[
            "File:Zeer rustig verkeer in een buitenwijk - SoundCloud - Beeld en Geluid.ogg",
            "File:Ambient sound street traffic Berlin 2026-05-17.oga",
            "File:20180323-street-at-Kapuzinerstrasse-Munich.opus",
            "File:2023-Mai-20 14h34min Wien innerer Lerchenfelder Gürtel Thaliagasse Nachmittagsverkehr.wav",
        ],
        queries=[
            "intitle:verkeer buitenwijk filetype:audio",
            "street traffic Berlin filetype:audio",
            "road traffic noise filetype:audio",
            "distant traffic ambience filetype:audio",
        ],
        positive_terms=["traffic", "verkeer", "buitenwijk", "street", "road", "distant", "ambience", "ambient", "urban", "berlin", "munich", "asphalt"],
        negative_terms=["horn", "honk", "siren", "sirene", "ambulance", "police", "crash", "accident", "race", "formula", "motorcycle", "air traffic"],
        ai_prompt="Hyper-realistic stereo field recording of distant European suburban street traffic heard across an open park in Bremen, soft rolling tire hush and low urban rumble, no horns or sirens.",
    ),
    FoleySpec(
        filename="bus_airbrake.ogg",
        description="Real pneumatic air-brake hiss / transit kneeling doors air-release one-shot",
        loop=False,
        channels=1,
        target_duration=2.3,
        min_duration=1.5,
        max_duration=3.0,
        xfade=0.0,
        skip_head=0.0,
        preferred_files=[
            "File:Train automatic inner door opening closing 02.ogg",
            "File:Tram doors open and close hiss and beeping.ogg",
            "File:Can of compressed air.ogg",
            "File:Compressor met het blokkeren van de remmen van een tram - SoundCloud - Beeld en Geluid.ogg",
        ],
        queries=[
            "tram door hiss filetype:audio",
            "train door opening closing filetype:audio",
            "compressed air filetype:audio",
            "air brake filetype:audio",
        ],
        positive_terms=["air brake", "airbrake", "bus", "tram", "train", "door", "pneumatic", "hiss", "brake", "remmen", "compressed air", "release"],
        negative_terms=["music", "song", "announcement", "speech", "horn", "crash", "screech", "cat", "grouse", "bird"],
        ai_prompt="Hyper-realistic mono one-shot foley recording of a European city bus pneumatic air brake release hiss and soft kneeling suspension sigh, 2.2 seconds, clean ending.",
    ),
]


def strip_html(raw: str | None) -> str:
    if not raw:
        return ""
    text = re.sub(r"<[^>]+>", " ", raw)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def validate_license(extmeta: dict[str, Any]) -> tuple[bool, str, str]:
    """
    Strictly validate Wikimedia Commons extmetadata license.
    Returns (is_valid, license_short_name, license_url).
    Allows ONLY CC0, Public Domain, CC BY, or CC BY-SA.
    Strictly rejects NC, ND, GFDL-only, copyrighted, or unknown licenses.
    """
    short_raw = strip_html(extmeta.get("LicenseShortName", {}).get("value", ""))
    license_id = strip_html(extmeta.get("License", {}).get("value", ""))
    usage_terms = strip_html(extmeta.get("UsageTerms", {}).get("value", ""))
    license_url = strip_html(extmeta.get("LicenseUrl", {}).get("value", ""))

    combined = f"{short_raw} {license_id} {usage_terms} {license_url}".lower()
    if not combined.strip():
        return False, "", ""

    reject_tokens = [
        "cc-by-nc",
        "cc by-nc",
        "by-nc",
        "noncommercial",
        "non-commercial",
        "cc-by-nd",
        "cc by-nd",
        "by-nd",
        "noderiv",
        "no-deriv",
        "fair use",
        "copyrighted",
        "all rights reserved",
        "no permission",
        "restricted",
    ]
    for tok in reject_tokens:
        if tok in combined:
            return False, short_raw or license_id, license_url

    if re.search(r"\bcc0\b|\bcc-zero\b|publicdomain/zero", combined):
        return True, short_raw or "CC0", license_url or "https://creativecommons.org/publicdomain/zero/1.0/"

    if re.search(r"\bpublic\s*domain\b|^pd\b|\bpd-", combined) and "cc-by" not in combined:
        return True, short_raw or "Public domain", license_url

    if re.search(r"\bcc[\s-]*by[\s-]*sa\b|creativecommons\.org/licenses/by-sa/", combined):
        return True, short_raw or license_id.upper(), license_url

    if re.search(r"\bcc[\s-]*by\b|creativecommons\.org/licenses/by/", combined):
        return True, short_raw or license_id.upper(), license_url

    return False, short_raw or license_id, license_url


def api_get_json(params: dict[str, Any], retries: int = 3) -> dict[str, Any]:
    params = dict(params)
    params["format"] = "json"
    params["formatversion"] = "2"
    url = f"{COMMONS_API}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            last_err = exc
            time.sleep(1.0 * (attempt + 1))
    raise RuntimeError(f"Wikimedia API request failed: {url} ({last_err})")


def search_commons_audio(query: str, limit: int = 25) -> list[dict[str, Any]]:
    data = api_get_json(
        {
            "action": "query",
            "generator": "search",
            "gsrsearch": query,
            "gsrnamespace": "6",
            "gsrlimit": str(limit),
            "prop": "imageinfo",
            "iiprop": "url|size|mime|mediatype|user|extmetadata",
        }
    )
    return data.get("query", {}).get("pages", [])


def fetch_specific_files(titles: list[str]) -> list[dict[str, Any]]:
    if not titles:
        return []
    data = api_get_json(
        {
            "action": "query",
            "titles": "|".join(titles),
            "prop": "imageinfo",
            "iiprop": "url|size|mime|mediatype|user|extmetadata",
        }
    )
    return data.get("query", {}).get("pages", [])


def extract_candidate(
    page: dict[str, Any],
    spec: FoleySpec,
    preferred_rank: int | None = None,
) -> dict[str, Any] | None:
    if page.get("missing"):
        return None
    title = page.get("title", "")
    preferred = preferred_rank is not None
    if not preferred and GLOBAL_REJECT_RE.search(title):
        return None

    infos = page.get("imageinfo") or []
    if not infos:
        return None
    info = infos[0]

    mediatype = (info.get("mediatype") or "").upper()
    mime = (info.get("mime") or "").lower()
    url = info.get("url") or ""
    ext = Path(urllib.parse.urlparse(url).path).suffix.lower()

    if mediatype != "AUDIO" and not mime.startswith("audio/") and ext not in ALLOWED_AUDIO_EXTS:
        return None
    if ext not in ALLOWED_AUDIO_EXTS:
        return None

    extmeta = info.get("extmetadata") or {}
    is_valid_lic, lic_short, lic_url = validate_license(extmeta)
    if not is_valid_lic:
        return None

    duration = float(info.get("duration") or 0.0)
    size = int(info.get("size") or 0)
    description = strip_html(extmeta.get("ImageDescription", {}).get("value", ""))
    categories = strip_html(extmeta.get("Categories", {}).get("value", ""))
    artist = strip_html(extmeta.get("Artist", {}).get("value", ""))
    credit = strip_html(extmeta.get("Credit", {}).get("value", ""))
    attr_req = strip_html(extmeta.get("AttributionRequired", {}).get("value", ""))

    desc_and_cats = f"{title} {description} {categories}".lower()
    if not preferred:
        if any(bad in desc_and_cats for bad in ["pronunciation", "spoken wikipedia", "lingua libre", "wiktionary"]):
            return None

    if duration > 0:
        if spec.loop:
            if duration < 4.5 or duration > 900:
                return None
        else:
            if duration < 0.8 or duration > 180:
                return None
    if size > 80 * 1024 * 1024:
        return None

    score = (200.0 - preferred_rank * 15.0) if preferred_rank is not None else 0.0
    title_l = title.lower()
    for term in spec.positive_terms:
        t = term.lower()
        if t in title_l:
            score += 6.0
        elif t in desc_and_cats:
            score += 2.5

    for term in spec.negative_terms:
        t = term.lower()
        if t in title_l:
            score -= 12.0
        elif t in desc_and_cats:
            score -= 4.0

    if duration > 0:
        if spec.loop:
            needed = spec.target_duration + spec.xfade + spec.skip_head
            if needed <= duration <= 450:
                score += 8.0
            elif duration >= spec.min_duration + spec.xfade:
                score += 4.0
        else:
            if 1.4 <= duration <= 20.0:
                score += 8.0

    if ext in {".wav", ".flac", ".ogg", ".oga"}:
        score += 2.0
    if "cc0" in lic_short.lower() or "public domain" in lic_short.lower():
        score += 2.0

    uploader = strip_html(info.get("user") or "")
    author = artist or credit or uploader or "Wikimedia Commons contributor"
    if uploader and re.search(r"bot$", author, re.IGNORECASE):
        author = uploader
    if len(author) > 120:
        author = author[:117].rstrip() + "..."

    desc_url = info.get("descriptionurl") or (
        "https://commons.wikimedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_"))
    )

    return {
        "title": title,
        "url": url,
        "source_url": desc_url,
        "duration": duration,
        "size": size,
        "mime": mime,
        "ext": ext,
        "author": author,
        "license": lic_short,
        "license_url": lic_url,
        "attribution_required": attr_req,
        "description": description[:240],
        "score": round(score, 2),
    }


def gather_candidates(spec: FoleySpec) -> list[dict[str, Any]]:
    seen: dict[str, dict[str, Any]] = {}

    if spec.preferred_files:
        rank_map = {title: idx for idx, title in enumerate(spec.preferred_files)}
        pages = fetch_specific_files(spec.preferred_files)
        for p in pages:
            title = p.get("title", "")
            cand = extract_candidate(p, spec, preferred_rank=rank_map.get(title, 5))
            if cand:
                seen[cand["title"]] = cand

    for q in spec.queries:
        try:
            pages = search_commons_audio(q, limit=20)
        except Exception as exc:
            print(f"  [warn] search failed for {q!r}: {exc}", file=sys.stderr)
            continue
        for p in pages:
            title = p.get("title", "")
            if title in seen:
                continue
            cand = extract_candidate(p, spec, preferred_rank=None)
            if cand:
                seen[cand["title"]] = cand
        time.sleep(0.2)

    return sorted(seen.values(), key=lambda c: c["score"], reverse=True)


def download_file(url: str, dest: Path) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=90) as resp, open(dest, "wb") as fh:
        shutil.copyfileobj(resp, fh)


def ffprobe_info(path: Path) -> dict[str, Any]:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration,size:stream=codec_name,channels,sample_rate",
        "-of",
        "json",
        str(path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    return json.loads(res.stdout)


def detect_volume(path: Path) -> tuple[float, float]:
    """Return (mean_volume_db, max_volume_db) via ffmpeg volumedetect."""
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-i",
        str(path),
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    mean_m = re.search(r"mean_volume:\s*([-\d.]+)\s*dB", res.stderr)
    max_m = re.search(r"max_volume:\s*([-\d.]+)\s*dB", res.stderr)
    mean_db = float(mean_m.group(1)) if mean_m else -99.0
    max_db = float(max_m.group(1)) if max_m else -99.0
    return mean_db, max_db


def find_active_window(
    path: Path,
    src_duration: float,
    window_dur: float,
    skip_head: float,
    prefer_calm: bool = False,
) -> float:
    """
    Scan 0.25s RMS + ZCR frames via ffmpeg s16le mono 8kHz PCM to find the cleanest
    segment of length `window_dur`.
    - For one-shots (<= 3.5s): picks the sharpest pneumatic/hiss burst window.
    - For calm horse breathing: prefers low-crest, low-ZCR, non-silent breathing/snort window.
    - For ambient loops: prefers consistent, steady non-silent ambience without sudden spikes.
    """
    if src_duration <= window_dur + 0.2:
        return 0.0

    # Cap scan to first 120s for fast processing on long archive recordings
    scan_dur = min(src_duration, 120.0)
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-v",
        "error",
        "-i",
        str(path),
        "-t",
        f"{scan_dur:.2f}",
        "-ac",
        "1",
        "-ar",
        "8000",
        "-f",
        "s16le",
        "-",
    ]
    res = subprocess.run(cmd, capture_output=True, check=True)
    raw = res.stdout

    samples = array.array("h")
    samples.frombytes(raw[: len(raw) - (len(raw) % 2)])
    sr = 8000
    step = sr // 4  # 0.25s
    if len(samples) < step:
        return 0.0

    rms_frames: list[float] = []
    zcr_frames: list[float] = []
    for i in range(0, len(samples) - step + 1, step):
        chunk = samples[i : i + step]
        mean_sq = sum(s * s for s in chunk) / len(chunk)
        rms_frames.append(math.sqrt(mean_sq) / 32768.0)
        zc = sum(1 for a, b in zip(chunk, chunk[1:]) if (a < 0) != (b < 0))
        zcr_frames.append(zc / len(chunk))

    win_frames = max(1, int(round(window_dur / 0.25)))
    if win_frames >= len(rms_frames):
        return 0.0

    start_idx_min = min(int(round(skip_head / 0.25)), max(0, len(rms_frames) - win_frames))
    max_start_idx = len(rms_frames) - win_frames

    global_med = sorted(rms_frames)[len(rms_frames) // 2]

    best_idx = start_idx_min
    best_metric = -1e9
    for idx in range(start_idx_min, max_start_idx + 1):
        seg = rms_frames[idx : idx + win_frames]
        seg_zcr = zcr_frames[idx : idx + win_frames]
        avg = sum(seg) / len(seg)
        if avg < 2e-4:
            continue

        if window_dur <= 3.5:
            # One-shot pneumatic air-brake hiss: prefer clean burst with broadband hiss (higher ZCR)
            # and quiet-ish lead-in/tail rather than shrill tonal beeps
            peak_pos = max(range(len(seg)), key=lambda k: seg[k])
            peak_val = seg[peak_pos]
            avg_zcr = sum(seg_zcr) / len(seg_zcr)
            lead_bonus = 1.0 if 1 <= peak_pos <= max(2, len(seg) - 2) else 0.7
            hiss_bonus = 1.0 + min(1.5, avg_zcr * 3.0)
            metric = (avg + 0.4 * peak_val) * lead_bonus * hiss_bonus
        elif prefer_calm:
            # Calm horse breathing / soft snort: audible (> threshold), gentle dynamics,
            # avoid super-loud high-pitched whinnies (high ZCR + huge peak)
            sorted_seg = sorted(seg)
            p25 = sorted_seg[max(0, int(0.25 * len(seg)))]
            p95 = sorted_seg[min(len(seg) - 1, int(0.95 * len(seg)))]
            avg_zcr = sum(seg_zcr) / len(seg_zcr)
            if p95 < max(0.008, global_med * 0.6):
                continue
            crest = p95 / (avg + 1e-6)
            # Reward gentle organic modulation (breathing cadence) & warm low-mid timbre (lower ZCR)
            warmth = 1.0 / (0.3 + avg_zcr * 4.0)
            calmness = 1.0 / (1.0 + max(0.0, crest - 2.5))
            metric = (p25 + 0.6 * avg) * warmth * calmness
        else:
            # Steady ambient loop: high 20th-percentile floor, consistent level without spikes
            sorted_seg = sorted(seg)
            p20 = sorted_seg[max(0, int(0.20 * len(seg)))]
            p95 = sorted_seg[min(len(seg) - 1, int(0.95 * len(seg)))]
            steadiness = p20 / (p95 + 1e-6)
            metric = (p20 + 0.5 * avg) * (0.4 + 0.6 * steadiness)

        if metric > best_metric:
            best_metric = metric
            best_idx = idx

    return round(best_idx * 0.25, 2)


def process_audio(src_path: Path, out_path: Path, spec: FoleySpec) -> dict[str, Any]:
    probe = ffprobe_info(src_path)
    src_dur = float(probe.get("format", {}).get("duration") or 0.0)
    if src_dur <= 0.5:
        raise RuntimeError(f"Source audio too short ({src_dur:.2f}s)")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    chosen_start = 0.0

    if spec.loop:
        xfade = spec.xfade
        if src_dur >= spec.target_duration + xfade + 0.5:
            target = spec.target_duration
            need = target + xfade
            skip = spec.skip_head if (src_dur - need) >= spec.skip_head else max(0.0, (src_dur - need) * 0.5)
            chosen_start = find_active_window(
                src_path, src_dur, need, skip, prefer_calm=spec.prefer_calm_segment
            )
            lead = min(0.3, chosen_start)
            real_start = max(0.0, chosen_start - lead)
            seg_end = lead + target + xfade
            # High-pass + EBU R128 loudness norm first (settling transient in lead),
            # then circular head/tail acrossfade for ZERO click at loop boundary!
            filter_complex = (
                f"[0:a]atrim=start={real_start:.3f}:end={real_start + seg_end:.3f},"
                f"asetpts=PTS-STARTPTS,"
                f"highpass=f=35,"
                f"loudnorm=I=-18:TP=-1.5:LRA=11,"
                f"atrim=start={lead:.3f}:end={lead + target + xfade:.3f},"
                f"asetpts=PTS-STARTPTS,"
                f"asplit=2[a][b];"
                f"[a]atrim=start={xfade:.3f}:end={target + xfade:.3f},asetpts=PTS-STARTPTS[main];"
                f"[b]atrim=start=0:end={xfade:.3f},asetpts=PTS-STARTPTS[head];"
                f"[main][head]acrossfade=d={xfade:.3f}:c1=tri:c2=tri[out]"
            )
        elif src_dur >= spec.min_duration + xfade:
            target = round(min(spec.target_duration, src_dur - xfade - 0.1), 2)
            chosen_start = max(0.0, (src_dur - (target + xfade)) * 0.5)
            filter_complex = (
                f"[0:a]atrim=start={chosen_start:.3f}:end={chosen_start + target + xfade:.3f},"
                f"asetpts=PTS-STARTPTS,"
                f"highpass=f=35,"
                f"loudnorm=I=-18:TP=-1.5:LRA=11,"
                f"asplit=2[a][b];"
                f"[a]atrim=start={xfade:.3f}:end={target + xfade:.3f},asetpts=PTS-STARTPTS[main];"
                f"[b]atrim=start=0:end={xfade:.3f},asetpts=PTS-STARTPTS[head];"
                f"[main][head]acrossfade=d={xfade:.3f}:c1=tri:c2=tri[out]"
            )
        else:
            base_xfade = min(1.0, max(0.35, src_dur * 0.2))
            base_len = src_dur - base_xfade
            repeats = int(spec.target_duration / max(1.0, base_len)) + 2
            target = spec.target_duration
            filter_complex = (
                f"[0:a]highpass=f=35,loudnorm=I=-18:TP=-1.5:LRA=11,"
                f"asplit=2[a0][b0];"
                f"[a0]atrim=start={base_xfade:.3f}:end={src_dur:.3f},asetpts=PTS-STARTPTS[m0];"
                f"[b0]atrim=start=0:end={base_xfade:.3f},asetpts=PTS-STARTPTS[h0];"
                f"[m0][h0]acrossfade=d={base_xfade:.3f}:c1=tri:c2=tri,"
                f"aloop=loop={repeats}:size=2147483647,"
                f"atrim=start=0:end={target + xfade:.3f},asetpts=PTS-STARTPTS,"
                f"asplit=2[a][b];"
                f"[a]atrim=start={xfade:.3f}:end={target + xfade:.3f},asetpts=PTS-STARTPTS[main];"
                f"[b]atrim=start=0:end={xfade:.3f},asetpts=PTS-STARTPTS[head];"
                f"[main][head]acrossfade=d={xfade:.3f}:c1=tri:c2=tri[out]"
            )
    else:
        target = min(spec.target_duration, max(spec.min_duration, src_dur))
        target = min(target, spec.max_duration, src_dur)
        chosen_start = find_active_window(src_path, src_dur, target, spec.skip_head)
        fade_out_start = max(0.05, target - 0.12)
        filter_complex = (
            f"[0:a]atrim=start={chosen_start:.3f}:end={chosen_start + target:.3f},"
            f"asetpts=PTS-STARTPTS,"
            f"highpass=f=35,"
            f"loudnorm=I=-18:TP=-1.5:LRA=11,"
            f"afade=t=in:st=0:d=0.02,"
            f"afade=t=out:st={fade_out_start:.3f}:d=0.12[out]"
        )

    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-v",
        "error",
        "-i",
        str(src_path),
        "-filter_complex",
        filter_complex,
        "-map",
        "[out]",
        "-ac",
        str(spec.channels),
        "-ar",
        "48000",
        "-c:a",
        "libopus",
        "-b:a",
        "48k",
        "-vbr",
        "on",
        "-application",
        "audio",
        str(out_path),
    ]
    subprocess.run(cmd, check=True)

    out_probe = ffprobe_info(out_path)
    out_dur = float(out_probe.get("format", {}).get("duration") or 0.0)
    streams = out_probe.get("streams") or []
    codec = streams[0].get("codec_name") if streams else ""
    out_channels = int(streams[0].get("channels") or 0) if streams else 0
    mean_db, max_db = detect_volume(out_path)

    if out_dur <= 1.0:
        raise RuntimeError(f"Output too short ({out_dur:.2f}s)")
    if codec != "opus":
        raise RuntimeError(f"Expected opus codec, got {codec!r}")
    if mean_db <= -45.0:
        raise RuntimeError(f"Output appears silent (mean_volume={mean_db:.1f} dB)")

    return {
        "duration_s": round(out_dur, 2),
        "size_kb": round(out_path.stat().st_size / 1024.0, 1),
        "channels": out_channels,
        "codec": codec,
        "mean_volume_db": round(mean_db, 1),
        "max_volume_db": round(max_db, 1),
        "trim_start_s": chosen_start,
    }


def generate_ai_foley(out_dir: Path, only: set[str] | None = None) -> int:
    """
    Future-proof hook for paid-tier Gemini Omni / Lyria AI foley generation
    (referencing `gemini-omni-1.2-flash` and `lyria-4`).
    Requires GEMINI_API_KEY in the environment.
    """
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not api_key:
        print(
            "Error: --generate-ai-foley requires GEMINI_API_KEY (or GOOGLE_API_KEY) "
            "with paid-tier access to gemini-omni-1.2-flash / lyria-4.",
            file=sys.stderr,
        )
        return 1

    print(
        "[ai-foley] Configured models: gemini-omni-1.2-flash (sound design / foley) "
        "and lyria-4 (ambient soundscape beds)."
    )
    out_dir.mkdir(parents=True, exist_ok=True)
    for spec in FOLEY_SPECS:
        if only and spec.filename not in only:
            continue
        model = "lyria-4" if spec.loop and spec.channels == 2 else "gemini-omni-1.2-flash"
        endpoint = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            f"?key={urllib.parse.quote(api_key)}"
        )
        payload = {
            "contents": [
                {
                    "parts": [
                        {
                            "text": (
                                f"Generate a {spec.target_duration:.1f}-second raw field recording "
                                f"({'stereo' if spec.channels == 2 else 'mono'}, 48kHz): "
                                f"{spec.ai_prompt}"
                            )
                        }
                    ]
                }
            ],
            "generationConfig": {"responseModalities": ["AUDIO"]},
        }
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
            method="POST",
        )
        print(f"  -> Requesting {spec.filename} via {model} ...")
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            err_text = err.read().decode("utf-8", errors="replace")[:300]
            print(f"  [error] {model} HTTP {err.code}: {err_text}", file=sys.stderr)
            continue

        audio_b64 = None
        mime_type = "audio/wav"
        for cand in body.get("candidates", []):
            for part in cand.get("content", {}).get("parts", []):
                inline = part.get("inlineData") or part.get("inline_data")
                if inline and inline.get("data"):
                    audio_b64 = inline["data"]
                    mime_type = inline.get("mimeType", mime_type)
                    break
        if not audio_b64:
            print(f"  [warn] No audio data returned for {spec.filename}", file=sys.stderr)
            continue

        ext = ".wav" if "wav" in mime_type else ".ogg"
        with tempfile.TemporaryDirectory() as tmp:
            raw_file = Path(tmp) / f"ai_raw{ext}"
            raw_file.write_bytes(base64.b64decode(audio_b64))
            stats = process_audio(raw_file, out_dir / spec.filename, spec)
            print(f"  [ok] {spec.filename}: {stats}")

    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Fetch & process genuine open-licensed Bremen foley recordings from Wikimedia Commons."
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=DEFAULT_OUT_DIR,
        help="Output directory for .ogg foley assets and manifest.json",
    )
    parser.add_argument(
        "--search-only",
        action="store_true",
        help="Search Wikimedia Commons and print top verified open-licensed candidates without downloading",
    )
    parser.add_argument(
        "--only",
        nargs="+",
        default=None,
        help="Only process specific target filenames (e.g. meadow_wind.ogg bus_airbrake.ogg)",
    )
    parser.add_argument(
        "--generate-ai-foley",
        action="store_true",
        help="Optional paid-tier path using gemini-omni-1.2-flash / lyria-4 instead of Wikimedia Commons",
    )
    args = parser.parse_args()

    only_set = set(args.only) if args.only else None

    if args.generate_ai_foley:
        return generate_ai_foley(args.out_dir, only=only_set)

    if not args.search_only:
        args.out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = args.out_dir / "manifest.json"
    existing_assets: dict[str, dict[str, Any]] = {}
    if manifest_path.exists() and only_set:
        try:
            old = json.loads(manifest_path.read_text(encoding="utf-8"))
            for item in old.get("assets", []):
                existing_assets[item["filename"]] = item
        except Exception:
            pass

    results: list[dict[str, Any]] = []
    failed: list[str] = []

    for spec in FOLEY_SPECS:
        if only_set and spec.filename not in only_set:
            if spec.filename in existing_assets:
                results.append(existing_assets[spec.filename])
            continue

        print(f"\n=== [{spec.filename}] {spec.description} ===")
        cands = gather_candidates(spec)
        print(f"  Found {len(cands)} license-verified candidates.")

        if args.search_only:
            for idx, c in enumerate(cands[:6], 1):
                print(
                    f"  {idx}. [score={c['score']}] {c['title']} | "
                    f"{c['duration']:.1f}s | {c['license']} | by {c['author']} | {c['description'][:90]}"
                )
            continue

        if not cands:
            print(f"  [ERROR] No valid candidates found for {spec.filename}", file=sys.stderr)
            failed.append(spec.filename)
            continue

        processed_entry: dict[str, Any] | None = None
        for cand in cands[:6]:
            print(
                f"  Trying {cand['title']} ({cand['duration']:.1f}s, {cand['license']}, score={cand['score']})..."
            )
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    raw_path = Path(tmp) / f"source{cand['ext']}"
                    download_file(cand["url"], raw_path)
                    out_path = args.out_dir / spec.filename
                    stats = process_audio(raw_path, out_path, spec)
                    processed_entry = {
                        "filename": spec.filename,
                        "path": f"assets/audio/foley/{spec.filename}",
                        "description": spec.description,
                        "loop": spec.loop,
                        "channels": stats["channels"],
                        "codec": stats["codec"],
                        "duration_s": stats["duration_s"],
                        "size_kb": stats["size_kb"],
                        "mean_volume_db": stats["mean_volume_db"],
                        "max_volume_db": stats["max_volume_db"],
                        "trim_start_s": stats["trim_start_s"],
                        "wikimedia_title": cand["title"],
                        "author": cand["author"],
                        "license": cand["license"],
                        "license_url": cand["license_url"],
                        "source_url": cand["source_url"],
                    }
                    print(
                        f"  [OK] {spec.filename}: {stats['duration_s']}s, {stats['size_kb']} KB, "
                        f"ch={stats['channels']}, mean={stats['mean_volume_db']} dB, "
                        f"max={stats['max_volume_db']} dB (trim@{stats['trim_start_s']}s)"
                    )
                    break
            except Exception as exc:
                print(f"  [skip] {cand['title']} failed: {exc}", file=sys.stderr)

        if processed_entry:
            results.append(processed_entry)
        else:
            failed.append(spec.filename)

    if not args.search_only:
        manifest = {
            "generated_by": "scripts/fetch_bremen_foley.py",
            "source": "Wikimedia Commons (open-licensed field recordings)",
            "encoding": "Opus (.ogg), 48 kHz, 48 kbps VBR, highpass=35Hz, EBU R128 -18 LUFS",
            "assets": results,
        }
        manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"\nWrote manifest: {manifest_path} ({len(results)} assets)")

    if failed:
        print(f"\nFailed assets: {', '.join(failed)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
