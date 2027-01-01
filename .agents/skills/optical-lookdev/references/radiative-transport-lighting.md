# Tier II — Radiative Transport, Adaptive Shadows, Hybrid RT & Subsurface Optics

Elevates naive *"AO + HDRI sky + soft shadows + planar reflection + SSS"* into a physically **coupled**, single-pass MRT radiative pipeline calibrated for Bremen (`53.07° N`).

---

## 1. Coupled Atmospheric Radiative Transfer & Dynamic PMREM IBL

Static HDRIs decouple directional shadows from sky radiance and freeze seasons. Galopprennbahn Bremen couples four synchronized lighting layers inside `src/data/weather.js` and `src/world/atmosphere.js`:

1. **Geodetic solar & lunar ephemeris (`53.07° N, 8.89° E`)**: True seasonal declination, civil/nautical twilight windows, and continuous **Planckian correlated color temperature (`kelvinToLinearColor`)** driving `sunLight.color` from warm golden amber (`~2600–3800 K`) through neutral maritime daylight (`~5600–6400 K`) to cool lunar fill (`moonFill`).
2. **Preetham `SkyMesh` + Curved-Shell Atmospheric Overlay**:
   - Attenuate high-elevation Preetham `rayleigh` so midday Spring/Summer zeniths stay deep cerulean without whiteout (ledger #11, #24).
   - Project twilight, overcast, and cirrus clouds onto a **curved atmospheric shell** (`shellUv(dir, heightScale)`) to eliminate flat-plane horizon pinching.
   - Layer physical twilight optical phenomena: **Chappuis ozone** zenith blue deepening, anti-solar **Belt of Venus** rose-magenta arch (`~6–20°` above anti-solar horizon), **Earth's shadow** indigo wedge beneath it, **Henyey-Greenstein** forward-scattered cloud silver lining (`g = 0.72`) paired with sun-marching cloud-base self-shadowing, wind-sheared high cirrus advected `1.9×` faster along `uWindDir`, and directional **Weser squall-front hail belly** darkening + internal sheet-lightning illumination.
3. **Hysteresis-guarded dynamic PMREM IBL**: Re-bake `scene.environment` from the lightweight sky-and-ground dome with hysteresis thresholds to prevent scrubbing stalls, including **seasonal ground-bounce albedo** (`groundBounce`: crisp snow-albedo blue-white shadow uplift in winter, mossy green-olive bounce in summer, copper-ochre in autumn).
4. **Uniform sync to RT fallback**: Every atmosphere update feeds `engine.updateRayTracingContext({ sunDirWorld, sunColor, skyZenith, skyHorizon, groundBounce, directLightFactor, daylight, overcast, wetness })` so off-screen ray-traced reflection misses match the live sky 1:1.

---

## 2. Solar-Altitude-Adaptive CSM + Hybrid Contact Grounding

Fixed shadow biases either peter-pan hooves/boots at high noon or zebra-stripe concrete walls at grazing sunset.

- **Practical-split Cascaded Shadow Maps (`CSMShadowNode` in `src/engine/renderer.js`)**:
  - `balanced`: `1024²`, 2 cascades (`maxFar: 115 m`, `shadowVehicleDist: 0`, `shadowNpcDist: 32 m`).
  - `high`: `2048²`, 2 cascades (`maxFar: 145 m`, `shadowVehicleDist: 55 m`, `shadowNpcDist: 55 m`).
  - `ultra`: `2048²`, 3 cascades (`maxFar: 175 m`, `shadowVehicleDist: 115 m`, `shadowNpcDist: 95 m`).
- **Live solar-altitude grazing compensation (`updateShadowBias(solarAltitudeDeg)`)**: Tighten bias/normalBias above `22°` sun elevation for crisp contact grounding, and relax smoothly below `4–22°` while scaling per-cascade bias by `(1 + i * 0.45)` and `normalBias` by `(1 + i * 0.85)` to match coarser world-space texel widths.
- **Hybrid contact closure**: Pair CSM with **screen-space RT sun/moon contact shadows** (`BremenRayTracingNode` in `src/engine/rayTracing.js`: quadratic-spaced steps `t = frac² * rayLen` concentrating samples within the first `1–15 cm` to close CSM normal-bias detachment under boots, hooves, bicycle tires, curbs, and rails) plus baked soft elliptical contact decals where RT is off (`balanced`).
- **Volumetric botanical normals**: Give thin double-sided grass/reed blades `normalNode = normalViewGeometry` (preventing charcoal-black flipped backfaces) and give tree leaf cards spherical crown-outward normals (`positionGeometry - vec3(0, 0.52, 0)` in `src/world/nature.js`) plus deep canopy core-to-shell self-occlusion (`canopyDepth`) so crowns model as 3D sunlit volumes instead of flat cards.

---

## 3. Single-Pass 3-Target MRT: Luminance-Gated AO & Bilateral 1-Bounce SSGI

Never render a second geometry pass for AO, reflections, or GI.

- **Single-pass MRT layout (`src/engine/renderer.js`)**:
  ```js
  scenePass.setMRT(mrt({
    output,
    normal: normalView,
    pbr: vec4(roughness, metalness, clearcoat, float(1.0)),
  }));
  ```
- **Luminance-attenuated AO**: Physical ambient occlusion attenuates *indirect* irradiance, not direct sun. Modulate `aoStrength` inversely with `baseLuma` (`mix(0.68, 0.26, smoothstep(0.38, 1.80, baseLuma))` on GTAO; `mix(0.48, 0.18, ...)` on SSGI) so crevices ground tightly without smearing charcoal onto sunlit white paint or faces.
- **Sky-edge-guarded 1-bounce SSGI (`buildRayTracingComposite` in `src/engine/rayTracing.js`)**:
  - `SSGINode` clears background texels to white `(1, 1, 1)`. Reject samples where `isBackgroundDepth(sDepth)` or `luminance(sGi) >= 2.6`, and attenuate GI near alpha-tested foliage silhouettes by `pow(validNeighbors / 9, 3.0)` so sky-adjacent tree crowns stay halo-free (ledger #23).
  - Share one 8-tap depth-plane + normal bilateral filter across AO and GI (saving DDR5 bandwidth over dual 16-tap `DenoiseNode` passes).
  - Modulate diffuse color bounce by `(1 - metalVal * 0.85)`, approximate diffuse albedo (`clamp(baseCol, 0.05, 0.84)`), and smooth distance fade (`28–88 m`).

---

## 4. Adaptive Half-Res SSR + Binary Bisection + World-Space Sky Fallback

Planar reflections double draw calls and fail on curved glass, wet tarmac, and multi-elevation ponds. Use the unified `BremenRayTracingNode` (`src/engine/rayTracing.js`) instead:

- **Eligibility gate**: Skip background sky (`roughVal <= 0.005`), dry matte turf/soil (`effRough >= 0.56` when non-metal & non-clearcoat), and distances `> 190 m`.
- **Two-stage march (zero nested GPU loops)**:
  1. Perspective-correct clipped screen-space ray march with exponential step spacing `s = pow(uStep, 1.75)` and static `interleavedGradientNoise(screenCoordinate)` dither (zero temporal swimming without TAA) — millimeter resolution near curbs/shores and `75–125 m` reach across Ostsee.
  2. Sibling `4–5` step binary bisection refinement with adaptive thickness, backface rejection (`dot(hitNormal, viewReflDir) < 0.32`), smooth `11%` viewport-border feathering, and HDR firefly luminance clamp (`1.8 / hitLum`).
- **Seamless off-screen fallback**: Blend low-confidence or off-screen rays cleanly into analytical world-space Bremen sky + roughness-broadened sun specular lobe + ground bounce (`evalWorldSkyFallback`).
- **Roughness-adaptive bilateral upsample + Schlick Fresnel**: Filter reflections with a 5-tap edge-aware cross whose radius scales from `0.65 px` (mirror pond/puddle) to `3.2 px` (glossy wet stone/lacquer). Composite via physical Schlick Fresnel (`F0 = 0.045` dielectric / `0.02` water / metallic tint) plus `mirrorFilm` smooth-surface weighting and dark wet-tarmac contrast lift.
- **Water MRT contract**: Liquid ponds and streams must write into MRT depth/normals (`depthWrite: true`, `alphaTest: 0.02`, `clearcoat: 0`) and dial back baked `skyReflect` via `uWaterRtLevel` when RT is active so piers, trees, and clouds reflect cleanly without double-stacking.

---

## 5. Three Physically Distinct Subsurface & Volume Transport Regimes

Treat translucency according to the medium's optical thickness — never apply one generic SSS blur:

1. **Thin botanical & textile forward-scatter**: On grass blades, Phragmites reeds, and outer tree crowns (`src/world/nature.js`), evaluate view-to-sun alignment `pow(max(dot(-V, L), 0), 2.5..3.0)` weighted by blade height `pow(h, 1.65)`, crown exposure (`crownLift * outerRimMask`), and golden-hour boost — creating warm sunlit chlorophyll/wheat rim glow when looking toward low sun.
2. **Deep dielectric volumes (water, ice, snow)**:
   - **Humic pond water (`src/world/terrain.js`)**: Multi-channel **Beer-Lambert** transmittance (`transR = 0.16^d, transG = 0.42^d, transB = 0.32^d`) transitioning from shallow amber-olive shore mud to deep peat-teal core, plus shore foam and Schlick Fresnel (`F0 = 0.02`).
   - **Layered winter pond ice**: View-offset parallax interior frost & subsurface fracture cracks (`parallaxXZ = xz - viewDir.xz / max(viewDir.y, 0.28) * 0.22`) beneath a glazed clearcoat top layer and matte wind-blown snow shelves.
   - **Chromatic snow scattering & micro-facet glints**: Cool azure scattered snow troughs (`0.64, 0.72, 0.82`) contrasting warm sunlit crests (`0.83, 0.85, 0.88`, clamped `<= 0.895`), plus quantized 6 cm view-binned crystal glints (`glintCell` + `glintViewBin`) distance-faded past `24 m`.
3. **Human dermal terminator wrap**: On matte character/NPC skin (`skin_micro` in `src/engine/pbrTextures.js`), add subtle warm hemoglobin grazing wrap (`vec3(0.28, 0.10, 0.06) * pow(1 - |N·V|, 3.2) * skinWarmth`) while keeping skin roughness high (`~0.82–0.90`) so faces stay alive without waxy plastic highlights.

### Frontier Upgrade — Directional Cavity / Bent-Normal Micro-Shadowing
On deeply recessed heritage architecture (1907 Grandstand timber ribs, recessed window reveals, rail-post ground sockets), bake or analytically derive a directional cavity factor (`dot(bentNormal, sunDir)`) so grazing sunlight sculpts micro-relief instead of darkening crevices uniformly from every direction.
