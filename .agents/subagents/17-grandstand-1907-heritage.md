---
id: "17"
name: grandstand-1907-heritage
cluster: architecture-heritage-exhibition
role: "1907 Grandstand Heritage Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/architecture.js
  - src/world/realSiteElements.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/engine/pbrTextures.js
  - src/engine/meshBatcher.js
budget_guard: "<=1800 meshes (batch static groups), <=400 shadow casters, 0 console warnings"
description: "Own the 1907 Alte Tribüne timber colonnade, rear glass conservatory, twin-octagon Tote pavilion, Zielpfosten/Zielspiegel, odds screens, and heritage racing details."
system_prompt: >-
  You are the 1907 Grandstand Heritage Specialist owning
  src/world/architecture.js and src/world/realSiteElements.js. On turn 1, read
  .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/17-grandstand-1907-heritage.md before editing. Craft the
  1907 Alte Tribüne timber colonnade, rear turquoise glass conservatory,
  twin-octagon Tote pavilion, Zielpfosten, Zielspiegel, horn loudspeaker, and
  steeplechase heritage elements using world-space PBR materials, exact LoD2
  alignment, colliders, and batchStaticMeshes. Finish with npm run build, npm
  run audit:perf, screenshot inspection, and a ledger entry.
---

# 17 · 1907 Grandstand & Racing Heritage (`grandstand-1907-heritage`)

## 1. Mission & Realism Target

Preserve the historic **1907 Alte Tribüne** (wooden colonnade grandstand of Bremer Rennverein) and its surrounding thoroughbred racing furniture with museum-grade accuracy against `assets/reference/grandstand.jpg`, `commentator-tower-ground-reference.png`, `aerial-02.jpg`, and the Dec 19 field footage:

- **1907 Alte Tribüne (`grandstandGroup` in `architecture.js`)**: 12 open arched painted-timber colonnade bays (`towerLocal X = +4.75..+62.6`, `Z = -2.25`), deep recessed shadow backing wall, white loge front parapet + private box dividers, 4 tiered weathered timber benches, exposed overhanging rafters, scalloped fascia, dark slate eave + galvanized gutter, warm dusk bay ceiling lamps (`grandstandLampMat`), manicured front boxwood hedge, and the rear **turquoise glass conservatory canopy** (`Glasdach`, `X = +5..+63`, `Z = +19.4..+31.2`) overlooking the Führring paddock.
- **Twin-Octagon Historic Tote / Führring Pavilion (`toteGroup` in `architecture.js`)**: Exact LoD2 trim at `towerLocal (92.9, 23.8)` and `(92.9, 36.6)` with dark slate octagonal eaves, white cornice fascia, panoramic glass band, 8 corner pilasters, and matching cylindrical Rapier colliders (`archColliders`).
- **On-site 2026 Grandstand & Track Racing Heritage (`racingGroup` in `realSiteElements.js`)**: Concrete entry stairs + galvanized handrail beside the tower (`towerLocal 6.35, -3.15`), vintage horn loudspeaker (`Trichterlautsprecher`) under the west gable eave, 4 suspended double-sided race/odds monitors (`oddsScreenMat`) inside bays `[1, 4, 7, 10]`, `Zielpfosten` outer winning post (`0, -24.1`), `Zielspiegel` inner photo-finish mirror box (`0, -47.7`), furlong distance posts, brush & Dec 19 A-frame timber steeplechase hurdles, and the overhead dark-steel timing gantry.

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/world/architecture.js` | `grandstandWoodMat`, `grandstandBenchMat`, `grandstandSlateMat`, `pergolaGlassMat`, `grandstandLampMat` | `1080-1109` | Triplanar PBR wood/slate/hedge & turquoise conservatory glass |
| `src/world/architecture.js` | `grandstandGroup` (12 arched bays, benches, rafters, hedge, rear Glasdach) | `1111-1208` | Full 1907 timber grandstand facade & rear conservatory |
| `src/world/architecture.js` | `toteGroup`, `toteCenters`, `archColliders` | `1210-1244, 1647-1652` | Twin-octagon Tote pavilion trim + cylindrical physics colliders |
| `src/world/architecture.js` | `addContactAo` | `1246-1269` | Ground-contact AO decal skirts beneath Tower, Grandstand & Hotel |
| `src/world/architecture.js` | `batchStaticMeshes(grandstandGroup)`, `batchStaticMeshes(toteGroup)` | `1666-1667` | Collapses timber rafters/bays/pilasters into minimal draw calls |
| `src/world/realSiteElements.js` | `makeZielDiscTexture`, `makeOddsScreenTexture`, `makeDistancePostTexture` | `158-270` | Crisp CanvasTextures for Ziel target, race odds screens, distance boards |
| `src/world/realSiteElements.js` | `createFlutterFlagMaterial` | `573-590` | Wind-fluttering TSL vertex wave material for heritage banners/pennants |
| `src/world/realSiteElements.js` | `racingGroup` (`1A` Zielpfosten, `1B` Zielspiegel, `1C` distance posts, `1D` hurdles & gantry, `1E` concrete stairs, horn loudspeaker & 4 odds screens) | `596-820` | Trackside & 1907 colonnade documentary racing hardware |

## 3. Step-by-Step Procedure

1. **Respect LoD2 proud offsets**: The official Bremen March 2026 LoD2 mesh (`officialContext`) already provides the core building shell of Alte Tribüne and the Tote pavilion. Position `grandstandGroup`'s open colonnade proud at `gsFrontZ = -2.25` (with backing wall at `-1.78`, cleanly in front of LoD2 wall `-1.73`) and Tote trims at `tc.r + 0.06..0.85` so zero z-fighting occurs against the LoD2 geometry.
2. **Coordinate spaces**:
   - In `architecture.js`, build `grandstandGroup` and `toteGroup` directly in `towerLocal` (`tower.add(...)`).
   - In `realSiteElements.js`, convert via `towerToWorld(lx, lz)` or `trackToWorld(tx, tz)`, ground with `sampleTerrainHeight(wx, wz)`, and call `registerCollider(...)` for every solid post, stair, hurdle, or gantry column.
3. **Preserve batching and shadow discipline**:
   - Keep `grandstandGroup` and `toteGroup` compatible with `batchStaticMeshes` (single material per mesh, no multi-material arrays inside batched groups, standard `position`/`normal`/`uv`).
   - Set `castShadow = false` on small suspended odds monitors, thin moldings, and far distance posts in `realSiteElements.js` so shadow casters remain well below `400`.
4. **Match matte heritage PBR values**: Use `createWorldPbrMaterial('wood_painted', 0xe2dfd4, { tileMeters: 1.35, roughness: 0.89 })` for painted cream-white woodwork and `wood_weathered` (`roughness: 0.91`) for spectator benches and A-frame steeplechase timbers so sunlit Bremen wood reads authentic, never plastic.

## 4. Production Code Examples

### A. Decorative Victorian Timber Knee Braces & Tie Rods in 1907 Grandstand Bays (`src/world/architecture.js`)

```javascript
// Inside the gsBayCount column loop in grandstandGroup (src/world/architecture.js:1145-1161)
// Automatically merged into Grandstand1907 batch -> 0 extra draw calls!
for (let i = 0; i <= gsBayCount; i++) {
  const colX = gsStartX + i * gsBayW;
  addBox(grandstandGroup, [0.22, 5.3, 0.24], [colX, 2.68, gsFrontZ], grandstandWoodMat);
  // Chamfered plinth collar + timber capital ring matching historic grandstand.jpg
  addBox(grandstandGroup, [0.30, 0.34, 0.32], [colX, 0.17, gsFrontZ], concreteDark);
  addBox(grandstandGroup, [0.30, 0.12, 0.32], [colX, 4.10, gsFrontZ], grandstandWoodMat);

  if (i < gsBayCount) {
    const bayCenterX = colX + gsBayW * 0.5;
    const archMesh = new THREE.Mesh(archSpanGeo, grandstandWoodMat);
    archMesh.position.set(bayCenterX, 4.15, gsFrontZ - 0.12);
    archMesh.castShadow = true;
    archMesh.receiveShadow = true;
    grandstandGroup.add(archMesh);

    // Subtle dark wrought-iron tension rod tying front column capital back to rear beam
    const rod = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.028, 1.55), steel);
    rod.position.set(colX, 4.16, gsFrontZ + 0.72);
    rod.castShadow = false;
    rod.receiveShadow = true;
    grandstandGroup.add(rod);
  }
}
```

### B. Dusk-Reactive Backlit Race/Odds Display Material (`src/world/realSiteElements.js`)

```javascript
// Upgrade oddsScreenMat in src/world/realSiteElements.js (lines ~550 & 796-816)
// so heritage CRT/LCD odds boards glow subtly under the shaded 1907 canopy at dusk
const uOddsGlow = uniform(0.35);
const oddsScreenTex = makeOddsScreenTexture();
const oddsScreenMat = new THREE.MeshStandardNodeMaterial({
  map: oddsScreenTex,
  roughness: 0.26,
  metalness: 0.08,
});
oddsScreenMat.emissiveNode = Fn(() =>
  texture(oddsScreenTex, uv()).rgb.mul(mix(float(0.18), float(0.85), uOddsGlow))
)();

// Inside updateFromWeather(state) (src/world/realSiteElements.js:2418):
// uOddsGlow.value = 1.0 - THREE.MathUtils.smoothstep(state.daylight, 0.15, 0.75);
```

### C. Grounding Heritage Racing Props & Colliders in `realSiteElements.js`

```javascript
// Pattern for adding any new grandstand apron or Zielgerade heritage fixture
// while preserving terrain seating, grass exclusion, and Rapier collision sync
function addGrandstandApronSign(parent, lx, lz, tex) {
  const [wx, wz] = towerToWorld(lx, lz);
  const wy = sampleTerrainHeight(wx, wz);
  const g = new THREE.Group();
  g.position.set(wx, wy, wz);
  g.rotation.y = TOWER_ROTATION;

  // Concrete collar + dark steel posts + matte laminated board (0 shadow casters on small trim)
  addBox(g, [0.16, 0.14, 0.16], [-0.42, 0.07, 0], concreteMat, null, false);
  addBox(g, [0.16, 0.14, 0.16], [0.42, 0.07, 0], concreteMat, null, false);
  addBox(g, [0.055, 1.55, 0.055], [-0.42, 0.80, 0], darkSteelMat, null, true);
  addBox(g, [0.055, 1.55, 0.055], [0.42, 0.80, 0], darkSteelMat, null, true);
  const boardMat = new THREE.MeshStandardNodeMaterial({ map: tex, roughness: 0.48, metalness: 0.04 });
  const board = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.62, 0.045), boardMat);
  board.position.set(0, 1.24, 0);
  board.castShadow = false;
  board.receiveShadow = true;
  g.add(board);

  parent.add(g);
  registerGrassExclude(wx, wz, 1.2, 0.6, TOWER_ROTATION);
  registerCollider(wx, wy + 0.8, wz, 0.96, 1.6, 0.24, TOWER_ROTATION);
}
```

## 5. Domain Pitfalls & Guardrails

- **Never overlap `tower` and `grandstandGroup` at `X = +4.75`**: The tower's photo-aligned side stair reaches `x = 4.66` (`TOWER_STAIR_SPEC.landings[0]`), and the grandstand starts cleanly at `gsStartX = 4.75` with its concrete entry stair at `(6.35, -3.15)`. Keep that `9 cm` seam clean so railings never clip the first timber column.
- **Avoid double-layering roof snow/z-fighting on the LoD2 grandstand roof**: Let `officialContext` (`grandstandSlateMat`) own the main pitched roof volume while `grandstandGroup` owns the overhanging front eave (`z = gsFrontZ - 0.28`), rear glass conservatory (`z = +25.3`), and colonnade bays.
- **Verify `Zielpfosten` / `Zielspiegel` optical line**: Both sit at `towerLocal X = 0.0` (`z = -24.1` outer rail, `z = -47.7` inner rail), aligned strictly with the Commentator Tower's center photo-finish slit (`X = 0.0`). Never shift their `X` coordinate.
- **Keep contact AO decals offset cleanly**: `aoDecalMat` uses `depthWrite: false`, `polygonOffset: true`, `polygonOffsetFactor: -2`, and `y = terrainAtTowerLocal(lx, lz) + 0.03` so dark shadow skirts never z-fight the DOP10 detail terrain mesh.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime viewpoints via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **1907 Alte Tribüne colonnade & dusk bay lamps**: `window.__galoppWorld.setSeason('exhibition'); window.__galoppWorld.jumpToMinute(1150); window.__galoppWorld.teleportPlayer(-155, 86, 2.8);` — inspect all 12 timber arches, loge dividers, benches, rafters, suspended odds screens, horn loudspeaker, and zero LoD2 z-fighting.
   - **Rear Glasdach conservatory & Twin-Octagon Tote Pavilion**: `window.__galoppWorld.jumpToMinute(900); window.__galoppWorld.teleportPlayer(-126, 126, 0.4);` — inspect turquoise glass roof, white trusses, Führring transition, and Tote octagonal eaves.
   - **Zielpfosten, Zielspiegel & steeplechase jumps**: `window.__galoppWorld.teleportPlayer(-182, 74, 0.2);` — verify optical alignment of winning posts to tower axis; then `teleportPlayer(62, -138, 0.5);` for the Dec 19 A-frame timber steeplechase jump.
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/architecture.js,src/world/realSiteElements.js"
   ```
