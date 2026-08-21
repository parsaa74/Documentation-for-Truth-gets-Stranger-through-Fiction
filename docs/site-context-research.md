# Commentator tower site-context research

Research checked on 21 August 2026 for the Bremen Galopprennbahn commentator tower.

## Authoritative geometry

Primary source: [GeoInformation Bremen — 3D-Gebäudemodelle](https://www.geo.bremen.de/produkte/3d-produkte/3d-gebaeudemodelle-11892) and its [MetaVer LoD2 record](https://www.metaver.de/trefferanzeige?docuuid=226971C2-6677-4B79-95F3-C5311F1275C8).

Bremen states that the model combines cadastral building footprints, DGM ground elevations and DOM-derived building heights. LoD2 adds standardized roof forms. The current CityGML archive is `LOD2_CITYGML_HB_2026_03.zip`; the relevant tile is `LoD2_32_492_5880_2_HB.gml` in ETRS89 / UTM zone 32N with DHHN2016 heights.

The context extraction is centered on the official tower origin `492676.423 E, 5880339.965 N` and includes 51 buildings within 250 m, excluding the tower because it is loaded separately.

| Building/role | Official ID | Distance from tower | Measured height | UTM footprint bbox |
|---|---|---:|---:|---|
| Commentator tower | `DEHB01ALp0000SXw` | 0.0 m | 13.127 m | 492672.56–492680.286 E / 5880336.67–5880343.26 N |
| Attached low service building | `DEHB01ALp0000UGt` | 11.0 m | 6.799 m | 492666.91–492677.11 E / 5880326.77–5880332.90 N |
| Turf Lounge / principal grandstand footprint | `DEHB01ALp0000Rtm` | 35.1 m | 11.330 m | 492673.68–492735.43 E / 5880298.68–5880339.40 N |
| Adjacent grandstand/service block | `DEHB01ALp0000Ua6` | 42.2 m | 9.220 m | 492669.60–492727.61 E / 5880288.17–5880319.95 N |
| Atlantic Hotel complex | `DEHB01ALp0000SQn` | 52.3 m | 19.627 m | 492578.61–492673.44 E / 5880323.76–5880384.03 N |

The hotel and lounge identifications are spatial matches against OpenStreetMap ways [`201215044`](https://www.openstreetmap.org/way/201215044) and [`201215046`](https://www.openstreetmap.org/way/201215046). OSM provides names and footprints but no height tags, which caused the previous renderer to assign both a generic 3 m fallback.

## Visual cross-check

The geometry and relative arrangement were checked against:

- `assets/reference/commentator-tower-ground-reference.png`: hotel/grandstand, tower attachment and façade relationship;
- `assets/reference/commentator-tower-oblique.jpg`: roof forms and the tower's location within the long building line;
- `assets/reference/aerial-02.jpg`, `aerial-03.jpg`, and `aerial-04.jpg`: hotel/grandstand massing and track-side orientation;
- `assets/reference/tower-orthophoto-2025-detail.jpg`: current plan position.

The new oblique **Context** camera is designed to show measured building heights and roof forms, unlike the previous near-vertical Site camera.

## Implementation and limits

- `assets/models/commentator-tower-context-lod2.glb` contains official LoD2 context within 250 m.
- `assets/site-buildings.json` supplies only more distant OSM context, avoiding duplicate nearby proxies.
- `scripts/extract_citygml_context.py` reproduces the radius extraction; `scripts/citygml_to_glb.py` performs GLB conversion in Blender.
- LoD2 is authoritative for massing, location, elevation and standardized roof shape—not façade openings, materials, balcony detail or interiors. Those still require survey, drawings or photogrammetry.
