# Historical map data-visualization sketches

Standalone interactive studies at `map-sketches/`.

## Run

From `demo/`:

```bash
python -m http.server 4173
```

Open <http://localhost:4173/map-sketches/>.

## Source rasters

All three local images use the same WMS request extent and dimensions, so they are directly aligned:

- Bounding box: `8.881,53.0655,8.908,53.0815` (`CRS:84`)
- Dimensions: `1800 × 1067`
- Historical WMS: `https://geodienste.bremen.de/Historische_Karten`
- 1860 layer: `1860-Karte-von-dem-Gebiete-der-freien-Hansestadt-Bremen`
- 1924 layer: `1924_Stadterweiterungsamt`
- 2025 DOP10 WMS: `https://geodienste.bremen.de/wms_dop_lb`
- 2025 layer: `dop10_2025_HB`

Historical-map metadata: <https://metaver.de/trefferanzeige?docuuid=1D24581D-B379-4B58-976B-7CC133721B2B>

1924 archive record: <https://www.arcinsys.niedersachsen.de/arcinsys/detailAction?detailid=v9271159>

The 1924 source is *Karte der freien Hansestadt Bremen*, 1:10,000, Stadterweiterungsamt Bremen, StAB 11, 5205. Historical scans are credited to Freie Hansestadt Bremen, Senator für Kultur and offered as CC BY in the official metadata. The orthophoto attribution is © GeoBasis-DE / GeoInformation Bremen.

## Interpretation boundaries

- The layer dissolve is a visual interpolation. It does not imply continuous imagery between 1860, 1924 and 2025.
- The course overlay is an interpretive superellipse fitted to the 1924 raster, not surveyed or digitized geometry.
- `1907–2018` is an operating span derived from the documented start of regular Vahr racing and the final race. Perimeter intervals encode elapsed years, not race counts.
- The 15 markers and `0–45 km/h` motion control are installation-study variables, not historical observations.
