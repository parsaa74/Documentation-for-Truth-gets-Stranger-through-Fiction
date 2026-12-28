import * as THREE from 'three/webgpu';

/**
 * Living Open-World NPC Locomotion, Social-Force Steering, Proxemics & Micro-Behaviors.
 *
 * Grounded in AAA open-world character simulation principles:
 *  - Momentum-based steering with look-ahead spline tracking (no stiff rail snapping)
 *  - Social-force player & peer avoidance (walkers/joggers yield & arc smoothly around you)
 *  - Hall's Proxemic Zones: Public awareness -> Social greeting nod -> Engagement turn &
 *    conversational phrasing -> Intimate-space micro lean-back
 *  - Biomechanical posture layering: centripetal turn banking, DGM1 terrain slope pitch,
 *    living idle breathing & weight-shift sway, weather/rain shoulder hunch
 *  - Naturalistic canine leash-radius behavior (weave, sniff pauses, player curiosity)
 */

const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _parentQ = new THREE.Quaternion();
const _parentInvQ = new THREE.Quaternion();
const _localAxis = new THREE.Vector3();
const _deltaQ = new THREE.Quaternion();
const _shadowN = new THREE.Vector3();
const _shadowQ = new THREE.Quaternion();
const _shadowBaseQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

export function shortestAngleDiff(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function addWorldBoneRot(bone, worldAxis, angle) {
  if (!bone || !bone.parent || Math.abs(angle) < 1e-4) return;
  bone.parent.getWorldQuaternion(_parentQ);
  _parentInvQ.copy(_parentQ).invert();
  _localAxis.copy(worldAxis).applyQuaternion(_parentInvQ).normalize();
  _deltaQ.setFromAxisAngle(_localAxis, angle);
  bone.quaternion.premultiply(_deltaQ);
}

/**
 * Align an NPC's ground contact shadow flush to the local DGM1 terrain normal
 * so contact shadows never float or clip on Bremen slopes.
 */
export function alignContactShadow(shadowMesh, wx, wz, yaw, sampleH) {
  if (!shadowMesh) return;
  const hxPos = sampleH(wx + 0.42, wz);
  const hxNeg = sampleH(wx - 0.42, wz);
  const hzPos = sampleH(wx, wz + 0.42);
  const hzNeg = sampleH(wx, wz - 0.42);
  _shadowN.set((hxNeg - hxPos) / 0.84, 1.0, (hzNeg - hzPos) / 0.84).normalize();
  _shadowN.applyAxisAngle(_up, -yaw);
  _shadowQ.setFromUnitVectors(_up, _shadowN);
  shadowMesh.quaternion.copy(_shadowQ).multiply(_shadowBaseQ);
}

/**
 * Sample forward terrain grade (radians, positive = uphill) along heading `yaw`.
 */
export function sampleSlopePitch(wx, wz, yaw, sampleH) {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const hAhead = sampleH(wx + fx * 0.55, wz + fz * 0.55);
  const hBehind = sampleH(wx - fx * 0.55, wz - fz * 0.55);
  return THREE.MathUtils.clamp(Math.atan2(hAhead - hBehind, 1.1), -0.32, 0.32);
}

/**
 * Step a momentum-driven steering walker/jogger along a closed polyline with:
 *  - Look-ahead carrot pursuit (natural curved cornering, never abrupt angle snaps)
 *  - Social-force player & obstacle lateral avoidance (personal space bubble ~2.1 m)
 *  - Optional scenic micro-pauses for relaxed park strollers
 *  - Weather-reactive briskness in rain/wind
 */
export function stepSteeringWalker(w, dt, nowSec, playerPos, sampleH, weatherState) {
  const rain = weatherState?.rainStrength ?? 0;
  const wind = weatherState?.windStrength ?? 0.35;
  const weatherPaceMul = 1.0 + rain * 0.14 + Math.max(0, wind - 0.55) * 0.08;

  // Optional scenic viewpoint pause for calm park strollers (not joggers)
  let desiredSpeed = w.baseSpeed * weatherPaceMul;
  if (!w.isJogger && !w.withDog) {
    if (w.scenicPause > 0) {
      w.scenicPause -= dt;
      desiredSpeed = 0;
    } else {
      w.scenicCooldown -= dt;
      if (w.scenicCooldown <= 0) {
        w.scenicPause = 3.8 + (Math.sin(nowSec + w.phase) * 0.5 + 0.5) * 2.6;
        w.scenicCooldown = 22.0 + (Math.cos(nowSec * 0.7 + w.phase) * 0.5 + 0.5) * 16.0;
        desiredSpeed = 0;
      }
    }
  }

  // Advance path carrot smoothly proportional to actual forward motion
  const advanceSpd = Math.max(0.0, w.curSpeed);
  w.dist = (w.dist + advanceSpd * dt) % w.sampler.totalLen;
  const carrotDist = w.dist + (w.isJogger ? 4.2 : 2.8);
  const carrot = w.sampler.sample(carrotDist);

  // Social-force player proxemic avoidance: arc smoothly around player instead of colliding!
  let avoidSide = 0;
  let playerDist = 999;
  let glanceYaw = 0;
  if (playerPos) {
    const dxP = playerPos.x - w.x;
    const dzP = playerPos.z - w.z;
    playerDist = Math.hypot(dxP, dzP);
    if (playerDist < 5.6 && playerDist > 0.05) {
      const fwdX = Math.sin(w.yaw);
      const fwdZ = Math.cos(w.yaw);
      const rightX = Math.cos(w.yaw);
      const rightZ = -Math.sin(w.yaw);
      const ahead = dxP * fwdX + dzP * fwdZ;
      const side = dxP * rightX + dzP * rightZ;
      if (ahead > -0.6 && ahead < 5.0 && Math.abs(side) < 2.2) {
        // Pick the side with more clearance and gently curve ~1.65 m around the player
        const pushDir = side >= 0 ? -1 : 1;
        const urgency = THREE.MathUtils.smoothstep(5.0, 1.0, ahead) * THREE.MathUtils.smoothstep(2.2, 0.2, Math.abs(side));
        avoidSide = pushDir * urgency * 1.75;
        if (playerDist < 1.85 && !w.isJogger) {
          // Courteous slight slow-down when passing close on foot
          desiredSpeed *= THREE.MathUtils.lerp(0.55, 1.0, THREE.MathUtils.smoothstep(playerDist, 1.1, 1.9));
        }
      }
      // Subtle passing glance toward player when within social awareness zone
      if (playerDist < 8.5 && ahead > -1.0) {
        const toP = Math.atan2(dxP, dzP);
        glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, toP) * 0.55, -0.55, 0.55);
      }
    }
  }
  w.smoothAvoidLat += (avoidSide - w.smoothAvoidLat) * (1 - Math.exp(-dt * 4.5));

  // Target world coordinate = carrot point offset laterally by smooth avoidance arc
  const cRightX = Math.cos(carrot.yaw);
  const cRightZ = -Math.sin(carrot.yaw);
  const goalX = carrot.x + cRightX * w.smoothAvoidLat;
  const goalZ = carrot.z + cRightZ * w.smoothAvoidLat;

  const toGoalX = goalX - w.x;
  const toGoalZ = goalZ - w.z;
  const goalDist = Math.hypot(toGoalX, toGoalZ);

  // Smooth physical acceleration & momentum (real inertia, never abrupt teleport!)
  const accelRate = desiredSpeed > w.curSpeed ? (w.isJogger ? 4.2 : 3.4) : 5.2;
  w.curSpeed += (desiredSpeed - w.curSpeed) * (1 - Math.exp(-dt * accelRate));

  const prevYaw = w.yaw;
  if (goalDist > 0.15 && w.curSpeed > 0.04) {
    const targetYaw = Math.atan2(toGoalX, toGoalZ);
    const diff = shortestAngleDiff(w.yaw, targetYaw);
    const maxTurnRate = w.isJogger ? 4.4 : 3.6;
    w.yaw += THREE.MathUtils.clamp(diff, -maxTurnRate * dt, maxTurnRate * dt);
  }

  // Integrate world position smoothly & clamp stray drift > 6 m back gently toward path
  w.x += Math.sin(w.yaw) * w.curSpeed * dt;
  w.z += Math.cos(w.yaw) * w.curSpeed * dt;
  const pathNearest = w.sampler.sample(w.dist);
  const stray = Math.hypot(w.x - pathNearest.x, w.z - pathNearest.z);
  if (stray > 6.5) {
    w.x = THREE.MathUtils.lerp(w.x, pathNearest.x, 1 - Math.exp(-dt * 3));
    w.z = THREE.MathUtils.lerp(w.z, pathNearest.z, 1 - Math.exp(-dt * 3));
  }

  const instantYawRate = shortestAngleDiff(prevYaw, w.yaw) / Math.max(0.008, dt);
  w.smoothYawRate += (THREE.MathUtils.clamp(instantYawRate, -3.5, 3.5) - w.smoothYawRate) * (1 - Math.exp(-dt * 7.5));

  const rawSlope = sampleSlopePitch(w.x, w.z, w.yaw, sampleH);
  w.smoothSlope += (rawSlope - w.smoothSlope) * (1 - Math.exp(-dt * 6.0));

  return {
    x: w.x,
    y: sampleH(w.x, w.z),
    z: w.z,
    yaw: w.yaw,
    speed: w.curSpeed,
    yawRate: w.smoothYawRate,
    slopePitch: w.smoothSlope,
    glanceYaw,
    playerDist,
  };
}

/**
 * Layer living biomechanical secondary motion onto a skinned NPC skeleton
 * AFTER `mixer.update(dt)`:
 *  - Centripetal turn banking & terrain slope lean while moving
 *  - Organic chest breathing & hip weight-shift sway while standing idle
 *  - Hall's proxemic greeting nod, conversational gesture phrasing, and intimate-space lean-back
 *  - Weather-coupled rain/cold shoulder hunch
 */
export function applyLivingNpcPosture(agent, dt, nowSec, ctx) {
  if (!agent.ready || !agent.bones) return;
  const {
    yaw = 0,
    speed = 0,
    yawRate = 0,
    slopePitch = 0,
    lookYawTarget = 0,
    isTalking = false,
    playerDist = 999,
    weatherState = null,
    enableDetail = true,
  } = ctx;

  if (!enableDetail) return;

  const bones = agent.bones;
  agent.root.updateMatrixWorld(true);

  _fwd.set(Math.sin(yaw), 0, Math.cos(yaw)).normalize();
  _right.set(Math.cos(yaw), 0, -Math.sin(yaw)).normalize();

  const moveW = THREE.MathUtils.smoothstep(speed, 0.12, 1.35);
  const idleW = 1.0 - moveW;
  const rain = weatherState?.rainStrength ?? 0;
  const wind = weatherState?.windStrength ?? 0.35;
  const coldHunch = THREE.MathUtils.clamp(rain * 0.65 + Math.max(0, wind - 0.55) * 0.45 + (weatherState?.snowCover ?? 0) * 0.35, 0, 1);

  // 1. Centripetal turn banking + subtle uphill forward lean / downhill brace
  const bankAngle = THREE.MathUtils.clamp(-yawRate * speed * 0.022, -0.14, 0.14) * moveW;
  const slopeLean = THREE.MathUtils.clamp(slopePitch * 0.38, -0.10, 0.12) * moveW;

  // 2. Living idle breathing & hip weight-shift micro-sway (breaks static mannequin feel!)
  const breath = Math.sin(nowSec * 1.45 + agent.phase * 1.7);
  const weightShift = Math.sin(nowSec * 0.38 + agent.phase) * idleW * (isTalking ? 0.45 : 1.0);

  // 3. Hall's Proxemics:
  //    - Friendly greeting nod when player enters social zone (3.2..7.5 m)
  //    - Subtle torso lean-back if player crowds into intimate personal space (< 1.45 m)
  const inSocial = playerDist < 7.2 && playerDist > 1.8;
  if (inSocial && !agent.greetedRecently) {
    agent.greetNodTimer = 0.68;
    agent.greetedRecently = true;
  } else if (playerDist > 10.5) {
    agent.greetedRecently = false;
  }
  let greetNodPitch = 0;
  if (agent.greetNodTimer > 0) {
    agent.greetNodTimer = Math.max(0, agent.greetNodTimer - dt);
    greetNodPitch = Math.sin((agent.greetNodTimer / 0.68) * Math.PI) * 0.16;
  }
  const intimateTarget = !isTalking && playerDist < 1.48 ? THREE.MathUtils.smoothstep(1.48, 0.85, playerDist) : 0;
  agent.intimateBack = (agent.intimateBack || 0) + (intimateTarget - (agent.intimateBack || 0)) * (1 - Math.exp(-dt * 6));
  const intimateLeanBack = -agent.intimateBack * 0.13;

  // 4. Conversational head nods & subtle natural shoulder/hand phrasing while speaking
  const talkNod = isTalking ? Math.sin(nowSec * 3.1 + agent.phase) * 0.055 + Math.sin(nowSec * 1.7) * 0.035 : 0;
  const talkGest = isTalking ? Math.sin(nowSec * 2.2 + agent.phase) * 0.07 : 0;

  // Apply pelvis / spine / clavicle / head micro-layers cleanly in world space
  if (bones.pelvis) {
    addWorldBoneRot(bones.pelvis, _fwd, bankAngle * 0.45 + weightShift * 0.032);
  }
  if (bones.spine_01) {
    addWorldBoneRot(bones.spine_01, _fwd, bankAngle * 0.55 - weightShift * 0.025);
    addWorldBoneRot(bones.spine_01, _right, slopeLean * 0.55 + intimateLeanBack * 0.55 + coldHunch * 0.06);
  }
  if (bones.spine_02) {
    addWorldBoneRot(
      bones.spine_02,
      _right,
      slopeLean * 0.45 + intimateLeanBack * 0.45 + coldHunch * 0.075 - breath * 0.014 * idleW
    );
  }
  if (bones.clavicle_l && bones.clavicle_r) {
    const shrug = coldHunch * 0.08 + breath * 0.012 * idleW;
    const relaxDrop = 0.030 * idleW;
    addWorldBoneRot(bones.clavicle_l, _fwd, -relaxDrop - shrug + talkGest * 0.4);
    addWorldBoneRot(bones.clavicle_r, _fwd, relaxDrop + shrug - talkGest * 0.4);
  }
  // Natural relaxed arm hang, soft elbow flex, inward palms & hip-width standing stance
  if (idleW > 0.02) {
    const legNarrow = 0.032 * idleW;
    addWorldBoneRot(bones.thigh_l, _fwd, -legNarrow);
    addWorldBoneRot(bones.foot_l, _fwd, legNarrow);
    addWorldBoneRot(bones.thigh_r, _fwd, legNarrow);
    addWorldBoneRot(bones.foot_r, _fwd, -legNarrow);
  }
  const armAdduct = THREE.MathUtils.lerp(0.072, 0.035, moveW);
  const elbowBend = THREE.MathUtils.lerp(0.11, 0.04, moveW);
  const palmTurn = THREE.MathUtils.lerp(0.22, 0.12, moveW);
  // Note: _right in npcBehavior is (+cos, 0, -sin) = character LEFT (+X), so -angle bends hanging forearm forward (+Z)
  if (bones.upperarm_l && bones.lowerarm_l) {
    addWorldBoneRot(bones.upperarm_l, _fwd, -armAdduct);
    addWorldBoneRot(bones.lowerarm_l, _right, -elbowBend);
    addWorldBoneRot(bones.lowerarm_l, _up, -palmTurn * 0.65);
    if (bones.hand_l) addWorldBoneRot(bones.hand_l, _up, -palmTurn * 0.35);
  }
  if (bones.upperarm_r && bones.lowerarm_r) {
    if (isTalking) {
      addWorldBoneRot(bones.upperarm_r, _fwd, armAdduct * 0.65);
      addWorldBoneRot(bones.upperarm_r, _right, -0.14 + talkGest * 0.9);
      addWorldBoneRot(bones.lowerarm_r, _right, -0.26 - talkGest * 1.1);
    } else {
      addWorldBoneRot(bones.upperarm_r, _fwd, armAdduct);
      addWorldBoneRot(bones.lowerarm_r, _right, -elbowBend * 0.92);
      addWorldBoneRot(bones.lowerarm_r, _up, palmTurn * 0.65);
      if (bones.hand_r) addWorldBoneRot(bones.hand_r, _up, palmTurn * 0.35);
    }
  }

  // Smooth world-space head & neck look-at + greeting/conversational nod pitch
  agent.lookYaw += (lookYawTarget - agent.lookYaw) * (1 - Math.exp(-dt * 5.6));
  const headPitch = greetNodPitch + talkNod + coldHunch * 0.06;
  if (Math.abs(agent.lookYaw) > 0.004 || Math.abs(headPitch) > 0.004) {
    addWorldBoneRot(bones.neck_01, _up, agent.lookYaw * 0.36);
    addWorldBoneRot(bones.head, _up, agent.lookYaw * 0.64);
    if (Math.abs(headPitch) > 0.004) {
      addWorldBoneRot(bones.neck_01, _right, headPitch * 0.35);
      addWorldBoneRot(bones.head, _right, headPitch * 0.65);
    }
  }
}

/**
 * Naturalistic German Shepherd companion AI:
 *  - Weaves gently ahead/beside owner on an organic leash-radius arc
 *  - Periodically pauses ~2.6 s to sniff the Bremen meadow turf, then trots briskly to catch up
 *  - Turns inquisitively toward the player when within 5.2 m
 */
export function stepCompanionDog(dog, ownerState, dt, nowSec, playerPos, sampleH) {
  if (!dog) return;
  if (!dog.init) {
    dog.x = ownerState.x + Math.sin(ownerState.yaw) * 1.4;
    dog.z = ownerState.z + Math.cos(ownerState.yaw) * 1.4;
    dog.yaw = ownerState.yaw;
    dog.sniffTimer = 0;
    dog.sniffCooldown = 8.5;
    dog.smoothSniff = 0;
    dog.curSpeed = ownerState.speed;
    dog.init = true;
  }

  // Periodic meadow sniff pause (never straying > 4.2 m from owner)
  const distToOwner = Math.hypot(dog.x - ownerState.x, dog.z - ownerState.z);
  if (dog.sniffTimer > 0) {
    dog.sniffTimer -= dt;
    if (distToOwner > 4.0) dog.sniffTimer = 0;
  } else {
    dog.sniffCooldown -= dt;
    if (dog.sniffCooldown <= 0 && distToOwner < 2.8) {
      dog.sniffTimer = 2.4;
      dog.sniffCooldown = 12.0 + (Math.sin(nowSec * 0.9) * 0.5 + 0.5) * 10.0;
    }
  }

  const isSniffing = dog.sniffTimer > 0;
  dog.smoothSniff += ((isSniffing ? 1 : 0) - dog.smoothSniff) * (1 - Math.exp(-dt * 6.5));

  // Target anchor 1.55 m ahead of owner + gentle organic lateral exploration weave
  const weaveLat = 0.78 + Math.sin(nowSec * 0.65) * 0.48;
  const fwdX = Math.sin(ownerState.yaw);
  const fwdZ = Math.cos(ownerState.yaw);
  const rightX = Math.cos(ownerState.yaw);
  const rightZ = -Math.sin(ownerState.yaw);
  const targetX = ownerState.x + fwdX * 1.55 + rightX * weaveLat;
  const targetZ = ownerState.z + fwdZ * 1.55 + rightZ * weaveLat;

  const dx = targetX - dog.x;
  const dz = targetZ - dog.z;
  const distGoal = Math.hypot(dx, dz);

  let desiredSpd = 0;
  if (!isSniffing && distGoal > 0.25) {
    desiredSpd = THREE.MathUtils.clamp(distGoal * 1.65, 0.4, 3.1);
  }
  dog.curSpeed += (desiredSpd - dog.curSpeed) * (1 - Math.exp(-dt * 6.0));

  let targetYaw = dog.yaw;
  if (distGoal > 0.3 && !isSniffing) {
    targetYaw = Math.atan2(dx, dz);
  } else if (playerPos && Math.hypot(playerPos.x - dog.x, playerPos.z - dog.z) < 5.2) {
    targetYaw = Math.atan2(playerPos.x - dog.x, playerPos.z - dog.z);
  }
  const yawDiff = shortestAngleDiff(dog.yaw, targetYaw);
  dog.yaw += yawDiff * (1 - Math.exp(-dt * 5.8));

  dog.x += Math.sin(dog.yaw) * dog.curSpeed * dt;
  dog.z += Math.cos(dog.yaw) * dog.curSpeed * dt;

  const dy = sampleH(dog.x, dog.z);
  dog.root.position.set(dog.x, dy, dog.z);
  dog.root.rotation.y = dog.yaw;

  // Animated trot bounce + bank into turns + nose-down sniff posture!
  const trotAmp = THREE.MathUtils.smoothstep(dog.curSpeed, 0.2, 1.4);
  const trot = nowSec * (6.5 + dog.curSpeed * 2.1);
  dog.bodyPivot.position.y = Math.abs(Math.sin(trot)) * 0.036 * trotAmp - dog.smoothSniff * 0.04;
  dog.bodyPivot.rotation.x = Math.sin(trot) * 0.042 * trotAmp + dog.smoothSniff * 0.24;
  dog.bodyPivot.rotation.z = Math.cos(trot) * 0.038 * trotAmp + THREE.MathUtils.clamp(-yawDiff * 0.14, -0.14, 0.14);
}
