---
id: "22"
name: interim-use-cultural-zones
cluster: documentary-props-infrastructure
role: "Interim-Use Cultural Zones Specialist"
model: flash
write_access: true
ledger_domain: world
owned_files:
  - src/world/realSiteElements.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/engine/pbrTextures.js
  - .agents/skills/field-to-world/SKILL.md
budget_guard: "batchStaticMeshes merges all static props; InstancedMesh for molehills/fences/bulbs; exclude only windFlags & turbineRotor"
description: "Build and refine Galop de Porc Flatterweg, GaloppGarten, Draußenschule, BogenErfahrung, Biergarten, Golf-Point range infra, and west equestrian arenas."
system_prompt: >-
  You are the Interim-Use Cultural Zones Specialist owning src/world/realSiteElements.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/22-interim-use-cultural-zones.md before editing. Ground every Flatterweg, GaloppGarten, Draußenschule, BogenErfahrung, Biergarten, Driving Range, and equestrian prop on sampleTerrainHeight or createTerrainConformingRect, pairing solid footprints with registerCollider and registerGrassExclude. Keep static meshes batchable under RealSite2026 while excluding animated windFlags and turbineRotor. Finish only after npm run build, npm run audit:perf, headless WebGPU visual inspection, and ledger logging pass.
---

# 22 · Interim-Use Cultural Zones (`interim-use-cultural-zones`)

## 1. Mission & Realism Target

Maintain documentary fidelity across all living *ZwischenZeitZentrale* ("Galop de Porc", 2020–2028) and precinct zones in `src/world/realSiteElements.js`:
- **Zone 2 · Flatterweg axis**: south/north trailhead gates (`130.5, 189.0` & `157.5, -193.5`), 4 concrete/larch rest decks, ~22 wind-fluttering Bas&Aer *Flatterfahnen* pennants, cobalt laser-cut *"Ready to ride?"* cutout sign + red/white *Absperrband* stakes (`towerLocal 28.0, -59.5`), lime-green & pastel-blue *Liegebänke* loungers on paver pads, instanced meadow molehills (*Maulwurfshügel*), and OSM infield timber fences with Flatterweg pedestrian openings.
- **Zone 3 · GaloppGarten (Sportgarten e.V.)**: charcoal/crimson *Zirkuswagen* (`183.5, -104.0`) with barrel roof & white canopy porch, cobalt 20 ft *Verleih-Container* (`186.5, -96.0`), fenced *Soccercourt* (`168.0, -96.0`) with open south doorway, and wooden BMX funbox + slackline (`174.0, -83.5`).
- **Zone 4 · Draußenschule (Oberschule Sebaldsbrück)**: lakeside classroom cabin + 10-stool *Sitzkreis* (`378, 91`), weathered *"SCHULGELÄNDE"* gate + official *"Schulgebiet"* pole sign (`368.5, 93.0`), tool shed + rain barrels (`398, 113`), *GemüseAckerdemie Schulgarten* (`315, 29`) with 9 terrain-snapped crop rows, 6 raised beds & arched polytunnel, and walkable *Ostsee* wooden observation pier (`478.2, 78.5`).
- **Zones 5–9**: *BogenErfahrung* longbow range (`408, -46`), ATLANTIC Biergarten tables/parasols/festoon garlands (`-198, 166.5`), garden gazebo (`-246, 172`), *Kinderspielplatz* (`-255, 162`), twin *Kassenhäuschen* booths & 10 hotel flagpoles, always-visible Bremer Golf-Point driving range bays/floodlights/netting (`-240, -76`), west equestrian sand dressage arena (`-376, -180`), 3 paddocks (`-382..-335, -125`), *Turnierplatz* (`-425, -67`), and distant wind turbine (`415, -540`).

## 2. File Ownership & Code Anchors

- `src/world/realSiteElements.js:49-420` — Procedural signage & netting textures (`makeSignTexture`, `makeArcheryTargetTexture`, `makeVerticalBannerTexture`, `makePennantTexture`, `makeReadyToRideTexture`, `makeAbsperrbandTexture`, `makeSchulgelaendePlankTexture`, `makeSchulgebietPoleSignTexture`, `makeMeshNetTexture`).
- `src/world/realSiteElements.js:449-481` — `registerCollider`, `registerGrassExclude`, and `createTerrainConformingRect(cx, cz, width, depth, yaw, yOffset, mat, segX, segZ)`.
- `src/world/realSiteElements.js:574-592` — `createFlutterFlagMaterial(tex, amp)` TSL vertex wind-wave shader + `windFlags` registry.
- `src/world/realSiteElements.js:821-2414` — Zones 2 through 8 (`flatterGroup`, `ggGroup`, `dsGroup`, `archGroup`, `hotelZone`, `rangeInfra`, `eqGroup`).
- `src/world/realSiteElements.js:2416-2496` — `isExcludedForGrass`, `updateFromWeather(state)` (downwind flag alignment, dusk glow, wet/snow material shifts), Zone 9 wind turbine (`turbineRotor`), `update(delta, nowSec, state)`, and `batchStaticMeshes`.

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain world --last 6`.
2. **Choose terrain grounding primitive**:
   - Use `createTerrainConformingRect` for any ground patch `>= 4 m` wide (Soccercourt pitch, Schulgarten soil pad, playground sandpit, dressage arena, paddocks) so slopes never clip or hover.
   - Inside sloped rotated zone groups (like `Schulgarten` or `Dressurviereck`), compute relative elevation via local `dy = sampleTerrainHeight(wx, wz) - groupBaseY` for every sub-prop (raised beds, polytunnel ribs, jump standards).
3. **Pair every footprint with exclusion & physics**:
   - Call `registerGrassExclude(cx, cz, w + margin, d + margin, yaw)` for decks, pads, courts, gardens, and containers so 3D meadow grass stays clear.
   - Leave intentional entry openings in fenced enclosures (Soccercourt south 2.8 m gap, Dressurviereck east 3.6 m gap, paddocks north 3.0 m gap, Flatterweg fence crossings) and match collider gaps 1:1.
4. **Use TSL wind & weather hooks**:
   - Push every wind-oriented flag/banner into `windFlags` (`{ mesh, offsetYaw }`) so `updateFromWeather` aligns it downwind and `batchStaticMeshes` excludes it automatically.
   - Reuse dusk-reactive materials (`festoonBulbMat`, `warmCabinWindowMat`, `floodlightLedMat`) and seasonal wood/sand materials (`larchWoodMat`, `weatheredOakMat`, `sandFootingMat`) rather than inventing unhooked duplicates.
5. **Preserve draw-call discipline**: Batch static additions through existing shared materials; use `InstancedMesh` for repeated small clusters (molehills, festoon bulbs, fence posts/rails).

## 4. Production Code Examples

### A. Terrain-Conforming Zone Pad with Relative Sub-Prop Snapping (`src/world/realSiteElements.js`)

```js
// Inside createRealSiteElementsSystem()
const gx = 315.0, gz = 29.0, yaw = -0.26;
const gy = sampleTerrainHeight(gx, gz);
const zoneGroup = new THREE.Group();
zoneGroup.position.set(gx, gy, gz);
zoneGroup.rotation.y = yaw;

// Subdivided ground patch hugs DGM1 relief with zero floating corners
const padMesh = createTerrainConformingRect(gx, gz, 14.0, 9.0, yaw, 0.07, richSoilMat, 8, 6);
dsGroup.add(padMesh);

const gCos = Math.cos(yaw);
const gSin = Math.sin(yaw);
const localDy = (lx, lz) =>
  sampleTerrainHeight(gx + lx * gCos + lz * gSin, gz - lx * gSin + lz * gCos) - gy;

// Raised bed seated accurately onto local slope
const bx = 4.2, bz = -1.8;
const dy = localDy(bx, bz);
addBox(zoneGroup, [3.1, 0.78, 1.35], [bx, dy + 0.39, bz], larchWoodMat);
dsGroup.add(zoneGroup);

registerGrassExclude(gx, gz, 15.6, 10.6, yaw);
registerCollider(gx + bx * gCos + bz * gSin, gy + dy + 0.39, gz - bx * gSin + bz * gCos, 3.1, 0.78, 1.35, yaw);
```

### B. Downwind TSL Fluttering Pennant / Feather Banner (`src/world/realSiteElements.js`)

```js
// Reuses live uWindSpeed uniform and windFlags exclusion list for batchStaticMeshes
const bannerTex = makeVerticalBannerTexture('GALOP DE PORC', '#1c4430', '#e5bc4b');
const bannerMat = createFlutterFlagMaterial(bannerTex, 0.075);
const bannerGeo = new THREE.PlaneGeometry(0.72, 2.15, 6, 3);
bannerGeo.translate(0.36, 0, 0); // Anchor hoist edge at local x = 0 so pole attaches cleanly

const fy = sampleTerrainHeight(fx, fz);
const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.04, 4.2, 6), larchWoodMat);
pole.position.set(fx, fy + 2.1, fz);
pole.castShadow = true;

const flag = new THREE.Mesh(bannerGeo, bannerMat);
flag.position.set(fx, fy + 3.05, fz);
flag.castShadow = false; // Zero extra shadow-pass cost on waving cloth
flatterGroup.add(pole, flag);
windFlags.push({ mesh: flag, offsetYaw: 0.04 });
```

### C. Instanced OSM Infield Timber Fence with Pedestrian Crossing Gaps (`src/world/realSiteElements.js`)

```js
// Leave clean pedestrian openings where Flatterweg crosses OSM fence polylines!
if (Math.hypot(mx - 125, mz - 122) < 9 || Math.hypot(mx - 150, mz + 140) < 11) continue;
const len = Math.hypot(bx - ax, bz - az);
const ha = sampleTerrainHeight(ax, az);
const hm = sampleTerrainHeight(mx, mz);
fencePosts.push({ x: ax, y: ha + 0.62, z: az, yaw });
fenceRails.push({ x: mx, y: hm + 1.08, z: mz, len: len + 0.04, yaw });
fenceRails.push({ x: mx, y: hm + 0.58, z: mz, len: len + 0.04, yaw });
registerCollider(mx, hm + 0.59, mz, len + 0.06, 1.18, 0.16, yaw, { vaultable: true });

// Collapse all posts & rails into 2 InstancedMeshes (castShadow=false on rails to guard shadow budget)
const postInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.055, 0.065, 1.24, 6), weatheredOakMat, fencePosts.length);
postInst.castShadow = true;
postInst.receiveShadow = true;
const railInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.06, 0.045), darkTimberMat, fenceRails.length);
```

### Zone Coordinate & Entry-Opening Reference

| Zone | Anchor (World XZ) | Key Ground Patch / Pad | Mandatory Pedestrian Opening |
| --- | --- | --- | --- |
| Flatterweg Rest Decks | `(21,62), (61,5), (100,-30), (117,-72)` | `5.2 × 3.2 m` concrete/larch pad | Fence gaps `(125, 122)` & `(150, -140)` |
| GaloppGarten Soccercourt | `(168.0, -96.0)`, `yaw -0.18` | `14 × 9 m` striped turf rect | `2.8 m` south doorway (`x ∈ [-1.4, 1.4]`) |
| Draußenschule & Pier | Cabin `(378, 91)`, Garden `(315, 29)`, Pier `(478.2, 78.5)` | `38 × 22 m` tilled soil rect | Walkable pier deck collider at `deckY - 0.04` |
| BogenErfahrung | `(408.0, -46.0)`, `yaw 0.24` | `24 × 16 m` grass exclusion | Open south shooting line (`lz = +8.2`) |
| Driving Range Bays | `(-240.0, -76.0)`, `yaw -10.5°` | `6.2 × 76 m` concrete apron | `5.1 m` clearance behind Golf Mode tee mats |
| Equestrian Arenas | Dressage `(-376, -180)`, Paddocks `(-382..-335, -125)` | `30 × 62 m` & `18.5 × 22 m` sand | East `3.6 m` dressage gate; north `3.0 m` paddock gates |

## 5. Domain Pitfalls & Guardrails

- **Driving Range clearance for Golf Mode**: Keep `rangeInfra` mats at local `x = 5.25` with `5.1 m` clear behind the tee line inside the 6.2 m bay so Golf Mode camera & swing arc never clip the back timber wall (`local x = 0.10`).
- **Walkable Ostsee pier deck**: `Ostsee Wooden Observation Jetty` registers a horizontal walkable collider (`registerCollider(bankX - pierLen * 0.5, deckY - 0.04, bankZ, pierLen, 0.18, pierW, 0)`) — verify deck top aligns with `deckY + 0.05` so boots step smoothly from east bank onto planks.
- **No overlapping shadows on large horizontal pads**: Keep `cast = false` on ground pads, soil mounds, crop beds, and paver slabs (`addBox(..., null, false)`) to preserve shadow-caster headroom and prevent self-shadow acne.
- **Exclude animated nodes before `batchStaticMeshes`**: Any new animated mesh (revolving sign, waving banner, moving gate) MUST be pushed to `excludeList` before line 2492 or `batchStaticMeshes` will bake it permanently static.
- **Alpha-cutout signage vs transparency**: Use `alphaTest: 0.42, transparent: false` (like `makeReadyToRideTexture`) for steel cutout signs so shadows and depth sorting stay crisp under WebGPU.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf gates**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Verify `realSiteZones`, `realSiteFlags`, `realSiteColliders` in telemetry and all 5 perf checks `[PASS]`.
2. **Targeted WebGPU visual checks** via `window.__galoppWorld`:
   - **GaloppGarten**: `window.__galoppWorld.teleportPlayer(176, -108, 2.7)` — inspect charcoal/red *Zirkuswagen*, cobalt container, Soccercourt pitch seams, and open entry gap.
   - **Draußenschule & Ostsee Pier**: `window.__galoppWorld.teleportPlayer(365, 97, -1.0)` (gate + cabin + Sitzkreis) and `window.__galoppWorld.teleportPlayer(482, 78, 1.55)` (pier deck seating).
   - **Flatterweg Ready-to-Ride & Loungers**: `window.__galoppWorld.teleportPlayer(14, -64, -1.2)` and `window.__galoppWorld.teleportPlayer(22, 52, -0.8)` — check alphaTest cutout, Absperrband, molehills, and paver flushness.
   - **Biergarten Dusk Festoon Glow**: `window.__galoppWorld.jumpToMinute(1200)` + `window.__galoppWorld.teleportPlayer(-196, 178, 0.0)` — confirm warm glowing garlands without bloom blow-out.
3. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/realSiteElements.js"
   ```
