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
const NATURAL_WALK_SPEED = 1.45; // m/s matched to 36-frame clinical gait cycle
const NATURAL_RUN_SPEED = 4.65;  // m/s matched to 22-frame athletic run cycle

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
export function createCharacterSystem(scene, terrainSystem, renderer = null, options = {}) {
  const { deferModel = false } = options || {};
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
  // Character Rig, Multi-Clip Stride Blender, Gestures & Live Procedural IK
  // =========================================================================
  const FLASHLIGHT_BONES = [
    'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
    'thumb_01_r', 'thumb_02_r', 'thumb_03_r',
    'index_01_r', 'index_02_r', 'index_03_r',
    'middle_01_r', 'middle_02_r', 'middle_03_r',
    'ring_01_r', 'ring_02_r', 'ring_03_r',
    'pinky_01_r', 'pinky_02_r', 'pinky_03_r',
  ];
  const LEFT_FINGER_BONES = [
    'index_01_l', 'index_02_l', 'middle_01_l', 'middle_02_l',
    'ring_01_l', 'ring_02_l', 'pinky_01_l', 'pinky_02_l',
  ];
  const RIGHT_FINGER_BONES = [
    'index_01_r', 'index_02_r', 'middle_01_r', 'middle_02_r',
    'ring_01_r', 'ring_02_r', 'pinky_01_r', 'pinky_02_r',
  ];

  let model = null;
  let mixer = null;
  const actions = new Map();
  const bones = {};
  const flashlightTargetQuats = new Map();
  let loaded = false;
  let loadPromise = null;

  let facingYaw = 0;
  let cameraMode = 'third'; // 'third' | 'first'
  let flashlightOn = false;
  let flashlightBlend = 0;
  let ridingBike = false;
  let ridingBikeState = null;
  let pedalPhase = 0;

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
  let airTime = 0;
  let stridePhase = 0;

  // Physical damped gesture springs (landing absorb crouch & open-hand brace + stop arm-settle!)
  let landingSpring = 0;
  let landingVel = 0;
  let stopSettle = 0;
  let stopSettleVel = 0;
  let gestureClock = 0;

  // Living idle gesture choreographer (CheckWatch & LookAround from Blender rig!)
  let idleTimer = 0;
  let nextIdleGestureDelay = 10.5;
  let activeGestureName = null;
  let activeGestureWeight = 0;
  let activeGestureElapsed = 0;
  let activeGestureDuration = 2.8;
  let activeGestureCancelling = false;
  let lastGestureName = 'LookAround';

  // Smoothed camera & ergonomic hand-aim spring state
  const smoothCamPos = new THREE.Vector3();
  const smoothCamTarget = new THREE.Vector3();
  const camPosVel = new THREE.Vector3();
  const camTargetVel = new THREE.Vector3();
  let smoothCamDist = 3.15;
  let smoothCamSlope = 0;
  let fpBobAmount = 0;
  let lastGroundedFootY = 0;
  let hasGroundedFootY = false;
  let camInitialized = false;
  const smoothBeamDir = new THREE.Vector3(0, 0, -1);
  const smoothBeamOrigin = new THREE.Vector3();
  let beamInitialized = false;
  const appliedPelvisLocalDelta = new THREE.Vector3();

  const loader = new GLTFLoader();
  function loadModel() {
    if (loaded) return Promise.resolve(true);
    if (loadPromise) return loadPromise;
    loadPromise = new Promise((resolve) => {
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
              } else if (n.includes('beanie') || n.includes('scarf')) {
                // Soft matte knitted wool (ribbed Bremen beanie & SV Werder Bremen Fanschal)
                m.roughness = 0.91;
                m.metalness = 0.0;
                m.envMapIntensity = 0.45;
                if (m.normalScale) m.normalScale.set(0.85, 0.85);
              }
              m.needsUpdate = true;
            }
          });

          root.add(model);
          mixer = new THREE.AnimationMixer(model);

          // Register locomotion + gesture clips, and extract exact Blender-verified FlashlightArm bone quaternions!
          for (const clip of gltf.animations || []) {
            if (clip.name === 'FlashlightArm') {
              for (const track of clip.tracks || []) {
                if (!track.name.endsWith('.quaternion')) continue;
                const rawBone = track.name.slice(0, -'.quaternion'.length);
                const boneName = rawBone.includes('/') ? rawBone.split('/').pop() : rawBone;
                if (FLASHLIGHT_BONES.includes(boneName) && track.values.length >= 4) {
                  const q = new THREE.Quaternion(
                    track.values[0],
                    track.values[1],
                    track.values[2],
                    track.values[3]
                  ).normalize();
                  flashlightTargetQuats.set(boneName, q);
                }
              }
              continue;
            }

            const act = mixer.clipAction(clip);
            if (clip.name === 'Jump' || clip.name === 'CheckWatch' || clip.name === 'LookAround') {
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
          resolve(true);
        },
        undefined,
        (err) => {
          console.error('Failed to load Blender character visitor.glb:', err);
          loadPromise = null;
          resolve(false);
        }
      );
    });
    return loadPromise;
  }

  if (!deferModel) {
    loadModel();
  }

  // Reusable math scratch objects (zero GC churn per frame!)
  const tmpParentQ = new THREE.Quaternion();
  const tmpBoneWorldQ = new THREE.Quaternion();
  const tmpTargetWorldQ = new THREE.Quaternion();
  const tmpDeltaQ = new THREE.Quaternion();
  const tmpLocalEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const tmpLocalQ = new THREE.Quaternion();
  const tmpAxis = new THREE.Vector3();
  const tmpCharRight = new THREE.Vector3();
  const tmpCharFwd = new THREE.Vector3();
  const tmpWorldUp = new THREE.Vector3(0, 1, 0);
  const tmpHandWorldPos = new THREE.Vector3();
  const tmpKnuckleWorldPos = new THREE.Vector3();
  const tmpMidPipWorldPos = new THREE.Vector3();
  const tmpThumbWorldPos = new THREE.Vector3();
  const tmpBeamTargetPos = new THREE.Vector3();
  const tmpLookMat = new THREE.Matrix4();
  const desiredCamPos = new THREE.Vector3();
  const desiredCamTarget = new THREE.Vector3();
  const tmpBoneWorldPos = new THREE.Vector3();
  const tmpTargetLocalPos = new THREE.Vector3();
  const tmpOldLocalPos = new THREE.Vector3();
  const tmpShadowWorldN = new THREE.Vector3();
  const tmpShadowSlopeQ = new THREE.Quaternion();
  const shadowBaseQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

  /**
   * Apply a world-space translational offset cleanly onto a live bone in parent-local space
   * (handles Blender armature scale & orientation without drift when paired with pre-mixer undo).
   */
  function addWorldBoneOffset(bone, dx, dy, dz, outLocalDelta = null) {
    if (!bone || !bone.parent) return;
    if (Math.abs(dx) < 1e-5 && Math.abs(dy) < 1e-5 && Math.abs(dz) < 1e-5) return;
    bone.parent.updateWorldMatrix(true, false);
    bone.updateWorldMatrix(false, false);
    tmpOldLocalPos.copy(bone.position);
    tmpBoneWorldPos.setFromMatrixPosition(bone.matrixWorld);
    tmpTargetLocalPos.set(tmpBoneWorldPos.x + dx, tmpBoneWorldPos.y + dy, tmpBoneWorldPos.z + dz);
    bone.parent.worldToLocal(tmpTargetLocalPos);
    bone.position.copy(tmpTargetLocalPos);
    if (outLocalDelta) outLocalDelta.subVectors(tmpTargetLocalPos, tmpOldLocalPos);
    bone.updateMatrixWorld(true);
  }

  function resetPelvisOffsetBeforeMixer() {
    if (bones.pelvis && appliedPelvisLocalDelta.lengthSq() > 1e-12) {
      bones.pelvis.position.sub(appliedPelvisLocalDelta);
      appliedPelvisLocalDelta.set(0, 0, 0);
    }
  }

  /** Implicit critically-damped 3D spring step (unconditionally stable for any frame delta). */
  function stepCriticallyDampedVec3(pos, vel, target, omega, dt) {
    const h = Math.min(dt, 0.05);
    const f = 1 + 2 * omega * h;
    const oo = omega * omega;
    const hoo = h * oo;
    const hhoo = h * hoo;
    const detInv = 1 / (f + hhoo);
    const nx = (f * pos.x + h * vel.x + hhoo * target.x) * detInv;
    const ny = (f * pos.y + h * vel.y + hhoo * target.y) * detInv;
    const nz = (f * pos.z + h * vel.z + hhoo * target.z) * detInv;
    const nvx = (vel.x + hoo * (target.x - pos.x)) * detInv;
    const nvy = (vel.y + hoo * (target.y - pos.y)) * detInv;
    const nvz = (vel.z + hoo * (target.z - pos.z)) * detInv;
    pos.set(nx, ny, nz);
    vel.set(nvx, nvy, nvz);
  }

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

  /**
   * Apply an exact anatomical local-axis Euler delta onto a bone (e.g. pure +X finger curl / wrist flex!).
   */
  function addLocalBoneEuler(bone, rx, ry = 0, rz = 0) {
    if (!bone || (Math.abs(rx) < 1e-4 && Math.abs(ry) < 1e-4 && Math.abs(rz) < 1e-4)) return;
    tmpLocalEuler.set(rx, ry, rz, 'XYZ');
    tmpLocalQ.setFromEuler(tmpLocalEuler);
    bone.quaternion.multiply(tmpLocalQ);
    bone.updateMatrixWorld(true);
  }

  function triggerGesture(preferredName = null) {
    if (!loaded || flashlightOn) return null;
    const chosen =
      preferredName && actions.has(preferredName)
        ? preferredName
        : lastGestureName === 'CheckWatch'
          ? 'LookAround'
          : 'CheckWatch';
    const act = actions.get(chosen);
    if (!act) return null;
    // Reset previously active gesture cleanly
    if (activeGestureName && activeGestureName !== chosen) {
      actions.get(activeGestureName)?.setEffectiveWeight(0);
    }
    act.reset();
    act.setEffectiveTimeScale(1.0);
    act.play();
    activeGestureName = chosen;
    activeGestureElapsed = 0;
    activeGestureDuration = act.getClip().duration || 2.8;
    activeGestureCancelling = false;
    lastGestureName = chosen;
    idleTimer = 0;
    return chosen;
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
    camPosVel.set(0, 0, 0);
    camTargetVel.set(0, 0, 0);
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

  function setRidingBike(active, bikeState = null) {
    const next = Boolean(active);
    if (next !== ridingBike) {
      ridingBike = next;
      camInitialized = false;
      camPosVel.set(0, 0, 0);
      camTargetVel.set(0, 0, 0);
      if (ridingBike) {
        if (activeGestureName) {
          actions.get(activeGestureName)?.setEffectiveWeight(0);
          activeGestureName = null;
          activeGestureWeight = 0;
          activeGestureCancelling = false;
        }
        idleTimer = 0;
      }
    }
    ridingBikeState = next ? bikeState : null;
    contactShadow.visible = !ridingBike;
  }

  function setQualityTier(tier) {
    const t = String(tier || '').toLowerCase();
    spotCore.castShadow = t === 'high' || t === 'ultra';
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
      // Anchor aluminum torch dead-center inside the hollow cylindrical grip formed by palm, fingers & thumb!
      bones.hand_r.getWorldPosition(tmpHandWorldPos);
      if (bones.middle_01_r && bones.middle_02_r && bones.thumb_02_r) {
        bones.middle_01_r.getWorldPosition(tmpKnuckleWorldPos);
        bones.middle_02_r.getWorldPosition(tmpMidPipWorldPos);
        bones.thumb_02_r.getWorldPosition(tmpThumbWorldPos);
        desiredOrigin
          .copy(tmpHandWorldPos).multiplyScalar(0.22)
          .addScaledVector(tmpKnuckleWorldPos, 0.34)
          .addScaledVector(tmpMidPipWorldPos, 0.26)
          .addScaledVector(tmpThumbWorldPos, 0.18);
      } else {
        desiredOrigin.copy(tmpHandWorldPos).addScaledVector(camFwd, 0.06);
      }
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
      // Hide human figure completely on opening & exit screens (Running Thunder sleeping-horse tableau!)
      root.visible = false;
      actions.get('Idle')?.setEffectiveWeight(1);
      actions.get('Walk')?.setEffectiveWeight(0);
      actions.get('Run')?.setEffectiveWeight(0);
      actions.get('Jump')?.setEffectiveWeight(0);
      actions.get('CheckWatch')?.setEffectiveWeight(0);
      actions.get('LookAround')?.setEffectiveWeight(0);
      resetPelvisOffsetBeforeMixer();
      if (mixer) mixer.update(delta);
      camInitialized = false;
      camPosVel.set(0, 0, 0);
      camTargetVel.set(0, 0, 0);
      updateFlashlightVisuals(delta, weatherState, camera, true, false);
      return;
    }

    if (physicsStep) {
      const wp = physicsStep.worldPos;
      const footY = wp.y - FOOT_OFFSET;
      const isRidingNow = ridingBike || physicsStep.locomotionMode === 'bike';

      const vx = physicsState.velocityXZ.x;
      const vz = physicsState.velocityXZ.y;
      const rawSpeed = physicsStep.speed;

      // Critically-damped speed & longitudinal acceleration for organic start/stop inertia
      smoothSpeed += (rawSpeed - smoothSpeed) * (1 - Math.exp(-delta * 10));
      const instantAccel = THREE.MathUtils.clamp((smoothSpeed - prevSpeed) / Math.max(0.008, delta), -12, 12);
      prevSpeed = smoothSpeed;
      smoothAccel += (instantAccel - smoothAccel) * (1 - Math.exp(-delta * 7));

      const walkAct = actions.get('Walk');
      const runAct = actions.get('Run');
      const idleAct = actions.get('Idle');
      const jumpAct = actions.get('Jump');
      const watchAct = actions.get('CheckWatch');
      const lookAct = actions.get('LookAround');

      gestureClock += delta;

      let wMove = 0;
      let wRun = 0;
      let bikeSpeed = 0;
      let bikeLean = 0;
      let bikeSteer = 0;

      if (isRidingNow) {
        const bState = ridingBikeState || physicsStep || physicsState;
        const bHeading = typeof bState?.bikeHeading === 'number'
          ? bState.bikeHeading
          : (physicsStep.bikeHeading ?? physicsState.bikeHeading ?? facingYaw);
        bikeSpeed = typeof bState?.bikeSpeed === 'number'
          ? bState.bikeSpeed
          : (physicsStep.bikeSpeed ?? rawSpeed);
        bikeLean = typeof bState?.bikeLean === 'number'
          ? bState.bikeLean
          : (physicsStep.bikeLean ?? 0);
        bikeSteer = typeof bState?.bikeSteer === 'number'
          ? bState.bikeSteer
          : (physicsStep.bikeSteer ?? 0);

        contactShadow.visible = false;
        facingYaw = bHeading;
        const fwdX = Math.sin(facingYaw);
        const fwdZ = Math.cos(facingYaw);

        // Position seated rider on bicycle saddle (y + 0.14, shifted -0.22 along bike heading)
        root.position.set(wp.x - fwdX * 0.22, footY + 0.14, wp.z - fwdZ * 0.22);
        root.rotation.set(0, facingYaw, 0);

        // Lock Idle clip weight to 1 and suppress walk/run/jump & idle gestures
        activeGestureName = null;
        activeGestureWeight = 0;
        activeGestureCancelling = false;
        idleTimer = 0;
        jumpWeight = 0;
        idleAct?.setEffectiveWeight(1);
        idleAct?.setEffectiveTimeScale(1.0);
        walkAct?.setEffectiveWeight(0);
        runAct?.setEffectiveWeight(0);
        jumpAct?.setEffectiveWeight(0);
        watchAct?.setEffectiveWeight(0);
        lookAct?.setEffectiveWeight(0);

        resetPelvisOffsetBeforeMixer();
        if (mixer) mixer.update(delta);

        // Advance crank-pedaling cycle proportional to wheel travel
        pedalPhase += (bikeSpeed * delta) / 0.28;

        // Apply seated cycling + crank-pedaling bone pose banked by bikeLean
        root.updateMatrixWorld(true);
        tmpCharFwd.set(fwdX, 0, fwdZ).normalize();
        tmpCharRight.set(-fwdZ, 0, fwdX).normalize();
        tmpAxis.copy(tmpCharRight).negate();

        // Centripetal bike lean banking across pelvis and spine
        addWorldBoneRotation(bones.pelvis, tmpCharFwd, bikeLean * 0.65);
        addWorldBoneRotation(bones.spine_01, tmpCharFwd, bikeLean * 0.22);
        addWorldBoneRotation(bones.spine_02, tmpCharFwd, bikeLean * 0.13);

        // Athletic forward cycling lean
        addWorldBoneRotation(bones.pelvis, tmpAxis, 0.14);
        addWorldBoneRotation(bones.spine_01, tmpAxis, 0.22);
        addWorldBoneRotation(bones.spine_02, tmpAxis, 0.22);

        // Counter-pitch head to look ahead down the road + smooth camera look-at
        const camAimYaw = physicsState.viewYaw + Math.PI;
        const relLookYaw = shortestAngleDiff(facingYaw, camAimYaw);
        const frontGate = 1.0 - THREE.MathUtils.smoothstep(Math.abs(relLookYaw), 1.4, 2.3);
        const desiredLookYaw = THREE.MathUtils.clamp(relLookYaw * frontGate, -0.95, 0.95);
        const desiredLookPitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.44, 0.42) * frontGate;
        smoothLookYaw += (desiredLookYaw - smoothLookYaw) * (1 - Math.exp(-delta * 9));
        smoothLookPitch += (desiredLookPitch - smoothLookPitch) * (1 - Math.exp(-delta * 9));

        addWorldBoneRotation(bones.head, tmpCharRight, 0.34 + smoothLookPitch * 0.45);
        addWorldBoneRotation(bones.head, tmpWorldUp, smoothLookYaw * 0.48 - bikeSteer * 0.16);

        // Arms reaching forward onto handlebars (subtle handlebar steer differential)
        const steerReach = bikeSteer * 0.10;
        addWorldBoneRotation(bones.upperarm_l, tmpCharRight, 0.78 + steerReach);
        addWorldBoneRotation(bones.upperarm_l, tmpCharFwd, -0.14);
        addWorldBoneRotation(bones.lowerarm_l, tmpCharRight, 0.32);

        const rArmScale = 1.0 - flashlightBlend * 0.85;
        addWorldBoneRotation(bones.upperarm_r, tmpCharRight, (0.78 - steerReach) * rArmScale);
        addWorldBoneRotation(bones.upperarm_r, tmpCharFwd, 0.14 * rArmScale);
        addWorldBoneRotation(bones.lowerarm_r, tmpCharRight, 0.32 * rArmScale);

        // Alternating crank-pedaling kinematics on thighs & calves
        const lUp = Math.sin(pedalPhase);
        const rUp = Math.sin(pedalPhase + Math.PI);
        addWorldBoneRotation(bones.thigh_l, tmpCharRight, 0.88 + lUp * 0.34);
        addWorldBoneRotation(bones.calf_l, tmpAxis, 0.78 + lUp * 0.40);
        addWorldBoneRotation(bones.thigh_r, tmpCharRight, 0.88 + rUp * 0.34);
        addWorldBoneRotation(bones.calf_r, tmpAxis, 0.78 + rUp * 0.40);
      } else {
        contactShadow.visible = true;
        root.position.set(wp.x, footY, wp.z);

        // Speed-proportional smooth body heading alignment + centripetal turn velocity tracking
        let targetYaw = facingYaw;
        if (rawSpeed > 0.12) {
          targetYaw = Math.atan2(vx, vz);
        } else if (cameraMode === 'first' || flashlightOn) {
          // When aiming the flashlight while standing still, body smoothly squares toward aim direction!
          targetYaw = physicsState.viewYaw + Math.PI;
        }
        const yawErr = shortestAngleDiff(facingYaw, targetYaw);
        const speedTurnMix = THREE.MathUtils.smoothstep(smoothSpeed, 0.95, 4.75);
        const turnRate = flashlightOn && rawSpeed < 0.12 ? 7.2 : THREE.MathUtils.lerp(6.2, 10.5, speedTurnMix);
        const dYaw = yawErr * (1 - Math.exp(-delta * turnRate));
        facingYaw += dYaw;
        root.rotation.set(0, facingYaw, 0);

        const instTurnVel = THREE.MathUtils.clamp(dYaw / Math.max(0.008, delta), -5.0, 5.0);
        smoothTurnVel += (instTurnVel - smoothTurnVel) * (1 - Math.exp(-delta * 8));

        // Terrain slope sampling ahead vs behind boots -> authentic uphill/downhill posture
        const fwdX = Math.sin(facingYaw);
        const fwdZ = Math.cos(facingYaw);
        const terrainH = terrainSystem.sampleTerrainHeight(wp.x, wp.z);
        const hAhead = terrainSystem.sampleTerrainHeight(wp.x + fwdX * 0.45, wp.z + fwdZ * 0.45);
        const hBehind = terrainSystem.sampleTerrainHeight(wp.x - fwdX * 0.45, wp.z - fwdZ * 0.45);
        const slopeAngle = Math.atan2(hAhead - hBehind, 0.90);
        smoothSlopePitch += (THREE.MathUtils.clamp(slopeAngle, -0.35, 0.35) - smoothSlopePitch) * (1 - Math.exp(-delta * 8));

        // Ground-coupled contact shadow: stays strictly on ground/floor, expands & softens during jumps, conforms to slope
        if (physicsStep.grounded || !hasGroundedFootY) {
          lastGroundedFootY = footY;
          hasGroundedFootY = true;
        }
        const inStructure =
          physicsStep.surfaceType === 'concrete_interior' || physicsStep.surfaceType === 'metal_stair';
        const shadowGroundY = inStructure
          ? physicsStep.grounded
            ? footY
            : Math.min(footY, lastGroundedFootY)
          : terrainH;
        const heightAboveGround = Math.max(0, footY - shadowGroundY);
        contactShadow.position.set(0, shadowGroundY + 0.025 - footY, 0);
        const shadowScale = 1.0 + THREE.MathUtils.clamp(heightAboveGround * 0.42, 0, 0.75);
        contactShadow.scale.set(shadowScale, shadowScale, 1);
        contactShadow.material.opacity = THREE.MathUtils.clamp(1.0 - heightAboveGround * 0.48, 0.20, 1.0);
        if (!inStructure) {
          const hPosX = terrainSystem.sampleTerrainHeight(wp.x + 0.45, wp.z);
          const hNegX = terrainSystem.sampleTerrainHeight(wp.x - 0.45, wp.z);
          const hPosZ = terrainSystem.sampleTerrainHeight(wp.x, wp.z + 0.45);
          const hNegZ = terrainSystem.sampleTerrainHeight(wp.x, wp.z - 0.45);
          tmpShadowWorldN.set((hNegX - hPosX) / 0.9, 1.0, (hNegZ - hPosZ) / 0.9).normalize();
          tmpShadowWorldN.applyAxisAngle(tmpWorldUp, -facingYaw);
          tmpShadowSlopeQ.setFromUnitVectors(tmpWorldUp, tmpShadowWorldN);
          contactShadow.quaternion.copy(tmpShadowSlopeQ).multiply(shadowBaseQ);
        } else {
          contactShadow.quaternion.copy(shadowBaseQ);
        }

        // Continuous phase-locked multi-clip weights: Idle <-> Walk <-> Run (wide 1.85..4.15 m/s jog blend!)
        wMove = THREE.MathUtils.smoothstep(smoothSpeed, 0.06, 1.15);
        wRun = THREE.MathUtils.smoothstep(smoothSpeed, 1.85, 4.15);
        const wWalk = wMove * (1.0 - wRun);
        const wIdle = 1.0 - wMove;

        // Track airborne time with 0.10 s ground hysteresis & drive landingSpring directly from physicsStep.landingImpact
        if (!physicsStep.grounded) {
          airTime = Math.min(1.5, airTime + delta);
        }
        const trulyAirborne = !physicsStep.grounded && airTime > 0.10;
        const landingImpact = physicsStep.landingImpact || 0;
        if (landingImpact > 0) {
          landingVel += THREE.MathUtils.lerp(3.4, 10.5, landingImpact);
        }
        if (trulyAirborne && wasGrounded && jumpAct) {
          jumpAct.reset();
          jumpAct.play();
          wasGrounded = false;
        } else if (physicsStep.grounded) {
          if (landingImpact === 0 && !wasGrounded && airTime > 0.18) {
            landingVel += THREE.MathUtils.clamp(airTime * 11.5, 2.8, 8.5);
          }
          wasGrounded = true;
          airTime = 0;
        }

        // Trigger subtle weighted torso & arm-settle follow-through when braking from a stride to a halt!
        if (rawSpeed < 0.18 && smoothAccel < -2.4 && physicsStep.grounded) {
          stopSettleVel += Math.min(2.6, Math.abs(smoothAccel) * 0.22) * delta * 8.0;
        }

        // Integrate critically-damped physical gesture springs
        const landStiff = 54.0;
        const landDamp = 13.5;
        landingVel += (-landStiff * landingSpring - landDamp * landingVel) * delta;
        landingSpring = THREE.MathUtils.clamp(landingSpring + landingVel * delta, -0.25, 1.0);

        const stopStiff = 28.0;
        const stopDamp = 9.5;
        stopSettleVel += (-stopStiff * stopSettle - stopDamp * stopSettleVel) * delta;
        stopSettle = THREE.MathUtils.clamp(stopSettle + stopSettleVel * delta, -0.45, 0.65);

        const targetJumpW = trulyAirborne ? 1 : 0;
        jumpWeight += (targetJumpW - jumpWeight) * (1 - Math.exp(-delta * (targetJumpW > 0 ? 18 : 10)));

        // Living idle gesture choreographer (CheckWatch / LookAround) when standing peacefully still
        const canGesture = loaded && !trulyAirborne && rawSpeed < 0.10 && smoothSpeed < 0.22 && !flashlightOn;
        if (activeGestureName) {
          activeGestureElapsed += delta;
          if (!canGesture) activeGestureCancelling = true;
          if (activeGestureCancelling) {
            activeGestureWeight = Math.max(0, activeGestureWeight - delta * 5.8);
            if (activeGestureWeight <= 0.005) {
              actions.get(activeGestureName)?.setEffectiveWeight(0);
              activeGestureName = null;
              activeGestureWeight = 0;
              activeGestureCancelling = false;
            }
          } else {
            const tNorm = activeGestureElapsed / Math.max(0.5, activeGestureDuration);
            const fadeIn = THREE.MathUtils.smoothstep(tNorm, 0.0, 0.14);
            const fadeOut = 1.0 - THREE.MathUtils.smoothstep(tNorm, 0.84, 1.0);
            activeGestureWeight = fadeIn * fadeOut;
            if (tNorm >= 1.0) {
              actions.get(activeGestureName)?.setEffectiveWeight(0);
              activeGestureName = null;
              activeGestureWeight = 0;
              nextIdleGestureDelay = 9.5 + Math.random() * 6.5;
            }
          }
        } else if (canGesture) {
          idleTimer += delta;
          if (idleTimer >= nextIdleGestureDelay) {
            triggerGesture();
          }
        } else {
          idleTimer = Math.max(0, idleTimer - delta * 2.5);
        }

        const groundScale = 1.0 - jumpWeight;
        const idleGestureW = activeGestureName ? activeGestureWeight * wIdle * groundScale : 0;
        idleAct?.setEffectiveWeight(Math.max(0, wIdle * groundScale - idleGestureW));
        walkAct?.setEffectiveWeight(wWalk * groundScale);
        runAct?.setEffectiveWeight(wRun * groundScale);
        jumpAct?.setEffectiveWeight(jumpWeight);
        watchAct?.setEffectiveWeight(activeGestureName === 'CheckWatch' ? idleGestureW : 0);
        lookAct?.setEffectiveWeight(activeGestureName === 'LookAround' ? idleGestureW : 0);

        // Speed-locked playback rates & Walk/Run stride phase synchronization -> ZERO foot skating!
        if (walkAct && runAct) {
          const walkDur = walkAct.getClip().duration || 1.2;
          const runDur = runAct.getClip().duration || 0.73;
          const blendedNaturalSpeed = THREE.MathUtils.lerp(NATURAL_WALK_SPEED, NATURAL_RUN_SPEED, wRun);
          const speedRatio = THREE.MathUtils.clamp(smoothSpeed / Math.max(0.4, blendedNaturalSpeed), 0.42, 1.55);
          walkAct.setEffectiveTimeScale(speedRatio);
          runAct.setEffectiveTimeScale(speedRatio * (runDur / walkDur));
          if (wWalk > 0.02 && wRun > 0.02) {
            runAct.time = (walkAct.time / walkDur) * runDur;
          }
          stridePhase = ((wRun > 0.5 ? runAct.time / runDur : walkAct.time / walkDur) % 1.0) * Math.PI * 2.0;
        } else if (typeof physicsStep.stridePhase === 'number') {
          stridePhase = physicsStep.stridePhase;
        }
        idleAct?.setEffectiveTimeScale(1.0);

        // Evaluate base Blender mocap & gesture clips first
        resetPelvisOffsetBeforeMixer();
        if (mixer) mixer.update(delta);

        // =====================================================================
        // Live 60 FPS Procedural Body, Hand & Flashlight Gesture Layer!
        // =====================================================================
        root.updateMatrixWorld(true);
        tmpCharFwd.set(Math.sin(facingYaw), 0, Math.cos(facingYaw)).normalize();
        tmpCharRight.set(-Math.cos(facingYaw), 0, Math.sin(facingYaw)).normalize();

        // Grounded anatomical gait weight: subtle pelvis vertical bounce, stance-leg lateral hip shift & landing compression
        const gaitBounce =
          Math.abs(Math.sin(stridePhase)) * THREE.MathUtils.lerp(0.018, 0.036, wRun) * wMove * groundScale;
        const hipWeightShift = Math.sin(stridePhase) * 0.015 * wWalk * groundScale;
        const landHipDrop = -Math.max(0, landingSpring) * 0.052 * groundScale;
        addWorldBoneOffset(
          bones.pelvis,
          tmpCharRight.x * hipWeightShift,
          gaitBounce + landHipDrop,
          tmpCharRight.z * hipWeightShift,
          appliedPelvisLocalDelta
        );

        // 1. Centripetal Turn Banking + Acceleration Inertia + Slope Lean + Landing Absorb + Stop Settle
        const bankRad = THREE.MathUtils.clamp(-smoothTurnVel * Math.min(1, smoothSpeed / 2.8) * 0.085, -0.22, 0.22);
        const accelPitchRad = THREE.MathUtils.clamp(smoothAccel * 0.017, -0.10, 0.12);
        const slopeLeanRad = smoothSlopePitch * 0.36 * wMove;
        const landFlexRad = landingSpring * 0.22;
        const stopPitchRad = stopSettle * 0.085;
        const totalSpinePitch = accelPitchRad + slopeLeanRad + landFlexRad + stopPitchRad;

        addWorldBoneRotation(bones.pelvis, tmpCharFwd, bankRad * 0.38);
        addWorldBoneRotation(bones.spine_01, tmpCharFwd, bankRad * 0.26);
        addWorldBoneRotation(bones.spine_02, tmpCharFwd, bankRad * 0.22);
        addWorldBoneRotation(bones.spine_03, tmpCharFwd, bankRad * 0.16);

        // Pitch torso & hips forward/back around character's right axis (-tmpCharRight pitches +Y forward toward tmpCharFwd!)
        tmpAxis.copy(tmpCharRight).negate();
        if (Math.abs(landingSpring) > 0.01) {
          addWorldBoneRotation(bones.pelvis, tmpAxis, Math.max(0, landingSpring) * 0.12);
        }
        addWorldBoneRotation(bones.spine_01, tmpAxis, totalSpinePitch * 0.34);
        addWorldBoneRotation(bones.spine_02, tmpAxis, totalSpinePitch * 0.40);
        addWorldBoneRotation(bones.spine_03, tmpAxis, totalSpinePitch * 0.26);

        // Subtle landing hip-absorb & instinctive open-hand counterbalance spread!
        if (Math.abs(landingSpring) > 0.01) {
          const ls = THREE.MathUtils.clamp(landingSpring, 0, 1);
          addLocalBoneEuler(bones.upperarm_l, ls * 0.10, 0, ls * 0.18);
          addLocalBoneEuler(bones.lowerarm_l, ls * 0.16, 0, 0);
          addLocalBoneEuler(bones.hand_l, -ls * 0.14, 0, 0);
          for (const fn of LEFT_FINGER_BONES) {
            addLocalBoneEuler(bones[fn], -ls * 0.22, 0, 0);
          }
          if (flashlightBlend < 0.25) {
            const rf = 1.0 - flashlightBlend * 4.0;
            addLocalBoneEuler(bones.upperarm_r, ls * 0.10 * rf, 0, -ls * 0.18 * rf);
            addLocalBoneEuler(bones.lowerarm_r, ls * 0.16 * rf, 0, 0);
            addLocalBoneEuler(bones.hand_r, -ls * 0.14 * rf, 0, 0);
            for (const fn of RIGHT_FINGER_BONES) {
              addLocalBoneEuler(bones[fn], -ls * 0.22 * rf, 0, 0);
            }
          }
        }

        // Weighted stop-settle arm & wrist follow-through when halting from Walk/Run
        if (Math.abs(stopSettle) > 0.008) {
          addLocalBoneEuler(bones.upperarm_l, stopSettle * 0.12, 0, 0);
          addLocalBoneEuler(bones.lowerarm_l, stopSettle * 0.14, 0, 0);
          addLocalBoneEuler(bones.hand_l, stopSettle * 0.10, 0, 0);
          if (flashlightBlend < 0.25) {
            const rf = 1.0 - flashlightBlend * 4.0;
            addLocalBoneEuler(bones.upperarm_r, stopSettle * 0.10 * rf, 0, 0);
            addLocalBoneEuler(bones.lowerarm_r, stopSettle * 0.12 * rf, 0, 0);
            addLocalBoneEuler(bones.hand_r, stopSettle * 0.08 * rf, 0, 0);
          }
        }

        // 2. Natural Head, Neck & Upper-Torso Look-At + Turn-Anticipation Lead!
        const camAimYaw = physicsState.viewYaw + Math.PI;
        const relLookYaw = shortestAngleDiff(facingYaw, camAimYaw);
        const frontGate = 1.0 - THREE.MathUtils.smoothstep(Math.abs(relLookYaw), 1.35, 2.25);
        // Turn anticipation: eyes & head lead subtly into sharp curves!
        const turnLeadYaw = THREE.MathUtils.clamp(smoothTurnVel * 0.095 * wMove, -0.22, 0.22);
        const gestureYield = 1.0 - idleGestureW * 0.88; // Let CheckWatch / LookAround own gaze naturally!
        const desiredLookYaw = THREE.MathUtils.clamp(relLookYaw * frontGate + turnLeadYaw, -0.95, 0.95) * gestureYield;
        const desiredLookPitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.44, 0.42) * frontGate * gestureYield;
        smoothLookYaw += (desiredLookYaw - smoothLookYaw) * (1 - Math.exp(-delta * 9));
        smoothLookPitch += (desiredLookPitch - smoothLookPitch) * (1 - Math.exp(-delta * 9));

        addWorldBoneRotation(bones.spine_03, tmpWorldUp, smoothLookYaw * 0.22);
        addWorldBoneRotation(bones.neck_01, tmpWorldUp, smoothLookYaw * 0.34);
        addWorldBoneRotation(bones.head, tmpWorldUp, smoothLookYaw * 0.44);

        addWorldBoneRotation(bones.neck_01, tmpCharRight, smoothLookPitch * 0.38);
        addWorldBoneRotation(bones.head, tmpCharRight, smoothLookPitch * 0.56);
      }

      // 3. Decoupled Blender-Verified Right-Arm & Snug Cylindrical-Grip Flashlight Override!
      if (flashlightBlend > 0.008 && flashlightTargetQuats.size > 0) {
        const fb = THREE.MathUtils.smoothstep(flashlightBlend, 0, 1);
        // SLERP-override all 19 right-arm & right-hand bones straight into the exact Blender-verified grip pose
        // (eliminates fighting against Walk/Run arm swing AND guarantees snug cylindrical finger wrap!)
        for (const bn of FLASHLIGHT_BONES) {
          const bone = bones[bn];
          const targetQ = flashlightTargetQuats.get(bn);
          if (bone && targetQ) {
            bone.quaternion.slerp(targetQ, fb);
          }
        }
        root.updateMatrixWorld(true);

        // Layer ergonomic real-time aim pitch/yaw tracking + subtle decoupled stride counter-bob!
        const aimPitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.64, 0.56);
        const strideBob = isRidingNow ? 0 : Math.sin(stridePhase * 2.0) * 0.042 * wMove + Math.sin(gestureClock * 1.85) * 0.012;
        const strideSway = isRidingNow ? 0 : Math.cos(stridePhase) * 0.028 * wMove;

        addWorldBoneRotation(bones.clavicle_r, tmpWorldUp, (smoothLookYaw * 0.14 + strideSway * 0.5) * fb);
        addWorldBoneRotation(bones.upperarm_r, tmpCharRight, (aimPitch * 0.56 + strideBob * 0.45) * fb);
        addWorldBoneRotation(bones.upperarm_r, tmpWorldUp, (smoothLookYaw * 0.44 + strideSway) * fb);
        addWorldBoneRotation(bones.lowerarm_r, tmpCharRight, (aimPitch * 0.36 + strideBob * 0.55) * fb);
        addLocalBoneEuler(bones.hand_r, -strideBob * 0.35 * fb, 0, 0);
      }

      // Visibility & Camera Controller
      const isThird = cameraMode === 'third';
      const reduceMotion = Boolean(physicsStep.reduceMotion);
      root.visible = isThird;

      if (camera && isThird) {
        const yaw = physicsState.viewYaw;
        const rawPitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.68, 0.54);
        const bikeSpeedMix = THREE.MathUtils.smoothstep(Math.abs(bikeSpeed), 0.5, 10.4);

        // Adaptive chase distance + uphill/downhill pitch look compensation
        const walkDist = THREE.MathUtils.lerp(2.96, 3.18, THREE.MathUtils.smoothstep(smoothSpeed, 0.3, 1.55));
        const sprintPull = THREE.MathUtils.smoothstep(smoothSpeed, 1.85, 4.75) * 0.68;
        const accelPull = reduceMotion ? 0 : THREE.MathUtils.clamp(smoothAccel * 0.05, -0.16, 0.22);
        const targetDist = isRidingNow
          ? THREE.MathUtils.lerp(3.65, 4.35, bikeSpeedMix)
          : walkDist + sprintPull + accelPull;
        smoothCamDist += (targetDist - smoothCamDist) * (1 - Math.exp(-delta * 6.5));

        const rawSlope = isRidingNow ? 0 : (physicsStep.slopeGrade ?? Math.tan(smoothSlopePitch));
        smoothCamSlope += (THREE.MathUtils.clamp(rawSlope, -0.35, 0.35) - smoothCamSlope) * (1 - Math.exp(-delta * 5.0));
        const slopeMoveWeight = isRidingNow ? 0 : THREE.MathUtils.smoothstep(smoothSpeed, 0.2, 1.5);
        const slopeTargetY = smoothCamSlope * 0.45 * slopeMoveWeight;
        const slopePitchBias = -smoothCamSlope * 0.14 * slopeMoveWeight;
        const pitch = THREE.MathUtils.clamp(rawPitch + slopePitchBias, -0.68, 0.54);

        const cFwdX = -Math.sin(yaw);
        const cFwdZ = -Math.cos(yaw);
        const cRightX = Math.cos(yaw);
        const cRightZ = -Math.sin(yaw);

        const shoulderOffset = isRidingNow ? 0.24 : flashlightOn ? 0.52 : 0.44;
        const landCamDip = reduceMotion || isRidingNow ? 0 : Math.max(0, landingSpring) * 0.065;
        const headY = footY + (isRidingNow ? 1.68 : 1.56) - landCamDip;
        desiredCamTarget.set(
          wp.x + cRightX * shoulderOffset + cFwdX * 1.45,
          headY + Math.sin(pitch) * 1.2 + slopeTargetY,
          wp.z + cRightZ * shoulderOffset + cFwdZ * 1.45
        );

        const horizDist = Math.cos(pitch) * smoothCamDist;
        const vertOffset = -Math.sin(pitch) * smoothCamDist;
        const cx = wp.x - cFwdX * horizDist + cRightX * shoulderOffset;
        const cz = wp.z - cFwdZ * horizDist + cRightZ * shoulderOffset;
        const groundAtCam = terrainSystem.sampleTerrainHeight(cx, cz);
        const cy = Math.max(groundAtCam + 0.42, headY + 0.14 + vertOffset);
        desiredCamPos.set(cx, cy, cz);

        if (!camInitialized) {
          smoothCamPos.copy(desiredCamPos);
          smoothCamTarget.copy(desiredCamTarget);
          camPosVel.set(0, 0, 0);
          camTargetVel.set(0, 0, 0);
          camInitialized = true;
        } else if (reduceMotion) {
          smoothCamPos.lerp(desiredCamPos, 1 - Math.exp(-delta * 18));
          smoothCamTarget.lerp(desiredCamTarget, 1 - Math.exp(-delta * 20));
          camPosVel.set(0, 0, 0);
          camTargetVel.set(0, 0, 0);
        } else {
          const omegaPos = isRidingNow
            ? 14.5
            : THREE.MathUtils.lerp(9.2, 13.0, THREE.MathUtils.smoothstep(smoothSpeed, 0.5, 4.75));
          const omegaTgt = isRidingNow ? 17.5 : 14.2;
          stepCriticallyDampedVec3(smoothCamPos, camPosVel, desiredCamPos, omegaPos, delta);
          stepCriticallyDampedVec3(smoothCamTarget, camTargetVel, desiredCamTarget, omegaTgt, delta);
        }

        camera.position.copy(smoothCamPos);
        camera.lookAt(smoothCamTarget);

        const targetFov = isRidingNow
          ? THREE.MathUtils.lerp(52, 62, bikeSpeedMix)
          : 49 + (reduceMotion ? 0 : THREE.MathUtils.smoothstep(smoothSpeed, 1.85, 4.75) * 7.5);
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-delta * 8));
          camera.updateProjectionMatrix();
        }
      } else if (camera && !isThird) {
        if (isRidingNow) {
          // Shift 1st-person eye height +0.12 m when seated on bicycle saddle
          camera.position.y += 0.12;
        } else {
          // Head-stabilized 1st-person heel-strike dip (~2.2 cm walk / 4.0 cm run) & lateral sway synced to stridePhase
          const targetFpBob =
            !reduceMotion && physicsStep.grounded ? THREE.MathUtils.smoothstep(smoothSpeed, 0.12, 1.25) : 0;
          fpBobAmount += (targetFpBob - fpBobAmount) * (1 - Math.exp(-delta * 9.5));
          if (!reduceMotion) {
            const heelDip = -(0.5 + 0.5 * Math.cos(stridePhase * 2.0)) * THREE.MathUtils.lerp(0.022, 0.040, wRun) * fpBobAmount;
            const latSway = Math.sin(stridePhase) * THREE.MathUtils.lerp(0.010, 0.018, wRun) * fpBobAmount;
            const landDip = -Math.max(0, landingSpring) * 0.075;
            const yaw = physicsState.viewYaw;
            camera.position.x += Math.cos(yaw) * latSway;
            camera.position.y += heelDip + landDip;
            camera.position.z += -Math.sin(yaw) * latSway;
          }
        }
      }

      updateFlashlightVisuals(delta, weatherState, camera, isThird, true);
    } else {
      actions.get('Idle')?.setEffectiveWeight(1);
      actions.get('Walk')?.setEffectiveWeight(0);
      actions.get('Run')?.setEffectiveWeight(0);
      actions.get('Jump')?.setEffectiveWeight(0);
      actions.get('CheckWatch')?.setEffectiveWeight(0);
      actions.get('LookAround')?.setEffectiveWeight(0);
      resetPelvisOffsetBeforeMixer();
      if (mixer) mixer.update(delta);
      camInitialized = false;
      camPosVel.set(0, 0, 0);
      camTargetVel.set(0, 0, 0);
      updateFlashlightVisuals(delta, weatherState, camera, cameraMode === 'third', false);
    }
  }

  return {
    root,
    loadModel,
    isLoaded: () => loaded,
    getCameraMode: () => cameraMode,
    setCameraMode,
    isFlashlightOn: () => flashlightOn,
    setFlashlight,
    toggleFlashlight,
    setRidingBike,
    isRidingBike: () => ridingBike,
    setQualityTier,
    triggerGesture,
    getActiveGesture: () => activeGestureName,
    setPoseAt,
    setVisible,
    resetCameraSmooth: () => {
      camInitialized = false;
      beamInitialized = false;
      camPosVel.set(0, 0, 0);
      camTargetVel.set(0, 0, 0);
    },
    update,
  };
}
