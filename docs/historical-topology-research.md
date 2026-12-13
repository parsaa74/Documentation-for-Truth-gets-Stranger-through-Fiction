# Galopprennbahn historical topology research

## Research question

How did the site change from agricultural ground into a racecourse, from a racecourse into an urban void, and finally into a residual open field?

“Topology” is used here for relationships between persistent spatial elements—parcel grid, closed course, infield water, structures, roads and urban edge. It does not mean that historical elevation surfaces have been recovered.

## Georeferenced evidence found

### Official historical maps

GeoInformation Bremen publishes a `Historische_Karten` WMS. Two layers cover the site particularly well:

| Date | Layer | Reading |
|---|---|---|
| 1860 | `1860-Karte-von-dem-Gebiete-der-freien-Hansestadt-Bremen` | Long agricultural parcels and drainage structure; no course is drawn. |
| 1924 | `1924_Stadterweiterungsamt` | A fully articulated “Rennplatz”: closed oval, inner paths, shaped water basins, vegetation and spectator/service edge. |

The 1924 map is *Karte der freien Hansestadt Bremen*, 1:10,000, Stadterweiterungsamt Bremen, archive signature StAB 11, 5205. Metadata: <https://metaver.de/trefferanzeige?docuuid=1D24581D-B379-4B58-976B-7CC133721B2B>.

### Official aerial-image chronology

The Bremen aerial WMS exposes this longer sequence for Bremen: 

- historical aerials: **1951, 1956, 1962, 1968, 1972, 1974, 1978, 1982, 1987, 1991, 1997**;
- digital orthophotos: **2002, 2005, 2008, 2009, 2012, 2015, 2017, 2019, 2021, 2023, 2025**.

The 1956 WMS request returned no image coverage at this specific crop. The model uses a reduced set of dates that makes structural change readable: 1951, 1962, 1974, 1987, 2002, 2017, 2019 and 2025.

Metadata: <https://metaver.de/trefferanzeige?docuuid=92DDABFD-65BD-453A-9312-CCBE833456A3>.

## Spatial reading

| Period | Course | Infield | Surrounding fabric | Interpretation |
|---|---|---|---|---|
| 1860 | absent | parcel/drainage ground | agricultural | The later site has no autonomous boundary. |
| 1924 | mapped as a complete oval | several designed basins and crossing paths | predominantly open | The racecourse reorganizes the parcel field into a specialized island. |
| 1951 | continuous and active in form | earthworks and dark water/vegetation traces | fields remain immediately north and south | The specialized island still belongs to a rural edge. |
| 1962 | stable | internal chain remains legible | large housing estates advance from north and west | Urban expansion reaches the course rather than altering its perimeter. |
| 1968–1974 | stable | managed open interior | roads, housing and southern industry nearly close the site | The course changes function spatially: from edge facility to urban void. |
| 1987–2002 | strikingly persistent | managed ponds/vegetation | mature, fully enclosing city | Persistence of the oval becomes the dominant topological fact. |
| 2017 | continuous turf and rail trace | green, vegetated interior | fully enclosed | Last selected source before the final 2018 race. |
| 2019 | dormant but complete | increasingly vegetated | fully enclosed | Closure changes use before it changes geometry. |
| 2025 | fragmented / largely erased | wetland and pale disturbed ground expand | fully enclosed | The event infrastructure disappears, while the site's large open-field boundary persists. |

## 3D model logic

All source images use one request extent in `CRS:84`:

```text
west  8.881
south 53.0655
east  8.908
north 53.0815
```

At the site's latitude this is approximately `1,807 × 1,781 m`. The source rasters are remapped to that physical proportion in 3D.

The surface uses a single current DGM1 reference, derived from the official styled WMS and exaggerated ×2.5. It is deliberately constant through all dates. No source located so far supports a year-by-year reconstruction of earthworks or ground elevation.

Two drawn vectors sit above the evidence:

1. a blue outline from current OpenStreetMap way `211047902`, used as a present-day registration reference;
2. a green interpretive course superellipse fitted to the 1924 raster, used to test persistence—not as surveyed geometry.

The exploded time-stack mode is the most historically defensible 3D view: it keeps each dated source intact and treats vertical separation as time, not physical elevation.

## Rights constraint

The historical-map metadata gives CC BY terms, but the aerial/orthophoto metadata says historical geobasis imagery is fee-based and legally protected. Therefore:

- historical aerial JPEGs are gitignored;
- `topology/fetch_research_imagery.py` fetches them only for local research;
- missing frames become explicitly labeled qualitative topology drawings;
- public exhibition/deployment requires written reproduction/use permission from GeoInformation Bremen.

## Next research steps

1. Ask Staatsarchiv Bremen for racecourse plans, building applications and dated grandstand/tower drawings.
2. Obtain licensed high-resolution aerial frames and flight metadata for the selected years.
3. Digitize track rails, water edges, structures and access paths for every selected frame into separate vector layers.
4. Record uncertainty per feature: directly mapped, aerially interpreted, interpolated or unknown.
5. Obtain historic cadastral parcels to test whether the current site boundary follows older ownership lines.
6. Use the raw DGM1 XYZ data or a site survey for production terrain; the styled WMS only supplies height classes.
