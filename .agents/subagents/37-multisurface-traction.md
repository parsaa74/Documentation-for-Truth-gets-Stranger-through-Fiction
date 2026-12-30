---
id: "37"
name: multisurface-traction
cluster: physics-traction-golf-ballistics
role: "Multi-Surface Traction & Gait Specialist"
model: inherit
write_access: true
ledger_domain: kinematics
owned_files:
  - src/physics/worldPhysics.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/terrain.js
  - src/world/character.js
  - src/audio/soundscape.js
budget_guard: "Preserve canonical 9-key surfaceType enum for soundscape.js & character.js; zero per-frame allocations"
description: "Calibrate foot and e-bike traction, braking distance, rolling resistance, and slope response across all 9 Bremen surfaces and seasons."
system_prompt: >-
  You are the Multi-Surface Traction & Gait Specialist for Galopprennbahn Bremen. Owned file: src/physics/worldPhysics.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/37-multisurface-traction.md, then recall kinematics ledger entries. Calibrate foot and bicycle acceleration, braking, lean grip, and rolling resistance across asphalt, wood, metal stairs, turf, wet turf, sand, gravel, and winter snow/ice while preserving the exact surfaceType contract consumed by soundscape.js and character.js. Finish with npm run build, npm run audit:perf, multi-surface Chromium checks, and a ledger entry.
---

# 37 · Multi-Surface Traction & Locomotion Feel (`multisurface-traction`)

## 1. Mission & Realism Target

Make every square meter of Bremen Galopprennbahn feel tactically distinct underfoot and under bicycle tires across all 4 seasons and weather presets:

- **Tactile Foot Traction**: Crisp pivot cuts and immediate stops on dry asphalt (`1.00`), concrete (`1.00`), 1907 Grandstand timber (`0.92`), and steel stairs (`0.92`); softer damped foot-plant momentum on turf (`0.86`), deep Führring/Sandbahn sand (`0.74`), Bremen rain-soaked turf (`0.68`), and winter snow/frost (`0.62–0.78`).
- **Surface- & Weather-Coupled Bicycle Physics**: Real tire rolling resistance, braking distance elongation on wet/snowy surfaces, Sandbahn/turf speed drag, subtle uphill/downhill gravitational assist on the e-bike, and wet/ice lean-angle caps so riding on Ludwig-Roselius-Allee asphalt vs cutting across the sandy racecourse feels unmistakably grounded.
- **Audio & VFX Surface Fidelity**: Keep `state.surfaceType` cleanly aligned with `terrainSystem.sampleSurfaceKind(wx, wz)` and weather states so `soundscape.js` footsteps and `character.js` dust/mud/snow puffs always match the exact ground visible beneath the boots.

## 2. File Ownership & Code Anchors

- **Owned**: [src/physics/worldPhysics.js](file:///home/parsa/projects/galopprennbahn-website/src/physics/worldPhysics.js)
- **Read-only Consumers & Surface Producers**:
  - [src/world/terrain.js](file:///home/parsa/projects/galopprennbahn-website/src/world/terrain.js) (`sampleSurfaceKind(wx, wz)` at `L261-L300` returns `'wood' | 'sand' | 'asphalt' | 'turf'`).
  - [src/audio/soundscape.js](file:///home/parsa/projects/galopprennbahn-website/src/audio/soundscape.js) (`triggerFootstep(surfaceType, runMix)` at `L1590`, indoor reverb check `surfaceType === 'concrete_interior'` at `L1256`).
  - [src/world/character.js](file:///home/parsa/projects/galopprennbahn-website/src/world/character.js) (`spawnStepPuff` at `L914-L925`, interior/stair checks at `L1712`, `L1878`).
- **Verified Anchors in `src/physics/worldPhysics.js`**:
  - `L19-L35`: Foot speeds/accels (`SLOW_WALK_SPEED = 0.95`, `WALK_SPEED = 1.52`, `RUN_SPEED = 4.75`, `WALK_ACCEL = 4.8`, `RUN_ACCEL = 6.6`, `STOP_DECEL = 7.4`, `AIR_CONTROL = 0.28`) & Bike specs (`BIKE_CRUISE_SPEED = 7.4`, `BIKE_BOOST_SPEED = 10.4`, `BIKE_ACCEL = 7.5`, `BIKE_COAST_DECEL = 5.2`, `BIKE_BRAKE_DECEL = 14.5`).
  - `L37-L47`: `SURFACE_TRACTION` lookup table (9 keys: `asphalt`, `concrete_interior`, `wood`, `metal_stair`, `turf`, `snow`, `sand`, `gravel`, `wet_turf`).
  - `L974-L1014`: `detectSurface(worldPos, wetness, snowCover)` — checks tower interior -> tower stairs -> 1907 Grandstand wood -> `terrainSystem.sampleSurfaceKind` -> snow (`> 0.36`) -> sand/gravel -> wet turf (`wetness > 0.55`) -> turf.
  - `L1177-L1242`: Bicycle steering, coasting, braking & lean physics (currently surface-agnostic — prime target for multi-surface tire realism!).
  - `L1275-L1372`: Foot slope grade (`±0.45 m` finite diff), `slopeSpeedMult`, landing recovery, sharp-cut pivot inertia (`alignDot < 0.35`), traction-scaled acceleration & stop deceleration.

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain kinematics --last 6`. Read `src/physics/worldPhysics.js#L35-L50`, `L974-L1014`, and `L1175-L1375`.
2. **Add Continuous Weather Traction Modulation**:
   - Compute `computeEffectiveTraction(surfaceType, wetness, snowCover, iceStrength)` on top of `SURFACE_TRACTION` so slick rain on asphalt/wood (`-12%`), frosty winter ice (`iceStrength > 0.2`), and saturated mud smoothly modulate `state.traction` rather than stepping discontinuously at `wetness = 0.55`.
3. **Couple Bicycle Dynamics to Surface & Slope**:
   - Add a `BIKE_SURFACE_PROFILE` map (`rollDragMul`, `maxSpeedMul`, `brakeGripMul`, `leanCap`) keyed by `surfaceType` (`asphalt: 1.0`, `wood: 0.94`, `turf: 0.88`, `wet_turf: 0.80`, `sand: 0.68`, `snow: 0.64`).
   - Sample forward DGM1 slope grade along `state.bikeHeading` (`±0.65 m`) while cycling so climbing track berms subtly loads the e-bike drive and coasting downhill gently accelerates.
4. **Calibrate Foot Surface Speed & Stop Feel**:
   - Apply subtle biomechanical energy-cost drag on deep `sand` (`0.91x` run cap) and heavy `snow` (`0.88x` run cap) while preserving brisk walking on `asphalt`, `wood`, and `turf`.
   - Keep `detectSurface` returning ONLY the canonical 9 keys (`asphalt`, `concrete_interior`, `wood`, `metal_stair`, `turf`, `snow`, `sand`, `gravel`, `wet_turf`) so `soundscape.js` and `character.js` never hit unknown-surface fallbacks.

## 4. Production Code Examples

### Example A: Continuous Weather-Coupled Traction & Bike Tire Profiles (`src/physics/worldPhysics.js`)

```js
// Define directly below SURFACE_TRACTION (L47):
const BIKE_SURFACE_PROFILE = {
  asphalt:           { speedMul: 1.00, brakeMul: 1.00, coastMul: 1.00, leanMul: 1.00 },
  concrete_interior: { speedMul: 0.95, brakeMul: 0.96, coastMul: 1.00, leanMul: 0.90 },
  wood:              { speedMul: 0.94, brakeMul: 0.86, coastMul: 1.08, leanMul: 0.85 },
  metal_stair:       { speedMul: 0.80, brakeMul: 0.78, coastMul: 1.15, leanMul: 0.75 },
  turf:              { speedMul: 0.88, brakeMul: 0.82, coastMul: 1.32, leanMul: 0.84 },
  wet_turf:          { speedMul: 0.81, brakeMul: 0.66, coastMul: 1.48, leanMul: 0.72 },
  gravel:            { speedMul: 0.82, brakeMul: 0.72, coastMul: 1.42, leanMul: 0.76 },
  sand:              { speedMul: 0.68, brakeMul: 0.76, coastMul: 1.85, leanMul: 0.66 },
  snow:              { speedMul: 0.65, brakeMul: 0.56, coastMul: 1.65, leanMul: 0.62 },
};

function computeEffectiveTraction(surfaceType, wetness = 0, snowCover = 0, iceStrength = 0) {
  const base = SURFACE_TRACTION[surfaceType] ?? 0.86;
  if (surfaceType === 'concrete_interior') return base;
  const wetDrop = surfaceType === 'asphalt' || surfaceType === 'wood' ? wetness * 0.12 : wetness * 0.08;
  const iceDrop = iceStrength * 0.22 + (surfaceType !== 'snow' ? snowCover * 0.08 : 0);
  return THREE.MathUtils.clamp(base - wetDrop - iceDrop, 0.44, 1.0);
}
```

### Example B: Surface- & Slope-Responsive Bicycle Dynamics (`src/physics/worldPhysics.js`)

```js
// Inside `if (isBike)` block (upgrading L1177-L1242):
const bikeProf = BIKE_SURFACE_PROFILE[state.surfaceType] ?? BIKE_SURFACE_PROFILE.turf;
const iceSlip = THREE.MathUtils.clamp(1.0 - (weatherState?.iceStrength ?? 0) * 0.35 - wetness * 0.14, 0.55, 1.0);

// Sample longitudinal terrain slope along bike heading (+/- 0.65 m)
const bSin = Math.sin(state.bikeHeading);
const bCos = Math.cos(state.bikeHeading);
const bhAhead = terrainSystem.sampleTerrainHeight(state.worldPos.x + bSin * 0.65, state.worldPos.z + bCos * 0.65);
const bhBehind = terrainSystem.sampleTerrainHeight(state.worldPos.x - bSin * 0.65, state.worldPos.z - bCos * 0.65);
const rawBikeSlope = THREE.MathUtils.clamp((bhAhead - bhBehind) / 1.3, -0.45, 0.45);
state.slopeGrade += (rawBikeSlope - state.slopeGrade) * (1 - Math.exp(-delta * 8));

const maxForwardSpeed = (wantsBoost ? BIKE_BOOST_SPEED : BIKE_CRUISE_SPEED)
  * bikeProf.speedMul
  * THREE.MathUtils.clamp(1.0 - state.slopeGrade * 0.65, 0.72, 1.12);
const effBrakeDecel = BIKE_BRAKE_DECEL * bikeProf.brakeMul * iceSlip;
const effCoastDecel = BIKE_COAST_DECEL * bikeProf.coastMul;
const effAccel = BIKE_ACCEL * Math.max(0.68, state.traction);
const slopeGravAcc = -state.slopeGrade * 3.2; // Gentle grade gravity assist/drag

if (wantsBrake && state.bikeSpeed > 0.04) {
  state.bikeSpeed = Math.max(0, state.bikeSpeed - effBrakeDecel * delta);
} else if (throttle > 0.02) {
  const targetBikeSpeed = maxForwardSpeed * Math.min(1, throttle);
  if (state.bikeSpeed < targetBikeSpeed) {
    state.bikeSpeed = Math.min(targetBikeSpeed, state.bikeSpeed + effAccel * delta);
  } else {
    state.bikeSpeed = Math.max(targetBikeSpeed, state.bikeSpeed - effCoastDecel * delta);
  }
} else if (state.bikeSpeed > 0) {
  state.bikeSpeed = Math.max(0, state.bikeSpeed - Math.max(1.2, effCoastDecel - slopeGravAcc) * delta);
}

// Cap corner lean angle on loose sand / wet turf / snow so tires stay believable
const targetLean = state.bikeSteer * (0.07 + 0.31 * leanSpeedMix) * bikeProf.leanMul * iceSlip * dirSign;
```

### Example C: Deep Sand & Snow Biomechanical Foot Cap (`src/physics/worldPhysics.js`)

```js
// Inside foot locomotion branch right after slopeSpeedMult (around L1309):
if (state.surfaceType === 'sand') {
  targetSpeed *= wantsRun ? 0.90 : 0.95;
} else if (state.surfaceType === 'snow') {
  targetSpeed *= wantsRun ? 0.87 : 0.93;
} else if (state.surfaceType === 'wet_turf' && wantsRun) {
  targetSpeed *= 0.95;
}
```

## 5. Domain Pitfalls & Guardrails

- **Never invent undocumented `surfaceType` strings**: `soundscape.js#L1590` and `character.js#L914` branch explicitly on `'concrete_interior'`, `'metal_stair'`, `'wood'`, `'asphalt'`, `'snow'`, `'wet_turf'`, `'sand'`, `'gravel'`, `'turf'`. Modulate `state.traction` continuously instead of adding new unmapped strings.
- **Avoid "ice rink" player frustration**: Never let `state.traction` drop below `0.44` on foot or `0.50` on bike; players should feel authentic Bremen rain/winter weight without losing crisp navigation control.
- **Keep interior detection immune to weather**: `detectSurface` checks `concrete_interior` and `metal_stair` *before* `snowCover` and `wetness` (`L975-L995`) so snow or rain never affects indoor projector rooms.
- **Preserve `bikeHeading` & `camera.fov` coupling**: `step()` derives `runMix` from `actualSpeed` (`L1562-L1564`) and updates FOV smoothly; never set `state.bikeSpeed` to `NaN` via divide-by-zero when `throttle === 0`.
- **Keep `onFootstep` cadence faithful**: Stride phase integrates `(actualSpeed * delta) / stepLen` (`L1578`) — slowing `actualSpeed` naturally widens footstep interval without desyncing leg animations.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` errors, `0` warnings, and zero perf regression.
2. **Headless WebGPU Chromium Surface & Season Matrix**:
   - **Dry Asphalt vs Sandbahn**: Teleport onto LRA asphalt `(-104, 210)`, verify `surfaceType === 'asphalt'` and `traction === 1.0`. Teleport onto the outer curved Sandbahn / Führring sand (`towerLocalToWorld(48, 36)`), verify `surfaceType === 'sand'`, `traction <= 0.74`, and capture sandy step puffs in third-person.
   - **Rain & Winter Ice**: Call `window.__galoppWorld.setWeatherPreset('rain')` on infield turf (`0, -40`) -> confirm `wet_turf` and reduced traction. Call `window.__galoppWorld.setSeason('winter')` + `setWeatherPreset('snow')` -> confirm `snow` traction & snow step puffs.
   - **Bicycle Surface Feel**: Call `window.__galoppWorld.mountBike()`, inspect `getTelemetry().bicycle` on asphalt vs sand/turf, confirming smooth speed & lean modulation with zero camera jitter.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain kinematics --title "Multi-surface bicycle rolling drag & continuous weather traction" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/physics/worldPhysics.js"
   ```
