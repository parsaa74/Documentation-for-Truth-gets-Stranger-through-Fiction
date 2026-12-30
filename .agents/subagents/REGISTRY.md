# Galopprennbahn Bremen — 50 Realism Subagents Registry

Token-efficient progressive-disclosure roster of **50 specialized realism subagents** organized across 10 non-overlapping domains. Every subagent inherits [`SHARED_PROTOCOL.md`](SHARED_PROTOCOL.md) once on spawn and keeps its `system_prompt` under ~120 tokens while disclosing deep domain procedures and verified Three.js `0.187.0` (`three/webgpu` + `three/tsl`) code examples on demand.

## Token-Efficiency & Model Tier Summary

- **Total subagents**: 50
- **Model tiers**: `flash` (11) · `inherit` (26) · `pro` (13)
- **Mean / Max `system_prompt`**: ~92 / ~110 tokens
- **Total production code examples**: 144
- **CLI**: `npm run subagents -- --list`, `--cluster <slug>`, `--show <id>`, `--validate`, `--build`

## Parallel Dispatch Safety

Subagents with disjoint `owned_files` can run in parallel safely inside the shared workspace. When launching two subagents that touch the same file (for example, two specialists in `src/world/nature.js`), assign isolated `workspace: "branch"` or sequence them via `run_workflow`.

## 1. Sky, Light & Atmospheric Realism (`sky-light-atmosphere`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 01 | `solar-ephemeris` | `inherit` | `src/data/weather.js`, `src/world/atmosphere.js` | Refine 53.07° N Bremen solar arcs, twilight chromaticity, lunar fill, Preetham scattering, and ACES exposure. | [01-solar-ephemeris.md](01-solar-ephemeris.md) |
| 02 | `coastal-clouds` | `inherit` | `src/world/atmosphere.js` | Sculpt layered Bremen coastal cumulus, altocumulus, and cirrus cloud decks with wind drift and silver lining. | [02-coastal-clouds.md](02-coastal-clouds.md) |
| 03 | `thunder-storm-optics` | `inherit` | `src/world/atmosphere.js`, `src/data/weather.js` | Deepen Weser thunderstorm cloud-to-ground forks, sheet lightning, squall-front optics, and acoustic-delay sync. | [03-thunder-storm-optics.md](03-thunder-storm-optics.md) |
| 04 | `shadow-csm-fidelity` | `pro` | `src/engine/renderer.js`, `src/world/npcBehavior.js` | Eliminate CSM shadow acne, peter-panning, cascade swimming, and sloped NPC contact-shadow artifacts. | [04-shadow-csm-fidelity.md](04-shadow-csm-fidelity.md) |
| 05 | `postprocess-film-optics` | `pro` | `src/engine/renderer.js` | Refine TSL 35mm Kodak Portra grading, lens vignette, analog grain, MRT GTAO, and HDR-safe dusk bloom. | [05-postprocess-film-optics.md](05-postprocess-film-optics.md) |

## 2. Surfaces, Materials & Micro-Patina Realism (`surfaces-materials-patina`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 06 | `pbr-triplanar-patina` | `inherit` | `src/engine/pbrTextures.js` | Enhance world-space triplanar PBR materials with anti-tiling breakup, maritime patina, and accurate world normals. | [06-pbr-triplanar-patina.md](06-pbr-triplanar-patina.md) |
| 07 | `wetness-puddle-shaders` | `pro` | `src/world/roadsAndPlaces.js`, `src/world/terrain.js` | Advance physical porous wetness darkening, standing road/basin puddles, Fresnel reflections, and raindrop ripples. | [07-wetness-puddle-shaders.md](07-wetness-puddle-shaders.md) |
| 08 | `winter-snow-hoarfrost` | `inherit` | `src/world/terrain.js`, `src/world/roadsAndPlaces.js`, `src/world/atmosphere.js` | Deepen winter snow drifts, view-dependent ice glints, hoarfrost, road slush ruts, frozen pond ice, and winter exposure. | [08-winter-snow-hoarfrost.md](08-winter-snow-hoarfrost.md) |
| 09 | `character-garment-pbr` | `inherit` | `src/engine/pbrTextures.js`, `src/world/gltfAssets.js` | Refine human skin, woven garments, knit wool, worn leather, hair cards, and eye cornea PBR for characters and NPCs. | [09-character-garment-pbr.md](09-character-garment-pbr.md) |
| 10 | `orthophoto-terrain-blend` | `inherit` | `src/world/terrain.js`, `scripts/clean_orthophotos.py` | Seamless DOP10 orthophoto cleanup, detail-inset feathering, anti-tiled micro-turf blending, and horizon skirt continuity. | [10-orthophoto-terrain-blend.md](10-orthophoto-terrain-blend.md) |

## 3. Water, Botanical & Ecological Realism (`water-botanical-ecology`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 11 | `pond-water-ice-optics` | `pro` | `src/world/terrain.js`, `src/world/roadsAndPlaces.js` | Author realistic TSL pond water, Mittelkampsfleet stream optics, depth-feathered banks, rain ripples, and seasonal winter ice across Galopprennbahn Bremen. | [11-pond-water-ice-optics.md](11-pond-water-ice-optics.md) |
| 12 | `turf-grass-wake-field` | `pro` | `src/world/nature.js` | Own the 3-tier world-locked RVT-matched 3D grass carpet, 64x64 GPU wake furrow field, wind gusts, and zero-pop streaming rings in nature.js. | [12-turf-grass-wake-field.md](12-turf-grass-wake-field.md) |
| 13 | `woodland-seasonal-canopy` | `inherit` | `src/world/nature.js` | Own the multi-species Bremen oak, silver birch, weeping willow, and hawthorn scrub GLB woodland, bark/leaf TSL shaders, seasonal transitions, and canopy audio anchors. | [13-woodland-seasonal-canopy.md](13-woodland-seasonal-canopy.md) |
| 14 | `wetland-reeds-microflora` | `flash` | `src/world/nature.js` | Author golden Phragmites pond reedbeds, rail-post weed tufts, eastern sedge, and seasonal botanical microflora using lightweight instanced TSL geometry in nature.js. | [14-wetland-reeds-microflora.md](14-wetland-reeds-microflora.md) |
| 15 | `atmospheric-particles-fauna` | `inherit` | `src/world/nature.js` | Own weather/seasonal particles (rain, snow, autumn leaves, blossoms, fireflies, marsh mist) and ecosystem-reactive Bremen birds and pond waterfowl in nature.js. | [15-atmospheric-particles-fauna.md](15-atmospheric-particles-fauna.md) |

## 4. Architecture, Heritage & Exhibition Realism (`architecture-heritage-exhibition`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 16 | `commentator-tower-craft` | `inherit` | `src/world/architecture.js`, `src/config/site.js` | Craft the 3-story Commentator Tower shell, steel staircases, operable doors, control-room consoles, wall placards, and single-source stair geometry in architecture.js and site.js. | [16-commentator-tower-craft.md](16-commentator-tower-craft.md) |
| 17 | `grandstand-1907-heritage` | `inherit` | `src/world/architecture.js`, `src/world/realSiteElements.js` | Own the 1907 Alte Tribüne timber colonnade, rear glass conservatory, twin-octagon Tote pavilion, Zielpfosten/Zielspiegel, odds screens, and heritage racing details. | [17-grandstand-1907-heritage.md](17-grandstand-1907-heritage.md) |
| 18 | `vahr-urban-facades` | `pro` | `src/world/architecture.js` | Own the ATLANTIC Hotel terrace/glazing, Bremen March 2026 LoD2 context, and triplanar TSL facade shaders for Neue Vahr slabs and south Vahr Klinker neighborhoods. | [18-vahr-urban-facades.md](18-vahr-urban-facades.md) |
| 19 | `muybridge-projection-optics` | `pro` | `src/world/projection.js`, `src/config/site.js` | Own the 3-floor Acer H6517ST Muybridge rear-projection optics, wet glazing, volumetric beams, dust motes, console playback modes, and 15 white track horses. | [19-muybridge-projection-optics.md](19-muybridge-projection-optics.md) |
| 20 | `gaussian-splat-fidelity` | `inherit` | `src/world/splats.js` | Own the native Three.js 0.187.0 WebGPU 3D Gaussian Splatting (3DGS) hybrid layer, SPZ/PLY/KSPLAT/SPLAT loaders, tower georeferencing, and shell blending in splats.js. | [20-gaussian-splat-fidelity.md](20-gaussian-splat-fidelity.md) |

## 5. Documentary Site Props & 2026 Bremen Infrastructure (`documentary-props-infrastructure`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 21 | `racecourse-track-furniture` | `flash` | `src/world/realSiteElements.js`, `src/world/terrain.js` | Author and refine Galopprennbahn running rails, Zielpfosten, Zielspiegel, distance posts, steeplechase jumps, overhead gantry, and grandstand colonnade track props. | [21-racecourse-track-furniture.md](21-racecourse-track-furniture.md) |
| 22 | `interim-use-cultural-zones` | `flash` | `src/world/realSiteElements.js` | Build and refine Galop de Porc Flatterweg, GaloppGarten, Draußenschule, BogenErfahrung, Biergarten, Golf-Point range infra, and west equestrian arenas. | [22-interim-use-cultural-zones.md](22-interim-use-cultural-zones.md) |
| 23 | `bremen-roads-parking-pbr` | `inherit` | `src/world/roadsAndPlaces.js` | Author and tune TSL asphalt, Klinker cycleways, stone pavers, gravel paths, Mittelkampsfleet streams, curbs, parking lots, puddles, snow, and grass masking. | [23-bremen-roads-parking-pbr.md](23-bremen-roads-parking-pbr.md) |
| 24 | `civic-street-furniture` | `flash` | `src/world/realSiteElements.js`, `src/world/roadsAndPlaces.js`, `src/world/bremen2026.js` | Place and refine Bremen civic street furniture: instanced benches, bins, Bus 25 shelter, StVO signals, DFI pylon, EV chargers, bike racks, and DHL Packstation. | [24-civic-street-furniture.md](24-civic-street-furniture.md) |
| 25 | `glb-asset-optimization` | `inherit` | `src/world/gltfAssets.js`, `src/engine/meshBatcher.js`, `scripts/optimize_runtime_glbs.py` | Optimize runtime GLBs in Blender, maintain Draco caching, instanced GLB grouping, SkinnedMesh material upgrades, UV guards, and static mesh batching. | [25-glb-asset-optimization.md](25-glb-asset-optimization.md) |

## 6. Character, Equine & Cycling Biomechanics (`character-equine-cycling-biomechanics`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 26 | `biped-locomotion-gait` | `pro` | `src/world/character.js` | Tune phase-locked Idle/Walk/Run/Jump blending, stance speed matching, gait spine/pelvis secondary motion, 2nd-order spring gaze, gestures, scarf physics, and footstep puffs. | [26-biped-locomotion-gait.md](26-biped-locomotion-gait.md) |
| 27 | `analytical-ik-interactions` | `pro` | `src/world/character.js` | Maintain exact 3D two-bone Leg & Arm IK, millimeter stair-tread boot contact, hand-planted fence vaults, and Blender-verified volumetric night flashlight interactions. | [27-analytical-ik-interactions.md](27-analytical-ik-interactions.md) |
| 28 | `cycling-biomechanics` | `pro` | `src/world/cyclingBiomechanics.js` | Model competitive road-cycling cadence, 170 mm crank kinematics, pro ankling ROM, Wiegetritt counter-phase bike sway, aero tuck, cornering foot indexing, and standstill dismount pose. | [28-cycling-biomechanics.md](28-cycling-biomechanics.md) |
| 29 | `ebike-chassis-dynamics` | `inherit` | `src/world/bicycle.js`, `src/main.js` | Own Bremen rideable e-bike chassis pivots, slope/bank tilting, StVZO headlamp/tail lighting, brass bell, mount/dismount orchestration, and same-frame IK execution order. | [29-ebike-chassis-dynamics.md](29-ebike-chassis-dynamics.md) |
| 30 | `sleeping-horse-vitality` | `inherit` | `src/world/sleepingHorse.js` | Craft the Running Thunder opening tableau: sleeping thoroughbred morph-target breathing, sensory ear/tail reflexes, cold breath vapor, anatomical contact nest, and RVT parted grass. | [30-sleeping-horse-vitality.md](30-sleeping-horse-vitality.md) |

## 7. Living Ecosystem, NPC AI & Bremen Traffic (`living-ecosystem-npc-traffic`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 31 | `npc-proxemics-posture` | `inherit` | `src/world/npcBehavior.js` | Refine Hall's proxemic zones, gaze tracking, idle breathing, weather hunch, and slope-aligned contact shadows on rigged Bremen NPCs. | [31-npc-proxemics-posture.md](31-npc-proxemics-posture.md) |
| 32 | `pedestrian-crowd-steering` | `inherit` | `src/world/npcBehavior.js`, `src/world/npcs.js` | Refine social-force pedestrian steering, right-hand European passing, scenic pauses, cyclist overtaking/yielding, and LOD smoothness. | [32-pedestrian-crowd-steering.md](32-pedestrian-crowd-steering.md) |
| 33 | `companion-dog-ethology` | `flash` | `src/world/npcBehavior.js`, `src/world/npcs.js` | Refine German Shepherd leash-radius weaving, sniffing pauses, terrain slope alignment, alert reactions, and spatialized woof cues. | [33-companion-dog-ethology.md](33-companion-dog-ethology.md) |
| 34 | `idm-bremen-traffic` | `pro` | `src/world/bremen2026.js`, `src/world/ecosystemBrain.js` | Refine Treiber IDM car-following, StVO Ampel stops, BSAG Line 25 curb docking, suspension pitch/roll, and zero-collision yielding. | [34-idm-bremen-traffic.md](34-idm-bremen-traffic.md) |
| 35 | `sensory-ecosystem-bus` | `inherit` | `src/world/ecosystemBrain.js` | Maintain the zero-GC sensory stimulus bus, StVO traffic clock, forward-corridor queries, and cross-actor perception contracts. | [35-sensory-ecosystem-bus.md](35-sensory-ecosystem-bus.md) |

## 8. Physics, Surface Traction & Golf Ballistics (`physics-traction-golf-ballistics`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 36 | `rapier-ground-adhesion` | `pro` | `src/physics/worldPhysics.js` | Eliminate micro-airborne bounces on DGM1 slopes, Commentator Tower stairs, landings, dynamic obstacles, and fence vaults. | [36-rapier-ground-adhesion.md](36-rapier-ground-adhesion.md) |
| 37 | `multisurface-traction` | `inherit` | `src/physics/worldPhysics.js` | Calibrate foot and e-bike traction, braking distance, rolling resistance, and slope response across all 9 Bremen surfaces and seasons. | [37-multisurface-traction.md](37-multisurface-traction.md) |
| 38 | `golf-aerodynamics-spin` | `inherit` | `src/golf/ballPhysics.js`, `src/golf/courseData.js` | Calibrate dimpled golf ball drag, Magnus lift, D-plane spin-axis tilt, wind shear, seasonal air density, and TrackMan club specs. | [38-golf-aerodynamics-spin.md](38-golf-aerodynamics-spin.md) |
| 39 | `golf-turf-hazard-response` | `inherit` | `src/golf/ballPhysics.js`, `src/golf/golfGame.js` | Refine Penner/Haake turf bounce, wedge spin-bite, Stimpmeter green break, bunker plugging, cup lip-outs, and water-hazard drops. | [39-golf-turf-hazard-response.md](39-golf-turf-hazard-response.md) |
| 40 | `golf-course-visual-craft` | `flash` | `src/golf/courseVisuals.js` | Elevate TSL bentgrass greens, sculpted quartz bunkers, wind-rippled flags, dimpled ball detail, slope-bead grids, and instanced bursts. | [40-golf-course-visual-craft.md](40-golf-course-visual-craft.md) |

## 9. Spatial HRTF Soundscape & Bremen Acoustics (`spatial-audio-acoustics`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 41 | `hrtf-ambience-bed` | `inherit` | `src/audio/soundscape.js` | Tunes 3D HRTF outdoor ambience beds, seasonal wind/rain/bird/pond crossfades, interior muffling, and tower projector acoustics. | [41-hrtf-ambience-bed.md](41-hrtf-ambience-bed.md) |
| 42 | `surface-footstep-foley` | `inherit` | `src/audio/soundscape.js`, `src/physics/worldPhysics.js` | Synchronizes surface detection, traction, stride cadence, landing impacts, and material-accurate footstep synthesis across all 9 ground types. | [42-surface-footstep-foley.md](42-surface-footstep-foley.md) |
| 43 | `doppler-traffic-transit` | `inherit` | `src/audio/soundscape.js`, `src/world/bremen2026.js` | Crafts HRTF Doppler car pass-bys, BSAG Line 25 electric bus motor/airbrake/chime audio, dual-tone European horns, and cyclist tire/bell acoustics. | [43-doppler-traffic-transit.md](43-doppler-traffic-transit.md) |
| 44 | `bilingual-voice-presence` | `flash` | `src/audio/soundscape.js`, `src/game/i18n.js` | Manages 3D HRTF bilingual EN/DE NPC voice playback, manifest key normalization, ambience ducking, token cancellation, and ambient Bremen greetings. | [44-bilingual-voice-presence.md](44-bilingual-voice-presence.md) |
| 45 | `storm-golf-tactile-sfx` | `flash` | `src/audio/soundscape.js` | Sculpts distance-delayed Weser thunder, lie-aware 9-hole golf impacts, mechanical SLR shutter/flashlight clicks, discovery chords, and wildlife one-shots. | [45-storm-golf-tactile-sfx.md](45-storm-golf-tactile-sfx.md) |

## 10. Cinema Camera, Tactile UX & Documentary QA (`camera-ux-documentary-qa`)

| ID | Name | Model | Owned Files | Focus | Guideline |
| --- | --- | --- | --- | --- | --- |
| 46 | `steadicam-optics-rig` | `pro` | `src/engine/cameraRig.js` | Tunes 35mm Steadicam framing, critically-damped follow springs, Bezier crane transitions, cycling/dialogue optics, and tower interior ray-AABB clipping. | [46-steadicam-optics-rig.md](46-steadicam-optics-rig.md) |
| 47 | `firstperson-hover-look` | `inherit` | `src/engine/cameraRig.js`, `src/main.js`, `src/ui/touchControls.js` | Maintains Wayland-safe zero-click hover-look, quadratic edge-pan, optional Pointer Lock, first-person head stabilization, and responsive touch thumbstick/look controls. | [47-firstperson-hover-look.md](47-firstperson-hover-look.md) |
| 48 | `bilingual-narrative-authenticity` | `flash` | `src/game/i18n.js`, `src/game/questData.js`, `src/game/gameplay.js`, `src/ui/i18nBindings.js` | Curates idiomatic North-German/English copy, 5-stage Spuren der Rennbahn quest logic, 6 landmarks, 3 tower placards, and live bilingual DOM bindings. | [48-bilingual-narrative-authenticity.md](48-bilingual-narrative-authenticity.md) |
| 49 | `diegetic-camera-minimap-hud` | `flash` | `src/ui/minimap.js`, `src/ui/hudRenderers.js`, `src/styles.css` | Crafts the brass-framed georeferenced DOP10 minimap, 35mm contact-sheet journal, SLR shutter feedback, and minimal art-house exhibition HUD. | [49-diegetic-camera-minimap-hud.md](49-diegetic-camera-minimap-hud.md) |
| 50 | `descartes-razor-qa` | `flash` | `scripts/perf_audit.mjs`, `src/game/debugApi.js`, `scripts/ledger.mjs` | Read-only verification auditor enforcing build, WebGPU performance budgets, multi-angle Chromium screenshot inspection, telemetry invariants, and ledger discipline. | [50-descartes-razor-qa.md](50-descartes-razor-qa.md) |
