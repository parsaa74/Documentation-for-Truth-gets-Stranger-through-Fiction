import * as THREE from 'three/webgpu';
import {
  BIKE_PROFILES,
  computeProAnklingPitch,
  sampleCrankAnkleLocal,
} from './cyclingBiomechanics.js';
import {
  shortestAngleDiff,
  sampleSlopePitch,
} from './npcBehavior.js';

/**
 * Authentic German StVO Cyclist AI, Individual Riding Styles & Exact 3D Analytical Two-Bone IK.
 *
 * Designed for Ludwig-Roselius-Allee's red-brick cycleways (Klinker Radwege, 1.90 m wide):
 *  - Strict red-lane confinement (`[-0.42, +0.38] m` inside `±0.95 m` bricks; zero sidewalk/road drift)
 *  - Rechtsfahrgebot (§ 2 StVO): right-hand lane tracking in lawful travel direction
 *  - StVO Ampel obedience: smooth braking, stop-line queueing, foot-down wait, varied green launch
 *  - § 5 StVO left-side overtaking inside the red lane with Schulterblick, Handzeichen & brass bell
 *  - § 20 StVO caution when passing stopped/boarding BSAG Line 25 buses
 *  - Five individualized cycling styles (speeds, RPM cadences, torso postures, coasting rhythms,
 *    out-of-saddle Wiegetritt surges, elbow flares, and natural visual scanning)
 *  - Exact Law-of-Cosines 3D Two-Bone Arm & Leg IK calibrated to `bike_ebike`, `bike_city`, and `bike_cargo`
 */

const LANE_MIN_RIGHT = -0.42; // Leftmost legal passing position (0.53 m clear of road curb edge)
const LANE_MAX_RIGHT = 0.38;  // Rightmost Rechtsfahrgebot position (0.57 m clear of sidewalk edge)

const LEFT_FINGER_BONES = [
  'index_01_l', 'index_02_l', 'middle_01_l', 'middle_02_l',
  'ring_01_l', 'ring_02_l', 'pinky_01_l', 'pinky_02_l',
];
const RIGHT_FINGER_BONES = [
  'index_01_r', 'index_02_r', 'middle_01_r', 'middle_02_r',
  'ring_01_r', 'ring_02_r', 'pinky_01_r', 'pinky_02_r',
];

/** Five distinctly different German Bremen commuter & leisure cycling archetypes. */
export const CYCLIST_ARCHETYPES = {
  sporty_ebike: {
    label: 'Sportliche Pendlerin (Fast Aero E-Bike)',
    baseSpeed: 7.55,          // ~27.2 km/h brisk fast e-bike commuter
    paceDrift: 0.38,
    minRpm: 76,
    cruiseRpm: 94,
    sprintRpm: 106,
    accelRate: 2.85,
    brakeRate: 5.8,
    reactionDelay: 0.28,      // Crisp Ampel green reaction
    laneBiasRight: 0.10,      // Rides briskly near center-right
    wanderAmp: 0.018,
    wanderFreq: 0.34,
    torsoPitchCruise: 0.66,   // Low athletic forward lean (keeps wrists flush on e-bike grips)
    torsoPitchStop: 0.34,
    elbowOut: 0.16,           // Narrow tucked aero elbows
    elbowDown: -0.84,
    elbowBack: -0.44,
    effortMix: 0.72,
    cadenceRockMul: 0.75,     // Quiet pro core, subtle rock
    hipDropMul: 0.85,
    pedalBurstMin: 9.0,
    pedalBurstMax: 15.0,
    coastMin: 1.0,
    coastMax: 2.0,
    usesWiegetritt: true,     // Rises out of saddle on Ampel launch & accelerations
    wiegetrittDur: 1.85,
    usesHandSignals: false,   // Keeps both hands tucked on bars at speed, uses crisp Schulterblick
    curiosity: 0.28,          // Focused road gaze
    bellEarliness: 12.5,
    bellPitchMul: 1.18,       // Crisp high-pitched modern mini ping bell
  },
  brisk_commuter: {
    label: 'Alltagsradlerin (Urban Trekking Commuter)',
    baseSpeed: 5.35,          // ~19.3 km/h classic German city commute
    paceDrift: 0.30,
    minRpm: 62,
    cruiseRpm: 78,
    sprintRpm: 88,
    accelRate: 2.15,
    brakeRate: 5.2,
    reactionDelay: 0.54,
    laneBiasRight: 0.20,      // Respectful Rechtsfahrgebot
    wanderAmp: 0.030,
    wanderFreq: 0.27,
    torsoPitchCruise: 0.42,   // Balanced everyday city-trekking posture
    torsoPitchStop: 0.24,
    elbowOut: 0.27,
    elbowDown: -0.74,
    elbowBack: -0.46,
    effortMix: 0.42,
    cadenceRockMul: 1.0,
    hipDropMul: 1.0,
    pedalBurstMin: 5.5,
    pedalBurstMax: 8.5,
    coastMin: 2.2,
    coastMax: 3.8,
    usesWiegetritt: false,
    wiegetrittDur: 0,
    usesHandSignals: true,    // Classic German Handzeichen when pulling left to pass!
    curiosity: 0.55,
    bellEarliness: 14.0,
    bellPitchMul: 1.0,        // Classic Bremen brass city bell
  },
  lastenrad_hauler: {
    label: 'Lastenrad-Fahrer (Steady Cargo Bakfiets)',
    baseSpeed: 3.85,          // ~13.9 km/h steady cargo haul
    paceDrift: 0.22,
    minRpm: 48,
    cruiseRpm: 60,
    sprintRpm: 68,
    accelRate: 1.45,
    brakeRate: 4.4,
    reactionDelay: 0.84,      // Heavy bike, calm patient launch
    laneBiasRight: 0.28,      // Hugs right side of red bricks so faster bikes can pass cleanly
    wanderAmp: 0.022,
    wanderFreq: 0.22,
    torsoPitchCruise: 0.44,   // Forward-leaning Dutch Bakfiets reach onto swept leather grips
    torsoPitchStop: 0.32,
    elbowOut: 0.36,           // Wide relaxed swept leather grips
    elbowDown: -0.68,
    elbowBack: -0.42,
    effortMix: 0.58,
    cadenceRockMul: 1.55,     // Pronounced low-cadence mashing shoulder/torso rock!
    hipDropMul: 1.35,
    pedalBurstMin: 7.0,
    pedalBurstMax: 12.0,
    coastMin: 1.4,
    coastMax: 2.4,
    usesWiegetritt: false,
    wiegetrittDur: 0,
    usesHandSignals: true,
    curiosity: 0.72,          // Friendly glances toward park, bus stop & pedestrians
    bellEarliness: 15.0,
    bellPitchMul: 0.78,       // Deep resonant classic Bakfiets / Lastenrad ding-dong bell
  },
  relaxed_cruiser: {
    label: 'Gemütliche Radlerin (Leisurely Upright Cruiser)',
    baseSpeed: 4.15,          // ~14.9 km/h relaxed Bremen park ride
    paceDrift: 0.36,
    minRpm: 48,
    cruiseRpm: 62,
    sprintRpm: 72,
    accelRate: 1.60,
    brakeRate: 4.6,
    reactionDelay: 0.94,      // Unhurried start at green Ampel
    laneBiasRight: 0.25,
    wanderAmp: 0.045,         // Gentle organic lazy sway inside her right half
    wanderFreq: 0.19,
    torsoPitchCruise: 0.29,   // Upright, open-chest sightseeing posture with hands squarely on grips
    torsoPitchStop: 0.20,
    elbowOut: 0.30,
    elbowDown: -0.66,
    elbowBack: -0.44,
    effortMix: 0.22,
    cadenceRockMul: 0.85,
    hipDropMul: 0.9,
    pedalBurstMin: 3.5,       // Loves coasting! Short lazy strokes then long glide
    pedalBurstMax: 5.5,
    coastMin: 2.8,
    coastMax: 4.8,
    usesWiegetritt: false,
    wiegetrittDur: 0,
    usesHandSignals: true,
    curiosity: 0.92,          // Looks around at trees, hotel, passers-by & sky
    bellEarliness: 13.5,
    bellPitchMul: 0.92,       // Warm mellow Hollandrad brass chime
  },
  grinder_trekking: {
    label: 'Zügiger Sport-Pendler (High-Torque Fitness Grinder)',
    baseSpeed: 6.75,          // ~24.3 km/h strong athletic pace
    paceDrift: 0.34,
    minRpm: 66,
    cruiseRpm: 84,
    sprintRpm: 96,
    accelRate: 2.65,
    brakeRate: 5.6,
    reactionDelay: 0.36,
    laneBiasRight: 0.14,
    wanderAmp: 0.024,
    wanderFreq: 0.31,
    torsoPitchCruise: 0.56,   // Forward flat-bar fitness lean
    torsoPitchStop: 0.28,
    elbowOut: 0.34,           // Noticeably flared athletic flat-bar elbows
    elbowDown: -0.72,
    elbowBack: -0.40,
    effortMix: 0.68,
    cadenceRockMul: 1.42,     // Noticeable rhythmic upper-body power mash
    hipDropMul: 1.25,
    pedalBurstMin: 8.0,
    pedalBurstMax: 13.0,
    coastMin: 1.2,
    coastMax: 2.2,
    usesWiegetritt: true,     // Energetic standing bursts from Ampel & after passes
    wiegetrittDur: 2.1,
    usesHandSignals: false,
    curiosity: 0.42,
    bellEarliness: 13.0,
    bellPitchMul: 1.10,       // Bright crisp trekking bell
  },
};

/** Compute shortest forward arc distance on a closed loop sampler from `fromDist` to `toDist`. */
function forwardArcDist(fromDist, toDist, totalLen) {
  return ((toDist - fromDist) % totalLen + totalLen) % totalLen;
}

/** Precompute exact arc distance on a red-brick cycleway sampler closest to `(tx, tz)`. */
export function findNearestArcDist(sampler, tx, tz) {
  let bestS = 0;
  let bestD2 = Infinity;
  const step = 1.5;
  for (let s = 0; s < sampler.totalLen; s += step) {
    const p = sampler.sample(s);
    const d2 = (p.x - tx) * (p.x - tx) + (p.z - tz) * (p.z - tz);
    if (d2 < bestD2) {
      bestD2 = d2;
      bestS = s;
    }
  }
  // Refine ±2 m at 0.25 m resolution
  let refinedS = bestS;
  for (let ds = -2.0; ds <= 2.0; ds += 0.25) {
    const s = ((bestS + ds) % sampler.totalLen + sampler.totalLen) % sampler.totalLen;
    const p = sampler.sample(s);
    const d2 = (p.x - tx) * (p.x - tx) + (p.z - tz) * (p.z - tz);
    if (d2 < bestD2) {
      bestD2 = d2;
      refinedS = s;
    }
  }
  return refinedS;
}

/** Initialize a rich, individualized German StVO cyclist runtime state object. */
export function createCyclistState(def, sampler, signalStopDist, bike, sampleH) {
  const profile = CYCLIST_ARCHETYPES[def.archetype] || CYCLIST_ARCHETYPES.brisk_commuter;
  const bikeGeom = BIKE_PROFILES[def.bikeKey] || BIKE_PROFILES.city;
  const initDist = ((def.dist % sampler.totalLen) + sampler.totalLen) % sampler.totalLen;
  const p0 = sampler.sample(initDist);
  const rightX0 = -Math.cos(p0.yaw);
  const rightZ0 = Math.sin(p0.yaw);
  const initLat = THREE.MathUtils.clamp(profile.laneBiasRight, LANE_MIN_RIGHT, LANE_MAX_RIGHT);
  const wx = p0.x + rightX0 * initLat;
  const wz = p0.z + rightZ0 * initLat;
  const wy = sampleH(wx, wz);

  const seed = def.phase ?? 0.5;
  const startSpeed = profile.baseSpeed * (0.92 + 0.14 * ((Math.sin(seed * 7.3) + 1) * 0.5));

  bike.root.position.set(wx, wy, wz);
  bike.root.rotation.set(0, p0.yaw, 0);

  return {
    id: def.id,
    laneId: def.laneId,
    bikeKey: def.bikeKey,
    bikeGeom,
    archetype: def.archetype,
    profile,
    sampler,
    signalStopDist,
    bike,
    phase: seed,
    dist: initDist,
    x: wx,
    z: wz,
    yaw: p0.yaw,
    pathYaw: p0.yaw,
    prevYaw: p0.yaw,
    baseSpeed: profile.baseSpeed,
    speed: startSpeed,
    curSpeed: startSpeed,
    prevSpeed: startSpeed,
    smoothAccel: 0,
    // Strict red-lane lateral coordinate (+ = right toward sidewalk, - = left toward curb)
    smoothLatRight: initLat,
    latVelRight: 0,
    smoothRoll: 0,
    smoothSlope: 0,
    smoothBrakeDive: 0,
    smoothYawRate: 0,
    // StVO traffic state machine
    yieldState: 'cruise',     // 'cruise' | 'overtake_check' | 'overtake' | 'traffic_light' | 'bus_caution' | 'yielding' | 'stopped'
    overtakePhase: 'none',    // 'none' | 'check' | 'passing'
    overtakeTimer: 0,
    overtakeTargetRef: null,
    courtesyYieldRight: 0,    // Gently hugs outer right edge when hearing a passing bell
    greenLaunchTimer: 0,
    wasStoppedAtLight: false,
    bellCooldown: 0,
    // Biomechanical & pedaling state
    crankPhase: (seed * 2.1) % (Math.PI * 2),
    cadenceRadSec: (profile.cruiseRpm * Math.PI * 2) / 60,
    pedalMode: 'pedal',       // 'pedal' | 'coast'
    pedalModeTimer: profile.pedalBurstMin + ((Math.sin(seed * 4.1) * 0.5 + 0.5) * (profile.pedalBurstMax - profile.pedalBurstMin)),
    standMix: 0,
    wiegetrittTimer: 0,
    stopMix: 0,
    brakeMix: 0,
    cornerMix: 0,
    sprintSway: 0,
    cornerLean: 0,
    totalBikeBank: 0,
    handSignalLeft: 0,
    // Gaze & curiosity
    lookYaw: 0,
    lookPitch: 0,
    glanceTimer: 2.0 + seed * 1.7,
    glanceHoldYaw: 0,
    glanceHoldPitch: 0,
    // Kinematics readout for telemetry
    cadenceRpm: profile.cruiseRpm,
    isPedaling: true,
    isBraking: false,
  };
}

/**
 * Step a German StVO cyclist's navigation, Ampel obedience, bus-stop caution,
 * left-side red-lane overtaking, and organic pedaling/coasting state machine.
 */
export function stepGermanCyclist(
  c,
  allCyclists,
  dt,
  nowSec,
  sampleH,
  weatherState,
  ecosystem,
  audioHooks,
  playerPos
) {
  const prof = c.profile;
  const totalLen = c.sampler.totalLen;
  if (c.bellCooldown > 0) c.bellCooldown = Math.max(0, c.bellCooldown - dt);
  if (c.courtesyYieldRight > 0) c.courtesyYieldRight = Math.max(0, c.courtesyYieldRight - dt * 0.35);

  const rain = weatherState?.rainStrength ?? 0;
  const snow = weatherState?.snowCover ?? 0;
  const wind = weatherState?.windStrength ?? 0.35;
  const weatherMul = THREE.MathUtils.clamp(1.0 - rain * 0.18 - snow * 0.28 - Math.max(0, wind - 0.65) * 0.08, 0.56, 1.0);

  // Subtle organic human pace undulation + real terrain grade effect (never constant robot speed!)
  const paceWave = Math.sin(nowSec * 0.22 + c.phase * 3.1) * 0.65 + Math.sin(nowSec * 0.09 + c.phase * 1.7) * 0.35;
  const gradeMul = THREE.MathUtils.clamp(1.0 - c.smoothSlope * 1.35, 0.76, 1.12);
  const freeSpd = Math.max(2.2, (prof.baseSpeed + paceWave * prof.paceDrift) * weatherMul * gradeMul);

  let targetSpeed = freeSpd;
  let targetLatRight = prof.laneBiasRight
    + Math.sin(nowSec * prof.wanderFreq * Math.PI * 2 + c.phase * 5.3) * prof.wanderAmp
    + c.courtesyYieldRight * 0.10;
  let nextState = 'cruise';
  let hardStopGap = Infinity;
  let wantShoulderCheckLeft = false;
  let wantHandSignalLeft = false;
  let lookYawOverride = null;
  let lookPitchOverride = 0;

  // -------------------------------------------------------------------------
  // 1. German StVO Ampel (Traffic Light) Obedience at Main Entrance (x ~ -136)
  // -------------------------------------------------------------------------
  const sig = ecosystem?.signalState;
  const signalShouldStop = Boolean(sig?.lraShouldStop);
  const distToSignal = forwardArcDist(c.dist, c.signalStopDist, totalLen);
  let stoppingForSignal = false;

  if (signalShouldStop) {
    const stopHorizon = Math.min(34.0, Math.max(18.0, (c.curSpeed * c.curSpeed) / 3.0 + 7.0));
    // On amber, commit cleanly through only if too close to stop comfortably; on red/red_amber always stop if ahead of line
    const minStopDist = sig.lraPhase === 'amber'
      ? Math.max(1.5, (c.curSpeed * c.curSpeed) / (prof.brakeRate * 1.35))
      : 0.4;
    if (distToSignal <= stopHorizon && (distToSignal >= minStopDist || c.curSpeed < 2.2)) {
      stoppingForSignal = true;
      const netStopGap = Math.max(0, distToSignal - 1.15);
      const sigSpd = netStopGap <= 0.15 ? 0 : Math.sqrt(2 * (prof.brakeRate * 0.48) * netStopGap);
      if (sigSpd < targetSpeed) {
        targetSpeed = sigSpd;
        nextState = 'traffic_light';
      }
      if (distToSignal <= 2.4 && c.curSpeed < 0.6) {
        targetSpeed = 0;
        nextState = 'traffic_light';
        c.wasStoppedAtLight = true;
        c.greenLaunchTimer = prof.reactionDelay;
      }
      if (distToSignal < 14.0) {
        // Glance up-left toward overhead Ampel signal head above carriageway!
        lookYawOverride = 0.16;
        lookPitchOverride = 0.18;
      }
    }
  } else if (c.wasStoppedAtLight) {
    // Authentic individualized human green-light reaction latency & launch surge
    if (c.greenLaunchTimer > 0) {
      c.greenLaunchTimer = Math.max(0, c.greenLaunchTimer - dt);
      targetSpeed = 0;
      nextState = 'traffic_light';
      lookYawOverride = 0.10;
      lookPitchOverride = 0.12;
    } else {
      c.wasStoppedAtLight = false;
      if (prof.usesWiegetritt) {
        c.wiegetrittTimer = prof.wiegetrittDur;
      }
      c.pedalMode = 'pedal';
      c.pedalModeTimer = prof.pedalBurstMax;
    }
  }

  // -------------------------------------------------------------------------
  // 2. Same-Lane German Cyclist Following, Red-Light Queueing & § 5 Left Overtake
  // -------------------------------------------------------------------------
  let nearestSameLaneAhead = null;
  let nearestAheadArc = Infinity;
  let leftPassingBusy = false;

  for (let i = 0; i < allCyclists.length; i++) {
    const other = allCyclists[i];
    if (other === c || other.laneId !== c.laneId) continue;
    const ahead = forwardArcDist(c.dist, other.dist, totalLen);
    const behind = forwardArcDist(other.dist, c.dist, totalLen);
    if (ahead > 0.1 && ahead < 24.0 && ahead < nearestAheadArc) {
      nearestAheadArc = ahead;
      nearestSameLaneAhead = other;
    }
    // Check if another faster cyclist is already occupying the left passing line alongside/just behind us
    if ((ahead < 7.5 || behind < 9.5) && other.smoothLatRight < -0.10) {
      leftPassingBusy = true;
    }
  }

  const nearSignalZone = distToSignal < 28.0 || distToSignal > totalLen - 12.0;

  if (c.overtakePhase === 'check') {
    const target = c.overtakeTargetRef;
    const ahead = target ? forwardArcDist(c.dist, target.dist, totalLen) : Infinity;
    if (!target || stoppingForSignal || nearSignalZone || leftPassingBusy || ahead > 18.0 || ahead < 1.2) {
      c.overtakePhase = 'none';
      c.overtakeTargetRef = null;
    } else {
      c.overtakeTimer -= dt;
      wantShoulderCheckLeft = true;
      wantHandSignalLeft = prof.usesHandSignals;
      nextState = 'overtake_check';
      // Match pace calmly while checking left shoulder so we never rear-end before pulling out
      if (ahead < 4.5) {
        targetSpeed = Math.min(targetSpeed, Math.max(1.2, target.curSpeed + 0.25));
      }
      if (c.overtakeTimer <= 0) {
        c.overtakePhase = 'passing';
        c.overtakeTimer = 6.5;
        // Polite German bell if close, nudging slower cyclist smoothly rightward inside the red lane
        if (ahead < 9.0 && c.bellCooldown <= 0) {
          c.bellCooldown = 6.0;
          const cy = sampleH(c.x, c.z);
          audioHooks?.playBell?.({ x: c.x, y: cy + 1.1, z: c.z }, prof.bellPitchMul ?? 1.0);
          ecosystem?.emitStimulus('bike_bell', c.x, c.z, 13.0, 0.72, 1.8);
          if (ecosystem) ecosystem.stats.totalCyclistBells++;
          target.courtesyYieldRight = 1.0;
        }
      }
    }
  } else if (c.overtakePhase === 'passing') {
    const target = c.overtakeTargetRef;
    const behind = target ? forwardArcDist(target.dist, c.dist, totalLen) : Infinity;
    const ahead = target ? forwardArcDist(c.dist, target.dist, totalLen) : Infinity;
    c.overtakeTimer -= dt;
    if (!target || stoppingForSignal || c.overtakeTimer <= 0 || (behind > 4.2 && behind < 80.0)) {
      c.overtakePhase = 'none';
      c.overtakeTargetRef = null;
      // Optional brief Wiegetritt surge back to cruise after clean overtake for sporty riders
      if (prof.usesWiegetritt && !stoppingForSignal) {
        c.wiegetrittTimer = Math.max(c.wiegetrittTimer, 1.0);
      }
    } else {
      // Pass strictly on the LEFT inside the red-brick Radweg (-0.40 m is 0.55 m clear of curb!)
      targetLatRight = -0.40;
      targetSpeed = Math.min(freeSpd + 0.65, prof.baseSpeed * weatherMul + 0.85);
      nextState = 'overtake';
      // Gently ask target to keep right while we pass alongside
      if (ahead < 5.0 || behind < 4.5) {
        target.courtesyYieldRight = Math.max(target.courtesyYieldRight, 0.85);
      }
      // Subtle courtesy glance right (-yaw = rider's right) while passing alongside
      if (ahead < 2.2 || behind < 1.8) {
        lookYawOverride = -0.26;
      }
    }
  } else if (nearestSameLaneAhead) {
    const other = nearestSameLaneAhead;
    const otherStopped = other.curSpeed < 0.7 || other.yieldState === 'traffic_light' || other.yieldState === 'stopped';
    const wantToPass =
      !stoppingForSignal &&
      !nearSignalZone &&
      !otherStopped &&
      !leftPassingBusy &&
      nearestAheadArc < 13.5 &&
      nearestAheadArc > 2.2 &&
      freeSpd > other.curSpeed + 0.55;

    if (wantToPass) {
      c.overtakePhase = 'check';
      c.overtakeTargetRef = other;
      c.overtakeTimer = 0.55;
      wantShoulderCheckLeft = true;
      wantHandSignalLeft = prof.usesHandSignals;
      nextState = 'overtake_check';
    } else if (nearestAheadArc < 11.0) {
      // Queue cleanly behind slower or red-light-stopped cyclist with safe spacing (zero bike clipping!)
      const minSpacing = other.bikeKey === 'cargo' || c.bikeKey === 'cargo' ? 3.1 : 2.55;
      const gap = Math.max(0, nearestAheadArc - minSpacing);
      hardStopGap = Math.min(hardStopGap, gap);
      const followSpd = gap <= 0.15
        ? Math.min(other.curSpeed, 0)
        : Math.min(freeSpd, other.curSpeed + Math.sqrt(2 * 2.4 * gap));
      if (followSpd < targetSpeed) {
        targetSpeed = followSpd;
        nextState = other.yieldState === 'traffic_light' ? 'traffic_light' : (followSpd < 0.35 ? 'stopped' : 'yielding');
      }
    }
  }

  // -------------------------------------------------------------------------
  // 3. StVO § 20 Caution Beside Stopped/Boarding BSAG Line 25 Buses
  // -------------------------------------------------------------------------
  if (ecosystem && !stoppingForSignal) {
    const vehs = ecosystem.getVehicles();
    for (let i = 0; i < vehs.count; i++) {
      const v = vehs.list[i];
      if (v.halfL < 5.0 || v.speed > 1.8) continue;
      const dx = v.x - c.x;
      const dz = v.z - c.z;
      const d = Math.hypot(dx, dz);
      if (d < 13.0) {
        // Bus stopped at Haltestelle right beside our red bike lane -> slow down to careful pace!
        const fwdX = Math.sin(c.yaw);
        const fwdZ = Math.cos(c.yaw);
        const aheadBus = dx * fwdX + dz * fwdZ;
        if (aheadBus > -6.5 && aheadBus < 12.5) {
          const cautionSpd = Math.min(targetSpeed, 2.45);
          if (cautionSpd < targetSpeed) {
            targetSpeed = cautionSpd;
            if (nextState === 'cruise') nextState = 'bus_caution';
          }
          if (lookYawOverride === null) {
            const toBus = Math.atan2(dx, dz);
            lookYawOverride = THREE.MathUtils.clamp(shortestAngleDiff(c.yaw, toBus) * 0.55, -0.65, 0.65);
          }
          break;
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 4. Red-Brick Corridor Perception (Strictly 0.72 m half-width inside red bricks!)
  //    Never swerves onto sidewalk or car road — rings bell & yields cleanly on the red lane!
  // -------------------------------------------------------------------------
  if (ecosystem) {
    const hit = ecosystem.queryForwardCorridor(c.x, c.z, c.yaw, 16.5, 0.72, {
      excludeRef: c,
      ownHalfL: c.bikeKey === 'cargo' ? 1.25 : 0.92,
      checkVehicles: true,
      checkPedestrians: true,
      checkCyclists: false, // Same-lane cyclists are handled precisely via arc-length above!
      checkPlayer: true,
      sameLaneOnly: false,
      predictSec: 0.65,
    });

    if (hit.blocked) {
      const isVehicle = hit.obstacleKind === 'vehicle' || hit.obstacleKind === 'bus';
      // Only treat vehicles that are actually encroaching across the red lane corridor
      const gap = hit.minGap;
      hardStopGap = Math.min(hardStopGap, gap);

      if (!isVehicle && gap > 2.8 && gap < prof.bellEarliness && c.curSpeed > 1.5 && c.bellCooldown <= 0) {
        c.bellCooldown = 4.6;
        const cy = sampleH(c.x, c.z);
        audioHooks?.playBell?.({ x: c.x, y: cy + 1.1, z: c.z }, prof.bellPitchMul ?? 1.0);
        ecosystem.emitStimulus('bike_bell', c.x, c.z, 15.0, 0.95, 2.2);
        ecosystem.stats.totalCyclistBells++;
      }

      // If obstacle leaves room on the LEFT inside the red bricks, shift strictly within [-0.42, +0.38];
      // otherwise brake politely to a full standstill inside the red lane!
      const canPassInsideRed =
        !isVehicle &&
        !stoppingForSignal &&
        gap > 2.4 &&
        Math.abs(hit.lateralOffset) > 0.36;

      if (canPassInsideRed) {
        // hit.lateralOffset uses ecosystem right=(cos, -sin) which is cyclist-LEFT!
        // Positive lateralOffset = obstacle is toward curb/left -> pass right (+0.34); negative -> pass left (-0.38)
        targetLatRight = hit.lateralOffset >= 0 ? 0.34 : -0.38;
        targetSpeed = Math.min(targetSpeed, Math.max(2.0, freeSpd * 0.62));
        nextState = 'yielding';
      } else {
        const margin = isVehicle ? 2.6 : 1.75;
        const netGap = Math.max(0, gap - margin);
        const obsSpd = netGap <= 0.12 ? 0 : Math.sqrt(2 * (prof.brakeRate * 0.65) * netGap);
        if (obsSpd < targetSpeed) {
          targetSpeed = obsSpd;
          nextState = obsSpd < 0.35 ? 'stopped' : 'yielding';
        }
      }

      const toObs = Math.atan2(hit.obstacleX - c.x, hit.obstacleZ - c.z);
      lookYawOverride = THREE.MathUtils.clamp(shortestAngleDiff(c.yaw, toObs), -0.82, 0.82);
    }
  }

  // -------------------------------------------------------------------------
  // 5. Longitudinal Kinematics, Lateral Red-Lane Clamp & Physical Banking
  // -------------------------------------------------------------------------
  c.prevSpeed = c.curSpeed;
  if (targetSpeed < c.curSpeed) {
    c.curSpeed = Math.max(targetSpeed, c.curSpeed - prof.brakeRate * dt);
  } else {
    c.curSpeed = Math.min(targetSpeed, c.curSpeed + prof.accelRate * dt);
  }
  if (hardStopGap <= 1.45 && nextState !== 'overtake') {
    c.curSpeed = 0;
    if (nextState !== 'traffic_light') nextState = 'stopped';
  }
  c.isBraking = targetSpeed < c.curSpeed - 0.35 || (nextState === 'traffic_light' && c.curSpeed > 0.25);

  const instAccel = THREE.MathUtils.clamp((c.curSpeed - c.prevSpeed) / Math.max(0.008, dt), -8, 6);
  c.smoothAccel += (instAccel - c.smoothAccel) * (1 - Math.exp(-dt * 7.5));

  // HARD CLAMP lateral offset strictly inside the red-brick Radweg!
  targetLatRight = THREE.MathUtils.clamp(targetLatRight, LANE_MIN_RIGHT, LANE_MAX_RIGHT);
  const prevLat = c.smoothLatRight;
  const latResp = nextState === 'overtake' ? 3.8 : 2.8;
  c.smoothLatRight = THREE.MathUtils.clamp(
    c.smoothLatRight + (targetLatRight - c.smoothLatRight) * (1 - Math.exp(-dt * latResp)),
    LANE_MIN_RIGHT,
    LANE_MAX_RIGHT
  );
  c.latVelRight = (c.smoothLatRight - prevLat) / Math.max(0.006, dt);

  // Advance arc distance smoothly along the exact red-brick cycleway centerline
  c.dist = (c.dist + c.curSpeed * dt) % totalLen;
  const p = c.sampler.sample(c.dist);
  const pAhead = c.sampler.sample(c.dist + Math.max(3.5, c.curSpeed * 0.75));
  const pathCurvYaw = shortestAngleDiff(p.yaw, pAhead.yaw);

  // Exact sidewalk-right unit vector: right = (-cos(yaw), +sin(yaw))
  const rightX = -Math.cos(p.yaw);
  const rightZ = Math.sin(p.yaw);
  c.x = p.x + rightX * c.smoothLatRight;
  c.z = p.z + rightZ * c.smoothLatRight;

  // Smooth natural heading following spline tangent + lateral shift angle
  const swerveYaw = c.curSpeed > 0.55
    ? THREE.MathUtils.clamp(-Math.atan2(c.latVelRight, c.curSpeed) * 0.65, -0.22, 0.22)
    : 0;
  c.prevYaw = c.yaw;
  const desiredYaw = p.yaw + swerveYaw;
  c.yaw += shortestAngleDiff(c.yaw, desiredYaw) * (1 - Math.exp(-dt * 11.0));
  c.pathYaw = p.yaw;

  const instYawRate = shortestAngleDiff(c.prevYaw, c.yaw) / Math.max(0.008, dt);
  c.smoothYawRate += (THREE.MathUtils.clamp(instYawRate, -2.5, 2.5) - c.smoothYawRate) * (1 - Math.exp(-dt * 7.0));

  // Sample actual paved cycleway slope pitch (+ = uphill nose up -> negative Three.js rotX)
  const rawGrade = sampleSlopePitch(c.x, c.z, c.yaw, sampleH);
  c.smoothSlope += (rawGrade - c.smoothSlope) * (1 - Math.exp(-dt * 6.5));

  c.yieldState = nextState;
  c.speed = c.curSpeed;
  if (ecosystem && nextState !== 'cruise') {
    ecosystem.stats.yieldingCyclists++;
  }

  // -------------------------------------------------------------------------
  // 6. Individualized Biomechanical Pedaling, Coasting, Wiegetritt & Gaze Engine
  // -------------------------------------------------------------------------
  const targetStop = 1.0 - THREE.MathUtils.smoothstep(c.curSpeed, 0.18, 1.25);
  c.stopMix += (targetStop - c.stopMix) * (1 - Math.exp(-dt * 8.0));

  const targetBrake = c.isBraking && c.curSpeed > 0.45 ? 1.0 : 0.0;
  c.brakeMix += (targetBrake - c.brakeMix) * (1 - Math.exp(-dt * 9.5));

  // Cornering lean from real spline curvature + lateral passing movement
  // In Three.js (+Z fwd, +X left): rotation.z > 0 leans RIGHT, rotation.z < 0 leans LEFT.
  // Turning left (pathCurvYaw > 0 or smoothYawRate > 0) -> lean LEFT (negative roll)
  const rawCornerLean = THREE.MathUtils.clamp(
    (-c.smoothYawRate * c.curSpeed * 0.032 - pathCurvYaw * c.curSpeed * 0.025) * (1 - c.stopMix),
    -0.22,
    0.22
  );
  c.cornerLean += (rawCornerLean - c.cornerLean) * (1 - Math.exp(-dt * 8.0));
  const targetCornerMix = THREE.MathUtils.smoothstep(Math.abs(c.cornerLean), 0.06, 0.16) * (1 - c.stopMix);
  c.cornerMix += (targetCornerMix - c.cornerMix) * (1 - Math.exp(-dt * 7.0));

  // Hand signal smooth envelope (left-arm StVO Handzeichen)
  const targetHandSig = wantHandSignalLeft && c.stopMix < 0.3 ? 1.0 : 0.0;
  c.handSignalLeft += (targetHandSig - c.handSignalLeft) * (1 - Math.exp(-dt * 8.5));

  // Organic pedal-burst vs freewheel-coast switching!
  if (c.stopMix > 0.45 || c.isBraking || c.yieldState === 'bus_caution') {
    c.pedalMode = 'coast';
  } else {
    c.pedalModeTimer -= dt;
    const uphillNeed = c.smoothSlope > 0.022;
    const accelNeed = c.smoothAccel > 0.45 || c.curSpeed < freeSpd * 0.86 || nextState === 'overtake';
    if (uphillNeed || accelNeed) {
      c.pedalMode = 'pedal';
      c.pedalModeTimer = Math.max(c.pedalModeTimer, 2.5);
    } else if (c.pedalModeTimer <= 0) {
      if (c.pedalMode === 'pedal') {
        c.pedalMode = 'coast';
        const r = Math.sin(nowSec * 3.7 + c.phase * 11.3) * 0.5 + 0.5;
        c.pedalModeTimer = THREE.MathUtils.lerp(prof.coastMin, prof.coastMax, r);
      } else {
        c.pedalMode = 'pedal';
        const r = Math.cos(nowSec * 2.9 + c.phase * 7.7) * 0.5 + 0.5;
        c.pedalModeTimer = THREE.MathUtils.lerp(prof.pedalBurstMin, prof.pedalBurstMax, r);
      }
    }
  }

  // Out-of-saddle Wiegetritt timer for sporty & grinder archetypes on launches / climbs
  if (c.wiegetrittTimer > 0) {
    c.wiegetrittTimer = Math.max(0, c.wiegetrittTimer - dt);
  }
  const wantsStand =
    prof.usesWiegetritt &&
    !c.isBraking &&
    c.stopMix < 0.20 &&
    c.cornerMix < 0.35 &&
    c.handSignalLeft < 0.1 &&
    (c.wiegetrittTimer > 0 || (c.smoothAccel > 1.15 && c.curSpeed > 1.2 && c.curSpeed < freeSpd * 0.92));
  c.standMix += ((wantsStand ? 1.0 : 0.0) - c.standMix) * (1 - Math.exp(-dt * 6.0));

  // Advance crank phase authentically (pedaling vs freewheel indexing!)
  const isPedaling = c.pedalMode === 'pedal' && c.stopMix < 0.45 && !c.isBraking && c.curSpeed > 0.25;
  c.isPedaling = isPedaling;
  if (isPedaling) {
    const spdNorm = THREE.MathUtils.smoothstep(c.curSpeed, 0.8, prof.baseSpeed);
    const overtakeBonus = nextState === 'overtake' ? (prof.sprintRpm - prof.cruiseRpm) * 0.7 : 0;
    const targetRpm = (THREE.MathUtils.lerp(prof.minRpm, prof.cruiseRpm, spdNorm) + overtakeBonus) * (1.0 - c.standMix * 0.12);
    const targetRad = (targetRpm * Math.PI * 2) / 60;
    c.cadenceRadSec += (targetRad - c.cadenceRadSec) * (1 - Math.exp(-dt * 6.5));
    c.crankPhase = (c.crankPhase + c.cadenceRadSec * dt) % (Math.PI * 2);
  } else {
    c.cadenceRadSec *= Math.exp(-dt * 6.5);
    c.crankPhase = (c.crankPhase + c.cadenceRadSec * dt) % (Math.PI * 2);
    if (c.stopMix > 0.35) {
      // Ready-to-launch 2 o'clock right pedal while left foot plants flat on red bricks!
      const diff = shortestAngleDiff(c.crankPhase, Math.PI * 0.38);
      c.crankPhase = (c.crankPhase + diff * (1 - Math.exp(-dt * 4.5)) + Math.PI * 2) % (Math.PI * 2);
    } else if (c.cornerMix > 0.22) {
      // Outside foot down at 6 o'clock during corners
      const targetCrank = c.cornerLean < 0 ? Math.PI : 0.0;
      const diff = shortestAngleDiff(c.crankPhase, targetCrank);
      c.crankPhase = (c.crankPhase + diff * (1 - Math.exp(-dt * 6.0)) + Math.PI * 2) % (Math.PI * 2);
    } else {
      // Coasting straight -> settle smoothly onto comfortable level pedals (3 & 9 o'clock)
      const dA = shortestAngleDiff(c.crankPhase, Math.PI * 0.5);
      const dB = shortestAngleDiff(c.crankPhase, Math.PI * 1.5);
      const diff = Math.abs(dA) < Math.abs(dB) ? dA : dB;
      c.crankPhase = (c.crankPhase + diff * (1 - Math.exp(-dt * 3.8)) + Math.PI * 2) % (Math.PI * 2);
    }
  }
  c.cadenceRpm = Math.round((c.cadenceRadSec * 60) / (Math.PI * 2));

  // Counter-phase rhythmic cadence sway (stronger during Wiegetritt & heavy low-cadence cargo mashing)
  const powerSin = Math.sin(c.crankPhase);
  const pedGate = isPedaling ? 1.0 : THREE.MathUtils.clamp(c.cadenceRadSec / 3.0, 0, 1);
  const targetSway = -powerSin * pedGate * (c.standMix * 0.145 + (1 - c.standMix) * 0.018 * prof.cadenceRockMul);
  c.sprintSway += (targetSway - c.sprintSway) * (1 - Math.exp(-dt * 12.0));

  // Slight left kickstand/foot-down lean when stopped at red light (-0.085 rad = leans toward planted left foot!)
  const stopTiltLeft = -0.085 * c.stopMix;
  c.totalBikeBank = c.cornerLean + c.sprintSway + stopTiltLeft;

  // Subtle front-fork braking nose-dive
  const targetDive = c.brakeMix * 0.032;
  c.smoothBrakeDive += (targetDive - c.smoothBrakeDive) * (1 - Math.exp(-dt * 9.0));

  // -------------------------------------------------------------------------
  // 7. Living Gaze: Schulterblick, Ampel check, Acoustic Stimuli & Curiosity
  // -------------------------------------------------------------------------
  let targetLookYaw = 0;
  let targetLookPitch = 0;

  if (wantShoulderCheckLeft) {
    // Crisp German Schulterblick over left shoulder (+yaw = left in MakeHuman Y-up)
    targetLookYaw = 0.88;
    targetLookPitch = -0.04;
  } else if (lookYawOverride !== null) {
    targetLookYaw = lookYawOverride;
    targetLookPitch = lookPitchOverride;
  } else {
    // Check acoustic stimuli (horn, thunder, player bell, dog woof)
    const stim = ecosystem?.getStrongestStimulus(c.x, c.z, 26.0);
    if (stim && stim.score > 0.24 && stim.stimulus.type !== 'bike_bell') {
      const toStim = Math.atan2(stim.stimulus.x - c.x, stim.stimulus.z - c.z);
      targetLookYaw = THREE.MathUtils.clamp(shortestAngleDiff(c.yaw, toStim) * 0.72, -0.78, 0.78);
    } else if (playerPos) {
      const dxP = playerPos.x - c.x;
      const dzP = playerPos.z - c.z;
      const dP = Math.hypot(dxP, dzP);
      if (dP < 11.0 && dP > 0.5) {
        const toP = Math.atan2(dxP, dzP);
        const relP = shortestAngleDiff(c.yaw, toP);
        if (Math.abs(relP) < 1.15) {
          targetLookYaw = THREE.MathUtils.clamp(relP * (0.35 + 0.45 * prof.curiosity), -0.68, 0.68);
        }
      }
    }
    if (targetLookYaw === 0) {
      // Natural periodic sightseeing / traffic-scan glances scaled by rider curiosity!
      c.glanceTimer -= dt;
      if (c.glanceTimer <= 0) {
        const s1 = Math.sin(nowSec * 1.9 + c.phase * 13.1);
        const s2 = Math.cos(nowSec * 1.3 + c.phase * 7.7);
        if (c.stopMix > 0.5) {
          // Stopped at red Ampel: glance across crosswalk, check overhead light, look around calmly
          c.glanceHoldYaw = s1 * 0.55;
          c.glanceHoldPitch = s2 > 0.2 ? 0.16 : -0.04;
          c.glanceTimer = 1.8 + (s2 * 0.5 + 0.5) * 2.0;
        } else if (Math.abs(s1) < prof.curiosity) {
          c.glanceHoldYaw = s1 * 0.48 * prof.curiosity;
          c.glanceHoldPitch = s2 * 0.06;
          c.glanceTimer = 2.2 + (s2 * 0.5 + 0.5) * 2.8;
        } else {
          c.glanceHoldYaw = 0;
          c.glanceHoldPitch = 0;
          c.glanceTimer = 2.6 + (s2 * 0.5 + 0.5) * 3.4;
        }
      }
      targetLookYaw = c.glanceHoldYaw + THREE.MathUtils.clamp(-c.cornerLean * 1.2, -0.25, 0.25);
      targetLookPitch = c.glanceHoldPitch;
    }
  }

  c.lookYaw += (targetLookYaw - c.lookYaw) * (1 - Math.exp(-dt * 7.5));
  c.lookPitch += (targetLookPitch - c.lookPitch) * (1 - Math.exp(-dt * 6.5));
}

// ============================================================================
// ZERO-GC 3D ANALYTICAL TWO-BONE ARM & LEG IK FOR NPC CYCLISTS
// ============================================================================
const _worldUp = new THREE.Vector3(0, 1, 0);
const _parentQ = new THREE.Quaternion();
const _boneWorldQ = new THREE.Quaternion();
const _targetWorldQ = new THREE.Quaternion();
const _deltaQ = new THREE.Quaternion();
const _slerpQ = new THREE.Quaternion();
const _localEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _localQ = new THREE.Quaternion();

const _hipPos = new THREE.Vector3();
const _kneePos = new THREE.Vector3();
const _anklePos = new THREE.Vector3();
const _ikTarget = new THREE.Vector3();
const _ikHT = new THREE.Vector3();
const _ikU = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikCurPole = new THREE.Vector3();
const _ikV = new THREE.Vector3();
const _ikKneeNew = new THREE.Vector3();
const _ikDirOld = new THREE.Vector3();
const _ikDirNew = new THREE.Vector3();
const _ikFootUp = new THREE.Vector3();

const _bikeNormMat = new THREE.Matrix3();
const _bikeUp = new THREE.Vector3();
const _bikeFwd = new THREE.Vector3();
const _bikeRight = new THREE.Vector3();
const _charFwd = new THREE.Vector3();
const _charRight = new THREE.Vector3();
const _charLeft = new THREE.Vector3();

const _gripLocalL = new THREE.Vector3();
const _gripLocalR = new THREE.Vector3();
const _armTargetL = new THREE.Vector3();
const _armTargetR = new THREE.Vector3();
const _handSigTargetL = new THREE.Vector3();
const _armPoleL = new THREE.Vector3();
const _armPoleR = new THREE.Vector3();
const _ankleLocalL = new THREE.Vector3();
const _ankleLocalR = new THREE.Vector3();
const _groundAnkleL = new THREE.Vector3();
const _ankleWorldL = new THREE.Vector3();
const _ankleWorldR = new THREE.Vector3();
const _soleUpL = new THREE.Vector3();
const _soleUpR = new THREE.Vector3();

function applyWorldBoneQuatDelta(bone, deltaWorldQ) {
  if (!bone || !bone.parent) return;
  bone.parent.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_parentQ);
  bone.getWorldQuaternion(_boneWorldQ);
  _targetWorldQ.copy(deltaWorldQ).multiply(_boneWorldQ);
  bone.quaternion.copy(_parentQ).invert().multiply(_targetWorldQ);
  bone.updateMatrixWorld(true);
}

function addWorldBoneRot(bone, axisWorld, angleRad) {
  if (!bone || !bone.parent || Math.abs(angleRad) < 1e-4) return;
  _deltaQ.setFromAxisAngle(axisWorld, angleRad);
  applyWorldBoneQuatDelta(bone, _deltaQ);
}

function addLocalBoneEuler(bone, rx, ry = 0, rz = 0) {
  if (!bone || (Math.abs(rx) < 1e-4 && Math.abs(ry) < 1e-4 && Math.abs(rz) < 1e-4)) return;
  _localEuler.set(rx, ry, rz, 'XYZ');
  _localQ.setFromEuler(_localEuler);
  bone.quaternion.multiply(_localQ);
  bone.updateMatrixWorld(true);
}

function solveTwoBoneArmIK(upperArm, lowerArm, hand, targetWristWorld, elbowPoleWorld, blendW = 1.0) {
  if (!upperArm || !lowerArm || !hand || blendW < 0.01) return;
  upperArm.getWorldPosition(_hipPos);
  lowerArm.getWorldPosition(_kneePos);
  hand.getWorldPosition(_anklePos);

  const L1 = Math.max(0.18, _hipPos.distanceTo(_kneePos));
  const L2 = Math.max(0.18, _kneePos.distanceTo(_anklePos));

  _ikTarget.lerpVectors(_anklePos, targetWristWorld, THREE.MathUtils.clamp(blendW, 0, 1));
  _ikHT.subVectors(_ikTarget, _hipPos);
  let d = _ikHT.length();
  if (d < 1e-4) return;

  const minReach = Math.abs(L1 - L2) + 0.05;
  const maxReach = (L1 + L2) * 0.985;
  if (d > maxReach) {
    _ikHT.multiplyScalar(maxReach / d);
    d = maxReach;
  } else if (d < minReach) {
    _ikHT.multiplyScalar(minReach / d);
    d = minReach;
  }
  _ikTarget.copy(_hipPos).add(_ikHT);
  _ikU.copy(_ikHT).multiplyScalar(1 / d);

  _ikV.copy(elbowPoleWorld).addScaledVector(_ikU, -elbowPoleWorld.dot(_ikU));
  if (_ikV.lengthSq() < 1e-5) {
    _ikV.copy(_worldUp).addScaledVector(_ikU, -_worldUp.dot(_ikU));
  }
  _ikV.normalize();

  const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  const y = Math.sqrt(Math.max(0, L1 * L1 - x * x));
  _ikKneeNew.copy(_hipPos).addScaledVector(_ikU, x).addScaledVector(_ikV, y);

  _ikDirOld.subVectors(_kneePos, _hipPos).normalize();
  _ikDirNew.subVectors(_ikKneeNew, _hipPos).normalize();
  if (_ikDirOld.dot(_ikDirNew) < 0.99998) {
    _deltaQ.setFromUnitVectors(_ikDirOld, _ikDirNew);
    applyWorldBoneQuatDelta(upperArm, _deltaQ);
  }

  lowerArm.getWorldPosition(_kneePos);
  hand.getWorldPosition(_anklePos);
  _ikDirOld.subVectors(_anklePos, _kneePos).normalize();
  _ikDirNew.subVectors(_ikTarget, _kneePos).normalize();
  if (_ikDirOld.dot(_ikDirNew) < 0.99998) {
    _deltaQ.setFromUnitVectors(_ikDirOld, _ikDirNew);
    applyWorldBoneQuatDelta(lowerArm, _deltaQ);
  }
}

function solveTwoBoneLegIK(
  thigh,
  calf,
  foot,
  restFootUpLocal,
  targetAnkleWorld,
  poleFwdWorld,
  sideOutSign,
  bikeRightAxis,
  targetSoleUpWorld,
  soleAlignW = 0.92
) {
  if (!thigh || !calf || !foot) return;
  thigh.getWorldPosition(_hipPos);
  calf.getWorldPosition(_kneePos);
  foot.getWorldPosition(_anklePos);

  const L1 = Math.max(0.22, _hipPos.distanceTo(_kneePos));
  const L2 = Math.max(0.22, _kneePos.distanceTo(_anklePos));

  _ikTarget.copy(targetAnkleWorld);
  _ikHT.subVectors(_ikTarget, _hipPos);
  let d = _ikHT.length();
  if (d < 1e-4) return;

  const minReach = Math.abs(L1 - L2) + 0.05;
  const maxReach = (L1 + L2) * 0.992;
  if (d > maxReach) {
    _ikHT.multiplyScalar(maxReach / d);
    d = maxReach;
  } else if (d < minReach) {
    _ikHT.multiplyScalar(minReach / d);
    d = minReach;
  }
  _ikTarget.copy(_hipPos).add(_ikHT);
  _ikU.copy(_ikHT).multiplyScalar(1 / d);

  _ikPole.copy(poleFwdWorld).addScaledVector(bikeRightAxis, sideOutSign * 0.10).normalize();
  _ikCurPole.subVectors(_kneePos, _hipPos);
  _ikCurPole.addScaledVector(_ikU, -_ikCurPole.dot(_ikU));
  if (_ikCurPole.lengthSq() > 1e-4 && _ikCurPole.dot(poleFwdWorld) > 0.04) {
    _ikCurPole.normalize();
    _ikPole.lerp(_ikCurPole, 0.22).normalize();
  }

  _ikV.copy(_ikPole).addScaledVector(_ikU, -_ikPole.dot(_ikU));
  if (_ikV.lengthSq() < 1e-5) {
    _ikV.copy(_worldUp).addScaledVector(_ikU, -_worldUp.dot(_ikU));
  }
  _ikV.normalize();

  const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  const y = Math.sqrt(Math.max(0, L1 * L1 - x * x));
  _ikKneeNew.copy(_hipPos).addScaledVector(_ikU, x).addScaledVector(_ikV, y);

  _ikDirOld.subVectors(_kneePos, _hipPos).normalize();
  _ikDirNew.subVectors(_ikKneeNew, _hipPos).normalize();
  if (_ikDirOld.dot(_ikDirNew) < 0.99998) {
    _deltaQ.setFromUnitVectors(_ikDirOld, _ikDirNew);
    applyWorldBoneQuatDelta(thigh, _deltaQ);
  }

  calf.getWorldPosition(_kneePos);
  foot.getWorldPosition(_anklePos);
  _ikDirOld.subVectors(_anklePos, _kneePos).normalize();
  _ikDirNew.subVectors(_ikTarget, _kneePos).normalize();
  if (_ikDirOld.dot(_ikDirNew) < 0.99998) {
    _deltaQ.setFromUnitVectors(_ikDirOld, _ikDirNew);
    applyWorldBoneQuatDelta(calf, _deltaQ);
  }

  if (restFootUpLocal && soleAlignW > 0.01) {
    foot.getWorldQuaternion(_boneWorldQ);
    _ikFootUp.copy(restFootUpLocal).applyQuaternion(_boneWorldQ).normalize();
    if (_ikFootUp.dot(targetSoleUpWorld) < 0.99995) {
      _deltaQ.setFromUnitVectors(_ikFootUp, targetSoleUpWorld);
      _slerpQ.identity().slerp(_deltaQ, THREE.MathUtils.clamp(soleAlignW, 0, 1));
      applyWorldBoneQuatDelta(foot, _slerpQ);
    }
  }
}

/**
 * Calibrate exact rest pelvis height, ankle clearance, and bind-pose foot-up vectors
 * for a freshly loaded NPC skeleton so Two-Bone IK locks hands & boots millimeter-flush!
 */
export function calibrateNpcCyclistRig(agent) {
  if (!agent?.ready || !agent.bones || agent._cyclistRigCalibrated) return;
  const b = agent.bones;
  agent.root.updateMatrixWorld(true);
  const rootY = agent.root.position.y;

  if (b.pelvis) {
    b.pelvis.getWorldPosition(_hipPos);
    agent.restPelvisY = THREE.MathUtils.clamp(_hipPos.y - rootY, 0.80, 1.08);
  } else {
    agent.restPelvisY = 0.93;
  }

  if (b.foot_l) {
    b.foot_l.getWorldPosition(_anklePos);
    agent.restAnkleHeight = THREE.MathUtils.clamp(_anklePos.y - rootY, 0.055, 0.14);
  } else {
    agent.restAnkleHeight = 0.075;
  }

  if (b.foot_l && b.foot_r) {
    b.foot_l.getWorldQuaternion(_boneWorldQ);
    agent.restFootUpLocalL = _worldUp.clone().applyQuaternion(_boneWorldQ.clone().invert()).normalize();
    b.foot_r.getWorldQuaternion(_boneWorldQ);
    agent.restFootUpLocalR = _worldUp.clone().applyQuaternion(_boneWorldQ.clone().invert()).normalize();
  }
  agent._cyclistRigCalibrated = true;
}

/**
 * Update bicycle tilt/drivetrain FIRST (zero 1-frame lag!), then pose the NPC rider
 * using calibrated pelvis placement, individualized archetype torso/breathing/Wiegetritt,
 * exact 3D Two-Bone Arm IK (with StVO left Handzeichen), and exact 3D Two-Bone Leg IK
 * (with realistic ankling & flat red-brick foot plant at red traffic lights!).
 */
export function poseGermanCyclist(c, stepDt, nowSec, sampleH) {
  const bike = c.bike;
  const rider = bike.rider;
  const geom = c.bikeGeom;
  const prof = c.profile;

  // 1. Update bicycle tiltGroup & articulated drivetrain BEFORE character IK!
  const slopeTiltX = -c.smoothSlope + c.smoothBrakeDive;
  bike.tiltGroup.rotation.set(slopeTiltX, 0, c.totalBikeBank);

  const rightCrank = c.crankPhase;
  const leftCrank = (rightCrank + Math.PI) % (Math.PI * 2);
  const solePitchR = computeProAnklingPitch(rightCrank, prof.effortMix);
  const solePitchL = THREE.MathUtils.lerp(computeProAnklingPitch(leftCrank, prof.effortMix), 0.0, c.stopMix);

  if (bike.drivetrain) {
    const drv = bike.drivetrain;
    drv.frontPivot.rotation.x += (c.curSpeed * stepDt) / (drv.frontWheelRadius || geom.frontWheelRadius);
    drv.rearPivot.rotation.x += (c.curSpeed * stepDt) / (drv.rearWheelRadius || geom.rearWheelRadius);
    const crankRotX = rightCrank - (drv.crankRestAngleR ?? geom.crankRestAngleR);
    drv.crankPivot.rotation.x = crankRotX;
    drv.pedalPivotR.rotation.x = -crankRotX - solePitchR * (1 - c.stopMix * 0.6);
    drv.pedalPivotL.rotation.x = -crankRotX - solePitchL * (1 - c.stopMix);
  }

  bike.root.updateMatrixWorld(true);
  if (!rider.ready || !rider.mixer) return;
  if (!rider._cyclistRigCalibrated) calibrateNpcCyclistRig(rider);

  // Lock Idle clip as clean rest frame for analytical cycling IK
  if (rider.actions.Idle) rider.actions.Idle.setEffectiveWeight(1.0);
  if (rider.actions.Walk) rider.actions.Walk.setEffectiveWeight(0.0);
  if (rider.actions.Run) rider.actions.Run.setEffectiveWeight(0.0);
  if (rider.actions.LookAround) rider.actions.LookAround.setEffectiveWeight(0.0);
  rider.mixer.update(stepDt);

  // 2. Calibrated Pelvis Positioning on Saddle (or lifted forward in Wiegetritt / shifted off at standstill)
  const powerSin = Math.sin(rightCrank);
  const pedGate = c.isPedaling ? 1.0 : THREE.MathUtils.clamp(c.cadenceRadSec / 3.0, 0, 1);

  const cadenceBobY =
    (0.5 - Math.abs(Math.cos(rightCrank))) * 0.020 * c.standMix * pedGate +
    Math.cos(rightCrank * 2) * 0.005 * (1 - c.standMix) * pedGate;
  const pelvisLiftY = c.standMix * 0.044 - c.stopMix * 0.058 + cadenceBobY;
  const pelvisShiftZ = c.standMix * 0.145 - c.brakeMix * 0.042 + c.stopMix * 0.11;
  const pelvisShiftX = c.stopMix * 0.072 + powerSin * 0.014 * c.standMix;

  const riderBankPos = c.cornerLean + c.sprintSway * 0.22 - 0.085 * c.stopMix;
  const baseRiderY = geom.saddle.y + 0.025 - (rider.restPelvisY ?? 0.93);
  const saddleH = geom.saddle.y - 0.06 + pelvisLiftY;
  const latOffsetLeft = -Math.sin(riderBankPos) * saddleH + pelvisShiftX;
  const bankDropY = -(1 - Math.cos(riderBankPos)) * 0.90;
  const longOffsetZ = (geom.npcSaddleZ ?? geom.saddle.z) + pelvisShiftZ;
  const slopeOffsetY = -Math.sin(slopeTiltX) * longOffsetZ;

  // rider.root is a child of bike.root (NOT tiltGroup!), so local axes are (+X left, +Y up, +Z forward)
  rider.root.position.set(
    latOffsetLeft,
    baseRiderY + pelvisLiftY + bankDropY + slopeOffsetY,
    longOffsetZ
  );
  rider.root.rotation.set(0, 0, 0);
  rider.root.updateMatrixWorld(true);

  // World-space anatomical axes along cyclist heading
  const fwdX = Math.sin(c.yaw);
  const fwdZ = Math.cos(c.yaw);
  _charFwd.set(fwdX, 0, fwdZ).normalize();
  _charRight.set(-fwdZ, 0, fwdX).normalize(); // Rider's RIGHT (-X local)
  _charLeft.copy(_charRight).negate();         // Rider's LEFT (+X local): +rot pitches torso forward!

  const bones = rider.bones;
  const breath = Math.sin(nowSec * (1.4 + prof.effortMix * 0.9) + c.phase * 2.3);

  // 3. Individualized Torso Posture, Core Stabilization, Hip Drop & Head Gaze
  const torsoFwd =
    THREE.MathUtils.lerp(prof.torsoPitchCruise, prof.torsoPitchStop, c.stopMix) +
    c.standMix * 0.14 -
    c.brakeMix * 0.10 -
    breath * 0.008;
  const torsoRollCounter = -(c.cornerLean * 0.28 + c.sprintSway * 0.80 - 0.085 * c.stopMix * 0.45);
  const hipDrop = powerSin * pedGate * (0.036 * prof.hipDropMul * (1 - c.standMix) + 0.058 * c.standMix);
  const shoulderTwist = -powerSin * pedGate * (0.038 * prof.cadenceRockMul * (1 - c.standMix) + 0.105 * c.standMix);

  const pelvisBank = c.cornerLean * 0.65 + c.sprintSway * 0.24 - 0.085 * c.stopMix * 0.55 + hipDrop;
  addWorldBoneRot(bones.pelvis, _charFwd, pelvisBank);
  addWorldBoneRot(bones.pelvis, _charLeft, torsoFwd * 0.28 + slopeTiltX * 0.20);

  addWorldBoneRot(bones.spine_01, _charLeft, torsoFwd * 0.30);
  addWorldBoneRot(bones.spine_02, _charLeft, torsoFwd * 0.26);
  if (bones.spine_03) addWorldBoneRot(bones.spine_03, _charLeft, torsoFwd * 0.16);

  addWorldBoneRot(bones.spine_01, _charFwd, torsoRollCounter * 0.38);
  addWorldBoneRot(bones.spine_02, _charFwd, torsoRollCounter * 0.36);
  if (bones.spine_03) addWorldBoneRot(bones.spine_03, _charFwd, torsoRollCounter * 0.26);

  if (Math.abs(shoulderTwist) > 0.002) {
    addWorldBoneRot(bones.spine_02, _worldUp, shoulderTwist * 0.45);
    if (bones.spine_03) addWorldBoneRot(bones.spine_03, _worldUp, shoulderTwist * 0.55);
  }

  // Horizon-stabilized head + Schulterblick / Ampel / scenic curiosity gaze
  const headCounterPitch = torsoFwd * 0.78 + slopeTiltX * 0.20;
  addWorldBoneRot(bones.neck_01, _charRight, headCounterPitch * 0.44 + c.lookPitch * 0.35);
  addWorldBoneRot(bones.head, _charRight, headCounterPitch * 0.56 + c.lookPitch * 0.65);
  if (Math.abs(c.lookYaw) > 0.003) {
    addWorldBoneRot(bones.neck_01, _worldUp, c.lookYaw * 0.36);
    addWorldBoneRot(bones.head, _worldUp, c.lookYaw * 0.64);
  }
  addWorldBoneRot(bones.head, _charFwd, -(c.cornerLean * 0.26 + c.sprintSway * 0.10));

  // 4. Exact 3D Two-Bone Arm IK -> Hands Glued to Live Handlebar Grips (+ German Left Handzeichen!)
  rider.root.updateMatrixWorld(true);
  _bikeNormMat.setFromMatrix4(bike.tiltGroup.matrixWorld);
  _bikeUp.set(0, 1, 0).applyMatrix3(_bikeNormMat).normalize();
  _bikeFwd.set(0, 0, 1).applyMatrix3(_bikeNormMat).normalize();
  _bikeRight.set(-1, 0, 0).applyMatrix3(_bikeNormMat).normalize();

  // Subtle handlebar steering yaw around stem pivot
  const steerYaw = THREE.MathUtils.clamp(c.smoothYawRate * 0.12, -0.22, 0.22);
  const cosH = Math.cos(steerYaw);
  const sinH = Math.sin(steerYaw);
  const pivZ = geom.stemPivot.z;
  const rotGrip = (gPt, outV) => {
    const dx = gPt.x;
    const dz = gPt.z - pivZ;
    outV.set(dx * cosH + dz * sinH, gPt.y, pivZ - dx * sinH + dz * cosH);
  };
  rotGrip(geom.gripL, _gripLocalL);
  rotGrip(geom.gripR, _gripLocalR);

  _armTargetL.copy(_gripLocalL).applyMatrix4(bike.tiltGroup.matrixWorld);
  _armTargetR.copy(_gripLocalR).applyMatrix4(bike.tiltGroup.matrixWorld);

  // German StVO left-arm Handzeichen when signaling an overtake inside the red bike lane!
  if (c.handSignalLeft > 0.02 && bones.upperarm_l) {
    bones.upperarm_l.getWorldPosition(_handSigTargetL);
    _handSigTargetL
      .addScaledVector(_charLeft, 0.48)
      .addScaledVector(_worldUp, -0.05)
      .addScaledVector(_charFwd, 0.12);
    _armTargetL.lerp(_handSigTargetL, c.handSignalLeft);
  }

  const elbowOut = prof.elbowOut + c.standMix * 0.10 + c.brakeMix * 0.06;
  _armPoleL
    .copy(_bikeUp).multiplyScalar(prof.elbowDown)
    .addScaledVector(_bikeFwd, prof.elbowBack)
    .addScaledVector(_bikeRight, -elbowOut)
    .normalize();
  _armPoleR
    .copy(_bikeUp).multiplyScalar(prof.elbowDown)
    .addScaledVector(_bikeFwd, prof.elbowBack)
    .addScaledVector(_bikeRight, elbowOut)
    .normalize();

  addWorldBoneRot(bones.clavicle_l, _worldUp, -0.14 * (1 - c.handSignalLeft));
  addWorldBoneRot(bones.clavicle_r, _worldUp, 0.14);
  rider.root.updateMatrixWorld(true);

  solveTwoBoneArmIK(bones.upperarm_l, bones.lowerarm_l, bones.hand_l, _armTargetL, _armPoleL, 1.0);
  solveTwoBoneArmIK(bones.upperarm_r, bones.lowerarm_r, bones.hand_r, _armTargetR, _armPoleR, 1.0);

  const gripCurlL = 0.68 * (1 - c.handSignalLeft * 0.92);
  for (let i = 0; i < LEFT_FINGER_BONES.length; i++) {
    addLocalBoneEuler(bones[LEFT_FINGER_BONES[i]], gripCurlL, 0, 0);
  }
  for (let i = 0; i < RIGHT_FINGER_BONES.length; i++) {
    addLocalBoneEuler(bones[RIGHT_FINGER_BONES[i]], 0.68, 0, 0);
  }

  // 5. Exact 3D Two-Bone Leg IK -> Circular Pedal Orbit + Ankling + Standstill Red-Brick Foot Plant!
  sampleCrankAnkleLocal(leftCrank, true, _ankleLocalL, solePitchL, geom);
  sampleCrankAnkleLocal(rightCrank, false, _ankleLocalR, solePitchR, geom);

  if (c.stopMix > 0.02) {
    _groundAnkleL.set(
      geom.pedalCenterXL + 0.21,
      (rider.restAnkleHeight ?? 0.075) + 0.008,
      geom.bottomBracket.z - 0.04
    );
    _ankleLocalL.lerp(_groundAnkleL, c.stopMix);
  }

  _ankleWorldL.copy(_ankleLocalL).applyMatrix4(bike.tiltGroup.matrixWorld);
  _ankleWorldR.copy(_ankleLocalR).applyMatrix4(bike.tiltGroup.matrixWorld);

  // Plant left boot dead-flush on exact rendered red-brick cycleway height at red lights & stops!
  if (c.stopMix > 0.05) {
    const brickGroundY = sampleH(_ankleWorldL.x, _ankleWorldL.z) + (rider.restAnkleHeight ?? 0.075);
    _ankleWorldL.y = THREE.MathUtils.lerp(_ankleWorldL.y, brickGroundY, c.stopMix);
  }

  let kneeOutL = -0.35;
  let kneeOutR = 0.35;
  if (c.cornerMix > 0.03) {
    if (c.cornerLean < 0) kneeOutL -= c.cornerMix * 2.1;
    else kneeOutR += c.cornerMix * 2.1;
  }
  if (c.stopMix > 0.08) {
    kneeOutL -= c.stopMix * 1.4;
  }

  _soleUpL
    .copy(c.stopMix > 0.5 ? _worldUp : _bikeUp)
    .multiplyScalar(Math.cos(solePitchL))
    .addScaledVector(_bikeFwd, -Math.sin(solePitchL))
    .normalize();
  _soleUpR
    .copy(_bikeUp)
    .multiplyScalar(Math.cos(solePitchR))
    .addScaledVector(_bikeFwd, -Math.sin(solePitchR))
    .normalize();

  solveTwoBoneLegIK(
    bones.thigh_l,
    bones.calf_l,
    bones.foot_l,
    rider.restFootUpLocalL,
    _ankleWorldL,
    _bikeFwd,
    kneeOutL,
    _bikeRight,
    _soleUpL,
    0.94
  );
  solveTwoBoneLegIK(
    bones.thigh_r,
    bones.calf_r,
    bones.foot_r,
    rider.restFootUpLocalR,
    _ankleWorldR,
    _bikeFwd,
    kneeOutR,
    _bikeRight,
    _soleUpR,
    0.94
  );
}
