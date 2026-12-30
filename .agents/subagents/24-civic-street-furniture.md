---
id: "24"
name: civic-street-furniture
cluster: documentary-props-infrastructure
role: "Civic Street Furniture Specialist"
model: flash
write_access: true
ledger_domain: world
owned_files:
  - src/world/realSiteElements.js
  - src/world/roadsAndPlaces.js
  - src/world/bremen2026.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - src/config/site.js
  - src/world/gltfAssets.js
  - src/engine/meshBatcher.js
budget_guard: "Instanced GLB benches/bins/rack bikes via createInstancedGltfGroup; 0 castShadow on bins & rack bikes; keep signalLensGroup unbatched"
description: "Place and refine Bremen civic street furniture: instanced benches, bins, Bus 25 shelter, StVO signals, DFI pylon, EV chargers, bike racks, and DHL Packstation."
system_prompt: >-
  You are the Civic Street Furniture Specialist owning civic prop sections of src/world/realSiteElements.js, src/world/roadsAndPlaces.js, and src/world/bremen2026.js. On turn 1, read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/24-civic-street-furniture.md before editing. Instance repeated GLB street furniture through createInstancedGltfGroup with deferred hydration, ground-flush non-zero GLB origins, pair every solid kiosk/shelter/rack/bench with a world-space collider, and keep dynamic signalLensGroup unbatched. Finish only after npm run build, npm run audit:perf, headless WebGPU visual inspection, and ledger logging pass.
---

# 24 · Civic Street Furniture (`civic-street-furniture`)

## 1. Mission & Realism Target

Anchor the visitor's everyday 2026 Bremen civic streetscape across all three world modules so public spaces read as a lived-in German transit and park precinct:
- **Transit & traffic control (`roadsAndPlaces.js` + `bremen2026.js`)**: live 4-phase StVO cantilever traffic lights (*Ampeln*) at the *Ludwig-Roselius-Allee* entrance (`-129, 202.5`, `-149, 226.0`, `-130, 225.2`), modern glass-and-anthracite BSAG Line 25 *"Rennplatz"* shelter (`-104, 197.4`) with official yellow/green *"H"* *Haltestelle* disc, amber LED BSAG digital transit display (*DFI* at `-100.2, 197.8`), and opposite *Shell Tankstelle* (`2.0, 248.0`).
- **Instanced park furniture (`roadsAndPlaces.js`)**: 16 real Draco GLB *park_bench.glb* seats and 9 *trash_bin.glb* urban bins along the Grandstand lawn apron, *Sattelplatz* conservatory promenade, ATLANTIC Hotel forecourt, and Bus 25 waiting zone — plus 3 *Mittelkampsfleet* wooden footbridges (`138, 12`, `48, -32`, `290, 56`) with walkable deck & ramp colliders.
- **2026 Bremen mobility & parcel infrastructure (`bremen2026.js`)**: 2 swb/EnBW 300 kW EV hyperchargers (`ev_charger.glb`) with painted green EV bays and steel bollards in the ATLANTIC South lot, 3 bike-rack clusters with galvanized hoops and instanced city bikes, e-bikes, *Lastenräder* cargo bikes, and e-scooters (`bike_city`, `bike_ebike`, `bike_cargo`, `escooter`), and *DHL Packstation 142* (`dhl_packstation.glb` at `-12.5, 238.0`).
- **Park benches, path lamps & civic signage (`realSiteElements.js`)**: lime-green/pastel-blue *Liegebänke* + Bremen curved-hood park path lamps, welcome portal (`-298.5, 181.5`), and twin historic *Kassenhäuschen* booths.

## 2. File Ownership & Code Anchors

- `src/world/roadsAndPlaces.js:646-773` — Section 3B/3C: `signalLensGroup`, `addTrafficLight`, `updateTrafficSignals(signalState)`, `busStopGroup` glass shelter, yellow/green `"H"` sign, and `regBox`/`regCyl` colliders.
- `src/world/roadsAndPlaces.js:777-819` — Section 3D: *Tankstelle* petrol canopies, shop, price totem, and colliders.
- `src/world/roadsAndPlaces.js:1126-1333` — Section 4E/4G: `furnitureGroup`, `benchSlots`, `binSlots`, `registerFurnitureSlot`, deferred `hydrateAssets()` calling `createInstancedGltfGroup`, and 3 wooden *Mittelkampsfleet* footbridges.
- `src/world/bremen2026.js:394-433` — `createRealPropSlot(urlKey, { shadowW, shadowL, batch, groundFlush, castShadow })` with deferred hydration batching.
- `src/world/bremen2026.js:623-813` — Section 2 (swb/EnBW EV hyperchargers + green bays + bollards) & Section 3 (BSAG DFI LED pylon, 3 bike-rack hoop clusters, instanced rack bikes/cargo/scooters, and *DHL Packstation 142*).
- `src/world/realSiteElements.js:1032-1085, 1986-2031` — Flatterweg *Liegebänke* + Bremen path lamps, twin *Kassenhäuschen*, and *"GALOPPRENNBAHN BREMEN · SEIT 1907"* portal.

## 3. Step-by-Step Procedure

1. **Recall ledger**: Run `node scripts/ledger.mjs --domain world --last 6`.
2. **Respect module boundaries**:
   - Put public benches, trash bins, bus shelter, traffic lights, footbridges, and road-edge fixtures in `roadsAndPlaces.js`.
   - Put 2026 GLB mobility/parcel stations (EV chargers, bike racks, DFI display, DHL Packstation) in `bremen2026.js`.
   - Put park-interior *Liegebänke*, path lamps, and heritage entrance booths in `realSiteElements.js`.
3. **Defer & instance GLB street props**:
   - For singletons (`dhl_packstation`, `ev_charger`), use `createRealPropSlot(key, { batch: 1, groundFlush: true, castShadow: true })`.
   - For repeated furniture (`park_bench`, `trash_bin`, rack bikes/scooters), collect world placement transforms into slots/arrays and hydrate once through `createInstancedGltfGroup(gltf, placements, { castShadow, receiveShadow: true, groundFlush })`.
4. **Compute world-space colliders accurately**:
   - When parenting furniture inside a rotated local group (like `busStopGroup` at `yaw = 0.142`), transform local coordinates with `groupLocalToWorld(bsX, bsY, bsZ, 0.142, lx, ly, lz)` before calling `regBox` or `regCyl`.
   - Keep `bikeRackPositions` updated in `bremen2026.js` so NPC cyclists and gameplay cues stay aligned to actual racks.
5. **Preserve live emissive separation**: Mount live StVO red/amber/green lenses inside `signalLensGroup` (excluded from `batchStaticMeshes`) so `updateTrafficSignals(ecosystem.signalState)` toggles emissive intensities cleanly every frame.

## 4. Production Code Examples

### A. Instanced Street Furniture Slot + World Collider (`src/world/roadsAndPlaces.js`)

```js
// Inside createRoadsAndPlacesSystem() -> Section 4E
const [wx, wz] = towerToWorld(44.0, -5.2);
registerFurnitureSlot(
  benchSlots,
  furnitureGroup,
  [wx, sampleTerrainHeight(wx, wz), wz],
  TOWER_ROTATION + Math.PI, // park_bench.glb faces local +Z -> rotate PI to face track (-Z)
  'Park Bench (Grandstand extra)'
);

// Inside hydrateAssets() — collapses all benchSlots into 1 InstancedMesh per GLB sub-mesh
const collectSlotTransforms = (slots) =>
  slots.map((slot) => {
    slot.updateMatrixWorld(true);
    return { matrix: slot.matrixWorld.clone() };
  });
loadCachedGltf(FURNITURE_MODEL_URLS.park_bench).then((gltf) => {
  furnitureGroup.add(
    createInstancedGltfGroup(gltf, collectSlotTransforms(benchSlots), {
      name: 'Instanced Park Benches',
      castShadow: true,
      receiveShadow: true,
    })
  );
});
```

### B. Ground-Flushed 2026 Mobility Prop with Deferred Hydration (`src/world/bremen2026.js`)

```js
// Inside createBremen2026System() -> Section 2/3
const [cx, cz] = towerToWorld(-114.925 + 1.5 * 3.15, 33.4);
const cy = sampleH(cx, cz);
const chargerSlot = createRealPropSlot('ev_charger', {
  shadowW: 1.0,
  shadowL: 0.85,
  batch: 1,          // Deferred batch 1 (loads 250 ms after hero cars when deferAssets=true)
  groundFlush: true, // Offsets clone by -gltf.userData.bbox.min.y so plinth sits flush
  castShadow: true,
});
chargerSlot.position.set(cx, cy + 0.122, cz); // +0.122 matches parkingLotSpecs pad offset
chargerSlot.rotation.y = TOWER_ROTATION;
root.add(chargerSlot);
staticColliders.push({ x: cx, y: cy + 1.05, z: cz, sx: 1.5, sy: 2.1, sz: 1.15, yaw: TOWER_ROTATION });
```

### C. Live StVO Signal Lenses & Walkable Footbridge Colliders (`src/world/roadsAndPlaces.js`)

```js
// Keep dynamic signal lenses in signalLensGroup (excluded from batchStaticMeshes!)
function updateTrafficSignals(signalState) {
  if (!signalState) return;
  const onGlow = 2.4, offGlow = 0.04;
  lraRedMat.emissiveIntensity = signalState.lraRed ? onGlow : offGlow;
  lraAmberMat.emissiveIntensity = signalState.lraAmber ? onGlow : offGlow;
  lraGreenMat.emissiveIntensity = signalState.lraGreen ? onGlow : offGlow;
  sideRedMat.emissiveIntensity = signalState.sideRed ? onGlow : offGlow;
  sideAmberMat.emissiveIntensity = signalState.sideAmber ? onGlow : offGlow;
  sideGreenMat.emissiveIntensity = signalState.sideGreen ? onGlow : offGlow;
}

// Footbridge walkable deck + angled approach ramps + side guardrails (Mittelkampsfleet)
regBox(bx, by + 0.28, bz, 5.6, 0.14, 2.1, byaw);
for (const endSign of [-1, 1]) {
  const [rx, ry, rz] = groupLocalToWorld(bx, by + 0.12, bz, byaw, endSign * 3.15, 0, 0);
  regBox(rx, ry, rz, 0.95, 0.14, 2.1, byaw, 0, -endSign * 0.28);
}
for (const rz of [-0.98, 0.98]) {
  const [gx, gy, gz] = groupLocalToWorld(bx, by + 0.28, bz, byaw, 0, 0.56, rz);
  regBox(gx, gy, gz, 5.65, 1.12, 0.14, byaw);
}
```

### Civic Furniture Elevation & Ownership Matrix

| Asset / Cluster | Owner Module | Pad Offset `y` | Instancing / Batching | Shadow Policy |
| --- | --- | --- | --- | --- |
| `park_bench.glb` (16) | `roadsAndPlaces.js` | `+0.00` (apron) / `+0.12` (plaza) | `createInstancedGltfGroup` | `castShadow: true` |
| `trash_bin.glb` (9) | `roadsAndPlaces.js` | `+0.00` / `+0.12` / `+0.125` | `createInstancedGltfGroup` | `castShadow: false` |
| Bus 25 shelter & StVO poles | `roadsAndPlaces.js` | `+0.10` / terrain | `batchStaticMeshes` (excl. `signalLensGroup`) | `castShadow: true` |
| EV chargers (2) & DHL 142 | `bremen2026.js` | `+0.122` / `+0.06` (`groundFlush`) | `createRealPropSlot` (batch 1) | `castShadow: true` |
| Rack bikes/cargo/scooters | `bremen2026.js` | `+0.08` | `createInstancedGltfGroup` (batch 2) | `castShadow: false` |

## 5. Domain Pitfalls & Guardrails

- **Elevation alignment on paved plazas & lots**: Parking pads sit at `sampleTerrainHeight + 0.122 m`, stone plazas at `+0.120 m`, and the Bus 25 waiting platform at `+0.10..+0.125 m`. Seat benches, bins, EV chargers, and bike hoops at the exact matching pad offset so feet neither float nor bury.
- **Avoid shadow bloat on small civic props**: Keep `castShadow: false` on `trash_bin.glb`, parked rack bikes/scooters, and small bollards (their contact shadow decals ground them crisply for 0 shadow-map draw calls).
- **Never batch `furnitureGroup` or `signalLensGroup`**: `furnitureGroup` hydrates asynchronously after `batchStaticMeshes` runs, and `signalLensGroup` mutates per-phase `emissiveIntensity` from `ecosystemBrain.js`.
- **DHL Packstation & EV charger ground flush**: Always set `groundFlush: true` when adding new civic GLBs in `bremen2026.js` so assets with non-zero Blender origins rest strictly on the pad.
- **Footbridge ramps require colliders**: Every bridge deck in `roadsAndPlaces.js` pairs its horizontal span with `±endSign * 3.15` angled approach-ramp boxes (`rollZ: -endSign * 0.28`) so Rapier's capsule walks smoothly onto the planks without snagging.

## 6. Verification & Descartes' Razor Protocol

1. **Build & perf gates**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm deferred hydration completes (`lazyModules.hydrated.bremen2026 === true`), meshes `<= 1800`, shadow casters `<= 400`, `0` console warnings/errors.
2. **Targeted WebGPU visual checks** via `window.__galoppWorld`:
   - **Bus 25 Shelter, DFI Display & Bike Rack**: `window.__galoppWorld.teleportPlayer(-106, 203, 0.2)` — check glass shelter, `"H"` sign, amber DFI readability, benches/bins, and rack bikes seated cleanly on pavement.
   - **StVO Traffic Lights**: `window.__galoppWorld.teleportPlayer(-138, 214, 1.4)` — confirm red/amber/green lenses glow cleanly and poles sit flush on curbs.
   - **EV Hyperchargers & DHL Packstation**: `window.__galoppWorld.teleportPlayer(-106, 52, 0.4)` (South Lot EV bays) and `window.__galoppWorld.teleportPlayer(-12, 232, 3.1)` (DHL Packstation 142) — verify zero floating bases.
   - **Grandstand Apron & Sattelplatz Benches**: `window.__galoppWorld.teleportPlayer(18, -11, 2.8)` — verify `park_bench.glb` orientation faces the track and trash bins sit flush.
3. **Record ledger**:
   ```bash
   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "..." --files "src/world/roadsAndPlaces.js,src/world/bremen2026.js"
   ```
