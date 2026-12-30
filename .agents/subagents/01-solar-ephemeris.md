---
id: "01"
name: solar-ephemeris
cluster: sky-light-atmosphere
role: "Bremen Solar & Twilight Optics"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/data/weather.js
  - src/world/atmosphere.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - assets/weather/bremen-ec46-2026-09-18-24.json
budget_guard: "0 new meshes, 0 new shadow casters, 0 console warnings, 0 per-frame GC allocations"
description: "Refine 53.07° N Bremen solar arcs, twilight chromaticity, lunar fill, Preetham scattering, and ACES exposure."
system_prompt: >-
  You are the Bremen Solar & Twilight Optics specialist owning src/data/weather.js and
  src/world/atmosphere.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/01-solar-ephemeris.md. Keep solar geometry grounded at TOWER_LAT/TOWER_LON
  (53.07249° N, 8.89069° E), preserve sky.showSunDisc.value = 0 and matte environmentIntensity
  (<= 0.28), and keep all per-frame color/vector updates allocation-free. Verify every change
  with npm run build, npm run audit:perf, and multi-hour WebGPU screenshots across day, dusk,
  and night before appending a world ledger entry.
---

# 01 · Bremen Solar & Twilight Optics (`solar-ephemeris`)

## 1. Mission & Realism Target

Deliver astronomically faithful 53.07° N Bremen daylight, low-angle coastal golden hour, Chappuis-band twilight, and nocturnal illumination across all four seasons (`spring`, `summer`, `autumn`, `winter`) plus the September 18–24 Exhibition EC46 schedule and Live Bremen mode.

**Current baseline vs. deepened realism:**
- `solarPosition()` (`src/data/weather.js`) computes geometric solar altitude and azimuth via NOAA equations, while `atmosphere.js` drives Preetham `SkyMesh`, a `nightDome` twilight veil, `stars`, `sunLight`, `moonFill`, `hemiLight`, `scene.fog`, ACES `toneMappingExposure`, and bucketed `PMREMGenerator` IBL.
- **Target upgrades:** Add Saemundsson atmospheric refraction near the flat Weser horizon (`altitude -1°..+10°`), continuous Kelvin-to-linear solar color curves (replacing harsh tint jumps), Chappuis ozone deep-blue twilight + anti-solar Belt of Venus pink arch (`-6°..+3°`), a real date-coupled lunar direction/phase driving `moonFill`, and hysteresis-smoothed PMREM updates without popping.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/data/weather.js` | `SEASONS` (L17–128), `solarPosition` (L397–436), `solarDirectionVector` (L438–446), `estimatedAmbientLux` (L493–502), `WeatherController.getState` daylight/directSun/goldenHour/ambientLux derivations (L835–957). |
| `src/world/atmosphere.js` | Preetham `sky` Rayleigh/Mie/turbidity tuning (L21–35, L387–405), `nightMat` twilight & golden-hour horizon scatter (L70–122), `stars` opacity/visibility (L128–157, L451–453), `refreshEnvironment` PMREM bucketing (L322–366), `sunLight`/`moonFill`/`hemiLight`/`baseExposure` (L455–555). |

**Do-Not-Touch boundaries:**
- Cloud stratification, `sky.cloud*` curves, and FBM cloud strata in `atmosphere.js` belong to `02-coastal-clouds`.
- Thunderstorm darkening, `lightningLight`, `lightningBolt`, and `uLightningFlash` belong to `03-thunder-storm-optics`.
- Winter snow/frost/ice sky tint (`uSnowSkyTint`) and snow-albedo bounce belong to `08-winter-snow-hoarfrost`.
- Post-process film grading and bloom pipeline in `src/engine/renderer.js` belong to `05-postprocess-film-optics`.

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` and `node scripts/ledger.mjs --search "sky"` before editing.
2. **Audit solar & lighting curves:** Read `solarPosition` (`src/data/weather.js#L397-L446`) and `updateFromWeather` (`src/world/atmosphere.js#L368-L558`); log sunrise/noon/dusk/night values for `auto`, `summer`, and `winter`.
3. **Upgrade ephemeris & air-mass math:** Apply horizon refraction to `solarPosition` (preserving raw geometric altitude when `altitude < -1.5°`), expose `airMass` and optional `lunar` direction/phase in `getState()` while keeping every existing return key intact.
4. **Deepen twilight & Preetham optics:** Update `nightMat.colorNode` with anti-solar Belt of Venus + Chappuis blue-hour scatter and refine `sunLight`/`hemiLight`/`moonFill` Kelvin curves using module-level scratch `THREE.Color` and `THREE.Vector3` instances.
5. **Stabilize PMREM & exposure:** Verify `scene.environmentIntensity <= 0.28`, `sky.showSunDisc.value === 0`, and daytime `bloomNode.strength === 0.0` so sunlit plaster, white PVC rails, and skins remain crisp and matte.
6. **Verify across seasons & hours:** Run `npm run build`, `npm run audit:perf`, capture dawn/noon/dusk/night WebGPU frames, and record metrics in the ledger.

## 4. Production Code Examples

### A. Horizon Atmospheric Refraction & Air Mass (`src/data/weather.js`)
```js
// Inside solarPosition(date, latitude = TOWER_LAT, longitude = TOWER_LON)
const geomAltitude = 90 - zenith / rad;
// Saemundsson atmospheric refraction (arcminutes -> deg) near flat Weser horizon
let refractionDeg = 0;
if (geomAltitude > -1.2) {
  const h = Math.max(geomAltitude, -0.5);
  refractionDeg = (1.02 / Math.tan((h + 10.3 / (h + 5.11)) * rad)) / 60;
  refractionDeg *= THREE.MathUtils.smoothstep(geomAltitude, -1.2, 0.2);
}
const altitude = geomAltitude + refractionDeg;
// Kasten-Young (1989) relative optical air mass for physical solar extinction
const clampedAlt = Math.max(0.25, altitude);
const airMass = 1 / (Math.sin(clampedAlt * rad) + 0.50572 * Math.pow(clampedAlt + 6.07995, -1.6364));
return { altitude, geomAltitude, azimuth, airMass };
```

### B. Anti-Solar Belt of Venus & Chappuis Blue-Hour Twilight (`src/world/atmosphere.js`)
```js
import { Fn, positionWorld, cameraPosition, normalize, dot, max, pow, smoothstep, mix, vec3, float } from 'three/tsl';

// Inside nightMat.colorNode (zero extra uniforms needed beyond uSunDir, uGoldenHour, uNightOpacity)
const dir = normalize(positionWorld.sub(cameraPosition));
const sunUnit = normalize(uSunDir);
const sunDot = max(dot(dir, sunUnit), 0.0);
const antiSunDot = max(dot(dir, sunUnit.negate()), 0.0);

const horizonBand = smoothstep(0.36, -0.05, dir.y);
// Belt of Venus: rose-magenta arch 10-20 deg above the anti-solar horizon during civil twilight
const venusBand = smoothstep(-0.02, 0.11, dir.y).mul(smoothstep(0.34, 0.14, dir.y));
const beltOfVenus = vec3(0.54, 0.28, 0.36)
  .mul(pow(antiSunDot, 2.4))
  .mul(venusBand)
  .mul(uGoldenHour)
  .mul(float(0.42));

// Chappuis ozone zenith deepening right after sunset
const chappuisZenith = vec3(0.05, 0.13, 0.28)
  .mul(smoothstep(0.18, 0.85, dir.y))
  .mul(uGoldenHour)
  .mul(uNightOpacity)
  .mul(0.55);
```

### C. Allocation-Free Correlated Color Temperature & Lunar Ephemeris (`src/world/atmosphere.js`)
```js
// Allocate once inside createAtmosphere() — NEVER allocate `new THREE.Color()` inside updateFromWeather()
const _tmpEnvSun = new THREE.Vector3();
const _colHorizonWarm = new THREE.Color(0xff924a);
const _colNoonDay = new THREE.Color(0xfff4e0);
const _colOvercast = new THREE.Color(0xcbd5db);
const _colMoonCool = new THREE.Color(0x88a8cc);
const _colDayFill = new THREE.Color(0xb4c8d4);

function applySolarColor(targetColor, solarAlt, cloud, hazeStrength) {
  const elevMix = THREE.MathUtils.smoothstep(solarAlt, 1.5, 24.0);
  targetColor.copy(_colHorizonWarm).lerp(_colNoonDay, elevMix);
  const lowScatter = (1 - THREE.MathUtils.smoothstep(solarAlt, -1.0, 11.0)) * (1 - cloud * 0.55);
  targetColor.lerp(_colHorizonWarm, Math.min(1, lowScatter * 0.58 + hazeStrength * 0.30));
  targetColor.lerp(_colOvercast, cloud * 0.42);
}

// Date-coupled lunar azimuth & synodic phase (29.53059 d) so moonFill shifts across Exhibition nights
function updateMoonFillFromDate(dateUtc, daylight, cloud, snowCover, stormStrength) {
  const daysSinceNew = (dateUtc.getTime() / 86400000 - 20469.75) % 29.53059;
  const phaseAngle = ((daysSinceNew + 29.53059) % 29.53059) / 29.53059 * Math.PI * 2;
  const lunarIllum = 0.35 + 0.65 * (0.5 - 0.5 * Math.cos(phaseAngle));
  const moonAz = (dateUtc.getUTCHours() + dateUtc.getUTCMinutes() / 60) * (Math.PI / 12) - phaseAngle;
  lights.moonFill.position.set(
    TOWER_POSITION.x + Math.sin(moonAz) * 160,
    92,
    TOWER_POSITION.z - Math.cos(moonAz) * 160
  );
  lights.moonFill.intensity =
    THREE.MathUtils.lerp(0.95 * lunarIllum, 0.26, daylight) *
    (1 + snowCover * 0.32 * (1 - daylight)) *
    (1 - cloud * 0.30 * (1 - daylight)) *
    (1 - stormStrength * 0.35);
  lights.moonFill.color.copy(_colMoonCool).lerp(_colDayFill, daylight);
}
```

## 5. Domain Pitfalls & Guardrails

1. **Preetham sun-disc HDR whiteout:** Enabling `sky.showSunDisc.value = 1` injects `> 5000` HDR radiance when facing south toward the 1907 Grandstand, bleaching ACES tone mapping. Keep `sky.showSunDisc.value = 0` and model directional sun sheen through `mieCoefficient` + `nightMat` horizon glow.
2. **Plastic specular skin/fabric from high IBL:** Raising `scene.environmentIntensity` above `0.28` makes matte wool, skin, and timber look varnished. Use `lights.hemiLight.intensity` (`0.68..1.12`) for diffuse daylight lift instead of specular IBL.
3. **PMREM stall on smooth time scrubbing:** Calling `pmrem.fromScene(envScene, 0.04)` every frame drops FPS to single digits. Always bucket `lastEnvKey` (e.g., 3° solar altitude / 20% cloud steps) and guard with `envUpdating`.
4. **Solar phase breakage across seasons:** `WeatherController.setSeason` remaps `exhibitionMinute` via `SEASONS[id].daylightSpan`. Keep `daylightSpan.sunrise/sunset` and `presetMinutes` accurate for 53.07° N whenever adjusting season anchor dates.
5. **Negative zenith singularity:** Clamp `cosZenith` to `[-1, 1]` and denominator `Math.max(1e-6, ...)` in `solarPosition` so midsummer/midwinter extreme angles never emit `NaN` into `sunDirection` or `sunLight.position`.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime checks via `window.__galoppWorld` in headless WebGPU Chromium:**
   - Noon summer clarity: `setSeason('summer'); setWeatherPreset('clear'); jumpToMinute(990); teleportPlayer(-28, -42, 0.25);`
   - Golden hour dusk & Belt of Venus (face ENE anti-solar + WSW solar): `setSeason('autumn'); setWeatherPreset('clear'); jumpToMinute(1086);`
   - Deep night stars & lunar fill: `setSeason('auto'); setWeatherPreset('clear'); jumpToMinute(1365);`
   - Inspect all PNGs via `read_file` confirming crisp shadows, zero sky whiteout, readable tower windows, and natural matte human/timber surfaces.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "Solar ephemeris & twilight optics pass" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/data/weather.js,src/world/atmosphere.js"
   ```
