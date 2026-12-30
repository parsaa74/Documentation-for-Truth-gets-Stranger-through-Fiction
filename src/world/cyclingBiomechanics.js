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
  frontWheelRadius: 0.349,
  rearWheelRadius: 0.349,
  frontHub: { y: 0.350, z: 0.560 },
  rearHub: { y: 0.350, z: -0.561 },
  saddle: { y: 1.020, z: -0.355 }, // aligns rider sit-bones squarely on saddle cushion
  bottomBracket: { y: 0.307, z: -0.112 }, // exact measured BB axle in bike_ebike.glb
  crankRadius: 0.1655, // exact measured crank arm length in bike_ebike.glb (165.5 mm)
  crankRestAngleR: Math.PI * 0.5, // right pedal at 3 o'clock in GLB rest pose
  pedalCenterXL: 0.128, // centered on left pedal platform (+0.057..+0.177), clears left crank (+0.075)
  pedalCenterXR: -0.138, // centered on right pedal platform (-0.191..-0.080), clears right crank (-0.084)
  pedalHalfWidthX: 0.133,
  pedalTopOffsetY: 0.012, // top platform surface height above pedal spindle
  ankleAbovePedal: 0.076, // ankle height perpendicular above boot sole
  ankleBehindBallZ: 0.086, // forefoot/ball rests over pedal spindle (86 mm forward of ankle joint)
  stemPivot: { y: 1.050, z: 0.385 },
  gripL: { x: 0.312, y: 1.068, z: 0.348 },
  gripR: { x: -0.312, y: 1.067, z: 0.348 },
  frontLed: { y: 0.92, z: 0.42 },
  rearLed: { y: 0.72, z: -0.56 },
};

/** Millimeter-calibrated bike frame geometries across all rideable & NPC Bremen bicycles. */
export const BIKE_PROFILES = {
  ebike: {
    ...BIKE_GEOMETRY,
    npcSaddleZ: -0.285, // aligns shorter-arm NPC shoulders naturally within reach of e-bike grips
  },
  city: {
    wheelRadius: 0.335,
    frontWheelRadius: 0.335,
    rearWheelRadius: 0.335,
    frontHub: { y: 0.336, z: 0.554 },
    rearHub: { y: 0.336, z: -0.554 },
    saddle: { y: 0.922, z: -0.255 },
    npcSaddleZ: -0.245,
    bottomBracket: { y: 0.302, z: -0.069 },
    crankRadius: 0.1748,
    crankRestAngleR: Math.atan2(0.088, -0.151), // ~2.614 rad (5 o'clock rest pose in bike_city.glb)
    pedalCenterXL: 0.195,
    pedalCenterXR: -0.195,
    pedalHalfWidthX: 0.195,
    pedalTopOffsetY: 0.012,
    ankleAbovePedal: 0.076,
    ankleBehindBallZ: 0.084,
    stemPivot: { y: 1.010, z: 0.330 },
    gripL: { x: 0.315, y: 1.028, z: 0.215 },
    gripR: { x: -0.315, y: 1.028, z: 0.215 },
    frontLed: { y: 0.76, z: 0.38 },
    rearLed: { y: 0.64, z: -0.57 },
  },
  cargo: {
    wheelRadius: 0.331,
    frontWheelRadius: 0.261,
    rearWheelRadius: 0.331,
    frontHub: { y: 0.263, z: 0.963 },
    rearHub: { y: 0.328, z: -0.879 },
    saddle: { y: 1.036, z: -0.575 },
    npcSaddleZ: -0.44,
    bottomBracket: { y: 0.302, z: -0.451 },
    crankRadius: 0.174,
    crankRestAngleR: Math.PI * 0.5, // right pedal at 3 o'clock in bike_cargo.glb
    pedalCenterXL: 0.161,
    pedalCenterXR: -0.166,
    pedalHalfWidthX: 0.163,
    pedalTopOffsetY: 0.013,
    ankleAbovePedal: 0.076,
    ankleBehindBallZ: 0.086,
    stemPivot: { y: 1.020, z: 0.160 },
    gripL: { x: 0.355, y: 1.028, z: 0.010 },
    gripR: { x: -0.355, y: 1.028, z: 0.010 },
    frontLed: { y: 0.71, z: 0.86 },
    rearLed: { y: 0.933, z: -0.780 },
  },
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
  // 2-harmonic competitive road ankling ROM (16°-22°, clamped [-0.24, +0.16] rad):
  //   12 o'clock (TDC): slight toe-down sweep (-3°..-4°) across the top dead spot
  //   2-4 o'clock (power phase): peak heel drop (+6°..+9°) locking Achilles to transfer torque
  //   5:30-7 o'clock (BDC): crisp toe-dip (-10°..-12.5°) pulling cleanly through bottom
  //   8-11 o'clock (recovery): relaxed near-neutral angle (-3°..-5°)
  const scale = 0.84 + 0.34 * effortMix;
  const h1 = 0.1031 * Math.sin(theta) + 0.0561 * Math.cos(theta);
  const h2 = -0.0113 * Math.sin(theta * 2) - 0.0769 * Math.cos(theta * 2);
  return THREE.MathUtils.clamp(-0.0426 + scale * (h1 + h2), -0.24, 0.16);
}

/**
 * Compute circular crank pedal & ankle local target in bike frame space.
 * `theta = 0` -> 12 o'clock (TDC, top); `theta = PI/2` -> 3 o'clock (forward);
 * `theta = PI` -> 6 o'clock (BDC, bottom); `theta = 3PI/2` -> 9 o'clock (rear).
 */
export function sampleCrankAnkleLocal(theta, isLeft, out, solePitch = 0, geom = BIKE_GEOMETRY) {
  const bb = geom.bottomBracket;
  const r = geom.crankRadius;
  const x = isLeft ? geom.pedalCenterXL : geom.pedalCenterXR;
  const pedalTopY = bb.y + Math.cos(theta) * r + geom.pedalTopOffsetY;
  const pedalZ = bb.z + Math.sin(theta) * r;
  // Pivot boot around the ball-of-foot contact patch on top of the moving pedal platform
  // (+solePitch = heel dropped / toe up -> ankle drops and shifts slightly aft)
  const cP = Math.cos(solePitch);
  const sP = Math.sin(solePitch);
  const h = geom.ankleAbovePedal;
  const b = geom.ankleBehindBallZ;
  const y = pedalTopY + h * cP - b * sP;
  const z = pedalZ - h * sP - b * cP;
  return out.set(x, y, z);
}

const _tmpGroundAnkleL = new THREE.Vector3();
const _tmpDriftFootAnkle = new THREE.Vector3();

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
  let driftMix = 0;
  let smoothDriftAngle = 0;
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
    driftMix: 0,
    driftAngle: 0,
    driftSide: 0, // +1 = left drift (left foot inside), -1 = right drift (right foot inside)
    driftFootOutL: 0,
    driftFootOutR: 0,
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
    driftMix = 0;
    smoothDriftAngle = 0;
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
    const rawDriftAngle = typeof motion?.bikeDriftAngle === 'number' ? motion.bikeDriftAngle : 0;
    const rawDriftMix = typeof motion?.bikeDriftMix === 'number' ? motion.bikeDriftMix : 0;

    const instAccel = THREE.MathUtils.clamp((signedSpeed - prevSpeed) / dt, -14, 10);
    prevSpeed = signedSpeed;
    smoothAccel += (instAccel - smoothAccel) * (1 - Math.exp(-dt * 8));

    // Frame-rate-independent countersteer nudge on sharp turn initiation at speed:
    // turning LEFT (rawSteer 0 -> -1, steerDelta < 0) briefly nudges handlebarYaw NEGATIVE (right)
    // before settling into the steady left turn-in line (prevents same-side wrist snap).
    const steerDelta = (rawSteer - prevSteer) / dt;
    prevSteer = rawSteer;
    const speedGate = THREE.MathUtils.smoothstep(speed, 2.8, 7.5);
    const counterTarget = Math.abs(steerDelta) > 0.45 && speedGate > 0.15
      ? THREE.MathUtils.clamp(steerDelta * 0.012 * speedGate, -0.055, 0.055)
      : 0;
    const counterRate = Math.abs(counterTarget) > Math.abs(counterSteerTwitch) ? 22 : 11;
    counterSteerTwitch += (counterTarget - counterSteerTwitch) * (1 - Math.exp(-dt * counterRate));

    smoothSteer += (rawSteer - smoothSteer) * (1 - Math.exp(-dt * 11));
    smoothLean += (rawLean - smoothLean) * (1 - Math.exp(-dt * 9.5));
    smoothDriftAngle += (rawDriftAngle - smoothDriftAngle) * (1 - Math.exp(-dt * 12));

    // 1. Resolve competitive riding state mixes
    const targetStop = 1.0 - THREE.MathUtils.smoothstep(speed, 0.22, 1.35);
    stopMix += (targetStop - stopMix) * (1 - Math.exp(-dt * 8.5));

    const targetDrift = THREE.MathUtils.clamp(rawDriftMix, 0, 1) * (1.0 - stopMix);
    driftMix += (targetDrift - driftMix) * (1 - Math.exp(-dt * 11));

    const targetBrake = braking && speed > 0.6 ? 1.0 : 0.0;
    brakeMix += (targetBrake - brakeMix) * (1 - Math.exp(-dt * 11));

    // Pro cornering intensity (turning with real lean at speed)
    const leanMag = Math.abs(smoothLean);
    const targetCorner =
      THREE.MathUtils.smoothstep(leanMag, 0.08, 0.22) *
      THREE.MathUtils.smoothstep(speed, 2.8, 6.2) *
      (1.0 - stopMix);
    cornerMix += (targetCorner - cornerMix) * (1 - Math.exp(-dt * 7.5));

    // Out-of-saddle sprinting ("Wiegetritt"): suppressed during rear-wheel drifts
    const uphillGrade = Math.max(0, -slopePitch); // negative tiltGroup.rotation.x = uphill nose-up
    const hardAccel = smoothAccel > 1.8 && throttle > 0.25 && speed > 0.8 && speed < 8.4;
    const boostSprint = boosting && throttle > 0.25 && speed > 1.1;
    const climbingEffort = uphillGrade > 0.055 && throttle > 0.4 && speed > 1.5;

    if ((boostSprint || hardAccel || climbingEffort) && driftMix < 0.2) {
      sprintTimer = Math.min(4.2, sprintTimer + dt);
    } else {
      sprintTimer = Math.max(0, sprintTimer - dt * 2.2);
    }

    // Pro rhythm: rise out of the saddle for initial 2.4 s surge (or on climbs), then settle into low aero tuck at top speed!
    const wantsStand =
      !braking &&
      driftMix < 0.15 &&
      cornerMix < 0.45 &&
      stopMix < 0.25 &&
      ((boostSprint && (sprintTimer < 2.5 || speed < 8.8)) || hardAccel || climbingEffort);
    const targetStand = wantsStand ? 1.0 : 0.0;
    standMix += (targetStand - standMix) * (1 - Math.exp(-dt * 6.5));

    // Low aero breakaway tuck at sustained high speed when seated
    const targetAero =
      !braking &&
      driftMix < 0.15 &&
      stopMix < 0.1 &&
      speed > 5.8
        ? THREE.MathUtils.smoothstep(speed, 5.8, 10.2) * (1.0 - standMix * 0.85) * (0.65 + (boosting ? 0.35 : 0))
        : 0;
    aeroMix += (targetAero - aeroMix) * (1 - Math.exp(-dt * 5.2));

    // 2. Competitive Pedaling Cadence & Pro Cornering / Drift Pedal Indexing
    const isPedaling =
      !braking &&
      driftMix < 0.20 &&
      throttle > 0.05 &&
      signedSpeed >= -0.05 &&
      (speed > 0.35 || throttle > 0.15) &&
      !(cornerMix > 0.65 && throttle < 0.4);

    const driftSide = Math.abs(smoothDriftAngle) > 0.04 ? (smoothDriftAngle > 0 ? 1 : -1) : 0;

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
      // Coasting / cornering / drifting / standstill -> freewheel decays smoothly & indexes pedals!
      cadenceRadSec *= Math.exp(-dt * 7.0);
      crankPhase = (crankPhase + cadenceRadSec * dt) % (Math.PI * 2);

      if (stopMix > 0.45) {
        // At standstill: right foot poised at ~2 o'clock (0.38*PI) ready to launch, left foot off pedal on tarmac
        const diff = shortestAngleDiff(crankPhase, Math.PI * 0.38);
        crankPhase = (crankPhase + diff * (1 - Math.exp(-dt * 4.5)) + Math.PI * 2) % (Math.PI * 2);
      } else if (driftMix > 0.15 && driftSide !== 0) {
        // DRIFT STANCE: Lock OUTSIDE foot hard down at 6 o'clock while inside foot dabs out to stabilize the slide!
        // driftSide > 0 (left drift) -> outside foot is RIGHT (crankPhase = PI)
        // driftSide < 0 (right drift) -> outside foot is LEFT (crankPhase = 0 -> left = PI)
        const targetCrank = driftSide > 0 ? Math.PI : 0.0;
        const diff = shortestAngleDiff(crankPhase, targetCrank);
        crankPhase = (crankPhase + diff * (1 - Math.exp(-dt * 9.0)) + Math.PI * 2) % (Math.PI * 2);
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
    const powerPhaseSin = Math.sin(crankPhase);
    const pedalingGate = isPedaling ? 1.0 : THREE.MathUtils.clamp(cadenceRadSec / 3.0, 0, 1);
    const targetSway =
      -powerPhaseSin *
      pedalingGate *
      (1.0 - driftMix * 0.85) *
      (standMix * 0.168 + (1.0 - standMix) * 0.022 * THREE.MathUtils.smoothstep(speed, 2.0, 9.0));
    sprintSway += (targetSway - sprintSway) * (1 - Math.exp(-dt * 14));

    const totalBikeBank = smoothLean + sprintSway;

    // 4. Pelvis & Torso Kinematics (relative to bike frame!)
    const cadenceBobY =
      (0.5 - Math.abs(Math.cos(crankPhase))) * 0.022 * standMix * pedalingGate +
      Math.cos(crankPhase * 2) * 0.006 * (1 - standMix) * pedalingGate;
    const pelvisLiftY = standMix * 0.046 - stopMix * 0.065 - driftMix * 0.024 + cadenceBobY;
    const pelvisShiftZ =
      standMix * 0.165 +
      aeroMix * 0.036 -
      brakeMix * 0.055 -
      driftMix * 0.065 +
      stopMix * 0.12;
    const pelvisShiftX = stopMix * 0.075 - driftSide * 0.035 * driftMix + powerPhaseSin * 0.016 * standMix;

    const basePitch = THREE.MathUtils.lerp(0.52, 0.76, aeroMix);
    const torsoForwardPitch =
      basePitch * (1 - stopMix) +
      0.24 * stopMix +
      standMix * 0.16 -
      brakeMix * 0.12 * (1 - driftMix * 0.65) -
      driftMix * 0.04;

    // Pro cornering, Wiegetritt & flat-track drift counter-stabilization (keep upper body upright over sliding rear!)
    const torsoRollCounter = -(smoothLean * (0.28 + 0.24 * driftMix) + sprintSway * 0.84);

    // Subtle anatomical hip drop & counter-shoulder drive at cadence + drift shoulder counter-twist
    const hipPowerDrop = powerPhaseSin * pedalingGate * (0.042 * (1 - standMix) + 0.065 * standMix);
    const shoulderTwistYaw =
      -powerPhaseSin * pedalingGate * (0.045 * (1 - standMix) + 0.115 * standMix) -
      smoothDriftAngle * 0.22 * driftMix;

    // Eyes locked early into the corner exit (strong head lead into drift exit!)
    const lookIntoTurnYaw = THREE.MathUtils.clamp(
      -smoothSteer * (0.20 + 0.22 * cornerMix) + smoothDriftAngle * 0.42 * driftMix,
      -0.68,
      0.68
    );

    // 5. Handlebar Grip Local Targets: authentic counter-steering into rear-wheel drifts!
    const steerScale = THREE.MathUtils.lerp(0.28, 0.08, THREE.MathUtils.smoothstep(speed, 0.5, 9.5));
    const normalBarYaw = -smoothSteer * steerScale + counterSteerTwitch;
    // Left drift (+smoothDriftAngle) -> front wheel counter-steers RIGHT (-handlebarYaw) pointing down travel vector!
    const driftBarYaw = THREE.MathUtils.clamp(-smoothDriftAngle * 0.64, -0.46, 0.46);
    const handlebarYaw = THREE.MathUtils.lerp(normalBarYaw, driftBarYaw, driftMix);
    const cosH = Math.cos(handlebarYaw);
    const sinH = Math.sin(handlebarYaw);
    const pivZ = BIKE_GEOMETRY.stemPivot.z;
    const rotGrip = (g, target) => {
      const dx = g.x;
      const dz = g.z - pivZ;
      target.set(dx * cosH + dz * sinH, g.y, pivZ - dx * sinH + dz * cosH);
    };
    rotGrip(BIKE_GEOMETRY.gripL, out.gripLocalL);
    rotGrip(BIKE_GEOMETRY.gripR, out.gripLocalR);

    // 6. Pedal / Boot Ankle Local Targets, Pro Ankling & Flat-Track Inside-Foot Drift Dab
    const effortMix = THREE.MathUtils.clamp(standMix * 0.8 + aeroMix * 0.5 + (boosting ? 0.4 : 0), 0, 1);
    let solePitchL = computeProAnklingPitch(leftCrankPhase, effortMix);
    let solePitchR = computeProAnklingPitch(crankPhase, effortMix);

    // Hard braking on level pedals (3 & 9 o'clock): drop both heels (+0.08 rad) to brace against deceleration
    if (brakeMix > 0.05 && !isPedaling && driftMix < 0.2) {
      const braceW = brakeMix * (1.0 - cornerMix);
      solePitchL = THREE.MathUtils.lerp(solePitchL, 0.08, braceW);
      solePitchR = THREE.MathUtils.lerp(solePitchR, 0.08, braceW);
    }

    // During pro cornering / drift: loaded outside foot drops heel (+0.10 rad) to drive weight into tire!
    const effectiveCorner = Math.max(cornerMix, driftMix);
    if (effectiveCorner > 0.02 && !isPedaling) {
      const leftTurn = driftMix > 0.15 ? driftSide > 0 : smoothLean < 0;
      if (leftTurn) {
        solePitchR = THREE.MathUtils.lerp(solePitchR, 0.10, effectiveCorner);
        solePitchL = THREE.MathUtils.lerp(solePitchL, -0.06, effectiveCorner);
      } else {
        solePitchL = THREE.MathUtils.lerp(solePitchL, 0.10, effectiveCorner);
        solePitchR = THREE.MathUtils.lerp(solePitchR, -0.06, effectiveCorner);
      }
    }

    // Compute exact ankle IK targets pivoting the boot's ball cleanly on top of the moving pedals
    sampleCrankAnkleLocal(leftCrankPhase, true, out.ankleLocalL, solePitchL);
    sampleCrankAnkleLocal(crankPhase, false, out.ankleLocalR, solePitchR);

    // Flat-track / MTB inside-foot dab during deep rear-wheel drifts!
    const driftDabW = THREE.MathUtils.smoothstep(driftMix, 0.20, 0.72) * (1.0 - stopMix);
    let driftFootOutL = 0;
    let driftFootOutR = 0;
    if (driftDabW > 0.01 && driftSide !== 0) {
      if (driftSide > 0) {
        // Left drift -> LEFT foot extends low & forward-outward (+X) to catch the slide!
        driftFootOutL = driftDabW;
        _tmpDriftFootAnkle.set(0.40, 0.22, 0.08);
        out.ankleLocalL.lerp(_tmpDriftFootAnkle, driftFootOutL);
        solePitchL = THREE.MathUtils.lerp(solePitchL, 0.12, driftFootOutL);
      } else {
        // Right drift -> RIGHT foot extends low & forward-outward (-X) to catch the slide!
        driftFootOutR = driftDabW;
        _tmpDriftFootAnkle.set(-0.40, 0.22, 0.08);
        out.ankleLocalR.lerp(_tmpDriftFootAnkle, driftFootOutR);
        solePitchR = THREE.MathUtils.lerp(solePitchR, 0.12, driftFootOutR);
      }
    }

    // At standstill: blend left foot smoothly off pedal onto tarmac beside the bike!
    if (stopMix > 0.02) {
      _tmpGroundAnkleL.set(0.34, BIKE_GEOMETRY.ankleAbovePedal + 0.01, -0.14);
      out.ankleLocalL.lerp(_tmpGroundAnkleL, stopMix);
      solePitchL = THREE.MathUtils.lerp(solePitchL, 0.0, stopMix);
    }

    // Inside knee flare toward apex during cornering & drifting
    const insideKneeSide =
      driftMix > 0.15 && driftSide !== 0
        ? driftSide
        : Math.abs(smoothLean) > 0.05
          ? (smoothLean < 0 ? 1 : -1)
          : 0;
    const insideKneeFlare = Math.max(cornerMix * 0.28, driftMix * 0.44);

    out.crankPhase = crankPhase;
    out.leftCrankPhase = leftCrankPhase;
    out.cadenceRpm = Math.round((cadenceRadSec * 60) / (Math.PI * 2));
    out.isPedaling = isPedaling;
    out.standMix = standMix;
    out.aeroMix = aeroMix;
    out.cornerMix = cornerMix;
    out.stopMix = stopMix;
    out.brakeMix = brakeMix;
    out.driftMix = driftMix;
    out.driftAngle = smoothDriftAngle;
    out.driftSide = driftSide;
    out.driftFootOutL = driftFootOutL;
    out.driftFootOutR = driftFootOutR;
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
