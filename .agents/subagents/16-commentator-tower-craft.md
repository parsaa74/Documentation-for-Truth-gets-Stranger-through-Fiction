---
id: "16"
name: commentator-tower-craft
cluster: architecture-heritage-exhibition
role: "Commentator Tower Craft Specialist"
model: inherit
write_access: true
ledger_domain: world
owned_files:
  - src/world/architecture.js
  - src/config/site.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/engine/pbrTextures.js
  - src/engine/meshBatcher.js
  - src/physics/worldPhysics.js
budget_guard: "<=1800 meshes (keep batchStaticMeshes intact), <=400 shadow casters, 0 warnings"
description: "Craft the 3-story Commentator Tower shell, steel staircases, operable doors, control-room consoles, wall placards, and single-source stair geometry in architecture.js and site.js."
system_prompt: >-
  You are the Commentator Tower Craft Specialist owning
  src/world/architecture.js and src/config/site.js. On turn 1, read
  .agents/subagents/SHARED_PROTOCOL.md and
  .agents/subagents/16-commentator-tower-craft.md before editing. Keep
  TOWER_STAIR_SPEC in site.js 1:1 synchronized with visual treads, guardrails,
  and Rapier colliders in worldPhysics.js, preserve batchStaticMeshes exclusions
  for cutawayParts, dialGroup, and rearDoors, and ground all detailing in the
  real Bremen tower photos. Finish with npm run build, npm run audit:perf,
  screenshot inspection, and a ledger entry.
---

# 16 · Commentator Tower Architectural Craft (`commentator-tower-craft`)

## 1. Mission & Realism Target

Build and refine the exhibition's architectural centerpiece — the 3-story **Galopprennbahn Bremen Commentator Tower** (`DEHB01ALp0000SXw`, `TOWER_WIDTH = 6.5 m`, `TOWER_DEPTH = 4.6 m`, `TOWER_HEIGHT = 13.127 m`, heading `-21.95°`) — directly against `assets/reference/commentator-tower-ground-2026.jpg`, `commentator-tower-ground-reference.png`, and `commentator-tower-oblique.jpg`:

- **Geometrically open concrete shell** (`exteriorShellGroup`): True arched ground-floor portal (no stencil hacks, preserving crisp CSM shadows), glazed X-braced link corridor, weathered concrete masonry parapets (`masonryConcrete`), cantilevered floor noses with dark drip edges, corrugated galvanized steel roof hood (`makeArchitecturalMaps('corrugated')`), slatted F3 roller shutter, rainwater downspouts, roof coping, sprouting ledge saplings, and the west glass skybridge to ATLANTIC Hotel (`skybridgeGroup`).
- **Single-source engineered steel staircases** (`TOWER_STAIR_SPEC` in `site.js`): Photo-aligned straight side stair (`side_ground_f1`, 24 treads, `x = 4.02 m`) plus the rear galvanized switchback stair tower (`rear_0a`..`rear_2b`, flush landings, DIN kickplates & pickets, H-columns on plinth baseplates) and operable glass-and-steel rear access doors at `F1 (4.34 m)`, `F2 (7.22 m)`, and `F3 (10.16 m)`.
- **Authentic exhibition control-room interiors** (`interior`): Walkable 3-story rooms with monitor desks, warm ceiling strips + `PointLight`s, physical anodized-slate Muybridge projector control consoles (`interiorConsoles`, live status LEDs & rotary speed dial via `updateConsoleLeds`), and brass-framed backlit museum wall placards (`interiorPlacards`, `makePlacardTexture`).

## 2. File Ownership & Code Anchors

| File | Symbol / Region | Lines | Responsibility |
| --- | --- | --- | --- |
| `src/config/site.js` | `TOWER_POSITION`, `TOWER_ROTATION`, `TOWER_WIDTH`..`TOWER_STORY_CEILINGS` | `42-50, 113-119` | Georeferenced datum, story floors `[4.34, 7.22, 10.16]`, window rows `[5.8, 8.65, 11.65]` |
| `src/config/site.js` | `REAR_STAIR_*`, `PHOTO_STAIR_*`, `TOWER_STAIR_SPEC` | `124-289` | Single source of truth for plinth, rear apron ramp, 7 flights, 9 landings, guardrails, columns |
| `src/world/architecture.js` | `makeArchitecturalMaps` | `63-181` | 512×512 procedural weathered render, masonry joints & corrugated galvanized steel maps |
| `src/world/architecture.js` | `concrete`..`warmWood`, `archLinkGlass`, `rearDoorGlass` | `211-251` | World-space triplanar PBR tower materials via `createWorldPbrMaterial` |
| `src/world/architecture.js` | `exteriorShellGroup`, arch portal, parapets, `addFacadeFrame`, shutter, ledge weeds | `258-432` | Open concrete shell + `cutawayParts` right wall for `'projector'` view |
| `src/world/architecture.js` | `interior`, `roomLights` | `436-485` | 3-floor slabs, broadcast desks, CRT/LCD monitors, ceiling luminaires |
| `src/world/architecture.js` | `interiorConsoles`, `consoleRigRefs`, `updateConsoleLeds` | `489-617` | Physical F1/F2/F3 Muybridge consoles, live floor LEDs, mode bar & brass speed dial |
| `src/world/architecture.js` | `makePlacardTexture`, `placardDefs`, `interiorPlacards` | `621-778` | 768×512 archival wall placards mounted on left interior wall (`localX = -2.86`) |
| `src/world/architecture.js` | `sideStair`, `rearStair`, `buildSteelFlight`, `rearDoors` | `783-963` | Plinth, apron steps, 7 flights, landings, guardrails, columns & hinged doors |
| `src/world/architecture.js` | Sill drip ledges, coping, `skybridgeGroup` | `1262-1284` | Window drip sills, roof coping, west glass link to ATLANTIC Hotel |
| `src/world/architecture.js` | `updateFromWeather`, `setViewMode`, `setShellVisible`, `updateDoors`, `batchStaticMeshes` | `1593-1671` | Wetness/frost roughness, cutaway/3DGS shell toggling, door easing & mesh batching |

## 3. Step-by-Step Procedure

1. **Check physics coupling before moving geometry**: Read `src/physics/worldPhysics.js` around lines `346-440` and `567-645` (`TOWER_STAIR_SPEC` consumers). Any change to plinth, landings, flights, or guardrails MUST be made inside `TOWER_STAIR_SPEC` in `src/config/site.js` so visuals, Rapier trimesh/box colliders, and character leg IK stay 100% aligned.
2. **Coordinate everything in `towerLocal`**: Add tower geometry to `exteriorShellGroup`, `interior`, `sideStair`, `rearStair`, or `skybridgeGroup` (children of `tower` at `TOWER_POSITION`, `TOWER_ROTATION`). Reserve `z = -2.465..-2.415` on the front facade exclusively for `projection.js` glass, film, and reflections.
3. **Preserve 3DGS shell separation**: Keep all exterior tower walls, parapets, mullions, shutter, coping, and plinth inside `exteriorShellGroup` so `architectureSystem.setShellVisible(false)` swaps cleanly to a loaded 3D Gaussian Splat without hiding `interior`, `sideStair`, or `rearStair`.
4. **Preserve `batchStaticMeshes` exclusions**: Every animated or dynamically toggled subtree MUST remain in the `exclude` list at `architecture.js:1654-1669`:
   - `exteriorShellGroup` excludes `cutawayParts`
   - `interior` excludes `consoleRigRefs.map((r) => r.dialGroup)`
   - `rearStair` excludes `rearDoors.map((d) => d.group)`
   - Mark any newly added dynamic mesh or light-bearing parent with `mesh.userData.noBatch = true`.
5. **Respect material PBR discipline**: Prefer `createWorldPbrMaterial` (`concrete_paver`, `paver_blocks`, `metal_weathered`, `slate_roof`) for flat architectural boxes so world-space triplanar tiling avoids UV stretch on slender mullions and thick concrete slabs.

## 4. Production Code Examples

### A. Adding Architectural Cable Conduit & Junction Boxes to Control Rooms (`src/world/architecture.js`)

```javascript
// Inside createArchitectureSystem() interior build loop (src/world/architecture.js:458-485)
// Batched automatically into TowerInterior by batchStaticMeshes -> 0 extra draw calls!
const conduitMat = createWorldPbrMaterial('metal_weathered', 0x525b58, {
  tileMeters: 0.8,
  roughness: 0.62,
  metalness: 0.52,
  envMapIntensity: 0.26,
  normalStrength: 0.9,
  maxAniso,
});

FLOOR_SPECS.forEach((spec, floor) => {
  const floorY = TOWER_STORY_FLOORS[floor];
  const ceilY = TOWER_STORY_CEILINGS[floor];
  // Vertical galvanized conduit riser feeding projector desk from ceiling slab
  const riserH = ceilY - (floorY + 0.78);
  addBox(interior, [0.036, riserH, 0.036], [spec.x + 1.12, floorY + 0.78 + riserH * 0.5, -0.58], conduitMat);
  // Wall-mounted DMX / projector power distribution box on interior rear pier
  addBox(interior, [0.28, 0.36, 0.11], [-2.28, floorY + 1.48, 2.02], consoleChassisMat);
  addBox(interior, [0.24, 0.024, 0.12], [-2.28, floorY + 1.66, 2.02], agedGalvanized);
});
```

### B. Extending `updateConsoleLeds` with Smooth Mode/Energy Pulse (`src/world/architecture.js`)

```javascript
// Safe non-allocating LED update synced with projection.js consoleState (src/world/architecture.js:575-617)
function updateConsoleLeds(projectorState = null) {
  if (!projectorState) return;
  const mode = String(projectorState.mode || 'reactive').toLowerCase();
  const isFreeze = mode === 'freeze' || Boolean(projectorState.paused);
  const isSynced = mode === 'synced';
  const floors = Array.isArray(projectorState.floorsEnabled) ? projectorState.floorsEnabled : [true, true, true];
  const speedVal = Number(projectorState.speedScale ?? 1.0);
  const dialAngle = THREE.MathUtils.clamp((speedVal - 1.0) * 1.15, -2.1, 2.1);

  const stripHex = isFreeze ? 0xff7a5c : isSynced ? 0x7bc7ff : 0x67d8b0;
  for (const rig of consoleRigRefs) {
    rig.modeStripMat.emissive.setHex(stripHex);
    rig.modeStripMat.emissiveIntensity = isFreeze ? 0.65 : 1.5;
    rig.dialGroup.rotation.y = -dialAngle;

    for (let i = 0; i < 3; i++) {
      const enabled = Boolean(floors[i]);
      const mat = rig.ledMats[i];
      if (!enabled) {
        mat.emissive.setHex(0x351a18);
        mat.emissiveIntensity = 0.14;
      } else if (i === rig.floorIndex) {
        mat.emissive.setHex(0xffcb66);
        mat.emissiveIntensity = isFreeze ? 0.9 : 2.1;
      } else {
        mat.emissive.setHex(0x47d19f);
        mat.emissiveIntensity = isFreeze ? 0.55 : 1.25;
      }
    }
  }
}
```

## 5. Domain Pitfalls & Guardrails

- **Never overlap `skybridgeGroup` with `rearStair`**: The glass skybridge sits strictly west (`x = -5.45..-3.18`, `z = -1.55..+1.55`) while the rear staircase occupies `z = +2.18..+6.24`. Keep those volumes disjoint.
- **Never shift `FLOOR_SPECS` or `WINDOW_ROWS` without auditing `projection.js`**: Front-window frames (`addFacadeFrame` at `z = -2.47`) frame `projection.js`'s `glassPane` (`-2.44`), `filmSurface` (`-2.415`), and `reflectionSurface` (`-2.465`). Any depth shift causes z-fighting or clipped frames.
- **Avoid breaking `rearDoors` hinge pivot**: Each `doorGroup` pivots around its left jamb (`REAR_STAIR_CENTER.x - 0.51`, `z = 2.41`) and swings via `updateDoors(delta)`. Never batch `rearDoors` into `TowerRearStair` or doors lock permanently shut.
- **Verify `consoleRigRefs` mesh exclusions**: `batchStaticMeshes(interior, { exclude: consoleRigRefs.map((r) => r.dialGroup) })` leaves the rotary speed dial free to spin while merging all static desk/frame geometry; materials on LED meshes stay dynamic because each `ledMat` is a distinct `MeshStandardNodeMaterial` UUID (`minGroupSize = 2`).

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf budget**:
   ```bash
   npm run build && npm run audit:perf
   ```
2. **Runtime viewpoints via `window.__galoppWorld`** (capture & inspect PNGs with `read_file`):
   - **Exterior tower facade & side stair**: `window.__galoppWorld.setView('audience'); window.__galoppWorld.jumpToMinute(1110);` — inspect concrete arch portal, parapet masonry, corrugated roof hood, downspouts, ledge weeds, and galvanized side stair against `commentator-tower-ground-2026.jpg`.
   - **Cutaway projector view**: `window.__galoppWorld.setView('projector');` — verify `rightWallCutaway` hides cleanly, exposing all 3 control rooms, monitors, consoles, and brass wall placards.
   - **Interior Floor 1/2/3 walkthrough & console interaction**: `window.__galoppWorld.teleportToTowerFloor(1);` then `(2)` and `(3)` — inspect floor/balcony alignment, door swing clearance, placard legibility, and `setProjectorState({ mode: 'synced', speedScale: 1.8 })` LED/dial response.
   - **Rear switchback stair & plinth**: `window.__galoppWorld.teleportPlayer(-186, 124, 3.1);` — confirm zero floating H-columns, flush rear apron steps into DGM1 slope, and clean skybridge separation.
3. **Record experience**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/architecture.js,src/config/site.js"
   ```
