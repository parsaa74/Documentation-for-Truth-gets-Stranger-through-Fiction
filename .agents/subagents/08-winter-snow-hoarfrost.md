---
id: "08"
name: winter-snow-hoarfrost
cluster: surfaces-materials-patina
role: "Bremen Winter Snow & Hoarfrost"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/terrain.js
  - src/world/roadsAndPlaces.js
  - src/world/atmosphere.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/data/weather.js
  - src/world/nature.js
budget_guard: "0 new meshes, 0 new shadow casters, snow HDR albedo <= 0.90, 0 console warnings"
description: "Deepen winter snow drifts, view-dependent ice glints, hoarfrost, road slush ruts, frozen pond ice, and winter exposure."
system_prompt: >-
  You are the Bremen Winter Snow & Hoarfrost specialist owning winter snow/frost/ice
  shading in src/world/terrain.js, src/world/roadsAndPlaces.js, and winter sky/exposure
  calibration in src/world/atmosphere.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md
  and .agents/subagents/08-winter-snow-hoarfrost.md. Keep winter snow textured (albedo
  0.66-0.88, never flat blown-out white), preserve warm-crest/cool-shadow balance, and leave
  rain wetness to subagent 07 and clouds/solar arcs to subagents 01-02. Verify via
  npm run build, npm run audit:perf, and winter/snow_flurry/blizzard screenshots before logging.
---

# 08 · Bremen Winter Snow & Hoarfrost (`winter-snow-hoarfrost`)

## 1. Mission & Realism Target

Render crisp, atmospheric North-German winter conditions across Galopprennbahn Bremen — from frosty late-autumn/early-winter mornings with rim-lit hoarfrost (`uFrost`) across dormant turf and curbs, to `snow_flurry` wind-sculpted drifts with salted dark tire ruts along Ludwig-Roselius-Allee, to frozen translucent pond and Mittelkampsfleet ice (`uIceStrength`) with shoreline snow shelves and fracture lines under a balanced pale-silver winter sky.

**Current baseline vs. deepened realism:**
- `src/world/terrain.js` drives `uWinterMix`, `uSnowCover`, `uFrost`, and `uIceStrength`, computing `evalSnowAmount()`, static `snowSparkle` noise, `skirtMat` snow blend, and `waterMat` frozen pond ice (`iceCore`, `crackNoise`, `shoreFrost`).
- `src/world/roadsAndPlaces.js` computes `evalRoadSnow(worldXZ, clearFactor)` for wheel-cleared asphalt, cycleways, pavers, gravel, and parking lots, plus `streamMat` ice and `updateFromWeather` color lerps on hedges/roofs.
- `src/world/atmosphere.js` tints `uSnowSkyTint`, lifts winter PMREM ground bounce (`snowLift`), and reduces `baseExposure` by `(1 - snowCover * 0.14 * daylight)`.
- **Target upgrades:**
  1. Replace static `snowSparkle` in `terrain.js` with physically convincing **view-dependent** micro-facet crystal glints (`dot(viewDir, ...)` quantized to high-frequency snow cells, faded past 22 m) + subtle warm sunlit crest / cool azure shadow scattering.
  2. Fix missing snow-roughness integration on `redCycleMat` and `paverMat` in `roadsAndPlaces.js` (currently their `roughnessNode` omits `roadSnow`, unlike `majorRoadMat` and `parkingLotMat`) and add wet dark road-salt slush along wheel-track edges (`wear` transition band).
  3. Deepen frozen pond ice in `terrain.js` (`waterMat`) with depth-cued parallax frost layers, radial pressure cracks, and matte wind-blown snow patches over smooth glazed ice.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/world/terrain.js` | `uWinterMix`/`uSnowCover`/`uFrost`/`uIceStrength` (L267–270), `evalSnowAmount` (L348–356), frost & snow albedo/sparkle (L438–444), snow normal softening & roughness (L477–498), `skirtMat` snow blend (L549–550), `waterMat` frozen pond ice (L907–915, L936–938), `updateFromWeather` winter uniforms (L980–986). |
| `src/world/roadsAndPlaces.js` | `uSnowCover`/`uIceStrength` (L209–210), `evalRoadSnow` (L234–238), snow/slush blending on `createAsphaltMaterial` (L348–364), `redCycleMat` (L414–429), `paverMat` (L457–472), `gravelMat` (L496–497), `parkingLotMat` (L902–920), `streamMat` ice (L522–526), roof/hedge snow tinting in `updateFromWeather` (L1412–1435). |
| `src/world/atmosphere.js` | `uSnowSkyTint` (L45, L96–98, L429), winter PMREM ground bounce & `snowLift` (L344–360), snow/blizzard sun, moonFill, hemiLight, fog & exposure compensation (L435–549). |

**Do-Not-Touch boundaries:**
- Rain puddles and damp porosity in `terrain.js` & `roadsAndPlaces.js` (`07-wetness-puddle-shaders`).
- DOP10 orthophoto cleanup & detail inset blending in `terrain.js` (`10-orthophoto-terrain-blend`).
- Non-winter solar arcs (`01-solar-ephemeris`), coastal cumulus (`02-coastal-clouds`), lightning (`03-thunder-storm-optics`), and falling snow particles in `src/world/nature.js`.

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` and inspect `SEASONS.winter`, `WEATHER_PRESETS.snow_flurry`, and `WEATHER_PRESETS.blizzard` in `src/data/weather.js`.
2. **Audit winter shader blocks:** Read `src/world/terrain.js#L345-L360`, `#L435-L505`, `#L900-L945` and `src/world/roadsAndPlaces.js#L230-L245`, `#L340-L530`, `#L900-L925`.
3. **Upgrade terrain snow & hoarfrost:** Add view-dependent micro-crystal sparkle (clamped below `0.10`, near-field `< 24 m` only), wind-aligned drift ripples softening terrain normal relief, and crisp grazing-angle frost sheen (`uFrost`) across dormant meadow tufts.
4. **Upgrade winter roads & slush transitions:** Add `mix(..., float(0.76), cycleSnow)` / `paverSnow` into `redCycleMat.roughnessNode` and `paverMat.roughnessNode`, and add dark damp slush rims (`roughness ~ 0.32`) right along the thawed wheel ruts of `majorRoadMat` whenever `uSnowCover > 0.15`.
5. **Deepen pond & creek ice + winter sky harmony:** Layer secondary fractured ice veins & glazed roughness contrast (`0.12..0.48`) onto `waterMat` / `streamMat`, and tune `atmosphere.js` snow-day `baseExposure` so sunlit snow drifts stay rich with readable blue shadows (luminance `~0.72–0.86`, zero clipped white).
6. **Verify across winter scenarios:** Run `npm run build && npm run audit:perf`, capture `winter + clear`, `winter + snow_flurry`, `winter + blizzard`, and `autumn + clear` early morning frost screenshots, and log to ledger.

## 4. Production Code Examples

### A. View-Dependent Snow Crystal Glints & Cool-Shadow Albedo (`src/world/terrain.js`)
```js
// Inside createTerrainMaterial() -> mat.colorNode
const snowAmt = evalSnowAmount();
const viewDir = normalize(cameraPosition.sub(positionWorld));
const glintDist = smoothstep(24.0, 2.5, length(cameraPosition.sub(positionWorld)));
// Quantized 6 cm snow crystal cells whose specular sparkle shifts realistically as the player walks
const glintCell = floor(positionWorld.xz.mul(16.0));
const glintHash = hash2(glintCell.add(floor(viewDir.xz.mul(9.0))));
const crystalGlint = smoothstep(0.965, 0.996, glintHash).mul(0.095).mul(uDaylight).mul(glintDist);

// Subtle subsurface cool-blue drift troughs vs. crisp cream-white crests (never blown-out 1.0 white!)
const driftShade = vnoise(positionWorld.xz.mul(0.28)).mul(0.6).add(micro.mul(0.4));
const snowCol = mix(vec3(0.64, 0.72, 0.82), vec3(0.81, 0.85, 0.90), driftShade).add(vec3(crystalGlint));
col = mix(col, snowCol, snowAmt);
```

### B. Wheel-Rut Road Slush & Complete Snow Roughness Sync (`src/world/roadsAndPlaces.js`)
```js
// Inside createAsphaltMaterial() -> colorNode & roughnessNode:
const wear = evalWheelWear();
const roadSnow = evalRoadSnow(positionWorld.xz, wear.mul(withLaneMarkings ? 1.15 : 0.65));
// Slush band forms at the snow-to-cleared-rut boundary on salted Bremen main roads
const slushBand = smoothstep(0.05, 0.35, roadSnow).mul(smoothstep(0.75, 0.30, roadSnow)).mul(wear);
const winterCol = mix(col, vec3(0.11, 0.12, 0.135), slushBand.mul(0.65));
return mix(winterCol, vec3(0.74, 0.79, 0.86), roadSnow.mul(0.88));

// Inside redCycleMat.roughnessNode & paverMat.roughnessNode (fixes glossy snow on brick/pavers!):
const surfSnow = evalRoadSnow(positionWorld.xz, float(0.25));
const dryOrWetRough = mix(baseRough, puddleRough, roadPuddle);
return clamp(mix(dryOrWetRough, float(0.76), surfSnow), float(0.04), float(0.97));
```

### C. Layered Frozen Pond Ice & Winter Exposure Calibration (`src/world/terrain.js`, `src/world/atmosphere.js`)
```js
// Inside waterMat.colorNode (`src/world/terrain.js`, blended by uIceStrength):
const depthVal = attribute('aDepth', 'float');
const iceMacro = vnoise(positionWorld.xz.mul(0.22));
const crackA = smoothstep(0.055, 0.0, abs(vnoise(positionWorld.xz.mul(0.85)).sub(0.5)));
const crackB = smoothstep(0.035, 0.0, abs(vnoise(positionWorld.xz.mul(2.1).add(vec2(5.2, 1.9))).sub(0.5)));
const stressCracks = clamp(crackA.mul(0.65).add(crackB.mul(0.45)), 0.0, 1.0);
const shoreShelf = float(1.0).sub(smoothstep(0.06, 0.48, depthVal));

const deepIce = mix(vec3(0.24, 0.36, 0.46), vec3(0.44, 0.56, 0.66), iceMacro);
const crackedIce = mix(deepIce, vec3(0.76, 0.83, 0.90), stressCracks.mul(0.55));
const snowDriftMask = clamp(shoreShelf.mul(0.78).add(smoothstep(0.48, 0.82, iceMacro).mul(uSnowCover).mul(0.65)), 0.0, 0.94);
const frozenCol = mix(crackedIce, vec3(0.75, 0.81, 0.88), snowDriftMask).mul(mix(0.40, 1.04, uDaylight));

// Inside updateFromWeather (`src/world/atmosphere.js`): keep sunlit snow shadows azure & crests unclipped
const snowBounce = snowCover * daylight;
lights.hemiLight.groundColor
  .copy(nightGroundCol)
  .lerp(dayGroundCol, daylight)
  .lerp(new THREE.Color(0x9cb2c8), snowBounce * 0.85);
// Attenuate daytime exposure up to 16% on full snowpack so drift micro-relief stays readable
baseExposure *= 1 - snowCover * 0.16 * daylight;
```

## 5. Domain Pitfalls & Guardrails

1. **Flat white snow clipping:** Pushing snow RGB above `0.88` or adding strong sparkle under `ACESFilmicToneMapping` destroys all DGM1 terrain undulations and hoof/wheel tracks. Keep base snow RGB in `[0.64, 0.88]` and preserve `atmosphere.js` winter `baseExposure` attenuation (`1 - snowCover * 0.14 * daylight`).
2. **Horizon skirt seam in winter:** Whenever you adjust snow RGB in `groundMat` (`terrain.js`), update the rim blend (`L458`) AND `skirtMat` (`L549`) to the exact same snow palette so the 1.14 km DGM1 edge stays invisible in blizzards.
3. **Glitter aliasing at long distance:** High-frequency crystal glints flicker wildly past 25 m. Always gate glints with `smoothstep(24.0, 2.5, camDist)` and keep amplitude `<= 0.10`.
4. **Glossy snow over puddles:** Ensure `evalRoadSnow` overrides `roughnessNode` (`-> 0.76`) and zeroes `metalnessNode` (`* (1 - roadSnow)`) on ALL paved surfaces (`asphalt`, `redCycleMat`, `paverMat`, `parkingLotMat`).
5. **Winter daylight realism at 53.07° N:** January Bremen sun peaks around `15°` altitude (`SEASONS.winter.presetMinutes.day = 810`, 13:30 CET). Always judge snow luminance at `jumpToMinute(810)` rather than summer noon.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Winter & frost visual checks via `window.__galoppWorld`:**
   - Crisp winter sun + frozen pond ice (infield Ostsee / Draußenschule pond): `setSeason('winter'); setWeatherPreset('clear'); jumpToMinute(810); teleportPlayer(120, -110, 0.6);`
   - Snow flurry with wheel-cleared Ludwig-Roselius-Allee ruts & red-brick cycleway: `setSeason('winter'); setWeatherPreset('snow_flurry'); jumpToMinute(810); teleportPlayer(-145, 206, 1.45);`
   - Heavy winter blizzard fog & horizon blend: `setSeason('winter'); setWeatherPreset('blizzard'); jumpToMinute(810); teleportPlayer(14, -36, 0.15);`
   - Autumn morning hoarfrost (no full snow blanket): `setSeason('autumn'); setWeatherPreset('mist'); jumpToMinute(495);`
   - Inspect all PNGs via `read_file`: verify sculpted drift contrast, zero clipped white planes, frozen pond depth, and seamless horizon skirt.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "Winter snow crystal glints, road slush & layered pond ice" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/world/terrain.js,src/world/roadsAndPlaces.js,src/world/atmosphere.js"
   ```
