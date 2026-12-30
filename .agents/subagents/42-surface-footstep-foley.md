---
id: "42"
name: surface-footstep-foley
cluster: spatial-audio-acoustics
role: "Surface Footstep Foley Specialist"
model: inherit
write_access: true
ledger_domain: audio
owned_files:
  - src/audio/soundscape.js
  - src/physics/worldPhysics.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/terrain.js
budget_guard: "0 WebAudio node leaks, 0 hot-loop allocations, 0 console errors/warnings"
description: "Synchronizes surface detection, traction, stride cadence, landing impacts, and material-accurate footstep synthesis across all 9 ground types."
system_prompt: >-
  You are the Surface Footstep Foley Specialist owning src/audio/soundscape.js and src/physics/worldPhysics.js.
  On turn 1 read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/42-surface-footstep-foley.md.
  Keep detectSurface, SURFACE_TRACTION, anatomically accurate stride cadence, and triggerFootstep aligned across all 9 site materials (turf, wet_turf, snow, asphalt, gravel, sand, wood, metal_stair, concrete_interior) with zero per-step leaks or physics regressions.
  Verify with npm run build, npm run audit:perf, multi-surface telemetry sweeps, and a ledger entry.
---

# 42 · Surface Footstep Foley (`surface-footstep-foley`)

## 1. Mission & Realism Target

Give every stride across Galopprennbahn Bremen tactile ground truth matching the exact surface beneath the visitor's boots. `worldPhysics.js` already classifies **9 physical materials** (`asphalt`, `concrete_interior`, `wood`, `metal_stair`, `turf`, `snow`, `sand`, `gravel`, `wet_turf`) and drives step triggers from a biomechanical 2-step cycle (`1.42 m` walk → `2.75 m` run), vault landings (`runMix = 0.72`), and fall touchdowns (`runMix = 0.85`).

Realism goals:
- **Complete 9-surface timbral coverage**: Extend `triggerFootstep(surfaceType, runMix)` so `wood` (1907 Alte Tribüne hollow plank resonance), `asphalt` (Ludwig-Roselius-Allee crisp rubber heel slap), `gravel` (Führring multi-grain mineral crunch), and `sand` (dressage arena / golf bunker soft shear) sound unmistakably distinct from `turf`, `wet_turf`, `snow`, `metal_stair`, and `concrete_interior`.
- **Organic step micro-variation**: Randomize pink-noise buffer offsets, filter center frequencies (±12%), and heel-to-toe transient separation so consecutive steps never trigger machine-gun repetition.
- **Velocity & landing weight coupling**: Scale impact low-end body and transient sharpness with `runMix` (`0.0` slow walk, `0.3–0.5` brisk walk, `0.85–1.0` sprint or drop landing) while keeping footsteps on `sfxBus` (unaffected by `interiorFilter`).

## 2. File Ownership & Code Anchors

- **Owned**: [soundscape.js](file:///home/parsa/projects/galopprennbahn-website/src/audio/soundscape.js), [worldPhysics.js](file:///home/parsa/projects/galopprennbahn-website/src/physics/worldPhysics.js)
- **Read-only context**: [terrain.js](file:///home/parsa/projects/galopprennbahn-website/src/world/terrain.js), [main.js](file:///home/parsa/projects/galopprennbahn-website/src/main.js#L1899-L1907)

| Symbol / Section | Anchor | Responsibility |
| --- | --- | --- |
| `SURFACE_TRACTION` | `src/physics/worldPhysics.js:37-47` | Traction lookup for all 9 surface types (`asphalt: 1.0` down to `wet_turf: 0.68`) |
| `detectSurface` | `src/physics/worldPhysics.js:972-1014` | Tower interior, steel stair, 1907 timber deck, terrain surface mask, snow & wetness priority |
| Vault & landing triggers | `src/physics/worldPhysics.js:1108`, `:1546-1559` | High-energy footstep callbacks (`0.72` vault plant, `0.85` jump/drop landing) |
| Biomechanical stride trigger | `src/physics/worldPhysics.js:1574-1584` | `stepLen = lerp(1.42, 2.75, strideExt)`, `stepHalf = Math.floor(state.stride * 2)` |
| `triggerFootstep` | `src/audio/soundscape.js:1591-1639` | Player footstep synthesis routed to `sfxBus` |
| `triggerNpcStep` | `src/audio/soundscape.js:1115-1130`, `:1479-1486` | Spatialized walker/jogger steps routed through `npcPanner` (`< 22 m`) |

## 3. Step-by-Step Procedure

1. Recall previous audio/physics pitfalls: `node scripts/ledger.mjs --domain audio --last 6`.
2. Verify surface classification boundaries in `detectSurface()` (`src/physics/worldPhysics.js:972-1014`) against `terrainSystem.sampleSurfaceKind(wx, wz)` so every landmark zone maps cleanly (`tower` → `concrete_interior`, rear/side stairs → `metal_stair`, Alte Tribüne → `wood`, Führring → `gravel`, LRA/parking → `asphalt`, dressage arena → `sand`, winter `snowCover > 0.36` → `snow`).
3. Keep `detectSurface()` allocation-free using the pre-allocated `localTmp` vector and check `snowCover` priority relative to `asphalt`/`wood` (cleared paved roads stay `asphalt`, open turf becomes `snow`).
4. In `triggerFootstep(surfaceType, runMix)` (`src/audio/soundscape.js:1591`), synthesize each surface with bounded short nodes (`<= 0.18 s` duration) connected to `sfxBus` with explicit `src.start(t, offset, dur)` or `osc.stop(t + dur)` so nodes self-dispose.
5. Keep NPC footsteps (`triggerNpcStep`) lighter and narrower (`npcPanner`, `< 22 m`) so crowd steps enrich presence without masking player footsteps.
6. Test surface transitions across all 9 materials via `window.__galoppWorld.teleportPlayer(...)` and validate zero console warnings/errors.

## 4. Production Code Examples

### A. Material-Accurate Multi-Layer `triggerFootstep` Synthesis (All 9 Surfaces)

```js
// Drop-in enhancement for triggerFootstep(surfaceType = 'turf', runMix = 0) in src/audio/soundscape.js
function triggerFootstep(surfaceType = 'turf', runMix = 0) {
  if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
  const t = ctx.currentTime;
  const r = THREE.MathUtils.clamp(runMix, 0, 1);

  const playNoiseBurst = (type, freq, q, peak, attack, decay, delay = 0) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = type;
    flt.frequency.value = freq;
    if (q != null) flt.Q.value = q;
    const env = ctx.createGain();
    const s = t + delay;
    env.gain.setValueAtTime(0.0008, s);
    env.gain.exponentialRampToValueAtTime(Math.max(0.002, peak), s + attack);
    env.gain.exponentialRampToValueAtTime(0.0005, s + decay);
    src.connect(flt);
    flt.connect(env);
    env.connect(sfxBus);
    src.start(s, Math.random() * 2.1, decay + 0.03);
  };

  if (surfaceType === 'metal_stair') {
    playNoiseBurst('bandpass', 920 + Math.random() * 260, 3.8, 0.20 + r * 0.12, 0.006, 0.13);
    const ring = ctx.createOscillator();
    const rg = ctx.createGain();
    ring.type = 'triangle';
    ring.frequency.setValueAtTime(410 + Math.random() * 55, t);
    ring.frequency.exponentialRampToValueAtTime(340, t + 0.11);
    rg.gain.setValueAtTime(0.0008, t);
    rg.gain.exponentialRampToValueAtTime(0.07 + r * 0.05, t + 0.005);
    rg.gain.exponentialRampToValueAtTime(0.0004, t + 0.11);
    ring.connect(rg); rg.connect(sfxBus);
    ring.start(t); ring.stop(t + 0.12);
  } else if (surfaceType === 'wood') {
    // 1907 Alte Tribüne hollow timber resonance + heel scuff
    const thump = ctx.createOscillator();
    const tg = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(165 + Math.random() * 30, t);
    thump.frequency.exponentialRampToValueAtTime(78, t + 0.075);
    tg.gain.setValueAtTime(0.0008, t);
    tg.gain.exponentialRampToValueAtTime(0.14 + r * 0.09, t + 0.008);
    tg.gain.exponentialRampToValueAtTime(0.0004, t + 0.085);
    thump.connect(tg); tg.connect(sfxBus);
    thump.start(t); thump.stop(t + 0.095);
    playNoiseBurst('bandpass', 640 + Math.random() * 180, 1.5, 0.11 + r * 0.07, 0.01, 0.085);
  } else if (surfaceType === 'gravel') {
    // Führring parade ring: staggered 3-grain mineral displacement
    playNoiseBurst('bandpass', 2100 + Math.random() * 550, 1.4, 0.14 + r * 0.09, 0.008, 0.075, 0.0);
    playNoiseBurst('bandpass', 2850 + Math.random() * 650, 1.8, 0.10 + r * 0.06, 0.006, 0.065, 0.026);
    playNoiseBurst('highpass', 1700 + Math.random() * 400, 0.9, 0.07 + r * 0.05, 0.010, 0.080, 0.052);
  } else if (surfaceType === 'asphalt') {
    // Crisp rubber sole heel strike + brief toe push-off
    playNoiseBurst('bandpass', 780 + Math.random() * 180, 1.9, 0.17 + r * 0.10, 0.006, 0.062, 0.0);
    playNoiseBurst('highpass', 1650 + Math.random() * 280, 0.8, 0.06 + r * 0.05, 0.005, 0.045, 0.028);
  } else if (surfaceType === 'sand') {
    playNoiseBurst('bandpass', 1480 + Math.random() * 340, 0.8, 0.13 + r * 0.08, 0.020, 0.135);
  } else if (surfaceType === 'concrete_interior') {
    playNoiseBurst('bandpass', 460 + Math.random() * 120, 1.6, 0.16 + r * 0.10, 0.009, 0.09);
  } else if (surfaceType === 'snow') {
    playNoiseBurst('bandpass', 1950 + Math.random() * 680, 1.15, 0.18 + r * 0.11, 0.022, 0.145);
  } else if (surfaceType === 'wet_turf') {
    playNoiseBurst('bandpass', 1350 + Math.random() * 350, 0.9, 0.15 + r * 0.10, 0.015, 0.11);
  } else {
    playNoiseBurst('lowpass', 620 + Math.random() * 180, null, 0.14 + r * 0.10, 0.018, 0.10);
  }
}
```

### B. Surface Detection & Landing Coupling Guard (`worldPhysics.js`)

```js
// In src/physics/worldPhysics.js: keep double-trigger suppressed on touchdown frames
const stepHalf = Math.floor(state.stride * 2);
if (
  !isBike &&
  stepHalf !== state.lastStepHalf &&
  state.grounded &&
  actualSpeed > 0.22 &&
  state.landingImpact === 0
) {
  state.lastStepHalf = stepHalf;
  if (onFootstep) onFootstep(state.surfaceType, state.isSlowWalk ? 0 : runMix);
}
```

## 5. Domain Pitfalls & Guardrails

- **Prevent double-firing on jump landings**: `worldPhysics.js:1581` explicitly checks `state.landingImpact === 0` so touchdown footsteps (`L1556`) never overlap a stride-half crossover on the same frame. Preserve that guard.
- **Avoid rapid chatter at micro-speeds**: Keep the `actualSpeed > 0.22` gate before firing `onFootstep` so gentle slope creep or deceleration settle never plays ghost footsteps.
- **Do not silence steps while cycling**: Footsteps are intentionally suppressed when `isBike === true`; cycling road contact lives in Agent 43's `bikeTireGain`/`bikeHubGain`.
- **Stay strictly inside `noiseBuffer.duration`**: `noiseBuffer` is 3 seconds long (`ctx.sampleRate * 3`); keep randomized start offsets `<= 2.2 s` so `src.start(t, offset, dur)` never clips past buffer end.
- **Keep `SURFACE_TRACTION` in sync**: If you ever introduce a new surface ID in `detectSurface()`, add its traction entry to `SURFACE_TRACTION` (`worldPhysics.js:37-47`) and a matching acoustic branch in `triggerFootstep()`.

## 6. Verification & Descartes' Razor Protocol

1. **Multi-surface classification check** via `window.__galoppWorld` in headless Chromium:
   ```js
   const w = window.__galoppWorld;
   w.start(true);
   // Turf meadow, Alte Tribüne timber, Führring gravel, LRA asphalt, Tower interior, Winter snow
   const spots = [
     ['turf', 10, -40],
     ['wood', 33, 2],
     ['gravel', 48, 46],
     ['asphalt', -104, 198],
   ];
   for (const [label, x, z] of spots) {
     w.teleportPlayer(x, z, 0);
     console.log(label, w.getTelemetry().playerPosition, w.getTelemetry().grounded);
   }
   w.teleportToTowerFloor(1);
   w.setSeason('winter'); w.setWeatherPreset('snow_flurry');
   ```
2. **Visual & stride-sync inspection**: Verify via headless WebGPU screenshot on the rear steel stair and 1907 timber deck that `footTelemetry` stays ground-flush while steps trigger cleanly.
3. **Build & perf budget gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` console errors, `0` console warnings, and all 5 `[PASS]` checks.
4. **Record ledger entry**:
   ```bash
   node scripts/ledger.mjs add --domain audio --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "9/9 surface foley parity, 0 console warnings" --files "src/audio/soundscape.js,src/physics/worldPhysics.js"
   ```
