---
id: "09"
name: character-garment-pbr
cluster: surfaces-materials-patina
role: "Character, Skin & Garment PBR"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/engine/pbrTextures.js
  - src/world/gltfAssets.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/character.js
  - src/world/npcs.js
budget_guard: "0 new meshes, 0 new shadow casters, <= 256px procedural maps, 0 WebGPU attribute warnings"
description: "Refine human skin, woven garments, knit wool, worn leather, hair cards, and eye cornea PBR for characters and NPCs."
system_prompt: >-
  You are the Character, Skin & Garment PBR specialist owning upgradeCharacterPbrMaterial
  and organic texture generators in src/engine/pbrTextures.js plus polishCharacterMaterials
  and prepareStaticAsset in src/world/gltfAssets.js. On turn 1, read
  .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/09-character-garment-pbr.md.
  Always preserve whiteout normal blending (never rely on bumpMap alongside normalMap),
  keep human skin/wool matte-documentary, preserve SkinnedMesh bounding-sphere padding
  (>= 2.2 m), and maintain backwards compatibility with character.js. Verify via npm run build,
  npm run audit:perf, and close-up visitor/NPC portraits before logging.
---

# 09 · Character, Skin & Garment PBR (`character-garment-pbr`)

## 1. Mission & Realism Target

Give every human and animal in Galopprennbahn Bremen — the playable MakeHuman/MPFB2 visitor (`visitor.glb`), the 5 named Bremen locals (`npc_maren`, `npc_hannes`, `npc_lina`, `npc_tarek`, `npc_svenja`), ambient joggers/cyclists, the German Shepherd, and the sleeping black thoroughbred — natural, zero-plastic photographic material depth: velvety matte skin with soft warm dermal shading, crisp woven twill & chunky ribbed Werder knit wool with grazing fiber sheen, creased footwear leather, clean alpha-tested hair cards without dark halos, and bright wet corneal eyes.

**Current baseline vs. deepened realism:**
- `src/engine/pbrTextures.js` exports `upgradeCharacterPbrMaterial(srcMat, kind, opts)` using TSL whiteout normal blending (solving Three.js WebGPU ignoring `bumpMap` when `normalMap` exists), `fabric_woven` & `knit_wool` 512×512 WebP sets, and 256×256 procedural `skin_micro`, `leather_worn`, and `horse_coat`.
- `src/world/gltfAssets.js` runs `polishCharacterMaterials(root)` on every character GLB (including `SkeletonUtils.clone` NPCs), routing material names into hair, eyebrow/eyelash, eye, skin (`body`/`skin`), shoe/boot (`leather_worn`), knit (`scarf`/`beanie`/`knit`/`sweater`/`wool`), and default woven twill (`fabric_woven`), while padding `SkinnedMesh` `boundingSphere.radius >= 2.2`.
- **Target upgrades:**
  1. Add optional grazing cloth micro-fiber Fresnel fuzz (`fuzzStrength`) and soft skin terminator warmth (`skinWarmth`, simulating subtle dermal scattering without waxy specular) inside `upgradeCharacterPbrMaterial`.
  2. Expand `polishCharacterMaterials` classification to distinguish dark denim/canvas, rain-repellent parka/windbreaker shells, matte hair (anisotropic-inspired longitudinal highlight breakup), eyeglasses/metal zippers, and realistic moist eye cornea (`clearcoat: 1.0`, `roughness: 0.06`, restrained `envMapIntensity: 0.42`).
  3. Preserve `mat.userData._baseRoughness` and accept an optional `wetnessUniform` option so NPC garments darken and tighten roughness coherently in rain without modifying `character.js` call signatures.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/engine/pbrTextures.js` | Organic/garment kinds (`fabric_woven`, `knit_wool` in `ART_WEBP_KINDS`, L39–40; `skin_micro`, `leather_worn`, `horse_coat` in `generateMaps`, L319–357), `upgradeCharacterPbrMaterial` (L529–620). |
| `src/world/gltfAssets.js` | `polishCharacterMaterials` (L24–120), `prepareStaticAsset` (L123–171), `loadCachedGltf` & `cloneSkinnedGltf` (L177–215). |

**Do-Not-Touch boundaries:**
- `createWorldPbrMaterial` and architectural kinds (`wood_*`, `concrete_paver`, `klinker_brick`, `slate_roof`, `paver_blocks`) in `src/engine/pbrTextures.js` belong to `06-pbr-triplanar-patina`.
- `src/world/character.js` and `src/world/npcs.js` are read-only references — `character.js` calls `upgradeCharacterPbrMaterial` for `skin_micro`, `leather_worn`, `knit_wool` (beanie & scarf with custom `positionNode`), so **never** break option defaults or attach a conflicting `positionNode` inside `upgradeCharacterPbrMaterial`!

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` (review entries `#6`, `#7`, and `#8` on whiteout normal blending and matte character roughness).
2. **Audit caller contracts:** Read `src/engine/pbrTextures.js#L529-L620`, `src/world/gltfAssets.js#L24-L171`, and `src/world/character.js#L450-L545`.
3. **Enhance `upgradeCharacterPbrMaterial`:** Add optional `fuzzStrength = 0.0`, `skinWarmth = 0.0`, and `albedoLift = 1.0` options using view-space Fresnel (`abs(dot(normalize(normalWorld), normalize(cameraPosition.sub(positionWorld))))`) for velvety cloth micro-fuzz and soft warm skin wrap while keeping `roughness` matte (`0.78..0.96`).
4. **Refine `polishCharacterMaterials` in `gltfAssets.js`:** Separate denim/trousers (`fabric_woven`, higher `detailScale: 13.0`, subtle indigo-friendly `albedoBoost: 1.36`), coats/jackets (`fuzzStrength: 0.14`, `sheen: 0.20`), parkas/rainwear (`roughness: 0.78`), skin (`skinWarmth: 0.16`, `roughness: 0.80`), eyes (`MeshPhysicalNodeMaterial` clearcoat glint), and hair cards (`alphaTest: 0.36`, `DoubleSide`, `bobhair` guard intact).
5. **Polish `prepareStaticAsset`:** Ensure untextured static GLBs (park benches, bikes, props) receive matched `wood_weathered`/`metal_weathered`/`concrete_paver` sets with `ensureMeshUvs` called first and car-paint/glass `envMapIntensity` capped (`<= 0.50`).
6. **Verify portraits & animations:** Run `npm run build && npm run audit:perf`, capture close-up 3rd-person shots of the visitor (beanie, Werder scarf, face, boots) and named NPCs (`npc_maren` near tower, `npc_hannes` near Grandstand), and inspect PNGs.

## 4. Production Code Examples

### A. Backwards-Compatible Cloth Fuzz & Warm Skin Grazing Shading (`src/engine/pbrTextures.js`)
```js
import { Fn, uv, positionWorld, normalWorld, cameraPosition, texture, normalMap, normalize, abs, dot, pow, clamp, mix, vec2, vec3, float } from 'three/tsl';

// Inside upgradeCharacterPbrMaterial(srcMat, kind, opts = {})
const {
  detailScale = 8.0,
  albedoMix = 0.52,
  albedoBoost = 1.24,
  albedoLift = 1.0,
  normalStrength = 0.95,
  baseNormalScale = 1.0,
  roughness = 0.90,
  metalness = 0.0,
  envMapIntensity = 0.16,
  sheen = 0.0,
  sheenRoughness = 0.92,
  sheenColor = 0x808884,
  fuzzStrength = 0.0,
  skinWarmth = 0.0,
  maxAniso = 8,
} = opts;

mat.colorNode = Fn(() => {
  const baseRgb = srcMat.map ? texture(srcMat.map, uv()).rgb.mul(colTint) : colTint;
  const detRgb = texture(texSet.map, detUv).rgb;
  const mod = mix(vec3(1.0), detRgb.mul(albedoBoost), albedoMix);
  let col = baseRgb.mul(albedoLift).mul(mod);

  if (fuzzStrength > 0 || skinWarmth > 0) {
    const vDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = abs(dot(normalize(normalWorld), vDir));
    const grazing = pow(clamp(float(1.0).sub(nDotV), 0.0, 1.0), 3.2);
    if (fuzzStrength > 0) {
      // Soft textile micro-fiber rim scatter on coats, knit wool & denim
      col = col.add(mix(col, vec3(0.62, 0.66, 0.68), 0.55).mul(grazing).mul(fuzzStrength));
    }
    if (skinWarmth > 0) {
      // Subtle warm dermal hemoglobin wrap at grazing angles (zero glossy plastic highlight!)
      const dermalRim = vec3(0.28, 0.10, 0.06).mul(grazing).mul(skinWarmth);
      col = col.add(dermalRim.mul(col.max(vec3(0.08))));
    }
  }
  return col;
})();
```

### B. Material-Specific Garment & Eye Dispatch in `polishCharacterMaterials` (`src/world/gltfAssets.js`)
```js
if (n.includes('high-poly') || n.includes('eye')) {
  m.transparent = true;
  m.alphaTest = 0.05;
  m.roughness = 0.07;
  m.metalness = 0.02;
  m.envMapIntensity = 0.44;
  m.needsUpdate = true;
  return m;
}
if (n.includes('body') || n.includes('skin')) {
  return upgradeCharacterPbrMaterial(m, 'skin_micro', {
    detailScale: 11.0,
    albedoMix: 0.24,
    albedoBoost: 1.09,
    normalStrength: 0.30,
    baseNormalScale: 0.40,
    roughness: 0.80,
    skinWarmth: 0.16,
    envMapIntensity: 0.14,
  });
}
if (n.includes('jean') || n.includes('denim') || n.includes('trouser') || n.includes('pant')) {
  return upgradeCharacterPbrMaterial(m, 'fabric_woven', {
    detailScale: 13.5,
    albedoMix: 0.68,
    albedoBoost: 1.34,
    albedoLift: 1.12,
    normalStrength: 1.24,
    roughness: 0.94,
    sheen: 0.16,
    fuzzStrength: 0.06,
    envMapIntensity: 0.15,
  });
}
if (n.includes('scarf') || n.includes('beanie') || n.includes('knit') || n.includes('sweater') || n.includes('wool')) {
  return upgradeCharacterPbrMaterial(m, 'knit_wool', {
    detailScale: 6.5,
    albedoMix: 0.64,
    albedoBoost: 1.28,
    normalStrength: 1.32,
    roughness: 0.95,
    sheen: 0.22,
    fuzzStrength: 0.09,
    envMapIntensity: 0.14,
  });
}
```

## 5. Domain Pitfalls & Guardrails

1. **Silently dropped `bumpMap` on GLBs:** Three.js WebGPU `MaterialNode` ignores `bumpMap` whenever `normalMap` is attached. Always route character/garment micro-detail through `upgradeCharacterPbrMaterial`'s TSL whiteout `normalNode`.
2. **Dark/crushed trousers & coats:** MakeHuman dark denim and wool textures often sit near `0.03` linear RGB; multiplying by an unnormalized detail map turns garments pitch black. Always preserve `albedoBoost >= 1.24` (centering detail modulation around `1.0`) and modest `albedoLift` for dark weaves.
3. **Never touch `bobhair` alphaTest override:** `polishCharacterMaterials` intentionally skips `alphaTest = 0.36` on `bobhair` (`if (!n.includes('bobhair'))`) because that asset uses soft alpha blending; forcing `alphaTest` clips away the bob silhouette.
4. **Preserve `SkinnedMesh` bounding sphere padding (`>= 2.2 m`):** Removing `boundingSphere.radius = Math.max(..., 2.2)` causes animated NPCs to vanish when their bind-pose root leaves the frustum while limbs are visible.
5. **Never attach `positionNode` inside `upgradeCharacterPbrMaterial`:** `src/world/character.js` attaches a custom wind/stride flutter `positionNode` onto the returned `scarfMat` (`L546`); keep `upgradeCharacterPbrMaterial` free of vertex displacement.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
   Verify `0` WebGPU UV/attribute warnings and `0` console errors across full NPC hydration.
2. **Close-up character & NPC visual checks via `window.__galoppWorld`:**
   - Playable visitor close-up (beanie, Werder knit scarf, olive twill jacket, worn boots, skin): `setSeason('auto'); setWeatherPreset('clear'); jumpToMinute(975); setCameraMode('third'); teleportPlayer(14, -36, 0.2); triggerGesture('LookAround');`
   - Named Bremen locals dialogue distance (check skin, hair cards, denim, wool coat, glasses/eyes): inspect `getTelemetry()` and teleport `~2.5 m` in front of `npc_maren` (Commentator Tower apron) and `npc_hannes` (Grandstand terrace).
   - Rain darkening check on NPCs: `setWeatherPreset('rain_shower');` verifying garments darken naturally without turning shiny/plastic.
   - Inspect all PNGs via `read_file`.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "Character skin warmth, garment micro-fuzz & GLTF material polish" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/engine/pbrTextures.js,src/world/gltfAssets.js"
   ```
