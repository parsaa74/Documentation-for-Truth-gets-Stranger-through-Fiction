import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ensureMeshUvs } from '../engine/meshBatcher.js';
import { getPbrTextureSet, upgradeCharacterPbrMaterial } from '../engine/pbrTextures.js';

/**
 * Shared Draco-enabled GLTF 2.0 asset loader & cache for 2026 Bremen vehicles,
 * bikes, EV chargers, animals, and photorealistic rigged MakeHuman/MPFB2 NPCs.
 *
 * Uses the local WASM Draco decoder vendored at `./vendor/draco/` so the app
 * works 100% offline / on GitHub Pages without external CDN requests.
 */

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./vendor/draco/');

const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

const cache = new Map();

/** Polish MakeHuman/MPFB2 character materials with true TSL 512px normal + albedo textures (skin, twill, wool, leather). */
export function polishCharacterMaterials(root, { keepFrustumCulled = true } = {}) {
  ensureMeshUvs(root);

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (keepFrustumCulled && obj.geometry) {
      if (!obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
      if (obj.geometry.boundingSphere && obj.isSkinnedMesh) {
        obj.geometry.boundingSphere.radius = Math.max(obj.geometry.boundingSphere.radius, 2.2);
      }
      obj.frustumCulled = true;
    } else {
      obj.frustumCulled = false;
    }

    const isArray = Array.isArray(obj.material);
    const mats = isArray ? obj.material : [obj.material];
    const upgraded = mats.map((m) => {
      if (!m) return m;
      const n = (m.name || '').toLowerCase();
      if (n.includes('short') || n.includes('hair')) {
        if (!n.includes('bobhair')) {
          m.side = THREE.DoubleSide;
          m.transparent = false;
          m.alphaTest = 0.36;
          m.depthWrite = true;
        }
        m.roughness = 0.86;
        m.metalness = 0.0;
        m.envMapIntensity = 0.16;
        m.needsUpdate = true;
        return m;
      }
      if (n.includes('eyebrow') || n.includes('eyelash')) {
        m.side = THREE.DoubleSide;
        m.transparent = true;
        m.alphaTest = 0.14;
        m.depthWrite = false;
        m.roughness = 0.86;
        m.envMapIntensity = 0.14;
        m.needsUpdate = true;
        return m;
      }
      if (n.includes('high-poly') || n.includes('eye')) {
        m.transparent = true;
        m.alphaTest = 0.05;
        m.roughness = 0.08;
        m.metalness = 0.02;
        m.envMapIntensity = 0.45;
        m.needsUpdate = true;
        return m;
      }
      if (n.includes('body') || n.includes('skin')) {
        return upgradeCharacterPbrMaterial(m, 'skin_micro', {
          detailScale: 11.0,
          albedoMix: 0.24,
          albedoBoost: 1.09,
          normalStrength: 0.32,
          baseNormalScale: 0.40,
          roughness: 0.80,
          envMapIntensity: 0.14,
        });
      }
      if (n.includes('shoe') || n.includes('boot')) {
        return upgradeCharacterPbrMaterial(m, 'leather_worn', {
          detailScale: 6.0,
          albedoMix: 0.62,
          albedoBoost: 1.28,
          normalStrength: 1.2,
          roughness: 0.72,
          metalness: 0.04,
          envMapIntensity: 0.20,
        });
      }
      if (n.includes('scarf') || n.includes('beanie') || n.includes('knit') || n.includes('sweater') || n.includes('wool')) {
        return upgradeCharacterPbrMaterial(m, 'knit_wool', {
          detailScale: 6.5,
          albedoMix: 0.64,
          albedoBoost: 1.28,
          normalStrength: 1.32,
          roughness: 0.95,
          sheen: 0.20,
          envMapIntensity: 0.15,
        });
      }
      // Every coat, jacket, blazer, trouser & shirt gets crisp woven twill normal + albedo texture!
      return upgradeCharacterPbrMaterial(m, 'fabric_woven', {
        detailScale: 10.5,
        albedoMix: 0.66,
        albedoBoost: 1.32,
        normalStrength: 1.18,
        roughness: 0.93,
        sheen: 0.16,
        envMapIntensity: 0.16,
      });
    });
    obj.material = isArray ? upgraded : upgraded[0];
  });
}

/** Enable shadow casting & receiving, add real normal/albedo grain to untextured GLB surfaces, and compute bounding box. */
function prepareStaticAsset(gltf) {
  gltf.scene.updateMatrixWorld(true);
  ensureMeshUvs(gltf.scene);
  const woodTex = getPbrTextureSet('wood_weathered', 2, 2, 8);
  const grainTex = getPbrTextureSet('concrete_paver', 2, 2, 8);
  const metalTex = getPbrTextureSet('metal_weathered', 2, 2, 8);
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      const n = (m.name || '').toLowerCase();
      const isGlass = Boolean(m.transparent || n.includes('glass') || n.includes('window') || n.includes('lens'));
      const isCarPaint = (m.metalness ?? 0) > 0.35 || n.includes('paint') || n.includes('chrome') || n.includes('rim');
      if (m.transparent && m.opacity < 0.18 && m.transmission === 0) {
        m.opacity = 0.35;
      }
      if (!isGlass) {
        if (isCarPaint) {
          m.roughness = Math.max(m.roughness ?? 0.34, 0.30);
          m.envMapIntensity = Math.min(m.envMapIntensity ?? 1.0, 0.42);
        } else {
          m.roughness = Math.max(m.roughness ?? 0.84, 0.82);
          m.envMapIntensity = Math.min(m.envMapIntensity ?? 1.0, 0.22);
          if (!m.map && !m.normalMap) {
            const pick = n.includes('wood') || n.includes('plank') || n.includes('slat')
              ? woodTex
              : n.includes('metal') || n.includes('steel') || n.includes('iron')
                ? metalTex
                : grainTex;
            m.map = pick.map;
            m.normalMap = pick.normalMap;
            m.normalScale = new THREE.Vector2(0.85, 0.85);
            m.roughnessMap = pick.roughnessMap;
          }
        }
      } else {
        m.envMapIntensity = Math.min(m.envMapIntensity ?? 1.0, 0.50);
      }
      m.needsUpdate = true;
    }
  });
  const box = new THREE.Box3().setFromObject(gltf.scene);
  const size = new THREE.Vector3();
  box.getSize(size);
  gltf.userData = { ...(gltf.userData || {}), bbox: box, size };
  return gltf;
}

/**
 * Load & cache a GLB asset (deduplicating parallel requests).
 * Returns Promise<GLTF> with `.userData.bbox` and `.userData.size` precomputed.
 */
export function loadCachedGltf(url, { isCharacter = false } = {}) {
  if (cache.has(url)) return cache.get(url);
  const promise = new Promise((resolve, reject) => {
    gltfLoader.load(
      url,
      (gltf) => {
        if (isCharacter) {
          polishCharacterMaterials(gltf.scene);
        } else {
          prepareStaticAsset(gltf);
        }
        resolve(gltf);
      },
      undefined,
      (err) => {
        console.warn(`[gltfAssets] Failed to load ${url}:`, err);
        reject(err);
      }
    );
  });
  cache.set(url, promise);
  return promise;
}

/** Clone a static GLB scene (sharing geometry & textures for low GPU memory). */
export function cloneStaticGltf(gltf) {
  const clone = gltf.scene.clone(true);
  clone.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  return clone;
}

/** Clone a rigged SkinnedMesh GLB character safely with independent skeleton & AnimationMixer. */
export function cloneSkinnedGltf(gltf) {
  const clone = SkeletonUtils.clone(gltf.scene);
  polishCharacterMaterials(clone);
  return clone;
}

/**
 * Create an instanced group from a static GLB and an array of world placement transforms
 * `{ x, y, z, yaw?, scale?, matrix? }`. Preserves every sub-mesh local transform inside
 * the GLB while collapsing N identical clones into 1 InstancedMesh per GLB sub-mesh.
 */
export function createInstancedGltfGroup(gltf, placements, options = {}) {
  const {
    name = 'InstancedGltfGroup',
    castShadow = false,
    receiveShadow = true,
    groundFlush = false,
  } = options;

  const group = new THREE.Group();
  group.name = name;
  if (!gltf?.scene || !Array.isArray(placements) || placements.length === 0) {
    return group;
  }

  gltf.scene.updateMatrixWorld(true);
  const rootInv = gltf.scene.matrixWorld.clone().invert();
  const minYOffset = groundFlush && Number.isFinite(gltf.userData?.bbox?.min?.y) ? -gltf.userData.bbox.min.y : 0;

  const subMeshes = [];
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || !obj.material) return;
    const localMat = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
    if (minYOffset !== 0) {
      localMat.premultiply(new THREE.Matrix4().makeTranslation(0, minYOffset, 0));
    }
    subMeshes.push({ geometry: obj.geometry, material: obj.material, localMat });
  });

  const placementMat = new THREE.Matrix4();
  const finalMat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3(1, 1, 1);
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  for (const sub of subMeshes) {
    const inst = new THREE.InstancedMesh(sub.geometry, sub.material, placements.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = receiveShadow;
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      if (p.matrix) {
        placementMat.copy(p.matrix);
      } else {
        pos.set(p.x || 0, p.y || 0, p.z || 0);
        euler.set(p.rotX || 0, p.yaw || p.rotY || 0, p.rotZ || 0, 'YXZ');
        quat.setFromEuler(euler);
        const s = p.scale ?? 1;
        scl.set(s, s, s);
        placementMat.compose(pos, quat, scl);
      }
      finalMat.multiplyMatrices(placementMat, sub.localMat);
      inst.setMatrixAt(i, finalMat);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    group.add(inst);
  }

  return group;
}
