---
name: optical-lookdev
description: >-
  Physically-based WebGPU/TSL look-development and cinema-optics stack for
  Galopprennbahn Bremen. Use when elevating flat or CG-looking scenes, authoring
  TSL surface shaders, tuning lighting/shadows/IBL/ray-traced reflections/SSGI,
  adding subsurface translucency, volumetric media, velocity optics, or filmic grading.
---

# Optical Look-Development & Cinema Rendering Stack

Replace vague aesthetics ("make it look real") and uncoupled shader buzzwords with a **coupled**, **energy-conserving**, **scene-referred** WebGPU/TSL rendering discipline grounded in Galopprennbahn Bremen's live engine.

## Look-Dev Execution Loop

1. **Diagnose from live WebGPU frames first.**
   Capture baseline screenshots across contrasting lighting regimes with [`scripts/lookdev_matrix.mjs`](./scripts/lookdev_matrix.mjs) (or targeted `window.__galoppWorld.setCinemaCamera` / `teleportPlayer` shots) and inspect every PNG via `read_file`. Query `node scripts/ledger.mjs --domain rendering --last 6` and `--domain world --last 6` to recall past optical pitfalls.
2. **Classify symptoms into physical tiers.**
   Open [`references/diagnostic-anti-slop-matrix.md`](./references/diagnostic-anti-slop-matrix.md) when a frame reads flat, plastic, milky, tiled, floating, shimmering, or incoherent across weather states. Map every visual defect to its physical root cause before editing shaders.
3. **Load only the target branch reference(s).**
   Follow the 4-tier optical routing table below so edits stay physically coupled without dragging irrelevant shader theory into context. For raw site photo/footage extraction use `field-to-world`; for draw-call/GLB/FPS profiling use `webgpu-perf-budget`; for character/cycling IK and Steadicam blocking use `kinematics-and-camera`; to dispatch narrow single-file specialists use `realism-subagents`.
4. **Author coupled, budget-safe TSL upgrades.**
   - Keep every optical change inside single-pass 3-target MRT (`output`, `normalView`, packed `vec4(roughness, metalness, clearcoat, 1)`), zero hot-loop allocations, and `balanced`/`high`/`ultra` + `RT off/low/high` tier scaling.
   - Propagate climate/time drivers (`wetness`, `rainStrength`, `snowCover`, `frost`, `iceStrength`, `daylight`, `goldenHour`, `overcast`, `windSpeed`, `rtLevel`) in lockstep across every affected surface, sky, reflection, and particle pass.
   - Respect physical ceilings: matte natural albedos clamped `<= 0.895`, white-balanced `meanRgb` texture normalization, **zero-UV** world-space normal transforms on terrain/roads/LoD2 architecture, single-lobe dielectric liquid water (`clearcoat = 0`), and `0.0` daytime bloom strength.
5. **Verify multi-condition with Descartes' Razor & log findings.**
   - Run `npm run build` (`exit 0`) and `npm run audit:perf` (all 5 budget gates PASS: `<= 1800` meshes, `<= 400` shadow casters, `<= 4.5M` tris, `0` errors, `0` warnings).
   - Re-run [`scripts/lookdev_matrix.mjs`](./scripts/lookdev_matrix.mjs) across the affected preset(s) and visually compare before/after PNGs across **multi-condition** states (clear noon, golden hour, rain/wet, winter snow/ice, dusk volumetric) via `read_file`.
   - Record calibrated constants, trade-offs, and optical pitfalls in `docs/DEV_LEDGER.jsonl` via `node scripts/ledger.mjs add ...`.

## 4-Tier Coupled Optical Stack (Branch Pointers)

| Tier | Physical Scope | Codebase Anchors | Load Reference When Editing |
| --- | --- | --- | --- |
| **I. Surface Micro-Geometry & BSDFs** | **Aperiodic** 3-scale weathering, `meanRgb` white-balancing, **zero-UV** Whiteout/world normals, distance specular AA, unpacked GGX bands, Lekner-Dorf porous wetness & capillary rims, multi-lobe clearcoat/sheen | `src/engine/pbrTextures.js`, `src/world/terrain.js`, `src/world/roadsAndPlaces.js`, `src/world/gltfAssets.js` | [`references/surface-bsdf-stochasticity.md`](./references/surface-bsdf-stochasticity.md) |
| **II. Radiative Transport, Shadows, RT & Subsurface** | 53.07° N ephemeris, Preetham/Chappuis/HG sky, dynamic PMREM IBL, altitude-adaptive CSM, MRT luminance-gated AO & bilateral SSGI, half-res SSR + binary bisection + sky fallback, 3-regime translucency / Beer-Lambert water / ice glints | `src/world/atmosphere.js`, `src/engine/renderer.js`, `src/engine/rayTracing.js`, `src/world/terrain.js`, `src/world/nature.js` | [`references/radiative-transport-lighting.md`](./references/radiative-transport-lighting.md) |
| **III. Participating Media, Velocity & Filmic Optics** | Persistent GPU wake fields, pooled surface-matched ejecta, horizon-matched aerial perspective, Fresnel/depth-softened volumetric beams, 180° perceptual velocity optics, **scene-referred** HDR halation, ACES, S-curve, multiplicative split-tone & TPDF grain | `src/engine/renderer.js`, `src/world/projection.js`, `src/world/nature.js`, `src/world/bicycle.js`, `src/engine/cameraRig.js` | [`references/participating-media-cinema-optics.md`](./references/participating-media-cinema-optics.md) |
| **IV. Coherence, Value Hierarchy & Anti-Slop QA** | Visual symptom → root-cause lookup, cross-system weather coherence bus, depth-plane value separation & seam destruction, next-frontier WebGPU TSL upgrades, tier/budget contracts | All rendering & world modules + `src/data/weather.js`, `src/game/debugApi.js` | [`references/diagnostic-anti-slop-matrix.md`](./references/diagnostic-anti-slop-matrix.md) |

## Quick Multi-Condition Capture

```bash
# Capture 5 contrasting lighting/weather regimes at a verified Bremen look-dev anchor
node .agents/skills/optical-lookdev/scripts/lookdev_matrix.mjs \
  --preset ostsee --tier ultra --rt high --out /tmp/lookdev_ostsee
```

Presets: `tower`, `ostsee`, `road`, `grandstand`, `pov`, or custom `--pos "wx,wz,yaw"`. Inspect generated PNGs + `report.json` before declaring any look-dev pass complete.

## Completion Criteria

Every targeted optical defect is fixed at its physical layer without regressing contrasting weather/time regimes, passes `npm run build` and all 5 `npm run audit:perf` gates with `0` console errors/warnings, is visually confirmed via before/after WebGPU Chromium PNGs, and is logged in `docs/DEV_LEDGER.jsonl`.
