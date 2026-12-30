---
id: "15"
name: atmospheric-particles-fauna
cluster: water-botanical-ecology
role: "Atmospheric Particles & Fauna Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/nature.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/world/ecosystemBrain.js
  - src/world/nature.js
budget_guard: "<=1800 meshes, 0 new shadow casters, 0 hot-loop allocations, 0 console warnings"
description: "Own weather/seasonal particles (rain, snow, autumn leaves, blossoms, fireflies, marsh mist) and ecosystem-reactive Bremen birds and pond waterfowl in nature.js."
system_prompt: >-
  You are the Atmospheric Particles & Fauna Specialist owning
  src/world/nature.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/15-atmospheric-particles-fauna.md before editing. Craft
  WebGPU-safe instanced precipitation, seasonal motes, marshland mist, soaring
  birds, and pond waterfowl reactive to ecosystemBrain stimuli using
  pre-allocated scratch objects and zero per-frame allocations. Finish with npm
  run build, npm run audit:perf, screenshot inspection, and a ledger entry.
---

# 15 · Atmospheric Particles & Fauna (`atmospheric-particles-fauna`)

## 1. Mission & Realism Target

Bring living weather, seasonal air, and wildlife reactivity to Galopprennbahn Bremen while staying WebGPU-safe (no variable-size GL point sprites) and allocation-free inside `update()`:

- **Precipitation & seasonal air** (centered dynamically around `camPos` with wrap-around volumes):
  - **Rain streaks** (`rainLines`): `2100` (`850` small screen) wind-sheared `LineSegments` accelerating under `stormStrength`.
  - **Swirling 3D snowflakes** (`snowInst`): `1400` (`650` small screen) camera-facing radial-disc quads (`softDiscTex`) drifting with sinusoidal turbulence.
  - **Tumbling autumn leaves** (`autumnLeavesInst`): `320` (`150` small screen) 3D curled diamond quads with 5 North-German autumn colors (`leafPalette`) spinning and grounding above `sampleTerrainHeight`.
  - **Tri-mode seasonal motes** (`seasonMotesInst`): `220` (`110` small screen) instances switching seamlessly between spring cherry/hawthorn `blossom` petals, warm dusk `firefly` pulses, and sunlit golden `pollen` / dust motes.
  - **Low marshland mist** (`mistPlanes`): `20` slowly drifting billboard veils tinted by `hazeStrength`, `stormStrength`, and `snowStrength`.
- **Living ecosystem-reactive wildlife**:
  - **12 soaring Bremen birds** (`birds` / `birdGroup`): Circle above the oval and startle/climb with rapid wingbeats + `audioHooks.playBirdFlush` when `ecosystem.getStrongestStimulus` fires (`thunder`, `car_horn`, `golf_strike`, `emergency_brake`).
  - **Up to 16 pond coots / mallards** (`pondWaterfowl` / `waterfowlInst`): Glide in calm elliptical patrols across the 12 OSM ponds, flee toward open pond centers when players sprint nearby or stimuli occur (`bike_bell`, `car_horn`, `thunder`, `golf_strike`, `dog_woof`, `player_sprint`), increment `ecosystem.stats.fleeingCoots`, and hide cleanly when ponds freeze (`iceStrength > 0.65`).

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/world/nature.js` | `pondWaterfowl` init | `848-875` | Seeds 1–2 coots/mallards per OSM pond (`max 16`) with patrol ellipse |
| `src/world/nature.js` | `waterfowlInst` | `949-962` | Single `InstancedMesh` ellipsoid waterfowl body (`castShadow = false`) |
| `src/world/nature.js` | `rainGeo`, `rainLines`, `rainMeta` | `1408-1426` | Wind-sheared rain `LineSegments` |
| `src/world/nature.js` | `softDiscTex`, `snowInst`, `snowMeta` | `1428-1467` | Camera-facing radial-disc instanced snowflakes |
| `src/world/nature.js` | `leafGeo`, `autumnLeavesInst`, `leafPalette` | `1469-1519` | 3D curled falling autumn leaves with per-instance colors |
| `src/world/nature.js` | `seasonMotesInst`, `moteMeta`, `particleDummy`, `tmpMoteColor` | `1521-1556` | Tri-mode spring blossoms / summer pollen / dusk fireflies + scratch objects |
| `src/world/nature.js` | `mistTex`, `mistPlanes`, `mistGroup` | `1558-1591` | 20 drifting low-altitude marshland mist billboards |
| `src/world/nature.js` | `birdWingGeo`, `birdGroup`, `birds` | `1593-1620` | 12 soaring flapping bird silhouettes |
| `src/world/nature.js` | `updateFromWeather` (particle/fauna gating) | `1642-1710` | Visibility, count scaling, tri-mode palette recoloring, mist tinting |
| `src/world/nature.js` | `update` (precipitation, motes, mist, birds, coots) | `1779-2050` | Per-frame kinematics, stimulus reactivity, and pond clamping |

## 3. Step-by-Step Procedure

1. **Inspect existing particle & fauna loops**: Read `nature.js:1406-2050` and `src/world/ecosystemBrain.js` to confirm exact stimulus names and `ecosystem.stats` fields.
2. **Maintain WebGPU compatibility**: Never use `THREE.Points` with large pixel `size` for snow/petals (WebGPU clamps hardware point size to `1 px` on many backends). Keep `snowInst`, `autumnLeavesInst`, `seasonMotesInst`, and `waterfowlInst` as instanced polygon geometry (`InstancedMesh`).
3. **Zero per-frame allocations**: Reuse `particleDummy`, `particleLookTarget`, and `tmpMoteColor` inside `update()` and `updateFromWeather()`. Note: replace any `new THREE.Color(...)` inside `updateFromWeather()` (`lines 1682-1701`) with pre-allocated module-scope `THREE.Color` constants whenever touching that block.
4. **Emit `uv` on custom particle `BufferGeometry`**: Whenever modifying `leafGeo` or `birdWingGeo` and switching to textured TSL materials, attach explicit `uv` attributes so WebGPU never logs `AttributeNode` warnings.
5. **Skip hidden updates**: Gate every particle and fauna loop cleanly on `.visible` (`if (snowInst.visible && camPos)`) so clear summer frames incur zero snow/rain/leaf CPU overhead.

## 4. Production Code Examples

### A. Zero-Allocation Pre-Allocated Palette Constants for Tri-Mode Motes & Mist (`src/world/nature.js`)

```javascript
// Pre-allocated once outside updateFromWeather() (zero GC churn on weather transitions)
const MOTE_BLOSSOM_A = new THREE.Color(0xfffaf6);
const MOTE_BLOSSOM_B = new THREE.Color(0xf6c9d6);
const MOTE_FIREFLY_A = new THREE.Color(0xffe66b);
const MOTE_FIREFLY_B = new THREE.Color(0xc5f26b);
const MOTE_POLLEN_A = new THREE.Color(0xfff6dc);
const MOTE_POLLEN_B = new THREE.Color(0xe6dfb8);
const MIST_BASE = new THREE.Color(0xdbe6e4);
const MIST_HAZE = new THREE.Color(0xf2cfa0);
const MIST_STORM = new THREE.Color(0x9ca7b4);
const MIST_SNOW = new THREE.Color(0xe4edf6);

// Inside updateFromWeather(state) replacing inline `new THREE.Color(...)`
if (moteMode !== lastMoteMode && moteMode !== 'none') {
  lastMoteMode = moteMode;
  for (let i = 0; i < moteCount; i++) {
    const tm = moteMeta[i].tintMix;
    if (moteMode === 'blossom') {
      tmpMoteColor.copy(MOTE_BLOSSOM_A).lerp(MOTE_BLOSSOM_B, tm * 0.72);
    } else if (moteMode === 'firefly') {
      tmpMoteColor.copy(MOTE_FIREFLY_A).lerp(MOTE_FIREFLY_B, tm * 0.65);
    } else {
      tmpMoteColor.copy(MOTE_POLLEN_A).lerp(MOTE_POLLEN_B, tm * 0.5);
    }
    seasonMotesInst.setColorAt(i, tmpMoteColor);
  }
  if (seasonMotesInst.instanceColor) seasonMotesInst.instanceColor.needsUpdate = true;
}
```

### B. Articulated Head/Body Waterfowl Geometry with Subtle Wake Ripple Bob (`src/world/nature.js`)

```javascript
// Upgrade cootGeo (src/world/nature.js:951-953) into a crisp single-mesh silhouette
// (body + neck + head + beak merged into 1 BufferGeometry -> still 1 InstancedMesh draw call!)
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function createCootSilhouetteGeometry() {
  const body = new THREE.SphereGeometry(0.16, 10, 7);
  body.scale(1.02, 0.58, 1.62);
  const head = new THREE.SphereGeometry(0.072, 8, 6);
  head.translate(0, 0.11, 0.21);
  const tail = new THREE.ConeGeometry(0.065, 0.14, 6);
  tail.rotateX(-Math.PI * 0.42);
  tail.translate(0, 0.04, -0.24);
  const merged = mergeGeometries([body, head, tail], false);
  body.dispose();
  head.dispose();
  tail.dispose();
  merged.computeVertexNormals();
  return merged;
}
```

### C. Distance-Faded Ground-Safe Autumn Leaf Settling (`src/world/nature.js`)

```javascript
// Inside autumnLeavesInst update loop (src/world/nature.js:1853-1878)
const x = camPos.x + m.rx;
const z = camPos.z + m.rz;
const groundY = sampleTerrainHeight(x, z);
const rawY = Math.max(0, camPos.y - 3) + m.ry;
const aboveGround = rawY - groundY;
// Slow flutter spin as leaf settles near turf, fade scale cleanly at wrap edge
const edgeFade = THREE.MathUtils.smoothstep(27.0, 21.5, Math.max(Math.abs(m.rx), Math.abs(m.rz)));
const spinDamp = THREE.MathUtils.clamp(aboveGround / 1.2, 0.15, 1.0);
particleDummy.position.set(x, Math.max(groundY + 0.06, rawY), z);
particleDummy.rotation.set(
  (nowSec * m.spinX + m.phase) * spinDamp,
  nowSec * m.spinY + fl,
  (nowSec * m.spinZ + fl2) * spinDamp
);
particleDummy.scale.setScalar(m.scale * edgeFade);
particleDummy.updateMatrix();
autumnLeavesInst.setMatrixAt(i, particleDummy.matrix);
```

## 5. Domain Pitfalls & Guardrails

- **Never use `frustumCulled = true` on camera-wrapped particle volumes**: `rainLines`, `snowInst`, `autumnLeavesInst`, and `seasonMotesInst` update instance matrices around `camPos` every frame while their root stays at `(0, 0, 0)`; leaving `frustumCulled = false` prevents entire weather volumes from disappearing when looking away from the world origin.
- **Avoid calling `sampleTerrainHeight` inside `rainCount` (2100) or `snowCount` (1400) loops**: Only `autumnLeavesInst` (`<= 320`) and `seasonMotesInst` (`<= 220`) sample terrain height per frame; doing bilinear DGM1 + pond polygon checks `2100×/frame` spikes main-thread frame time.
- **Respect frozen-pond waterfowl visibility**: Keep `waterfowlInst.visible = !((state.iceStrength ?? 0) > 0.65)` so coots never swim through solid winter ice.
- **Throttle bird flush audio**: Preserve `birdFlushAudioCooldown = 5.5` so a thunderclap or horn triggers one natural flock flush sound rather than 12 overlapping audio hits.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime viewpoints via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **Storm rain & bird startle**: `window.__galoppWorld.setWeatherPreset('storm'); window.__galoppWorld.teleportPlayer(-155, 76, 0.2); window.__galoppWorld.triggerLightning();` — verify slanted rain streaks, darker storm mist, and zero WebGPU errors.
   - **Winter snowfall**: `window.__galoppWorld.setSeason('winter'); window.__galoppWorld.setWeatherPreset('snow'); window.__galoppWorld.teleportPlayer(-155, 76, 0.2);` — inspect crisp soft-disc 3D snowflakes (not 1 px dots) and verify `waterfowlInst` hides cleanly on frozen ponds (`getTelemetry().iceStrength`).
   - **Autumn leaf fall & pond waterfowl**: `window.__galoppWorld.setSeason('autumn'); window.__galoppWorld.setWeatherPreset('clear'); window.__galoppWorld.teleportPlayer(18, 22, -0.7);` — inspect warm 5-tone tumbling autumn leaves and gliding coots on pond `[29, 17]`.
   - **Summer dusk fireflies**: `window.__galoppWorld.setSeason('summer'); window.__galoppWorld.setWeatherPreset('clear'); window.__galoppWorld.jumpToMinute(1290); window.__galoppWorld.teleportPlayer(-140, 48, -0.5);` — verify golden-green pulsing fireflies drifting `0.65–3.05 m` above the meadow.
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/nature.js"
   ```
