import * as THREE from 'three/webgpu';

/**
 * Competitive Road Cycling Biomechanics & Kinematics Engine.
 *
 * Grounded in real-world pro cycling video analysis (sagittal & frontal planes)
 * and calibrated to millimeter-exact measurements of `bike_ebike.glb` (+Z forward,
 * +Y up, +X rider's left, -X rider's right):
 *
 *  - Pedal stroke: 170 mm crank circle, 90–108 RPM race cadence, power phase 1–5 o'clock
 *  - Ankling: natural 15°–22° ROM (slight heel-drop at power onset -> mild toe-dip at BDC)
 *  - Knee tracking: 35°–40° flexion at BDC, 70°–80° at TDC, clean sagittal plane tracking
 *  - Out-of-saddle sprinting ("Wiegetritt" / dancing on the pedals): pelvis lifts & shifts
 *    forward over BB while bike rocks rhythmically counter-phase underneath a quiet core
 *  - Pro cornering: outside foot locked down at 6 o'clock, inside knee flared toward apex,
 *    bike leaned more than torso, head looking early into the turn exit
 *  - Standstill & braking: left boot planted flat on ground at stops (right foot poised at
 *    2 o'clock); rearward weight transfer & braced elbows under hard braking
 */

export const BIKE_GEOMETRY = {
  wheelRadius: 0.349,
  frontHub: { y: 0.350, z: 0.560 },
  rearHub: { y: 0.350, z: -0.561 },
  saddle: { y: 1.020, z: -0.355 }, // aligns rider sit-bones squarely on saddle cushion
  bottomBracket: { y: 0.312, z: -0.125 }, // clears front tire cleanly with zero toe overlap
  crankRadius: 0.155,
  pedalHalfWidthX: 0.168,
  ankleAbovePedal: 0.076,
  stemPivot: { y: 1.050, z: 0.385 },
  gripL: { x: 0.312, y: 1.068, z: 0.348 },
  gripR: { x: -0.312, y: 1.067, z: 0.348 },
};

function shortestAngleDiff(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Evaluate competitive ankle pitch (radians, positive = heel dropped / dorsiflexed,
 * negative = toe dipped / plantarflexed) across the crank cycle `theta` where:
 *   0 = 12 o'clock (TDC), PI/2 = 3 o'clock (max power), PI = 6 o'clock (BDC), 3PI/2 = 9 o'clock.
 */
export function computeProAnklingPitch(theta, effortMix = 0.5) {
  // Subtle, efficient pro ROM (~16°-20° total):
  //   12-2 o'clock: slightly toes-up / neutral preparing to push over top
  //   2-4 o'clock: slight heel drop (+5°..+7°) transferring glute/quad torque smoothly
  //   5-7 o'clock (BDC): mild toe-dip (-10°..-13°) through bottom transition
  //   8-11 o'clock: neutral unweighted recovery
  const powerDrop = Math.sin(theta - 0.35) * (0.09 + 0.04 * effortMix);
  const bdcDip = Math.cos(theta - 0.15) * (0.08 + 0.03 * effortMix);
  return THREE.MathUtils.clamp(powerDrop + bdcDip - 0.04, -0.24, 0.16);
}

/**
 * Compute circular crank pedal & ankle local target in bike frame space.
 * `theta = 0` -> 12 o'clock (TDC, top); `theta = PI/2` -> 3 o'clock (forward);
 * `theta = PI` -> 6 o'clock (BDC, bottom); `theta = 3PI/2` -> 9 o'clock (rear).
 */
export function sampleCrankAnkleLocal(theta, isLeft, out) {
  const bb = BIKE_GEOMETRY.bottomBracket;
  const r = BIKE_GEOMETRY.crankRadius;
  const x = isLeft ? BIKE_GEOMETRY.pedalHalfWidthX : -BIKE_GEOMETRY.pedalHalfWidthX;
  const y = bb.y + Math.cos(theta) * r + BIKE_GEOMETRY.ankleAbovePedal;
  const z = bb.z + Math.sin(theta) * r;
  return out.set(x, y, z);
}

const _tmpGroundAnkleL = new THREE.Vector3();

export function createCyclingController() {
  // Right crank angle `crankPhase`: 0 = right foot at TDC (12 o'clock), PI = right foot at BDC (6 o'clock)
  // Left crank is always opposite: `crankPhase + PI`
  let crankPhase = Math.PI * 0.35; // poised near 2 o'clock for crisp standing launch
  let cadenceRadSec = 0;
  let standMix = 0;
  let aeroMix = 0;
  let cornerMix = 0;
  let stopMix = 1;
  let brakeMix = 0;
  let sprintTimer = 0;
  let sprintSway = 0;
  let smoothSteer = 0;
  let prevSteer = 0;
  let counterSteerTwitch = 0;
  let smoothLean = 0;
  let smoothAccel = 0;
  let prevSpeed = 0;

  const out = {
    crankPhase,
    leftCrankPhase: crankPhase + Math.PI,
    cadenceRpm: 0,
    isPedaling: false,
    standMix: 0,
    aeroMix: 0,
    cornerMix: 0,
    stopMix: 1,
    brakeMix: 0,
    sprintSway: 0,
    totalBikeBank: 0,
    cornerLean: 0,
    handlebarYaw: 0,
    insideKneeSide: 0, // +1 = left knee out (turning left), -1 = right knee out (turning right)
    insideKneeFlare: 0,
    // Pelvis & upper-body biomechanical drivers
    pelvisLiftY: 0,
    pelvisShiftZ: 0,
    pelvisShiftX: 0,
    torsoForwardPitch: 0.48,
    torsoRollCounter: 0,
    hipPowerDrop: 0,
    shoulderTwistYaw: 0,
    cadenceBobY: 0,
    lookIntoTurnYaw: 0,
    // Bike-local IK targets (transformed by live bike tiltGroup.matrixWorld)
    gripLocalL: new THREE.Vector3(),
    gripLocalR: new THREE.Vector3(),
    ankleLocalL: new THREE.Vector3(),
    ankleLocalR: new THREE.Vector3(),
    solePitchL: 0,
    solePitchR: 0,
    leftFootOnGround: 1,
  };

  function reset() {
    crankPhase = Math.PI * 0.35;
    cadenceRadSec = 0;
    standMix = 0;
    aeroMix = 0;
    cornerMix = 0;
    stopMix = 1;
    brakeMix = 0;
    sprintTimer = 0;
    sprintSway = 0;
    smoothSteer = 0;
    prevSteer = 0;
    counterSteerTwitch = 0;
    smoothLean = 0;
    smoothAccel = 0;
    prevSpeed = 0;
  }

  function step(delta, motion = null, slopePitch = 0) {
    const dt = Math.min(0.08, Math.max(0.001, delta || 0.016));
    const signedSpeed = typeof motion?.bikeSpeed === 'number' ? motion.bikeSpeed : (motion?.speed ?? 0);
    const speed = Math.abs(signedSpeed);
    const rawSteer = typeof motion?.bikeSteer === 'number' ? motion.bikeSteer : 0;
    const rawLean = typeof motion?.bikeLean === 'number' ? motion.bikeLean : 0;
    const throttle = typeof motion?.bikeThrottle === 'number' ? motion.bikeThrottle : (speed > 0.5 ? 0.6 : 0);
    const braking = Boolean(motion?.bikeBraking);
    const boosting = Boolean(motion?.bikeBoost);

    const instAccel = THREE.MathUtils.clamp((signedSpeed - prevSpeed) / dt, -14, 10);
    prevSpeed = signedSpeed;
    smoothAccel += (instAccel - smoothAccel) * (1 - Math.exp(-dt * 8));

    // Countersteer visual twitch on sharp turn initiation at speed
    const steerDelta = (rawSteer - prevSteer) / dt;
    prevSteer = rawSteer;
    const speedGate = THREE.MathUtils.smoothstep(speed, 2.8, 7.5);
    if (Math.abs(steerDelta) > 1.2 && speedGate > 0.25) {
      counterSteerTwitch += THREE.MathUtils.clamp(-steerDelta * 0.025 * speedGate, -0.09, 0.09);
    }
    counterSteerTwitch *= Math.exp(-dt * 12);

    smoothSteer += (rawSteer - smoothSteer) * (1 - Math.exp(-dt * 11));
    smoothLean += (rawLean - smoothLean) * (1 - Math.exp(-dt * 9.5));

    // 1. Resolve competitive riding state mixes
    const targetStop = 1.0 - THREE.MathUtils.smoothstep(speed, 0.22, 1.35);
    stopMix += (targetStop - stopMix) * (1 - Math.exp(-dt * 8.5));

    const targetBrake = braking && speed > 0.6 ? 1.0 : 0.0;
    brakeMix += (targetBrake - brakeMix) * (1 - Math.exp(-dt * 11));

    // Pro cornering intensity (turning with real lean at speed)
    const leanMag = Math.abs(smoothLean);
    const targetCorner =
      THREE.MathUtils.smoothstep(leanMag, 0.08, 0.22) *
      THREE.MathUtils.smoothstep(speed, 2.8, 6.2) *
      (1.0 - stopMix);
    cornerMix += (targetCorner - cornerMix) * (1 - Math.exp(-dt * 7.5));

    // Out-of-saddle sprinting ("Wiegetritt"): triggered by Shift boost launch, steep climbs, or hard acceleration
    const uphillGrade = Math.max(0, -slopePitch); // negative tiltGroup.rotation.x = uphill nose-up
    const hardAccel = smoothAccel > 1.8 && throttle > 0.25 && speed > 0.8 && speed < 8.4;
    const boostSprint = boosting && throttle > 0.25 && speed > 1.1;
    const climbingEffort = uphillGrade > 0.055 && throttle > 0.4 && speed > 1.5;

    if (boostSprint || hardAccel || climbingEffort) {
      sprintTimer = Math.min(4.2, sprintTimer + dt);
    } else {
      sprintTimer = Math.max(0, sprintTimer - dt * 2.2);
    }

    // Pro rhythm: rise out of the saddle for initial 2.4 s surge (or on climbs), then settle into low aero tuck at top speed!
    const wantsStand =
      !braking &&
      cornerMix < 0.45 &&
      stopMix < 0.25 &&
      ((boostSprint && (sprintTimer < 2.5 || speed < 8.8)) || hardAccel || climbingEffort);
    const targetStand = wantsStand ? 1.0 : 0.0;
    standMix += (targetStand - standMix) * (1 - Math.exp(-dt * 6.5));

    // Low aero breakaway tuck at sustained high speed when seated
    const targetAero =
      !braking &&
      stopMix < 0.1 &&
      speed > 5.8
        ? THREE.MathUtils.smoothstep(speed, 5.8, 10.2) * (1.0 - standMix * 0.85) * (0.65 + (boosting ? 0.35 : 0))
        : 0;
    aeroMix += (targetAero - aeroMix) * (1 - Math.exp(-dt * 5.2));

    // 2. Competitive Pedaling Cadence & Pro Cornering Pedal Indexing
    const isPedaling =
      !braking &&
      throttle > 0.05 &&
      signedSpeed >= -0.05 &&
      (speed > 0.35 || throttle > 0.15) &&
      !(cornerMix > 0.65 && throttle < 0.4);

    if (isPedaling) {
      // Realistic road cadence: 58 RPM launch -> 92 RPM cruise -> 108 RPM sprint!
      const cruiseRpm = THREE.MathUtils.lerp(58, 93, THREE.MathUtils.smoothstep(speed, 0.5, 7.4));
      const sprintBonusRpm = THREE.MathUtils.lerp(0, 16, THREE.MathUtils.smoothstep(speed, 7.2, 10.4));
      // Out-of-saddle climbing/sprinting uses slightly lower, higher-torque cadence (~78-94 RPM)
      const targetRpm = (cruiseRpm + sprintBonusRpm) * (1.0 - standMix * 0.12);
      const targetRad = (targetRpm * Math.PI * 2) / 60;
      cadenceRadSec += (targetRad - cadenceRadSec) * (1 - Math.exp(-dt * 7.5));
      crankPhase = (crankPhase + cadenceRadSec * dt) % (Math.PI * 2);
    } else if (signedSpeed < -0.1) {
      // Gentle back-pedal coast when walking bike backward
      cadenceRadSec *= Math.exp(-dt * 8);
      crankPhase = (crankPhase + signedSpeed * 1.4 * dt + Math.PI * 2) % (Math.PI * 2);
    } else {
      // Coasting / cornering / standstill -> freewheel decays smoothly & indexes pedals!
      cadenceRadSec *= Math.exp(-dt * 7.0);
      crankPhase = (crankPhase + cadenceRadSec * dt) % (Math.PI * 2);

      if (stopMix > 0.45) {
        // At standstill: right foot poised at ~2 o'clock (0.38*PI) ready to launch, left foot off pedal on tarmac
        const diff = shortestAngleDiff(crankPhase, Math.PI * 0.38);
        crankPhase = (crankPhase + diff * (1 - Math.exp(-dt * 4.5)) + Math.PI * 2) % (Math.PI * 2);
      } else if (cornerMix > 0.18) {
        // PRO CORNERING: Outside foot locked down at 6 o'clock (PI), inside foot raised to 12 o'clock (0)!
        // Note: bikeSteer < 0 = turning LEFT (bike leans LEFT, lean < 0) -> OUTSIDE foot is RIGHT (crankPhase = PI)
        //       bikeSteer > 0 = turning RIGHT (bike leans RIGHT, lean > 0) -> OUTSIDE foot is LEFT (crankPhase = 0 -> left = PI)
        const targetCrank = smoothLean < 0 ? Math.PI : 0.0;
        const diff = shortestAngleDiff(crankPhase, targetCrank);
        crankPhase = (crankPhase + diff * (1 - Math.exp(-dt * 6.5)) + Math.PI * 2) % (Math.PI * 2);
      } else if (brakeMix > 0.3 || speed > 1.5) {
        // Level pedals (3 & 9 o'clock) when coasting straight or braking for stable standing balance
        const dA = shortestAngleDiff(crankPhase, Math.PI * 0.5);
        const dB = shortestAngleDiff(crankPhase, Math.PI * 1.5);
        const diff = Math.abs(dA) < Math.abs(dB) ? dA : dB;
        crankPhase = (crankPhase + diff * (1 - Math.exp(-dt * 3.5)) + Math.PI * 2) % (Math.PI * 2);
      }
    }

    const leftCrankPhase = (crankPhase + Math.PI) % (Math.PI * 2);

    // 3. Rhythmic Counter-Phase Lateral Bike Sway ("Dancing on the Pedals" / Wiegetritt)
    // Right power stroke is crankPhase ∈ (0, PI) -> sin(crankPhase) > 0 -> rock bike LEFT (-Z roll = negative or positive?)
    // Remember in Three.js (+Z forward, +Y up, +X left):
    //   rotation.z > 0 tilts top (+Y) toward -X (RIGHT)!
    //   rotation.z < 0 tilts top (+Y) toward +X (LEFT)!
    // So when RIGHT leg drives down (sin(crankPhase) > 0), bike tilts LEFT (negative rotation.z)!
    // When LEFT leg drives down (sin(crankPhase) < 0), bike tilts RIGHT (positive rotation.z)!
    const powerPhaseSin = Math.sin(crankPhase);
    const pedalingGate = isPedaling ? 1.0 : THREE.MathUtils.clamp(cadenceRadSec / 3.0, 0, 1);
    const targetSway =
      -powerPhaseSin *
      pedalingGate *
      (standMix * 0.168 + (1.0 - standMix) * 0.022 * THREE.MathUtils.smoothstep(speed, 2.0, 9.0));
    sprintSway += (targetSway - sprintSway) * (1 - Math.exp(-dt * 14));

    const totalBikeBank = smoothLean + sprintSway;

    // 4. Pelvis & Torso Kinematics (relative to bike frame!)
    // - Seated cruise: sit-bones squarely on saddle leather
    // - Standstill: drops slightly forward off saddle nose toward ground-planted left foot
    // - Out-of-saddle sprint (Wiegetritt): lifts +0.145m & surges +0.165m forward over BB!
    // - Braking: shifts -0.055m rearward over rear wheel for stability
    const cadenceBobY =
      (Math.abs(Math.cos(crankPhase)) - 0.5) * 0.024 * standMix * pedalingGate +
      Math.cos(crankPhase * 2) * 0.006 * (1 - standMix) * pedalingGate;
    const pelvisLiftY = standMix * 0.145 - stopMix * 0.065 + cadenceBobY;
    const pelvisShiftZ = standMix * 0.165 + aeroMix * 0.036 - brakeMix * 0.055 + stopMix * 0.12;
    const pelvisShiftX = stopMix * 0.075 + powerPhaseSin * 0.016 * standMix;

    // Competitive road torso pitch (radians):
    //   Standstill: relaxed upright (~0.24 rad)
    //   Cruise: athletic flat-back road posture (~0.52 rad)
    //   Out-of-saddle sprint: aggressive low chest over bars (~0.68 rad)
    //   Low aero breakaway tuck: deep time-trial tuck (~0.76 rad)
    //   Braking: rises slightly (~0.36 rad)
    const basePitch = THREE.MathUtils.lerp(0.52, 0.76, aeroMix);
    const torsoForwardPitch =
      basePitch * (1 - stopMix) +
      0.24 * stopMix +
      standMix * 0.16 -
      brakeMix * 0.16;

    // Pro cornering & Wiegetritt counter-stabilization:
    //   In corners, pros lean the BIKE more than their upper body (keeps tire contact patch loaded & eyes level)
    //   In Wiegetritt, the bike rocks +/-8.3° underneath a quiet vertical torso & head!
    const torsoRollCounter = -(smoothLean * 0.28 + sprintSway * 0.84);

    // Subtle anatomical hip drop & counter-shoulder drive at cadence
    const hipPowerDrop = powerPhaseSin * pedalingGate * (0.042 * (1 - standMix) + 0.065 * standMix);
    const shoulderTwistYaw = -powerPhaseSin * pedalingGate * (0.045 * (1 - standMix) + 0.115 * standMix);

    // Pro eyes locked early into the corner exit!
    const lookIntoTurnYaw = -smoothSteer * (0.20 + 0.22 * cornerMix);

    // 5. Handlebar Grip Local Targets (rotated subtly around stem pivot by steering + counter-steer twitch)
    const steerScale = THREE.MathUtils.lerp(0.28, 0.08, THREE.MathUtils.smoothstep(speed, 0.5, 9.5));
    const handlebarYaw = -smoothSteer * steerScale + counterSteerTwitch;
    const cosH = Math.cos(handlebarYaw);
    const sinH = Math.sin(handlebarYaw);
    const pivZ = BIKE_GEOMETRY.stemPivot.z;
    const rotGrip = (g, target) => {
      const dx = g.x;
      const dz = g.z - pivZ;
      // Rotate around +Y: x' = x*cos + z*sin, z' = -x*sin + z*cos
      target.set(dx * cosH + dz * sinH, g.y, pivZ - dx * sinH + dz * cosH);
    };
    rotGrip(BIKE_GEOMETRY.gripL, out.gripLocalL);
    rotGrip(BIKE_GEOMETRY.gripR, out.gripLocalR);

    // 6. Pedal / Boot Ankle Local Targets & Realistic Pro Ankling
    sampleCrankAnkleLocal(leftCrankPhase, true, out.ankleLocalL);
    sampleCrankAnkleLocal(crankPhase, false, out.ankleLocalR);

    const effortMix = THREE.MathUtils.clamp(standMix * 0.8 + aeroMix * 0.5 + (boosting ? 0.4 : 0), 0, 1);
    let solePitchL = computeProAnklingPitch(leftCrankPhase, effortMix);
    let solePitchR = computeProAnklingPitch(crankPhase, effortMix);

    // During pro cornering: loaded outside foot drops heel slightly (+0.08 rad) to press weight into tire!
    if (cornerMix > 0.2 && !isPedaling) {
      if (smoothLean < 0) {
        // Left turn -> right foot is outside & down at 6 o'clock
        solePitchR = THREE.MathUtils.lerp(solePitchR, 0.09, cornerMix);
        solePitchL = THREE.MathUtils.lerp(solePitchL, -0.06, cornerMix);
      } else {
        // Right turn -> left foot is outside & down at 6 o'clock
        solePitchL = THREE.MathUtils.lerp(solePitchL, 0.09, cornerMix);
        solePitchR = THREE.MathUtils.lerp(solePitchR, -0.06, cornerMix);
      }
    }

    // At standstill: blend left foot smoothly off pedal onto tarmac beside the bike!
    if (stopMix > 0.02) {
      _tmpGroundAnkleL.set(0.34, BIKE_GEOMETRY.ankleAbovePedal + 0.01, -0.14);
      out.ankleLocalL.lerp(_tmpGroundAnkleL, stopMix);
      solePitchL = THREE.MathUtils.lerp(solePitchL, 0.0, stopMix);
    }

    // Inside knee flare toward apex during cornering (left turn -> left knee flares +X; right turn -> right knee flares -X)
    const insideKneeSide = Math.abs(smoothLean) > 0.05 ? (smoothLean < 0 ? 1 : -1) : 0;
    const insideKneeFlare = cornerMix * 0.28;

    out.crankPhase = crankPhase;
    out.leftCrankPhase = leftCrankPhase;
    out.cadenceRpm = Math.round((cadenceRadSec * 60) / (Math.PI * 2));
    out.isPedaling = isPedaling;
    out.standMix = standMix;
    out.aeroMix = aeroMix;
    out.cornerMix = cornerMix;
    out.stopMix = stopMix;
    out.brakeMix = brakeMix;
    out.sprintSway = sprintSway;
    out.totalBikeBank = totalBikeBank;
    out.cornerLean = smoothLean;
    out.handlebarYaw = handlebarYaw;
    out.insideKneeSide = insideKneeSide;
    out.insideKneeFlare = insideKneeFlare;
    out.pelvisLiftY = pelvisLiftY;
    out.pelvisShiftZ = pelvisShiftZ;
    out.pelvisShiftX = pelvisShiftX;
    out.torsoForwardPitch = torsoForwardPitch;
    out.torsoRollCounter = torsoRollCounter;
    out.hipPowerDrop = hipPowerDrop;
    out.shoulderTwistYaw = shoulderTwistYaw;
    out.cadenceBobY = cadenceBobY;
    out.lookIntoTurnYaw = lookIntoTurnYaw;
    out.solePitchL = solePitchL;
    out.solePitchR = solePitchR;
    out.leftFootOnGround = stopMix;

    return out;
  }

  return {
    reset,
    step,
    getState: () => out,
  };
}
