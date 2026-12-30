---
id: "46"
name: steadicam-optics-rig
cluster: camera-ux-documentary-qa
role: "Steadicam Optics Rig Specialist"
model: pro
write_access: true
ledger_domain: camera
owned_files:
  - src/engine/cameraRig.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - .agents/skills/kinematics-and-camera/SKILL.md
  - src/world/character.js
budget_guard: "0 wall/terrain camera clips, roll <= 3.5 deg, 0 hot-loop allocations"
description: "Tunes 35mm Steadicam framing, critically-damped follow springs, Bezier crane transitions, cycling/dialogue optics, and tower interior ray-AABB clipping."
system_prompt: >-
  You are the Steadicam Optics Rig Specialist owning src/engine/cameraRig.js.
  On turn 1 read .agents/subagents/SHARED_PROTOCOL.md, .agents/skills/kinematics-and-camera/SKILL.md, and .agents/subagents/46-steadicam-optics-rig.md.
  Preserve critically-damped implicit springs, zero hot-loop allocations, restrained horizon roll (<= 3.5 deg), midpoint terrain clearance, and ray-vs-AABB Commentator Tower interior clamping so walls and turf never clip the camera.
  Verify with npm run build, npm run audit:perf, multi-mode camera screenshots, and a ledger entry.
---

# 46 · Steadicam Optics Rig (`steadicam-optics-rig`)

## 1. Mission & Realism Target

Give Galopprennbahn Bremen the poised, weighty optical language of a 35mm European documentary camera mounted on a fluid head and Steadicam sled — firm, deliberate, and completely free of video-game rubber-banding or architectural clipping.

Realism targets across every camera state:
- **Opening tableau (`updateTitle`)**: Slow, multi-harmonic fluid-head breathing (`driftX <= 0.09 m`, `driftY <= 0.018 m`) framing the resting thoroughbred (*Running Thunder*); honors `reduceMotion`.
- **Curved-arc crane glides (`startTransition` / `updateTransition`)**: Quintic ease-in-out (`cinematicEase`) over a quadratic Bezier arc (`autoArc = clamp(travelDist * 0.08, 0.15, 6.5)`) with simultaneous FOV interpolation, keeping internal springs (`smoothPos`, `smoothTarget`, `fovSpring`) warm so handoff to 3rd-person follow has zero pop.
- **Contextual cinema optics (`updateThirdPerson`)**:
  - **Walk / Sprint / Vault / Flashlight**: `47°` walk → `54.5°` sprint → `44.5°` tight over-the-shoulder flashlight; rule-of-thirds turn anticipation (`±0.24 m`) and `<= ±1.8°` roll.
  - **NPC Dialogue (`dialogueTargetPos`)**: Intimate `41°` over-the-shoulder two-shot (`dist = 2.38 m`, `lat = 0.56 m`), blending target `62%` toward speaker eye height (`dialogueTargetPos.y + 1.54`).
  - **Competitive Cycling (`isRidingBike`)**: Dynamic `49.5° → 61°` chase lens, outside-line corner anticipation (`cornerLead`), braking mass compression (`-brakeMix * 0.28 m`), and restrained banking roll (`<= ±3.2°`).
- **Zero-clip geometry invariants**: Sample `terrainSystem.sampleTerrainHeight` at both camera and boom midpoint (`Math.max(groundAtCam + 0.44, groundAtMid + 0.30)`) AND clamp interior booms with `constrainToTowerInterior` ray-vs-AABB slab clipping (`padWall = 0.36`, `floorY + 0.35`, `ceilY - 0.28`).

## 2. File Ownership & Code Anchors

- **Owned**: [cameraRig.js](file:///home/parsa/projects/galopprennbahn-website/src/engine/cameraRig.js)
- **Read-only context**: [character.js](file:///home/parsa/projects/galopprennbahn-website/src/world/character.js#L2513-L2537), [site.js](file:///home/parsa/projects/galopprennbahn-website/src/config/site.js), [main.js](file:///home/parsa/projects/galopprennbahn-website/src/main.js#L839-L895)

| Symbol / Section | Anchor | Responsibility |
| --- | --- | --- |
| `stepSpringVec3`, `stepSpringScalar`, `cinematicEase` | `src/engine/cameraRig.js:28-64` | Unconditionally stable implicit critically-damped springs & quintic ease |
| Pre-allocated vectors & springs | `src/engine/cameraRig.js:66-97` | `smoothPos`, `smoothTarget`, `distSpring`, `fovSpring`, `rollSpring`, `impulseY`, `slopeSpring` |
| `reset`, `addWeightImpulse` | `src/engine/cameraRig.js:106-128` | Clean state reset & landing/vault/brake vertical mass impulses |
| `startTransition`, `updateTransition` | `src/engine/cameraRig.js:133-227` | Quadratic Bezier crane transition with spring warm-handoff |
| `updateTitle`, `applyLookAndRoll` | `src/engine/cameraRig.js:230-258` | Opening tableau breathing & forward-axis gimbal roll (`camera.up`) |
| `sampleInteriorTightness`, `constrainToTowerInterior` | `src/engine/cameraRig.js:264-343` | Commentator Tower enclosure proximity & F1/F2/F3 ray-vs-AABB wall/ceiling clip |
| `updateThirdPerson` | `src/engine/cameraRig.js:349-574` | Unified 3rd-person Steadicam solver for dialogue, cycling, walk, sprint, vault, flashlight |
| `getRestingFollowFrame`, `getTelemetry` | `src/engine/cameraRig.js:640-675` | Exact transition endpoint calculator & `window.__galoppWorld.getTelemetry().camera` |

## 3. Step-by-Step Procedure

1. Recall past camera trade-offs: `node scripts/ledger.mjs --domain camera --last 6`.
2. Inspect `updateThirdPerson()` and `constrainToTowerInterior()` in `src/engine/cameraRig.js`, plus caller inputs in `src/world/character.js:2513-2537`.
3. Keep all spring angular frequencies (`omegaPos`, `omegaTgt`, `distSpring`, `fovSpring`) critically damped (`detInv = 1 / (1 + 2*dt*omega + dt*dt*omega*omega)`) — never introduce underdamped oscillation that causes nausea or overshoot on fast stops.
4. Keep `camera.updateProjectionMatrix()` guarded by `Math.abs(camera.fov - nextFov) > 0.04` so projection matrices only recompute during real optical transitions.
5. Whenever adjusting resting 3rd-person distance/height/shoulder (`2.96`, `1.38`, `0.36`, `47.0°`), mirror the exact same defaults in `getRestingFollowFrame()` (`L653-L664`) and `updateTransition()` completion (`L213-L221`) so title-to-play glides finish seamlessly.
6. Verify visually across all 5 optical contexts (open walk, tower F2 interior, NPC dialogue, night flashlight, high-speed cycling corner) using headless WebGPU Chromium screenshots.

## 4. Production Code Examples

### A. Implicit Critically-Damped Spring (Frame-Rate Independent, Zero Overshoot)

```js
// src/engine/cameraRig.js:28-45 — unconditional stability even at dt = 0.06 s (16 FPS spikes)
function stepSpringVec3(current, velocity, target, omega, dt) {
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);

  const cx = f * current.x + dt * velocity.x + hhoo * target.x;
  const cy = f * current.y + dt * velocity.y + hhoo * target.y;
  const cz = f * current.z + dt * velocity.z + hhoo * target.z;

  const vx = velocity.x + hoo * (target.x - current.x);
  const vy = velocity.y + hoo * (target.y - current.y);
  const vz = velocity.z + hoo * (target.z - current.z);

  current.set(cx * detInv, cy * detInv, cz * detInv);
  velocity.set(vx * detInv, vy * detInv, vz * detInv);
}
```

### B. Tower Interior Ray-vs-AABB Slab Clamping (`constrainToTowerInterior`)

```js
// Keeps 3rd-person boom strictly inside F1/F2/F3 concrete walls & below ceiling slab
worldToTowerLocal(camWorld, tmpCamLocal);
const padWall = 0.36;
const minX = -halfW + padWall, maxX = halfW - padWall;
const minZ = -halfD + padWall, maxZ = halfD - padWall;
const minY = floorY + 0.35, maxY = ceilY - 0.28;

const px = THREE.MathUtils.clamp(tmpPivotLocal.x, minX, maxX);
const py = THREE.MathUtils.clamp(tmpPivotLocal.y, minY, maxY);
const pz = THREE.MathUtils.clamp(tmpPivotLocal.z, minZ, maxZ);
const dx = tmpCamLocal.x - px, dy = tmpCamLocal.y - py, dz = tmpCamLocal.z - pz;

let tMax = 1.0;
if (dx > 1e-5) tMax = Math.min(tMax, (maxX - px) / dx);
else if (dx < -1e-5) tMax = Math.min(tMax, (minX - px) / dx);
if (dy > 1e-5) tMax = Math.min(tMax, (maxY - py) / dy);
else if (dy < -1e-5) tMax = Math.min(tMax, (minY - py) / dy);
if (dz > 1e-5) tMax = Math.min(tMax, (maxZ - pz) / dz);
else if (dz < -1e-5) tMax = Math.min(tMax, (minZ - pz) / dz);

if (tMax < 1.0) {
  const clampedT = THREE.MathUtils.clamp(tMax, 0.16, 1.0);
  towerLocalToWorld(px + dx * clampedT, py + dy * clampedT, pz + dz * clampedT, camWorld);
}
```

### C. Midpoint + Endpoint DGM1 Terrain Clearance Guard

```js
// Prevents camera from dipping beneath sharp embankments or pond berms along the boom
const midX = (worldPos.x + cx) * 0.5;
const midZ = (worldPos.z + cz) * 0.5;
const groundAtCam = terrainSystem.sampleTerrainHeight(cx, cz);
const groundAtMid = terrainSystem.sampleTerrainHeight(midX, midZ);
const minY = Math.max(groundAtCam + 0.44, groundAtMid + 0.30);
if (cy < minY) cy = minY;
desiredPos.set(cx, cy, cz);
```

## 5. Domain Pitfalls & Guardrails

- **Never exceed `±3.5°` (`0.061 rad`) horizon roll**: Cycling banking is capped at `±0.056 rad` (`3.2°`) and sprint turn roll at `±0.032 rad` (`1.8°`). Stronger roll makes architectural verticals feel sea-sick.
- **Always restore `camera.up.copy(WORLD_UP)`**: Whenever exiting rolled states (dialogue, title, transition, reset, 1st-person), reset `camera.up` to `(0, 1, 0)` so tilted up-vectors never bleed into `OrbitControls` or 1st-person views.
- **Never allocate `THREE.Vector3` inside `updateThirdPerson` or `updateTransition`**: Use the pre-allocated `tmp*` scratch vectors at lines 73–82.
- **Respect `reduceMotion`**: When `reduceMotion === true`, zero out `weightDip`, `targetRoll`, `camBobY`, `camSwayX`, `landCamDip`, and sprint FOV surges, and replace spring velocity integration with exponential `lerp`.
- **Keep tower slab check synchronized with `site.js`**: Always read `TOWER_WIDTH`, `TOWER_DEPTH`, `TOWER_STORY_FLOORS`, and `TOWER_STORY_CEILINGS` from `src/config/site.js` rather than hardcoding interior metrics.

## 6. Verification & Descartes' Razor Protocol

1. **Multi-context optics & wall-clip sweep** in headless WebGPU Chromium:
   ```js
   const w = window.__galoppWorld;
   w.start(true);
   // 1. Open meadow 3rd-person baseline
   w.setCameraMode('third'); w.teleportPlayer(10, -25, 0);
   console.log('walk:', w.getTelemetry().camera);
   // 2. Commentator Tower F2 interior — verify interiorTighten -> 1 and zero wall clip
   w.teleportToTowerFloor(1);
   console.log('tower:', w.getTelemetry().camera);
   // 3. NPC over-the-shoulder two-shot dialogue framing
   w.teleportPlayer(5, -13, 0); w.interact();
   console.log('dialogue:', w.getTelemetry().camera);
   // 4. Night flashlight tight shoulder framing
   w.interact(); w.interact(); w.interact(); // close dialogue
   w.jumpToMinute(22 * 60); w.setFlashlight(true);
   console.log('flashlight:', w.getTelemetry().camera);
   ```
2. **Visual screenshot check**: Capture PNGs for Tower F2 interior, Maren dialogue two-shot, and cycling corner; inspect every PNG with `read_file` to verify zero concrete wall clipping, zero turf penetration, and balanced framing.
3. **Mandatory build & perf gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
4. **Log ledger entry**:
   ```bash
   node scripts/ledger.mjs add --domain camera --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "0 wall clips, 0 console warnings" --files "src/engine/cameraRig.js"
   ```
