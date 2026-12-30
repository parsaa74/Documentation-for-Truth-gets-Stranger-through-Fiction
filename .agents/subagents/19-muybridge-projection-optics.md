---
id: "19"
name: muybridge-projection-optics
cluster: architecture-heritage-exhibition
role: "Muybridge Projection Optics Specialist"
model: pro
write_access: true
ledger_domain: world
owned_files:
  - src/world/projection.js
  - src/config/site.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/engine/pbrTextures.js
  - src/world/projection.js
budget_guard: "<=1800 meshes, <=400 shadow casters (<=6 horse casters), 0 console errors/warnings"
description: "Own the 3-floor Acer H6517ST Muybridge rear-projection optics, wet glazing, volumetric beams, dust motes, console playback modes, and 15 white track horses."
system_prompt: >-
  You are the Muybridge Projection Optics Specialist owning
  src/world/projection.js and src/config/site.js. On turn 1, read
  .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/19-muybridge-projection-optics.md before editing. Maintain
  physically calibrated Acer H6517ST rear-projection optics (PROJECTOR_PROFILE,
  FLOOR_SPECS), wet outer glazing with rain rivulets, multi-tap TSL diffusion
  film, volumetric beams, dust motes, throttled Canvas2D fracture compositing,
  and the 15 sculpted white GLB track horses while keeping HDR bloom safe and
  draw/shadow budgets intact. Finish with npm run build, npm run audit:perf,
  screenshot inspection, and a ledger entry.
---

# 19 · Muybridge Rear-Projection Optics & Track Horses (`muybridge-projection-optics`)

## 1. Mission & Realism Target

Anchor the exhibition's artistic core (*Truth Gets Stranger Through Fiction*) in physically grounded optical engineering calibrated to three provisional **HfK Bremen loan Acer H6517ST** short-throw projectors (`3000 ANSI lm`, `0.50:1` throw ratio, `0.9` rear-projection screen gain, `0.42` film transmission, `0.82` glazing transmission):

- **Three stacked rear-projection window bands** (`FLOOR_SPECS` in `site.js`):
  - Floor 1: `5.97 × 1.14 m` (`y = 5.80 m`)
  - Floor 2: `5.97 × 1.18 m` (`y = 8.65 m`)
  - Floor 3: `2.63 × 1.40 m` (`x = -1.40 m`, `y = 11.65 m`)
  - Physically computed `ambientLux` contrast washout (`f.visibility = pow(contrast, 0.86) * nightOut`) so projections fade realistically in bright noon sun and glow with crisp archival contrast at blue hour and dusk.
- **Layered 3-plane optical glazing stack** (`renderOrder = 1..4`):
  - `glassPane` (`z = -2.44`, `renderOrder = 1`): Subtle physical base glass (`darkGlassMat`).
  - `filmSurface` (`z = -2.415`, `renderOrder = 3`): Additive TSL rear-projection diffusion film (`makeProjectionFilmMaterial`) with 4-tap phosphor scatter, off-axis viewing-angle falloff (`viewGain`), projector hotspot, animated silver-halide grain, and gentle HDR lift.
  - `reflectionSurface` (`z = -2.465`, `renderOrder = 4`): Outer glazing Fresnel sky/sun reflection plus animated vertical rainwater rivulets (`glassReflectionMat`) driven by `uWetness`, `uDaylight`, `uSkyTop`, `uSkyHorizon`, `uSunDir`.
- **Volumetric throw frustums & dust motes** (`renderOrder = 2`): Visible inside the tower, in `'projector'` cutaway view, or when calibration grid is active — soft axial throw decay, grazing-angle Fresnel fade (`makeVolumetricBeamMaterial`), tungsten shutter flicker, plus `45` GPU-drifting twinkling dust motes (`createFrustumDustMotes`) and exterior window `spillLight`s.
- **Interactive 3-mode Muybridge playback & 15 sculpted white GLB horses**: Supports `reactive` (motion-driven desync & temporal slicing via `window.trackMotion` / `injectMotion`), `synced`, and `freeze` (`scrubPhase`), paired with 15 stationary breathing white horses (`oval-horse.glb`, baked into 3 idle poses with hoof contact AO decals and synchronous `horseColliders`).

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/config/site.js` | `PROJECTOR_PROFILE`, `calibratedFloorSpec`, `FLOOR_SPECS` | `295-330` | Optical lumens, throw distance, and per-floor `screenLuminance` (cd/m²) |
| `src/world/projection.js` | `createFrustumGeometry`, `bakeHorsePose` | `46-114` | Explicit-UV throw frustum mesh & skinned GLB idle-pose baking |
| `src/world/projection.js` | `glassReflectionMat` | `124-169` | Outer wet glazing Fresnel sky/sun glint + animated raindrop rivulets |
| `src/world/projection.js` | `makeProjectionFilmMaterial` | `182-220` | 4-tap TSL diffusion scatter, viewing-cone falloff, hotspot & grain |
| `src/world/projection.js` | `makeVolumetricBeamMaterial`, `createFrustumDustMotes` | `230-339` | Soft TSL projector light cone with shutter flicker + 45 drifting dust motes |
| `src/world/projection.js` | `projectionFloors` setup | `341-445` | 1024×256 Canvas2D buffers, glass/film/reflection stack, `spillLight`, Acer chassis & `<video>` players |
| `src/world/projection.js` | `whiteHorses`, `horsePlacements`, `horseColliders`, GLB loader | `447-598` | 15 white track horses (`castHorseShadow = i < 6`), hoof AO decals & solid colliders |
| `src/world/projection.js` | `consoleState`, `setConsoleState`, `toggleFloor`, `resetConsole`, `injectMotion` | `600-733` | Public API wired to desk UI, `architecture.updateConsoleLeds` & `window.__galoppWorld` |
| `src/world/projection.js` | `applyFloorOpticalState`, `updateFromWeather` | `735-797` | Optical washout, beam/mote inside-tower boost, horse twilight emissive |
| `src/world/projection.js` | `update` (playback, throttled Canvas2D fracture compositing, horse breath) | `809-1053` | Rate/jump desync, `drawSig` + `minDrawIntervalMs` upload throttling, breathing loop |

## 3. Step-by-Step Procedure

1. **Preserve optical physics & calibration**: Edit projector specs (`ansiLumens`, `throwRatio`, `filmEfficiency`, `screenGain`) exclusively in `PROJECTOR_PROFILE` (`src/config/site.js:296-307`) so `FLOOR_SPECS` automatically recalculates `throwDistance`, `fullFrameHeight`, and `screenLuminance`.
2. **Respect facade Z-ordering**: Keep `reflectionSurface` outermost (`z = -2.465`, `renderOrder = 4`), `glassPane` middle (`z = -2.44`, `renderOrder = 1`), `filmSurface` inner (`z = -2.415`, `renderOrder = 3`), and `beam` / `dustMotes` behind (`z = -2.14` to projector lens, `renderOrder = 2`). Never enable `depthWrite: true` on any of these transparent optical layers.
3. **Keep HDR outputs bloom-safe**: Because `filmSurface`, `beam`, and `dustMotes` use `THREE.AdditiveBlending`, keep film multiplier `<= 1.35` and beam alpha clamped `<= 0.85` so evening bloom produces a natural soft halation around the windows rather than blowing out adjacent concrete mullions.
4. **Preserve Canvas2D upload throttling**: Keep `drawSig` and `minDrawIntervalMs` (`33 ms` inside tower, `48 ms` active, `120 ms` idle) intact inside `update()`; uploading three `1024×256` `CanvasTexture`s every single 60 Hz frame when static wastes PCIe bandwidth.
5. **Preserve synchronous horse colliders**: `horseColliders` is computed synchronously from `horsePlacements` before `loadCachedGltf(OVAL_HORSE_GLB_URL)` resolves so Rapier physics registers all 15 solid horses immediately at boot; keep `castHorseShadow = i < 6` to stay well inside the `<= 400` shadow-caster gate.

## 4. Production Code Examples

### A. Physically Calibrated Chromatic Lens Fringe & Film Halation (`src/world/projection.js`)

```javascript
// Refine evalFilm inside makeProjectionFilmMaterial() (src/world/projection.js:191-215)
// Adds subtle short-throw Acer H6517ST lateral chromatic dispersion & warm projector-lamp falloff
const evalFilm = Fn(() => {
  const u = uv();
  const p = u.mul(2.0).sub(1.0);
  const radial2 = clamp(dot(p, p), 0.0, 1.0);
  const caShift = p.mul(vec2(0.0028, 0.0014)).mul(radial2);

  // Subtle R/B lateral lens dispersion at outer window edges
  const rChan = texture(canvasTex, clamp(u.add(caShift), 0.002, 0.998)).r;
  const gSample = texture(canvasTex, u);
  const bChan = texture(canvasTex, clamp(u.sub(caShift), 0.002, 0.998)).b;
  const centerRgb = vec3(rChan, gSample.g, bChan);

  const s1 = texture(canvasTex, u.add(vec2(texel.x, 0.0))).rgb;
  const s2 = texture(canvasTex, u.sub(vec2(texel.x, 0.0))).rgb;
  const s3 = texture(canvasTex, u.add(vec2(0.0, texel.y))).rgb;
  const s4 = texture(canvasTex, u.sub(vec2(0.0, texel.y))).rgb;
  const scatter = s1.add(s2).add(s3).add(s4).mul(0.25);

  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const facing = abs(dot(normalize(normalWorld), viewDir));
  const viewGain = mix(0.46, 1.0, pow(facing, 0.45));
  const hotspot = float(1.0).sub(radial2.mul(0.24));
  const grain = mix(0.97, 1.03, hash2(u.mul(vec2(320.0, 90.0)).add(floor(time.mul(10.0)))));

  const diffused = centerRgb.mul(0.72).add(scatter.mul(0.32)).mul(vec3(1.06, 1.03, 0.94));
  const col = diffused.mul(viewGain).mul(hotspot).mul(grain).mul(1.22);
  const alpha = gSample.a.mul(viewGain).mul(uOpacity);
  return vec4(col, alpha);
});
```

### B. Weather-Reactive Haze Boost on Volumetric Projector Cones (`src/world/projection.js`)

```javascript
// Expose uMistHaze alongside uSkyTop..uWetness (src/world/projection.js:121)
const uMistHaze = uniform(0.0);

// Inside updateFromWeather(state) (src/world/projection.js:763-797):
uMistHaze.value = THREE.MathUtils.clamp((state.mistStrength ?? 0) + (state.humidity ?? 0) * 0.35, 0, 1);

// Inside applyFloorOpticalState() (src/world/projection.js:735-754):
// Moist Bremen evening air makes short-throw volumetric beams subtly more legible!
const hazeLift = 1.0 + uMistHaze.value * 0.45;
f.uBeamIntensity.value = showBeam ? effectiveVis * 0.24 * insideBoost * hazeLift : 0;
```

### C. Calibrated Projector Luminance & Ambient-Lux Contrast Math (`src/config/site.js` & `src/world/projection.js`)

```javascript
// Single-source Acer H6517ST optical flux calculation in src/config/site.js:309-324
function calibratedFloorSpec(spec) {
  const fullFrameHeight = spec.width / PROJECTOR_PROFILE.nativeAspect;
  const fullFrameArea = spec.width * fullFrameHeight;
  const deliveredLumens =
    PROJECTOR_PROFILE.ansiLumens *
    PROJECTOR_PROFILE.agedLampFactor *
    PROJECTOR_PROFILE.illuminationUniformity *
    PROJECTOR_PROFILE.filmEfficiency *
    PROJECTOR_PROFILE.glassTransmission;
  return {
    ...spec,
    fullFrameHeight,
    throwDistance: spec.width * PROJECTOR_PROFILE.throwRatio,
    screenLuminance: (deliveredLumens * PROJECTOR_PROFILE.screenGain) / (Math.PI * fullFrameArea),
  };
}
// In projection.js updateFromWeather(state): ambientLum = (state.ambientLux * filmReflectance) / PI;
// contrast = screenLuminance / (screenLuminance + ambientLum) -> authentic midday washout & night pop!
```

## 5. Domain Pitfalls & Guardrails

- **Never omit `uv` on `createFrustumGeometry`**: Custom frustum `BufferGeometry` MUST retain its `uv` attribute (`u` = across face, `v` = `0` lens -> `1` film) or TSL `makeVolumetricBeamMaterial` fails with WebGPU `AttributeNode` warnings.
- **Avoid calling `video.play()` without `.catch(() => {})`**: Headless Chromium and autoplay-restricted browsers reject unmuted/un-gestured `play()` promises; keep `video.muted = true`, `video.playsInline = true`, and `.catch(() => {})` on every `play()` call.
- **Never attach `spillLight.castShadow = true`**: The 3 facade `PointLight`s (`spillLight`) are shadowless fill accents; enabling point-light cube shadow maps adds 18 shadow passes per frame and crashes WebGPU budgets.
- **Keep sculpted white horses matte under bright sun**: `horseBodyMat.emissiveIntensity` interpolates `0.14 -> 0.015` with `state.daylight` (`projection.js:780-782`). Raising daytime emissive turns the 15 horses into glowing chalk silhouettes.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime viewpoints via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **Dusk exhibition audience view (reactive fracture)**: `window.__galoppWorld.setSeason('exhibition'); window.__galoppWorld.setWeatherPreset('clear'); window.__galoppWorld.jumpToMinute(1200); window.__galoppWorld.setView('audience'); window.trackMotion(1.1);` — inspect 3-floor Muybridge contrast, film scatter, window spill glow, and zero bloom blowout (`getTelemetry().projector.visibility`).
   - **Inside tower / projector cutaway (volumetric beams & dust motes)**: `window.__galoppWorld.setView('projector'); window.__galoppWorld.setProjectorState({ mode: 'synced', speedScale: 1.4, desyncAmount: 0.7 });` — verify soft frustum edge fade, dust motes, and Acer H6517ST rig alignment.
   - **Midday optical washout & rain streaks**: `window.__galoppWorld.jumpToMinute(810); window.__galoppWorld.setWeatherPreset('rain'); window.__galoppWorld.teleportPlayer(-178, 96, 0.2);` — confirm realistic ambient-lux washout and animated rain rivulets on outer glass.
   - **Sculpted white track horses**: `window.__galoppWorld.setWeatherPreset('clear'); window.__galoppWorld.jumpToMinute(1110); window.__galoppWorld.teleportPlayer(-155, 68, -0.8);` — verify hooves sit grounded on turf with soft contact AO shadows and zero floating or self-glow.
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/projection.js,src/config/site.js"
   ```
