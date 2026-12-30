---
id: "26"
name: biped-locomotion-gait
cluster: character-equine-cycling-biomechanics
role: "Biped Locomotion & Gait Specialist"
model: pro
write_access: true
ledger_domain: kinematics
owned_files:
  - src/world/character.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/physics/worldPhysics.js
  - src/engine/pbrTextures.js
  - .agents/skills/kinematics-and-camera/SKILL.md
budget_guard: "Zero per-frame allocations inside update(); pooled STEP_PARTICLE_MAX = 36 InstancedMesh; keep Run/Walk mocap elbow swing unclamped"
description: "Tune phase-locked Idle/Walk/Run/Jump blending, stance speed matching, gait spine/pelvis secondary motion, 2nd-order spring gaze, gestures, scarf physics, and footstep puffs."
system_prompt: >-
  You are the Biped Locomotion & Gait Specialist owning locomotion, posture, gaze, gestures, scarf shader dynamics, and footstep FX in src/world/character.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/26-biped-locomotion-gait.md before editing. Lock Walk/Run playback rates to NATURAL_WALK_SPEED (1.523) and NATURAL_RUN_SPEED (3.430) with heel-strike phase sync, decouple standing contrapposto strictly via idleOnlyW so active mocap arms and gestures stay pure, and pre-allocate all math scratch objects. Finish only after npm run build, npm run audit:perf, headless WebGPU visual inspection, and ledger logging pass.
---

# 26 · Biped Locomotion & Gait (`biped-locomotion-gait`)

## 1. Mission & Realism Target

Give the playable visitor (`assets/models/character/visitor.glb`) unmistakable physical weight, zero foot skating, and relaxed North-German documentary presence across idle, walk, jog/sprint, stairs, jumps, and stops:
- **Zero-skate stride blending**: Continuous `wMove` (`0.04..0.62 m/s`) and `wRun` (`1.85..3.55 m/s`) blend `Idle`, `Walk`, and `Run` with playback speed derived from `NATURAL_WALK_SPEED = 1.523 m/s` and `NATURAL_RUN_SPEED = 3.430 m/s`, synchronizing `runAct.time = (walkAct.time / walkDur) * runDur` during transitions.
- **Head-leads-chest-leads-hips biomechanics**: Standing gaze turns head/neck via a critically-damped 2nd-order spring (`lookStiff = 42.0`, `lookDamp = 12.2`) with coupled cervical roll (`-smoothLookYaw * 0.10`); past `|standGazeErr| > 0.90 rad` (`~52°`), hips pivot naturally with a `0.22` Walk-step blend so boots shift instead of sliding like a statue.
- **Layered secondary motion**: Centripetal turn banking (`bankRad`), gait forward lean (`wWalk * 0.055 + wRun * 0.165`), acceleration pitch, terrain/stair slope lean, contralateral pelvis yaw (`pelvisYawGait`) vs thoracic counter-twist (`thoraxCounterYaw`), pelvis hip-drop (`pelvisHipDrop`), damped `landingSpring` & `stopSettle` arm/torso follow-through, and cubic-eased `0.84x` `CheckWatch` / `LookAround` idle gestures.
- **Grounded atmosphere & cloth**: Dual boot-tracked contact AO shadows (`leftBootShadow`, `rightBootShadow`), pooled surface-aware footstep dust/dew/snow wisps (`STEP_PARTICLE_MAX = 36`), and TSL vertex-animated Werder Bremen knitted scarf (`uScarfSpeed`, `uScarfStride`, `uScarfSwing`, `uScarfWind`).

## 2. File Ownership & Code Anchors

- `src/world/character.js:36-38` — Ground-truth constants: `FOOT_OFFSET = 0.90`, `NATURAL_WALK_SPEED = 1.523`, `NATURAL_RUN_SPEED = 3.430`.
- `src/world/character.js:110-192` — Slope-conforming `contactShadow`, dual `leftBootShadow`/`rightBootShadow`, pooled `stepParticlesInst` (`STEP_PARTICLE_MAX = 36`), and scarf/wetness TSL uniforms (`uCharWetness`, `uScarfWind`, `uScarfSpeed`, `uScarfStride`, `uScarfSwing`).
- `src/world/character.js:555-596` — Physics-coupled TSL knitted scarf `positionNode` (bind-pose `hang = smoothstep(1.43, 1.08, positionGeometry.y)`, stride sway/bounce, backward drag, and centrifugal turn swing).
- `src/world/character.js:730-756` — `triggerGesture(preferredName)` (`CheckWatch` / `LookAround` at `0.84x` unhurried tempo).
- `src/world/character.js:913-972` — `spawnStepPuff(pos, surfaceType, speedRatio, wetness)` and `updateStepParticles(delta, camera)`.
- `src/world/character.js:1645-1859` — Heading & standing turn-in-place pivot, slope sampling, `contactShadow` tilt, `wMove`/`wRun` weights, `landingSpring` & `stopSettle` springs, idle gesture choreographer, and phase-locked Walk/Run rate sync.
- `src/world/character.js:2174-2465` — Heel-strike dust triggers, spine banking & contralateral stride counter-twist, dual boot shadows, landing/stop arm follow-through, decoupled `idleOnlyW` contrapposto posture, active locomotion finger relaxation, and 2nd-order spring gaze + ambient curiosity drift.

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain kinematics --last 6` (note Ledger `#7`: decoupled standing posture & why extra elbow pitch on `Run` breaks silhouette).
2. **Preserve clip evaluation order**:
   - Always call `resetPelvisOffsetBeforeMixer()` before `mixer.update(delta)`, then `root.updateMatrixWorld(true)`, then layer additive world/local bone rotations, then run Leg IK (Subagent 27) and Flashlight override.
3. **Keep standing posture strictly gated by `idleOnlyW`**:
   - Compute `idleOnlyW = wIdle * groundScale * (1.0 - idleGestureW)`. Apply hip-width leg adduction, soft left-knee contrapposto, clavicle drop, adducted arms, and inward palms ONLY inside `idleOnlyW > 0.02` so active `Walk`, `Run`, `CheckWatch`, and `LookAround` retain pure optical-mocap trajectories.
4. **Tune speed-to-cadence lock**:
   - Compute `blendedNaturalSpeed = lerp(NATURAL_WALK_SPEED, NATURAL_RUN_SPEED, wRun)` and apply `1.18x` stair cadence boost on flights (`physicsStep.onStairFlight`). Clamp `speedRatio` to `[0.66, 1.28]` to prevent cartoon wind-up or slow-motion gliding.
5. **Feed physical impulses cleanly to `cameraRig`**:
   - Trigger `cameraRig?.addWeightImpulse(...)` on landing (`landingImpact > 0`) and keep `stridePhase`, `walkMix`, `runMix`, `landingSpring`, and `smoothTurnVel` accurate in `cameraRig.updateThirdPerson` / `updateFirstPerson`.

## 4. Production Code Examples

### A. Phase-Locked Walk/Run Stride Rate Sync (`src/world/character.js`)

```js
// Inside update() -> on-foot branch (before mixer.update)
if (walkAct && runAct) {
  const walkDur = walkAct.getClip().duration || 0.967;
  const runDur = runAct.getClip().duration || 0.700;
  const blendedNaturalSpeed = THREE.MathUtils.lerp(NATURAL_WALK_SPEED, NATURAL_RUN_SPEED, wRun);
  const effectiveSpeed = physicsStep.onStairFlight ? smoothSpeed * 1.18 : smoothSpeed;
  const rawRatio = effectiveSpeed / Math.max(0.35, blendedNaturalSpeed);
  const speedRatio =
    wMove < 0.05 && pivotStepW > 0.01
      ? 0.72
      : THREE.MathUtils.clamp(rawRatio, 0.66, 1.28);
  walkAct.setEffectiveTimeScale(speedRatio);
  runAct.setEffectiveTimeScale(speedRatio * (runDur / walkDur));
  if (wWalk > 0.02 && wRun > 0.02) {
    runAct.time = (walkAct.time / walkDur) * runDur; // Heel-strike phase lock!
  }
  stridePhase = ((wRun > 0.5 ? runAct.time / runDur : walkAct.time / walkDur) % 1.0) * Math.PI * 2.0;
}
```

### B. Critically-Damped 2nd-Order Spring Gaze with Horizon Counter-Pitch (`src/world/character.js`)

```js
const relLookYaw = shortestAngleDiff(facingYaw, camAimYawNow);
const frontGate = 1.0 - THREE.MathUtils.smoothstep(Math.abs(relLookYaw), 1.45, 2.35);
const turnLeadYaw = THREE.MathUtils.clamp(smoothTurnVel * 0.14 * wMove, -0.32, 0.32);
const gestureYield = 1.0 - idleGestureW * 0.85;

const horizonCounterPitch = (wWalk * 0.045 + wRun * 0.14) * groundScale;
const desiredLookYaw = THREE.MathUtils.clamp(relLookYaw * frontGate + turnLeadYaw, -0.92, 0.92) * gestureYield + ambientYaw;
const desiredLookPitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.44, 0.42) * frontGate * gestureYield + horizonCounterPitch + ambientPitch;

const lookStiff = 42.0, lookDamp = 12.2;
lookYawVel += ((desiredLookYaw - smoothLookYaw) * lookStiff - lookYawVel * lookDamp) * delta;
smoothLookYaw = THREE.MathUtils.clamp(smoothLookYaw + lookYawVel * delta, -1.05, 1.05);
lookPitchVel += ((desiredLookPitch - smoothLookPitch) * lookStiff - lookPitchVel * lookDamp) * delta;
smoothLookPitch = THREE.MathUtils.clamp(smoothLookPitch + lookPitchVel * delta, -0.52, 0.56);

addWorldBoneRotation(bones.spine_02, tmpWorldUp, smoothLookYaw * 0.10);
addWorldBoneRotation(bones.spine_03, tmpWorldUp, smoothLookYaw * 0.18);
addWorldBoneRotation(bones.neck_01, tmpWorldUp, smoothLookYaw * 0.30);
addWorldBoneRotation(bones.head, tmpWorldUp, smoothLookYaw * 0.42);
addWorldBoneRotation(bones.head, tmpCharFwd, -smoothLookYaw * 0.10); // Cervical roll
```

### C. Physics-Coupled TSL Werder Bremen Knitted Scarf Vertex Shader (`src/world/character.js`)

```js
scarfMat.positionNode = Fn(() => {
  const pos = positionLocal.toVar();
  const hang = smoothstep(1.43, 1.08, positionGeometry.y); // Bind-pose neck -> fringe mask
  const hangSq = hang.mul(hang);
  const isBackTail = smoothstep(0.02, -0.08, positionGeometry.z);
  const speedNorm = clamp(uScarfSpeed.div(4.6), 0.0, 1.0);
  const walkNorm = clamp(uScarfSpeed.div(1.6), 0.0, 1.0);
  const flutterFreq = float(4.6).add(uScarfSpeed.mul(1.75));
  const waveA = sin(time.mul(flutterFreq).sub(positionGeometry.y.mul(15.0)));
  const waveB = cos(time.mul(flutterFreq.mul(1.38)).add(positionGeometry.x.mul(16.0)));
  const strideSway = sin(uScarfStride).mul(0.026).mul(walkNorm);
  const strideBounce = cos(uScarfStride.mul(2.0)).mul(0.018).mul(walkNorm);
  const dragBack = walkNorm.mul(0.032).add(speedNorm.mul(0.082));
  const windAmt = clamp(uScarfWind.x, 0.15, 1.6);
  pos.x.addAssign(waveA.mul(float(0.014).add(windAmt.mul(0.026))).add(waveB.mul(0.008)).add(strideSway).add(uScarfSwing.mul(0.075)).mul(hangSq));
  pos.y.addAssign(strideBounce.mul(hang).add(dragBack.mul(0.36).mul(hangSq)));
  pos.z.subAssign(dragBack.mul(isBackTail.mul(1.35).add(0.42)).add(waveB.mul(0.014).mul(windAmt)).mul(hangSq));
  return pos;
})();
```

### Gait Spring & Blend Calibration Table

| Subsystem | Key Parameters (`src/world/character.js`) | Biomechanical Role |
| --- | --- | --- |
| Clip Blend Ranges | `wMove: 0.04..0.62 m/s`, `wRun: 1.85..3.55 m/s` | Eliminates slow-mo puppet glide & abrupt run snap |
| Natural Stance Velocities | `NATURAL_WALK_SPEED = 1.523`, `NATURAL_RUN_SPEED = 3.430` | 1:1 speed-locked cadence (`clamp(0.66, 1.28)`) |
| 2nd-Order Head Gaze | `lookStiff = 42.0`, `lookDamp = 12.2`, `roll = -0.10 * yaw` | Organic eye-neck-chest inertia without turret lock |
| Standing Pivot Trigger | Start `|standGazeErr| > 0.90 rad`, stop `< 0.10 rad` | Hips turn smoothly with `0.22` Walk-step weight |
| Landing / Stop Springs | Land `(stiff 54, damp 13.5)`; Stop `(stiff 28, damp 9.5)` | Weighted crouch absorb & open-hand counterbalance |
| Idle Gestures | `CheckWatch` / `LookAround`, `0.84x` speed, delay `16.5–27 s` | Cubic fade-in/out; auto-cancels on motion or torch |

## 5. Domain Pitfalls & Guardrails

- **Never add extra elbow flexion onto `Run`**: Adding world-space `lowerarm` pitch during `Run` stacks onto already-bent mocap elbows and forces elbows awkwardly outward (Ledger `#7`). Only curl fingers softly (`moveFingerCurl = wWalk * 0.22 + wRun * 0.44`) during active locomotion.
- **Respect `tmpAxis` vs `tmpCharRight` sign**: `tmpCharRight = (-cos(yaw), 0, sin(yaw))` points to the character's right (`-X` local); `tmpAxis = -tmpCharRight` points left (`+X` local), so positive rotation around `tmpAxis` pitches the torso forward and positive rotation around `tmpCharRight` tilts the head/upper arm backward/upward.
- **Keep `isTitleScreen` clean**: When `isTitleScreen === true`, hide `root`, `leftBootShadow`, and `rightBootShadow`, reset pelvis delta, and hold `Idle` at weight `1` so the *Running Thunder* sleeping-horse tableau stays unobstructed.
- **No per-frame `new THREE.Vector3()`**: Reuse module scratch vectors (`tmpCharFwd`, `tmpCharRight`, `tmpAxis`, `tmpShadowWorldN`, `stepParticleDummy`).

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf gates**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Verify `characterLoaded === true`, `0` errors, `0` warnings, and steady FPS.
2. **Targeted WebGPU visual & telemetry checks** via `window.__galoppWorld`:
   - **Idle contrapposto & gestures**: `window.__galoppWorld.setCameraMode('third')`, `window.__galoppWorld.teleportPlayer(10, -16, 0.4)`, then test `window.__galoppWorld.triggerGesture('CheckWatch')` and `triggerGesture('LookAround')` — verify natural hip-width stance, inward palms, relaxed elbows, and smooth cubic gesture fade-in/out.
   - **Walk / Sprint / Stop-settle**: Hold `KeyW` (walk) and `KeyW + ShiftLeft` (run) in headless Playwright/CDP, capture mid-stride and stop frames — confirm zero foot skating, clean forward lean, contralateral shoulder twist, trailing Werder scarf, and dust/snow puffs on `sand` or `snowfall`.
   - **Standing turn-in-place**: Orbit yaw `> 60°` while standing — verify head leads first, then hips smoothly pivot with subtle Walk-step weight.
3. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain kinematics --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/character.js"
   ```
