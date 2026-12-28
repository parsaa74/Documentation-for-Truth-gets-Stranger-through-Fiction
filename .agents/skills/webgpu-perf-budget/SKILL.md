---
name: webgpu-perf-budget
description: >-
  Performance tracing, WebGPU/TSL shader discipline, mesh batching, and GLB asset
  optimization for Galopprennbahn Bremen. Use when optimizing FPS/lag, adding GLBs,
  editing post-processing/shadows, or investigating perf regressions.
---

# WebGPU Performance & Tracing Discipline

Measure before changing, trace draw calls/shadows/allocations, and prove every gain against `scripts/perf_audit.mjs`.

## Steps

1. **Baseline trace first.**
   Run `npm run audit:perf` against the live server (`http://localhost:4173/?view=pov`) and record meshes, shadow casters, triangles, heap MB, and `balanced`/`high`/`ultra` FPS. Run `node scripts/ledger.mjs --domain perf --last 5`.
2. **Apply the highest-leverage levers in order.**
   - **GLB geometry & Draco**: Keep hero props <= 15k tris and background vehicles/trees <= 12k tris. Decimate heavy GLBs in Blender (`scripts/` or headless Blender) and export Draco-compressed (`--draco`).
   - **Static geometry**: Group static meshes through `batchStaticMeshes(root, { exclude, label })` (`src/engine/meshBatcher.js`); normalize missing UVs via `ensureMeshUvs` before merging.
   - **Repeated GLBs**: Place via `createInstancedGltfGroup` (`src/world/gltfAssets.js`) instead of cloning scenes.
   - **Render passes & shadows**: In `src/engine/renderer.js`, use single-pass MRT (`mrt({ output, normal: transformedNormalView })`) for GTAO on `ultra` (never render a second scene pass) and cap shadow cascades (`balanced`: 1024, `high`: 2-cascade CSM, `ultra`: 3-cascade CSM).
   - **Zero hot-loop allocations**: Pre-allocate `THREE.Vector3`, `Matrix4`, `Quaternion`, and `Euler` outside `update()` loops; throttle distant NPC mixers and Canvas2D projections.
   - **Skinned frustum culling**: Pad bounding spheres on animated GLBs (`SkeletonUtils.clone`) so GPU-skinned meshes never pop out of view.
3. **Verify strictly.**
   Run `npm run build` and `npm run audit:perf`. Every hard budget must PASS:
   - Scene meshes `<= 1800`
   - Shadow casters `<= 400`
   - Scene triangles `<= 4,500,000`
   - Console errors `= 0` and console warnings `= 0`
4. **Record measured delta.**
   Append before/after metrics and root cause to `docs/DEV_LEDGER.jsonl`.

## Completion Criteria

Baseline and post-change `npm run audit:perf` numbers are compared, all 5 budget gates PASS, and the measured delta is logged in `docs/DEV_LEDGER.jsonl`.
