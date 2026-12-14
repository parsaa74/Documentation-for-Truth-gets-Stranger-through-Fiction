import * as THREE from 'three/webgpu';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  GROUND_DEPTH,
  GROUND_WIDTH,
  PHOTO_STAIR_CENTER_X,
  PHOTO_STAIR_LANDING_Y,
  PHOTO_STAIR_LOWER_Z,
  PHOTO_STAIR_RISE,
  PHOTO_STAIR_STEP_COUNT,
  PHOTO_STAIR_UPPER_Z,
  PHOTO_STAIR_WIDTH,
  REAR_STAIR_CENTER,
  REAR_STAIR_INNER_RADIUS,
  REAR_STAIR_LEVELS,
  REAR_STAIR_OUTER_RADIUS,
  REAR_STAIR_START_ANGLE,
  TOWER_POSITION,
  TOWER_ROTATION,
  TOWER_STORY_FLOORS,
  UP_AXIS,
  towerLocalToWorld,
  worldToTowerLocal,
} from '../config/site.js';

const EYE_HEIGHT = 1.72;
const CAPSULE_RADIUS = 0.34;
const CAPSULE_HALF_HEIGHT = 0.56; // Total height = 2*(0.56 + 0.34) = 1.80 m
const FOOT_OFFSET = CAPSULE_HALF_HEIGHT + CAPSULE_RADIUS; // 0.90 m from capsule center to feet
const WALK_SPEED = 1.85;
const RUN_SPEED = 6.4;
const GRAVITY = -14.2;

export async function createPhysicsWorld(terrainSystem, natureSystem, rearDoors) {
  let rapierReady = false;
  let world = null;
  let controller = null;
  let playerBody = null;
  let playerCollider = null;
  const doorColliders = new Map();

  try {
    await RAPIER.init();
    world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });

    // 1. Surveyed DGM1 heightfield collider (129x129 sampled directly from real Bremen LiDAR!)
    const nrows = 128;
    const ncols = 128;
    const heights = new Float32Array((nrows + 1) * (ncols + 1));
    // Rapier heightfield is column-major: index = col * (nrows + 1) + row
    // where X spans [-scale.x/2 .. +scale.x/2] over nrows, Z spans [-scale.z/2 .. +scale.z/2] over ncols
    for (let col = 0; col <= ncols; col++) {
      const wz = (col / ncols - 0.5) * GROUND_DEPTH;
      for (let row = 0; row <= nrows; row++) {
        const wx = (row / nrows - 0.5) * GROUND_WIDTH;
        heights[col * (nrows + 1) + row] = terrainSystem.sampleTerrainHeight(wx, wz);
      }
    }
    const hfDesc = RAPIER.ColliderDesc.heightfield(
      nrows,
      ncols,
      heights,
      { x: GROUND_WIDTH, y: 1.0, z: GROUND_DEPTH }
    );
    world.createCollider(hfDesc);

    // Helper: place an oriented box collider in tower-local space
    const towerQuat = new THREE.Quaternion().setFromAxisAngle(UP_AXIS, TOWER_ROTATION);
    const addTowerBoxCollider = (sx, sy, sz, lx, ly, lz, extraYaw = 0) => {
      const pos = towerLocalToWorld(lx, ly, lz);
      const q = towerQuat.clone();
      if (extraYaw !== 0) q.multiply(new THREE.Quaternion().setFromAxisAngle(UP_AXIS, extraYaw));
      const desc = RAPIER.ColliderDesc.cuboid(sx * 0.5, sy * 0.5, sz * 0.5)
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
      return world.createCollider(desc);
    };

    // 2. Tower structural colliders (solid exterior piers/walls, floor slabs, stairs, doors)
    // Ground-level arch piers (center arch remains walkable!)
    addTowerBoxCollider(0.75, 4.25, 4.6, -2.96, 2.12, 0);
    addTowerBoxCollider(0.75, 4.25, 4.6, 2.96, 2.12, 0);
    // Upper exterior envelope walls (front, left, right)
    addTowerBoxCollider(6.6, 8.6, 0.42, 0, 8.5, -2.26);
    addTowerBoxCollider(0.38, 8.6, 4.7, -3.14, 8.5, 0);
    addTowerBoxCollider(0.38, 8.6, 4.7, 3.14, 8.5, 0);
    // Upper interior floor slabs
    for (const fy of [4.27, 7.14, 10.08, 12.78]) {
      addTowerBoxCollider(6.0, 0.16, 4.3, 0, fy, 0);
    }
    // Rear wall left & right of doorway column (leaving rear doorway openable!)
    const doorLeft = REAR_STAIR_CENTER.x - 0.56;
    const doorRight = REAR_STAIR_CENTER.x + 0.56;
    const lw = doorLeft - -3.3;
    const rw = 3.3 - doorRight;
    addTowerBoxCollider(lw, 8.6, 0.32, (-3.3 + doorLeft) * 0.5, 8.5, 2.26);
    addTowerBoxCollider(rw, 8.6, 0.32, (doorRight + 3.3) * 0.5, 8.5, 2.26);

    // Operable rear door colliders (enabled when closed, disabled when open!)
    rearDoors.forEach((door) => {
      const col = addTowerBoxCollider(1.06, 2.0, 0.18, door.centerX, door.level + 1.0, 2.34);
      doorColliders.set(door.index, col);
    });

    // Photo-aligned straight side stair treads + top landing + bridge to rear landing
    const run = PHOTO_STAIR_UPPER_Z - PHOTO_STAIR_LOWER_Z;
    for (let i = 0; i < PHOTO_STAIR_STEP_COUNT; i++) {
      const p = i / (PHOTO_STAIR_STEP_COUNT - 1);
      addTowerBoxCollider(
        PHOTO_STAIR_WIDTH + 0.12,
        0.14,
        0.38,
        PHOTO_STAIR_CENTER_X,
        0.09 + p * PHOTO_STAIR_RISE,
        PHOTO_STAIR_LOWER_Z + p * run
      );
    }
    addTowerBoxCollider(1.12, 0.16, 1.12, PHOTO_STAIR_CENTER_X, PHOTO_STAIR_LANDING_Y - 0.08, 2.3);
    addTowerBoxCollider(1.56, 0.16, 0.92, 3.08, 4.24, 2.72);

    // Rear spiral landings & walkable helical steps
    REAR_STAIR_LEVELS.forEach((lvl) => {
      addTowerBoxCollider(2.26, 0.16, 0.9, REAR_STAIR_CENTER.x, lvl - 0.04, 2.72);
    });
    const treadCenterR = (REAR_STAIR_OUTER_RADIUS + REAR_STAIR_INNER_RADIUS) * 0.5;
    const treadLen = REAR_STAIR_OUTER_RADIUS - REAR_STAIR_INNER_RADIUS;
    for (let seg = 0; seg < REAR_STAIR_LEVELS.length - 1; seg++) {
      const y0 = REAR_STAIR_LEVELS[seg];
      const y1 = REAR_STAIR_LEVELS[seg + 1];
      const steps = Math.max(12, Math.round((y1 - y0) / 0.17));
      for (let s = 0; s < steps; s++) {
        const p = s / steps;
        const angle = REAR_STAIR_START_ANGLE + (seg + p) * Math.PI * 2;
        addTowerBoxCollider(
          treadLen + 0.08,
          0.1,
          0.4,
          REAR_STAIR_CENTER.x + Math.cos(angle) * treadCenterR,
          THREE.MathUtils.lerp(y0, y1, p) - 0.02,
          REAR_STAIR_CENTER.y + Math.sin(angle) * treadCenterR,
          -angle
        );
      }
    }

    // 2b. Neighboring venue colliders (Historic Grandstand & ATLANTIC Hotel Terrace)
    // Leaves the tower's open arched ground walkway & side stair 100% passable!
    addTowerBoxCollider(58.0, 9.5, 21.0, 33.8, 4.7, 8.6); // Historic Grandstand
    addTowerBoxCollider(27.5, 7.0, 22.0, -19.1, 3.5, 8.8); // ATLANTIC Hotel Restaurant Terrace
    addTowerBoxCollider(64.5, 18.0, 26.0, -65.2, 9.0, 4.0); // ATLANTIC Hotel 4-story wing

    // 3. Nearby tree trunk cylinder colliders
    for (const tree of natureSystem.treeColliders || []) {
      const c = RAPIER.ColliderDesc.cylinder(tree.height * 0.5, tree.radius).setTranslation(
        tree.x,
        tree.y + tree.height * 0.5,
        tree.z
      );
      world.createCollider(c);
    }

    // 4. Kinematic character controller + player capsule
    playerBody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 5, 0));
    playerCollider = world.createCollider(
      RAPIER.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS),
      playerBody
    );
    controller = world.createCharacterController(0.03);
    controller.enableAutostep(0.42, 0.22, true);
    controller.enableSnapToGround(0.38);
    controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(50));
    controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(56));
    controller.setApplyImpulsesToDynamicBodies(true);

    rapierReady = true;
  } catch (err) {
    console.warn('Rapier WASM init failed; falling back to analytical collision:', err);
    rapierReady = false;
  }

  // Player kinematic motion state
  const state = {
    active: false,
    yaw: 0,
    pitch: 0,
    viewYaw: 0,
    viewPitch: 0,
    velocityXZ: new THREE.Vector2(),
    verticalVelocity: 0,
    grounded: true,
    stride: 0,
    bobAmount: 0,
    lastStepHalf: 0,
    worldPos: new THREE.Vector3(), // capsule center position
    eyePos: new THREE.Vector3(),
    surfaceType: 'turf',
    speed: 0,
  };

  const forward2 = new THREE.Vector2();
  const right2 = new THREE.Vector2();
  const desiredVel = new THREE.Vector2();
  const localTmp = new THREE.Vector3();

  function teleportEye(worldEyePosition, lookTarget) {
    state.eyePos.copy(worldEyePosition);
    state.worldPos.set(worldEyePosition.x, worldEyePosition.y - (EYE_HEIGHT - FOOT_OFFSET), worldEyePosition.z);
    if (rapierReady && playerBody) {
      playerBody.setNextKinematicTranslation({ x: state.worldPos.x, y: state.worldPos.y, z: state.worldPos.z });
      world.step();
    }
    state.velocityXZ.set(0, 0);
    state.verticalVelocity = 0;
    state.grounded = true;
    state.stride = 0;
    state.bobAmount = 0;
    state.lastStepHalf = 0;

    if (lookTarget) {
      const dummyCam = new THREE.PerspectiveCamera();
      dummyCam.rotation.order = 'YXZ';
      dummyCam.position.copy(worldEyePosition);
      dummyCam.lookAt(lookTarget);
      state.pitch = state.viewPitch = dummyCam.rotation.x;
      state.yaw = state.viewYaw = dummyCam.rotation.y;
    }
  }

  function syncDoorColliders() {
    if (!rapierReady) return;
    rearDoors.forEach((door) => {
      const col = doorColliders.get(door.index);
      if (col) col.setEnabled(!door.open);
    });
  }

  function jump() {
    if (!state.grounded) return;
    const sprintRatio = THREE.MathUtils.smoothstep(state.velocityXZ.length(), WALK_SPEED, RUN_SPEED);
    state.verticalVelocity = THREE.MathUtils.lerp(5.2, 6.5, sprintRatio);
    state.grounded = false;
    state.bobAmount *= 0.25;
  }

  function detectSurface(worldPos, wetness) {
    worldToTowerLocal(worldPos, localTmp);
    const footY = worldPos.y - FOOT_OFFSET;
    if (
      Math.abs(localTmp.x) < 3.1 &&
      localTmp.z > -2.2 &&
      localTmp.z < 2.25 &&
      footY > 3.5
    ) {
      return 'concrete_interior';
    }
    const onSideStair =
      Math.abs(localTmp.x - PHOTO_STAIR_CENTER_X) < 0.72 &&
      localTmp.z > PHOTO_STAIR_LOWER_Z - 0.4 &&
      localTmp.z < 3.2;
    const onRearStair =
      Math.hypot(localTmp.x - REAR_STAIR_CENTER.x, localTmp.z - REAR_STAIR_CENTER.y) < 1.6;
    if (onSideStair || onRearStair) return 'metal_stair';
    if (wetness > 0.55) return 'wet_turf';
    return 'turf';
  }

  function step(delta, keys, camera, weatherState, reduceMotion, onFootstep) {
    syncDoorColliders();

    const forwardInput =
      (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
      (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const strafeInput =
      (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
      (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const hasInput = forwardInput !== 0 || strafeInput !== 0;
    const wantsRun = hasInput && (keys.has('ShiftLeft') || keys.has('ShiftRight'));

    const lookBlend = 1 - Math.exp(-delta * 28);
    state.viewYaw += (state.yaw - state.viewYaw) * lookBlend;
    state.viewPitch += (state.pitch - state.viewPitch) * lookBlend;

    // Slow down gracefully on stairs so high-speed sprinting feels physically grounded
    worldToTowerLocal(state.worldPos, localTmp);
    const onStairs =
      (Math.abs(localTmp.x - PHOTO_STAIR_CENTER_X) < 0.7 &&
        localTmp.z > PHOTO_STAIR_LOWER_Z - 0.3 &&
        localTmp.z < 3.1) ||
      Math.hypot(localTmp.x - REAR_STAIR_CENTER.x, localTmp.z - REAR_STAIR_CENTER.y) < 1.45;

    let targetSpeed = wantsRun ? RUN_SPEED : hasInput ? WALK_SPEED : 0;
    if (onStairs) targetSpeed = Math.min(targetSpeed, 2.2);

    forward2.set(-Math.sin(state.viewYaw), -Math.cos(state.viewYaw));
    right2.set(Math.cos(state.viewYaw), -Math.sin(state.viewYaw));
    const inputLen = Math.hypot(forwardInput, strafeInput) || 1;
    const tx = ((forward2.x * forwardInput + right2.x * strafeInput) / inputLen) * targetSpeed;
    const tz = ((forward2.y * forwardInput + right2.y * strafeInput) / inputLen) * targetSpeed;

    const curSpeed = state.velocityXZ.length();
    const accel = !hasInput ? 18 : targetSpeed > curSpeed ? (wantsRun ? 16 : 8.5) : 14;
    const nextSpeed = curSpeed + THREE.MathUtils.clamp(targetSpeed - curSpeed, -accel * delta, accel * delta);
    if (hasInput && targetSpeed > 1e-4) {
      desiredVel.set(tx, tz).multiplyScalar(nextSpeed / targetSpeed);
      state.velocityXZ.lerp(desiredVel, 1 - Math.exp(-delta * (wantsRun ? 9 : 15)));
      if (state.velocityXZ.lengthSq() > 1e-6) state.velocityXZ.setLength(nextSpeed);
    } else if (curSpeed > 0) {
      state.velocityXZ.multiplyScalar(nextSpeed / curSpeed);
    }

    state.verticalVelocity += GRAVITY * delta;
    if (state.grounded && state.verticalVelocity < -1.5) state.verticalVelocity = -1.5;

    const desiredMove = {
      x: state.velocityXZ.x * delta,
      y: state.verticalVelocity * delta,
      z: state.velocityXZ.y * delta,
    };

    if (rapierReady && controller && playerCollider && playerBody) {
      controller.computeColliderMovement(playerCollider, desiredMove);
      const corrected = controller.computedMovement();
      const curT = playerBody.translation();
      let nx = THREE.MathUtils.clamp(curT.x + corrected.x, -GROUND_WIDTH * 0.5 + 4, GROUND_WIDTH * 0.5 - 4);
      let ny = curT.y + corrected.y;
      let nz = THREE.MathUtils.clamp(curT.z + corrected.z, -GROUND_DEPTH * 0.5 + 4, GROUND_DEPTH * 0.5 - 4);

      // Safety floor against surveyed DGM1 terrain (with 4 cm ground-hysteresis tolerance so standing still never flickers airborne!)
      const minCenterY = terrainSystem.sampleTerrainHeight(nx, nz) + FOOT_OFFSET;
      if (ny < minCenterY) {
        ny = minCenterY;
        state.verticalVelocity = 0;
        state.grounded = true;
      } else if (ny <= minCenterY + 0.045 && state.verticalVelocity <= 0.15) {
        state.verticalVelocity = 0;
        state.grounded = true;
      } else {
        state.grounded = controller.computedGrounded();
        if (state.grounded && state.verticalVelocity < 0) state.verticalVelocity = 0;
      }
      state.worldPos.set(nx, ny, nz);
      playerBody.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
      world.step();
    } else {
      state.worldPos.x = THREE.MathUtils.clamp(
        state.worldPos.x + desiredMove.x,
        -GROUND_WIDTH * 0.5 + 4,
        GROUND_WIDTH * 0.5 - 4
      );
      state.worldPos.z = THREE.MathUtils.clamp(
        state.worldPos.z + desiredMove.z,
        -GROUND_DEPTH * 0.5 + 4,
        GROUND_DEPTH * 0.5 - 4
      );
      const minCenterY = terrainSystem.sampleTerrainHeight(state.worldPos.x, state.worldPos.z) + FOOT_OFFSET;
      state.worldPos.y += desiredMove.y;
      if (state.worldPos.y <= minCenterY) {
        state.worldPos.y = minCenterY;
        state.verticalVelocity = 0;
        state.grounded = true;
      }
    }

    const actualSpeed = state.velocityXZ.length();
    state.speed = actualSpeed;
    const runMix = THREE.MathUtils.smoothstep(actualSpeed, WALK_SPEED + 0.35, RUN_SPEED);
    const targetBob =
      reduceMotion || !state.grounded ? 0 : THREE.MathUtils.smoothstep(actualSpeed, 0.15, WALK_SPEED * 0.8);
    state.bobAmount += (targetBob - state.bobAmount) * (1 - Math.exp(-delta * 9));

    const strideExt = Math.pow(runMix, 1.35);
    const stepLen = THREE.MathUtils.lerp(1.65, 9.2, strideExt);
    if (actualSpeed > 0.04 && state.grounded) {
      state.stride += (actualSpeed * delta) / stepLen;
    }

    const stepHalf = Math.floor(state.stride * 2);
    state.surfaceType = detectSurface(state.worldPos, weatherState.wetness);
    if (stepHalf !== state.lastStepHalf && state.grounded && actualSpeed > 0.25) {
      state.lastStepHalf = stepHalf;
      if (onFootstep) onFootstep(state.surfaceType, runMix);
    }

    const stepPhase = state.stride * Math.PI * 2;
    const verticalBob = -Math.cos(stepPhase * 2) * THREE.MathUtils.lerp(0.018, 0.08, runMix) * state.bobAmount;
    const lateralSway = Math.sin(stepPhase) * THREE.MathUtils.lerp(0.014, 0.048, runMix) * state.bobAmount;

    state.eyePos.set(
      state.worldPos.x + right2.x * lateralSway,
      state.worldPos.y + (EYE_HEIGHT - FOOT_OFFSET) + verticalBob,
      state.worldPos.z + right2.y * lateralSway
    );
    camera.position.copy(state.eyePos);

    const lateralSpeed = state.velocityXZ.x * right2.x + state.velocityXZ.y * right2.y;
    const gaitPitch = reduceMotion ? 0 : Math.sin(stepPhase * 2) * 0.0025 * state.bobAmount;
    const roll = reduceMotion ? 0 : (-lateralSpeed / RUN_SPEED) * 0.01 + Math.sin(stepPhase) * 0.004 * state.bobAmount;
    camera.rotation.set(state.viewPitch + gaitPitch, state.viewYaw, roll, 'YXZ');

    const targetFov = 62 + (reduceMotion ? 0 : runMix * 16);
    const nextFov = camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-delta * 8));
    if (Math.abs(nextFov - camera.fov) > 0.001) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }

    return {
      speed: actualSpeed,
      runMix,
      grounded: state.grounded,
      surfaceType: state.surfaceType,
      worldPos: state.worldPos,
      eyePos: state.eyePos,
      movementState: !state.grounded
        ? 'Airborne'
        : actualSpeed < 0.06
          ? 'Standing'
          : runMix > 0.45
            ? 'Sprinting'
            : 'Walking',
    };
  }

  function nearestRearDoor(maxDist = 2.35) {
    worldToTowerLocal(state.worldPos, localTmp);
    const footY = state.worldPos.y - FOOT_OFFSET;
    let best = null;
    let bestDist = maxDist;
    for (const door of rearDoors) {
      const horiz = Math.hypot(localTmp.x - door.centerX, localTmp.z - 2.43);
      const vert = Math.abs(footY - door.level);
      const d = Math.hypot(horiz, vert * 1.35);
      if (d < bestDist) {
        bestDist = d;
        best = door;
      }
    }
    return best;
  }

  return {
    rapierReady,
    state,
    teleportEye,
    jump,
    step,
    nearestRearDoor,
  };
}
