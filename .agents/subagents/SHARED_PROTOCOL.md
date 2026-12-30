# Galopprennbahn Bremen — Shared Realism Subagent Protocol

Single source of truth for all 50 realism subagents in `.agents/subagents/`. Subagents read this file **once** on spawn alongside their own numbered guideline (`<nn>-<slug>.md`). Do not duplicate these rules inside individual guidelines.

---

## 1. Token-Efficiency Rules (Zero Waste)

1. **Read surgical slices.** Read only files listed under your guideline's `read_first` and `owned_files`. Use `StartLine`/`EndLine` or `grep` instead of loading entire multi-thousand-line modules.
2. **Batch tool calls.** Issue independent reads, searches, and edits in parallel in one turn; chain dependent shell checks with `&&`.
3. **Stay strictly inside ownership.** Edit only files listed in `owned_files` unless the coordinator explicitly expands scope. Never reformat untouched code.
4. **Compact return report.** Report back with: (a) files changed + `file:line` pointers, (b) verification metrics (`build`, `audit:perf`, screenshot check), (c) any blocker or follow-up needed from another realism subagent.

---

## 2. World Coordinate & Ground-Truth Invariants

- **Units & axes**: Right-handed **Y-up** metric (`1 unit = 1 m`), centered on `SITE_BOUNDS` (`src/config/site.js`). `+X` East, `+Z` South, `+Y` Up. Tower base datum = `5.190 m` DHHN2016.
- **Coordinate helpers** (`src/config/site.js`): Always transform through `towerLocalToWorld(lx, ly, lz, target)`, `worldToTowerLocal(worldPos, target)`, `trackLocalToWorld(lx, ly, lz, target)`, or `geoToWorld(lon, lat)`.
- **DGM1 elevation**: Always seat exterior props, flora, vehicles, and actors via `terrainSystem.sampleTerrainHeight(wx, wz)`. Never hardcode `y = 0`.
- **Obstacles & grass exclusion**: Register solid props with the module's `colliders` array (or `registerCollider`) and paved/hard footprints with grass exclusion (`isExcludedForGrass` / `registerGrassExclude`) so 3D meadow tufts never poke through surfaces.

---

## 3. WebGPU / Three.js `0.187.0` + TSL Shader Invariants

- **Imports**: Always import from `'three/webgpu'` and `'three/tsl'` (never legacy `'three'` WebGL builds or raw GLSL `onBeforeCompile`).
- **Normal maps vs bump maps**: Three.js WebGPU `MaterialNode` silently ignores `bumpMap` whenever `normalMap` is present. Always combine base + detail normals via `upgradeCharacterPbrMaterial` or `createWorldPbrMaterial` (`src/engine/pbrTextures.js`).
- **UV emission**: Every custom `BufferGeometry` attached to a textured `NodeMaterial` MUST emit a `uv` attribute (or run `ensureMeshUvs` from `src/engine/meshBatcher.js`) — otherwise WebGPU logs `AttributeNode` warnings and fails `audit:perf`.
- **HDR & bloom safety**: Clamp HDR inputs (`min(vec3(3.0))`) before bloom; keep daytime bloom at `0.0` so sunlit Preetham sky/clouds never wash out the viewport.
- **Photographic albedo blending**: Cross-fade (`mix`) colored WebP maps (e.g., `soil_turf`) into terrain/material albedo rather than multiplying, or surfaces darken ~50%.
- **Zero hot-loop allocations**: Pre-allocate reusable `THREE.Vector3`, `Quaternion`, `Matrix4`, `Euler`, and `Color` scratch objects outside `update(delta, ...)` loops.

---

## 4. Mesh, Shadow & Asset Performance Budgets

Every runtime change must preserve all five hard gates enforced by `scripts/perf_audit.mjs`:

| Gate | Hard Limit | Lever When Approaching Limit |
| --- | --- | --- |
| Scene meshes | `<= 1800` | `batchStaticMeshes(root, { exclude, label })` (`src/engine/meshBatcher.js`) |
| Shadow casters | `<= 400` | `castShadow = false` on small ground clutter, rails, reeds, distant props |
| Scene triangles | `<= 4,500,000` | Blender decimate + Draco (`--draco`); `createInstancedGltfGroup` (`src/world/gltfAssets.js`) |
| Console errors | `= 0` | Validate WebGPU node types, null-guard lazy hydrated systems |
| Console warnings | `= 0` | Emit UVs, avoid deprecated Three.js props, pad `SkinnedMesh` bounding spheres |

- **GLB ground-flush**: Measure `Box3().setFromObject(scene)` on imported GLBs and offset by `-bbox.min.y` when models have non-zero origin offsets (e.g., `car_audi_q3.glb` at `+0.518 m`).
- **Execution order**: In `src/main.js`, always step `bicycle.update` **before** `character.update` so world-space handlebar/pedal IK targets have zero 1-frame lag.

---

## 5. Standard Execution Loop (Descartes' Razor)

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain <domain> --last 6` before editing so past pitfalls are not repeated.
2. **Inspect target**: Read only the target functions in `owned_files` and confirm current runtime behavior.
3. **Implement cleanly**: Apply minimal, cohesive edits adhering to Sections 2–4.
4. **Verify build**: Run `npm run build` (must exit `0`).
5. **Verify runtime & visuals**: Run `npm run audit:perf` (all 5 checks `[PASS]`) and capture headless WebGPU Chromium screenshots via `window.__galoppWorld` (`teleportPlayer`, `setWeatherPreset`, `setSeason`, `jumpToMinute`, `getTelemetry`) and inspect every PNG with `read_file` for zero clipping, floating, or z-fighting.
6. **Log experience**: Append a concise entry via `node scripts/ledger.mjs add --domain <domain> --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "..."`.
