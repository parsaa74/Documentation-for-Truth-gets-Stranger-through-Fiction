---
id: "05"
name: postprocess-film-optics
cluster: sky-light-atmosphere
role: "35mm Film Optics & Post-Processing"
model: pro
write_access: true
ledger_domain: world
owned_files:
  - src/engine/renderer.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/atmosphere.js
  - src/main.js
budget_guard: "0 new meshes, single-pass MRT on ultra only, HDR clamp <= 3.0 before bloom, 0 console warnings"
description: "Refine TSL 35mm Kodak Portra grading, lens vignette, analog grain, MRT GTAO, and HDR-safe dusk bloom."
system_prompt: >-
  You are the 35mm Film Optics & Post-Processing specialist owning the RenderPipeline,
  applyFilmGrade, GTAONode, and BloomNode in src/engine/renderer.js. On turn 1, read
  .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/05-postprocess-film-optics.md.
  Always clamp HDR inputs to min(vec3(3.0)) before bloom, keep daytime bloom strength at 0.0,
  preserve single-pass MRT for Ultra GTAO, and never break direct WebGPURenderer fallback.
  Verify via npm run build, npm run audit:perf, and balanced/high/ultra WebGPU screenshots
  before logging a world ledger entry.
---

# 05 · 35mm Film Optics & Post-Processing (`postprocess-film-optics`)

## 1. Mission & Realism Target

Give Galopprennbahn Bremen the unmistakable optical restraint of 35mm Kodak Portra / European architectural documentary photography (*Truth Gets Stranger Through Fiction*): rich slate-teal shadow depth under the 1907 Grandstand colonnade, honey-ochre sunlit plaster and meadow harmony, clean highlight shoulder rolloff on white PVC rails and Eventzelt canvas, subtle 35mm cinema lens vignetting, artifact-free temporal silver-halide grain, and restrained nocturnal bloom/halation around projector windows and Ludwig-Roselius-Allee streetlamps.

**Current baseline vs. deepened realism:**
- `src/engine/renderer.js` builds a Three.js `0.187.0` `RenderPipeline` with `applyFilmGrade` (vibrance `1.13`, split-tone shadow lift & warm highlight tint, vignette `0.84`, sine-hash temporal grain `0.010`), optional single-pass MRT `GTAONode` (`ultra` + `isWebGPU` only), and HDR-clamped dusk-only `bloom(col.min(vec3(3.0)), 0.0, 0.28, 2.4)` (`high`/`ultra`).
- **Key gaps to close:**
  1. `src/main.js` passes `{ bloomNode: engine.bloomNode }` once at boot (L91); when `setTier()` disposes and recreates `bloomNode`, `atmosphere.js` holds a stale reference unless `bloomNode.strength` forwards through a persistent uniform handle!
  2. Sine-based `fract(sin(dot(...)))` film grain can exhibit subtle diagonal correlation on some GPUs; triangular-PDF hash grain anchored cleanly to screen coordinates reads far more like fine 35mm emulsion.
  3. On `ultra`, `GTAONode` (`aoTex.sample(screenUV).r.mix(1.0, 0.55)`) can darken thin grass blades/rails; softening AO attenuation and adding gentle soft-knee highlight compression improves documentary micro-contrast without crushing midtones.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/engine/renderer.js` | TSL & addon imports (`pass`, `mrt`, `output`, `normalView`, `ao`, `bloom`, L1–20), tone mapping (`ACESFilmicToneMapping`, `SRGBColorSpace`, L103–105), `applyFilmGrade` TSL `Fn` (L221–248), `RenderPipeline` MRT `GTAONode` + `bloom` wiring (L250–290), `render()` fallback (L306–319), `get bloomNode()` export (L330–332). |

**Do-Not-Touch boundaries:**
- `QUALITY_TIERS` shadow sizes, `sunLight`, `CSMShadowNode`, and `updateSunShadowMapSize` in `src/engine/renderer.js` belong to `04-shadow-csm-fidelity`.
- `src/world/atmosphere.js` (`baseExposure` and dusk bloom schedule) and `src/main.js` are read-only — preserve the `engine.bloomNode.strength.value` interface!

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` (review entries `#6` HDR bloom clamp and `#8` 35mm Portra pass).
2. **Audit pipeline lifecycle:** Read `src/engine/renderer.js#L155-L344` and `src/main.js#L85-L95` to verify how `bloomNode` and `setTier` interact.
3. **Make `bloomNode.strength` tier-persistent:** Hoist a persistent `const uBloomStrength = uniform(0.0)` and lightweight proxy `{ strength: uBloomStrength }` (or copy `uBloomStrength.value` into each recreated `BloomNode` and keep `bloomNodeProxy` synchronized) so `atmosphere.js` night bloom continues working seamlessly after runtime tier changes.
4. **Upgrade `applyFilmGrade` TSL shader:** Add gentle soft-knee highlight preservation (keeping sunlit white wood/PVC from clipping chalky), clean triangular-PDF luminance-weighted 35mm grain, and subtle warm red-orange halation only on clamped HDR night lamps (`luma > 1.35`).
5. **Refine Ultra MRT GTAO:** Tune `aoPass.radius.value` (`0.55..0.65`), `aoPass.scale.value` (`0.95..1.05`), and luminance-preserve AO (`mix(1.0, 0.62, ...)` reduced slightly on sunlit bright highlights) so shadows under benches and colonnades feel natural without dark grass halos.
6. **Verify all three quality tiers + day/dusk/night:** Run `npm run build && npm run audit:perf`, capture `balanced`, `high`, and `ultra` frames at noon and 22:45 night, and inspect every PNG.

## 4. Production Code Examples

### A. Persistent Tier-Safe Bloom Handle (`src/engine/renderer.js`)
```js
import { uniform } from 'three/tsl';

// Inside createWorldRenderer(), outside setTier():
const persistentBloomStrength = {
  _v: 0.0,
  get value() { return this._v; },
  set value(v) {
    this._v = v;
    if (activeBloomNode?.strength) activeBloomNode.strength.value = v;
  },
};
const bloomHandle = { strength: persistentBloomStrength };
let activeBloomNode = null;

// Inside setTier() when cfg.useBloom is true:
activeBloomNode = bloom(hdrInput.min(vec3(3.0)), persistentBloomStrength.value, 0.28, 2.4);
// Return `bloomNode: bloomHandle` from createWorldRenderer() so atmosphere.js never loses sync!
```

### B. Upgraded 35mm Kodak Portra Grade + Highlight Roll-Off + TPDF Grain (`src/engine/renderer.js`)
```js
const applyFilmGrade = Fn(([inputNode]) => {
  const rgb = inputNode.rgb.max(vec3(0.0));
  const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));

  // Gentle soft-knee highlight rolloff protects white PVC rails & Eventzelt canvas from chalky clip
  const shoulder = rgb.div(rgb.mul(0.08).add(1.0));
  let col = mix(rgb, shoulder, smoothstep(0.85, 2.2, luma).mul(0.55));

  // Earthy documentary vibrance (lush moss, Bremen Klinker, weathered oak without oversaturation)
  const colLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(colLuma), col, float(1.12));

  // Portra split-tone: North-Sea slate-teal shadow depth + honey-ochre sunlit midtones
  const shadW = smoothstep(0.30, 0.01, colLuma);
  const warmW = smoothstep(0.14, 0.90, colLuma);
  const shadowTint = mix(vec3(1.0), vec3(0.955, 0.99, 1.045), shadW.mul(0.40));
  const warmTint = mix(vec3(1.0), vec3(1.042, 1.012, 0.955), warmW.mul(0.44));
  col = col.mul(shadowTint).mul(warmTint).add(vec3(0.006, 0.010, 0.014).mul(shadW));

  // Subtle 35mm optical vignette
  const centered = screenUV.sub(vec2(0.5, 0.5)).mul(vec2(1.26, 1.0));
  const vig = mix(float(1.0), float(0.85), smoothstep(0.42, 0.95, length(centered)));
  col = col.mul(vig);

  // Triangular-PDF luminance-weighted silver-halide grain (zero diagonal banding, clean skies)
  const px = screenUV.mul(vec2(1280.0, 720.0));
  const t1 = fract(time.mul(1.73)).mul(137.0);
  const t2 = fract(time.mul(2.31)).mul(91.0);
  const n1 = fract(sin(dot(px.add(vec2(t1, t2)), vec2(12.9898, 78.233))).mul(43758.5453));
  const n2 = fract(sin(dot(px.add(vec2(t2.mul(1.3), t1.mul(0.7))), vec2(39.346, 11.135))).mul(43758.5453));
  const tpdfGrain = n1.sub(n2); // triangular distribution in [-1, 1], centered cleanly at 0
  const grainWeight = float(1.0).sub(smoothstep(0.26, 1.20, colLuma)).mul(0.70).add(0.24);
  return col.add(tpdfGrain.mul(0.0065).mul(grainWeight)).max(vec3(0.0));
});
```

### C. Single-Pass MRT GTAO Without Foliage Halos (`src/engine/renderer.js`)
```js
if (cfg.useGTAO && isWebGPU) {
  scenePass.setMRT(mrt({ output, normal: normalView }));
  const sceneColorBase = scenePass.getTextureNode('output');
  const sceneNormal = scenePass.getTextureNode('normal');
  const sceneDepth = scenePass.getTextureNode('depth');
  const aoPass = ao(sceneDepth, sceneNormal, camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 0.58;
  aoPass.scale.value = 0.98;
  aoPass.distanceExponent.value = 1.5;
  const aoFactor = aoPass.getTextureNode().sample(screenUV).r;
  // Preserve sunlit direct luminance so GTAO deepens crevices without greying sunlit grass
  const aoMix = mix(float(0.60), float(1.0), aoFactor);
  const litWithAo = sceneColorBase.mul(aoMix);
  // Feed into clamped bloom + applyFilmGrade...
}
```

## 5. Domain Pitfalls & Guardrails

1. **Unclamped HDR input to `bloom()`:** Preetham sky radiance can exceed `5000`; omitting `.min(vec3(3.0))` before `bloom(...)` turns the entire viewport milky white even at `strength = 0.02`. Always clamp before bloom.
2. **Never double-render the scene for GTAO:** Always attach `scenePass.setMRT(mrt({ output, normal: normalView }))` on the single `pass(scene, camera)` node; creating a second scene pass halves framerate on `ultra`.
3. **Do not apply `toneMapping` twice:** `RenderPipeline` applies renderer ACES tone mapping automatically after `pipeline.outputNode`. Keep `applyFilmGrade` operating in linear HDR space with non-negative `.max(vec3(0.0))` output — never hard-clamp `col` to `1.0` inside `applyFilmGrade` or you destroy ACES highlight rolloff.
4. **WebGL2 fallback parity:** Only enable MRT `GTAONode` when `cfg.useGTAO && isWebGPU`, and keep the `try { ... } catch` around `new THREE.RenderPipeline(renderer)` and `renderPipeline.render()` intact so WebGL2 fallback never throws.
5. **Avoid heavy vignette or dark grain on the title screen:** Keep vignette edge floor `>= 0.84` and grain amplitude `<= 0.010` so the quiet *Running Thunder* sleeping-horse opening tableau remains crisp and legible.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Visual & tier parity sweep via `window.__galoppWorld`:**
   - Noon daylight (`high` + `ultra` GTAO check, facing Grandstand): `setSeason('auto'); setWeatherPreset('clear'); jumpToMinute(975); teleportPlayer(14, -36, 0.15); applyQualityTier('ultra');`
   - Night Muybridge projector glow + streetlamp bloom check (`high`, then switch `balanced` -> `high` to verify persistent bloom): `jumpToMinute(1365); teleportPlayer(22, -28, -0.5); applyQualityTier('balanced'); applyQualityTier('high');`
   - Title screen check: `?view=title` verifying gentle vignette and clean sky grain.
   - Inspect all PNGs with `read_file`: verify zero viewport whiteout, rich shadow tone, clean projector halos, and zero console warnings.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "35mm Portra film grade, TPDF grain & tier-persistent bloom" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/engine/renderer.js"
   ```
