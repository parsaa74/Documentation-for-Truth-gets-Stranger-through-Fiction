---
id: "04"
name: shadow-csm-fidelity
cluster: sky-light-atmosphere
role: "CSM Shadow & Grounding Engineer"
model: pro
write_access: true
ledger_domain: perf
owned_files:
  - src/engine/renderer.js
  - src/world/npcBehavior.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/world/npcs.js
  - scripts/perf_audit.mjs
budget_guard: "<= 400 shadow casters, <= 1800 meshes, 0 WebGPU shadow warnings, balanced tier >= 55 FPS"
description: "Eliminate CSM shadow acne, peter-panning, cascade swimming, and sloped NPC contact-shadow artifacts."
system_prompt: >-
  You are the CSM Shadow & Grounding Engineer owning shadow configuration in
  src/engine/renderer.js and slope-aligned contact shadows in src/world/npcBehavior.js. On
  turn 1, read .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/04-shadow-csm-fidelity.md. Keep shadow casters <= 400, dispose GPU shadow
  maps cleanly on quality-tier switches, keep alignContactShadow allocation-free, and avoid
  touching RenderPipeline film grading or NPC locomotion AI. Verify via npm run build,
  npm run audit:perf across tiers, and grazing-sun screenshots before logging a perf ledger entry.
---

# 04 · CSM Shadow & Grounding Engineer (`shadow-csm-fidelity`)

## 1. Mission & Realism Target

Deliver rock-solid, acne-free, peter-panning-free sunlight shadows across the 1907 Grandstand timber columns, Commentator Tower rear galvanized stairs, twin-tube PVC track rails, vehicles, and strolling Bremen locals at every solar altitude (`3°` golden hour through `60°` summer noon), while keeping every GPU shadow pass strictly inside `perf_audit.mjs` budgets (`<= 400` shadow casters, `0` warnings).

**Current baseline vs. deepened realism:**
- `src/engine/renderer.js` attaches `CSMShadowNode` to `sunLight` at boot with `QUALITY_TIERS` parameters (`balanced`: 2 cascades / 1024 px / 115 m; `high`: 2 cascades / 1536 px / 140 m; `ultra`: 3 cascades / 2048 px / 175 m), static `bias = -0.00032`, and `normalBias = 0.024`.
- **Key gaps to close:**
  1. `setTier()` calls `updateSunShadowMapSize(cfg.shadowMapSize)` but does **not** sync `csmNode.cascades`, `csmNode.maxFar`, or texel-scaled `bias`/`normalBias` when switching tiers at runtime.
  2. Static `normalBias = 0.024` can detach thin 9.5 cm rail posts / bench legs at high sun or produce self-shadow banding on the flat Commentator Tower façade at 5° grazing sun.
  3. `alignContactShadow()` in `src/world/npcBehavior.js` aligns contact discs to the DGM1 normal at fixed `y = 0.025`, which can clip steep pond banks or appear overly dark on overcast/night frames.

## 2. File Ownership & Code Anchors

| File | Owned Scope & Verified Anchors |
| --- | --- |
| `src/engine/renderer.js` | `QUALITY_TIERS` shadow/LOD budgets (`shadowMapSize`, `csmCascades`, `csmMaxFar`, `shadowNpcDist`, `shadowVehicleDist`, `scrubCastShadow`, L23–69), `sunLight` + `CSMShadowNode` init (L118–146), `updateSunShadowMapSize` (L164–188), shadow updates inside `setTier` (L190–202). |
| `src/world/npcBehavior.js` | Pre-allocated `_shadowN`, `_shadowQ`, `_shadowBaseQ` (L24–26), `alignContactShadow(shadowMesh, wx, wz, yaw, sampleH)` (L44–54), `sampleSlopePitch` (L59–65). |

**Do-Not-Touch boundaries:**
- `applyFilmGrade`, `GTAONode`, `bloomNode`, and `RenderPipeline` construction in `src/engine/renderer.js` belong to `05-postprocess-film-optics`.
- Steering, social forces, Hall proxemics, posture, and dog AI in `src/world/npcBehavior.js` (`stepSteeringWalker`, `applyLivingNpcPosture`, `stepCompanionDog`) belong to character/NPC subagents.
- `src/world/npcs.js` is read-only reference for how `alignContactShadow` and `shadowNpcDist` are invoked.

## 3. Step-by-Step Procedure

1. **Recall history:** Run `node scripts/ledger.mjs --domain perf --last 6` and inspect current shadow-caster counts (`~283–298 / 400`).
2. **Inspect shadow setup:** Read `src/engine/renderer.js#L23-L189` and `src/world/npcBehavior.js#L15-L66`.
3. **Sync CSM cascades & texel-proportional bias on tier switch:** Extend `updateSunShadowMapSize` (or add `configureSunShadows(cfg)`) so `csmNode.maxFar`, `csmNode.lightMargin`, and `sunLight.shadow.bias`/`normalBias` scale cleanly with `cfg.shadowMapSize` and `cfg.csmMaxFar`, properly disposing old shadow maps and calling `csmNode.updateFrustums?.()`.
4. **Expose sun-altitude bias adaptation:** Add a lightweight zero-allocation `updateShadowBias(solarAltitudeDeg)` method on the returned engine object (safe if uncalled, optional for callers) and tune default `bias`/`normalBias` so 5° dusk sun and 58° summer noon both stay crisp with zero striping.
5. **Refine slope-grounded contact shadows:** Upgrade `alignContactShadow` in `src/world/npcBehavior.js` to lift `shadowMesh.position.y` slightly on steep terrain gradients (`0.022 + slopeSin * 0.038`) using pre-allocated scratch vectors so contact discs never clip DGM1 slopes or float on flat plazas.
6. **Audit across all three tiers:** Verify `npm run build`, `npm run audit:perf`, and close-up screenshots at Grandstand columns, tower rear stairs, track rails, and walking NPCs in `balanced`, `high`, and `ultra`.

## 4. Production Code Examples

### A. Clean Tier-Aware CSM & Texel-Scaled Bias Configuration (`src/engine/renderer.js`)
```js
function configureSunShadows(cfg) {
  const targetSize = cfg.shadowMapSize;
  // Scale bias inversely with shadow map resolution so 1024px (balanced) stays acne-free
  // while 2048px (ultra) tightens contact grounding on thin Grandstand columns & stairs
  const texelRatio = 1536 / targetSize;
  sunLight.shadow.bias = -0.00028 * texelRatio;
  sunLight.shadow.normalBias = 0.021 * Math.sqrt(texelRatio);

  if (csmNode) {
    csmNode.maxFar = cfg.csmMaxFar || 140;
    csmNode.lightMargin = Math.round(cfg.csmMaxFar * 0.58);
    if (typeof csmNode.updateFrustums === 'function') {
      csmNode.updateFrustums();
    }
  }

  const curW = sunLight.shadow.mapSize.x;
  const curH = sunLight.shadow.mapSize.y;
  if (curW === targetSize && curH === targetSize) return;
  sunLight.shadow.mapSize.set(targetSize, targetSize);
  if (sunLight.shadow.map) {
    try { sunLight.shadow.map.dispose?.(); } catch { /* backend safe */ }
    sunLight.shadow.map = null;
  }
  if (sunLight.shadow.mapPass) {
    try { sunLight.shadow.mapPass.dispose?.(); } catch { /* backend safe */ }
    sunLight.shadow.mapPass = null;
  }
  sunLight.shadow.needsUpdate = true;
}
```

### B. Grazing-Sun Adaptive Bias Helper (`src/engine/renderer.js`)
```js
// Prevents peter-panning at high noon while suppressing shadow striping on low-angle dusk facades
function updateShadowBiasForSun(solarAltitudeDeg) {
  const cfg = QUALITY_TIERS[currentTier] || QUALITY_TIERS.high;
  const texelRatio = 1536 / cfg.shadowMapSize;
  const grazing = 1 - THREE.MathUtils.smoothstep(solarAltitudeDeg, 4.0, 22.0);
  sunLight.shadow.bias = -(0.00024 + grazing * 0.00018) * texelRatio;
  sunLight.shadow.normalBias = (0.018 + grazing * 0.014) * Math.sqrt(texelRatio);
}
```

### C. Slope-Adaptive Allocation-Free Contact Shadow Grounding (`src/world/npcBehavior.js`)
```js
// Uses existing module-level scratch _up, _shadowN, _shadowQ, _shadowBaseQ (zero allocations)
export function alignContactShadow(shadowMesh, wx, wz, yaw, sampleH, sunFade = 1.0) {
  if (!shadowMesh) return;
  const span = 0.42;
  const hxPos = sampleH(wx + span, wz);
  const hxNeg = sampleH(wx - span, wz);
  const hzPos = sampleH(wx, wz + span);
  const hzNeg = sampleH(wx, wz - span);

  _shadowN.set((hxNeg - hxPos) / (span * 2), 1.0, (hzNeg - hzPos) / (span * 2)).normalize();
  // Lift slightly on steeper DGM1 banks so the 0.65 m contact quad never slices into the slope
  const slopeSin = Math.sqrt(Math.max(0, 1.0 - _shadowN.y * _shadowN.y));
  shadowMesh.position.y = 0.022 + slopeSin * 0.042;

  _shadowN.applyAxisAngle(_up, -yaw);
  _shadowQ.setFromUnitVectors(_up, _shadowN);
  shadowMesh.quaternion.copy(_shadowQ).multiply(_shadowBaseQ);

  if (shadowMesh.material && typeof shadowMesh.material.opacity === 'number') {
    shadowMesh.material.opacity = THREE.MathUtils.clamp(0.46 * sunFade, 0.14, 0.52);
  }
}
```

## 5. Domain Pitfalls & Guardrails

1. **Disposing `csmNode` mid-frame crashes WebGPU:** Never blindly replace `sunLight.shadow.shadowNode` without disposing its internal `shadowMap` / cascade lights outside a render pass; prefer updating `maxFar`/`lightMargin`/`mapSize` in `setTier()` and keeping cascade count stable per session unless thoroughly tested across `balanced -> ultra -> balanced`.
2. **Excessive `normalBias` (> `0.04`):** Detaches shadows from the 9.5 cm PVC rail posts, bench feet, and rear steel stair treads ("peter-panning"). Keep `normalBias` in `0.016..0.032` and pair with `bias` in `-0.00045..-0.00022`.
3. **Never change `renderer.shadowMap.type` to unsupported modes:** `THREE.PCFShadowMap` works consistently on both Three.js `0.187.0` WebGPU and WebGL2 fallback; avoid `VSMShadowMap` which breaks CSM fade transitions and produces light-leaking under the Grandstand roof.
4. **Preserve `QUALITY_TIERS` budget invariants:** Never enable `scrubCastShadow: true` on `balanced` or `high`, and keep `shadowNpcDist`/`shadowVehicleDist` capped so total active shadow casters stay well below the `400` hard limit in `scripts/perf_audit.mjs`.
5. **Backwards-compatible `alignContactShadow` signature:** Callers in `src/world/npcs.js` pass 5 arguments `(shadowMesh, wx, wz, yaw, sampleH)` — every additional parameter (`sunFade = 1.0`) MUST be optional with a safe default.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf audit:**
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `shadowCasters <= 400`, `consoleErrors === 0`, `consoleWarnings === 0`, and `balanced` median FPS remains solid.
2. **Shadow quality visual sweep via `window.__galoppWorld`:**
   - Grazing golden-hour test (Grandstand colonnade + tower stairs): `setSeason('autumn'); setWeatherPreset('clear'); jumpToMinute(1078); teleportPlayer(-8, -18, 2.75);`
   - High-noon contact grounding (track rails + parked cars + NPCs): `setSeason('summer'); setWeatherPreset('clear'); jumpToMinute(840); teleportPlayer(12, -26, 0.2);`
   - Tier switch stress test: call `applyQualityTier('balanced')`, then `applyQualityTier('ultra')`, then `applyQualityTier('high')`, verifying zero WebGPU errors and clean cascade transitions in captured PNGs via `read_file`.
3. **Log to ledger:**
   ```bash
   node scripts/ledger.mjs add --domain perf --title "CSM shadow fidelity & contact-shadow grounding" \
     --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." \
     --files "src/engine/renderer.js,src/world/npcBehavior.js"
   ```
