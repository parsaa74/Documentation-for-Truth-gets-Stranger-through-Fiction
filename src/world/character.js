import * as THREE from 'three/webgpu';
import { BIKE_GEOMETRY } from './cyclingBiomechanics.js';
import {
  Fn,
  uv,
  uniform,
  texture,
  normalMap,
  positionLocal,
  positionGeometry,
  positionWorld,
  normalWorld,
  cameraPosition,
  normalize,
  dot,
  abs,
  pow,
  mix,
  clamp,
  smoothstep,
  sin,
  cos,
  vec2,
  vec3,
  float,
  time,
} from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  TOWER_STAIR_SPEC,
  TOWER_STORY_FLOORS,
  worldToTowerLocal,
} from '../config/site.js';
import { getPbrTextureSet, upgradeCharacterPbrMaterial } from '../engine/pbrTextures.js';

const FOOT_OFFSET = 0.90; // Matches worldPhysics CAPSULE_HALF_HEIGHT + CAPSULE_RADIUS
const NATURAL_WALK_SPEED = 1.523; // m/s exact measured stance velocity of optical-mocap Walk clip
const NATURAL_RUN_SPEED = 3.430;  // m/s exact measured stance velocity of optical-mocap Run clip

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
  const { deferModel = false, cameraRig = null } = options || {};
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
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.025;
  root.add(contactShadow);

  // Dual boot-tracked contact AO shadows (ground each boot crisply on grass, asphalt & stairs!)
  const bootShadowGeo = new THREE.PlaneGeometry(0.28, 0.42);
  bootShadowGeo.rotateX(-Math.PI / 2);
  const makeBootShadow = () => {
    const mat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    const m = new THREE.Mesh(bootShadowGeo, mat);
    m.visible = false;
    scene.add(m);
    return m;
  };
  const leftBootShadow = makeBootShadow();
  const rightBootShadow = makeBootShadow();

  // Soft feathered radial puff texture for subtle translucent footstep dust/dew wisps (zero geometric pebbles!)
  const puffCanvas = document.createElement('canvas');
  puffCanvas.width = puffCanvas.height = 64;
  const pctx = puffCanvas.getContext('2d');
  const pgrad = pctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  pgrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
  pgrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.28)');
  pgrad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  pctx.fillStyle = pgrad;
  pctx.fillRect(0, 0, 64, 64);
  const puffTex = new THREE.CanvasTexture(puffCanvas);

  // Lightweight zero-GC ring-pooled surface-aware footstep dust/dew/snow wisps
  const STEP_PARTICLE_MAX = 36;
  const stepParticleGeo = new THREE.PlaneGeometry(0.16, 0.16);
  const stepParticleMat = new THREE.MeshBasicMaterial({
    map: puffTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const stepParticlesInst = new THREE.InstancedMesh(stepParticleGeo, stepParticleMat, STEP_PARTICLE_MAX);
  stepParticlesInst.count = 0;
  stepParticlesInst.frustumCulled = false;
  stepParticlesInst.visible = false;
  const tmpStepColor = new THREE.Color(0xffffff);
  const tmpStepRollAxis = new THREE.Vector3(0, 0, 1);
  const tmpStepRollQ = new THREE.Quaternion();
  for (let i = 0; i < STEP_PARTICLE_MAX; i++) {
    stepParticlesInst.setColorAt(i, tmpStepColor);
  }
  if (stepParticlesInst.instanceColor) stepParticlesInst.instanceColor.needsUpdate = true;
  scene.add(stepParticlesInst);
  const stepParticles = Array.from({ length: STEP_PARTICLE_MAX }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 0.5,
    scale: 1,
    roll: 0,
    spin: 0,
    drag: 3.8,
    gravity: -0.18,
    r: 1,
    g: 1,
    b: 1,
  }));
  let stepParticleCursor = 0;
  const stepParticleDummy = new THREE.Object3D();

  // Live weather & physics-driven motion uniforms for fabric wetness & Werder scarf trailing dynamics!
  const uCharWetness = uniform(0.2);
  const uScarfWind = uniform(new THREE.Vector2(0.45, 0.0));
  const uScarfSpeed = uniform(0.0);
  const uScarfStride = uniform(0.0);
  const uScarfSwing = uniform(0.0);
  const jacketMaterials = [];
  const bootMaterials = [];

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
  let ridingBikeKinematics = null;
  let ridingBus = false;
  let ridingBusPose = null;
  let pedalPhase = 0;
  const tmpBikeUp = new THREE.Vector3(0, 1, 0);
  const tmpBikeFwd = new THREE.Vector3(0, 0, 1);
  const tmpBikeRight = new THREE.Vector3(-1, 0, 0);
  const tmpBikeNormalMat = new THREE.Matrix3();

  // Smoothed locomotion kinematics for genuine weight, inertia & banking
  let smoothSpeed = 0;
  let prevSpeed = 0;
  let smoothAccel = 0;
  let smoothTurnVel = 0;
  let smoothSlopePitch = 0;
  let smoothLookYaw = 0;
  let smoothLookPitch = 0;
  let lookYawVel = 0;
  let lookPitchVel = 0;
  let standingPivotActive = false;
  let standingPivotWeight = 0;
  let lastCamAimYaw = 0;
  let camIdleTimer = 0;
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
  let nextIdleGestureDelay = 16.5;
  let activeGestureName = null;
  let activeGestureWeight = 0;
  let activeGestureElapsed = 0;
  let activeGestureDuration = 2.8;
  let activeGestureCancelling = false;
  let lastGestureName = 'LookAround';

  // Camera impulse & ergonomic hand-aim spring state
  let lastGroundedFootY = 0;
  let hasGroundedFootY = false;
  let wasVaulting = false;
  let wasHardBrakingBike = false;
  const smoothBeamDir = new THREE.Vector3(0, 0, -1);
  const smoothBeamOrigin = new THREE.Vector3();
  let beamInitialized = false;
  const appliedPelvisLocalDelta = new THREE.Vector3();

  // Analytical Exact 3D Two-Bone Leg IK & stair-tread boot-contact state
  let legThighLen = 0.443;
  let legCalfLen = 0.437;
  let restAnkleHeight = 0.073;
  let smoothVisualFootY = 0;
  let hasVisualFootY = false;
  let smoothIkPelvisDrop = 0;
  let smoothStairClimb = 0;
  let smoothScarfSwing = 0;
  let smoothFootGroundL = 0;
  let smoothFootGroundR = 0;
  let hasFootGroundInit = false;
  let prevLeftStance = true;
  let prevRightStance = true;
  const restFootUpLocalL = new THREE.Vector3(0, 1, 0);
  const restFootUpLocalR = new THREE.Vector3(0, 1, 0);
  let hasRestFootUp = false;
  const tmpHipPos = new THREE.Vector3();
  const tmpKneePos = new THREE.Vector3();
  const tmpAnklePos = new THREE.Vector3();
  const tmpBallPos = new THREE.Vector3();
  const tmpAnklePosL = new THREE.Vector3();
  const tmpAnklePosR = new THREE.Vector3();
  const tmpMidPosL = new THREE.Vector3();
  const tmpMidPosR = new THREE.Vector3();
  const tmpTargetAnkleL = new THREE.Vector3();
  const tmpTargetAnkleR = new THREE.Vector3();
  const tmpSoleUpL = new THREE.Vector3(0, 1, 0);
  const tmpSoleUpR = new THREE.Vector3(0, 1, 0);
  const tmpIkHT = new THREE.Vector3();
  const tmpIkU = new THREE.Vector3();
  const tmpIkPole = new THREE.Vector3();
  const tmpIkV = new THREE.Vector3();
  const tmpIkKneeNew = new THREE.Vector3();
  const tmpIkDirOld = new THREE.Vector3();
  const tmpIkDirNew = new THREE.Vector3();
  const tmpIkFootUp = new THREE.Vector3();
  const tmpIkCurPole = new THREE.Vector3();
  const tmpIkTarget = new THREE.Vector3();
  const tmpIkSlerpQ = new THREE.Quaternion();
  const tmpArmTargetL = new THREE.Vector3();
  const tmpArmTargetR = new THREE.Vector3();
  const tmpArmPoleL = new THREE.Vector3();
  const tmpArmPoleR = new THREE.Vector3();
  const tmpVaultRailPos = new THREE.Vector3();
  const tmpVaultRailRight = new THREE.Vector3(1, 0, 0);
  const tmpLegRightRolled = new THREE.Vector3();
  const tmpLegKneeRolled = new THREE.Vector3();
  const tmpLegVec1 = new THREE.Vector3();
  const tmpLegVec2 = new THREE.Vector3();
  const tmpTowerLoc = new THREE.Vector3();
  const tmpBootSupL = { y: 0, isFlatStep: false, onFlight: false, stepRise: 0 };
  const tmpBootSupR = { y: 0, isFlatStep: false, onFlight: false, stepRise: 0 };
  const tmpBootSupAhead = { y: 0, isFlatStep: false, onFlight: false, stepRise: 0 };
  const tmpBootSupBehind = { y: 0, isFlatStep: false, onFlight: false, stepRise: 0 };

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

            const isArray = Array.isArray(obj.material);
            const mats = isArray ? obj.material : [obj.material];
            const fabricTex = getPbrTextureSet('fabric_woven', 1, 1, maxAniso);
            const upgradedMats = mats.map((m) => {
              if (!m) return m;
              if (m.map) m.map.anisotropy = maxAniso;
              if (m.normalMap) m.normalMap.anisotropy = maxAniso;

              const n = (m.name || '').toLowerCase();
              if (n.includes('short') || n.includes('hair')) {
                m.side = THREE.DoubleSide;
                m.transparent = false;
                m.alphaTest = 0.36;
                m.roughness = 0.68;
                m.metalness = 0.0;
                m.envMapIntensity = 0.44;
                m.depthWrite = true;
              } else if (n.includes('eyebrow') || n.includes('eyelash')) {
                m.side = THREE.DoubleSide;
                m.transparent = true;
                m.alphaTest = 0.14;
                m.depthWrite = false;
                m.roughness = 0.78;
                m.envMapIntensity = 0.36;
              } else if (n.includes('high-poly') || n.includes('eye')) {
                m.transparent = true;
                m.alphaTest = 0.05;
                m.roughness = 0.06;
                m.metalness = 0.02;
                m.envMapIntensity = 0.92;
              } else if (n.includes('body')) {
                // Fine velvety matte human skin with subtle pore normal + warm dermal micro-variation
                return upgradeCharacterPbrMaterial(m, 'skin_micro', {
                  detailScale: 11.0,
                  albedoMix: 0.24,
                  albedoBoost: 1.02,
                  normalStrength: 0.28,
                  baseNormalScale: 0.42,
                  roughness: 0.74,
                  envMapIntensity: 0.28,
                  maxAniso,
                });
              } else if (n.includes('shoe')) {
                const bootMat = upgradeCharacterPbrMaterial(m, 'leather_worn', {
                  detailScale: 6.0,
                  albedoMix: 0.58,
                  albedoBoost: 1.24,
                  normalStrength: 0.85,
                  roughness: 0.54,
                  metalness: 0.04,
                  envMapIntensity: 0.58,
                  maxAniso,
                });
                bootMaterials.push(bootMat);
                return bootMat;
              } else if (n.includes('casualsuit') || n.includes('suit')) {
                // Matte woven selvedge denim & olive field jacket with calibrated twill weave normal + roughness!
                const clothMat = new THREE.MeshPhysicalNodeMaterial({
                  name: m.name || 'casualsuit',
                  map: m.map || null,
                  roughness: 0.88,
                  metalness: 0.0,
                  sheen: 0.20,
                  sheenRoughness: 0.88,
                  sheenColor: new THREE.Color(0x7c867e),
                  envMapIntensity: 0.44,
                });
                const weaveUv = uv().mul(11.0);
                if (m.map) {
                  clothMat.colorNode = Fn(() => {
                    const base = texture(m.map, uv()).rgb;
                    const grain = texture(fabricTex.map, weaveUv).rgb;
                    // Lift dark olive/indigo base slightly so woven twill & jacket folds read crisply in daylight!
                    const textured = base.mul(1.34).mul(mix(vec3(1.0), grain.mul(1.24), 0.60));
                    const wetDark = mix(float(1.0), float(0.74), smoothstep(0.28, 0.90, uCharWetness).mul(0.75));
                    const vDir = normalize(cameraPosition.sub(positionWorld));
                    const rim = pow(clamp(float(1.0).sub(abs(dot(normalize(normalWorld), vDir))), 0.0, 1.0), 3.8);
                    const skyRim = vec3(0.58, 0.64, 0.68).mul(rim).mul(0.015);
                    return textured.max(vec3(0.022)).mul(wetDark).add(skyRim);
                  })();
                }
                clothMat.normalNode = Fn(() => {
                  const detN = texture(fabricTex.normalMap, weaveUv).rgb.mul(2.0).sub(1.0);
                  if (m.normalMap) {
                    const baseN = texture(m.normalMap, uv()).rgb.mul(2.0).sub(1.0);
                    const comb = normalize(
                      vec3(baseN.x.mul(1.25).add(detN.x.mul(0.56)), baseN.y.mul(1.25).add(detN.y.mul(0.56)), baseN.z.max(0.15))
                    ).mul(0.5).add(0.5);
                    return normalMap(comb, vec2(1.0, 1.0));
                  }
                  return normalMap(texture(fabricTex.normalMap, weaveUv).rgb, vec2(0.58, 0.58));
                })();
                clothMat.roughnessNode = Fn(() => {
                  const rRaw = texture(fabricTex.roughnessMap, weaveUv).r;
                  const rNorm = clamp(rRaw.sub(0.82).mul(6.25), 0.0, 1.0);
                  const dryR = mix(float(0.76), float(0.95), rNorm);
                  return mix(dryR, float(0.58), smoothstep(0.28, 0.90, uCharWetness).mul(0.68));
                })();
                jacketMaterials.push(clothMat);
                return clothMat;
              } else if (n.includes('beanie')) {
                return upgradeCharacterPbrMaterial(m, 'knit_wool', {
                  detailScale: 5.5,
                  albedoMix: 0.60,
                  albedoBoost: 1.24,
                  normalStrength: 0.92,
                  baseNormalScale: 1.1,
                  roughness: 0.92,
                  sheen: 0.24,
                  sheenColor: 0x9aa49e,
                  envMapIntensity: 0.42,
                  maxAniso,
                });
              } else if (n.includes('scarf')) {
                // Physics-coupled SV Werder Bremen chunky knitted wool scarf!
                const scarfMat = upgradeCharacterPbrMaterial(m, 'knit_wool', {
                  detailScale: 6.5,
                  albedoMix: 0.56,
                  albedoBoost: 1.22,
                  normalStrength: 0.88,
                  baseNormalScale: 1.05,
                  roughness: 0.92,
                  sheen: 0.24,
                  sheenColor: 0xb0c2b6,
                  envMapIntensity: 0.42,
                  maxAniso,
                });
                scarfMat.positionNode = Fn(() => {
                  const pos = positionLocal.toVar();
                  // Bind-pose height mask: 0 around neck collar (y >= 1.43), smoothly ramps to 1 at fringed tip (y = 1.08)
                  const hang = smoothstep(1.43, 1.08, positionGeometry.y);
                  const hangSq = hang.mul(hang);
                  const isBackTail = smoothstep(0.02, -0.08, positionGeometry.z);
                  const speedNorm = clamp(uScarfSpeed.div(4.6), 0.0, 1.0);
                  const walkNorm = clamp(uScarfSpeed.div(1.6), 0.0, 1.0);
                  const flutterFreq = float(4.6).add(uScarfSpeed.mul(1.75));
                  const waveA = sin(time.mul(flutterFreq).sub(positionGeometry.y.mul(15.0)));
                  const waveB = cos(time.mul(flutterFreq.mul(1.38)).add(positionGeometry.x.mul(16.0)));
                  // Stride-locked sway & vertical bounce (clearly readable from behind while walking!)
                  const strideSway = sin(uScarfStride).mul(0.026).mul(walkNorm);
                  const strideBounce = cos(uScarfStride.mul(2.0)).mul(0.018).mul(walkNorm);
                  const dragBack = walkNorm.mul(0.032).add(speedNorm.mul(0.082));
                  const windAmt = clamp(uScarfWind.x, 0.15, 1.6);
                  const swayX = waveA.mul(float(0.014).add(windAmt.mul(0.026)))
                    .add(waveB.mul(0.008))
                    .add(strideSway)
                    .add(uScarfSwing.mul(0.075));
                  const liftZ = dragBack.mul(isBackTail.mul(1.35).add(0.42))
                    .add(waveB.mul(0.014).mul(windAmt));
                  pos.x.addAssign(swayX.mul(hangSq));
                  pos.y.addAssign(strideBounce.mul(hang).add(dragBack.mul(0.36).mul(hangSq)));
                  pos.z.subAssign(liftZ.mul(hangSq));
                  return pos;
                })();
                return scarfMat;
              }
              m.needsUpdate = true;
              return m;
            });
            obj.material = isArray ? upgradedMats : upgradedMats[0];
          });

          root.add(model);
          // Calibrate exact anatomical leg bone lengths & ankle sole clearance directly from loaded rest skeleton
          root.updateMatrixWorld(true);
          if (bones.thigh_l && bones.calf_l && bones.foot_l) {
            bones.thigh_l.getWorldPosition(tmpHipPos);
            bones.calf_l.getWorldPosition(tmpKneePos);
            bones.foot_l.getWorldPosition(tmpAnklePos);
            legThighLen = Math.max(0.30, tmpHipPos.distanceTo(tmpKneePos));
            legCalfLen = Math.max(0.30, tmpKneePos.distanceTo(tmpAnklePos));
            restAnkleHeight = THREE.MathUtils.clamp(tmpAnklePos.y - root.position.y, 0.06, 0.16);
          }
          // Capture exact bind-pose world-up sole normals in foot_l / foot_r local space (for dead-flat stair treads!)
          if (bones.foot_l && bones.foot_r) {
            bones.foot_l.getWorldQuaternion(tmpBoneWorldQ);
            restFootUpLocalL.copy(tmpWorldUp).applyQuaternion(tmpBoneWorldQ.clone().invert()).normalize();
            bones.foot_r.getWorldQuaternion(tmpBoneWorldQ);
            restFootUpLocalR.copy(tmpWorldUp).applyQuaternion(tmpBoneWorldQ.clone().invert()).normalize();
            hasRestFootUp = true;
          }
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
    // Unhurried, realistic human gesture tempo (0.84x removes snappy mocap stiffness)
    act.setEffectiveTimeScale(0.84);
    act.play();
    activeGestureName = chosen;
    activeGestureElapsed = 0;
    activeGestureDuration = (act.getClip().duration || 2.8) / 0.84;
    activeGestureCancelling = false;
    lastGestureName = chosen;
    idleTimer = 0;
    return chosen;
  }

  const sampleGroundH = (wx, wz) =>
    terrainSystem.sampleVisualGroundHeight
      ? terrainSystem.sampleVisualGroundHeight(wx, wz)
      : terrainSystem.sampleTerrainHeight(wx, wz);

  function setPoseAt(worldX, worldZ, yaw = 0, terrainYOverride = null) {
    const y = terrainYOverride ?? sampleGroundH(worldX, worldZ);
    root.position.set(worldX, y, worldZ);
    smoothVisualFootY = y;
    hasVisualFootY = true;
    hasFootGroundInit = false;
    facingYaw = yaw;
    standingPivotActive = false;
    standingPivotWeight = 0;
    lookYawVel = 0;
    lookPitchVel = 0;
    lastCamAimYaw = yaw;
    camIdleTimer = 0;
    root.rotation.set(0, facingYaw, 0);
  }

  function setCameraMode(mode) {
    cameraMode = mode === 'first' ? 'first' : 'third';
    cameraRig?.reset(cameraMode === 'third' ? 38.5 : 60.0);
  }

  function setVisible(v) {
    const show = Boolean(v);
    root.visible = show;
    if (!show) {
      leftBootShadow.visible = false;
      rightBootShadow.visible = false;
    }
  }

  /**
   * Sample exact walkable ground or step-quantized horizontal steel stair tread / balcony height beneath a boot XZ.
   * Matches the exact rendered steel tread plates in architecture.js to the millimeter!
   */
  function sampleBootSupport(wx, wz, refFootY, inStructure, out = tmpBootSupAhead) {
    if (!inStructure) {
      out.y = sampleGroundH(wx, wz);
      out.isFlatStep = false;
      out.onFlight = false;
      out.stepRise = 0;
      return out;
    }
    tmpTowerLoc.set(wx, refFootY, wz);
    worldToTowerLocal(tmpTowerLoc, tmpTowerLoc);
    const lx = tmpTowerLoc.x;
    const lz = tmpTowerLoc.z;

    let bestY = refFootY;
    let bestErr = 0.92;
    let bestFlat = true;
    let bestFlight = false;
    let bestRise = 0;

    // 1. Check all 7 engineered straight steel flights (exact horizontal tread tops!)
    for (let i = 0; i < TOWER_STAIR_SPEC.flights.length; i++) {
      const fl = TOWER_STAIR_SPEC.flights[i];
      const halfW = fl.width * 0.5 + 0.18;
      let tRaw = -99;
      if (fl.axis === 'z') {
        if (Math.abs(lx - fl.centerX) <= halfW) {
          tRaw = (lz - fl.z0) / (fl.z1 - fl.z0);
        }
      } else {
        if (Math.abs(lz - fl.centerZ) <= halfW) {
          tRaw = (lx - fl.x0) / (fl.x1 - fl.x0);
        }
      }
      if (tRaw >= -0.04 && tRaw <= 1.03) {
        const tClamped = THREE.MathUtils.clamp(tRaw, 0, 1);
        const rampY = THREE.MathUtils.lerp(fl.y0, fl.y1, tClamped);
        const err = Math.abs(rampY - refFootY);
        if (err < bestErr) {
          const stepRise = (fl.y1 - fl.y0) / fl.steps;
          // Match architecture.js exact rendered steel tread plate depth & front nosing offset:
          // treadDepth = min(0.30, (runAbs / steps) * 1.18), centered at (i + 0.5) / steps.
          // Lower flights overlap by 0.09 steps; upper 9-step flights clamp at 0.30 m (-0.0179 offset).
          const runAbs = fl.axis === 'z' ? Math.abs(fl.z1 - fl.z0) : Math.abs(fl.x1 - fl.x0);
          const treadDepth = Math.min(0.30, (runAbs / fl.steps) * 1.18);
          const leadShift = (0.5 * treadDepth * fl.steps) / Math.max(0.01, runAbs) - 0.5;
          const uShifted = tRaw * fl.steps + leadShift;
          let candY;
          if (uShifted < 0) {
            candY = fl.y0;
          } else if (uShifted >= fl.steps) {
            candY = fl.y1;
          } else {
            const idx = Math.floor(uShifted);
            const frac = uShifted - idx;
            const yCurr = fl.y0 + ((idx + 1) / fl.steps) * (fl.y1 - fl.y0);
            const yPrev = idx === 0 ? fl.y0 : fl.y0 + (idx / fl.steps) * (fl.y1 - fl.y0);
            // 88% dead-flat horizontal steel plate + 12% smooth bevel right across front nosing
            candY = frac < 0.12 ? THREE.MathUtils.lerp(yPrev, yCurr, THREE.MathUtils.smoothstep(frac, 0, 0.12)) : yCurr;
          }
          bestErr = err;
          bestY = candY;
          bestFlat = true;
          bestFlight = true;
          bestRise = stepRise;
        }
      }
    }

    // 2. Flush steel balconies & turnaround mid-landings
    for (let i = 0; i < TOWER_STAIR_SPEC.landings.length; i++) {
      const ld = TOWER_STAIR_SPEC.landings[i];
      if (lx >= ld.x0 - 0.10 && lx <= ld.x1 + 0.10 && lz >= ld.z0 - 0.10 && lz <= ld.z1 + 0.10) {
        const err = Math.abs(ld.y - refFootY);
        const penalty = bestFlight ? 0.16 : 0;
        if (err + penalty < bestErr) {
          bestErr = err;
          bestY = ld.y;
          bestFlat = true;
          bestFlight = false;
          bestRise = 0;
        }
      }
    }

    // 3. Interior concrete floor slabs
    if (Math.abs(lx) < 3.08 && lz > -2.20 && lz < 2.24) {
      for (let i = 0; i < TOWER_STORY_FLOORS.length; i++) {
        const fy = TOWER_STORY_FLOORS[i];
        const err = Math.abs(fy - refFootY);
        if (err < bestErr) {
          bestErr = err;
          bestY = fy;
          bestFlat = true;
          bestFlight = false;
          bestRise = 0;
        }
      }
    }

    // 4. Concrete foundation plinth
    const pl = TOWER_STAIR_SPEC.plinth;
    if (lx >= pl.x0 - 0.08 && lx <= pl.x1 + 0.08 && lz >= pl.z0 - 0.08 && lz <= pl.z1 + 0.08) {
      const err = Math.abs(pl.topY - refFootY);
      const penalty = bestFlight ? 0.22 : 0;
      if (err + penalty < bestErr) {
        bestErr = err;
        bestY = pl.topY;
        bestFlat = true;
        bestFlight = false;
        bestRise = 0;
      }
    }

    out.y = bestY;
    out.isFlatStep = bestFlat;
    out.onFlight = bestFlight;
    out.stepRise = bestRise;
    return out;
  }

  /** Sample terrain/pavement surface normal at world XZ for slope-conforming outdoor boots. */
  function sampleTerrainNormal(wx, wz, out) {
    const hPosX = sampleGroundH(wx + 0.30, wz);
    const hNegX = sampleGroundH(wx - 0.30, wz);
    const hPosZ = sampleGroundH(wx, wz + 0.30);
    const hNegZ = sampleGroundH(wx, wz - 0.30);
    return out.set((hNegX - hPosX) / 0.60, 1.0, (hNegZ - hPosZ) / 0.60).normalize();
  }

  /** Spawn subtle surface-aware footstep dust/dew/snow wisps in a zero-GC ring pool. */
  function spawnStepPuff(pos, surfaceType, speedRatio, wetness, sideSign = 0) {
    if (surfaceType === 'concrete_interior' || surfaceType === 'metal_stair') return;
    if (surfaceType === 'asphalt' && wetness < 0.45) return;
    const isSnow = surfaceType === 'snow';
    const isWet = !isSnow && (wetness > 0.42 || surfaceType === 'wet_turf');
    const isSand = !isSnow && (surfaceType === 'sand' || surfaceType === 'gravel');
    if (!isSnow && !isSand && !isWet && speedRatio < 0.52) return;

    const colHex = isSnow ? 0xedf4fc : isWet ? 0xd0dfe6 : isSand ? 0xc2b59b : 0x8ea07a;
    const fx = Math.sin(facingYaw);
    const fz = Math.cos(facingYaw);
    const rx = -fz;
    const rz = fx;
    const kickBase = (0.28 + speedRatio * 0.72) * (isWet ? 1.15 : isSnow ? 0.92 : 1.0);
    const count = (isSnow || isSand) && speedRatio > 0.62 ? 4 : isSnow || isSand ? 3 : 2;
    const drag = isSnow ? 4.4 : isWet ? 2.6 : isSand ? 3.6 : 4.0;
    const gravity = isSnow ? -0.18 : isWet ? -0.95 : isSand ? -0.22 : -0.12;
    const baseScale = isSnow ? 1.32 : isSand ? 1.18 : isWet ? 0.88 : 0.92;

    for (let i = 0; i < count; i++) {
      const p = stepParticles[stepParticleCursor];
      stepParticleCursor = (stepParticleCursor + 1) % STEP_PARTICLE_MAX;
      // Heel-strike plume kicks aft opposite travel heading + slight outward fan per boot side
      const spreadAngle = (Math.random() - 0.5) * 1.45;
      const ca = Math.cos(spreadAngle);
      const sa = Math.sin(spreadAngle);
      const dirX = -fx * ca + rx * sa;
      const dirZ = -fz * ca + rz * sa;
      const spd = kickBase * (0.55 + Math.random() * 0.65);
      const sideBias = sideSign * (0.08 + Math.random() * 0.14);
      const maxLife = isSnow
        ? 0.48 + Math.random() * 0.24
        : isSand
          ? 0.44 + Math.random() * 0.22
          : isWet
            ? 0.30 + Math.random() * 0.14
            : 0.34 + Math.random() * 0.18;

      tmpStepColor.setHex(colHex).multiplyScalar(0.92 + Math.random() * 0.16);
      p.active = true;
      p.x = pos.x + rx * sideSign * 0.04 + (Math.random() - 0.5) * 0.06;
      p.y = pos.y + 0.035 + Math.random() * 0.025;
      p.z = pos.z + rz * sideSign * 0.04 + (Math.random() - 0.5) * 0.06;
      p.vx = dirX * spd + rx * sideBias;
      p.vy = (isWet ? 0.38 : 0.20) + Math.random() * 0.28 * (0.5 + speedRatio * 0.65);
      p.vz = dirZ * spd + rz * sideBias;
      p.life = maxLife;
      p.maxLife = maxLife;
      p.scale = baseScale * (0.85 + Math.random() * 0.32);
      p.roll = Math.random() * Math.PI * 2;
      p.spin = (Math.random() - 0.5) * (isSnow ? 1.8 : 2.6);
      p.drag = drag;
      p.gravity = gravity;
      p.r = tmpStepColor.r;
      p.g = tmpStepColor.g;
      p.b = tmpStepColor.b;
    }
  }

  function updateStepParticles(delta, camera = null) {
    let alive = 0;
    const windDriftX = THREE.MathUtils.clamp(uScarfWind.value.x, 0.0, 2.0) * 0.24;
    for (let i = 0; i < STEP_PARTICLE_MAX; i++) {
      const p = stepParticles[i];
      if (!p.active) continue;
      p.life -= delta;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      const dragMul = Math.exp(-delta * p.drag);
      p.vx = (p.vx - windDriftX) * dragMul + windDriftX;
      p.vz *= dragMul;
      p.vy += p.gravity * delta;
      p.vy *= Math.exp(-delta * 1.4);
      p.x += p.vx * delta;
      p.y += p.vy * delta;
      p.z += p.vz * delta;
      p.roll += p.spin * delta;

      const age = THREE.MathUtils.clamp(1.0 - p.life / p.maxLife, 0, 1);
      const bloom = THREE.MathUtils.smoothstep(age, 0.0, 0.16);
      const fadeOut = 1.0 - THREE.MathUtils.smoothstep(age, 0.30, 1.0);
      const puffScale = p.scale * (0.38 + age * 1.55) * (0.45 + bloom * 0.55) * fadeOut;

      stepParticleDummy.position.set(p.x, p.y, p.z);
      if (camera) {
        stepParticleDummy.quaternion.copy(camera.quaternion);
      } else {
        stepParticleDummy.rotation.set(0, facingYaw, 0);
      }
      tmpStepRollQ.setFromAxisAngle(tmpStepRollAxis, p.roll);
      stepParticleDummy.quaternion.multiply(tmpStepRollQ);
      stepParticleDummy.scale.setScalar(Math.max(0.001, puffScale));
      stepParticleDummy.updateMatrix();
      stepParticlesInst.setMatrixAt(alive, stepParticleDummy.matrix);
      tmpStepColor.setRGB(p.r, p.g, p.b);
      stepParticlesInst.setColorAt(alive, tmpStepColor);
      alive++;
    }
    stepParticlesInst.count = alive;
    stepParticlesInst.visible = alive > 0;
    if (alive > 0) {
      stepParticlesInst.instanceMatrix.needsUpdate = true;
      if (stepParticlesInst.instanceColor) stepParticlesInst.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Apply a world-space quaternion delta cleanly onto a live bone in parent-local space.
   */
  function applyWorldBoneQuatDelta(bone, deltaWorldQ) {
    if (!bone || !bone.parent) return;
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.getWorldQuaternion(tmpParentQ);
    bone.getWorldQuaternion(tmpBoneWorldQ);
    tmpTargetWorldQ.copy(deltaWorldQ).multiply(tmpBoneWorldQ);
    bone.quaternion.copy(tmpParentQ).invert().multiply(tmpTargetWorldQ);
    bone.updateMatrixWorld(true);
  }

  /**
   * Exact 3D Analytical Two-Bone Leg IK Solver (Law of Cosines + World-Space Vector Alignment + Flat Sole Lock).
   * Places the ankle bone at the exact target millimeter on every horizontal stair tread & rolling hill,
   * and aligns the boot sole squarely flat (`0°` on steel steps, terrain-normal on grass slopes)!
   */
  function solveExactTwoBoneLegIK(
    thighBone,
    calfBone,
    footBone,
    restFootUpLocal,
    targetAnkleWorldPos,
    poleFwdWorld,
    sideOutSign,
    charRightAxis,
    targetSoleUpWorld,
    ikBlendW,
    soleAlignW
  ) {
    if (!thighBone || !calfBone || !footBone || ikBlendW < 0.01) return;
    thighBone.getWorldPosition(tmpHipPos);
    calfBone.getWorldPosition(tmpKneePos);
    footBone.getWorldPosition(tmpAnklePos);

    const L1 = Math.max(0.22, tmpHipPos.distanceTo(tmpKneePos));
    const L2 = Math.max(0.22, tmpKneePos.distanceTo(tmpAnklePos));

    tmpIkTarget.lerpVectors(tmpAnklePos, targetAnkleWorldPos, THREE.MathUtils.clamp(ikBlendW, 0, 1));
    tmpIkHT.subVectors(tmpIkTarget, tmpHipPos);
    let d = tmpIkHT.length();
    if (d < 1e-4) return;

    const minReach = Math.abs(L1 - L2) + 0.05;
    const maxReach = (L1 + L2) * 0.992;
    if (d > maxReach) {
      tmpIkHT.multiplyScalar(maxReach / d);
      d = maxReach;
    } else if (d < minReach) {
      tmpIkHT.multiplyScalar(minReach / d);
      d = minReach;
    }
    tmpIkTarget.copy(tmpHipPos).add(tmpIkHT);
    tmpIkU.copy(tmpIkHT).multiplyScalar(1 / d);

    // Construct natural anatomical forward knee-pole vector
    tmpIkPole.copy(poleFwdWorld).addScaledVector(charRightAxis, sideOutSign * 0.10).normalize();
    tmpIkCurPole.subVectors(tmpKneePos, tmpHipPos);
    tmpIkCurPole.addScaledVector(tmpIkU, -tmpIkCurPole.dot(tmpIkU));
    if (tmpIkCurPole.lengthSq() > 1e-4 && tmpIkCurPole.dot(poleFwdWorld) > 0.04) {
      tmpIkCurPole.normalize();
      tmpIkPole.lerp(tmpIkCurPole, 0.25).normalize();
    }

    // Orthonormal perpendicular bend axis v in the sagittal plane
    tmpIkV.copy(tmpIkPole).addScaledVector(tmpIkU, -tmpIkPole.dot(tmpIkU));
    if (tmpIkV.lengthSq() < 1e-5) {
      tmpIkV.copy(tmpWorldUp).addScaledVector(tmpIkU, -tmpWorldUp.dot(tmpIkU));
    }
    tmpIkV.normalize();

    // Exact Law of Cosines for 3D knee position K_new
    const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const y = Math.sqrt(Math.max(0, L1 * L1 - x * x));
    tmpIkKneeNew.copy(tmpHipPos).addScaledVector(tmpIkU, x).addScaledVector(tmpIkV, y);

    // 1. Align thigh (Hip -> Knee) exactly onto (Hip -> K_new)
    tmpIkDirOld.subVectors(tmpKneePos, tmpHipPos).normalize();
    tmpIkDirNew.subVectors(tmpIkKneeNew, tmpHipPos).normalize();
    if (tmpIkDirOld.dot(tmpIkDirNew) < 0.99998) {
      tmpDeltaQ.setFromUnitVectors(tmpIkDirOld, tmpIkDirNew);
      applyWorldBoneQuatDelta(thighBone, tmpDeltaQ);
    }

    // 2. Align calf (K_cur -> A_cur) exactly onto (K_cur -> T_clamped)
    calfBone.getWorldPosition(tmpKneePos);
    footBone.getWorldPosition(tmpAnklePos);
    tmpIkDirOld.subVectors(tmpAnklePos, tmpKneePos).normalize();
    tmpIkDirNew.subVectors(tmpIkTarget, tmpKneePos).normalize();
    if (tmpIkDirOld.dot(tmpIkDirNew) < 0.99998) {
      tmpDeltaQ.setFromUnitVectors(tmpIkDirOld, tmpIkDirNew);
      applyWorldBoneQuatDelta(calfBone, tmpDeltaQ);
    }

    // 3. Re-level boot sole cleanly onto exact surface normal (dead-flat horizontal on steel stair treads!)
    if (hasRestFootUp && restFootUpLocal && soleAlignW > 0.01) {
      footBone.getWorldQuaternion(tmpBoneWorldQ);
      tmpIkFootUp.copy(restFootUpLocal).applyQuaternion(tmpBoneWorldQ).normalize();
      if (tmpIkFootUp.dot(targetSoleUpWorld) < 0.99995) {
        tmpDeltaQ.setFromUnitVectors(tmpIkFootUp, targetSoleUpWorld);
        tmpIkSlerpQ.identity().slerp(tmpDeltaQ, THREE.MathUtils.clamp(soleAlignW, 0, 1));
        applyWorldBoneQuatDelta(footBone, tmpIkSlerpQ);
      }
    }
  }

  /**
   * Exact 3D Analytical Two-Bone Arm IK Solver (Law of Cosines + World-Space Vector Alignment).
   * Locks the character's hands firmly onto the exact 3D top surface of a fence rail during a hand-planted vault!
   */
  function solveExactTwoBoneArmIK(
    upperArmBone,
    lowerArmBone,
    handBone,
    targetWristWorldPos,
    elbowPoleWorld,
    ikBlendW
  ) {
    if (!upperArmBone || !lowerArmBone || !handBone || ikBlendW < 0.01) return;
    upperArmBone.getWorldPosition(tmpHipPos); // shoulder S
    lowerArmBone.getWorldPosition(tmpKneePos); // elbow E
    handBone.getWorldPosition(tmpAnklePos); // wrist W

    const L1 = Math.max(0.18, tmpHipPos.distanceTo(tmpKneePos));
    const L2 = Math.max(0.18, tmpKneePos.distanceTo(tmpAnklePos));

    tmpIkTarget.lerpVectors(tmpAnklePos, targetWristWorldPos, THREE.MathUtils.clamp(ikBlendW, 0, 1));
    tmpIkHT.subVectors(tmpIkTarget, tmpHipPos);
    let d = tmpIkHT.length();
    if (d < 1e-4) return;

    const minReach = Math.abs(L1 - L2) + 0.05;
    const maxReach = (L1 + L2) * 0.985;
    if (d > maxReach) {
      tmpIkHT.multiplyScalar(maxReach / d);
      d = maxReach;
    } else if (d < minReach) {
      tmpIkHT.multiplyScalar(minReach / d);
      d = minReach;
    }
    tmpIkTarget.copy(tmpHipPos).add(tmpIkHT);
    tmpIkU.copy(tmpIkHT).multiplyScalar(1 / d);

    // Orthonormal perpendicular bend axis pointing elbow backward & slightly outward
    tmpIkV.copy(elbowPoleWorld).addScaledVector(tmpIkU, -elbowPoleWorld.dot(tmpIkU));
    if (tmpIkV.lengthSq() < 1e-5) {
      tmpIkV.copy(tmpWorldUp).addScaledVector(tmpIkU, -tmpWorldUp.dot(tmpIkU));
    }
    tmpIkV.normalize();

    const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const y = Math.sqrt(Math.max(0, L1 * L1 - x * x));
    tmpIkKneeNew.copy(tmpHipPos).addScaledVector(tmpIkU, x).addScaledVector(tmpIkV, y);

    // 1. Align upper arm (Shoulder -> Elbow) onto (Shoulder -> E_new)
    tmpIkDirOld.subVectors(tmpKneePos, tmpHipPos).normalize();
    tmpIkDirNew.subVectors(tmpIkKneeNew, tmpHipPos).normalize();
    if (tmpIkDirOld.dot(tmpIkDirNew) < 0.99998) {
      tmpDeltaQ.setFromUnitVectors(tmpIkDirOld, tmpIkDirNew);
      applyWorldBoneQuatDelta(upperArmBone, tmpDeltaQ);
    }

    // 2. Align forearm (E_cur -> W_cur) onto (E_cur -> T_clamped)
    lowerArmBone.getWorldPosition(tmpKneePos);
    handBone.getWorldPosition(tmpAnklePos);
    tmpIkDirOld.subVectors(tmpAnklePos, tmpKneePos).normalize();
    tmpIkDirNew.subVectors(tmpIkTarget, tmpKneePos).normalize();
    if (tmpIkDirOld.dot(tmpIkDirNew) < 0.99998) {
      tmpDeltaQ.setFromUnitVectors(tmpIkDirOld, tmpIkDirNew);
      applyWorldBoneQuatDelta(lowerArmBone, tmpDeltaQ);
    }
  }

  function setFlashlight(on) {
    flashlightOn = Boolean(on);
    return flashlightOn;
  }

  function toggleFlashlight() {
    flashlightOn = !flashlightOn;
    return flashlightOn;
  }

  function setRidingBike(active, bikeState = null, bikeKinematics = null) {
    const next = Boolean(active);
    if (next !== ridingBike) {
      ridingBike = next;
      // Subtle physical weight settle on saddle mount/dismount instead of harsh camera snap
      cameraRig?.addWeightImpulse(0.055, -1.35);
      if (ridingBike) {
        if (activeGestureName) {
          actions.get(activeGestureName)?.setEffectiveWeight(0);
          activeGestureName = null;
          activeGestureWeight = 0;
          activeGestureCancelling = false;
        }
        idleTimer = 0;
      } else {
        ridingBikeKinematics = null;
      }
    }
    ridingBikeState = next ? bikeState : null;
    if (next && bikeKinematics) ridingBikeKinematics = bikeKinematics;
    contactShadow.visible = !ridingBike && !ridingBus;
  }

  function setRidingBus(active, busPose = null) {
    const next = Boolean(active);
    if (next !== ridingBus) {
      ridingBus = next;
      if (ridingBus) {
        if (activeGestureName) {
          actions.get(activeGestureName)?.setEffectiveWeight(0);
          activeGestureName = null;
          activeGestureWeight = 0;
          activeGestureCancelling = false;
        }
        idleTimer = 0;
      }
    }
    ridingBusPose = ridingBus ? busPose : null;
    contactShadow.visible = !ridingBike && !ridingBus;
    return ridingBus;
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
    const mistBoost =
      (weatherState?.mistStrength ?? 0) * 0.6 +
      (weatherState?.rainStrength ?? 0) * 0.45 +
      (weatherState?.snowStrength ?? 0) * 0.62;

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
  function update(
    delta,
    physicsStep,
    physicsState,
    camera = null,
    isTitleScreen = false,
    weatherState = null,
    cameraContext = null
  ) {
    // Update live weather-coupled cloth wetness, leather sheen & Werder scarf breeze uniforms
    const wetNow = weatherState?.wetness ?? 0.2;
    uCharWetness.value = wetNow;
    uScarfWind.value.set(weatherState?.windStrength ?? 0.45, 0);
    for (let i = 0; i < bootMaterials.length; i++) {
      bootMaterials[i].roughness = THREE.MathUtils.lerp(0.72, 0.46, wetNow * 0.75);
    }
    updateStepParticles(delta, camera);

    if (isTitleScreen) {
      // Hide human figure completely on opening & exit screens (Running Thunder sleeping-horse tableau!)
      root.visible = false;
      leftBootShadow.visible = false;
      rightBootShadow.visible = false;
      actions.get('Idle')?.setEffectiveWeight(1);
      actions.get('Walk')?.setEffectiveWeight(0);
      actions.get('Run')?.setEffectiveWeight(0);
      actions.get('Jump')?.setEffectiveWeight(0);
      actions.get('CheckWatch')?.setEffectiveWeight(0);
      actions.get('LookAround')?.setEffectiveWeight(0);
      resetPelvisOffsetBeforeMixer();
      if (mixer) mixer.update(delta);
      cameraRig?.reset();
      updateFlashlightVisuals(delta, weatherState, camera, true, false);
      return;
    }

    if (physicsStep) {
      const wp = physicsStep.worldPos;
      const rawFootY = wp.y - FOOT_OFFSET;
      const isRidingBusNow = ridingBus && Boolean(ridingBusPose?.riding);
      const isRidingNow = !isRidingBusNow && (ridingBike || physicsStep.locomotionMode === 'bike');
      const isVaultingNow = !isRidingBusNow && Boolean(physicsStep.vaulting);
      const onTowerSurf = Boolean(physicsStep.onTowerSurface);

      // Anchor root cleanly to exact stair tread-center plane / flush deck height (eliminates +13.5 cm capsule-on-ramp float!)
      const targetVisualFootY =
        !isRidingNow &&
        !isVaultingNow &&
        physicsStep.grounded &&
        onTowerSurf &&
        typeof physicsStep.exactStairY === 'number'
          ? physicsStep.exactStairY
          : rawFootY;
      if (!hasVisualFootY || isVaultingNow || isRidingNow || Math.abs(targetVisualFootY - smoothVisualFootY) > 1.25) {
        smoothVisualFootY = targetVisualFootY;
        hasVisualFootY = true;
      } else {
        smoothVisualFootY += (targetVisualFootY - smoothVisualFootY) * (1 - Math.exp(-delta * 28));
      }
      const footY = isRidingNow ? rawFootY : smoothVisualFootY;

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

      if (isRidingBusNow && ridingBusPose) {
        // Seated Bremen BSAG Line 25 passenger pose (hidden in 1st-person cabin, visible through windows in 3rd-person!)
        contactShadow.visible = false;
        leftBootShadow.visible = false;
        rightBootShadow.visible = false;

        facingYaw = ridingBusPose.busYaw;
        const seatP = ridingBusPose.seatWorldPos;
        root.position.set(seatP.x, seatP.y - 0.56, seatP.z);
        root.rotation.set(ridingBusPose.busPitch || 0, facingYaw, ridingBusPose.busRoll || 0, 'YXZ');

        activeGestureName = null;
        activeGestureWeight = 0;
        activeGestureCancelling = false;
        idleTimer = 0;
        jumpWeight = 0;
        idleAct?.setEffectiveWeight(1);
        idleAct?.setEffectiveTimeScale(0.85);
        walkAct?.setEffectiveWeight(0);
        runAct?.setEffectiveWeight(0);
        jumpAct?.setEffectiveWeight(0);
        watchAct?.setEffectiveWeight(0);
        lookAct?.setEffectiveWeight(0);

        resetPelvisOffsetBeforeMixer();
        if (mixer) mixer.update(delta);

        uScarfSpeed.value = 0;
        uScarfStride.value = 0;
        uScarfSwing.value = 0;

        root.updateMatrixWorld(true);
        const fwdX = Math.sin(facingYaw);
        const fwdZ = Math.cos(facingYaw);
        tmpCharFwd.set(fwdX, 0, fwdZ).normalize();
        tmpCharRight.set(-fwdZ, 0, fwdX).normalize();
        tmpAxis.copy(tmpCharRight).negate();

        if (loaded) {
          const breath = Math.sin(gestureClock * 1.25);
          // Relaxed seated posture on red BSAG seat cushion with boots on low-floor deck
          addWorldBoneRotation(bones.pelvis, tmpAxis, -0.06);
          addWorldBoneRotation(bones.spine_01, tmpAxis, 0.04);
          addWorldBoneRotation(bones.spine_02, tmpAxis, 0.03 - breath * 0.012);
          addWorldBoneRotation(bones.thigh_l, tmpCharRight, 1.42);
          addWorldBoneRotation(bones.calf_l, tmpAxis, 1.44);
          addWorldBoneRotation(bones.foot_l, tmpCharRight, 0.08);
          addWorldBoneRotation(bones.thigh_r, tmpCharRight, 1.42);
          addWorldBoneRotation(bones.calf_r, tmpAxis, 1.44);
          addWorldBoneRotation(bones.foot_r, tmpCharRight, 0.08);

          // Relaxed arms resting on thighs
          addWorldBoneRotation(bones.upperarm_l, tmpCharFwd, -0.14);
          addWorldBoneRotation(bones.upperarm_l, tmpCharRight, 0.42);
          addWorldBoneRotation(bones.lowerarm_l, tmpCharRight, 0.56);
          if (flashlightBlend < 0.85) {
            const rf = 1.0 - flashlightBlend;
            addWorldBoneRotation(bones.upperarm_r, tmpCharFwd, 0.14 * rf);
            addWorldBoneRotation(bones.upperarm_r, tmpCharRight, 0.42 * rf);
            addWorldBoneRotation(bones.lowerarm_r, tmpCharRight, 0.56 * rf);
          }

          // Head tracks passenger window/cabin look
          const camAimYawBus = physicsState.viewYaw + Math.PI;
          const relLookYawBus = THREE.MathUtils.clamp(shortestAngleDiff(facingYaw, camAimYawBus), -1.05, 1.05);
          const relLookPitchBus = THREE.MathUtils.clamp(physicsState.viewPitch, -0.4, 0.35);
          smoothLookYaw += (relLookYawBus - smoothLookYaw) * (1 - Math.exp(-delta * 10));
          smoothLookPitch += (relLookPitchBus - smoothLookPitch) * (1 - Math.exp(-delta * 10));
          addWorldBoneRotation(bones.neck_01, tmpWorldUp, smoothLookYaw * 0.35);
          addWorldBoneRotation(bones.head, tmpWorldUp, smoothLookYaw * 0.55);
          addWorldBoneRotation(bones.neck_01, tmpCharRight, smoothLookPitch * 0.35);
          addWorldBoneRotation(bones.head, tmpCharRight, smoothLookPitch * 0.55);
        }
      } else if (isRidingNow) {
        const bState = ridingBikeState || physicsStep || physicsState;
        const bKin = ridingBikeKinematics;
        const bio = bKin?.bio || null;

        const bHeading = typeof bKin?.yaw === 'number'
          ? bKin.yaw
          : typeof bState?.bikeHeading === 'number'
            ? bState.bikeHeading
            : (physicsStep.bikeHeading ?? physicsState.bikeHeading ?? facingYaw);
        bikeSpeed = typeof bState?.bikeSpeed === 'number'
          ? bState.bikeSpeed
          : (physicsStep.bikeSpeed ?? rawSpeed);
        bikeLean = bio ? bio.totalBikeBank : (typeof bState?.bikeLean === 'number' ? bState.bikeLean : (physicsStep.bikeLean ?? 0));
        bikeSteer = typeof bState?.bikeSteer === 'number'
          ? bState.bikeSteer
          : (physicsStep.bikeSteer ?? 0);

        contactShadow.visible = false;
        facingYaw = bHeading;
        const fwdX = Math.sin(facingYaw);
        const fwdZ = Math.cos(facingYaw);
        const leftX = Math.cos(facingYaw);
        const leftZ = -Math.sin(facingYaw);

        const bikePosX = bKin ? bKin.position.x : wp.x;
        const bikePosY = bKin ? bKin.position.y : footY;
        const bikePosZ = bKin ? bKin.position.z : wp.z;
        const slopePitch = bKin?.slopePitch ?? 0;

        // Pro competitive riding pelvis positioning:
        //  - Seated: sit-bones aligned flush onto saddle top (Y=1.02m, Z=-0.283m -> rootY = bikeY + 0.105m)
        //  - Out-of-saddle sprint (Wiegetritt): lifts +0.165m & shifts +0.115m forward over BB while
        //    the bicycle frame rocks underneath a stabilized core!
        //  - Cornering: tracks corner lean laterally while keeping rider torso slightly more upright than bike!
        const pelvisLiftY = bio ? bio.pelvisLiftY : 0;
        const pelvisShiftZ = bio ? bio.pelvisShiftZ : 0;
        const pelvisShiftX = bio ? bio.pelvisShiftX : 0;
        const cornerLean = bio ? bio.cornerLean : bikeLean;
        const sprintSway = bio ? bio.sprintSway : 0;
        const riderBankPos = cornerLean + sprintSway * 0.22;
        const saddleH = 0.96 + pelvisLiftY;
        const latOffsetLeft = -Math.sin(riderBankPos) * saddleH + pelvisShiftX;
        const bankDropY = -(1 - Math.cos(riderBankPos)) * 0.94;
        const longOffsetFwd = BIKE_GEOMETRY.saddle.z + pelvisShiftZ;
        const slopeOffsetY = -Math.sin(slopePitch) * longOffsetFwd;

        root.position.set(
          bikePosX + fwdX * longOffsetFwd + leftX * latOffsetLeft,
          bikePosY + 0.125 + pelvisLiftY + bankDropY + slopeOffsetY,
          bikePosZ + fwdZ * longOffsetFwd + leftZ * latOffsetLeft
        );
        root.rotation.set(0, facingYaw, 0);

        // Lock Idle clip weight to 1 so our analytical pro-cycling IK builds from a clean rest frame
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

        if (bio) {
          pedalPhase = bio.crankPhase;
        } else {
          pedalPhase += (bikeSpeed * delta) / 0.28;
        }

        // Drive Werder Bremen scarf fluttering & whipping dramatically through corners and rear-wheel drifts!
        const driftAngleBio = bio ? bio.driftAngle : 0;
        const targetScarfSwing = THREE.MathUtils.clamp(-cornerLean * 2.2 - sprintSway * 1.4 - driftAngleBio * 1.9, -1.75, 1.75);
        smoothScarfSwing += (targetScarfSwing - smoothScarfSwing) * (1 - Math.exp(-delta * 9));
        uScarfSpeed.value = Math.abs(bikeSpeed);
        uScarfStride.value = pedalPhase;
        uScarfSwing.value = smoothScarfSwing;

        root.updateMatrixWorld(true);
        tmpCharFwd.set(fwdX, 0, fwdZ).normalize();
        tmpCharRight.set(-fwdZ, 0, fwdX).normalize(); // rider's RIGHT (-X local)
        tmpAxis.copy(tmpCharRight).negate(); // rider's LEFT (+X local): +rot pitches forward!

        // 1. Competitive Pelvis & Flat-Back Spine Posture + Counter-Stabilized Core
        const torsoFwd = bio ? bio.torsoForwardPitch : 0.48;
        const torsoRollCounter = bio ? bio.torsoRollCounter : 0;
        const hipPowerDrop = bio ? bio.hipPowerDrop : 0;
        const shoulderTwist = bio ? bio.shoulderTwistYaw : 0;
        const standMix = bio ? bio.standMix : 0;
        const aeroMix = bio ? bio.aeroMix : 0;
        const brakeMix = bio ? bio.brakeMix : 0;

        // Pelvis follows corner bank + subtle cadence hip drop (reduced during Wiegetritt core stabilization)
        const pelvisBank = cornerLean * 0.68 + sprintSway * 0.24 + hipPowerDrop;
        addWorldBoneRotation(bones.pelvis, tmpCharFwd, pelvisBank);
        addWorldBoneRotation(bones.pelvis, tmpAxis, torsoFwd * 0.30 + slopePitch * 0.25);

        // Flat, athletic thoracic spine hinge + counter-roll so head/shoulders stay steady over rocking bike!
        addWorldBoneRotation(bones.spine_01, tmpAxis, torsoFwd * 0.30);
        addWorldBoneRotation(bones.spine_02, tmpAxis, torsoFwd * 0.26);
        addWorldBoneRotation(bones.spine_03, tmpAxis, torsoFwd * 0.16);

        addWorldBoneRotation(bones.spine_01, tmpCharFwd, torsoRollCounter * 0.38);
        addWorldBoneRotation(bones.spine_02, tmpCharFwd, torsoRollCounter * 0.36);
        addWorldBoneRotation(bones.spine_03, tmpCharFwd, torsoRollCounter * 0.26);

        // Subtle shoulder power-stroke counter-rotation (pronounced during out-of-saddle sprinting)
        if (Math.abs(shoulderTwist) > 0.002) {
          addWorldBoneRotation(bones.spine_02, tmpWorldUp, shoulderTwist * 0.45);
          addWorldBoneRotation(bones.spine_03, tmpWorldUp, shoulderTwist * 0.55);
        }

        // Pro head stabilization: counter-pitch cleanly to sight far down the road + look early into corner exit!
        const camAimYaw = physicsState.viewYaw + Math.PI;
        const relLookYaw = shortestAngleDiff(facingYaw, camAimYaw);
        const frontGate = 1.0 - THREE.MathUtils.smoothstep(Math.abs(relLookYaw), 1.4, 2.3);
        const lookIntoTurn = bio ? bio.lookIntoTurnYaw : -bikeSteer * 0.16;
        const desiredLookYaw = THREE.MathUtils.clamp(relLookYaw * frontGate + lookIntoTurn, -1.0, 1.0);
        const desiredLookPitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.44, 0.42) * frontGate;
        smoothLookYaw += (desiredLookYaw - smoothLookYaw) * (1 - Math.exp(-delta * 10));
        smoothLookPitch += (desiredLookPitch - smoothLookPitch) * (1 - Math.exp(-delta * 10));

        const headCounterPitch = torsoFwd * 0.76 + slopePitch * 0.22;
        addWorldBoneRotation(bones.neck_01, tmpCharRight, headCounterPitch * 0.44 + smoothLookPitch * 0.28);
        addWorldBoneRotation(bones.head, tmpCharRight, headCounterPitch * 0.56 + smoothLookPitch * 0.42);
        addWorldBoneRotation(bones.neck_01, tmpWorldUp, smoothLookYaw * 0.34);
        addWorldBoneRotation(bones.head, tmpWorldUp, smoothLookYaw * 0.54);
        // Keep horizon eyes level when banking sharply in corners
        addWorldBoneRotation(bones.head, tmpCharFwd, -(cornerLean * 0.28 + sprintSway * 0.12));

        // 2. Exact 3D Analytical Two-Bone Arm IK -> Hands Glued to Live Handlebar Grips!
        root.updateMatrixWorld(true);
        if (bKin && bio) {
          tmpBikeNormalMat.setFromMatrix4(bKin.tiltWorldMatrix);
          tmpBikeUp.set(0, 1, 0).applyMatrix3(tmpBikeNormalMat).normalize();
          tmpBikeFwd.set(0, 0, 1).applyMatrix3(tmpBikeNormalMat).normalize();
          tmpBikeRight.set(-1, 0, 0).applyMatrix3(tmpBikeNormalMat).normalize();

          tmpArmTargetL.copy(bio.gripLocalL).applyMatrix4(bKin.tiltWorldMatrix);
          tmpArmTargetR.copy(bio.gripLocalR).applyMatrix4(bKin.tiltWorldMatrix);

          // Athletic shock-absorbing elbow pole: downward + back; tucks narrow in aero breakaway, widens in sprint!
          const elbowOut = THREE.MathUtils.lerp(0.28, 0.12, aeroMix) + standMix * 0.14 + brakeMix * 0.08;
          const elbowDown = THREE.MathUtils.lerp(-0.76, -0.92, aeroMix);
          const elbowBack = THREE.MathUtils.lerp(-0.48, -0.30, standMix);

          tmpArmPoleL
            .copy(tmpBikeUp).multiplyScalar(elbowDown)
            .addScaledVector(tmpBikeFwd, elbowBack)
            .addScaledVector(tmpBikeRight, -elbowOut)
            .normalize();
          tmpArmPoleR
            .copy(tmpBikeUp).multiplyScalar(elbowDown)
            .addScaledVector(tmpBikeFwd, elbowBack)
            .addScaledVector(tmpBikeRight, elbowOut)
            .normalize();

          // Subtle clavicle protraction reaching smoothly toward handlebars
          addWorldBoneRotation(bones.clavicle_l, tmpWorldUp, -0.10 - aeroMix * 0.06);
          addWorldBoneRotation(bones.clavicle_r, tmpWorldUp, (0.10 + aeroMix * 0.06) * (1 - flashlightBlend * 0.9));
          root.updateMatrixWorld(true);

          solveExactTwoBoneArmIK(bones.upperarm_l, bones.lowerarm_l, bones.hand_l, tmpArmTargetL, tmpArmPoleL, 1.0);
          for (const fn of LEFT_FINGER_BONES) {
            addLocalBoneEuler(bones[fn], 0.68, 0, 0);
          }

          const rArmIkW = 1.0 - flashlightBlend * 0.92;
          if (rArmIkW > 0.02) {
            solveExactTwoBoneArmIK(bones.upperarm_r, bones.lowerarm_r, bones.hand_r, tmpArmTargetR, tmpArmPoleR, rArmIkW);
            for (const fn of RIGHT_FINGER_BONES) {
              addLocalBoneEuler(bones[fn], 0.68 * rArmIkW, 0, 0);
            }
          }

          // 3. Exact 3D Analytical Two-Bone Leg IK -> 170mm Pro Pedal Stroke + 15°-22° Ankling + Pro Cornering!
          tmpTargetAnkleL.copy(bio.ankleLocalL).applyMatrix4(bKin.tiltWorldMatrix);
          tmpTargetAnkleR.copy(bio.ankleLocalR).applyMatrix4(bKin.tiltWorldMatrix);

          // At standstill, lock left boot sole flush onto actual rendered road/pavement/terrain height!
          if (bio.leftFootOnGround > 0.05) {
            const groundLeftY = sampleGroundH(tmpTargetAnkleL.x, tmpTargetAnkleL.z) + restAnkleHeight;
            tmpTargetAnkleL.y = THREE.MathUtils.lerp(tmpTargetAnkleL.y, groundLeftY, bio.leftFootOnGround);
          }
          // During flat-track drift inside-foot dab, keep dabbed boot skimming cleanly above actual terrain!
          if (bio.driftFootOutL > 0.05) {
            const minGroundL = sampleGroundH(tmpTargetAnkleL.x, tmpTargetAnkleL.z) + restAnkleHeight + 0.03;
            if (tmpTargetAnkleL.y < minGroundL) tmpTargetAnkleL.y = minGroundL;
          }
          if (bio.driftFootOutR > 0.05) {
            const minGroundR = sampleGroundH(tmpTargetAnkleR.x, tmpTargetAnkleR.z) + restAnkleHeight + 0.03;
            if (tmpTargetAnkleR.y < minGroundR) tmpTargetAnkleR.y = minGroundR;
          }

          // Pro vertical sagittal knee tracking + inside-knee apex flare during fast cornering & drifting!
          let kneeOutL = -0.35;
          let kneeOutR = 0.35;
          if (bio.insideKneeFlare > 0.02) {
            if (bio.insideKneeSide > 0) {
              kneeOutL -= bio.insideKneeFlare * 9.5;
            } else if (bio.insideKneeSide < 0) {
              kneeOutR += bio.insideKneeFlare * 9.5;
            }
          }
          if (bio.leftFootOnGround > 0.1) {
            kneeOutL -= bio.leftFootOnGround * 1.4;
          }
          if (bio.driftFootOutL > 0.05) kneeOutL -= bio.driftFootOutL * 2.2;
          if (bio.driftFootOutR > 0.05) kneeOutR += bio.driftFootOutR * 2.2;

          // Realistic competitive ankling sole orientation (+solePitch = heel dropped, -solePitch = toe dipped)
          const pL = bio.solePitchL;
          const pR = bio.solePitchR;
          tmpSoleUpL
            .copy(bio.leftFootOnGround > 0.5 || bio.driftFootOutL > 0.45 ? tmpWorldUp : tmpBikeUp)
            .multiplyScalar(Math.cos(pL))
            .addScaledVector(tmpBikeFwd, -Math.sin(pL))
            .normalize();
          tmpSoleUpR
            .copy(bio.driftFootOutR > 0.45 ? tmpWorldUp : tmpBikeUp)
            .multiplyScalar(Math.cos(pR))
            .addScaledVector(tmpBikeFwd, -Math.sin(pR))
            .normalize();

          solveExactTwoBoneLegIK(
            bones.thigh_l,
            bones.calf_l,
            bones.foot_l,
            restFootUpLocalL,
            tmpTargetAnkleL,
            tmpBikeFwd,
            kneeOutL,
            tmpBikeRight,
            tmpSoleUpL,
            1.0,
            0.94
          );
          solveExactTwoBoneLegIK(
            bones.thigh_r,
            bones.calf_r,
            bones.foot_r,
            restFootUpLocalR,
            tmpTargetAnkleR,
            tmpBikeFwd,
            kneeOutR,
            tmpBikeRight,
            tmpSoleUpR,
            1.0,
            0.94
          );
        } else {
          const lUp = Math.sin(pedalPhase);
          const rUp = Math.sin(pedalPhase + Math.PI);
          addWorldBoneRotation(bones.upperarm_l, tmpCharRight, 0.85);
          addWorldBoneRotation(bones.lowerarm_l, tmpCharRight, 0.32);
          addWorldBoneRotation(bones.upperarm_r, tmpCharRight, 0.85 * (1 - flashlightBlend * 0.85));
          addWorldBoneRotation(bones.lowerarm_r, tmpCharRight, 0.32 * (1 - flashlightBlend * 0.85));
          addWorldBoneRotation(bones.thigh_l, tmpCharRight, 0.84 + lUp * 0.34);
          addWorldBoneRotation(bones.calf_l, tmpAxis, 0.88 + Math.cos(pedalPhase) * 0.38);
          addWorldBoneRotation(bones.thigh_r, tmpCharRight, 0.84 + rUp * 0.34);
          addWorldBoneRotation(bones.calf_r, tmpAxis, 0.88 + Math.cos(pedalPhase + Math.PI) * 0.38);
        }
      } else {
        contactShadow.visible = true;
        root.position.set(wp.x, footY, wp.z);

        // Organic Head-Leads-Chest-Leads-Hips body heading + natural standing turn-in-place!
        const camAimYawNow = physicsState.viewYaw + Math.PI;
        if (Math.abs(shortestAngleDiff(lastCamAimYaw, camAimYawNow)) > 0.004) {
          lastCamAimYaw = camAimYawNow;
          camIdleTimer = 0;
        } else {
          camIdleTimer = Math.min(30, camIdleTimer + delta);
        }

        let targetYaw = facingYaw;
        let turnRate = 6.2;
        if (isVaultingNow) {
          targetYaw = physicsStep.vaultYaw ?? facingYaw;
          turnRate = 18.0;
          standingPivotActive = false;
        } else if (rawSpeed > 0.12) {
          targetYaw = Math.atan2(vx, vz);
          const speedTurnMix = THREE.MathUtils.smoothstep(smoothSpeed, 0.95, 4.75);
          turnRate = THREE.MathUtils.lerp(5.2, 9.2, speedTurnMix);
          standingPivotActive = false;
        } else if (cameraMode === 'first' || flashlightOn) {
          targetYaw = camAimYawNow;
          turnRate = 7.2;
          standingPivotActive = false;
        } else {
          // Standing still in 3rd-person: head looks first; past ~52 deg, hips smoothly pivot to follow gaze!
          const standGazeErr = shortestAngleDiff(facingYaw, camAimYawNow);
          if (!standingPivotActive && Math.abs(standGazeErr) > 0.90) {
            standingPivotActive = true;
          } else if (standingPivotActive && Math.abs(standGazeErr) < 0.10) {
            standingPivotActive = false;
          }
          if (standingPivotActive) {
            targetYaw = camAimYawNow;
            turnRate = 4.4;
          }
        }
        const yawErr = shortestAngleDiff(facingYaw, targetYaw);
        const dYaw = yawErr * (1 - Math.exp(-delta * turnRate));
        facingYaw += dYaw;
        root.rotation.set(0, facingYaw, 0);

        const pivotTargetW = standingPivotActive ? 1.0 : 0.0;
        standingPivotWeight += (pivotTargetW - standingPivotWeight) * (1 - Math.exp(-delta * 8.0));

        const instTurnVel = THREE.MathUtils.clamp(dYaw / Math.max(0.008, delta), -5.0, 5.0);
        smoothTurnVel += (instTurnVel - smoothTurnVel) * (1 - Math.exp(-delta * 7.5));

        // Terrain/pavement slope sampling ahead vs behind boots -> authentic uphill/downhill posture
        const fwdX = Math.sin(facingYaw);
        const fwdZ = Math.cos(facingYaw);
        const terrainH = sampleGroundH(wp.x, wp.z);
        const hAhead = sampleGroundH(wp.x + fwdX * 0.45, wp.z + fwdZ * 0.45);
        const hBehind = sampleGroundH(wp.x - fwdX * 0.45, wp.z - fwdZ * 0.45);
        const slopeAngle = Math.atan2(hAhead - hBehind, 0.90);
        smoothSlopePitch += (THREE.MathUtils.clamp(slopeAngle, -0.35, 0.35) - smoothSlopePitch) * (1 - Math.exp(-delta * 8));

        // Ground-coupled contact shadow: stays strictly on ground/floor, expands & softens during jumps, conforms to slope
        if (physicsStep.grounded || !hasGroundedFootY) {
          lastGroundedFootY = footY;
          hasGroundedFootY = true;
        }
        const inStructure =
          onTowerSurf ||
          physicsStep.surfaceType === 'concrete_interior' ||
          physicsStep.surfaceType === 'metal_stair';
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
          const hPosX = sampleGroundH(wp.x + 0.45, wp.z);
          const hNegX = sampleGroundH(wp.x - 0.45, wp.z);
          const hPosZ = sampleGroundH(wp.x, wp.z + 0.45);
          const hNegZ = sampleGroundH(wp.x, wp.z - 0.45);
          tmpShadowWorldN.set((hNegX - hPosX) / 0.9, 1.0, (hNegZ - hPosZ) / 0.9).normalize();
          tmpShadowWorldN.applyAxisAngle(tmpWorldUp, -facingYaw);
          tmpShadowSlopeQ.setFromUnitVectors(tmpWorldUp, tmpShadowWorldN);
          contactShadow.quaternion.copy(tmpShadowSlopeQ).multiply(shadowBaseQ);
        } else {
          contactShadow.quaternion.copy(shadowBaseQ);
        }

        // Continuous phase-locked multi-clip weights: crisp Walk entry (zero slow-mo puppet glide!) & smooth Run blend
        wMove = THREE.MathUtils.smoothstep(smoothSpeed, 0.04, 0.62);
        wRun = THREE.MathUtils.smoothstep(smoothSpeed, 1.85, 3.55);
        const wWalk = wMove * (1.0 - wRun);
        const wIdle = 1.0 - wMove;

        // Track airborne time with 0.10 s ground hysteresis & drive landingSpring directly from physicsStep.landingImpact
        if (!physicsStep.grounded && !isVaultingNow) {
          airTime = Math.min(1.5, airTime + delta);
        } else if (isVaultingNow) {
          airTime = 0;
        }
        const trulyAirborne = !isVaultingNow && !physicsStep.grounded && airTime > 0.10;
        const landingImpact = physicsStep.landingImpact || 0;
        if (landingImpact > 0) {
          landingVel += THREE.MathUtils.lerp(3.4, 10.5, landingImpact);
          cameraRig?.addWeightImpulse(
            THREE.MathUtils.lerp(0.04, 0.115, landingImpact),
            -THREE.MathUtils.lerp(1.1, 2.55, landingImpact)
          );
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
            const fadeIn = THREE.MathUtils.smoothstep(tNorm, 0.0, 0.22);
            const fadeOut = 1.0 - THREE.MathUtils.smoothstep(tNorm, 0.72, 1.0);
            const peakW = activeGestureName === 'LookAround' ? 0.82 : 0.86;
            activeGestureWeight = fadeIn * fadeOut * peakW;
            if (tNorm >= 1.0) {
              actions.get(activeGestureName)?.setEffectiveWeight(0);
              activeGestureName = null;
              activeGestureWeight = 0;
              nextIdleGestureDelay = 16.5 + Math.random() * 10.5;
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

        const groundScale = isVaultingNow ? 0 : 1.0 - jumpWeight;
        const idleGestureW = activeGestureName ? activeGestureWeight * wIdle * groundScale : 0;
        // Blend a touch of Walk step-motion during standing pivot turns so feet shift instead of sliding like a statue!
        const pivotStepW = standingPivotWeight * wIdle * groundScale * 0.22;
        idleAct?.setEffectiveWeight(isVaultingNow ? 0.85 : Math.max(0, wIdle * groundScale - idleGestureW - pivotStepW));
        walkAct?.setEffectiveWeight(isVaultingNow ? 0 : Math.max(wWalk * groundScale, pivotStepW));
        runAct?.setEffectiveWeight(isVaultingNow ? 0.15 : wRun * groundScale);
        jumpAct?.setEffectiveWeight(isVaultingNow ? 0 : jumpWeight);
        watchAct?.setEffectiveWeight(activeGestureName === 'CheckWatch' ? idleGestureW : 0);
        lookAct?.setEffectiveWeight(activeGestureName === 'LookAround' ? idleGestureW : 0);

        // Exact 1:1 speed-locked playback rates & heel-strike phase-synced Walk/Run blending -> ZERO foot skating!
        if (walkAct && runAct) {
          const walkDur = walkAct.getClip().duration || 0.967;
          const runDur = runAct.getClip().duration || 0.700;
          const blendedNaturalSpeed = THREE.MathUtils.lerp(NATURAL_WALK_SPEED, NATURAL_RUN_SPEED, wRun);
          const effectiveSpeed = physicsStep.onStairFlight ? smoothSpeed * 1.18 : smoothSpeed;
          const rawRatio = effectiveSpeed / Math.max(0.35, blendedNaturalSpeed);
          const speedRatio =
            wMove < 0.05 && pivotStepW > 0.01
              ? 0.72
              : THREE.MathUtils.clamp(rawRatio, 0.66, 1.28);
          walkAct.setEffectiveTimeScale(speedRatio);
          runAct.setEffectiveTimeScale(speedRatio * (runDur / walkDur));
          if (wWalk > 0.02 && wRun > 0.02) {
            runAct.time = (walkAct.time / walkDur) * runDur;
          }
          stridePhase = ((wRun > 0.5 ? runAct.time / runDur : walkAct.time / walkDur) % 1.0) * Math.PI * 2.0;
        } else if (typeof physicsStep.stridePhase === 'number') {
          stridePhase = physicsStep.stridePhase;
        }
        idleAct?.setEffectiveTimeScale(0.92);

        // Evaluate genuine optical-mocap & gesture clips first
        resetPelvisOffsetBeforeMixer();
        if (mixer) mixer.update(delta);

        // =====================================================================
        // Live 60 FPS Physics-Coupled Locomotion Layers on Optical Mocap:
        // Fence Vault / Hurdle Pose, Centripetal Banking, Exact 3D Two-Bone
        // Stair-Tread Leg IK, Dynamic Werder Scarf & Footstep Grounding
        // =====================================================================
        root.updateMatrixWorld(true);
        tmpCharFwd.set(Math.sin(facingYaw), 0, Math.cos(facingYaw)).normalize();
        tmpCharRight.set(-Math.cos(facingYaw), 0, Math.sin(facingYaw)).normalize();
        tmpAxis.copy(tmpCharRight).negate(); // +axis pitches +Y torso forward & flexes knees backward!

        // Drive Werder Bremen scarf speed, stride cadence & turn-centrifugal swing spring
        const targetScarfSwing = THREE.MathUtils.clamp(-smoothTurnVel * 0.45, -1.2, 1.2);
        smoothScarfSwing += (targetScarfSwing - smoothScarfSwing) * (1 - Math.exp(-delta * 7.5));
        uScarfSpeed.value = smoothSpeed;
        uScarfStride.value = stridePhase;
        uScarfSwing.value = smoothScarfSwing;

        const onStairs = Boolean(physicsStep.onStairFlight) || physicsStep.surfaceType === 'metal_stair';
        const stairSampleAhead = onStairs
          ? sampleBootSupport(wp.x + tmpCharFwd.x * 0.38, wp.z + tmpCharFwd.z * 0.38, footY, true, tmpBootSupAhead).y
          : footY;
        const stairSampleBehind = onStairs
          ? sampleBootSupport(wp.x - tmpCharFwd.x * 0.38, wp.z - tmpCharFwd.z * 0.38, footY, true, tmpBootSupBehind).y
          : footY;
        const stairSlopeAngle = onStairs
          ? Math.atan2(stairSampleAhead - stairSampleBehind, 0.76)
          : smoothSlopePitch;
        const targetStairClimb = onStairs && wMove > 0.06
          ? THREE.MathUtils.clamp(stairSlopeAngle / 0.58, -1, 1)
          : 0;
        smoothStairClimb += (targetStairClimb - smoothStairClimb) * (1 - Math.exp(-delta * 12));

        if (isVaultingNow && loaded) {
          // Realistic Low Hand-Planted Parkour Side-Vault / Speed-Vault over waist-high fences & rails!
          // Weight-bearing hand locks via exact 3D Two-Bone Arm IK onto the actual top bar of the fence
          // while the hips stay low (~26 cm above rail), head stays near standing eye level, off-hand
          // touches down at takeoff then opens forward for balance, and both tightly tucked legs whip
          // cleanly sideways ABOVE the white rail bar! Mirrors cleanly when holding the flashlight!
          const vp = THREE.MathUtils.clamp(physicsStep.vaultProgress || 0, 0, 1);
          const horizT = THREE.MathUtils.clamp(physicsStep.vaultHorizT ?? vp, 0, 1);
          const rt = THREE.MathUtils.clamp(physicsStep.vaultRailT ?? 0.48, 0.25, 0.75);
          const phaseY = horizT <= rt ? (horizT / rt) * 0.5 : 0.5 + ((horizT - rt) / (1.0 - rt)) * 0.5;

          // vaultSide = +1: plant RIGHT hand on rail, swing legs LEFT; -1 (with flashlight): plant LEFT hand, swing legs RIGHT!
          const vaultSide = flashlightBlend > 0.35 ? -1 : 1;

          const vaultEnv = Math.sin(THREE.MathUtils.clamp(phaseY, 0, 1) * Math.PI);
          const legSwingEnv = Math.sin(THREE.MathUtils.clamp((phaseY - 0.05) / 0.87, 0, 1) * Math.PI);
          const outerLegEnv = Math.sin(THREE.MathUtils.clamp((phaseY - 0.02) / 0.86, 0, 1) * Math.PI);
          const innerLegEnv = Math.sin(THREE.MathUtils.clamp((phaseY - 0.09) / 0.84, 0, 1) * Math.PI);

          // Primary weight-bearing hand plants firmly onto rail (0.03..0.16 -> 0.56..0.72 push-off);
          // Secondary guide hand touches rail at takeoff (0.04..0.28) then opens cleanly forward/out for balance
          // as the legs sweep up underneath it (zero arm-thigh clipping!)
          const primaryHandW =
            THREE.MathUtils.smoothstep(phaseY, 0.02, 0.16) *
            (1.0 - THREE.MathUtils.smoothstep(phaseY, 0.56, 0.72));
          const guideHandW =
            THREE.MathUtils.smoothstep(phaseY, 0.03, 0.15) *
            (1.0 - THREE.MathUtils.smoothstep(phaseY, 0.24, 0.38));
          const balanceArmW =
            THREE.MathUtils.smoothstep(phaseY, 0.26, 0.44) *
            (1.0 - THREE.MathUtils.smoothstep(phaseY, 0.74, 0.96));

          smoothIkPelvisDrop = 0;
          addWorldBoneOffset(bones.pelvis, 0, vaultEnv * 0.05, 0, appliedPelvisLocalDelta);

          // 1. Natural side-vault torso orientation: turn chest ~24 deg toward weight-bearing hand,
          //    lean forward ~28 deg over the rail, and roll pelvis ~49 deg so legs whip cleanly sideways!
          const rollAngle = vaultSide * legSwingEnv * 0.86;
          const twistAngle = vaultSide * legSwingEnv * 0.42;
          addWorldBoneRotation(bones.pelvis, tmpWorldUp, twistAngle);
          addWorldBoneRotation(bones.pelvis, tmpAxis, vaultEnv * 0.42);
          addWorldBoneRotation(bones.pelvis, tmpCharFwd, rollAngle);

          // Counter-roll upper spine partially level & pitch chest over planted hand
          addWorldBoneRotation(bones.spine_01, tmpCharFwd, -rollAngle * 0.24);
          addWorldBoneRotation(bones.spine_02, tmpCharFwd, -rollAngle * 0.22);
          addWorldBoneRotation(bones.spine_03, tmpCharFwd, -rollAngle * 0.14);

          addWorldBoneRotation(bones.spine_01, tmpAxis, vaultEnv * 0.14);
          addWorldBoneRotation(bones.spine_02, tmpAxis, vaultEnv * 0.12);
          addWorldBoneRotation(bones.spine_03, tmpAxis, vaultEnv * 0.08);
          addWorldBoneRotation(bones.head, tmpCharRight, vaultEnv * 0.48);
          addWorldBoneRotation(bones.head, tmpWorldUp, -twistAngle * 0.65);

          // 2. Exact pelvis-rolled anatomical leg hinge axes: BOTH knees tuck tightly high toward chest
          //    so BOTH boots clear generously (+12..28 cm) ABOVE the white top rail bar!
          tmpLegRightRolled
            .copy(tmpCharRight)
            .applyAxisAngle(tmpWorldUp, twistAngle)
            .applyAxisAngle(tmpCharFwd, rollAngle)
            .normalize();
          tmpLegKneeRolled.copy(tmpLegRightRolled).negate();

          const landReleaseOut = 1.0 - 0.58 * THREE.MathUtils.smoothstep(phaseY, 0.64, 0.94);
          const landReleaseIn = 1.0 - 0.58 * THREE.MathUtils.smoothstep(phaseY, 0.68, 0.96);

          const leftEnv = vaultSide > 0 ? outerLegEnv : innerLegEnv;
          const rightEnv = vaultSide > 0 ? innerLegEnv : outerLegEnv;
          const leftRel = vaultSide > 0 ? landReleaseOut : landReleaseIn;
          const rightRel = vaultSide > 0 ? landReleaseIn : landReleaseOut;

          addWorldBoneRotation(bones.thigh_l, tmpLegRightRolled, leftEnv * 1.44);
          addWorldBoneRotation(bones.thigh_l, tmpCharFwd, vaultSide * leftEnv * 0.24);
          addWorldBoneRotation(bones.calf_l, tmpLegKneeRolled, leftEnv * 1.85 * leftRel);
          addWorldBoneRotation(bones.foot_l, tmpLegKneeRolled, leftEnv * 0.34);

          addWorldBoneRotation(bones.thigh_r, tmpLegRightRolled, rightEnv * 1.46);
          addWorldBoneRotation(bones.thigh_r, tmpCharFwd, vaultSide * rightEnv * 0.28);
          addWorldBoneRotation(bones.calf_r, tmpLegKneeRolled, rightEnv * 1.92 * rightRel);
          addWorldBoneRotation(bones.foot_r, tmpLegKneeRolled, rightEnv * 0.36);

          // 3. Counterbalance sweep on the free off-hand as hips clear the rail (authentic parkour speed-vault silhouette!)
          if (balanceArmW > 0.01) {
            if (vaultSide > 0) {
              addWorldBoneRotation(bones.upperarm_l, tmpCharRight, balanceArmW * 0.85);
              addWorldBoneRotation(bones.upperarm_l, tmpCharFwd, -balanceArmW * 0.58);
              addWorldBoneRotation(bones.lowerarm_l, tmpCharRight, balanceArmW * 0.45);
            } else if (flashlightBlend < 0.35) {
              addWorldBoneRotation(bones.upperarm_r, tmpCharRight, balanceArmW * 0.85);
              addWorldBoneRotation(bones.upperarm_r, tmpCharFwd, balanceArmW * 0.58);
              addWorldBoneRotation(bones.lowerarm_r, tmpCharRight, balanceArmW * 0.45);
            }
          }

          // 4. Exact 3D Two-Bone Arm IK: plant weight-bearing palm solidly ON TOP of the fence bar!
          if ((primaryHandW > 0.01 || guideHandW > 0.01) && physicsStep.vaultRailPos) {
            root.updateMatrixWorld(true);
            tmpVaultRailPos.copy(physicsStep.vaultRailPos);
            if (physicsStep.vaultRailRight) {
              tmpVaultRailRight.copy(physicsStep.vaultRailRight).normalize();
            } else {
              tmpVaultRailRight.copy(tmpCharRight);
            }

            // Plant primary weight-bearing hand directly beneath the leaning shoulder on top of the rail (+0.045 m wrist)
            const lOff = vaultSide > 0 ? -0.14 : -0.22;
            const rOff = vaultSide > 0 ? 0.22 : 0.14;
            tmpArmTargetL
              .copy(tmpVaultRailPos)
              .addScaledVector(tmpVaultRailRight, lOff)
              .addScaledVector(tmpWorldUp, 0.045);
            tmpArmTargetR
              .copy(tmpVaultRailPos)
              .addScaledVector(tmpVaultRailRight, rOff)
              .addScaledVector(tmpWorldUp, 0.045);

            tmpArmPoleL
              .copy(tmpCharFwd).multiplyScalar(-0.42)
              .addScaledVector(tmpCharRight, -0.85)
              .addScaledVector(tmpWorldUp, 0.35)
              .normalize();
            tmpArmPoleR
              .copy(tmpCharFwd).multiplyScalar(-0.42)
              .addScaledVector(tmpCharRight, 0.85)
              .addScaledVector(tmpWorldUp, 0.35)
              .normalize();

            const leftPlantW = vaultSide > 0 ? guideHandW : primaryHandW;
            const rightPlantW = vaultSide > 0 ? primaryHandW : guideHandW;

            if (leftPlantW > 0.01) {
              solveExactTwoBoneArmIK(bones.upperarm_l, bones.lowerarm_l, bones.hand_l, tmpArmTargetL, tmpArmPoleL, leftPlantW);
              for (const fn of LEFT_FINGER_BONES) {
                addLocalBoneEuler(bones[fn], leftPlantW * 0.30, 0, 0);
              }
            }
            if (rightPlantW > 0.01 && flashlightBlend < 0.35) {
              const rf = rightPlantW * (1.0 - flashlightBlend * 2.8);
              solveExactTwoBoneArmIK(bones.upperarm_r, bones.lowerarm_r, bones.hand_r, tmpArmTargetR, tmpArmPoleR, rf);
              for (const fn of RIGHT_FINGER_BONES) {
                addLocalBoneEuler(bones[fn], rf * 0.30, 0, 0);
              }
            }
          }

          leftBootShadow.visible = false;
          rightBootShadow.visible = false;
          hasFootGroundInit = false;
        } else {
          // 1. Exact Step-Quantized Horizontal Tread & Rolling Terrain Sampling for Both Boots!
          let leftSupportY = footY;
          let rightSupportY = footY;
          let leftIsFlat = inStructure;
          let rightIsFlat = inStructure;
          let leftOnFlight = false;
          let rightOnFlight = false;
          let leftLift = 0;
          let rightLift = 0;
          let leftStanceW = 0;
          let rightStanceW = 0;
          let desiredPelvisDrop = 0;
          let needsLegIK = false;

          if (loaded && bones.foot_l && bones.foot_r && !trulyAirborne) {
            bones.foot_l.getWorldPosition(tmpAnklePosL);
            bones.foot_r.getWorldPosition(tmpAnklePosR);

            // Sample directly beneath the midfoot (midpoint between ankle & ball_l/r) so entire boot seats squarely on tread!
            if (bones.ball_l && bones.ball_r) {
              bones.ball_l.getWorldPosition(tmpBallPos);
              tmpMidPosL.lerpVectors(tmpAnklePosL, tmpBallPos, 0.52);
              bones.ball_r.getWorldPosition(tmpBallPos);
              tmpMidPosR.lerpVectors(tmpAnklePosR, tmpBallPos, 0.52);
            } else {
              tmpMidPosL.copy(tmpAnklePosL);
              tmpMidPosR.copy(tmpAnklePosR);
            }

            sampleBootSupport(tmpMidPosL.x, tmpMidPosL.z, footY, inStructure, tmpBootSupL);
            sampleBootSupport(tmpMidPosR.x, tmpMidPosR.z, footY, inStructure, tmpBootSupR);

            leftLift = Math.max(0, tmpAnklePosL.y - restAnkleHeight - footY);
            rightLift = Math.max(0, tmpAnklePosR.y - restAnkleHeight - footY);
            leftStanceW = (1.0 - THREE.MathUtils.smoothstep(leftLift, 0.012, 0.095)) * groundScale;
            rightStanceW = (1.0 - THREE.MathUtils.smoothstep(rightLift, 0.012, 0.095)) * groundScale;

            leftIsFlat = tmpBootSupL.isFlatStep;
            rightIsFlat = tmpBootSupR.isFlatStep;
            leftOnFlight = tmpBootSupL.onFlight;
            rightOnFlight = tmpBootSupR.onFlight;

            // When genuinely mid-swing climbing uphill on stairs, look 8 cm ahead (toe tip) clamped to +1 step
            // so the swinging boot clears the next step nosing cleanly without ever over-reaching 3 steps ahead!
            let rawTargetGroundL = tmpBootSupL.y;
            let rawTargetGroundR = tmpBootSupR.y;
            const climbingUp = onStairs && stairSlopeAngle > 0.06;
            if (climbingUp && leftLift > 0.032) {
              const aheadL = sampleBootSupport(
                tmpMidPosL.x + tmpCharFwd.x * 0.08,
                tmpMidPosL.z + tmpCharFwd.z * 0.08,
                footY,
                true,
                tmpBootSupAhead
              ).y;
              const maxL = tmpBootSupL.y + (tmpBootSupL.stepRise || 0.18);
              rawTargetGroundL = Math.max(rawTargetGroundL, Math.min(aheadL, maxL));
            }
            if (climbingUp && rightLift > 0.032) {
              const aheadR = sampleBootSupport(
                tmpMidPosR.x + tmpCharFwd.x * 0.08,
                tmpMidPosR.z + tmpCharFwd.z * 0.08,
                footY,
                true,
                tmpBootSupAhead
              ).y;
              const maxR = tmpBootSupR.y + (tmpBootSupR.stepRise || 0.18);
              rawTargetGroundR = Math.max(rawTargetGroundR, Math.min(aheadR, maxR));
            }

            // Ultra-snappy smoothing on stance (glued to step!) + silky smoothing across mid-air nosing transitions
            if (
              !hasFootGroundInit ||
              Math.abs(rawTargetGroundL - smoothFootGroundL) > 0.85 ||
              Math.abs(rawTargetGroundR - smoothFootGroundR) > 0.85
            ) {
              smoothFootGroundL = rawTargetGroundL;
              smoothFootGroundR = rawTargetGroundR;
              hasFootGroundInit = true;
            } else {
              const rateL = leftStanceW > 0.65 ? 42 : 20;
              const rateR = rightStanceW > 0.65 ? 42 : 20;
              smoothFootGroundL += (rawTargetGroundL - smoothFootGroundL) * (1 - Math.exp(-delta * rateL));
              smoothFootGroundR += (rawTargetGroundR - smoothFootGroundR) * (1 - Math.exp(-delta * rateR));
            }
            leftSupportY = smoothFootGroundL;
            rightSupportY = smoothFootGroundR;

            // Exact target world ankle positions: planted boot sits 0.0 mm flush on steel tread; swing boot arcs cleanly!
            const swingScaleL = leftOnFlight ? 0.72 : 1.0;
            const swingScaleR = rightOnFlight ? 0.72 : 1.0;
            tmpTargetAnkleL.set(
              tmpAnklePosL.x,
              leftSupportY + restAnkleHeight + leftLift * swingScaleL,
              tmpAnklePosL.z
            );
            tmpTargetAnkleR.set(
              tmpAnklePosR.x,
              rightSupportY + restAnkleHeight + rightLift * swingScaleR,
              tmpAnklePosR.z
            );

            // Compute exact reach-preserving pelvis drop so BOTH downhill & uphill boots stay 100% reachable!
            const maxReach = (legThighLen + legCalfLen) * 0.962;
            let neededDrop = 0;
            if (bones.thigh_l) {
              bones.thigh_l.getWorldPosition(tmpHipPos);
              const hSq =
                (tmpTargetAnkleL.x - tmpHipPos.x) * (tmpTargetAnkleL.x - tmpHipPos.x) +
                (tmpTargetAnkleL.z - tmpHipPos.z) * (tmpTargetAnkleL.z - tmpHipPos.z);
              const maxVert = Math.sqrt(Math.max(0.04, maxReach * maxReach - hSq));
              const req = tmpTargetAnkleL.y + maxVert - tmpHipPos.y;
              if (req < neededDrop) neededDrop = req;
            }
            if (bones.thigh_r) {
              bones.thigh_r.getWorldPosition(tmpHipPos);
              const hSq =
                (tmpTargetAnkleR.x - tmpHipPos.x) * (tmpTargetAnkleR.x - tmpHipPos.x) +
                (tmpTargetAnkleR.z - tmpHipPos.z) * (tmpTargetAnkleR.z - tmpHipPos.z);
              const maxVert = Math.sqrt(Math.max(0.04, maxReach * maxReach - hSq));
              const req = tmpTargetAnkleR.y + maxVert - tmpHipPos.y;
              if (req < neededDrop) neededDrop = req;
            }
            const lowBootDelta = Math.min(0, (leftSupportY - footY) * leftStanceW, (rightSupportY - footY) * rightStanceW);
            desiredPelvisDrop = THREE.MathUtils.clamp(Math.min(neededDrop, lowBootDelta * 0.45), -0.28, 0.0);

            needsLegIK =
              inStructure ||
              onStairs ||
              Math.abs(stairSlopeAngle) > 0.018 ||
              Math.abs(desiredPelvisDrop) > 0.005 ||
              Math.abs(leftSupportY - footY) > 0.012 ||
              Math.abs(rightSupportY - footY) > 0.012;

            // Spawn surface-aware footstep dust/dew/grass micro-puffs on fresh boot heel-strike!
            const leftPlantedNow = leftLift < 0.032 && physicsStep.grounded;
            const rightPlantedNow = rightLift < 0.032 && physicsStep.grounded;
            if (leftPlantedNow && !prevLeftStance && rawSpeed > 0.35) {
              tmpAnklePos.set(tmpAnklePosL.x, leftSupportY, tmpAnklePosL.z);
              spawnStepPuff(tmpAnklePos, physicsStep.surfaceType, THREE.MathUtils.clamp(smoothSpeed / 4.5, 0, 1), wetNow, -1);
            }
            if (rightPlantedNow && !prevRightStance && rawSpeed > 0.35) {
              tmpAnklePos.set(tmpAnklePosR.x, rightSupportY, tmpAnklePosR.z);
              spawnStepPuff(tmpAnklePos, physicsStep.surfaceType, THREE.MathUtils.clamp(smoothSpeed / 4.5, 0, 1), wetNow, 1);
            }
            prevLeftStance = leftPlantedNow;
            prevRightStance = rightPlantedNow;
          }
          smoothIkPelvisDrop += (desiredPelvisDrop - smoothIkPelvisDrop) * (1 - Math.exp(-delta * 24));

          const landHipDrop = -Math.max(0, landingSpring) * 0.062 * groundScale;
          addWorldBoneOffset(
            bones.pelvis,
            0,
            smoothIkPelvisDrop + landHipDrop,
            0,
            appliedPelvisLocalDelta
          );

          // 2. Pure Physics-Driven Spine Banking, Forward Walk/Run Lean, Contralateral Stride Counter-Twist & Slope Posture!
          const bankRad = THREE.MathUtils.clamp(-smoothTurnVel * Math.min(1, smoothSpeed / 2.2) * 0.125, -0.28, 0.28);
          const stairLeanRad = smoothStairClimb > 0 ? smoothStairClimb * 0.17 : smoothStairClimb * 0.07;
          const gaitForwardLean = (wWalk * 0.055 + wRun * 0.165) * groundScale;
          const accelPitchRad = THREE.MathUtils.clamp(smoothAccel * 0.024, -0.11, 0.14);
          const slopeLeanRad = onStairs ? 0 : smoothSlopePitch * 0.34 * wMove;
          const landFlexRad = landingSpring * 0.24;
          const stopPitchRad = stopSettle * 0.085;
          const totalSpinePitch = gaitForwardLean + stairLeanRad + accelPitchRad + slopeLeanRad + landFlexRad + stopPitchRad;

          // Authentic bipedal gait secondary motion: pelvis hip-drop + contralateral shoulder-vs-hip counter-rotation!
          const gaitAmp = wMove * groundScale;
          const strideSin = Math.sin(stridePhase);
          const strideCos = Math.cos(stridePhase);
          const pelvisYawGait = strideSin * (wWalk * 0.042 + wRun * 0.072) * groundScale;
          const thoraxCounterYaw = -strideSin * (wWalk * 0.055 + wRun * 0.095) * groundScale;
          const pelvisHipDrop = strideCos * (wWalk * 0.022 + wRun * 0.036) * groundScale;
          const turnChestLead = THREE.MathUtils.clamp(smoothTurnVel * 0.065 * gaitAmp, -0.18, 0.18);

          if (Math.abs(bankRad) > 0.002 || Math.abs(pelvisHipDrop) > 0.001) {
            addWorldBoneRotation(bones.pelvis, tmpCharFwd, bankRad * 0.35 + pelvisHipDrop);
            addWorldBoneRotation(bones.spine_01, tmpCharFwd, bankRad * 0.25 - pelvisHipDrop * 0.55);
            addWorldBoneRotation(bones.spine_02, tmpCharFwd, bankRad * 0.22 - pelvisHipDrop * 0.45);
            addWorldBoneRotation(bones.spine_03, tmpCharFwd, bankRad * 0.18);
          }
          if (Math.abs(pelvisYawGait) > 0.001 || Math.abs(turnChestLead) > 0.001) {
            addWorldBoneRotation(bones.pelvis, tmpWorldUp, pelvisYawGait);
            addWorldBoneRotation(bones.spine_02, tmpWorldUp, thoraxCounterYaw * 0.45 + turnChestLead * 0.45);
            addWorldBoneRotation(bones.spine_03, tmpWorldUp, thoraxCounterYaw * 0.55 + turnChestLead * 0.55);
          }

          if (Math.abs(landingSpring) > 0.01) {
            addWorldBoneRotation(bones.pelvis, tmpAxis, Math.max(0, landingSpring) * 0.14);
          }
          if (Math.abs(totalSpinePitch) > 0.002) {
            addWorldBoneRotation(bones.pelvis, tmpAxis, gaitForwardLean * 0.18);
            addWorldBoneRotation(bones.spine_01, tmpAxis, totalSpinePitch * 0.30);
            addWorldBoneRotation(bones.spine_02, tmpAxis, totalSpinePitch * 0.38);
            addWorldBoneRotation(bones.spine_03, tmpAxis, totalSpinePitch * 0.26);
          }

          // 3. Exact 3D Two-Bone Analytical Leg IK: plants BOTH boots squarely & horizontally onto exact stair treads!
          if (loaded && !trulyAirborne && needsLegIK && groundScale > 0.02) {
            root.updateMatrixWorld(true);
            if (leftIsFlat) tmpSoleUpL.copy(tmpWorldUp);
            else sampleTerrainNormal(tmpMidPosL.x, tmpMidPosL.z, tmpSoleUpL);

            if (rightIsFlat) tmpSoleUpR.copy(tmpWorldUp);
            else sampleTerrainNormal(tmpMidPosR.x, tmpMidPosR.z, tmpSoleUpR);

            // On stairs & landings, solve BOTH stance and swing legs cleanly (100% flat sole in stance, 55% natural level in swing)
            const ikW_L = (leftOnFlight || inStructure) ? groundScale : leftStanceW;
            const ikW_R = (rightOnFlight || inStructure) ? groundScale : rightStanceW;
            const soleW_L = leftIsFlat ? THREE.MathUtils.lerp(0.55, 1.0, leftStanceW) * groundScale : leftStanceW;
            const soleW_R = rightIsFlat ? THREE.MathUtils.lerp(0.55, 1.0, rightStanceW) * groundScale : rightStanceW;

            solveExactTwoBoneLegIK(
              bones.thigh_l,
              bones.calf_l,
              bones.foot_l,
              restFootUpLocalL,
              tmpTargetAnkleL,
              tmpCharFwd,
              -1,
              tmpCharRight,
              tmpSoleUpL,
              ikW_L,
              soleW_L
            );
            solveExactTwoBoneLegIK(
              bones.thigh_r,
              bones.calf_r,
              bones.foot_r,
              restFootUpLocalR,
              tmpTargetAnkleR,
              tmpCharFwd,
              1,
              tmpCharRight,
              tmpSoleUpR,
              ikW_R,
              soleW_R
            );
          }

          // Update crisp dual-boot ground contact AO shadows directly beneath both live boots!
          if (loaded && bones.foot_l && bones.foot_r && cameraMode === 'third') {
            root.updateMatrixWorld(true);
            bones.foot_l.getWorldPosition(tmpAnklePos);
            const lH = Math.max(0, tmpAnklePos.y - restAnkleHeight - leftSupportY);
            leftBootShadow.visible = true;
            leftBootShadow.position.set(tmpAnklePos.x, leftSupportY + 0.012, tmpAnklePos.z);
            leftBootShadow.rotation.y = facingYaw;
            leftBootShadow.scale.setScalar(1.0 + Math.min(0.6, lH * 1.4));
            leftBootShadow.material.opacity = THREE.MathUtils.clamp(0.76 - lH * 2.1, 0.08, 0.76);

            bones.foot_r.getWorldPosition(tmpAnklePos);
            const rH = Math.max(0, tmpAnklePos.y - restAnkleHeight - rightSupportY);
            rightBootShadow.visible = true;
            rightBootShadow.position.set(tmpAnklePos.x, rightSupportY + 0.012, tmpAnklePos.z);
            rightBootShadow.rotation.y = facingYaw;
            rightBootShadow.scale.setScalar(1.0 + Math.min(0.6, rH * 1.4));
            rightBootShadow.material.opacity = THREE.MathUtils.clamp(0.76 - rH * 2.1, 0.08, 0.76);
          } else {
            leftBootShadow.visible = false;
            rightBootShadow.visible = false;
          }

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

          // 4. Decoupled Living Posture Layering:
          //    - Standing idle ONLY (`idleOnlyW`): natural hip-width contrapposto, soft left knee, relaxed arms & palms
          //      (fades cleanly to 0 during Walk, Run, and Gestures so mocap arm swing & gestures are NEVER clamped!)
          //    - Active Walk/Run ONLY (`moveOnlyW`): athletic run elbow drive, soft finger curl & organic stride ease
          const idleOnlyW = wIdle * groundScale * (1.0 - idleGestureW);
          const breath = Math.sin(gestureClock * 1.38);
          const coldHunch = THREE.MathUtils.clamp((weatherState?.rainStrength ?? 0) * 0.45 + (weatherState?.snowCover ?? 0) * 0.3, 0, 0.65);

          // Continuous chest breathing & subtle standing weight-shift (persists softly through gestures too!)
          if (loaded && wIdle * groundScale > 0.02) {
            const standAliveW = wIdle * groundScale;
            const slowShift = Math.sin(gestureClock * 0.42) * 0.024 + Math.sin(gestureClock * 0.19) * 0.014;
            const contrapposto = (0.026 + slowShift) * standAliveW;
            addWorldBoneRotation(bones.pelvis, tmpCharFwd, contrapposto);
            addWorldBoneRotation(bones.spine_01, tmpCharFwd, -contrapposto * 0.65);
            addWorldBoneRotation(bones.spine_02, tmpCharFwd, -contrapposto * 0.35);
            addWorldBoneRotation(bones.spine_01, tmpAxis, 0.022 * idleOnlyW + coldHunch * 0.035);
            addWorldBoneRotation(bones.spine_02, tmpAxis, 0.028 * idleOnlyW - breath * 0.018 * standAliveW + coldHunch * 0.045);
            addWorldBoneRotation(bones.spine_03, tmpAxis, -0.020 * idleOnlyW + breath * 0.012 * standAliveW);
            addWorldBoneRotation(bones.neck_01, tmpAxis, -0.026 * idleOnlyW);
          }

          if (loaded && idleOnlyW > 0.02) {
            // Natural hip-width idle stance + relaxed contrapposto left-knee ease (zero foot slide)
            const legAdduct = 0.042 * idleOnlyW;
            const kneeEase = (0.052 + Math.sin(gestureClock * 0.42) * 0.012) * idleOnlyW;
            addWorldBoneRotation(bones.thigh_l, tmpCharFwd, -legAdduct);
            addWorldBoneRotation(bones.foot_l, tmpCharFwd, legAdduct);
            addWorldBoneRotation(bones.thigh_r, tmpCharFwd, legAdduct);
            addWorldBoneRotation(bones.foot_r, tmpCharFwd, -legAdduct);

            addWorldBoneRotation(bones.thigh_l, tmpCharRight, kneeEase);
            addWorldBoneRotation(bones.calf_l, tmpCharRight, -kneeEase * 2.0);
            addWorldBoneRotation(bones.foot_l, tmpCharRight, kneeEase);

            // Relaxed standing arms alongside hips with inward-facing palms & curled fingers
            const armAdduct = 0.145 * idleOnlyW;
            const clavDrop = (0.060 - breath * 0.010) * idleOnlyW;
            const elbowRelax = 0.19 * idleOnlyW;
            const palmInward = 0.46 * idleOnlyW;
            const fingerRelax = 0.36 * idleOnlyW;

            addWorldBoneRotation(bones.clavicle_l, tmpCharFwd, -clavDrop);
            addWorldBoneRotation(bones.upperarm_l, tmpCharFwd, -armAdduct);
            addWorldBoneRotation(bones.upperarm_l, tmpCharRight, 0.032 * idleOnlyW);
            addWorldBoneRotation(bones.lowerarm_l, tmpCharRight, elbowRelax);
            addWorldBoneRotation(bones.lowerarm_l, tmpWorldUp, -palmInward * 0.65);
            addWorldBoneRotation(bones.hand_l, tmpWorldUp, -palmInward * 0.35);
            for (const fn of LEFT_FINGER_BONES) {
              addLocalBoneEuler(bones[fn], fingerRelax, 0, 0);
            }

            if (flashlightBlend < 0.85) {
              const rFree = 1.0 - flashlightBlend;
              addWorldBoneRotation(bones.clavicle_r, tmpCharFwd, clavDrop * rFree);
              addWorldBoneRotation(bones.upperarm_r, tmpCharFwd, armAdduct * rFree);
              addWorldBoneRotation(bones.upperarm_r, tmpCharRight, 0.022 * idleOnlyW * rFree);
              addWorldBoneRotation(bones.lowerarm_r, tmpCharRight, elbowRelax * 0.92 * rFree);
              addWorldBoneRotation(bones.lowerarm_r, tmpWorldUp, palmInward * 0.65 * rFree);
              addWorldBoneRotation(bones.hand_r, tmpWorldUp, palmInward * 0.35 * rFree);
              for (const fn of RIGHT_FINGER_BONES) {
                addLocalBoneEuler(bones[fn], fingerRelax * rFree, 0, 0);
              }
            }
          }

          // Active locomotion hand relaxation (keeps mocap Walk/Run elbow swing pure & un-clamped, with relaxed curled fingers!)
          if (loaded && wMove * groundScale > 0.02) {
            const moveFingerCurl = (wWalk * 0.22 + wRun * 0.44) * groundScale;
            for (const fn of LEFT_FINGER_BONES) {
              addLocalBoneEuler(bones[fn], moveFingerCurl, 0, 0);
            }
            if (flashlightBlend < 0.85) {
              const rFree = 1.0 - flashlightBlend;
              for (const fn of RIGHT_FINGER_BONES) {
                addLocalBoneEuler(bones[fn], moveFingerCurl * rFree, 0, 0);
              }
            }
          }

          // 5. Organic 2nd-Order Spring Head/Neck/Chest Looking + Coupled Cervical Roll + Calm Environmental Glance!
          const relLookYaw = shortestAngleDiff(facingYaw, camAimYawNow);
          const frontGate = 1.0 - THREE.MathUtils.smoothstep(Math.abs(relLookYaw), 1.45, 2.35);
          const turnLeadYaw = THREE.MathUtils.clamp(smoothTurnVel * 0.14 * wMove, -0.32, 0.32);
          const gestureYield = 1.0 - idleGestureW * 0.85;

          // Subtle calm ambient horizon gaze drift when standing still & camera hasn't moved recently
          const ambientCuriosityW =
            THREE.MathUtils.smoothstep(camIdleTimer, 2.0, 4.5) * wIdle * groundScale * gestureYield * (1.0 - flashlightBlend);
          const ambientYaw =
            (Math.sin(gestureClock * 0.37) * 0.11 + Math.sin(gestureClock * 0.17 + 1.2) * 0.07) * ambientCuriosityW;
          const ambientPitch =
            (Math.sin(gestureClock * 0.29 + 0.6) * 0.032 + Math.cos(gestureClock * 0.13) * 0.018) * ambientCuriosityW;

          const desiredLookYaw =
            THREE.MathUtils.clamp(relLookYaw * frontGate + turnLeadYaw, -0.92, 0.92) * gestureYield + ambientYaw;
          // Counter-pitch neck/head cleanly during walking/running forward lean so eyes stay level on the horizon!
          const horizonCounterPitch = (wWalk * 0.045 + wRun * 0.14) * groundScale;
          const desiredLookPitch =
            THREE.MathUtils.clamp(physicsState.viewPitch, -0.44, 0.42) * frontGate * gestureYield +
            horizonCounterPitch +
            ambientPitch;

          // Critically-damped 2nd-order head-inertia spring (eliminates robotic turret tracking!)
          const lookStiff = 42.0;
          const lookDamp = 12.2;
          lookYawVel += ((desiredLookYaw - smoothLookYaw) * lookStiff - lookYawVel * lookDamp) * delta;
          smoothLookYaw = THREE.MathUtils.clamp(smoothLookYaw + lookYawVel * delta, -1.05, 1.05);
          lookPitchVel += ((desiredLookPitch - smoothLookPitch) * lookStiff - lookPitchVel * lookDamp) * delta;
          smoothLookPitch = THREE.MathUtils.clamp(smoothLookPitch + lookPitchVel * delta, -0.52, 0.56);

          addWorldBoneRotation(bones.spine_02, tmpWorldUp, smoothLookYaw * 0.10);
          addWorldBoneRotation(bones.spine_03, tmpWorldUp, smoothLookYaw * 0.18);
          addWorldBoneRotation(bones.neck_01, tmpWorldUp, smoothLookYaw * 0.30);
          addWorldBoneRotation(bones.head, tmpWorldUp, smoothLookYaw * 0.42);
          // Natural human cervical counter-roll when looking sideways
          addWorldBoneRotation(bones.head, tmpCharFwd, -smoothLookYaw * 0.10);

          addWorldBoneRotation(bones.neck_01, tmpCharRight, smoothLookPitch * 0.36);
          addWorldBoneRotation(bones.head, tmpCharRight, smoothLookPitch * 0.58);
        }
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

      // Physical weight impulses on fence-vault launch/landing & hard cycling braking
      if (isVaultingNow && !wasVaulting) {
        cameraRig?.addWeightImpulse(0.05, -1.2);
      } else if (!isVaultingNow && wasVaulting) {
        cameraRig?.addWeightImpulse(0.08, -1.95);
      }
      wasVaulting = isVaultingNow;

      const isHardBrakingBike = Boolean(isRidingNow && (ridingBikeKinematics?.bio?.brakeMix ?? 0) > 0.45);
      if (isHardBrakingBike && !wasHardBrakingBike) {
        cameraRig?.addWeightImpulse(0.045, -1.15);
      }
      wasHardBrakingBike = isHardBrakingBike;

      // Visibility & Cinematic Steadicam Camera Rig
      const isThird = cameraMode === 'third';
      const reduceMotion = Boolean(physicsStep.reduceMotion);
      root.visible = isThird;
      if (!isThird || isRidingNow || isRidingBusNow) {
        leftBootShadow.visible = false;
        rightBootShadow.visible = false;
      }

      if (camera && cameraRig) {
        if (isRidingBusNow && ridingBusPose) {
          cameraRig.updateBusPassenger(delta, {
            busPose: ridingBusPose,
            cameraMode,
            viewYaw: physicsState.viewYaw,
            viewPitch: physicsState.viewPitch,
            reduceMotion,
            nowSec: gestureClock,
          });
        } else if (isThird) {
          cameraRig.updateThirdPerson(delta, {
            worldPos: wp,
            footY,
            viewYaw: physicsState.viewYaw,
            viewPitch: physicsState.viewPitch,
            speed: smoothSpeed,
            accel: smoothAccel,
            turnVel: smoothTurnVel,
            velX: physicsState.velocityXZ?.x ?? 0,
            velZ: physicsState.velocityXZ?.y ?? 0,
            isSlowWalk: Boolean(physicsStep.isSlowWalk),
            slopeGrade: physicsStep.slopeGrade ?? Math.tan(smoothSlopePitch),
            grounded: physicsStep.grounded,
            stridePhase,
            walkMix: wMove,
            runMix: wRun,
            landingSpring,
            vaulting: isVaultingNow,
            flashlightOn,
            isRidingBike: isRidingNow,
            bikeSpeed,
            bikeSteer,
            bikeBio: ridingBikeKinematics?.bio || null,
            dialogueTargetPos: cameraContext?.dialogueTargetPos || null,
            blockingContext: cameraContext?.blockingContext || null,
            reduceMotion,
          });
        } else {
          cameraRig.updateFirstPerson(delta, {
            viewYaw: physicsState.viewYaw,
            speed: smoothSpeed,
            grounded: physicsStep.grounded,
            stridePhase,
            runMix: wRun,
            landingSpring,
            isRidingBike: isRidingNow,
            bikeSpeed,
            bikeBio: ridingBikeKinematics?.bio || null,
            reduceMotion,
          });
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
    setRidingBus,
    isRidingBus: () => ridingBus,
    setQualityTier,
    triggerGesture,
    getActiveGesture: () => activeGestureName,
    setPoseAt,
    setVisible,
    resetCameraSmooth: (snapFov = null) => {
      beamInitialized = false;
      cameraRig?.reset(snapFov);
    },
    getFootTelemetry: () => {
      if (!loaded || !bones.foot_l || !bones.foot_r) return null;
      root.updateMatrixWorld(true);
      const lA = new THREE.Vector3();
      const rA = new THREE.Vector3();
      const lB = new THREE.Vector3();
      const rB = new THREE.Vector3();
      const pV = new THREE.Vector3();
      const hV = new THREE.Vector3();
      const lhV = new THREE.Vector3();
      const rhV = new THREE.Vector3();
      bones.foot_l.getWorldPosition(lA);
      bones.foot_r.getWorldPosition(rA);
      if (bones.ball_l) bones.ball_l.getWorldPosition(lB); else lB.copy(lA);
      if (bones.ball_r) bones.ball_r.getWorldPosition(rB); else rB.copy(rA);
      if (bones.pelvis) bones.pelvis.getWorldPosition(pV);
      if (bones.head) bones.head.getWorldPosition(hV);
      if (bones.hand_l) bones.hand_l.getWorldPosition(lhV);
      if (bones.hand_r) bones.hand_r.getWorldPosition(rhV);
      return {
        rootY: Math.round(root.position.y * 1000) / 1000,
        pelvisY: Math.round(pV.y * 1000) / 1000,
        headY: Math.round(hV.y * 1000) / 1000,
        leftHandY: Math.round(lhV.y * 1000) / 1000,
        rightHandY: Math.round(rhV.y * 1000) / 1000,
        leftHandDistToRail: Math.round(lhV.distanceTo(tmpVaultRailPos) * 1000) / 1000,
        rightHandDistToRail: Math.round(rhV.distanceTo(tmpVaultRailPos) * 1000) / 1000,
        pelvisDrop: Math.round(smoothIkPelvisDrop * 1000) / 1000,
        restAnkleHeight: Math.round(restAnkleHeight * 1000) / 1000,
        leftSoleY: Math.round((lA.y - restAnkleHeight) * 1000) / 1000,
        leftBallY: Math.round(lB.y * 1000) / 1000,
        leftSupportY: Math.round(smoothFootGroundL * 1000) / 1000,
        rightSoleY: Math.round((rA.y - restAnkleHeight) * 1000) / 1000,
        rightBallY: Math.round(rB.y * 1000) / 1000,
        rightSupportY: Math.round(smoothFootGroundR * 1000) / 1000,
      };
    },
    update,
  };
}
