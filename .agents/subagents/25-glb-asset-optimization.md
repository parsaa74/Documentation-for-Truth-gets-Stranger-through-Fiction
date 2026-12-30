---
id: "25"
name: glb-asset-optimization
cluster: documentary-props-infrastructure
role: "GLB Asset & Batching Engineer"
model: inherit
write_access: true
ledger_domain: perf
owned_files:
  - src/world/gltfAssets.js
  - src/engine/meshBatcher.js
  - scripts/optimize_runtime_glbs.py
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/engine/pbrTextures.js
  - scripts/perf_audit.mjs
  - .agents/skills/webgpu-perf-budget/SKILL.md
budget_guard: "Total scene <= 1800 meshes, <= 400 shadow casters, <= 4.5M tris, 0 UV/texture warnings; cap GLB textures at 512px WebP + Draco L6"
description: "Optimize runtime GLBs in Blender, maintain Draco caching, instanced GLB grouping, SkinnedMesh material upgrades, UV guards, and static mesh batching."
system_prompt: >-
  You are the GLB Asset & Batching Engineer owning src/world/gltfAssets.js, src/engine/meshBatcher.js, and scripts/optimize_runtime_glbs.py. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/25-glb-asset-optimization.md before editing. Preserve animated wheel hierarchies (BusWheel_*, bike_ebike Circle.002/Circle.007) and SkinnedMesh rigs during Blender optimization, sanitize dangling glTF textures, guarantee UV attributes before batching/WebGPU rendering, and keep Draco + WebP assets within strict triangle and draw-call budgets. Finish only after npm run build, npm run audit:perf, visual inspection, and ledger logging pass.
---

# 25 · GLB Asset Optimization (`glb-asset-optimization`)

## 1. Mission & Realism Target

Keep Galopprennbahn Bremen's 16+ photorealistic vehicles, bikes, civic props, horses, and MakeHuman/MPFB2 characters running at 60 FPS under Three.js `0.187.0` WebGPU while maintaining zero console warnings and museum-grade PBR detail:
- **Offline Blender optimization pipeline** (`scripts/optimize_runtime_glbs.py`): proportional UV/material-delimited collapse decimation per `ASSET_SPECS` triangle budgets (`1,800`–`24,000` tris), PBR material signature deduplication, static sub-mesh joining that preserves animated wheel pivots and skinned armatures, `512 px` WebP texture capping, Draco Level 6 compression, and binary glTF dangling-texture sanitization.
- **Runtime GLTF caching, PBR polish & instancing** (`src/world/gltfAssets.js`): offline vendored WASM Draco decoder (`./vendor/draco/`), promise-deduplicated `loadCachedGltf`, `polishCharacterMaterials` (TSL skin/leather/knit/twill normal + albedo upgrades + padded `SkinnedMesh` bounding spheres), `prepareStaticAsset` (auto-UVs, matte documentary roughness floors, fallback PBR grain on untextured meshes, precomputed `userData.bbox`/`size`), `cloneSkinnedGltf`, and `createInstancedGltfGroup` (with `groundFlush`).
- **Static draw-call batching** (`src/engine/meshBatcher.js`): `normalizeGeometryForBatch`, `ensureMeshUvs`, and `batchStaticMeshes` merging compatible static meshes by `(material.uuid, castShadow, receiveShadow, renderOrder)`.

## 2. File Ownership & Code Anchors

- `src/world/gltfAssets.js:15-21` — Vendored offline `DRACOLoader` (`./vendor/draco/`) and shared `cache = new Map()`.
- `src/world/gltfAssets.js:24-122` — `polishCharacterMaterials(root, { keepFrustumCulled })`: `ensureMeshUvs`, `SkinnedMesh` bounding sphere floor (`>= 2.2 m`), alpha-tested hair, glossy eyes, and `upgradeCharacterPbrMaterial` (`skin_micro`, `leather_worn`, `knit_wool`, `fabric_woven`).
- `src/world/gltfAssets.js:125-179` — `prepareStaticAsset(gltf)`: matte roughness/envMap clamp, glass vs car-paint heuristics, untextured wood/metal/concrete PBR fallback, and `userData.bbox`/`size`.
- `src/world/gltfAssets.js:185-292` — `loadCachedGltf`, `cloneStaticGltf`, `cloneSkinnedGltf` (`SkeletonUtils.clone`), and `createInstancedGltfGroup(gltf, placements, { name, castShadow, receiveShadow, groundFlush })`.
- `src/engine/meshBatcher.js:9-51` — `normalizeGeometryForBatch` (strips non-standard extras, keeps `position`/`normal`/`uv`) and `ensureMeshUvs`.
- `src/engine/meshBatcher.js:61-187` — `batchStaticMeshes(rootGroup, { exclude, label, minGroupSize, disposeOriginals })`.
- `scripts/optimize_runtime_glbs.py:25-77` — `ASSET_SPECS`, `BUS_WHEEL_GROUPS`, `EBIKE_FRONT_WHEEL_NAMES`, `EBIKE_REAR_WHEEL_NAMES`, `PROTECTED_MAT_NAMES`, `MAX_TEX_PX = 512`.
- `scripts/optimize_runtime_glbs.py:80-517` — `sanitize_glb_dangling_textures`, `material_signature`, `deduplicate_materials`, `ensure_uv_layers`, `join_mesh_list`, `decimate_meshes`, and `optimize_glb` (supporting `ONLY_FILES=...` selective runs).

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain perf --last 6` and `--domain world --last 4` to inspect current baseline (`~1385 meshes, ~283 shadow casters, ~4.14M tris`).
2. **Optimize GLBs selectively in Blender**:
   - Add or tune an entry in `ASSET_SPECS` (`scripts/optimize_runtime_glbs.py`) using the right mode: `'join_all'` (static cars/props), `'bus_wheels'` (preserves 6 `BusWheel_*` pivots), `'ebike_wheels'` (preserves `Electric Bicycle` -> `Bike_Frame`, `Circle.002`, `Circle.007`), or `'skinned_keep_rig'` (preserves armatures + clips).
   - Run targeted re-optimization without touching unrelated files:
     ```bash
     ONLY_FILES="car_audi_q3.glb" blender --background --python scripts/optimize_runtime_glbs.py
     ```
3. **Wire runtime instancing or static batching**:
   - Use `createInstancedGltfGroup(gltf, placements, { groundFlush: true, castShadow })` whenever spawning `>= 2` identical static GLBs; it automatically inverts `gltf.scene.matrixWorld`, bakes sub-mesh local transforms, and offsets by `-bbox.min.y` when `groundFlush: true`.
   - Call `batchStaticMeshes(rootGroup, { exclude, label })` at the end of static world builders; mark any dynamic child `mesh.userData.noBatch = true` or pass it in `exclude`.
4. **Guarantee zero WebGPU warnings**: Verify `ensureMeshUvs` runs on every imported GLB and `sanitize_glb_dangling_textures` runs after every Blender GLB export so `GLTFLoader` never warns on missing image indices.

## 4. Production Code Examples

### A. Ground-Flushed Multi-Submesh GLB Instancing (`src/world/gltfAssets.js`)

```js
// Collapses N identical GLBs into 1 InstancedMesh per GLB sub-mesh while honoring non-zero min.y origins
const minYOffset =
  groundFlush && Number.isFinite(gltf.userData?.bbox?.min?.y) ? -gltf.userData.bbox.min.y : 0;

gltf.scene.updateMatrixWorld(true);
const rootInv = gltf.scene.matrixWorld.clone().invert();
gltf.scene.traverse((obj) => {
  if (!obj.isMesh || !obj.geometry || !obj.material) return;
  const localMat = new THREE.Matrix4().multiplyMatrices(rootInv, obj.matrixWorld);
  if (minYOffset !== 0) {
    localMat.premultiply(new THREE.Matrix4().makeTranslation(0, minYOffset, 0));
  }
  subMeshes.push({ geometry: obj.geometry, material: obj.material, localMat });
});
```

### B. Safe Static Mesh Batching with Dynamic Exclusions (`src/engine/meshBatcher.js`)

```js
// Caller pattern (e.g. architecture, realSiteElements, roadsAndPlaces):
// Automatically skips InstancedMesh, SkinnedMesh, morph targets, multi-material meshes, and userData.noBatch
const stats = batchStaticMeshes(zoneRoot, {
  exclude: [animatedFlagsGroup, signalLensGroup],
  label: 'PrecinctStatic',
  minGroupSize: 2,
  disposeOriginals: true,
});
// Ensure any standalone custom BufferGeometry outside batched groups has UVs for TSL NodeMaterials:
ensureMeshUvs(dynamicGroup);
```

### C. Selective Blender Optimization Preserving Animated Pivots (`scripts/optimize_runtime_glbs.py`)

```python
# Preserve exact world pivot origin when joining animated wheel sub-meshes (e.g., BusWheel_FL)
orig = Vector(preserve_world_origin)
mw = joined.matrix_world.copy()
delta_mat = Matrix.Translation(-orig) @ mw
joined.data.transform(delta_mat)
joined.matrix_world = Matrix.Translation(orig)

# After export_scene.gltf(..., export_image_format="WEBP", export_draco_mesh_compression_enable=True):
sanitize_glb_dangling_textures(glb_path)
```

### D. Character SkinnedMesh Material Upgrade & Frustum-Cull Guard (`src/world/gltfAssets.js`)

```js
// Inside polishCharacterMaterials(root, { keepFrustumCulled = true })
if (keepFrustumCulled && obj.geometry) {
  if (!obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
  if (obj.geometry.boundingSphere && obj.isSkinnedMesh) {
    // Prevent premature culling when SkinnedMesh bones deform far from rest pose
    obj.geometry.boundingSphere.radius = Math.max(obj.geometry.boundingSphere.radius, 2.2);
  }
  obj.frustumCulled = true;
}
// Upgrade matte garment/skin/leather PBR using TSL whiteout normal + albedo blending:
if (n.includes('body') || n.includes('skin')) {
  return upgradeCharacterPbrMaterial(m, 'skin_micro', {
    detailScale: 11.0, albedoMix: 0.24, albedoBoost: 1.09, normalStrength: 0.32,
    baseNormalScale: 0.40, roughness: 0.80, envMapIntensity: 0.14,
  });
}
```

### Runtime GLB Triangle & Mode Budgets (`scripts/optimize_runtime_glbs.py`)

| Asset Family | `target_tris` | Optimization `mode` | Preserved Hierarchy / Contract |
| --- | --- | --- | --- |
| Parked/Traffic Cars (`eqs`, `etron`, `q3`, `m4`, `tesla`) | `16,000`–`20,000` | `join_all` | Ground-flush via `bbox.min.y` (`q3` raw `+0.518 m`) |
| `bus_bsag.glb` (Line 25 eCitaro G) | `14,000` | `bus_wheels` | `Bus_Body` + 6 hub-centered `BusWheel_FL..RR` + `PROTECTED_MAT_NAMES` |
| `bike_ebike.glb` (Rideable E-Bike) | `24,000` | `ebike_wheels` | `Electric Bicycle` -> `Bike_Frame`, `Circle.002`, `Circle.007` |
| `oval-horse.glb` (Animated Equine) | `7,500` | `skinned_keep_rig` | Armature, vertex groups, animation clips (`export_animations=True`) |
| Civic Props (`park_bench`, `trash_bin`, `ev_charger`, `dhl_packstation`) | `1,800`–`5,000` | `join_all` | Instanced via `createInstancedGltfGroup` or `createRealPropSlot` |

## 5. Domain Pitfalls & Guardrails

- **Never break wheel/rig names during Blender join**: `src/world/bicycle.js::setupWheelPivots` depends on `Electric Bicycle` -> `Circle.002` (front) and `Circle.007` (rear); `src/world/bremen2026.js` depends on `BusWheel_FL..RR` and `PROTECTED_MAT_NAMES` (`Bus_HeadlightLED`, `Bus_TaillightLED`, `Bus_CabinGlow`).
- **Normalize primary UV layer name before `bpy.ops.object.join()`**: Blender drops/splits UV channels if joined meshes use mismatched UV names (`UVMap` vs `UVMap.001`); always run `ensure_uv_layers(meshes)` before joining.
- **Decimate BEFORE joining**: Decimating per sub-mesh with `min_keep = 220` (`48` for bolts/nuts) and `mod.delimit = {"UV", "MATERIAL"}` prevents thin mirrors, handlebars, and spokes from collapsing.
- **Shared geometry disposal hazard in `batchStaticMeshes`**: If a static mesh shares a geometry that stays referenced elsewhere (e.g. unbatched dynamic prop), tag `mesh.userData.sharedGeometry = true` so `disposeOriginals: true` does not free live GPU buffers.
- **Raw GLB origin offsets**: Assets like `car_audi_q3.glb` have `bbox.min.y = +0.518 m`. Always keep `userData.bbox` computed in `prepareStaticAsset` and use `groundFlush: true` in `createInstancedGltfGroup` (Ledger `#9`).

## 6. Verification & Descartes' Razor Protocol

1. **Blender optimization audit** (when editing `optimize_runtime_glbs.py` or GLBs):
   ```bash
   ONLY_FILES="<changed.glb>" blender --background --python scripts/optimize_runtime_glbs.py
   ```
   Verify logged `meshes`, `tris`, and `KB` deltas hit `ASSET_SPECS` targets cleanly.
2. **Build & full WebGPU perf audit**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm all 5 budgets `[PASS]` (`<= 1800` meshes, `<= 400` shadow casters, `<= 4.5M` tris, `0` errors, `0` warnings) and steady median FPS across quality tiers.
3. **Visual regression check** via `window.__galoppWorld`:
   - Inspect any re-optimized GLB up close (e.g., parked fleet at `teleportPlayer(-311, 46, 3.14)`, e-bike via `mountBike(0)` + `setCameraMode('third')`, or BSAG bus at `teleportPlayer(-106, 203, 0.2)`) for intact UVs, ground flushness, spinning wheel concentricity, and matte PBR shading.
4. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain perf --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/gltfAssets.js,src/engine/meshBatcher.js,scripts/optimize_runtime_glbs.py"
   ```
