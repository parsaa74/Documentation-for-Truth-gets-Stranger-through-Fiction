#!/usr/bin/env python3
"""
Generate authentic native North-German (Bremen) voiced NPC dialogues for
Galopprennbahn Bremen (2026) directly from `src/game/i18n.js`.

Uses Google's Gemini TTS API (`gemini-3.8-flash-tts` primary, falling back to
`gemini-3.8-flash-lite-tts` and preview TTS models on 429 rate limits / quota,
and seamlessly to Gemini Live native-audio `gemini-3.8-live` /
`gemini-3.1-flash-live-preview` / `gemini-2.5-flash-native-audio-latest` if the
standard TTS daily free-tier cap is exhausted).

Encodes every clip via `ffmpeg` to compact 24 kHz mono 32 kbps Opus `.ogg` files
inside `assets/audio/voices/de/` and writes `assets/audio/voices/de/manifest.json`.

Security: reads API key strictly from `~/.config/gemini-api/config.yaml` and
passes it via HTTP/WebSocket header only; never logs, prints, or embeds the key.
"""

from __future__ import annotations

import argparse
import array
import base64
import concurrent.futures
import itertools
import json
import math
import os
import random
import re
import shutil
import socket
import ssl
import struct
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

import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
I18N_PATH = REPO_ROOT / "src" / "game" / "i18n.js"
OUT_DIR = REPO_ROOT / "assets" / "audio" / "voices" / "de"
MANIFEST_PATH = OUT_DIR / "manifest.json"
CONFIG_PATH = Path.home() / ".config" / "gemini-api" / "config.yaml"

API_HOST = "generativelanguage.googleapis.com"
API_BASE = f"https://{API_HOST}/v1beta/models"
LIVE_WS_PATH = "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"

TTS_MODEL_CHAIN = [
    ("gemini-3.8-flash-tts", True),           # supports speechMetadata
    ("gemini-3.8-flash-lite-tts", True),      # supports speechMetadata
    ("gemini-3.1-flash-tts-preview", False),  # prompt-style director cue
    ("gemini-2.5-flash-preview-tts", False),  # prompt-style director cue
]

LIVE_AUDIO_MODEL_CHAIN = [
    "gemini-3.8-live",
    "gemini-3.1-flash-live-preview",
    "gemini-2.5-flash-native-audio-latest",
]

VOICE_FALLBACKS = {
    "Aoede": "Aoede",
    "Charon": "Charon",
    "Leda": "Kore",
    "Fenrir": "Fenrir",
    "Kore": "Kore",
}

PERSONAS: dict[str, dict[str, str]] = {
    "maren": {
        "voice": "Aoede",
        "style": (
            "Muttersprachlerin Deutsch mit warmem, leicht norddeutschem Bremer Akzent; "
            "kluge, ruhige Ausstellungskuratorin der HfK Bremen mit bedachter, freundlicher "
            "Stimme im Freien; natürliche Aussprache von Moin, Zielrichterturm, Zielgerade, "
            "Muybridge, Führring, Vahr und Running Thunder"
        ),
    },
    "hannes": {
        "voice": "Charon",
        "style": (
            "Muttersprachler Deutsch, älterer herzlicher Bremer mit leicht rauer, warmer "
            "norddeutscher Stimme, ehemaliger Platzwart und Werder-Bremen-Fan; entspannt, "
            "bodenständig und einladend im Freien; echtes norddeutsches Moin, Schietwetter, "
            "Grün-Weiß, Führring, Weser und Alte Tribüne"
        ),
    },
    "lina": {
        "voice": "Leda",
        "style": (
            "Muttersprachlerin Deutsch, junge lebhafte Bremerin aus der Vahr mit frischer, "
            "offener norddeutscher Alltagssprache im Freien; lebendiges, natürliches Tempo "
            "mit sauberer Aussprache von Moin, Ludwig-Roselius-Allee, Lastenräder, BSAG, "
            "Linie 25, swb und Neue Vahr"
        ),
    },
    "tarek": {
        "voice": "Fenrir",
        "style": (
            "Muttersprachler Deutsch mit sanfter, leiser, gedämpfter norddeutscher Stimme; "
            "ruhiger Bioakustiker, der rücksichtsvoll und kontemplativ neben einem schlafenden "
            "Vollblut auf einer stillen Wiese spricht; behutsames, warmes Tempo"
        ),
    },
    "svenja": {
        "voice": "Kore",
        "style": (
            "Muttersprachlerin Deutsch, sportliche, gut gelaunte norddeutsche Golftrainerin "
            "aus Bremen mit klarer, ermutigender Stimme im Wind; natürliche Aussprache von "
            "Moin, Weser, Infield, Fairways, Totalisator-Pavillon, Draw und Fade"
        ),
    },
}


@dataclass(frozen=True)
class VoiceClip:
    clip_id: str
    filename: str
    persona: str
    ui_text: str
    prefix: str | None = None

    def spoken_text(self) -> str:
        return clean_spoken_text(self.ui_text)


def normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip()).lower()


def clean_spoken_text(text: str) -> str:
    """Strip parenthetical keyboard shortcut hints while keeping natural German prose."""
    cleaned = re.sub(r"\s*\((?:[A-Z]|E oder C|E or C)\)", "", text)
    cleaned = re.sub(r"\s+&\s+", " und ", cleaned)
    cleaned = re.sub(r"\s+([.,!?;:])", r"\1", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def extract_german_clips_from_i18n() -> list[VoiceClip]:
    """
    Import `src/game/i18n.js` directly with Node.js and enumerate EVERY German
    dialogue line + dynamic hint prefix for all 5 Bremen NPCs.
    """
    node_extractor = r"""
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL(process.argv[1]).href);
const { getNpcBaseDialogueDe, getNpcQuestDialogueDe } = mod;

const items = [];
const seen = new Set();

function add(clipId, persona, uiText, prefix = null) {
  if (!uiText || seen.has(clipId)) return;
  seen.add(clipId);
  items.push({ clip_id: clipId, filename: `${clipId}.ogg`, persona, ui_text: uiText, prefix });
}

// 1. Base intro variants (19 lines)
const mDay = getNpcBaseDialogueDe('maren', { isNight: false });
const mNight = getNpcBaseDialogueDe('maren', { isNight: true });
add('maren_intro_1_night', 'maren', mNight[0]);
add('maren_intro_1_day', 'maren', mDay[0]);
add('maren_intro_2', 'maren', mDay[1]);
add('maren_intro_3', 'maren', mDay[2]);

const hDry = getNpcBaseDialogueDe('hannes', { isWet: false });
const hWet = getNpcBaseDialogueDe('hannes', { isWet: true });
add('hannes_intro_1', 'hannes', hDry[0]);
add('hannes_intro_2', 'hannes', hDry[1]);
add('hannes_intro_3_wet', 'hannes', hWet[2]);
add('hannes_intro_3_dry', 'hannes', hDry[2]);

const lDay = getNpcBaseDialogueDe('lina', { isNight: false });
const lNight = getNpcBaseDialogueDe('lina', { isNight: true });
add('lina_intro_1', 'lina', lDay[0]);
add('lina_intro_2', 'lina', lDay[1]);
add('lina_intro_3_night', 'lina', lNight[2]);
add('lina_intro_3_day', 'lina', lDay[2]);

const tBase = getNpcBaseDialogueDe('tarek', {});
add('tarek_intro_1', 'tarek', tBase[0]);
add('tarek_intro_2', 'tarek', tBase[1]);
add('tarek_intro_3', 'tarek', tBase[2]);

const sDry = getNpcBaseDialogueDe('svenja', { isWet: false });
const sWet = getNpcBaseDialogueDe('svenja', { isWet: true });
add('svenja_intro_1', 'svenja', sDry[0]);
add('svenja_intro_2_wet', 'svenja', sWet[1]);
add('svenja_intro_2_dry', 'svenja', sDry[1]);
add('svenja_intro_3', 'svenja', sDry[2]);

// 2. Epilogue & post-completion lines (14 lines)
const mEpiDone = getNpcQuestDialogueDe('maren', {
  alreadyMet: true,
  completingSynthesis: false,
  quest: { stageIndex: 4, completed: true, epilogueSeen: true, readyForSynthesis: true },
});
mEpiDone.forEach((line, i) => add(`maren_epilogue_done_${i + 1}`, 'maren', line));

const mEpi = getNpcQuestDialogueDe('maren', {
  alreadyMet: true,
  completingSynthesis: true,
  quest: { stageIndex: 4, completed: false, epilogueSeen: false, readyForSynthesis: true },
});
mEpi.forEach((line, i) => add(`maren_epilogue_${i + 1}`, 'maren', line));

for (const npc of ['hannes', 'tarek', 'lina', 'svenja']) {
  const lines = getNpcQuestDialogueDe(npc, {
    alreadyMet: true,
    quest: { stageIndex: 4, completed: true, epilogueSeen: true, readyForSynthesis: true },
  });
  lines.forEach((line, i) => add(`${npc}_done_${i + 1}`, npc, line));
}

function addStagePair(npc, stageIdx, prefixId) {
  const withoutHint = getNpcQuestDialogueDe(npc, {
    alreadyMet: true,
    quest: { stageIndex: stageIdx, completed: false, epilogueSeen: false, readyForSynthesis: false },
  });
  const sentinel = '__HINT_SENTINEL__';
  const withHint = getNpcQuestDialogueDe(npc, {
    alreadyMet: true,
    quest: {
      stageIndex: stageIdx,
      completed: false,
      epilogueSeen: false,
      readyForSynthesis: false,
      nextObjective: { label: sentinel },
    },
  });
  withoutHint.forEach((line, i) => {
    let prefix = null;
    if (withHint[i] && withHint[i].includes(sentinel)) {
      prefix = withHint[i].split(sentinel)[0].trim();
    }
    add(`${npc}_${prefixId}_${i + 1}`, npc, line, prefix);
  });
}

// 3. Stage follow-ups (28 lines)
addStagePair('maren', 0, 'q0');
addStagePair('maren', 1, 'q1');
addStagePair('maren', 2, 'q2');
addStagePair('maren', 3, 'q3');

addStagePair('hannes', 1, 'q1');
addStagePair('hannes', 2, 'q2');
addStagePair('hannes', 3, 'qf');

addStagePair('tarek', 2, 'q2');
addStagePair('tarek', 3, 'q3');
addStagePair('tarek', 1, 'qf');

addStagePair('lina', 3, 'q3');
addStagePair('lina', 1, 'qf');

addStagePair('svenja', 3, 'q3');
addStagePair('svenja', 1, 'qf');

process.stdout.write(JSON.stringify(items));
"""
    res = subprocess.run(
        ["node", "--input-type=module", "-e", node_extractor, str(I18N_PATH)],
        capture_output=True,
        text=True,
        check=True,
        timeout=20,
    )
    raw_items = json.loads(res.stdout)
    return [
        VoiceClip(
            clip_id=it["clip_id"],
            filename=it["filename"],
            persona=it["persona"],
            ui_text=it["ui_text"],
            prefix=it.get("prefix"),
        )
        for it in raw_items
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
    """Thread-safe tracker that retires exhausted TTS / Live models."""

    def __init__(self, tts_models: list[tuple[str, bool]], live_models: list[str]) -> None:
        self._lock = threading.Lock()
        self._tts_models = list(tts_models)
        self._live_models = list(live_models)
        self._exhausted: set[str] = set()

    def available_tts(self) -> list[tuple[str, bool]]:
        with self._lock:
            return [(m, meta) for m, meta in self._tts_models if m not in self._exhausted]

    def available_live(self) -> list[str]:
        with self._lock:
            return [m for m in self._live_models if m not in self._exhausted]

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


# ============================================================================
# MINIMAL STDLIB RFC 6455 TLS WEBSOCKET CLIENT (HEADER-ONLY API KEY)
# ============================================================================


class SimpleTLSWebSocket:
    def __init__(self, host: str, path: str, headers: dict[str, str], timeout: float = 45.0) -> None:
        self._sock: ssl.SSLSocket | None = None
        ctx = ssl.create_default_context()
        raw_sock = socket.create_connection((host, 443), timeout=timeout)
        self._sock = ctx.wrap_socket(raw_sock, server_hostname=host)
        self._sock.settimeout(timeout)

        ws_key = base64.b64encode(os.urandom(16)).decode("ascii")
        req_lines = [
            f"GET {path} HTTP/1.1",
            f"Host: {host}",
            "Upgrade: websocket",
            "Connection: Upgrade",
            f"Sec-WebSocket-Key: {ws_key}",
            "Sec-WebSocket-Version: 13",
        ]
        for k, v in headers.items():
            req_lines.append(f"{k}: {v}")
        req_lines.append("")
        req_lines.append("")
        self._sock.sendall("\r\n".join(req_lines).encode("utf-8"))

        resp = b""
        while b"\r\n\r\n" not in resp:
            chunk = self._sock.recv(4096)
            if not chunk:
                raise RuntimeError("WebSocket handshake closed unexpectedly")
            resp += chunk
        header_part, leftover = resp.split(b"\r\n\r\n", 1)
        status_line = header_part.split(b"\r\n", 1)[0].decode("latin1", errors="replace")
        if "101" not in status_line:
            raise RuntimeError(f"WebSocket upgrade failed: {status_line}")
        self._buf = bytearray(leftover)

    def _read_exact(self, n: int) -> bytes:
        assert self._sock is not None
        while len(self._buf) < n:
            chunk = self._sock.recv(max(4096, n - len(self._buf)))
            if not chunk:
                raise EOFError("WebSocket connection closed")
            self._buf.extend(chunk)
        out = bytes(self._buf[:n])
        del self._buf[:n]
        return out

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        assert self._sock is not None
        mask_key = os.urandom(4)
        length = len(payload)
        header = bytearray([0x80 | opcode])
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask_key)
        masked = bytes(b ^ mask_key[i & 3] for i, b in enumerate(payload))
        self._sock.sendall(bytes(header) + masked)

    def send_json(self, obj: dict[str, Any]) -> None:
        self._send_frame(0x1, json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def recv_message(self) -> tuple[int, bytes]:
        fragments: list[bytes] = []
        msg_opcode = 0
        while True:
            b1, b2 = self._read_exact(2)
            fin = (b1 & 0x80) != 0
            opcode = b1 & 0x0F
            masked = (b2 & 0x80) != 0
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._read_exact(8))[0]
            mask_key = self._read_exact(4) if masked else None
            data = self._read_exact(length) if length else b""
            if mask_key:
                data = bytes(b ^ mask_key[i & 3] for i, b in enumerate(data))

            if opcode == 0x9:  # ping
                self._send_frame(0xA, data)
                continue
            if opcode == 0xA:  # pong
                continue
            if opcode == 0x8:  # close
                return 0x8, data

            if opcode != 0x0:
                msg_opcode = opcode
            fragments.append(data)
            if fin:
                return msg_opcode, b"".join(fragments)

    def close(self) -> None:
        if self._sock is not None:
            try:
                self._send_frame(0x8, b"")
            except Exception:
                pass
            try:
                self._sock.close()
            except Exception:
                pass
            self._sock = None


def transcript_overlap(expected_text: str, heard_text: str) -> float:
    exp_words = set(re.findall(r"[a-zäöüß]{3,}", expected_text.lower()))
    got_words = set(re.findall(r"[a-zäöüß]{3,}", heard_text.lower()))
    if not exp_words:
        return 1.0
    return len(exp_words & got_words) / len(exp_words)


def call_gemini_live_audio(
    api_key: str,
    text: str,
    style: str,
    voice_name: str,
    tracker: ModelQuotaTracker,
    print_lock: threading.Lock,
    label: str,
) -> tuple[bytes, str, str]:
    """
    Generate a single native German studio-voiced line via Gemini Live
    `BidiGenerateContent` with verbatim verification from `outputAudioTranscription`.
    """
    voice = voice_name
    last_err = ""

    tried_local: set[str] = set()

    while True:
        candidates = [m for m in tracker.available_live() if m not in tried_local]
        if not candidates:
            raise RuntimeError(f"All Gemini Live audio models failed for {label} ({last_err[:160]})")

        model = candidates[0]
        tried_local.add(model)
        rotate_globally = False

        for attempt in range(1, 4):
            ws: SimpleTLSWebSocket | None = None
            try:
                ws = SimpleTLSWebSocket(
                    API_HOST,
                    LIVE_WS_PATH,
                    headers={"x-goog-api-key": api_key},
                    timeout=45.0,
                )
                sys_prompt = (
                    f"Du bist ein professioneller deutscher Synchronsprecher ({style}). "
                    "DEINE EINZIGE AUFGABE: Sprich exakt den Text zwischen den Zeichen <<< und >>> "
                    "wortwörtlich, natürlich und gefühlvoll auf Deutsch vor. "
                    "Antworte NICHT auf den Inhalt, kommentiere nichts, sag niemals 'Klar', 'Gerne' "
                    "oder 'Hier ist der Text', übersetze nichts und lass kein Wort aus."
                )
                setup_msg = {
                    "setup": {
                        "model": f"models/{model}",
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
                        "outputAudioTranscription": {},
                        "systemInstruction": {"parts": [{"text": sys_prompt}]},
                    }
                }
                ws.send_json(setup_msg)

                pcm_chunks: list[bytes] = []
                heard_parts: list[str] = []
                mime = "audio/pcm;rate=24000"
                setup_done = False

                while True:
                    op, payload = ws.recv_message()
                    if op == 0x8:
                        code = struct.unpack("!H", payload[:2])[0] if len(payload) >= 2 else 0
                        reason = payload[2:].decode("utf-8", errors="replace") if len(payload) > 2 else ""
                        raise RuntimeError(f"WS closed code={code} reason={reason}")
                    if not payload:
                        continue
                    msg = json.loads(payload.decode("utf-8"))

                    if "setupComplete" in msg and not setup_done:
                        setup_done = True
                        ws.send_json(
                            {
                                "clientContent": {
                                    "turns": [
                                        {
                                            "role": "user",
                                            "parts": [{"text": f"<<<{text}>>>"}],
                                        }
                                    ],
                                    "turnComplete": True,
                                }
                            }
                        )
                        continue

                    sc = msg.get("serverContent") or {}
                    mt = sc.get("modelTurn") or {}
                    for p in mt.get("parts") or []:
                        inline = p.get("inlineData") or p.get("inline_data")
                        if inline and inline.get("data"):
                            mime = inline.get("mimeType") or inline.get("mime_type") or mime
                            pcm_chunks.append(base64.b64decode(inline["data"]))
                    ot = sc.get("outputTranscription") or {}
                    if ot.get("text"):
                        heard_parts.append(ot["text"])

                    if sc.get("turnComplete"):
                        break

                raw_audio = b"".join(pcm_chunks)
                # Compute duration from sample rate (16-bit mono PCM = 2 bytes/sample)
                m_sr = re.search(r"rate=(\d+)", mime)
                sr_est = int(m_sr.group(1)) if m_sr else 24000
                audio_dur = len(raw_audio) / float(sr_est * 2)
                min_dur = max(1.8, len(text) * 0.038)
                max_dur = max(10.0, len(text) * 0.18)
                if audio_dur < min_dur or audio_dur > max_dur:
                    raise RuntimeError(
                        f"Short audio response ({audio_dur:.2f}s outside {min_dur:.1f}-{max_dur:.1f}s for {len(text)} chars)"
                    )

                heard = " ".join(heard_parts).strip()
                if heard:
                    ov = transcript_overlap(text, heard)
                    len_ratio = len(heard) / max(1, len(text))
                    if ov < 0.64 or len_ratio < 0.62 or len_ratio > 1.45:
                        raise RuntimeError(
                            f"Transcript drift (overlap={ov:.2f}, lenRatio={len_ratio:.2f}, heard={heard[:90]!r})"
                        )

                return raw_audio, mime, model

            except Exception as e:
                err_s = str(e)
                last_err = f"{model}: {err_s[:220]}"
                low = err_s.lower()
                if "voice" in low and voice != VOICE_FALLBACKS.get(voice, "Kore"):
                    voice = VOICE_FALLBACKS.get(voice, "Kore")
                    with print_lock:
                        print(f"[WARN] {label}: Live voice fallback -> {voice}", flush=True)
                    continue
                if "quota" in low or "1011" in low or "resource_exhausted" in low or "429" in low:
                    if attempt >= 2:
                        rotate_globally = True
                        break
                    time.sleep(3.0 * attempt + random.uniform(0.3, 1.0))
                    continue
                if "transcript drift" in low or "short audio" in low:
                    with print_lock:
                        print(f"[RETRY] {label} ({model}, attempt {attempt}): {err_s[:140]}", flush=True)
                    time.sleep(0.8)
                    continue
                time.sleep(1.5 * attempt)
            finally:
                if ws is not None:
                    ws.close()

        if rotate_globally:
            tracker.mark_exhausted(model)
            with print_lock:
                print(f"[SWITCH] Retiring Live audio model {model} (quota/error)", flush=True)


# ============================================================================
# STANDARD GEMINI TTS `generateContent` CLIENT (PRIMARY)
# ============================================================================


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
        candidates = tracker.available_tts()
        if not candidates:
            raise RuntimeError(f"TTS_EXHAUSTED: {last_err[:160]}")

        model, supports_metadata = candidates[0]

        for attempt in range(1, 5):
            if supports_metadata:
                if len(lines) == 1:
                    part: dict[str, Any] = {
                        "text": lines[0],
                        "speechMetadata": {"style": style},
                    }
                else:
                    joined = "\n<short pause> <short pause> <short pause>\n".join(lines)
                    part = {
                        "text": joined,
                        "speechMetadata": {
                            "style": (
                                f"{style}; mache zwischen den einzelnen Sätzen jeweils eine "
                                f"saubere stille Pause von etwa 2,5 Sekunden"
                            )
                        },
                    }
            else:
                if len(lines) == 1:
                    prompt = (
                        f"Sprich auf Deutsch ({style}). Lies NUR den folgenden deutschen Satz "
                        f"wortwörtlich vor, ohne Einleitung oder zusätzliche Wörter:\n\n{lines[0]}"
                    )
                else:
                    body_lines = "\n\n".join(lines)
                    prompt = (
                        f"Sprich auf Deutsch ({style}). Lies ALLE {len(lines)} getrennten "
                        f"Dialogzeilen unten wortwörtlich von der ersten bis zur letzten vor, "
                        f"ohne eine Zeile auszulassen. Mache zwischen jeder Zeile genau drei "
                        f"Sekunden völlige Stille, damit sie in einzelne Audiodateien getrennt "
                        f"werden können. Sprich keine Anweisungen, Nummern oder Zusatzwörter:\n\n"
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
                        break
                    if attempt >= 3:
                        tracker.mark_exhausted(model)
                        break
                    sleep_s = min(20.0, (2.2**attempt) + random.uniform(0.5, 1.5))
                    with print_lock:
                        print(f"[429] {label} ({model}): sleeping {sleep_s:.1f}s (attempt {attempt})", flush=True)
                    time.sleep(sleep_s)
                    continue

                if e.code in (400, 404):
                    lower = err_body.lower()
                    if e.code == 400 and "voice" in lower and voice != VOICE_FALLBACKS.get(voice, "Kore"):
                        voice = VOICE_FALLBACKS.get(voice, "Kore")
                        with print_lock:
                            print(f"[WARN] {label}: voice fallback -> {voice}", flush=True)
                        continue
                    tracker.mark_exhausted(model)
                    break

                if e.code in (500, 502, 503, 504):
                    if attempt >= 2:
                        tracker.mark_exhausted(model)
                        break
                    time.sleep(2.5 + random.uniform(0.5, 1.5))
                    continue

                raise RuntimeError(last_err)

            except Exception as e:
                last_err = f"{type(e).__name__}: {e}"
                time.sleep(2.0 * attempt)


# ============================================================================
# PCM / WAV / OPUS ENCODING & BATCH SLICING
# ============================================================================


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


def encode_ogg(wav_path: Path, ogg_path: Path) -> None:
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
        "loudnorm=I=-16:TP=-1.5:LRA=9,afade=t=in:st=0:d=0.015",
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
    last_active = max(0, n_frames - 1)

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


def split_batch_pcm(
    samples: array.array,
    sr: int,
    expected_texts: list[str],
) -> tuple[list[array.array], list[float]]:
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

    gaps: list[tuple[float, float, float]] = []
    for db in (-38.0, -35.0, -32.0):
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
                    if s_start > 5 and i < n_frames - 5 and dur >= 1.15:
                        cur_gaps.append((s_start * frame_sec, i * frame_sec, dur))
                    in_sil = False
        if len(cur_gaps) >= n - 1:
            gaps = cur_gaps
            break

    if len(gaps) < n - 1:
        raise RuntimeError(f"Only found {len(gaps)} silent gaps (>=1.15s) for {n} lines (total={total_sec:.2f}s)")

    top_gaps = sorted(sorted(gaps, key=lambda g: g[2], reverse=True)[:16], key=lambda g: g[0])
    char_lens = [max(10, len(t)) for t in expected_texts]
    total_chars = sum(char_lens)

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
            if ratio < 0.45 or ratio > 2.2 or sec_per_char < 0.030 or sec_per_char > 0.19:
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

    if best_combo is None:
        raise RuntimeError(f"No proportionally valid split for {n} lines (total={total_sec:.2f}s)")

    slices: list[array.array] = []
    prev_start = 0.0
    pad_s = 0.09
    for gs, ge, _ in best_combo:
        s_idx = max(0, int((prev_start - pad_s) * sr))
        e_idx = min(len(trimmed), int((gs + pad_s) * sr))
        slices.append(trim_pcm_edges(trimmed[s_idx:e_idx], sr, db_thresh=-42.0, pad_ms=70))
        prev_start = ge

    s_idx = max(0, int((prev_start - pad_s) * sr))
    slices.append(trim_pcm_edges(trimmed[s_idx:], sr, db_thresh=-42.0, pad_ms=70))
    return slices, [round(g[2], 2) for g in best_combo]


def process_clip_via_live(
    clip: VoiceClip,
    api_key: str,
    tracker: ModelQuotaTracker,
    print_lock: threading.Lock,
) -> dict[str, Any]:
    persona = PERSONAS[clip.persona]
    voice = persona["voice"]
    style = persona["style"]
    try:
        raw_bytes, mime, model = call_gemini_live_audio(
            api_key=api_key,
            text=clip.spoken_text(),
            style=style,
            voice_name=voice,
            tracker=tracker,
            print_lock=print_lock,
            label=clip.filename,
        )
        pcm, sr = decode_to_pcm16(raw_bytes, mime)
        trimmed = trim_pcm_edges(pcm, sr, db_thresh=-42.0, pad_ms=70)
        with tempfile.TemporaryDirectory() as td:
            wav_p = Path(td) / f"{clip.clip_id}.wav"
            tmp_ogg = Path(td) / clip.filename
            write_pcm_wav(trimmed, sr, wav_p)
            encode_ogg(wav_p, tmp_ogg)
            ok, dur = probe_ogg(tmp_ogg)
            if not ok:
                raise RuntimeError(f"Encoded OGG {clip.filename} failed ffprobe (dur={dur})")
            out_p = OUT_DIR / clip.filename
            atomic_tmp = out_p.with_suffix(".tmp.ogg")
            shutil.copyfile(tmp_ogg, atomic_tmp)
            os.replace(atomic_tmp, out_p)

        with print_lock:
            print(f"[OK] {clip.filename:28s} ({model}, {voice}) -> {dur:.2f}s", flush=True)
        return {"clip": clip, "status": "generated", "duration": dur, "model": model, "voice": voice}
    except Exception as e:
        with print_lock:
            print(f"[FAIL] {clip.filename}: {str(e)[:220]}", flush=True)
        return {"clip": clip, "status": "failed", "duration": 0.0, "error": str(e)[:220]}


def process_batch(
    batch: list[VoiceClip],
    api_key: str,
    tracker: ModelQuotaTracker,
    print_lock: threading.Lock,
) -> list[dict[str, Any]]:
    # If standard TTS generateContent models are exhausted, generate each clip cleanly via Live audio
    if not tracker.available_tts():
        return [process_clip_via_live(c, api_key, tracker, print_lock) for c in batch]

    persona_id = batch[0].persona
    persona = PERSONAS[persona_id]
    voice = persona["voice"]
    style = persona["style"]
    texts = [c.spoken_text() for c in batch]
    label = batch[0].filename if len(batch) == 1 else f"batch[{persona_id}:{len(batch)}]"

    try:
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
        slices, gap_durs = split_batch_pcm(pcm, sr, texts)

        results: list[dict[str, Any]] = []
        with tempfile.TemporaryDirectory() as td:
            staged: list[tuple[VoiceClip, Path, float]] = []
            for clip, sl in zip(batch, slices):
                wav_p = Path(td) / f"{clip.clip_id}.wav"
                tmp_ogg = Path(td) / clip.filename
                write_pcm_wav(sl, sr, wav_p)
                encode_ogg(wav_p, tmp_ogg)
                ok, dur = probe_ogg(tmp_ogg)
                if not ok:
                    raise RuntimeError(f"Sliced OGG {clip.filename} failed ffprobe (dur={dur})")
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
        with print_lock:
            durs_str = ", ".join(f"{r['clip'].clip_id}:{r['duration']:.2f}s" for r in results)
            gaps_str = f" gaps={gap_durs}" if gap_durs else ""
            print(f"[OK] {label:22s} ({model}, {voice}){gaps_str} -> {durs_str}", flush=True)
        return results

    except Exception as e:
        err_msg = str(e)
        if "TTS_EXHAUSTED" in err_msg or not tracker.available_tts():
            return [process_clip_via_live(c, api_key, tracker, print_lock) for c in batch]
        if len(batch) > 1:
            with print_lock:
                print(f"[RETRY-SOLO] {label}: {err_msg[:200]}", flush=True)
            solo_results: list[dict[str, Any]] = []
            for clip in batch:
                solo_results.extend(process_batch([clip], api_key, tracker, print_lock))
            return solo_results
        with print_lock:
            print(f"[FAIL] {label}: {err_msg[:240]}", flush=True)
        return [{"clip": c, "status": "failed", "duration": 0.0, "error": err_msg[:240]} for c in batch]


def write_manifest(clips: list[VoiceClip], durations: dict[str, float]) -> None:
    by_text: dict[str, dict[str, Any]] = {}
    by_prefix: list[dict[str, Any]] = []

    for clip in clips:
        dur = durations.get(clip.clip_id)
        if not dur or dur <= 0.4:
            continue
        rel_url = f"./assets/audio/voices/de/{clip.filename}"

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
        "lang": "de",
        "generatedWith": "gemini-3.8-flash-tts",
        "byText": by_text,
        "byPrefix": by_prefix,
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Generate authentic German (Bremen) voiced NPC dialogue clips from src/game/i18n.js."
    )
    parser.add_argument("--workers", type=int, default=3, help="Concurrent TTS workers (default: 3)")
    parser.add_argument("--batch-size", type=int, default=3, help="Lines per same-persona TTS request (default: 3)")
    parser.add_argument("--force", action="store_true", help="Regenerate clips even if valid .ogg exists")
    parser.add_argument("--only", nargs="*", help="Only process specific clip_ids or persona names")
    parser.add_argument("--dry-run", action="store_true", help="List extracted clips without calling API")
    args = parser.parse_args()

    all_clips = extract_german_clips_from_i18n()

    if args.only:
        only_set = set(args.only)
        target_clips = [c for c in all_clips if c.clip_id in only_set or c.persona in only_set]
    else:
        target_clips = all_clips

    if args.dry_run:
        print(f"Extracted {len(target_clips)} German clips from {I18N_PATH.name}:")
        for c in target_clips:
            pfx = f" [prefix={c.prefix!r}]" if c.prefix else ""
            print(f"  - {c.clip_id:24s} ({c.persona:6s}, {PERSONAS[c.persona]['voice']:6s}){pfx}: {c.spoken_text()[:72]}")
        return 0

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    api_key = load_api_key()

    pending: list[VoiceClip] = []
    skipped = 0
    for c in target_clips:
        if not args.force:
            ok, _ = probe_ogg(OUT_DIR / c.filename)
            if ok:
                skipped += 1
                continue
        pending.append(c)

    batches: list[list[VoiceClip]] = []
    by_persona: dict[str, list[VoiceClip]] = {}
    for c in pending:
        by_persona.setdefault(c.persona, []).append(c)
    for persona_id, pclips in by_persona.items():
        bs = max(1, args.batch_size)
        for i in range(0, len(pclips), bs):
            batches.append(pclips[i : i + bs])

    print(
        f"German Bremen TTS: {len(pending)} pending (skipped={skipped}), "
        f"{len(batches)} batches (batch_size={args.batch_size}, workers={args.workers})",
        flush=True,
    )

    tracker = ModelQuotaTracker(TTS_MODEL_CHAIN, LIVE_AUDIO_MODEL_CHAIN)
    print_lock = threading.Lock()
    results: list[dict[str, Any]] = []

    if batches:
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            futs = [pool.submit(process_batch, b, api_key, tracker, print_lock) for b in batches]
            for fut in concurrent.futures.as_completed(futs):
                results.extend(fut.result())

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
    total_kb = total_bytes / 1024.0

    print(
        f"\nSummary (DE): generated={gen_count}, skipped={skipped}, failed={fail_count}, "
        f"verified_valid={valid_count}/{len(all_clips)}, total_size={total_kb:.1f} KB",
        flush=True,
    )
    if missing_or_invalid:
        print(f"Missing/invalid ({len(missing_or_invalid)}): {', '.join(missing_or_invalid)}", flush=True)

    return 1 if fail_count > 0 else 0


if __name__ == "__main__":
    sys.exit(main())
