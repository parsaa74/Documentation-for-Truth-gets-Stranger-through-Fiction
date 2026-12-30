# Galopprennbahn Bremen — Agent Ground Rules

Interactive Three.js `0.187.0` (`three/webgpu` + TSL) + Rapier3D open-world previsualization of Galopprennbahn Bremen (*Truth Gets Stranger Through Fiction*).

## Shared Vocabulary (Zero-Ambiguity Coordinates & Systems)

- **World space**: Right-handed Y-up meters, centered on `SITE_BOUNDS` (`src/config/site.js`). Tower datum = `5.190 m` DHHN2016.
- **Coordinate helpers**: Always convert via `towerLocalToWorld`, `worldToTowerLocal`, `trackLocalToWorld`, `geoToWorld` (`src/config/site.js`).
- **Terrain ground truth**: Always place objects with `terrainSystem.sampleTerrainHeight(wx, wz)` and register obstacles with `registerCollider` + `registerGrassExclude`.
- **Single-source architecture map**: Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before touching unfamiliar systems; update it when adding modules or keybindings.
- **50 Realism Subagents**: Delegate scoped realism work via the `realism-subagents` skill or [`.agents/subagents/REGISTRY.md`](.agents/subagents/REGISTRY.md) (`node scripts/subagents.mjs --cluster <slug>` / `--show <id>`).

## Chronological Experience Ledger (Recall Before Editing)

Query past trade-offs, pitfalls, and measured deltas in chronological order before non-trivial edits:

```bash
node scripts/ledger.mjs --last 6
node scripts/ledger.mjs --domain camera
node scripts/ledger.mjs --search "wall clip"
```

Append a concise entry via `node scripts/ledger.mjs add ...` whenever shipping a feature, fixing a subtle bug, or choosing a non-obvious architectural trade-off.

## Non-Negotiable Quality Gates (Descartes' Razor)

Every visual, physics, or asset change is complete only after all four hold:
1. `npm run build` exits `0`.
2. `npm run audit:perf` passes every budget (`<= 1800` meshes, `<= 400` shadow casters, `<= 4.5M` tris, `0` console errors, `0` warnings).
3. Headless WebGPU Chromium screenshots visually confirm the changed scene or animation state with zero clipping, floating, or z-fighting.
4. Replies end with a compact **Code Spotlight** (2–4 `file:line` pointers to the core logic changed) so the developer retains the full mental model of the codebase.
