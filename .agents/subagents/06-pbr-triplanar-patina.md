---
id: "06"
name: pbr-triplanar-patina
cluster: surfaces-materials-patina
role: "Architectural Triplanar PBR & Patina"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/engine/pbrTextures.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/architecture.js
  - src/world/realSiteElements.js
budget_guard: "0 new meshes, <= 256px procedural sets, <= 8 anisotropy, 0 WebGPU attribute warnings"
description: "Enhance world-space triplanar PBR materials with anti-tiling breakup, maritime patina, and accurate world normals."
system_prompt: >-
  You are the Architectural Triplanar PBR & Patina specialist owning getPbrTextureSet and
  createWorldPbrMaterial in src/engine/pbrTextures.js. On turn 1, read
  .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/06-pbr-triplanar-patina.md.
  Preserve existing ART_WEBP_KINDS caching and createWorldPbrMaterial(kind, colorHex, opts)
  signatures, keep architectural surfaces matte-documentary (roughness >= 0.78 for masonry/wood),
  and leave upgradeCharacterPbrMaterial to sibling subagent 09. Verify via npm run build,
  npm run audit:perf, and close-up Grandstand/Tower/Klinker WebGPU screenshots before logging.
---

# 06 · Architectural Triplanar PBR & Patina (`pbr-triplanar-patina`)

## 1. Mission & Realism Target

Give every built surface at Galopprennbahn Bremen — the 1907 Grandstand timber columns, Commentator Tower painted clapboard & steel stairs, Bremen red Klinker masonry, ATLANTIC Hotel plaster, slate roofs, interlocking courtyard pavers, and weathered PVC running rails — tactile metric-accurate weathering free of UV stretching or repeating wallpaper tiles.

**Current baseline vs. deepened realism:**
- `src/engine/pbrTextures.js` loads 9 pre-baked 512×512 seamless WebP albedo/Sobel-normal/roughness sets (`ART_WEBP_KINDS`: `wood_painted`, `wood_weathered`, `concrete_paver`, `klinker_brick`, `slate_roof`, `paver_blocks`, `soil_turf`, `fabric_woven`, `knit_wool`) and synthesizes cached 256×256 procedural Sobel-normal sets for `metal_weathered`, `pvc_weathered`, etc.
- `createWorldPbrMaterial()` applies triplanar `positionWorld` tiling (`uvX`, `uvY`, `uvZ`), luminance-neutralized `effBoost`, vertical `groundAo` (`-0.3..1.35 m`), and `upLift`.
- **Target upgrades:** Break up long-wall repetition (e.g. 60 m Grandstand & hotel facades) with low-frequency world-space macro-stain modulation; upgrade triplanar `normalNode` to proper UDN/Whiteout world-space orientation (fixing tangent distortion across vertical/angled faces); add authentic North-German damp maritime weathering (subtle north-facing moss/lichen patina and vertical rain-drip streaks under eaves); and expose optional `patinaStrength` / `groundAoHeight` opts cleanly with backwards-compatible defaults.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/engine/pbrTextures.js` | `ART_WEBP_KINDS` & `loadArtWebpSet` (L31–55), `hash2`/`tileNoise`/`fbmTile` (L57–95), `buildNormalCanvasFromHeight` Sobel filter (L109–152), architectural branches in `generateMaps` (`wood_*`, `concrete_paver`, `paver_blocks`, `metal_weathered`, `pvc_weathered`, `soil_turf`, `slate_roof`, L184–395), `getPbrTextureSet` cache (L408–437), `createWorldPbrMaterial` (L446–521). |

**Do-Not-Touch boundaries:**
- `upgradeCharacterPbrMaterial` (L529–620) and character/animal procedural kinds (`fabric_woven`, `knit_wool`, `skin_micro`, `leather_worn`, `horse_coat`) belong to `09-character-garment-pbr`.
- Callers in `src/world/architecture.js`, `src/world/realSiteElements.js`, `src/world/roadsAndPlaces.js`, and `src/world/terrain.js` are read-only — preserve exact exported function names and option defaults!

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` (review entries `#6`, `#7`, and `#8` on WebP PBR sets and Sobel normal sizing).
2. **Audit architectural call sites:** Grep `createWorldPbrMaterial` across `src/world/` to verify all passed `kind` values and `opts` (`tileMeters`, `roughness`, `metalness`, `normalStrength`, `albedoBoost`, `side`, `transparent`, `opacity`).
3. **Add anti-tiling macro patina inside `createWorldPbrMaterial`:** Layer a fast 2-tap procedural TSL value-noise macro field (`0.12 m⁻¹` broad weathering + `0.55 m⁻¹` damp streak breakup) modulating both albedo (`±9%`) and roughness (`±0.08`) so 50 m walls never show a repeating grid.
4. **Add directional Bremen maritime weathering:** Darken lower plinth splash zones (`positionWorld.y` relative to local surface or `smoothstep(-0.2, 1.35, positionWorld.y)`), add faint moss-green hue shift on upward/north-facing crevices (`normalWorld.z < -0.25` or `normalWorld.y > 0.65`), and keep `effBoost` luminance-balanced so bright painted clapboard stays airy.
5. **Refine triplanar normal projection:** Ensure `mat.normalNode` accounts for triplanar axis sign (`sign(normalWorld)`) or blends world-space perturbed normals safely in Three.js `0.187.0` WebGPU TSL without inverting reliefs on `-X`/`-Z` walls.
6. **Verify visual crispness & boot time:** Run `npm run build && npm run audit:perf` (confirm boot time remains fast and `0` warnings), then inspect close-up Grandstand, Tower, Klinker, and Zirkuswagen WebGPU screenshots.

## 4. Production Code Examples

### A. Anti-Tiled Macro Patina & North-German Maritime Weathering (`src/engine/pbrTextures.js`)
```js
import { Fn, positionWorld, normalWorld, dot, floor, fract, sin, mix, smoothstep, clamp, vec2, vec3, float } from 'three/tsl';

const triHash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
const triNoise2 = Fn(([p]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  return mix(
    mix(triHash2(i), triHash2(i.add(vec2(1.0, 0.0))), u.x),
    mix(triHash2(i.add(vec2(0.0, 1.0))), triHash2(i.add(vec2(1.0, 1.0))), u.x),
    u.y
  );
});

// Inside createWorldPbrMaterial() -> mat.colorNode (zero extra texture fetches!)
const macroA = triNoise2(positionWorld.xz.mul(0.14).add(positionWorld.y.mul(0.08)));
const streak = triNoise2(vec2(positionWorld.x.add(positionWorld.z).mul(0.65), positionWorld.y.mul(0.16)));
const macroMod = mix(float(0.91), float(1.08), macroA).sub(smoothstep(0.62, 0.92, streak).mul(patinaStrength * 0.09));

// Subtle north-facing (-Z) & upward damp moss patina typical of Bremen's humid Weser climate
const northDamp = clamp(normalWorld.z.negate().mul(0.65).add(normalWorld.y.max(0.0).mul(0.45)), 0.0, 1.0);
const mossMask = smoothstep(0.55, 0.88, macroA).mul(northDamp).mul(patinaStrength * 0.14);
const weatheredCol = mix(texCol.mul(tintVec).mul(macroMod), vec3(0.19, 0.24, 0.16), mossMask);
```

### B. Safe Metric-Accurate Triplanar Roughness Modulation (`src/engine/pbrTextures.js`)
```js
// Inside createWorldPbrMaterial() -> mat.roughnessNode
mat.roughnessNode = Fn(() => {
  const w = evalTriplanarWeights();
  const rx = texture(texSet.roughnessMap, uvX).r;
  const ry = texture(texSet.roughnessMap, uvY).r;
  const rz = texture(texSet.roughnessMap, uvZ).r;
  const rTex = rx.mul(w.x).add(ry.mul(w.y)).add(rz.mul(w.z));
  const macroRough = triNoise2(positionWorld.xz.mul(0.18).add(positionWorld.y.mul(0.12))).sub(0.5).mul(0.10);
  const baseR = mix(float(roughness * 0.88), float(Math.min(0.99, roughness * 1.08)), rTex);
  return clamp(baseR.add(macroRough), 0.14, 0.99);
})();
```

### C. Sign-Safe Triplanar Axis UV Orientation & Global Weather Patina Hook (`src/engine/pbrTextures.js`)
```js
import { uniform } from 'three/tsl';

// Shared module-level uniforms so every architectural createWorldPbrMaterial responds to Bremen rain/snow
const uWorldPbrWetness = uniform(0.0);
const uWorldPbrSnow = uniform(0.0);

export function setWorldPbrWeather(wetness = 0.0, snowCover = 0.0) {
  uWorldPbrWetness.value = THREE.MathUtils.clamp(wetness, 0, 1);
  uWorldPbrSnow.value = THREE.MathUtils.clamp(snowCover, 0, 1);
}

// Inside createWorldPbrMaterial(): prevent mirrored wood grain / brick courses on opposite (-X / -Z) walls
const signX = normalWorld.x.lessThan(0.0).select(float(-1.0), float(1.0));
const signZ = normalWorld.z.lessThan(0.0).select(float(-1.0), float(1.0));
const uvX = vec2(positionWorld.z.mul(signX), positionWorld.y).mul(invTile);
const uvY = positionWorld.xz.mul(invTile);
const uvZ = vec2(positionWorld.x.mul(signZ), positionWorld.y).mul(invTile);

// Subtle upward-facing ledge dusting in winter & damp wall darkening in North-Sea rain
const rainGate = smoothstep(0.30, 0.90, uWorldPbrWetness).mul(float(1.0).sub(uWorldPbrSnow));
const wetDark = mix(float(1.0), float(0.76), rainGate.mul(0.65));
const snowLedge = smoothstep(0.62, 0.92, normalWorld.y).mul(smoothstep(0.12, 0.78, uWorldPbrSnow));
const finalCol = mix(weatheredCol.mul(groundAo).mul(upLift).mul(wetDark), vec3(0.76, 0.81, 0.87), snowLedge.mul(0.82));
```

## 5. Domain Pitfalls & Guardrails

1. **Texture-sample explosion:** Each `createWorldPbrMaterial` already evaluates 3 triplanar projections × 3 maps (9 texture taps). Never double triplanar maps to 18 taps per fragment — break up tiling with cheap 2-tap procedural TSL value noise (`triNoise2`) instead.
2. **Darkening bright architectural clapboard or plaster:** Photographic WebP albedo sets average ~0.76–0.82 luminance. Preserve `albedoBoost` (`1.16` default; `1.24` for `soil_turf`/`klinker_brick`/`slate_roof`) and keep `macroMod` centered around `1.0` so the 1907 Grandstand and Commentator Tower never go muddy.
3. **Never bump procedural `generateMaps` fallback above `256`:** Ledger `#7` proved 512 px CPU canvas synthesis stalls boot from `1.6 s` to `8.6 s`. Keep procedural textures at `256` and reserve `512` strictly for pre-baked WebPs in `assets/textures/art/`.
4. **UV-less `BufferGeometry` warning on `normalMap()`:** Even with world-space triplanar UVs, Three.js WebGPU `normalMap()` requires tangent frame derivatives. Verify every procedural caller either emits `uv` attributes or runs `ensureMeshUvs` (`audit:perf` enforces `0` warnings).
5. **High-gloss architectural creep:** Painted wood, Bremen Klinker, concrete pavers, and weathered PVC must remain matte (`roughness >= 0.82`, `envMapIntensity <= 0.22`) outside explicit metal/glass surfaces.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm boot time stays fast (`< 2500 ms`), `0` errors, `0` warnings.
2. **Close-up architectural material inspection via `window.__galoppWorld`:**
   - 1907 Grandstand timber + Klinker columns: `setSeason('auto'); setWeatherPreset('clear'); jumpToMinute(975); teleportPlayer(18, -14, 3.0);`
   - Commentator Tower clapboard + concrete plinth + rear stairs: `teleportPlayer(-6, -12, -2.5);`
   - Sattelplatz pavers & white twin-tube PVC track rail close-up: `teleportPlayer(36, 18, 0.2);`
   - Inspect PNGs with `read_file`: verify crisp metric grain, zero brick/plank tiling grids, grounded base AO, and matte lighting response.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "Triplanar architectural anti-tiling & maritime patina" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/engine/pbrTextures.js"
   ```
