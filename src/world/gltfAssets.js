import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ensureMeshUvs } from '../engine/meshBatcher.js';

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

/** Polish MakeHuman/MPFB2 character materials (hair alphaTest, eyelashes, skin, wool). */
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

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      const n = (m.name || '').toLowerCase();
      if (n.includes('short') || n.includes('hair')) {
        if (!n.includes('bobhair')) {
          m.side = THREE.DoubleSide;
          m.transparent = false;
          m.alphaTest = 0.36;
          m.depthWrite = true;
        }
        m.roughness = 0.56;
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
      } else if (n.includes('beanie') || n.includes('scarf')) {
        m.roughness = 0.90;
        m.metalness = 0.0;
        m.envMapIntensity = 0.48;
      }
      m.needsUpdate = true;
    }
  });
}

/** Enable shadow casting & receiving and compute bounding box on static GLTF assets. */
function prepareStaticAsset(gltf) {
  gltf.scene.updateMatrixWorld(true);
  ensureMeshUvs(gltf.scene);
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      // Guard against overly dark or fully transparent glass looking missing under outdoor sky
      if (m.transparent && m.opacity < 0.18 && m.transmission === 0) {
        m.opacity = 0.35;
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
