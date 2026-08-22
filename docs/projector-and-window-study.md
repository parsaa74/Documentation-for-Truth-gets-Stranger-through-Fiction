# Projector and commentator-tower window study

Research and image measurement checked on 22 August 2026.

## What HfK Bremen actually lists

HfK Bremen's official [Zentrale Ausleihe](https://www.hfk-bremen.de/de/ueber-die-hochschule/zentrale-orte/zentrale-ausleihe) page publicly lists these projectors:

- `BenQ TH681`;
- `Acer 6517` (suffix omitted);
- unspecified Panasonic;
- `LG 60 G`;
- `LG 600`;
- a slide projector.

The page does not publish quantities, condition, lamp hours or the complete Acer/Panasonic model code. Availability therefore still has to be confirmed with `zentraleausleihe@hfk-bremen.de`, room 1.11.080 in Speicher XI.

The **BenQ TH681 is the only unambiguous exact model** in the list. Its published specification is 3000 ANSI lm, 1920×1080, 13,000:1 full-on/full-off contrast, 1.15–1.50:1 throw, 1.3× zoom and a 210 W lamp. See the [TH681 data/specification page](https://www.projector-database.com/pro/benqth681-en.html).

`Acer 6517` could mean H6517ABD, H6517BD or H6517ST. The implementation provisionally assumes **Acer H6517ST**, because that model's 0.50:1 short-throw lens is compatible with the tower depth. Its published specification is 3000 ANSI lm (2400 Eco), 1920×1080, 10,000:1 full-on/full-off contrast, fixed 0.50:1 throw, 85% illumination uniformity, a 210 W lamp and a 314 × 93 × 223 mm chassis. See the [H6517ST specification page](https://www.projector-database.com/pro/acerh6517st-en.html). This suffix is an informed working hypothesis—not confirmation of HfK inventory.

## Photograph measurement

Source: `assets/reference/commentator-tower-ground-reference.png`, byte-identical to the supplied `2026-08-20_16-48.png`. Measurements were made more clearly on its `450 × 700` retained crop, `assets/reference/commentator-tower-ground-crop.png`.

The official LoD2 footprint and its `-21.95°` orientation resolve to a **6.526 m track-facing façade width**. That known width provides a same-plane scale for each photographed opening and avoids estimating scale from people or the adjacent buildings.

Approximate crop coordinates and dimensions:

| Band | Measured crop bounds | Local façade scale | Estimated clear opening used in scene |
|---|---|---:|---:|
| Lower panoramic | x 77–376, y 382–439 | ~50 px/m | **5.97 × 1.14 m** |
| Middle panoramic | x 75–374, y 251–310 | ~50 px/m | **5.97 × 1.18 m** |
| Asymmetric top-right | x 235–367, y 106–176 | ~50 px/m | **2.63 × 1.40 m** |

These are image-derived estimates, not survey dimensions. Perspective, lens distortion, frame occlusion and uncertain glass/frame boundaries imply approximately **±0.15 m** uncertainty. The top-left dark recess may contain additional glazing, but only the unambiguously glazed right section is treated as a projection surface.

## Throw feasibility

For the provisional H6517ST profile:

| Band | Image width | Throw at 0.50:1 | Full 16:9 frame height |
|---|---:|---:|---:|
| Lower | 5.97 m | **2.99 m** | 3.36 m |
| Middle | 5.97 m | **2.99 m** | 3.36 m |
| Top-right | 2.63 m | **1.32 m** | 1.48 m |

The throws fit inside the approximately 4.5 m official shell depth. The two panoramic bands are much wider than 16:9, however: their video must be vertically cropped/masked and most of the native frame falls outside the film. The simulation includes that full-frame light loss rather than pretending all 3000 lumens land on the narrow band.

A single confirmed BenQ TH681 cannot cover a 5.97 m band inside the room: it needs **6.87–8.96 m** throw. A technically plausible TH681 fallback is two horizontally tiled projectors on each panoramic floor (each covering ~2.99 m from 3.43–4.48 m) and one on the top floor, meaning five synchronized units and calibrated edge blends. HfK does not publish enough quantity information to assume this is available.

## Photometric simulation assumptions

Until the actual unit and film are measured, the scene uses:

- 3000 ANSI lm nominal output;
- 78% lamp-age/condition factor;
- 85% illumination uniformity;
- 42% rear-projection film efficiency;
- 18% neutral-grey film ambient reflectance;
- 82% glazing transmission;
- 0.9 screen gain.

For each opening, estimated full-white screen luminance is calculated from the lumens remaining after these losses divided by the **entire native 16:9 projected area**, not only the visible strip. Ambient illumination is estimated continuously from solar altitude and cloud cover. Film-reflected ambient luminance is then compared with projector luminance, so the image washes out gradually in daylight and gains contrast continuously through civil twilight. The narrow top image becomes visible earlier because the same projector output is concentrated over a much smaller native frame.

This replaces the previous arbitrary solar-altitude `smoothstep`. It remains a planning model: production requires measuring the actual projector in its intended mode with a lux meter, checking lamp hours, confirming the Acer suffix, selecting projection film, and surveying usable throw and mounting points on every floor.
