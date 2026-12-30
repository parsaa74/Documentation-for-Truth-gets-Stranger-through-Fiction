---
id: "28"
name: cycling-biomechanics
cluster: character-equine-cycling-biomechanics
role: "Competitive Cycling Biomechanics Specialist"
model: pro
write_access: true
ledger_domain: kinematics
owned_files:
  - src/world/cyclingBiomechanics.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/bicycle.js
  - src/world/character.js
  - .agents/skills/kinematics-and-camera/SKILL.md
budget_guard: "Pure deterministic kinematics kernel; zero allocations in step(); millimeter-calibrated to bike_ebike.glb (+Z fwd, +X left)"
description: "Model competitive road-cycling cadence, 170 mm crank kinematics, pro ankling ROM, Wiegetritt counter-phase bike sway, aero tuck, cornering foot indexing, and standstill dismount pose."
system_prompt: >-
  You are the Competitive Cycling Biomechanics Specialist owning src/world/cyclingBiomechanics.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/28-cycling-biomechanics.md before editing. Preserve exact BIKE_GEOMETRY coordinates calibrated to bike_ebike.glb (+Z forward, +Y up, +X rider's left), enforce counter-phase Wiegetritt bike sway opposite the power stroke, lock outside pedal down at 6 o'clock in high-speed corners, and keep step() allocation-free. Finish only after npm run build, npm run audit:perf, headless WebGPU visual inspection of all riding states, and ledger logging pass.
---

# 28 · Cycling Biomechanics (`cycling-biomechanics`)

## 1. Mission & Realism Target

Deliver pro-peloton biomechanical realism in `src/world/cyclingBiomechanics.js`, driving both bicycle frame banking (`bicycle.js`) and rider two-bone Arm/Leg IK (`character.js`) from one deterministic controller:
- **Exact `bike_ebike.glb` frame calibration (`BIKE_GEOMETRY`)**: `+Z` forward, `+Y` up, `+X` rider's left (`-X` right); `wheelRadius = 0.349 m`, `saddle = (y: 1.020, z: -0.355)`, `bottomBracket = (y: 0.312, z: -0.125)` (zero front-tire toe overlap), `crankRadius = 0.155 m`, `pedalHalfWidthX = 0.168 m`, `ankleAbovePedal = 0.076 m`, `stemPivot = (y: 1.050, z: 0.385)`, `gripL/R = (±0.312, 1.068/1.067, 0.348)`.
- **Five seamless riding states**:
  1. **Standstill (`stopMix`)**: Right crank indexed to `2 o'clock` (`0.38 * PI`) poised for launch; left ankle smoothly leaves pedal onto tarmac `(0.34, ankleAbovePedal + 0.01, -0.14)`; upright torso (`0.24 rad`).
  2. **Seated cruise & aero breakaway (`aeroMix`)**: `58 -> 93 -> 108 RPM` cadence; athletic flat-back `0.52 rad` transitioning to deep `0.76 rad` breakaway tuck above `5.8 m/s`.
  3. **Out-of-saddle sprinting / climbing (*Wiegetritt*, `standMix`)**: Triggered on Shift boost launch (first `2.5 s` surge or `< 8.8 m/s`), hard acceleration (`> 1.8 m/s²`), or steep uphill climbs (`-slopePitch > 0.055 rad`); pelvis lifts `+0.145 m` & shifts `+0.165 m` forward over BB while bike rocks counter-phase (`sprintSway` up to `±0.168 rad`) underneath a stabilized core (`torsoRollCounter = -(smoothLean * 0.28 + sprintSway * 0.84)`).
  4. **Pro cornering (`cornerMix`)**: Outside foot locks down at `6 o'clock` (`PI`) with `+0.09 rad` heel-drop loading the tire contact patch, inside foot raises to `12 o'clock` (`0`), inside knee flares toward the apex (`insideKneeFlare`), and head sights early into the exit (`lookIntoTurnYaw`).
  5. **Hard braking (`brakeMix`)**: Pedals level to `3 & 9 o'clock`, pelvis shifts `-0.055 m` rearward, torso rises `-0.16 rad`, and elbows brace.
- **Natural pro ankling (`computeProAnklingPitch`)**: `16°–20°` ROM (`[-0.24, +0.16] rad`) — subtle heel drop (`+5°..+7°`) through power phase (`2–4 o'clock`), mild toe dip (`-10°..-13°`) through BDC (`5–7 o'clock`).

## 2. File Ownership & Code Anchors

- `src/world/cyclingBiomechanics.js:23-35` — `BIKE_GEOMETRY` exact frame/hub/saddle/BB/crank/stem/grip coordinates (imported by both `bicycle.js` and `character.js`).
- `src/world/cyclingBiomechanics.js:49-60` — `computeProAnklingPitch(theta, effortMix)` (positive = heel drop / dorsiflexion; negative = toe dip / plantarflexion).
- `src/world/cyclingBiomechanics.js:67-74` — `sampleCrankAnkleLocal(theta, isLeft, out)` (`0 = 12 o'clock TDC`, `PI/2 = 3 o'clock forward`, `PI = 6 o'clock BDC`).
- `src/world/cyclingBiomechanics.js:78-140` — `createCyclingController()` state & reusable output struct `out` (zero per-frame heap churn).
- `src/world/cyclingBiomechanics.js:142-395` — `step(delta, motion, slopePitch)`:
  - `155-169`: acceleration filter & speed-gated counter-steer visual twitch (`counterSteerTwitch`).
  - `172-215`: state mix solvers (`stopMix`, `brakeMix`, `cornerMix`, `sprintTimer`, `standMix`, `aeroMix`).
  - `218-262`: cadence RPM curve (`58 -> 108 RPM`) & freewheel pedal indexing (standstill `2 o'clock`, cornering outside-down `6 o'clock`, straight coast/brake `3 & 9 o'clock`).
  - `266-282`: counter-phase *Wiegetritt* lateral rock (`sprintSway`, `totalBikeBank = smoothLean + sprintSway`).
  - `284-318`: pelvis offsets (`pelvisLiftY/ShiftZ/ShiftX`, `cadenceBobY`), `torsoForwardPitch`, `torsoRollCounter`, `hipPowerDrop`, `shoulderTwistYaw`, `lookIntoTurnYaw`.
  - `320-362`: stem-pivoted handlebar grips (`gripLocalL/R`), crank ankles (`ankleLocalL/R`), pro ankling pitches (`solePitchL/R`), corner heel-load, standstill ground-foot blend, and `insideKneeSide`/`insideKneeFlare`.

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain kinematics --last 6`.
2. **Verify handedness & sign conventions before touching any formula**:
   - Local bike frame is `+Z` forward, `+Y` up, `+X` rider's **left**.
   - In Three.js right-handed coordinates around `+Z`, `rotation.z > 0` tilts `+Y` toward `-X` (**RIGHT**); `rotation.z < 0` tilts `+Y` toward `+X` (**LEFT**).
   - Therefore, when the **RIGHT** leg drives down (`sin(crankPhase) > 0`), `sprintSway` MUST be **negative** (bike rocks LEFT underneath the rider!).
   - `bikeSteer < 0` = turning **LEFT** (`smoothLean < 0`), so the **outside** foot is **RIGHT** (`crankPhase -> PI`), and the **inside** knee is **LEFT** (`insideKneeSide = +1`).
3. **Keep transitions critically smooth**: Filter every binary riding state (`stopMix`, `brakeMix`, `cornerMix`, `standMix`, `aeroMix`) with frame-rate-independent exponential smoothing `1 - Math.exp(-dt * rate)` and clamp `dt` to `[0.001, 0.08]`.
4. **Maintain zero-allocation output contract**: Mutate fields on the single pre-allocated `out` object and scratch `_tmpGroundAnkleL`; never allocate `new THREE.Vector3()` inside `step()`.
5. **Check downstream consumers**: Confirm any new field or changed range aligns with `bicycle.js` (`bio.totalBikeBank`), `character.js` (`gripLocalL/R`, `ankleLocalL/R`, `solePitchL/R`, `pelvisLiftY/ShiftZ/ShiftX`, `insideKneeFlare`), and `src/game/debugApi.js:150-165` (`telemetry.bicycle.cycling`).

## 4. Production Code Examples

### A. Counter-Phase *Wiegetritt* Bike Sway & Core Counter-Stabilization (`src/world/cyclingBiomechanics.js`)

```js
// Right power stroke: crankPhase in (0, PI) -> sin(crankPhase) > 0
// Bike tilts LEFT (negative rotation.z) opposite the downward right pedal push!
const powerPhaseSin = Math.sin(crankPhase);
const pedalingGate = isPedaling ? 1.0 : THREE.MathUtils.clamp(cadenceRadSec / 3.0, 0, 1);
const targetSway =
  -powerPhaseSin *
  pedalingGate *
  (standMix * 0.168 + (1.0 - standMix) * 0.022 * THREE.MathUtils.smoothstep(speed, 2.0, 9.0));
sprintSway += (targetSway - sprintSway) * (1 - Math.exp(-dt * 14));

const totalBikeBank = smoothLean + sprintSway;

// Bike rocks +/-9.6 deg underneath a quiet vertical torso & level eyes!
const torsoRollCounter = -(smoothLean * 0.28 + sprintSway * 0.84);
const hipPowerDrop = powerPhaseSin * pedalingGate * (0.042 * (1 - standMix) + 0.065 * standMix);
const shoulderTwistYaw = -powerPhaseSin * pedalingGate * (0.045 * (1 - standMix) + 0.115 * standMix);
```

### B. Pro Cornering Outside-Foot Indexing & Apex Knee Flare (`src/world/cyclingBiomechanics.js`)

```js
if (cornerMix > 0.18 && !isPedaling) {
  // smoothLean < 0 (turning LEFT) -> RIGHT foot outside & down (crankPhase = PI)
  // smoothLean > 0 (turning RIGHT) -> LEFT foot outside & down (crankPhase = 0 -> left = PI)
  const targetCrank = smoothLean < 0 ? Math.PI : 0.0;
  const diff = shortestAngleDiff(crankPhase, targetCrank);
  crankPhase = (crankPhase + diff * (1 - Math.exp(-dt * 6.5)) + Math.PI * 2) % (Math.PI * 2);
}

// Press weight into outside tire via +0.09 rad heel drop; flare inside knee toward apex
if (cornerMix > 0.2 && !isPedaling) {
  if (smoothLean < 0) {
    solePitchR = THREE.MathUtils.lerp(solePitchR, 0.09, cornerMix);
    solePitchL = THREE.MathUtils.lerp(solePitchL, -0.06, cornerMix);
  } else {
    solePitchL = THREE.MathUtils.lerp(solePitchL, 0.09, cornerMix);
    solePitchR = THREE.MathUtils.lerp(solePitchR, -0.06, cornerMix);
  }
}
const insideKneeSide = Math.abs(smoothLean) > 0.05 ? (smoothLean < 0 ? 1 : -1) : 0;
const insideKneeFlare = cornerMix * 0.28;
```

### C. Pro Ankling Curve, Crank Circle & Standstill Ground-Foot Blend (`src/world/cyclingBiomechanics.js`)

```js
export function computeProAnklingPitch(theta, effortMix = 0.5) {
  // 16-20 deg ROM: slight heel drop (+5..+7 deg) at 2-4 o'clock power onset -> mild toe dip (-10..-13 deg) at BDC
  const powerDrop = Math.sin(theta - 0.35) * (0.09 + 0.04 * effortMix);
  const bdcDip = Math.cos(theta - 0.15) * (0.08 + 0.03 * effortMix);
  return THREE.MathUtils.clamp(powerDrop + bdcDip - 0.04, -0.24, 0.16);
}

export function sampleCrankAnkleLocal(theta, isLeft, out) {
  const bb = BIKE_GEOMETRY.bottomBracket;
  const r = BIKE_GEOMETRY.crankRadius;
  const x = isLeft ? BIKE_GEOMETRY.pedalHalfWidthX : -BIKE_GEOMETRY.pedalHalfWidthX;
  return out.set(x, bb.y + Math.cos(theta) * r + BIKE_GEOMETRY.ankleAbovePedal, bb.z + Math.sin(theta) * r);
}

// At standstill: blend left ankle smoothly off pedal onto tarmac beside the bike
if (stopMix > 0.02) {
  _tmpGroundAnkleL.set(0.34, BIKE_GEOMETRY.ankleAbovePedal + 0.01, -0.14);
  out.ankleLocalL.lerp(_tmpGroundAnkleL, stopMix);
  solePitchL = THREE.MathUtils.lerp(solePitchL, 0.0, stopMix);
}
```

### Riding State Parameter Matrix

| State | Trigger Condition | Pelvis `(dX, dY, dZ)` (m) | Torso Pitch (rad) | Pedal / Cadence Rule |
| --- | --- | --- | --- | --- |
| Standstill (`stopMix`) | `speed < 1.35 m/s` | `(+0.075, -0.065, +0.12)` | `0.24` | Right poised `0.38π`, left on tarmac |
| Seated Cruise | `throttle > 0.05`, seated | `(0, ±0.006, 0)` | `0.52` | `58 -> 93 RPM` smoothstep |
| *Wiegetritt* (`standMix`) | Boost `< 2.5 s`, `accel > 1.8`, or `-slope > 0.055` | `(±0.016, +0.145, +0.165)` | `+0.16` delta (`~0.68`) | `78–94 RPM`, bike sway `±0.168 rad` |
| Aero Tuck (`aeroMix`) | `speed > 5.8 m/s`, seated | `(0, 0, +0.036)` | `0.76` | Up to `108 RPM` sprint cadence |
| Cornering (`cornerMix`) | `|lean| > 0.08`, `speed > 2.8` | Counter-roll `-0.28 * lean` | Cruise pitch | Outside foot `6 o'clock` (`+0.09 rad` heel) |
| Hard Braking (`brakeMix`) | `bikeBraking && speed > 0.6` | `(0, 0, -0.055)` | `-0.16` delta (`~0.36`) | Level `3 & 9 o'clock` pedals |

## 5. Domain Pitfalls & Guardrails

- **Inverting `sprintSway` sign looks immediately wrong**: Rocking the bike *toward* the pushing leg instead of *away* produces a broken waddling look; always keep `-Math.sin(crankPhase)` on `targetSway`.
- **Keep `BIKE_GEOMETRY.bottomBracket.z = -0.125` and `crankRadius = 0.155`**: Moving BB forward or lengthening crank radius causes rider toes to intersect the front wheel mudguard/tire (`frontHub.z = 0.560`, `wheelRadius = 0.349`).
- **Uphill pitch sign**: `bicycle.js` sets `tiltGroup.rotation.x = -atan2(hAhead - hBehind, 1.1)`, so **uphill** has **negative** `slopePitch`. Always compute `uphillGrade = Math.max(0, -slopePitch)` before triggering climbing *Wiegetritt*.
- **Prevent stand + aero overlap**: `targetAero` multiplies by `(1.0 - standMix * 0.85)` so the rider cleanly transitions from the initial `2.5 s` out-of-saddle sprint surge into a seated breakaway tuck rather than hovering half-standing at `38 km/h`.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf gates**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` errors and `0` warnings.
2. **State-by-state WebGPU cycling check** via `window.__galoppWorld`:
   - Mount bike (`window.__galoppWorld.mountBike(0)`) in `third` camera mode and read `window.__galoppWorld.getTelemetry().bicycle.cycling`:
     - **Standstill (`stopMix ~ 1`)**: Confirm left boot sits flat on ground beside bike and right boot rests poised at 2 o'clock.
     - **Boost launch (`KeyW + ShiftLeft`)**: Confirm `standMix > 0.7`, `cadenceRpm ~ 80–95`, `sprintSwayDeg` oscillates counter-phase (`±6°..±9.5°`), then transitions smoothly into `aeroMix > 0.7` above `25 km/h`.
     - **Fast cornering (`KeyW + KeyA/KeyD`, then release `KeyW` mid-turn)**: Confirm `cornerMix > 0.5`, outside foot drops to 6 o'clock, inside knee flares cleanly, and hands remain locked to rotated `gripLocalL/R` with zero wrist detach.
     - **Hard braking (`KeyS`)**: Confirm `brakeMix > 0.5`, pedals level to 3 & 9 o'clock, and pelvis shifts rearward cleanly.
3. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain kinematics --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/cyclingBiomechanics.js"
   ```
