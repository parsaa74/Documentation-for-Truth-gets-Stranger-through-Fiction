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

export function createCameraRig(camera, terrainSystem) {
  const smoothPos = new THREE.Vector3();
  const smoothTarget = new THREE.Vector3();
  const posVel = new THREE.Vector3();
  const targetVel = new THREE.Vector3();
  const desiredPos = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();

  const tmpLookFwd = new THREE.Vector3();
  const tmpCamUp = new THREE.Vector3(0, 1, 0);
  const tmpLocalTower = new THREE.Vector3();
  const tmpPivotLocal = new THREE.Vector3();
  const tmpCamLocal = new THREE.Vector3();
  const tmpPivotWorld = new THREE.Vector3();
  const tmpCurPos = new THREE.Vector3();
  const tmpCurTgt = new THREE.Vector3();

  const distSpring = { v: 3.18, d: 0 };
  const fovSpring = { v: 47, d: 0 };
  const rollSpring = { v: 0, d: 0 };
  const leadLatSpring = { v: 0.34, d: 0 };
  const leadFwdSpring = { v: 1.55, d: 0 };
  const heightSpring = { v: 1.38, d: 0 };
  const impulseY = { v: 0, d: 0 };
  const slopeSpring = { v: 0, d: 0 };

  let initialized = false;
  let fpBobAmount = 0;
  let fpRoll = 0;
  let transition = null;
  let activeMode = 'title';
  let lastInteriorTighten = 0;

  function reset(snapFov = null) {
    initialized = false;
    posVel.set(0, 0, 0);
    targetVel.set(0, 0, 0);
    distSpring.d = 0;
    fovSpring.d = 0;
    rollSpring.v = 0;
    rollSpring.d = 0;
    impulseY.v = 0;
    impulseY.d = 0;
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
      distSpring.v = 2.96;
      distSpring.d = 0;
      leadLatSpring.v = 0.36;
      leadLatSpring.d = 0;
      leadFwdSpring.v = 1.48;
      leadFwdSpring.d = 0;
      heightSpring.v = 1.38;
      heightSpring.d = 0;
      initialized = true;
      if (cb) cb();
    }
    return true;
  }

  /** Contemplative, ultra-firm 35mm cinema framing for the Running Thunder opening tableau. */
  function updateTitle(nowSec, basePos, baseTarget, reduceMotion = false) {
    activeMode = 'title';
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
   * Ray-vs-AABB interior clipping for Commentator Tower projection rooms (F1/F2/F3):
   * keeps the 3rd-person camera cleanly inside the concrete walls & below the ceiling slab
   * along the exact boom line so walls never occlude the player or Muybridge rear-projections.
   */
  function constrainToTowerInterior(pivotWorld, camWorld) {
    const distTower = Math.hypot(pivotWorld.x - TOWER_POSITION.x, pivotWorld.z - TOWER_POSITION.z);
    if (distTower > 8.5) return;
    worldToTowerLocal(pivotWorld, tmpPivotLocal);
    const halfW = TOWER_WIDTH * 0.5;
    const halfD = TOWER_DEPTH * 0.5;
    if (
      Math.abs(tmpPivotLocal.x) > halfW - 0.05 ||
      Math.abs(tmpPivotLocal.z) > halfD - 0.05 ||
      tmpPivotLocal.y < TOWER_STORY_FLOORS[0] - 0.45 ||
      tmpPivotLocal.y > TOWER_STORY_CEILINGS[TOWER_STORY_CEILINGS.length - 1] + 0.5
    ) {
      return;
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

    if (tMax < 1.0) {
      const clampedT = THREE.MathUtils.clamp(tMax, 0.16, 1.0);
      towerLocalToWorld(
        px + dx * clampedT,
        py + dy * clampedT,
        pz + dz * clampedT,
        camWorld
      );
    }
  }

  /**
   * Firm, dynamic 3rd-person cinema camera for Walk, Sprint, Vault, Flashlight,
   * NPC Dialogue, and Competitive Cycling.
   */
  function updateThirdPerson(delta, ctx) {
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
      activeMode = vaulting ? 'vault' : flashlightOn ? 'flashlight' : runMix > 0.3 ? 'sprint' : 'walk';
      const walkMixClamped = THREE.MathUtils.smoothstep(speed, 0.25, 1.55);
      const sprintMix = THREE.MathUtils.smoothstep(speed, 1.85, 4.75);
      const accelPull = reduceMotion ? 0 : THREE.MathUtils.clamp(accel * 0.048, -0.16, 0.22);

      // Firm over-the-shoulder distance (pulls cleanly closer inside tower & when aiming flashlight!)
      const openDist = THREE.MathUtils.lerp(2.96, 3.24, walkMixClamped) + sprintMix * 0.58 + accelPull;
      const flashlightTighten = flashlightOn ? -0.46 : 0;
      const vaultSurge = vaulting ? -0.18 : 0;
      const interiorDist = THREE.MathUtils.lerp(openDist + flashlightTighten + vaultSurge, 1.92, lastInteriorTighten);
      targetDist = Math.max(1.65, interiorDist);

      // Cinema focal length: 47° grounded walk -> 54.5° athletic sprint -> 44.5° focused flashlight
      const baseFov = flashlightOn ? 44.5 : 47.0;
      targetFov =
        baseFov +
        (reduceMotion ? 0 : sprintMix * 7.2 + (vaulting ? 3.2 : 0)) -
        lastInteriorTighten * 1.5;

      // Directional rule-of-thirds lead: subtle shift opening up turns without ever feeling loose
      const turnLeadLat = reduceMotion ? 0 : THREE.MathUtils.clamp(-turnVel * 0.085 * walkMix, -0.24, 0.24);
      const baseShoulder = flashlightOn ? 0.46 : THREE.MathUtils.lerp(0.36, 0.28, lastInteriorTighten);
      targetLat = baseShoulder + turnLeadLat;
      targetFwdLead = THREE.MathUtils.lerp(1.48, 2.05, sprintMix) * (1 - lastInteriorTighten * 0.45);
      targetHeight = (flashlightOn ? 1.46 : 1.38) + (vaulting ? 0.14 : 0) - lastInteriorTighten * 0.06;

      // Very subtle cinema Steadicam roll on fast athletic turns or vaulting (max ±1.8°)
      targetRoll = reduceMotion
        ? 0
        : THREE.MathUtils.clamp(-turnVel * 0.012 * sprintMix, -0.032, 0.032);

      // Firm Steadicam damping — crisp, deliberate, zero rubbery overshoot!
      omegaPos = THREE.MathUtils.lerp(14.5, 19.5, sprintMix) + lastInteriorTighten * 4.5;
      omegaTgt = THREE.MathUtils.lerp(21.0, 27.0, sprintMix) + lastInteriorTighten * 5.0;
    }

    const curDist = stepSpringScalar(distSpring, targetDist, 9.5, dt);
    const curLat = stepSpringScalar(leadLatSpring, targetLat, 8.5, dt);
    const curFwdLead = stepSpringScalar(leadFwdSpring, targetFwdLead, 9.0, dt);
    const curHeight = stepSpringScalar(heightSpring, targetHeight, 10.5, dt);
    const curRoll = stepSpringScalar(rollSpring, targetRoll, 9.5, dt);
    const curSlope = stepSpringScalar(
      slopeSpring,
      isRidingBike ? 0 : THREE.MathUtils.clamp(slopeGrade, -0.35, 0.35),
      6.0,
      dt
    );

    const slopeMoveW = isRidingBike ? 0 : THREE.MathUtils.smoothstep(speed, 0.25, 1.6);
    const slopeTargetY = curSlope * 0.42 * slopeMoveW;
    const slopePitchBias = -curSlope * 0.12 * slopeMoveW;
    const pitch = THREE.MathUtils.clamp(rawPitch + slopePitchBias, -0.68, 0.54);

    // Restrained, firm foot-plant micro-cadence (feels like an operator holding a Steadicam, not bobbing)
    const camWalkW = !reduceMotion && !isRidingBike && !isDialogue && grounded && !vaulting ? walkMix : 0;
    const camBobY = Math.cos(stridePhase * 2.0) * THREE.MathUtils.lerp(0.008, 0.017, runMix) * camWalkW;
    const camSwayX = Math.sin(stridePhase) * THREE.MathUtils.lerp(0.007, 0.013, runMix) * camWalkW;
    const landCamDip = reduceMotion || isRidingBike ? 0 : Math.max(0, landingSpring) * 0.055;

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
        worldPos.x + cRightX * (curLat + camSwayX) + cFwdX * curFwdLead,
        headY + Math.sin(pitch) * 1.15 + slopeTargetY,
        worldPos.z + cRightZ * (curLat + camSwayX) + cFwdZ * curFwdLead
      );
    }

    const horizDist = Math.cos(pitch) * curDist;
    const vertOffset = -Math.sin(pitch) * curDist;
    let cx = worldPos.x - cFwdX * horizDist + cRightX * (curLat + camSwayX);
    let cz = worldPos.z - cFwdZ * horizDist + cRightZ * (curLat + camSwayX);
    let cy = headY + 0.24 + vertOffset;

    // Ground clearance ramp along boom (samples midpoint + camera pos so camera never clips a hill crest!)
    const midX = (worldPos.x + cx) * 0.5;
    const midZ = (worldPos.z + cz) * 0.5;
    const groundAtCam = terrainSystem.sampleTerrainHeight(cx, cz);
    const groundAtMid = terrainSystem.sampleTerrainHeight(midX, midZ);
    const minY = Math.max(groundAtCam + 0.44, groundAtMid + 0.30);
    if (cy < minY) cy = minY;
    desiredPos.set(cx, cy, cz);

    // Clip boom cleanly inside Commentator Tower concrete walls & ceiling when indoors
    if (lastInteriorTighten > 0.25) {
      tmpPivotWorld.set(worldPos.x, headY + 0.12, worldPos.z);
      constrainToTowerInterior(tmpPivotWorld, desiredPos);
    }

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

    applyLookAndRoll(smoothPos, smoothTarget, curRoll);

    const nextFov = stepSpringScalar(fovSpring, targetFov, 8.5, dt);
    if (Math.abs(camera.fov - nextFov) > 0.04) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }
  }

  /**
   * Firm, head-stabilized 1st-person eye rig synced to stride, cycling saddle/sprint lift,
   * aero tuck, and subtle corner roll.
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

    if (isRidingBike) {
      const standMix = bikeBio?.standMix ?? 0;
      const aeroMix = bikeBio?.aeroMix ?? 0;
      const cornerLean = bikeBio?.cornerLean ?? 0;
      const cadenceBob = bikeBio?.cadenceBobY ?? 0;
      const speedMix = THREE.MathUtils.smoothstep(Math.abs(bikeSpeed), 0.6, 10.4);

      camera.position.y += 0.14 + standMix * 0.15 - aeroMix * 0.16 + cadenceBob * 0.5 + weightDip;

      const targetFpRoll = reduceMotion ? 0 : THREE.MathUtils.clamp(cornerLean * 0.16, -0.048, 0.048);
      fpRoll += (targetFpRoll - fpRoll) * (1 - Math.exp(-dt * 12));
      if (Math.abs(fpRoll) > 0.0005) {
        camera.rotation.z += fpRoll;
      }

      const targetFov = THREE.MathUtils.lerp(60, 68, speedMix) + aeroMix * 2.5;
      const nextFov = stepSpringScalar(fovSpring, targetFov, 8.0, dt);
      if (Math.abs(camera.fov - nextFov) > 0.04) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
    } else {
      fpRoll *= Math.exp(-dt * 12);
      const targetFpBob = !reduceMotion && grounded ? THREE.MathUtils.smoothstep(speed, 0.12, 1.25) : 0;
      fpBobAmount += (targetFpBob - fpBobAmount) * (1 - Math.exp(-dt * 11));
      if (!reduceMotion) {
        const heelDip = -(0.5 + 0.5 * Math.cos(stridePhase * 2.0)) * THREE.MathUtils.lerp(0.018, 0.034, runMix) * fpBobAmount;
        const latSway = Math.sin(stridePhase) * THREE.MathUtils.lerp(0.008, 0.015, runMix) * fpBobAmount;
        const landDip = -Math.max(0, landingSpring) * 0.068 + weightDip;
        camera.position.x += Math.cos(viewYaw) * latSway;
        camera.position.y += heelDip + landDip;
        camera.position.z += -Math.sin(viewYaw) * latSway;
      }
      const targetFov = 60 + (reduceMotion ? 0 : runMix * 5.0);
      const nextFov = stepSpringScalar(fovSpring, targetFov, 8.0, dt);
      if (Math.abs(camera.fov - nextFov) > 0.04) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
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
    const dist = 2.96;
    const lat = 0.36;
    const headY = footY + 1.38;
    const cx = worldPos.x - fwdX * dist + rightX * lat;
    const cz = worldPos.z - fwdZ * dist + rightZ * lat;
    const groundAtCam = terrainSystem.sampleTerrainHeight(cx, cz);
    const cy = Math.max(groundAtCam + 0.44, headY + 0.24);
    return {
      position: new THREE.Vector3(cx, cy, cz),
      target: new THREE.Vector3(worldPos.x + rightX * lat + fwdX * 1.48, headY, worldPos.z + rightZ * lat + fwdZ * 1.48),
      fov: 47.0,
    };
  }

  function getTelemetry() {
    return {
      mode: activeMode,
      fov: Math.round(camera.fov * 10) / 10,
      boomDist: Math.round(distSpring.v * 100) / 100,
      rollDeg: Math.round(THREE.MathUtils.radToDeg(rollSpring.v) * 100) / 100,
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
    getRestingFollowFrame,
    getTelemetry,
  };
}
