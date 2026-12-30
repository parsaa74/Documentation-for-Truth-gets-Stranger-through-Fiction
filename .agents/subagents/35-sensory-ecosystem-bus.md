---
id: "35"
name: sensory-ecosystem-bus
cluster: living-ecosystem-npc-traffic
role: "Sensory Ecosystem Bus Architect"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/ecosystemBrain.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/main.js
  - src/world/bremen2026.js
  - src/world/npcs.js
  - src/world/nature.js
  - src/world/sleepingHorse.js
budget_guard: "Strictly zero per-frame heap allocations across beginFrame, register*, emitStimulus, getStrongestStimulus, and queryForwardCorridor"
description: "Maintain the zero-GC sensory stimulus bus, StVO traffic clock, forward-corridor queries, and cross-actor perception contracts."
system_prompt: >-
  You are the Sensory Ecosystem Bus Architect for Galopprennbahn Bremen. Owned file: src/world/ecosystemBrain.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/35-sensory-ecosystem-bus.md, then recall world ledger entries. Evolve the shared sensory blackboard, StVO Ampel clock, predictive corridor queries, and stimulus ring buffer with strictly zero per-frame allocations and full backward compatibility across bremen2026, npcs, nature, and sleepingHorse. Finish with npm run build, npm run audit:perf, telemetry/screenshot verification, and a ledger entry.
---

# 35 · Sensory Ecosystem Bus & Spatial Perception (`sensory-ecosystem-bus`)

## 1. Mission & Realism Target

Serve as the central, zero-allocation nervous system uniting every moving organism and vehicle in Galopprennbahn Bremen — 2026 boulevard cars, BSAG Bus 25, German StVO traffic lights, cyclists, named locals, ambient joggers/strollers, German Shepherd, meadow waterfowl, sky birds, and the Sleeping Horse:

- **Zero-GC Real-Time Blackboard**: Every actor registry (`vehicles`, `pedestrians`, `cyclists`), stimulus ring slot (`MAX_STIMULI = 14`), corridor hit record (`_corridorResult`), and stimulus query result reuses pre-allocated objects so 60 FPS WebGPU frames experience zero GC stutter.
- **Salient Multi-Modal Stimulus Propagation**: Acoustic & visual stimuli (`thunder`, `car_horn`, `emergency_brake`, `bike_bell`, `dog_woof`, `camera_shutter`, `player_sprint`, `golf_strike`, plus night flashlight cone) decay accurately over distance and time, never letting low-priority footstep ticks evict high-priority horns or thunder.
- **Predictive Forward-Corridor Perception**: Accurate linear crossing prediction (`predictSec`) and lateral corridor projection that prevents traffic, buses, and cyclists from ever colliding with crossing pedestrians, dogs, or the player.

## 2. File Ownership & Code Anchors

- **Owned**: [src/world/ecosystemBrain.js](file:///home/parsa/projects/galopprennbahn-website/src/world/ecosystemBrain.js)
- **Read-only Ecosystem Consumers & Call Order** (`src/main.js#L2010-L2047`):
  1. `ecosystem.beginFrame(delta, nowSec, playerCtx)` — updates `signalState`, player kinematics (`vx`, `vz`, teleport guard `< 64 m^2`), stimulus aging, resets per-frame `stats`.
  2. `roadsAndPlaces.updateTrafficSignals(ecosystem.signalState)` — syncs 3D Ampel lenses.
  3. `bremen2026.update(...)` — calls `clearVehicles()`, `registerVehicle()`, `queryForwardCorridor()`, emits `emergency_brake` / `car_horn`.
  4. `npcs.update(...)` — calls `clearPedestrians()`, `registerPedestrian()`, `registerCyclist()`, `queryForwardCorridor()`, `getStrongestStimulus()`, `isInPlayerFlashlight()`, emits `bike_bell` / `dog_woof`.
  5. `sleepingHorse.update(...)` — queries `getStrongestStimulus(x, z, 65.0, ['bike_bell', 'car_horn', 'thunder', 'dog_woof', 'player_sprint'])` (`src/world/sleepingHorse.js#L739`).
  6. `nature.update(...)` — queries `getStrongestStimulus` for sky birds (`120 m`) and pond coots (`26 m`) (`src/world/nature.js#L1933, L1985`).
- **Verified Anchors in `src/world/ecosystemBrain.js`**:
  - `L12-L22`: `MAX_STIMULI = 14`, `SIGNAL_CYCLE_SEC = 42.0`, `LRA_INTERSECTION`.
  - `L110-L154`: `updateTrafficSignals(nowSec)` (8-stage German StVO sequence).
  - `L156-L224`: `beginFrame(dt, nowSec, playerCtx)`.
  - `L226-L288`: `clearVehicles`, `registerVehicle`, `clearPedestrians`, `registerPedestrian`, `registerCyclist`.
  - `L290-L341`: `emitStimulus` (coalescing `< 0.35 s` & `< 3.5 m`) and `getStrongestStimulus`.
  - `L348-L484`: `queryForwardCorridor` (returns reused `_corridorResult`).
  - `L489-L537`: `isInPlayerFlashlight`, accessors, and `getTelemetry()`.

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain world --last 6`. Read `src/world/ecosystemBrain.js` and verify every consumer call signature in `src/main.js#L2010-L2047` so you never break return shapes.
2. **Eliminate Subtle Per-Query Allocations**:
   - Notice `getStrongestStimulus` (`L340`) currently allocates `{ stimulus: best, score: bestScore }` on every positive match across dozens of NPCs, birds, coots, and the horse each frame. Replace it with a pre-allocated `_stimResult = { stimulus: null, score: 0 }` returned synchronously (matching `_corridorResult`'s pattern).
3. **Upgrade Stimulus Eviction & Weather Masking**:
   - When all `MAX_STIMULI` slots are active in `emitStimulus`, evict the slot with the **lowest remaining salience** (`intensity * (1 - age / ttl)`) instead of blindly overwriting `stimCursor` — guaranteeing `thunder` or `car_horn` is never stomped by `player_sprint`.
   - Accept optional `weatherMask = 0` (`rainStrength * 0.25 + windStrength * 0.15`) in `beginFrame` (default `0` for backward compatibility) to realistically dampen acoustic perception radii during loud Bremen rainstorms.
4. **Harden Crossing Corridor Prediction**:
   - In `queryForwardCorridor`, compute continuous swept closest-approach across `[0, predictSec]` rather than testing only `t = 0` and `t = predictSec`, catching fast cyclists or sprinting players crossing perpendicular to a narrow vehicle corridor between endpoints.
5. **Verify Telemetry Stability**: Keep every key in `getTelemetry()` (`trafficSignal`, `registered`, `stoppedVehicles`, `yieldingVehicles`, `yieldingCyclists`, `alertedWalkers`, `fleeingCoots`, `activeStimuli`, `totalVehicleYields`, `totalHorns`, `totalCyclistBells`) intact for `debugApi.js`.

## 4. Production Code Examples

### Example A: Zero-Allocation `getStrongestStimulus` with Salience-Based Ring Eviction (`src/world/ecosystemBrain.js`)

```js
// Preallocate alongside _corridorResult (around L108):
const _stimResult = { stimulus: null, score: 0 };

function emitStimulus(type, x, z, radius = 24.0, intensity = 1.0, ttl = 2.6) {
  // 1. Coalesce nearby repeated bursts of same type
  let freeSlot = null;
  let weakestSlot = stimuli[0];
  let weakestSalience = Infinity;

  for (let i = 0; i < MAX_STIMULI; i++) {
    const s = stimuli[i];
    if (s.active) {
      if (s.type === type && s.age < 0.35 && Math.hypot(s.x - x, s.z - z) < 3.5) {
        s.x = x;
        s.z = z;
        s.age = 0;
        s.ttl = Math.max(s.ttl, ttl);
        s.intensity = Math.max(s.intensity, intensity);
        s.radius = Math.max(s.radius, radius);
        return s.id;
      }
      const sal = s.intensity * Math.max(0, 1.0 - s.age / Math.max(0.1, s.ttl));
      if (sal < weakestSalience) {
        weakestSalience = sal;
        weakestSlot = s;
      }
    } else if (!freeSlot) {
      freeSlot = s;
    }
  }

  const slot = freeSlot || weakestSlot;
  slot.active = true;
  slot.type = type;
  slot.x = x;
  slot.z = z;
  slot.radius = radius;
  slot.intensity = intensity;
  slot.age = 0;
  slot.ttl = ttl;
  slot.id = nextStimulusId++;
  return slot.id;
}

function getStrongestStimulus(x, z, maxDist = 40.0, allowedTypes = null) {
  let best = null;
  let bestScore = 0;
  for (let i = 0; i < MAX_STIMULI; i++) {
    const s = stimuli[i];
    if (!s.active) continue;
    if (allowedTypes && !allowedTypes.includes(s.type)) continue;
    const effR = Math.min(maxDist, s.radius);
    const d = Math.hypot(s.x - x, s.z - z);
    if (d > effR) continue;
    const distW = 1.0 - d / Math.max(0.5, effR);
    const timeW = 1.0 - s.age / Math.max(0.1, s.ttl);
    // Smooth quadratic-like falloff for realistic acoustic prominence near source
    const score = s.intensity * distW * (0.4 + 0.6 * distW) * (0.35 + 0.65 * timeW);
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  if (!best) return null;
  _stimResult.stimulus = best;
  _stimResult.score = bestScore;
  return _stimResult;
}
```

### Example B: Swept Lateral-Crossing Window in `queryForwardCorridor` (`src/world/ecosystemBrain.js`)

```js
// Inside testCircle in queryForwardCorridor (enhancing L396-L410):
// Compute exact time tCross when moving actor enters/crosses corridor centerline (lat = 0)
const vLat = ovx * rightX + ovz * rightZ;
const vAhead = ovx * fwdX + ovz * fwdZ;
if (!hit && predictSec > 0 && Math.abs(vLat) > 0.08 && ahead > ownHalfL - 0.5 && ahead < lookAheadM) {
  // Time when actor reaches corridor edge (+/- effHalfW) or center
  const tCenter = THREE.MathUtils.clamp(-lat / vLat, 0, predictSec);
  const cLat = lat + vLat * tCenter;
  const cAhead = ahead + vAhead * tCenter;
  if (cAhead > ownHalfL - 0.2 && cAhead < lookAheadM + ownHalfL + obsRadius && Math.abs(cLat) <= effHalfW * 1.15) {
    hit = true;
    hitAhead = Math.min(ahead, cAhead);
    hitLat = cLat;
    predictive = true;
  }
}
```

## 5. Domain Pitfalls & Guardrails

- **Synchronous reuse warning on `_corridorResult` and `_stimResult`**: Callers must read fields (`hit.blocked`, `stim.stimulus.type`, `stim.score`) immediately without caching the returned object across frames or nested queries. All current callers (`bremen2026.js`, `npcs.js`, `npcBehavior.js`, `nature.js`, `sleepingHorse.js`) consume them synchronously — verify before changing any return shape.
- **Coordinate basis mismatch for `isInPlayerFlashlight`**: Player `viewYaw` uses camera `-Z` forward (`fx = -sin(yaw), fz = -cos(yaw)`, `L496-L497`), whereas NPCs and vehicles use `+Z` forward (`sin(yaw), cos(yaw)`). Never unify those two formulas without breaking flashlight detection!
- **Teleport velocity spikes**: Keep the `dx * dx + dz * dz < 64.0` teleport guard in `beginFrame` (`L168`) so `window.__galoppWorld.teleportPlayer(...)` never injects a `500 m/s` phantom player velocity into `queryForwardCorridor`.
- **Order-of-operations invariant**: `ecosystem.beginFrame` resets `stats.stoppedVehicles`, `yieldingVehicles`, `yieldingCyclists`, `alertedWalkers`, `fleeingCoots` to `0` each frame; cumulative counters (`totalVehicleYields`, `totalHorns`, `totalCyclistBells`) must never be zeroed in `beginFrame`.
- **Keep `LRA_INTERSECTION` exported**: Both `bremen2026.js` and `bsagBusSystem.js` import `LRA_INTERSECTION` by exact name.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` errors, `0` warnings, and stable heap/FPS metrics.
2. **Headless WebGPU Chromium Cross-System Stimulus Verification**:
   - **Multi-Modal Stimulus Cascade**: Teleport near Maren & the meadow edge (`towerLocalToWorld(15, -35)`), call `window.__galoppWorld.ringBikeBell()`, `window.__galoppWorld.capturePhoto()`, and `window.__galoppWorld.triggerLightning()`. Read `window.__galoppWorld.ecosystem.getTelemetry()` verifying `activeStimuli >= 1`, `alertedWalkers >= 1`, and `registered.vehicles > 0 && registered.pedestrians > 0 && registered.cyclists > 0`.
   - **Night Flashlight Detection**: Call `window.__galoppWorld.jumpToMinute(1320)` and `window.__galoppWorld.setFlashlight(true)`, aim at an NPC within `10 m`, capture screenshot verifying head-turn response.
   - **StVO Signal Cycle Check**: Poll `ecosystem.getTelemetry().trafficSignal` over a few seconds around `cycleT` transitions to confirm `lraPhase` and `sidePhase` never show simultaneous green.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "Zero-GC stimulus salience eviction & swept corridor prediction" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/ecosystemBrain.js"
   ```
