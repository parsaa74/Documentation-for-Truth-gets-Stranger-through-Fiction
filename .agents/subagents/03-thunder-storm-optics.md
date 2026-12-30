---
id: "03"
name: thunder-storm-optics
cluster: sky-light-atmosphere
role: "Weser Thunderstorm & Lightning Optics"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/atmosphere.js
  - src/data/weather.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/audio/soundscape.js
budget_guard: "0 new shadow casters, <= 2 meshes for lightning core/corona, 0 console errors/warnings"
description: "Deepen Weser thunderstorm cloud-to-ground forks, sheet lightning, squall-front optics, and acoustic-delay sync."
system_prompt: >-
  You are the Weser Thunderstorm & Lightning Optics specialist owning storm lighting and
  lightning geometry in src/world/atmosphere.js and storm presets/gust drivers in
  src/data/weather.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/03-thunder-storm-optics.md. Preserve the onLightning({ intensity, distM,
  delaySec, azimuthRad }) listener contract with soundscape.js and ecosystemBrain.js, clamp
  exposure flashes to prevent whiteout, and keep lightning draw calls <= 2. Verify with
  npm run build, npm run audit:perf, and thunderstorm/triggerLightning() WebGPU screenshots.
---

# 03 · Weser Thunderstorm & Lightning Optics (`thunder-storm-optics`)

## 1. Mission & Realism Target

Transform the `thunderstorm` preset (and dynamic/live WMO `95+` cells) into a dramatic North-German Weser lowland squall: bruised blue-slate/greenish-teal cumulonimbus cloud bellies, directional squall-wall darkening on the western horizon, jagged main-trunk cloud-to-ground (CG) forks with dimmer fractal leader branches, intracloud (IC) sheet flashes illuminating the overhead cloud deck, physically-staged multi-return-stroke flicker, and authentic flash-to-thunder distance parallax.

**Current baseline vs. deepened realism:**
- `src/world/atmosphere.js` drives `lightningLight` (unshadowed `DirectionalLight`), a single `BOLT_MAX_SEGS = 42` `LineSegments` mesh (`lightningBolt`) with uniform opacity, sheet glow in `nightMat.colorNode`, a double-stroke pulse curve, and `onLightning` event dispatch (`delaySec = clamp(distM / 343, 0.45, 3.6)`).
- **Target upgrades:** Add per-vertex channel intensity (`aIntensity` attribute on `boltGeo` with a `LineBasicNodeMaterial` or thin camera-facing ribbon) so secondary forks render at 35–55% brightness of the blazing main leader; distinguish intracloud sheet flashes (~40% of strikes, cloud glow only, no ground bolt) from full CG forks; tint storm sky/fog with a directional greenish-slate hail core (`uStormFrontDir`); and synchronize brief squall-gust wind pulses in `weather.js`.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/world/atmosphere.js` | `uLightningFlash`/`uLightningDir` (L46–47), sheet glow in `nightMat.colorNode` & `nightMat.opacityNode` (L104–120), `lightningLight`, `lightningBolt`, `onLightning`, `rebuildLightningBolt`, `triggerLightning` (L160–300), storm sky/fog/light dimming (L435–548), scheduler & multi-stroke envelope in `update()` (L566–605). |
| `src/data/weather.js` | `WEATHER_PRESETS.thunderstorm` (L291–312), `stormStrength` derivation (L901–905), live WMO `>= 95` storm handling (L573, L599). |

**Do-Not-Touch boundaries:**
- Clear/twilight solar ephemeris (`01-solar-ephemeris`), non-storm cloud stratification (`02-coastal-clouds`), and winter snow/blizzard shifts (`08-winter-snow-hoarfrost`).
- `src/audio/soundscape.js` and `src/main.js` — preserve the exact `atmosphere.onLightning(({ intensity, distM, delaySec, azimuthRad }) => ...)` signature so thunder audio and NPC/dog startle stimuli continue triggering reliably.

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` and confirm `triggerLightning` debug API usage in `src/game/debugApi.js`.
2. **Audit storm baseline:** Read `src/world/atmosphere.js#L160-L300` and `#L566-L605`; check how `baseExposure` is restored cleanly after `flashElapsed >= flashDuration`.
3. **Upgrade bolt hierarchy & shader:** Attach a per-vertex `aIntensity` float attribute to `boltGeo` (main trunk `1.0`, primary fork `0.58`, secondary twig `0.32`) and switch `boltMat` to `THREE.LineBasicNodeMaterial` (or a single-draw-call tapered ribbon geometry with `uv` attribute!) glowing electric violet-white (`vec3(0.86, 0.93, 1.0)`) multiplied by `uLightningFlash` and `aIntensity`.
4. **Separate CG vs. IC strikes:** Inside `triggerLightning(options = {})`, support `options.type` (`'cg' | 'ic'`, defaulting to 62% CG / 38% IC unless forced); IC strikes skip rendering `lightningBolt` while boosting `nightMat` cloud-sheet illumination and lateral `lightningLight` wash.
5. **Add directional squall optics:** Add `uStormStrength` + `uStormFrontDir` to `nightMat.colorNode` for a subtle greenish-indigo cumulonimbus core along the incoming wind bearing (`weather.wind_direction_10m`, WSW 242°), and add optional short-lived gust turbulence in `WeatherController` without mutating unrelated presets.
6. **Verify live flashes:** Run `npm run build && npm run audit:perf`, trigger deterministic bolts via `window.__galoppWorld.triggerLightning({ azimuthRad: 0.15, distM: 580, intensity: 1.0 })`, and inspect captured frames.

## 4. Production Code Examples

### A. Per-Branch Intensity TSL Bolt Material (`src/world/atmosphere.js`)
```js
import { Fn, attribute, uniform, vec3, float, mix } from 'three/tsl';

const BOLT_MAX_SEGS = 56;
const boltPos = new Float32Array(BOLT_MAX_SEGS * 6);
const boltInt = new Float32Array(BOLT_MAX_SEGS * 2);
const boltGeo = new THREE.BufferGeometry();
boltGeo.setAttribute('position', new THREE.BufferAttribute(boltPos, 3));
boltGeo.setAttribute('aIntensity', new THREE.BufferAttribute(boltInt, 1));

const uBoltAlpha = uniform(0.0);
const boltMat = new THREE.LineBasicNodeMaterial({
  transparent: true,
  depthWrite: false,
  fog: false,
  blending: THREE.AdditiveBlending,
});
boltMat.colorNode = Fn(() => {
  const w = attribute('aIntensity', 'float');
  // Hot white plasma trunk -> electric blue-violet outer forks
  const coreCol = mix(vec3(0.56, 0.72, 1.0), vec3(0.95, 0.98, 1.0), w);
  return coreCol.mul(w.mul(1.6).add(0.35));
})();
boltMat.opacityNode = Fn(() => attribute('aIntensity', 'float').mul(uBoltAlpha).clamp(0.0, 1.0))();
```

### B. Multi-Return-Stroke Envelope & Distance Attenuation (`src/world/atmosphere.js`)
```js
// Inside createAtmosphere().update(delta, state)
if (flashElapsed < flashDuration) {
  flashElapsed += delta;
  const u = flashElapsed / flashDuration;
  let pulse = 0;
  if (u < 0.08) {
    // Stepped leader pre-glow inside cloud base
    pulse = (u / 0.08) * 0.24;
  } else if (u < 0.20) {
    // Primary return stroke (razor-sharp spike)
    pulse = 0.24 + 0.76 * Math.sin(((u - 0.08) / 0.12) * Math.PI);
  } else if (u < 0.34) {
    // Dark inter-stroke pause with faint ionized channel
    pulse = 0.14;
  } else if (u < 0.56) {
    // Dart-leader secondary return stroke
    pulse = 0.16 + 0.68 * Math.sin(((u - 0.34) / 0.22) * Math.PI);
  } else {
    // Continuing current & slow cloud-sheet decay
    pulse = Math.max(0, 1 - (u - 0.56) / 0.44) ** 2.4 * 0.40;
  }
  const distAtten = THREE.MathUtils.clamp(1.25 - flashDistM / 1500, 0.35, 1.0);
  const val = pulse * flashPeak * distAtten;
  uLightningFlash.value = val;
  uBoltAlpha.value = flashIsCloudToGround ? THREE.MathUtils.clamp(pulse * 1.45, 0, 1) : 0;
  lightningLight.intensity = val * 4.6;
  lightningBolt.visible = flashIsCloudToGround && uBoltAlpha.value > 0.04;
  // Cap exposure bump strictly to +0.16 so sky/buildings never clip to solid white
  renderer.toneMappingExposure = baseExposure + Math.min(0.16, val * 0.15);
}
```

### C. Directional Squall-Wall Hail Tint (`src/world/atmosphere.js`)
```js
// Inside nightMat.colorNode (layered only when uStormStrength > 0)
const squallAlign = smoothstep(-0.2, 0.85, dot(dir.xz.normalize(), uStormFrontDir));
const bellyBand = smoothstep(0.45, 0.02, dir.y);
const hailSlate = vec3(0.09, 0.145, 0.165); // authentic North-German greenish-slate storm belly
skyWithClouds = mix(skyWithClouds, hailSlate, uStormStrength.mul(squallAlign).mul(bellyBand).mul(0.52));
```

## 5. Domain Pitfalls & Guardrails

1. **Stuck elevated exposure after switching presets mid-flash:** Always reset `uLightningFlash.value = 0`, `uBoltAlpha.value = 0`, `lightningLight.intensity = 0`, `lightningBolt.visible = false`, and `renderer.toneMappingExposure = baseExposure` whenever `flashElapsed >= flashDuration` OR `state.stormStrength < 0.1` in `updateFromWeather`.
2. **Never attach shadows to `lightningLight`:** Enabling `lightningLight.castShadow = true` creates an extra full-scene shadow pass and breaks the `<= 400` shadow-caster/frame budget. Keep `lightningLight.castShadow = false`.
3. **WebGPU `LineSegments` width limit:** WebGPU/Vulkan locks `LineBasicMaterial` line width to 1 px regardless of `linewidth`. If thicker distant bolts are needed, build a single pre-allocated camera-facing quad-strip `BufferGeometry` (`<= 120` tris) with explicit `uv` attributes (required by `SHARED_PROTOCOL.md` §3).
4. **Bolt spawning behind the player's sightline:** Favor north/northwest/northeast azimuths (`-0.9..+1.3 rad` relative to `-Z`) over the open infield horizon so bolts frame cleanly above the 1.8 km racecourse oval rather than hiding behind the ATLANTIC Hotel.
5. **Bloom blowout on night strikes:** Because `renderer.js` enables dusk/night bloom (`strength ~ 0.14`), keep `boltMat` emissive/color output modest (`<= 2.2`) so the HDR `min(vec3(3.0))` clamp keeps bolts crisp instead of turning into a blurry block.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Deterministic storm & lightning visual checks via `window.__galoppWorld`:**
   - Daytime Weser squall: `setSeason('summer'); setWeatherPreset('thunderstorm'); jumpToMinute(990); teleportPlayer(14, -36, 0.15);`
   - Capture live CG bolt mid-flash: call `triggerLightning({ azimuthRad: 0.12, distM: 620, intensity: 1.0 })` and capture a screenshot `~120 ms` later (`flashElapsed` near primary peak) plus a second frame `~600 ms` later confirming clean return to `baseExposure`.
   - Nocturnal thunderstorm: `jumpToMinute(1365); triggerLightning({ azimuthRad: -0.2, distM: 540, intensity: 0.95 });`
   - Inspect every PNG via `read_file`: verify forked lightning geometry reads clearly against dark clouds, zero clipped whiteout, and `0` console errors/warnings.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "Weser thunderstorm & forked lightning optics" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/world/atmosphere.js,src/data/weather.js"
   ```
