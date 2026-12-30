import * as THREE from 'three/webgpu';

/**
 * Shared Sensory Blackboard & Living Ecosystem Coordinator for Galopprennbahn Bremen.
 *
 * Connects every moving actor in the world — 2026 Bremen traffic cars, BSAG Line 25 Bus,
 * German StVO traffic lights, red-brick cycleway cyclists, named locals, ambient joggers,
 * strollers, German Shepherd, pond waterfowl, sky birds, and the sleeping meadow horse —
 * into a single zero-allocation real-time spatial perception & stimulus network.
 */

const MAX_STIMULI = 14;
const SIGNAL_CYCLE_SEC = 42.0;

// Ludwig-Roselius-Allee main entrance intersection (crosswalks at x ~ -136)
export const LRA_INTERSECTION = {
  x: -136.0,
  zNorth: 207.4,
  zSouth: 220.7,
  eastStopX: -144.5, // Eastbound cars stop cleanly west of the crosswalk
  westStopX: -127.0, // Westbound cars & Bus 25 stop cleanly east of the crosswalk
};

export function createEcosystemBrain() {
  // Live player state (updated every frame in main.js)
  const player = {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    prevX: 0,
    prevZ: 0,
    vx: 0,
    vz: 0,
    speed: 0,
    yaw: 0,
    ridingBike: false,
    flashlightOn: false,
    sprinting: false,
    radius: 0.55,
    hasPrev: false,
  };

  // Preallocated actor registries (reused each frame with zero GC pressure)
  const vehicles = [];
  let vehicleCount = 0;
  const pedestrians = [];
  let pedestrianCount = 0;
  const cyclists = [];
  let cyclistCount = 0;

  // Timed spatial sensory stimulus ring buffer
  const stimuli = [];
  for (let i = 0; i < MAX_STIMULI; i++) {
    stimuli.push({
      active: false,
      type: '',
      x: 0,
      z: 0,
      radius: 0,
      intensity: 0,
      age: 0,
      ttl: 0,
      id: 0,
    });
  }
  let nextStimulusId = 1;
  let ambientWeatherMask = 0;
  let cachedFlashYaw = NaN;
  let cachedFlashFwdX = 0;
  let cachedFlashFwdZ = -1;

  // Live traffic signal state (authentic 4-phase German StVO Ampel cycle)
  const signalState = {
    lraPhase: 'green',    // 'green' | 'amber' | 'red' | 'red_amber'
    sidePhase: 'red',     // 'red' | 'red_amber' | 'green' | 'amber'
    lraRed: false,
    lraAmber: false,
    lraGreen: true,
    sideRed: true,
    sideAmber: false,
    sideGreen: false,
    lraShouldStop: false,
    cycleT: 0,
  };

  // Rolling summary metrics for telemetry & verification
  const stats = {
    stoppedVehicles: 0,
    yieldingVehicles: 0,
    yieldingCyclists: 0,
    alertedWalkers: 0,
    fleeingCoots: 0,
    activeStimuli: 0,
    lastHornSec: -999,
    lastBellSec: -999,
    totalVehicleYields: 0,
    totalHorns: 0,
    totalCyclistBells: 0,
  };

  // Preallocated query & list-view objects (reused synchronously by callers for strictly zero GC)
  const _corridorResult = {
    blocked: false,
    minGap: Infinity,
    obstacleKind: null,
    obstacleSpeed: 0,
    obstacleBraking: false,
    lateralOffset: 0,
    obstacleX: 0,
    obstacleZ: 0,
    predictive: false,
  };
  const _stimResult = {
    stimulus: null,
    score: 0,
  };
  const _EMPTY_CORRIDOR_OPTS = {};
  const _pedView = { list: pedestrians, count: 0 };
  const _cycView = { list: cyclists, count: 0 };
  const _vehView = { list: vehicles, count: 0 };

  function updateTrafficSignals(nowSec) {
    const t = ((nowSec % SIGNAL_CYCLE_SEC) + SIGNAL_CYCLE_SEC) % SIGNAL_CYCLE_SEC;
    signalState.cycleT = t;
    // Authentic German StVO sequence:
    //   0..21s  LRA GREEN       | Side RED
    //  21..24s  LRA AMBER       | Side RED
    //  24..26s  LRA RED         | Side RED (all-red clearance)
    //  26..27.5 LRA RED         | Side RED+AMBER
    //  27.5..37 LRA RED         | Side GREEN (pedestrian crossing window)
    //  37..39.5 LRA RED         | Side AMBER
    //  39.5..40.5 LRA RED       | Side RED (all-red clearance)
    //  40.5..42 LRA RED+AMBER   | Side RED
    if (t < 21.0) {
      signalState.lraPhase = 'green';
      signalState.sidePhase = 'red';
    } else if (t < 24.0) {
      signalState.lraPhase = 'amber';
      signalState.sidePhase = 'red';
    } else if (t < 26.0) {
      signalState.lraPhase = 'red';
      signalState.sidePhase = 'red';
    } else if (t < 27.5) {
      signalState.lraPhase = 'red';
      signalState.sidePhase = 'red_amber';
    } else if (t < 37.0) {
      signalState.lraPhase = 'red';
      signalState.sidePhase = 'green';
    } else if (t < 39.5) {
      signalState.lraPhase = 'red';
      signalState.sidePhase = 'amber';
    } else if (t < 40.5) {
      signalState.lraPhase = 'red';
      signalState.sidePhase = 'red';
    } else {
      signalState.lraPhase = 'red_amber';
      signalState.sidePhase = 'red';
    }

    signalState.lraRed = signalState.lraPhase === 'red' || signalState.lraPhase === 'red_amber';
    signalState.lraAmber = signalState.lraPhase === 'amber' || signalState.lraPhase === 'red_amber';
    signalState.lraGreen = signalState.lraPhase === 'green';

    signalState.sideRed = signalState.sidePhase === 'red' || signalState.sidePhase === 'red_amber';
    signalState.sideAmber = signalState.sidePhase === 'amber' || signalState.sidePhase === 'red_amber';
    signalState.sideGreen = signalState.sidePhase === 'green';

    // Authentic German StVO: red, amber, AND red_amber all require holding behind the stop line.
    signalState.lraShouldStop = signalState.lraRed || signalState.lraAmber;
    return signalState;
  }

  function beginFrame(dt, nowSec, playerCtx = null, weatherMask = null) {
    updateTrafficSignals(nowSec);

    // Optional rain/wind acoustic masking (0 = calm clear air, up to 0.45 in heavy storm)
    if (typeof weatherMask === 'number' && Number.isFinite(weatherMask)) {
      ambientWeatherMask = THREE.MathUtils.clamp(weatherMask, 0, 0.45);
    } else if (playerCtx && typeof playerCtx.weatherMask === 'number' && Number.isFinite(playerCtx.weatherMask)) {
      ambientWeatherMask = THREE.MathUtils.clamp(playerCtx.weatherMask, 0, 0.45);
    } else if (playerCtx && (typeof playerCtx.rainStrength === 'number' || typeof playerCtx.windStrength === 'number')) {
      const r = Number(playerCtx.rainStrength) || 0;
      const w = Number(playerCtx.windStrength) || 0;
      ambientWeatherMask = THREE.MathUtils.clamp(r * 0.25 + w * 0.15, 0, 0.45);
    } else {
      ambientWeatherMask = 0;
    }

    // Update live player kinematics
    if (playerCtx && playerCtx.active && playerCtx.pos) {
      const px = playerCtx.pos.x;
      const py = playerCtx.pos.y ?? 0;
      const pz = playerCtx.pos.z;
      if (player.hasPrev && dt > 0.0005) {
        const dx = px - player.prevX;
        const dz = pz - player.prevZ;
        // Guard against teleports (> 8 m jump in single frame)
        if (dx * dx + dz * dz < 64.0) {
          const blend = 1 - Math.exp(-dt * 12.0);
          player.vx += (dx / dt - player.vx) * blend;
          player.vz += (dz / dt - player.vz) * blend;
        } else {
          player.vx = 0;
          player.vz = 0;
        }
      }
      player.prevX = px;
      player.prevZ = pz;
      player.hasPrev = true;
      player.active = true;
      player.x = px;
      player.y = py;
      player.z = pz;
      player.speed = Math.hypot(player.vx, player.vz);
      player.yaw = playerCtx.yaw ?? 0;
      player.ridingBike = Boolean(playerCtx.ridingBike);
      player.flashlightOn = Boolean(playerCtx.flashlightOn);
      player.sprinting = Boolean(playerCtx.sprinting || player.speed > 3.6);
      player.radius = player.ridingBike ? 0.92 : 0.55;

      // Continuous subtle sprint-footstep disturbance for nearby wildlife & horse
      if (player.sprinting && Math.sin(nowSec * 6.0) > 0.85) {
        emitStimulus('player_sprint', px, pz, player.ridingBike ? 15.0 : 12.0, 0.55, 0.65);
      }
    } else {
      player.active = false;
      player.vx = 0;
      player.vz = 0;
      player.speed = 0;
      player.sprinting = false;
      player.hasPrev = false;
    }

    // Age stimuli & count active ones
    let activeCount = 0;
    for (let i = 0; i < MAX_STIMULI; i++) {
      const s = stimuli[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.ttl) {
        s.active = false;
      } else {
        activeCount++;
      }
    }
    stats.activeStimuli = activeCount;
    stats.stoppedVehicles = 0;
    stats.yieldingVehicles = 0;
    stats.yieldingCyclists = 0;
    stats.alertedWalkers = 0;
    stats.fleeingCoots = 0;
  }

  function clearVehicles() {
    vehicleCount = 0;
  }

  function registerVehicle(ref, x, z, yaw, speed, halfW, halfL, laneId = 0, braking = false) {
    let slot = vehicles[vehicleCount];
    if (!slot) {
      slot = {};
      vehicles[vehicleCount] = slot;
    }
    slot.ref = ref;
    slot.x = x;
    slot.z = z;
    slot.yaw = yaw;
    slot.speed = speed;
    slot.halfW = halfW;
    slot.halfL = halfL;
    slot.laneId = laneId;
    slot.braking = braking;
    vehicleCount++;
  }

  function clearPedestrians() {
    pedestrianCount = 0;
    cyclistCount = 0;
  }

  function registerPedestrian(ref, x, z, vx, vz, yaw, radius = 0.42, kind = 'walker') {
    let slot = pedestrians[pedestrianCount];
    if (!slot) {
      slot = {};
      pedestrians[pedestrianCount] = slot;
    }
    slot.ref = ref;
    slot.x = x;
    slot.z = z;
    slot.vx = vx;
    slot.vz = vz;
    slot.yaw = yaw;
    slot.radius = radius;
    slot.kind = kind;
    pedestrianCount++;
  }

  function registerCyclist(ref, x, z, vx, vz, yaw, speed, radius = 0.65) {
    let slot = cyclists[cyclistCount];
    if (!slot) {
      slot = {};
      cyclists[cyclistCount] = slot;
    }
    slot.ref = ref;
    slot.x = x;
    slot.z = z;
    slot.vx = vx;
    slot.vz = vz;
    slot.yaw = yaw;
    slot.speed = speed;
    slot.radius = radius;
    cyclistCount++;
  }

  function emitStimulus(type, x, z, radius = 24.0, intensity = 1.0, ttl = 2.6) {
    // 1. Coalesce nearby repeated bursts of same type (< 0.35 s, < 3.5 m) while finding free/weakest slot
    let freeSlot = null;
    let weakestSlot = stimuli[0];
    let weakestSalience = Infinity;

    for (let i = 0; i < MAX_STIMULI; i++) {
      const s = stimuli[i];
      if (s.active) {
        const dx = s.x - x;
        const dz = s.z - z;
        if (s.type === type && s.age < 0.35 && dx * dx + dz * dz < 12.25) {
          s.x = x;
          s.z = z;
          s.age = 0;
          s.ttl = Math.max(s.ttl, ttl);
          s.intensity = Math.max(s.intensity, intensity);
          s.radius = Math.max(s.radius, radius);
          return s.id;
        }
        const sal = s.intensity * Math.max(0, 1.0 - s.age / Math.max(0.1, s.ttl));
        if (sal < weakestSalience) {
          weakestSalience = sal;
          weakestSlot = s;
        }
      } else if (!freeSlot) {
        freeSlot = s;
      }
    }

    // 2. Allocate free slot, or evict lowest remaining salience (never letting weak ticks stomp horns/thunder)
    let slot = freeSlot;
    if (!slot) {
      if (intensity < weakestSalience) return 0;
      slot = weakestSlot;
    } else {
      stats.activeStimuli++;
    }

    slot.active = true;
    slot.type = type;
    slot.x = x;
    slot.z = z;
    slot.radius = radius;
    slot.intensity = intensity;
    slot.age = 0;
    slot.ttl = ttl;
    slot.id = nextStimulusId++;
    return slot.id;
  }

  /**
   * Find the most salient recent sensory event perceptible from `(x, z)`.
   * Optional `allowedTypes` Set/Array filters event kinds.
   * Returns a preallocated result object (consume synchronously).
   */
  function getStrongestStimulus(x, z, maxDist = 40.0, allowedTypes = null) {
    let best = null;
    let bestScore = 0;
    const filterIsArray = allowedTypes ? Array.isArray(allowedTypes) : false;
    for (let i = 0; i < MAX_STIMULI; i++) {
      const s = stimuli[i];
      if (!s.active) continue;
      if (allowedTypes) {
        const matched = filterIsArray ? allowedTypes.includes(s.type) : allowedTypes.has(s.type);
        if (!matched) continue;
      }
      const weatherAtten = s.type === 'thunder' ? 1.0 : 1.0 - ambientWeatherMask;
      const effR = Math.min(maxDist, s.radius * weatherAtten);
      if (effR <= 0.05) continue;
      const dx = s.x - x;
      const dz = s.z - z;
      const distSq = dx * dx + dz * dz;
      if (distSq > effR * effR) continue;
      const d = Math.sqrt(distSq);
      const distW = 1.0 - d / Math.max(0.5, effR);
      const timeW = 1.0 - s.age / Math.max(0.1, s.ttl);
      // Smooth quadratic-like falloff for realistic acoustic prominence near source
      const score = s.intensity * distW * (0.4 + 0.6 * distW) * (0.35 + 0.65 * timeW);
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    if (!best) return null;
    _stimResult.stimulus = best;
    _stimResult.score = bestScore;
    return _stimResult;
  }

  /**
   * Hoisted zero-allocation swept-circle corridor test (used inside `queryForwardCorridor`).
   */
  function testCorridorCircle(
    ox,
    oz,
    ovx,
    ovz,
    obsRadius,
    kind,
    x,
    z,
    fwdX,
    fwdZ,
    rightX,
    rightZ,
    lookAheadM,
    halfWidthM,
    ownHalfL,
    predictSec
  ) {
    const dx = ox - x;
    const dz = oz - z;
    const ahead = dx * fwdX + dz * fwdZ;
    if (ahead < -obsRadius) return;
    const maxRange = lookAheadM + ownHalfL + obsRadius;
    const vAhead = ovx * fwdX + ovz * fwdZ;
    if (ahead > maxRange && (predictSec <= 0 || vAhead >= 0 || ahead + vAhead * predictSec > maxRange)) {
      return;
    }
    const lat = dx * rightX + dz * rightZ;
    const effHalfW = halfWidthM + obsRadius;

    let hit = false;
    let hitAhead = ahead;
    let hitLat = lat;
    let predictive = false;

    if (ahead > ownHalfL - 0.65 && ahead <= maxRange && Math.abs(lat) <= effHalfW) {
      hit = true;
    } else if (predictSec > 0 && (ovx !== 0 || ovz !== 0)) {
      // Continuous swept intersection across [0, predictSec] in local (ahead, lat) corridor frame:
      // Catches fast cyclists/runners crossing perpendicular between endpoints without false-braking
      // for parallel or departing sidewalk pedestrians.
      const vLat = ovx * rightX + ovz * rightZ;
      const movingTowardLane = lat * vLat < -0.02;
      const slabHalfW = movingTowardLane ? effHalfW * 1.15 : effHalfW;
      const minAhead = ownHalfL - 0.2;

      let tMin = 0;
      let tMax = predictSec;
      let overlaps = true;

      if (Math.abs(vLat) > 1e-4) {
        const invVLat = 1 / vLat;
        let t1 = (-slabHalfW - lat) * invVLat;
        let t2 = (slabHalfW - lat) * invVLat;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) overlaps = false;
      } else if (Math.abs(lat) > slabHalfW) {
        overlaps = false;
      }

      if (overlaps) {
        if (Math.abs(vAhead) > 1e-4) {
          const invVAhead = 1 / vAhead;
          let t1 = (minAhead - ahead) * invVAhead;
          let t2 = (maxRange - ahead) * invVAhead;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          if (t1 > tMin) tMin = t1;
          if (t2 < tMax) tMax = t2;
          if (tMin > tMax) overlaps = false;
        } else if (ahead < minAhead || ahead > maxRange) {
          overlaps = false;
        }
      }

      if (overlaps) {
        // Sample at closest lateral approach to corridor centerline within [tMin, tMax]
        const tSample =
          Math.abs(vLat) > 0.08
            ? THREE.MathUtils.clamp(-lat / vLat, tMin, tMax)
            : tMin;
        const cAhead = ahead + vAhead * tSample;
        const cLat = lat + vLat * tSample;
        const entryAhead = ahead + vAhead * tMin;
        hit = true;
        hitAhead = Math.min(entryAhead, cAhead);
        if (ahead > minAhead) hitAhead = Math.min(ahead, hitAhead);
        hitLat = cLat;
        predictive = true;
      }
    }

    if (!hit) return;
    const gap = Math.max(0, hitAhead - ownHalfL - obsRadius);
    if (gap < _corridorResult.minGap) {
      _corridorResult.blocked = true;
      _corridorResult.minGap = gap;
      _corridorResult.obstacleKind = kind;
      _corridorResult.obstacleSpeed = Math.max(0, vAhead);
      _corridorResult.obstacleBraking = false;
      _corridorResult.lateralOffset = hitLat;
      _corridorResult.obstacleX = ox;
      _corridorResult.obstacleZ = oz;
      _corridorResult.predictive = predictive;
    }
  }

  /**
   * Project a forward corridor from `(x, z)` along heading `yaw` (+Z forward: sin(yaw), cos(yaw))
   * and find the closest real actor (player, other vehicles, pedestrians, dogs, cyclists)
   * blocking or about to enter the corridor.
   */
  function queryForwardCorridor(x, z, yaw, lookAheadM, halfWidthM, opts = _EMPTY_CORRIDOR_OPTS) {
    const excludeRef = opts.excludeRef ?? null;
    const ownHalfL = opts.ownHalfL ?? 2.35;
    const checkVehicles = opts.checkVehicles ?? true;
    const checkPedestrians = opts.checkPedestrians ?? true;
    const checkCyclists = opts.checkCyclists ?? true;
    const checkPlayer = opts.checkPlayer ?? true;
    const sameLaneOnly = opts.sameLaneOnly ?? true;
    const ownLaneId = opts.ownLaneId ?? 0;
    const predictSec = opts.predictSec ?? 0.85;

    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    _corridorResult.blocked = false;
    _corridorResult.minGap = Infinity;
    _corridorResult.obstacleKind = null;
    _corridorResult.obstacleSpeed = 0;
    _corridorResult.obstacleBraking = false;
    _corridorResult.lateralOffset = 0;
    _corridorResult.obstacleX = 0;
    _corridorResult.obstacleZ = 0;
    _corridorResult.predictive = false;

    // 1. Player (on foot or on e-bike)
    if (checkPlayer && player.active) {
      testCorridorCircle(
        player.x,
        player.z,
        player.vx,
        player.vz,
        player.radius,
        player.ridingBike ? 'player_bike' : 'player',
        x,
        z,
        fwdX,
        fwdZ,
        rightX,
        rightZ,
        lookAheadM,
        halfWidthM,
        ownHalfL,
        predictSec
      );
    }

    // 2. Other vehicles (cars + BSAG Bus 25) with orientation-aware OBB projection
    if (checkVehicles) {
      for (let i = 0; i < vehicleCount; i++) {
        const v = vehicles[i];
        if (v.ref === excludeRef) continue;
        const vFwdX = Math.sin(v.yaw);
        const vFwdZ = Math.cos(v.yaw);
        // Only follow vehicles heading roughly the same direction (dot > 0.55) when sameLaneOnly
        const align = vFwdX * fwdX + vFwdZ * fwdZ;
        if (sameLaneOnly && (v.laneId !== ownLaneId || align < 0.55)) continue;
        const dx = v.x - x;
        const dz = v.z - z;
        const ahead = dx * fwdX + dz * fwdZ;
        const absAlign = Math.abs(align);
        const absCross = Math.abs(vFwdX * rightX + vFwdZ * rightZ);
        const projHalfL = v.halfL * absAlign + v.halfW * absCross;
        const projHalfW = v.halfW * 0.78 * absAlign + v.halfL * absCross;
        if (ahead <= ownHalfL * 0.5 || ahead > lookAheadM + ownHalfL + projHalfL) continue;
        const lat = dx * rightX + dz * rightZ;
        if (Math.abs(lat) > halfWidthM + projHalfW) continue;
        const gap = Math.max(0, ahead - ownHalfL - projHalfL);
        if (gap < _corridorResult.minGap) {
          _corridorResult.blocked = true;
          _corridorResult.minGap = gap;
          _corridorResult.obstacleKind = v.halfL > 5.0 ? 'bus' : 'vehicle';
          _corridorResult.obstacleSpeed = v.speed * Math.max(0, align);
          _corridorResult.obstacleBraking = Boolean(v.braking);
          _corridorResult.lateralOffset = lat;
          _corridorResult.obstacleX = v.x;
          _corridorResult.obstacleZ = v.z;
          _corridorResult.predictive = false;
        }
      }
    }

    // 3. Pedestrians (named NPCs, ambient joggers/strollers, German Shepherd)
    if (checkPedestrians) {
      for (let i = 0; i < pedestrianCount; i++) {
        const p = pedestrians[i];
        if (p.ref === excludeRef) continue;
        testCorridorCircle(
          p.x,
          p.z,
          p.vx,
          p.vz,
          p.radius,
          p.kind,
          x,
          z,
          fwdX,
          fwdZ,
          rightX,
          rightZ,
          lookAheadM,
          halfWidthM,
          ownHalfL,
          predictSec
        );
      }
    }

    // 4. Ambient cyclists
    if (checkCyclists) {
      for (let i = 0; i < cyclistCount; i++) {
        const c = cyclists[i];
        if (c.ref === excludeRef) continue;
        testCorridorCircle(
          c.x,
          c.z,
          c.vx,
          c.vz,
          c.radius,
          'cyclist',
          x,
          z,
          fwdX,
          fwdZ,
          rightX,
          rightZ,
          lookAheadM,
          halfWidthM,
          ownHalfL,
          predictSec
        );
      }
    }

    return _corridorResult;
  }

  /**
   * Check whether a world point `(x, z)` is currently illuminated by the player's flashlight cone.
   */
  function isInPlayerFlashlight(x, z, maxRange = 13.5) {
    if (!player.active || !player.flashlightOn) return false;
    const dx = x - player.x;
    const dz = z - player.z;
    const distSq = dx * dx + dz * dz;
    if (distSq < 0.64 || distSq > maxRange * maxRange) return false;
    const d = Math.sqrt(distSq);
    // Camera/player forward in world space (-sin(yaw), -cos(yaw) for viewYaw)
    if (player.yaw !== cachedFlashYaw) {
      cachedFlashYaw = player.yaw;
      cachedFlashFwdX = -Math.sin(player.yaw);
      cachedFlashFwdZ = -Math.cos(player.yaw);
    }
    const cosAngle = (dx * cachedFlashFwdX + dz * cachedFlashFwdZ) / d;
    return cosAngle > 0.84;
  }

  function getPedestrians() {
    _pedView.count = pedestrianCount;
    return _pedView;
  }

  function getCyclists() {
    _cycView.count = cyclistCount;
    return _cycView;
  }

  function getVehicles() {
    _vehView.count = vehicleCount;
    return _vehView;
  }

  function getTelemetry() {
    return {
      trafficSignal: {
        lraPhase: signalState.lraPhase,
        sidePhase: signalState.sidePhase,
        cycleT: Math.round(signalState.cycleT * 10) / 10,
      },
      registered: {
        vehicles: vehicleCount,
        pedestrians: pedestrianCount,
        cyclists: cyclistCount,
      },
      stoppedVehicles: stats.stoppedVehicles,
      yieldingVehicles: stats.yieldingVehicles,
      yieldingCyclists: stats.yieldingCyclists,
      alertedWalkers: stats.alertedWalkers,
      fleeingCoots: stats.fleeingCoots,
      activeStimuli: stats.activeStimuli,
      totalVehicleYields: stats.totalVehicleYields,
      totalHorns: stats.totalHorns,
      totalCyclistBells: stats.totalCyclistBells,
    };
  }

  return {
    player,
    signalState,
    stats,
    beginFrame,
    clearVehicles,
    registerVehicle,
    clearPedestrians,
    registerPedestrian,
    registerCyclist,
    emitStimulus,
    getStrongestStimulus,
    queryForwardCorridor,
    isInPlayerFlashlight,
    getPedestrians,
    getCyclists,
    getVehicles,
    getTelemetry,
  };
}
