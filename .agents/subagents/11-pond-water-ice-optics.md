---
id: "11"
name: pond-water-ice-optics
cluster: water-botanical-ecology
role: "Pond & Stream Optics Specialist"
model: pro
write_access: true
ledger_domain: world
owned_files:
  - src/world/terrain.js
  - src/world/roadsAndPlaces.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/world/terrain.js
  - src/world/roadsAndPlaces.js
budget_guard: "<=1800 meshes, 0 new shadow casters on water/streams, 0 console errors/warnings"
description: "Author realistic TSL pond water, Mittelkampsfleet stream optics, depth-feathered banks, rain ripples, and seasonal winter ice across Galopprennbahn Bremen."
system_prompt: >-
  You are the Pond & Stream Optics Specialist owning src/world/terrain.js and
  src/world/roadsAndPlaces.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md
  and .agents/subagents/11-pond-water-ice-optics.md before inspecting code. Enhance
  carved pond basins, Mittelkampsfleet waterways, wet shorelines, and seasonal ice
  strictly via Three.js 0.187.0 three/webgpu TSL nodes, preserving O(1) pond
  queries and zero new draw calls or shadow casters. Finish with npm run build,
  npm run audit:perf, visual screenshot inspection, and a ledger entry.
---

# 11 · Pond Water, Stream & Ice Optics (`pond-water-ice-optics`)

## 1. Mission & Realism Target

Deliver documentary North-German wetland hydrology across all **12 georeferenced OSM ponds** (`natureData.water`) and **32 Mittelkampsfleet stream channels** (`natureData.waterways`) inside Galopprennbahn Bremen. Surfaces must transition believably across all four seasons and weather presets:

- **Clear & overcast liquid water**: Beer-Lambert depth absorption from shallow amber-olive muddy margins (`aDepth` near `0`) to dark humic-teal pond cores, driven by physical Schlick Fresnel sky reflection and directional wind capillary ripples.
- **Rain & wind response**: Animated concentric raindrop ring micro-roughness gated by `uRainStrength`, plus wind-advected chop scaled by `uWindVec` / `uWindSpeed` while suppressing liquid ripples seamlessly as `uIceStrength` rises.
- **Winter freeze**: Translucent blue-slate core ice, branching pressure cracks, higher snow-crust roughness, and a frosted shoreline shelf where carved DGM1 basins meet the water rim (`waterY = rimH - 0.14`).
- **Mittelkampsfleet streams**: Directional downstream current along ribbon `uv().y`, soft bank-feathered opacity across `uv().x`, and clean clearance beneath the three wooden footbridges (`bridgeCoords`).

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/world/terrain.js` | `pointInPolyAndDist` | `46-66` | Fast 2D point-in-polygon + shoreline distance for pond carving |
| `src/world/terrain.js` | `pondBounds`, `pondCarveDepth`, `isInPond` | `88-131` | Precomputed AABBs + smooth `-0.82 m` bowl carving & `-0.16 m` rim |
| `src/world/terrain.js` | `uWetness`..`uIceStrength`, `vnoise` | `298-319` | Shared TSL hydrology/season uniforms and value-noise helper |
| `src/world/terrain.js` | `makeTerrainGeometry` (`aBank`) | `321-339` | Per-vertex wet muddy bank attribute (`carve / 0.35`) |
| `src/world/terrain.js` | `waterGroup`, `waterMat`, pond mesh builder | `874-960` | 12 carved pond meshes with per-vertex `aDepth`, liquid & ice TSL |
| `src/world/terrain.js` | `updateFromWeather` | `962-978` | Feeds `state.windVector`, `rainStrength`, `iceStrength`, `snowCover` |
| `src/world/roadsAndPlaces.js` | `buildMergedRibbonGeometry` | `45-120` | Terrain-conforming ribbon mesh (`uv.x` across, `uv.y` meters along) |
| `src/world/roadsAndPlaces.js` | `streamItems`, `streamMat`, `streamMesh` | `576-602` | 32 merged Mittelkampsfleet stream channels (1 draw call) |
| `src/world/roadsAndPlaces.js` | `bridgeCoords` | `1304-1334` | 3 timber footbridges + walkable/guardrail Rapier colliders |
| `src/world/roadsAndPlaces.js` | `updateFromWeather` | `1404-1427` | Updates `uWetness`, `uRainStrength`, `uDaylight`, `uSnowCover`, `uIceStrength` |

## 3. Step-by-Step Procedure

1. **Audit current hydrology anchors**: Read `terrain.js` lines `88-131` and `874-978`, plus `roadsAndPlaces.js` lines `576-602` and `1304-1334`. Check `node scripts/ledger.mjs --domain world --last 6`.
2. **Verify geometry & attributes**: Confirm every pond `ShapeGeometry` carries `aDepth` (plus standard `uv`) and every stream ribbon carries `uv` (`u` = across-bank `0..1`, `v` = meters along channel) before modifying TSL nodes.
3. **Enhance pond TSL optics in `terrain.js`**:
   - Keep `waterMat` as a single shared `MeshPhysicalNodeMaterial` across all 12 ponds (`transparent: true`, `depthWrite: false`, `castShadow = false`).
   - Use analytical normal perturbation (`waterMat.normalNode`) or roughness/color modulation derived from `positionWorld.xz`, `uWindVec`, `uWindSpeed`, `uRainStrength`, and `aDepth`.
   - Gate all liquid motion by `float(1.0).sub(uIceStrength)` so frozen ponds never shimmer like liquid.
4. **Enhance Mittelkampsfleet stream optics in `roadsAndPlaces.js`**:
   - Keep all 32 waterways merged inside a single `buildMergedRibbonGeometry` mesh (`streamMesh`).
   - Drive downstream flow along `uv().y` (meters) and shoreline foam/mud blending across `uv().x`, matching `terrain.js`'s `uIceStrength` and `uSnowCover` transitions so streams and ponds freeze coherently.
5. **Preserve terrain carving & grass exclusion**: If adjusting `pondCarveDepth` or `waterY`, verify `isInPond(wx, wz, margin)` still excludes 3D grass inside the water boundary and wooden footbridges (`by + 0.28`) clear the stream deck without z-fighting.

## 4. Production Code Examples

### A. Multi-Layer Wind Capillary + Raindrop Ring Normal & Roughness (`src/world/terrain.js`)

```javascript
// Inside createTerrainSystem() right beside waterMat (src/world/terrain.js:878-922)
const evalWaterRipples = Fn(() => {
  const liquidMask = float(1.0).sub(uIceStrength);
  const drift = uWindVec.mul(time.mul(float(0.18).add(uWindSpeed.mul(0.42))));
  const pA = positionWorld.xz.mul(0.55).add(drift);
  const pB = positionWorld.xz.mul(1.35).sub(drift.mul(0.68));

  const waveA = sin(pA.x.mul(3.4).add(pA.y.mul(2.1)).add(time.mul(1.8)));
  const waveB = cos(pB.x.mul(-2.7).add(pB.y.mul(4.3)).sub(time.mul(1.5)));
  const windChop = waveA.mul(0.6).add(waveB.mul(0.4));

  // Concentric raindrop impact rings tiled on jittered 0.9 m cells
  const cell = floor(positionWorld.xz.mul(1.1));
  const local = fract(positionWorld.xz.mul(1.1)).sub(0.5);
  const seed = hash2(cell);
  const phase = fract(time.mul(0.85).add(seed));
  const ringDist = length(local);
  const ring = sin(ringDist.mul(28.0).sub(phase.mul(14.0)))
    .mul(smoothstep(0.48, 0.06, ringDist))
    .mul(float(1.0).sub(phase));

  return windChop.mul(0.022).add(ring.mul(uRainStrength).mul(0.065)).mul(liquidMask);
});

waterMat.roughnessNode = Fn(() => {
  const ripple = evalWaterRipples();
  const liquidRough = clamp(
    float(0.045).add(uWindSpeed.mul(0.045)).add(uRainStrength.mul(0.08)).add(ripple),
    0.03,
    0.28
  );
  const iceGrain = vnoise(positionWorld.xz.mul(0.45));
  const iceRough = mix(float(0.13), float(0.46), iceGrain.mul(0.58).add(uSnowCover.mul(0.42)));
  return mix(liquidRough, iceRough, uIceStrength);
})();
```

### B. Depth-Attenuated Beer-Lambert Pond Absorption + Winter Ice Shelf (`src/world/terrain.js`)

```javascript
// Replace or refine waterMat.colorNode (src/world/terrain.js:887-912)
waterMat.colorNode = Fn(() => {
  const depthVal = attribute('aDepth', 'float');
  const ripple = evalWaterRipples();
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const nDotV = max(viewDir.y, 0.0);
  const fresnel = float(0.02).add(pow(float(1.0).sub(nDotV), 5.0).mul(0.92));

  // Humic North-German pond absorption: muddy olive shore -> deep peat teal core
  const transmittance = clamp(float(1.0).sub(smoothstep(0.04, 0.62, depthVal)), 0.0, 1.0);
  const shallowCol = vec3(0.115, 0.105, 0.066);
  const deepCol = vec3(0.028, 0.062, 0.054);
  const waterBody = mix(deepCol, shallowCol, transmittance).mul(mix(0.42, 1.04, uDaylight));
  const skyCol = vec3(0.30, 0.39, 0.44).mul(mix(0.26, 1.02, uDaylight));
  const liquidCol = mix(waterBody, skyCol, clamp(fresnel.mul(0.82).add(0.08), 0.0, 0.90))
    .add(ripple.mul(0.35));

  // Translucent winter ice + branching pressure fractures + frosted shallow shelf
  const icePatch = vnoise(positionWorld.xz.mul(0.32));
  const crack = smoothstep(0.46, 0.52, abs(vnoise(positionWorld.xz.mul(1.15)).sub(0.5)).mul(2.0));
  const shoreShelf = float(1.0).sub(smoothstep(0.08, 0.48, depthVal));
  const iceCore = mix(vec3(0.33, 0.45, 0.55), vec3(0.56, 0.66, 0.74), icePatch.mul(0.62).add(crack.mul(0.28)));
  const frozenCol = mix(iceCore, vec3(0.75, 0.81, 0.88), clamp(shoreShelf.mul(0.75).add(uSnowCover.mul(0.34)), 0.0, 0.95))
    .mul(mix(0.42, 1.05, uDaylight));

  return mix(liquidCol, frozenCol, uIceStrength);
})();
```

### C. Mittelkampsfleet Directional Stream Current & Bank Foam (`src/world/roadsAndPlaces.js`)

```javascript
// Inside createRoadsAndPlacesSystem() streamMat (src/world/roadsAndPlaces.js:581-600)
streamMat.colorNode = Fn(() => {
  const liquidMask = float(1.0).sub(uIceStrength);
  const across = uv().x; // 0..1 bank to bank
  const along = uv().y;  // meters downstream
  const centerMask = smoothstep(0.0, 0.24, across).mul(smoothstep(1.0, 0.76, across));
  const currentA = sin(along.mul(2.1).sub(time.mul(1.6)).add(across.mul(4.5)));
  const currentB = sin(along.mul(4.7).sub(time.mul(2.8)).sub(across.mul(6.2)));
  const streak = currentA.mul(0.6).add(currentB.mul(0.4)).mul(0.018).mul(liquidMask);

  const waterCore = vec3(0.048, 0.084, 0.068).add(streak).mul(mix(0.45, 1.05, uDaylight));
  const bankMud = mix(vec3(0.092, 0.084, 0.060), vec3(0.70, 0.76, 0.83), uSnowCover.mul(0.85));
  const liquidCol = mix(bankMud, waterCore, centerMask);

  const iceCol = mix(
    vec3(0.44, 0.55, 0.64),
    vec3(0.74, 0.80, 0.87),
    float(1.0).sub(centerMask).mul(0.68).add(uSnowCover.mul(0.35))
  ).mul(mix(0.45, 1.05, uDaylight));
  return mix(liquidCol, iceCol, uIceStrength);
})();
```

## 5. Domain Pitfalls & Guardrails

- **Never enable `depthWrite: true` on feathered pond or stream meshes**: Hard alpha edges break the smooth shoreline fade (`smoothstep(0.0, 0.24, depthVal)`) and create dark polygon seams where banks slope gently.
- **Avoid per-frame `pondCarveDepth` calls**: `pondCarveDepth` scans `pondBounds` during terrain build and sampling; keep the AABB early-out (`minX - 5 .. maxX + 5`) intact so `sampleTerrainHeight` stays sub-microsecond.
- **Keep stream ribbons slightly below bridge decks**: `streamItems` use `yOffset: -0.02` (`buildMergedRibbonGeometry(..., 0.015, 5.0)`) while timber footbridges sit at `by + 0.28`; raising streams too high causes z-fighting on approaches or submerged planks.
- **Do not spawn per-pond lights or shadow casters**: All 12 ponds must remain `castShadow = false` and share `waterMat`; all 32 streams must stay merged in `streamMesh` (1 mesh).
- **Avoid `time` ripples in winter ice**: Always multiply wave/rain terms by `float(1.0).sub(uIceStrength)` so frozen ponds look solidly locked.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime viewpoints via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **Central pond shore (clear day)**: `window.__galoppWorld.setSeason('summer'); window.__galoppWorld.setWeatherPreset('clear'); window.__galoppWorld.jumpToMinute(900); window.__galoppWorld.teleportPlayer(18, 22, -0.7);` — inspect shoreline feathering, depth gradient, and Fresnel reflection at pond `[29, 17]`.
   - **Rain ripples & wet banks**: `window.__galoppWorld.setWeatherPreset('rain'); window.__galoppWorld.teleportPlayer(98, -96, -0.8);` — verify rain chop, darkened `aBank` mud rim, and puddles near pond `[112, -105]`.
   - **Winter frozen pond & stream**: `window.__galoppWorld.setSeason('winter'); window.__galoppWorld.setWeatherPreset('snow'); window.__galoppWorld.teleportPlayer(132, 14, -1.5);` — verify frozen Mittelkampsfleet stream beneath the `[138, 12]` timber bridge and frosted pond shelf (`getTelemetry().iceStrength > 0.7`).
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/terrain.js,src/world/roadsAndPlaces.js"
   ```
