---
name: field-to-world
description: >-
  Documentary realism pipeline for Galopprennbahn Bremen. Use when turning real site
  footage, photos, or field audio (e.g., ~/Videos/Galopprennbahn shoot) into 3D
  landmarks, foliage, signage, materials, or seasonal lighting in src/world/.
---

# Field-to-World Documentary Realism

Translate real Bremen site recordings into grounded, budget-safe 3D additions.

## Steps

1. **Extract visual ground truth first.**
   Build labeled contact sheets or HD stills into scratch with `ffmpeg` and inspect them via `read_file`. Catalog exact shapes, paint colors, German signage text, ground wear (paver pads, molehills, ruts), and horizon silhouettes before writing code.
2. **Recall site conventions.**
   Run `node scripts/ledger.mjs --domain world --last 5` and read the target zone in `src/world/realSiteElements.js`, `src/world/nature.js`, or `src/world/terrain.js` to match existing coordinate frames (`towerToWorld`, `trackToWorld`) and material patina.
3. **Author with batching & instancing from line one.**
   - Static architectural props, signs, benches, obstacles: build inside `src/world/realSiteElements.js` using shared `MeshStandardNodeMaterial` instances so `batchStaticMeshes` collapses them into existing draw calls.
   - Repeated organic or linear structures (molehills, reedbanks, twin-tube rails, waterfowl): use `THREE.InstancedMesh` with `castShadow = false` on small ground clutter.
   - Crisp readable signage: generate `THREE.CanvasTexture` with `tex.colorSpace = THREE.SRGBColorSpace` and `alphaTest` for cutout steel lettering.
   - Always call `sampleTerrainHeight(wx, wz)`, plus `registerCollider` / `registerGrassExclude` for walkable pads and solid props.
4. **Apply Descartes' Razor in live WebGPU Chromium.**
   Run `npm run build` and capture targeted close-up PNGs of every new or modified element using `window.__galoppWorld.teleportPlayer(wx, wz, yaw)`. Inspect every screenshot via `read_file` to verify flush terrain contact, crisp signage legibility, and realistic proportions.
5. **Pass budget & record experience.**
   Run `npm run audit:perf` (all 5 checks PASS) and log the field observation + trade-offs in `docs/DEV_LEDGER.jsonl` via `node scripts/ledger.mjs add ...`.

## Completion Criteria

Every extracted documentary detail is placed on surveyed DGM1 terrain, batched/instanced within perf budgets, visually verified in Chromium PNGs, and recorded in `docs/DEV_LEDGER.jsonl`.
