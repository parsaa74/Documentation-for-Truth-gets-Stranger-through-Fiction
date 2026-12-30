---
id: "27"
name: analytical-ik-interactions
cluster: character-equine-cycling-biomechanics
role: "Analytical IK & Interactions Specialist"
model: pro
write_access: true
ledger_domain: kinematics
owned_files:
  - src/world/character.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/physics/worldPhysics.js
  - .agents/skills/kinematics-and-camera/SKILL.md
budget_guard: "Zero hot-loop allocations; spotCore.castShadow gated to high/ultra; single TSL volumetric beamCone; exact 0 mm stair-tread error"
description: "Maintain exact 3D two-bone Leg & Arm IK, millimeter stair-tread boot contact, hand-planted fence vaults, and Blender-verified volumetric night flashlight interactions."
system_prompt: >-
  You are the Analytical IK & Interactions Specialist owning 3D two-bone Leg/Arm IK, stair-tread grounding, hand-planted fence vaults, and the volumetric night flashlight in src/world/character.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/27-analytical-ik-interactions.md before editing. Match sampleBootSupport strictly to TOWER_STAIR_SPEC tread geometry, undo appliedPelvisLocalDelta before mixer.update, mirror fence vaults cleanly when holding the torch, and verify millimeter boot/hand placement via getFootTelemetry(). Finish only after npm run build, npm run audit:perf, headless WebGPU visual inspection, and ledger logging pass.
---

# 27 · Analytical IK & Interactions (`analytical-ik-interactions`)

## 1. Mission & Realism Target

Guarantee millimeter-exact physical contact between the visitor's skeleton (`visitor.glb`) and world geometry across every architectural and interactive edge case:
- **Exact 3D Two-Bone Leg IK & Stair-Tread Contact**: `sampleBootSupport` mirrors `TOWER_STAIR_SPEC` (7 straight steel flights with 88% dead-flat plate + 12% front-nosing bevel, 9 balconies/mid-landings, 3 interior concrete floors, foundation plinth) to the millimeter; `solveExactTwoBoneLegIK` places ankles via Law of Cosines, drops the pelvis (`smoothIkPelvisDrop`, clamped `[-0.28, 0]`) to keep downhill boots reachable, and levels soles dead-flat (`restFootUpLocalL/R`) on treads or terrain normals outdoors.
- **Hand-Planted Parkour Side-Vault (`isVaultingNow`)**: When vaulting any `vaultable: true` rail or brush hurdle, rolls the pelvis `~49°`, tucks both knees tightly above the top rail bar (`+12..28 cm` clearance), and locks the weight-bearing hand onto `physicsStep.vaultRailPos + 0.045 m` via `solveExactTwoBoneArmIK` — automatically mirroring `vaultSide = flashlightBlend > 0.35 ? -1 : 1` so the flashlight arm stays unobstructed.
- **Decoupled Night Flashlight System**: Extracts exact 19-bone `FlashlightArm` cylindrical-grip quaternions from `visitor.glb`, SLERP-overrides `FLASHLIGHT_BONES` after mocap/IK, anchors the anodized-aluminum `torchProp` dead-center inside the palm/middle-finger/thumb ring, and aims a dual-optic shadow-casting `spotCore` + wide `spotSpill` + `torchNearFill` + custom TSL Fresnel mist-scattering `beamCone` with ~45 ms ergonomic wrist inertia.

## 2. File Ownership & Code Anchors

- `src/world/character.js:50-95, 195-257` — `createFlashlightProp()`, dual-optic `spotCore`/`spotSpill`/`torchNearFill`, and TSL volumetric mist `beamCone` (`uBeamIntensity`, Fresnel `edgeSoft`, `beamGeo` pointing `-Z` to match `lookAt`).
- `src/world/character.js:603-658` — Rest-skeleton calibration (`legThighLen`, `legCalfLen`, `restAnkleHeight`, `restFootUpLocalL/R`) and `FlashlightArm` quaternion track extraction (`flashlightTargetQuats`).
- `src/world/character.js:682-728, 974-985` — World-space bone helpers: `addWorldBoneOffset`, `resetPelvisOffsetBeforeMixer`, `addWorldBoneRotation`, `addLocalBoneEuler`, `applyWorldBoneQuatDelta`.
- `src/world/character.js:787-911` — `sampleBootSupport(wx, wz, refFootY, inStructure, out)` + `sampleTerrainNormal(wx, wz, out)`.
- `src/world/character.js:987-1138` — `solveExactTwoBoneLegIK(...)` and `solveExactTwoBoneArmIK(...)` (exact 3D Law of Cosines + vector-alignment world quaternion deltas).
- `src/world/character.js:1168-1296` — `setQualityTier` (`spotCore.castShadow` on `high`/`ultra` only) and `updateFlashlightVisuals(...)`.
- `src/world/character.js:1892-2034` — Hand-planted fence side-vault pose + `solveExactTwoBoneArmIK` rail plant.
- `src/world/character.js:2036-2269` — Stair-tread midfoot sampling (`ball_l/r`), `+1 step` uphill swing lookahead, reach-preserving `neededDrop`, and dual-leg `solveExactTwoBoneLegIK` dispatch.
- `src/world/character.js:2467-2492, 2583-2625` — `FLASHLIGHT_BONES` SLERP override and `getFootTelemetry()` diagnostic readout.

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain kinematics --last 6` to check prior stair, vault, or torch fixes.
2. **Preserve bone-transform hygiene**:
   - Never mutate `bones.pelvis.position` without capturing `outLocalDelta` into `appliedPelvisLocalDelta` and calling `resetPelvisOffsetBeforeMixer()` before `mixer.update(delta)` — otherwise Blender armature scale (`0.01` vs `1.0`) drifts exponentially frame over frame.
   - Always call `root.updateMatrixWorld(true)` after spine/pelvis adjustments and immediately before running `solveExactTwoBoneLegIK` or `solveExactTwoBoneArmIK` so hip/shoulder world positions reflect the live bent torso.
3. **Keep `sampleBootSupport` 1:1 with `TOWER_STAIR_SPEC`**:
   - Match `architecture.js` step overlap formula `uShifted = tRaw * fl.steps + 0.09`, `frac < 0.12` bevel, and landing/plinth priority penalties (`0.16` / `0.22`) so boots never snap prematurely to a landing while mid-flight.
   - Anchor `root.position.y` to `physicsStep.exactStairY` (smoothed at `exp(-delta * 28)`) when `onTowerSurf && grounded` so the Rapier ramp capsule's `+13.5 cm` chordal float is completely eliminated.
4. **Verify reach clamping & pole stability**:
   - Clamp Law-of-Cosines target distance `d` strictly inside `[Math.abs(L1 - L2) + 0.05, (L1 + L2) * 0.992]` (`0.985` for arms) so `Math.sqrt(Math.max(0, L1*L1 - x*x))` never hits `NaN` or hyper-extension knee pop.
   - Blend knee pole 75% anatomical forward (`poleFwdWorld + sideOut * 0.10`) + 25% live mocap knee plane (`tmpIkCurPole`) to eliminate sudden sagittal flips.
5. **Maintain flashlight sleeve clearance & beam alignment**:
   - Position `spotCore` / `spotSpill` `+0.28 m` (`+0.18 m` in 1st-person) past `smoothBeamOrigin` along `smoothBeamDir` to avoid right-sleeve shadow acne, while starting `beamCone` at `+0.13 m` (the physical bezel lens).

## 4. Production Code Examples

### A. Exact 3D Law-of-Cosines Two-Bone Leg IK Core (`src/world/character.js`)

```js
// Inside solveExactTwoBoneLegIK(...)
const L1 = Math.max(0.22, tmpHipPos.distanceTo(tmpKneePos));
const L2 = Math.max(0.22, tmpKneePos.distanceTo(tmpAnklePos));

tmpIkTarget.lerpVectors(tmpAnklePos, targetAnkleWorldPos, THREE.MathUtils.clamp(ikBlendW, 0, 1));
tmpIkHT.subVectors(tmpIkTarget, tmpHipPos);
let d = tmpIkHT.length();
const minReach = Math.abs(L1 - L2) + 0.05;
const maxReach = (L1 + L2) * 0.992;
if (d > maxReach) { tmpIkHT.multiplyScalar(maxReach / d); d = maxReach; }
else if (d < minReach) { tmpIkHT.multiplyScalar(minReach / d); d = minReach; }
tmpIkTarget.copy(tmpHipPos).add(tmpIkHT);
tmpIkU.copy(tmpIkHT).multiplyScalar(1 / d);

tmpIkV.copy(tmpIkPole).addScaledVector(tmpIkU, -tmpIkPole.dot(tmpIkU)).normalize();
const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
const y = Math.sqrt(Math.max(0, L1 * L1 - x * x));
tmpIkKneeNew.copy(tmpHipPos).addScaledVector(tmpIkU, x).addScaledVector(tmpIkV, y);

tmpIkDirOld.subVectors(tmpKneePos, tmpHipPos).normalize();
tmpIkDirNew.subVectors(tmpIkKneeNew, tmpHipPos).normalize();
applyWorldBoneQuatDelta(thighBone, tmpDeltaQ.setFromUnitVectors(tmpIkDirOld, tmpIkDirNew));

calfBone.getWorldPosition(tmpKneePos);
footBone.getWorldPosition(tmpAnklePos);
tmpIkDirOld.subVectors(tmpAnklePos, tmpKneePos).normalize();
tmpIkDirNew.subVectors(tmpIkTarget, tmpKneePos).normalize();
applyWorldBoneQuatDelta(calfBone, tmpDeltaQ.setFromUnitVectors(tmpIkDirOld, tmpIkDirNew));
```

### B. Hand-Planted Fence Vault Arm-IK Mirroring (`src/world/character.js`)

```js
// Mirror weight-bearing arm automatically when right hand carries flashlight!
const vaultSide = flashlightBlend > 0.35 ? -1 : 1; // +1: plant right hand; -1: plant left hand
const lOff = vaultSide > 0 ? -0.14 : -0.22;
const rOff = vaultSide > 0 ? 0.22 : 0.14;
tmpArmTargetL.copy(tmpVaultRailPos).addScaledVector(tmpVaultRailRight, lOff).addScaledVector(tmpWorldUp, 0.045);
tmpArmTargetR.copy(tmpVaultRailPos).addScaledVector(tmpVaultRailRight, rOff).addScaledVector(tmpWorldUp, 0.045);

const leftPlantW = vaultSide > 0 ? guideHandW : primaryHandW;
const rightPlantW = vaultSide > 0 ? primaryHandW : guideHandW;
if (leftPlantW > 0.01) {
  solveExactTwoBoneArmIK(bones.upperarm_l, bones.lowerarm_l, bones.hand_l, tmpArmTargetL, tmpArmPoleL, leftPlantW);
}
if (rightPlantW > 0.01 && flashlightBlend < 0.35) {
  solveExactTwoBoneArmIK(bones.upperarm_r, bones.lowerarm_r, bones.hand_r, tmpArmTargetR, tmpArmPoleR, rightPlantW * (1.0 - flashlightBlend * 2.8));
}
```

### C. Step-Quantized Steel Stair Tread Sampling & Volumetric Torch Beam (`src/world/character.js`)

```js
// Inside sampleBootSupport() — exact 1:1 match with architecture.js steel tread plates
const uShifted = tRaw * fl.steps + 0.09;
if (uShifted < 0) {
  candY = fl.y0;
} else {
  const idx = Math.min(fl.steps - 1, Math.floor(uShifted));
  const frac = uShifted - Math.floor(uShifted);
  const yCurr = fl.y0 + ((idx + 1) / fl.steps) * (fl.y1 - fl.y0);
  const yPrev = idx === 0 ? fl.y0 : fl.y0 + (idx / fl.steps) * (fl.y1 - fl.y0);
  // 88% dead-flat horizontal steel plate + 12% smooth transition across front nosing
  candY = frac < 0.12 ? THREE.MathUtils.lerp(yPrev, yCurr, THREE.MathUtils.smoothstep(frac, 0, 0.12)) : yCurr;
}

// TSL Volumetric Mist Beam (Fresnel edge dissolve + drifting mist motes, zero hard cone silhouette!)
beamMat.opacityNode = Fn(() => {
  const axial = uv().y;
  const nearFade = smoothstep(1.0, 0.93, axial);
  const farFade = pow(axial, 2.5);
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const edgeSoft = pow(abs(dot(normalize(normalWorld), viewDir)), 2.15);
  const mistA = sin(positionWorld.x.mul(0.65).add(time.mul(0.28))).mul(sin(positionWorld.z.mul(0.58).sub(time.mul(0.24))));
  return nearFade.mul(farFade).mul(edgeSoft).mul(float(0.90).add(mistA.mul(0.06))).mul(uBeamIntensity);
})();
```

### IK & Flashlight Tolerance Reference

| Subsystem | Hard Tolerance / Constant | Diagnostic Telemetry Key |
| --- | --- | --- |
| Stair-Tread Boot Contact | `|leftSoleY - leftSupportY| <= 0.015 m` in stance | `footTelemetry.leftSoleY` / `leftSupportY` |
| Reach-Preserving Pelvis Drop | `smoothIkPelvisDrop ∈ [-0.28, 0.0] m` (`maxReach = 0.962 * (L1+L2)`) | `footTelemetry.pelvisDrop` |
| Fence Vault Palm Lock | Wrist offset `+0.045 m` above `vaultRailPos`; `left/rightOff = ±0.14/0.22 m` | `footTelemetry.leftHandDistToRail` / `rightHandDistToRail` |
| Dual-Optic Flashlight | `spotCore` `76 * scale` (`castShadow` high/ultra), `spotSpill` `13.5 * scale` | `telemetry.flashlightOn` |

## 5. Domain Pitfalls & Guardrails

- **Stair-swing over-reach hazard**: When climbing stairs, limit uphill lookahead to `0.08 m` ahead of midfoot AND clamp `Math.min(ahead, tmpBootSup.y + stepRise)` — looking further snaps the trailing boot 2–3 steps up into the steel riser.
- **Avoid local-axis assumptions on Blender bones**: Blender Mixamo/MPFB2 bones carry non-identity bone roll; always orient limbs via `applyWorldBoneQuatDelta` or `addWorldBoneRotation`, reserving `addLocalBoneEuler` strictly for pure `+X` finger phalanx curl and subtle wrist flex.
- **Shadow budget on flashlight**: Never set `spotCore.castShadow = true` unconditionally on `balanced` tier (`setQualityTier` gates it to `high`/`ultra`). Keep `spotSpill.castShadow = false`.
- **Order of operations for Flashlight vs Arm IK**: Run the 19-bone `FLASHLIGHT_BONES` SLERP override AFTER both cycling Arm IK and on-foot posture/vault layers so the cylindrical torch grip never fights locomotion or handlebar IK.
- **Midfoot vs ankle sampling**: Always sample `sampleBootSupport` at `lerp(ankle, ball, 0.52)` rather than raw ankle XZ, or heels overhang stair nosings while toes float in air.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf gates**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `0` errors, `0` warnings, shadow casters `<= 400`.
2. **Quantitative IK & interaction checks** via `window.__galoppWorld`:
   - **Commentator Tower Steel Stairs**: `window.__galoppWorld.teleportToTowerFloor(0)` -> walk down/up rear switchback & front side stair; inspect `window.__galoppWorld.getTelemetry().footTelemetry` confirming `|leftSoleY - leftSupportY| <= 0.015 m` in stance and visually verify zero floating heels or tread penetration.
   - **Fence Vault (empty-handed & with flashlight)**: Teleport beside outer rail (`window.__galoppWorld.teleportPlayer(12, -21.8, 0)`), trigger `Space` vault, check `leftHandDistToRail` / `rightHandDistToRail` at `phaseY ~ 0.35` and capture mid-vault PNG confirming palm rests squarely on white PVC top tube with both boots clearing above rail.
   - **Volumetric Night Flashlight**: `window.__galoppWorld.jumpToMinute(1320)` + `window.__galoppWorld.setWeatherPreset('fog')` + `window.__galoppWorld.setFlashlight(true)` — inspect both `third` and `first` camera modes for snug right-hand cylindrical grip, zero sleeve self-shadowing, and soft mist beam edges.
3. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain kinematics --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/character.js"
   ```
