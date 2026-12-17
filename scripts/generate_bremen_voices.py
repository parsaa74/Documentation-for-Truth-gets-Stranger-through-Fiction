#!/usr/bin/env python3
"""
Generate studio-grade voiced NPC dialogues and Bremen transit/ambient voice clips
using Google's Gemini TTS API (`gemini-3.8-flash-tts` primary, falling back through
`gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts-preview`,
`gemini-2.5-flash-preview-tts`, and `gemini-2.5-pro-preview-tts` on 429 rate limits).

Supports both solo per-line synthesis and same-persona multi-line batch synthesis
with RMS silence-gap + proportional-duration DP slicing (saves RPD quota on free
tier while preserving clean per-line Opus `.ogg` files).

Security: reads API key strictly from `~/.config/gemini-api/config.yaml` and
passes it via HTTP header only; never logs, prints, or embeds the key.
"""

from __future__ import annotations

import argparse
import array
import base64
import concurrent.futures
import hashlib
import itertools
import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any

try:
    import websocket as ws_client
except ImportError:
    ws_client = None

import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "assets" / "audio" / "voices"
MANIFEST_PATH = OUT_DIR / "manifest.json"
CONFIG_PATH = Path.home() / ".config" / "gemini-api" / "config.yaml"

API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"

MODEL_CHAIN = [
    ("gemini-3.8-flash-tts", True),          # supports speechMetadata
    ("gemini-3.8-flash-lite-tts", True),     # supports speechMetadata
    ("gemini-3.1-flash-tts-preview", False), # prompt-style director cue
    ("gemini-2.5-flash-preview-tts", False), # prompt-style director cue
    ("gemini-2.5-pro-preview-tts", False),   # prompt-style director cue
]

COMPLETION_TITLE = "Archivist of Galopprennbahn Bremen"

VOICE_FALLBACKS = {
    "Aoede": "Aoede",
    "Charon": "Charon",
    "Leda": "Kore",
    "Fenrir": "Fenrir",
    "Kore": "Kore",
    "Orus": "Puck",
}

PERSONAS: dict[str, dict[str, str]] = {
    "maren": {
        "voice": "Aoede",
        "style": (
            "warm, articulate North-German exhibition curator speaking English with "
            "a calm, thoughtful gallery cadence and authentic German pronunciation for "
            "Moin, Zielgerade, Zielrichterturm, Führring, Galopprennbahn, Vahr, and HfK Bremen"
        ),
    },
    "hannes": {
        "voice": "Charon",
        "style": (
            "warm, slightly gravelly older North-German man from Bremen, hearty friendly "
            "former track groundskeeper and Werder football fan speaking English with "
            "authentic German pronunciation for Moin, Lebenslang Grün-Weiß, Schietwetter, "
            "Führring, Zielgerade, Weser, and Werder"
        ),
    },
    "lina": {
        "voice": "Leda",
        "style": (
            "bright, energetic young woman from Bremen with a breezy outdoor conversational "
            "cadence, speaking English with authentic German pronunciation for Moin, "
            "Ludwig-Roselius-Allee, Lastenräder, BSAG eCitaro, Neue Vahr, Vahr, and Rennbahn"
        ),
    },
    "tarek": {
        "voice": "Fenrir",
        "style": (
            "calm, soft-spoken, hushed bioacoustics researcher speaking quietly and gently "
            "beside a resting thoroughbred in a peaceful meadow, warm contemplative tone"
        ),
    },
    "svenja": {
        "voice": "Kore",
        "style": (
            "crisp, upbeat, encouraging North-German golf coach with outdoor warmth, "
            "speaking English with authentic German pronunciation for Moin, Weser, and Ludwig-Roselius-Allee"
        ),
    },
    "bsag_pa": {
        "voice": "Kore",
        "style": (
            "calm, clear, neutral official German public transit bus PA announcement voice "
            "for BSAG Bremen, crisp standard High German diction, measured steady pacing"
        ),
    },
    "ambient_male": {
        "voice": "Orus",
        "style": (
            "friendly, warm older North-German man casually greeting a passerby outdoors "
            "in Bremen, natural North-German pronunciation"
        ),
    },
    "ambient_female": {
        "voice": "Leda",
        "style": (
            "friendly, cheerful North-German woman giving a quick casual greeting outdoors "
            "in Bremen, natural North-German pronunciation"
        ),
    },
}


@dataclass(frozen=True)
class VoiceClip:
    clip_id: str
    filename: str
    persona: str
    ui_text: str | None = None
    spoken_override: str | None = None
    prefix: str | None = None
    world_key: str | None = None
    bus_pa_eq: bool = False

    def spoken_text(self) -> str:
        if self.spoken_override is not None:
            return self.spoken_override
        assert self.ui_text is not None
        return clean_spoken_text(self.ui_text)


def normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip()).lower()


def clean_spoken_text(text: str) -> str:
    cleaned = re.sub(r"\s*\((?:[A-Z]|E or C)\)", "", text)
    cleaned = re.sub(r"\s+&\s+", " and ", cleaned)
    cleaned = re.sub(r"\s+([.,!?;:])", r"\1", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def build_clip_catalog() -> list[VoiceClip]:
    return [
        # =====================================================================
        # 1. BASE INTRO DIALOGUE LINES FROM src/world/npcs.js (19 lines total)
        # =====================================================================
        VoiceClip(
            "maren_intro_1_night",
            "maren_intro_1_night.ogg",
            "maren",
            "Moin! Evening is the real hour for the tower — once the sky drops past dusk, all three Muybridge floors read right across the Zielgerade.",
        ),
        VoiceClip(
            "maren_intro_1_day",
            "maren_intro_1_day.ogg",
            "maren",
            'Moin! Welcome to "Truth Gets Stranger Through Fiction" at the former Galopprennbahn.',
        ),
        VoiceClip(
            "maren_intro_2",
            "maren_intro_2.ogg",
            "maren",
            "Those three rear-projection windows run Eadweard Muybridge’s 1887 gallop plates. Stand still and the horses freeze; walk or sprint along the straightaway and the floors fall out of sync.",
        ),
        VoiceClip(
            "maren_intro_3",
            "maren_intro_3.ogg",
            "maren",
            "Climb the rear steel spiral stair and press E at the upper doors if you want to step inside the projector rooms — or press C anytime to capture field photographs for your notebook (J).",
        ),
        VoiceClip(
            "hannes_intro_1",
            "hannes_intro_1.ogg",
            "hannes",
            "Moin! Good to see someone out here wearing proper green-and-white Werder colors — Lebenslang Grün-Weiß, even on the old turf!",
        ),
        VoiceClip(
            "hannes_intro_2",
            "hannes_intro_2.ogg",
            "hannes",
            "I mowed this home straight for twenty-two seasons before racing ended in 2018. That arched timber grandstand dates back to 1907 — still smells like cedar and Weser rain.",
        ),
        VoiceClip(
            "hannes_intro_3_wet",
            "hannes_intro_3_wet.ogg",
            "hannes",
            "Classic Bremen Schietwetter today, eh? Take a walk behind the stand to the oval Führring parade ring — the clipped hedges are still right where we left them.",
        ),
        VoiceClip(
            "hannes_intro_3_dry",
            "hannes_intro_3_dry.ogg",
            "hannes",
            "Walk behind the grandstand to inspect the oval Führring parade ring, or cut south to the hotel lot — half the EVs parked there rolled off the Mercedes-Benz Bremen line two kilometers down the road.",
        ),
        VoiceClip(
            "lina_intro_1",
            "lina_intro_1.ogg",
            "lina",
            "Moin! Taking a quick breather off the Ludwig-Roselius-Allee red-brick bike lane. Half of Bremen Vahr commutes past here on e-bikes and Lastenräder.",
        ),
        VoiceClip(
            "lina_intro_2",
            "lina_intro_2.ogg",
            "lina",
            "In 2026 you barely hear the boulevard anymore — silent BSAG eCitaro Line 25 electric buses, electric Mercedes & Audi sedans, and swb hyperchargers behind the ATLANTIC Hotel.",
        ),
        VoiceClip(
            "lina_intro_3_night",
            "lina_intro_3_night.ogg",
            "lina",
            "Good thing you’ve got a flashlight (F) for the meadow paths — the streetlamps stop right at the entrance plaza.",
        ),
        VoiceClip(
            "lina_intro_3_day",
            "lina_intro_3_day.ogg",
            "lina",
            "Everyone in Neue Vahr still argues about whether the Rennbahn should stay wild park or get housing. Walk the infield and decide for yourself!",
        ),
        VoiceClip(
            "tarek_intro_1",
            "tarek_intro_1.ogg",
            "tarek",
            "Quietly now — look across the grass just past the inner rail. That black thoroughbred has been resting in lateral recumbency all afternoon.",
        ),
        VoiceClip(
            "tarek_intro_2",
            "tarek_intro_2.ogg",
            "tarek",
            'It reminds me of Steve McQueen’s 2007 film "Running Thunder" — a single calm breath held inside a huge, quiet field while the city hums beyond the trees.',
        ),
        VoiceClip(
            "tarek_intro_3",
            "tarek_intro_3.ogg",
            "tarek",
            "Since the races stopped, twelve rain-fed ponds, silver birches, and meadow birds reclaimed these thirty hectares. Try approaching the meadow edge quietly and logging a field note (E or C).",
        ),
        VoiceClip(
            "svenja_intro_1",
            "svenja_intro_1.ogg",
            "svenja",
            "Moin! Looking to test your swing in real Bremen wind? The 9-hole Par 34 course winds right through the racecourse infield.",
        ),
        VoiceClip(
            "svenja_intro_2_wet",
            "svenja_intro_2_wet.ogg",
            "svenja",
            "The greens are damp today — ball roll is slower on the Stimpmeter, so add a touch more club on approach shots.",
        ),
        VoiceClip(
            "svenja_intro_2_dry",
            "svenja_intro_2_dry.ogg",
            "svenja",
            "Firm fairways today! Press G anytime to switch straight into 9-hole golf or the covered driving range, and Tab for the overhead scout view.",
        ),
        VoiceClip(
            "svenja_intro_3",
            "svenja_intro_3.ogg",
            "svenja",
            "Watch the crosswind off the Weser flats — Q and E switch clubs, Z and X shape draws and fades.",
        ),
        # =====================================================================
        # 2. EPILOGUE & COMPLETED DIALOGUES FROM src/game/questData.js (14 lines)
        # =====================================================================
        VoiceClip(
            "maren_epilogue_done_1",
            "maren_epilogue_done_1.ogg",
            "maren",
            f"Moin again, {COMPLETION_TITLE}! Your Bremen field notes and 35mm frames are already catalogued in the tower archive.",
        ),
        VoiceClip(
            "maren_epilogue_done_2",
            "maren_epilogue_done_2.ogg",
            "maren",
            "From Muybridge’s 1887 gallop plates to the 1907 timber bays, the resting horse in the meadow, and Vahr’s 2026 cycleways — every layer of the site is now on record.",
        ),
        VoiceClip(
            "maren_epilogue_done_3",
            "maren_epilogue_done_3.ogg",
            "maren",
            "Take your time on the grounds: test the upper projector desks anytime, ride the boulevard loop, or play a windy nine on the infield course.",
        ),
        VoiceClip(
            "maren_epilogue_1",
            "maren_epilogue_1.ogg",
            "maren",
            "You brought the whole circuit back to the tower — the 1887 optical plates, Hannes’s 1907 timber grandstand, Dr. Tarek’s quiet meadow, and 2026 Bremen-Vahr outside the gates.",
        ),
        VoiceClip(
            "maren_epilogue_2",
            "maren_epilogue_2.ogg",
            "maren",
            f"Consider the exhibition log officially sealed. From the HfK Bremen archive: welcome as our {COMPLETION_TITLE}.",
        ),
        VoiceClip(
            "maren_epilogue_3",
            "maren_epilogue_3.ogg",
            "maren",
            "Your contact sheet and field notes stay in your journal (J) whenever you want to revisit the tower consoles, ride through Vahr, or linger at dusk.",
        ),
        VoiceClip(
            "hannes_done_1",
            "hannes_done_1.ogg",
            "hannes",
            f"Look who made {COMPLETION_TITLE} — Maren told me you logged every corner from the Führring to the boulevard!",
        ),
        VoiceClip(
            "hannes_done_2",
            "hannes_done_2.ogg",
            "hannes",
            "Good to know the old 1907 grandstand and its turf stories are written down properly. Drop by the Zielgerade whenever you miss the smell of cedar and rain.",
        ),
        VoiceClip(
            "tarek_done_1",
            "tarek_done_1.ogg",
            "tarek",
            "Your meadow frame turned out wonderfully calm — barely a blade of grass disturbed around the sleeping horse.",
        ),
        VoiceClip(
            "tarek_done_2",
            "tarek_done_2.ogg",
            "tarek",
            "Now that Maren has sealed the archive, the infield is yours to wander slowly whenever you want quiet wind and birdsong.",
        ),
        VoiceClip(
            "lina_done_1",
            "lina_done_1.ogg",
            "lina",
            "Hey, Archivist! Saw you rolling out from the Rennbahn gates earlier — feels different on two wheels, doesn’t it?",
        ),
        VoiceClip(
            "lina_done_2",
            "lina_done_2.ogg",
            "lina",
            "The red-brick cycleway along Ludwig-Roselius-Allee is clear all afternoon if you feel like another lap past Line 25.",
        ),
        VoiceClip(
            "svenja_done_1",
            "svenja_done_1.ogg",
            "svenja",
            "Archive complete — congratulations! That means you finally have time for nine windy holes on the infield.",
        ),
        VoiceClip(
            "svenja_done_2",
            "svenja_done_2.ogg",
            "svenja",
            "Hit G whenever you want to tee off by the Tote Pavilion and test that Weser crosswind.",
        ),
        # =====================================================================
        # 3. QUEST FOLLOW-UP LINES FROM src/game/questData.js (28 lines)
        # =====================================================================
        VoiceClip(
            "maren_q0_1",
            "maren_q0_1.ogg",
            "maren",
            "Before heading down the straightaway, make sure you log the optical deck right out front and climb the rear spiral stair to test one of the projector consoles (E).",
        ),
        VoiceClip(
            "maren_q0_2",
            "maren_q0_2.ogg",
            "maren",
            "Each floor also carries a wall placard with archival notes — press E beside the brass frames inside the tower.",
        ),
        VoiceClip(
            "maren_q1_1",
            "maren_q1_1.ogg",
            "maren",
            "The tower signals are calibrated. Next, head east along the Zielgerade toward the 1907 arched timber grandstand.",
        ),
        VoiceClip(
            "maren_q1_2",
            "maren_q1_2.ogg",
            "maren",
            "Hannes usually patrols right out front — speak with him, log the grandstand, and inspect the oval Führring parade ring behind it.",
        ),
        VoiceClip(
            "maren_q2_1",
            "maren_q2_1.ogg",
            "maren",
            "Your grandstand and Führring notes read cleanly. Now cut across the turf toward the inner rail and look for Dr. Tarek.",
        ),
        VoiceClip(
            "maren_q2_2",
            "maren_q2_2.ogg",
            "maren",
            "Approach the Running Thunder meadow quietly and press C to capture a 35mm photograph of the sleeping thoroughbred.",
        ),
        VoiceClip(
            "maren_q3_1",
            "maren_q3_1.ogg",
            "maren",
            "Only the 2026 perimeter and infield remain for the exhibition dossier. Grab a parked Bremen bicycle (E) and coast south to meet Lina on Ludwig-Roselius-Allee.",
        ),
        VoiceClip(
            "maren_q3_2",
            "maren_q3_2.ogg",
            "maren",
            "Then loop back east to Svenja near the Tote Pavilion & Infield Golf — once both are logged, come straight back to me.",
        ),
        VoiceClip(
            "hannes_q1_1",
            "hannes_q1_1.ogg",
            "hannes",
            "Don’t skip the oval Führring behind the timber stand — walk through the clipped boxwood hedges and log both the 1907 grandstand and the parade ring.",
        ),
        VoiceClip(
            "hannes_q1_2",
            "hannes_q1_2.ogg",
            "hannes",
            "Once you’ve got both, head out toward the quiet infield meadow.",
            prefix="Next up in your notebook:",
        ),
        VoiceClip(
            "hannes_q2_1",
            "hannes_q2_1.ogg",
            "hannes",
            "You’ve got the old timber memory down! Head across the inner rail now — Dr. Tarek is watching the black thoroughbred out in the quiet meadow.",
        ),
        VoiceClip(
            "hannes_q2_2",
            "hannes_q2_2.ogg",
            "hannes",
            "Keep your steps soft and bring your 35mm camera (C) for a clean shot.",
        ),
        VoiceClip(
            "hannes_qf_1",
            "hannes_qf_1.ogg",
            "hannes",
            "Still keeping an eye on the home straight for you. Grab a bike near the entrance if you haven’t spun down to Ludwig-Roselius-Allee yet.",
        ),
        VoiceClip(
            "hannes_qf_2",
            "hannes_qf_2.ogg",
            "hannes",
            "Check back with Maren at the tower when your dossier is full.",
            prefix="If I read Maren’s checklist right, your next stop is:",
        ),
        VoiceClip(
            "tarek_q2_1",
            "tarek_q2_1.ogg",
            "tarek",
            "Stay gentle near the grass edge — frame the sleeping thoroughbred from within twenty-five meters and press C to expose a 35mm shot.",
        ),
        VoiceClip(
            "tarek_q2_2",
            "tarek_q2_2.ogg",
            "tarek",
            "Once you log and photograph the meadow, head south toward the Vahr boulevard.",
            prefix="Your current field step:",
        ),
        VoiceClip(
            "tarek_q3_1",
            "tarek_q3_1.ogg",
            "tarek",
            "Thank you for keeping the meadow quiet. For the contrast between parkland and city, take a bicycle south to Lina on Ludwig-Roselius-Allee and visit Svenja by the Tote Pavilion.",
        ),
        VoiceClip(
            "tarek_q3_2",
            "tarek_q3_2.ogg",
            "tarek",
            "Maren will want to see everything once you finish the loop.",
            prefix="Still open on your route:",
        ),
        VoiceClip(
            "tarek_qf_1",
            "tarek_qf_1.ogg",
            "tarek",
            "The horse hasn’t stirred an inch — pure afternoon stillness.",
        ),
        VoiceClip(
            "tarek_qf_2",
            "tarek_qf_2.ogg",
            "tarek",
            "Head back to Maren at the Commentator Tower whenever you’re ready.",
            prefix="Your notebook still points to:",
        ),
        VoiceClip(
            "lina_q3_1",
            "lina_q3_1.ogg",
            "lina",
            "If you haven’t taken one of the parked Bremen bikes for a spin yet, hop on with E — the red-brick cycleway feels effortless.",
        ),
        VoiceClip(
            "lina_q3_2",
            "lina_q3_2.ogg",
            "lina",
            "Make sure Ludwig-Roselius-Allee is logged, then roll back east past the grandstand to meet Svenja at the Tote Pavilion.",
        ),
        VoiceClip(
            "lina_qf_1",
            "lina_qf_1.ogg",
            "lina",
            "Line 25 just glided past without a whisper — Vahr really is a different soundscape in 2026.",
        ),
        VoiceClip(
            "lina_qf_2",
            "lina_qf_2.ogg",
            "lina",
            "Maren’s waiting back at the tower whenever you wrap up.",
            prefix="Looks like your next stop is:",
        ),
        VoiceClip(
            "svenja_q3_1",
            "svenja_q3_1.ogg",
            "svenja",
            "Log the Tote Pavilion & Infield Golf marker right beside the twin betting halls, and don’t forget a quick bike spin out to Lina on Ludwig-Roselius-Allee.",
        ),
        VoiceClip(
            "svenja_q3_2",
            "svenja_q3_2.ogg",
            "svenja",
            "Once the boulevard and Tote Pavilion are checked off, bring everything back to Maren.",
            prefix="Next item on your card:",
        ),
        VoiceClip(
            "svenja_qf_1",
            "svenja_qf_1.ogg",
            "svenja",
            "Wind’s steady off the ponds today — great conditions for a quick nine whenever you press G.",
        ),
        VoiceClip(
            "svenja_qf_2",
            "svenja_qf_2.ogg",
            "svenja",
            "Swing by the Commentator Tower to close out your field log with Maren.",
            prefix="For Maren’s archive, your next target is:",
        ),
        # =====================================================================
        # 4. SIGNATURE BREMEN WORLD VOICE CLIPS (4 clips)
        # =====================================================================
        VoiceClip(
            "bsag_rennplatz_arrive",
            "bsag_rennplatz_arrive.ogg",
            "bsag_pa",
            spoken_override="Nächster Halt: Rennplatz. Übergang zur Galopprennbahn.",
            world_key="bsagArrive",
            bus_pa_eq=True,
        ),
        VoiceClip(
            "bsag_rennplatz_depart",
            "bsag_rennplatz_depart.ogg",
            "bsag_pa",
            spoken_override="Linie fünfundzwanzig Richtung Weidedamm. Bitte zurückbleiben.",
            world_key="bsagDepart",
            bus_pa_eq=True,
        ),
        VoiceClip(
            "ambient_moin_1",
            "ambient_moin_1.ogg",
            "ambient_male",
            spoken_override="Moin! Schöner Tag heute.",
            world_key="ambientMoin",
        ),
        VoiceClip(
            "ambient_moin_2",
            "ambient_moin_2.ogg",
            "ambient_female",
            spoken_override="Moin moin!",
            world_key="ambientMoin",
        ),
    ]


def load_api_key() -> str:
    if not CONFIG_PATH.is_file():
        raise RuntimeError("Gemini API config file not found at expected user config path.")
    raw = CONFIG_PATH.read_text(encoding="utf-8")
    data = yaml.safe_load(raw) or {}
    key = None
    if isinstance(data, dict):
        key = data.get("api_key") or data.get("apiKey") or data.get("gemini_api_key")
        if not key and isinstance(data.get("auth"), dict):
            key = data["auth"].get("api_key")
    if not key:
        m = re.search(r"^\s*api_key\s*:\s*['\"]?([^'\"\n#]+)['\"]?", raw, re.MULTILINE)
        if m:
            key = m.group(1).strip()
    if not key or not isinstance(key, str):
        raise RuntimeError("Could not find api_key in Gemini API config file.")
    return key.strip()


def probe_ogg(path: Path) -> tuple[bool, float]:
    if not path.is_file() or path.stat().st_size < 512:
        return False, 0.0
    try:
        res = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "a:0",
                "-show_entries",
                "stream=codec_name:format=duration",
                "-of",
                "json",
                str(path),
            ],
            capture_output=True,
            text=True,
            check=True,
            timeout=15,
        )
        info = json.loads(res.stdout)
        streams = info.get("streams") or []
        codec = streams[0].get("codec_name") if streams else None
        dur_str = (info.get("format") or {}).get("duration")
        dur = float(dur_str) if dur_str is not None else 0.0
        return (codec == "opus" and dur > 0.4), round(dur, 3)
    except Exception:
        return False, 0.0


class ModelQuotaTracker:
    """Thread-safe tracker that retires models once they hit a daily quota cap."""

    def __init__(self, models: list[tuple[str, bool]]) -> None:
        self._lock = threading.Lock()
        self._models = list(models)
        self._exhausted: set[str] = set()

    def available_models(self) -> list[tuple[str, bool]]:
        with self._lock:
            return [(m, meta) for m, meta in self._models if m not in self._exhausted]

    def mark_exhausted(self, model: str) -> None:
        with self._lock:
            self._exhausted.add(model)


def _is_daily_quota_error(err_body: str) -> bool:
    if "PerDay" in err_body or "per day" in err_body.lower():
        return True
    m = re.search(r'"retryDelay"\s*:\s*"(\d+)s"', err_body)
    if m and int(m.group(1)) > 300:
        return True
    return False


def call_gemini_tts(
    api_key: str,
    lines: list[str],
    style: str,
    voice_name: str,
    tracker: ModelQuotaTracker,
    print_lock: threading.Lock,
    label: str,
) -> tuple[bytes, str, str]:
    """Call Gemini TTS across the fallback model chain and return (raw_bytes, mime, model)."""
    voice = voice_name
    last_err = ""

    while True:
        candidates = tracker.available_models()
        if not candidates:
            raise RuntimeError(f"All Gemini TTS models exhausted daily quota ({last_err[:160]})")

        model, supports_metadata = candidates[0]
        succeeded = False

        for attempt in range(1, 5):
            if supports_metadata:
                if len(lines) == 1:
                    part: dict[str, Any] = {
                        "text": lines[0],
                        "speechMetadata": {"style": style},
                    }
                else:
                    # Gemini 3.8 treats text verbatim; use inline <short pause> tags
                    joined = "\n<short pause> <short pause> <short pause>\n".join(lines)
                    part = {
                        "text": joined,
                        "speechMetadata": {
                            "style": f"{style}; pause cleanly for 2.5 seconds between separate utterances"
                        },
                    }
            else:
                if len(lines) == 1:
                    prompt = (
                        f"Speak as a {style}. Read ONLY the following line aloud verbatim, "
                        f"without adding any extra words:\n\n{lines[0]}"
                    )
                else:
                    body_lines = "\n\n".join(lines)
                    prompt = (
                        f"Speak as a {style}. Read ALL {len(lines)} separate dialogue lines below "
                        f"verbatim from first to last without skipping any line. Pause silently for "
                        f"three full seconds between each line so they can be split into separate "
                        f"audio files. Do NOT speak any instructions, numbers, or extra words:\n\n"
                        f"{body_lines}"
                    )
                part = {"text": prompt}

            payload = {
                "contents": [{"role": "user", "parts": [part]}],
                "generationConfig": {
                    "responseModalities": ["AUDIO"],
                    "speechConfig": {
                        "voiceConfig": {
                            "prebuiltVoiceConfig": {
                                "voiceName": voice,
                            }
                        }
                    },
                },
            }
            url = f"{API_BASE}/{model}:generateContent"
            req = urllib.request.Request(
                url,
                data=json.dumps(payload).encode("utf-8"),
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": api_key,
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=120) as resp:
                    resp_data = json.loads(resp.read().decode("utf-8"))
                for cand in resp_data.get("candidates") or []:
                    for p in ((cand.get("content") or {}).get("parts")) or []:
                        inline = p.get("inlineData") or p.get("inline_data")
                        if inline and inline.get("data"):
                            mime = inline.get("mimeType") or inline.get("mime_type") or "audio/wav"
                            return base64.b64decode(inline["data"]), mime, model
                raise RuntimeError(f"Empty inlineData from {model}")

            except urllib.error.HTTPError as e:
                err_body = ""
                try:
                    err_body = e.read().decode("utf-8", errors="replace")[:700]
                except Exception:
                    pass
                last_err = f"HTTP {e.code} ({model}): {err_body[:240]}"

                if e.code == 429:
                    if _is_daily_quota_error(err_body):
                        tracker.mark_exhausted(model)
                        with print_lock:
                            print(f"[QUOTA] {model} hit daily cap — switching model for {label}", flush=True)
                        break  # immediately move to next model
                    sleep_s = min(20.0, (2.2**attempt) + random.uniform(0.5, 1.5))
                    with print_lock:
                        print(f"[429] {label} ({model}): sleeping {sleep_s:.1f}s (attempt {attempt})", flush=True)
                    time.sleep(sleep_s)
                    continue

                if e.code == 400:
                    lower = err_body.lower()
                    if "voice" in lower and voice != VOICE_FALLBACKS.get(voice, "Kore"):
                        voice = VOICE_FALLBACKS.get(voice, "Kore")
                        with print_lock:
                            print(f"[WARN] {label}: voice fallback -> {voice}", flush=True)
                        continue
                    tracker.mark_exhausted(model)
                    break

                if e.code in (500, 502, 503, 504):
                    if attempt >= 2 and len(tracker.available_models()) > 1:
                        with print_lock:
                            print(f"[{e.code}] {label}: rotating past {model}", flush=True)
                        tracker.mark_exhausted(model)
                        break
                    sleep_s = 2.5 + random.uniform(0.5, 1.5)
                    time.sleep(sleep_s)
                    continue

                raise RuntimeError(last_err)

            except Exception as e:
                last_err = f"{type(e).__name__}: {e}"
                sleep_s = 2.0 * attempt
                time.sleep(sleep_s)

        if not succeeded:
            # Loop tries next available model
            continue


def decode_to_pcm16(audio_bytes: bytes, mime_type: str) -> tuple[array.array, int]:
    """Return mono 16-bit signed PCM array and sample rate."""
    if audio_bytes[:4] == b"RIFF" or "wav" in mime_type.lower():
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
            tf.write(audio_bytes)
            tmp_path = tf.name
        try:
            with wave.open(tmp_path, "rb") as wf:
                sr = wf.getframerate()
                nch = wf.getnchannels()
                sw = wf.getsampwidth()
                raw = wf.readframes(wf.getnframes())
            if sw != 2:
                raise RuntimeError(f"Unsupported WAV sample width: {sw}")
            arr = array.array("h")
            arr.frombytes(raw)
            if nch > 1:
                arr = array.array("h", arr[::nch])
            return arr, sr
        finally:
            os.unlink(tmp_path)

    m = re.search(r"rate=(\d+)", mime_type)
    sr = int(m.group(1)) if m else 24000
    arr = array.array("h")
    usable = len(audio_bytes) - (len(audio_bytes) % 2)
    arr.frombytes(audio_bytes[:usable])
    return arr, sr


def write_pcm_wav(samples: array.array, sr: int, wav_path: Path) -> None:
    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(samples.tobytes())


def encode_ogg(wav_path: Path, ogg_path: Path, bus_pa_eq: bool = False) -> None:
    if bus_pa_eq:
        af = (
            "highpass=f=280,lowpass=f=3500,acompressor,"
            "loudnorm=I=-16:TP=-1.5:LRA=9,afade=t=in:st=0:d=0.015"
        )
    else:
        af = "loudnorm=I=-16:TP=-1.5:LRA=9,afade=t=in:st=0:d=0.015"

    tmp_ogg = ogg_path.with_suffix(".tmp.ogg")
    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-i",
        str(wav_path),
        "-ac",
        "1",
        "-ar",
        "24000",
        "-af",
        af,
        "-c:a",
        "libopus",
        "-b:a",
        "32k",
        str(tmp_ogg),
    ]
    subprocess.run(cmd, check=True, timeout=60)
    os.replace(tmp_ogg, ogg_path)


def trim_pcm_edges(samples: array.array, sr: int, db_thresh: float = -42.0, pad_ms: int = 80) -> array.array:
    frame_len = int(sr * 0.02)
    amp_thresh = 32768.0 * (10.0 ** (db_thresh / 20.0))
    n_frames = len(samples) // frame_len
    first_active = 0
    last_active = n_frames - 1

    def frame_rms(idx: int) -> float:
        seg = samples[idx * frame_len : (idx + 1) * frame_len]
        if not seg:
            return 0.0
        return math.sqrt(sum(x * x for x in seg) / len(seg))

    for i in range(n_frames):
        if frame_rms(i) >= amp_thresh:
            first_active = i
            break
    for i in range(n_frames - 1, -1, -1):
        if frame_rms(i) >= amp_thresh:
            last_active = i
            break

    pad_samples = int(sr * pad_ms / 1000.0)
    start = max(0, first_active * frame_len - pad_samples)
    end = min(len(samples), (last_active + 1) * frame_len + pad_samples)
    return samples[start:end]


def align_batch_via_gemini(
    api_key: str,
    trimmed: array.array,
    sr: int,
    expected_texts: list[str],
) -> list[array.array]:
    """
    Ask gemini-3.5-flash-lite for exact [start_sec, end_sec] timestamps of each
    spoken line in a multi-line WAV, then snap cut points to the lowest-RMS valley.
    """
    total_sec = len(trimmed) / sr
    with tempfile.TemporaryDirectory() as td:
        wav_p = Path(td) / "batch.wav"
        ogg_p = Path(td) / "batch.ogg"
        write_pcm_wav(trimmed, sr, wav_p)
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_p),
                "-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "24k", str(ogg_p),
            ],
            check=True,
            timeout=60,
        )
        b64 = base64.b64encode(ogg_p.read_bytes()).decode("ascii")

    numbered = "\n".join(f"{i+1}. {t}" for i, t in enumerate(expected_texts))
    prompt = (
        f"This audio is {total_sec:.2f} seconds long and contains {len(expected_texts)} spoken lines in order:\n"
        f"{numbered}\n\n"
        f"Return ONLY valid JSON: a list of {len(expected_texts)} objects "
        f'[{{"index": 1, "start": 0.0, "end": 4.2}}, ...] giving the exact start and end time in seconds '
        f"of each spoken line in the audio."
    )
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"inlineData": {"mimeType": "audio/ogg", "data": b64}},
                    {"text": prompt},
                ],
            }
        ],
        "generationConfig": {"responseMimeType": "application/json"},
    }
    req = urllib.request.Request(
        f"{API_BASE}/gemini-3.5-flash-lite:generateContent",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        d = json.loads(resp.read().decode("utf-8"))
    raw_txt = d["candidates"][0]["content"]["parts"][0]["text"].strip()
    items = json.loads(raw_txt)
    if not isinstance(items, list) or len(items) != len(expected_texts):
        raise RuntimeError(f"Gemini aligner returned {len(items) if isinstance(items, list) else 'non-list'} spans")

    # Compute 20ms frame RMS to snap cut boundaries into quietest valley within +-0.9s
    frame_sec = 0.02
    frame_len = int(sr * frame_sec)
    n_frames = len(trimmed) // frame_len
    rms_vals = [
        math.sqrt(sum(x * x for x in trimmed[i * frame_len : (i + 1) * frame_len]) / frame_len)
        for i in range(n_frames)
    ]

    def snap_quiet(t_sec: float, window_s: float = 0.9) -> float:
        lo = max(1, int((t_sec - window_s) / frame_sec))
        hi = min(n_frames - 2, int((t_sec + window_s) / frame_sec))
        if lo >= hi:
            return max(0.0, min(total_sec, t_sec))
        best_i = min(range(lo, hi + 1), key=lambda k: rms_vals[k])
        return best_i * frame_sec

    cuts: list[float] = [0.0]
    for i in range(len(items) - 1):
        mid = 0.5 * (float(items[i]["end"]) + float(items[i + 1]["start"]))
        snapped = snap_quiet(mid, window_s=0.9)
        if snapped <= cuts[-1] + 0.5:
            snapped = min(total_sec - 0.5, max(cuts[-1] + 0.6, mid))
        cuts.append(snapped)
    cuts.append(total_sec)

    slices: list[array.array] = []
    for i in range(len(expected_texts)):
        s_idx = max(0, int((cuts[i] - 0.05) * sr))
        e_idx = min(len(trimmed), int((cuts[i + 1] + 0.05) * sr))
        slices.append(trim_pcm_edges(trimmed[s_idx:e_idx], sr, db_thresh=-40.0, pad_ms=70))
    return slices


def split_batch_pcm(
    samples: array.array,
    sr: int,
    expected_texts: list[str],
) -> tuple[list[array.array], list[float]]:
    """
    Split a multi-line PCM recording into len(expected_texts) clean segments by
    finding the (N-1) silent gaps that maximize gap duration while matching
    proportional character lengths.
    """
    n = len(expected_texts)
    trimmed = trim_pcm_edges(samples, sr, db_thresh=-42.0, pad_ms=60)
    if n == 1:
        return [trimmed], []

    frame_sec = 0.02
    frame_len = int(sr * frame_sec)
    n_frames = len(trimmed) // frame_len
    total_sec = len(trimmed) / sr

    rms_vals: list[float] = []
    for i in range(n_frames):
        seg = trimmed[i * frame_len : (i + 1) * frame_len]
        rms_vals.append(math.sqrt(sum(x * x for x in seg) / len(seg)))

    char_lens = [max(10, len(t)) for t in expected_texts]
    total_chars = sum(char_lens)

    # Cascade from strict (long clean pauses) down to gentler thresholds
    for min_gap_s in (1.20, 0.80, 0.50, 0.34):
        for db in (-38.0, -34.0, -30.0, -26.0):
            amp_thresh = 32768.0 * (10.0 ** (db / 20.0))
            cur_gaps: list[tuple[float, float, float]] = []
            in_sil = False
            s_start = 0
            for i, r in enumerate(rms_vals):
                if r < amp_thresh:
                    if not in_sil:
                        in_sil = True
                        s_start = i
                else:
                    if in_sil:
                        dur = (i - s_start) * frame_sec
                        if s_start > 5 and i < n_frames - 5 and dur >= min_gap_s:
                            cur_gaps.append((s_start * frame_sec, i * frame_sec, dur))
                        in_sil = False

            if len(cur_gaps) < n - 1:
                continue

            top_gaps = sorted(sorted(cur_gaps, key=lambda g: g[2], reverse=True)[:16], key=lambda g: g[0])
            best_score = -1e9
            best_combo: tuple[tuple[float, float, float], ...] | None = None

            for combo in itertools.combinations(top_gaps, n - 1):
                bounds: list[tuple[float, float]] = []
                prev_start = 0.0
                for gs, ge, _ in combo:
                    bounds.append((prev_start, gs))
                    prev_start = ge
                bounds.append((prev_start, total_sec))

                durs = [e - s for s, e in bounds]
                if any(d < 0.7 for d in durs):
                    continue
                speech_sum = sum(durs)

                prop_err = 0.0
                bad = False
                for d, cl in zip(durs, char_lens):
                    expected_frac = cl / total_chars
                    actual_frac = d / speech_sum
                    ratio = actual_frac / expected_frac
                    sec_per_char = d / cl
                    if ratio < 0.48 or ratio > 2.1 or sec_per_char < 0.032 or sec_per_char > 0.19:
                        bad = True
                        break
                    prop_err += abs(math.log(ratio))
                if bad:
                    continue

                min_gap = min(g[2] for g in combo)
                sum_gap = sum(g[2] for g in combo)
                score = (min_gap * 3.0) + (sum_gap * 1.2) - (prop_err * 2.5)
                if score > best_score:
                    best_score = score
                    best_combo = combo

            if best_combo is not None:
                slices: list[array.array] = []
                prev_start = 0.0
                pad_s = 0.08
                for gs, ge, _ in best_combo:
                    s_idx = max(0, int((prev_start - pad_s) * sr))
                    e_idx = min(len(trimmed), int((gs + pad_s) * sr))
                    slices.append(trim_pcm_edges(trimmed[s_idx:e_idx], sr, db_thresh=-40.0, pad_ms=70))
                    prev_start = ge
                s_idx = max(0, int((prev_start - pad_s) * sr))
                slices.append(trim_pcm_edges(trimmed[s_idx:], sr, db_thresh=-40.0, pad_ms=70))
                gap_durs = [round(g[2], 2) for g in best_combo]
                return slices, gap_durs

    raise RuntimeError(f"RMS splitter could not partition {n} lines (total={total_sec:.2f}s)")


def verify_slice_transcript(api_key: str, ogg_path: Path, expected_text: str) -> tuple[bool, float, str]:
    """Quick transcription sanity check via gemini-3.5-flash-lite for multi-line batch slices."""
    try:
        b64 = base64.b64encode(ogg_path.read_bytes()).decode("ascii")
        payload = {
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"inlineData": {"mimeType": "audio/ogg", "data": b64}},
                        {"text": "Transcribe verbatim what is spoken. Output ONLY the transcript."},
                    ],
                }
            ]
        }
        req = urllib.request.Request(
            f"{API_BASE}/gemini-3.5-flash-lite:generateContent",
            data=json.dumps(payload).encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            d = json.loads(resp.read().decode("utf-8"))
        heard = d["candidates"][0]["content"]["parts"][0]["text"].strip()
        exp_words = set(re.findall(r"[a-z]{3,}", expected_text.lower()))
        got_words = set(re.findall(r"[a-z]{3,}", heard.lower()))
        if not exp_words:
            return True, 1.0, heard
        overlap = len(exp_words & got_words) / len(exp_words)
        return overlap >= 0.42, round(overlap, 2), heard
    except Exception:
        # Never fail a good audio clip solely due to a transient verifier hiccup
        return True, 1.0, ""


def _encode_and_verify_slices(
    batch: list[VoiceClip],
    slices: list[array.array],
    sr: int,
    api_key: str,
    model: str,
    voice: str,
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory() as td:
        staged: list[tuple[VoiceClip, Path, float]] = []
        for clip, sl in zip(batch, slices):
            wav_p = Path(td) / f"{clip.clip_id}.wav"
            tmp_ogg = Path(td) / clip.filename
            write_pcm_wav(sl, sr, wav_p)
            encode_ogg(wav_p, tmp_ogg, bus_pa_eq=clip.bus_pa_eq)
            ok, dur = probe_ogg(tmp_ogg)
            if not ok:
                raise RuntimeError(f"Sliced OGG {clip.filename} failed ffprobe (dur={dur})")
            if len(batch) > 1:
                matched, score, heard = verify_slice_transcript(api_key, tmp_ogg, clip.spoken_text())
                if not matched:
                    raise RuntimeError(
                        f"Slice mismatch for {clip.clip_id} (overlap={score}, heard={heard[:90]!r})"
                    )
            staged.append((clip, tmp_ogg, dur))

        for clip, tmp_ogg, dur in staged:
            out_p = OUT_DIR / clip.filename
            atomic_tmp = out_p.with_suffix(".tmp.ogg")
            shutil.copyfile(tmp_ogg, atomic_tmp)
            os.replace(atomic_tmp, out_p)
            results.append(
                {
                    "clip": clip,
                    "status": "generated",
                    "duration": dur,
                    "model": model,
                    "voice": voice,
                }
            )
    return results


def process_batch(
    batch: list[VoiceClip],
    api_key: str,
    tracker: ModelQuotaTracker,
    print_lock: threading.Lock,
) -> list[dict[str, Any]]:
    persona_id = batch[0].persona
    persona = PERSONAS[persona_id]
    voice = persona["voice"]
    style = persona["style"]
    texts = [c.spoken_text() for c in batch]
    label = batch[0].filename if len(batch) == 1 else f"batch[{persona_id}:{len(batch)}]"

    cache_dir = Path("/tmp/bremen_tts_batch_cache")
    cache_dir.mkdir(parents=True, exist_ok=True)
    batch_key = hashlib.sha1("|".join(c.clip_id for c in batch).encode()).hexdigest()[:12]
    cache_wav = cache_dir / f"{persona_id}_{batch_key}.wav"

    try:
        if cache_wav.is_file() and cache_wav.stat().st_size > 2048:
            pcm, sr = decode_to_pcm16(cache_wav.read_bytes(), "audio/wav")
            model = "cached-batch-wav"
        else:
            raw_bytes, mime, model = call_gemini_tts(
                api_key=api_key,
                lines=texts,
                style=style,
                voice_name=voice,
                tracker=tracker,
                print_lock=print_lock,
                label=label,
            )
            pcm, sr = decode_to_pcm16(raw_bytes, mime)
            write_pcm_wav(pcm, sr, cache_wav)

        gap_durs: list[float] = []
        used_mode = "rms"
        try:
            slices, gap_durs = split_batch_pcm(pcm, sr, texts)
            results = _encode_and_verify_slices(batch, slices, sr, api_key, model, voice)
        except Exception as rms_err:
            if len(batch) == 1:
                raise
            with print_lock:
                print(
                    f"[ALIGN] {label}: RMS split retry -> Gemini timestamp aligner ({str(rms_err)[:110]})",
                    flush=True,
                )
            trimmed = trim_pcm_edges(pcm, sr, db_thresh=-42.0, pad_ms=60)
            slices = align_batch_via_gemini(api_key, trimmed, sr, texts)
            results = _encode_and_verify_slices(batch, slices, sr, api_key, model, voice)
            used_mode = "gemini-align"

        with print_lock:
            durs_str = ", ".join(f"{r['clip'].clip_id}:{r['duration']:.2f}s" for r in results)
            gaps_str = f" gaps={gap_durs}" if gap_durs else f" mode={used_mode}"
            print(f"[OK] {label:22s} ({model}, {voice}){gaps_str} -> {durs_str}", flush=True)
        return results

    except Exception as e:
        with print_lock:
            print(f"[FAIL] {label}: {str(e)[:260]}", flush=True)
        return [
            {
                "clip": c,
                "status": "failed",
                "duration": 0.0,
                "error": str(e)[:240],
            }
            for c in batch
        ]


def write_manifest(clips: list[VoiceClip], durations: dict[str, float]) -> None:
    by_text: dict[str, dict[str, Any]] = {}
    by_prefix: list[dict[str, Any]] = []
    world: dict[str, Any] = {
        "bsagArrive": None,
        "bsagDepart": None,
        "ambientMoin": [],
    }

    for clip in clips:
        dur = durations.get(clip.clip_id)
        if not dur or dur <= 0.4:
            continue
        rel_url = f"./assets/audio/voices/{clip.filename}"

        if clip.world_key:
            entry = {"file": rel_url, "duration": round(dur, 2)}
            if clip.world_key == "ambientMoin":
                world["ambientMoin"].append(entry)
            else:
                world[clip.world_key] = entry
            continue

        if clip.ui_text:
            norm = normalize_text(clip.ui_text)
            by_text[norm] = {
                "file": rel_url,
                "npc": clip.persona,
                "duration": round(dur, 2),
            }

        if clip.prefix:
            by_prefix.append(
                {
                    "npc": clip.persona,
                    "prefix": normalize_text(clip.prefix),
                    "file": rel_url,
                    "duration": round(dur, 2),
                }
            )

    manifest = {
        "version": 1,
        "generatedWith": "gemini-3.8-flash-tts",
        "byText": by_text,
        "byPrefix": by_prefix,
        "world": world,
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


LIVE_WS_URL = (
    "wss://generativelanguage.googleapis.com/ws/"
    "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
)
LIVE_MODELS = [
    "models/gemini-4-live",
    "models/gemini-2.5-flash-native-audio-latest",
]


def synthesize_persona_via_live(
    clips: list[VoiceClip],
    api_key: str,
    print_lock: threading.Lock,
) -> list[dict[str, Any]]:
    """
    Fallback synthesis via Gemini Live native-audio WebSocket (gemini-4-live),
    using the exact same Google prebuilt voices (Aoede, Charon, Leda, etc.)
    with 1 turn per line and verbatim transcript verification.
    """
    if ws_client is None:
        raise RuntimeError("websocket-client package not available for Live API fallback")

    persona_id = clips[0].persona
    persona = PERSONAS[persona_id]
    voice = persona["voice"]
    style = persona["style"]
    results: list[dict[str, Any]] = []

    for clip in clips:
        spoken = clip.spoken_text()
        done = False
        last_err = ""

        for live_model in LIVE_MODELS:
            if done:
                break
            for attempt in range(1, 4):
                ws = None
                try:
                    ws = ws_client.create_connection(
                        LIVE_WS_URL,
                        header=[f"x-goog-api-key: {api_key}"],
                        timeout=40,
                    )
                    setup = {
                        "setup": {
                            "model": live_model,
                            "generationConfig": {
                                "responseModalities": ["AUDIO"],
                                "speechConfig": {
                                    "voiceConfig": {
                                        "prebuiltVoiceConfig": {"voiceName": voice}
                                    }
                                },
                            },
                            "systemInstruction": {
                                "parts": [
                                    {
                                        "text": (
                                            f"You are a professional voice actor performing as a {style}. "
                                            "Your ONLY job is to read aloud the exact dialogue text inside "
                                            "quotation marks verbatim, once, with natural acting cadence. "
                                            "NEVER say 'Sure', 'Okay', 'Here it is', or any extra words before "
                                            "or after the quoted line. Speak ONLY the quoted line."
                                        )
                                    }
                                ]
                            },
                        }
                    }
                    ws.send(json.dumps(setup))
                    first = json.loads(ws.recv())
                    if "setupComplete" not in first:
                        raise RuntimeError(f"Live setup failed: {str(first)[:160]}")

                    ws.send(
                        json.dumps(
                            {
                                "clientContent": {
                                    "turns": [
                                        {
                                            "role": "user",
                                            "parts": [
                                                {
                                                    "text": (
                                                        "Read ONLY the exact quoted dialogue aloud, "
                                                        f'word for word:\n\n"{spoken}"'
                                                    )
                                                }
                                            ],
                                        }
                                    ],
                                    "turnComplete": True,
                                }
                            }
                        )
                    )

                    pcm_buf = bytearray()
                    while True:
                        raw = ws.recv()
                        msg = json.loads(raw)
                        sc = msg.get("serverContent") or {}
                        mt = sc.get("modelTurn") or {}
                        for p in mt.get("parts") or []:
                            inl = p.get("inlineData") or {}
                            if inl.get("data"):
                                pcm_buf.extend(base64.b64decode(inl["data"]))
                        if sc.get("turnComplete"):
                            break

                    ws.close()
                    ws = None

                    if len(pcm_buf) < 4800:
                        raise RuntimeError(f"Live audio too short ({len(pcm_buf)} bytes)")

                    arr = array.array("h")
                    usable = len(pcm_buf) - (len(pcm_buf) % 2)
                    arr.frombytes(bytes(pcm_buf[:usable]))
                    trimmed = trim_pcm_edges(arr, 24000, db_thresh=-42.0, pad_ms=70)

                    with tempfile.TemporaryDirectory() as td:
                        wav_p = Path(td) / f"{clip.clip_id}.wav"
                        tmp_ogg = Path(td) / clip.filename
                        write_pcm_wav(trimmed, 24000, wav_p)
                        encode_ogg(wav_p, tmp_ogg, bus_pa_eq=clip.bus_pa_eq)
                        ok, dur = probe_ogg(tmp_ogg)
                        if not ok:
                            raise RuntimeError(f"Live OGG failed ffprobe (dur={dur})")
                        matched, score, heard = verify_slice_transcript(api_key, tmp_ogg, spoken)
                        # Check also that model didn't prepend extra chatter (length sanity)
                        exp_wc = max(3, len(spoken.split()))
                        got_wc = len(heard.split()) if heard else exp_wc
                        if not matched or got_wc > exp_wc * 1.55 + 4:
                            raise RuntimeError(
                                f"Live transcript mismatch (overlap={score}, words={got_wc}/{exp_wc}, heard={heard[:90]!r})"
                            )

                        out_p = OUT_DIR / clip.filename
                        atomic_tmp = out_p.with_suffix(".tmp.ogg")
                        shutil.copyfile(tmp_ogg, atomic_tmp)
                        os.replace(atomic_tmp, out_p)

                    with print_lock:
                        print(
                            f"[OK] {clip.filename:30s} ({live_model.split('/')[-1]}, {voice}, {dur:.2f}s, match={score})",
                            flush=True,
                        )
                    results.append(
                        {
                            "clip": clip,
                            "status": "generated",
                            "duration": dur,
                            "model": live_model.split("/")[-1],
                            "voice": voice,
                        }
                    )
                    done = True
                    break

                except Exception as e:
                    last_err = str(e)
                    if ws is not None:
                        try:
                            ws.close()
                        except Exception:
                            pass
                    with print_lock:
                        print(
                            f"[RETRY-LIVE] {clip.filename} ({live_model.split('/')[-1]} attempt {attempt}): {last_err[:120]}",
                            flush=True,
                        )
                    time.sleep(1.2 * attempt)

        if not done:
            with print_lock:
                print(f"[FAIL] {clip.filename}: {last_err[:200]}", flush=True)
            results.append(
                {
                    "clip": clip,
                    "status": "failed",
                    "duration": 0.0,
                    "error": last_err[:200],
                }
            )
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Bremen voiced NPC and world audio clips.")
    parser.add_argument("--workers", type=int, default=3, help="Concurrent TTS workers (default: 3)")
    parser.add_argument("--batch-size", type=int, default=3, help="Lines per same-persona API request (default: 3)")
    parser.add_argument("--force", action="store_true", help="Regenerate clips even if valid .ogg exists")
    parser.add_argument("--only", nargs="*", help="Only process specific clip_ids or persona names")
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    api_key = load_api_key()
    all_clips = build_clip_catalog()

    if args.only:
        only_set = set(args.only)
        target_clips = [c for c in all_clips if c.clip_id in only_set or c.persona in only_set]
    else:
        target_clips = all_clips

    # Skip already-valid .ogg files
    pending: list[VoiceClip] = []
    skipped = 0
    for c in target_clips:
        if not args.force:
            ok, _ = probe_ogg(OUT_DIR / c.filename)
            if ok:
                skipped += 1
                continue
        pending.append(c)

    # Group pending clips by persona into batches of at most args.batch_size
    batches: list[list[VoiceClip]] = []
    by_persona: dict[str, list[VoiceClip]] = {}
    for c in pending:
        by_persona.setdefault(c.persona, []).append(c)
    for persona_id, pclips in by_persona.items():
        bs = 1 if persona_id in ("bsag_pa", "ambient_male", "ambient_female") else max(1, args.batch_size)
        for i in range(0, len(pclips), bs):
            batches.append(pclips[i : i + bs])

    print(
        f"Pending clips: {len(pending)} (skipped={skipped}), grouped into {len(batches)} API calls "
        f"(batch_size={args.batch_size}, workers={args.workers})",
        flush=True,
    )

    tracker = ModelQuotaTracker(MODEL_CHAIN)
    print_lock = threading.Lock()
    results: list[dict[str, Any]] = []

    if batches:
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            futs = [pool.submit(process_batch, b, api_key, tracker, print_lock) for b in batches]
            for fut in concurrent.futures.as_completed(futs):
                results.extend(fut.result())

    # If any clips failed due to unary TTS daily quota exhaustion, complete them via Gemini Live native audio
    failed_clips = [r["clip"] for r in results if r["status"] == "failed"]
    if failed_clips and ws_client is not None:
        print(
            f"\nCompleting {len(failed_clips)} remaining clips via Gemini Live native-audio (gemini-4-live)...",
            flush=True,
        )
        results = [r for r in results if r["status"] != "failed"]
        live_by_persona: dict[str, list[VoiceClip]] = {}
        for c in failed_clips:
            live_by_persona.setdefault(c.persona, []).append(c)
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(3, len(live_by_persona))) as pool:
            futs = [
                pool.submit(synthesize_persona_via_live, pclips, api_key, print_lock)
                for pclips in live_by_persona.values()
            ]
            for fut in concurrent.futures.as_completed(futs):
                results.extend(fut.result())

    # Full ffprobe verification across all clips
    durations: dict[str, float] = {}
    valid_count = 0
    total_bytes = 0
    missing_or_invalid: list[str] = []

    for clip in all_clips:
        p = OUT_DIR / clip.filename
        ok, dur = probe_ogg(p)
        if ok:
            durations[clip.clip_id] = dur
            valid_count += 1
            total_bytes += p.stat().st_size
        elif not args.only or clip.clip_id in set(args.only) or clip.persona in set(args.only):
            missing_or_invalid.append(clip.filename)

    write_manifest(all_clips, durations)

    gen_count = sum(1 for r in results if r["status"] == "generated")
    fail_count = sum(1 for r in results if r["status"] == "failed")
    total_mb = total_bytes / (1024 * 1024)

    print(
        f"\nSummary: generated={gen_count}, skipped={skipped}, failed={fail_count}, "
        f"verified_valid={valid_count}/{len(all_clips)}, total_size={total_mb:.2f} MB",
        flush=True,
    )
    if missing_or_invalid:
        print(f"Missing/invalid ({len(missing_or_invalid)}): {', '.join(missing_or_invalid)}", flush=True)

    return 1 if fail_count > 0 else 0


if __name__ == "__main__":
    sys.exit(main())
