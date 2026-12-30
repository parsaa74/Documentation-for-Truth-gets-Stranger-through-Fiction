---
id: "14"
name: wetland-reeds-microflora
cluster: water-botanical-ecology
role: "Wetland Reeds & Microflora Specialist"
model: flash
write_access: true
ledger_domain: world
owned_files:
  - src/world/nature.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/world/terrain.js
  - src/world/nature.js
budget_guard: "<=1800 meshes, 0 new shadow casters, <=4.5M tris, 0 console warnings"
description: "Author golden Phragmites pond reedbeds, rail-post weed tufts, eastern sedge, and seasonal botanical microflora using lightweight instanced TSL geometry in nature.js."
system_prompt: >-
  You are the Wetland Reeds & Microflora Specialist owning src/world/nature.js.
  On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/14-wetland-reeds-microflora.md before editing. Craft
  documentary Bremen Phragmites Schilf reedbanks, unmowed rail-post weed tufts,
  and seasonal meadow microflora via single InstancedMeshes with Three.js
  0.187.0 TSL sway/season shaders, castShadow = false, and strict exclusion from
  roads, golf greens, and open pond centers. Finish with npm run build, npm run
  audit:perf, screenshot inspection, and a ledger entry.
---

# 14 · Wetland Reeds & Microflora (`wetland-reeds-microflora`)

## 1. Mission & Realism Target

Give Galopprennbahn Bremen's pond shorelines, unmowed fence margins, and rewilded eastern infield authentic documentary botanical edges grounded in the Dec 19 field footage (`pond_reeds.jpg`, `track_rails.jpg`):

- **Golden-ochre Phragmites reedbeds (`Schilf`)**: Tall (`1.45–2.35 m`) shoreline reed curtains spaced ~`0.95 m` along all 12 OSM pond polygons (`natureData.water`), shifting naturally from damp summer olive-green to luminous golden-tan winter straw plumes with wind-bend flexibility and snow caps.
- **Unmowed rail-post tufts**: Taller (`0.22–0.42 m`) wild grass and weed collars hugging the base of the 1.8 km curved white PVC running-rail posts (`terrainSystem.railPostWorldPositions`), capturing the real mower-clearance strip along the track.
- **Rewilded eastern sedge & meadow microflora**: Taller sedge pockets (`wildScale = 1.85`) inside the eastern infield (`tx > 240`) and optional instanced microflora accents (clover/daisy heads in spring, dry seed plumes in autumn) with zero draw-call bloat.

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/world/nature.js` | `createLightweightGrassGeometry` | `56-133` | Procedural multi-blade arched cluster builder (`uv`, `normal`, `aBladeSeed`) |
| `src/world/nature.js` | `reedClumpGeo`, `railTuftGeo` | `542-543` | 9-blade tall Phragmites (`27 tris/clump`) & 5-blade rail tufts (`15 tris/clump`) |
| `src/world/nature.js` | `lawnGrass` (eastern rewilded sedge branch) | `785-818` | Infield wild sedge (`tx > 240 ? 1.85 : 1.20`), golf & horse exclusions |
| `src/world/nature.js` | `pondReedPositions`, `railTuftPositions` | `819-884` | Perimeter sampling of all 12 OSM ponds & rail-post jittered anchors |
| `src/world/nature.js` | `reedMat` | `886-913` | Dedicated TSL wind-sway + seasonal olive-to-golden-straw + snow shader |
| `src/world/nature.js` | `reedMesh`, `railTuftMesh` | `915-947` | Single `InstancedMesh` per flora class (`castShadow = false`, `receiveShadow = false`) |
| `src/world/nature.js` | `setQualityTier` | `2060-2061` | Scales `reedMesh.count` & `railTuftMesh.count` across `balanced`/`high`/`ultra` |
| `src/world/terrain.js` | `railPostWorldPositions` (read-only input) | `706, 987` | Exact world-space `[wx, wz]` anchors of every racecourse rail post |

## 3. Step-by-Step Procedure

1. **Inspect existing Tier 3C flora**: Read `nature.js:540-546` and `819-948` to check exact instance counts, blade heights, and seasonal uniforms (`uSpringMix`, `uAutumnMix`, `uWinterMix`, `uWetness`, `uSnowCover`, `uWindDir`, `uWindStrength`).
2. **Ground every clump cleanly**:
   - Seat pond reeds slightly recessed (`sampleTerrainHeight(wx, wz) - 0.06`) so steeply carved pond banks (`pondCarveDepth`) never reveal floating reed roots.
   - Seat rail tufts at `sampleTerrainHeight(wx, wz) - 0.02` and check `isOnHardInfrastructure(wx, wz)` + `sampleHardMaskCpu(wx, wz) <= 0.48` before adding any new microflora placement.
3. **Preserve 1-draw-call instancing**: Any new wetland cattail/plume or meadow wildflower layer MUST use a single `InstancedMesh` (never per-clump `THREE.Mesh` objects), set `castShadow = false`, emit explicit `uv` + `normal` attributes, and register its count scaling inside `setQualityTier(tier)`.
4. **Match lighting & anti-backface shading**: Attach `mat.normalNode = normalViewGeometry` and `envMapIntensity: 0.18` on `reedMat` and any new botanical microflora `MeshStandardNodeMaterial` so thin blades never exhibit dark flipped backfaces or chalky specular glare.
5. **Respect documentary restraint**: Avoid neon tropical greens or saturated artificial flowers; North-German Bremen wetlands read as muted olive, warm ochre straw, pale daisy cream, and damp umber stems.

## 4. Production Code Examples

### A. Backlit Golden Phragmites Reed Shader with Feathery Plume Tip & Anti-Backface Normals (`src/world/nature.js`)

```javascript
// Refine reedMat in src/world/nature.js:886-913
const reedMat = new THREE.MeshStandardNodeMaterial({
  roughness: 0.91,
  metalness: 0.0,
  envMapIntensity: 0.18,
  side: THREE.DoubleSide,
});
reedMat.normalNode = normalViewGeometry;

reedMat.positionNode = Fn(() => {
  const pos = positionLocal.toVar();
  const h = clamp(uv().y, 0.0, 1.0);
  const bend = pow(h, 1.8);
  const instW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  const phase = dot(instW.xz, uWindDir.mul(0.24));
  const wave = sin(time.mul(float(1.5).add(uWindStrength.mul(2.1))).sub(phase))
    .mul(0.65)
    .add(sin(time.mul(2.9).add(instW.x.mul(0.55))).mul(0.35));
  const sway = wave.mul(float(0.08).add(uWindStrength.mul(0.24))).mul(bend);
  pos.x.addAssign(uWindDir.x.mul(sway));
  pos.z.addAssign(uWindDir.y.mul(sway));
  // Gentle winter snow droop on heavy wet reeds
  pos.y.subAssign(positionGeometry.y.mul(uSnowCover.mul(0.14).mul(bend)));
  return pos;
})();

reedMat.colorNode = Fn(() => {
  const h = clamp(uv().y, 0.0, 1.0);
  const seed = attribute('aBladeSeed', 'float');
  const plumeTip = smoothstep(0.76, 0.98, h);

  const dryStraw = mix(vec3(0.34, 0.28, 0.15), vec3(0.68, 0.56, 0.34), h.mul(0.82).add(seed.mul(0.18)));
  const summerReed = mix(vec3(0.19, 0.29, 0.12), vec3(0.45, 0.48, 0.23), h);
  const drySeason = clamp(uAutumnMix.add(uWinterMix).mul(0.95).add(0.35), 0.0, 1.0);

  let col = mix(summerReed, dryStraw, drySeason);
  // Silvery-tan feathery Phragmites seedhead plume at top 20% of stalk
  col = mix(col, vec3(0.74, 0.67, 0.52), plumeTip.mul(0.42).mul(drySeason));
  col = col.mul(mix(float(1.0), float(0.66), uWetness.mul(0.75)));
  col = mix(col, vec3(0.76, 0.81, 0.88), uSnowCover.mul(h).mul(0.72));

  // Warm backlit rim glow through golden winter reeds
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const backSun = pow(max(dot(viewDir.negate(), normalize(uSunDir)), 0.0), 3.0);
  const rim = vec3(0.54, 0.42, 0.18).mul(backSun).mul(uDaylight).mul(pow(h, 1.6)).mul(0.28);
  return col.add(rim);
})();
```

### B. Low-Poly Seasonal Wildflower & Meadow Sedge Accent InstancedMesh (`src/world/nature.js`)

```javascript
// Single-draw-call spring/summer meadow wildflower & clover heads (0 shadow casters)
const floraPositions = [];
for (let i = 0; i < 650; i++) {
  const ang = seededRandom(i, 711) * Math.PI * 2;
  const rad = 14 + Math.sqrt(seededRandom(i, 712)) * 135;
  const wx = TOWER_POSITION.x + Math.cos(ang) * rad;
  const wz = TOWER_POSITION.z + Math.sin(ang) * rad;
  if (sampleGrassHeightMul(wx, wz) < 0.75) continue;
  floraPositions.push([wx, wz]);
}

const wildflowerGeo = createLightweightGrassGeometry(3, 0.14, 0.16, 0.30, 0.022, 0.032);
const wildflowerMat = new THREE.MeshStandardNodeMaterial({
  roughness: 0.88,
  metalness: 0.0,
  envMapIntensity: 0.16,
  side: THREE.DoubleSide,
});
wildflowerMat.normalNode = normalViewGeometry;
wildflowerMat.colorNode = Fn(() => {
  const h = clamp(uv().y, 0.0, 1.0);
  const seed = attribute('aBladeSeed', 'float');
  const stem = vec3(0.24, 0.36, 0.16);
  const blossom = mix(vec3(0.86, 0.84, 0.74), vec3(0.84, 0.72, 0.30), step(0.55, seed));
  return mix(stem, blossom, smoothstep(0.68, 0.94, h));
})();
// Hide automatically in deep winter snow inside updateFromWeather(state):
// wildflowerMesh.visible = (state.seasonBlend?.spring ?? 0) + (state.seasonBlend?.summer ?? 0) > 0.15;
```

## 5. Domain Pitfalls & Guardrails

- **Do not place reeds blindly inside pond centers**: `pondReedPositions` walks the polygon perimeter segments `[x0, z0] -> [x1, z1]` with `±0.7 m` jitter (`1.4` span). Keeping jitter `<= 1.6 m` ensures reeds ring the shoreline rather than clogging open water or blocking swimming coots.
- **Guard against `railPostWorldPositions` missing or empty**: Always retain the `if (railPostWorldPositions?.length)` check so `nature.js` degrades gracefully if called with a minimal terrain stub.
- **Avoid bright green winter reeds**: Real Bremen `Phragmites australis` dries to warm golden-ochre by late autumn and stands through winter; keep `drySeason = clamp((uAutumnMix + uWinterMix) * 0.95 + 0.35, 0, 1)` so reeds never look artificially neon in December/January.
- **Update `grassCount` and `setQualityTier`**: Whenever adding a new instanced microflora mesh, hook it into `setQualityTier(tier)` so `balanced` tier scales down cleanly on iGPUs.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime viewpoints via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **Pond shoreline Phragmites (exhibition & winter)**: `window.__galoppWorld.setSeason('exhibition'); window.__galoppWorld.jumpToMinute(1080); window.__galoppWorld.teleportPlayer(18, 22, -0.7);` then `setSeason('winter'); setWeatherPreset('snow');` — verify tall golden reed curtains sit cleanly in the pond banks with zero floating bases and natural snow caps.
   - **Track rail-post weed tufts**: `window.__galoppWorld.setSeason('summer'); window.__galoppWorld.teleportPlayer(-165, 86, -1.2);` — inspect unmowed tufts hugging the white twin-tube PVC posts without protruding into the Sandbahn lane.
   - **Eastern rewilded infield sedge**: `window.__galoppWorld.setSeason('autumn'); window.__galoppWorld.teleportPlayer(95, -26, 0.5);` — verify taller sedge clears the Flatterweg viewing deck and golf fairways.
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/nature.js"
   ```
