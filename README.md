# Galopprennbahn Bremen

Interactive 3D open-world study and exhibition previsualization of the commentator tower and grounds at the former Galopprennbahn in Bremen (`53.0725° N, 8.8907° E`). It pairs a contemplative opening tableau inspired by Steve McQueen's *Running Thunder* (2007) with a georeferenced WebGPU open world, a three-floor Muybridge rear-projection installation, a rigged third/first-person visitor, and a playable 9-hole infield golf course.

Live site: <https://parsaa74.github.io/Documentation-for-Truth-gets-Stranger-through-Fiction/>

Companion studies & documentation:
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — Runtime architecture, module map, coordinate systems, state machine, and debug telemetry API.
- [`docs/ASSET_PIPELINE.md`](./docs/ASSET_PIPELINE.md) — Blender character & sleeping horse asset pipelines, geodata scripts, and verification checklist.
- `./map-sketches/` — 1860, 1924, and 2025 map overlays.
- `./topology/` — 3D time-stack topology viewer. Protected 1951 to 2019 historical aerials are gitignored and omitted from `dist/`.

## Running locally

```bash
npm install
npm run dev      # local dev server at http://localhost:4173
npm run build    # static production bundle in dist/
npm run preview  # serve dist/ locally
```

To refresh Bremen open geodata (1 m LiDAR DGM1, 2025 DOP10 orthophoto, DOM1 canopy, OSM features), regenerate botanical GLBs, optimize the 2026 vehicle/bike/dog GLBs, rebuild the playable character and 5 rigged NPC GLBs in Blender, or regenerate the bilingual voiceover & field-recorded foley audio:

```bash
npm run data:bremen
python3 scripts/generate_world_assets.py
blender --background assets/models/character/visitor.blend --python scripts/add_beanie_and_werder_scarf.py
python3 scripts/fetch_bremen_3d_assets.py
blender --background --python scripts/optimize_bremen_3d_assets.py
blender --background --python scripts/generate_bremen_npcs.py
python3 scripts/fetch_bremen_foley.py
python3 scripts/generate_bremen_voices.py
python3 scripts/generate_bremen_voices_de.py
```

## What is in the scene

- **Opening Tableau & Bilingual Interface (English / Deutsch)**: Opens on a calm, gently breathing glossy-black thoroughbred (`assets/models/sleeping-horse.glb`) resting in the open sunlit infield meadow grass, paired with a bold keyboard- and mouse-navigable left menu (`Start`, `Options`, `Exit`) and a compact `EN` / `DE` bilingual switcher (mirrored in `Options` -> `Language`, powered by `src/game/i18n.js` and persisted in `localStorage`) that translates menus, HUD prompts, placards, journal entries, and NPC voiceovers live.
- **Playable Character**: Rigged Blender visitor (`assets/models/character/visitor.glb`) wearing a ribbed knit Bremen beanie and an SV Werder Bremen fan scarf (Fanschal), featuring speed-locked locomotion (`Idle`/`Walk`/`Run`/`Jump`), automatic & manual anatomical gestures (`CheckWatch`, `LookAround`), third/first-person camera switching, and a volumetric night flashlight.
- **Georeferenced Bremen Site**: Covers `8.885 to 8.902° E` and `53.069 to 53.078° N` on Bremen's 1 m LiDAR DGM1 elevation grid (`assets/geodata/dgm1-terrain.bin`, tower base at `5.190 m` DHHN2016) and 2025 DOP10 orthophoto (`3200x2808`), surrounded by a seamless lowland horizon skirt.
- **2026 Modern Bremen World & Streetscape**: Real textured Draco-compressed 3D GLB vehicles (`Mercedes-Benz EQS`, `Audi e-tron GT`, `Audi RS Q3 Sportback`, `BMW M4 Competition`, `Tesla Model X`) fitted with Bremen `HB · ...E` EU plates, live traffic and a real textured Draco GLB BSAG crimson-red eCitaro G electric bus (`bus_bsag.glb` with animated wheels, Line 25) along Ludwig-Roselius-Allee, DHL Packstation 142 (`dhl_packstation.glb`), 16 park benches (`park_bench.glb`), 9 street trash bins (`trash_bin.glb`), real 3D EV hyperchargers, digital BSAG departure display, real 3D city bicycles, e-bikes, wooden-bed cargo bikes (*Lastenräder*), motor scooters, and procedural TSL window/Klinker/solar facades across 630 surrounding Vahr & Neue Vahr buildings.
- **Living Bremen NPCs, Quest & Rideable E-Bike**: Five named interactive locals (`Maren`, `Hannes`, `Lina`, `Dr. Tarek`, `Svenja`) powered by photorealistic rigged MakeHuman/MPFB2 Draco GLBs with real skeletal `Idle`/`Walk`/`Run`/`LookAround` animations, distance-based animation throttling, player head-tracking, and weather- and stage-reactive dialogues — plus cloned joggers/strollers, a dog-walker with a real textured German Shepherd, cyclists along the red-brick cycleways, the multi-stage `"Spuren der Rennbahn"` exploration quest, 6 discoverable Bremen landmarks, a rideable Bremen e-bike (`B` mount/dismount, `Shift` boost, `K` brass bell, rotating axle wheels), a 35mm Field Camera (`C`), and a persistent Field Journal (`J`) with quest tracker and live minimap pins.
- **Architecture & Landmarks**: Commentator tower (`DEHB01ALp0000SXw`, UTM `492676.423 E / 5880339.965 N`) and 51 surrounding buildings from Bremen's March 2026 LoD2 CityGML dataset, 630 outer Vahr OSM buildings, walkable exterior/spiral stairs, operable rear doors, 3 backlit exhibition wall placards, 1907 arched wooden grandstand, ATLANTIC Hotel terrace, twin-octagon Tote pavilion, rebuilt Bremen roads with wet-road TSL puddles and rain ripples, red-brick cycleways, Ludwig-Roselius-Allee streetlamps, Führring, and stables.
- **Rear-Projection Installation**: Three projection floors run Eadweard Muybridge's 1887 galloping horse sequence (public domain) through rear-projection diffusion film modeled on a provisional Acer H6517ST profile (`3000 ANSI lm`, `1920x1080`, `0.50:1` throw), accompanied by volumetric TSL interior projector beams with floating dust motes and an interactive 3-floor Projector Control Desk (`P` or `E` inside the tower: `1`/`2`/`3` floor toggles, reactive/synced/freeze modes, speed/desync/scrub). Motion on the grounds drives and desynchronizes the three floor timelines; 15 Draco-optimized white stationary GLB horses (`assets/models/oval-horse.glb`, 94% smaller than `Untitled.glb`) stand inside the 1.8 km turf oval.
- **Live Weather, Atmosphere & Nature**: Exhibition timeline (18–24 Sep 2026, ECMWF EC46 outlook) or live Bremen weather via Open-Meteo (DWD ICON-D2 / Bright Sky fallback), golden-hour horizon and rim lighting, wet-road puddles and rain ripples, 12 carved OSM ponds, 372 botanical GLB trees, 232 scrub bushes, and RVT-matched 3D grass clusters with a 128×128 GPU wake field responding to footsteps, the sleeping horse, and rolling golf balls.
- **Spatialized 3D Audio, Bilingual Voices, Field Foley & Mobile Touch**: Camera-anchored 3D HRTF WebAudio (`AudioListener`) combining **8 real field-recorded Bremen foley tracks** (`assets/audio/foley/`, `495 KB` total via `scripts/fetch_bremen_foley.py`: sleeping-horse breathing, Eurasian blackbird song, North-Sea lowland wind/rain, 16mm projector, pond water, German street traffic, and pneumatic bus air-brake) with **126 Gemini TTS Opus `.ogg` voice clips** (`65` English + BSAG Linie 25 German transit PA + ambient *"Moin!"* greetings in `assets/audio/voices/` via `scripts/generate_bremen_voices.py`, and `61` native North-German NPC clips in `assets/audio/voices/de/` via `scripts/generate_bremen_voices_de.py`), plus Doppler traffic pass-bys, Bus 25 electric traction motor / departure chime, surface-aware footsteps, camera shutter / discovery / bell SFX, and dedicated **Master / Ambience / Effects / Voices** sliders in Options. Three.js `0.187.0` `WebGPURenderer` (automatic WebGL2 fallback) ships with deferred background hydration of non-title GLBs & Rapier3D WASM, lazy-loaded `golf-course` and `splats-3dgs` Vite chunks, tiered vehicle/shadow LOD (`Balanced` / `High` / `Ultra`), responsive mobile/tablet HUD with auto-detected touch controls, lower-right georeferenced minimap with bike and quest pins, and drag-and-drop `.spz`/`.ply`/`.ksplat`/`.splat` Gaussian splat loading.

## Controls

### Opening & Pause Menu
- `↑` / `↓` or `W` / `S` (`Home` / `End`): Navigate `Start` / `Resume`, `Options`, `Exit`
- `Enter` / `Space`: Activate selected menu item
- `Esc`: Open/close pause menu or dismiss `Options`

### Exploration (`pov`)
- `W/A/S/D` or Arrow keys: Move (`Shift` to sprint or e-bike boost, `Space` to jump)
- Click-drag (or double-click / right-click for Pointer Lock): Look / orbit camera
- `E`: Talk to nearby Bremen NPCs, read tower placards, inspect landmarks, operate the Projector Control Desk, or open/close rear tower doors
- `P`: Open/close the 3-floor Muybridge Projector Control Desk inside the tower (`1`/`2`/`3` toggle floors F1–F3; switch reactive/synced/freeze modes and adjust speed/desync/scrub)
- `B`: Mount or dismount the Bremen e-bike (`K` rings the brass bell while riding)
- `C`: Capture a 35mm field photo into the Field Journal (auto-logs nearby landmarks)
- `J`: Toggle the Bremen Field Journal (`"Spuren der Rennbahn"` quest tracker, landmarks, locals met, contact sheet)
- `V`: Toggle Third-Person / First-Person camera
- `F`: Toggle handheld volumetric night flashlight
- `H`: Trigger idle gesture (`CheckWatch` / `LookAround`)
- `N`: Quick toggle between Bremen afternoon daylight and night
- `M`: Cycle minimap zoom
- `G`: Switch between Exploration and 9-Hole Golf

### Touch Devices (Mobile & Tablet)
- Touch controls auto-activate on touch-capable displays (and can be overridden in `Options`): drag the left virtual thumbstick (push to the outer ring to sprint), drag the right side of the screen to look around, and use the right-hand action cluster for interact, jump, photo, journal, flashlight, and bike controls.

### 9-Hole Infield Golf (`golf`)
- `A` / `D` or drag scene: Aim shot
- `Q` / `E`: Switch across 11 clubs (`DR` through `SW` plus `PT`)
- `Z` / `X`: Shape draw or fade
- `Tab`: Toggle overhead scout view
- `Space` (or Swing button): 3-click swing meter

Use `Options` (from the opening or pause menu) to switch language (`English` / `Deutsch`), switch views (`Explore grounds`, `9-Hole golf & range`, `Inside commentator tower`, `Aerial overview`), tune Master / Ambience / Effects / Voices spatial audio levels, toggle Touch Controls, scrub the September 2026 exhibition timeline or live Bremen weather, change render quality & LOD tiers, or load a custom 3DGS capture.

## Site data and credits

- Elevation, orthophoto, and 3D buildings: Landesamt GeoInformation Bremen (DGM1, DOM1, DOP10 2025, LoD2 2026, open data; attribution: GeoBasis-DE / GeoInformation Bremen).
- Historical maps (1860 and 1924): Freie Hansestadt Bremen, Senator für Kultur (CC BY via MetaVer). Historical aerials from 1951 to 2019 are fee-based and legally protected, so they stay local and excluded from published builds.
- Roads, ponds, paths, and outer footprints: OpenStreetMap contributors.
- Weather: Open-Meteo (ECMWF EC46 seasonal outlook and live DWD ICON-D2) and DWD Bright Sky.
- Projected horse sequence: Eadweard Muybridge (1887), public domain via Wikimedia Commons.
- 3D vehicles, EV charger, bicycles, cargo bike, scooter, German Shepherd, and Draco decoder: BlenderKit Free CC0 / Royalty-Free creators, MakeHuman/MPFB2 CC0, and Google Draco (Apache-2.0); full creator & license attributions in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
- Grass rendering reference: adapted from [FluffyGrass](https://github.com/thebenezer/FluffyGrass) (MIT; see `THIRD_PARTY_NOTICES.md`).
- Reference photos in `assets/reference/` are kept for local concept work. Review reproduction permissions for third-party BremenGalopp and press photos before public publication; `commentator-tower-ground-2026.jpg` is an on-site reference photo.

## Notes before production

The coordinates, terrain elevation, orthophoto, and LoD2 building shells are real data, but LoD2 carries no window openings or interior structure. Window bays, interior rooms, and projector optics are still provisional. Before installing on site:

1. Measure the real window apertures, mullions, slab heights, and throw distances on all three floors, or capture a full photogrammetry / 3DGS scan.
2. Confirm whether the HfK Bremen loan unit listed as "Acer 6517" is the short-throw H6517ST, and test actual lumen output, glass reflection, and diffusion film on site.
3. Survey power, blackout, ventilation, interior obstructions, and audience sightlines across the track.
4. Choose and privacy-test the real motion sensor or camera feed that replaces pointer/walk input (`window.trackMotion`).
