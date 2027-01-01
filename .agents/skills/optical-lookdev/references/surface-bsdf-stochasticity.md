# Tier I — Surface Micro-Geometry, Aperiodic Synthesis & Multi-Lobe BSDFs

Elevates naive *"procedural noise + normal maps + roughness map"* into calibrated, **aperiodic**, **zero-UV**, **energy-conserving** WebGPU/TSL surface shading.

---

## 1. Multi-Scale Aperiodic Stochasticity (Beyond Single-Octave Noise)

Real materials carry distinct spatial frequencies with physical causes. Author surfaces across three decoupled spatial bands rather than one uniform noise scalar:

| Band | Spatial Freq (`m⁻¹`) | Physical Mechanism | Live Codebase Pattern |
| --- | --- | --- | --- |
| **Macro** | `0.03 – 0.14` | Site soil moisture, sun bleaching, drainage basins, snow drift bowls, asphalt patch resurfacing | `triNoise2(positionWorld.xz.mul(0.085))` in `src/engine/pbrTextures.js`; `vnoise(positionWorld.xz.mul(0.032))` in `src/world/terrain.js` |
| **Meso** | `0.25 – 2.0` | Vertical rainwater runoff streaks, curb gutter silt, wheel-rut wear, poured bitumen tar cracks, sastrugi snow ribs, north-facing damp moss | `rainStreak` weighted by `1 - abs(n.y)`, `northDamp` weighted by `-n.z` & `max(n.y, 0)` in `src/engine/pbrTextures.js`; `evalTarCrack()` & `evalWheelWear()` in `src/world/roadsAndPlaces.js` |
| **Micro** | `4.0 – 60.0` | Stone aggregate grit, wood fibers, woven twill/knit wool stitches, mortar pitting, skin pores, 6 cm ice crystal glints | Pre-baked 512 px seamless WebP PBR sets in `assets/textures/art/` (`ART_WEBP_KINDS`) + Sobel normal maps (`buildNormalCanvasFromHeight`) |

### Anti-Tiling & White-Balanced Albedo Rules
- **Isotropic dual-octave 37° rotation**: On non-directional materials (`concrete_paver`, `soil_turf`, `asphalt_road`, `sand_gravel`, `metal_weathered`, `pvc_weathered`), blend the primary sample with a 37°-rotated (`cos = 0.7986, sin = 0.6018`), `0.47×` frequency secondary sample driven by low-frequency noise (`rotUv2` in `src/engine/pbrTextures.js`, `sampleAntiTiled` in `src/world/terrain.js`). Repeating grids vanish at grazing camera angles.
- **White-balanced `meanRgb` normalization**: Pre-colored photographic albedos (`wood_weathered`, `klinker_brick`, `soil_turf`, `asphalt_road`) double-darken and square saturation if multiplied raw by `colorHex`. Normalize by measured linear `profile.meanRgb` (`texNeutral = clamp(rawTex / meanRgb, 0.18, 2.15)`) and blend with luminance-only detail via `profile.chromaKeep` (`WORLD_PBR_PROFILES` in `src/engine/pbrTextures.js`).
- **Physical albedo ceiling**: Clamp diffuse albedos strictly `<= 0.895` even on fresh snow (`snowCol` in `src/world/terrain.js`). Higher values clip ACES Filmic highlights and erase grazing snow relief.
- **Smooth continuous masks on foliage/weathering**: Use continuous 2-octave value noise for organic transitions (canopy thinning, moss patches, snow edges). Quantized `floor(positionWorld * k)` produces visible cubic voxels (ledger #25).

---

## 2. Derivative-Accurate Zero-UV World-Space Normals & Specular Anti-Aliasing

Tangent-space normal maps fail on zero-UV CityGML/OSM extrusions, rotated road ribbons, and `PlaneGeometry` terrain (whose UV0 flips N–S bitangents).

- **World-space XZ surfaces** (terrain, roads, cycleways, pavers): Route tangent-space normal RGB through `worldXZNormalToView(normalRgb, strength)` (`src/engine/pbrTextures.js`), building an orthonormal basis directly from `normalWorldGeometry`.
- **Zero-UV architecture & roofs** (CityGML tower/context, OSM facades): Route through `worldFacadeNormalToView(normalRgb, strength, isRoof)` or full 6-face right-handed Whiteout triplanar projection inside `createWorldPbrMaterial`.
- **Skinned GLB base + detail normals**: Three.js ignores `bumpMap` whenever a GLB material already holds a `normalMap`. Always composite via Whiteout tangent-space blending (`upgradeCharacterPbrMaterial` in `src/engine/pbrTextures.js`): sum `(baseN.xy * baseScale + detN.xy * detScale, max(baseN.z, 0.15))` and renormalize.
- **Distance normal attenuation & specular AA**: Taper high-frequency normal strength smoothly with camera distance (`smoothstep(72.0, 6.0, camDist)`) so grazing roofs, asphalt, and water ripples never crawl or sparkle across sub-pixel texels.
- **Dynamic relief normals**: Compose static surface normals with time-varying physical derivatives — expanding jittered-cell raindrop rings (`evalRainRippleNormal`, distance-faded past `34 m`), cat's-paw domain-warped pond capillary waves (`evalPondRipples`), and WSW wind-carved sastrugi slopes (`terrain.js`).

### Frontier Upgrade — Screen-Space Derivative Specular AA (Toksvig / LEAN)
For sharp curved metals, distant Klinker facades, or moving telephoto shots where normal maps still shimmer, couple sub-pixel normal variance directly into GGX roughness inside `roughnessNode`:
```js
// Increase effective GGX roughness proportionally to screen-space normal variation
const dndu = dFdx(nWorld);
const dndv = dFdy(nWorld);
const variance = clamp(dot(dndu, dndu).add(dot(dndv, dndv)).mul(0.35), float(0.0), float(0.18));
const aaRough = sqrt(clamp(roughVal.mul(roughVal).add(variance), float(0.001), float(0.96)));
```

---

## 3. Physically Calibrated Multi-Lobe BSDFs & Porous Moisture Physics

### Unpacked GGX Roughness Calibration
Never bind a raw `[0.78..0.96]` photographic roughness map directly as final roughness — it reads as flat chalk. Unpack each texture's source band `texRough: [lo, hi]` into `[0..1]`, then remap to physically measured `[effMinR, effMaxR]` + low-frequency macro roughness drift (`WORLD_PBR_PROFILES` in `src/engine/pbrTextures.js`):
- **Matte organic & earth**: `soil_turf` `0.80–0.97`, `knit_wool` `0.86–0.98`, `fabric_woven` `0.82–0.96`, `sand_gravel` `0.76–0.96`
- **Architectural mineral & timber**: `concrete_paver` `0.64–0.94`, `wood_weathered` `0.62–0.94`, `asphalt_road` `0.58–0.92` (dry German basalt tarmac `0.84–0.98` shoulder, `0.77–0.90` polished wheel ruts, `0.38` poured tar seams), `klinker_brick` `0.52–0.92` (vitrified face vs `0.95` sandy mortar), `slate_roof` `0.46–0.86`
- **Semi-gloss & metallic**: `pvc_weathered` `0.42–0.70`, `metal_weathered` `0.30–0.66`, `water` `0.03–0.28` (calm → wind/rain chop)

### Porous Dielectric Wetting (Lekner-Dorf Law)
Water entering a porous dielectric (`asphalt`, `brick`, `concrete`, `wood`, `sand`, `soil`, `fabric`) replaces air gaps with water (`n = 1.33`), increasing internal light trapping before adding a specular water film:
1. **Diffuse darkening first** (strictly gated above `uWetness >= 0.28` and suppressed under snow via `evalSnowFree()`): darken diffuse albedo (`0.56×–0.68×`) with **zero metallic tinting** (`metalness <= 0.02`).
2. **Capillary meniscus rim**: Surround every standing puddle (`puddle = smoothstep(0.58, 0.82, basin)`) with a dark damp capillary ring (`capillary = smoothstep(0.46, 0.60, basin) * (1 - puddle)`) that drops roughness to `~0.12–0.20` before reaching mirror puddle smoothness (`0.022–0.035`).
3. **RT-aware wet floor**: When real-time WebGPU SSR is active (`uWorldPbrRtLevel > 0`), lower damp roughness floor slightly (`0.16 → 0.11`) and dark tarmac contrast lift so grazing reflections read authentically without looking varnished on dry days.

### Single-Lobe vs Dual-Lobe Clearcoat & Textile Sheen Discipline
- **Single-lobe dielectric liquid water**: Keep `clearcoat = 0.0` on liquid pond and stream water (`waterMat` in `src/world/terrain.js`). Adding clearcoat over reflective water double-bounces PMREM sky + SSR into milky white sheets (ledger #24).
- **Dual-lobe clearcoat surfaces**: Reserve `clearcoat > 0` for physically stratified surfaces — frozen winter pond ice (`clearcoatNode` scaling `0.55 * (1 - snowDriftMask)`), automotive lacquer, painted BSAG bus shell (whitelisted in `gltfAssets.js` so `prepareStaticAsset` never coats it with `concrete_paver`), and lacquered wood/metal.
- **Grazing micro-fiber fuzz & sheen**: On `knit_wool`, `fabric_woven`, and `MeshPhysicalNodeMaterial` garments (`upgradeCharacterPbrMaterial`), pair high roughness (`0.86–0.98`) with subtle grazing rim fuzz (`pow(1 - |N·V|, 3.2)`) or `sheen` so wool coats and scarves catch soft north-light edge lift rather than specular plastic glare.
