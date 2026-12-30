---
id: "23"
name: bremen-roads-parking-pbr
cluster: documentary-props-infrastructure
role: "Bremen Roads & Parking PBR Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/roadsAndPlaces.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/engine/pbrTextures.js
  - src/engine/meshBatcher.js
budget_guard: "Merged ribbon/curb BufferGeometries with UVs; 0 unbatched static lot stripes; 512x512 grass-exclusion mask synced 1:1"
description: "Author and tune TSL asphalt, Klinker cycleways, stone pavers, gravel paths, Mittelkampsfleet streams, curbs, parking lots, puddles, snow, and grass masking."
system_prompt: >-
  You are the Bremen Roads & Parking PBR Specialist owning src/world/roadsAndPlaces.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/23-bremen-roads-parking-pbr.md before editing. Conform every road, cycleway, plaza, curb, stream, and parking lot to DGM1 height via buildMergedRibbonGeometry or subdivided planes, emit valid UVs on all custom BufferGeometries, use non-periodic world-space mineral noise on wide lots, and paint every paved surface into the 512x512 CPU grass-exclusion mask. Finish only after npm run build, npm run audit:perf, headless WebGPU visual inspection, and ledger logging pass.
---

# 23 · Bremen Roads & Parking PBR (`bremen-roads-parking-pbr`)

## 1. Mission & Realism Target

Render Bremen-Vahr's surveyed transport fabric and public hardscapes from 127 real OSM polylines, 2025 cleaned DOP10 orthophotos, and DGM1 elevation:
- **Road hierarchy**: major arteries (*Ludwig-Roselius-Allee*, *Vahrer Straße*) with German *Schmalstrich* outer lines, dashed *Leitlinie* (`3 m` paint / `6 m` gap = `9 m` cycle), tire-wear ruts (`u = 0.26, 0.74`), and raised bevelled granite curbs (`buildMergedCurbGeometry`).
- **Distinct North-German surfaces**: terracotta-red *Klinker Radweg* brick cycleways flanking *Ludwig-Roselius-Allee*, grey concrete sidewalk slabs & *Sattelplatz* stone plazas, warm compacted limestone park gravel (*Spazierwege* + *Führring* oval), and *Mittelkampsfleet* translucent flowing creeks that freeze smoothly under winter `uIceStrength`.
- **3D PBR parking lots**: terrain-conforming non-periodic mineral asphalt pads (ATLANTIC West Lot, ATLANTIC South Lot, LRA South Bay) with crisp white stall dividers and concrete wheel stops replacing baked aerial cars.
- **Weather-reactive TSL surfaces**: unified `evalRoadPuddle`, `evalRoadSnow`, and animated `evalRainRipple` across roads, cycleways, plazas, and lots with zero daytime dry-glare blowout.

## 2. File Ownership & Code Anchors

- `src/world/roadsAndPlaces.js:49-129` — `buildMergedRibbonGeometry(items, sampleTerrainHeight, defaultYOffset, maxSegLen)`: subdivides polylines (`<= 6 m`) to hug DGM1 slopes, computes mitered normals, emits `position`, `normal`, `uv` (`u = 0..1` width, `v = meters`), and `aFlag`.
- `src/world/roadsAndPlaces.js:134-221` — `buildMergedCurbGeometry(items, sampleTerrainHeight, curbW, curbH)`: 3-vertex bevelled granite curb strip emitting `position`, `normal`, and `uv` (required for `createWorldPbrMaterial`!).
- `src/world/roadsAndPlaces.js:244-279` — Shared TSL surface helpers: `hash2`, `vnoise`, `evalRoadPuddle(worldXZ, rutBias)`, `evalRoadSnow(worldXZ, clearFactor)`, and `evalRainRipple(worldXZ)`.
- `src/world/roadsAndPlaces.js:299-572` — OSM road/path classification, `createAsphaltMaterial(withLaneMarkings)`, `redCycleMat`, `paverMat`, `gravelMat`, and merged ribbon meshes.
- `src/world/roadsAndPlaces.js:574-602` — Section 2: *Mittelkampsfleet* 32 OSM stream channels (`streamMat` with flow & winter ice freeze).
- `src/world/roadsAndPlaces.js:825-1002` — Section 4A: 3 sandstone/stone plazas (`plazaCoords`), circular entrance plaza (`-302.5, 183.0`), 3D PBR parking lots (`parkingLotSpecs`, `parkingLotMat` using dual-scale `concrete_paver` + `vnoise`), `addLotStripe`, `addWheelStop`.
- `src/world/roadsAndPlaces.js:1335-1402` — Section 5: `512x512` CPU road/path/plaza/lot grass-exclusion mask (`maskBytes`, `isOnHardInfrastructure(wx, wz)`).
- `src/world/roadsAndPlaces.js:1404-1431` — `updateFromWeather(state)` and `batchStaticMeshes(rootGroup, { exclude: [furnitureGroup, signalLensGroup], label: 'RoadsAndPlaces' })`.

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain world --last 6` — pay close attention to Ledger `#6` (curb UVs) and `#9` (non-periodic parking-lot asphalt + cleaned orthophotos).
2. **Keep elevation layering z-fighting free**: Maintain strict vertical offsets above `sampleTerrainHeight`:
   - Gravel paths: `+0.036 m` (`polygonOffsetFactor: -3`)
   - Minor asphalt / plazas / parking lots: `+0.115..+0.125 m` (`polygonOffsetFactor: -4`)
   - Red-brick cycleways / stone footpaths: `+0.125..+0.130 m`
   - Major roads: `+0.135..+0.140 m`
   - Painted stall stripes: `+0.138 m`; crosswalk stripes: `+0.165 m`; concrete wheel stops: `+0.175 m`
3. **Avoid periodic diagonal striping on wide surfaces**: On parking lots and broad plazas, blend two mismatched scales of `getPbrTextureSet('concrete_paver', 1, 1, 8).map` (`0.28` & `0.82` with UV offset `(0.37, 0.19)`) modulated by low-frequency `vnoise` — never use raw `sin(x + z)` on large flat pads.
4. **Gate wetness glare & winter snow**: Keep dry asphalt roughness `0.92–0.93` and gate specular puddle gloss strictly via `smoothstep(0.28, 0.90, uWetness)`. On active lanes, pass wheel-wear `clearFactor` into `evalRoadSnow` so tire tracks stay realistically darker in snowfall.
5. **Sync the CPU grass-exclusion mask**: Whenever adding a new plaza, road spur, or parking pad, paint its exact footprint (+`0.6–1.2 m` margin) onto `maskCanvas` before `mctx.getImageData(...)` so `nature.js` spawns zero meadow tufts inside pavement.
6. **Keep static markings batchable**: Add crosswalk bars, stall stripes, and wheel stops directly to `rootGroup` using shared `whitePaintMat` / `lotCurbMat` (`castShadow = false` on flat stripes and low wheel stops) so `batchStaticMeshes` collapses hundreds of stripes into 2 draw calls.

## 4. Production Code Examples

### A. Non-Periodic Weather-Reactive TSL Parking-Lot Asphalt (`src/world/roadsAndPlaces.js`)

```js
const lotMineralSet = getPbrTextureSet('concrete_paver', 1, 1, 8);
const parkingLotMat = new THREE.MeshStandardNodeMaterial({
  roughness: 0.93,
  metalness: 0.01,
  envMapIntensity: 0.20,
  polygonOffset: true,
  polygonOffsetFactor: -4,
  polygonOffsetUnits: -4,
});
parkingLotMat.colorNode = Fn(() => {
  const texA = texture(lotMineralSet.map, positionWorld.xz.mul(0.28)).rgb;
  const texB = texture(lotMineralSet.map, positionWorld.xz.mul(0.82).add(vec2(0.37, 0.19))).rgb;
  const mineral = mix(texA, texB, 0.42);
  const patch = vnoise(positionWorld.xz.mul(0.09)).mul(0.65).add(vnoise(positionWorld.xz.mul(0.45)).mul(0.35));
  let col = mix(vec3(0.125, 0.130, 0.134), vec3(0.168, 0.172, 0.174), patch).mul(mineral.mul(1.26));
  col = col.mul(mix(float(1.0), float(0.55), uWetness.mul(0.80)));
  const lotPuddle = evalRoadPuddle(positionWorld.xz, float(0.05));
  col = mix(col, col.mul(0.62), lotPuddle.mul(0.75));
  const lotSnow = evalRoadSnow(positionWorld.xz, float(0.28));
  return mix(col, vec3(0.74, 0.79, 0.86), lotSnow.mul(0.86));
})();
parkingLotMat.normalNode = Fn(() => {
  const lotPuddle = evalRoadPuddle(positionWorld.xz, float(0.05));
  const nScale = float(0.72).mul(float(1.0).sub(lotPuddle.mul(0.88)));
  return normalMap(texture(asphaltNormalTex, positionWorld.xz.mul(0.62)).rgb, vec2(nScale, nScale));
})();
parkingLotMat.roughnessNode = Fn(() => {
  const lotPuddle = evalRoadPuddle(positionWorld.xz, float(0.05));
  const lotSnow = evalRoadSnow(positionWorld.xz, float(0.28));
  const baseRough = mix(float(0.93), float(0.34), smoothstep(0.28, 0.90, uWetness).mul(0.78));
  const puddleRough = float(0.045).add(evalRainRipple(positionWorld.xz).mul(uRainStrength).mul(0.055));
  return clamp(mix(mix(baseRough, puddleRough, lotPuddle), float(0.74), lotSnow), float(0.04), float(0.97));
})();
```

### B. Terrain-Conforming Parking Pad + Grass-Mask Painting (`src/world/roadsAndPlaces.js`)

```js
// 1. Subdivide pad every ~4.5 m so corners track DGM1 slopes smoothly
const cosL = Math.cos(lot.yaw), sinL = Math.sin(lot.yaw);
const geom = new THREE.PlaneGeometry(lot.w, lot.d, Math.max(4, Math.round(lot.w / 4.5)), Math.max(4, Math.round(lot.d / 4.5)));
geom.rotateX(-Math.PI / 2);
const pos = geom.attributes.position;
for (let i = 0; i < pos.count; i++) {
  const lx = pos.getX(i), lz = pos.getZ(i);
  pos.setY(i, sampleTerrainHeight(lot.wx + lx * cosL + lz * sinL, lot.wz - lx * sinL + lz * cosL) + 0.122);
}
pos.needsUpdate = true;
geom.computeVertexNormals();

// 2. Paint identical rotated rectangle (+1.2 m margin) into 512x512 CPU grass-exclusion mask
mctx.save();
mctx.translate(toMx(lot.wx), toMz(lot.wz));
mctx.rotate(-lot.yaw);
mctx.fillRect(-(lot.w + 1.2) * 0.5 * pxPerM, -(lot.d + 1.2) * 0.5 * pxPerM, (lot.w + 1.2) * pxPerM, (lot.d + 1.2) * pxPerM);
mctx.restore();
```

### C. UV-Safe Bevelled Granite Curb Cross-Section (`src/world/roadsAndPlaces.js`)

```js
// Inside buildMergedCurbGeometry(items, sampleTerrainHeight, curbW = 0.24, curbH = 0.14)
// Always emit `uv` alongside `position` & `normal` so WebGPU TSL NodeMaterials log 0 warnings!
positions.push(
  ix, hy + 0.02, iz,
  ix + nx * (outSign * 0.04), hy + curbH, iz + nz * (outSign * 0.04),
  ox, hy + curbH, oz
);
normals.push(
  -nx * outSign * 0.7, 0.7, -nz * outSign * 0.7,
  0, 1, 0,
  nx * outSign * 0.3, 0.95, nz * outSign * 0.3
);
uvs.push(0.0, distAcc * 0.4, 0.4, distAcc * 0.4, 1.0, distAcc * 0.4);
```

### Vertical Layering & Grass-Mask Margin Reference

| Surface Class | `yOffset` (m) | `polygonOffset` | Mask Margin (m) | Snow `clearFactor` |
| --- | --- | --- | --- | --- |
| Mittelkampsfleet streams | `+0.015` | n/a (`depthWrite: false`) | n/a | Freezes via `uIceStrength` |
| Limestone gravel paths / *Führring* | `+0.036` / `+0.046` | `-3` | `+0.6` / `+0.4` | `0.12` |
| Minor roads / plazas / parking lots | `+0.115`..`+0.125` | `-4` | `+1.1` / `+0.6` | `0.25`..`0.65` |
| *Klinker* red-brick cycleways | `+0.130` | `-4` | `+0.9` | `evalCycleRut * 0.65` |
| Major arteries (*LRA*, *Vahrer Str.*) | `+0.135`..`+0.140` | `-4` | `+2.4` | `evalWheelWear * 1.15` |
| Stall stripes / Crosswalks / Wheel stops | `+0.138` / `+0.165` / `+0.175` | mesh boxes | inside pad | batched under `RoadsAndPlaces` |

## 5. Domain Pitfalls & Guardrails

- **UV emission on custom `BufferGeometry`**: `buildMergedCurbGeometry` and `buildMergedRibbonGeometry` MUST always attach a valid `uv` attribute before pairing with `createWorldPbrMaterial` or WebGPU emits `AttributeNode: Vertex attribute "uv" not found` warnings and fails `audit:perf` (Ledger `#6`).
- **Canvas rotation sign in grass mask**: World `+Y` yaw rotates counter-clockwise in XZ, whereas HTML5 2D canvas `mctx.rotate()` rotates clockwise — always pass `-lot.yaw` / `-TOWER_ROTATION` to `mctx.rotate()` so exclusion footprints align with 3D meshes!
- **Puddle vs snow handoff**: `evalRoadPuddle` multiplies by `1.0 - smoothstep(0.08, 0.34, uSnowCover)` so roads never show mirror-wet puddles underneath deep winter snow.
- **Keep `subdiv <= 6 m` on OSM ribbons**: Unsubdivided 40 m road segments slice straight through DGM1 hills; keep `maxSegLen <= 5.5` on paths and `4.5` on major roads.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf gates**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` console warnings (critical for UV checks), meshes `<= 1800`, and `roadCount`/`pathCount` intact.
2. **Targeted WebGPU visual checks** via `window.__galoppWorld`:
   - **ATLANTIC West Lot & Stall Markings (dry vs rain)**: `window.__galoppWorld.teleportPlayer(-311.5, 42.0, 3.14)` in default weather and `window.__galoppWorld.setWeatherPreset('heavy_rain')` — confirm zero diagonal tiling, crisp stall lines, puddles with ripples, and zero grass poking through asphalt.
   - **Ludwig-Roselius-Allee Curbs & Klinker Cycleway**: `window.__galoppWorld.teleportPlayer(-122, 202, 1.45)` — check granite curb continuity, red-brick cycleway contrast, and crosswalk alignment.
   - **Winter Snow & Frozen Creek**: `window.__galoppWorld.setSeason('winter')` + `window.__galoppWorld.setWeatherPreset('snowfall')` + `window.__galoppWorld.teleportPlayer(132, 16, -0.8)` — confirm cleared tire ruts on roads and frozen *Mittelkampsfleet* surface.
3. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/roadsAndPlaces.js"
   ```
