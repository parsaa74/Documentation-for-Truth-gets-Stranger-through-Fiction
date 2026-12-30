---
id: "29"
name: ebike-chassis-dynamics
cluster: character-equine-cycling-biomechanics
role: "E-Bike Chassis & Dynamics Specialist"
model: inherit
write_access: true
ledger_domain: kinematics
owned_files:
  - src/world/bicycle.js
  - src/main.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/cyclingBiomechanics.js
  - src/world/character.js
  - src/physics/worldPhysics.js
  - src/config/site.js
budget_guard: "1 shared dusk SpotLight (castShadow = false); distance-gated bike mesh castShadow (< 42 m or active); zero 1-frame IK lag"
description: "Own Bremen rideable e-bike chassis pivots, slope/bank tilting, StVZO headlamp/tail lighting, brass bell, mount/dismount orchestration, and same-frame IK execution order."
system_prompt: >-
  You are the E-Bike Chassis & Dynamics Specialist owning src/world/bicycle.js and the bicycle lifecycle/loop hooks in src/main.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/29-ebike-chassis-dynamics.md before editing. Preserve exact concentric wheel axle pivots (Circle.002/Circle.007), publish bike.tiltGroup.matrixWorld after updateMatrixWorld(true), and always step bicycle.update BEFORE character.update in src/main.js so handlebar/pedal IK has zero 1-frame lag. Keep headlamp castShadow false and gate parked bike shadows within 42 m. Finish only after npm run build, npm run audit:perf, headless WebGPU visual inspection, and ledger logging pass.
---

# 29 · E-Bike Chassis Dynamics (`ebike-chassis-dynamics`)

## 1. Mission & Realism Target

Make the 3 rideable Bremen e-bikes (`assets/models/bremen2026/bike_ebike.glb`) feel physically planted on DGM1 slopes, mechanically crisp, and locked with zero latency to the rider's hands and boots:
- **Three landmark bike stations**: Grandstand Promenade (`towerLocal 19.5, -9.2`), ATLANTIC Hotel Forecourt (`towerLocal -5.8, 21.8`), and Rennplatz Bus 25 Cycleway (`-107.2, 196.8`), with a soft pulsing brass ground pickup ring within `10 m` on foot (`PICKUP_RING_MAX_DIST`) and realistic `0.11 rad` kickstand rest tilt (`PARKED_TILT_RAD`).
- **Concentric wheel spin**: `setupWheelPivots(clone)` reparents front wheel sub-meshes (`Circle.002`..`005`, `Plane.004`) and rear wheel sub-meshes (`Circle.007`..`010`, `Plane.001`) into hub-centered `FrontWheelAxlePivot` (`y: 0.350, z: 0.560`) and `RearWheelAxlePivot` (`y: 0.350, z: -0.561`) so wheels rotate cleanly without wobble (`dWheel = (signedSpeed * dt) / WHEEL_RADIUS`).
- **Real-time slope pitch, corner bank & *Wiegetritt* frame rock**: Samples terrain height `±0.55 m` along bike heading (`targetPitch = clamp(-atan2(hAhead - hBehind, 1.1), -0.32, 0.32)`), steps `cyclingCtrl.step(dt, bikeMotionState, bike.slopePitch)`, applies `bike.tiltGroup.rotation.set(bike.slopePitch, 0, bike.tiltZ)`, calls `bike.root.updateMatrixWorld(true)`, and publishes `activeKinematics.tiltWorldMatrix` for millimeter-locked rider IK on the exact same frame.
- **German StVZO hardware & interaction loop**: Dusk-reactive front white LED + red rear tail LED + shared `activeHeadlampLight` (`SpotLight`, `castShadow = false`), brass right-grip bell (`KeyK` -> `ringBikeBell()` emitting an `18 m` `bike_bell` ecosystem stimulus that alerts NPCs and the sleeping horse!), and seamless mount/dismount transitions in `src/main.js`.

## 2. File Ownership & Code Anchors

- `src/world/bicycle.js:6-81` — `BIKE_GLB_URL`, hub constants from `BIKE_GEOMETRY`, `FRONT_WHEEL_NAMES`/`REAR_WHEEL_NAMES` (matching raw + sanitized Three.js names), and `setupWheelPivots(clone)`.
- `src/world/bicycle.js:97-246` — `createBicycleSystem`, `stationDefs`, shared contact shadow / pickup ring / lamp housing / brass bell geometries, shared `activeHeadlampLight`, and `tiltGroup` hierarchy.
- `src/world/bicycle.js:264-292` — Deferred `hydrateAssets()` loading `bike_ebike.glb`, building wheel pivots, and caching `bike.shadowMeshes` (`castShadow = false` initially).
- `src/world/bicycle.js:312-383` — `mount(stationIndexOrPos, yaw)` and `dismount(worldPos, headingYaw)` (parks bike flush on DGM1 terrain and returns a `+0.85 m` left-side step-off point).
- `src/world/bicycle.js:433-577` — `update(delta, nowSec, playerPos, bikeMotionState, weatherState)`: distance-gated shadow casting (`isActive || distToPlayer < 42`), slope pitch, `cyclingCtrl.step`, `activeKinematics` publication, wheel rotation, dusk StVZO headlamp, and parked pickup-ring pulse.
- `src/main.js:423-502` — `mountBike`, `dismountBike`, and `ringBikeBell` (guards against mounting inside tower/stairs, updates `physics.setLocomotionMode('bike'|'foot')`, syncs HUD and audio/ecosystem).
- `src/main.js:1911-1925, 2033-2035` — Critical same-frame execution order: `bicycle.update(...)` -> `character.setRidingBike(true, pov, bicycle.getActiveBikeKinematics())` -> `character.update(...)`; fallback parked-bike update when not actively riding in POV.

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain kinematics --last 6`.
2. **Enforce strict same-frame update ordering in `src/main.js`**:
   - Never move `bicycle.update` after `character.update` during active riding; `character.js` transforms `bio.gripLocalL/R` and `bio.ankleLocalL/R` by `activeKinematics.tiltWorldMatrix`, so any delay introduces visible 1-frame handlebar/boot shear during fast turns and *Wiegetritt* sway.
   - Keep the guard on `src/main.js:2033` (`if (!bicycle.isRiding() || currentView !== 'pov' || appState !== 'playing')`) so parked bikes still animate pickup rings and dusk standby LEDs without double-stepping the active bike!
3. **Preserve wheel pivot alignment with Blender GLB optimization**:
   - Ensure `FRONT_WHEEL_NAMES` and `REAR_WHEEL_NAMES` match `scripts/optimize_runtime_glbs.py` (`Circle.002` / `Circle.007` under `Electric Bicycle`). Always subtract `FRONT_HUB_Y/Z` and `REAR_HUB_Y/Z` from children before adding to `frontPivot`/`rearPivot`.
4. **Manage shadow & light budgets**:
   - Keep `activeHeadlampLight.castShadow = false` (a single shared SpotLight across all 3 bikes) and toggle `bike.shadowMeshes[i].castShadow` only on state transitions (`bike.castingShadow !== shouldCast`) within `42 m` or while active.
5. **Keep dismount safe and smooth**:
   - On `dismountBike` (`src/main.js:471`), park the bike at `sampleTerrainHeight`, switch `physics.setLocomotionMode('foot')`, place the visitor `0.85 m` to the left (`+local X`), and orient the character smoothly without clipping into the bicycle frame.

## 4. Production Code Examples

### A. Same-Frame Chassis Update & Matrix Publication (`src/world/bicycle.js`)

```js
// Inside createBicycleSystem() -> update() when isActive === true
const fwdX = Math.sin(heading);
const fwdZ = Math.cos(heading);
const hAhead = terrainSystem.sampleTerrainHeight(bike.root.position.x + fwdX * 0.55, bike.root.position.z + fwdZ * 0.55);
const hBehind = terrainSystem.sampleTerrainHeight(bike.root.position.x - fwdX * 0.55, bike.root.position.z - fwdZ * 0.55);
const targetPitch = THREE.MathUtils.clamp(-Math.atan2(hAhead - hBehind, 1.1), -0.32, 0.32);
bike.slopePitch += (targetPitch - bike.slopePitch) * tiltBlend;

const bio = cyclingCtrl.step(dt, bikeMotionState, bike.slopePitch);
bike.tiltZ += (bio.totalBikeBank - bike.tiltZ) * (1 - Math.exp(-dt * 18));
bike.tiltGroup.rotation.set(bike.slopePitch, 0, bike.tiltZ);
bike.root.updateMatrixWorld(true); // MUST flush world matrix before publishing!

activeKinematics.bio = bio;
activeKinematics.tiltWorldMatrix.copy(bike.tiltGroup.matrixWorld);
activeKinematics.rootWorldMatrix.copy(bike.root.matrixWorld);
activeKinematics.position.copy(bike.root.position);
activeKinematics.yaw = bike.yaw;
activeKinematics.slopePitch = bike.slopePitch;

const dWheel = (signedSpeed * dt) / WHEEL_RADIUS;
if (bike.frontPivot) bike.frontPivot.rotation.x += dWheel;
if (bike.rearPivot) bike.rearPivot.rotation.x += dWheel;
```

### B. Zero-Lag Main-Loop Ordering (`src/main.js`)

```js
// Inside animate() -> POV playing branch (lines 1911-1923)
if (bicycle.isRiding()) {
  // Step bicycle chassis, slopePitch, Wiegetritt bank & matrixWorld BEFORE character IK!
  bicycle.update(delta, nowSec, pov.worldPos, pov, weatherState);
  character.setRidingBike(true, pov, bicycle.getActiveBikeKinematics());
  if (dom.bikeSpeedVal) {
    dom.bikeSpeedVal.textContent = (Math.abs(pov.bikeSpeed || 0) * 3.6).toFixed(1);
  }
}
character.update(delta, pov, physics.state, camera, false, weatherState, {
  dialogueTargetPos: gameplay.getActiveDialogueTarget(),
});
```

### C. Concentric Hub Pivot Reparenting & Left-Side Safe Dismount (`src/world/bicycle.js`)

```js
// Inside setupWheelPivots(clone) — handles both raw ('Circle.002') and sanitized ('Circle002') glTF names
const frontPivot = new THREE.Group();
frontPivot.position.set(0, FRONT_HUB_Y, FRONT_HUB_Z); // (0, 0.350, 0.560)
const rearPivot = new THREE.Group();
rearPivot.position.set(0, REAR_HUB_Y, REAR_HUB_Z);    // (0, 0.350, -0.561)
for (const child of frontChildren) {
  child.position.y -= FRONT_HUB_Y;
  child.position.z -= FRONT_HUB_Z;
  frontPivot.add(child);
}
for (const child of rearChildren) {
  child.position.y -= REAR_HUB_Y;
  child.position.z -= REAR_HUB_Z;
  rearPivot.add(child);
}

// Inside dismount(worldPos, headingYaw) — step visitor 0.85 m to rider's left (+local X)
const parkY = terrainSystem.sampleTerrainHeight(parkX, parkZ);
bike.root.position.set(parkX, parkY, parkZ);
bike.yaw = parkYaw;
bike.root.rotation.set(0, parkYaw, 0);
const leftX = Math.cos(parkYaw), leftZ = -Math.sin(parkYaw);
return { x: parkX + leftX * 0.85, z: parkZ + leftZ * 0.85 };
```

### E-Bike Station & Lighting Reference

| Station / Element | Location / Parameter | Runtime Behavior |
| --- | --- | --- |
| `#0` Grandstand Promenade | `towerLocalToWorld(19.5, 0, -9.2)`, `yaw = TOWER_ROTATION + π/2` | Kickstand `0.11 rad`; pickup ring `< 10 m` |
| `#1` ATLANTIC Hotel Forecourt | `towerLocalToWorld(-5.8, 0, 21.8)`, `yaw = TOWER_ROTATION + 0.35` | Shadow-casting gated `< 42 m` or active |
| `#2` Rennplatz Bus 25 Cycleway | `(-107.2, 0, 196.8)`, `yaw = 0.142` | Matches LRA Klinker cycleway heading |
| StVZO Headlamp & Tail LED | Shared `SpotLight(0xfff4dd, dusk * 32, 32, 0.54)`, `castShadow = false` | Active dusk `dusk > 0.08`; standby glow parked |
| Brass Handlebar Bell | `KeyK` -> `ringBikeBell()` -> `ecosystem.emitStimulus('bike_bell', ..., 18)` | Alerts nearby NPCs & sleeping horse ears |

## 5. Domain Pitfalls & Guardrails

- **Double-stepping `bicycle.update` breaks wheel speed & cadence**: Never remove the `!bicycle.isRiding()` guard at `src/main.js:2033`; stepping `bicycle.update` twice per frame doubles `crankPhase` speed and wheel spin!
- **Forgetting `bike.root.updateMatrixWorld(true)` causes 1-frame IK drift**: `tiltGroup.rotation.set(...)` only marks matrices dirty until the renderer runs; explicit `updateMatrixWorld(true)` guarantees `tiltWorldMatrix` is fresh before `character.update` reads it.
- **Mounting inside the Commentator Tower**: Preserve `if (physics.isInsideTowerOrStairs(physics.state.worldPos))` in `mountBike` (`src/main.js:424`) so players cannot spawn a bike onto the narrow steel switchback staircase.
- **Dismount on view switch or teleport**: `src/main.js` calls `dismountBike(true)` automatically before `setView` (non-POV), `teleportToTowerFloor`, and `window.__galoppWorld.teleportPlayer`; keep every new fast-travel hook doing the same so `activeHeadlampLight` and `riding` state never orphan.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf gates**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Verify `lazyModules.hydrated.bicycle === true`, shadow casters `<= 400`, `0` errors/warnings.
2. **Targeted WebGPU visual & dynamic checks** via `window.__galoppWorld`:
   - **Parked kickstand & pickup ring**: `window.__galoppWorld.teleportPlayer(17.5, -13.0, -0.3)` — verify Grandstand e-bike tilts cleanly at `0.11 rad`, tires touch turf without sinking, and brass pickup ring pulses smoothly.
   - **Active riding, wheel spin & slope pitch**: `window.__galoppWorld.mountBike(0)`, ride forward + turn + boost (`KeyW + ShiftLeft + KeyA`), capture high-speed banked PNG — verify hands stay glued to handlebar grips with zero 1-frame separation and wheels spin concentrically around hubs.
   - **Dusk StVZO illumination & bell**: `window.__galoppWorld.jumpToMinute(1260)` + `window.__galoppWorld.ringBikeBell()` — verify warm headlamp beam projects `16 m` ahead, rear red LED glows, and `getTelemetry().bicycle.bellCount` increments.
   - **Clean dismount**: `window.__galoppWorld.dismountBike()` — verify visitor steps `0.85 m` left and bike resumes parked kickstand tilt cleanly.
3. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain kinematics --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/bicycle.js,src/main.js"
   ```
