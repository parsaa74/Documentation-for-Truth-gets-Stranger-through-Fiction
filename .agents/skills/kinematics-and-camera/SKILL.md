---
name: kinematics-and-camera
description: >-
  Biomechanical character animation, competitive cycling IK, and cinematic Steadicam
  camera choreography for Galopprennbahn Bremen. Use when editing character.js,
  cyclingBiomechanics.js, bicycle.js, cameraRig.js, or worldPhysics.js movement.
---

# Kinematics, Biomechanics & Cinema Camera Rig

Keep physical motion grounded in real biomechanics and frame it with firm, critically-damped cinema optics.

## Architecture Map (Single Sources of Truth)

- **Cycling kinematics**: `src/world/cyclingBiomechanics.js` (calibrated to `bike_ebike.glb` `BIKE_GEOMETRY`: 170 mm crank circle, 58–108 RPM cadence, ankling ROM, *Wiegetritt* out-of-saddle sway, pro cornering outside-foot-down + inside-knee flare, aero tuck, braking transfer).
- **Character rig & IK**: `src/world/character.js` (phase-locked mocap clips, exact 3D analytical Two-Bone Arm & Leg IK, stair-tread ground snapping, fence vaulting).
- **Camera choreography**: `src/engine/cameraRig.js` (quadratic-Bezier crane transitions with simultaneous FOV glide, critically-damped Steadicam follow springs, directional rule-of-thirds lead, subtle horizon roll `<= ±3.2°`, tower interior ray-AABB wall/ceiling clipping, physical weight impulses, stabilized 1st-person eye rig).

## Steps

1. **Recall kinematic invariants.**
   Run `node scripts/ledger.mjs --domain kinematics --last 5` and `node scripts/ledger.mjs --domain camera --last 5`.
2. **Preserve execution order (zero 1-frame lag).**
   Always update vehicle/bike world matrices (`bicycle.update`) **before** character IK (`character.update`) so world-space handlebar and pedal targets stay glued to the bike mesh.
3. **Enforce physical & optical guards.**
   - Use critically-damped implicit springs (`stepSpringVec3` / `stepSpringScalar`) — unconditionally stable for any `delta`.
   - Respect `reduceMotion` (`prefers-reduced-motion`) on every camera roll, impulse, and bob.
   - Verify indoor transitions against `constrainToTowerInterior` so concrete tower walls never occlude 3rd-person framing.
4. **Multi-state Chromium verification.**
   Capture live WebGPU screenshots + `window.__galoppWorld.getTelemetry()` across all affected states (e.g., standstill, cruise, out-of-saddle sprint, cornering, tower interior, NPC dialogue) and visually inspect every PNG via `read_file`.
5. **Log tuning trade-offs.**
   Record calibrated constants and visual findings in `docs/DEV_LEDGER.jsonl`.

## Completion Criteria

All motion/camera states match telemetry targets, show zero clipping/detachment in inspected Chromium PNGs, pass `npm run build` and `npm run audit:perf`, and are recorded in `docs/DEV_LEDGER.jsonl`.
