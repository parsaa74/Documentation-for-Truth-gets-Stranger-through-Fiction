# Galopprennbahn projection demo

Interactive georeferenced WebGL projection previz for the commentator/steward tower at Bremen’s former Galopprennbahn.

## Run

```bash
python -m http.server 4173
```

Open <http://localhost:4173>.

## Controls

- Switch between **Audience**, first-person **Walk**, interior **Inside**, and **Site** views
- In **Walk**, `W/S` moves along the track, `A/D` changes lane, `Shift` runs, and the mouse looks independently; click the scene to capture the mouse and press `Esc` to release it
- Outside Walk mode, pointer movement simulates track activity
- At rest the projected horse frames are held; walking releases them, while running accelerates and fractures the three floor timelines
- Scrub the 15 September 2026 Bremen evening light from 19:00–20:00 CEST
- In Audience, Inside and Site views, drag to orbit and use the wheel/pinch to zoom

## Geospatial implementation

- The site plane is georeferenced to `8.885–8.902° E / 53.069–53.078° N`.
- `site-orthophoto-2025.jpg` and the high-resolution tower-area inset come from Bremen's official 2025 DOP10 WMS.
- The tower uses the official UTM center `492676.423 E / 5880339.965 N` (approximately `53.07249° N, 8.89069° E`).
- 630 surrounding building masses are generated from actual OpenStreetMap footprints in `assets/site-buildings.json`.
- The orthophoto ground is subdivided into subtle long undulations, with a level tower foundation, a terrain-following turf track and sparse instanced grass. This is a visual terrain approximation, not surveyed elevation data.
- The exterior shell loads from the extracted official LoD2 GLB. Façade details use `commentator-tower-ground-reference.png`: an arched base, three occupied bands, projecting white parapets/slabs, two panoramic window strips, an asymmetric top window and overhanging cap.
- The installation is modeled as **three-floor rear projection**: one projector and beam remain inside each occupied room and terminate at that floor’s panoramic window bank.
- The interactive track corridor runs laterally across the tower’s viewing axis. POV forward/back motion follows this track axis; looking toward the façade does not redirect the visitor toward the tower.
- The interactive media study uses Eadweard Muybridge’s 1887 galloping race-horse sequence (public domain, via Wikimedia Commons). Pointer movement or first-person walking currently simulates a normalized fence-sensor/camera signal; the same input can later be replaced by TouchDesigner OSC/WebSocket data.
- The default environment is calculated for Bremen at **19:30 CEST on 15 September 2026** (sun approximately `0.7°` above the horizon at azimuth `274°`).
- Three.js is vendored locally under `vendor/`; the demo has no runtime CDN dependency.

## Sources

- [GeoInformation Bremen: official aerial products](https://www.geo.bremen.de/produkte/luftbildprodukte-11703) — 2025 DOP10 true orthophoto, open data; attribution: © GeoBasis-DE / GeoInformation Bremen
- [GeoInformation Bremen: official LoD1/LoD2 building models](https://www.geo.bremen.de/produkte/3d-produkte/3d-gebaeudemodelle-11892) — source of the tower’s current exterior GLB
- [OpenStreetMap](https://www.openstreetmap.org/way/211047902) — racecourse and surrounding building footprints; © OpenStreetMap contributors
- [BremenGalopp aerial photographs](https://www.bremengalopp.de/galopprennbahn-in-der-vahr/luftaufnahmen/) — oblique tower/site reference; photographs credited there to Bremer Rennverein e.V.
- [Weser-Kurier: referendum reporting (2019)](https://www.weser-kurier.de/bremen/stadtteil-mitte/volksentscheid-zur-galopprennbahn-in-bremen-rueckt-naeher-doc7e4f2i02ar7xadky7up) — 30-hectare site and 29,000+ petition signatures
- [buten un binnen: concerts at the former course (2025)](https://www.butenunbinnen.de/nachrichten/galopprennbahn-bremen-konzerte-100.html) — announced 2026 use and reported 7,000-person capacity
- [Deutscher Galopp: 200-year milestones](https://www.deutscher-galopp.de/gr/200-jahre/meilensteine/) — Bremer Reit-Club/Rennverein history, 1857 founding and regular Vahr racing from 1907
- [Eadweard Muybridge: race horse](https://commons.wikimedia.org/wiki/File:Muybridge_race_horse.webm) — 1887 galloping sequence, public domain
- [ATLANTIC Hotel: grandstand and grounds](https://www.atlantic-hotels.de/hotel-galopprennbahn-bremen/rennbahn-gelaende/tribuene/) — grandstand, crowds and site context

Downloaded reference images are retained in `assets/reference/` for this local concept study and shown with links back to their source pages. The official DOP is open data with attribution; review reproduction permissions for the BremenGalopp and press images before public publication.

## Extracted official tower model

The downloaded 2026 Bremen LoD2 dataset contains the tower as building `DEHB01ALp0000SXw` in tile `LoD2_32_492_5880_2_HB.gml`.

Generated assets:

- `assets/models/commentator-tower-lod2.glb` — centered, validated GLB
- `assets/models/commentator-tower-lod2.json` — dimensions, CRS and local origin
- `assets/models/commentator-tower-source.gml` — isolated source building
- `scripts/citygml_to_glb.py` — reproducible Blender converter

Official dimensions are approximately `7.726 × 6.590 × 13.127 m`, with UTM center `492676.423 E / 5880339.965 N`. The GLB contains separate wall, roof and ground materials, 84 vertices and 40 triangles.

## Important limitation

The site location, orthophoto and official outer shell are real, but LoD2 does not contain windows or interior geometry. The track-facing window arrangement is now grounded in the supplied photograph; unseen elevations, interior construction, material reflectance and projector specifications are not final. Before production:

1. obtain drawings or capture full photogrammetry;
2. measure every pane, mullion, floor level and available interior throw;
3. survey interior obstructions, power, blackout, cooling and audience sightlines on all three floors;
4. test lens coverage, glazing loss and rear-projection diffusion film with each intended projector;
5. choose and privacy-test the fence-sensor or camera-tracking system;
6. augment the official shell with surveyed façade/interior geometry and export projector-camera guide renders.
