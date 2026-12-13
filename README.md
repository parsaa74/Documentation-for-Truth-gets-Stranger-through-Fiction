# Galopprennbahn Bremen — WebGPU Open World & Projection Study

Interactive georeferenced **WebGPU + TSL + Rapier3D physics + 3D Gaussian Splatting (3DGS)** open-world and three-floor rear-projection previsualization for the commentator/steward tower at Bremen’s former Galopprennbahn (`53.0725° N, 8.8907° E`).

**Live:** <https://parsaa74.github.io/Documentation-for-Truth-gets-Stranger-through-Fiction/>

**Historical map sketches:** `./map-sketches/`

**Historical topology study:** `./topology/` (local research preview; protected 1951–2019 aerials are gitignored and omitted from `dist/`)

## Run & Build

```bash
npm install
npm run dev      # http://localhost:4173
npm run build    # outputs GitHub-Pages-ready static bundle in dist/
npm run preview  # preview dist/ locally
```

Refresh real Bremen open geodata (1 m LiDAR DGM1 + DOM1 canopy + OSM nature/water):

```bash
npm run data:bremen
```

## What's New in the WebGPU Open-World + 3DGS Architecture

- **Three.js `0.187.0` `WebGPURenderer` + TSL (`src/engine/renderer.js`):** Automatic WebGL2 fallback, Cascaded Shadow Maps (`CSMShadowNode`), Ground Truth Ambient Occlusion (`GTAONode`), selective HDR `BloomNode`, and `Balanced` / `High` / `Ultra` quality tiers.
- **Real Surveyed Bremen Geodata (`scripts/fetch_bremen_world_data.py` → `assets/geodata/`):**
  - Streams Bremen’s official **1 m LiDAR DGM1** tiles via HTTP Range requests (`4,000,000` points; tower base surveyed at `5.190 m` DHHN2016) into `dgm1-terrain.bin`.
  - Cross-references Bremen **DOM1**, **DOP10 2025**, and **OpenStreetMap** (`15` water ponds, `33` waterways, `365` paths, `486` georeferenced trees) into `site-nature.json` and `site-surface-mask.png`.
- **Live Real-Time Bremen Weather + Exhibition Timeline (`src/data/weather.js`, `src/world/atmosphere.js`):**
  - Switch between **Exhibition (18–24 Sep 2026)** and **Live Bremen** (live CORS feed from Open-Meteo DWD ICON-D2 with DWD Bright Sky fallback), plus manual weather overrides.
  - Physical Preetham `SkyMesh` with volumetric clouds, dynamic `PMREMGenerator` sky IBL, twilight cloud veil, astronomical starfield, dew-point ground mist, and wind-driven rain streaks.
- **Dynamic Nature & Weather-Coupled Materials (`src/world/terrain.js`, `src/world/nature.js`):**
  - Multi-scale TSL terrain shader forming reflective rainwater puddles with animated ripples in genuine DGM1 topographic depressions, plus animated Fresnel ponds.
  - Up to **96,000+ GPU-animated grass tufts** with live Bremen wind waves and interactive player footstep parting, plus **486 instanced botanical trees** with live canopy wind sway and backlit leaf translucency.
- **Rapier3D WASM Physics (`src/physics/worldPhysics.js`):** Real `129×129` DGM1 heightfield collider, solid tower walls/slabs/arch piers, walkable photo-aligned side stair + rear spiral stair treads, toggleable rear door colliders (`E`), and tree trunk colliders.
- **Hybrid 3D Gaussian Splatting (`src/world/splats.js`, `scripts/splat_pipeline/`):**
  - Native Three.js WebGPU `GaussianSplat` loader supporting `.spz`, `.ply`, `.ksplat`, and `.splat` via manifest (`assets/splats/manifest.json`) or drag-and-drop, with live alignment sliders and procedural-shell replacement so real photogrammetry splats composite directly around the live 3-floor Muybridge rear-projection windows.
  - Includes `scripts/splat_pipeline/extract_frames.py` and `train_splat.sh` for your on-site Lumix/Sony footage.
- **Procedural Spatial WebAudio (`src/audio/soundscape.js`):** Opt-in weather-coupled wind gusts, rain, interior room muffling, and surface-aware footsteps.

## Controls

- Switch between **Audience**, first-person **Walk**, interior **Inside**, and oblique **Context** views
- In **Walk**, `W/S` moves relative to the camera, `A/D` strafes, `Shift` sprints, `Space` jumps, and the mouse looks independently; movement uses eased acceleration/braking, smoothed high-speed steering, a two-step human gait, and terrain-following camera motion. Sprinting reaches **12.5 m/s (45 km/h)** with a widened field of view, nonlinear full-stride gait scaling from 1.65 m walking strides to exaggerated 9.2 m sprint bounds instead of rapid baby steps, while the previous temporal/radial sprint post-process is disabled because its off-screen compositing changed perceived scene exposure; `prefers-reduced-motion` also disables the remaining sprint lens effects. The rear spiral stair is walkable and carries the camera between slab-aligned landings; press `E` near a rear door to open or close it and enter that floor. Click the scene to capture the mouse and press `Esc` to release it
- Outside Walk mode, pointer movement simulates track activity
- At rest the projected horse frames are held; walking releases them, while running accelerates and fractures the three floor timelines
- Scrub every minute of the complete exhibition, Friday 18 September through Thursday 24 September 2026, with date-specific Bremen solar lighting and a six-hourly ECMWF EC46 weather-outlook scenario
- In Audience, Inside and Context views, drag to orbit and use the wheel/pinch to zoom

## Geospatial implementation

- The site plane is georeferenced to `8.885–8.902° E / 53.069–53.078° N`.
- `site-orthophoto-2025.jpg` and the high-resolution tower-area inset come from Bremen's official 2025 DOP10 WMS.
- The tower uses the official UTM center `492676.423 E / 5880339.965 N` (approximately `53.07249° N, 8.89069° E`).
- The 51 buildings within 250 m of the tower use Bremen's March 2026 official LoD2 CityGML geometry, including measured footprints, elevations and roof forms. The Atlantic Hotel complex is 19.627 m high, the Turf Lounge/principal grandstand footprint 11.330 m and an adjacent block 9.220 m; the former 3 m OSM proxies are excluded. See `docs/site-context-research.md`.
- Beyond 250 m, lightweight building masses are generated from the 630 OpenStreetMap footprints in `assets/site-buildings.json`.
- The orthophoto ground is subdivided into subtle long undulations, with a level tower foundation and terrain-following turf track. The track is aligned independently of the tower to the white DOP10 fence traces about 24–48 m northeast of it, rather than the earlier assumed corridor beside the façade. It combines locally generated albedo/height textures with 24,000 short shader-instanced alpha-cutout tufts (10,000 on small screens), root-to-tip color variation and animated wind, adapting the MIT-licensed rendering approach demonstrated by [FluffyGrass](https://github.com/thebenezer/FluffyGrass). Continuous pale race rails replace the earlier road-like lane dashes and sensor fence. Terrain elevation remains a visual approximation, not surveyed DGM data.
- The exterior shell loads from the extracted official LoD2 GLB. The close September 2026 ground photograph (`commentator-tower-ground-2026.jpg`) now grounds the track façade: weather-streaked render, block parapets, black drip edges, framed/transomed glazing, an asymmetric top window beside a ribbed roller shutter, a corrugated galvanized hood, the genuinely open arched base with recessed glazed link and cross-bracing, sparse ledge growth, drainage, and the straight lower side stair. In Walk mode, that stair has tread-matched collision heights and a walkable top landing. It is offset clear of the side wall and linked by a guarded bridge to the first rear-stair landing, creating one continuous route to the existing operable rear door; sprint input is safely limited to stair pace while on the flight. The earlier provisional rear spiral is hidden in the frontal Audience view but remains visible in Walk, Inside and Context modes to show the connected circulation route between slab-aligned landings and operable doors; its tread/landing height field stays continuous and upper rooms reject entry except through an open rear door. Clear window openings remain approximately `5.97 × 1.14 m`, `5.97 × 1.18 m`, and `2.63 × 1.40 m` (±0.15 m); see `docs/projector-and-window-study.md`. Restrained hotel and grandstand window runs are aligned to named OSM footprints and the retained oblique photographs; they are visual façade approximations, not surveyed detail.
- The installation is modeled as **three-floor rear projection** using a provisional Acer H6517ST profile: 3000 ANSI lm, 1920×1080, 0.50:1 fixed throw and 85% illumination uniformity. HfK publicly lists only “Acer 6517”, so the ST suffix must be confirmed. Each opening uses a stencil-cut aperture through the otherwise solid LoD2 façade, revealing a provisional 3D control room with floor, ceiling, walls, consoles and monitors; it then layers physically transmissive glass, additive diffusion film, and an outer reflection. While an exterior camera is still, [`three-gpu-pathtracer`](https://github.com/gkjohnson/three-gpu-pathtracer) progressively traces closed 12 mm panes with an IOR of 1.52, GGX roughness, Beer–Lambert tinting, Fresnel reflection and a weather/solar equirectangular environment. It traces a glass-only BVH into a transparent quarter-resolution layer over the live raster scene, preserving animated video, rain and instanced grass; a matching Fresnel shader is used while moving and on unsupported views. Lamp age, full-frame overscan loss, film/glass efficiency and film-reflected ambient light determine each floor’s luminance and continuous daylight-to-twilight washout; the smaller top pane consequently appears sooner and brighter. Canvas alpha adds lens/screen edge falloff.
- Walk mode starts on the lateral track but allows camera-relative free roaming across the georeferenced site; vertical look angle does not affect ground movement direction.
- Fifteen stationary instances of `assets/models/Untitled.glb` stand at non-overlapping randomized positions, headings, scales, lean angles and one of three baked idle poses along the DOP10-aligned track. Only millimetre-scale breathing and weight-shift motion remains in place, with no directional travel or gait. Body/hair materials are overridden to white.
- The interactive media study uses Eadweard Muybridge’s 1887 galloping race-horse sequence (public domain, via Wikimedia Commons). Pointer movement or first-person walking currently simulates an anonymous tower-camera signal; the same input can later be replaced by TouchDesigner OSC/WebSocket data without placing visible sensor hardware in the field.
- The default environment is calculated for Bremen at **20:00 CEST on Friday 18 September 2026**, when the simulation reaches approximately 97% projection contrast. The timeline spans all 10,080 minutes of the seven exhibition days; its final selectable minute is 23:59 CEST on 24 September.
- Weather drives procedural cloud cover, sunlight attenuation, haze, rain, surface wetness and grass wind. `assets/weather/bremen-ec46-2026-09-18-24.json` preserves the fetched source values and metadata. This is an **ECMWF EC46 control-member sub-seasonal scenario**, not a deterministic local forecast: the 36 km, 51-member model is not bias-corrected and should be refreshed when the exhibition enters the operational forecast window.
- Three.js r171 and a browser bundle of `three-gpu-pathtracer` 0.0.21/`three-mesh-bvh` 0.8.3 are vendored locally under `vendor/`; the demo has no runtime CDN dependency.

## Sources

- [Open-Meteo Seasonal Forecast API](https://open-meteo.com/en/docs/seasonal-forecast-api) — ECMWF EC46 sub-seasonal outlook used for the six-hourly weather scenario; fetched 21 August 2026
- [GeoInformation Bremen: official aerial products](https://www.geo.bremen.de/produkte/luftbildprodukte-11703) — 2025 DOP10 true orthophoto, open data; attribution: © GeoBasis-DE / GeoInformation Bremen
- [MetaVer: Historische Karten von Bremen](https://metaver.de/trefferanzeige?docuuid=1D24581D-B379-4B58-976B-7CC133721B2B) — official georeferenced 1860 and 1924 map scans used in the standalone data-visualization sketches; source credit: Freie Hansestadt Bremen, Senator für Kultur, CC BY
- [MetaVer: Orthophotos und Historische Luftbilder Land Bremen](https://metaver.de/trefferanzeige?docuuid=92DDABFD-65BD-453A-9312-CCBE833456A3) — 1951–2019 chronology used in the local 3D topology study; the metadata marks historical imagery as fee-based and legally protected, so reproduction rights must be obtained before public deployment
- [GeoInformation Bremen: official LoD1/LoD2 building models](https://www.geo.bremen.de/produkte/3d-produkte/3d-gebaeudemodelle-11892) — source of the tower’s current exterior GLB
- [OpenStreetMap](https://www.openstreetmap.org/way/211047902) — racecourse and surrounding building footprints; © OpenStreetMap contributors
- [BremenGalopp aerial photographs](https://www.bremengalopp.de/galopprennbahn-in-der-vahr/luftaufnahmen/) — oblique tower/site reference; photographs credited there to Bremer Rennverein e.V.
- [Weser-Kurier: referendum reporting (2019)](https://www.weser-kurier.de/bremen/stadtteil-mitte/volksentscheid-zur-galopprennbahn-in-bremen-rueckt-naeher-doc7e4f2i02ar7xadky7up) — 30-hectare site and 29,000+ petition signatures
- [buten un binnen: concerts at the former course (2025)](https://www.butenunbinnen.de/nachrichten/galopprennbahn-bremen-konzerte-100.html) — announced 2026 use and reported 7,000-person capacity
- [Deutscher Galopp: 200-year milestones](https://www.deutscher-galopp.de/gr/200-jahre/meilensteine/) — Bremer Reit-Club/Rennverein history, 1857 founding and regular Vahr racing from 1907
- [Eadweard Muybridge: race horse](https://commons.wikimedia.org/wiki/File:Muybridge_race_horse.webm) — 1887 galloping sequence, public domain
- [ATLANTIC Hotel: grandstand and grounds](https://www.atlantic-hotels.de/hotel-galopprennbahn-bremen/rennbahn-gelaende/tribuene/) — grandstand, crowds and site context
- [HfK Bremen Zentrale Ausleihe](https://www.hfk-bremen.de/de/ueber-die-hochschule/zentrale-orte/zentrale-ausleihe) — public projector inventory; confirms BenQ TH681 and an Acer 6517 with unspecified suffix
- [BenQ TH681 specifications](https://www.projector-database.com/pro/benqth681-en.html) and [Acer H6517ST specifications](https://www.projector-database.com/pro/acerh6517st-en.html) — lumen, lens, throw, contrast and chassis references used in the feasibility study
- [`three-gpu-pathtracer`](https://github.com/gkjohnson/three-gpu-pathtracer) — progressive GPU path-traced GGX transmission/reflection overlay for the commentator-tower panes
- [Three.js `MeshPhysicalMaterial`](https://threejs.org/docs/#api/en/materials/MeshPhysicalMaterial) and [transmission example](https://threejs.org/examples/webgl_materials_physical_transmission.html) — physical glass transmission, IOR and thickness approach
- [Three.js `VideoTexture`](https://threejs.org/docs/#api/en/textures/VideoTexture) — reference for GPU video-texture updates; this demo retains per-floor canvas intermediates for temporal processing
- [Pro Display rear-projection film](https://prodisplay.com/projection-screens/rear/rear-projection-film/) — reference for neutral-grey diffusion film, viewing angle, contrast and ambient-light behavior

Downloaded reference images are retained in `assets/reference/` for this local concept study and shown with links back to their source pages. `commentator-tower-ground-2026.jpg` is the user-supplied on-site design reference. The official DOP is open data with attribution; review reproduction permissions for the BremenGalopp and press images before public publication.

## Extracted official tower model

The downloaded 2026 Bremen LoD2 dataset contains the tower as building `DEHB01ALp0000SXw` in tile `LoD2_32_492_5880_2_HB.gml`.

Generated assets:

- `assets/models/commentator-tower-lod2.glb` — centered, validated tower GLB
- `assets/models/commentator-tower-context-lod2.glb` — 51 official surrounding buildings within 250 m
- `assets/models/commentator-tower-lod2.json` and `commentator-tower-context-lod2.json` — dimensions, CRS and local origins
- `assets/models/commentator-tower-source.gml` and `commentator-tower-context-lod2-source.gml` — extracted CityGML sources
- `scripts/extract_citygml_context.py` — reproducible radius-based context extraction
- `scripts/citygml_to_glb.py` — reproducible Blender converter
- `scripts/generate_grass_texture.py` — deterministic racecourse surface and tuft-mask generator
- `scripts/fetch_weather_outlook.py` — reproducible EC46 outlook refresh

See `THIRD_PARTY_NOTICES.md` for the FluffyGrass attribution and MIT license.

Official dimensions are approximately `7.726 × 6.590 × 13.127 m`, with UTM center `492676.423 E / 5880339.965 N`. The GLB contains separate wall, roof and ground materials, 84 vertices and 40 triangles.

## Important limitation

The site location, orthophoto and official outer shell are real, but LoD2 does not contain windows or interior geometry. The track-facing window arrangement and visible lower side stair are now grounded in the supplied photographs; unseen elevations, upper-floor circulation, interior construction, material reflectance and projector specifications are not final. Before production:

1. obtain drawings or capture full photogrammetry;
2. measure every pane, mullion, floor level and available interior throw;
3. survey interior obstructions, power, blackout, cooling and audience sightlines on all three floors;
4. confirm whether HfK's “Acer 6517” is the assumed H6517ST, inspect lamp hours, and test lens coverage, measured output, glazing loss and rear-projection film;
5. choose and privacy-test the fence-sensor or camera-tracking system;
6. augment the official shell with surveyed façade/interior geometry and export projector-camera guide renders.
