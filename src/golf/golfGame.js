import * as THREE from 'three/webgpu';
import {
  DRIVING_RANGE,
  GOLF_CLUBS,
  GOLF_HOLES,
  TOTAL_PAR,
  classifyGolfSurface,
  holeDistanceMeters,
  holePinXZ,
} from './courseData.js';
import {
  GolfBallPhysics,
  LIE_PARAMS,
  computeBladeQuadDrag,
  computeGreenRollDecel,
} from './ballPhysics.js';
import { createGolfCourseVisuals } from './courseVisuals.js';

function scoreTerm(strokes, par) {
  if (strokes === 1) return 'Hole-in-One!';
  const diff = strokes - par;
  if (diff <= -3) return 'Albatross';
  if (diff === -2) return 'Eagle';
  if (diff === -1) return 'Birdie';
  if (diff === 0) return 'Par';
  if (diff === 1) return 'Bogey';
  if (diff === 2) return 'Double Bogey';
  return `+${diff}`;
}

export function formatScoreToPar(diff) {
  if (diff === 0) return 'E';
  return diff > 0 ? `+${diff}` : `${diff}`;
}

export function createGolfGame(scene, terrainSystem, natureSystem, soundscape, options = {}) {
  const visuals = createGolfCourseVisuals(scene, terrainSystem, options);
  const ball = new GolfBallPhysics(terrainSystem, natureSystem);

  let active = false;
  let playMode = 'course'; // 'course' | 'range'
  let holeIndex = 0;
  let strokeCount = 1;
  let clubIndex = 0;
  let aimYaw = 0; // radians: cos(aimYaw) = +X, sin(aimYaw) = +Z
  let shotShape = 0; // -1 draw .. 0 straight .. +1 fade
  let loftBias = 0; // -1 low .. 0 std .. +1 high
  let targetPower = 1.0;

  // Swing state machine: 'idle' | 'power' | 'accuracy' | 'swingAnim' | 'flight' | 'holeOut'
  let phase = 'idle';
  let swingCursor = 0; // 0..1.05 during power, 1.05..-0.25 during accuracy
  let lockedPower = 1.0;
  let lockedAccuracy = 0; // -1..+1 (0 = dead center pure strike)
  let swingAnimT = 0;
  let clubAngleRad = 0;
  let fastForward = false;
  let scoutMode = false;

  // Last safe lie (for water-hazard penalty drop)
  let lastDryXZ = [GOLF_HOLES[0].tee[0], GOLF_HOLES[0].tee[1]];
  let currentLie = 'tee';
  let bannerText = '';
  let bannerSub = '';
  let bannerTimer = 0;

  // 9-Hole Round Scorecard (null = unplayed)
  const scorecard = GOLF_HOLES.map((h) => ({ hole: h.number, par: h.par, name: h.name, strokes: null }));

  // Camera smoothing state
  const camPosSmooth = new THREE.Vector3();
  const camLookSmooth = new THREE.Vector3();
  const desiredCamPos = new THREE.Vector3();
  const desiredCamLook = new THREE.Vector3();
  let camInitialized = false;

  // Cached predictive aim arc
  let cachedAimArc = null;
  let aimDirty = true;
  let lastWeatherState = null;
  let lastGreenDecelKey = -1;

  const listeners = new Set();
  function emitState() {
    const snap = getSnapshot();
    listeners.forEach((fn) => fn(snap));
  }

  function currentHole() {
    return GOLF_HOLES[holeIndex];
  }

  function currentPinXZ() {
    if (playMode === 'range') return DRIVING_RANGE.aimTarget;
    return holePinXZ(currentHole());
  }

  function distToPin() {
    const pin = currentPinXZ();
    return Math.hypot(ball.pos.x - pin[0], ball.pos.z - pin[1]);
  }

  function recommendClub(distM, lie) {
    if (playMode === 'range') return 0; // Driver on range by default
    if (lie === 'green' || (lie === 'fringe' && distM < 18)) {
      return GOLF_CLUBS.findIndex((c) => c.putter);
    }
    if (lie === 'bunker' && distM < 80) {
      return GOLF_CLUBS.findIndex((c) => c.id === 'SW');
    }
    // Account for rough power penalty when recommending club
    const lieMul = (LIE_PARAMS[lie] || LIE_PARAMS.fairway).powerMul;
    const effectiveNeeded = distM / Math.max(0.65, lieMul);
    // Avoid Driver off the deck (fairway/rough)
    const startIdx = lie === 'tee' ? 0 : 1;
    let bestIdx = GOLF_CLUBS.length - 2; // SW fallback
    for (let i = GOLF_CLUBS.length - 2; i >= startIdx; i--) {
      if (GOLF_CLUBS[i].carryM >= effectiveNeeded * 0.94) {
        bestIdx = i;
        break;
      }
      bestIdx = i;
    }
    return bestIdx;
  }

  function computeRecommendedPower() {
    const club = GOLF_CLUBS[clubIndex];
    const dist = distToPin();
    if (playMode === 'range') return 1.0;
    if (club.putter) {
      // Exact kinematic inverse of Stimpmeter green decel = a + b*v^2 under live Bremen rain/snow/frost!
      // Aims ~0.45 m past hole so the ball reaches the cup at authentic ~0.85 m/s dying-weight capture pace.
      const greenDecel = computeGreenRollDecel(lastWeatherState, 'green');
      const weatherMul = greenDecel / LIE_PARAMS.green.rollDecel;
      const quadDrag = computeBladeQuadDrag('green') * weatherMul;
      const targetDist = Math.max(0.4, dist + 0.45);
      const neededSpeed = Math.sqrt((greenDecel / quadDrag) * (Math.exp(2 * quadDrag * targetDist) - 1));
      const launchCos = Math.cos(THREE.MathUtils.degToRad(club.loftDeg));
      const p = Math.pow(THREE.MathUtils.clamp(neededSpeed / (club.launchSpeed * launchCos), 0.05, 1.0), 1 / 1.32);
      return THREE.MathUtils.clamp(p, 0.14, 1.0);
    }
    const lieMul = (LIE_PARAMS[currentLie] || LIE_PARAMS.fairway).powerMul;
    return THREE.MathUtils.clamp(dist / (club.carryM * lieMul * 1.04), 0.28, 1.0);
  }

  function aimAtCurrentTarget() {
    const hole = currentHole();
    let tgt = currentPinXZ();
    if (playMode === 'course' && strokeCount === 1 && hole.fairway?.length && hole.par >= 4) {
      // On Par 4/5 tees, aim cleanly down the first fairway landing corridor!
      tgt = hole.fairway[0];
    }
    aimYaw = Math.atan2(tgt[1] - ball.pos.z, tgt[0] - ball.pos.x);
    aimDirty = true;
  }

  function setupBallAt(wx, wz, isTee = false) {
    ball.placeAt(wx, wz, isTee ? 0.052 : 0.022);
    lastDryXZ = [wx, wz];
    const surf = classifyGolfSurface(wx, wz, playMode === 'course' ? currentHole() : null);
    currentLie = isTee ? 'tee' : surf.lie;
    aimAtCurrentTarget();
    clubIndex = recommendClub(distToPin(), currentLie);
    targetPower = computeRecommendedPower();
    phase = 'idle';
    swingCursor = 0;
    clubAngleRad = 0;
    fastForward = false;
    scoutMode = false;
    aimDirty = true;
    emitState();
  }

  function startHole(idx = 0) {
    playMode = 'course';
    holeIndex = THREE.MathUtils.clamp(idx, 0, GOLF_HOLES.length - 1);
    strokeCount = 1;
    const h = currentHole();
    camInitialized = false;
    showBanner(`Hole ${h.number} — ${h.name}`, `Par ${h.par} · ${holeDistanceMeters(h)} m`, 3.2);
    setupBallAt(h.tee[0], h.tee[1], true);
  }

  function startDrivingRange() {
    playMode = 'range';
    strokeCount = 1;
    camInitialized = false;
    showBanner('Covered Driving Range', 'Aim east at the 50 / 100 / 150 / 200 m flags · Live Bremen wind active', 3.4);
    setupBallAt(DRIVING_RANGE.teePosition[0], DRIVING_RANGE.teePosition[1], true);
  }

  function resetRound() {
    scorecard.forEach((s) => (s.strokes = null));
    startHole(0);
  }

  function showBanner(title, subtitle = '', duration = 2.6) {
    bannerText = title;
    bannerSub = subtitle;
    bannerTimer = duration;
    emitState();
  }

  function setActive(isOn) {
    active = Boolean(isOn);
    if (active) {
      if (!camInitialized) {
        if (playMode === 'range') startDrivingRange();
        else startHole(holeIndex);
      }
      aimDirty = true;
      emitState();
    } else {
      visuals.updateVisuals({ delta: 0, nowSec: 0, isGolfMode: false });
    }
  }

  function selectClub(deltaOrIndex, absolute = false) {
    if (phase !== 'idle') return;
    clubIndex = absolute
      ? THREE.MathUtils.clamp(deltaOrIndex, 0, GOLF_CLUBS.length - 1)
      : (clubIndex + deltaOrIndex + GOLF_CLUBS.length) % GOLF_CLUBS.length;
    targetPower = computeRecommendedPower();
    aimDirty = true;
    emitState();
  }

  function adjustAim(deltaRad) {
    if (phase !== 'idle') return;
    aimYaw += deltaRad;
    aimDirty = true;
  }

  function setShotShape(val) {
    if (phase !== 'idle') return;
    shotShape = THREE.MathUtils.clamp(val, -1, 1);
    aimDirty = true;
    emitState();
  }

  function setLoftBias(val) {
    if (phase !== 'idle') return;
    loftBias = THREE.MathUtils.clamp(val, -1, 1);
    aimDirty = true;
    emitState();
  }

  function toggleScout() {
    if (phase === 'idle') {
      scoutMode = !scoutMode;
      emitState();
    }
  }

  // Primary 3-Click Precision Swing Action (triggered by Space OR Swing button!)
  function triggerSwingAction() {
    if (!active) return;
    if (phase === 'holeOut') {
      if (holeIndex < GOLF_HOLES.length - 1) startHole(holeIndex + 1);
      else resetRound();
      return;
    }
    if (phase === 'flight') {
      fastForward = !fastForward;
      return;
    }
    if (phase === 'idle') {
      scoutMode = false;
      phase = 'power';
      swingCursor = 0.04;
      emitState();
      return;
    }
    if (phase === 'power') {
      lockedPower = THREE.MathUtils.clamp(swingCursor, 0.12, 1.05);
      phase = 'accuracy';
      emitState();
      return;
    }
    if (phase === 'accuracy') {
      // Sweet spot is at cursor = 0.0! Positive = early/hook, negative = late/slice
      lockedAccuracy = THREE.MathUtils.clamp(swingCursor * 3.8, -1.0, 1.0);
      executeStrike();
    }
  }

  function executeStrike() {
    phase = 'swingAnim';
    swingAnimT = 0;
    const club = GOLF_CLUBS[clubIndex];
    const dirX = Math.cos(aimYaw);
    const dirZ = Math.sin(aimYaw);

    soundscape?.playGolfStrike?.(club, currentLie, lockedPower);
    if (!club.putter) {
      visuals.spawnBurst(ball.pos, currentLie === 'bunker' ? 'bunker' : 'turf', currentLie === 'bunker' ? 28 : 16);
    }

    const absAcc = Math.abs(lockedAccuracy);
    const qualityLabel =
      absAcc < 0.08 ? 'Pure Strike!' : absAcc < 0.24 ? 'Solid Contact' : lockedAccuracy < 0 ? 'Slight Pull / Draw' : 'Slight Push / Fade';
    showBanner(qualityLabel, `${club.name} · ${Math.round(lockedPower * 100)}% power`, 1.4);

    ball.launch({
      club,
      aimDirX: dirX,
      aimDirZ: dirZ,
      power: lockedPower,
      accuracyOffset: lockedAccuracy,
      shotShape,
      loftBias,
      lie: currentLie,
    });
    emitState();
  }

  function handleBallRest() {
    if (playMode === 'range') {
      showBanner(
        `Carry ${Math.round(ball.carryDist)} m · Total ${Math.round(ball.totalDist)} m`,
        `Apex ${ball.apexHeight.toFixed(1)} m · ${Math.round(ball.launchSpeedMs * 3.6)} km/h · ${ball.launchSpinRpm} rpm`,
        3.5
      );
      strokeCount++;
      // Instantly drop a fresh ball on the range hitting mat after brief pause!
      setTimeout(() => {
        if (active && playMode === 'range' && phase === 'idle') {
          ball.placeAt(DRIVING_RANGE.teePosition[0], DRIVING_RANGE.teePosition[1], 0.052);
          aimDirty = true;
          emitState();
        }
      }, 1500);
      phase = 'idle';
      emitState();
      return;
    }

    // Course play: prepare next stroke from exact resting spot!
    strokeCount++;
    lastDryXZ = [ball.pos.x, ball.pos.z];
    const surf = classifyGolfSurface(ball.pos.x, ball.pos.z, currentHole());
    currentLie = surf.lie;
    aimAtCurrentTarget();
    clubIndex = recommendClub(distToPin(), currentLie);
    targetPower = computeRecommendedPower();
    phase = 'idle';
    swingCursor = 0;
    clubAngleRad = 0;
    fastForward = false;
    aimDirty = true;
    emitState();
  }

  function handleWaterHazard(pos) {
    visuals.spawnBurst(pos, 'water', 34);
    soundscape?.playGolfWaterSplash?.();
    if (playMode === 'range') {
      showBanner('Splash!', 'Re-teeing fresh range ball', 2.0);
      phase = 'idle';
      ball.placeAt(DRIVING_RANGE.teePosition[0], DRIVING_RANGE.teePosition[1], 0.052);
      aimDirty = true;
      emitState();
      return;
    }
    strokeCount += 2; // stroke + 1 penalty stroke
    showBanner('Water Hazard (+1 Penalty)', 'Dropping back to last dry lie', 2.8);
    const surf = classifyGolfSurface(lastDryXZ[0], lastDryXZ[1], currentHole());
    currentLie = surf.lie;
    ball.placeAt(lastDryXZ[0], lastDryXZ[1], currentLie === 'tee' ? 0.052 : 0.022);
    aimAtCurrentTarget();
    clubIndex = recommendClub(distToPin(), currentLie);
    targetPower = computeRecommendedPower();
    phase = 'idle';
    swingCursor = 0;
    clubAngleRad = 0;
    fastForward = false;
    scoutMode = false;
    aimDirty = true;
    emitState();
  }

  function handleCupDrop() {
    soundscape?.playGolfCupDrop?.();
    const h = currentHole();
    scorecard[holeIndex].strokes = strokeCount;
    const term = scoreTerm(strokeCount, h.par);
    phase = 'holeOut';
    showBanner(term, `Hole ${h.number} completed in ${strokeCount} (Par ${h.par})`, 6.0);
    emitState();
  }

  function update(delta, nowSec, weatherState, camera, movementKeys) {
    lastWeatherState = weatherState;
    visuals.updateFromWeather(weatherState);

    if (!active) {
      visuals.updateVisuals({ delta, nowSec, isGolfMode: false });
      return;
    }

    // Refresh Stimpmeter-calibrated putt pace & aim preview whenever live Bremen green moisture/frost changes
    const greenDecelKey = Math.round(computeGreenRollDecel(weatherState, 'green') * 1000);
    if (greenDecelKey !== lastGreenDecelKey) {
      lastGreenDecelKey = greenDecelKey;
      if (phase === 'idle') {
        targetPower = computeRecommendedPower();
        aimDirty = true;
      }
    }

    if (bannerTimer > 0) {
      bannerTimer = Math.max(0, bannerTimer - delta);
      if (bannerTimer === 0) emitState();
    }

    // Smooth keyboard aiming & loft/shape control while at address
    if (phase === 'idle' && movementKeys) {
      const aimSpeed = (GOLF_CLUBS[clubIndex].putter ? 0.34 : 0.62) * delta;
      if (movementKeys.has('KeyA') || movementKeys.has('ArrowLeft')) adjustAim(-aimSpeed);
      if (movementKeys.has('KeyD') || movementKeys.has('ArrowRight')) adjustAim(aimSpeed);
    }

    // Advance 3-Click Precision Swing Meter (tuned tactile tempo for real skill timing!)
    if (phase === 'power') {
      const rate = GOLF_CLUBS[clubIndex].putter ? 0.78 : 0.96;
      swingCursor += delta * rate;
      clubAngleRad = Math.min(1.65, swingCursor * (GOLF_CLUBS[clubIndex].putter ? 0.68 : 1.55));
      if (swingCursor >= 1.05) {
        lockedPower = 1.05;
        phase = 'accuracy';
      }
    } else if (phase === 'accuracy') {
      const rate = GOLF_CLUBS[clubIndex].putter ? 0.88 : 1.08;
      swingCursor -= delta * rate;
      clubAngleRad = Math.max(-0.2, swingCursor * (GOLF_CLUBS[clubIndex].putter ? 0.65 : 1.45));
      if (swingCursor <= -0.26) {
        lockedAccuracy = -0.95;
        executeStrike();
      }
    } else if (phase === 'swingAnim') {
      swingAnimT += delta * 6.8;
      clubAngleRad = THREE.MathUtils.lerp(0.6, -1.65, Math.min(1, swingAnimT));
      if (swingAnimT >= 1.0) {
        phase = 'flight';
      }
    }

    // Step aerodynamic golf ball physics!
    if (phase === 'swingAnim' || phase === 'flight') {
      const simDelta = delta * (fastForward ? 2.4 : 1.0);
      ball.step(simDelta, weatherState, playMode === 'course' ? currentHole() : null, playMode === 'course' ? currentPinXZ() : null, {
        onBounce: (p, lie, spd, plugged) => {
          soundscape?.playGolfBounce?.(lie, spd);
          if (lie === 'bunker' && plugged) {
            visuals.spawnBurst(p, 'bunker', 28);
            showBanner('Plugged in Sand!', 'Buried fried-egg bunker lie', 1.8);
          } else if (lie === 'bunker' && spd > 1.8) {
            visuals.spawnBurst(p, 'bunker', 18);
          } else if (spd > 3.2) {
            visuals.spawnBurst(p, 'turf', 10);
          }
        },
        onGrassRoll: (p, v, lie) => {
          visuals.spawnRollSpray(p, v, lie, weatherState.wetness || 0);
        },
        onWaterHazard: handleWaterHazard,
        onCupDrop: handleCupDrop,
        onLipOut: (_pos, kind) => {
          soundscape?.playGolfBounce?.('green', 7);
          showBanner(
            'Lip-Out!',
            kind === 'horseshoe' ? 'Horseshoe curl around the cup rim' : 'Too fast — burned the back lip',
            1.9
          );
        },
        onTreeHit: (p, kind) => {
          soundscape?.playGolfBounce?.('fairway', kind === 'trunk' ? 14 : 5);
          if (kind === 'trunk') showBanner('Timber!', 'Deflected off a Bremen oak trunk', 1.6);
        },
        onRest: handleBallRest,
      });
    }

    // Recompute predictive 3D aim arc when club/aim/shape/weather updates
    if (aimDirty && phase === 'idle') {
      cachedAimArc = ball.predictArc({
        startPos: ball.pos,
        club: GOLF_CLUBS[clubIndex],
        aimDirX: Math.cos(aimYaw),
        aimDirZ: Math.sin(aimYaw),
        power: targetPower,
        shotShape,
        loftBias,
        lie: currentLie,
        weatherState,
      });
      aimDirty = false;
    }

    // Dynamic Broadcast Camera System (Address / Putting / Scout / Flight Follow)
    const dirX = Math.cos(aimYaw);
    const dirZ = Math.sin(aimYaw);
    const club = GOLF_CLUBS[clubIndex];
    const groundY = terrainSystem.sampleTerrainHeight(ball.pos.x, ball.pos.z);

    if (scoutMode && phase === 'idle') {
      // High cinematic hole overview hovering halfway down the fairway!
      const pin = currentPinXZ();
      const midX = (ball.pos.x + pin[0]) * 0.5;
      const midZ = (ball.pos.z + pin[1]) * 0.5;
      desiredCamPos.set(ball.pos.x - dirX * 26, groundY + 46, ball.pos.z - dirZ * 26);
      desiredCamLook.set(midX, terrainSystem.sampleTerrainHeight(midX, midZ) + 2, midZ);
    } else if (phase === 'flight' || phase === 'swingAnim') {
      // PGA TV Follow Camera: soaring aerial chase -> intimate low grass-level rolling cam on touchdown!
      const velXZ = Math.hypot(ball.vel.x, ball.vel.z);
      const trackDirX = velXZ > 0.6 ? ball.vel.x / velXZ : dirX;
      const trackDirZ = velXZ > 0.6 ? ball.vel.z / velXZ : dirZ;
      const behind = ball.isRolling ? 2.65 : 8.5;
      const lift = ball.isRolling ? 1.18 : 3.8;
      desiredCamPos.set(
        ball.pos.x - trackDirX * behind,
        Math.max(groundY + 0.95, ball.pos.y + lift),
        ball.pos.z - trackDirZ * behind
      );
      const lookAhead = ball.isRolling ? 3.2 : 8.5;
      desiredCamLook.set(
        ball.pos.x + trackDirX * lookAhead,
        ball.pos.y + (ball.isRolling ? 0.08 : 0.35),
        ball.pos.z + trackDirZ * lookAhead
      );
    } else if (club.putter || currentLie === 'green') {
      // Low tactile green-reading putting camera!
      desiredCamPos.set(ball.pos.x - dirX * 3.8, groundY + 1.48, ball.pos.z - dirZ * 3.8);
      const pin = currentPinXZ();
      desiredCamLook.set(
        THREE.MathUtils.lerp(ball.pos.x + dirX * 6, pin[0], 0.45),
        terrainSystem.sampleTerrainHeight(pin[0], pin[1]) + 0.15,
        THREE.MathUtils.lerp(ball.pos.z + dirZ * 6, pin[1], 0.45)
      );
    } else {
      // Classic behind-the-ball golfer address camera framing ball, club, glowing trajectory & fairway cleanly above HUD!
      desiredCamPos.set(ball.pos.x - dirX * 4.7, groundY + 2.38, ball.pos.z - dirZ * 4.7);
      desiredCamLook.set(ball.pos.x + dirX * 26, groundY + 1.25, ball.pos.z + dirZ * 26);
    }

    if (!camInitialized) {
      camPosSmooth.copy(desiredCamPos);
      camLookSmooth.copy(desiredCamLook);
      camInitialized = true;
    } else {
      const lerpAlpha = 1 - Math.exp(-delta * (phase === 'flight' ? 4.8 : 6.2));
      camPosSmooth.lerp(desiredCamPos, lerpAlpha);
      camLookSmooth.lerp(desiredCamLook, lerpAlpha);
    }
    camera.position.copy(camPosSmooth);
    camera.lookAt(camLookSmooth);

    // Update 3D visuals (ball, tracer, aim line, green slope-bead grid, club, particles)
    const pin = currentPinXZ();
    const nearGreen = playMode === 'course' && (currentLie === 'green' || distToPin() < 26);
    visuals.updateVisuals({
      delta,
      nowSec,
      isGolfMode: true,
      ballPos: ball.pos,
      ballQuat: ball.quat,
      isRolling: ball.isRolling,
      showTeePeg: currentLie === 'tee' && (phase === 'idle' || phase === 'power' || phase === 'accuracy'),
      cameraPos: camera.position,
      trailPoints: ball.trailPoints,
      aimArc: cachedAimArc,
      showAim: phase === 'idle' || phase === 'power',
      showGreenGrid: nearGreen && (phase === 'idle' || phase === 'power' || phase === 'accuracy' || ball.isRolling),
      greenGridCenter: nearGreen ? { x: (ball.pos.x + pin[0]) * 0.5, z: (ball.pos.z + pin[1]) * 0.5 } : null,
      activeHoleNum: playMode === 'course' ? currentHole().number : -1,
      clubAngleRad,
      aimYawRad: aimYaw,
      isPutter: club.putter,
      showClub: phase === 'idle' || phase === 'power' || phase === 'accuracy' || phase === 'swingAnim',
    });
  }

  function getSnapshot() {
    const hole = currentHole();
    const club = GOLF_CLUBS[clubIndex];
    let playedPar = 0;
    let playedStrokes = 0;
    for (const s of scorecard) {
      if (s.strokes != null) {
        playedPar += s.par;
        playedStrokes += s.strokes;
      }
    }
    return {
      active,
      playMode,
      hole,
      holeIndex,
      holeDistanceM: holeDistanceMeters(hole),
      strokeCount,
      club,
      clubIndex,
      lie: LIE_PARAMS[currentLie]?.label || 'Fairway',
      lieKey: currentLie,
      distToPinM: Math.round(distToPin() * 10) / 10,
      phase,
      swingCursor,
      targetPower,
      lockedPower,
      shotShape,
      loftBias,
      scoutMode,
      bannerText: bannerTimer > 0 ? bannerText : '',
      bannerSub: bannerTimer > 0 ? bannerSub : '',
      telemetry: {
        carryM: Math.round(ball.carryDist),
        totalM: Math.round(ball.totalDist),
        apexM: Math.round(ball.apexHeight * 10) / 10,
        ballSpeedKmh: Math.round(ball.launchSpeedMs * 3.6),
        spinRpm: ball.launchSpinRpm,
      },
      windSpeedKmh: Math.round(lastWeatherState?.weather?.wind_speed_10m ?? 10),
      windCardinal: lastWeatherState?.cardinalWind ?? 'W',
      windRelativeDeg: lastWeatherState
        ? Math.round(
            THREE.MathUtils.radToDeg(
              Math.atan2(lastWeatherState.windVector.y, lastWeatherState.windVector.x) - aimYaw
            )
          )
        : 0,
      scoreToPar: playedStrokes - playedPar,
      totalPar: TOTAL_PAR,
      scorecard: scorecard.map((s) => ({ ...s })),
    };
  }

  function prevHole() {
    startHole((holeIndex - 1 + GOLF_HOLES.length) % GOLF_HOLES.length);
  }

  function nextHole() {
    startHole((holeIndex + 1) % GOLF_HOLES.length);
  }

  function setPlayMode(mode) {
    if (mode === 'range') startDrivingRange();
    else startHole(holeIndex);
  }

  function selectHole(idx) {
    startHole(idx);
  }

  return {
    get active() {
      return active;
    },
    get phase() {
      return phase;
    },
    setActive,
    activate: () => setActive(true),
    deactivate: () => setActive(false),
    startHole,
    selectHole,
    prevHole,
    nextHole,
    setPlayMode,
    startDrivingRange,
    resetRound,
    selectClub,
    adjustAim,
    setShotShape,
    setLoftBias,
    toggleScout,
    triggerSwingAction,
    update,
    getSnapshot,
    getBallPhysicsState: () => (active ? { pos: ball.pos, vel: ball.vel, active: ball.active } : null),
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
