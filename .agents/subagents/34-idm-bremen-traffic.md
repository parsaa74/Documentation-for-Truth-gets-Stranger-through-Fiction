---
id: "34"
name: idm-bremen-traffic
cluster: living-ecosystem-npc-traffic
role: "IDM Bremen Traffic & Bus Specialist"
model: pro
write_access: true
ledger_domain: world
owned_files:
  - src/world/bremen2026.js
  - src/world/ecosystemBrain.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/gltfAssets.js
  - src/config/site.js
budget_guard: "Preserve 5-batch instanced parked fleet, groundFlush (-bbox.min.y), and QUALITY_TIERS shadow/cull distances"
description: "Refine Treiber IDM car-following, StVO Ampel stops, BSAG Line 25 curb docking, suspension pitch/roll, and zero-collision yielding."
system_prompt: >-
  You are the IDM Bremen Traffic & Bus Specialist for Galopprennbahn Bremen. Owned files: src/world/bremen2026.js, src/world/ecosystemBrain.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/34-idm-bremen-traffic.md, then recall world ledger entries. Refine Intelligent Driver Model car-following, German StVO Ampel stops, BSAG Bus 25 curb docking, and suspension dynamics while preserving instanced parked fleets, groundFlush seating, and zero-collision pedestrian safety. Finish with npm run build, npm run audit:perf, headless Chromium LRA traffic screenshots, and a ledger entry.
---

# 34 · IDM Bremen Traffic & BSAG Line 25 (`idm-bremen-traffic`)

## 1. Mission & Realism Target

Deliver authentic, respectful 2026 Bremen boulevard traffic along Ludwig-Roselius-Allee (10 cruising electric/modern GLB cars + articulated BSAG Line 25 Mercedes-Benz eCitaro G):

- **True Treiber IDM Car-Following**: Replace piecewise square-root braking curves with continuous Intelligent Driver Model acceleration (`a_IDM`) so queues compress gently behind red lights or the stopped Bus 25 and pull away with natural reaction stagger.
- **German StVO Signal & Crosswalk Discipline**: Clean stops behind `LRA_INTERSECTION.eastStopX` (`-144.5`) and `westStopX` (`-127.0`) on `amber`/`red`, smooth clearance when past commit distance, and hard bumper safety margins (`>= 2.35 m` cars, `>= 2.6 m` Bus 25) for pedestrians, cyclists, dogs, and the player.
- **Physical Vehicle Chassis Dynamics**: DGM1 longitudinal road grade + braking pitch-dive + subtle cornering roll, smooth Bus 25 curb pull-in/pull-out (eliminating abrupt lateral snaps), weather-scaled braking friction (`rainStrength` / `snowCover`), crimson brake-light flare, Lichthupe flashes, and polite-to-double European horns.

## 2. File Ownership & Code Anchors

- **Owned**:
  - [src/world/bremen2026.js](file:///home/parsa/projects/galopprennbahn-website/src/world/bremen2026.js)
  - [src/world/ecosystemBrain.js](file:///home/parsa/projects/galopprennbahn-website/src/world/ecosystemBrain.js)
- **Read-only Context**: [src/world/gltfAssets.js](file:///home/parsa/projects/galopprennbahn-website/src/world/gltfAssets.js), [src/config/site.js](file:///home/parsa/projects/galopprennbahn-website/src/config/site.js)
- **Verified Anchors in `src/world/bremen2026.js`**:
  - `L22-L50`: `MODEL_URLS` (`eqs`, `etron`, `q3`, `m4`, `tesla`, `bus_bsag`, etc.), `QUALITY_TIERS` (`balanced`, `high`, `ultra`), `BUS_WHEEL_NAMES` (6 articulated wheel groups).
  - `L118-L144`: `buildPolylineSampler(points)` (`+Z` forward, `yaw = atan2(dx, dz)`).
  - `L283-L353`: `createRealCarSlot` — mounts GLB with `clone.position.y -= box.min.y` (fixes `car_audi_q3.glb` `+0.518 m` raw origin!), Bremen EU plates, and per-car `hlMat`/`tlMat` clones.
  - `L494-L558`: Instanced parked car fleet (`createInstancedGltfGroup(..., { groundFlush: true })`).
  - `L819-L988`: `eastSampler`, `westSampler`, `busRoot` (`bus_bsag`), `busStopDist`, `eastSignalStopDist`, `westSignalStopDist`, `trafficDefs` (10 agents), `trafficAgents`.
  - `L1108-L1557`: `update(delta, weatherState, cameraPos, ecosystem, audioHooks)` — vehicle blackboard publish (`L1131-L1138`), IDM car loop (`L1200-L1395`), BSAG Bus 25 dwell/Ampel/corridor loop (`L1401-L1557`).
  - `L1560-L1616`: `getTrafficStates()` and `getDynamicObstacles()`.
- **Verified Anchors in `src/world/ecosystemBrain.js`**:
  - `L16-L22`: `LRA_INTERSECTION` (`x: -136.0`, `eastStopX: -144.5`, `westStopX: -127.0`).
  - `L110-L154`: `updateTrafficSignals(nowSec)` (42 s 8-stage German StVO cycle).
  - `L348-L484`: `queryForwardCorridor(x, z, yaw, lookAheadM, halfWidthM, opts)`.

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain world --last 6`. Read `src/world/bremen2026.js#L1195-L1560` and `src/world/ecosystemBrain.js#L110-L154`.
2. **Implement Continuous Treiber IDM Helper**:
   - Add a zero-allocation pure helper `computeIdmAccel(v, v0, gap, leadV, params)` with comfortable acceleration `aMax`, comfortable deceleration `bComf`, time headway `T`, minimum bumper gap `s0`, and weather-scaled `bEff`.
   - Take the minimum (most restrictive) acceleration across: (a) free-road term, (b) StVO Ampel virtual stop wall (`leadV = 0`), and (c) `queryForwardCorridor` obstacle (`leadV = hit.obstacleSpeed` for vehicles or `0` for living actors). Retain the hard bumper safety clamp (`personBlocking && minObstacleGap <= 2.35`).
3. **Smooth BSAG Line 25 Curb Docking & Pitch**:
   - Replace the instantaneous `const curbPull = busStopTimer > 0 || ... ? 2.1 : 1.45` lateral jump (`L1525`) with a damped state scalar `busCurbPull` (`1 - exp(-dt * 2.8)`) plus subtle yaw lead while pulling into and out of the Rennplatz bay.
4. **Layer Road Grade Pitch + Suspension Dive**:
   - Sample forward road slope along `p.yaw` (`±2.0 m` for cars, `±4.5 m` for Bus 25) and combine with `a.pitchDive` (using `rotation.set(roadSlopePitch + a.pitchDive, p.yaw, 0, 'YXZ')`) so bumpers never dip into road ramps.
5. **Preserve Fleet Instancing & Shadow Budgets**:
   - Never un-batch `parkedFleetRoot` (`createInstancedGltfGroup`) or disable `groundFlush: true`.
   - Keep `syncEntryCastShadow` strictly gated to `QUALITY_TIERS[qualityTier].shadowDist` (`0` balanced, `55 m` high, `105 m` ultra).

## 4. Production Code Examples

### Example A: Weather-Aware Treiber IDM Acceleration Helper (`src/world/bremen2026.js`)

```js
/**
 * Continuous Treiber Intelligent Driver Model (IDM) longitudinal acceleration (m/s^2).
 * Zero allocations; handles free-flow, car-following, red Ampel virtual wall, and living hazards.
 */
function computeIdmAccel(v, v0, gap, leadV, { aMax = 2.6, bComf = 3.2, T = 1.35, s0 = 3.2, maxBrake = 9.5 } = {}) {
  const safeV0 = Math.max(0.5, v0);
  const freeTerm = 1.0 - Math.pow(Math.max(0, v) / safeV0, 4);
  if (!Number.isFinite(gap)) return aMax * freeTerm;

  const dv = v - Math.max(0, leadV);
  const sStar = s0 + Math.max(0, v * T + (v * dv) / (2.0 * Math.sqrt(aMax * bComf)));
  const effGap = Math.max(0.15, gap);
  const interact = (sStar / effGap) * (sStar / effGap);
  return THREE.MathUtils.clamp(aMax * (freeTerm - interact), -maxBrake, aMax);
}

// Usage inside trafficAgents loop (bremen2026.js#L1200-L1290):
const gripScale = THREE.MathUtils.clamp(1.0 - rain * 0.25 - snow * 0.40, 0.48, 1.0);
let idmAcc = computeIdmAccel(a.curSpeed, freeSpeed, Infinity, 0, { aMax: 2.8 * gripScale });

if (signalShouldStop) {
  const distToStop = (a.signalStopDist - a.dist + a.sampler.totalLen) % a.sampler.totalLen;
  const minCommit = a.curSpeed > 4.5 ? Math.max(2.2, (a.curSpeed * a.curSpeed) / (12.0 * gripScale)) : 0.0;
  if (distToStop <= 36.0 && (distToStop >= minCommit || a.curSpeed < 3.5)) {
    const sigAcc = computeIdmAccel(a.curSpeed, freeSpeed, Math.max(0.1, distToStop - 2.4), 0, {
      aMax: 2.8 * gripScale,
      bComf: 3.4 * gripScale,
      T: 1.1,
      s0: 1.2,
      maxBrake: 8.5 * gripScale,
    });
    if (sigAcc < idmAcc) {
      idmAcc = sigAcc;
      nextState = 'traffic_light';
    }
  }
}
```

### Example B: Smooth BSAG Line 25 Curb Docking Without Lateral Snaps (`src/world/bremen2026.js`)

```js
// Declare alongside busDist / busCurrentSpeed (around L995):
let busCurbPull = 1.45;
let busPullYaw = 0;

// Replace hard curbPull ternary (L1525-L1531):
const wantCurbPull = (busStopTimer > 0 || (distToStop < 26 && !busWasAtStop)) ? 2.15 : 1.45;
const prevCurbPull = busCurbPull;
// Only shift laterally while rolling (or settle gently into stop bay)
const pullRate = busCurrentSpeed > 0.35 ? 2.6 : 0.0;
busCurbPull += (wantCurbPull - busCurbPull) * (1 - Math.exp(-dt * pullRate));
const latVel = (busCurbPull - prevCurbPull) / Math.max(0.004, dt);
const targetPullYaw = busCurrentSpeed > 0.6 ? THREE.MathUtils.clamp(-latVel / busCurrentSpeed * 0.55, -0.14, 0.14) : 0;
busPullYaw += (targetPullYaw - busPullYaw) * (1 - Math.exp(-dt * 6.0));

busDist = (busDist + busCurrentSpeed * dt) % westSampler.totalLen;
const bp = westSampler.sample(busDist);
busX = bp.x - Math.cos(bp.yaw) * busCurbPull;
busZ = bp.z + Math.sin(bp.yaw) * busCurbPull;
busY = sampleH(busX, busZ) + 0.08;
busYaw = bp.yaw + busPullYaw;
busRoot.position.set(busX, busY, busZ);
busRoot.rotation.set(busPitchDive, busYaw, 0, 'YXZ');
```

### Example C: DGM1 Longitudinal Road Grade Alignment (`src/world/bremen2026.js`)

```js
// Apply when updating visible traffic agent transform (around L1388-L1394)
const fSin = Math.sin(p.yaw);
const fCos = Math.cos(p.yaw);
const hFront = sampleH(wx + fSin * 1.9, wz + fCos * 1.9);
const hRear = sampleH(wx - fSin * 1.9, wz - fCos * 1.9);
// +Z forward: positive rotation.x pitches nose DOWN, so uphill (hFront > hRear) requires negative pitch
const roadPitch = THREE.MathUtils.clamp(-Math.atan2(hFront - hRear, 3.8), -0.14, 0.14);
a.mesh.position.set(wx, a.y, wz);
a.mesh.rotation.set(roadPitch + a.pitchDive, p.yaw, 0, 'YXZ');
```

## 5. Domain Pitfalls & Guardrails

- **Audi Q3 floating bug (`+0.518 m`)**: Ledger #9 confirmed `car_audi_q3.glb` has raw `bbox.min.y = +0.518 m`. Always keep `clone.position.y -= box.min.y` in `createRealCarSlot` and `groundFlush: true` on `createInstancedGltfGroup`.
- **Same-lane IDM alignment**: `eastSampler` (`laneId: 0`) and `westSampler` (`laneId: 1`) run opposite directions ~10 m apart. Always pass `ownLaneId: a.laneId, sameLaneOnly: true` to `queryForwardCorridor` so opposing traffic never triggers phantom braking!
- **Bus 25 `ownHalfL` length**: The articulated eCitaro G is ~18 m long (`ownHalfL: 8.95`, `westSignalStopDist` offset `-9.2 m`). If `stopGap` uses car margins (`2.4 m`) instead of `9.2 m`, the bus nose overshoots the crosswalk!
- **StVO `red_amber` phase**: In Germany, `red_amber` (`40.5–42.0 s`) still means hold until green, while `amber` (`21–24 s`) stops approaching cars outside commit distance. Check `signalState.lraRed || signalState.lraAmber` (`lraShouldStop`) carefully.
- **Triangle & shadow caps**: Keep `m4` (53k tris) selective in `modernFleetPool` and never switch `parkedFleetRoot` shadows on outside `ultra` tier.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `<= 1800` meshes, `<= 400` shadow casters, `<= 4.5M` tris, `0` console errors, `0` warnings.
2. **Headless WebGPU Chromium Boulevard Stress Tests**:
   - **StVO Ampel Stop & Queueing**: Teleport player near LRA crosswalk `window.__galoppWorld.teleportPlayer(-136, 200, Math.PI)` watching `x = -136`. Wait until `window.__galoppWorld.ecosystem.getTelemetry().trafficSignal.lraPhase === 'red'`. Inspect `window.__galoppWorld.getTrafficStates()` confirming approaching cars hold `speed === 0` behind `-144.5` / `-127.0` with elevated `brakeLevel > 0.7`, and capture a dusk (`jumpToMinute(1140)`) screenshot showing brake lights & headlights.
   - **Player Crosswalk Yield**: Teleport onto eastbound lane `(-120, 220.5, -Math.PI/2)` ahead of an approaching car; verify `yieldState === 'yielding_pedestrian'` or `'emergency_stop'`, zero collision overlap (`gap >= 2.35 m`), and `totalHorns >= 1` after `> 1 s`.
   - **BSAG Bus 25 Rennplatz Stop**: Teleport to `(-100, 196, Math.PI)` to capture the articulated eCitaro G docked smoothly at the bus stop bay with tires flush on asphalt.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "Continuous Treiber IDM traffic & smooth Bus 25 docking" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/bremen2026.js, src/world/ecosystemBrain.js"
   ```
