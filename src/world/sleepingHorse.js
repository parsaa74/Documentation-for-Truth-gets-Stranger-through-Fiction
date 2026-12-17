import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TOWER_ROTATION, towerLocalToWorld } from '../config/site.js';

/**
 * Loads the calm sleeping glossy-black thoroughbred (`assets/models/sleeping-horse.glb`),
 * composed in quiet lateral recumbency in the sunlit meadow grass as a living,
 * gently breathing homage to Steve McQueen's "Running Thunder" (2007).
 */
export function createSleepingHorseSystem(scene, terrainSystem, renderer = null) {
  const root = new THREE.Group();
  root.name = 'Calm sleeping black horse (Running Thunder opening tableau)';
  scene.add(root);

  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() || 8;

  // Place on a wide-open, unobstructed sunlit infield meadow patch well inside the inner rail
  // so the background behind the sleeping horse is pure swaying meadow, distant trees & sky!
  const worldAnchor = towerLocalToWorld(32.0, 0, -74.0);
  const groundY = terrainSystem.sampleTerrainHeight(worldAnchor.x, worldAnchor.z);

  // Align horse gently angled across the right-center foreground of the opening composition
  // (spine roughly parallel to the distant grandstand, belly & folded legs softly facing the opening camera!)
  const yaw = TOWER_ROTATION + 0.16;
  root.position.set(worldAnchor.x, groundY + 0.015, worldAnchor.z);

  // Conform sleeping horse smoothly to the real surveyed DGM1 meadow slope
  const fwdX = Math.cos(yaw);
  const fwdZ = -Math.sin(yaw);
  const sideX = Math.sin(yaw);
  const sideZ = Math.cos(yaw);
  const hHead = terrainSystem.sampleTerrainHeight(worldAnchor.x + fwdX * 1.0, worldAnchor.z + fwdZ * 1.0);
  const hTail = terrainSystem.sampleTerrainHeight(worldAnchor.x - fwdX * 1.0, worldAnchor.z - fwdZ * 1.0);
  const hBack = terrainSystem.sampleTerrainHeight(worldAnchor.x - sideX * 0.8, worldAnchor.z - sideZ * 0.8);
  const hBelly = terrainSystem.sampleTerrainHeight(worldAnchor.x + sideX * 0.8, worldAnchor.z + sideZ * 0.8);
  const slopeAlongSpine = Math.atan2(hHead - hTail, 2.0);
  const slopeAcrossFlank = Math.atan2(hBack - hBelly, 1.6);

  root.rotation.order = 'YXZ';
  root.rotation.set(-slopeAcrossFlank * 0.85, yaw, slopeAlongSpine * 0.85);

  // Soft dark grass-nestled contact AO shadow beneath the resting flank, neck, and folded legs
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 256;
  shadowCanvas.height = 256;
  const sctx = shadowCanvas.getContext('2d');
  sctx.clearRect(0, 0, 256, 256);
  const gBody = sctx.createRadialGradient(128, 124, 18, 128, 128, 118);
  gBody.addColorStop(0, 'rgba(6, 10, 7, 0.72)');
  gBody.addColorStop(0.55, 'rgba(6, 10, 7, 0.36)');
  gBody.addColorStop(1, 'rgba(6, 10, 7, 0.0)');
  sctx.fillStyle = gBody;
  sctx.fillRect(0, 0, 256, 256);
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.95, 2.15),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0.05, 0.025, 0.04);
  root.add(contactShadow);

  const morphMeshes = [];
  let loaded = false;

  const loader = new GLTFLoader();
  loader.load(
    './assets/models/sleeping-horse.glb',
    (gltf) => {
      const model = gltf.scene;
      model.name = 'SleepingHorse_GLB';
      model.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;

        if (obj.morphTargetDictionary && obj.morphTargetInfluences) {
          morphMeshes.push({
            mesh: obj,
            iBreath: obj.morphTargetDictionary.BreathInhale ?? -1,
            iEar: obj.morphTargetDictionary.EarFlick ?? -1,
            iTail: obj.morphTargetDictionary.TailRelax ?? -1,
          });
        }

        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          if (m.map) m.map.anisotropy = maxAniso;
          if (m.normalMap) m.normalMap.anisotropy = maxAniso;
          const n = (m.name || '').toLowerCase();
          if (n.includes('hair')) {
            m.side = THREE.DoubleSide;
            m.transparent = false;
            m.alphaTest = 0.28;
            m.depthWrite = true;
            m.roughness = 0.48;
            m.metalness = 0.0;
            m.envMapIntensity = 0.65;
          } else if (n.includes('body')) {
            // Sleek sunlit velvety obsidian-black coat catching warm afternoon sky & grass bounce
            m.roughness = 0.42;
            m.metalness = 0.0;
            m.envMapIntensity = 0.78;
            if (m.normalScale) m.normalScale.set(0.55, 0.55);
          } else if (n.includes('eye')) {
            m.roughness = 0.08;
            m.metalness = 0.02;
          }
          m.needsUpdate = true;
        }
      });

      root.add(model);
      loaded = true;
    },
    undefined,
    (err) => {
      console.error('Failed to load sleeping-horse.glb:', err);
    }
  );

  // Organic deep-sleep animation state (slow peaceful breath, rare calm ear twitch, wind-draped tail)
  let nextEarTime = 6.5;
  let earStart = -10;

  function update(nowSec, weatherState = null) {
    if (!loaded || morphMeshes.length === 0) return;

    // Slow calm equine lateral-recumbency sleep breath (~7.4 s cycle: gentle inhale, soft pause, long exhale)
    const cycleT = (nowSec / 7.4) % 1.0;
    let breath = 0;
    if (cycleT < 0.36) {
      // Slow smooth inhale (0 -> 1)
      const u = cycleT / 0.36;
      breath = 0.5 - 0.5 * Math.cos(u * Math.PI);
    } else if (cycleT < 0.46) {
      // Tranquil fullness pause at top of breath
      breath = 1.0;
    } else if (cycleT < 0.88) {
      // Long peaceful exhale (1 -> 0)
      const u = (cycleT - 0.46) / 0.42;
      breath = 0.5 + 0.5 * Math.cos(u * Math.PI);
    } else {
      breath = 0.0;
    }
    // Subtle natural breath-depth variation over longer periods
    const breathDepth = 0.84 + 0.16 * Math.sin(nowSec * 0.11);
    const breathVal = breath * breathDepth;

    // Rare calm sleeping ear micro-twitch every ~10–15 seconds
    if (nowSec >= nextEarTime) {
      earStart = nowSec;
      nextEarTime = nowSec + 10.5 + ((Math.sin(nowSec * 1.73) * 0.5 + 0.5) * 5.5);
    }
    let earVal = 0;
    const earAge = nowSec - earStart;
    if (earAge >= 0 && earAge < 0.65) {
      earVal = Math.sin((earAge / 0.65) * Math.PI) ** 1.6 * 0.72;
    }

    // Gentle wind-synchronized tail & mane whisper
    const windStrength = Math.min(1.5, (weatherState?.windSpeedKmh ?? 16) / 22);
    const tailVal =
      (0.32 + 0.28 * Math.sin(nowSec * 0.72) + 0.14 * Math.sin(nowSec * 1.65)) *
      (0.55 + 0.45 * windStrength);

    for (const entry of morphMeshes) {
      const inf = entry.mesh.morphTargetInfluences;
      if (entry.iBreath >= 0) inf[entry.iBreath] = breathVal;
      if (entry.iEar >= 0) inf[entry.iEar] = earVal;
      if (entry.iTail >= 0) inf[entry.iTail] = Math.max(0, Math.min(1, tailVal));
    }
  }

  /**
   * Compute the exact low, contemplative, painterly "Running Thunder" (2007) camera framing:
   * camera sits low inside the wind-blown grass looking across the calm sleeping black horse,
   * shifted subtly so the horse anchors the center-right two-thirds while the left opening menu stays uncluttered!
   */
  function getOpeningCameraFrame() {
    // Local offsets in horse space:
    //   +X = head direction, -X = tail direction
    //   +Z = belly/folded legs side (camera side in Three.js Y-up!), -Z = dorsal mane side
    // Wait: Blender +Y (dorsal) -> glTF -Z; Blender -Y (belly/legs) -> glTF +Z; Blender +X (head) -> glTF +X!
    // Put camera slightly forward-left of the horse's belly side (+Z, slightly -X) looking toward the horse's right-center flank & head
    // so the horse sits gracefully in the CENTER-RIGHT of the viewport, cleanly away from the left side menu!
    // Position camera low inside the sunlit grass on the horse's belly/legs 3/4 front side (+Z, slight +X)
    // aiming left of center (-X) so the entire horse (tail -> glossy black flank -> peaceful sleeping head)
    // anchors the right-center two-thirds cleanly away from the left menu, with pure meadow & trees behind it!
    const localCam = new THREE.Vector3(0.45, 0.98, 4.55);
    const localTarget = new THREE.Vector3(-0.68, 0.36, 0.05);
    // Transform through horse yaw around worldAnchor
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toWorld = (v) => {
      const wx = worldAnchor.x + v.x * cosY + v.z * sinY;
      const wz = worldAnchor.z - v.x * sinY + v.z * cosY;
      const wy = terrainSystem.sampleTerrainHeight(wx, wz) + v.y;
      return new THREE.Vector3(wx, wy, wz);
    };
    return {
      position: toWorld(localCam),
      target: toWorld(localTarget),
    };
  }

  return {
    root,
    worldPosition: worldAnchor.clone().setY(groundY),
    isLoaded: () => loaded,
    getOpeningCameraFrame,
    update,
  };
}
