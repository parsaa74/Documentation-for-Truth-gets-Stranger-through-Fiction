import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const FOOT_OFFSET = 0.90; // Matches worldPhysics CAPSULE_HALF_HEIGHT + CAPSULE_RADIUS

/**
 * Loads the realistic rigged & animated Blender character (`assets/models/character/visitor.glb`)
 * with Idle, Walk, Run, and Jump skeletal AnimationClips, smooth animation crossfading,
 * contact shadow, and over-the-shoulder 3rd-person / switchable 1st-person camera controller.
 */
export function createCharacterSystem(scene, terrainSystem) {
  const root = new THREE.Group();
  root.name = 'Blender realistic playable character';
  scene.add(root);

  // Soft ground contact shadow directly beneath the shoes so feet feel genuinely planted on turf & asphalt
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  const sctx = shadowCanvas.getContext('2d');
  const sgrad = sctx.createRadialGradient(64, 64, 8, 64, 64, 58);
  sgrad.addColorStop(0, 'rgba(5, 8, 6, 0.56)');
  sgrad.addColorStop(0.55, 'rgba(5, 8, 6, 0.24)');
  sgrad.addColorStop(1, 'rgba(5, 8, 6, 0.0)');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 128, 128);
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.88, 0.88),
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

  let model = null;
  let mixer = null;
  const actions = new Map();
  let activeActionName = null;
  let loaded = false;

  let facingYaw = 0;
  let cameraMode = 'third'; // 'third' | 'first'
  const smoothCamPos = new THREE.Vector3();
  const smoothCamTarget = new THREE.Vector3();
  let camInitialized = false;

  const loader = new GLTFLoader();
  loader.load(
    './assets/models/character/visitor.glb',
    (gltf) => {
      model = gltf.scene;
      model.name = 'Visitor_Blender_Character';
      model.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false; // Never cull skinned mesh when bones animate near camera

        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          const n = (m.name || '').toLowerCase();
          if (n.includes('short') || n.includes('hair')) {
            m.side = THREE.DoubleSide;
            m.transparent = false;
            m.alphaTest = 0.36;
            m.roughness = 0.72;
            m.depthWrite = true;
          } else if (n.includes('eyebrow') || n.includes('eyelash')) {
            m.side = THREE.DoubleSide;
            m.transparent = true;
            m.alphaTest = 0.14;
            m.depthWrite = false;
            m.roughness = 0.78;
          } else if (n.includes('high-poly') || n.includes('eye')) {
            m.transparent = true;
            m.alphaTest = 0.05;
            m.roughness = 0.06;
            m.metalness = 0.02;
          } else if (n.includes('body')) {
            m.roughness = 0.56;
            m.metalness = 0.0;
          } else if (n.includes('shoe')) {
            m.roughness = 0.40;
            m.metalness = 0.04;
          } else if (n.includes('casualsuit') || n.includes('suit')) {
            m.roughness = 0.86;
            m.metalness = 0.0;
          }
          m.needsUpdate = true;
        }
      });

      root.add(model);
      mixer = new THREE.AnimationMixer(model);

      for (const clip of gltf.animations || []) {
        const act = mixer.clipAction(clip);
        if (clip.name === 'Jump') {
          act.setLoop(THREE.LoopOnce, 1);
          act.clampWhenFinished = true;
        } else {
          act.setLoop(THREE.LoopRepeat, Infinity);
        }
        actions.set(clip.name, act);
      }

      playAction('Idle', 0.01);
      loaded = true;
    },
    undefined,
    (err) => {
      console.error('Failed to load Blender character visitor.glb:', err);
    }
  );

  function playAction(name, fadeDuration = 0.22) {
    if (!mixer || !actions.has(name) || activeActionName === name) return;
    const next = actions.get(name);
    const prev = activeActionName ? actions.get(activeActionName) : null;
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next) {
      prev.crossFadeTo(next, fadeDuration, false);
    }
    activeActionName = name;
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

  function shortestAngleDiff(a, b) {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
  }

  const desiredCamPos = new THREE.Vector3();
  const desiredCamTarget = new THREE.Vector3();

  /**
   * Update Blender character transform, skeletal animation blending, and 3rd-person follow camera.
   * @param {number} delta
   * @param {object|null} physicsStep - return value of physics.step(...) when exploring on foot
   * @param {object} physicsState - physics.state (yaw, pitch, viewYaw, viewPitch, velocityXZ)
   * @param {THREE.PerspectiveCamera|null} camera - camera to drive when active & in 3rd-person
   * @param {boolean} isTitleScreen - when true, keep character calmly breathing in Idle without moving camera
   */
  function update(delta, physicsStep, physicsState, camera = null, isTitleScreen = false) {
    if (isTitleScreen) {
      root.visible = true;
      playAction('Idle', 0.3);
      if (mixer) mixer.update(delta);
      camInitialized = false;
      return;
    }

    if (physicsStep) {
      const wp = physicsStep.worldPos;
      const footY = wp.y - FOOT_OFFSET;
      root.position.set(wp.x, footY, wp.z);

      const vx = physicsState.velocityXZ.x;
      const vz = physicsState.velocityXZ.y;
      const speed = physicsStep.speed;

      // Turn character smoothly in direction of travel (Blender export_yup faces +Z!)
      if (speed > 0.14) {
        const targetYaw = Math.atan2(vx, vz);
        facingYaw += shortestAngleDiff(facingYaw, targetYaw) * (1 - Math.exp(-delta * 11));
      } else if (cameraMode === 'first') {
        facingYaw = physicsState.viewYaw + Math.PI;
      }
      root.rotation.set(0, facingYaw, 0);

      // Select & scale skeletal animation clip
      if (!physicsStep.grounded) {
        playAction('Jump', 0.12);
      } else if (speed > 3.6) {
        playAction('Run', 0.20);
        const runAct = actions.get('Run');
        if (runAct) runAct.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 5.2, 0.82, 1.48));
      } else if (speed > 0.14) {
        playAction('Walk', 0.22);
        const walkAct = actions.get('Walk');
        if (walkAct) walkAct.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 1.75, 0.65, 1.55));
      } else {
        playAction('Idle', 0.28);
        const idleAct = actions.get('Idle');
        if (idleAct) idleAct.setEffectiveTimeScale(1.0);
      }

      // Visibility: full realistic character in 3rd-person, hidden in 1st-person so camera never clips inside head
      root.visible = cameraMode === 'third';

      // Over-the-shoulder 3rd-person chase camera with smooth damping & terrain clearance
      if (camera && cameraMode === 'third') {
        const yaw = physicsState.viewYaw;
        const pitch = THREE.MathUtils.clamp(physicsState.viewPitch, -0.68, 0.52);
        const sprintPull = THREE.MathUtils.smoothstep(speed, 2.2, 6.2) * 0.65;
        const dist = 3.25 + sprintPull;

        const fwdX = -Math.sin(yaw);
        const fwdZ = -Math.cos(yaw);
        const rightX = Math.cos(yaw);
        const rightZ = -Math.sin(yaw);

        const shoulderOffset = 0.42;
        const headY = footY + 1.54;
        desiredCamTarget.set(
          wp.x + rightX * shoulderOffset + fwdX * 1.4,
          headY + Math.sin(pitch) * 1.15,
          wp.z + rightZ * shoulderOffset + fwdZ * 1.4
        );

        const horizDist = Math.cos(pitch) * dist;
        const vertOffset = -Math.sin(pitch) * dist;
        let cx = wp.x - fwdX * horizDist + rightX * shoulderOffset;
        let cz = wp.z - fwdZ * horizDist + rightZ * shoulderOffset;
        const groundAtCam = terrainSystem.sampleTerrainHeight(cx, cz);
        const cy = Math.max(groundAtCam + 0.42, headY + 0.14 + vertOffset);
        desiredCamPos.set(cx, cy, cz);

        if (!camInitialized) {
          smoothCamPos.copy(desiredCamPos);
          smoothCamTarget.copy(desiredCamTarget);
          camInitialized = true;
        } else {
          const kPos = 1 - Math.exp(-delta * 13);
          const kTgt = 1 - Math.exp(-delta * 16);
          smoothCamPos.lerp(desiredCamPos, kPos);
          smoothCamTarget.lerp(desiredCamTarget, kTgt);
        }

        camera.position.copy(smoothCamPos);
        camera.lookAt(smoothCamTarget);

        const targetFov = 50 + THREE.MathUtils.smoothstep(speed, 2.4, 6.4) * 8;
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-delta * 8));
          camera.updateProjectionMatrix();
        }
      }
    } else {
      playAction('Idle', 0.3);
      camInitialized = false;
    }

    if (mixer) mixer.update(delta);
  }

  return {
    root,
    isLoaded: () => loaded,
    getCameraMode: () => cameraMode,
    setCameraMode,
    setPoseAt,
    setVisible,
    resetCameraSmooth: () => {
      camInitialized = false;
    },
    update,
  };
}
