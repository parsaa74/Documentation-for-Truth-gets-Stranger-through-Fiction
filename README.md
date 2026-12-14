# Galopprennbahn Bremen

Interactive 3D study of the commentator tower and grounds at the former Galopprennbahn in Bremen (`53.0725° N, 8.8907° E`). It combines a three-floor rear-projection previsualization for the exhibition with a georeferenced WebGPU open world and a playable 9-hole infield golf course.

Live site: <https://parsaa74.github.io/Documentation-for-Truth-gets-Stranger-through-Fiction/>

Companion studies in this repository:
- `./map-sketches/`: 1860, 1924, and 2025 map overlays.
- `./topology/`: 3D time-stack topology viewer. Protected 1951 to 2019 historical aerials are gitignored and omitted from `dist/`.

## Running locally

```bash
npm install
npm run dev      # local dev server at http://localhost:4173
npm run build    # static production bundle in dist/
npm run preview  # serve dist/ locally
```

To refresh the Bremen open geodata (1 m LiDAR DGM1, 2025 DOP10 orthophoto, DOM1 canopy, and OSM features) or regenerate the botanical tree models and PBR ground textures:

```bash
npm run data:bremen
python3 scripts/generate_world_assets.py
```

## What is in the scene

The site covers `8.885 to 8.902° E` and `53.069 to 53.078° N` on top of Bremen's 1 m LiDAR DGM1 grid (`4,000,000` points streamed into `assets/geodata/dgm1-terrain.bin`, with the tower base at `5.190 m` DHHN2016) and the 2025 DOP10 orthophoto (`3200x2808`). Beyond the 1.14 km site boundary, a lowland skirt blends the ground into the horizon.

The commentator tower (`DEHB01ALp0000SXw`, UTM `492676.423 E / 5880339.965 N`) and 51 surrounding buildings within 250 m come from Bremen's March 2026 LoD2 CityGML dataset, with 630 distant Vahr buildings from OpenStreetMap. On-site photographs ground the tower facade, the straight lower side stair, the operable rear doors and interior rooms, the 1907 arched wooden grandstand with its rear glass canopy, the ATLANTIC Hotel terrace pergola and parallax-mapped glazing, the twin-octagon Tote pavilion, and the Ludwig-Roselius-Allee streetlamps.

Three projection floors run Eadweard Muybridge's 1887 galloping horse sequence (public domain) through rear-projection diffusion film modeled on a provisional Acer H6517ST profile (`3000 ANSI lm`, `1920x1080`, `0.50:1` throw). When nobody moves, the frames hold still. Walking releases the timelines; sprinting accelerates and desynchronizes the three floors. Fifteen white stationary GLB horses (`assets/models/Untitled.glb`) stand inside the curved 1.8 km turf oval.

Nature and lighting respond to either the exhibition timeline (every minute from 18 to 24 September 2026, defaulting to 20:00 CEST on 18 September with a six-hourly ECMWF EC46 outlook) or live Bremen weather from Open-Meteo (DWD ICON-D2, with DWD Bright Sky as fallback). Twelve carved OSM ponds, 372 trees across three botanical GLB species (oak/linden, silver birch, and pond willow), 232 hawthorn scrub bushes, and over 110,000 curved 3D grass clusters (~1 million blades) react to wind, rain, and wetness. A 128x128 GPU wake field bends grass around walking footsteps and rolling golf balls, then lets the blades spring back over a few seconds.

Rendering runs on Three.js `0.187.0` `WebGPURenderer` (falling back to WebGL2 automatically) with TSL shaders, Cascaded Shadow Maps, GTAO, selective bloom, Rapier3D WASM physics, and opt-in procedural WebAudio. You can also drop a `.spz`, `.ply`, `.ksplat`, or `.splat` Gaussian splat capture onto the viewport to composite real photogrammetry with the live projection windows (see `scripts/splat_pipeline/` for frame extraction and training scripts).

## Controls

Five camera modes sit in the top-right bar:

- Audience, Inside, and Context: drag to orbit, scroll or pinch to zoom. Pointer movement simulates motion on the track for the projection trigger.
- Walk: click the canvas to capture the mouse (`Esc` releases it). Use `W/A/S/D` to walk, `Shift` to sprint (up to `12.5 m/s` on open ground, capped on stairs), `Space` to jump, and `E` to open or close rear tower doors. Both the side stair and rear spiral stair are walkable.
- Golf: play a 9-hole Par 34 course or the covered driving range laid out across the 30-hectare infield. Use `A/D` or drag the scene to aim, `Q/E` to switch across 11 clubs (`DR` through `SW` plus `PT`), `Z/X` to shape draws or fades, `Tab` for the overhead scout view, and `Space` (or the Swing button) for the 3-click swing meter. Ball flight models dimpled drag, Magnus spin, live Bremen wind shear, wet Stimpmeter green slopes, sand bunkers, tree impacts, and pond hazards.

Use the bottom bar to switch between the September 2026 exhibition timeline and live Bremen weather, or open `World & 3DGS` for manual weather presets, render quality tiers (`Balanced`, `High`, `Ultra`), alignment grids, and 3DGS transform sliders.

## Site data and credits

- Elevation, orthophoto, and 3D buildings: Landesamt GeoInformation Bremen (DGM1, DOM1, DOP10 2025, LoD2 2026, open data; attribution: GeoBasis-DE / GeoInformation Bremen).
- Historical maps (1860 and 1924): Freie Hansestadt Bremen, Senator für Kultur (CC BY via MetaVer). Historical aerials from 1951 to 2019 are fee-based and legally protected, so they stay local and excluded from published builds.
- Roads, ponds, paths, and outer footprints: OpenStreetMap contributors.
- Weather: Open-Meteo (ECMWF EC46 seasonal outlook and live DWD ICON-D2) and DWD Bright Sky.
- Projected horse sequence: Eadweard Muybridge (1887), public domain via Wikimedia Commons.
- Grass rendering reference: adapted from [FluffyGrass](https://github.com/thebenezer/FluffyGrass) (MIT; see `THIRD_PARTY_NOTICES.md`).
- Reference photos in `assets/reference/` are kept for local concept work. Review reproduction permissions for third-party BremenGalopp and press photos before public publication; `commentator-tower-ground-2026.jpg` is an on-site reference photo.

## Notes before production

The coordinates, terrain elevation, orthophoto, and LoD2 building shells are real data, but LoD2 carries no window openings or interior structure. Window bays, interior rooms, and projector optics are still provisional. Before installing on site:

1. Measure the real window apertures, mullions, slab heights, and throw distances on all three floors, or capture a full photogrammetry / 3DGS scan.
2. Confirm whether the HfK Bremen loan unit listed as "Acer 6517" is the short-throw H6517ST, and test actual lumen output, glass reflection, and diffusion film on site.
3. Survey power, blackout, ventilation, interior obstructions, and audience sightlines across the track.
4. Choose and privacy-test the real motion sensor or camera feed that replaces pointer/walk input (`window.trackMotion`).
