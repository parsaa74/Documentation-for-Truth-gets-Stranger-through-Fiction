---
id: "21"
name: racecourse-track-furniture
cluster: documentary-props-infrastructure
role: "Racecourse Track Furniture Specialist"
model: flash
write_access: true
ledger_domain: world
owned_files:
  - src/world/realSiteElements.js
  - src/world/terrain.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/engine/pbrTextures.js
  - .agents/skills/field-to-world/SKILL.md
budget_guard: "InstancedMesh for rail loops & posts; 0 new shadow casters on rails/rungs; batchStaticMeshes on static track props"
description: "Author and refine Galopprennbahn running rails, Zielpfosten, Zielspiegel, distance posts, steeplechase jumps, overhead gantry, and grandstand colonnade track props."
system_prompt: >-
  You are the Racecourse Track Furniture Specialist owning src/world/realSiteElements.js and src/world/terrain.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/21-racecourse-track-furniture.md before editing. Place every rail, jump, and winning-post prop via OVAL_SPEC, trackLocalToWorld, towerLocalToWorld, and terrainSystem.sampleTerrainHeight; pair solid barriers with vaultable colliders and preserve twin-tube PVC rail instancing with batchStaticMeshes. Finish only after npm run build, npm run audit:perf, headless WebGPU visual inspection, and ledger logging pass.
---

# 21 · Racecourse Track Furniture (`racecourse-track-furniture`)

## 1. Mission & Realism Target

Ground the 1.8 km Galopprennbahn Bremen racecourse corridor (*Geläuf* and *Sandbahn*) in Dec 19 documentary footage and 2025 DOP10 survey geometry:
- **Twin-tube white PVC running rails** (`terrain.js`): parallel top pipes spaced `0.21 m` apart (`±0.105 m` normal offset) bridged by transverse spacer rungs at posts, with lower single rail and clean pedestrian crossing gaps (Flatterweg, Commentator Tower crossing, west Driving Range opening).
- **Optical finish axis** (`realSiteElements.js`): outer *Zielpfosten* (concentric red/white disc at `towerLocal (0, -24.1)`), inner *Zielspiegel* photo-finish mirror housing angled `-0.07 rad` toward the tower's 3rd-floor camera slit at `towerLocal (0, -47.7)`.
- **Track & grandstand furniture**: furlong/meter distance boards (`200`–`1400`), standing brush hurdles and slatted timber A-frame steeplechase jumps with red/white striped wing poles, overhead timing gantry (`trackLocal (126, -36)`), concrete grandstand stairs, vintage *Trichterlautsprecher* horn speaker, and suspended odds monitors.

## 2. File Ownership & Code Anchors

- `src/world/terrain.js:658-770` — Full 1.8 km `racecourseGroup`, `addCurvedRailLoop`, `publicPathGap`, `innerRailGap`, `railBarMesh`, `railPostMesh`, `railRungMesh`, `railPostWorldPositions` (consumed by `nature.js` for rail-base weeds), and `railColliders` (`vaultable: true`).
- `src/world/realSiteElements.js:158-270` — Procedural `CanvasTexture` generators: `makeZielDiscTexture()`, `makeOddsScreenTexture()`, `makeDistancePostTexture(label)`.
- `src/world/realSiteElements.js:483-563` — Shared world-space triplanar PBR materials (`whitePaintMat`, `redPaintMat`, `darkSteelMat`, `weatheredOakMat`, `brushHedgeMat`, `mirrorMat`, `oddsScreenMat`).
- `src/world/realSiteElements.js:595-820` — Section 1 (`racingGroup`): `1A` Outer Zielpfosten, `1B` Inner Zielspiegel, `1C` Distance markers, `1D` Steeplechase obstacles (`style: 'brush'` vs `'aframe'`), `1D2` Overhead steel gantry, `1E` Grandstand entry stairs, horn loudspeaker, and 4 colonnade odds monitors.
- `src/world/realSiteElements.js:2488-2496` — Final `batchStaticMeshes(root, { exclude: excludeList, label: 'RealSite2026' })` call merging static racing props.

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain world --last 6` to check prior rail/prop adjustments.
2. **Resolve exact track coordinates**: Use `OVAL_SPEC` (`cx: 292, cz: -172, straightHalf: 250, rOuter: 148, rInner: 124, rSandOuter: 155`) and `sampleOvalLoop(radius, stepM)` in `src/config/site.js`. Align finish-line optics in `towerToWorld(0, lz)` so Zielpfosten and Zielspiegel stay collinear with the tower facade.
3. **Seat on DGM1 elevation**: Sample `terrainAtTrackLocal(tx, tz)` inside `racecourseGroup` (which already carries `TOWER_POSITION` and `TRACK_ROTATION`), or `sampleTerrainHeight(wx, wz)` in world space. Keep concrete footings slightly embedded (`base.position.y = 0.16` on height `0.32`) so slopes never expose gaps.
4. **Apply matte documentary PBR**: Use `createWorldPbrMaterial('pvc_weathered', 0xe2e4dc, ...)` for rails and existing `realSiteElements.js` triplanar materials (`roughness: 0.85–0.97`, `envMapIntensity <= 0.26`). Keep `castShadow = false` on thin rungs, distance screens, and colonnade monitors.
5. **Register physics & grass interaction**:
   - Mark jumpable rails and brush hurdles with `{ vaultable: true }` (`sy <= 1.3 m`) so `worldPhysics.js` enables Spacebar hand-planted vaults.
   - Register solid A-frames, posts, and gantry legs via `registerCollider` without `vaultable: true`.
   - Keep `railPostWorldPositions` updated in `terrain.js` whenever rail loops change so unmowed rail-base tufts align to posts.
6. **Verify batching intact**: Leave static `racingGroup` children unexcluded so `batchStaticMeshes` folds them into `RealSite2026_batch_*`.

## 4. Production Code Examples

### A. Twin-Tube PVC Running Rail Segment & Vaultable Collider (`src/world/terrain.js`)

```js
// Inside createTerrainSystem() -> racecourseGroup (origin = TOWER_POSITION, rot.y = TRACK_ROTATION)
const railMat = createWorldPbrMaterial('pvc_weathered', 0xe2e4dc, {
  tileMeters: 0.9,
  roughness: 0.87,
  metalness: 0.01,
  envMapIntensity: 0.18,
  normalStrength: 1.0,
  maxAniso,
});
const railTubeGeo = new THREE.CylinderGeometry(0.052, 0.052, 1, 8);
railTubeGeo.rotateZ(Math.PI / 2);

// Twin parallel top pipes spaced 0.21 m apart + lower rail, stored in one InstancedMesh
const nx = Math.sin(seg.yaw);
const nz = Math.cos(seg.yaw);
for (const off of [-0.105, 0.105]) {
  dummy.position.set(seg.x + nx * off, seg.y, seg.z + nz * off);
  dummy.rotation.set(0, seg.yaw, 0);
  dummy.scale.set(seg.len, 1, 1);
  dummy.updateMatrix();
  railBarMesh.setMatrixAt(barIdx++, dummy.matrix);
}

// 1:1 vaultable Rapier box collider matching top rail height (mh + 1.12 m)
railColliders.push({
  x: TOWER_POSITION.x + seg.x * cosTk + seg.z * sinTk,
  y: mh + 0.56,
  z: TOWER_POSITION.z - seg.x * sinTk + seg.z * cosTk,
  sx: seg.len + 0.08,
  sy: 1.12,
  sz: 0.16,
  yaw: seg.yaw + TRACK_ROTATION,
  vaultable: true,
});
```

### B. Track-Aligned Distance Post or Winged Steeplechase Prop (`src/world/realSiteElements.js`)

```js
// Inside createRealSiteElementsSystem() -> Section 1 (racingGroup)
const [wx, wz] = trackToWorld(260, OVAL_SPEC.cz + OVAL_SPEC.rInner - 1.2);
const wy = sampleTerrainHeight(wx, wz);
const postGroup = new THREE.Group();
postGroup.position.set(wx, wy, wz);
postGroup.rotation.y = TRACK_ROTATION;

addBox(postGroup, [0.09, 1.75, 0.09], [0, 0.88, 0], whitePaintMat, null, false);
const boardTex = makeDistancePostTexture('300');
const boardMat = new THREE.MeshStandardNodeMaterial({ map: boardTex, roughness: 0.45 });
const sign = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.46, 0.06), [
  whitePaintMat, whitePaintMat, whitePaintMat, whitePaintMat, boardMat, boardMat,
]);
sign.position.set(0, 1.85, 0);
sign.castShadow = false; // Keep shadow casters below 400 budget
postGroup.add(sign);
racingGroup.add(postGroup);
```

### C. Dec 19 Slatted Timber A-Frame Steeplechase Jump & Brush Hurdle (`src/world/realSiteElements.js`)

```js
// Inside Section 1D (hurdleDefs): contrast solid A-frame vs vaultable brush hurdle
if (hd.style === 'aframe') {
  addBox(hg, [1.85, 1.38, 2.35], [0, 0.69, 0], weatheredOakMat);
  addBox(hg, [2.45, 0.14, 2.30], [-1.85, 0.74, 0], weatheredOakMat, [0, 0, 0.56]);
  addBox(hg, [2.45, 0.14, 2.30], [1.85, 0.74, 0], weatheredOakMat, [0, 0, -0.56]);
  // Signature red-and-white striped diagonal wing poles meeting at peak (front & rear faces)
  const poleGeoDiag = new THREE.CylinderGeometry(0.068, 0.068, 0.72, 8);
  for (const fz of [-1.22, 1.22]) {
    for (const sx of [-1, 1]) {
      for (let seg = 0; seg < 4; seg++) {
        const t = (seg + 0.5) / 4;
        const segMesh = new THREE.Mesh(poleGeoDiag, seg % 2 === 0 ? redPaintMat : whitePaintMat);
        segMesh.position.set(sx * THREE.MathUtils.lerp(0.18, 2.92, t), THREE.MathUtils.lerp(2.05, 0.34, t), fz);
        segMesh.rotation.z = sx * 1.01;
        segMesh.castShadow = true;
        hg.add(segMesh);
      }
    }
  }
  registerCollider(hd.x, hy + 0.85, hd.z, 5.4, 1.7, 2.5, hd.yaw); // Solid (not vaultable)
} else {
  // Sloped birch-brush hurdle with flared white wings — tagged vaultable for Spacebar parkour!
  addBox(hg, [hd.w, 0.56, 0.65], [0, 0.28, 0], weatheredOakMat);
  addBox(hg, [hd.w - 0.15, 0.92, 0.58], [0, 0.88, -0.06], brushHedgeMat, [-0.22, 0, 0]);
  addBox(hg, [hd.w + 0.2, 0.14, 0.12], [0, 0.44, 0.42], whitePaintMat);
  registerCollider(hd.x, hy + 0.65, hd.z, hd.w + 1.0, 1.3, 0.9, hd.yaw, { vaultable: true });
}
```

### Reference Coordinate Anchors

| Prop | Coordinate Frame | Position / Parameters | Collider Mode |
| --- | --- | --- | --- |
| Outer *Zielpfosten* | `towerToWorld` | `(0.0, -24.1)`, disc `r = 0.46 m` at `y = 4.18` | Solid box `0.5 × 3.0 × 0.5` |
| Inner *Zielspiegel* | `towerToWorld` | `(0.0, -47.7)`, mirror pitch `-0.07 rad` | Solid box `0.6 × 3.0 × 0.5` |
| Overhead Gantry | `trackToWorld` | `(126.0, -36.0)`, span `9.0 m`, height `4.62 m` | Twin pillar boxes (`z = ±4.4`) |
| Grandstand Monitors | `towerToWorld` | `bayIdx ∈ [1, 4, 7, 10]`, `lz = -2.22`, `y = +3.72` | None (overhead) |
| Twin-Tube Rails | `OVAL_SPEC` | `rOuter = 148`, `rInner = 124`, `rSandOuter = 155` | `vaultable: true` (`sy = 1.12`) |

## 5. Domain Pitfalls & Guardrails

- **Flat square rails break realism**: Always retain cylindrical twin-tube PVC geometry (`CylinderGeometry(0.052, ...)` + `railRungMesh`) — flat single-bar rails fail documentary parity with Dec 19 footage (Ledger `#4`).
- **Crossing gaps must stay open**: Preserve `centralTowerCrossing`, `publicPathGap` (Flatterweg), and `innerRailGap` (Golf Driving Range west opening) so visitors, cyclists, and golf shots never hit invisible walls.
- **Double-barrier clearance**: When placing sponsor boards or inner props near `rInner`, maintain `>= 0.65 m` spacing and flag low hurdles `vaultable: true` so `worldPhysics.js` double-barrier vault extension lands cleanly past both.
- **Multi-material boxes skip `batchStaticMeshes`**: `batchStaticMeshes` intentionally ignores meshes with `Array.isArray(node.material)`. Keep multi-material signs minimal (`<= 12` distance/track boards) or place a single `PlaneGeometry` face on a batched box backing.
- **Dusk emissive tuning**: Drive `oddsScreenMat.emissiveIntensity` inside `updateFromWeather(state)` (`0.35 + duskGlow * 0.85`) rather than high constant emissive so sunlit colonnades stay natural.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf gates**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` errors, `0` warnings, meshes `<= 1800`, shadow casters `<= 400`, tris `<= 4.5M`.
2. **Targeted WebGPU visual checks** via `window.__galoppWorld`:
   - **Zielpfosten & Zielspiegel alignment**: `window.__galoppWorld.teleportPlayer(-12, -26, -1.4)` — confirm twin-tube rails, red/white target disc, mirror housing, and tower crossing gap have zero floating posts or z-fighting.
   - **Steeplechase A-frame & brush hurdle**: `window.__galoppWorld.teleportPlayer(58, -148, -1.3)` — verify timber ramp seating, striped diagonal wing poles, and Spacebar vault clearance on brush hurdles.
   - **Grandstand colonnade details (dusk check)**: `window.__galoppWorld.jumpToMinute(1200)` + `window.__galoppWorld.teleportPlayer(10, -8, 2.9)` — inspect concrete entry stairs, horn speaker, and softly glowing odds monitors.
3. **Telemetry sanity**: Check `window.__galoppWorld.getTelemetry().vaultableFenceCount` remains populated and `realSiteColliders` matches expected delta.
4. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/realSiteElements.js,src/world/terrain.js"
   ```
