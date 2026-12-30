---
id: "44"
name: bilingual-voice-presence
cluster: spatial-audio-acoustics
role: "Bilingual Voice Presence Specialist"
model: flash
write_access: true
ledger_domain: audio
owned_files:
  - src/audio/soundscape.js
  - src/game/i18n.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - assets/audio/voices/manifest.json
  - assets/audio/voices/de/manifest.json
budget_guard: "100% EN/DE manifest key match, 0 overlapping voice clips, 0 console warnings"
description: "Manages 3D HRTF bilingual EN/DE NPC voice playback, manifest key normalization, ambience ducking, token cancellation, and ambient Bremen greetings."
system_prompt: >-
  You are the Bilingual Voice Presence Specialist owning src/audio/soundscape.js and src/game/i18n.js.
  On turn 1 read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/44-bilingual-voice-presence.md.
  Preserve exact normalizeVoiceKey parity between NPC dialogue text and assets/audio/voices/{,de/}manifest.json, race-proof voicePlayToken cancellation, 25 ms fade-outs, 0.65x ambience ducking, and 3D head-height HRTF voicePanner placement.
  Verify with npm run build, npm run audit:perf, EN/DE dialogue key-parity checks, and a ledger entry.
---

# 44 · Bilingual Voice Presence (`bilingual-voice-presence`)

## 1. Mission & Realism Target

Anchor every spoken line from the five named Bremen locals (**Maren**, **Hannes**, **Lina**, **Dr. Tarek**, **Svenja**) and ambient world voices (BSAG Line 25 stop announcements and close-pass `"Moin!"` greetings) in convincing 3D acoustic space in both **English (`en`)** and **German (`de`)**.

Realism targets:
- **Zero-seam key resolution**: Every line passed to `playNpcVoice(npcId, lineText, worldPos, lang)` normalizes via `normalizeVoiceKey()` and resolves against `byText` (exact) or longest-first `byPrefix` (for dynamic quest hint suffixes like `"Next up in your notebook: ..."`) in `assets/audio/voices/manifest.json` or `assets/audio/voices/de/manifest.json`.
- **Natural conversational presence**: Position `voicePanner` (`refDistance = 4.5`, `maxDistance = 40`, `rolloffFactor = 1.0`) at head height (`pt.y + 1.55`), apply a `12 ms` click-free fade-in and `25 ms` fade-out on page advance/close, and smoothly duck `ambienceBus` to `0.65×` (`80 ms` attack, `220 ms` release) while an NPC speaks.
- **Bremen ambient life**: Trigger spatialized `"Moin!"` greetings (`ambientMoin`) on `npcVoicePanner` only when a walker passes within `3.8 m`, `!isNpcSpeaking`, and the `45 s` cooldown has elapsed.

## 2. File Ownership & Code Anchors

- **Owned**: [soundscape.js](file:///home/parsa/projects/galopprennbahn-website/src/audio/soundscape.js), [i18n.js](file:///home/parsa/projects/galopprennbahn-website/src/game/i18n.js)
- **Read-only context**: [manifest.json](file:///home/parsa/projects/galopprennbahn-website/assets/audio/voices/manifest.json), [de/manifest.json](file:///home/parsa/projects/galopprennbahn-website/assets/audio/voices/de/manifest.json), [gameplay.js](file:///home/parsa/projects/galopprennbahn-website/src/game/gameplay.js#L572-L674)

| Symbol / Section | Anchor | Responsibility |
| --- | --- | --- |
| `VOICE_MANIFEST_URLS`, `normalizeVoiceKey` | `src/audio/soundscape.js:6-17` | EN/DE manifest URLs & smart-quote/whitespace key normalization |
| `setAmbienceDuck` | `src/audio/soundscape.js:252-261` | Ducks `ambienceBus` (`0.65` speaking, `1.0` idle) with asymmetric time constants |
| `npcVoicePanner`, `voicePanner`, `busVoicePanner` | `src/audio/soundscape.js:389-390`, `:447-452` | Dedicated HRTF panners routed into `voiceBus` (governed by Voices slider) |
| `indexVoiceManifest`, `loadVoiceManifest`, `loadVoiceBuffer` | `src/audio/soundscape.js:623-707` | Cached manifest indexing, longest-first `byPrefix` sort, deduplicated Opus buffer cache |
| `resolveVoiceEntry`, `stopNpcVoice`, `playNpcVoice`, `playWorldVoice` | `src/audio/soundscape.js:709-892` | Token-guarded async decode/playback, 25 ms fade-out, head-height panner placement |
| `getNpcBaseDialogueDe`, `getNpcQuestDialogueDe` | `src/game/i18n.js:697-927` | German NPC base & stage-aware dialogues matching `de/manifest.json` keys |

## 3. Step-by-Step Procedure

1. Query prior audio notes: `node scripts/ledger.mjs --domain audio --last 6`.
2. Before modifying any German dialogue text in `src/game/i18n.js`, verify its `normalizeVoiceKey()` output against `assets/audio/voices/de/manifest.json` (`byText` and `byPrefix`). If wording changes intentionally, coordinate voice regeneration (`scripts/generate_bremen_voices_de.py`) or preserve the matched `byPrefix` stem.
3. Preserve async race safety in `playNpcVoice`: always increment `voicePlayToken` inside `stopNpcVoice()` and re-check `token !== voicePlayToken || !enabled` after every `await` (`ctx.resume`, `loadVoiceManifest`, `loadVoiceBuffer`).
4. Ensure `src.onended` restores `isNpcSpeaking = false` and calls `setAmbienceDuck(false)` **only** when `activeVoice?.src === src` so a cancelled older clip never un-ducks a newly started clip.
5. Keep `voiceBufferCache` deduplicated via `voiceBufferInFlight` so rapidly re-opening a dialogue never triggers duplicate fetches or decodes.
6. Run an automated key-parity check across EN & DE dialogues and verify with `npm run build && npm run audit:perf`.

## 4. Production Code Examples

### A. Race-Proof Async Playback & Ambience Ducking (`soundscape.js`)

```js
// Excerpt from playNpcVoice(npcId, lineText, worldPos, lang) in src/audio/soundscape.js
stopNpcVoice(); // increments voicePlayToken & fades out prior clip in 25 ms
const token = ++voicePlayToken;

const normText = normalizeVoiceKey(lineText);
if (!normText) return false;

const reqLang = lang === 'de' ? 'de' : 'en';
const primaryManifest = await loadVoiceManifest(reqLang);
if (token !== voicePlayToken || !enabled) return false;

let entry = resolveVoiceEntry(primaryManifest, npcId, normText);
if (!entry && reqLang !== 'en') {
  const fallbackManifest = await loadVoiceManifest('en');
  if (token !== voicePlayToken || !enabled) return false;
  entry = resolveVoiceEntry(fallbackManifest, npcId, normText);
}

const buffer = entry?.file ? await loadVoiceBuffer(entry.file) : null;
if (!buffer || !enabled || !ctx || token !== voicePlayToken) return false;

const now = ctx.currentTime;
const src = ctx.createBufferSource();
src.buffer = buffer;
const clipGain = ctx.createGain();
clipGain.gain.setValueAtTime(0.0001, now);
clipGain.gain.linearRampToValueAtTime(1.0, now + 0.012);

const pt = extractPoint(worldPos);
if (pt && voicePanner) {
  setPannerPosition(voicePanner, pt.x, pt.y + 1.55, pt.z, now, 0);
  src.connect(clipGain);
  clipGain.connect(voicePanner);
} else {
  src.connect(clipGain);
  clipGain.connect(voiceBus);
}
activeVoice = { src, gain: clipGain };
isNpcSpeaking = true;
setAmbienceDuck(true);
```

### B. Automated Manifest Key-Parity Audit Script (Node One-Liner)

```js
// Run via node --input-type=module to verify every DE intro/quest line matches de/manifest.json
import fs from 'node:fs';
import { getNpcBaseDialogueDe, getNpcQuestDialogueDe } from './src/game/i18n.js';

const norm = (s) => String(s || '').toLowerCase().replace(/[“”„"‘’']/g, "'").replace(/\s+/g, ' ').trim();
const manifest = JSON.parse(fs.readFileSync('assets/audio/voices/de/manifest.json', 'utf8'));
const keys = new Set(Object.keys(manifest.byText).map(norm));
const prefixes = (manifest.byPrefix || []).map((p) => ({ npc: p.npc, p: norm(p.prefix) }));
const matched = (npc, line) => {
  const k = norm(line);
  return keys.has(k) || prefixes.some((e) => e.npc === npc && k.startsWith(e.p));
};

for (const npc of ['maren', 'hannes', 'lina', 'tarek', 'svenja']) {
  for (const ctx of [{ isNight: false, isWet: false }, { isNight: true, isWet: true }]) {
    for (const line of getNpcBaseDialogueDe(npc, ctx) || []) {
      if (!matched(npc, line)) console.error('UNMATCHED DE VOICE:', npc, line);
    }
  }
}
```

## 5. Domain Pitfalls & Guardrails

- **Smart-quote normalization traps**: German typographic quotes (`„…“`), curly apostrophes (`’`), and straight ASCII quotes (`"`) are normalized to `'` by `normalizeVoiceKey()`. Never bypass `normalizeVoiceKey` when indexing or querying `byText` / `byPrefix`.
- **Silent EN fallback masking broken DE keys**: `playNpcVoice` falls back to English when a German line misses `de/manifest.json`. Always verify DE key parity after editing `src/game/i18n.js` so German players never hear sudden English audio.
- **Disconnect clip `GainNode`s on both stop and end**: Both `stopNpcVoice` (after `60 ms`) and `src.onended` must `try { gain.disconnect(); } catch {}` to prevent long dialogue sessions from leaking nodes on `voicePanner`.
- **Gate ambient `"Moin!"` behind `!isNpcSpeaking`**: Never trigger `ambientMoin` over active NPC dialogue; keep the `45 s` cooldown (`lastAmbientMoinSec`) intact so passersby feel natural, not repetitive.
- **Preserve mid-dialogue live language switch**: `gameplay.refreshLanguage()` (`src/game/gameplay.js:649-674`) immediately replays the current line in the newly selected language; `stopNpcVoice()` guarantees clean cross-language handoff.

## 6. Verification & Descartes' Razor Protocol

1. **EN & DE dialogue voice trigger check** in headless Chromium:
   ```js
   const w = window.__galoppWorld;
   w.start(true);
   // Teleport to Maren near Commentator Tower, open EN dialogue, switch live to DE
   w.teleportPlayer(5, -13, 0);
   w.setLang('en');
   w.interact(); // opens Maren dialogue & triggers EN playNpcVoice
   w.setLang('de'); // refreshes open dialogue & replays DE clip cleanly
   console.log(w.getTelemetry().lang, w.getTelemetry().dialogueOpen, w.getTelemetry().audio);
   ```
2. **Manifest parity check**: Run the Node key-parity snippet above against `assets/audio/voices/de/manifest.json` and confirm `0` unmatched lines.
3. **Mandatory build & budget gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` console errors, `0` console warnings, and all 5 `[PASS]` checks.
4. **Log ledger entry**:
   ```bash
   node scripts/ledger.mjs add --domain audio --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "100% EN/DE voice key match, 0 warnings" --files "src/audio/soundscape.js,src/game/i18n.js"
   ```
