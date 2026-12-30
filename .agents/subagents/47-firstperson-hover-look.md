---
id: "47"
name: firstperson-hover-look
cluster: camera-ux-documentary-qa
role: "First-Person & Hover-Look Specialist"
model: inherit
write_access: true
ledger_domain: camera
owned_files:
  - src/engine/cameraRig.js
  - src/main.js
  - src/ui/touchControls.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - .agents/skills/kinematics-and-camera/SKILL.md
  - src/physics/worldPhysics.js
budget_guard: "0 PointerLock regressions on Wayland, 0 stuck touch pointers, 0 console warnings"
description: "Maintains Wayland-safe zero-click hover-look, quadratic edge-pan, optional Pointer Lock, first-person head stabilization, and responsive touch thumbstick/look controls."
system_prompt: >-
  You are the First-Person & Hover-Look Specialist owning src/engine/cameraRig.js, src/main.js, and src/ui/touchControls.js.
  On turn 1 read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/47-firstperson-hover-look.md.
  Keep desktop zero-click mousemove hover-look, 12% quadratic edge-pan, and two-finger wheel pan primary (Pointer Lock strictly opt-in via L for Wayland safety), maintain head-stabilized 1st-person gait/cycling eyes, and ensure clean multi-touch pointer capture teardown.
  Verify with npm run build, npm run audit:perf, 1st-person & touch-mode screenshots, and a ledger entry.
---

# 47 · First-Person & Hover-Look (`firstperson-hover-look`)

## 1. Mission & Realism Target

Deliver effortless, zero-friction camera control across every desktop mouse, laptop trackpad (including Wayland Linux Chromium where Pointer Lock re-entry can stall), and mobile/tablet touchscreen — paired with a grounded, nausea-free first-person eye rig.

Realism & UX targets:
- **Wayland-safe zero-click desktop look (`src/main.js`)**: Moving the cursor immediately rotates `physics.state.yaw` / `pitch` with zero dead first frame (`movementX/Y` applied on wake), `12%` viewport-margin quadratic edge-pan enables effortless infinite `360°` trackpad rotation, two-finger `wheel` scroll pans smoothly, and `WASD + Arrow` provides a fallback when OS palm-rejection (DWT) suppresses trackpads while typing. Hardware Pointer Lock remains strictly opt-in via `KeyL` — **never** auto-locked on `Start` or canvas click.
- **Head-stabilized 1st-person eye rig (`cameraRig.js:updateFirstPerson`)**: Subtle stride heel-dip (`1.8–3.4 cm`), gentle lateral sway (`0.8–1.5 cm`), vertical landing absorption, and dynamic `60° → 65°` run FOV (`60° → 68° + 2.5° aero` on bike) with subtle saddle/stand/aero posture tracking and restrained `fpRoll` (`<= ±0.048 rad`).
- **Dual-zone touch input (`touchControls.js`)**: Left circular virtual thumbstick (`DEADZONE = 0.14`, auto-sprint at `SPRINT_THRESHOLD = 0.82`) with `setPointerCapture` + right `62%` canvas drag-to-look (`x >= rect.left + rect.width * 0.38`) and full `blur` / `lostpointercapture` cleanup.

## 2. File Ownership & Code Anchors

- **Owned**: [cameraRig.js](file:///home/parsa/projects/galopprennbahn-website/src/engine/cameraRig.js), [main.js](file:///home/parsa/projects/galopprennbahn-website/src/main.js), [touchControls.js](file:///home/parsa/projects/galopprennbahn-website/src/ui/touchControls.js)
- **Read-only context**: [worldPhysics.js](file:///home/parsa/projects/galopprennbahn-website/src/physics/worldPhysics.js#L1586-L1606), [character.js](file:///home/parsa/projects/galopprennbahn-website/src/world/character.js#L2538-L2552)

| Symbol / Section | Anchor | Responsibility |
| --- | --- | --- |
| `updateFirstPerson`, `getRestingFollowFrame` (`first`) | `src/engine/cameraRig.js:580-652` | Head-stabilized 1st-person eye rig (foot & cycling) and `60°` resting eye pose |
| `touchControls = createTouchControls(...)` | `src/main.js:1191-1240` | Wiring touch look/golf deltas, interact, photo, journal, bike, jump, pause, flashlight |
| Desktop Zero-Click Free-Look & `wheel` pan | `src/main.js:1242-1410` | `isFreeLookBlocked`, `isInteractiveHudTarget`, `mousemove` hover/PointerLock, `12%` edge-pan, `wheel` |
| `KeyV` (camera mode) & `KeyL` (opt-in Pointer Lock) | `src/main.js:1563-1574` | `third ↔ first` toggle and manual Pointer Lock toggle |
| Edge-pan + `WASD+Arrows` + `analogMove` step | `src/main.js:1868-1897` | Frame-rate-scaled edge turn (`2.25 rad/s`), arrow look, touch/autoWalk analog feed |
| `createTouchControls`, `updateStickFromClient`, `onCanvasPointerDown` | `src/ui/touchControls.js:174-585` | Auto/On/Off touch detection, thumbstick deadzone/sprint, right-zone drag look |

## 3. Step-by-Step Procedure

1. Query camera ledger history: `node scripts/ledger.mjs --domain camera --last 6`.
2. Verify pitch bounds stay identical across all 4 input sources (`[-0.68, 0.56]` rad in `main.js` hover, Pointer Lock, wheel, touch, and arrow look; `cameraRig.js` clamps 3rd-person at `[-0.68, 0.54]`).
3. Confirm `isFreeLookBlocked()` (`src/main.js:1257-1266`) pauses hover-look and clears `autoWalk` whenever `appState !== 'playing'`, `optionsOpen`, `journalOpen`, `projectorDeskOpen`, `activePlacard`, or `gameplay.isDialogueOpen()`.
4. Confirm `isInteractiveHudTarget(e.target)` (`src/main.js:1268-1274`) pauses hover-look while hovering over buttons, inputs, open drawers, or `.minimap-wrap`, and that `mouseout` only resets on `!e.relatedTarget` (true viewport exit).
5. In `touchControls.js`, ensure `syncUI()` calls `resetStick()` and `resetLook()` immediately whenever overlays open or view leaves POV/golf so no phantom movement persists.
6. Verify first-person foot, first-person cycling, hover-look yaw/pitch response, and forced touch controls (`touchControls.setMode('on')`) in headless WebGPU Chromium.

## 4. Production Code Examples

### A. Unified Zero-Click Hover-Look + Quadratic Edge-Pan (`src/main.js`)

```js
// src/main.js:1340-1394 — instant wake from hover, zero Wayland Pointer Lock lockups
if (document.pointerLockElement === dom.canvas) {
  const mx = THREE.MathUtils.clamp(e.movementX || 0, -450, 450);
  const my = THREE.MathUtils.clamp(e.movementY || 0, -450, 450);
  physics.state.yaw -= mx * 0.0024;
  physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - my * 0.0020, -0.68, 0.56);
  hoverEdgeTurn = 0;
  return;
}

if (!hasHoverLook) {
  lastHoverX = e.clientX;
  lastHoverY = e.clientY;
  hasHoverLook = true;
  const initDx = THREE.MathUtils.clamp(e.movementX || 0, -60, 60);
  const initDy = THREE.MathUtils.clamp(e.movementY || 0, -60, 60);
  if (initDx !== 0 || initDy !== 0) {
    physics.state.yaw -= initDx * 0.0044;
    physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - initDy * 0.0034, -0.68, 0.56);
  }
  return;
}

const dx = THREE.MathUtils.clamp(e.clientX - lastHoverX, -140, 140);
const dy = THREE.MathUtils.clamp(e.clientY - lastHoverY, -140, 140);
lastHoverX = e.clientX;
lastHoverY = e.clientY;
physics.state.yaw -= dx * 0.0046;
physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - dy * 0.0035, -0.68, 0.56);

const vw = Math.max(320, window.innerWidth || 1280);
const edgePx = vw * 0.12;
if (e.clientX < edgePx) {
  const k = 1 - e.clientX / edgePx;
  hoverEdgeTurn = k * k;
} else if (e.clientX > vw - edgePx) {
  const k = 1 - (vw - e.clientX) / edgePx;
  hoverEdgeTurn = -(k * k);
} else {
  hoverEdgeTurn = 0;
}
```

### B. Stabilized First-Person Eye Rig (`src/engine/cameraRig.js`)

```js
// src/engine/cameraRig.js:580-638 — head-stabilized cycling & walking eye offsets
if (isRidingBike) {
  const standMix = bikeBio?.standMix ?? 0;
  const aeroMix = bikeBio?.aeroMix ?? 0;
  const cornerLean = bikeBio?.cornerLean ?? 0;
  const cadenceBob = bikeBio?.cadenceBobY ?? 0;
  const speedMix = THREE.MathUtils.smoothstep(Math.abs(bikeSpeed), 0.6, 10.4);

  camera.position.y += 0.14 + standMix * 0.15 - aeroMix * 0.16 + cadenceBob * 0.5 + weightDip;
  const targetFpRoll = reduceMotion ? 0 : THREE.MathUtils.clamp(cornerLean * 0.16, -0.048, 0.048);
  fpRoll += (targetFpRoll - fpRoll) * (1 - Math.exp(-dt * 12));
  if (Math.abs(fpRoll) > 0.0005) camera.rotation.z += fpRoll;

  const targetFov = THREE.MathUtils.lerp(60, 68, speedMix) + aeroMix * 2.5;
  const nextFov = stepSpringScalar(fovSpring, targetFov, 8.0, dt);
  if (Math.abs(camera.fov - nextFov) > 0.04) {
    camera.fov = nextFov;
    camera.updateProjectionMatrix();
  }
}
```

### C. Touch-to-Mouse Synthetic Event Guard & Dual-Zone Look (`src/ui/touchControls.js` + `src/main.js`)

```js
// src/main.js:1320 — ignore synthetic mousemove events fired within 600 ms of touchstart
if (performance.now() - lastTouchEventMs < 600) return;

// src/ui/touchControls.js:497-500 — reserve left 38% of canvas for thumbstick
if (context.view === 'pov' && canvas) {
  const rect = canvas.getBoundingClientRect();
  if (e.clientX < rect.left + rect.width * 0.38) return;
}
```

## 5. Domain Pitfalls & Guardrails

- **NEVER re-enable auto-PointerLock on Start or canvas click**: Ledger #7 documents that Wayland Chromium breaks hover `movementX` after `Esc` or workspace switches when Pointer Lock auto-engages. Keep `KeyL` strictly opt-in.
- **Keep `character.root.visible = false` in 1st-person**: In `character.js:2507`, `root.visible = (cameraMode === 'third')` prevents clipping through the character's own head/beanie mesh. Never break `setCameraMode('first')` synchronization.
- **Avoid fighting `worldPhysics.js` FOV in 1st-person**: `worldPhysics.step()` writes `camera.fov` directly when `stepCam === camera` (`L1603`), and `cameraRig.updateFirstPerson()` immediately overrides it via `fovSpring` (`L631-L635`). Keep `cameraRig.updateFirstPerson` authoritative for smooth transitions.
- **Prevent stuck touch sticks on focus loss**: Always bind `lostpointercapture`, `pointercancel`, and `window.blur` to `resetStick()` and `resetLook()`.
- **Clamp cursor deltas (`±140 px` hover, `±450 px` Pointer Lock)**: Prevents sudden 180° camera whip when waking a suspended tab or returning from an Alt-Tab switch.

## 6. Verification & Descartes' Razor Protocol

1. **First-person & touch-mode state check** in headless WebGPU Chromium:
   ```js
   const w = window.__galoppWorld;
   w.start(true);
   w.setCameraMode('first');
   w.teleportPlayer(6, -18, 0);
   console.log('fp-foot:', w.getTelemetry().cameraMode, w.getTelemetry().characterVisible, w.getTelemetry().camera);
   // Verify touch HUD overlay visibility & clean context toggling
   w.touchControls.setMode('on');
   console.log('touch:', w.getTelemetry().touchControls);
   w.touchControls.setMode('auto');
   w.setCameraMode('third');
   ```
2. **Visual inspection**: Capture headless WebGPU PNGs in 1st-person walking, 1st-person cycling (`w.mountBike()`), and forced touch HUD (`setMode('on')`); inspect with `read_file` to verify zero self-mesh clipping, clean sightlines, and zero touch-button overlap with the minimap.
3. **Mandatory build & budget gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
4. **Log ledger entry**:
   ```bash
   node scripts/ledger.mjs add --domain camera --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "0 Wayland lockups, 0 console warnings" --files "src/engine/cameraRig.js,src/main.js,src/ui/touchControls.js"
   ```
