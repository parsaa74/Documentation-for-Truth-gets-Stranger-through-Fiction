import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Normalize a BufferGeometry so it has consistent position, normal, and uv attributes
 * suitable for `mergeGeometries` and Three.js WebGPU TSL materials (prevents
 * `THREE.AttributeNode: Vertex attribute "uv" not found` warnings).
 */
export function normalizeGeometryForBatch(sourceGeo, transformMatrix) {
  const g = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  if (transformMatrix) {
    g.applyMatrix4(transformMatrix);
  }
  const posAttr = g.getAttribute('position');
  if (!posAttr || posAttr.count === 0) {
    g.dispose();
    return null;
  }

  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
  }

  // Keep only standard compatible attributes so mergeGeometries never fails on mismatched extras
  for (const attrName of Object.keys(g.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      g.deleteAttribute(attrName);
    }
  }
  g.morphAttributes = {};
  g.clearGroups();
  return g;
}

/**
 * Guarantee a valid `uv` attribute exists on every Mesh under `object3D`.
 */
export function ensureMeshUvs(object3D) {
  if (!object3D) return;
  object3D.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const pos = obj.geometry.getAttribute('position');
    if (pos && !obj.geometry.getAttribute('uv')) {
      obj.geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
    }
  });
}

/**
 * Merge static single-material child meshes under `rootGroup` grouped by
 * `(material, castShadow, receiveShadow, renderOrder)` to drastically reduce
 * draw calls and shadow-pass traversal overhead.
 *
 * Any object listed in `exclude` (and its entire subtree), SkinnedMesh,
 * InstancedMesh, morph-target mesh, multi-material mesh, or mesh marked with
 * `userData.noBatch = true` is left completely untouched.
 */
export function batchStaticMeshes(rootGroup, options = {}) {
  const {
    exclude = [],
    label = rootGroup?.name || 'StaticBatch',
    minGroupSize = 2,
    disposeOriginals = true,
  } = options;

  if (!rootGroup) {
    return { beforeCount: 0, afterCount: 0, mergedBuckets: 0 };
  }

  const excludedSet = new Set();
  for (const item of exclude) {
    if (item) excludedSet.add(item);
  }

  rootGroup.updateMatrixWorld(true);
  const invRootMatrix = rootGroup.matrixWorld.clone().invert();
  const relMatrix = new THREE.Matrix4();

  const buckets = new Map();
  let candidateCount = 0;

  function visit(node) {
    if (!node || excludedSet.has(node)) return;
    if (node.userData?.noBatch) return;

    if (node.isMesh) {
      if (
        node.isInstancedMesh ||
        node.isSkinnedMesh ||
        node.morphTargetInfluences ||
        Array.isArray(node.material) ||
        !node.material ||
        !node.geometry?.getAttribute?.('position') ||
        node.visible === false
      ) {
        return;
      }
      // Do not batch meshes that carry non-mesh children (e.g. lights or dynamic markers)
      if (node.children && node.children.length > 0) return;

      candidateCount++;
      const key = `${node.material.uuid}|${node.castShadow ? 1 : 0}|${node.receiveShadow ? 1 : 0}|${node.renderOrder || 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: node.material,
          castShadow: Boolean(node.castShadow),
          receiveShadow: Boolean(node.receiveShadow),
          renderOrder: node.renderOrder || 0,
          meshes: [],
        };
        buckets.set(key, bucket);
      }
      bucket.meshes.push(node);
      return;
    }

    const children = node.children;
    for (let i = 0; i < children.length; i++) {
      visit(children[i]);
    }
  }

  visit(rootGroup);

  let removedCount = 0;
  let mergedBuckets = 0;
  const batchedMeshes = [];

  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < minGroupSize) continue;

    const geos = [];
    const validMeshes = [];
    for (const m of bucket.meshes) {
      relMatrix.multiplyMatrices(invRootMatrix, m.matrixWorld);
      const norm = normalizeGeometryForBatch(m.geometry, relMatrix);
      if (norm) {
        geos.push(norm);
        validMeshes.push(m);
      }
    }

    if (geos.length < minGroupSize) {
      for (const g of geos) g.dispose();
      continue;
    }

    const mergedGeo = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();

    if (!mergedGeo) continue;

    mergedGeo.computeBoundingBox();
    mergedGeo.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(mergedGeo, bucket.material);
    mergedMesh.name = `${label}_batch_${mergedBuckets}`;
    mergedMesh.castShadow = bucket.castShadow;
    mergedMesh.receiveShadow = bucket.receiveShadow;
    mergedMesh.renderOrder = bucket.renderOrder;
    mergedMesh.userData.isStaticBatch = true;
    batchedMeshes.push(mergedMesh);

    for (const m of validMeshes) {
      if (m.parent) m.parent.remove(m);
      if (disposeOriginals && m.geometry && !m.userData?.sharedGeometry) {
        m.geometry.dispose();
      }
      removedCount++;
    }
    mergedBuckets++;
  }

  for (const bm of batchedMeshes) {
    rootGroup.add(bm);
  }

  return {
    beforeCount: candidateCount,
    afterCount: candidateCount - removedCount + mergedBuckets,
    mergedBuckets,
  };
}
