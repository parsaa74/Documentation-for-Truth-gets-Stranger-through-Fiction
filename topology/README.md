# Time Field — historical topology

A georeferenced 3D chronology of the former Galopprennbahn Bremen. See [`../docs/historical-topology-research.md`](../docs/historical-topology-research.md) for the archive inventory and spatial reading. The study has two views:

- **Surface** — one DGM-backed terrain plane whose map/aerial texture changes through time.
- **Time stack** — ten aligned source dates exploded vertically as a space-time volume.

The protected 1951–2019 frames are intentionally gitignored. Fetch them for local research, then run from `demo/`:

```bash
python topology/fetch_research_imagery.py
python -m http.server 4173
```

Open <http://localhost:4173/topology/>. Deep links accept `?year=2019&view=stack`. If protected frames are absent, the app remains functional and clearly substitutes qualitative topology drawings.

## Sources and method

Every raster uses the exact same WMS request bounds: `8.881,53.0655,8.908,53.0815` in `CRS:84`. The model corrects the source image rectangle to the bounds' approximate physical dimensions, `1,807 × 1,781 m`.

### 1860 and 1924 maps

- WMS: `https://geodienste.bremen.de/Historische_Karten`
- Layers: `1860-Karte-von-dem-Gebiete-der-freien-Hansestadt-Bremen`, `1924_Stadterweiterungsamt`
- Metadata: <https://metaver.de/trefferanzeige?docuuid=1D24581D-B379-4B58-976B-7CC133721B2B>
- 1924 record: *Karte der freien Hansestadt Bremen*, 1:10,000, StAB 11, 5205
- Credit: Freie Hansestadt Bremen, Senator für Kultur, CC BY

### 1951–2019 aerial chronology

- WMS: `https://geodienste.bremen.de/wms_dop_lb`
- Selected layers: `luftbild_1951_HB`, `luftbild_1962_HB`, `luftbild_1974_HB`, `luftbild_1987_HB`, `DOP10_2002_HB`, `DOP10_2017_HB`, `DOP10_2019_HB`
- Metadata: <https://metaver.de/trefferanzeige?docuuid=92DDABFD-65BD-453A-9312-CCBE833456A3>
- Credit: Landesamt GeoInformation Bremen

**Rights warning:** the official metadata says historical orthophotos and aerial images are fee-based and legally protected. The retained images are for this local concept/research study. Do not publish or redistribute this folder until GeoInformation Bremen grants the required reproduction/use permission. A public version should either license these frames or load an approved service directly under its permitted terms.

### 2025 orthophoto

- Layer: `dop10_2025_HB`
- Credit: © GeoBasis-DE / GeoInformation Bremen

### Ground and vector references

- Current terrain reference: Bremen DGM1 WMS, metadata <https://metaver.de/trefferanzeige?docuuid=2351ABA6-019D-4155-853F-76EEFC26CA52>, CC BY 4.0, credit Landesamt GeoInformation Bremen.
- `dgm-height.png` is derived from the WMS's styled elevation classes, not raw one-metre elevation values. It is held constant for every date and exaggerated ×2.5, so the model does **not** claim to reconstruct historical ground elevation.
- The blue site outline is current OpenStreetMap way [`211047902`](https://www.openstreetmap.org/way/211047902), © OpenStreetMap contributors.
- The green racecourse line is an interpretive superellipse fitted to the 1924 raster. It is not survey geometry.

## Interpretation boundaries

The labels “open fields,” “rapid expansion,” “fully enclosed,” and the water/course descriptions are qualitative readings of these specific source frames. They are not cadastral land-use statistics. The 3D stack visualizes georeferenced evidence; it is not a photogrammetric reconstruction of vanished buildings.
