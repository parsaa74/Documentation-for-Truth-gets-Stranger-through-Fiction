import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_WIDTH,
  TOWER_DEPTH,
  TOWER_STORY_FLOORS,
  TOWER_STORY_CEILINGS,
  worldToTowerLocal,
  towerLocalToWorld,
} from '../config/site.js';

/**
 * Directorial Blocking & Cinema Camera Rig for Galopprennbahn Bremen.
 *
 * Unifies:
 *  - Curved-arc Steadicam/crane transitions with simultaneous FOV & roll interpolation
 *  - Directorial Spatial Blocking (6 site-aware setups: Running Thunder monumental tableau,
 *    Commentator Tower low-angle hero, 1907 Grandstand oblique architectural track,
 *    Ludwig-Roselius-Allee Bus 25 street dolly, Führring 50mm portrait, open meadow drift)
 *  - Actor-motivated Temporal Blocking Beats (establish + slow Tarkovsky drift, delayed
 *    step-off dolly pickup, dynamic Rule-of-Thirds lead-room crossing with hysteresis,
 *    outside-the-corner Steadicam arc, walk-toward-lens resistance, interior-to-exterior reveal)
 *  - Graceful mouse-orbit yielding so directorial composition never fights player look input
 *  - Switchable Director Coverages (`director`, `profile`, `lead`, `master`, `dolly`)
 *  - Dynamic context choreography: Walk, Slow Stroll, Sprint, Jump/Landing mass, Fence Vault,
 *    Night Flashlight, NPC Dialogue two-shot, Competitive Cycling, and BSAG Bus 25 passenger rig
 *  - Restrained gimbal-damped horizon roll (max ±3.5°) & physical landing/braking impulse springs
 *  - Tower interior ray-AABB clipping & 4-station DGM1 terrain clearance (zero wall/turf clip)
 *  - Stabilized 1st-person eye rig synced to stride, saddle height, and aero posture
 */

const WORLD_UP = new THREE.Vector3(0, 1, 0);
export const CAMERA_BLOCKING_MODES = ['director', 'profile', 'lead', 'master', 'dolly'];

function stepSpringVec3(current, velocity, target, omega, dt) {
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);

  const cx = f * current.x + dt * velocity.x + hhoo * target.x;
  const cy = f * current.y + dt * velocity.y + hhoo * target.y;
  const cz = f * current.z + dt * velocity.z + hhoo * target.z;

  const vx = velocity.x + hoo * (target.x - current.x);
  const vy = velocity.y + hoo * (target.y - current.y);
  const vz = velocity.z + hoo * (target.z - current.z);

  current.set(cx * detInv, cy * detInv, cz * detInv);
  velocity.set(vx * detInv, vy * detInv, vz * detInv);
}

function stepSpringScalar(state, target, omega, dt) {
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);
  const nextVal = (f * state.v + dt * state.d + hhoo * target) * detInv;
  const nextVel = (state.d + hoo * (target - state.v)) * detInv;
  state.v = nextVal;
  state.d = nextVel;
  return nextVal;
}

/** Cinematic quintic ease-in-out with gentle arrival settle. */
function cinematicEase(t) {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c < 0.5
    ? 16 * c * c * c * c * c
    : 1 - Math.pow(-2 * c + 2, 5) / 2;
}

/** Shortest signed angular delta in [-PI, PI] (zero allocations). */
function shortestAngleDiff(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function createCameraRig(camera, terrainSystem) {
  const smoothPos = new THREE.Vector3();
  const smoothTarget = new THREE.Vector3();
  const posVel = new THREE.Vector3();
  const targetVel = new THREE.Vector3();
  const desiredPos = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();

  // Patient 35mm cinema dolly translation anchor (decoupled from crisp fluid-head look rotation!)
  const dollyAnchor = new THREE.Vector3();
  const dollyVel = new THREE.Vector3();
  const dollyTarget = new THREE.Vector3();
  let dollyInitialized = false;
  let dollyMoveEngage = 0;
  let lastDollyLagM = 0;

  // Precomputed architectural blocking anchors (zero per-frame allocations)
  const anchorTower = TOWER_POSITION.clone().setY(TOWER_POSITION.y + 6.4);
  const anchorGrandstand = towerLocalToWorld(33.5, 4.8, 4.0);
  const anchorFuehrring = towerLocalToWorld(48.0, 2.0, 46.0);
  const anchorTote = towerLocalToWorld(84.0, 3.2, 1.5);

  const tmpLookFwd = new THREE.Vector3();
  const tmpCamUp = new THREE.Vector3(0, 1, 0);
  const tmpLocalTower = new THREE.Vector3();
  const tmpPivotLocal = new THREE.Vector3();
  const tmpCamLocal = new THREE.Vector3();
  const tmpPivotWorld = new THREE.Vector3();
  const tmpCurPos = new THREE.Vector3();
  const tmpCurTgt = new THREE.Vector3();
  const tmpClampNormal = new THREE.Vector3();
  const tmpFocalPos = new THREE.Vector3();
  const tmpBlockLocal = new THREE.Vector3();

  const distSpring = { v: 4.55, d: 0 };
  const fovSpring = { v: 39.0, d: 0 };
  const rollSpring = { v: 0, d: 0 };
  const leadLatSpring = { v: 0.34, d: 0 };
  const leadFwdSpring = { v: 2.15, d: 0 };
  const heightSpring = { v: 1.24, d: 0 };
  const azOffsetSpring = { v: 0, d: 0 };
  const pitchBiasSpring = { v: 0, d: 0 };
  const eyeBiasSpring = { v: 0.10, d: 0 };
  const gazeWeightSpring = { v: 0, d: 0 };
  const focalSmoothPos = new THREE.Vector3();
  let focalInitialized = false;
  const impulseY = { v: 0, d: 0 };
  const slopeSpring = { v: 0, d: 0 };
  const fpRollSpring = { v: 0, d: 0 };
  const fpPitchSpring = { v: 0, d: 0 };
  const fpOffsetYSpring = { v: 0, d: 0 };
  const fpLateralSpring = { v: 0, d: 0 };

  // Directorial blocking state (zero allocations, hysteresis-protected)
  let blockingMode = 'director'; // 'director' | 'profile' | 'lead' | 'master' | 'dolly'
  let activeBlockZone = 'meadow_drift';
  let activeBlockBeat = 'establish';
  let activeBlockSubject = 'none';
  let leadSide = 1; // +1 = visitor on left third (right open), -1 = visitor on right third (left open)
  let leadSideHoldSec = 0;
  let stillClock = 0;
  let stillBreathClock = 0;
  let walkClock = 0;
  let revealPulse = 0;
  let wasInTowerExteriorReveal = false;
  let pendingCoverageCut = false;
  let lastDirectorAuthority = 1;

  let initialized = false;
  let fpInitialized = false;
  let fpBobAmount = 0;
  let fpRoll = 0;
  let fpBreathClock = 0;
  let prevFpYaw = 0;
  let hasPrevFpYaw = false;
  let transition = null;
  let activeMode = 'title';
  let lastInteriorTighten = 0;

  function setBlockingMode(mode) {
    const next = CAMERA_BLOCKING_MODES.includes(mode) ? mode : 'director';
    if (next !== blockingMode) {
      blockingMode = next;
      pendingCoverageCut = true;
    }
    return blockingMode;
  }

  function cycleBlockingMode(dir = 1) {
    const idx = CAMERA_BLOCKING_MODES.indexOf(blockingMode);
    const nextIdx = (idx + dir + CAMERA_BLOCKING_MODES.length) % CAMERA_BLOCKING_MODES.length;
    blockingMode = CAMERA_BLOCKING_MODES[nextIdx];
    pendingCoverageCut = true;
    return blockingMode;
  }

  function getBlockingMode() {
    return blockingMode;
  }

  function reset(snapFov = null) {
    initialized = false;
    dollyInitialized = false;
    dollyMoveEngage = 0;
    lastDollyLagM = 0;
    dollyVel.set(0, 0, 0);
    focalInitialized = false;
    stillClock = 0;
    walkClock = 0;
    revealPulse = 0;
    pendingCoverageCut = false;
    fpInitialized = false;
    fpBobAmount = 0;
    fpRoll = 0;
    hasPrevFpYaw = false;
    posVel.set(0, 0, 0);
    targetVel.set(0, 0, 0);
    distSpring.d = 0;
    fovSpring.d = 0;
    rollSpring.v = 0;
    rollSpring.d = 0;
    azOffsetSpring.v = 0;
    azOffsetSpring.d = 0;
    pitchBiasSpring.v = 0;
    pitchBiasSpring.d = 0;
    gazeWeightSpring.v = 0;
    gazeWeightSpring.d = 0;
    impulseY.v = 0;
    impulseY.d = 0;
    fpRollSpring.v = 0;
    fpRollSpring.d = 0;
    fpPitchSpring.v = 0;
    fpPitchSpring.d = 0;
    fpOffsetYSpring.v = 0;
    fpOffsetYSpring.d = 0;
    fpLateralSpring.v = 0;
    fpLateralSpring.d = 0;
    camera.up.copy(WORLD_UP);
    if (typeof snapFov === 'number' && Number.isFinite(snapFov)) {
      fovSpring.v = snapFov;
      camera.fov = snapFov;
      camera.updateProjectionMatrix();
    }
  }

  /** Trigger a firm physical weight impulse (e.g. jump landing, vault plant, hard brake). */
  function addWeightImpulse(downMeters = 0.08, kickVelocity = -1.6) {
    impulseY.v = THREE.MathUtils.clamp(impulseY.v - downMeters * 0.35, -0.18, 0.08);
    impulseY.d = THREE.MathUtils.clamp(impulseY.d + kickVelocity, -3.2, 2.0);
  }

  /**
   * Start a curved-arc cinematic crane/Steadicam transition with smooth FOV interpolation.
   */
  function startTransition({
    fromPos,
    toPos,
    fromTarget,
    toTarget,
    fromFov = camera.fov,
    toFov = camera.fov,
    durationMs = 1150,
    arcHeight = 0.0,
    onDone = null,
  }) {
    const startPos = fromPos ? fromPos.clone() : camera.position.clone();
    const endPos = toPos.clone();
    const startTgt = fromTarget ? fromTarget.clone() : smoothTarget.clone();
    const endTgt = toTarget.clone();

    // Auto-compute subtle organic arc height proportional to travel distance when not forced
    const travelDist = startPos.distanceTo(endPos);
    const autoArc = arcHeight > 0 ? arcHeight : THREE.MathUtils.clamp(travelDist * 0.08, 0.15, 6.5);
    const ctrlPos = startPos.clone().lerp(endPos, 0.5);
    ctrlPos.y += autoArc;

    transition = {
      startPos,
      ctrlPos,
      endPos,
      startTgt,
      endTgt,
      fromFov,
      toFov,
      startMs: performance.now(),
      durationMs: Math.max(1, durationMs),
      onDone,
    };
    fpInitialized = false;
    hasPrevFpYaw = false;
    activeMode = 'transition';
  }

  function cancelTransition() {
    transition = null;
  }

  function isTransitioning() {
    return Boolean(transition);
  }

  /** Step active curved-arc transition; returns true while transition owns the camera. */
  function updateTransition(nowMs, orbitControls = null) {
    if (!transition) return false;
    const rawT = Math.min(1, (nowMs - transition.startMs) / transition.durationMs);
    const e = cinematicEase(rawT);
    const inv = 1 - e;

    // Quadratic Bezier arc for smooth film-crane trajectory
    tmpCurPos
      .set(0, 0, 0)
      .addScaledVector(transition.startPos, inv * inv)
      .addScaledVector(transition.ctrlPos, 2 * inv * e)
      .addScaledVector(transition.endPos, e * e);
    tmpCurTgt.lerpVectors(transition.startTgt, transition.endTgt, e);

    const transGround = terrainSystem.sampleTerrainHeight(tmpCurPos.x, tmpCurPos.z);
    if (tmpCurPos.y < transGround + 0.44) tmpCurPos.y = transGround + 0.44;

    camera.up.copy(WORLD_UP);
    camera.position.copy(tmpCurPos);
    if (orbitControls?.enabled) {
      orbitControls.target.copy(tmpCurTgt);
      orbitControls.update();
    } else {
      camera.lookAt(tmpCurTgt);
    }

    const nextFov = THREE.MathUtils.lerp(transition.fromFov, transition.toFov, e);
    if (Math.abs(camera.fov - nextFov) > 0.03) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }

    // Keep internal follow springs warm at the end of the glide so handoff is seamless!
    smoothPos.copy(tmpCurPos);
    smoothTarget.copy(tmpCurTgt);
    fovSpring.v = nextFov;
    fovSpring.d = 0;

    if (rawT >= 1) {
      const cb = transition.onDone;
      transition = null;
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
      dollyInitialized = false;
      dollyVel.set(0, 0, 0);
      dollyMoveEngage = 0;
      azOffsetSpring.v = 0;
      azOffsetSpring.d = 0;
      pitchBiasSpring.v = 0;
      pitchBiasSpring.d = 0;
      gazeWeightSpring.v = 0;
      gazeWeightSpring.d = 0;
      distSpring.v = 4.45;
      distSpring.d = 0;
      leadLatSpring.v = 0.34;
      leadLatSpring.d = 0;
      leadFwdSpring.v = 2.15;
      leadFwdSpring.d = 0;
      heightSpring.v = 1.24;
      heightSpring.d = 0;
      eyeBiasSpring.v = 0.10;
      eyeBiasSpring.d = 0;
      initialized = true;
      if (cb) cb();
    }
    return true;
  }

  /** Contemplative, ultra-firm 35mm cinema framing for the Running Thunder opening tableau. */
  function updateTitle(nowSec, basePos, baseTarget, reduceMotion = false) {
    activeMode = 'title';
    fpInitialized = false;
    hasPrevFpYaw = false;
    camera.up.copy(WORLD_UP);
    if (reduceMotion) {
      camera.position.copy(basePos);
      camera.lookAt(baseTarget);
      return;
    }
    // Restrained multi-harmonic slow dolly breathing (feels weighted on a fluid head, never jittery)
    const driftX = Math.sin(nowSec * 0.12) * 0.065 + Math.sin(nowSec * 0.05) * 0.025;
    const driftY = Math.sin(nowSec * 0.19 + 0.7) * 0.018;
    const driftZ = Math.cos(nowSec * 0.09) * 0.038;
    tmpCurPos.set(basePos.x + driftX, basePos.y + driftY, basePos.z + driftZ);
    tmpCurTgt.set(baseTarget.x + driftX * 0.22, baseTarget.y + driftY * 0.15, baseTarget.z);
    camera.position.copy(tmpCurPos);
    camera.lookAt(tmpCurTgt);
  }

  /** Apply subtle gimbal-damped horizon roll around the camera's forward look axis. */
  function applyLookAndRoll(pos, target, rollRad) {
    if (Math.abs(rollRad) > 0.0004) {
      tmpLookFwd.subVectors(target, pos).normalize();
      tmpCamUp.copy(WORLD_UP).applyAxisAngle(tmpLookFwd, rollRad).normalize();
      camera.up.copy(tmpCamUp);
    } else {
      camera.up.copy(WORLD_UP);
    }
    camera.position.copy(pos);
    camera.lookAt(target);
  }

  /**
   * Compute interior spatial tightness (0 = open meadow, 1 = inside Commentator Tower / stair enclosure)
   * so the 3rd-person camera firms up and pulls closer over the shoulder instead of clipping concrete walls.
   */
  function sampleInteriorTightness(wx, wz, footY) {
    const distTower = Math.hypot(wx - TOWER_POSITION.x, wz - TOWER_POSITION.z);
    if (distTower > 14) return 0;
    tmpLocalTower.set(wx, footY, wz);
    worldToTowerLocal(tmpLocalTower, tmpLocalTower);
    const inCore =
      tmpLocalTower.x > -4.2 &&
      tmpLocalTower.x < 5.4 &&
      tmpLocalTower.z > -3.8 &&
      tmpLocalTower.z < 7.2 &&
      footY > -0.5;
    if (inCore) return 1.0;
    return 1.0 - THREE.MathUtils.smoothstep(distTower, 6.5, 13.5);
  }

  /**
   * 4-station terrain clearance along the boom (25% / 50% / 75% / 100%) so long chase
   * booms never slice beneath narrow pond berms, embankments, or steep slope crests.
   */
  function computeBoomMinTerrainY(pivotX, pivotZ, camX, camZ, endPad, midPad) {
    const pad75 = THREE.MathUtils.lerp(midPad, endPad, 0.5);
    const pad25 = midPad * 0.8;
    const dx = camX - pivotX;
    const dz = camZ - pivotZ;
    const g100 = terrainSystem.sampleTerrainHeight(camX, camZ) + endPad;
    const g075 = terrainSystem.sampleTerrainHeight(pivotX + dx * 0.75, pivotZ + dz * 0.75) + pad75;
    const g050 = terrainSystem.sampleTerrainHeight(pivotX + dx * 0.5, pivotZ + dz * 0.5) + midPad;
    const g025 = terrainSystem.sampleTerrainHeight(pivotX + dx * 0.25, pivotZ + dz * 0.25) + pad25;
    return Math.max(g100, g075, g050, g025);
  }

  /** Remove spring velocity pushing outward into a clamped boundary while preserving tangential glide. */
  function dampOutwardVelocity(beforeX, beforeY, beforeZ, afterPos, velocity) {
    const dx = afterPos.x - beforeX;
    const dy = afterPos.y - beforeY;
    const dz = afterPos.z - beforeZ;
    const len = Math.hypot(dx, dy, dz);
    if (len > 0.6) {
      velocity.set(0, 0, 0);
      return;
    }
    if (len > 1e-4) {
      const inv = 1 / len;
      tmpClampNormal.set(dx * inv, dy * inv, dz * inv);
      const vn = velocity.dot(tmpClampNormal);
      if (vn < 0) velocity.addScaledVector(tmpClampNormal, -vn);
    }
  }

  /**
   * Ray-vs-AABB interior clipping for Commentator Tower projection rooms (F1/F2/F3):
   * keeps the 3rd-person camera strictly inside the concrete walls & below the ceiling slab
   * along the boom line, with smooth wall-tangent clearance when backed flat against a wall.
   */
  function constrainToTowerInterior(pivotWorld, camWorld) {
    const distTower = Math.hypot(pivotWorld.x - TOWER_POSITION.x, pivotWorld.z - TOWER_POSITION.z);
    if (distTower > 8.5) return false;
    worldToTowerLocal(pivotWorld, tmpPivotLocal);
    const halfW = TOWER_WIDTH * 0.5;
    const halfD = TOWER_DEPTH * 0.5;
    if (
      Math.abs(tmpPivotLocal.x) > halfW - 0.05 ||
      Math.abs(tmpPivotLocal.z) > halfD - 0.05 ||
      tmpPivotLocal.y < TOWER_STORY_FLOORS[0] - 0.45 ||
      tmpPivotLocal.y > TOWER_STORY_CEILINGS[TOWER_STORY_CEILINGS.length - 1] + 0.5
    ) {
      return false;
    }

    let floorY = TOWER_STORY_FLOORS[0];
    let ceilY = TOWER_STORY_CEILINGS[0];
    for (let i = TOWER_STORY_FLOORS.length - 1; i >= 0; i--) {
      if (tmpPivotLocal.y >= TOWER_STORY_FLOORS[i] - 0.45) {
        floorY = TOWER_STORY_FLOORS[i];
        ceilY = TOWER_STORY_CEILINGS[i];
        break;
      }
    }

    worldToTowerLocal(camWorld, tmpCamLocal);
    const padWall = 0.36;
    const minX = -halfW + padWall;
    const maxX = halfW - padWall;
    const minZ = -halfD + padWall;
    const maxZ = halfD - padWall;
    const minY = floorY + 0.35;
    const maxY = ceilY - 0.28;

    const px = THREE.MathUtils.clamp(tmpPivotLocal.x, minX, maxX);
    const py = THREE.MathUtils.clamp(tmpPivotLocal.y, minY, maxY);
    const pz = THREE.MathUtils.clamp(tmpPivotLocal.z, minZ, maxZ);
    const dx = tmpCamLocal.x - px;
    const dy = tmpCamLocal.y - py;
    const dz = tmpCamLocal.z - pz;

    let tMax = 1.0;
    if (dx > 1e-5) tMax = Math.min(tMax, (maxX - px) / dx);
    else if (dx < -1e-5) tMax = Math.min(tMax, (minX - px) / dx);
    if (dy > 1e-5) tMax = Math.min(tMax, (maxY - py) / dy);
    else if (dy < -1e-5) tMax = Math.min(tMax, (minY - py) / dy);
    if (dz > 1e-5) tMax = Math.min(tMax, (maxZ - pz) / dz);
    else if (dz < -1e-5) tMax = Math.min(tMax, (minZ - pz) / dz);

    let wasClamped = false;
    let outX = tmpCamLocal.x;
    let outY = tmpCamLocal.y;
    let outZ = tmpCamLocal.z;

    if (tMax < 1.0) {
      // Never floor tMax above 0 — flooring at 0.16 pushed cameras past padWall into concrete walls!
      const clampedT = THREE.MathUtils.clamp(tMax, 0.0, 1.0);
      outX = px + dx * clampedT;
      outY = py + dy * clampedT;
      outZ = pz + dz * clampedT;
      wasClamped = true;
    }

    // Also clamp post-spring coordinates that may already sit past a wall after a teleport or whip pan
    const safeX = THREE.MathUtils.clamp(outX, minX, maxX);
    const safeY = THREE.MathUtils.clamp(outY, minY, maxY);
    const safeZ = THREE.MathUtils.clamp(outZ, minZ, maxZ);
    if (safeX !== outX || safeY !== outY || safeZ !== outZ) {
      outX = safeX;
      outY = safeY;
      outZ = safeZ;
      wasClamped = true;
    }

    if (wasClamped) {
      // Smooth wall-tangent shoulder clearance & slight lift when backed flat against an interior wall
      const sepX = outX - tmpPivotLocal.x;
      const sepZ = outZ - tmpPivotLocal.z;
      const horizSep = Math.hypot(sepX, sepZ);
      const minHeadClear = 0.68;
      if (horizSep < minHeadClear) {
        const deficit = minHeadClear - horizSep;
        const hitZWall = Math.abs(Math.abs(outZ) - maxZ) < 0.02;
        const hitXWall = Math.abs(Math.abs(outX) - maxX) < 0.02;
        if (hitZWall && !hitXWall) {
          const slideW = THREE.MathUtils.clamp(sepX / 0.14, -1, 1);
          outX = THREE.MathUtils.clamp(outX + slideW * deficit * 0.85, minX, maxX);
        } else if (hitXWall && !hitZWall) {
          const slideW = THREE.MathUtils.clamp(sepZ / 0.14, -1, 1);
          outZ = THREE.MathUtils.clamp(outZ + slideW * deficit * 0.85, minZ, maxZ);
        }
        outY = THREE.MathUtils.clamp(outY + deficit * 0.45, minY, maxY);
      }
      towerLocalToWorld(outX, outY, outZ, camWorld);
    }
    return wasClamped;
  }

  /**
   * Keep 1st-person eye strictly above DGM1 terrain and below Commentator Tower story
   * ceiling slabs (F1/F2/F3) so landing dips or high jumps never clip turf or concrete.
   */
  function constrainFirstPersonClearance(camPos) {
    const groundMinY = terrainSystem.sampleTerrainHeight(camPos.x, camPos.z) + 0.35;
    if (camPos.y < groundMinY) camPos.y = groundMinY;

    const distTower = Math.hypot(camPos.x - TOWER_POSITION.x, camPos.z - TOWER_POSITION.z);
    if (distTower > 7.5) return;

    worldToTowerLocal(camPos, tmpCamLocal);
    const halfW = TOWER_WIDTH * 0.5;
    const halfD = TOWER_DEPTH * 0.5;
    if (
      Math.abs(tmpCamLocal.x) > halfW - 0.05 ||
      Math.abs(tmpCamLocal.z) > halfD - 0.05
    ) {
      return;
    }

    const approxFootY = tmpCamLocal.y - 1.55;
    const minStoryFloor = TOWER_STORY_FLOORS[0] - 0.45;
    const maxStoryCeil = TOWER_STORY_CEILINGS[TOWER_STORY_CEILINGS.length - 1];
    if (approxFootY < minStoryFloor || approxFootY > maxStoryCeil - 0.35) {
      return;
    }

    let ceilY = TOWER_STORY_CEILINGS[0];
    for (let i = TOWER_STORY_FLOORS.length - 1; i >= 0; i--) {
      if (approxFootY >= TOWER_STORY_FLOORS[i] - 0.45) {
        ceilY = TOWER_STORY_CEILINGS[i];
        break;
      }
    }
    const maxEyeY = ceilY - 0.22;
    if (tmpCamLocal.y > maxEyeY) {
      tmpCamLocal.y = maxEyeY;
      towerLocalToWorld(tmpCamLocal.x, tmpCamLocal.y, tmpCamLocal.z, camPos);
    }
  }

  /**
   * Directorial Blocking & Cinema 3rd-Person Camera for Walk, Slow Stroll, Sprint, Vault,
   * Flashlight, NPC Dialogue, and Competitive Cycling.
   */
  function updateThirdPerson(delta, ctx) {
    fpInitialized = false;
    hasPrevFpYaw = false;
    const {
      worldPos,
      footY,
      viewYaw,
      viewPitch,
      speed = 0,
      accel = 0,
      turnVel = 0,
      velX = 0,
      velZ = 0,
      isSlowWalk = false,
      slopeGrade = 0,
      grounded = true,
      stridePhase = 0,
      walkMix = 0,
      runMix = 0,
      landingSpring = 0,
      vaulting = false,
      flashlightOn = false,
      isRidingBike = false,
      bikeSpeed = 0,
      bikeSteer = 0,
      bikeBio = null,
      dialogueTargetPos = null,
      blockingContext = null,
      reduceMotion = false,
    } = ctx;

    const dt = Math.min(0.06, Math.max(0.001, delta));
    const rawPitch = THREE.MathUtils.clamp(viewPitch, -0.68, 0.54);
    const isDialogue = Boolean(dialogueTargetPos);

    // Step critically-damped physical weight impulse back to zero
    const weightDip = reduceMotion ? 0 : stepSpringScalar(impulseY, 0, 14.0, dt);

    // Tightness factor inside Commentator Tower / narrow stairs + exterior threshold reveal
    const rawInterior = isRidingBike ? 0 : sampleInteriorTightness(worldPos.x, worldPos.z, footY);
    if (lastInteriorTighten > 0.65) wasInTowerExteriorReveal = true;
    lastInteriorTighten += (rawInterior - lastInteriorTighten) * (1 - Math.exp(-dt * 8.5));
    if (wasInTowerExteriorReveal && lastInteriorTighten < 0.22 && !reduceMotion) {
      revealPulse = 1.0;
      wasInTowerExteriorReveal = false;
    }
    if (revealPulse > 0.001) {
      revealPulse *= Math.exp(-dt * 0.92);
      if (revealPulse < 0.002) revealPulse = 0;
    }

    // Player movement / intended heading frame (ALWAYS tied to viewYaw)
    const moveFwdX = -Math.sin(viewYaw);
    const moveFwdZ = -Math.cos(viewYaw);
    const moveRightX = Math.cos(viewYaw);
    const moveRightZ = -Math.sin(viewYaw);

    // Project horizontal velocity onto player heading to detect lateral crossing & walking toward lens
    const fwdSpeed = velX * moveFwdX + velZ * moveFwdZ;
    const latSpeed = velX * moveRightX + velZ * moveRightZ;
    const lookIdleSec = blockingContext?.lookIdleSec ?? 5.0;

    // Graceful mouse yielding: directorial oblique angles & subject gaze yield smoothly whenever
    // the player actively orbits with mouse/trackpad, then glide back once walking naturally.
    const directorAuthority = THREE.MathUtils.smoothstep(lookIdleSec, 0.30, 1.25);
    lastDirectorAuthority = directorAuthority;

    let targetDist;
    let targetFov;
    let targetRoll = 0;
    let targetLat;
    let targetFwdLead;
    let targetHeight;
    let targetAzOffset = 0;
    let targetPitchBias = 0;
    let targetEyeBias = 0.14;
    let targetGazeWeight = 0;
    let targetMoveFwdLook = 0; // non-zero in profile/lead coverages to grant nose-room ahead of actor
    let useFocalSubject = false;
    let omegaPos;
    let omegaTgt;
    let omegaDist = 7.5;
    let omegaFov = 8.5;
    let omegaLat = 6.8;
    let omegaAz = 4.2;

    if (isDialogue) {
      // Intimate cinema over-the-shoulder two-shot framing when speaking with Bremen locals
      activeMode = 'dialogue';
      activeBlockZone = 'dialogue';
      activeBlockBeat = 'two_shot';
      activeBlockSubject = 'npc';
      targetDist = 2.38;
      targetFov = 41.0;
      targetLat = 0.56;
      targetFwdLead = 1.85;
      targetHeight = 1.44;
      targetEyeBias = 0.18;
      targetRoll = 0;
      omegaPos = 10.5;
      omegaTgt = 13.5;
    } else if (isRidingBike) {
      activeMode = 'bike';
      activeBlockZone = 'cycling';
      const absBikeSpd = Math.abs(bikeSpeed);
      const speedMix = THREE.MathUtils.smoothstep(absBikeSpd, 0.6, 10.4);
      const standMix = bikeBio?.standMix ?? 0;
      const aeroMix = bikeBio?.aeroMix ?? 0;
      const cornerMix = bikeBio?.cornerMix ?? 0;
      const brakeMix = bikeBio?.brakeMix ?? 0;
      const driftMix = bikeBio?.driftMix ?? 0;
      const driftAngle = bikeBio?.driftAngle ?? 0;
      const cornerLean = bikeBio?.cornerLean ?? 0;
      const sprintSway = bikeBio?.sprintSway ?? 0;
      activeBlockBeat = driftMix > 0.16 ? 'drift' : 'chase';
      activeBlockSubject = 'none';

      // Heroic cycling chase-cam (with dynamic Akira-style outside-line drift framing!):
      //  - Pulls slightly back & drops lower during powerslides to reveal the full sideways frame & rooster-tail spray
      //  - Tightens forward during straight-line braking for palpable deceleration mass
      //  - Swings smoothly onto the OUTSIDE of corners/drifts so the exit apex opens up cleanly!
      targetDist =
        THREE.MathUtils.lerp(3.48, 4.18, speedMix) +
        standMix * 0.14 -
        brakeMix * 0.28 * (1.0 - driftMix) +
        cornerMix * 0.16 +
        driftMix * 0.48;

      // Dynamic speed & drift lens: 49.5° stopped -> 58.5° cruise -> +4.2° dramatic drift energy
      targetFov =
        THREE.MathUtils.lerp(49.5, 58.5, speedMix) +
        standMix * 1.8 +
        aeroMix * 2.2 -
        brakeMix * 2.0 * (1.0 - driftMix) +
        (reduceMotion ? 0 : driftMix * 4.2);

      // Rule-of-thirds corner & drift anticipation: slide to outside of turn/slide so rear swing & exit read clearly
      const cornerLead = THREE.MathUtils.clamp(-bikeSteer * (0.24 + 0.34 * cornerMix) * speedMix, -0.58, 0.58);
      const driftSign = driftAngle !== 0 ? Math.sign(driftAngle) : 0;
      const driftOutLead = driftSign * driftMix * 0.48; // left drift (+1) -> shift camera right (+X) onto outside!
      targetLat = 0.18 + cornerLead + driftOutLead;
      targetFwdLead = THREE.MathUtils.lerp(1.65, 2.65, speedMix) + driftMix * 0.35;
      targetHeight = 1.62 + standMix * 0.12 - aeroMix * 0.12 - cornerMix * 0.08 - driftMix * 0.16;
      targetEyeBias = 0.24 - driftMix * 0.08;
      // Subtle oblique swing during deep drifts so you see the bike sideways across the corner!
      targetAzOffset = reduceMotion ? 0 : THREE.MathUtils.clamp(-driftAngle * 0.36 * driftMix, -0.26, 0.26);

      // Restrained, firm cinema banking roll into fast corners & drifts (max ~3.4° — grounded, never dizzy)
      targetRoll = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(cornerLean * (0.18 + 0.05 * driftMix) + sprintSway * 0.055, -0.059, 0.059);

      // Firm high-frequency Steadicam lock at cycling speed (slightly silkier lateral glide during drifts)
      omegaPos = THREE.MathUtils.lerp(15.5, 21.0, speedMix) - driftMix * 4.5;
      omegaTgt = THREE.MathUtils.lerp(22.0, 29.0, speedMix) - driftMix * 4.0;
      omegaAz = 6.5;
    } else {
      // =========================================================================
      // DIRECTORIAL BLOCKING ENGINE (On-Foot Exterior & Tower Interior)
      // =========================================================================
      activeMode = vaulting ? 'vault' : flashlightOn ? 'flashlight' : runMix > 0.3 ? 'sprint' : 'walk';
      const walkMixClamped = THREE.MathUtils.smoothstep(speed, 0.22, 1.55);
      const sprintMix = THREE.MathUtils.smoothstep(speed, 1.85, 4.75);
      const slowMix = isSlowWalk && speed > 0.12 ? 1.0 : 0.0;
      const accelPull = reduceMotion ? 0 : THREE.MathUtils.clamp(accel * 0.042, -0.14, 0.24);
      const exteriorFactor = 1.0 - THREE.MathUtils.smoothstep(lastInteriorTighten, 0.08, 0.55);
      const canDirect = !vaulting && !flashlightOn && exteriorFactor > 0.02;

      // 1. Sightline-Scored Spatial Blocking Zone & Dominant Scene Subject (zero allocations)
      //    Scores every landmark by proximity * front/flank visibility so buildings BEHIND the
      //    visitor never steal framing from the monument/subject actually ahead of them!
      let zoneDist = 4.72;
      let zoneFov = 38.5;
      let zoneHeight = 1.24;
      let zoneEyeBias = 0.10;
      let zoneLatMag = 0.46;
      let zoneObliqueMag = 0.24; // ~13.8° poised 3/4 oblique baseline (never flat dead-behind!)
      let zonePitchBias = 0.0;
      let zoneGazeMax = 0.0;
      let subjectSide = 0; // +1 = subject on right, -1 = subject on left, 0 = none
      let subjectWeight = 0;

      activeBlockZone = lastInteriorTighten > 0.45 ? 'interior' : 'meadow_drift';
      activeBlockSubject = 'none';

      if (canDirect) {
        const horsePos = blockingContext?.horsePos || null;
        const busPos = blockingContext?.busPos || null;
        const npcPos = blockingContext?.npcPos || null;

        worldToTowerLocal(worldPos, tmpBlockLocal);
        const onHomeStraight =
          tmpBlockLocal.x > -42 && tmpBlockLocal.x < 115 && tmpBlockLocal.z > -54 && tmpBlockLocal.z < -4;

        // Evaluate candidate subjects with sightline awareness (0 allocations)
        let bestScore = 0;
        let bestKey = 'none';
        let bestVis = 0;
        let bestSide = 0;
        let bestProx = 0;

        const considerSubject = (key, sx, sy, sz, minD, maxD, priority, flankFloor = 0.18) => {
          const dx = sx - worldPos.x;
          const dz = sz - worldPos.z;
          const d = Math.hypot(dx, dz);
          if (d < minD || d > maxD) return;
          const prox = 1.0 - THREE.MathUtils.smoothstep(d, minD + (maxD - minD) * 0.22, maxD);
          const invD = 1 / Math.max(0.001, d);
          const sFwd = (dx * moveFwdX + dz * moveFwdZ) * invD;
          const sRight = (dx * moveRightX + dz * moveRightZ) * invD;
          const frontVis = THREE.MathUtils.smoothstep(sFwd, -0.24, 0.34);
          const sideClarity = THREE.MathUtils.smoothstep(Math.abs(sRight), 0.05, 0.34);
          const vis = frontVis * (0.48 + 0.52 * sideClarity);
          const score = priority * prox * Math.max(flankFloor * (sFwd > -0.35 ? 1 : 0), vis);
          if (score > bestScore) {
            bestScore = score;
            bestKey = key;
            bestVis = vis;
            bestSide = Math.abs(sRight) > 0.06 ? (sRight > 0 ? 1 : -1) : 0;
            bestProx = prox;
            tmpFocalPos.set(sx, sy, sz);
          }
        };

        if (worldPos.z > 152 && busPos) {
          considerSubject('bus', busPos.x, busPos.y + 1.65, busPos.z, 1.8, 34, 1.45, 0.40);
        }
        if (horsePos) {
          considerSubject('horse', horsePos.x, horsePos.y + 0.95, horsePos.z, 3.0, 54, 1.35, 0.25);
        }
        considerSubject('tower', anchorTower.x, anchorTower.y, anchorTower.z, 6.2, 34, 1.25, 0.14);
        considerSubject('grandstand', anchorGrandstand.x, anchorGrandstand.y, anchorGrandstand.z, 6.0, 54, 1.15, 0.20);
        considerSubject('fuehrring', anchorFuehrring.x, anchorFuehrring.y, anchorFuehrring.z, 4.0, 34, 0.95, 0.18);
        considerSubject('tote', anchorTote.x, anchorTote.y, anchorTote.z, 5.0, 38, 0.85, 0.15);
        if (npcPos) {
          considerSubject('npc', npcPos.x, npcPos.y + 1.48, npcPos.z, 2.2, 17, 0.72, 0.10);
        }

        if (worldPos.z > 152) {
          // LUDWIG-ROSELIUS-ALLEE / BSAG BUS 25 BOULEVARD: 35mm European street documentary dolly
          activeBlockZone = 'boulevard_bus';
          zoneDist = 4.42;
          zoneFov = 39.5;
          zoneHeight = 1.28;
          zoneEyeBias = 0.14;
          zoneLatMag = 0.38;
          zoneObliqueMag = 0.15;
          zonePitchBias = 0.01;
          if (bestKey === 'bus') {
            useFocalSubject = true;
            activeBlockSubject = 'bus';
            subjectWeight = bestVis;
            subjectSide = bestSide;
            zoneGazeMax = 0.15;
            zoneLatMag = 0.48;
            zoneObliqueMag = 0.18;
          }
        } else if (bestKey === 'horse' && bestScore > 0.16) {
          // RUNNING THUNDER MEADOW: Monumental low-horizon Wenders / McQueen two-subject tableau
          activeBlockZone = 'running_thunder';
          zoneDist = THREE.MathUtils.lerp(5.45, 6.55, bestProx);
          zoneFov = THREE.MathUtils.lerp(37.2, 35.0, bestProx);
          zoneHeight = THREE.MathUtils.lerp(1.16, 1.02, bestProx);
          zoneEyeBias = THREE.MathUtils.lerp(0.05, -0.05, bestProx);
          zoneLatMag = THREE.MathUtils.lerp(0.54, 0.82, bestProx);
          zoneObliqueMag = THREE.MathUtils.lerp(0.24, 0.34, bestProx); // ~19.5° oblique two-shot!
          zonePitchBias = 0.02 * bestProx;
          useFocalSubject = true;
          activeBlockSubject = 'horse';
          subjectWeight = bestVis;
          subjectSide = bestSide;
          zoneGazeMax = 0.24 * bestProx;
        } else if (bestKey === 'tower' && bestScore > 0.18) {
          // COMMENTATOR TOWER APPROACH: Low-angle Brutalist hero framing looking up at Muybridge windows
          activeBlockZone = 'tower_approach';
          zoneDist = THREE.MathUtils.lerp(4.85, 5.40, bestProx);
          zoneFov = 37.8;
          zoneHeight = THREE.MathUtils.lerp(1.16, 0.98, bestProx);
          zoneEyeBias = THREE.MathUtils.lerp(0.04, -0.09, bestProx);
          zoneLatMag = THREE.MathUtils.lerp(0.48, 0.72, bestProx);
          zoneObliqueMag = THREE.MathUtils.lerp(0.22, 0.32, bestProx); // ~18° low architectural diagonal
          zonePitchBias = 0.095 * bestProx;
          useFocalSubject = true;
          activeBlockSubject = 'tower';
          subjectWeight = bestVis;
          subjectSide = bestSide;
          zoneGazeMax = 0.22 * bestProx;
        } else if (bestKey === 'grandstand' || onHomeStraight) {
          // 1907 GRANDSTAND & HOME STRAIGHTAWAY: Antonioni oblique architectural tracking shot
          activeBlockZone = 'grandstand_straight';
          zoneDist = 5.05;
          zoneFov = 36.8;
          zoneHeight = 1.16;
          zoneEyeBias = 0.04;
          zoneLatMag = 0.68;
          zoneObliqueMag = 0.31; // ~18° off-axis trackside angle sweeping the 1907 white arches diagonally!
          zonePitchBias = 0.038;
          if (bestKey === 'grandstand') {
            useFocalSubject = true;
            activeBlockSubject = 'grandstand';
            subjectWeight = bestVis;
            subjectSide = bestSide;
            zoneGazeMax = 0.18;
          }
        } else if (bestKey === 'fuehrring' || worldPos.z < -125) {
          // FÜHRRING PARADE RING & OSTSEE SHORELINE: Contemplative 50mm long-lens compression
          activeBlockZone = 'fuehrring_intimate';
          zoneDist = 5.35;
          zoneFov = 34.6;
          zoneHeight = 1.18;
          zoneEyeBias = 0.06;
          zoneLatMag = 0.56;
          zoneObliqueMag = 0.25;
          zonePitchBias = -0.01;
          if (bestKey === 'fuehrring') {
            useFocalSubject = true;
            activeBlockSubject = 'fuehrring';
            subjectWeight = bestVis;
            subjectSide = bestSide;
            zoneGazeMax = 0.14;
          }
        } else if (bestKey === 'tote' || bestKey === 'npc') {
          activeBlockZone = 'meadow_drift';
          zoneDist = 4.95;
          zoneFov = 37.5;
          zoneHeight = 1.20;
          zoneEyeBias = 0.08;
          zoneLatMag = 0.54;
          zoneObliqueMag = 0.24;
          useFocalSubject = true;
          activeBlockSubject = bestKey;
          subjectWeight = bestVis;
          subjectSide = bestSide;
          zoneGazeMax = bestKey === 'npc' ? 0.12 * bestProx : 0.13;
        }
      }

      // 2. Hysteresis-Protected Rule-of-Thirds Screen-Side Decision (never ping-pongs!)
      leadSideHoldSec += dt;
      let desiredSide = leadSide;
      if (subjectWeight > 0.24 && subjectSide !== 0) {
        // Place visitor on opposite third (-subjectSide) so focal landmark/horse/bus fills the open two-thirds!
        desiredSide = subjectSide;
      } else if (Math.abs(latSpeed) > 0.42) {
        // Moving/strafing right -> visitor on left third (+1) opening looking-room ahead!
        desiredSide = latSpeed > 0 ? 1 : -1;
      } else if (Math.abs(turnVel) > 0.38 && speed > 0.25) {
        // Turning right (negative viewYaw velocity) -> open right lead-room (+1); turning left -> open left (-1)
        desiredSide = turnVel < 0 ? 1 : -1;
      }
      const sideMinHold = subjectWeight > 0.42 ? 0.55 : 1.30;
      if (desiredSide !== leadSide && leadSideHoldSec > sideMinHold) {
        leadSide = desiredSide;
        leadSideHoldSec = 0;
      }

      // 3. Temporal Blocking Beats: Establish -> Step-Off -> Tracking -> Long-Take Sweep -> Walk-Toward
      const isWalkingTowardCam = fwdSpeed < -0.32 && speed > 0.30;
      const isStill = speed < 0.12 && grounded && !vaulting;
      if (isStill && lookIdleSec > 0.65 && exteriorFactor > 0.6) {
        stillClock += dt;
        stillBreathClock += dt;
      } else {
        stillClock = Math.max(0, stillClock - dt * 3.5);
      }
      if (!isStill && !isWalkingTowardCam && speed > 0.45 && grounded && Math.abs(turnVel) < 0.85 && exteriorFactor > 0.6) {
        walkClock = Math.min(12.0, walkClock + dt);
      } else {
        walkClock = Math.max(0, walkClock - dt * 2.2);
      }
      const stillMix = reduceMotion ? 0 : THREE.MathUtils.smoothstep(stillClock, 1.1, 3.6);
      const longTakeMix = reduceMotion
        ? 0
        : THREE.MathUtils.smoothstep(walkClock, 2.0, 6.2) * (1.0 - sprintMix * 0.65) * directorAuthority;

      if (revealPulse > 0.18) {
        activeBlockBeat = 'reveal';
      } else if (isWalkingTowardCam) {
        activeBlockBeat = 'walk_toward';
      } else if (isStill) {
        activeBlockBeat = 'establish';
      } else if (dollyMoveEngage < 0.55) {
        activeBlockBeat = 'step_off';
      } else if (longTakeMix > 0.35) {
        activeBlockBeat = 'long_take';
      } else {
        activeBlockBeat = 'tracking';
      }

      // Whisper-slow Antonioni/Tarkovsky architectural drift when resting outdoors (zero on reduceMotion)
      const driftLat = Math.sin(stillBreathClock * 0.24) * 0.26 * stillMix * directorAuthority;
      const driftPush = -Math.sin(stillBreathClock * 0.17) * 0.28 * stillMix * directorAuthority;
      const revealPull = revealPulse * 1.15 * exteriorFactor;
      const revealLow = -revealPulse * 0.09 * exteriorFactor;

      // 4. Resolve Coverage Mode (`director` | `profile` | `lead` | `master` | `dolly`)
      let openDist;
      let openFov;
      let openHeight;
      let openEyeBias;
      let openLat;
      let openFwdLead;
      let openAz = 0;
      let openPitchBias = 0;
      let openGaze = 0;

      if (blockingMode === 'profile' && canDirect) {
        // SIDE TRACKING SHOT: ±64° parallel Steadicam glide alongside the visitor with nose-room ahead!
        const flank = leadSide;
        openDist = 4.95 + sprintMix * 0.55 + revealPull;
        openFov = 36.5 + (reduceMotion ? 0 : sprintMix * 5.0);
        openHeight = 1.24 - sprintMix * 0.08;
        openEyeBias = 0.06;
        openLat = 0.10 * flank;
        openFwdLead = 0.35;
        targetMoveFwdLook = 1.22; // shifts aim cleanly ahead of actor's nose!
        openAz = flank * 1.12 * exteriorFactor; // ±64° true cinema profile track!
        openPitchBias = 0.015;
        omegaDist = 4.2;
        omegaFov = 4.5;
        omegaLat = 3.2;
        omegaAz = 4.5;
      } else if (blockingMode === 'lead' && canDirect) {
        // FRONT LEAD TRACKING SHOT: Retreating 3/4 front dolly framing face, coat & scarf as actor walks toward lens!
        const leadFlank = leadSide;
        openDist = 3.72 + sprintMix * 0.42;
        openFov = 36.0 + (reduceMotion ? 0 : sprintMix * 4.0);
        openHeight = 1.36 - sprintMix * 0.05;
        openEyeBias = 0.04;
        openLat = 0.34 * leadFlank;
        openFwdLead = 0.0;
        targetMoveFwdLook = 0.0;
        openAz = leadFlank * 2.66 * exteriorFactor; // ±152.5° 3/4 front-lead dolly!
        openPitchBias = 0.01;
        omegaDist = 4.5;
        omegaFov = 4.8;
        omegaLat = 3.5;
        omegaAz = 4.5;
      } else if (blockingMode === 'master' && canDirect) {
        // WIDE ARCHITECTURAL MASTER: Monumental 50mm-equivalent low-angle Antonioni wide tableau
        openDist = 7.65 + sprintMix * 0.65 + driftPush + revealPull;
        openFov = 34.2 + (reduceMotion ? 0 : sprintMix * 4.0);
        openHeight = 1.04 + revealLow;
        openEyeBias = -0.06;
        openLat = leadSide * 0.85 + driftLat;
        openFwdLead = 2.65;
        openAz = -leadSide * 0.34 * exteriorFactor * (0.45 + 0.55 * directorAuthority);
        openPitchBias = Math.max(0.035, zonePitchBias);
        openGaze = Math.min(0.24, zoneGazeMax * 1.15) * subjectWeight * directorAuthority;
        omegaDist = 2.8;
        omegaFov = 3.2;
        omegaLat = 2.2;
        omegaAz = 2.6;
      } else if (blockingMode === 'dolly' || !canDirect) {
        // CLASSIC 35mm REAR SIDEWALK DOLLY (or tight flashlight/vault/interior override)
        openDist = THREE.MathUtils.lerp(4.28, 4.52, walkMixClamped) + sprintMix * 0.38 + accelPull;
        openFov = (flashlightOn ? 38.0 : 39.5) + (reduceMotion ? 0 : sprintMix * 6.0 + (vaulting ? 2.4 : 0));
        openHeight = (flashlightOn ? 1.44 : 1.32) + (vaulting ? 0.12 : 0);
        openEyeBias = 0.16;
        const turnLeadLat = reduceMotion ? 0 : THREE.MathUtils.clamp(-turnVel * 0.065 * walkMix, -0.18, 0.18);
        openLat = (flashlightOn ? 0.44 : 0.26) + turnLeadLat;
        openFwdLead = THREE.MathUtils.lerp(2.15, 2.75, sprintMix);
        openAz = 0;
        openPitchBias = 0;
        openGaze = 0;
      } else {
        // DEFAULT: AUTOMATIC DIRECTOR BLOCKING (`director`)
        // Spatial Zone setup + Sightline 2-Subject Framing + Long-Take Steadicam Sweep + Stillness Sculpt!
        const walkTowardCompress = isWalkingTowardCam ? -0.58 : 0.0;
        const slowFovTighten = slowMix * -2.8;
        const cornerArcRad = reduceMotion
          ? 0
          : THREE.MathUtils.clamp(turnVel * 0.12 * walkMixClamped, -0.18, 0.18);
        // Sustained walk organically blooms wider & more oblique (Cuaron / Wenders long-take sweep!);
        // pausing settles deeper into a 3/4 sculptural establishing frame!
        const stillObliqueExtra = 0.12 * stillMix;
        const longTakeObliqueExtra = 0.22 * longTakeMix;
        const longTakeDistExtra = 0.92 * longTakeMix;
        const longTakeFovTighten = -2.2 * longTakeMix;
        const longTakeLow = -0.07 * longTakeMix;

        // Place camera on OPEN side (-leadSide) looking obliquely across visitor toward the open third / subject!
        const obliqueBase = -leadSide * Math.min(0.58, zoneObliqueMag + stillObliqueExtra + longTakeObliqueExtra);
        openAz = (obliqueBase + cornerArcRad) * exteriorFactor * directorAuthority;

        openDist =
          THREE.MathUtils.lerp(zoneDist - 0.12, zoneDist + 0.18, walkMixClamped) +
          longTakeDistExtra +
          sprintMix * 0.46 +
          accelPull +
          walkTowardCompress +
          driftPush +
          revealPull;
        openFov =
          zoneFov +
          (reduceMotion ? 0 : slowFovTighten + longTakeFovTighten + sprintMix * 7.2) +
          revealPulse * -1.4;
        openHeight = zoneHeight + longTakeLow - sprintMix * 0.08 + revealLow;
        openEyeBias = zoneEyeBias - 0.03 * longTakeMix;
        openLat = leadSide * (zoneLatMag + 0.16 * longTakeMix) + driftLat;
        openFwdLead = THREE.MathUtils.lerp(2.25, 2.85, sprintMix);
        openPitchBias = zonePitchBias * exteriorFactor * (0.35 + 0.65 * directorAuthority);
        openGaze = zoneGazeMax * subjectWeight * exteriorFactor * directorAuthority;

        // Unhurried, authoritative film-operator spring frequencies (smooth Chapman dolly & fluid head)
        omegaDist = 3.0;
        omegaFov = 3.4;
        omegaLat = 2.5;
        omegaAz = lookIdleSec < 0.35 ? 5.8 : 2.4;
      }

      const flashlightTighten = flashlightOn ? -1.15 : 0;
      const vaultSurge = vaulting ? -0.32 : 0;
      const interiorDist = THREE.MathUtils.lerp(openDist + flashlightTighten + vaultSurge, 1.92, lastInteriorTighten);
      targetDist = Math.max(1.65, interiorDist);
      targetFov = THREE.MathUtils.lerp(openFov, 44.0, lastInteriorTighten);
      targetLat = THREE.MathUtils.lerp(openLat, flashlightOn ? 0.44 : 0.28, lastInteriorTighten);
      targetFwdLead = openFwdLead * (1 - lastInteriorTighten * 0.48);
      targetHeight = THREE.MathUtils.lerp(openHeight, 1.38, lastInteriorTighten);
      targetEyeBias = THREE.MathUtils.lerp(openEyeBias, 0.22, lastInteriorTighten);
      targetAzOffset = openAz * exteriorFactor;
      targetPitchBias = openPitchBias * exteriorFactor;
      targetGazeWeight = openGaze * exteriorFactor;

      // Rapid safety unwind indoors so oblique angles never linger inside concrete tower walls
      if (lastInteriorTighten > 0.25) {
        omegaAz = Math.max(omegaAz, 14.0);
        omegaDist = Math.max(omegaDist, 11.0);
        omegaLat = Math.max(omegaLat, 10.0);
      }

      // Dead-level 0° horizon during walk/idle; whisper-restrained <= 0.8° Steadicam roll only at sprint
      targetRoll = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(-turnVel * 0.006 * sprintMix, -0.014, 0.014);

      // Crisp fluid-head orbit responsiveness while dollyAnchor carries the patient cinema translation mass
      omegaPos = THREE.MathUtils.lerp(11.5, 17.5, sprintMix) + lastInteriorTighten * 5.5;
      omegaTgt = THREE.MathUtils.lerp(12.5, 22.0, sprintMix) + lastInteriorTighten * 6.0;
    }

    // Crisp match-on-action Director Coverage Cut when cycling [Z] (`director` / `profile` / `lead` / `master` / `dolly`):
    // snaps framing cleanly onto the new camera setup without a dizzying 180° orbit spin!
    const doCoverageCut = pendingCoverageCut && !isDialogue && !isRidingBike;
    if (doCoverageCut) {
      pendingCoverageCut = false;
      distSpring.v = targetDist;
      distSpring.d = 0;
      leadLatSpring.v = targetLat;
      leadLatSpring.d = 0;
      leadFwdSpring.v = targetFwdLead;
      leadFwdSpring.d = 0;
      heightSpring.v = targetHeight;
      heightSpring.d = 0;
      rollSpring.v = targetRoll;
      rollSpring.d = 0;
      azOffsetSpring.v = targetAzOffset;
      azOffsetSpring.d = 0;
      pitchBiasSpring.v = targetPitchBias;
      pitchBiasSpring.d = 0;
      eyeBiasSpring.v = targetEyeBias;
      eyeBiasSpring.d = 0;
      gazeWeightSpring.v = targetGazeWeight;
      gazeWeightSpring.d = 0;
      fovSpring.v = targetFov;
      fovSpring.d = 0;
    }

    const curDist = doCoverageCut ? targetDist : stepSpringScalar(distSpring, targetDist, omegaDist, dt);
    const curLat = doCoverageCut ? targetLat : stepSpringScalar(leadLatSpring, targetLat, omegaLat, dt);
    const curFwdLead = doCoverageCut ? targetFwdLead : stepSpringScalar(leadFwdSpring, targetFwdLead, 5.5, dt);
    const curHeight = doCoverageCut ? targetHeight : stepSpringScalar(heightSpring, targetHeight, 4.8, dt);
    const curRoll = doCoverageCut ? targetRoll : stepSpringScalar(rollSpring, targetRoll, 9.0, dt);
    const curAzOffset = doCoverageCut ? targetAzOffset : stepSpringScalar(azOffsetSpring, targetAzOffset, omegaAz, dt);
    const curPitchBias = doCoverageCut ? targetPitchBias : stepSpringScalar(pitchBiasSpring, targetPitchBias, 3.0, dt);
    const curEyeBias = doCoverageCut ? targetEyeBias : stepSpringScalar(eyeBiasSpring, targetEyeBias, 3.4, dt);
    const curGazeWeight = doCoverageCut ? targetGazeWeight : stepSpringScalar(gazeWeightSpring, targetGazeWeight, 2.2, dt);
    const curSlope = stepSpringScalar(
      slopeSpring,
      isRidingBike ? 0 : THREE.MathUtils.clamp(slopeGrade, -0.35, 0.35),
      5.2,
      dt
    );

    if (useFocalSubject) {
      if (!focalInitialized) {
        focalSmoothPos.copy(tmpFocalPos);
        focalInitialized = true;
      } else {
        focalSmoothPos.lerp(tmpFocalPos, 1 - Math.exp(-dt * 3.0));
      }
    }

    // Final blocked camera orientation basis (viewYaw + directorial oblique azimuth!)
    const camYaw = viewYaw + curAzOffset;
    const cFwdX = -Math.sin(camYaw);
    const cFwdZ = -Math.cos(camYaw);
    const cRightX = Math.cos(camYaw);
    const cRightZ = -Math.sin(camYaw);

    // Update decoupled Patient 35mm Dolly translation anchor for outdoor on-foot walking:
    //  - Holds gentle inertia on step-off (0.58m soft leash) so character motivates camera movement
    //  - Resists backing up briefly when visitor steps toward the lens (`walk_toward`)
    //  - Heavier patient rail in `master` / slow stroll, crisp in sprint, 0 lag indoors/bike/dialogue/reduceMotion
    const isFootDolly =
      !isDialogue &&
      !isRidingBike &&
      !vaulting &&
      !flashlightOn &&
      !reduceMotion &&
      lastInteriorTighten < 0.75;
    const dollyWeight = isFootDolly ? 1.0 - THREE.MathUtils.smoothstep(lastInteriorTighten, 0.12, 0.72) : 0.0;

    if (!dollyInitialized || !initialized || dollyAnchor.distanceToSquared(worldPos) > 25.0) {
      dollyAnchor.copy(worldPos);
      dollyVel.set(0, 0, 0);
      dollyMoveEngage = 0;
      dollyInitialized = true;
    } else if (dollyWeight <= 0.01) {
      dollyAnchor.copy(worldPos);
      dollyVel.set(0, 0, 0);
      dollyMoveEngage = 0;
    } else {
      const sprintMixD = THREE.MathUtils.smoothstep(speed, 1.85, 4.75);
      const isStepping = speed > 0.18;
      const isMaster = blockingMode === 'master';
      const isWalkToward = fwdSpeed < -0.32 && speed > 0.30;
      // Smoothly ramp engagement after step-off (~0.68s patient pickup) and decay softly on halt
      const engageRate = isStepping ? (isMaster ? 1.15 : 1.38) : 2.3;
      dollyMoveEngage += ((isStepping ? 1.0 : 0.0) - dollyMoveEngage) * (1 - Math.exp(-dt * engageRate));

      const offX = worldPos.x - dollyAnchor.x;
      const offZ = worldPos.z - dollyAnchor.z;
      const offDist = Math.hypot(offX, offZ);

      // Soft patient deadzone when starting from rest: actor breaks stillness first, then dolly glides!
      const startWindow = isStepping ? (1.0 - THREE.MathUtils.smoothstep(dollyMoveEngage, 0.18, 0.80)) * (1.0 - sprintMixD) : 0.0;
      const leashBase = isMaster ? 0.92 : isSlowWalk ? 0.68 : 0.58;
      const softLeash = leashBase * startWindow * dollyWeight;

      if (offDist > 1e-4 && softLeash > 0.01) {
        const pullFrac = Math.max(0, offDist - softLeash) / offDist;
        dollyTarget.set(
          dollyAnchor.x + offX * pullFrac,
          worldPos.y,
          dollyAnchor.z + offZ * pullFrac
        );
      } else {
        dollyTarget.copy(worldPos);
      }

      // Weighted film-dolly spring frequency: extra patient in master/slow/walk-toward, velvety on walk, crisp on sprint
      let baseOmega = isStepping
        ? THREE.MathUtils.lerp(3.0, 4.4, THREE.MathUtils.smoothstep(dollyMoveEngage, 0.15, 0.85)) + sprintMixD * 4.5
        : 2.75;
      if (isMaster && isStepping) baseOmega = Math.min(baseOmega, 2.6 + sprintMixD * 3.5);
      else if (isWalkToward) baseOmega = 2.25;
      else if (isSlowWalk && isStepping) baseOmega = 2.55;
      const effOmega = THREE.MathUtils.lerp(18.0, baseOmega, dollyWeight);
      stepSpringVec3(dollyAnchor, dollyVel, dollyTarget, effOmega, dt);

      // Hard safety leash so rapid direction reversals never let the character drift out of frame
      const maxLagBase = isMaster ? 1.75 : 1.30;
      const maxLag = THREE.MathUtils.lerp(maxLagBase, 0.85, sprintMixD) * dollyWeight;
      const curLagX = worldPos.x - dollyAnchor.x;
      const curLagZ = worldPos.z - dollyAnchor.z;
      const curLag = Math.hypot(curLagX, curLagZ);
      if (curLag > maxLag && curLag > 1e-4) {
        const excess = curLag - maxLag;
        dollyAnchor.x += (curLagX / curLag) * excess;
        dollyAnchor.z += (curLagZ / curLag) * excess;
      }
      // Keep vertical anchor responsive on stairs/jumps while preserving smooth horizontal dolly glide
      dollyAnchor.y = THREE.MathUtils.lerp(dollyAnchor.y, worldPos.y, 1 - Math.exp(-dt * 12.0));
    }

    lastDollyLagM = Math.hypot(worldPos.x - dollyAnchor.x, worldPos.z - dollyAnchor.z);

    // Camera position rides the weighted dollyAnchor; fluid-head look target leads smoothly toward true worldPos!
    const anchorX = THREE.MathUtils.lerp(worldPos.x, dollyAnchor.x, dollyWeight);
    const anchorZ = THREE.MathUtils.lerp(worldPos.z, dollyAnchor.z, dollyWeight);
    const targetAnchorX = THREE.MathUtils.lerp(anchorX, worldPos.x, 0.65);
    const targetAnchorZ = THREE.MathUtils.lerp(anchorZ, worldPos.z, 0.65);

    const slopeMoveW = isRidingBike ? 0 : THREE.MathUtils.smoothstep(speed, 0.25, 1.6);
    const slopeTargetY = curSlope * 0.34 * slopeMoveW;
    const slopePitchBias = -curSlope * 0.08 * slopeMoveW;
    const effectiveRawPitch = blockingMode === 'lead' ? THREE.MathUtils.clamp(rawPitch * 0.45, -0.24, 0.24) : rawPitch;
    const pitch = THREE.MathUtils.clamp(effectiveRawPitch + slopePitchBias + curPitchBias, -0.68, 0.54);

    // Zero artificial footstep bob on walk (true fluid dolly rail!); ultra-subtle weight micro-cadence only at sprint
    const sprintBobW = !reduceMotion && !isRidingBike && !isDialogue && grounded && !vaulting ? runMix : 0;
    const camBobY = Math.cos(stridePhase * 2.0) * 0.006 * sprintBobW;
    const camSwayX = Math.sin(stridePhase) * 0.005 * sprintBobW;
    const landCamDip = reduceMotion || isRidingBike ? 0 : Math.max(0, landingSpring) * 0.045;

    const headY = footY + curHeight - landCamDip + weightDip + camBobY;

    if (isDialogue && dialogueTargetPos) {
      // Blend look target gently toward the speaking NPC's face while keeping player shoulder framed
      desiredTarget.set(
        THREE.MathUtils.lerp(worldPos.x + cRightX * curLat + cFwdX * curFwdLead, dialogueTargetPos.x, 0.62),
        THREE.MathUtils.lerp(headY + 0.06, dialogueTargetPos.y + 1.54, 0.62),
        THREE.MathUtils.lerp(worldPos.z + cRightZ * curLat + cFwdZ * curFwdLead, dialogueTargetPos.z, 0.62)
      );
    } else {
      desiredTarget.set(
        targetAnchorX + cRightX * (curLat + camSwayX) + cFwdX * curFwdLead + moveFwdX * targetMoveFwdLook,
        headY + Math.sin(pitch) * 1.15 + slopeTargetY,
        targetAnchorZ + cRightZ * (curLat + camSwayX) + cFwdZ * curFwdLead + moveFwdZ * targetMoveFwdLook
      );
      // Directorial two-subject framing: gently acknowledge the active monument/horse/bus in negative space!
      if (focalInitialized && curGazeWeight > 0.004) {
        desiredTarget.lerp(focalSmoothPos, curGazeWeight);
      }
    }

    const horizDist = Math.cos(pitch) * curDist;
    const vertOffset = -Math.sin(pitch) * curDist;
    let cx = anchorX - cFwdX * horizDist + cRightX * (curLat + camSwayX);
    let cz = anchorZ - cFwdZ * horizDist + cRightZ * (curLat + camSwayX);
    let cy = headY + curEyeBias + vertOffset;

    // 4-station terrain clearance along boom (catches sharp berms, crests & downhill transitions)
    const minY = computeBoomMinTerrainY(worldPos.x, worldPos.z, cx, cz, 0.44, 0.30);
    if (cy < minY) cy = minY;
    desiredPos.set(cx, cy, cz);

    // Clip boom strictly inside Commentator Tower concrete walls & ceiling (no ramp delay on teleports)
    tmpPivotWorld.set(worldPos.x, headY + 0.12, worldPos.z);
    constrainToTowerInterior(tmpPivotWorld, desiredPos);

    if (!initialized || doCoverageCut) {
      smoothPos.copy(desiredPos);
      smoothTarget.copy(desiredTarget);
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
      distSpring.v = targetDist;
      fovSpring.v = targetFov;
      rollSpring.v = targetRoll;
      leadLatSpring.v = targetLat;
      leadFwdSpring.v = targetFwdLead;
      azOffsetSpring.v = targetAzOffset;
      pitchBiasSpring.v = targetPitchBias;
      eyeBiasSpring.v = targetEyeBias;
      gazeWeightSpring.v = targetGazeWeight;
      heightSpring.v = targetHeight;
      initialized = true;
    } else if (reduceMotion) {
      const k = 1 - Math.exp(-dt * 20);
      smoothPos.lerp(desiredPos, k);
      smoothTarget.lerp(desiredTarget, k);
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
    } else {
      stepSpringVec3(smoothPos, posVel, desiredPos, omegaPos, dt);
      stepSpringVec3(smoothTarget, targetVel, desiredTarget, omegaTgt, dt);
    }

    // Post-spring zero-clip guarantee: neither DGM1 terrain nor tower concrete walls may clip smoothPos
    const smoothMinY = computeBoomMinTerrainY(
      worldPos.x,
      worldPos.z,
      smoothPos.x,
      smoothPos.z,
      0.44,
      0.30
    );
    if (smoothPos.y < smoothMinY) {
      smoothPos.y = smoothMinY;
      if (posVel.y < 0) posVel.y = 0;
    }
    const preClampX = smoothPos.x;
    const preClampY = smoothPos.y;
    const preClampZ = smoothPos.z;
    if (constrainToTowerInterior(tmpPivotWorld, smoothPos)) {
      dampOutwardVelocity(preClampX, preClampY, preClampZ, smoothPos, posVel);
    }

    applyLookAndRoll(smoothPos, smoothTarget, curRoll);

    const nextFov = doCoverageCut ? targetFov : stepSpringScalar(fovSpring, targetFov, omegaFov, dt);
    if (Math.abs(camera.fov - nextFov) > 0.04) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * Authoritative, head-stabilized 1st-person eye rig:
   *  - Foot: gait heel-dip, stance sway, vestibulo-ocular reflex (VOR) counter-pitch,
   *          quiet physiological idle respiration, subtle athletic turn bank, and landing yield
   *  - Bike: critically-damped saddle/Wiegetritt/aero/standstill/braking posture springs,
   *          correct-sign vestibulo-collic corner banking (<= ±0.048 rad), and speed/brake FOV
   *  - Safety: DGM1 terrain + Commentator Tower F1–F3 ceiling clearance
   */
  function updateFirstPerson(delta, ctx) {
    activeMode = ctx.isRidingBike ? 'first_bike' : 'first_foot';
    camera.up.copy(WORLD_UP);
    const dt = Math.min(0.06, Math.max(0.001, delta));
    const {
      viewYaw,
      speed = 0,
      grounded = true,
      stridePhase = 0,
      runMix = 0,
      landingSpring = 0,
      isRidingBike = false,
      bikeSpeed = 0,
      bikeBio = null,
      reduceMotion = false,
    } = ctx;

    const weightDip = reduceMotion ? 0 : stepSpringScalar(impulseY, 0, 14.0, dt);

    let yawRate = 0;
    if (hasPrevFpYaw) {
      yawRate = THREE.MathUtils.clamp(shortestAngleDiff(prevFpYaw, viewYaw) / dt, -4.5, 4.5);
    }
    prevFpYaw = viewYaw;
    hasPrevFpYaw = true;

    const rightX = Math.cos(viewYaw);
    const rightZ = -Math.sin(viewYaw);

    if (isRidingBike) {
      const standMix = bikeBio?.standMix ?? 0;
      const aeroMix = bikeBio?.aeroMix ?? 0;
      const brakeMix = bikeBio?.brakeMix ?? 0;
      const stopMix = bikeBio?.stopMix ?? 0;
      const cornerLean = bikeBio?.cornerLean ?? 0;
      const sprintSway = bikeBio?.sprintSway ?? 0;
      const cadenceBob = bikeBio?.cadenceBobY ?? 0;
      const speedMix = THREE.MathUtils.smoothstep(Math.abs(bikeSpeed), 0.6, 10.4);

      const targetOffsetY = reduceMotion
        ? 0.14 - stopMix * 0.06
        : 0.14 + standMix * 0.15 - aeroMix * 0.16 - stopMix * 0.06 - brakeMix * 0.045;
      const targetLat = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(-sprintSway * 0.055 * (0.25 + 0.75 * standMix), -0.022, 0.022);
      // Camera Euler 'YXZ' rolls around +Z: negative rotation.z tilts camera +Y toward +X (banks RIGHT)
      const targetFpRoll = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(-(cornerLean * 0.15 + sprintSway * 0.045), -0.048, 0.048);
      const targetFpPitch = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(-brakeMix * 0.024 - aeroMix * 0.012 + weightDip * 0.15, -0.045, 0.03);

      if (!fpInitialized) {
        fpOffsetYSpring.v = targetOffsetY;
        fpOffsetYSpring.d = 0;
        fpLateralSpring.v = targetLat;
        fpLateralSpring.d = 0;
        fpRollSpring.v = targetFpRoll;
        fpRollSpring.d = 0;
        fpPitchSpring.v = targetFpPitch;
        fpPitchSpring.d = 0;
        fpInitialized = true;
      }

      const fpOffsetY = stepSpringScalar(fpOffsetYSpring, targetOffsetY, 10.5, dt);
      const fpLat = stepSpringScalar(fpLateralSpring, targetLat, 11.5, dt);
      fpRoll = stepSpringScalar(fpRollSpring, targetFpRoll, 11.5, dt);
      const fpPitch = stepSpringScalar(fpPitchSpring, targetFpPitch, 11.0, dt);

      camera.position.x += rightX * fpLat;
      camera.position.y += fpOffsetY + (reduceMotion ? 0 : cadenceBob * 0.45) + weightDip;
      camera.position.z += rightZ * fpLat;
      constrainFirstPersonClearance(camera.position);

      camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x + fpPitch, -0.72, 0.60);
      camera.rotation.z = fpRoll;

      const targetFov = reduceMotion
        ? 60
        : THREE.MathUtils.lerp(60, 68, speedMix) + aeroMix * 2.5 - brakeMix * 2.0;
      const nextFov = stepSpringScalar(fovSpring, targetFov, 8.0, dt);
      if (Math.abs(camera.fov - nextFov) > 0.04) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
    } else {
      fpBreathClock += dt;
      const targetFpBob = !reduceMotion && grounded ? THREE.MathUtils.smoothstep(speed, 0.12, 1.25) : 0;
      fpBobAmount += (targetFpBob - fpBobAmount) * (1 - Math.exp(-dt * 11));

      const idleMix = !reduceMotion && grounded ? 1 - fpBobAmount : 0;
      const breath = Math.sin(fpBreathClock * 1.45);
      const breathY = breath * 0.0035 * idleMix;
      const breathPitch = -breath * 0.0007 * idleMix;

      let heelDip = 0;
      let latSway = 0;
      let landDip = 0;
      if (!reduceMotion) {
        heelDip = -(0.5 + 0.5 * Math.cos(stridePhase * 2.0)) * THREE.MathUtils.lerp(0.018, 0.034, runMix) * fpBobAmount;
        latSway = Math.sin(stridePhase) * THREE.MathUtils.lerp(0.008, 0.015, runMix) * fpBobAmount;
        landDip = -Math.max(0, landingSpring) * 0.068 + weightDip;
      }

      // Vestibulo-ocular reflex (VOR): subtle upward counter-pitch on heel-strike keeps horizon rock-steady;
      // soft downward neck compliance on heavy landing absorption.
      const targetFpPitch = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(
            -heelDip * 0.16 - Math.max(0, landingSpring) * 0.045 + weightDip * 0.16 + breathPitch,
            -0.06,
            0.03
          );
      // Subtle athletic turn bank when moving + whisper-soft stance roll (zero when standing still)
      const targetFpRoll = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(
            yawRate * 0.014 * (0.25 + 0.75 * runMix) * fpBobAmount - Math.sin(stridePhase) * 0.0035 * fpBobAmount,
            -0.028,
            0.028
          );

      if (!fpInitialized) {
        fpOffsetYSpring.v = 0;
        fpOffsetYSpring.d = 0;
        fpLateralSpring.v = 0;
        fpLateralSpring.d = 0;
        fpRollSpring.v = 0;
        fpRollSpring.d = 0;
        fpPitchSpring.v = 0;
        fpPitchSpring.d = 0;
        fpInitialized = true;
      }

      const fpOffsetY = stepSpringScalar(fpOffsetYSpring, 0, 10.5, dt);
      const fpLat = stepSpringScalar(fpLateralSpring, 0, 11.5, dt);
      fpRoll = stepSpringScalar(fpRollSpring, targetFpRoll, 12.0, dt);
      const fpPitch = stepSpringScalar(fpPitchSpring, targetFpPitch, 13.5, dt);

      const totalLat = latSway + fpLat;
      camera.position.x += rightX * totalLat;
      camera.position.y += fpOffsetY + heelDip + landDip + breathY;
      camera.position.z += rightZ * totalLat;
      constrainFirstPersonClearance(camera.position);

      camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x + fpPitch, -0.72, 0.60);
      camera.rotation.z = fpRoll;

      const targetFov = 60 + (reduceMotion ? 0 : runMix * 5.0);
      const nextFov = stepSpringScalar(fovSpring, targetFov, 8.0, dt);
      if (Math.abs(camera.fov - nextFov) > 0.04) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
    }
  }

  /**
   * Dedicated BSAG Bus 25 passenger camera rig:
   *  - 'first': zero-lag panoramic seated passenger eye inside the eCitaro G cabin
   *             with subtle damped road compliance (respects reduceMotion)
   *  - 'third': cinematic Steadicam chase orbit framing the full 18m articulated bus
   */
  function updateBusPassenger(delta, ctx) {
    const {
      busPose,
      cameraMode = 'first',
      viewYaw = 0,
      viewPitch = 0,
      reduceMotion = false,
      nowSec = 0,
    } = ctx || {};
    if (!busPose || !busPose.riding) return;

    fpInitialized = false;
    hasPrevFpYaw = false;
    const dt = Math.min(0.06, Math.max(0.001, delta));
    const speedMix = THREE.MathUtils.smoothstep(busPose.speedMs || 0, 0.5, 10.6);

    if (cameraMode === 'first') {
      activeMode = 'bus_first';
      camera.up.copy(WORLD_UP);
      const vibY = reduceMotion ? 0 : Math.sin(nowSec * 13.5) * 0.0032 * speedMix;
      const vibX = reduceMotion ? 0 : Math.cos(nowSec * 9.2) * 0.0020 * speedMix;
      camera.position.set(
        busPose.eyeWorldPos.x + vibX,
        busPose.eyeWorldPos.y + vibY,
        busPose.eyeWorldPos.z
      );
      const subtleRoll = reduceMotion ? 0 : THREE.MathUtils.clamp((busPose.busRoll || 0) * 0.35, -0.02, 0.02);
      fpRoll = subtleRoll;
      camera.rotation.set(
        THREE.MathUtils.clamp(viewPitch, -0.52, 0.44),
        viewYaw,
        subtleRoll,
        'YXZ'
      );
      const targetFov = THREE.MathUtils.lerp(61, 65, speedMix);
      const nextFov = stepSpringScalar(fovSpring, targetFov, 7.5, dt);
      if (Math.abs(camera.fov - nextFov) > 0.04) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
      return;
    }

    // Smooth cinematic 3rd-person exterior chase framing around the 18m articulated BSAG eCitaro G
    activeMode = 'bus_third';
    const pitch = THREE.MathUtils.clamp(viewPitch, -0.58, 0.24);
    const cFwdX = -Math.sin(viewYaw);
    const cFwdZ = -Math.cos(viewYaw);
    const targetDist = THREE.MathUtils.lerp(13.6, 15.2, speedMix);
    const curDist = stepSpringScalar(distSpring, targetDist, 7.5, dt);
    const targetFov = THREE.MathUtils.lerp(48, 54, speedMix);

    const anchorX = busPose.busCenter.x;
    const anchorY = busPose.busCenter.y + 2.25;
    const anchorZ = busPose.busCenter.z;

    desiredTarget.set(anchorX + cFwdX * 2.2, anchorY + Math.sin(pitch) * 1.4, anchorZ + cFwdZ * 2.2);
    const horizDist = Math.cos(pitch) * curDist;
    const vertOffset = -Math.sin(pitch) * curDist;
    const cx = anchorX - cFwdX * horizDist;
    const cz = anchorZ - cFwdZ * horizDist;
    const minBusY = computeBoomMinTerrainY(anchorX, anchorZ, cx, cz, 1.15, 0.75);
    const cy = Math.max(minBusY, anchorY + 1.85 + vertOffset);
    desiredPos.set(cx, cy, cz);

    if (!initialized) {
      smoothPos.copy(desiredPos);
      smoothTarget.copy(desiredTarget);
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
      initialized = true;
    } else if (reduceMotion) {
      const k = 1 - Math.exp(-dt * 16);
      smoothPos.lerp(desiredPos, k);
      smoothTarget.lerp(desiredTarget, k);
    } else {
      stepSpringVec3(smoothPos, posVel, desiredPos, 13.0, dt);
      stepSpringVec3(smoothTarget, targetVel, desiredTarget, 18.0, dt);
    }

    const smoothBusMinY = computeBoomMinTerrainY(
      anchorX,
      anchorZ,
      smoothPos.x,
      smoothPos.z,
      1.15,
      0.75
    );
    if (smoothPos.y < smoothBusMinY) {
      smoothPos.y = smoothBusMinY;
      if (posVel.y < 0) posVel.y = 0;
    }

    applyLookAndRoll(smoothPos, smoothTarget, 0);
    const nextFov = stepSpringScalar(fovSpring, targetFov, 7.5, dt);
    if (Math.abs(camera.fov - nextFov) > 0.04) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
  }

  function getRestingFollowFrame(worldPos, viewYaw, cameraMode = 'third') {
    const footY = worldPos.y - 0.90;
    const fwdX = -Math.sin(viewYaw);
    const fwdZ = -Math.cos(viewYaw);
    const rightX = Math.cos(viewYaw);
    const rightZ = -Math.sin(viewYaw);
    if (cameraMode === 'first') {
      return {
        position: new THREE.Vector3(worldPos.x, footY + 1.72, worldPos.z),
        target: new THREE.Vector3(worldPos.x + fwdX * 4.0, footY + 1.66, worldPos.z + fwdZ * 4.0),
        fov: 60,
      };
    }
    const dist = 4.45;
    const lat = 0.34;
    const headY = footY + 1.24;
    const cx = worldPos.x - fwdX * dist + rightX * lat;
    const cz = worldPos.z - fwdZ * dist + rightZ * lat;
    const minY = computeBoomMinTerrainY(worldPos.x, worldPos.z, cx, cz, 0.44, 0.30);
    const cy = Math.max(minY, headY + 0.10);
    const pos = new THREE.Vector3(cx, cy, cz);
    tmpPivotWorld.set(worldPos.x, headY + 0.12, worldPos.z);
    constrainToTowerInterior(tmpPivotWorld, pos);
    return {
      position: pos,
      target: new THREE.Vector3(worldPos.x + rightX * lat + fwdX * 2.15, headY, worldPos.z + rightZ * lat + fwdZ * 2.15),
      fov: 38.5,
    };
  }

  function getTelemetry() {
    const isFirstRoll =
      activeMode === 'first_foot' || activeMode === 'first_bike' || activeMode === 'bus_first';
    const activeRoll = isFirstRoll ? -fpRoll : rollSpring.v;
    return {
      mode: activeMode,
      blockingMode,
      blockingZone: activeBlockZone,
      blockingBeat: activeBlockBeat,
      blockingSubject: activeBlockSubject,
      fov: Math.round(camera.fov * 10) / 10,
      boomDist: Math.round(distSpring.v * 100) / 100,
      dollyLagM: Math.round(lastDollyLagM * 100) / 100,
      obliqueDeg: Math.round(THREE.MathUtils.radToDeg(azOffsetSpring.v) * 10) / 10,
      lateralM: Math.round(leadLatSpring.v * 100) / 100,
      gazeWeight: Math.round(gazeWeightSpring.v * 100) / 100,
      directorAuthority: Math.round(lastDirectorAuthority * 100) / 100,
      rollDeg: Math.round(THREE.MathUtils.radToDeg(activeRoll) * 100) / 100,
      interiorTighten: Math.round(lastInteriorTighten * 100) / 100,
      transitioning: Boolean(transition),
    };
  }

  return {
    reset,
    addWeightImpulse,
    setBlockingMode,
    cycleBlockingMode,
    getBlockingMode,
    startTransition,
    cancelTransition,
    isTransitioning,
    updateTransition,
    updateTitle,
    updateThirdPerson,
    updateFirstPerson,
    updateBusPassenger,
    getRestingFollowFrame,
    getTelemetry,
  };
}
