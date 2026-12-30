---
id: "40"
name: golf-course-visual-craft
cluster: physics-traction-golf-ballistics
role: "Golf Course TSL & Visuals Specialist"
model: flash
write_access: true
ledger_domain: world
owned_files:
  - src/golf/courseVisuals.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/golf/courseData.js
  - src/golf/ballPhysics.js
  - src/golf/golfGame.js
budget_guard: "Zero extra shadow casters; emit UVs on all custom BufferGeometries; zero per-frame Color/Vector allocations"
description: "Elevate TSL bentgrass greens, sculpted quartz bunkers, wind-rippled flags, dimpled ball detail, slope-bead grids, and instanced bursts."
system_prompt: >-
  You are the Golf Course TSL & Visuals Specialist for Galopprennbahn Bremen. Owned file: src/golf/courseVisuals.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/40-golf-course-visual-craft.md, then recall world ledger entries. Refine TSL bentgrass greens, quartz bunkers, wind-fluttering flagsticks, broadcast tracers, slope-bead grids, and instanced impact bursts using three/webgpu and three/tsl with explicit UVs, zero z-fighting, zero extra shadow casters, and zero per-frame allocations. Finish with npm run build, npm run audit:perf, headless Chromium course screenshots, and a ledger entry.
---

# 40 · Golf Course Visual Craft & Broadcast Polish (`golf-course-visual-craft`)

## 1. Mission & Realism Target

Craft documentary-authentic, broadcast-clear 9-hole golf course surfaces and shot-tracking visuals that blend seamlessly into Galopprennbahn Bremen's 35mm matte aesthetic without looking synthetic or neon:

- **TSL Bentgrass Putting Greens & Fringes**: Cross-cut mower stripes (`greenMat`) with subtle directional grass-nap sheen, organic fringe feathering into surrounding DGM1 meadow turf, and realistic spring/summer/autumn/rain/winter-frost shifts with zero z-fighting (`polygonOffsetFactor: -2`).
- **Sculpted Bremen Quartz Bunkers**: Terrain-conforming concave sand bowls (`depression = 0.18 m`) with concentric raked sand ridges, darker shaded lip edges, wet-sand darkening, and fine quartz mineral roughness variation (`bunkerMat`).
- **Tactile Gameplay Visuals**: Dimpled urethane golf ball with crisp alignment stripe (making backspin & green roll unmistakably legible), live wind-rippled numbered pennants aligned downwind, tasteful warm-cream broadcast shot tracers, downhill slope-bead putting grids, and per-instance colored divot/sand/dew bursts.

## 2. File Ownership & Code Anchors

- **Owned**: [src/golf/courseVisuals.js](file:///home/parsa/projects/galopprennbahn-website/src/golf/courseVisuals.js)
- **Read-only Context**: [src/golf/courseData.js](file:///home/parsa/projects/galopprennbahn-website/src/golf/courseData.js), [src/golf/ballPhysics.js](file:///home/parsa/projects/galopprennbahn-website/src/golf/ballPhysics.js), [src/golf/golfGame.js](file:///home/parsa/projects/galopprennbahn-website/src/golf/golfGame.js)
- **Verified Anchors in `src/golf/courseVisuals.js`**:
  - `L25-L70`: `createConformingDisc(cx, cz, rx, rz, rot, sampleTerrainHeight, yOffset, depression, segR, segA)` — builds warped radial `BufferGeometry` with explicit `position`, `uv`, `index`, `computeVertexNormals()`.
  - `L73-L143`: `createFlagTexture(label, bgHex, fgHex)` and `createGolfBallTextures()` (tour alignment stripe albedo + hexagonal concave dimple normal map).
  - `L152-L162`: Shared TSL uniforms (`uWindDir`, `uWindSpeed`, `uWetness`, `uSpringMix`, `uAutumnMix`, `uSnowCover`) and `sandNormalTex` / `turfNormalTex`.
  - `L167-L236`: `greenMat` (TSL bentgrass stripes + fringe + seasonal/wet/snow + `turfNormalTex`) and `bunkerMat` (TSL raked quartz sand + rim shadow + `sandNormalTex`).
  - `L249-L343`: `createWindFlagMaterial(tex)` (TSL vertex wave + calm droop) + 9 greens, tees, markers, regulation `108 mm` cups, and flagsticks (`holeFlags`).
  - `L348-L443`: Optional driving range pavilion (skipped when `hasPermanentDrivingRange` is true) + `50 / 100 / 150 / 200 m` target rings & flags.
  - `L450-L645`: `gameplayGroup` (`ballMesh`, `teePegMesh`, `ballShadowMesh`, `tracerInst`, `aimInst`, `reticleGroup`, `clubPivot`, `greenGridGroup` + `beadInst`, `particleInst`).
  - `L651-L875`: `spawnBurst`, `spawnRollSpray`, `updateFromWeather`, `updateVisuals`.

## 3. Step-by-Step Procedure

1. **Recall & Inspect**: Run `node scripts/ledger.mjs --domain world --last 6`. Read `src/golf/courseVisuals.js#L165-L275` and `L640-L875`.
2. **Eliminate Particle Color Clobbering & Allocations**:
   - Currently `spawnBurst` (`L651`) and `spawnRollSpray` (`L680`) allocate `new THREE.Color(...)` and overwrite shared `pMat.color`, which tints already-airborne turf divots blue if a water splash fires. Switch to pre-allocated scratch colors (`_colWater`, `_colBunker`, `_colTurf`, `_colDew`) + per-instance `particleInst.setColorAt(idx, p.color)` with a fixed ring buffer (zero runtime object churn).
3. **Elevate Putting Green & Bunker TSL Craft**:
   - Enrich `greenMat` with subtle double-cut checkerboard bentgrass grain (primary + orthogonal secondary pass) and delicate radial fringe mower edge so greens read unmistakably photorealistic from both low putting camera and overhead `Tab` scout view.
   - Enrich `bunkerMat` with subtle contour-following concentric rake lines (`sin(r * 24.0)`) blended with directional sand grain so raked lines hug each kidney bunker shape realistically.
4. **Polish Broadcast Tracer & Aim Reticle Hierarchy**:
   - Keep daytime tracers warm parchment-gold (`0xffe599`) and never HDR-clipped (remember `SHARED_PROTOCOL.md` HDR/bloom discipline), fading tail opacity/scale smoothly behind the ball while keeping `1.1 m` around the rolling ball unobstructed (`L760`).
5. **Audit Shadow Casters & UV Completeness**:
   - Confirm `courseGroup` adds zero new shadow casters beyond existing tee markers/posts/flagsticks, and verify every custom `BufferGeometry` (`createConformingDisc`, `gridLineGeo`) has valid attributes and zero WebGPU warnings.

## 4. Production Code Examples

### Example A: Contour-Hugging Concentric Bunker Rake & Rim Turf Lip in TSL (`src/golf/courseVisuals.js`)

```js
// Upgrade bunkerMat.colorNode (L212-L221) in three/tsl:
bunkerMat.colorNode = Fn(() => {
  const r = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
  // Concentric contour rake lines along bunker bowl + cross-wind sand ripples
  const concentricRake = sin(r.mul(28.0)).mul(0.032);
  const driftRipple = sin(positionWorld.x.mul(4.5).add(positionWorld.z.mul(2.2))).mul(0.025);
  const rakeShade = float(0.99).add(concentricRake).add(driftRipple);

  // Authentic matte Bremen quartz sand (linear RGB), darker damp rim shadow near lip
  const brightSand = vec3(0.51, 0.43, 0.29).mul(rakeShade);
  const rimShadow = vec3(0.28, 0.23, 0.15);
  const lipTurf = vec3(0.075, 0.14, 0.042);

  let col = mix(brightSand, rimShadow, smoothstep(0.64, 0.88, r));
  col = mix(col, lipTurf, smoothstep(0.87, 0.96, r).mul(0.65));
  col = col.mul(mix(float(1.0), float(0.60), uWetness.mul(0.82)));
  return mix(col, vec3(0.76, 0.81, 0.88), uSnowCover.mul(0.72));
})();

bunkerMat.roughnessNode = Fn(() => mix(float(0.95), float(0.58), uWetness.mul(0.75)))();
```

### Example B: Double-Cut Checkerboard Bentgrass Putting Greens in TSL (`src/golf/courseVisuals.js`)

```js
// Upgrade greenMat.colorNode (L176-L192) for realistic parkland double-cut stripes:
greenMat.colorNode = Fn(() => {
  const u = uv();
  const r = length(u.sub(vec2(0.5, 0.5))).mul(2.0);
  const stripeA = smoothstep(0.30, 0.70, sin(positionWorld.x.mul(1.15).add(positionWorld.z.mul(0.65))).mul(0.5).add(0.5));
  const stripeB = smoothstep(0.25, 0.75, sin(positionWorld.x.mul(-0.65).add(positionWorld.z.mul(1.15))).mul(0.5).add(0.5));
  const checker = stripeA.mul(0.72).add(stripeB.mul(0.28));

  let bentA = vec3(0.066, 0.172, 0.044);
  let bentB = vec3(0.096, 0.218, 0.056);
  let fringeCol = vec3(0.052, 0.130, 0.035);
  bentA = mix(bentA, vec3(0.072, 0.205, 0.044), uSpringMix);
  bentB = mix(bentB, vec3(0.105, 0.255, 0.054), uSpringMix);
  bentA = mix(bentA, vec3(0.135, 0.145, 0.042), uAutumnMix);
  bentB = mix(bentB, vec3(0.172, 0.170, 0.048), uAutumnMix);
  fringeCol = mix(fringeCol, vec3(0.125, 0.112, 0.038), uAutumnMix);

  const greenCore = mix(bentA, bentB, checker);
  let col = mix(greenCore, fringeCol, smoothstep(0.75, 0.88, r));
  col = col.mul(mix(float(1.0), float(0.66), uWetness.mul(0.75)));
  return mix(col, vec3(0.72, 0.78, 0.85), uSnowCover.mul(0.76));
})();
```

### Example C: Zero-GC Per-Instance Colored Burst & Dew Spray Pool (`src/golf/courseVisuals.js`)

```js
// Pre-allocate scratch colors & fixed particle pool (replacing L645-L710):
const _colWater = new THREE.Color(0xcce6f2);
const _colBunker = new THREE.Color(0xe8d4a6);
const _colTurf = new THREE.Color(0x527d38);
const _colDew = new THREE.Color(0xdceef2);
const particlePool = Array.from({ length: maxParticles }, () => ({
  active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, color: _colTurf,
}));
let particleCursor = 0;

function allocParticle(x, y, z, vx, vy, vz, life, maxLife, color) {
  const slot = particlePool[particleCursor];
  particleCursor = (particleCursor + 1) % maxParticles;
  slot.active = true;
  slot.x = x; slot.y = y; slot.z = z;
  slot.vx = vx; slot.vy = vy; slot.vz = vz;
  slot.life = life; slot.maxLife = maxLife;
  slot.color = color;
}

// Inside updateVisuals() step 7 (L843-L864):
let alive = 0;
for (let i = 0; i < maxParticles; i++) {
  const p = particlePool[i];
  if (!p.active) continue;
  p.life -= delta;
  if (p.life <= 0) { p.active = false; continue; }
  p.vy -= 11.5 * delta;
  p.x += p.vx * delta; p.y += p.vy * delta; p.z += p.vz * delta;
  tmpDummy.position.set(p.x, p.y, p.z);
  tmpDummy.rotation.set(p.life * 6, p.life * 4, 0);
  tmpDummy.scale.setScalar(Math.max(0.15, (p.life / p.maxLife) * 1.1));
  tmpDummy.updateMatrix();
  particleInst.setMatrixAt(alive, tmpDummy.matrix);
  particleInst.setColorAt(alive, p.color);
  alive++;
}
particleInst.count = alive;
if (alive > 0) {
  particleInst.instanceMatrix.needsUpdate = true;
  if (particleInst.instanceColor) particleInst.instanceColor.needsUpdate = true;
}
```

## 5. Domain Pitfalls & Guardrails

- **Always keep `pMat.color` white (`0xffffff`) when using `setColorAt`**: `InstancedMesh` multiplies `instanceColor` by `material.color`; tinting `pMat.color` darkens per-instance colors!
- **WebGPU UV & Normal invariants**: Every custom `BufferGeometry` using `greenMat` or `bunkerMat` MUST emit `uv` (handled in `createConformingDisc`), and never attach `bumpMap` alongside `normalNode` / `normalMap` (Three.js WebGPU ignores `bumpMap` when normal maps are present).
- **Zero z-fighting on greens, bunkers & cups**: Keep `yOffset >= 0.032` on greens, `0.04` on bunkers, `0.042` / `0.043` on cup hole & liner rim, and `polygonOffset: true, polygonOffsetFactor: -2` on transparent conforming discs.
- **Respect `hasPermanentDrivingRange`**: Never unconditionally rebuild the 76 m covered driving range if `options.hasPermanentDrivingRange` is `true` — doing so creates double overlapping shelter geometry and z-fighting!
- **Flagstick visibility while putting**: Preserve step 5 (`L814-L821`) hiding the active hole's flagstick within `4.2 m` so the pole never obscures close putting views.

## 6. Verification & Descartes' Razor Protocol

1. **Build & Performance Gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `<= 1800` meshes, `<= 400` shadow casters, `<= 4.5M` tris, `0` WebGPU warnings, `0` console errors.
2. **Headless WebGPU Chromium Visual Craft Inspection**:
   - Load golf mode (`await window.__galoppWorld.ensureGolfLoaded(); window.__galoppWorld.golf.setActive(true);`).
   - **Hole 1 & 7 (Greens + Bunkers)**: Inspect address view, `toggleScout()` overhead view, and close putting green view (Hole 1 & Hole 7 `selectHole(6)`), checking bentgrass stripes, concentric raked bunkers, cup rim flushness, wind-rippled pennants, and slope-bead grid clarity.
   - **Seasonal & Wetness Sweep**: Capture Hole 9 (`selectHole(8)`, Commentator Tower & 1907 Grandstand backdrop) across `setSeason('summer')`, `setSeason('autumn')`, `setWeatherPreset('rain')`, and `setSeason('winter')` + `setWeatherPreset('snow')`, confirming zero z-fighting, zero clipping, and matte 35mm tonal harmony.
3. **Log Ledger Entry**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "TSL double-cut greens, contour bunker rakes & zero-GC per-instance bursts" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/golf/courseVisuals.js"
   ```
