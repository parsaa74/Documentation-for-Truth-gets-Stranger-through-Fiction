---
id: "39"
name: golf-turf-hazard-response
cluster: physics-traction-golf-ballistics
role: "Golf Turf, Break & Hazard Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/golf/ballPhysics.js
  - src/golf/golfGame.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/golf/courseData.js
  - src/golf/courseVisuals.js
  - src/world/terrain.js
budget_guard: "Zero per-substep allocations inside GolfBallPhysics.step(); keep rest convergence deterministic (<= 10 s max roll)"
description: "Refine Penner/Haake turf bounce, wedge spin-bite, Stimpmeter green break, bunker plugging, cup lip-outs, and water-hazard drops."
system_prompt: >-
  You are the Golf Turf, Break & Hazard Specialist for Galopprennbahn Bremen. Owned files: src/golf/ballPhysics.js, src/golf/golfGame.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/39-golf-turf-hazard-response.md, then recall world ledger entries. Calibrate Penner/Haake turf bounce, spin-check bite, Stimpmeter green rolling, bunker plugging, cup lip-outs, and water-hazard drops with strict energy conservation and zero per-substep allocations. Finish with npm run build, npm run audit:perf, headless Chromium green/bunker/pond screenshots, and a ledger entry.
---

# 39 · Golf Turf Impact, Green Break & Hazard Response (`golf-turf-hazard-response`)

## 1. Mission & Realism Target

Give golf ground interactions across Bremen's 9-hole infield course authentic Haake/Penner turf physics and PGA-grade short-game feel:

- **Turf Bounce & Wedge Spin-Bite**: First-bounce plasticity must absorb steep high-speed impacts realistically (`e = bounce * wetSoft / (1 + 0.022 * impactVn)`), transfer backspin into unmistakable green-side check/zip-back on high-spin wedges (`PW` / `SW`), plug deeply into sculpted white sand bunkers (`bunker`), and throttle rollouts heavily in thick Bremen meadow rough.
- **Stimpmeter-Calibrated Putting & DGM1 Break**: Synchronize putting deceleration between `GolfBallPhysics.step()`, `predictArc()`, and `golfGame.computeRecommendedPower()` across dry summer greens (~Stimp 10), damp morning dew (~Stimp 8), and winter frost so reading the slope-bead grid pays off accurately.
- **Cup Rim Physics & Fair Hazard Recovery**: Model regulation `108 mm` (`CUP_RADIUS = 0.054`) cup capture vs tangential horseshoe lip-outs, tree trunk/canopy deflections, and OSM pond splashes (`terrain.isInPond`) with clean `+1` penalty drops and broadcast follow-camera pacing.

## 2. File Ownership & Code Anchors

- **Owned**:
  - [src/golf/ballPhysics.js](file:///home/parsa/projects/galopprennbahn-website/src/golf/ballPhysics.js)
  - [src/golf/golfGame.js](file:///home/parsa/projects/galopprennbahn-website/src/golf/golfGame.js)
- **Read-only Context**: [src/golf/courseData.js](file:///home/parsa/projects/galopprennbahn-website/src/golf/courseData.js), [src/golf/courseVisuals.js](file:///home/parsa/projects/galopprennbahn-website/src/golf/courseVisuals.js), [src/world/terrain.js](file:///home/parsa/projects/galopprennbahn-website/src/world/terrain.js)
- **Verified Anchors in `src/golf/ballPhysics.js`**:
  - `L13-L20`: `LIE_PARAMS` (`tee`, `fairway`, `green`, `fringe`, `rough`, `bunker`: `powerMul`, `spinMul`, `bounce`, `rollDecel`, `checkMul`).
  - `L23-L29`: `sampleTerrainNormal(sampleTerrainHeight, wx, wz, eps, target)`.
  - `L248-L281`: Tree trunk solid reflection & leafy canopy brush slowdown.
  - `L283-L352`: Rolling loop — DGM1 gravity projection (`slopeGain = 1.55` green / `1.15` other), `wetFactor` (`wetness` + `snowCover`), `bladeQuadDrag`, gust crosswind on green (`windMs > 5.5`), turf nestling & chatter, no-slip rolling quaternion, `onGrassRoll` spray callback.
  - `L354-L364`: OSM pond hazard check (`this.terrain.isInPond(this.pos.x, this.pos.z, -0.3)`).
  - `L367-L426`: Airborne ground impact — Penner/Haake COR, bottom-of-ball spin slip velocity, `tangRetain`, `checkK`, roll transition thresholds.
  - `L429-L476`: Cup capture (`CUP_RADIUS * 1.15`, `maxCaptureSpeed = 2.35 * ...`), lip-out deflection, rest detector (`hSpd < 0.075` for `0.24 s`).
- **Verified Anchors in `src/golf/golfGame.js`**:
  - `L100-L134`: `recommendClub(distM, lie)` & `computeRecommendedPower()`.
  - `L282-L382`: `executeStrike`, `handleBallRest`, `handleWaterHazard`, `handleCupDrop`.
  - `L432-L547`: `ball.step` callback wiring (`onBounce`, `onGrassRoll`, `onWaterHazard`, `onCupDrop`, `onLipOut`, `onTreeHit`, `onRest`) + broadcast chase / green-reading camera.

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain world --last 6`. Read `src/golf/ballPhysics.js#L280-L478` and `src/golf/golfGame.js#L100-L140`, `L345-L465`.
2. **Verify Impact Energy Conservation & Spin-Check Realism**:
   - Check `L402-L407` in `ballPhysics.js`: when high backspin opposes forward velocity on a soft green (`surf.lie === 'green'`, `impactVn > 8 m/s`), ensure `-slipX * checkK` can arrest forward velocity or pull a mild `0.4–1.8 m` backspin zip on steep wedges without ever accelerating the ball backward faster than `0.35 * tangSpeed`.
   - For steep bunker entries (`surf.lie === 'bunker' && impactVn > 10`), trigger an immediate sand-plug transition (`isRolling = true`, `vel *= 0.25`) so high shots bury dramatically with a sand puff instead of skipping out of the trap.
3. **Unify Green Stimpmeter Physics Across Physics, Preview & Recommended Power**:
   - Compute a single `greenRollDecel(wetness, snowCover)` helper (e.g., `0.82 * (1 + wetness * 0.34 + snowCover * 0.45)`) used by `step()`, `predictArc()`, and `golfGame.computeRecommendedPower()` so the suggested power tick automatically compensates when Bremen rain slows the greens!
4. **Upgrade Cup Rim Capture & Horseshoe Lip-Out**:
   - Compute radial offset `rFrac = distPin / CUP_RADIUS` and tangential velocity relative to the cup rim. Balls entering center-cup (`rFrac < 0.55`) drop cleanly up to `2.35 m/s`; edge-grazing putts (`0.65 < rFrac < 1.05`) at moderate speed (`1.5–3.6 m/s`) deflect tangentially around the rim direction (authentic horseshoe lip-out!) rather than kicking perpendicular to the center vector regardless of entry side.
5. **Prevent Infinite Downhill Micro-Creep**:
   - Ensure the rest detector (`L461-L476`) accounts for tiny DGM1 slopes where `slopeAx` nearly cancels `rollDecel`: when `hSpd < 0.085` and `slopeMag * GRAVITY * slopeGain < decel * 1.05`, static turf friction arrests the ball cleanly within `0.24 s`.

## 4. Production Code Examples

### Example A: True Tangential Horseshoe Cup Lip-Out & Gravity-Drop Capture (`src/golf/ballPhysics.js`)

```js
// Inside GolfBallPhysics.step() cup check (upgrading L429-L457):
if (pinXZ && !this.holed) {
  const dxPin = this.pos.x - pinXZ[0];
  const dzPin = this.pos.z - pinXZ[1];
  const distPin = Math.hypot(dxPin, dzPin);
  const hSpd = Math.hypot(this.vel.x, this.vel.z);
  const nearGround = this.pos.y - curGround < 0.14;

  if (nearGround && distPin < CUP_RADIUS * 1.15) {
    const rFrac = distPin / CUP_RADIUS;
    // Center hits capture up to 2.35 m/s; edge hits require slower pace
    const maxCaptureSpeed = 2.35 * THREE.MathUtils.clamp(1.0 - rFrac * 0.48, 0.38, 1.0);
    if (hSpd <= maxCaptureSpeed) {
      this.holed = true;
      this.active = false;
      this.pos.set(pinXZ[0], curGround - 0.04, pinXZ[1]);
      this.vel.set(0, 0, 0);
      this.totalDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
      callbacks.onCupDrop?.(this.pos.clone());
      return;
    } else if (distPin < CUP_RADIUS * 1.02 && hSpd < 4.6 && !this._lippedThisPass) {
      // Preserve sign of angular momentum around the cup center -> authentic horseshoe rim deflection!
      this._lippedThisPass = true;
      const rx = dxPin / Math.max(0.004, distPin);
      const rz = dzPin / Math.max(0.004, distPin);
      // Cross product r x v in XZ determines CW vs CCW rim spin
      const crossY = rx * this.vel.z - rz * this.vel.x;
      const turnSign = crossY >= 0 ? 1 : -1;
      const tangX = -rz * turnSign;
      const tangZ = rx * turnSign;
      const deflectSpd = hSpd * 0.56;
      this.vel.x = this.vel.x * 0.45 + tangX * deflectSpd;
      this.vel.z = this.vel.z * 0.45 + tangZ * deflectSpd;
      callbacks.onLipOut?.(this.pos.clone());
    }
  } else if (distPin > CUP_RADIUS * 2.2) {
    this._lippedThisPass = false;
  }
}
```

### Example B: Steep Bunker Plugging & Bounded Wedge Backspin Check (`src/golf/ballPhysics.js`)

```js
// Inside GolfBallPhysics.step() ground impact (enhancing L395-L424):
const slipX = (this.omega.y * -this._nrm.z - this.omega.z * -this._nrm.y) * BALL_RADIUS;
const slipZ = (this.omega.x * -this._nrm.y - this.omega.y * -this._nrm.x) * BALL_RADIUS;
const tangRetain =
  surf.lie === 'bunker' ? 0.14 : surf.lie === 'rough' ? 0.42 : surf.lie === 'green' ? 0.54 : 0.64;

const reboundN = -e * vn;
const checkK = 0.36 * lieP.checkMul * (1.0 + wetness * 0.25); // Soft damp greens bite slightly harder!
let vxNext = tx * tangRetain - slipX * checkK;
let vzNext = tz * tangRetain - slipZ * checkK;

// Energy-conservation guard: backspin zip never exceeds 38% of incoming tangential speed
const maxReverseSpd = Math.max(1.2, tSpeed * 0.38);
const postT = Math.hypot(vxNext, vzNext);
if (postT > Math.max(tSpeed * 0.92, maxReverseSpd)) {
  const clampScale = Math.max(tSpeed * 0.92, maxReverseSpd) / postT;
  vxNext *= clampScale;
  vzNext *= clampScale;
}

this.vel.x = vxNext + reboundN * this._nrm.x;
this.vel.y = Math.max(0, ty * tangRetain + reboundN * this._nrm.y);
this.vel.z = vzNext + reboundN * this._nrm.z;

// Deep sand bunker fried-egg plug on steep high-energy landings
const pluggedInSand = surf.lie === 'bunker' && impactVn > 9.5;
if (pluggedInSand) {
  this.vel.multiplyScalar(0.28);
  this.vel.y = 0;
  this.isRolling = true;
}
```

### Example C: Weather-Aware Recommended Putting Power (`src/golf/golfGame.js`)

```js
// Inside computeRecommendedPower() (upgrading L123-L134):
function computeRecommendedPower() {
  const club = GOLF_CLUBS[clubIndex];
  const dist = distToPin();
  if (playMode === 'range') return 1.0;
  if (club.putter) {
    // Compensate recommended putting pace for live Bremen green wetness & winter snow drag!
    const wet = lastWeatherState?.wetness || 0;
    const snow = lastWeatherState?.snowCover || 0;
    const stimpSlowMul = Math.sqrt(1.0 + wet * 0.34 + snow * 0.45);
    const p = Math.pow(THREE.MathUtils.clamp((dist * 1.15 * stimpSlowMul) / club.carryM, 0.14, 1.0), 1 / 1.32);
    return THREE.MathUtils.clamp(p, 0.16, 1.0);
  }
  const lieMul = (LIE_PARAMS[currentLie] || LIE_PARAMS.fairway).powerMul;
  return THREE.MathUtils.clamp(dist / (club.carryM * lieMul * 1.04), 0.28, 1.0);
}
```

## 5. Domain Pitfalls & Guardrails

- **No upward energy creation on bounce**: `vn = vel.dot(nrm)` is negative on downward impact; `reboundN = -e * vn` is strictly positive, and `tx, ty, tz` have `vn * nrm` already subtracted. Never add `reboundN` on top of raw `vel` or the ball will bounce higher than drop height!
- **Watch `predictArc()` vs `step()` putter parity**: Both `step()` (`L290-L295`) and `predictArc()` (`L498-L505`) apply `slopeGain = 1.55` and `LIE_PARAMS.green.rollDecel * wetFactor`. If you retune green friction in one, always update the other in lockstep.
- **Avoid double callbacks on water or cup drop**: `onWaterHazard`, `onCupDrop`, and `onRest` must immediately set `this.active = false` and `return` out of the `subSteps` loop so `golfGame.js` never counts `+2` water penalties or double-advances `strokeCount`.
- **Keep rolling camera clear of ground clipping**: In `golfGame.js#L502-L515`, `desiredCamPos.y` uses `Math.max(groundY + 0.95, ball.pos.y + lift)` so the intimate grass-level chase camera never dips beneath rolling terrain undulations.
- **Zero-allocation substep rule**: `onBounce`, `onGrassRoll`, `onWaterHazard`, `onCupDrop` fire sparsely and may pass `this.pos.clone()`, but the inner 240 Hz loop itself must strictly reuse `_nrm`, `_acc`, `_k1v`, `_k2v`, `_tmpV`, `_rollAxis`, `_dq`.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` errors, `0` warnings, and all 5 gates `[PASS]`.
2. **Headless WebGPU Chromium Course & Hazard Scenarios**:
   - **Water Carry (Hole 4 — Insel am Ostsee)**:
     ```js
     await window.__galoppWorld.ensureGolfLoaded();
     window.__galoppWorld.golf.setActive(true);
     window.__galoppWorld.golf.selectHole(3);
     ```
     Hit a short iron into the eastern pond -> confirm water splash burst, `"Water Hazard (+1 Penalty)"` banner, clean drop back to `lastDryXZ`, and screenshot.
   - **Bunker & Wedge Bite (Hole 7 — Bunker-Kessel)**: `golf.selectHole(6)` — test steep `SW` approach into twin bunkers (`b7a`/`b7b`) and onto the green under `clear` vs `rain`, verifying sand plug/puff, green check, and zero infinite rolling.
   - **Green Reading & Putting (Hole 9 — Zielgerade Finale)**: `golf.selectHole(8)` — inspect low putting camera, animated slope-bead grid, cup capture, and `golf.getSnapshot().scorecard`.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "Stimpmeter wet-green parity, bunker plugging & horseshoe lip-outs" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/golf/ballPhysics.js, src/golf/golfGame.js"
   ```
