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
const _woofPos = { x: 0, y: 0, z: 0 };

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

function applyContactShadowWeather(shadowMesh, weatherState) {
  if (!weatherState || !shadowMesh || !shadowMesh.material || typeof shadowMesh.material.opacity !== 'number') {
    return;
  }
  if (shadowMesh.userData.baseOpacity === undefined) {
    shadowMesh.userData.baseOpacity = shadowMesh.material.opacity;
  }
  const daylight = weatherState.daylight ?? 0.8;
  const cloud = weatherState.cloud ?? 0.3;
  const wet = weatherState.wetness ?? 0.15;
  const weatherMul = THREE.MathUtils.clamp(
    0.45 + daylight * (0.58 - cloud * 0.16) + wet * 0.10,
    0.42,
    1.08
  );
  shadowMesh.material.opacity = THREE.MathUtils.clamp(
    shadowMesh.userData.baseOpacity * weatherMul,
    0.16,
    0.48
  );
}

/**
 * Align an NPC's ground contact shadow flush to the local DGM1 terrain normal
 * so contact shadows never float or clip on Bremen slopes.
 */
export function alignContactShadow(shadowMesh, wx, wz, yaw, sampleH, sunFade = undefined) {
  if (!shadowMesh) return;
  const span = 0.42;
  const hxPos = sampleH(wx + span, wz);
  const hxNeg = sampleH(wx - span, wz);
  const hzPos = sampleH(wx, wz + span);
  const hzNeg = sampleH(wx, wz - span);
  _shadowN.set((hxNeg - hxPos) / (span * 2), 1.0, (hzNeg - hzPos) / (span * 2)).normalize();
  // Lift slightly on steeper DGM1 banks so the contact disc never slices into curved terrain
  const slopeSin = Math.sqrt(Math.max(0, 1.0 - _shadowN.y * _shadowN.y));
  shadowMesh.position.y = 0.022 + slopeSin * 0.042;
  _shadowN.applyAxisAngle(_up, -yaw);
  _shadowQ.setFromUnitVectors(_up, _shadowN);
  shadowMesh.quaternion.copy(_shadowQ).multiply(_shadowBaseQ);
  if (Number.isFinite(sunFade) && shadowMesh.material && typeof shadowMesh.material.opacity === 'number') {
    if (shadowMesh.userData.baseOpacity === undefined) {
      shadowMesh.userData.baseOpacity = shadowMesh.material.opacity;
    }
    shadowMesh.material.opacity = THREE.MathUtils.clamp(
      shadowMesh.userData.baseOpacity * sunFade,
      0.12,
      0.52
    );
  } else if (sunFade && typeof sunFade === 'object') {
    applyContactShadowWeather(shadowMesh, sunFade);
  }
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
 *  - True multi-actor social-force avoidance (player, peer walkers, named NPCs, dog, cyclists & cars!)
 *  - Sensory stimulus awareness (steps aside on bike bells, turns to horns/thunder/camera shutter,
 *    glances warmly at the sleeping meadow horse, yields to oncoming cars)
 *  - Weather-reactive briskness in rain/wind
 */
export function stepSteeringWalker(w, dt, nowSec, playerPos, sampleH, weatherState, ecosystem = null, sleepingHorsePos = null) {
  const rain = weatherState?.rainStrength ?? 0;
  const wind = weatherState?.windStrength ?? 0.35;
  const weatherPaceMul = 1.0 + rain * 0.14 + Math.max(0, wind - 0.55) * 0.08;

  // Individualized non-robotic pacing, dog-sniff patience & interval jogging rhythm!
  const paceWave = Math.sin(nowSec * 0.24 + w.phase * 2.7) * (w.isJogger ? 0.14 : 0.08);
  let desiredSpeed = (w.baseSpeed + paceWave) * weatherPaceMul;

  if (w.isJogger && w.intervalRunner) {
    // Realistic interval jogger: alternates brisk run bursts with recovery jogs & brief pulse-check breathers
    if (w.scenicPause > 0) {
      w.scenicPause -= dt;
      desiredSpeed = 0;
    } else {
      w.scenicCooldown -= dt;
      const surgeMix = Math.sin(nowSec * 0.11 + w.phase) * 0.5 + 0.5;
      desiredSpeed = THREE.MathUtils.lerp(2.45, w.baseSpeed + 0.28, surgeMix) * weatherPaceMul;
      if (w.scenicCooldown <= 0) {
        w.scenicPause = 3.2 + (Math.sin(nowSec + w.phase) * 0.5 + 0.5) * 1.8;
        w.scenicCooldown = 28.0 + (Math.cos(nowSec * 0.6 + w.phase) * 0.5 + 0.5) * 14.0;
        desiredSpeed = 0;
      }
    }
  } else if (w.withDog && w.dog?.init) {
    // Attentive dog owner slows & glances back affectionately when the German Shepherd stops to sniff turf!
    const dogDist = Math.hypot(w.dog.x - w.x, w.dog.z - w.z);
    if (w.dog.sniffTimer > 0 && dogDist > 1.8) {
      desiredSpeed *= THREE.MathUtils.lerp(0.15, 0.55, THREE.MathUtils.smoothstep(dogDist, 3.2, 1.8));
    }
  } else if (!w.isJogger && !w.withDog) {
    if (w.scenicPause > 0) {
      w.scenicPause -= dt;
      desiredSpeed = 0;
    } else {
      w.scenicCooldown -= dt;
      if (w.scenicCooldown <= 0) {
        w.scenicPause = 3.8 + (Math.sin(nowSec + w.phase) * 0.5 + 0.5) * 2.6;
        w.scenicCooldown = 20.0 + (Math.cos(nowSec * 0.7 + w.phase) * 0.5 + 0.5) * 14.0;
        desiredSpeed = 0;
      }
    }
  }

  // Advance path carrot smoothly proportional to actual forward motion
  const advanceSpd = Math.max(0.0, w.curSpeed);
  w.dist = (w.dist + advanceSpd * dt) % w.sampler.totalLen;
  const carrotDist = w.dist + (w.isJogger ? 4.2 : 2.8);
  const carrot = w.sampler.sample(carrotDist);
  const pathNearest = w.sampler.sample(w.dist);

  const fwdX = Math.sin(w.yaw);
  const fwdZ = Math.cos(w.yaw);
  const rightX = Math.cos(w.yaw);
  const rightZ = -Math.sin(w.yaw);
  const cRightX = Math.cos(carrot.yaw);
  const cRightZ = -Math.sin(carrot.yaw);

  if (w.bellClearTimer > 0) {
    w.bellClearTimer = Math.max(0, w.bellClearTimer - dt);
    if (w.bellClearTimer <= 0) w.bellClearStrength = 0;
  }

  let avoidSide = 0;
  let playerDist = 999;
  let glanceYaw = 0;
  let glancePriority = 0;
  let startled = 0;
  let yieldToVehicle = false;
  let nearCyclist = false;
  const nearRedCycleway = w.z >= 182 && w.z <= 238;

  // 1. Social-force player proxemic avoidance + passing glance
  if (playerPos) {
    const dxP = playerPos.x - w.x;
    const dzP = playerPos.z - w.z;
    playerDist = Math.hypot(dxP, dzP);
    if (playerDist < 5.8 && playerDist > 0.05) {
      const ahead = dxP * fwdX + dzP * fwdZ;
      const side = dxP * rightX + dzP * rightZ;
      if (ahead > -0.6 && ahead < 5.2 && Math.abs(side) < 2.25) {
        const pushDir = side >= 0 ? -1 : 1;
        const urgency = THREE.MathUtils.smoothstep(5.2, 1.0, ahead) * THREE.MathUtils.smoothstep(2.25, 0.2, Math.abs(side));
        avoidSide += pushDir * urgency * 1.75;
        if (playerDist < 1.9 && !w.isJogger) {
          desiredSpeed *= THREE.MathUtils.lerp(0.50, 1.0, THREE.MathUtils.smoothstep(playerDist, 1.05, 1.95));
        }
      }
      if (playerDist < 8.5 && ahead > -1.0) {
        const toP = Math.atan2(dxP, dzP);
        glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, toP) * 0.55, -0.58, 0.58);
        glancePriority = 1;
      }
    }
  }

  // 2. Ecosystem-wide peer, cyclist, vehicle & sensory stimulus awareness!
  if (ecosystem) {
    // 2a. Peer pedestrians (named NPCs + other walkers/joggers -> predictive TTC right-hand German courtesy!)
    const ownVx = fwdX * w.curSpeed;
    const ownVz = fwdZ * w.curSpeed;
    const peds = ecosystem.getPedestrians();
    for (let i = 0; i < peds.count; i++) {
      const peer = peds.list[i];
      if (peer.ref === w || peer.kind === 'dog') continue;
      const dx = peer.x - w.x;
      const dz = peer.z - w.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.05 || d > 6.2) continue;

      // Relative velocity closing projection (time-to-closest-approach in [0, 2.4 s])
      const rvx = (peer.vx || 0) - ownVx;
      const rvz = (peer.vz || 0) - ownVz;
      const rv2 = rvx * rvx + rvz * rvz;
      const tca = rv2 > 0.04 ? THREE.MathUtils.clamp(-(dx * rvx + dz * rvz) / rv2, 0, 2.4) : 0;
      const predDist = Math.hypot(dx + rvx * tca, dz + rvz * tca);

      const ahead = dx * fwdX + dz * fwdZ;
      const side = dx * rightX + dz * rightZ;
      if (ahead > -0.4 && ahead < 5.4 && predDist < 1.35) {
        // German right-hand passing bias: step left-of-peer (-rightX in MakeHuman basis where +right is char-left)
        const pushDir = side >= -0.08 ? -1 : 1;
        const ttcUrg = THREE.MathUtils.smoothstep(2.4, 0.25, tca) * THREE.MathUtils.smoothstep(1.35, 0.2, predDist);
        avoidSide += pushDir * ttcUrg * 1.35;
      }
      if (d < 4.8 && ahead > 0.2 && glancePriority < 1) {
        const toPeer = Math.atan2(dx, dz);
        glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, toPeer) * 0.45, -0.45, 0.45);
        glancePriority = 1;
      }
    }

    // 2b. Approaching cyclists -> yield gracefully to the side of the path!
    const cycs = ecosystem.getCyclists();
    for (let i = 0; i < cycs.count; i++) {
      const cyc = cycs.list[i];
      const dx = cyc.x - w.x;
      const dz = cyc.z - w.z;
      const d = Math.hypot(dx, dz);
      if (d < 16.0) nearCyclist = true;
      if (d < 0.1 || d > 9.5) continue;
      const side = dx * rightX + dz * rightZ;
      const pushDir = side >= 0 ? -1 : 1;
      const urg = THREE.MathUtils.smoothstep(9.5, 2.2, d);
      avoidSide += pushDir * urg * 1.45;
      if (d < 6.5 && glancePriority < 2) {
        glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, Math.atan2(dx, dz)), -0.82, 0.82);
        glancePriority = 2;
      }
    }

    // 2c. Active vehicles -> pause safely before stepping in front of a moving car/bus!
    const vehs = ecosystem.getVehicles();
    for (let i = 0; i < vehs.count; i++) {
      const v = vehs.list[i];
      if (v.speed < 0.8) continue;
      const dx = v.x - w.x;
      const dz = v.z - w.z;
      const d = Math.hypot(dx, dz);
      if (d > 16.0) continue;
      // Check if vehicle is moving toward our forward path
      const vFwdX = Math.sin(v.yaw);
      const vFwdZ = Math.cos(v.yaw);
      const toMeX = w.x - v.x;
      const toMeZ = w.z - v.z;
      const vAhead = toMeX * vFwdX + toMeZ * vFwdZ;
      if (vAhead > 0 && vAhead < 15.0) {
        const vSide = Math.abs(toMeX * Math.cos(v.yaw) - toMeZ * Math.sin(v.yaw));
        if (vSide < 4.2) {
          yieldToVehicle = true;
          desiredSpeed = 0;
          glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, Math.atan2(dx, dz)), -0.95, 0.95);
          glancePriority = 3;
          break;
        }
      }
    }

    // 2d. Spatial sensory stimuli (bike bell -> step aside & glance; horn/brake/thunder -> startle glance; shutter -> look!)
    const stimHit = ecosystem.getStrongestStimulus(w.x, w.z, 36.0);
    if (stimHit && stimHit.score > 0.14) {
      const s = stimHit.stimulus;
      const dxS = s.x - w.x;
      const dzS = s.z - w.z;
      const toStimYaw = Math.atan2(dxS, dzS);
      if (s.type === 'bike_bell') {
        const dBell = Math.hypot(dxS, dzS);
        const bellNearCycleway = nearRedCycleway || (s.z >= 182 && s.z <= 238) || nearCyclist;
        const hearRange = bellNearCycleway ? 18.0 : 15.5;
        if (dBell < hearRange) {
          // Step politely clear of approaching cyclist using path-frame lateral axis so body yaw never flip-flops direction
          const sideS = dxS * cRightX + dzS * cRightZ;
          let stepDir = (w.bellClearTimer > 0.25 && w.bellClearDir)
            ? w.bellClearDir
            : (sideS >= -0.35 ? -1 : 1);
          if ((w.bellClearTimer <= 0.25 || !w.bellClearDir) && (nearRedCycleway || (s.z >= 182 && s.z <= 238)) && Math.abs(sideS) < 0.65 && Math.abs(cRightZ) > 0.25) {
            // North Radweg (z < 214) -> step north (-Z) onto sidewalk; South Radweg -> step south (+Z)
            stepDir = w.z < 214 ? (cRightZ > 0 ? -1 : 1) : (cRightZ > 0 ? 1 : -1);
          }
          const bellGain = Math.min(1.0, stimHit.score * 1.65 + (1.0 - THREE.MathUtils.smoothstep(dBell, 4.0, hearRange)) * 0.42);
          const clearMag = (bellNearCycleway ? 2.45 : 1.78) * bellGain;
          w.bellClearDir = stepDir;
          w.bellClearStrength = Math.max(w.bellClearStrength || 0, clearMag);
          w.bellClearTimer = Math.max(w.bellClearTimer || 0, bellNearCycleway ? 1.85 : 1.25);
          if (dBell < 10.5 && !w.isJogger) {
            desiredSpeed *= bellNearCycleway ? 0.72 : 0.86;
          }
          if (dBell < 11.5) {
            startled = Math.max(startled, Math.min(0.55, stimHit.score * 0.85));
          }
          if (glancePriority < 3) {
            glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, toStimYaw), -0.95, 0.95);
            glancePriority = 3;
          }
          ecosystem.stats.alertedWalkers++;
        }
      } else if (s.type === 'car_horn' || s.type === 'emergency_brake' || s.type === 'thunder') {
        startled = Math.min(1.0, stimHit.score * 1.35);
        if (s.type !== 'thunder' && !w.isJogger) desiredSpeed *= 0.65;
        glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, toStimYaw), -0.95, 0.95);
        glancePriority = 4;
        ecosystem.stats.alertedWalkers++;
      } else if (s.type === 'camera_shutter' && Math.hypot(dxS, dzS) < 11.0 && glancePriority < 3) {
        glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, toStimYaw), -0.85, 0.85);
        if (!w.isJogger) desiredSpeed *= 0.4;
        glancePriority = 3;
        ecosystem.stats.alertedWalkers++;
      }
    }

    // 2e. Night flashlight cone reaction
    if (ecosystem.isInPlayerFlashlight(w.x, w.z, 12.0) && glancePriority < 3) {
      const toP = Math.atan2(ecosystem.player.x - w.x, ecosystem.player.z - w.z);
      glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, toP), -0.85, 0.85);
      startled = Math.max(startled, 0.45);
      glancePriority = 3;
    }
  }

  // 3. Dog-owner affectionate glance back at sniffing Shepherd, or poetic glance at Sleeping Horse!
  let scenicYawTarget = null;
  if (w.withDog && w.dog?.init && w.dog.sniffTimer > 0 && glancePriority === 0) {
    const toDog = Math.atan2(w.dog.x - w.x, w.dog.z - w.z);
    glanceYaw = THREE.MathUtils.clamp(shortestAngleDiff(w.yaw, toDog) * 0.78, -0.82, 0.82);
    glancePriority = 1;
  } else if (sleepingHorsePos && glancePriority === 0) {
    const dxH = sleepingHorsePos.x - w.x;
    const dzH = sleepingHorsePos.z - w.z;
    const dH = Math.hypot(dxH, dzH);
    const maxHorseDist = w.scenicPause > 0 ? 30.0 : 20.0;
    if (dH < maxHorseDist && dH > 1.0) {
      const toH = Math.atan2(dxH, dzH);
      const diffH = shortestAngleDiff(w.yaw, toH);
      if (w.scenicPause > 0 || Math.abs(diffH) < 1.35) {
        glanceYaw = THREE.MathUtils.clamp(diffH * 0.72, -0.72, 0.72);
        glancePriority = 1;
        if (w.scenicPause > 0) scenicYawTarget = toH;
      }
    }
  }

  // 4. Smooth turn-anticipation gaze biased slightly toward upcoming spline curvature
  //    when no higher-priority social, traffic, or scenic stimulus claims attention.
  const curveDelta = shortestAngleDiff(pathNearest.yaw, carrot.yaw);
  const headingToCarrot = shortestAngleDiff(w.yaw, carrot.yaw);
  const moveGate = THREE.MathUtils.smoothstep(w.curSpeed, 0.20, 0.95);
  const rawTurnGlance = THREE.MathUtils.clamp(
    (curveDelta * 0.58 + headingToCarrot * 0.42) * 0.50,
    -0.48,
    0.48
  ) * moveGate;
  const prevTurnGlance = w.smoothTurnGlance || 0;
  const turnGlanceRate = Math.abs(rawTurnGlance) > Math.abs(prevTurnGlance) ? 3.4 : 2.5;
  w.smoothTurnGlance = prevTurnGlance + (rawTurnGlance - prevTurnGlance) * (1 - Math.exp(-dt * turnGlanceRate));
  if (glancePriority === 0 && w.curSpeed > 0.20 && Math.abs(w.smoothTurnGlance) > 0.015) {
    glanceYaw = w.smoothTurnGlance;
  }

  if (w.bellClearTimer > 0 && (w.bellClearStrength || 0) > 0.01) {
    const holdEnv = THREE.MathUtils.smoothstep(w.bellClearTimer, 0.0, 0.75);
    avoidSide += (w.bellClearDir || -1) * w.bellClearStrength * holdEnv;
  }

  const maxAvoid = w.bellClearTimer > 0 ? 3.1 : 2.4;
  avoidSide = THREE.MathUtils.clamp(avoidSide, -maxAvoid, maxAvoid);
  const avoidRate = Math.abs(avoidSide) > Math.abs(w.smoothAvoidLat)
    ? (w.bellClearTimer > 0 ? 6.5 : 5.0)
    : 3.6;
  w.smoothAvoidLat += (avoidSide - w.smoothAvoidLat) * (1 - Math.exp(-dt * avoidRate));

  // Target world coordinate = carrot point offset laterally by smooth avoidance arc
  const goalX = carrot.x + cRightX * w.smoothAvoidLat;
  const goalZ = carrot.z + cRightZ * w.smoothAvoidLat;

  const toGoalX = goalX - w.x;
  const toGoalZ = goalZ - w.z;
  const goalDist = Math.hypot(toGoalX, toGoalZ);

  // Realistic biomechanical grade cost (joggers slow ~10% up steep banks, cruise freely downhill)
  const gradeSpeedMul = THREE.MathUtils.clamp(1.0 - (w.smoothSlope || 0) * (w.isJogger ? 0.55 : 0.35), 0.78, 1.08);
  desiredSpeed *= gradeSpeedMul;

  // Smooth physical acceleration & momentum (real inertia, never abrupt teleport!)
  const accelRate = desiredSpeed > w.curSpeed ? (w.isJogger ? 4.2 : 3.4) : (yieldToVehicle ? 9.0 : 5.2);
  w.curSpeed += (desiredSpeed - w.curSpeed) * (1 - Math.exp(-dt * accelRate));

  const prevYaw = w.yaw;
  if (goalDist > 0.15 && w.curSpeed > 0.04) {
    const targetYaw = Math.atan2(toGoalX, toGoalZ);
    const diff = shortestAngleDiff(w.yaw, targetYaw);
    const maxTurnRate = w.isJogger ? 4.4 : 3.6;
    w.yaw += THREE.MathUtils.clamp(diff, -maxTurnRate * dt, maxTurnRate * dt);
  } else if (scenicYawTarget !== null && w.scenicPause > 0) {
    const diff = shortestAngleDiff(w.yaw, scenicYawTarget);
    w.yaw += THREE.MathUtils.clamp(diff, -1.2 * dt, 1.2 * dt);
  }

  // Integrate world position smoothly & clamp stray drift > 6.5 m back gently toward path
  w.x += Math.sin(w.yaw) * w.curSpeed * dt;
  w.z += Math.cos(w.yaw) * w.curSpeed * dt;
  const stray = Math.hypot(w.x - pathNearest.x, w.z - pathNearest.z);
  if (stray > 6.5) {
    w.x = THREE.MathUtils.lerp(w.x, pathNearest.x, 1 - Math.exp(-dt * 3));
    w.z = THREE.MathUtils.lerp(w.z, pathNearest.z, 1 - Math.exp(-dt * 3));
  }

  const instantYawRate = shortestAngleDiff(prevYaw, w.yaw) / Math.max(0.008, dt);
  w.smoothYawRate += (THREE.MathUtils.clamp(instantYawRate, -3.5, 3.5) - w.smoothYawRate) * (1 - Math.exp(-dt * 7.5));

  const rawSlope = sampleSlopePitch(w.x, w.z, w.yaw, sampleH);
  w.smoothSlope += (rawSlope - w.smoothSlope) * (1 - Math.exp(-dt * 6.0));

  if (w.agent) {
    w.agent._walkerStartled = startled;
  }

  let out = w._stepResult;
  if (!out) {
    out = {
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      speed: 0,
      yawRate: 0,
      slopePitch: 0,
      glanceYaw: 0,
      playerDist: 999,
      startled: 0,
    };
    w._stepResult = out;
  }
  out.x = w.x;
  out.y = sampleH(w.x, w.z);
  out.z = w.z;
  out.yaw = w.yaw;
  out.speed = w.curSpeed;
  out.yawRate = w.smoothYawRate;
  out.slopePitch = w.smoothSlope;
  out.glanceYaw = glanceYaw;
  out.playerDist = playerDist;
  out.startled = startled;
  return out;
}

/**
 * Layer living biomechanical secondary motion onto a skinned NPC skeleton
 * AFTER `mixer.update(dt)`:
 *  - Centripetal turn banking & terrain slope lean with horizon gaze stabilization
 *  - Organic chest breathing & hip weight-shift sway while standing idle
 *  - Hall's proxemic approach-modulated greeting nod, conversational phrasing & intimate lean-back
 *  - Critically damped 2nd-order spring gaze with coupled cervical roll & thoracic follow-through
 *  - Acoustic startle shoulder flinch & upper-torso micro-recoil + weather-coupled hunch & shadow fade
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

  const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.1);
  const bones = agent.bones;
  agent.root.updateMatrixWorld(true);

  if (weatherState && agent.contactShadow) {
    applyContactShadowWeather(agent.contactShadow, weatherState);
  }

  // Deterministic per-agent personality traits derived once from agent.phase (zero heap allocs)
  const phase = Number.isFinite(agent.phase) ? agent.phase : 0;
  if (agent._pInit === undefined) {
    const h1 = Math.sin(phase * 12.9898 + 1.2345);
    const h2 = Math.cos(phase * 7.8233 + 2.6179);
    const h3 = Math.sin(phase * 3.9173 + 4.1888);
    const h4 = Math.cos(phase * 19.137 + 0.7854);
    agent._pBreathRate = 1.46 + h1 * 0.26; // ~11.5..16.5 breaths/min
    agent._pBreathDepth = 1.0 + h2 * 0.18;
    agent._pStanceBias = (h2 >= 0 ? 1 : -1) * (0.34 + Math.abs(h3) * 0.34);
    agent._pShiftRate = 0.34 + h3 * 0.11;
    agent._pTalkRate = 2.10 + h4 * 0.38;
    agent._pPhraseRate = 0.56 + h1 * 0.16;
    agent._pExpressive = 0.88 + (h3 * 0.5 + 0.5) * 0.34;
    agent._pDomSign = h4 >= 0 ? 1 : -1; // +1 right-dominant, -1 left-dominant
    agent._pGestureLag = 0.65 + (h1 * 0.5 + 0.5) * 0.45;
    agent._pInit = 1;
  }

  _fwd.set(Math.sin(yaw), 0, Math.cos(yaw)).normalize();
  _right.set(Math.cos(yaw), 0, -Math.sin(yaw)).normalize();

  const moveW = THREE.MathUtils.smoothstep(speed, 0.12, 1.35);
  const idleW = 1.0 - moveW;
  const runFade = 1.0 - THREE.MathUtils.smoothstep(speed, 1.45, 2.35);
  const rain = weatherState?.rainStrength ?? 0;
  const wind = weatherState?.windStrength ?? 0.35;
  const rawColdHunch = THREE.MathUtils.clamp(
    rain * 0.65 + Math.max(0, wind - 0.55) * 0.45 + (weatherState?.snowCover ?? 0) * 0.35,
    0,
    1
  );
  if (agent.smoothColdHunch === undefined) agent.smoothColdHunch = rawColdHunch;
  agent.smoothColdHunch += (rawColdHunch - agent.smoothColdHunch) * (1 - Math.exp(-safeDt * 3.5));
  const coldHunch = agent.smoothColdHunch;

  // Acoustic / visual startle micro-recoil envelope (fast flinch rise, calm settle)
  const startledIn = THREE.MathUtils.clamp(ctx.startled ?? agent._walkerStartled ?? 0, 0, 1);
  const prevStartle = agent.smoothStartle || 0;
  const startleRate = startledIn > prevStartle ? 16.0 : 4.2;
  agent.smoothStartle = prevStartle + (startledIn - prevStartle) * (1 - Math.exp(-safeDt * startleRate));
  const startle = agent.smoothStartle;
  const startleShrug = startle * 0.095;
  const startleBack = -startle * 0.065;
  const startleChinLift = -startle * 0.045;

  // Smooth conversation engagement blend (eliminates instantaneous arm pops on dialogue start/end)
  const prevTalk = agent.talkBlend || 0;
  const talkTarget = isTalking ? 1.0 : 0.0;
  agent.talkBlend = prevTalk + (talkTarget - prevTalk) * (1 - Math.exp(-safeDt * (isTalking ? 5.2 : 4.0)));
  const talkW = agent.talkBlend;

  // 1. Centripetal turn banking + subtle uphill forward lean / downhill brace
  const bankAngle = THREE.MathUtils.clamp(-yawRate * speed * 0.022, -0.14, 0.14) * moveW;
  const slopeLean = THREE.MathUtils.clamp(slopePitch * 0.38, -0.10, 0.12) * moveW;

  // 2. Individualized living breathing & subtle asymmetric contrapposto hip shift while idle
  const breathPhase = nowSec * agent._pBreathRate + phase * 1.7;
  const breath = (Math.sin(breathPhase) + 0.16 * Math.sin(breathPhase * 2.0 - 0.5)) * agent._pBreathDepth;
  const shiftPrimary = Math.sin(nowSec * agent._pShiftRate + phase);
  const shiftHarmonic = Math.sin(nowSec * agent._pShiftRate * 0.53 + phase * 2.17) * 0.32;
  const contrapposto = THREE.MathUtils.clamp(
    agent._pStanceBias + shiftPrimary * 0.62 + shiftHarmonic,
    -1.15,
    1.15
  ) * idleW * (1.0 - talkW * 0.45);

  // 3. Hall's Proxemics:
  //    - Approach-velocity modulated greeting nod on social entry (1.8..7.2 m) with 10.5 m / 10 s hysteresis
  //    - Subtle torso lean-back + eye-level counter-pitch when player crowds intimate space (< 1.48 m)
  if (agent.greetCooldown > 0) agent.greetCooldown = Math.max(0, agent.greetCooldown - safeDt);
  let approachVel = 0.9;
  if (agent.prevPlayerDist !== undefined && Number.isFinite(playerDist) && playerDist < 25) {
    approachVel = THREE.MathUtils.clamp((agent.prevPlayerDist - playerDist) / Math.max(safeDt, 0.016), -2.5, 2.5);
  }
  agent.prevPlayerDist = playerDist;

  const inSocial = playerDist < 7.2 && playerDist > 1.8;
  if (inSocial && !agent.greetedRecently && (agent.greetCooldown || 0) <= 0) {
    const approachFactor = THREE.MathUtils.lerp(0.45, 1.0, THREE.MathUtils.smoothstep(approachVel, -0.35, 0.75));
    agent.greetNodAmp = 0.16 * approachFactor;
    agent.greetNodTimer = 0.68;
    agent.greetedRecently = true;
    agent.greetCooldown = 10.0;
  } else if (playerDist > 10.5) {
    agent.greetedRecently = false;
  }
  let greetNodPitch = 0;
  if (agent.greetNodTimer > 0) {
    agent.greetNodTimer = Math.max(0, agent.greetNodTimer - safeDt);
    const nodEnv = Math.sin((agent.greetNodTimer / 0.68) * Math.PI);
    greetNodPitch = nodEnv * nodEnv * (agent.greetNodAmp ?? 0.15);
  }
  const intimateTarget = !isTalking && playerDist < 1.48 ? THREE.MathUtils.smoothstep(1.48, 0.85, playerDist) : 0;
  agent.intimateBack = (agent.intimateBack || 0) + (intimateTarget - (agent.intimateBack || 0)) * (1 - Math.exp(-safeDt * 6));
  const intimateLeanBack = -agent.intimateBack * 0.13;

  // 4. Conversational phrasing: organic spoken-burst envelope with BOTH arms, shoulders & wrists participating subtly
  const rightIsDom = agent._pDomSign >= 0;
  let talkNod = 0;
  let talkTilt = 0;
  let gestR = 0;
  let gestL = 0;
  let gestOpen = 0;
  let wristFlickR = 0;
  let wristFlickL = 0;
  let shldLiftR = 0;
  let shldLiftL = 0;

  if (talkW > 0.01) {
    const tRate = agent._pTalkRate;
    const pRate = agent._pPhraseRate;
    const expr = agent._pExpressive;
    const lag = agent._pGestureLag;

    const phraseWave = 0.5 + 0.5 * Math.sin(nowSec * pRate + phase * 1.3)
      + 0.28 * Math.sin(nowSec * pRate * 0.43 + phase * 2.7);
    const phraseEnv = THREE.MathUtils.smoothstep(phraseWave, 0.28, 0.92);

    talkNod = (
      Math.sin(nowSec * (tRate * 1.42) + phase) * 0.048
      + Math.sin(nowSec * (tRate * 0.78) + phase * 1.9) * 0.032
    ) * (0.45 + 0.55 * phraseEnv) * talkW;
    talkTilt = Math.sin(nowSec * (pRate * 0.85) + phase * 0.8) * 0.042 * talkW;

    const beatMain = (
      Math.sin(nowSec * tRate + phase) * 0.65
      + Math.sin(nowSec * (tRate * 0.57) + phase * 2.4) * 0.35
    ) * phraseEnv * expr;
    const beatSupport = (
      Math.sin(nowSec * (tRate * 0.92) + phase - lag) * 0.55
      + Math.sin(nowSec * (tRate * 0.48) + phase * 1.6) * 0.45
    ) * (0.32 + 0.68 * phraseEnv) * expr;

    gestR = (rightIsDom ? beatMain : beatSupport * 0.68) * 0.075 * talkW;
    gestL = (rightIsDom ? beatSupport * 0.62 : beatMain * 0.92) * 0.075 * talkW;
    gestOpen = THREE.MathUtils.clamp(phraseEnv * 0.55 + Math.abs(beatMain) * 0.45, 0, 1) * expr * talkW;

    wristFlickR = Math.sin(nowSec * (tRate * 1.35) + phase + 0.4) * 0.085 * phraseEnv * expr * talkW * (rightIsDom ? 1.0 : 0.62);
    wristFlickL = Math.sin(nowSec * (tRate * 1.22) + phase - lag + 0.5) * 0.085 * phraseEnv * expr * talkW * (rightIsDom ? 0.58 : 0.95);
    shldLiftR = Math.max(0, beatMain * (rightIsDom ? 1.0 : 0.55)) * 0.028 * talkW;
    shldLiftL = Math.max(0, beatSupport * (rightIsDom ? 0.55 : 0.95)) * 0.024 * talkW;
  }

  // Apply pelvis / spine / clavicle micro-layers cleanly in world space (weather hunch capped <= 0.14 rad total)
  const spine1Pitch = THREE.MathUtils.clamp(
    slopeLean * 0.55 + intimateLeanBack * 0.55 + startleBack * 0.35 + coldHunch * 0.055,
    -0.14,
    0.14
  );
  const spine2Pitch = THREE.MathUtils.clamp(
    slopeLean * 0.45 + intimateLeanBack * 0.45 + startleBack * 0.65 + coldHunch * 0.072 - breath * 0.014 * idleW,
    -0.14,
    0.14
  );
  if (bones.pelvis) {
    addWorldBoneRot(bones.pelvis, _fwd, bankAngle * 0.45 + contrapposto * 0.036);
    if (Math.abs(contrapposto) > 0.01) {
      addWorldBoneRot(bones.pelvis, _up, -contrapposto * 0.032);
    }
  }
  if (bones.spine_01) {
    addWorldBoneRot(bones.spine_01, _fwd, bankAngle * 0.55 - contrapposto * 0.022);
    addWorldBoneRot(bones.spine_01, _right, spine1Pitch);
    if (Math.abs(contrapposto) > 0.01) {
      addWorldBoneRot(bones.spine_01, _up, contrapposto * 0.020);
    }
  }
  if (bones.spine_02) {
    if (Math.abs(contrapposto) > 0.01) {
      addWorldBoneRot(bones.spine_02, _fwd, -contrapposto * 0.014);
      addWorldBoneRot(bones.spine_02, _up, contrapposto * 0.012);
    }
    addWorldBoneRot(bones.spine_02, _right, spine2Pitch);
  }
  if (bones.clavicle_l && bones.clavicle_r) {
    // Around _fwd (+Z): +angle lifts left clavicle (+X -> +Y) and drops right clavicle (-X -> -Y)
    const shrug = coldHunch * 0.075 + startleShrug + breath * 0.012 * idleW;
    const relaxDrop = 0.032 * idleW;
    addWorldBoneRot(bones.clavicle_l, _fwd, -relaxDrop + shrug + shldLiftL);
    addWorldBoneRot(bones.clavicle_r, _fwd, relaxDrop - shrug - shldLiftR);
  }
  // Natural relaxed arm hang, soft elbow flex, inward palms & hip-width asymmetric contrapposto stance
  // (faded smoothly to 0 during running so mocap Run elbow swing is never pushed outward)
  if (idleW > 0.02) {
    const legNarrow = 0.032 * idleW;
    const stanceShift = contrapposto * 0.012;
    addWorldBoneRot(bones.thigh_l, _fwd, -legNarrow - stanceShift);
    addWorldBoneRot(bones.foot_l, _fwd, legNarrow + stanceShift);
    addWorldBoneRot(bones.thigh_r, _fwd, legNarrow - stanceShift);
    addWorldBoneRot(bones.foot_r, _fwd, -legNarrow + stanceShift);
  }
  const armAdduct = THREE.MathUtils.lerp(0.072, 0.025, moveW) * runFade;
  const elbowBend = THREE.MathUtils.lerp(0.11, 0.025, moveW) * runFade;
  const palmTurn = THREE.MathUtils.lerp(0.22, 0.09, moveW) * runFade;
  const talkArmW = talkW * runFade;
  // Note: _right in npcBehavior is (+cos, 0, -sin) = character LEFT (+X), so -angle bends hanging forearm forward (+Z)
  if (runFade > 0.01 && bones.upperarm_l && bones.lowerarm_l) {
    const domL = rightIsDom ? 0.68 : 1.05;
    addWorldBoneRot(
      bones.upperarm_l,
      _fwd,
      -armAdduct * THREE.MathUtils.lerp(1.0, 0.68, talkArmW) + 0.030 * gestOpen * domL * runFade
    );
    if (talkArmW > 0.01) {
      addWorldBoneRot(bones.upperarm_l, _right, (-0.115 * domL * talkArmW) + gestL * 0.85 * runFade);
    }
    const leftElbow = THREE.MathUtils.lerp(-elbowBend, -0.22 * domL, talkArmW) - gestL * 1.05 * runFade;
    addWorldBoneRot(bones.lowerarm_l, _right, leftElbow);
    addWorldBoneRot(
      bones.lowerarm_l,
      _up,
      -palmTurn * 0.65 * (1.0 - talkArmW * 0.45) + 0.13 * gestOpen * domL * runFade
    );
    if (bones.hand_l) {
      addWorldBoneRot(
        bones.hand_l,
        _up,
        -palmTurn * 0.35 * (1.0 - talkArmW * 0.45) + 0.09 * gestOpen * domL * runFade
      );
      if (Math.abs(wristFlickL) > 0.002) {
        addWorldBoneRot(bones.hand_l, _right, -wristFlickL * runFade);
      }
    }
  }
  if (runFade > 0.01 && bones.upperarm_r && bones.lowerarm_r) {
    const domR = rightIsDom ? 1.05 : 0.68;
    addWorldBoneRot(
      bones.upperarm_r,
      _fwd,
      armAdduct * THREE.MathUtils.lerp(1.0, 0.62, talkArmW) - 0.032 * gestOpen * domR * runFade
    );
    if (talkArmW > 0.01) {
      addWorldBoneRot(bones.upperarm_r, _right, (-0.125 * domR * talkArmW) + gestR * 0.90 * runFade);
    }
    const rightElbow = THREE.MathUtils.lerp(-elbowBend * 0.92, -0.24 * domR, talkArmW) - gestR * 1.10 * runFade;
    addWorldBoneRot(bones.lowerarm_r, _right, rightElbow);
    addWorldBoneRot(
      bones.lowerarm_r,
      _up,
      palmTurn * 0.65 * (1.0 - talkArmW * 0.45) - 0.13 * gestOpen * domR * runFade
    );
    if (bones.hand_r) {
      addWorldBoneRot(
        bones.hand_r,
        _up,
        palmTurn * 0.35 * (1.0 - talkArmW * 0.45) - 0.09 * gestOpen * domR * runFade
      );
      if (Math.abs(wristFlickR) > 0.002) {
        addWorldBoneRot(bones.hand_r, _right, -wristFlickR * runFade);
      }
    }
  }

  // 5. Critically damped 2nd-order angular spring gaze with gentle turn anticipation,
  //    coupled cervical roll & lagged thoracic follow-through (head looks into turns before torso rotates)
  if (!Number.isFinite(agent.lookYaw)) agent.lookYaw = 0;
  if (!Number.isFinite(agent.lookYawVel)) agent.lookYawVel = 0;

  const prevYr = agent.prevYawRate ?? yawRate;
  const rawYawAccel = safeDt > 0.001 ? THREE.MathUtils.clamp((yawRate - prevYr) / safeDt, -12.0, 12.0) : 0;
  agent.prevYawRate = yawRate;
  agent.smoothYawAccel = (agent.smoothYawAccel || 0)
    + (rawYawAccel - (agent.smoothYawAccel || 0)) * (1 - Math.exp(-safeDt * 8.0));

  const explicitLookDamp = 1.0 - THREE.MathUtils.smoothstep(Math.abs(lookYawTarget), 0.24, 0.72);
  const rawTurnLead = THREE.MathUtils.clamp(yawRate * 0.22 + agent.smoothYawAccel * 0.032, -0.32, 0.32)
    * (1.0 - talkW * 0.80)
    * explicitLookDamp;
  agent.smoothTurnLead = (agent.smoothTurnLead || 0)
    + (rawTurnLead - (agent.smoothTurnLead || 0)) * (1 - Math.exp(-safeDt * 6.5));

  const omega = startle > 0.15 ? 10.5 : (isTalking ? 8.6 : 7.2);
  const clampedTargetYaw = THREE.MathUtils.clamp(lookYawTarget + agent.smoothTurnLead, -0.92, 0.92);
  const err0 = agent.lookYaw - clampedTargetYaw;
  const vel0 = agent.lookYawVel;
  const springDecay = Math.exp(-omega * safeDt);
  const c2 = vel0 + omega * err0;
  agent.lookYaw = THREE.MathUtils.clamp(clampedTargetYaw + (err0 + c2 * safeDt) * springDecay, -0.95, 0.95);
  agent.lookYawVel = THREE.MathUtils.clamp((vel0 - omega * c2 * safeDt) * springDecay, -5.5, 5.5);

  const torsoShare = THREE.MathUtils.lerp(0.19, 0.09, moveW);
  const targetTorsoYaw = agent.lookYaw * torsoShare;
  if (!Number.isFinite(agent.torsoLookYaw)) agent.torsoLookYaw = targetTorsoYaw;
  agent.torsoLookYaw += (targetTorsoYaw - agent.torsoLookYaw) * (1 - Math.exp(-safeDt * 3.6));
  const torsoYaw = agent.torsoLookYaw;
  const neckHeadYaw = agent.lookYaw - torsoYaw;

  const headRoll = THREE.MathUtils.clamp(-agent.lookYaw * 0.075 - agent.lookYawVel * 0.014 + talkTilt, -0.10, 0.10);
  const headPitch = THREE.MathUtils.clamp(
    greetNodPitch + talkNod + coldHunch * 0.055 + agent.intimateBack * 0.055 - slopeLean * 0.55 + startleChinLift,
    -0.22,
    0.28
  );

  if (Math.abs(agent.lookYaw) > 0.003 || Math.abs(torsoYaw) > 0.002 || Math.abs(headPitch) > 0.003 || Math.abs(headRoll) > 0.002) {
    if (Math.abs(torsoYaw) > 0.002) {
      if (bones.spine_03) {
        addWorldBoneRot(bones.spine_02, _up, torsoYaw * 0.40);
        addWorldBoneRot(bones.spine_03, _up, torsoYaw * 0.60);
      } else {
        addWorldBoneRot(bones.spine_02, _up, torsoYaw);
      }
    }
    if (Math.abs(neckHeadYaw) > 0.003) {
      addWorldBoneRot(bones.neck_01, _up, neckHeadYaw * 0.38);
      addWorldBoneRot(bones.head, _up, neckHeadYaw * 0.62);
    }
    if (Math.abs(headRoll) > 0.002) {
      addWorldBoneRot(bones.neck_01, _fwd, headRoll * 0.45);
      addWorldBoneRot(bones.head, _fwd, headRoll * 0.55);
    }
    if (Math.abs(headPitch) > 0.003) {
      addWorldBoneRot(bones.neck_01, _right, headPitch * 0.35);
      addWorldBoneRot(bones.head, _right, headPitch * 0.65);
    }
  }
}

/**
 * Naturalistic German Shepherd companion AI:
 *  - Weaves gently ahead/beside owner on an organic leash-radius arc
 *  - Periodically pauses ~2.6 s to sniff the Bremen meadow turf, then trots briskly to catch up
 *  - Turns inquisitively toward the player, bike bells, car horns & thunder, and gives an occasional
 *    friendly spatialized woof when greeted closely or alerted!
 */
export function stepCompanionDog(dog, ownerState, dt, nowSec, playerPos, sampleH, ecosystem = null, audioHooks = null, weatherState = null) {
  if (!dog) return;
  const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.1);
  if (!dog.init) {
    dog.x = ownerState.x + Math.sin(ownerState.yaw) * 1.4;
    dog.z = ownerState.z + Math.cos(ownerState.yaw) * 1.4;
    dog.yaw = ownerState.yaw;
    dog.sniffTimer = 0;
    dog.sniffCooldown = 8.5;
    dog.smoothSniff = 0;
    dog.smoothSlope = 0;
    dog.alertBlend = 0;
    dog.woofCooldown = 3.0;
    dog.alertTimer = 0;
    dog.alertYaw = ownerState.yaw;
    dog.curSpeed = ownerState.speed;
    dog.joyBlend = 0;
    dog.tailPhase = 0;
    dog.perkBounceTimer = 0;
    dog.heelTuckTimer = 0;
    dog.heelTuckBlend = 0;
    dog.heelSide = 1;
    dog.prevOwnerSpeed = ownerState.speed;
    dog.smoothOwnerDecel = 0;
    dog.greetJoyTimer = 0;
    dog.reunionJoyTimer = 0;
    dog.playerGreeted = false;
    dog.wasCatchingUp = false;
    dog.init = true;
  }

  if (dog.woofCooldown > 0) dog.woofCooldown = Math.max(0, dog.woofCooldown - safeDt);
  if (dog.alertTimer > 0) dog.alertTimer = Math.max(0, dog.alertTimer - safeDt);
  if (dog.perkBounceTimer > 0) dog.perkBounceTimer = Math.max(0, dog.perkBounceTimer - safeDt);
  if (dog.heelTuckTimer > 0) dog.heelTuckTimer = Math.max(0, dog.heelTuckTimer - safeDt);
  if (dog.greetJoyTimer > 0) dog.greetJoyTimer = Math.max(0, dog.greetJoyTimer - safeDt);
  if (dog.reunionJoyTimer > 0) dog.reunionJoyTimer = Math.max(0, dog.reunionJoyTimer - safeDt);

  const fwdX = Math.sin(ownerState.yaw);
  const fwdZ = Math.cos(ownerState.yaw);
  const rightX = Math.cos(ownerState.yaw);
  const rightZ = -Math.sin(ownerState.yaw);

  // Check sensory stimuli (bike bell / car horn -> polite heel-tuck closer to owner; thunder -> alert)
  const distToPlayer = playerPos ? Math.hypot(playerPos.x - dog.x, playerPos.z - dog.z) : 999;
  if (ecosystem) {
    const stim = ecosystem.getStrongestStimulus(dog.x, dog.z, 28.0);
    if (stim && (stim.stimulus.type === 'bike_bell' || stim.stimulus.type === 'car_horn' || stim.stimulus.type === 'thunder')) {
      const s = stim.stimulus;
      if (stim.score > 0.18 && (s.type === 'bike_bell' || s.type === 'car_horn')) {
        dog.sniffTimer = 0;
        const stimSide = (s.x - ownerState.x) * rightX + (s.z - ownerState.z) * rightZ;
        dog.heelSide = stimSide >= 0 ? -1 : 1; // Tuck politely onto the owner's sheltered side
        dog.heelTuckTimer = Math.max(dog.heelTuckTimer || 0, s.type === 'car_horn' ? 3.8 : 3.2);
        if ((dog.perkBounceTimer || 0) <= 0.12) {
          dog.perkBounceTimer = 0.52;
        }
      }
      if (stim.score > 0.22) {
        dog.sniffTimer = 0;
        dog.alertTimer = 2.0;
        dog.alertYaw = Math.atan2(s.x - dog.x, s.z - dog.z);
        dog.perkBounceTimer = Math.max(dog.perkBounceTimer || 0, 0.56);
        if (dog.woofCooldown <= 0 && stim.score > 0.35) {
          dog.woofCooldown = 9.0;
          _woofPos.x = dog.x;
          _woofPos.y = sampleH(dog.x, dog.z);
          _woofPos.z = dog.z;
          audioHooks?.playDogWoof?.(_woofPos);
          ecosystem.emitStimulus('dog_woof', dog.x, dog.z, 18.0, 0.75, 1.8);
        }
      }
    }
  }

  // Friendly player greeting (joyful sway + alert ear-perk bounce, with hysteresis so it stays warm not spammy)
  if (distToPlayer < 4.8 && !dog.playerGreeted) {
    dog.playerGreeted = true;
    dog.greetJoyTimer = 2.5;
    dog.perkBounceTimer = Math.max(dog.perkBounceTimer || 0, 0.62);
  } else if (distToPlayer > 7.5) {
    dog.playerGreeted = false;
  }
  if (distToPlayer < 4.2 && dog.woofCooldown <= 0) {
    dog.woofCooldown = 14.0;
    dog.alertTimer = 1.6;
    dog.greetJoyTimer = Math.max(dog.greetJoyTimer || 0, 2.4);
    dog.perkBounceTimer = Math.max(dog.perkBounceTimer || 0, 0.65);
    dog.alertYaw = Math.atan2(playerPos.x - dog.x, playerPos.z - dog.z);
    _woofPos.x = dog.x;
    _woofPos.y = sampleH(dog.x, dog.z);
    _woofPos.z = dog.z;
    audioHooks?.playDogWoof?.(_woofPos);
    ecosystem?.emitStimulus('dog_woof', dog.x, dog.z, 16.0, 0.65, 1.5);
  }

  // Periodic meadow sniff pause (never straying > 3.8 m from owner, suppressed while heel-tucked or alert)
  const ox = dog.x - ownerState.x;
  const oz = dog.z - ownerState.z;
  const distToOwner = Math.hypot(ox, oz);
  if (dog.sniffTimer > 0) {
    dog.sniffTimer -= safeDt;
    if (distToOwner > 3.8 || dog.heelTuckTimer > 0) dog.sniffTimer = 0;
  } else if (dog.alertTimer <= 0 && (dog.heelTuckTimer || 0) <= 0) {
    dog.sniffCooldown -= safeDt;
    if (dog.sniffCooldown <= 0 && distToOwner < 2.8) {
      dog.sniffTimer = 2.4;
      dog.sniffCooldown = 12.0 + (Math.sin(nowSec * 0.9) * 0.5 + 0.5) * 10.0;
    }
  }

  const isSniffing = dog.sniffTimer > 0;
  if (distToOwner > 2.35 && !isSniffing && dog.curSpeed > 1.25) {
    dog.wasCatchingUp = true;
  } else if (dog.wasCatchingUp && distToOwner < 1.95) {
    dog.wasCatchingUp = false;
    dog.reunionJoyTimer = 1.65;
    dog.perkBounceTimer = Math.max(dog.perkBounceTimer || 0, 0.52);
  }

  dog.smoothSniff += ((isSniffing ? 1 : 0) - dog.smoothSniff) * (1 - Math.exp(-safeDt * 6.5));
  dog.alertBlend += ((dog.alertTimer > 0 ? 1 : 0) - (dog.alertBlend || 0)) * (1 - Math.exp(-safeDt * 9.0));
  dog.heelTuckBlend = (dog.heelTuckBlend || 0)
    + ((dog.heelTuckTimer > 0 ? 1 : 0) - (dog.heelTuckBlend || 0))
    * (1 - Math.exp(-safeDt * (dog.heelTuckTimer > 0 ? 6.5 : 2.8)));

  // Anticipate owner deceleration smoothly so the Shepherd eases down beside the owner instead of overshooting
  const prevOwnerSpd = dog.prevOwnerSpeed ?? ownerState.speed;
  const rawOwnerDecel = safeDt > 0.001 ? Math.max(0, (prevOwnerSpd - ownerState.speed) / safeDt) : 0;
  dog.prevOwnerSpeed = ownerState.speed;
  dog.smoothOwnerDecel = (dog.smoothOwnerDecel || 0)
    + (Math.min(rawOwnerDecel, 3.5) - (dog.smoothOwnerDecel || 0)) * (1 - Math.exp(-safeDt * 6.5));

  // Target anchor: loose-leash weave normally, pulling smoothly into tight obedient heel on bike_bell / car_horn
  const ownerPace = THREE.MathUtils.smoothstep(ownerState.speed, 0.12, 0.95);
  const decelPullBack = Math.min(0.32, dog.smoothOwnerDecel * 0.18);
  const looseFwdLead = Math.max(0.78, 0.92 + 0.63 * ownerPace - decelPullBack);
  const weaveAmp = 0.48 * (0.45 + 0.55 * ownerPace) * (1.0 - dog.heelTuckBlend * 0.92);
  const looseLat = 0.78 + Math.sin(nowSec * 0.65) * weaveAmp;

  const heelFwd = 0.28 + 0.14 * ownerPace;
  const heelLat = (dog.heelSide || 1) * 0.86;
  const fwdLead = THREE.MathUtils.lerp(looseFwdLead, heelFwd, dog.heelTuckBlend);
  const latOffset = THREE.MathUtils.lerp(looseLat, heelLat, dog.heelTuckBlend);

  const targetX = ownerState.x + fwdX * fwdLead + rightX * latOffset;
  const targetZ = ownerState.z + fwdZ * fwdLead + rightZ * latOffset;

  let dx = targetX - dog.x;
  let dz = targetZ - dog.z;

  // Radial shin-clearance repulsion so the Shepherd arcs cleanly around the owner's stride
  const clearRadius = THREE.MathUtils.lerp(0.85, 0.76, dog.heelTuckBlend);
  if (distToOwner > 0.01 && distToOwner < clearRadius) {
    const push = (clearRadius - distToOwner) * 1.9;
    dx += (ox / distToOwner) * push;
    dz += (oz / distToOwner) * push;
  }

  const distGoal = Math.hypot(dx, dz);
  const catchupBoost = THREE.MathUtils.smoothstep(distToOwner, 2.2, 4.0) * 1.15;
  const heelUrgency = dog.heelTuckBlend * THREE.MathUtils.smoothstep(distGoal, 0.35, 1.8) * 0.75;

  let desiredSpd = 0;
  if (!isSniffing && distGoal > 0.14) {
    const arrivalRamp = THREE.MathUtils.smoothstep(distGoal, 0.14, 0.72);
    const goalAlongOwner = (dx * fwdX + dz * fwdZ) / Math.max(distGoal, 0.001);
    const decelDamp = 1.0 - THREE.MathUtils.clamp(dog.smoothOwnerDecel * 0.32, 0, 0.72);
    const paceMatch = ownerState.speed * THREE.MathUtils.smoothstep(goalAlongOwner, 0.05, 0.75) * decelDamp;
    const pursueSpd = (distGoal * 1.58 + catchupBoost + heelUrgency) * arrivalRamp;
    const ownerBrakeScale = 1.0
      - THREE.MathUtils.clamp(dog.smoothOwnerDecel * 0.28, 0, 0.55)
      * (1.0 - THREE.MathUtils.smoothstep(distGoal, 0.45, 1.85));
    desiredSpd = THREE.MathUtils.clamp(Math.max(pursueSpd, paceMatch) * ownerBrakeScale, 0.0, 3.35);
  }
  const speedRate = desiredSpd > dog.curSpeed
    ? 5.8
    : (dog.smoothOwnerDecel > 0.45 || dog.heelTuckBlend > 0.25 ? 6.8 : 4.2);
  dog.curSpeed += (desiredSpd - dog.curSpeed) * (1 - Math.exp(-safeDt * speedRate));

  let targetYaw = dog.yaw;
  const movingToHeel = dog.heelTuckBlend > 0.25 && (distGoal > 0.42 || ownerState.speed > 0.25);
  if (movingToHeel && distGoal > 0.18) {
    targetYaw = Math.atan2(dx, dz);
  } else if (dog.alertTimer > 0 && distGoal < 1.1 && dog.curSpeed < 0.45) {
    targetYaw = dog.alertYaw;
  } else if (distGoal > 0.28 && !isSniffing && dog.curSpeed > 0.12) {
    targetYaw = Math.atan2(dx, dz);
  } else if (dog.alertTimer > 0 && distGoal < 2.2) {
    targetYaw = dog.alertYaw;
  } else if (playerPos && distToPlayer < 5.2 && dog.heelTuckBlend < 0.5) {
    targetYaw = Math.atan2(playerPos.x - dog.x, playerPos.z - dog.z);
  } else if (!isSniffing && ownerState.speed < 0.15 && dog.curSpeed < 0.16) {
    targetYaw = ownerState.yaw;
  }
  const yawDiff = shortestAngleDiff(dog.yaw, targetYaw);
  dog.yaw += yawDiff * (1 - Math.exp(-safeDt * 6.2));

  dog.x += Math.sin(dog.yaw) * dog.curSpeed * safeDt;
  dog.z += Math.cos(dog.yaw) * dog.curSpeed * safeDt;

  // Soft leash safety clamp only if straying far beyond max leash reach
  if (distToOwner > 8.0) {
    const pull = 1 - Math.exp(-safeDt * 4.0);
    dog.x = THREE.MathUtils.lerp(dog.x, ownerState.x + fwdX * 1.4, pull);
    dog.z = THREE.MathUtils.lerp(dog.z, ownerState.z + fwdZ * 1.4, pull);
  }

  const dy = sampleH(dog.x, dog.z);
  dog.root.position.set(dog.x, dy, dog.z);
  dog.root.rotation.y = dog.yaw;

  // Align contact shadow & smooth DGM1 grade pitch so all four paws stay flush on slopes
  if (dog.contactShadow) {
    alignContactShadow(dog.contactShadow, dog.x, dog.z, dog.yaw, sampleH);
    if (weatherState) applyContactShadowWeather(dog.contactShadow, weatherState);
  }
  const rawGrade = sampleSlopePitch(dog.x, dog.z, dog.yaw, sampleH);
  dog.smoothSlope = (dog.smoothSlope || 0) + (rawGrade - (dog.smoothSlope || 0)) * (1 - Math.exp(-safeDt * 7.0));

  // Joyful tail/hindquarter sway envelope (greeting player or happily catching up / reuniting with owner)
  const playerGreet = playerPos ? (1.0 - THREE.MathUtils.smoothstep(distToPlayer, 1.8, 5.2)) : 0;
  const catchupJoy = THREE.MathUtils.smoothstep(distToOwner, 2.0, 3.4) * THREE.MathUtils.smoothstep(dog.curSpeed, 1.1, 2.4);
  const joyTarget = THREE.MathUtils.clamp(
    Math.max(
      playerGreet,
      (dog.greetJoyTimer || 0) > 0 ? 0.85 : 0,
      (dog.reunionJoyTimer || 0) > 0 ? 0.78 : 0,
      catchupJoy * 0.65
    ) * (1.0 - dog.smoothSniff * 0.85) * (1.0 - dog.heelTuckBlend * 0.75),
    0,
    1
  );
  dog.joyBlend = (dog.joyBlend || 0) + (joyTarget - (dog.joyBlend || 0)) * (1 - Math.exp(-safeDt * 5.5));

  const trotAmp = THREE.MathUtils.smoothstep(dog.curSpeed, 0.16, 1.45);
  const canterMix = THREE.MathUtils.smoothstep(dog.curSpeed, 2.1, 3.2);
  dog.tailPhase = ((dog.tailPhase || 0) + safeDt * (9.5 + dog.joyBlend * 7.5 + canterMix * 2.5)) % (Math.PI * 200);

  // Crisp damped elastic ear-perk / chest-lift micro-bounce on greeting, reunion, or alert cue
  let perkBounce = 0;
  if ((dog.perkBounceTimer || 0) > 0) {
    const u = THREE.MathUtils.clamp(1.0 - dog.perkBounceTimer / 0.65, 0, 1);
    perkBounce = Math.sin(u * Math.PI) * (1.0 + 0.32 * Math.sin(u * Math.PI * 3.0)) * Math.exp(-u * 1.15);
    if (perkBounce < 0) perkBounce = 0;
  }

  // Animated gait bounce + catch-up canter + turn bank + terrain grade + nose-down sniff scan
  // + joyful hindquarter sway & alert ear-perk bounce (all grounded & pitch-clamped)
  const trot = nowSec * (6.2 + dog.curSpeed * 2.2);
  const alertPerk = dog.alertBlend * 0.14;
  const sniffScanYaw = Math.sin(nowSec * 4.8) * 0.16 * dog.smoothSniff;
  const joySwayYaw = Math.sin(dog.tailPhase) * (0.055 + 0.035 * (1.0 - trotAmp * 0.45)) * dog.joyBlend;
  const joySwayRoll = Math.sin(dog.tailPhase - 0.65) * 0.042 * dog.joyBlend;
  const joyMicroBounce = Math.abs(Math.sin(dog.tailPhase * 0.5)) * 0.011 * dog.joyBlend * (1.0 - trotAmp * 0.5);
  const perkHeadTilt = perkBounce * 0.042 * (dog.alertTimer > 0 ? 1 : -1);

  dog.bodyPivot.position.y = THREE.MathUtils.clamp(
    Math.abs(Math.sin(trot)) * (0.032 + canterMix * 0.022) * trotAmp
      + perkBounce * 0.018
      + joyMicroBounce
      - dog.smoothSniff * 0.04,
    -0.045,
    0.072
  );
  dog.bodyPivot.rotation.y = sniffScanYaw + joySwayYaw;
  dog.bodyPivot.rotation.x = THREE.MathUtils.clamp(
    -dog.smoothSlope * 0.85
      + Math.sin(trot) * (0.040 + canterMix * 0.035) * trotAmp
      + dog.smoothSniff * 0.24
      - alertPerk
      - perkBounce * 0.085,
    -0.25,
    0.34
  );
  dog.bodyPivot.rotation.z = THREE.MathUtils.clamp(
    Math.cos(trot) * 0.036 * trotAmp
      + THREE.MathUtils.clamp(-yawDiff * 0.14, -0.15, 0.15)
      + joySwayRoll
      + perkHeadTilt,
    -0.20,
    0.20
  );
}
