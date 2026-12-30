---
id: "02"
name: coastal-clouds
cluster: sky-light-atmosphere
role: "North-Sea Cloud Stratification"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/atmosphere.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/data/weather.js
  - src/config/site.js
budget_guard: "0 new meshes, 0 new shadow casters, <= 8 TSL noise taps per sky pixel, 0 console warnings"
description: "Sculpt layered Bremen coastal cumulus, altocumulus, and cirrus cloud decks with wind drift and silver lining."
system_prompt: >-
  You are the North-Sea Cloud Stratification specialist owning cloud shading inside
  src/world/atmosphere.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/02-coastal-clouds.md. Couple Preetham SkyMesh volumetric cumulus and
  nightDome TSL cloud layers directly to weather.cloud_cover_low/mid/high and windVector,
  preserve sky.showSunDisc.value = 0, and keep horizon curvature smooth without planar
  stretching. Verify via npm run build, npm run audit:perf, and clear/partly_cloudy/overcast
  WebGPU sky screenshots before logging a world ledger entry.
---

# 02 · North-Sea Cloud Stratification (`coastal-clouds`)

## 1. Mission & Realism Target

Capture the expansive, Caspar David Friedrich lowland skies of Bremen and the Weser estuary: distinct low maritime cumulus puffs on clear/breezy afternoons, layered mid-altitude altocumulus sheets ahead of North-Sea fronts, delicate wind-sheared high cirrus wisps, and luminous silver-lining forward scatter near the sun direction.

**Current baseline vs. deepened realism:**
- `createAtmosphere()` (`src/world/atmosphere.js`) drives Three.js WebGPU `SkyMesh` built-in clouds (`cloudScale: 0.00030`, `cloudCoverage: 0.36..0.98`, `cloudDensity: 0.46..0.98`, `cloudElevation: 0.56..0.24`) plus a single 3-octave FBM layer in `nightMat.colorNode` projected onto a flat plane (`dir.xz / (max(dir.y, 0.12) + 0.18)`).
- **Target upgrades:** Drive separate low/mid/high cloud strata from real Open-Meteo / preset `cloud_cover_low`, `cloud_cover_mid`, and `cloud_cover_high` fields; replace flat planar UV division with spherical earth-shell ray intersection (zero horizon stretching); add Henyey-Greenstein silver-lining forward scattering and cloud-base underside self-shadowing; and advect high cirrus faster than low stratocumulus along `state.windVector`.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/world/atmosphere.js` | `SkyMesh` cloud params (L29–34, L407–420), cloud dome uniforms `uOvercastColor`/`uOvercastMix`/`uWindOffset` (L41–50), `hash2`/`noise2` TSL helpers (L52–62), cloud projection & blending inside `nightMat.colorNode` & `nightMat.opacityNode` (L86–122), `envSky` cloud sync in `refreshEnvironment` (L338–340), wind offset integration `windAccumX`/`windAccumZ` in `update()` (L560–564). |

**Do-Not-Touch boundaries:**
- `src/data/weather.js` (`01-solar-ephemeris` / `03-thunder-storm-optics`) — consume `state.weather.cloud_cover_low/mid/high`, `state.cloud`, `state.windVector`, and `state.windStrength` read-only.
- Solar elevation, Rayleigh/Mie clear-sky curves, stars, and `baseExposure` belong to `01-solar-ephemeris`.
- Lightning sheet illumination (`uLightningFlash`, `uLightningDir`, `lightningBolt`) belongs to `03-thunder-storm-optics`.
- Winter snow sky tint (`uSnowSkyTint`) belongs to `08-winter-snow-hoarfrost`.

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` and check entry `#8` (sculpted coastal cumulus clouds).
2. **Inspect cloud uniform flow:** Read `src/world/atmosphere.js#L21-L125` and `#L405-L455`; note how `SkyMesh` (`renderOrder` default) layers behind `nightDome` (`renderOrder = -2`, `transparent: true`).
3. **Add altitude-stratified uniforms:** Introduce `uCloudLow`, `uCloudMid`, `uCloudHigh`, and `uCloudSunLit` uniforms inside `createAtmosphere()` populated in `updateFromWeather(state)` from `weather.cloud_cover_low/mid/high` (normalized `0..1`).
4. **Upgrade TSL dome cloud strata:** Replace flat `planeUv` with a curved atmospheric shell projection (`dir.xz / (dir.y + sqrt(dir.y*dir.y + 0.08))`), add wind-sheared anisotropic high cirrus streaks + backlit silver lining, and feather opacity cleanly into `scene.fog.color` below `dir.y < 0.05`.
5. **Sync IBL cloud energy:** Ensure `envSky.cloudCoverage` and `envSky.cloudDensity` track `sky` identically so puddles and wet vehicle hoods reflect matching overcast vs. broken-cloud skies.
6. **Verify across presets:** Test `clear`, `partly_cloudy`, `golden_haze`, `bremen_overcast`, and `rain_shower` with `npm run build && npm run audit:perf` plus low-horizon upward-looking screenshots.

## 4. Production Code Examples

### A. Curved Atmospheric Shell Projection & High Cirrus Strata (`src/world/atmosphere.js`)
```js
const uCloudLow = uniform(0.36);
const uCloudMid = uniform(0.42);
const uCloudHigh = uniform(0.28);
const uDaylight = uniform(0.5);

// Curved shell projection avoids flat-plane UV pinching near the Bremen horizon
const shellUv = Fn(([dir, heightScale]) => {
  const denom = dir.y.max(0.0).add(dir.y.mul(dir.y).add(0.085).sqrt());
  return dir.xz.div(denom).mul(heightScale);
});

// Inside nightMat.colorNode: wispy high-altitude cirrus (advected 1.9x faster & wind-sheared)
const cirrusUv = shellUv(dir, float(1.15))
  .mul(vec3(1.0, 2.6, 0.0).xy) // anisotropic wind-shear streak
  .add(uWindOffset.mul(1.9));
const cirrusWarp = noise2(cirrusUv.mul(1.7));
const cirrusField = noise2(cirrusUv.add(vec3(cirrusWarp.mul(0.55), cirrusWarp.mul(0.25), 0.0).xy));
const cirrusMask = smoothstep(float(0.68).sub(uCloudHigh.mul(0.26)), float(0.88), cirrusField)
  .mul(uCloudHigh)
  .mul(smoothstep(0.02, 0.18, dir.y));
```

### B. Henyey-Greenstein Silver Lining & Cloud-Base Self-Shadowing (`src/world/atmosphere.js`)
```js
// Forward-scatter silver lining around solar azimuth + cool slate cloud underside
const cosTheta = dot(dir, normalize(uSunDir));
const g = float(0.72);
const hgDenom = float(1.0).add(g.mul(g)).sub(g.mul(2.0).mul(cosTheta)).max(0.06);
const silverLining = float(1.0).sub(g.mul(g)).div(pow(hgDenom, 1.5)).mul(0.18).min(1.4);

// Estimate directional optical thickness by offsetting one noise tap toward the sun
const sunStepUv = planeUv.add(normalize(uSunDir).xz.mul(0.18));
const densityTowardSun = noise2(sunStepUv);
const rimLight = smoothstep(0.76, 0.34, densityTowardSun).mul(silverLining).mul(uDaylight);

const cloudLitCol = mix(uOvercastColor.mul(0.74), vec3(0.96, 0.94, 0.89), rimLight.min(0.85));
const cirrusCol = mix(vec3(0.82, 0.86, 0.92), vec3(1.0, 0.78, 0.56), uGoldenHour).mul(uDaylight.mul(0.78).add(0.14));
```

### C. Stratified Weather Binding & Horizon-Fade Opacity (`src/world/atmosphere.js`)
```js
// Inside updateFromWeather(state)
const lowC = THREE.MathUtils.clamp((weather.cloud_cover_low ?? weather.cloud_cover) / 100, 0, 1);
const midC = THREE.MathUtils.clamp((weather.cloud_cover_mid ?? weather.cloud_cover * 0.65) / 100, 0, 1);
const highC = THREE.MathUtils.clamp((weather.cloud_cover_high ?? weather.cloud_cover * 0.45) / 100, 0, 1);

uCloudLow.value = lowC;
uCloudMid.value = midC;
uCloudHigh.value = highC;
uDaylight.value = daylight;

// Preserve puffy coastal cumulus floor on clear Bremen afternoons, densify smoothly into overcast
sky.cloudScale.value = THREE.MathUtils.lerp(0.00032, 0.00022, lowC * 0.7 + stormStrength * 0.3);
sky.cloudCoverage.value = THREE.MathUtils.clamp(0.34 + lowC * 0.46 + midC * 0.18 + stormStrength * 0.10, 0.34, 0.98);
sky.cloudDensity.value = THREE.MathUtils.clamp(0.44 + lowC * 0.44 + rainStrength * 0.16 + stormStrength * 0.20, 0.42, 0.98);
sky.cloudElevation.value = THREE.MathUtils.lerp(0.58, 0.24, Math.min(1, lowC * 0.85 + stormStrength * 0.25));
sky.cloudSpeed.value = 0.000014 + ((weather.wind_speed_10m + (weather.wind_gusts_10m ?? weather.wind_speed_10m) * 0.25) / 36) * 0.00006;

// Inside nightMat.opacityNode: allow wispy high cirrus to float over clear Preetham blue without veiling cumulus
const cirrusAlpha = cirrusMask.mul(0.42).mul(float(1.0).sub(uNightOpacity * 0.5));
return max(max(max(uNightOpacity, goldenHorizonAlpha), cirrusAlpha), flashAlpha);

// Inside update(delta, state): keep dual-altitude drift aligned with meteorological windVector
const lowSpeed = 0.006 + state.windStrength * 0.012;
windAccumX += state.windVector.x * lowSpeed * delta;
windAccumZ += state.windVector.y * lowSpeed * delta;
uWindOffset.value.set(windAccumX, windAccumZ);
```

## 5. Domain Pitfalls & Guardrails

1. **Double-layered gray mud on `partly_cloudy`:** `nightDome` renders over `SkyMesh` (`renderOrder = -2`). Keep `nightMat.opacityNode` near `0` during sunny/partly-cloudy daylight except for subtle cirrus and horizon scatter, letting `SkyMesh`'s volumetric cumulus remain crisp.
2. **Horizon UV swimming & moiré:** Dividing `dir.xz` by raw `dir.y` produces extreme frequency aliasing near the horizon. Always use `shellUv` with a positive quadratic floor (`+ 0.085`) and multiply cloud alpha by `smoothstep(0.01, 0.20, dir.y)`.
3. **Shader instruction bloat on WebGPU mobile/balanced:** Keep total FBM + cirrus `noise2` taps in `nightMat` to `<= 6` per fragment; full-screen sky dome pixels cover ~45% of the viewport every frame.
4. **Disconnected cloud drift vs. grass/flag wind:** Always advect `uWindOffset` using `state.windVector` (which converts meteorological degrees into world XZ) so cloud drift aligns visually with Flatterfahnen flags and rain streaks.
5. **Nighttime glowing clouds:** Multiply silver-lining and cirrus albedo by `uDaylight` (leaving only dim blue-gray urban Bremen skyglow at night) so midnight overcast never glows white.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Multi-preset sky visual inspection via `window.__galoppWorld`:**
   - Sculpted coastal cumulus: `setSeason('auto'); setWeatherPreset('partly_cloudy'); jumpToMinute(975); teleportPlayer(0, -52, 0.15);`
   - High cirrus & golden haze: `setWeatherPreset('golden_haze'); jumpToMinute(1170);`
   - Heavy North-Sea stratus: `setWeatherPreset('bremen_overcast'); jumpToMinute(975);`
   - Night drifting cloud veil: `setWeatherPreset('bremen_overcast'); jumpToMinute(1365);`
   - Inspect PNGs with `read_file`: verify zero horizon banding, crisp volumetric puffs, natural cirrus streaks, and smooth fog merge along the Vahr skyline.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "Layered North-Sea coastal cloud strata" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/world/atmosphere.js"
   ```
