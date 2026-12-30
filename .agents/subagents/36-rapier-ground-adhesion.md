---
id: "36"
name: rapier-ground-adhesion
cluster: physics-traction-golf-ballistics
role: "Rapier Ground & Stair Adhesion Specialist"
model: pro
write_access: true
ledger_domain: kinematics
owned_files:
  - src/physics/worldPhysics.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/world/terrain.js
budget_guard: "Zero per-frame Rapier collider allocations; keep 128x128 heightfield & deferred WASM init fast"
description: "Eliminate micro-airborne bounces on DGM1 slopes, Commentator Tower stairs, landings, dynamic obstacles, and fence vaults."
system_prompt: >-
  You are the Rapier Ground & Stair Adhesion Specialist for Galopprennbahn Bremen. Owned file: src/physics/worldPhysics.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/36-rapier-ground-adhesion.md, then recall kinematics ledger entries. Keep kinematic capsule grounding, DGM1 downhill adhesion, Commentator Tower stair/landing continuity, dynamic obstacle separation, and fence-vault landings jitter-free with zero runtime collider churn. Finish with npm run build, npm run audit:perf, headless Chromium tower-stair/vault screenshots, and a ledger entry.
---

# 36 · Rapier Ground Adhesion & Stair/Vault Continuity (`rapier-ground-adhesion`)

## 1. Mission & Realism Target

Maintain rock-solid, jitter-free physical contact between the player capsule (`CAPSULE_RADIUS = 0.34`, `FOOT_OFFSET = 0.90`) and every walkable surface in Galopprennbahn Bremen:

- **DGM1 Slope Adhesion**: Running or cycling downhill over carved Bremen pond banks, track berms, and Führring embankments must never falsely trigger `Airborne`, break stride cadence, or cause camera bob hiccups.
- **Commentator Tower Stair & Landing Continuity**: All 7 inclined steel stair flights, 9 flush balconies/mid-landings, concrete foundation plinth, rear apron ramp, and interior floor slabs (`TOWER_STAIR_SPEC`, `TOWER_STORY_FLOORS`) must stay continuously grounded (`exactStairY`, `onStairFlight`) with zero capsule-on-ramp hover or lip snagging.
- **Athletic Fence Vaults & Dynamic Separation**: Hand-planted fence vaults (`findVaultableFence` / `stepActiveVault`) must clear single or double barriers cleanly without landing inside water ponds, walls, or moving vehicles; dynamic obstacle separation (`dynamicObstaclesProvider`) must glide cleanly around cars, Bus 25, cyclists, and NPCs without teleporting the player through static walls.

## 2. File Ownership & Code Anchors

- **Owned**: [src/physics/worldPhysics.js](file:///home/parsa/projects/galopprennbahn-website/src/physics/worldPhysics.js)
- **Read-only Context**: [src/config/site.js](file:///home/parsa/projects/galopprennbahn-website/src/config/site.js), [src/world/terrain.js](file:///home/parsa/projects/galopprennbahn-website/src/world/terrain.js)
- **Verified Anchors in `src/physics/worldPhysics.js`**:
  - `L15-L35`: `EYE_HEIGHT = 1.72`, `CAPSULE_RADIUS = 0.34`, `CAPSULE_HALF_HEIGHT = 0.56`, `FOOT_OFFSET = 0.90`, `COYOTE_TIME = 0.09`, `JUMP_BUFFER_TIME = 0.10`, `LANDING_RECOVERY_TIME = 0.24`, `DOWNHILL_ADHESION = 0.18`, `GRAVITY = -9.81`.
  - `L118-L180`: `buildStaticTrimeshFromObject` (double-sided LoD2 wall trimesh excluding Commentator Tower box).
  - `L255-L454`: `initRapier()` — `128x128` column-major DGM1 heightfield (`L267-L285`), tower envelope/slabs/doors/plinth/ramp/7 stair flights/guardrails (`L288-L407`), `createCharacterController(0.03)` (`enableAutostep(0.45, 0.08, true)`, `enableSnapToGround(0.55)`, `setMaxSlopeClimbAngle(58 deg)`).
  - `L517-L619`: `sampleTowerSurface(worldPos)` — returns `{ onTowerSurface, onFlight, flight, rampTopY, continuousY }`.
  - `L625-L862`: `findVaultableFence`, `startVault`, `getNearbyVaultableFence`, `isInsideTowerOrStairs`.
  - `L1063-L1150`: `stepActiveVault()` — skewed parabolic hand-plant vault arc peaking at `vaultRailT`.
  - `L1381-L1537`: Rapier `computeColliderMovement`, DGM1 safety floor, `nextTowerSurf` grounding (`L1401-L1410`), `DOWNHILL_ADHESION` (`L1411-L1421`), dynamic OBB/circle separation (`L1429-L1491`), fallback analytical collision (`L1508-L1537`).

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain kinematics --last 6`. Read `src/physics/worldPhysics.js#L517-L619` and `L1380-L1550`.
2. **Velocity-Scale Downhill Ground Adhesion**:
   - At `BIKE_BOOST_SPEED = 10.4 m/s` or `RUN_SPEED = 4.75 m/s` on a `25%` grade, a single `33 ms` frame drops `> 0.09 m` beyond static `DOWNHILL_ADHESION = 0.18`. Scale effective snap window smoothly with `Math.max(0, -state.slopeGrade) * speed * delta` (clamped `<= 0.34 m`) so fast descents stay glued while cliff drops still go airborne naturally.
3. **Eliminate Stair-Landing Vertical Micro-Lags**:
   - Inside `L1401-L1410`, when `nextTowerSurf` hits a flight or landing while `wasGrounded && !justJumped`, gently converge `ny` toward `nextTowerSurf.rampTopY + FOOT_OFFSET` whenever the capsule rides slightly high on a downward flight (`0 < err < 0.22 m`) so descending stairs never skips frames or drops into `Airborne`.
4. **Harden Vault Landing Validation**:
   - In `findVaultableFence` (`L790-L795`), reject vault targets whose `(endX, endZ)` falls inside a pond (`terrainSystem.isInPond?.(endX, endZ, 0.2)`) or inside an active dynamic vehicle/bus OBB so pressing `Space` near boulevard rails never vaults the player into deep water or a car hood.
5. **Clamp Dynamic Separation Displacement**:
   - Cap total horizontal separation push per frame in `L1429-L1491` (e.g., `<= 0.45 m`) and re-verify ground elevation `sampleTerrainHeight(nx, nz)` after dynamic push so being nudged sideways by an NPC on a slope never sinks boots below turf.

## 4. Production Code Examples

### Example A: Velocity-Aware Downhill Adhesion & Stair Descent Glue (`src/physics/worldPhysics.js`)

```js
// Inside step() Rapier block (replacing L1393-L1428):
const minCenterY = terrainSystem.sampleTerrainHeight(nx, nz) + FOOT_OFFSET;
const nextInStructure = isInsideTowerOrStairs(nextPosTmp.set(nx, ny, nz));
const nextTowerSurf = nextInStructure ? sampleTowerSurface(nextPosTmp) : null;

// Dynamic downhill adhesion grows with speed & negative slope grade (clamped so real drops still launch!)
const horizSpeedNow = state.velocityXZ.length();
const slopeDropAllowance = state.slopeGrade < -0.02
  ? Math.min(0.16, (-state.slopeGrade) * horizSpeedNow * delta * 1.65)
  : 0;
const effAdhesion = DOWNHILL_ADHESION + slopeDropAllowance;

if (ny < minCenterY) {
  ny = minCenterY;
  state.verticalVelocity = 0;
  state.grounded = true;
} else if (
  nextTowerSurf &&
  !justJumped &&
  state.verticalVelocity <= 0.25 &&
  Math.abs(ny - FOOT_OFFSET - nextTowerSurf.rampTopY) < 0.44
) {
  // Smoothly pull downward stair traversal onto ramp surface (eliminates step-skipping micro-hops)
  const targetCenterY = nextTowerSurf.rampTopY + FOOT_OFFSET;
  if (wasGrounded && ny > targetCenterY && ny - targetCenterY < 0.24) {
    ny = THREE.MathUtils.lerp(ny, targetCenterY, 1 - Math.exp(-delta * 26));
  }
  state.grounded = true;
  if (state.verticalVelocity < 0) state.verticalVelocity = 0;
} else if (
  wasGrounded &&
  !justJumped &&
  state.verticalVelocity <= 0 &&
  !nextInStructure &&
  ny <= minCenterY + effAdhesion
) {
  ny = minCenterY;
  state.verticalVelocity = 0;
  state.grounded = true;
} else if (ny <= minCenterY + 0.045 && state.verticalVelocity <= 0.15) {
  state.verticalVelocity = 0;
  state.grounded = true;
} else {
  state.grounded = !justJumped && state.verticalVelocity <= 0.15 && controller.computedGrounded();
  if (state.grounded && state.verticalVelocity < 0) state.verticalVelocity = 0;
}
```

### Example B: Pond-Safe & Vehicle-Safe Vault Landing Check (`src/physics/worldPhysics.js`)

```js
// Inside findVaultableFence (extending validation around L790-L796):
const endGroundY = terrainSystem.sampleTerrainHeight(endX, endZ);
if (Math.abs(endGroundY - footY) > 1.35) continue;
if (terrainSystem.isInPond?.(endX, endZ, 0.25)) continue;
if (isInsideTowerOrStairs(nextPosTmp.set(endX, endGroundY + FOOT_OFFSET, endZ))) continue;

// Reject vault if a live vehicle/bus occupies the far-side landing footprint
let blockedByDynamic = false;
if (dynamicObstaclesProvider) {
  const dynList = dynamicObstaclesProvider();
  for (let d = 0; d < dynList.length; d++) {
    const obs = dynList[d];
    if (!obs?.hx || !obs?.hz) continue;
    const ddx = endX - obs.x;
    const ddz = endZ - obs.z;
    const rad = Math.hypot(obs.hx, obs.hz) + CAPSULE_RADIUS + 0.35;
    if (ddx * ddx + ddz * ddz < rad * rad) {
      blockedByDynamic = true;
      break;
    }
  }
}
if (blockedByDynamic) continue;
```

### Example C: Post-Separation Terrain Re-Clamping (`src/physics/worldPhysics.js`)

```js
// Right after dynamicObstaclesProvider separation loop (around L1491) before state.worldPos.set:
if (!nextInStructure && state.grounded) {
  const postSepMinY = terrainSystem.sampleTerrainHeight(nx, nz) + FOOT_OFFSET;
  if (ny < postSepMinY) ny = postSepMinY;
}
```

## 5. Domain Pitfalls & Guardrails

- **Rapier heightfield indexing**: `initRapier` (`L272-L279`) stores heights column-major (`col * (nrows + 1) + row`) where `row` maps X (`GROUND_WIDTH`) and `col` maps Z (`GROUND_DEPTH`). Swapping `row`/`col` silently rotates the entire physical terrain 90° relative to visuals!
- **Never disable `exactStairY` / `sampleTowerSurface`**: `character.js` uses `physicsStep.exactStairY` to keep avatar boots flush on visible steel treads rather than the underlying smooth collision ramp. Always preserve the returned `exactStairY`, `onStairFlight`, and `onTowerSurface` contract (`L1636-L1638`).
- **Maintain `rearDoors` toggle sync**: `syncDoorColliders()` (`L248-L253`) enables/disables the 3 upper rear door colliders (`doorColliders`). Never skip calling it at the top of `step()`.
- **Do not break analytical fallback**: When `deferRapier` is active during the initial boot frames before `initRapier()` resolves, `worldPhysics.js` runs the fallback branch (`L1508-L1537`). Keep both branches consistent in downhill adhesion and bounds clamping.
- **No per-frame `new THREE.Vector3()`**: Reuse `localTmp`, `nextPosTmp`, `surfLocTmp`, `forward2`, `right2`, `desiredVel`.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` errors, `0` warnings, `rapierReady: true`, and stable `totalStaticColliders`.
2. **Headless WebGPU Chromium Adhesion & Stair Probes**:
   - **Commentator Tower Stairs & Balconies**: Call `window.__galoppWorld.teleportToTowerFloor(1)`, `(2)`, `(3)` and inspect close-up third-person screenshots confirming boots rest flush on steel gratings (`getTelemetry().footTelemetry` and `grounded === true`, zero hovering or clipping).
   - **Fence Vault**: Teleport facing the inner racecourse running rail (`towerLocalToWorld(15, -17)` facing north), check `window.__galoppWorld.getTelemetry().vaultableFenceCount > 0`, trigger `Space`, and verify clean arc + grounded landing (`grounded === true`, zero fence snags).
   - **Steep DGM1 Slope**: Teleport beside a carved meadow pond rim, sprint and cycle downhill, confirming `grounded` stays `true` with zero false `Airborne` flickers.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain kinematics --title "Velocity-scaled downhill adhesion & stair descent grounding" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/physics/worldPhysics.js"
   ```
