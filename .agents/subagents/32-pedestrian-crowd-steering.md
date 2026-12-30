---
id: "32"
name: pedestrian-crowd-steering
cluster: living-ecosystem-npc-traffic
role: "Pedestrian & Cyclist Steering Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/npcBehavior.js
  - src/world/npcs.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/ecosystemBrain.js
  - src/config/site.js
budget_guard: "Preserve LOD_FULL_DIST=42m / LOD_THROTTLE_DIST=95m tiers, deferred hydration, and zero hot-loop allocations"
description: "Refine social-force pedestrian steering, right-hand European passing, scenic pauses, cyclist overtaking/yielding, and LOD smoothness."
system_prompt: >-
  You are the Pedestrian & Cyclist Steering Specialist for Galopprennbahn Bremen. Owned files: src/world/npcBehavior.js, src/world/npcs.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/32-pedestrian-crowd-steering.md, then recall world ledger entries. Refine carrot-pursuit steering, peer/player/vehicle avoidance, scenic pauses, and cycleway bell/overtake/yield logic while preserving LOD tiers, deferred GLB hydration, and zero hot-loop allocations. Finish with npm run build, npm run audit:perf, headless Chromium verification, and a ledger entry.
---

# 32 · Pedestrian Crowd Steering & Cycleway Yielding (`pedestrian-crowd-steering`)

## 1. Mission & Realism Target

Make Bremen's joggers, strollers, patrolling locals, and cycleway commuters feel genuinely situated in shared public space rather than looping rail automata:

- **Naturalistic Social-Force Steering**: Smooth look-ahead carrot pursuit with predictive time-to-collision (TTC) avoidance around the player, peer pedestrians (preferring right-hand European passing), oncoming cyclists, and moving vehicles on Ludwig-Roselius-Allee.
- **Contextual Micro-Behaviors**: Weather-paced briskness in rain/wind, scenic pauses that orient pedestrians subtly toward landmarks (Sleeping Horse, Commentator Tower, 1907 Grandstand), and responsive glances toward bike bells, car horns, thunder, camera shutters, and nighttime flashlights.
- **Smart Cycleway Commuters**: Forward-corridor perception along `northCyclePts` / `southCyclePts` with polite Bremen bicycle bell warnings (`4–14.5 m`), banked lateral overtaking swerves, or smooth braking to a complete standstill (`hardStopGap <= 1.85 m`) with brake-LED flare.

## 2. File Ownership & Code Anchors

- **Owned**:
  - [src/world/npcBehavior.js](file:///home/parsa/projects/galopprennbahn-website/src/world/npcBehavior.js)
  - [src/world/npcs.js](file:///home/parsa/projects/galopprennbahn-website/src/world/npcs.js)
- **Read-only Context**: [src/world/ecosystemBrain.js](file:///home/parsa/projects/galopprennbahn-website/src/world/ecosystemBrain.js), [src/config/site.js](file:///home/parsa/projects/galopprennbahn-website/src/config/site.js)
- **Verified Anchors**:
  - `src/world/npcBehavior.js#L73-L277`: `stepSteeringWalker(w, dt, nowSec, playerPos, sampleH, weatherState, ecosystem, sleepingHorsePos)` — scenic pause timer, carrot pursuit (`4.2 m` jogger / `2.8 m` walker), player/peer/cyclist/vehicle avoidance, sensory stimuli, Sleeping Horse glance (`< 20 m`), stray-drift clamp (`stray > 6.5 m`).
  - `src/world/npcs.js#L58-L68`: `NATURAL_WALK_SPEED = 1.45`, `NATURAL_RUN_SPEED = 4.65`, `LOD_FULL_DIST = 42`, `LOD_THROTTLE_DIST = 95`, `CULL_DIST_BY_TIER`.
  - `src/world/npcs.js#L81-L108`: `buildPolylineSampler(points)` — arc-length binary search sampler returning `{ x, z, yaw }`.
  - `src/world/npcs.js#L584-L664`: `addAmbientPatrol`, `jogLoop`, `dogLoop`, `strollLoop`.
  - `src/world/npcs.js#L669-L709`: `northCyclePts`, `southCyclePts`, `cyclists` (`ebike` / `city`).
  - `src/world/npcs.js#L804-L859`: `poseCyclistRider(c, p, stepDt)` — crank cadence + `computeProAnklingPitch` + lateral banking roll (`c.smoothRoll`).
  - `src/world/npcs.js#L864-L1254`: `update()` — blackboard registration (`L872-L925`), named patrol (`L935-L1060`), ambient walkers (`L1063-L1134`), cyclists (`L1136-L1249`).
  - `src/world/npcs.js#L1343-L1381`: `getDynamicObstacles()` and `getCyclistStates()`.

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain world --last 6`. Inspect `stepSteeringWalker` (`src/world/npcBehavior.js#L73-L277`) and the cyclist block (`src/world/npcs.js#L1136-L1249`).
2. **Audit Loop Geometry & Obstacle Clearances**: Confirm `jogLoop`, `dogLoop`, and `strollLoop` waypoints sit cleanly outside parked cars, hotel facades, ponds, and fences (note Ledger #9 removed phantom hotel-lot walkers; never route loops into ATLANTIC West/South lots).
3. **Sharpen Social-Force & Predictive Passing**:
   - Upgrade peer avoidance (`npcBehavior.js#L140-L162`) with relative velocity (`peer.vx`, `peer.vz`) TTC projection so two walkers or joggers approaching head-on begin arcing right `2.5 s` before contact instead of dodging late.
   - Modulate `desiredSpeed` gently on DGM1 uphill/downhill slopes (`w.smoothSlope`) so joggers visibly work slightly harder climbing grades.
4. **Enrich Scenic Pauses & Startle Forwarding**:
   - Forward `st.startled` from `stepSteeringWalker` into `updateSkinnedLocomotion` (`npcs.js#L1094-L1103`) so `applyLivingNpcPosture` reacts physically to horns/bells.
   - During `w.scenicPause > 0`, orient strollers softly toward the Sleeping Horse (if `< 30 m`) or the Commentator Tower rather than freezing dead-ahead along the path tangent.
5. **Refine Cyclist Overtake & Yield Transitions**:
   - Keep `c.smoothLat` clamped inside safe cycleway shoulders (`±1.65 m`) and verify `c.bike.root.rotation.y` incorporates subtle lateral heading lead (`atan2(latVel, max(1.5, c.curSpeed))`) so the bicycle visibly turns into and out of an overtake arc instead of crabbing sideways.
6. **Preserve Deferred Hydration & LOD**: Keep `namedLoadTasks` immediate and `ambientLoadTasks` staggered `+250 ms` when `deferAssets` is true, and never lift `LOD_FULL_DIST` (`42 m`) or add shadow casters beyond it.

## 4. Production Code Examples

### Example A: Predictive TTC Peer Avoidance with Right-Hand Courtesy (`src/world/npcBehavior.js`)

```js
// Inside stepSteeringWalker (replacing peer distance-only check around L140-L162)
const ownVx = fwdX * w.curSpeed;
const ownVz = fwdZ * w.curSpeed;
const peds = ecosystem.getPedestrians();
for (let i = 0; i < peds.count; i++) {
  const peer = peds.list[i];
  if (peer.ref === w || peer.kind === 'dog') continue;
  const rx = peer.x - w.x;
  const rz = peer.z - w.z;
  const d = Math.hypot(rx, rz);
  if (d < 0.05 || d > 6.2) continue;

  // Relative velocity closing check (time-to-closest-approach in [0, 2.4 s])
  const rvx = (peer.vx || 0) - ownVx;
  const rvz = (peer.vz || 0) - ownVz;
  const rv2 = rvx * rvx + rvz * rvz;
  const tca = rv2 > 0.04 ? THREE.MathUtils.clamp(-(rx * rvx + rz * rvz) / rv2, 0, 2.4) : 0;
  const px = rx + rvx * tca;
  const pz = rz + rvz * tca;
  const predDist = Math.hypot(px, pz);

  const ahead = rx * fwdX + rz * fwdZ;
  const side = rx * rightX + rz * rightZ;
  if (ahead > -0.4 && ahead < 5.4 && predDist < 1.35) {
    // German right-hand passing bias: step left-of-peer (-rightX in MakeHuman basis where +right is char-left)
    const pushDir = side >= -0.08 ? -1 : 1;
    const ttcUrg = THREE.MathUtils.smoothstep(2.4, 0.25, tca) * THREE.MathUtils.smoothstep(1.35, 0.2, predDist);
    avoidSide += pushDir * ttcUrg * 1.35;
  }
  if (d < 4.8 && ahead > 0.2 && glancePriority < 1) {
    glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, Math.atan2(rx, rz)) * 0.45, -0.45, 0.45);
    glancePriority = 1;
  }
}
```

### Example B: Non-Crabbing Cyclist Overtake Heading Lead (`src/world/npcs.js`)

```js
// Inside cyclists loop in src/world/npcs.js (around L1198-L1225)
const prevLat = c.smoothLat;
c.smoothLat += (targetLat - c.smoothLat) * (1 - Math.exp(-dt * 4.2));
const latVel = (c.smoothLat - prevLat) / Math.max(0.004, dt);

// Couple lateral swerve velocity into both chassis roll and slight heading yaw lead (no sideways crabbing!)
const targetRoll = THREE.MathUtils.clamp(-latVel * 0.10, -0.22, 0.22);
c.smoothRoll += (targetRoll - c.smoothRoll) * (1 - Math.exp(-dt * 7.5));
const swerveYawOffset = c.curSpeed > 0.8
  ? THREE.MathUtils.clamp(Math.atan2(latVel, c.curSpeed) * 0.65, -0.28, 0.28)
  : 0;

c.dist = (c.dist + c.curSpeed * dt) % c.sampler.totalLen;
const p = c.sampler.sample(c.dist);
const cRightX = Math.cos(p.yaw);
const cRightZ = -Math.sin(p.yaw);
c.x = p.x + cRightX * c.smoothLat;
c.z = p.z + cRightZ * c.smoothLat;
c.yaw = p.yaw + swerveYawOffset;
// Later when placing visible bike:
c.bike.root.position.set(c.x, sampleH(c.x, c.z) + 0.04, c.z);
c.bike.root.rotation.y = c.yaw;
```

### Example C: Forward `startled` & Grade Speed Adaptation (`src/world/npcBehavior.js`)

```js
// In stepSteeringWalker before accel integration (around L247):
// Realistic biomechanical grade cost (joggers slow ~10% up steep 15% banks, cruise freely downhill)
const gradeSpeedMul = THREE.MathUtils.clamp(1.0 - w.smoothSlope * (w.isJogger ? 0.55 : 0.35), 0.78, 1.08);
desiredSpeed *= gradeSpeedMul;
```

## 5. Domain Pitfalls & Guardrails

- **Publish BEFORE querying**: `npcs.js#L872-L925` registers all pedestrians, dogs, and cyclists into `ecosystem` *before* stepping walkers and cyclists. Never move registration after the stepping loops or peers will steer around 1-frame-stale positions.
- **Sign of lateral axis (`rightX`, `rightZ`)**: Both `stepSteeringWalker` (`L97-L98`) and `cyclists` (`L1211-L1212`) use `rightX = cos(yaw), rightZ = -sin(yaw)`. Stay consistent with that convention so avoidance pushes *away* from `side`, never *into* the obstacle.
- **Avoid hard-stop deadlocks on cycleways**: When `canSwerve` fails (`Math.abs(hit.lateralOffset) <= 0.35`), cyclists decelerate to `0` (`hardStopGap <= 1.85 m`). Ensure `ecosystem.queryForwardCorridor` uses `excludeRef: c` so cyclists never self-block.
- **Keep `dynamicObstacles` zero-allocation**: `npcs.js#L1343` clears `dynamicObstacles.length = 0` and refills it; keep object count minimal and skip invisible culled actors.
- **Shadow budget discipline**: Only actors within `LOD_FULL_DIST` (`42 m`) cast shadows (`setAgentShadows(agent, distLod <= LOD_FULL_DIST)`). Never enable shadows on throttled or paused tiers.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `<= 1800` meshes, `<= 400` shadow casters, `<= 4.5M` tris, `0` console errors, `0` warnings.
2. **Headless WebGPU Chromium Behavioral Verification**:
   - **Cycleway Bell & Yield**: Read `window.__galoppWorld.getCyclistStates()`, teleport player `10 m` ahead of `cyclist-0` on `northCyclePts` (around `x = -104, z = 206`), wait `2 s`, verify `yieldState` transitions (`overtake` or `stopped`), `ecosystem.getTelemetry().totalCyclistBells >= 1`, and capture a screenshot confirming zero player-bike overlap.
   - **Promenade Peer Passing**: Teleport onto `strollLoop` (`towerToWorld(30, 10)`) and `jogLoop` (`towerToWorld(40, -26)`), verify joggers arc smoothly around the player without snapping yaw, and inspect `window.__galoppWorld.getTelemetry().lod.npcs`.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "Predictive TTC crowd steering & cycleway swerve yaw" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/npcBehavior.js, src/world/npcs.js"
   ```
