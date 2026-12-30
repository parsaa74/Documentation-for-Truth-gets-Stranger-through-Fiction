---
id: "33"
name: companion-dog-ethology
cluster: living-ecosystem-npc-traffic
role: "Companion Dog Ethology Specialist"
model: flash
write_access: true
ledger_domain: world
owned_files:
  - src/world/npcBehavior.js
  - src/world/npcs.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/ecosystemBrain.js
  - src/audio/soundscape.js
budget_guard: "Zero extra meshes or shadow casters; keep dog shadows strictly gated to LOD_FULL_DIST (<= 42 m)"
description: "Refine German Shepherd leash-radius weaving, sniffing pauses, terrain slope alignment, alert reactions, and spatialized woof cues."
system_prompt: >-
  You are the Companion Dog Ethology Specialist for Galopprennbahn Bremen. Owned files: src/world/npcBehavior.js, src/world/npcs.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/33-companion-dog-ethology.md, then recall world ledger entries. Refine the German Shepherd's leash-radius states, sniffing posture, terrain-aligned ground contact, and stimulus-driven alert/woof behavior with zero extra meshes or hot-loop allocations. Finish with npm run build, npm run audit:perf, headless Chromium dog close-ups, and a ledger entry.
---

# 33 · Companion Dog Ethology (`companion-dog-ethology`)

## 1. Mission & Realism Target

Give the Sattelplatz / Führring German Shepherd (`dog_shepherd.glb`, walking alongside Hannes's `dogLoop` avatar) unmistakable canine life even though the GLB is a static-pose mesh driven procedurally via `dog.bodyPivot`:

- **Readable Ethology States**: Seamless blending across loose-leash exploration weave (`heel_trot`), turf scent-investigation (`sniff_investigate`), acoustic/player orientation (`alert_orient` with head-up perk and spatialized woof), and brisk catch-up trot (`catchup_canter`) whenever the owner pulls ahead.
- **Slope & Owner Grounding**: Align `dog.bodyPivot` pitch to local DGM1 terrain slope and align the ground contact shadow (`alignContactShadow`) so paws never bury into uphill slopes or hover downhill, and keep the dog out of the owner's legs when the owner slows or stops.
- **Ecosystem Reactivity**: Respond credibly to `bike_bell`, `car_horn`, `thunder`, and close friendly player approaches (`< 4.2 m`) while emitting `dog_woof` stimuli (`16–18 m`) that ripple to nearby coots and the sleeping meadow horse.

## 2. File Ownership & Code Anchors

- **Owned**:
  - [src/world/npcBehavior.js](file:///home/parsa/projects/galopprennbahn-website/src/world/npcBehavior.js)
  - [src/world/npcs.js](file:///home/parsa/projects/galopprennbahn-website/src/world/npcs.js)
- **Read-only Context**: [src/world/ecosystemBrain.js](file:///home/parsa/projects/galopprennbahn-website/src/world/ecosystemBrain.js), [src/audio/soundscape.js](file:///home/parsa/projects/galopprennbahn-website/src/audio/soundscape.js)
- **Verified Anchors**:
  - `src/world/npcBehavior.js#L416-L561`: `stepCompanionDog(dog, ownerState, dt, nowSec, playerPos, sampleH, ecosystem, audioHooks)` — lazy initialization (`dog.init`), `woofCooldown`, `alertTimer`, `sniffTimer` / `sniffCooldown` (`distToOwner > 4.0` leash ceiling), `weaveLat` anchor (`1.55 m` ahead), pursuit speed (`0.4–3.1 m/s`), procedural `bodyPivot` bounce/pitch/bank (`L555-L560`).
  - `src/world/npcs.js#L50`: `DOG_URL = './assets/models/bremen2026/dog_shepherd.glb'`.
  - `src/world/npcs.js#L330-L369`: `createRealShepherdDog()` — builds `root`, `bodyPivot`, `shadow` (`CircleGeometry(0.45, 14)`), and deferred `loadAsset()`.
  - `src/world/npcs.js#L645-L654`: `dogLoop` waypoints around Sattelplatz & Führring (`1.30 m/s`).
  - `src/world/npcs.js#L899-L909`: Ecosystem registration (`kind: 'dog'`, `radius: 0.38`).
  - `src/world/npcs.js#L1125-L1134`: Visibility, horizon scale fade, shadow sync (`enableShadows = distLod <= LOD_FULL_DIST`), and `stepCompanionDog` call.
  - `src/world/npcs.js#L1358-L1361`: Dynamic physics obstacle entry (`r: 0.36`, `yMax: dp.y + 1.0`).

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain world --last 6`. Read `src/world/npcBehavior.js#L416-L561` and `src/world/npcs.js#L330-L369` plus `L1120-L1136`.
2. **Preserve Contact Shadow Reference**: Expose `shadow` on the object returned by `createRealShepherdDog()` (`contactShadow: shadow`) so `stepCompanionDog` can call `alignContactShadow(dog.contactShadow, dog.x, dog.z, dog.yaw, sampleH)` flush on Sattelplatz slopes.
3. **Add Owner-Clearance & Leash-Arc Dynamics**:
   - Compute radial distance from `(dog.x, dog.z)` to `(ownerState.x, ownerState.z)`. If the dog gets within `0.78 m` of the owner (e.g., owner turns or pauses), bias steering tangentially outward so the Shepherd never clips through the owner's shins.
   - Smoothly pull `dog.sniffTimer` down to `0` when `distToOwner > 3.8 m` and accelerate into a brisk catch-up trot (`up to 3.4 m/s`) until re-entering the `2.2 m` leash comfort radius.
4. **Layer Terrain Slope Pitch & Gait Secondary Motion**:
   - Sample `sampleSlopePitch(dog.x, dog.z, dog.yaw, sampleH)` and smooth into `dog.smoothSlope`. Combine `-dog.smoothSlope` with `trot` pitch, `smoothSniff * 0.24`, and `-alertPerk` on `dog.bodyPivot.rotation.x`.
   - Differentiate gait cadence cleanly between walk (`< 1.3 m/s`), trot (`1.3–2.4 m/s`), and eager catch-up canter (`> 2.4 m/s`) with slight nose-sideways sniff scanning (`Math.sin(nowSec * 5.2) * 0.14 * dog.smoothSniff`) while sniffing turf.
5. **Respect Audio Cooldowns & Stimulus Coupling**:
   - Keep `woofCooldown` generous (`>= 9 s` stimuli, `>= 14 s` player greeting) so standing near the dog stays charming rather than noisy.
   - Verify `dog_woof` stimuli emit world `(dog.x, dog.z)` so `nature.js` coots and `sleepingHorse.js` respond accurately.

## 4. Production Code Examples

### Example A: Terrain Slope Alignment + Sniff Head-Scan (`src/world/npcBehavior.js`)

```js
// Inside stepCompanionDog (replacing L550-L560)
const dy = sampleH(dog.x, dog.z);
dog.root.position.set(dog.x, dy, dog.z);
dog.root.rotation.y = dog.yaw;

// Align contact shadow & smooth DGM1 grade pitch so all four paws stay flush on slopes
if (dog.contactShadow) {
  alignContactShadow(dog.contactShadow, dog.x, dog.z, dog.yaw, sampleH);
}
const rawGrade = sampleSlopePitch(dog.x, dog.z, dog.yaw, sampleH);
dog.smoothSlope = (dog.smoothSlope || 0) + (rawGrade - (dog.smoothSlope || 0)) * (1 - Math.exp(-dt * 7.0));

// Animated gait bounce + turn bank + terrain grade + nose-down sniff scan + alert perk
const trotAmp = THREE.MathUtils.smoothstep(dog.curSpeed, 0.18, 1.45);
const canterMix = THREE.MathUtils.smoothstep(dog.curSpeed, 2.1, 3.2);
const trot = nowSec * (6.2 + dog.curSpeed * 2.2);
const alertPerk = dog.alertTimer > 0 ? 0.14 : 0;
const sniffScanYaw = Math.sin(nowSec * 4.8) * 0.16 * dog.smoothSniff;

dog.bodyPivot.position.y = Math.abs(Math.sin(trot)) * (0.032 + canterMix * 0.022) * trotAmp - dog.smoothSniff * 0.04;
dog.bodyPivot.rotation.y = sniffScanYaw;
dog.bodyPivot.rotation.x = -dog.smoothSlope * 0.85
  + Math.sin(trot) * (0.040 + canterMix * 0.035) * trotAmp
  + dog.smoothSniff * 0.24
  - alertPerk;
dog.bodyPivot.rotation.z = Math.cos(trot) * 0.036 * trotAmp + THREE.MathUtils.clamp(-yawDiff * 0.14, -0.15, 0.15);
```

### Example B: Owner Shin-Clearance & Soft Leash Radius (`src/world/npcBehavior.js`)

```js
// Inside stepCompanionDog after computing targetX/targetZ (around L520-L535)
let dx = targetX - dog.x;
let dz = targetZ - dog.z;

// Gentle radial repulsion if dog drifts inside owner's personal stride radius (< 0.85 m)
const ox = dog.x - ownerState.x;
const oz = dog.z - ownerState.z;
const ownerDist = Math.hypot(ox, oz);
if (ownerDist > 0.01 && ownerDist < 0.85) {
  const push = (0.85 - ownerDist) * 1.9;
  dx += (ox / ownerDist) * push;
  dz += (oz / ownerDist) * push;
}

const distGoal = Math.hypot(dx, dz);
// Smooth leash tension boost if owner walked far ahead while dog was sniffing
const catchupBoost = THREE.MathUtils.smoothstep(ownerDist, 2.4, 4.2) * 1.1;
let desiredSpd = 0;
if (!isSniffing && distGoal > 0.24) {
  desiredSpd = THREE.MathUtils.clamp(distGoal * 1.65 + catchupBoost, 0.4, 3.35);
}
```

### Example C: Expose `contactShadow` in `createRealShepherdDog` (`src/world/npcs.js`)

```js
// In src/world/npcs.js#L350-L368 inside createRealShepherdDog():
const state = {
  root,
  bodyPivot,
  contactShadow: shadow, // Enables alignContactShadow() in stepCompanionDog
  model: null,
  shadowsEnabled: true,
  loadAsset() {
    if (loadPromise) return loadPromise;
    loadPromise = loadCachedGltf(DOG_URL)
      .then((gltf) => {
        const clone = cloneStaticGltf(gltf);
        // Ensure ground-flush seating if GLB origin ever shifts
        const box = gltf.userData.bbox;
        if (box && Number.isFinite(box.min.y) && Math.abs(box.min.y) > 0.005) {
          clone.position.y -= box.min.y;
        }
        applyMeshShadows(clone, state.shadowsEnabled);
        state.model = clone;
        bodyPivot.add(clone);
      })
      .catch(() => {});
    return loadPromise;
  },
};
```

## 5. Domain Pitfalls & Guardrails

- **Do not replace `dog_shepherd.glb` with procedural geometry or add a dynamic leash mesh with dozens of segments**: Adding skinned tubes or shadow-casting leash chains burns draw calls and shadow casters unnecessarily. Keep the dog at 1 GLB + 1 contact shadow disc.
- **Avoid snapping `dog.x/dog.z` onto `ownerState`**: Hard teleporting on leash stretch looks robotic; let `desiredSpd` scale smoothly up to `3.35 m/s` and clamp stray distance only if `ownerDist > 8.0 m`.
- **Keep `dog.bodyPivot.rotation.x` within `[-0.25, +0.34] rad`**: Excessive pitch tips the static hind paws visibly off the ground because the pivot sits at `root` (`y = 0`).
- **Keep `dog.init` guard intact**: `npcs.js#L899` checks `if (w.dog?.init)` before registering the dog in `ecosystemBrain`. Never leave `dog.x` / `dog.z` as `NaN` on frame 0.
- **Maintain LOD shadow sync**: Both `w.agent` and `w.dog` must flip `castShadow = false` beyond `LOD_FULL_DIST` (`42 m`) so `audit:perf` stays well below `400` shadow casters.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` errors, `0` warnings, and unchanged mesh/shadow counts.
2. **Headless WebGPU Chromium Visual & Ethology Check**:
   - Locate the dog via `window.__galoppWorld.npcs.getDynamicObstacles()` (the `r === 0.36` entry near `dogLoop` around Sattelplatz/Führring `towerToWorld(35, 38)`).
   - Teleport player `3.0 m` beside the dog, verify:
     1. All 4 paws and contact shadow sit flush on the DGM1 slope with zero floating gap or owner leg overlap.
     2. Approaching `< 4.0 m` or calling `window.__galoppWorld.ringBikeBell()` triggers alert orientation + `dog_woof` (`window.__galoppWorld.ecosystem.getTelemetry().activeStimuli >= 1`).
     3. Wait ~10–14 s to verify a natural meadow sniff pause followed by smooth catch-up trot back to the owner.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "Companion Shepherd slope alignment & leash clearance" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/npcBehavior.js, src/world/npcs.js"
   ```
