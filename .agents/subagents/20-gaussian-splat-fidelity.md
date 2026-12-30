---
id: "20"
name: gaussian-splat-fidelity
cluster: architecture-heritage-exhibition
role: "3D Gaussian Splat Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/splats.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - assets/splats/manifest.json
  - src/world/splats.js
budget_guard: "<=1800 meshes, 0 leaked GPU splat buffers on reload/clear, 0 console warnings"
description: "Own the native Three.js 0.187.0 WebGPU 3D Gaussian Splatting (3DGS) hybrid layer, SPZ/PLY/KSPLAT/SPLAT loaders, tower georeferencing, and shell blending in splats.js."
system_prompt: >-
  You are the 3D Gaussian Splat Specialist owning src/world/splats.js. On turn
  1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/20-gaussian-splat-fidelity.md before editing. Maintain the
  lazy-loaded Three.js 0.187.0 GaussianSplat hybrid layer anchored to
  architecture.tower, supporting .spz/.ply/.ksplat/.splat ingestion, COLMAP
  Y-down calibration, clean procedural shell toggling, renderOrder = 0
  compositing behind Muybridge glass/film, and complete GPU/blob disposal.
  Finish with npm run build, npm run audit:perf, screenshot inspection, and a
  ledger entry.
---

# 20 · 3D Gaussian Splatting Hybrid Fidelity (`gaussian-splat-fidelity`)

## 1. Mission & Realism Target

Maintain a seamless, production-ready **3D Gaussian Splatting (3DGS)** hybrid layer (`src/world/splats.js`) that lets photorealistic drone/photogrammetry captures of the Galopprennbahn Bremen Commentator Tower (`.spz`, `.ply`, `.ksplat`, `.splat`) replace the procedural concrete shell while keeping every interactive system 100% functional:

- **Automatic georeferencing**: `anchor` mounts inside `architecture.tower`, so any loaded splat inherits exact Bremen ETRS89/UTM positioning (`TOWER_POSITION`) and `-21.95°` heading (`TOWER_ROTATION`) with zero duplicate geo math.
- **Zero-friction ingestion & calibration**: Supports automatic manifest boot (`./assets/splats/manifest.json`), direct URL loading (`loadFromUrl`), and drag-and-drop / file-picker local preview (`loadFromFile`), exposing live transform calibration (`offsetX`, `offsetY`, `offsetZ`, `yawDeg`, `scale`, `flipY`, `hideProceduralShell`) and JSON export (`exportManifestJson`).
- **Clean optical compositing with Muybridge projection**: Sets `splat.renderOrder = 0` so transparent additive Muybridge rear-projection films (`renderOrder = 3`), volumetric beams (`renderOrder = 2`), and wet outer glazing (`renderOrder = 4`) composite cleanly over the splat without z-fighting or hiding the walkable `interior` or `rearStair`.
- **Zero boot cost & leak-free lifecycle**: `src/main.js` lazy-imports `src/world/splats.js` only when `assets/splats/manifest.json` has `enabled: true` or the user loads a splat file; `clearSplat()` guarantees full disposal of both `GaussianSplat` GPU buffers and `splatGeometry` while restoring `architectureSystem.setShellVisible(true)`.

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/world/splats.js` | Native Three.js `0.187.0` 3DGS imports | `1-6` | `GaussianSplat`, `SPZLoader`, `GaussianSplatPLYLoader`, `SPLATLoader`, `KSPLATLoader` |
| `src/world/splats.js` | `loaderForFilename` | `8-15` | Routes `.spz`, `.ply`, `.ksplat`, `.splat` and throws clear error on unsupported extensions |
| `src/world/splats.js` | `createSplatSystem`, `anchor`, `transform` | `17-37` | Tower-anchored group + default COLMAP `flipY: true` & `hideProceduralShell: true` state |
| `src/world/splats.js` | `applyTransform`, `clearSplat` | `44-66` | Applies calibrated TRS + `Math.PI` X-flip; toggles `architectureSystem.setShellVisible`; disposes GPU memory |
| `src/world/splats.js` | `loadFromUrl`, `loadFromFile`, `loadManifest` | `68-115` | Async loaders, `autoSort: true`, blob URL lifecycle (`URL.revokeObjectURL`), manifest hydration |
| `src/world/splats.js` | `updateTransform`, `exportManifestJson`, `getStatus`, `onChange` | `117-155` | Calibration patch API, shareable manifest serializer & UI status listeners |
| `assets/splats/manifest.json` | Manifest schema (read-only reference) | `1-14` | `{ enabled, name, url, transform: { offsetX..hideProceduralShell } }` |
| `src/main.js` | Lazy splat hydration & `#splatFileInput` (read-only context) | `253-286, 1154-1168` | Calls `createSplatSystem(architecture.tower, architecture)` & updates `dom.splatStatus` |

## 3. Step-by-Step Procedure

1. **Inspect current splat module & manifest**: Read `src/world/splats.js` (`1-156`) and `assets/splats/manifest.json`. Confirm no stale `three/addons` import paths broke across Three.js updates (`GaussianSplat`, `SPZLoader`, etc. in `0.187.0`).
2. **Guard GPU & memory hygiene**:
   - Always call `clearSplat()` before mounting a replacement splat so prior sorted index buffers and `splatGeometry` attributes are freed before allocating the next cloud.
   - Guard against concurrent overlapping `loadFromUrl` calls (race condition if a user drops two files rapidly) with a monotonic `loadToken` so stale async loads dispose their geometry cleanly instead of leaking into `anchor`.
   - Revoke `blob:` URLs cleanly after `loadAsync` resolves (or fails) instead of relying solely on long timers if the loader has already consumed the `ArrayBuffer`.
3. **Preserve projection & weather harmony**:
   - Keep `splat.renderOrder = 0` and never toggle `architecture.interior` or `architecture.rearStair` — only `architectureSystem.setShellVisible(!transform.hideProceduralShell)`.
   - When adding optional weather/time-of-day exposure adaptation (`updateFromWeather(state)`), keep it backward-compatible and safe when `activeSplat === null` (no-op fast return).
4. **Validate manifest schema & error UX**: Keep `exportManifestJson()` 1:1 aligned with `loadManifest()` keys (`enabled`, `name`, `url`, `transform`), clamp extreme calibration values (`scale > 0.01`), and never log noisy warnings when `manifest.json` has `enabled: false`.

## 4. Production Code Examples

### A. Race-Safe Async Splat Loading with Guaranteed GPU Disposal (`src/world/splats.js`)

```javascript
// Add monotonic loadToken inside createSplatSystem() (src/world/splats.js:35-92)
// Prevents overlapping drag-and-drop loads from leaking GPU buffers or mounting stale splats
let loadToken = 0;

async function loadFromUrl(url, displayName = null, presetTransform = null) {
  const token = ++loadToken;
  const name = displayName || url.split('/').pop() || 'scene.spz';
  const loader = loaderForFilename(name);
  const geometry = await loader.loadAsync(url);

  // If a newer load or clearSplat() superseded this request, dispose immediately
  if (token !== loadToken) {
    geometry.dispose?.();
    return null;
  }

  clearSplat();
  const splat = new GaussianSplat(geometry, { autoSort: true });
  splat.name = `3DGS: ${name}`;
  splat.renderOrder = 0;
  splat.frustumCulled = true;

  if (presetTransform && typeof presetTransform === 'object') {
    Object.assign(transform, presetTransform);
    transform.scale = Math.max(0.01, Number(transform.scale) || 1);
  }

  activeSplat = splat;
  activeMeta = {
    name,
    count: geometry.getAttribute('position')?.count || 0,
    source: url.startsWith('blob:') ? 'Local file' : url,
  };
  anchor.add(splat);
  applyTransform();
  emit();
  return activeMeta;
}
```

### B. Tower-Alignment Calibration Helpers & Bounding-Box Auto-Grounding (`src/world/splats.js`)

```javascript
// Optional helper inside createSplatSystem() to snap a newly captured tower splat flush to y = 0
// in towerLocal coordinates (useful after photogrammetry/COLMAP import)
function autoGroundSplat() {
  if (!activeSplat) return getStatus();
  activeSplat.updateMatrixWorld(true);
  const posAttr = activeSplat.splatGeometry?.getAttribute?.('position');
  if (!posAttr || posAttr.count === 0) return getStatus();

  let minY = Infinity;
  let maxY = -Infinity;
  const flipSign = transform.flipY ? -1 : 1;
  const stride = Math.max(1, Math.floor(posAttr.count / 12000));
  for (let i = 0; i < posAttr.count; i += stride) {
    const ly = posAttr.getY(i) * flipSign * transform.scale;
    if (ly < minY) minY = ly;
    if (ly > maxY) maxY = ly;
  }
  if (Number.isFinite(minY)) {
    transform.offsetY = -minY;
    applyTransform();
    emit();
  }
  return getStatus();
}
```

### C. Safe Day/Dusk Atmospheric Tint Hook for Photogrammetry Splats (`src/world/splats.js`)

```javascript
// Non-allocating weather tinting hook (safe no-op when no splat is loaded)
const tmpSplatTint = new THREE.Color(0xffffff);
const SPLAT_DUSK_TINT = new THREE.Color(0x526274);
const SPLAT_DAY_TINT = new THREE.Color(0xffffff);

function updateFromWeather(state) {
  if (!activeSplat || !state) return;
  const mat = activeSplat.material;
  if (!mat || !mat.color) return;
  // Photogrammetry captures bake daytime lighting; gently attenuate luminance at dusk/night
  // so the 3DGS tower blends with the Preetham twilight sky and glowing Muybridge windows!
  const dayFactor = THREE.MathUtils.clamp(state.daylight ?? 0.5, 0.0, 1.0);
  tmpSplatTint.copy(SPLAT_DUSK_TINT).lerp(SPLAT_DAY_TINT, THREE.MathUtils.smoothstep(dayFactor, 0.05, 0.72));
  mat.color.copy(tmpSplatTint);
}
```

## 5. Domain Pitfalls & Guardrails

- **Never bundle `.spz`/`.ply` test captures inside `src/` or eagerly import `splats.js` at boot**: Keeping `splats.js` dynamically imported from `src/main.js` keeps initial JS parse time low when `manifest.json` is disabled (`enabled: false`).
- **Keep `flipY: true` as the default**: Most COLMAP, Nerfstudio, PostShot, and Brush 3DGS exports use OpenCV Y-down camera coordinates; flipping `rotation.x = Math.PI` prevents upside-down towers on first drop.
- **Avoid `clearSplat()` leaking `architectureSystem.setShellVisible(false)`**: Always restore `architectureSystem.setShellVisible(true)` in both `clearSplat()` and the `!activeSplat` guard of `applyTransform()`, and increment `loadToken` inside `clearSplat()` so an in-flight load cannot silently hide the shell afterward.
- **Preserve `.spz` as primary format**: Niantic/Scaniverse `.spz` achieves ~10× smaller downloads than raw `.ply` with equivalent visual fidelity; always list `.spz` first in `loaderForFilename` and `exportManifestJson`.
- **Zero console warnings when manifest is inactive**: `loadManifest()` returns `null` silently whenever `!manifest?.enabled || !manifest?.url`; never emit `console.warn` on normal disabled state.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime verification via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **Default disabled-manifest baseline**: Confirm `window.__galoppWorld.getTelemetry().lazyModules.splats === false` on boot with `0` console errors and `0` console warnings, and `architecture.exteriorShellGroup.visible === true`.
   - **Live synthetic `.splat` / `.ply` smoke test in browser console**: Trigger the archive `#splatFileInput` or dynamically invoke `splats.loadFromFile(new File([...], 'test.splat'))`, verify `splats.getStatus().loaded === true`, test `splats.updateTransform({ offsetY: 0.2, yawDeg: 5, hideProceduralShell: false })`, confirm `splats.exportManifestJson()` parses cleanly, then call `splats.clearSplat()` and confirm procedural tower shell restores cleanly with `0` console errors.
   - **Optical compositing check**: With a splat loaded and `jumpToMinute(1200)`, inspect `setView('audience')` screenshot to verify Muybridge projection films (`renderOrder = 3`) and outer wet glass (`renderOrder = 4`) render cleanly in front of `splat` (`renderOrder = 0`).
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/splats.js"
   ```
