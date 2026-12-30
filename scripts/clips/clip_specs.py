"""Shared clip specifications, visual bible, and Gemini Interactions REST helpers."""

from __future__ import annotations

import json
import mimetypes
import os
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

API_BASE = "https://generativelanguage.googleapis.com/v1beta"
INTERACTIONS_ENDPOINT = f"{API_BASE}/interactions"
FILES_UPLOAD_ENDPOINT = "https://generativelanguage.googleapis.com/upload/v1beta/files"
API_REVISION = "2026-05-20"

DEFAULT_STORYBOARD_DIR = (
    "/home/parsa/.gemini/antigravity-cli/brain/"
    "deb5885a-0845-4877-9694-c760fff6d6f8/scratch/storyboard"
)
DEFAULT_OMNI_OUT_DIR = (
    "/home/parsa/.gemini/antigravity-cli/brain/"
    "deb5885a-0845-4877-9694-c760fff6d6f8/scratch/omni_clips"
)

REF_HOSTS = (
    "/home/parsa/.gemini/antigravity-cli/brain/"
    "deb5885a-0845-4877-9694-c760fff6d6f8/scratch/refs/ref_two_hosts_rails.jpg"
)
REF_ENTRY = (
    "/home/parsa/.gemini/antigravity-cli/brain/"
    "deb5885a-0845-4877-9694-c760fff6d6f8/scratch/refs/ref_entry_road.jpg"
)
REF_POND = (
    "/home/parsa/.gemini/antigravity-cli/brain/"
    "deb5885a-0845-4877-9694-c760fff6d6f8/scratch/refs/ref_protagonist_pond.jpg"
)
REF_RAILS = (
    "/home/parsa/.gemini/antigravity-cli/brain/"
    "deb5885a-0845-4877-9694-c760fff6d6f8/scratch/refs/ref_rails_closeup.jpg"
)
REF_GALOPPGARTEN = (
    "/home/parsa/.gemini/antigravity-cli/brain/"
    "deb5885a-0845-4877-9694-c760fff6d6f8/scratch/refs/ref_protagonist_galoppgarten.jpg"
)
REF_GRANDSTAND = (
    "/home/parsa/projects/galopprennbahn-website/assets/reference/grandstand.jpg"
)
REF_TOWER = (
    "/home/parsa/projects/galopprennbahn-website/assets/reference/"
    "commentator-tower-ground-2026.jpg"
)

STYLE_BIBLE = (
    "High-craft 2027 stylized open-world WebGPU video game screenshot in the prestige "
    "painterly-cel visual style of The Legend of Zelda: Tears of the Kingdom, Caravan "
    "SandWitch, Firewatch, and European Ligne Claire / Studio Ghibli architectural "
    "illustration. Sculpted believable human proportions with expressive stylized "
    "features (never chibi, never low-poly boxes, never uncanny waxy photorealism). "
    "Soft stepped painterly sunlight and cool North-Sea winter ambient bounce, delicate "
    "crisp 1px ink-like architectural edge definition, rich handcrafted gouache brushwork "
    "patina on wool coats, weathered concrete, timber, and wild meadow turf. Low "
    "53-degree-North Bremen winter-gold sunlight breaking through layered silver-blue "
    "North-Sea stratus clouds, atmospheric mist over distant birch and pine treelines. "
    "Palette: sage-emerald damp grass, warm chalk-white racecourse rails, BSAG crimson "
    "red, cobalt blue, deep burgundy, golden winter reeds. Clean third-person gameplay "
    "framing. Strictly NO floating UI, NO HUD, NO minimap, NO overlaid text, NO "
    "watermarks, NO health bars."
)

PROTAGONIST_DESC = (
    "The playable protagonist is modeled after the young man on the right in Image 1: "
    "South Asian / Middle Eastern young man wearing round thin-rimmed glasses, a "
    "vibrant cobalt-blue ribbed knit beanie, a dark navy double-breasted wool peacoat, "
    "a burgundy-and-tan striped woven winter scarf, deep burgundy trousers, and sturdy "
    "dark winter walking boots."
)

CLIPS: list[dict[str, Any]] = [
    {
        "id": "clip01_bus_rennplatz",
        "title": "01 · Arrival at Haltestelle Rennplatz",
        "refs": [REF_HOSTS, REF_ENTRY],
        "omni_refs": [],
        "keyframe_prompt": (
            "Third-person over-the-shoulder gameplay angle (38mm lens, slightly right of "
            "center) at Haltestelle Rennplatz in Bremen-Vahr. A sleek modern German "
            "articulated electric city bus (BSAG Bremen Mercedes-Benz eCitaro G: "
            "pearl-white upper body, bold crimson-red lower band with clean white BSAG "
            "lettering, warm amber LED destination display reading '25 Rennplatz') "
            "kneels at a wet red-brick Bremen sidewalk with open glass sliding-plug "
            "doors. Our protagonist (cobalt-blue knit beanie, glasses, navy peacoat, "
            "striped scarf, burgundy trousers) is caught mid-step stepping out of the "
            "open bus doorway onto the glistening sidewalk beside a minimalist glass "
            "bus shelter with a yellow-and-green German 'H' Haltestelle sign and bare "
            "winter linden trees from Image 2, with the misty green opening of "
            "Galopprennbahn Bremen and white racecourse rails beckoning down the lane "
            "ahead."
        ),
        "omni_prompt": (
            "Single unbroken third-person gameplay camera shot, no scene cuts. The "
            "protagonist steps cleanly down from the open BSAG Line 25 electric bus "
            "doors onto the wet red-brick Bremen sidewalk, pauses half a second to "
            "glance down the tree-lined lane toward the Galopprennbahn entrance, then "
            "walks smoothly forward as the camera glides behind him at third-person "
            "walking speed. Behind him, the pneumatic sliding doors hiss shut and the "
            "red-and-white electric bus pulls smoothly away with a quiet electric motor "
            "hum. Sound design: subtle pneumatic bus door hiss, quiet electric bus whine "
            "pulling away, crisp footsteps on damp brick, cool North-German winter "
            "breeze through bare branches, distant blackbird chirp. No dialogue, no "
            "floating UI or HUD."
        ),
    },
    {
        "id": "clip02_bird_watching",
        "title": "02 · Ostsee Infield Pond Birdwatching",
        "refs": [REF_HOSTS, REF_POND],
        "omni_refs": [],
        "keyframe_prompt": (
            "Intimate third-person over-the-shoulder gameplay shot beside the "
            "Galopprennbahn Ostsee infield pond from Image 2. In the left foreground, "
            "seen from three-quarter back-side profile, our protagonist (cobalt-blue "
            "knit beanie, navy peacoat, striped scarf) stands quietly amidst tall golden "
            "winter reeds holding compact matte-black field binoculars up to his eyes, "
            "peering across the mirror-calm silver-rippled pond. Across the water in "
            "right-center mid-ground, a majestic slender Grey Heron (Ardea cinerea) "
            "stands poised motionless in shallow reeds reflecting in the glassy water, "
            "while a tiny dark Eurasian Blackbird with a bright orange beak perches on "
            "a white wooden post nearby; mist drifts gently across bare birch and pine "
            "trees on the far bank under luminous pale winter clouds."
        ),
        "omni_prompt": (
            "Single unbroken third-person gameplay camera shot, no scene cuts. The camera "
            "gently pushes forward past the protagonist's shoulder as he steadily pans "
            "his matte-black binoculars toward the Grey Heron across the calm reed-lined "
            "pond. Golden winter reeds sway softly in a breeze, concentric water ripples "
            "shimmer around the heron's long legs, the heron slowly cranes its graceful "
            "neck forward and takes one deliberate silent stalk step through the "
            "shallows, and two small birds dart across the misty far treeline. Sound "
            "design: gentle North-German wind rustling dry reeds, soft lapping pond "
            "water, crisp melodic Eurasian blackbird song, distant quiet wingbeat. No "
            "dialogue, no floating UI or HUD."
        ),
    },
    {
        "id": "clip03_useful_plants",
        "title": "03 · Botanical Study Along the Rails",
        "refs": [REF_HOSTS, REF_RAILS],
        "omni_refs": [],
        "keyframe_prompt": (
            "Tactile low-angle third-person gameplay inspection shot along the white "
            "double-tube Galopprennbahn racecourse rails from Image 2. Our protagonist "
            "(cobalt-blue beanie, glasses, navy peacoat, striped scarf, burgundy "
            "trousers) crouches attentively on one knee beside the damp emerald turf "
            "edge, gently cradling and examining a lush, botanically accurate wild "
            "clump of lance-shaped Ribwort Plantain (Plantago lanceolata) with delicate "
            "ribbed dark-green leaves and a tiny seed spike alongside young toothed "
            "Stinging Nettle sprouts glittering with fine winter morning dewdrops. "
            "Crisp foreground botanical detail with shallow stylized bokeh revealing the "
            "curving white track rails, sweeping green infield meadow, and lone dark "
            "Scots pine under golden-silver Bremen winter sunlight."
        ),
        "omni_prompt": (
            "Single unbroken slow-orbiting gameplay inspection shot, no scene cuts. The "
            "camera glides smoothly in a subtle low arc around the crouching "
            "protagonist as he leans closer to examine the dew-kissed Ribwort Plantain "
            "leaves, gently brushing one ribbed leaf tip with his fingers so tiny "
            "sparkling dewdrops tremble and roll off while blades of meadow grass stir "
            "softly in the breeze along the white racecourse rails behind him. Sound "
            "design: delicate rustle of fingertips brushing wet leaves, soft fabric "
            "shift of wool coat, gentle winter meadow breeze, faint distant city hum. "
            "No dialogue, no floating UI or HUD."
        ),
    },
    {
        "id": "clip04_ea_sports_golf",
        "title": "04 · 9-Hole Infield Fairway Approach",
        "refs": [REF_HOSTS, REF_GRANDSTAND, REF_TOWER],
        "omni_refs": [],
        "keyframe_prompt": (
            "Dramatic low-angle EA Sports PGA Tour-style behind-the-golfer gameplay "
            "camera on the lush emerald 9-hole Galopprennbahn Bremen infield fairway. "
            "In lower-center foreground, our protagonist (cobalt-blue knit beanie, "
            "glasses, burgundy trousers, navy peacoat unbuttoned in crisp athletic "
            "balance, gripping a gleaming forged steel 7-iron) is captured at the "
            "exact kinetic moment of pure fairway ball-impact / early follow-through — "
            "a vivid stylized spray of emerald grass blades, tiny turf divot bits, and "
            "fine mist exploding dynamically off the clubface as a bright crisp white "
            "golf ball launches high into the luminous pale-gold Bremen winter sky. "
            "Across the sweeping white-railed racecourse infield in the background rise "
            "the authentic white-painted arched 1907 wooden Grandstand (Image 2) and "
            "the iconic 3-story concrete brutalist Commentator Tower (Image 3) framed "
            "by misty winter trees and a fluttering red golf pin flag in the "
            "right-center distance."
        ),
        "omni_prompt": (
            "Single unbroken dynamic EA Sports-style golf broadcast gameplay shot, no "
            "scene cuts. Starting from the crisp moment of club impact with turf and "
            "mist spraying off the iron, the protagonist completes a smooth balanced "
            "pro follow-through watching his shot soar; the bright white golf ball arcs "
            "smoothly high across the misty Galopprennbahn infield sky toward the "
            "distant green and fluttering red flag in front of the white 1907 wooden "
            "grandstand and concrete commentator tower, as the camera subtly rises and "
            "tracks the ball's majestic flight path over the sweeping meadow. Sound "
            "design: hyper-crisp forged iron golf impact thwack, subtle whoosh of club "
            "and divot spray, exhilarating airy wind rush as the shot climbs, distant "
            "soft breeze across the racecourse. No dialogue, no floating UI or HUD."
        ),
    },
    {
        "id": "clip05_npc_dialogue",
        "title": "05 · GaloppGarten Dialogue with Maren",
        "refs": [REF_HOSTS, REF_GALOPPGARTEN],
        "omni_refs": [],
        "keyframe_prompt": (
            "Prestige cinematic over-the-shoulder RPG dialogue two-shot beside the "
            "white racecourse rails of Galopprennbahn Bremen. Seen over the right "
            "shoulder and cobalt-blue beanie of our protagonist in the left foreground, "
            "we look at Maren — modeled faithfully after the woman on the left in "
            "Image 1 (dark wavy shoulder-length hair, expressive warm face, black "
            "quilted down puffer jacket, cream-and-terracotta woven scarf) — standing "
            "naturally near the white double-tube rails smiling warmly "
            "mid-conversation with an inviting hand gesture. Behind her across the damp "
            "winter meadow sit the unmistakable colorful painted wooden GaloppGarten "
            "circus wagon (Zirkuswagen) and royal-blue Sportgarten shipping container "
            "from Image 2 under soft golden-silver Bremen winter sunlight and bare "
            "copper-tinted trees."
        ),
        "omni_prompt": (
            "Single unbroken cinematic over-the-shoulder RPG dialogue shot, no scene "
            "cuts. The camera holds a gentle breathing Steadicam two-shot over the "
            "blue-beanie protagonist's shoulder as the woman in the black puffer jacket "
            "and cream-and-terracotta scarf speaks warmly and expressively, gesturing "
            "smoothly toward the open meadow and colorful wooden circus wagon behind "
            "her; the protagonist gives a natural attentive nod while fine winter "
            "breath mist curls softly in the crisp air and bare trees sway gently "
            "behind. Sound design: warm naturalistic ambient outdoor acoustics of a "
            "quiet North-German park, gentle meadow breeze, faint distant birdsong, "
            "soft cozy winter atmosphere (no intelligible words, or subtle warm murmur "
            "— leave room for clean subtitle reading). No floating UI or HUD."
        ),
    },
]


def load_gemini_api_key() -> str:
    """Read Gemini API key strictly from ~/.config/gemini-api/config.yaml or GEMINI_API_KEY."""
    config_path = Path.home() / ".config" / "gemini-api" / "config.yaml"
    if config_path.is_file():
        text = config_path.read_text(encoding="utf-8")
        for line in text.splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            match = re.search(r"""api[_-]?key\s*:\s*["']?([^\s"']+)""", stripped, re.I)
            if match:
                return match.group(1)

    env_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if env_key:
        return env_key

    raise RuntimeError(
        "Gemini API key not found in ~/.config/gemini-api/config.yaml or GEMINI_API_KEY."
    )


def redact_secrets(text: str, api_key: str = "") -> str:
    """Strip any accidental API keys or key query parameters from log/error text."""
    cleaned = re.sub(
        r"([?&](?:key|api_key)=)[^&\s]+", r"\1[REDACTED]", text, flags=re.IGNORECASE
    )
    if api_key:
        cleaned = cleaned.replace(api_key, "[REDACTED]")
    return cleaned


def guess_mime_type(path: Path, default: str = "image/jpeg") -> str:
    """Return an image/video MIME type for a file path."""
    mime, _ = mimetypes.guess_type(str(path))
    return mime or default


def select_clips(spec: str) -> list[dict[str, Any]]:
    """Return ordered subset of CLIPS matching 'all' or a comma-separated clip ID list."""
    token = spec.strip()
    if not token or token.lower() == "all":
        return list(CLIPS)

    by_id = {clip["id"]: clip for clip in CLIPS}
    requested = [part.strip() for part in token.split(",") if part.strip()]
    unknown = [cid for cid in requested if cid not in by_id]
    if unknown:
        valid = ", ".join(by_id.keys())
        raise ValueError(f"Unknown clip id(s): {', '.join(unknown)}. Valid: {valid}")
    return [by_id[cid] for cid in requested]


def interactions_headers(api_key: str) -> dict[str, str]:
    """Return standard headers for the Gemini Interactions REST API."""
    return {
        "x-goog-api-key": api_key,
        "Content-Type": "application/json",
        "Api-Revision": API_REVISION,
    }


class ApiRequestError(RuntimeError):
    """HTTP/transport error with secret-redacted message and status code."""

    def __init__(self, status: int | None, message: str) -> None:
        super().__init__(message)
        self.status = status


def http_json(
    url: str,
    *,
    api_key: str,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    extra_headers: dict[str, str] | None = None,
    timeout: int = 120,
) -> dict[str, Any]:
    """Send an authenticated JSON request and return decoded JSON."""
    headers = {"x-goog-api-key": api_key}
    if extra_headers:
        headers.update(extra_headers)
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers.setdefault("Content-Type", "application/json")

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace")[:1200]
        except Exception:
            pass
        msg = redact_secrets(f"HTTP {exc.code} from {url}: {body}", api_key)
        raise ApiRequestError(exc.code, msg) from None
    except urllib.error.URLError as exc:
        msg = redact_secrets(f"Network error calling {url}: {exc.reason}", api_key)
        raise ApiRequestError(None, msg) from None


def http_download_bytes(url: str, *, api_key: str, timeout: int = 180) -> bytes:
    """Download raw bytes from a Gemini API URL using x-goog-api-key header."""
    req = urllib.request.Request(url, headers={"x-goog-api-key": api_key}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace")[:800]
        except Exception:
            pass
        msg = redact_secrets(f"HTTP {exc.code} downloading {url}: {body}", api_key)
        raise ApiRequestError(exc.code, msg) from None
    except urllib.error.URLError as exc:
        msg = redact_secrets(f"Network error downloading {url}: {exc.reason}", api_key)
        raise ApiRequestError(None, msg) from None


def iter_model_output_items(resp: dict[str, Any]) -> list[dict[str, Any]]:
    """Extract content items from model_output steps in an Interactions response."""
    items: list[dict[str, Any]] = []
    for step in resp.get("steps", []):
        if not isinstance(step, dict) or step.get("type") != "model_output":
            continue
        for key in ("content", "parts", "outputs", "items"):
            block = step.get(key)
            if isinstance(block, list):
                items.extend(x for x in block if isinstance(x, dict))
            elif isinstance(block, dict):
                items.append(block)
        if step.get("data") or step.get("uri"):
            items.append(step)

    if not items and isinstance(resp.get("outputs"), list):
        items.extend(x for x in resp["outputs"] if isinstance(x, dict))
    return items
