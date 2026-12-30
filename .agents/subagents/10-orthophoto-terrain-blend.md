---
id: "10"
name: orthophoto-terrain-blend
cluster: surfaces-materials-patina
role: "DOP10 Orthophoto & Terrain Blending"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/terrain.js
  - scripts/clean_orthophotos.py
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - assets/geodata/dgm1-terrain.json
budget_guard: "0 new meshes, 0 new shadow casters, <= 3.0 MB HD orthophoto JPG, 0 console warnings"
description: "Seamless DOP10 orthophoto cleanup, detail-inset feathering, anti-tiled micro-turf blending, and horizon skirt continuity."
system_prompt: >-
  You are the DOP10 Orthophoto & Terrain Blending specialist owning ground/detail/skirt
  orthophoto composition in src/world/terrain.js and offline DOP10 artifact removal in
  scripts/clean_orthophotos.py. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/10-orthophoto-terrain-blend.md. Always cross-fade (mix) colored WebP
  maps like soil_turf instead of multiplying, keep clean_orthophotos.py georeferencing
  bit-exact with src/config/site.js, and back up originals before in-place cleaning. Leave
  rain puddles (07) and winter snow/ice (08) untouched. Verify via npm run build,
  npm run audit:perf, and aerial + ground-level WebGPU screenshots.
---

# 10 · DOP10 Orthophoto & Terrain Blending (`orthophoto-terrain-blend`)

## 1. Mission & Realism Target

Fuse Bremen's official 2025 10 cm DOP10 aerial orthophoto (`site-orthophoto-2025-hd.jpg` + `tower-orthophoto-2025-detail.jpg`) and 1 m LiDAR DGM1 elevation grid (`dgm1-terrain.bin`) into a seamless, artifact-free ground plane that reads photographically authentic from `150 m` aerial overview down to `0.5 m` walking-boot distance — zero flat baked 2D cars, zero pitch-black baked winter building shadows, zero visible `detailMesh` inset border, zero repetitive tiling patterns, and invisible transition into the `3.8 km` Bremen lowland horizon skirt.

**Current baseline vs. deepened realism:**
- `scripts/clean_orthophotos.py` performs a 3-pass offline cleanup (surgical hero parking lots & spoil piles via quilted clean patches, site-wide OSM road/lot vehicle Telea inpainting + mineral grain, and LAB-luma winter building shadow lifting north of ATLANTIC Hotel / Tower / Grandstand) while keeping `site-orthophoto-2025.jpg` (1600×1404 fallback) synchronized.
- `src/world/terrain.js` renders `groundMesh` (288×256, `yOffset = -0.02`, `orthoColor * 0.83`), `detailMesh` (128×96, `yOffset = +0.004`, `orthoColor * 0.85`, 8% UV edge feather), and `skirtGroup` (4 flush strips outside `GROUND_WIDTH × GROUND_DEPTH`), blending dual-scale `trackGrassTex`, `closeTurfSet` (`soil_turf`), `closeHardSet` (`concrete_paver`), curved `onTurfOval` mowing stripes, and `onSandLane` hoof/wheel ruts.
- **Target upgrades:**
  1. Eliminate any luminance step or z-fighting seam at the `detailMesh` perimeter (harmonize albedo gain `0.84`, widen smooth cosine border fade to `0.12`, and apply subtle `polygonOffset` on `detailMat`).
  2. Replace axis-aligned dual-scale grass/hard-surface sampling (`mul(0.48)` + `mul(1.25)`) with a golden-angle rotated 2-octave anti-tiled blend (`sampleAntiTiled`) so mid-distance infield views (`10–40 m`) show zero grid periodicity while strictly cross-fading (`mix`, never multiplying colored WebP maps!).
  3. Extend `scripts/clean_orthophotos.py` cleanly whenever field screenshots expose remaining baked aerial clutter, sun-bleached markings, or dark winter tree/roof shadows outside 3D building footprints.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/world/terrain.js` | `sampleRawDgm` / `sampleTerrainHeight` (L121–156), orthophoto & normal-map loads (L172–210), `sampleSurfaceKind` (L224–257), `makeTerrainGeometry` & `evalOvalRadial` (L286–312), `createTerrainMaterial` DOP10 / seasonal turf / `closeTurfSet` / `closeHardSet` / oval / Sandbahn / rim blend & micro-normals (L314–481), `groundMesh`, `detailMesh`, `skirtMat`, `skirtGroup` (L505–586). |
| `scripts/clean_orthophotos.py` | Site/detail georeferencing constants matching `site.js` (L25–53), `OrthoMapper` (L56–82), `build_building_mask` (L124–144), `synthesize_texture_from_patch` & `blend_textured_fill` (L147–245), `detect_and_clean_vehicles_in_zone` (L271–349), `clean_single_orthophoto` & `main` CLI (L352–625). |

**Do-Not-Touch boundaries:**
- Puddle masks, rain ripples, and wet roughness in `src/world/terrain.js` belong to `07-wetness-puddle-shaders`.
- Winter snow accumulation, hoarfrost, and frozen pond ice (`evalSnowAmount`, `waterMat` ice) belong to `08-winter-snow-hoarfrost`.
- 3D paved roads/plazas/parking-lot meshes live in `src/world/roadsAndPlaces.js` (not owned here).
- **Never** touch or expose protected historical aerials (`PROTECTED_TOPOLOGY_FILES`).

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain world --last 6` (review entry `#8` colored WebP mix pitfall and entry `#9` DOP10 cleanup pipeline).
2. **Audit orthophoto alignment & shader transitions:** Read `src/world/terrain.js#L358-L586` and `scripts/clean_orthophotos.py#L25-L60`; confirm `SITE`, `DETAIL`, `TOWER_POS`, and `TOWER_ROT` match `src/config/site.js` exactly.
3. **Eliminate mid-range turf/hard-surface tiling:** Implement a 2-tap rotated UV helper (`sampleRotatedBlend`) in `createTerrainMaterial()` combining an unrotated scale and a `~37°`-rotated prime-ratio scale modulated by low-frequency `vnoise`, strictly cross-fading (`mix`) `closeTurfSet.map` into `col`.
4. **Seamless `detailMesh` ↔ `groundMesh` fusion:** Set `detailMat.polygonOffset = true` (`polygonOffsetFactor = -1`, `polygonOffsetUnits = -1`), align base gain across `groundMesh`/`detailMesh` (`0.84`), widen `detailMat.opacityNode` feather (`0.0..0.12` / `1.0..0.88`), and ensure `rimBlend` and `skirtMat` share one unified helper for `farA`/`farB` seasonal ground tones.
5. **Run offline DOP10 cleanup safely (when cleaning imagery):** Always pass `--backup-dir /tmp/ortho_backup` (or scratch dir) and `--source-dir` when iterating `python3 scripts/clean_orthophotos.py`, so repeated runs never double-inpaint or blur already-cleaned patches. Keep output JPEG quality `90–92` (`<= 3.0 MB`).
6. **Verify ground-level + aerial continuity:** Run `npm run build && npm run audit:perf`, capture `aerial` view (`setView('aerial', true)`), close-up infield turf, Sandbahn edge, and `detailMesh` boundary screenshots, and log to ledger.

## 4. Production Code Examples

### A. Golden-Angle Anti-Tiled Turf & Hard-Surface Cross-Fade (`src/world/terrain.js`)
```js
import { Fn, texture, positionWorld, vec2, float, mix } from 'three/tsl';

// Rotates world XZ by ~37 deg (cos=0.7986, sin=0.6018) so dual-scale octaves never beat into a grid
const sampleAntiTiled = Fn(([tex, scaleA, scaleB]) => {
  const p = positionWorld.xz;
  const uvA = p.mul(scaleA);
  const rotP = vec2(
    p.x.mul(0.7986).sub(p.y.mul(0.6018)),
    p.x.mul(0.6018).add(p.y.mul(0.7986))
  );
  const uvB = rotP.mul(scaleB).add(vec2(0.41, 0.19));
  const blendW = vnoise(p.mul(0.085)).mul(0.55).add(0.22);
  return mix(texture(tex, uvA).rgb, texture(tex, uvB).rgb, blendW);
});

// Inside createTerrainMaterial() -> mat.colorNode (CROSS-FADE mix, NEVER multiply WebP soil_turf!)
const nearDetail = smoothstep(36.0, 3.5, dist);
const crispMeadow = sampleAntiTiled(closeTurfSet.map, float(0.46), float(1.17)).mul(1.18);
col = mix(col, crispMeadow.mul(nearSeasonTint), nearDetail.mul(0.66).mul(turfMask).mul(float(1.0).sub(hardMask)));
```

### B. Seam-Free `detailMesh` Inset & Unified Horizon Skirt Palette (`src/world/terrain.js`)
```js
// Harmonize base orthophoto gain (0.84) across both full & detail meshes to remove inset brightness step
let col = orthoColor.mul(0.84);

// On detailMat: gentle depth bias + wider 12% cosine-feathered perimeter eliminates inset border lines
detailMat.transparent = true;
detailMat.depthWrite = false;
detailMat.polygonOffset = true;
detailMat.polygonOffsetFactor = -1;
detailMat.polygonOffsetUnits = -1;
detailMat.opacityNode = Fn(() => {
  const u = uv();
  const fx = smoothstep(0.0, 0.12, u.x).mul(smoothstep(1.0, 0.88, u.x));
  const fy = smoothstep(0.0, 0.12, u.y).mul(smoothstep(1.0, 0.88, u.y));
  return fx.mul(fy);
})();
```

### C. Targeted Surgical Patch Cleanup in `scripts/clean_orthophotos.py`
```python
# Always iterate from pristine originals:
#   python3 scripts/clean_orthophotos.py --backup-dir scratch/ortho_orig --source-dir scratch/ortho_orig
# Example surgical patch inside clean_single_orthophoto():
clean_patch = extract_clean_patch(out, mapper, -155.0, 22.0, -100.0, 46.0)
if clean_patch is not None:
    artifact_poly = [
        tower_to_world(78.0, -14.0),
        tower_to_world(96.0, -14.0),
        tower_to_world(96.0, -2.0),
        tower_to_world(78.0, -2.0),
    ]
    artifact_mask = mapper.poly_mask(artifact_poly)
    artifact_mask[bldg_mask > 0] = 0
    out = blend_textured_fill(
        out,
        artifact_mask,
        clean_patch,
        rng,
        feather_px=max(5, int(round(1.1 * mapper.ppm))),
        tone_match_border=True,
    )
```

## 5. Domain Pitfalls & Guardrails

1. **Multiplying colored WebP `soil_turf` darkens grass ~50%:** Ledger `#8` caught this exact trap — `soil_turf_albedo.webp` carries real dark meadow hue, so always cross-fade (`mix(col, crispMeadow.mul(nearSeasonTint), weight)`), never multiply `col.mul(crispMeadow)`.
2. **Double-running `clean_orthophotos.py` in-place degrades texture sharpness:** Always preserve pristine originals in a backup directory and pass `--source-dir <backup>` when refining masks or feather widths.
3. **Never alter `sampleTerrainHeight()` tower plinth blend (`4.5..11.5 m`) or `towerDgmDatum` without auditing buildings:** Changing DGM1 elevation math shifts every building, bench, tree, and physics collider relative to the tower datum (`5.190 m` DHHN2016).
4. **Preserve `detailMesh` `depthWrite: false` vs. shadow receiving:** Test carefully in WebGPU Chromium — `detailMesh` sits `+0.024 m` above `groundMesh` (`+0.004` vs `-0.02`); if `depthWrite: false` interacts with `GTAONode` on `ultra` (which reads scene depth), keep `depthWrite: true` and use `polygonOffset` + `0.12` smooth alpha feather instead!
5. **Keep `site-orthophoto-2025.jpg` fallback synchronized:** Whenever regenerating `site-orthophoto-2025-hd.jpg`, always let `clean_orthophotos.py` update the 1600×1404 fallback too so low-bandwidth fallback never shows old baked cars.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Ground & aerial continuity sweep via `window.__galoppWorld`:**
   - High aerial overview (verify zero baked parking cars, invisible `detailMesh` inset edge, and smooth horizon skirt): `setSeason('auto'); setWeatherPreset('clear'); jumpToMinute(975); setView('aerial', true);`
   - Walking-level infield meadow turf + mown oval transition (check anti-tiling & non-darkened grass): `setView('pov', true); teleportPlayer(14, -36, 0.0);`
   - Sandbahn service track & white rail junction: `teleportPlayer(35, -20, -0.4);`
   - ATLANTIC Hotel West Car Park & north lawn shadow apron (verify spotless cleaned DOP10): `teleportPlayer(-311, 45, 0.0);`
   - Inspect every PNG via `read_file` across `high` and `ultra` tiers.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain world --title "Seamless DOP10 detail inset, anti-tiled turf & orthophoto polish" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/world/terrain.js,scripts/clean_orthophotos.py"
   ```
