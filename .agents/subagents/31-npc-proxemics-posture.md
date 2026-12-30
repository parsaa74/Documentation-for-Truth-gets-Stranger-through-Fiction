---
id: "31"
name: npc-proxemics-posture
cluster: living-ecosystem-npc-traffic
role: "NPC Proxemics & Posture Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/npcBehavior.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/npcs.js
budget_guard: "Zero per-frame heap allocations; keep procedural posture strictly gated to LOD_FULL_DIST (<= 42 m)"
description: "Refine Hall's proxemic zones, gaze tracking, idle breathing, weather hunch, and slope-aligned contact shadows on rigged Bremen NPCs."
system_prompt: >-
  You are the NPC Proxemics & Posture Specialist for Galopprennbahn Bremen. Owned file: src/world/npcBehavior.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/31-npc-proxemics-posture.md, then recall world ledger entries. Layer biomechanical posture, Hall's proxemic zones, gaze springs, and terrain-flush shadows strictly after AnimationMixer updates with zero per-frame allocations and full LOD_FULL_DIST gating. Finish with npm run build, npm run audit:perf, headless Chromium NPC close-ups, and a ledger entry.
---

# 31 · NPC Proxemics & Biomechanical Posture (`npc-proxemics-posture`)

## 1. Mission & Realism Target

Eliminate rigid "animated mannequin" stiffness across all 5 named locals (Maren, Hannes, Lina, Dr. Tarek, Svenja) and ambient park pedestrians by layering subtle, anatomically faithful secondary motion after skeletal clip playback (`mixer.update(dt)`):

- **Hall's Proxemic Zones**: Public awareness (`7.2–10.5 m` peripheral head glance), Social entry (`1.8–7.2 m` single warm greeting nod), Conversation (`isTalking`: rhythmic head nods + right-arm gestural phrasing), and Intimate personal space (`< 1.48 m` polite torso lean-back when not conversing).
- **Living Biomechanics**: Phase-offset thoracic breathing, idle contrapposto hip weight-shift, natural relaxed shoulder drop + soft elbow flex + inward palms, centripetal corner banking, DGM1 slope lean, weather-coupled rain/cold shoulder hunch, and acoustic startle micro-recoil.
- **Grounding**: Continuous DGM1 slope-aligned contact shadow discs (`alignContactShadow`) that never float or clip on Bremen slopes.

## 2. File Ownership & Code Anchors

- **Owned**: [src/world/npcBehavior.js](file:///home/parsa/projects/galopprennbahn-website/src/world/npcBehavior.js)
- **Read-only Caller Context**: [src/world/npcs.js](file:///home/parsa/projects/galopprennbahn-website/src/world/npcs.js)
- **Verified Anchors in `src/world/npcBehavior.js`**:
  - `L15-L24`: Pre-allocated scratch vectors/quaternions (`_up`, `_fwd`, `_right`, `_parentQ`, `_parentInvQ`, `_localAxis`, `_deltaQ`, `_shadowN`, `_shadowQ`, `_shadowBaseQ`).
  - `L26-L37`: `shortestAngleDiff(from, to)` and `addWorldBoneRot(bone, worldAxis, angle)` (world-axis delta premultiplied into bone local space).
  - `L43-L52`: `alignContactShadow(shadowMesh, wx, wz, yaw, sampleH)` — 4-tap DGM1 finite-difference normal alignment (`±0.42 m`).
  - `L57-L62`: `sampleSlopePitch(wx, wz, yaw, sampleH)` — forward grade over `1.1 m`, clamped to `±0.32 rad`.
  - `L290-L407`: `applyLivingNpcPosture(agent, dt, nowSec, ctx)` — core secondary posture layering invoked from `updateSkinnedLocomotion` (`src/world/npcs.js#L256-L327`).
- **Critical Rig Basis Convention (`src/world/npcBehavior.js#L371`)**:
  - MakeHuman/MPFB2 rigs face `+Z`. `_fwd = (sin(yaw), 0, cos(yaw))` and `_right = (cos(yaw), 0, -sin(yaw))` points to the character's **left** (`+X` local). Therefore a **negative** angle around `_right` bends hanging forearms forward (`+Z`), while a **positive** angle pitches spine/head forward-downward around left-pointing `+X`. Always verify sign against `L371-L390`.

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain world --last 6`. Read `src/world/npcBehavior.js#L280-L410` and `src/world/npcs.js#L256-L327` to verify which `ctx` fields (`yaw`, `speed`, `yawRate`, `slopePitch`, `lookYawTarget`, `isTalking`, `playerDist`, `weatherState`, `enableDetail`, plus optional `startled`) are forwarded.
2. **Audit Existing Layer Weights**: Confirm `idleW = 1 - smoothstep(speed, 0.12, 1.35)` cleanly fades standing hip-narrowing (`legNarrow`), breathing, and weight-shift out during walking/running so clip gait kinematics are never fought.
3. **Upgrade Gaze & Startle Responsiveness**:
   - Upgrade single-pole `agent.lookYaw` lag (`L394`) to a critically damped 2nd-order angular spring (`agent.lookYawVel`) with cervical roll coupling (`neck_01` micro-tilt proportional to yaw rate) so head turns feel muscular rather than linear.
   - Layer subtle startled recoil (`ctx.startled`, already computed by `stepSteeringWalker` at `L275`) onto `clavicle_l/r`, `spine_02`, and `head` when bike bells, horns, or thunder hit.
4. **Refine Weather & Proxemic Transitions**:
   - Keep `coldHunch` smooth across `rainStrength`, `windStrength > 0.55`, and `snowCover` without collapsing chest geometry into neck collars (`max <= 0.14 rad` total spine pitch).
   - Add smooth hysteresis on `greetedRecently` (`< 7.2 m` enter, `> 10.5 m` reset) and gently modulate `greetNodPitch` by player approach velocity so standing near a curator doesn't trigger repetitive robotic nods.
5. **Verify Contact Shadow Flushness**: Ensure `alignContactShadow` runs whenever `enableDetail` is true and keeps `contactShadow.position.y = 0.025` with `polygonOffsetFactor: -2` (no z-fighting on sloped turf or concrete pavers).

## 4. Production Code Examples

### Example A: Zero-GC 2nd-Order Spring Gaze with Cervical Roll (`src/world/npcBehavior.js`)

```js
// Replace single-pole head tracking inside applyLivingNpcPosture (L393-L406)
// Pre-init state lazily on agent to avoid touching npcs.js constructor:
if (agent.lookYawVel === undefined) agent.lookYawVel = 0;

// Critically damped angular spring (omega = 7.8 rad/s -> crisp ~0.35 s saccadic settle)
const omega = isTalking ? 8.6 : 7.2;
const errYaw = THREE.MathUtils.clamp(lookYawTarget, -0.92, 0.92) - agent.lookYaw;
const springAcc = errYaw * (omega * omega) - agent.lookYawVel * (2.0 * omega);
agent.lookYawVel = THREE.MathUtils.clamp(agent.lookYawVel + springAcc * dt, -5.5, 5.5);
agent.lookYaw = THREE.MathUtils.clamp(agent.lookYaw + agent.lookYawVel * dt, -0.95, 0.95);

// Subtle natural cervical roll when turning head sideways (anatomy: coupled lateral flexion)
const headRoll = THREE.MathUtils.clamp(-agent.lookYaw * 0.075 - agent.lookYawVel * 0.014, -0.09, 0.09);
const headPitch = greetNodPitch + talkNod + coldHunch * 0.06;

if (Math.abs(agent.lookYaw) > 0.003 || Math.abs(headPitch) > 0.003) {
  addWorldBoneRot(bones.neck_01, _up, agent.lookYaw * 0.36);
  addWorldBoneRot(bones.head, _up, agent.lookYaw * 0.64);
  if (Math.abs(headRoll) > 0.002) {
    addWorldBoneRot(bones.neck_01, _fwd, headRoll * 0.45);
    addWorldBoneRot(bones.head, _fwd, headRoll * 0.55);
  }
  if (Math.abs(headPitch) > 0.003) {
    addWorldBoneRot(bones.neck_01, _right, headPitch * 0.35);
    addWorldBoneRot(bones.head, _right, headPitch * 0.65);
  }
}
```

### Example B: Acoustic Startle Micro-Recoil & Rain Shielding (`src/world/npcBehavior.js`)

```js
// Inside applyLivingNpcPosture(agent, dt, nowSec, ctx)
const startledIn = ctx.startled ?? 0;
agent.smoothStartle = (agent.smoothStartle || 0)
  + (startledIn - (agent.smoothStartle || 0)) * (1 - Math.exp(-dt * (startledIn > (agent.smoothStartle || 0) ? 16.0 : 4.2)));
const startle = agent.smoothStartle;

// Quick shoulder flinch & slight upper-torso recoil on car_horn / emergency_brake / thunder
const startleShrug = startle * 0.095;
const startleBack = -startle * 0.065;

if (bones.spine_02) {
  addWorldBoneRot(
    bones.spine_02,
    _right,
    slopeLean * 0.45 + intimateLeanBack * 0.45 + startleBack + coldHunch * 0.075 - breath * 0.014 * idleW
  );
}
if (bones.clavicle_l && bones.clavicle_r) {
  const shrug = coldHunch * 0.08 + startleShrug + breath * 0.012 * idleW;
  const relaxDrop = 0.030 * idleW;
  addWorldBoneRot(bones.clavicle_l, _fwd, -relaxDrop - shrug + talkGest * 0.4);
  addWorldBoneRot(bones.clavicle_r, _fwd, relaxDrop + shrug - talkGest * 0.4);
}
```

### Example C: Terrain-Flush Contact Shadow Opacity & Slope Alignment (`src/world/npcBehavior.js`)

```js
// Extend alignContactShadow (L43-L52) with soft overcast/rain opacity coupling (zero allocations)
export function alignContactShadow(shadowMesh, wx, wz, yaw, sampleH, weatherState = null) {
  if (!shadowMesh) return;
  const hxPos = sampleH(wx + 0.42, wz);
  const hxNeg = sampleH(wx - 0.42, wz);
  const hzPos = sampleH(wx, wz + 0.42);
  const hzNeg = sampleH(wx, wz - 0.42);
  _shadowN.set((hxNeg - hxPos) / 0.84, 1.0, (hzNeg - hzPos) / 0.84).normalize();
  _shadowN.applyAxisAngle(_up, -yaw);
  _shadowQ.setFromUnitVectors(_up, _shadowN);
  shadowMesh.quaternion.copy(_shadowQ).multiply(_shadowBaseQ);
  if (weatherState && shadowMesh.material) {
    const daylight = weatherState.daylight ?? 0.8;
    const wet = weatherState.wetness ?? 0.15;
    shadowMesh.material.opacity = THREE.MathUtils.clamp(0.24 + daylight * 0.18 + wet * 0.06, 0.18, 0.48);
  }
}
```

## 5. Domain Pitfalls & Guardrails

- **Never add posture offsets before `mixer.update(dt)`**: `AnimationMixer` overwrites bone quaternions each step; `applyLivingNpcPosture` must strictly run *after* `agent.mixer.update(dt)` and `agent.root.updateMatrixWorld(true)`.
- **Don't push bent running elbows outward**: Ledger #7 caught that extra elbow pitch layered onto the `Run` clip pushes bent arms awkwardly outward. Keep `armAdduct` and `elbowBend` damped down as `moveW -> 1` (or fade `elbowBend` to `0.0` once `speed > 2.2`).
- **Keep `updateMatrixWorld(true)` gated by `enableDetail`**: `npcs.js` disables `enableHeadTrack` beyond `LOD_FULL_DIST` (`42 m`) so far-field crowds never pay world-matrix traversal costs. Never remove the `if (!enableDetail) return;` guard.
- **Guard missing bones**: Always null-check `bones.pelvis`, `bones.spine_01`, `bones.clavicle_l`, `bones.hand_l`, etc.; `addWorldBoneRot` already early-exits on missing `bone` or `bone.parent`.
- **Zero heap allocations**: Reuse `_up`, `_fwd`, `_right`, `_parentQ`, `_parentInvQ`, `_localAxis`, `_deltaQ`, `_shadowN`, `_shadowQ`. Never instantiate `new THREE.Vector3()` or `new THREE.Quaternion()` inside `applyLivingNpcPosture`.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `<= 1800` meshes, `<= 400` shadow casters, `<= 4.5M` tris, `0` console errors, `0` warnings.
2. **Headless WebGPU Chromium Interactive Probe** (via `window.__galoppWorld`):
   - **Maren Social -> Intimate -> Talking**: Resolve `const p = window.__galoppWorld.npcs.getNpcById('maren').worldPos;`, teleport to `(p.x + 4.5, p.z + 2.5)` facing Maren (capture greeting nod & head turn), advance to `(p.x + 1.0, p.z + 0.6)` (verify intimate torso lean-back with zero nose/camera clipping), then call `window.__galoppWorld.interact()` (verify conversational right-hand phrasing & head nods).
   - **Weather Hunch & Shadow Flushness**: Call `window.__galoppWorld.setWeatherPreset('rain')`, teleport beside Dr. Tarek (`npcs.getNpcById('tarek').worldPos`) on the sloped meadow edge, verify rain shoulder hunch and terrain-flush contact shadow with zero floating gap.
   - **Telemetry Check**: Verify `window.__galoppWorld.getTelemetry().lod.npcs` confirms only nearby actors sit in `full` tier.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "NPC proxemics spring gaze & startle posture" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/npcBehavior.js"
   ```
