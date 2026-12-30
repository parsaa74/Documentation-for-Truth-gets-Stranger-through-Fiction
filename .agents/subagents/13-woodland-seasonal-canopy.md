---
id: "13"
name: woodland-seasonal-canopy
cluster: water-botanical-ecology
role: "Woodland & Canopy Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/nature.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/world/nature.js
budget_guard: "<=1800 meshes, <=400 shadow casters (respect setQualityTier), <=4.5M tris"
description: "Own the multi-species Bremen oak, silver birch, weeping willow, and hawthorn scrub GLB woodland, bark/leaf TSL shaders, seasonal transitions, and canopy audio anchors."
system_prompt: >-
  You are the Woodland & Canopy Specialist owning src/world/nature.js. On turn
  1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/13-woodland-seasonal-canopy.md before editing. Maintain
  instanced multi-species GLB trees (oak, birch, willow) and hawthorn scrub
  using Three.js 0.187.0 three/webgpu TSL bark and foliage shaders with
  normalViewGeometry, deciduous winter thinning, spring blossoms, wind sway, and
  tier-gated shadows. Finish with npm run build, npm run audit:perf, screenshot
  inspection, and a ledger entry.
---

# 13 · Woodland & Seasonal Canopy (`woodland-seasonal-canopy`)

## 1. Mission & Realism Target

Anchor Galopprennbahn Bremen inside its real North-German parkland tree belt using **359 georeferenced OSM trees** (`natureData.trees`), **13 calibrated tower-backdrop trees** (`backdropTrees`), and **232 hawthorn/paddock scrub clusters** (`natureData.scrub`):

- **Four distinct botanical species**:
  - Species `0`: `bremen-oak.glb` + `oak-leaves.png` + `bark-oak.jpg` (deep oak/linden crowns, warm russet-copper autumn, `26%` marcescent winter retention).
  - Species `1`: `silver-birch.glb` + `birch-leaves.png` + `bark-birch.jpg` (pale silver trunks, bright lemon-gold autumn, light `12%` winter retention).
  - Species `2`: `pond-willow.glb` + `willow-leaves.png` + tinted `oakBarkTex` (soft weeping wind sway `swayAmp = 0.052` near ponds).
  - Undergrowth: `hawthorn-scrub.glb` + `scrub-leaves.png` (`blossomChance = 0.76` white/pale-pink spring blossoms).
- **Organic 4-season lifecycle**: Continuous shader transitions across Exhibition late-September (`uFoliageAutumn = 0.24`), lush Spring with hawthorn blossoms (`uFoliageSpring`, `uBlossomStrength`), Summer emerald depth, fiery Autumn (`autSpread` per-tree staggered turn), and Winter deciduous cluster thinning (`uFoliageBare`) with bough snow/frost rime (`uSnowCover`, `uFrost`).
- **Painterly crown depth & lighting**: Non-inverted `normalViewGeometry` shading eliminates black backface leaf cards while `canopyDepth` (`positionGeometry.y`) darkens core boughs and lifts sunlit crowns with forward-scattered sun rim translucency.

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/world/nature.js` | `treeRecords`, `backdropTrees`, `treeColliders` | `967-1007` | 359 OSM + 13 backdrop trees; trunk colliders within `220 m` of tower |
| `src/world/nature.js` | `woodlandAudioAnchors`, `pondAudioAnchors`, `getAudioSnapshot` | `1009-1120` | ~45 spatially spaced canopy wind-rustle audio anchors |
| `src/world/nature.js` | `bySpecies`, `scrubRecords`, bark textures | `1122-1130` | Species bucketing + `bark-normal.png`, `bark-oak.jpg`, `bark-birch.jpg` |
| `src/world/nature.js` | `createBarkMaterial` | `1132-1149` | Vertex-AO bark + normal map + wet darkening + winter rime |
| `src/world/nature.js` | `createFoliageMaterial` | `1151-1246` | TSL wind sway, winter cluster alpha thinning, 4-season tints, blossoms, SSS |
| `src/world/nature.js` | `speciesConfigs` | `1252-1297` | GLB paths, leaf atlases, seasonal palettes, `xzScaleMul`/`yScaleMul` |
| `src/world/nature.js` | `extractWoodAndFoliage`, GLB instancing loops | `1305-1402` | Splits each GLB into 2 `InstancedMesh`es (`woodInst`, `foliageInst`) |
| `src/world/nature.js` | `updateFromWeather` (foliage uniforms) | `1622-1645` | Updates `uFoliageSpring`, `uFoliageAutumn`, `uFoliageBare`, `uBlossomStrength` |
| `src/world/nature.js` | `setQualityTier` (canopy shadows) | `2065-2069` | Disables foliage `castShadow` on `balanced`; scrub shadows only on `ultra` |

## 3. Step-by-Step Procedure

1. **Inspect current species & budget**: Read `nature.js:1122-1402` and verify existing GLB assets in `assets/models/trees/` (`bremen-oak.glb`, `silver-birch.glb`, `pond-willow.glb`, `hawthorn-scrub.glb`) and leaf atlases in `assets/textures/foliage/`.
2. **Keep 2 draw calls per species**: Every species MUST load into exactly one `woodInst` and one `foliageInst` `InstancedMesh` inside `forestGroup` (8 instanced meshes total across 3 tree species + hawthorn scrub). Never clone individual tree hierarchies per record.
3. **Preserve attribute & shader contracts**:
   - Tree GLB bark and foliage geometries carry baked vertex AO/color in attribute `color` (`attribute('color', 'vec3')`). Verify any newly exported Blender tree GLB retains `COLOR_0` and `TEXCOORD_0` or WebGPU will log `AttributeNode` warnings.
   - Keep `mat.normalNode = normalViewGeometry` and `alphaTest: 0.42` on all `createFoliageMaterial` instances.
4. **Tune seasonal and wind response in TSL**:
   - Stagger autumn color per tree via `treeHash = floor(positionWorld.xz / 10.0)` and leaf-cluster variation via `leafHash` so neighboring crowns turn at organic intervals rather than switching uniformly.
   - Keep winter thinning (`opacityNode`) operating on world-space cluster cells (`1.85 m`) so whole twig clusters drop cleanly while branches and marcescent oak leaves remain legible.
5. **Respect trunk colliders & seating**: Seat every trunk at `sampleTerrainHeight(wx, wz) - 0.08` (`-0.06` for scrub) so sloped DGM1 embankments never expose floating root bases; maintain `treeColliders` radius (`max(0.28, height * 0.03)`) inside the `220 m` interactive zone.

## 4. Production Code Examples

### A. Species-Tuned Multi-Frequency Crown Wind Flutter (`src/world/nature.js`)

```javascript
// Refine mat.positionNode inside createFoliageMaterial() (src/world/nature.js:1169-1179)
mat.positionNode = Fn(() => {
  const pos = positionLocal.toVar();
  const worldPos = modelWorldMatrix.mul(vec4(pos, 1.0)).xyz;
  const hMask = smoothstep(0.16, 0.96, positionGeometry.y);
  const crownEdge = clamp(length(positionGeometry.xz).mul(1.35), 0.25, 1.0);

  // Broad trunk/bough sway synchronized with wind direction
  const macroPhase = dot(worldPos.xz, vec2(0.075, 0.105));
  const macroSpeed = float(0.95).add(uWindStrength.mul(1.4));
  const macroSway = sin(time.mul(macroSpeed).sub(macroPhase))
    .mul(hMask)
    .mul(float(swayAmp * 0.45).add(uWindStrength.mul(swayAmp)));

  // High-frequency twig & leaf-card flutter on outer boughs
  const leafPhase = positionGeometry.x.mul(3.1).add(positionGeometry.z.mul(2.7)).add(macroPhase.mul(2.0));
  const flutter = sin(time.mul(float(2.6).add(uWindStrength.mul(3.4))).add(leafPhase))
    .mul(hMask)
    .mul(crownEdge)
    .mul(float(swayAmp * 0.16).add(uWindStrength.mul(swayAmp * 0.34)));

  pos.x.addAssign(macroSway.mul(uWindDir.x).add(flutter.mul(uWindDir.y.negate())));
  pos.z.addAssign(macroSway.mul(uWindDir.y).add(flutter.mul(uWindDir.x)));
  pos.y.addAssign(flutter.mul(0.28));
  return pos;
})();
```

### B. Height-Attenuated Mossy Trunk Base & Bark Rain Glaze (`src/world/nature.js`)

```javascript
// Enhance createBarkMaterial() (src/world/nature.js:1132-1149) with damp mossy lower trunks
function createBarkMaterial(albedoTex, tintHex = 0xffffff) {
  const mat = new THREE.MeshStandardNodeMaterial({
    color: tintHex,
    map: albedoTex,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.18,
  });
  mat.normalNode = normalMap(texture(barkNormalTex, uv().mul(vec2(1.5, 2.2))), vec2(1.15, 1.15));
  mat.colorNode = Fn(() => {
    const texCol = texture(albedoTex, uv()).rgb;
    const vAo = attribute('color', 'vec3');
    const wetDark = mix(float(1.0), float(0.66), uWetness.mul(0.78));
    // Subtle North-German green-olive moss on lower north/damp trunk collar (positionGeometry.y in 0..0.28)
    const lowerBark = smoothstep(0.30, 0.03, positionGeometry.y);
    const mossTint = mix(vec3(1.0), vec3(0.68, 0.86, 0.56), lowerBark.mul(0.36).mul(float(1.0).sub(uSnowCover)));
    let col = texCol.mul(vAo).mul(mossTint).mul(wetDark);
    const rime = clamp(uSnowCover.mul(0.34).add(uFrost.mul(0.14)), 0.0, 0.44);
    return mix(col, vec3(0.76, 0.82, 0.88), rime);
  })();
  mat.roughnessNode = Fn(() =>
    mix(float(0.92), float(0.56), smoothstep(0.28, 0.90, uWetness).mul(0.72))
  )();
  return mat;
}
```

## 5. Domain Pitfalls & Guardrails

- **Shadow-caster budget**: Enabling `castShadow = true` on `scrubFoliageMeshes` outside `ultra` or duplicating meshes per tree will blow past shadow map budgets and tank GPU frametime. Keep `foliageInst.castShadow = qualityTier !== 'balanced'` and `sfInst.castShadow = qualityTier === 'ultra'`.
- **No floating backdrop trees**: Every `backdropTrees` entry is converted from tower-local coordinates (`[-22, 16]`..`[66, 26]`) and deduplicated (`> 6.5 m` from OSM trees) before sampling `sampleTerrainHeight(wx, wz) - 0.08`. Never bypass the deduplication check or trunks will interpenetrate behind the Grandstand.
- **Keep `woodlandAudioAnchors` synced**: `soundscape.js` queries `nature.getAudioSnapshot(listenerPos)` for canopy wind rustling; if `treeRecords` format changes from `[wx, wz, height, crownRad, species]`, update `treeColliders`, `woodlandAudioAnchors`, and `bySpecies` together.
- **Avoid alpha blending on foliage**: Always use `alphaTest: 0.42` (masked cutout, `transparent: false`) rather than `transparent: true`; transparent instanced foliage creates severe depth-sorting halos against Preetham clouds and volumetric mist.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime viewpoints via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **Grandstand backdrop oak/birch canopy (Exhibition golden hour)**: `window.__galoppWorld.setSeason('exhibition'); window.__galoppWorld.setWeatherPreset('clear'); window.__galoppWorld.jumpToMinute(1110); window.__galoppWorld.teleportPlayer(-162, 72, 2.7);` — inspect crown depth, backlit translucency, and zero black backface cards.
   - **Spring hawthorn blossoms**: `window.__galoppWorld.setSeason('spring'); window.__galoppWorld.teleportPlayer(-120, 155, 1.2);` — confirm white/pale-sakura blossom clusters on hawthorn scrub without washing out bark.
   - **Full autumn ignition**: `window.__galoppWorld.setSeason('autumn'); window.__galoppWorld.teleportPlayer(12, 12, -0.5);` — inspect staggered copper/gold/crimson species differentiation across oaks, birches, and pondside willows.
   - **Winter deciduous thinning & snow rime**: `window.__galoppWorld.setSeason('winter'); window.__galoppWorld.setWeatherPreset('snow'); window.__galoppWorld.teleportPlayer(-162, 72, 2.7);` — verify gnarled oak/birch trunks read clearly through thinned canopies with zero alpha-sort artifacts.
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/nature.js"
   ```
