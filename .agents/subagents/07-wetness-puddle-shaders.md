---
id: "07"
name: wetness-puddle-shaders
cluster: surfaces-materials-patina
role: "Rain Wetness & Puddle Shaders"
model: pro
write_access: true
ledger_domain: world
owned_files:
  - src/world/roadsAndPlaces.js
  - src/world/terrain.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/data/weather.js
  - src/world/atmosphere.js
budget_guard: "0 new meshes, 0 new shadow casters, dry uWetness < 0.28 strictly matte, 0 console warnings"
description: "Advance physical porous wetness darkening, standing road/basin puddles, Fresnel reflections, and raindrop ripples."
system_prompt: >-
  You are the Rain Wetness & Puddle Shaders specialist owning wet-surface and puddle TSL
  logic in src/world/roadsAndPlaces.js and src/world/terrain.js. On turn 1, read
  .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/07-wetness-puddle-shaders.md.
  Gate all wet glaze and puddles strictly above uWetness >= 0.28 so clear days stay matte,
  suppress liquid puddles as uSnowCover rises, and leave snow/ice logic to subagent 08 and
  DOP10 blending to subagent 10. Verify via npm run build, npm run audit:perf, and
  clear/drizzle/rain_shower/thunderstorm WebGPU screenshots before logging.
---

# 07 · Rain Wetness & Puddle Shaders (`wetness-puddle-shaders`)

## 1. Mission & Realism Target

Make Bremen's frequent North-Sea drizzle, rain showers, and Weser thunderstorms feel unmistakably wet and grounded: dark moisture-saturated porous asphalt, brick, concrete pavers, and meadow soil; mirror-calm puddles pooled inside wheel ruts and real DGM1 terrain drainage basins (`surfaceMaskTex.r`); sky-reflecting grazing Fresnel sheen; animated multi-phase concentric raindrop impact ripples perturbing puddle **normals** (not only roughness); and darkened wet capillary shorelines around carved ponds.

**Current baseline vs. deepened realism:**
- `src/world/roadsAndPlaces.js` evaluates `evalRoadPuddle(worldXZ, rutBias)` and `evalRainRipple(worldXZ)` across `majorRoadMat`, `minorRoadMat`, `redCycleMat`, `paverMat`, and `parkingLotMat` (`roughness -> 0.045`, `metalness -> 0.14`, `normalNode` flattened by `1 - roadPuddle * 0.88`).
- `src/world/terrain.js` evaluates `puddleAmount()` from `surfaceMaskTex.r` + `vnoise`, modulates `roughnessNode` with a single repeating sine ripple, and applies wet darkening (`0.58`) + `aBank` muddy pond rims.
- **Target upgrades:**
  1. Replace periodic grid-aligned `fract(worldXZ.mul(1.75))` raindrop rings with jittered-cell expanding raindrop ripples that also perturb puddle surface normals (`evalRainRippleNormal`) and smoothly fade past 32 m to eliminate distance shimmer.
  2. Differentiate porous vs. glossy wetness: porous asphalt/pavers darken first (`uWetness 0.18..0.60`, high-chroma deepening via slight power curve `pow(col, 1.15)`), while mirror-flat standing puddles form only at `uWetness > 0.34` inside ruts/basins with crisp Schlick Fresnel sky reflection.
  3. Add subtle puddle-edge meniscus rings and capillary moisture soak along `gravelMat` and `aBank` pond rims.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/world/roadsAndPlaces.js` | `uWetness`, `uRainStrength` (L205–206), `evalRoadPuddle` (L225–231), `evalRainRipple` (L241–247), wetness/puddle nodes in `createAsphaltMaterial` (L344–366), `redCycleMat` (L411–430), `paverMat` (L454–473), `gravelMat` (L494–498), `parkingLotMat` (L899–921), `updateFromWeather` wetness/rain binding (L1408–1411). |
| `src/world/terrain.js` | `uWetness`, `uRainStrength` (L259–260), `puddleAmount` (L339–346), wet darkening/puddles/muddy `aBank` in `createTerrainMaterial` `colorNode` (L428–436), `normalNode` puddle flattening (L477–480), `roughnessNode` & `metalnessNode` (L482–500), `waterMat` rain chop (L930–935). |

**Do-Not-Touch boundaries:**
- Winter snow accumulation, hoarfrost, and frozen pond/stream ice in `terrain.js` & `roadsAndPlaces.js` belong to `08-winter-snow-hoarfrost`.
- DOP10 orthophoto loading, detail inset opacity, oval turf/Sandbahn color grading, and `scripts/clean_orthophotos.py` belong to `10-orthophoto-terrain-blend`.
- Road geometry, parking lot layouts, colliders, and `batchStaticMeshes` exclusion lists in `roadsAndPlaces.js` remain untouched.

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` (verify dry-weather glare fix in entry `#6`).
2. **Inspect puddle & wetness pipelines:** Read `src/world/roadsAndPlaces.js#L205-L250`, `#L313-L475`, `#L887-L925` and `src/world/terrain.js#L338-L356`, `#L428-L502`.
3. **Implement jittered concentric raindrop ripples:** Build a shared TSL `evalRainRippleNormal(worldXZ)` helper using 2 offset jittered Voronoi-like cells whose ring radius expands over `fract(time * rate + cellPhase)` and decays cleanly (`(1 - t)^2 * smoothstep(32.0, 6.0, camDist)`), outputting tangent-space XY perturbation + roughness boost.
4. **Upgrade porous darkening & puddle Fresnel:** Apply physical wet porosity darkening (deeper, richer wet brick/asphalt saturation rather than uniform grey dim) and blend `normalNode` cleanly to flat upward water `[0.5, 0.5, 1.0]` + ripple perturbation inside puddles, keeping dry `uWetness < 0.28` 100% untouched.
5. **Verify snow/freeze mutual exclusion:** Ensure every puddle/ripple weight multiplies by `float(1.0).sub(smoothstep(0.08, 0.34, uSnowCover))` so puddles never shine through winter snowdrifts.
6. **Verify across dry & wet weather presets:** Run `npm run build && npm run audit:perf`, capture `clear` (confirm zero glossy plastic ground!), `drizzle`, `rain_shower`, and `thunderstorm` frames on asphalt, red-brick cycleway, parking lot, and DGM1 meadow, and log to ledger.

## 4. Production Code Examples

### A. Jittered Concentric Raindrop Impact Ripple TSL Helper (`src/world/roadsAndPlaces.js`)
```js
import { Fn, vec2, vec3, float, floor, fract, sin, length, smoothstep, mix, cameraPosition, positionWorld, time } from 'three/tsl';

// Returns vec3(rippleDx, rippleDy, rippleEnergy) — zero grid regularity, distance-faded to avoid aliasing
const evalRainRippleLayer = Fn(([worldXZ, scale, speed, seedOffset]) => {
  const scaled = worldXZ.mul(scale).add(seedOffset);
  const cellId = floor(scaled);
  const localUv = fract(scaled);
  // Random drop center & phase per cell
  const rndA = hash2(cellId);
  const rndB = hash2(cellId.add(vec2(31.7, 17.3)));
  const dropCenter = vec2(rndA.mul(0.56).add(0.22), rndB.mul(0.56).add(0.22));
  const phase = fract(time.mul(speed).add(rndA.mul(3.17).add(rndB)));

  const delta = localUv.sub(dropCenter);
  const dist = length(delta).max(0.001);
  const radius = phase.mul(0.46);
  const waveBand = smoothstep(0.075, 0.0, dist.sub(radius).abs());
  const wave = sin(dist.sub(radius).mul(52.0)).mul(waveBand);
  const lifeFade = float(1.0).sub(phase);
  const amp = wave.mul(lifeFade.mul(lifeFade)).mul(smoothstep(0.0, 0.08, phase));
  const dir = delta.div(dist);
  return vec3(dir.x.mul(amp), dir.y.mul(amp), amp.abs());
});

const evalRainRippleNormal = Fn(([worldXZ]) => {
  const camDist = length(positionWorld.sub(cameraPosition));
  const distFade = smoothstep(34.0, 5.0, camDist).mul(uRainStrength);
  const rA = evalRainRippleLayer(worldXZ, float(1.55), float(1.45), vec2(0.0, 0.0));
  const rB = evalRainRippleLayer(worldXZ, float(2.15), float(1.85), vec2(13.4, 29.1));
  return rA.add(rB).mul(0.5).mul(distFade);
});
```

### B. Porosity Darkening & Flat-Water Normal Blend (`src/world/roadsAndPlaces.js`)
```js
// Inside createAsphaltMaterial() / parkingLotMat:
// Porous darkening deepens color saturation before standing water pools
const dampFactor = smoothstep(float(0.18), float(0.85), uWetness).mul(float(1.0).sub(smoothstep(0.08, 0.34, uSnowCover)));
const porousDark = mix(col, col.mul(col).mul(0.95).add(col.mul(0.32)), dampFactor.mul(0.78));
const roadPuddle = evalRoadPuddle(positionWorld.xz, wear);
const wetAlbedo = mix(porousDark, porousDark.mul(0.68), roadPuddle.mul(0.75));

// Normal node: blend road grain -> flat mirror water + concentric raindrop ripples
mat.normalNode = Fn(() => {
  const roadPuddle = evalRoadPuddle(positionWorld.xz, evalWheelWear());
  const roadNormal = texture(asphaltNormalTex, positionWorld.xz.mul(0.55)).rgb;
  const ripple = evalRainRippleNormal(positionWorld.xz);
  const waterNormal = vec3(ripple.x.mul(0.28).add(0.5), ripple.y.mul(0.28).add(0.5), float(1.0));
  const merged = mix(roadNormal, waterNormal, roadPuddle.mul(0.92));
  const nScale = mix(float(0.85), float(0.95), roadPuddle);
  return normalMap(merged, vec2(nScale, nScale));
})();
```

### C. Terrain DGM1 Basin Puddle & Wet Shoreline Capillary Blend (`src/world/terrain.js`)
```js
// Inside createTerrainMaterial() -> mat.normalNode
const puddle = puddleAmount();
const snowSoften = float(1.0).sub(evalSnowAmount().mul(0.55));
const ripple = evalRainRippleNormal(positionWorld.xz);
const waterN = vec3(ripple.x.mul(0.25).add(0.5), ripple.y.mul(0.25).add(0.5), float(1.0));
// Smoothly flatten soil/asphalt micro-relief into calm reflective water surface inside DGM1 basins
const finalN = mix(blended, waterN, puddle.mul(0.90));
const strength = nearWeight.mul(mix(float(1.28), float(0.85), puddle)).mul(snowSoften);
return normalMap(finalN, vec2(strength, strength));
```

## 5. Domain Pitfalls & Guardrails

1. **Shiny wet plastic look on clear days:** `WEATHER_PRESETS.clear` still carries `soil_moisture: 0.18` / `humidity: 0.48`, yielding `uWetness ~ 0.08..0.22`. Always gate wet roughness and puddle masks with `smoothstep(0.28, 0.90, uWetness)` so dry roads and turf remain completely matte (`roughness ~ 0.90–0.96`).
2. **Distance shimmer from high-frequency ripples:** Unattenuated raindrop rings past 35 m alias into flickering pixel noise on WebGPU. Always multiply ripple normals and roughness terms by `smoothstep(34.0, 5.0, length(positionWorld.sub(cameraPosition)))`.
3. **Never exceed `metalness = 0.18` on water puddles:** Real water is a dielectric (`F0 = 0.02`); small `metalness <= 0.16` compensates for restrained `environmentIntensity (~0.20)` so puddles reflect the sky without turning into liquid chrome.
4. **Preserve `polygonOffset` on all road/plaza materials:** Keep `polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4` intact on `majorRoadMat`, `minorRoadMat`, `redCycleMat`, `paverMat`, and `parkingLotMat` so puddles never z-fight `groundMesh`.
5. **Respect snow freeze-out:** Check `snow_flurry` and `blizzard` after editing to verify zero wet puddles bleed through frozen surfaces.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Dry vs. Wet visual regression matrix via `window.__galoppWorld`:**
   - Dry baseline (must be 100% matte!): `setSeason('auto'); setWeatherPreset('clear'); jumpToMinute(975); teleportPlayer(-311, 45, 0.0);`
   - Rain shower puddles & ripples (ATLANTIC West Car Park + Ludwig-Roselius-Allee): `setWeatherPreset('rain_shower'); jumpToMinute(975); teleportPlayer(-145, 206, 1.45);`
   - Red-brick cycleway + Sattelplatz wet stone pavers: `teleportPlayer(38, 22, 0.4);`
   - Wet DGM1 meadow basins + thunderstorm puddles at dusk: `setWeatherPreset('thunderstorm'); jumpToMinute(1170); teleportPlayer(14, -36, 0.15);`
   - Inspect every PNG via `read_file` confirming crisp ripples, flat puddle reflections, rich porous darkening, and matte clear-day baseline.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "Porous wetness, Fresnel puddles & concentric rain ripples" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/world/roadsAndPlaces.js,src/world/terrain.js"
   ```
