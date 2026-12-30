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

/**
 * Generate non-degenerate dominant-axis box UVs for untextured GLB sub-meshes that lack TEXCOORD_0
 * (e.g., sculpted bob hair, baseball caps, backpacks, cycling helmets) so detail normal & albedo maps
 * sample cleanly without WebGPU derivative/UV artifacts. Leaves existing authored UVs untouched.
 */
function ensureBoxUvs(root, uvScale = 2.4) {
  if (!root) return;
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos || geom.getAttribute('uv')) return;
    const norm = geom.getAttribute('normal');
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ax = norm ? Math.abs(norm.getX(i)) : 0;
      const ay = norm ? Math.abs(norm.getY(i)) : 0;
      const az = norm ? Math.abs(norm.getZ(i)) : 1;
      if (ax >= ay && ax >= az) {
        uvs[i * 2] = z * uvScale;
        uvs[i * 2 + 1] = y * uvScale;
      } else if (ay > ax && ay > az) {
        uvs[i * 2] = x * uvScale;
        uvs[i * 2 + 1] = z * uvScale;
      } else {
        uvs[i * 2] = x * uvScale;
        uvs[i * 2 + 1] = y * uvScale;
      }
    }
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  });
}

/** Polish MakeHuman/MPFB2 character materials with true TSL 512px normal + albedo textures (skin, twill, wool, leather). */
export function polishCharacterMaterials(root, { keepFrustumCulled = true, wetnessUniform = null } = {}) {
  ensureBoxUvs(root, 2.4);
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
      // Preserve already-polished character materials on SkeletonUtils clones so sculpted GLB normalMaps
      // and authored roughness classifications are never stripped by a destructive second upgrade pass.
      if (m.userData?._charPbrPolished && !wetnessUniform) return m;

      const authoredRoughness = m.userData?._authoredRoughness ?? m.roughness ?? 0.90;
      const n = (m.name || '').toLowerCase();

      if (n.includes('short') || n.includes('hair')) {
        if (n.includes('bobhair')) {
          // Never force alphaTest on bobhair; give untextured sculpted hair subtle longitudinal strand grain.
          const sheenHex = m.color
            ? m.color.clone().lerp(new THREE.Color(0xc8beb2), 0.45).getHex()
            : 0xa89a8c;
          const hairMat = upgradeCharacterPbrMaterial(m, 'horse_coat', {
            detailScale: 3.2,
            albedoMix: 0.32,
            albedoBoost: 1.14,
            normalStrength: 0.40,
            roughness: 0.66,
            sheen: 0.18,
            sheenRoughness: 0.58,
            sheenColor: sheenHex,
            fuzzStrength: 0.05,
            rainDarken: 0.0,
            envMapIntensity: 0.46,
          });
          hairMat.userData._authoredRoughness = authoredRoughness;
          return hairMat;
        }
        m.side = THREE.DoubleSide;
        m.transparent = false;
        m.alphaTest = 0.36;
        m.depthWrite = true;
        m.roughness = 0.68;
        m.metalness = 0.0;
        m.envMapIntensity = 0.44;
        if (m.map) m.map.anisotropy = 8;
        if (m.normalMap) m.normalMap.anisotropy = 8;
        m.userData = {
          ...(m.userData || {}),
          _baseRoughness: 0.68,
          _authoredRoughness: authoredRoughness,
          _charPbrPolished: true,
        };
        m.needsUpdate = true;
        return m;
      }

      if (n.includes('eyebrow') || n.includes('eyelash')) {
        m.side = THREE.DoubleSide;
        m.transparent = true;
        m.alphaTest = 0.14;
        m.depthWrite = false;
        m.roughness = 0.78;
        m.envMapIntensity = 0.36;
        m.userData = {
          ...(m.userData || {}),
          _baseRoughness: 0.78,
          _authoredRoughness: authoredRoughness,
          _charPbrPolished: true,
        };
        m.needsUpdate = true;
        return m;
      }

      if (n.includes('high-poly') || n.includes('eye')) {
        // Moist corneal clearcoat eye material for natural catchlights at dialogue distance
        const eyeMat = new THREE.MeshPhysicalNodeMaterial({
          name: m.name || 'eye_cornea',
          color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
          map: m.map || null,
          alphaMap: m.alphaMap || null,
          normalMap: m.normalMap || null,
          side: m.side ?? THREE.FrontSide,
          transparent: true,
          opacity: m.opacity ?? 1.0,
          alphaTest: 0.05,
          depthWrite: m.depthWrite ?? true,
          roughness: 0.06,
          metalness: 0.02,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          envMapIntensity: 0.92,
        });
        if (eyeMat.map) eyeMat.map.anisotropy = 8;
        eyeMat.userData = {
          ...(m.userData || {}),
          _baseRoughness: 0.06,
          _authoredRoughness: authoredRoughness,
          _charPbrPolished: true,
        };
        return eyeMat;
      }

      if (n.includes('body') || n.includes('skin')) {
        const skinMat = upgradeCharacterPbrMaterial(m, 'skin_micro', {
          detailScale: 11.0,
          albedoMix: 0.24,
          albedoBoost: 1.02,
          normalStrength: 0.28,
          baseNormalScale: 0.42,
          roughness: 0.74,
          skinWarmth: 0.16,
          rainDarken: 0.0,
          envMapIntensity: 0.28,
        });
        skinMat.userData._authoredRoughness = authoredRoughness;
        return skinMat;
      }

      if (n.includes('glass') || n.includes('lens')) {
        const lensMat = new THREE.MeshPhysicalNodeMaterial({
          name: m.name || 'eyeglass_lens',
          color: m.color ? m.color.clone() : new THREE.Color(0xdde6ea),
          map: m.map || null,
          side: m.side ?? THREE.FrontSide,
          transparent: true,
          opacity: Math.max(m.opacity ?? 0.34, 0.26),
          depthWrite: false,
          roughness: 0.06,
          metalness: 0.04,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          envMapIntensity: 0.92,
        });
        lensMat.userData = {
          ...(m.userData || {}),
          _baseRoughness: 0.06,
          _authoredRoughness: authoredRoughness,
          _charPbrPolished: true,
        };
        return lensMat;
      }

      if (n.includes('watch') || n.includes('zipper') || n.includes('buckle') || n.includes('metal') || n.includes('frame')) {
        m.roughness = Math.max(authoredRoughness, 0.24);
        m.metalness = Math.max(m.metalness ?? 0.78, 0.68);
        m.envMapIntensity = 0.88;
        m.userData = {
          ...(m.userData || {}),
          _baseRoughness: m.roughness,
          _authoredRoughness: authoredRoughness,
          _charPbrPolished: true,
        };
        m.needsUpdate = true;
        return m;
      }

      if (n.includes('helmet')) {
        const helmetMat = new THREE.MeshPhysicalNodeMaterial({
          name: m.name || 'cycling_helmet',
          color: m.color ? m.color.clone() : new THREE.Color(0x1e242a),
          map: m.map || null,
          normalMap: m.normalMap || null,
          side: m.side ?? THREE.FrontSide,
          roughness: 0.30,
          metalness: 0.06,
          clearcoat: 0.55,
          clearcoatRoughness: 0.22,
          envMapIntensity: 0.82,
        });
        helmetMat.userData = {
          ...(m.userData || {}),
          _baseRoughness: 0.30,
          _authoredRoughness: authoredRoughness,
          _charPbrPolished: true,
        };
        return helmetMat;
      }

      if (n.includes('shoe') || n.includes('boot')) {
        const bootMat = upgradeCharacterPbrMaterial(m, 'leather_worn', {
          detailScale: 6.0,
          albedoMix: 0.58,
          albedoBoost: 1.24,
          normalStrength: 0.85,
          roughness: 0.54,
          metalness: 0.04,
          rainDarken: 0.18,
          wetnessUniform,
          envMapIntensity: 0.58,
        });
        bootMat.userData._authoredRoughness = authoredRoughness;
        return bootMat;
      }

      if (n.includes('scarf') || n.includes('beanie') || n.includes('knit') || n.includes('sweater') || n.includes('wool')) {
        const knitMat = upgradeCharacterPbrMaterial(m, 'knit_wool', {
          detailScale: 6.5,
          albedoMix: 0.60,
          albedoBoost: 1.24,
          normalStrength: 0.92,
          roughness: 0.92,
          sheen: 0.24,
          sheenRoughness: 0.88,
          fuzzStrength: 0.09,
          rainDarken: 0.24,
          wetnessUniform,
          envMapIntensity: 0.42,
        });
        knitMat.userData._authoredRoughness = authoredRoughness;
        return knitMat;
      }

      if (n.includes('jean') || n.includes('denim') || n.includes('trouser') || n.includes('pant')) {
        const denimMat = upgradeCharacterPbrMaterial(m, 'fabric_woven', {
          detailScale: 13.5,
          albedoMix: 0.62,
          albedoBoost: 1.28,
          albedoLift: 1.12,
          normalStrength: 0.88,
          roughness: 0.90,
          sheen: 0.18,
          sheenRoughness: 0.90,
          fuzzStrength: 0.06,
          rainDarken: 0.24,
          wetnessUniform,
          envMapIntensity: 0.44,
        });
        denimMat.userData._authoredRoughness = authoredRoughness;
        return denimMat;
      }

      if (n.includes('backpack') || n.includes('bag') || n.includes('pack') || n.includes('cap')) {
        const canvasMat = upgradeCharacterPbrMaterial(m, 'fabric_woven', {
          detailScale: 5.5,
          albedoMix: 0.52,
          albedoBoost: 1.24,
          albedoLift: 1.08,
          normalStrength: 0.82,
          roughness: 0.84,
          sheen: 0.16,
          sheenRoughness: 0.86,
          fuzzStrength: 0.07,
          rainDarken: 0.20,
          wetnessUniform,
          envMapIntensity: 0.46,
        });
        canvasMat.userData._authoredRoughness = authoredRoughness;
        return canvasMat;
      }

      if (
        n.includes('parka') ||
        n.includes('windbreaker') ||
        n.includes('shell') ||
        n.includes('rain') ||
        (n.includes('jacket') && authoredRoughness < 0.65)
      ) {
        const shellMat = upgradeCharacterPbrMaterial(m, 'fabric_woven', {
          detailScale: 15.0,
          albedoMix: 0.40,
          albedoBoost: 1.22,
          albedoLift: 1.06,
          normalStrength: 0.58,
          roughness: 0.64,
          sheen: 0.16,
          sheenRoughness: 0.68,
          fuzzStrength: 0.04,
          rainDarken: 0.14,
          wetnessUniform,
          envMapIntensity: 0.56,
        });
        shellMat.userData._authoredRoughness = authoredRoughness;
        return shellMat;
      }

      // Every wool coat, heavy jacket, blazer & shirt gets crisp woven twill normal + grazing micro-fuzz!
      const coatMat = upgradeCharacterPbrMaterial(m, 'fabric_woven', {
        detailScale: 10.5,
        albedoMix: 0.60,
        albedoBoost: 1.28,
        albedoLift: 1.06,
        normalStrength: 0.84,
        roughness: 0.88,
        sheen: 0.22,
        sheenRoughness: 0.88,
        fuzzStrength: 0.12,
        rainDarken: 0.24,
        wetnessUniform,
        envMapIntensity: 0.44,
      });
      coatMat.userData._authoredRoughness = authoredRoughness;
      return coatMat;
    });
    obj.material = isArray ? upgraded : upgraded[0];
  });
}

/** Enable shadow casting & receiving, add real normal/albedo grain to untextured GLB surfaces, and compute bounding box. */
function prepareStaticAsset(gltf) {
  gltf.scene.updateMatrixWorld(true);
  ensureBoxUvs(gltf.scene, 1.0);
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
      if (m.map) m.map.anisotropy = 8;
      if (m.normalMap) m.normalMap.anisotropy = 8;
      const n = (m.name || '').toLowerCase();
      const isGlass = Boolean(m.transparent || n.includes('glass') || n.includes('window') || n.includes('lens'));
      const isAnimalEye = n.includes('iris') || n === 'm_eye';
      const isTeeth = n.includes('teeth') || n.includes('tooth');
      const isCarPaint =
        (m.metalness ?? 0) > 0.35 ||
        n.includes('paint') ||
        n.includes('chrome') ||
        n.includes('rim') ||
        n.startsWith('bsag_') ||
        n.startsWith('bus_gloss') ||
        n.startsWith('bus_roof') ||
        n.startsWith('bus_cabin') ||
        n.startsWith('bus_grab') ||
        n.startsWith('bus_amber') ||
        n.startsWith('bus_headlight') ||
        n.startsWith('bus_taillight');
      if (m.transparent && m.opacity < 0.18 && m.transmission === 0) {
        m.opacity = 0.35;
      }
      if (isAnimalEye) {
        m.roughness = 0.08;
        m.metalness = 0.02;
        m.envMapIntensity = 0.88;
      } else if (isTeeth) {
        m.roughness = 0.34;
        m.metalness = 0.0;
        m.envMapIntensity = 0.52;
      } else if (!isGlass) {
        if (isCarPaint) {
          m.roughness = Math.max(m.roughness ?? 0.24, 0.20);
          m.envMapIntensity = Math.min(Math.max(m.envMapIntensity ?? 0.90, 0.82), 1.0);
        } else {
          m.roughness = Math.max(m.roughness ?? 0.66, 0.54);
          m.envMapIntensity = Math.min(Math.max(m.envMapIntensity ?? 0.64, 0.54), 0.82);
          if (!m.map && !m.normalMap) {
            const pick = n.includes('wood') || n.includes('plank') || n.includes('slat')
              ? woodTex
              : n.includes('metal') || n.includes('steel') || n.includes('iron')
                ? metalTex
                : grainTex;
            m.map = pick.map;
            m.normalMap = pick.normalMap;
            m.normalScale = new THREE.Vector2(0.45, 0.45);
            m.roughnessMap = pick.roughnessMap;
          }
        }
      } else {
        m.envMapIntensity = Math.min(Math.max(m.envMapIntensity ?? 0.92, 0.85), 1.0);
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
