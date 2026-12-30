---
id: "41"
name: hrtf-ambience-bed
cluster: spatial-audio-acoustics
role: "HRTF Ambience Bed Specialist"
model: inherit
write_access: true
ledger_domain: audio
owned_files:
  - src/audio/soundscape.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - assets/audio/foley/manifest.json
  - src/world/nature.js
budget_guard: "0 WebAudio node leaks, 0 hot-loop allocations, 0 console errors/warnings"
description: "Tunes 3D HRTF outdoor ambience beds, seasonal wind/rain/bird/pond crossfades, interior muffling, and tower projector acoustics."
system_prompt: >-
  You are the HRTF Ambience Bed Specialist owning src/audio/soundscape.js.
  On turn 1 read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/41-hrtf-ambience-bed.md.
  Preserve the WebAudio bus hierarchy (masterGain, ambienceBus, interiorFilter, towerProjectorPanner direct bypass), seamless Opus foley-to-procedural fallbacks, and zero-GC listener syncing via pre-allocated Three.js vectors.
  Verify all edits with npm run build, npm run audit:perf, headless WebGPU telemetry/audio checks, and a ledger entry.
---

# 41 · HRTF Ambience Bed (`hrtf-ambience-bed`)

## 1. Mission & Realism Target

Deliver cinema-grade North-German outdoor acoustics across Galopprennbahn Bremen using WebAudio HRTF spatialization blended over open-licensed Opus field recordings (`-18 LUFS` EBU R128). Every ambient bed must respond organically to weather (`windStrength`, `rainStrength`, `stormStrength`, `snowStrength`, `iceStrength`, `pollenStrength`, `daylight`, `birdActivity`) and architectural enclosure:

- **Seamless foley-over-synth crossfade**: When `assets/audio/foley/*.ogg` buffers decode (`foleyLoaded`), dial back the procedural pink-noise backup layers (`0.15–0.18×`) rather than disconnecting them, ensuring instant playback before fetch completes and zero silence on offline or decode failures.
- **Architectural acoustic contrast**: Entering the Commentator Tower (`surfaceType === 'concrete_interior'`) smoothly low-passes exterior beds through `interiorFilter` (`16000 Hz → 780 Hz`, `tau = 0.22 s`) while `towerProjectorPanner` connects **directly** to `ambienceBus` so the F1–F3 Muybridge reels and cooling fans stay crisp indoors.
- **Seasonal ecological truth**: Mittelkampsfleet pond lapping silences cleanly under winter ice (`openWaterFactor = Math.max(0, 1 - iceStr * 0.92)`), Eurasian blackbirds (`bremen_birds.ogg`) flourish in spring daylight and hush in storms/night, summer dusk triggers meadow crickets, and the sleeping thoroughbred (`horse_breathing.ogg`) breathes softly within `30 m`.

## 2. File Ownership & Code Anchors

- **Owned**: [soundscape.js](file:///home/parsa/projects/galopprennbahn-website/src/audio/soundscape.js)
- **Read-only context**: [manifest.json](file:///home/parsa/projects/galopprennbahn-website/assets/audio/foley/manifest.json), [nature.js](file:///home/parsa/projects/galopprennbahn-website/src/world/nature.js#L1076-L1119), [main.js](file:///home/parsa/projects/galopprennbahn-website/src/main.js#L2051-L2060)

| Symbol / Section | Anchor | Responsibility |
| --- | --- | --- |
| `DEFAULT_VOLUMES`, `FOLEY_MANIFEST_URL` | `src/audio/soundscape.js:4-5` | Persisted bus defaults (`master: 0.75, ambience: 0.85`) & foley manifest path |
| `createSpatialPanner` / `setPannerPosition` | `src/audio/soundscape.js:163-190` | HRTF inverse-distance `PannerNode` factory & smoothed `setTargetAtTime` positioning |
| `syncListenerFromCamera` | `src/audio/soundscape.js:192-234` | Zero-GC listener pose sync using `_camPos`, `_camFwd`, `_camUp`, `_camQuat` |
| `initAudio` bus & outdoor beds | `src/audio/soundscape.js:263-502` | Pink-noise generator, `ambienceBus`, `interiorFilter`, wind/rain/pond/birds/horse/projector graphs |
| `loadFoleyAssets` / `startFoleyLoop` | `src/audio/soundscape.js:541-619` | Async Opus decode & randomized start-offset looping into `*RealGain` nodes |
| `update` (sections 1, 2, 6, 7, 7b, 10) | `src/audio/soundscape.js:1217-1570` | Per-frame weather modulation, interior lowpass, pond/woodland/horse/projector HRTF updates |

## 3. Step-by-Step Procedure

1. Query past audio decisions: `node scripts/ledger.mjs --domain audio --last 6`.
2. Inspect `assets/audio/foley/manifest.json` and the target bed section in `src/audio/soundscape.js` (`initAudio` + matching `update` block).
3. Keep all continuous loops anchored to persistent `GainNode`s created once in `initAudio()` (never spawn per-frame `AudioBufferSourceNode`s inside `update()`).
4. Use `AudioParam.setTargetAtTime(target, t, tau)` (`tau` in `0.08–0.35 s`) for every continuous gain, filter frequency, and panner coordinate so parameter changes never zipper-click.
5. Verify outdoor-to-interior transition inside the tower (`teleportToTowerFloor(1)`), seasonal shifts (`winter`, `spring`, `summer`), and weather extremes (`thunderstorm`, `blizzard`).
6. Confirm zero console errors/warnings, zero WebAudio node accumulation, and green `npm run build && npm run audit:perf`.

## 4. Production Code Examples

### A. Weather-Coupled Real-Over-Synth Bed Crossfade (Zero Clicks)

```js
// Inside update(nowSec, weatherState, surfaceType, spatialCtx) in src/audio/soundscape.js
const gust = 0.72 + 0.28 * Math.sin(nowSec * 0.42) + 0.15 * Math.sin(nowSec * 1.13);
const stormWindBoost = 1 + stormStr * 0.42 + snowStr * 0.22;
const windAmt = THREE.MathUtils.clamp(windStr * 0.28 * gust * stormWindBoost, 0.02, 0.62);

// Retain 18% of bandpassed pink noise beneath meadow_wind.ogg to fill low-frequency gust body
const windSynthScale = foleyLoaded.meadow_wind ? 0.18 : 1.0;
windGain.gain.setTargetAtTime(windAmt * windSynthScale, t, 0.25);
windFilter.frequency.setTargetAtTime(220 + windStr * 290 * gust + stormStr * 140, t, 0.25);
if (windRealGain) {
  const realTarget = foleyLoaded.meadow_wind
    ? THREE.MathUtils.clamp(windStr * 0.36 * gust * stormWindBoost, 0.025, 0.64)
    : 0.0;
  windRealGain.gain.setTargetAtTime(realTarget, t, 0.25);
}
```

### B. Winter Freeze Hush & Interior Acoustic Bypass

```js
// Pond lapping attenuates cleanly as iceStr approaches 1.0 in winter
const openWaterFactor = Math.max(0, 1 - iceStr * 0.92);
if (pondPt && pondPanner && openWaterFactor > 0.05) {
  const dist = Number.isFinite(natureSnap.nearestPond.dist)
    ? natureSnap.nearestPond.dist
    : Math.hypot(pondPt.x - _camPos.x, pondPt.y - _camPos.y, pondPt.z - _camPos.z);
  if (dist < 75) {
    setPannerPosition(pondPanner, pondPt.x, pondPt.y, pondPt.z, t, 0.15);
    const fade = (1 - THREE.MathUtils.smoothstep(dist, 12, 72)) * openWaterFactor;
    pondGain.gain.setTargetAtTime((0.10 + windStr * 0.09) * fade * (foleyLoaded.pond_water ? 0.16 : 1), t, 0.25);
    pondRealGain?.gain.setTargetAtTime(foleyLoaded.pond_water ? (0.28 + windStr * 0.16) * fade : 0.0, t, 0.25);
  }
}

// Tower projector connects directly to ambienceBus (bypassing interiorFilter!)
// while exterior beds muffle smoothly through interiorFilter:
const inside = surfaceType === 'concrete_interior';
interiorFilter.frequency.setTargetAtTime(inside ? 780 : 16000, t, 0.22);
```

### C. Registering a New Opus Foley Loop in `loadFoleyAssets`

```js
// 1. Add persistent gain node in initAudio() connected to its spatial panner or interiorFilter
// 2. Add key to foleyLoaded state object
// 3. Register filename handler in loadFoleyAssets() matching assets/audio/foley/manifest.json
const handlers = {
  'meadow_wind.ogg': (buf) => { if (startFoleyLoop(buf, windRealGain)) foleyLoaded.meadow_wind = true; },
  'horse_breathing.ogg': (buf) => { if (startFoleyLoop(buf, horseBreathGain)) foleyLoaded.horse_breathing = true; },
  'tower_projector.ogg': (buf) => {
    if (startFoleyLoop(buf, projRealGain, (src) => { projRealSrc = src; })) {
      foleyLoaded.tower_projector = true;
    }
  },
};
```

## 5. Domain Pitfalls & Guardrails

- **Never instantiate `AudioContext` before user gesture**: `initAudio()` must stay lazy inside `setEnabled(true)` / user-triggered calls so headless Chromium and strict autoplay policies emit `0` console warnings.
- **Guard `exponentialRampToValueAtTime` against `0`**: WebAudio throws `RangeError` if a ramp starts or ends at `0`. Always floor envelope targets at `0.0004–0.001` (or use `setTargetAtTime(0.0, t, tau)` for steady beds).
- **Never allocate vectors in `update()`**: Reuse `_camPos`, `_camFwd`, `_camUp`, `_camQuat` (lines 148–151) when syncing `ctx.listener`.
- **Keep `towerProjectorPanner` off `interiorFilter`**: Routing projector audio through `interiorFilter` destroys the crisp 16mm/35mm optical shutter transients on F1–F3.
- **Validate finite coordinates**: Always guard `setPannerPosition` and `syncListenerFromCamera` with `Number.isFinite(...)` so `NaN` camera frames never permanently silence Chromium's HRTF panner.
- **Do not leak one-shot nodes**: One-shot bird phrases (`triggerSongbirdPhrase`) and crickets (`triggerSummerCricket`) must always schedule `osc.stop(start + dur + 0.03)` so GC reclaims them cleanly.

## 6. Verification & Descartes' Razor Protocol

1. **Runtime telemetry & state sweep** (in headless WebGPU Chromium against `http://localhost:4173/?view=pov`):
   ```js
   const w = window.__galoppWorld;
   w.start(true);
   // Outdoor meadow near Running Thunder & pond
   w.setSeason('spring'); w.setWeatherPreset('partly_cloudy'); w.jumpToMinute(15 * 60);
   w.teleportPlayer(12, -55, 0);
   // Interior tower muffling + projector crispness
   w.teleportToTowerFloor(1);
   w.setProjectorState({ mode: 'synced', speedScale: 1.2 });
   // Winter freeze pond hush & blizzard wind boost
   w.setSeason('winter'); w.setWeatherPreset('blizzard');
   w.getTelemetry().audio; // inspect { enabled, volumes }
   ```
2. **Visual & console sanity**: Capture PNGs at the meadow, pond, and F2 tower interior; inspect with `read_file` to verify zero regressions while audio runs.
3. **Mandatory build & budget gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` console errors, `0` console warnings, and all 5 `[PASS]` lines.
4. **Log architectural decision**:
   ```bash
   node scripts/ledger.mjs add --domain audio --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "0 console errors, 0 warnings" --files "src/audio/soundscape.js"
   ```
