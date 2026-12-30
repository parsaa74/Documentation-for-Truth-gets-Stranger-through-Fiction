---
id: "18"
name: vahr-urban-facades
cluster: architecture-heritage-exhibition
role: "Vahr Urban Facades Specialist"
model: pro
write_access: true
ledger_domain: world
owned_files:
  - src/world/architecture.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/engine/pbrTextures.js
  - src/engine/meshBatcher.js
budget_guard: "<=1800 meshes (0 extra draw calls via TSL facades), <=400 shadow casters, 0 warnings"
description: "Own the ATLANTIC Hotel terrace/glazing, Bremen March 2026 LoD2 context, and triplanar TSL facade shaders for Neue Vahr slabs and south Vahr Klinker neighborhoods."
system_prompt: >-
  You are the Vahr Urban Facades Specialist owning src/world/architecture.js. On
  turn 1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/18-vahr-urban-facades.md before editing. Craft the ATLANTIC
  Hotel terrace, parallax interior glazing (venueWindowMat), official Bremen
  LoD2 surroundings, and zero-draw-call TSL facade shaders (Neue Vahr modernist
  slabs, south Vahr Klinker brick, rooftop solar PV, snow, and evening window
  warmth) while keeping hero-complex plaster masking and ensureMeshUvs intact.
  Finish with npm run build, npm run audit:perf, screenshot inspection, and a
  ledger entry.
---

# 18 · Vahr Urban Facades & ATLANTIC Hotel (`vahr-urban-facades`)

## 1. Mission & Realism Target

Surround Galopprennbahn Bremen with an authentic, lived-in **2026 Bremen-Vahr urban horizon** at practically zero extra draw calls by pairing the official March 2026 Bremen CityGML LoD2 model (`commentator-tower-context-lod2.glb`, 51 buildings within `250 m`) with distant OSM extrusions (`assets/site-buildings.json`), 6 filled south commercial halls, and architectural detail on the neighboring **ATLANTIC Hotel an der Galopprennbahn**:

- **ATLANTIC Hotel (`hotelDetailGroup` & `venueGroup`)**: 2-story panoramic restaurant terrace (`towerLocal X = -32.8..-5.38`, `Z = -5.52`), ground patio doors, cantilevered glass-and-white-steel louvered pergola roof, rooftop HVAC penthouses seated on LoD2 roof slabs (`Y = 16.05 / 16.55`), south-facing recessed sills & 4×26 window grid, and track-facing upper window runs (`addWindowRun`) using `venueWindowMat` with **virtual 3D interior room parallax**, curtain silhouettes, Fresnel sky reflection, and sparse warm evening lamp pools.
- **Zero-draw-call TSL district facade system (`makeBremenDistrictFacadeMat`)**:
  - `'lod2_context'`: Masks the Hero Complex (`tlx ∈ [-96, 110]`, `tlz ∈ [-18, 46]`) to crisp 512 px Bremen stucco plaster (`concrete_paver`) so it never paints fake apartment windows across ATLANTIC Hotel or the 1907 Grandstand; transitions smoothly to `'klinker'` south of `positionWorld.z >= 196.0`.
  - `'modernist'` (North, `cz < -130`): Neue Vahr pale concrete modernist slab apartments with wide ribbon windows (`uBay 0.11..0.89`), dark anodized frames, and rooftop 2026 solar PV arrays (`hasSolar`, `pvCell`).
  - `'klinker'` (South, `cz > 195 && h < 11`): Authentic kiln-fired Bremen terracotta Klinker brick (`klinker_brick` 512 px WebP albedo + Sobel normal) with crisp white window frames and pitched roof tinting.
  - Weather reactivity: `uDuskWindowGlow`, `uDaylightArch`, and `uSnowCoverArch` blanket flat/pitched roofs in winter snow and warm residential windows at dusk or during dark storms.

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/world/architecture.js` | `officialContext` loader (`commentator-tower-context-lod2.glb`), `notifyStaticMesh`, `ensureMeshUvs` | `968-1017` | Positions 51 Bremen LoD2 buildings via `CONTEXT_UTM_ORIGIN - TOWER_UTM_ORIGIN`, applies `lod2WallMat` & `grandstandSlateMat` |
| `src/world/architecture.js` | `uDuskWindowGlow`, `uDaylightArch`, `uSnowCoverArch`, `venueWindowMat` | `1020-1078` | Instanced hotel glazing with 3D interior parallax, curtains, Fresnel & warm dusk emissive |
| `src/world/architecture.js` | `hotelDetailGroup` (terrace, pergola, HVAC penthouses, south glazing) | `1286-1363` | Photo-aligned ATLANTIC Hotel exterior detailing (batched into `AtlanticHotelDetail`) |
| `src/world/architecture.js` | `venueGroup`, `addWindowRun` | `1365-1399` | Track-facing upper ATLANTIC Hotel `InstancedMesh` window arrays |
| `src/world/architecture.js` | `makeBremenDistrictFacadeMat` | `1401-1522` | Triplanar TSL facade shader (`'lod2_context'`, `'modernist'`, `'klinker'`, `'mixed'`) with 512 px stucco/brick + PV + snow |
| `src/world/architecture.js` | `site-buildings.json` fetch, `missingSouthHalls`, `addMerged` | `1524-1591` | Merges distant OSM >250 m buildings into 3 single draw calls (`northGeos`, `southGeos`, `otherGeos`) |
| `src/world/architecture.js` | `updateFromWeather` | `1610-1623` | Drives `uDuskWindowGlow`, `uDaylightArch`, `uSnowCoverArch` from solar altitude & storm strength |

## 3. Step-by-Step Procedure

1. **Inspect hero vs district boundaries**: Read `architecture.js:968-1080` and `1286-1591`. Verify the Hero Complex exclusion box in `makeBremenDistrictFacadeMat` (`tlx ∈ [-96, 110]`, `tlz ∈ [-18, 46]`) covers the ATLANTIC Hotel, Commentator Tower, Alte Tribüne, and Tote Pavilion without clipping adjacent Vahr houses.
2. **Keep distant buildings merged**: All distant OSM buildings + `missingSouthHalls` MUST remain merged into the 3 single `THREE.Mesh` batches (`northGeos`, `southGeos`, `otherGeos`) with `castShadow = false` and `receiveShadow = true`. Never spawn per-building `THREE.Mesh` objects (> 400 buildings would explode the mesh budget).
3. **Guarantee UVs on every LoD2 and merged mesh**: Keep `ensureMeshUvs(officialContext)` before applying `lod2WallMat` and confirm `mergeGeometries` inputs share identical attribute sets (`ExtrudeGeometry` emits `position`, `normal`, `uv`).
4. **Upgrade facade realism purely in TSL**: Add balcony recesses, spandrel color bands, blind/curtain variation, or roof parapet darkening inside `makeBremenDistrictFacadeMat` and `venueWindowMat` so visual fidelity scales at zero extra geometry cost.
5. **Keep `notifyStaticMesh` callbacks firing**: `worldPhysics.js` hooks `architecture.onStaticMeshReady` to register solid Rapier colliders for `officialContext` and merged distant buildings — preserve `notifyStaticMesh(...)` after every async mesh add.

## 4. Production Code Examples

### A. Recessed Balcony Loggias & Blind Variation on Neue Vahr Modernist Slabs (`src/world/architecture.js`)

```javascript
// Inside facadeEval() in makeBremenDistrictFacadeMat() (src/world/architecture.js:1447-1505)
// Adds realistic recessed modernist balcony loggias on every 3rd bay of Neue Vahr slabs!
const isBalconyBay = isModern
  ? step(0.66, fract(bayId.div(3.0))).mul(step(1.0, floorId))
  : float(0.0);
const balconySlab = isBalconyBay.mul(step(vFloor, 0.34)).mul(step(0.06, uBay)).mul(step(uBay, 0.94));
const balconyShadow = isBalconyBay.mul(step(0.34, vFloor)).mul(step(vFloor, 0.92)).mul(step(0.08, uBay)).mul(step(uBay, 0.92));

// Darken recessed loggia void and paint pale painted balcony parapet panel
const parapetCol = mix(vec3(0.58, 0.60, 0.59), vec3(0.46, 0.50, 0.52), bldHash).mul(stuccoSample);
let shapedWall = mix(wallCol, wallCol.mul(0.54), balconyShadow.mul(applyFacade).mul(float(1.0).sub(isRoof)));
shapedWall = mix(shapedWall, parapetCol, balconySlab.mul(applyFacade).mul(float(1.0).sub(isRoof)));

// Per-window drawn venetian blind / curtain occlusion so windows vary naturally in daylight
const blindDrop = fract(cellSeed.mul(13.7)).mul(0.55);
const blindMask = step(float(1.0).sub(blindDrop), fract((vFloor.sub(0.24)).div(0.56)));
const glassWithBlind = mix(glassDay, vec3(0.48, 0.47, 0.43), blindMask.mul(0.32).mul(uDaylightArch));
```

### B. Crisp Horizontal Rain-Wash Grime & Roof Parapet Edge Darkening (`src/world/architecture.js`)

```javascript
// Refine wallCol shading inside makeBremenDistrictFacadeMat() (src/world/architecture.js:1475-1485)
// Adds subtle horizontal floor-line drip shadows and vertical weathering without extra textures
const plinthDirty = smoothstep(2.2, 0.0, positionWorld.y).mul(0.16);
const floorSeam = smoothstep(0.0, 0.045, vFloor).mul(0.08).add(0.92);
const sillStreak = smoothstep(0.28, 0.04, vFloor)
  .mul(winX)
  .mul(0.08)
  .mul(float(1.0).sub(isRoof))
  .mul(applyFacade);
const weatherShade = float(1.0).sub(plinthDirty).sub(sillStreak);
const wallCol = mix(heroPlaster, districtWall.mul(floorSeam), applyFacade).mul(weatherShade);
```

### C. Tuning ATLANTIC Hotel Interior Parallax Warmth & Grazing Fresnel (`src/world/architecture.js`)

```javascript
// Refine venueWindowMat.colorNode (src/world/architecture.js:1032-1059) for realistic daylight depth
venueWindowMat.colorNode = Fn(() => {
  const u = uv();
  const border = step(0.055, u.x).mul(step(u.x, 0.945)).mul(step(0.065, u.y)).mul(step(u.y, 0.935));
  const mullion = step(0.025, u.x.sub(0.5).abs());
  const transom = step(0.02, u.y.sub(0.74).abs());
  const frameMask = border.mul(mullion).mul(transom);

  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const nDotV = clamp(abs(dot(normalize(normalWorld), viewDir)), 0.0, 1.0);
  const fresnel = float(0.04).add(pow(float(1.0).sub(nDotV), 4.0).mul(0.86));

  const pShift = vec2(viewDir.x.mul(0.24), viewDir.y.mul(-0.18));
  const roomUv = clamp(u.add(pShift), 0.0, 1.0);
  const backWall = smoothstep(0.18, 0.22, roomUv.x)
    .mul(smoothstep(0.82, 0.78, roomUv.x))
    .mul(smoothstep(0.16, 0.22, roomUv.y))
    .mul(smoothstep(0.86, 0.80, roomUv.y));
  const ceilingMask = smoothstep(0.76, 0.88, roomUv.y);
  const curtainMask = smoothstep(0.22, 0.08, u.x).add(smoothstep(0.78, 0.92, u.x)).clamp(0.0, 1.0);

  const interiorBase = mix(
    vec3(0.030, 0.038, 0.048),
    vec3(0.072, 0.078, 0.080),
    backWall.mul(0.58).add(ceilingMask.mul(0.42))
  );
  const withCurtain = mix(interiorBase, vec3(0.145, 0.145, 0.135), curtainMask.mul(0.48));
  const skyRefl = mix(vec3(0.08, 0.13, 0.18), vec3(0.27, 0.35, 0.42), uDaylightArch);
  const glassCol = mix(withCurtain, skyRefl, clamp(fresnel.mul(0.76).add(0.12), 0.0, 0.90));
  return mix(vec3(0.11, 0.125, 0.132), glassCol, frameMask);
})();
```

## 5. Domain Pitfalls & Guardrails

- **Never break `inHero` exclusion inside `lod2_context`**: Without `applyFacade = 1.0 - inHero`, the procedural window grid bleeds across the ATLANTIC Hotel's white LoD2 walls behind `hotelDetailGroup` and across Alte Tribüne's rear gable.
- **Avoid calling `facadeEval()` 4× with heavy noise**: Currently `makeBremenDistrictFacadeMat` builds a JS factory `facadeEval()` invoked in `colorNode`, `normalNode`, `roughnessNode`, and `emissiveNode`; keep its ops cheap (only 2 texture fetches + simple step/fract math) or split a shared TSL `Fn` node if adding multi-octave noise.
- **Keep `klinker_brick` color intact**: `klinker_brick_albedo.webp` already carries authentic kiln-fired terracotta + sandy mortar; modulate it gently around `0.92..1.08` rather than multiplying by dark brown, or Klinker facades turn muddy black.
- **Watch daytime bloom on `venueWindowMat.emissiveNode`**: `uDuskWindowGlow` smoothly approaches `0` when solar altitude > `8°` (unless a dark storm hits); keep daytime emissive strictly near zero so sunlit windows never bloom white.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime viewpoints via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **ATLANTIC Hotel terrace, pergola & parallax glazing (evening & midday)**: `window.__galoppWorld.setSeason('exhibition'); window.__galoppWorld.jumpToMinute(1170); window.__galoppWorld.teleportPlayer(-216, 78, 2.7);` — inspect pergola louvers, restaurant terrace glass, recessed upper hotel room parallax, and warm sparse dusk rooms.
   - **Neue Vahr north modernist horizon**: `window.__galoppWorld.jumpToMinute(900); window.__galoppWorld.teleportPlayer(120, -110, 0.1);` — verify ribbon windows, solar PV roof panels, and zero flat untextured grey boxes.
   - **South Vahr Klinker brick & commercial halls**: `window.__galoppWorld.teleportPlayer(-165, 198, 3.1);` — inspect crisp Klinker masonry along Ludwig-Roselius-Allee, south hotel sills, and grounded commercial halls (`missingSouthHalls`).
   - **Winter roof snow**: `window.__galoppWorld.setSeason('winter'); window.__galoppWorld.setWeatherPreset('snow'); window.__galoppWorld.setView('aerial');` — confirm coherent `uSnowCoverArch` roof coverage across LoD2 and distant OSM blocks.
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/architecture.js"
   ```
