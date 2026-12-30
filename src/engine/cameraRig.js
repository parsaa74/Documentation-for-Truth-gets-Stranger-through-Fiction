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
 * Firm, Dynamic & Cinematic Camera Rig for Galopprennbahn Bremen.
 *
 * Unifies:
 *  - Curved-arc Steadicam/crane transitions with simultaneous FOV & roll interpolation
 *  - Critically-damped firm 3rd-person framing with directional look-ahead & rule-of-thirds lead
 *  - Dynamic context choreography: Walk, Sprint, Jump/Landing mass, Fence Vault, Night Flashlight,
 *    NPC Dialogue over-the-shoulder framing, and Competitive Cycling (Standstill, Road Cruise,
 *    Out-of-Saddle Wiegetritt Sprint, Aero Tuck, and Pro Cornering outside-line framing)
 *  - Restrained gimbal-damped horizon roll (max ±3.5°) & physical landing/braking impulse springs
 *  - Tower interior & terrain clearance pullback so camera never clips walls or turf
 *  - Stabilized 1st-person eye rig synced to stride, saddle height, and aero posture
 */

const WORLD_UP = new THREE.Vector3(0, 1, 0);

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

  const tmpLookFwd = new THREE.Vector3();
  const tmpCamUp = new THREE.Vector3(0, 1, 0);
  const tmpLocalTower = new THREE.Vector3();
  const tmpPivotLocal = new THREE.Vector3();
  const tmpCamLocal = new THREE.Vector3();
  const tmpPivotWorld = new THREE.Vector3();
  const tmpCurPos = new THREE.Vector3();
  const tmpCurTgt = new THREE.Vector3();
  const tmpClampNormal = new THREE.Vector3();

  const distSpring = { v: 4.35, d: 0 };
  const fovSpring = { v: 39.5, d: 0 };
  const rollSpring = { v: 0, d: 0 };
  const leadLatSpring = { v: 0.26, d: 0 };
  const leadFwdSpring = { v: 2.15, d: 0 };
  const heightSpring = { v: 1.32, d: 0 };
  const impulseY = { v: 0, d: 0 };
  const slopeSpring = { v: 0, d: 0 };
  const fpRollSpring = { v: 0, d: 0 };
  const fpPitchSpring = { v: 0, d: 0 };
  const fpOffsetYSpring = { v: 0, d: 0 };
  const fpLateralSpring = { v: 0, d: 0 };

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

  function reset(snapFov = null) {
    initialized = false;
    dollyInitialized = false;
    dollyMoveEngage = 0;
    lastDollyLagM = 0;
    dollyVel.set(0, 0, 0);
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
      distSpring.v = 4.35;
      distSpring.d = 0;
      leadLatSpring.v = 0.26;
      leadLatSpring.d = 0;
      leadFwdSpring.v = 2.15;
      leadFwdSpring.d = 0;
      heightSpring.v = 1.32;
      heightSpring.d = 0;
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
   * Firm, dynamic 3rd-person cinema camera for Walk, Sprint, Vault, Flashlight,
   * NPC Dialogue, and Competitive Cycling.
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
      reduceMotion = false,
    } = ctx;

    const dt = Math.min(0.06, Math.max(0.001, delta));
    const rawPitch = THREE.MathUtils.clamp(viewPitch, -0.68, 0.54);
    const isDialogue = Boolean(dialogueTargetPos);

    // Step critically-damped physical weight impulse back to zero
    const weightDip = reduceMotion ? 0 : stepSpringScalar(impulseY, 0, 14.0, dt);

    // Tightness factor inside Commentator Tower / narrow stairs
    const rawInterior = isRidingBike ? 0 : sampleInteriorTightness(worldPos.x, worldPos.z, footY);
    lastInteriorTighten += (rawInterior - lastInteriorTighten) * (1 - Math.exp(-dt * 8.5));

    const cFwdX = -Math.sin(viewYaw);
    const cFwdZ = -Math.cos(viewYaw);
    const cRightX = Math.cos(viewYaw);
    const cRightZ = -Math.sin(viewYaw);

    let targetDist;
    let targetFov;
    let targetRoll = 0;
    let targetLat;
    let targetFwdLead;
    let targetHeight;
    let omegaPos;
    let omegaTgt;

    if (isDialogue) {
      // Intimate cinema over-the-shoulder two-shot framing when speaking with Bremen locals
      activeMode = 'dialogue';
      targetDist = 2.38;
      targetFov = 41.0;
      targetLat = 0.56;
      targetFwdLead = 1.85;
      targetHeight = 1.44;
      targetRoll = 0;
      omegaPos = 10.5;
      omegaTgt = 13.5;
    } else if (isRidingBike) {
      activeMode = 'bike';
      const absBikeSpd = Math.abs(bikeSpeed);
      const speedMix = THREE.MathUtils.smoothstep(absBikeSpd, 0.6, 10.4);
      const standMix = bikeBio?.standMix ?? 0;
      const aeroMix = bikeBio?.aeroMix ?? 0;
      const cornerMix = bikeBio?.cornerMix ?? 0;
      const brakeMix = bikeBio?.brakeMix ?? 0;
      const cornerLean = bikeBio?.cornerLean ?? 0;
      const sprintSway = bikeBio?.sprintSway ?? 0;

      // Heroic cycling chase-cam:
      //  - Pulls slightly back & lowers into an aerodynamic chase angle at high speed
      //  - Tightens slightly forward during hard braking for palpable deceleration mass
      //  - Shifts laterally toward the OUTSIDE of corners so the road curving ahead opens up cleanly!
      targetDist =
        THREE.MathUtils.lerp(3.48, 4.18, speedMix) +
        standMix * 0.14 -
        brakeMix * 0.28 +
        cornerMix * 0.16;

      // Dynamic speed lens: 49° stopped -> 54° cruise -> 61° full-gas sprint/aero tuck
      targetFov =
        THREE.MathUtils.lerp(49.5, 58.5, speedMix) +
        standMix * 1.8 +
        aeroMix * 2.2 -
        brakeMix * 2.0;

      // Rule-of-thirds corner anticipation: slide gently to outside of turn so exit line is unobstructed
      const cornerLead = THREE.MathUtils.clamp(-bikeSteer * (0.24 + 0.34 * cornerMix) * speedMix, -0.58, 0.58);
      targetLat = 0.18 + cornerLead;
      targetFwdLead = THREE.MathUtils.lerp(1.65, 2.65, speedMix);
      targetHeight = 1.62 + standMix * 0.12 - aeroMix * 0.12 - cornerMix * 0.08;

      // Restrained, firm cinema banking roll into fast corners (max ~3.2° — grounded, never dizzy)
      targetRoll = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(cornerLean * 0.18 + sprintSway * 0.055, -0.056, 0.056);

      // Firm high-frequency Steadicam lock at cycling speed
      omegaPos = THREE.MathUtils.lerp(15.5, 21.0, speedMix);
      omegaTgt = THREE.MathUtils.lerp(22.0, 29.0, speedMix);
    } else {
      // Patient 35mm Cinema Dolly Follow (inspired by European 35mm prime Steadicam tracking):
      //  - 39.5° vertical FOV (~35mm full-frame prime lens, zero wide-angle distortion)
      //  - Full-body chest-level framing (~4.35m trailing distance, level 0° horizon)
      //  - Delayed weighted dolly pickup lets the visitor take their first step into frame
      //    before the camera glides smoothly behind them, while fluid-head look stays crisp!
      activeMode = vaulting ? 'vault' : flashlightOn ? 'flashlight' : runMix > 0.3 ? 'sprint' : 'walk';
      const walkMixClamped = THREE.MathUtils.smoothstep(speed, 0.22, 1.55);
      const sprintMix = THREE.MathUtils.smoothstep(speed, 1.85, 4.75);
      const accelPull = reduceMotion ? 0 : THREE.MathUtils.clamp(accel * 0.042, -0.14, 0.24);

      const openDist = THREE.MathUtils.lerp(4.28, 4.52, walkMixClamped) + sprintMix * 0.38 + accelPull;
      const flashlightTighten = flashlightOn ? -1.15 : 0;
      const vaultSurge = vaulting ? -0.32 : 0;
      const interiorDist = THREE.MathUtils.lerp(openDist + flashlightTighten + vaultSurge, 1.92, lastInteriorTighten);
      targetDist = Math.max(1.65, interiorDist);

      // Authentic 35mm prime focal length (39.5° walk -> 45.5° sprint -> 38.0° focused flashlight)
      const baseFov = flashlightOn ? 38.0 : 39.5;
      const openFov = baseFov + (reduceMotion ? 0 : sprintMix * 6.0 + (vaulting ? 2.4 : 0));
      targetFov = THREE.MathUtils.lerp(openFov, 44.0, lastInteriorTighten);

      // Subtle off-center cinema composition (~46% screen X) opening foreground/architecture on the right
      const turnLeadLat = reduceMotion ? 0 : THREE.MathUtils.clamp(-turnVel * 0.065 * walkMix, -0.18, 0.18);
      const baseShoulder = flashlightOn ? 0.44 : THREE.MathUtils.lerp(0.26, 0.28, lastInteriorTighten);
      targetLat = baseShoulder + turnLeadLat;
      targetFwdLead = THREE.MathUtils.lerp(2.15, 2.75, sprintMix) * (1 - lastInteriorTighten * 0.48);
      targetHeight = (flashlightOn ? 1.44 : 1.32) + (vaulting ? 0.12 : 0) - lastInteriorTighten * 0.04;

      // Dead-level 0° horizon during walk/idle; whisper-restrained <= 0.8° Steadicam roll only at sprint
      targetRoll = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(-turnVel * 0.006 * sprintMix, -0.014, 0.014);

      // Crisp fluid-head orbit responsiveness while dollyAnchor carries the patient cinema translation mass
      omegaPos = THREE.MathUtils.lerp(12.0, 17.5, sprintMix) + lastInteriorTighten * 5.5;
      omegaTgt = THREE.MathUtils.lerp(13.5, 22.0, sprintMix) + lastInteriorTighten * 6.0;
    }

    const curDist = stepSpringScalar(distSpring, targetDist, 7.5, dt);
    const curLat = stepSpringScalar(leadLatSpring, targetLat, 6.8, dt);
    const curFwdLead = stepSpringScalar(leadFwdSpring, targetFwdLead, 7.5, dt);
    const curHeight = stepSpringScalar(heightSpring, targetHeight, 8.5, dt);
    const curRoll = stepSpringScalar(rollSpring, targetRoll, 9.0, dt);
    const curSlope = stepSpringScalar(
      slopeSpring,
      isRidingBike ? 0 : THREE.MathUtils.clamp(slopeGrade, -0.35, 0.35),
      5.2,
      dt
    );

    // Update decoupled Patient 35mm Dolly translation anchor for outdoor on-foot walking:
    //  - Holds gentle inertia on step-off (0.48m soft leash) so character steps organically into frame
    //  - Smoothly glides behind on a weighted track (omega 3.1 -> 8.8), coasting to a velvety stop
    //  - Tightens seamlessly to 0 lag indoors, on bike, in dialogue, vaulting, or with reduceMotion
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
      // Smoothly ramp engagement after step-off (~0.65s patient pickup) and decay softly on halt
      const engageRate = isStepping ? 1.45 : 2.4;
      dollyMoveEngage += ((isStepping ? 1.0 : 0.0) - dollyMoveEngage) * (1 - Math.exp(-dt * engageRate));

      const offX = worldPos.x - dollyAnchor.x;
      const offZ = worldPos.z - dollyAnchor.z;
      const offDist = Math.hypot(offX, offZ);

      // Soft patient deadzone when starting from rest: lets the visitor take a full step (~0.50m)
      // forward before the dolly smoothly catches up, then settles cleanly all the way in on stop!
      const startWindow = isStepping ? (1.0 - THREE.MathUtils.smoothstep(dollyMoveEngage, 0.18, 0.78)) * (1.0 - sprintMixD) : 0.0;
      const softLeash = 0.52 * startWindow * dollyWeight;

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

      // Weighted film-dolly spring frequency: patient & velvety on walk (3.2 -> 4.6), brisk on sprint (8.8), gentle coast-in on stop (2.9)
      const baseOmega = isStepping
        ? THREE.MathUtils.lerp(3.2, 4.6, THREE.MathUtils.smoothstep(dollyMoveEngage, 0.15, 0.85)) + sprintMixD * 4.4
        : 2.85;
      const effOmega = THREE.MathUtils.lerp(18.0, baseOmega, dollyWeight);
      stepSpringVec3(dollyAnchor, dollyVel, dollyTarget, effOmega, dt);

      // Hard safety leash so rapid direction reversals never let the character drift out of frame
      const maxLag = THREE.MathUtils.lerp(1.25, 0.85, sprintMixD) * dollyWeight;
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

    // Camera position rides the weighted dollyAnchor; fluid-head look target leads gently toward true worldPos!
    const anchorX = THREE.MathUtils.lerp(worldPos.x, dollyAnchor.x, dollyWeight);
    const anchorZ = THREE.MathUtils.lerp(worldPos.z, dollyAnchor.z, dollyWeight);
    const targetAnchorX = THREE.MathUtils.lerp(anchorX, worldPos.x, 0.62);
    const targetAnchorZ = THREE.MathUtils.lerp(anchorZ, worldPos.z, 0.62);

    const slopeMoveW = isRidingBike ? 0 : THREE.MathUtils.smoothstep(speed, 0.25, 1.6);
    const slopeTargetY = curSlope * 0.34 * slopeMoveW;
    const slopePitchBias = -curSlope * 0.08 * slopeMoveW;
    const pitch = THREE.MathUtils.clamp(rawPitch + slopePitchBias, -0.68, 0.54);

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
        targetAnchorX + cRightX * (curLat + camSwayX) + cFwdX * curFwdLead,
        headY + Math.sin(pitch) * 1.15 + slopeTargetY,
        targetAnchorZ + cRightZ * (curLat + camSwayX) + cFwdZ * curFwdLead
      );
    }

    const horizDist = Math.cos(pitch) * curDist;
    const vertOffset = -Math.sin(pitch) * curDist;
    const camEyeBias = isRidingBike ? 0.24 : THREE.MathUtils.lerp(0.16, 0.22, lastInteriorTighten);
    let cx = anchorX - cFwdX * horizDist + cRightX * (curLat + camSwayX);
    let cz = anchorZ - cFwdZ * horizDist + cRightZ * (curLat + camSwayX);
    let cy = headY + camEyeBias + vertOffset;

    // 4-station terrain clearance along boom (catches sharp berms, crests & downhill transitions)
    const minY = computeBoomMinTerrainY(worldPos.x, worldPos.z, cx, cz, 0.44, 0.30);
    if (cy < minY) cy = minY;
    desiredPos.set(cx, cy, cz);

    // Clip boom strictly inside Commentator Tower concrete walls & ceiling (no ramp delay on teleports)
    tmpPivotWorld.set(worldPos.x, headY + 0.12, worldPos.z);
    constrainToTowerInterior(tmpPivotWorld, desiredPos);

    if (!initialized) {
      smoothPos.copy(desiredPos);
      smoothTarget.copy(desiredTarget);
      posVel.set(0, 0, 0);
      targetVel.set(0, 0, 0);
      distSpring.v = targetDist;
      fovSpring.v = targetFov;
      rollSpring.v = targetRoll;
      leadLatSpring.v = targetLat;
      leadFwdSpring.v = targetFwdLead;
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

    const nextFov = stepSpringScalar(fovSpring, targetFov, 8.5, dt);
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
    const dist = 4.28;
    const lat = 0.26;
    const headY = footY + 1.32;
    const cx = worldPos.x - fwdX * dist + rightX * lat;
    const cz = worldPos.z - fwdZ * dist + rightZ * lat;
    const minY = computeBoomMinTerrainY(worldPos.x, worldPos.z, cx, cz, 0.44, 0.30);
    const cy = Math.max(minY, headY + 0.16);
    const pos = new THREE.Vector3(cx, cy, cz);
    tmpPivotWorld.set(worldPos.x, headY + 0.12, worldPos.z);
    constrainToTowerInterior(tmpPivotWorld, pos);
    return {
      position: pos,
      target: new THREE.Vector3(worldPos.x + rightX * lat + fwdX * 2.15, headY, worldPos.z + rightZ * lat + fwdZ * 2.15),
      fov: 39.5,
    };
  }

  function getTelemetry() {
    const isFirstRoll =
      activeMode === 'first_foot' || activeMode === 'first_bike' || activeMode === 'bus_first';
    const activeRoll = isFirstRoll ? -fpRoll : rollSpring.v;
    return {
      mode: activeMode,
      fov: Math.round(camera.fov * 10) / 10,
      boomDist: Math.round(distSpring.v * 100) / 100,
      dollyLagM: Math.round(lastDollyLagM * 100) / 100,
      rollDeg: Math.round(THREE.MathUtils.radToDeg(activeRoll) * 100) / 100,
      interiorTighten: Math.round(lastInteriorTighten * 100) / 100,
      transitioning: Boolean(transition),
    };
  }

  return {
    reset,
    addWeightImpulse,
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
