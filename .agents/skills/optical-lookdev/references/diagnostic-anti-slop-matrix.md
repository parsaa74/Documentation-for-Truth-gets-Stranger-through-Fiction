# Tier IV — Diagnostic Anti-Slop Matrix, Cross-System Coherence & Frontier Playbook

Diagnose visual flaws at their physical layer, enforce **coupled** climate/time coherence across all modules, and protect WebGPU budgets.

---

## 1. Visual Symptom → Physical Root Cause → Codebase Lever

| Visual Symptom in Chromium PNG | Physical Root Cause | Exact Fix & Module Anchor |
| --- | --- | --- |
| **Flat / paper / toy-like surfaces** | Missing macro/meso albedo variation, unpacked flat roughness (`~0.9` everywhere), or missing micro-normal relief | Upgrade to `createWorldPbrMaterial` (`src/engine/pbrTextures.js`) with 3-band weathering, `WORLD_PBR_PROFILES` unpacked roughness range, and **zero-UV** Whiteout normals. |
| **Plastic / wet-varnished dry objects** | Constant low roughness (`< 0.45`), uncalibrated `envMapIntensity`, or missing textile fuzz on matte materials | Raise dry roughness (`0.78–0.96`), calibrate `envMapIntensity` (`0.20–0.48`), gate wetness strictly `>= 0.28`, add grazing fuzz on `fabric_woven`/`knit_wool` (`pbrTextures.js`). |
| **Milky / washed-out shadows & fog** | Additive black-lift in grading, fog luminance brighter than sky horizon, or double-reflected water (`clearcoat > 0` + PMREM + SSR) | Keep `applyFilmGrade` split-tone purely multiplicative (`src/engine/renderer.js`); match fog to horizon radiance (`atmosphere.js`); lock liquid `waterMat` `clearcoat = 0` (`terrain.js`). |
| **Floating boots, hooves, tires, or rails** | CSM `normalBias` detachment (`1–5 cm`) without near-field contact closure | Tighten high-sun CSM bias (`updateShadowBias` in `renderer.js`), verify `BremenRayTracingNode` RT contact shadows (`rayTracing.js`), and add ground contact AO/decal for `balanced` RT-off tier. |
| **Pale white halos on tree crowns against sky** | `SSGINode` clears background to `(1, 1, 1)`; linear/bilateral filter bleeds cleared sky texels onto alpha-tested leaves | Enforce `isBackgroundDepth` mask, `luminance(sGi) < 2.6` reject, and `pow(validNeighbors / 9, 3.0)` sky-edge guard (`buildRayTracingComposite` in `rayTracing.js`). |
| **Shiny grey-blue streaks on wet tree crowns** | Wet leaf-card `roughnessNode` drops below SSR eligibility (`effRough < 0.56`), firing half-res mirror reflections onto flat foliage quads | Keep wet foliage roughness `>= 0.58` (`nature.js`) so wet leaves read via porous darkening + broad IBL sheen instead of mirror SSR planes. |
| **Charcoal smudges on sunlit walls/skin** | Unattenuated screen-space AO darkening direct sunlight | Modulate `aoStrength` inversely with `baseLuma` (`0.48–0.68` crevice → `0.18–0.26` direct sun in `renderer.js` / `rayTracing.js`). |
| **Visible tiling grid or blocky winter foliage** | Single-octave UV repeat or quantized `floor(positionWorld * k)` mask | Apply 37°-rotated dual-octave `rotUv2` / `sampleAntiTiled` (`pbrTextures.js`, `terrain.js`) and continuous 2-octave value noise for canopy thinning (`nature.js`). |
| **Shimmering / sparkling asphalt, brick, or water in motion** | Sub-pixel normal frequency exceeding pixel Nyquist rate | Taper normal strength with distance (`smoothstep(72, 6, camDist)`), fade rain ripples past `34 m` & crystal glints past `24 m`, or add `fwidth` Toksvig roughness broadening. |
| **Muddy / over-saturated tinted textures** | Pre-colored photographic WebP albedo multiplied raw by `colorHex` | White-balance by measured `profile.meanRgb` (`pbrTextures.js`) and clamp natural diffuse albedos `<= 0.895`. |
| **Over-bright / blown-out daylight sky or reflections** | High-elevation Preetham Rayleigh spike, non-zero daytime bloom, or unclamped SSR sun hits | Attenuate Preetham rayleigh by solar altitude (`atmosphere.js`), keep daytime bloom `0.0` + `min(vec3(3.0))` clamp (`renderer.js`), clamp SSR hit luma `1.8 / hitLum` (`rayTracing.js`). |
| **Harsh CG 90° edges & clean object-ground seams** | Unbevelled transitions with no gutter grime, bank dampness, or plinth AO | Add `groundAo` + `soffitAo` (`pbrTextures.js`), `gutterGrime` (`roadsAndPlaces.js`), `aBank` dampness & shore foam (`terrain.js`), and bevelled curbs (`buildMergedCurbGeometry`). |

---

## 2. Cross-System Physical Coherence Bus

No optical layer is believable in isolation. When changing any lighting or climate preset, verify lockstep propagation across all six domains:

| Climate / Time Driver (`src/data/weather.js`) | Sky & IBL (`atmosphere.js`) | Surfaces (`pbrTextures.js`, `terrain.js`, `roadsAndPlaces.js`) | Water & Ice (`terrain.js`, `roadsAndPlaces.js`) | Foliage & Particles (`nature.js`) | RT & Post (`renderer.js`, `rayTracing.js`, `projection.js`) |
| --- | --- | --- | --- | --- | --- |
| **`wetness` / `rainStrength`** | Darker overcast cloud underside, cooler/dimmer PMREM | Porous darkening (`>= 0.28`), capillary meniscus rims, puddle pools, lowered `wetRough` | Expanding jittered raindrop ripples (`<= 34 m`), silver-olive sky bounce, aerated shore foam | Darker damp bark/leaves/grass (`roughness 0.95 → 0.40`), wind-tilted rain streaks | SSR wakes up on wet tarmac/stone; tower window rain rivulets animate; dry dust swaps to wet spray |
| **`snowCover` / `frost` / `iceStrength`** | Silver-blue winter sky veil, elevated cool snow-albedo `groundBounce` PMREM | Suppress porous wetting via `evalSnowFree()`; snow ledge dusting (`n.y > 0.58`); sastrugi drifts + 6 cm glints; salted road slush ruts | Pond ripples freeze (`1 - uIceStrength`), parallax subsurface ice cracks + `clearcoat` glaze + snow shore shelves | Smooth organic canopy thinning, upper-bough snow rime, frosted grass blades, 3D swirling snow, cold horse breath | Matte snow roughness (`0.74–0.80`) turns off glossy puddles; RT sky fallback reflects winter snow ground bounce |
| **`solarAltitudeDeg` / `goldenHour` / `daylight`** | Planckian Kelvin CCT, Rayleigh/Mie horizon glow, Belt of Venus + Chappuis twilight, star fade | Warm/cool directional grazing relief across Whiteout normals | Crisp Fresnel reflection shift from sunlit peat depth to dusk sky mirror | Golden-hour forward-scatter translucency boost (`rimBoost`) on grass, reeds, and crowns | Live `updateShadowBias(alt)`; daytime bloom `0.0` → dusk halation; projector/flashlight/headlight volumetric beams wake up |
| **`rtLevel` (`off` / `low` / `high`)** | Syncs `sunDirWorld`, `skyZenith`, `skyHorizon`, `groundBounce`, `overcast` every frame | Slightly tighter wet roughness floor (`0.11` vs `0.16`) on wet tarmac | Dials down baked `skyReflect` via `uWaterRtLevel` so real SSR takes over cleanly | Bilateral SSGI sky-edge guard protects alpha-tested tree crowns | `off`: direct/no MRT; `low`: 0.5× SSR + RT contact shadows + denoised GTAO; `high`: 0.56× SSR + RT contact shadows + 0.5× bilateral SSGI+AO |

---

## 3. Compositional Value Hierarchy & Seam-Destruction Discipline

Before tweaking micro-shaders, check macro photographic readability in the live PNG:
1. **3-plane value separation**: Anchor foreground with deep grounded tactile values (dark basalt/wet timber/shaded grass roots), keep mid-ground landmarks cleanly modeled by directional sun + soffit fill, and let distant Vahr silhouettes step back into lower-contrast aerial perspective.
2. **Eliminate sterile seams**: Every ground-meeting structure needs at least two of: DGM1 `sampleTerrainHeight` flush seating, `groundAo` plinth darkening, curb bevel / gutter grime, capillary bank soak, or parted grass wake / grass-exclude pad.
3. **Preserve real-time tier budgets**:
   - Hard gates (`npm run audit:perf`): `<= 1800` meshes, `<= 400` shadow casters, `<= 4,500,000` triangles, `0` console errors, `0` console warnings.
   - Prefer TSL node upgrades on shared materials (`+0` meshes, `+0` tris, `+0` shadow casters) over adding extra geometry.
   - Verify `balanced` (`RT off`, `1024²` CSM), `high` (`RT low`, `2048²` 2-cascade CSM), and `ultra` (`RT high` + SSGI, `2048²` 3-cascade CSM) remain clean and artifact-free.

---

## 4. Next-Frontier Look-Dev Backlog (Ready-to-Build Upgrades)

When asked to push visual realism past the current baseline, prioritize these highest-leverage WebGPU/TSL upgrades:
1. **Toksvig / LEAN specular AA (`fwidth` normal-variance roughness broadening)** on `createWorldPbrMaterial` and road asphalt to eliminate motion shimmer in telephoto shots.
2. **Depth-softened volumetric cone intersections** reading `sceneDepth` in projector beams, night flashlight, and vehicle headlamps so light cones dissolve softly where they intersect floors/walls.
3. **Height-stratified Mie in-scattering marsh fog** hugging DGM1 depressions and Ostsee basins during `mist` and golden hour while preserving clear zenith contrast.
4. **Directional cavity / bent-normal micro-shadowing** on 1907 Grandstand timber ribs and masonry reveals.
5. **Velocity-gated 180° shutter streaks** strictly active on high-speed e-bike sprint/drift (`> 24 km/h`) and golf swings, disabled at stroll speed and under `reduceMotion`.
