import * as THREE from 'three/webgpu';
import {
  Fn,
  uv,
  uniform,
  positionWorld,
  normalWorld,
  cameraPosition,
  normalize,
  dot,
  abs,
  pow,
  smoothstep,
  sin,
  vec3,
  float,
  time,
} from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const FOOT_OFFSET = 0.90; // Matches worldPhysics CAPSULE_HALF_HEIGHT + CAPSULE_RADIUS
const NATURAL_WALK_SPEED = 1.55; // m/s matched to 36-frame clinical gait cycle
const NATURAL_RUN_SPEED = 4.85;  // m/s matched to 22-frame athletic run cycle

function shortestAngleDiff(a, b) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Builds a realistic detailed handheld anodized-aluminum LED flashlight mesh
 * (knurled body, flared cooling-fin bezel, chrome reflector & emissive lens).
 */
function createFlashlightProp() {
  const group = new THREE.Group();
  group.name = 'Handheld aluminum flashlight';

  const bodyMat = new THREE.MeshStandardNodeMaterial({ color: 0x1c2023, roughness: 0.36, metalness: 0.82 });
  const gripMat = new THREE.MeshStandardNodeMaterial({ color: 0x121517, roughness: 0.62, metalness: 0.68 });
  const chromeMat = new THREE.MeshStandardNodeMaterial({ color: 0xd8dee0, roughness: 0.14, metalness: 0.92 });
  const lensMat = new THREE.MeshStandardNodeMaterial({
    color: 0xfff6e2,
    emissive: 0xffe9be,
    emissiveIntensity: 3.5,
    roughness: 0.12,
    metalness: 0.05,
  });

  // Oriented along local +Z (lens at +Z = +0.13 m)
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.016, 0.155, 16), gripMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.01;
  group.add(barrel);

  // Tailcap + lanyard ring
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.017, 0.026, 16), bodyMat);
  tail.rotation.x = Math.PI / 2;
  tail.position.z = -0.075;
  group.add(tail);

  // Flared aluminum cooling-fin head bezel
  const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.0185, 0.044, 18), bodyMat);
  bezel.rotation.x = Math.PI / 2;
  bezel.position.z = 0.102;
  group.add(bezel);

  // Chrome strike rim & recessed warm LED lens
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.0255, 0.025, 0.008, 18), chromeMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.z = 0.125;
  group.add(rim);

  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.021, 16), lensMat);
  lens.position.z = 0.129;
  group.add(lens);

  return { group, lensMat };
}

/**
 * Loads the realistic rigged & animated Blender character (`assets/models/character/visitor.glb`)
 * with clinical biomechanical Idle/Walk/Run/Jump animations, real-time procedural IK
 * (head/spine look-at, centripetal turn banking, acceleration lean, terrain slope posture,
 * continuous phase-locked stride blending), and a full shadow-casting + volumetric night flashlight.
 */
export function createCharacterSystem(scene, terrainSystem, renderer = null) {
  const root = new THREE.Group();
  root.name = 'Blender realistic playable character';
  scene.add(root);

  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() || 8;

  // Soft slope-conforming contact AO shadow beneath the boots
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  const sctx = shadowCanvas.getContext('2d');
  const sgrad = sctx.createRadialGradient(64, 64, 8, 64, 64, 58);
  sgrad.addColorStop(0, 'rgba(5, 8, 6, 0.60)');
  sgrad.addColorStop(0.55, 'rgba(5, 8, 6, 0.26)');
  sgrad.addColorStop(1, 'rgba(5, 8, 6, 0.0)');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 128, 128);
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 0.92),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.025;
  root.add(contactShadow);

  // =========================================================================
  // Cinematic Night Flashlight System (Dual-Optic SpotLight + Shadows + TSL Volumetric Cone!)
  // =========================================================================
  const torchProp = createFlashlightProp();
  torchProp.group.visible = false;
  scene.add(torchProp.group);

  // Primary high-CRI warm-white tactical beam with crisp real-time shadows
  const spotCore = new THREE.SpotLight(0xfff1d8, 0, 88, 0.44, 0.66, 1.42);
  spotCore.castShadow = true;
  spotCore.shadow.mapSize.set(1024, 1024);
  spotCore.shadow.camera.near = 0.25;
  spotCore.shadow.camera.far = 88;
  spotCore.shadow.bias = -0.0004;
  spotCore.shadow.normalBias = 0.025;
  scene.add(spotCore);
  scene.add(spotCore.target);

  // Wide soft optical flood-spill around the core hotspot (authentic TIR optic look!)
  const spotSpill = new THREE.SpotLight(0xffe9c7, 0, 28, 0.96, 0.94, 1.65);
  spotSpill.castShadow = false;
  scene.add(spotSpill);
  scene.add(spotSpill.target);

  // Subtle hand-height local bounce fill so nearby grass & jacket sleeves catch realistic scatter
  const torchNearFill = new THREE.PointLight(0xffebd0, 0, 6.5, 1.8);
  scene.add(torchNearFill);

  // Custom TSL Volumetric Mist-Scattering Light Cone (zero hard geometric edges!)
  const uBeamIntensity = uniform(0.0);
  const beamLength = 19.0;
  const beamGeo = new THREE.CylinderGeometry(0.032, 3.6, beamLength, 32, 1, true);
  // Shift cylinder so apex (lens) is at local origin (0,0,0) and rotateX(+PI/2) maps (0,-L,0) -> (0,0,-L),
  // matching Three.js Matrix4.lookAt() forward (-Z) exactly!
  beamGeo.translate(0, -beamLength * 0.5, 0);
  beamGeo.rotateX(Math.PI / 2);

  const beamMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  beamMat.colorNode = Fn(() => vec3(1.0, 0.93, 0.78))();
  beamMat.opacityNode = Fn(() => {
    // uv().y: 1.0 at lens apex -> 0.0 at far end of beam
    const axial = uv().y;
    const nearFade = smoothstep(1.0, 0.93, axial);
    const farFade = pow(axial, 2.5);
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    // Fresnel soft edge fade dissolves silhouette edges completely in air!
    const edgeSoft = pow(abs(dot(normalize(normalWorld), viewDir)), 2.15);
    // Subtle drifting night mist & dust motes illuminated inside the beam
    const mistA = sin(positionWorld.x.mul(0.65).add(time.mul(0.28))).mul(sin(positionWorld.z.mul(0.58).sub(time.mul(0.24))));
    const mistB = sin(positionWorld.y.mul(1.15).add(positionWorld.x.mul(0.35)).add(time.mul(0.42)));
    const mistMod = float(0.90).add(mistA.mul(0.06)).add(mistB.mul(0.04));
    return nearFade.mul(farFade).mul(edgeSoft).mul(mistMod).mul(uBeamIntensity);
  })();

  const beamCone = new THREE.Mesh(beamGeo, beamMat);
  beamCone.frustumCulled = false;
  beamCone.visible = false;
  scene.add(beamCone);

  // =========================================================================
  // Character Rig, Multi-Clip Stride Blender & Live Procedural IK State
  // =========================================================================
  let model = null;
  let mixer = null;
  const actions = new Map();
  const bones = {};
  let loaded = false;

  let facingYaw = 0;
  let cameraMode = 'third'; // 'third' | 'first'
  let flashlightOn = false;
  let flashlightBlend = 0;

  // Smoothed locomotion kinematics for genuine weight, inertia & banking
  let smoothSpeed = 0;
  let prevSpeed = 0;
  let smoothAccel = 0;
  let smoothTurnVel = 0;
  let smoothSlopePitch = 0;
  let smoothLookYaw = 0;
  let smoothLookPitch = 0;
  let jumpWeight = 0;
  let wasGrounded = true;

  // Smoothed camera & ergonomic hand-aim spring state
  const smoothCamPos = new THREE.Vector3();
  const smoothCamTarget = new THREE.Vector3();
  let camInitialized = false;
  const smoothBeamDir = new THREE.Vector3(0, 0, -1);
  const smoothBeamOrigin = new THREE.Vector3();
  let beamInitialized = false;

  const loader = new GLTFLoader();
  loader.load(
    './assets/models/character/visitor.glb',
    (gltf) => {
      model = gltf.scene;
      model.name = 'Visitor_Blender_Character';
      model.traverse((obj) => {
        if (obj.isBone) {
          bones[obj.name] = obj;
        }
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;

        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          if (m.map) m.map.anisotropy = maxAniso;
          if (m.normalMap) m.normalMap.anisotropy = maxAniso;

          const n = (m.name || '').toLowerCase();
          if (n.includes('short') || n.includes('hair')) {
            m.side = THREE.DoubleSide;
            m.transparent = false;
            m.alphaTest = 0.36;
            m.roughness = 0.56;
            m.depthWrite = true;
          } else if (n.includes('eyebrow') || n.includes('eyelash')) {
            m.side = THREE.DoubleSide;
            m.transparent = true;
            m.alphaTest = 0.14;
            m.depthWrite = false;
            m.roughness = 0.76;
          } else if (n.includes('high-poly') || n.includes('eye')) {
            m.transparent = true;
            m.alphaTest = 0.05;
            m.roughness = 0.05;
            m.metalness = 0.02;
          } else if (n.includes('body')) {
            m.roughness = 0.48;
            m.metalness = 0.0;
            if (m.normalScale) m.normalScale.set(0.35, 0.35);
          } else if (n.includes('shoe')) {
            m.roughness = 0.34;
            m.metalness = 0.06;
          } else if (n.includes('casualsuit') || n.includes('suit')) {
            m.roughness = 0.82;
            m.metalness = 0.0;
            if (m.normalScale) m.normalScale.set(1.1, 1.1);
          }
          m.needsUpdate = true;
        }
      });

      root.add(model);
      mixer = new THREE.AnimationMixer(model);

      // Start Idle, Walk, and Run simultaneously for zero-seam continuous weight blending!
      for (const clip of gltf.animations || []) {
        const act = mixer.clipAction(clip);
        if (clip.name === 'Jump') {
          act.setLoop(THREE.LoopOnce, 1);
          act.clampWhenFinished = true;
          act.setEffectiveWeight(0);
          act.play();
        } else {
          act.setLoop(THREE.LoopRepeat, Infinity);
          act.setEffectiveWeight(clip.name === 'Idle' ? 1 : 0);
          act.play();
        }
        actions.set(clip.name, act);
      }

      loaded = true;
    },
    undefined,
    (err) => {
      console.error('Failed to load Blender character visitor.glb:', err);
    }
  );

  // Reusable math scratch objects (zero GC churn per frame!)
  const tmpParentQ = new THREE.Quaternion();
  const tmpBoneWorldQ = new THREE.Quaternion();
  const tmpTargetWorldQ = new THREE.Quaternion();
  const tmpDeltaQ = new THREE.Quaternion();
  const tmpAxis = new THREE.Vector3();
  const tmpCharRight = new THREE.Vector3();
  const tmpCharFwd = new THREE.Vector3();
  const tmpWorldUp = new THREE.Vector3(0, 1, 0);
  const tmpHandWorldPos = new THREE.Vector3();
  const tmpBeamTargetPos = new THREE.Vector3();
  const tmpLookMat = new THREE.Matrix4();
  const desiredCamPos = new THREE.Vector3();
  const desiredCamTarget = new THREE.Vector3();

  /**
   * Apply an exact world-space incremental rotation (`axisWorld`, `angleRad`) onto a live
   * Three.js skeleton bone cleanly in parent-local space (immune to Blender bone roll!).
   */
  function addWorldBoneRotation(bone, axisWorld, angleRad) {
    if (!bone || !bone.parent || Math.abs(angleRad) < 1e-4) return;
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.getWorldQuaternion(tmpParentQ);
    bone.getWorldQuaternion(tmpBoneWorldQ);
    tmpDeltaQ.setFromAxisAngle(axisWorld, angleRad);
    tmpTargetWorldQ.copy(tmpDeltaQ).multiply(tmpBoneWorldQ);
    bone.quaternion.copy(tmpParentQ).invert().multiply(tmpTargetWorldQ);
    bone.updateMatrixWorld(true);
  }

  function setPoseAt(worldX, worldZ, yaw = 0, terrainYOverride = null) {
    const y = terrainYOverride ?? terrainSystem.sampleTerrainHeight(worldX, worldZ);
    root.position.set(worldX, y, worldZ);
    facingYaw = yaw;
    root.rotation.set(0, facingYaw, 0);
  }

  function setCameraMode(mode) {
    cameraMode = mode === 'first' ? 'first' : 'third';
    camInitialized = false;
  }

  function setVisible(v) {
    root.visible = Boolean(v);
  }

  function setFlashlight(on) {
    flashlightOn = Boolean(on);
    return flashlightOn;
  }

  function toggleFlashlight() {
    flashlightOn = !flashlightOn;
    return flashlightOn;
  }

  function updateFlashlightVisuals(delta, weatherState, camera, isThirdPerson, activeGameplay) {
    const targetF = flashlightOn && activeGameplay ? 1 : 0;
    flashlightBlend += (targetF - flashlightBlend) * (1 - Math.exp(-delta * 11));
    if (flashlightBlend < 0.005 && !targetF) {
      flashlightBlend = 0;
      spotCore.intensity = 0;
      spotSpill.intensity = 0;
      torchNearFill.intensity = 0;
      beamCone.visible = false;
      torchProp.group.visible = false;
      return;
    }

    const daylight = weatherState?.daylight ?? 0.5;
    const darkness = 1.0 - THREE.MathUtils.smoothstep(daylight, 0.04, 0.58);
    const mistBoost = (weatherState?.mistStrength ?? 0) * 0.6 + (weatherState?.rainStrength ?? 0) * 0.45;

    // Determine exact world-space origin (right hand in 3rd-person, ergonomic right-hand hold in 1st-person)
    const camFwd = new THREE.Vector3();
    const camRight = new THREE.Vector3();
    const camUp = new THREE.Vector3();
    if (camera) {
      camera.getWorldDirection(camFwd);
      camRight.crossVectors(camFwd, tmpWorldUp).normalize();
      camUp.crossVectors(camRight, camFwd).normalize();
    } else {
      camFwd.set(Math.sin(facingYaw), 0, Math.cos(facingYaw));
      camRight.set(Math.cos(facingYaw), 0, -Math.sin(facingYaw));
      camUp.set(0, 1, 0);
    }

    const desiredOrigin = new THREE.Vector3();
    if (isThirdPerson && bones.hand_r && root.visible) {
      bones.hand_r.getWorldPosition(tmpHandWorldPos);
      desiredOrigin.copy(tmpHandWorldPos).addScaledVector(camFwd, 0.08);
    } else if (camera) {
      // Natural lower-right handheld position in 1st-person with gentle walk bob
      const bob = Math.sin(performance.now() * 0.0065) * 0.012 * Math.min(1, smoothSpeed / 2.0);
      desiredOrigin
        .copy(camera.position)
        .addScaledVector(camRight, 0.24)
        .addScaledVector(camUp, -0.22 + bob)
        .addScaledVector(camFwd, 0.34);
    } else {
      desiredOrigin.copy(root.position).add(new THREE.Vector3(0, 1.35, 0));
    }

    // Converge beam cleanly toward the real world point the player is looking at (26 m out)
    const aimPoint = camera
      ? camera.position.clone().addScaledVector(camFwd, 26.0)
      : desiredOrigin.clone().addScaledVector(camFwd, 26.0);
    const desiredDir = aimPoint.sub(desiredOrigin).normalize();

    if (!beamInitialized) {
      smoothBeamOrigin.copy(desiredOrigin);
      smoothBeamDir.copy(desiredDir);
      beamInitialized = true;
    } else {
      // Slight ergonomic wrist inertia (~45 ms lag) makes sweeping the flashlight feel genuinely physical!
      smoothBeamOrigin.lerp(desiredOrigin, 1 - Math.exp(-delta * 26));
      smoothBeamDir.lerp(desiredDir, 1 - Math.exp(-delta * 15)).normalize();
    }

    // Position physical 3D aluminum torch in right hand (visible in 3rd-person, cleanly tucked in 1st-person)
    torchProp.group.visible = isThirdPerson && root.visible && flashlightBlend > 0.04;
    torchProp.group.position.copy(smoothBeamOrigin);
    tmpBeamTargetPos.copy(smoothBeamOrigin).addScaledVector(smoothBeamDir, 10.0);
    torchProp.group.lookAt(tmpBeamTargetPos);
    torchProp.lensMat.emissiveIntensity = 3.8 * flashlightBlend;

    // Position dual-optic shadow-casting SpotLights slightly past cuff/bezel to avoid sleeve self-shadowing
    const beamStartOrigin = smoothBeamOrigin.clone().addScaledVector(smoothBeamDir, 0.13);
    const lensOrigin = smoothBeamOrigin.clone().addScaledVector(smoothBeamDir, isThirdPerson ? 0.28 : 0.18);
    spotCore.position.copy(lensOrigin);
    spotCore.target.position.copy(lensOrigin).addScaledVector(smoothBeamDir, 24.0);
    spotCore.target.updateMatrixWorld();

    spotSpill.position.copy(lensOrigin);
    spotSpill.target.position.copy(spotCore.target.position);
    spotSpill.target.updateMatrixWorld();

    torchNearFill.position.copy(lensOrigin).addScaledVector(smoothBeamDir, 0.55);

    // Real optical intensity: bright & punchy at night/dusk, subtle realistic torch glow even at sunset
    const powerScale = THREE.MathUtils.lerp(0.32, 1.0, darkness) * flashlightBlend;
    spotCore.intensity = 76.0 * powerScale;
    spotSpill.intensity = 13.5 * powerScale;
    torchNearFill.intensity = 2.6 * powerScale;

    // Volumetric atmospheric beam cone anchored cleanly at the glowing bezel lens (-Z forward matches lookAt!)
    beamCone.visible = flashlightBlend > 0.03;
    beamCone.position.copy(beamStartOrigin);
    tmpLookMat.lookAt(beamStartOrigin, spotCore.target.position, tmpWorldUp);
    beamCone.quaternion.setFromRotationMatrix(tmpLookMat);
    uBeamIntensity.value = (0.024 + darkness * 0.16 + mistBoost * 0.16) * flashlightBlend;
  }

  /**
   * Update character transform, phase-locked multi-clip locomotion, live procedural IK,
   * 3rd-person chase camera, and cinematic volumetric night flashlight.
   */
  function update(delta, physicsStep, physicsState, camera = null, isTitleScreen = false, weatherState = null) {
    if (isTitleScreen) {
      root.visible = true;
      actions.get('Idle')?.setEffectiveWeight(1);
      actions.get('Walk')?.setEffectiveWeight(0);
      actions.get('Run')?.setEffectiveWeight(0);
      actions.get('Jump')?.setEffectiveWeight(0);
      if (mixer) mixer.update(delta);
      camInitialized = false;
      updateFlashlightVisuals(delta, weatherState, camera, true, false);
      return;
    }

    if (physicsStep) {
      const wp = physicsStep.worldPos;
      const footY = wp.y - FOOT_OFFSET;
      root.position.set(wp.x, footY, wp.z);

      const vx = physicsState.velocityXZ.x;
      const vz = physicsState.velocityXZ.y;
      const rawSpeed = physicsStep.speed;

      // Critically-damped speed & longitudinal acceleration for organic start/stop inertia
      smoothSpeed += (rawSpeed - smoothSpeed) * (1 - Math.exp(-delta * 10));
      const instantAccel = THREE.MathUtils.clamp((smoothSpeed - prevSpeed) / Math.max(0.008, delta), -12, 12);
      prevSpeed = smoothSpeed;
      smoothAccel += (instantAccel - smoothAccel) * (1 - Math.exp(-delta * 7));

      // Smooth velocity-aligned turning + track turn angular velocity for centripetal banking!
      let targetYaw = facingYaw;
      if (rawSpeed > 0.12) {
        targetYaw = Math.atan2(vx, vz);
      } else if (cameraMode === 'first' || flashlightOn) {
        // When aiming the flashlight while standing still, body smoothly squares toward aim direction!
        targetYaw = physicsState.viewYaw + Math.PI;
      }
      const yawErr = shortestAngleDiff(facingYaw, targetYaw);
      const turnRate = flashlightOn && rawSpeed < 0.12 ? 7.5 : THREE.MathUtils.lerp(8.5, 13.5, Math.min(1, rawSpeed / 4.5));
      const dYaw = yawErr * (1 - Math.exp(-delta * turnRate));
      facingYaw += dYaw;
      root.rotation.set(0, facingYaw, 0);

      const instTurnVel = THREE.MathUtils.clamp(dYaw / Math.max(0.008, delta), -5.0, 5.0);
      smoothTurnVel += (instTurnVel - smoothTurnVel) * (1 - Math.exp(-delta * 8));

      // Terrain slope sampling ahead vs behind boots -> authentic uphill/downhill posture!
      const fwdX = Math.sin(facingYaw);
      const fwdZ = Math.cos(facingYaw);
      const hAhead = terrainSystem.sampleTerrainHeight(wp.x + fwdX * 0.45, wp.z + fwdZ * 0.45);
      const hBehind = terrainSystem.sampleTerrainHeight(wp.x - fwdX * 0.45, wp.z - fwdZ * 0.45);
      const slopeAngle = Math.atan2(hAhead - hBehind, 0.90);
      smoothSlopePitch += (THREE.MathUtils.clamp(slopeAngle, -0.35, 0.35) - smoothSlopePitch) * (1 - Math.exp(-delta * 8));
      contactShadow.rotation.set(-Math.PI / 2 - smoothSlopePitch * 0.7, 0, 0);

      // Continuous phase-locked multi-clip weights: Idle <-> Walk <-> Run + Jump!
      const walkAct = actions.get('Walk');
      const runAct = actions.get('Run');
      const idleAct = actions.get('Idle');
      const jumpAct = actions.get('Jump');

      const wMove = THREE.MathUtils.smoothstep(smoothSpeed, 0.08, 1.35);
      const wRun = THREE.MathUtils.smoothstep(smoothSpeed, 1.95, 4.75);
      const wWalk = wMove * (1.0 - wRun);
      const wIdle = 1.0 - wMove;

      if (!physicsStep.grounded && wasGrounded && jumpAct) {
        jumpAct.reset();
        jumpAct.play();
      }
      wasGrounded = physicsStep.grounded;
      const targetJumpW = physicsStep.grounded ? 0 : 1;
      jumpWeight += (targetJumpW - jumpWeight) * (1 - Math.exp(-delta * (targetJumpW > 0 ? 18 : 10)));

      const groundScale = 1.0 - jumpWeight;
      idleAct?.setEffectiveWeight(wIdle * groundScale);
      walkAct?.setEffectiveWeight(wWalk * groundScale);
      runAct?.setEffectiveWeight(wRun * groundScale);
      jumpAct?.setEffectiveWeight(jumpWeight);

      // Speed-locked playback rates & Walk/Run stride phase synchronization -> ZERO foot skating!
      if (walkAct && runAct) {
        const walkDur = walkAct.getClip().duration || 1.2;
        const runDur = runAct.getClip().duration || 0.73;
        const blendedNaturalSpeed = THREE.MathUtils.lerp(NATURAL_WALK_SPEED, NATURAL_RUN_SPEED, wRun);
        const speedRatio = THREE.MathUtils.clamp(smoothSpeed / Math.max(0.4, blendedNaturalSpeed), 0.45, 1.55);
        walkAct.setEffectiveTimeScale(speedRatio);
        runAct.setEffectiveTimeScale(speedRatio * (runDur / walkDur));
        if (wWalk > 0.02 && wRun > 0.02) {
          runAct.time = (walkAct.time / walkDur) * runDur;
        }
      }
      idleAct?.setEffectiveTimeScale(1.0);

      // Evaluate base optical-mocap skeleton frame first
      if (mixer) mixer.update(delta);

      // =====================================================================
      // Live 60 FPS Procedural Secondary Motion & IK Layer (World-Space Exact!)
      // =====================================================================
      root.updateMatrixWorld(true);
      tmpCharFwd.set(Math.sin(facingYaw), 0, Math.cos(facingYaw)).normalize();
      tmpCharRight.set(-Math.cos(facingYaw), 0, Math.sin(facingYaw)).normalize();

      // 1. Centripetal Turn Banking + Acceleration Inertia + Slope Posture Lean
      const bankRad = THREE.MathUtils.clamp(-smoothTurnVel * Math.min(1, smoothSpeed / 3.2) * 0.075, -0.20, 0.20);
      const accelPitchRad = THREE.MathUtils.clamp(smoothAccel * 0.016, -0.09, 0.11);
      const slopeLeanRad = smoothSlopePitch * 0.35 * wMove;
      const totalSpinePitch = accelPitchRad + slopeLeanRad;

      addWorldBoneRotation(bones.pelvis, tmpCharFwd, bankRad * 0.38);
      addWorldBoneRotation(bones.spine_01, tmpCharFwd, bankRad * 0.26);
      addWorldBoneRotation(bones.spine_02, tmpCharFwd, bankRad * 0.22);
      addWorldBoneRotation(bones.spine_03, tmpCharFwd, bankRad * 0.16);

      // Pitch torso forward/back around character's right axis (note: -tmpCharRight pitches +Y forward toward tmpCharFwd!)
      tmpAxis.copy(tmpCharRight).negate();
      addWorldBoneRotation(bones.spine_01, tmpAxis, totalSpinePitch * 0.35);
      addWorldBoneRotation(bones.spine_02, tmpAxis, totalSpinePitch * 0.40);
      addWorldBoneRotation(bones.spine_03, tmpAxis, totalSpinePitch * 0.25);

      // 2. Natural Head, Neck & Upper-Torso Look-At IK (tracks camera aim naturally!)
      const camAimYaw = physicsState.viewYaw + Math.PI; // camera forward direction expressed in character yaw convention
      let relLookYaw = shortestAngleDiff(facingYaw, camAimYaw);
      // Release gently when camera orbits around the front (no owl-neck twisting!)
      const frontGate = 1.0 - THREE.MathUtils.smoothstep(Math.abs(relLookYaw), 1.35, 2.25);
      const desiredLookYaw = THREE.MathUtils.clamp(relLookYaw, -0.92, 0.92) * frontGate;
      const desiredLookPitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.44, 0.42) * frontGate;
      smoothLookYaw += (desiredLookYaw - smoothLookYaw) * (1 - Math.exp(-delta * 9));
      smoothLookPitch += (desiredLookPitch - smoothLookPitch) * (1 - Math.exp(-delta * 9));

      addWorldBoneRotation(bones.spine_03, tmpWorldUp, smoothLookYaw * 0.22);
      addWorldBoneRotation(bones.neck_01, tmpWorldUp, smoothLookYaw * 0.34);
      addWorldBoneRotation(bones.head, tmpWorldUp, smoothLookYaw * 0.44);

      addWorldBoneRotation(bones.neck_01, tmpCharRight, smoothLookPitch * 0.38);
      addWorldBoneRotation(bones.head, tmpCharRight, smoothLookPitch * 0.56);

      // 3. Smooth Right-Arm Handheld Flashlight Raise & Aim IK!
      if (flashlightBlend > 0.01 && bones.upperarm_r && bones.lowerarm_r) {
        const fb = THREE.MathUtils.smoothstep(flashlightBlend, 0, 1);
        const aimPitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.62, 0.55);
        // Relaxed tactical mid-chest flashlight hold (elbow ~90°, forearm tracking aim pitch & yaw!)
        addWorldBoneRotation(bones.clavicle_r, tmpWorldUp, -0.06 * fb);
        addWorldBoneRotation(bones.upperarm_r, tmpCharRight, (0.30 + aimPitch * 0.55) * fb);
        addWorldBoneRotation(bones.upperarm_r, tmpWorldUp, (0.10 + smoothLookYaw * 0.42) * fb);
        addWorldBoneRotation(bones.lowerarm_r, tmpCharRight, (0.84 + aimPitch * 0.36) * fb);
        // Curl fingers cleanly inward (+tmpWorldUp) into a snug grip around the aluminum flashlight barrel!
        for (const fn of [
          'index_01_r', 'index_02_r', 'index_03_r',
          'middle_01_r', 'middle_02_r', 'middle_03_r',
          'ring_01_r', 'ring_02_r', 'ring_03_r',
          'pinky_01_r', 'pinky_02_r', 'pinky_03_r',
        ]) {
          if (bones[fn]) addWorldBoneRotation(bones[fn], tmpWorldUp, 0.85 * fb);
        }
        if (bones.thumb_02_r) addWorldBoneRotation(bones.thumb_02_r, tmpCharFwd, 0.35 * fb);
        if (bones.thumb_03_r) addWorldBoneRotation(bones.thumb_03_r, tmpCharFwd, 0.30 * fb);
      }

      // Visibility & Camera Controller
      const isThird = cameraMode === 'third';
      root.visible = isThird;

      if (camera && isThird) {
        const yaw = physicsState.viewYaw;
        const pitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.68, 0.54);
        const sprintPull = THREE.MathUtils.smoothstep(smoothSpeed, 2.2, 6.2) * 0.68;
        const dist = 3.15 + sprintPull;

        const cFwdX = -Math.sin(yaw);
        const cFwdZ = -Math.cos(yaw);
        const cRightX = Math.cos(yaw);
        const cRightZ = -Math.sin(yaw);

        const shoulderOffset = flashlightOn ? 0.52 : 0.44;
        const headY = footY + 1.56;
        desiredCamTarget.set(
          wp.x + cRightX * shoulderOffset + cFwdX * 1.45,
          headY + Math.sin(pitch) * 1.2,
          wp.z + cRightZ * shoulderOffset + cFwdZ * 1.45
        );

        const horizDist = Math.cos(pitch) * dist;
        const vertOffset = -Math.sin(pitch) * dist;
        const cx = wp.x - cFwdX * horizDist + cRightX * shoulderOffset;
        const cz = wp.z - cFwdZ * horizDist + cRightZ * shoulderOffset;
        const groundAtCam = terrainSystem.sampleTerrainHeight(cx, cz);
        const cy = Math.max(groundAtCam + 0.42, headY + 0.14 + vertOffset);
        desiredCamPos.set(cx, cy, cz);

        if (!camInitialized) {
          smoothCamPos.copy(desiredCamPos);
          smoothCamTarget.copy(desiredCamTarget);
          camInitialized = true;
        } else {
          smoothCamPos.lerp(desiredCamPos, 1 - Math.exp(-delta * 13));
          smoothCamTarget.lerp(desiredCamTarget, 1 - Math.exp(-delta * 16));
        }

        camera.position.copy(smoothCamPos);
        camera.lookAt(smoothCamTarget);

        const targetFov = 49 + THREE.MathUtils.smoothstep(smoothSpeed, 2.4, 6.4) * 9;
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-delta * 8));
          camera.updateProjectionMatrix();
        }
      }

      updateFlashlightVisuals(delta, weatherState, camera, isThird, true);
    } else {
      actions.get('Idle')?.setEffectiveWeight(1);
      actions.get('Walk')?.setEffectiveWeight(0);
      actions.get('Run')?.setEffectiveWeight(0);
      actions.get('Jump')?.setEffectiveWeight(0);
      if (mixer) mixer.update(delta);
      camInitialized = false;
      updateFlashlightVisuals(delta, weatherState, camera, cameraMode === 'third', false);
    }
  }

  return {
    root,
    isLoaded: () => loaded,
    getCameraMode: () => cameraMode,
    setCameraMode,
    isFlashlightOn: () => flashlightOn,
    setFlashlight,
    toggleFlashlight,
    setPoseAt,
    setVisible,
    resetCameraSmooth: () => {
      camInitialized = false;
      beamInitialized = false;
    },
    update,
  };
}
