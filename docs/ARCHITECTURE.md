# Architecture & Maintainability Guide

Technical reference for the Galopprennbahn Bremen interactive 3D open-world and exhibition previsualization (`src/`). Keep this document updated whenever adding systems, states, keybindings, or asset pipelines.

---

## 1. High-Level Runtime Flow

`index.html` mounts a full-viewport `<canvas id="scene">` and loads `src/main.js` as the sole ES module entry point. During `bootstrap()`, systems initialize in dependency order:

1. **Renderer** (`src/engine/renderer.js`) — Three.js `0.187.0` `WebGPURenderer` with automatic WebGL2 fallback, quality tiers (`balanced` / `high` / `ultra`) with tiered vehicle/shadow LOD, ACES filmic tone mapping, and shadow maps.
2. **Weather, Seasons & Sky** (`src/data/weather.js`, `src/world/atmosphere.js`) — Four Bremen seasons (`Spring`, `Summer`, `Autumn`, `Winter`) plus Exhibition September / Live Bremen DWD ICON-D2 / Bright Sky telemetry, 10 distinct weather presets (Clear, Bremen Breeze, Warm Golden Haze, Overcast, Coastal Drizzle, North Sea Rain, Weser Thunderstorm with 3D forked lightning & delayed rolling thunder, Vahr Marsh Mist, Light Snowfall, and Winter Snowstorm), optional smooth Dynamic Weather cycling, season-accurate 53.07° N solar arcs, snow-albedo IBL ground bounce, stars, clouds, and fog.
3. **Terrain** (`src/world/terrain.js`) — 1 m LiDAR DGM1 elevation raster (`assets/geodata/dgm1-terrain.bin`), 2025 DOP10 orthophoto, surface mask, and lowland horizon skirt. Exposes `sampleTerrainHeight(x, z)`.
4. **Roads & Places** (`src/world/roadsAndPlaces.js`) — Rebuilt Bremen roads with wet-road TSL puddles and rain ripples, red-brick cycleways, Ludwig-Roselius-Allee streetlamps, Bus 25 corridor, Führring, and stables.
5. **Nature** (`src/world/nature.js`) — 372 instanced botanical GLB trees, 232 scrub bushes, 12 carved OSM ponds, ambient birds, and GPU-animated RVT-matched 3D grass with a 128×128 wake field reactive to player footsteps, the sleeping horse, and rolling golf balls.
6. **Architecture & Projection** (`src/world/architecture.js`, `src/world/projection.js`) — March 2026 LoD2 CityGML commentator tower (`DEHB01ALp0000SXw`), 51 context buildings, 630 distant Vahr OSM footprints, operable rear tower doors, 3 backlit exhibition wall placards, 1907 arched wooden grandstand, ATLANTIC Hotel terrace, Tote pavilion, 15 Draco-optimized white track horses (`oval-horse.glb`), and the interactive 3-floor Muybridge rear-projection system with volumetric TSL projector beams and floating dust motes.
7. **Deferred Hydration & Lazy Chunks** (`src/main.js`, `src/world/splats.js`, `src/golf/golfGame.js`) — Opening title renders immediately with the sleeping horse and core meadow; non-title GLBs and Rapier3D WASM hydrate in the background after initial paint, while `golf-course` and `splats-3dgs` (`.spz` / `.ply` / `.ksplat` / `.splat`) load lazily on demand as separate Vite chunks.
8. **Playable Character, E-Bike & Sleeping Horse** (`src/world/character.js`, `src/world/bicycle.js`, `src/world/sleepingHorse.js`) — Rigged Blender visitor (`visitor.glb`) with procedural gait/gestures/flashlight, rideable Bremen e-bike (`bike_ebike.glb`) with rotating axle wheels, boost, and brass bell, plus the calm sleeping thoroughbred (`sleeping-horse.glb`) in the infield meadow.
9. **Physics, Spatial Audio, Bilingual UI, Quest, Touch Controls & Minimap** (`src/physics/worldPhysics.js`, `src/audio/soundscape.js`, `src/game/i18n.js`, `src/game/gameplay.js`, `src/ui/touchControls.js`, `src/ui/minimap.js`) — Rapier3D WASM kinematic character controller, 3D HRTF WebAudio soundscape layered with 8 real field-recorded Bremen foley tracks and 126 bilingual Gemini TTS voice clips, English / Deutsch localization (`localStorage`-persisted Title & Options switcher), `"Spuren der Rennbahn"` multi-stage quest & projector desk loop, responsive mobile/tablet HUD with auto-detected touch controls, and lower-right georeferenced minimap with bike and quest pins.

---

## 2. Source Module Inventory

| Path | Responsibility |
| --- | --- |
| `src/main.js` | Bootstrap orchestration, deferred post-title GLB & Rapier WASM hydration, lazy `golf-course` / `splats-3dgs` chunk loading, app state machine, camera choreography, keyboard/mouse/touch routing, and the main animation loop. |
| `src/config/site.js` | Geographic projection (`geoToWorld`, `worldToGeo`), tower/track transforms (`towerLocalToWorld`, `TOWER_POSITION`, `TOWER_ROTATION`), `OVAL_SPEC`, and camera presets. |
| `src/engine/renderer.js` | `WebGPURenderer` setup, WebGL2 fallback, single-pass 3-target MRT (`output`, `normalView`, packed `roughness`/`metalness`/`clearcoat`), GTAO / SSGI + WebGPU Ray Tracing integration, HDR-clamped dusk-only bloom, 35mm Kodak Portra split-tone color grading / subtle lens vignette / analog grain pass, DPR and tiered shadow/LOD scaling across `balanced`, `high`, and `ultra`. |
| `src/engine/rayTracing.js` | Real-time WebGPU TSL ray-tracing pass (`off` / `low` / `high`): half-res exponentially accelerated screen-space ray-traced reflections with binary-search refinement and world-space analytical Bremen sky/sun/ground fallback on off-screen misses, screen-space ray-traced sun/moon contact shadows, and edge-preserving bilateral 1-bounce SSGI + AO compositing. |
| `src/engine/cameraRig.js` | Unified directorial blocking & cinema camera rig: curved-arc Steadicam/crane transitions with simultaneous FOV interpolation, 6 spatial site-blocking setups (*Running Thunder* monumental tableau, Commentator Tower low-angle hero, 1907 Grandstand oblique architectural track, Bus 25 street dolly, Führring 50mm compression, open meadow drift), actor-motivated temporal beats (establish + Tarkovsky micro-drift, delayed step-off dolly leash, dynamic Rule-of-Thirds lead-room crossing with hysteresis, walk-toward-lens resistance, interior-to-exterior reveal), graceful mouse yielding, switchable Director Coverages (`Z` in POV: `director`, `profile`, `lead`, `master`, `dolly`), dynamic context framing (Walk, Slow Stroll, Sprint, Vault, Flashlight, Tower interior ray-AABB clipping, NPC dialogue two-shot, Competitive Cycling, BSAG Bus 25), physical weight impulses, and stabilized 1st-person eye rig. |
| `src/engine/meshBatcher.js` | Reusable static mesh batcher (`batchStaticMeshes`) and UV attribute normalizer (`ensureMeshUvs`) collapsing procedural architecture, site elements, and roads into minimal draw calls. |
| `src/engine/pbrTextures.js` | Art-directed PBR surface library (`getPbrTextureSet`, `createWorldPbrMaterial`, `upgradeCharacterPbrMaterial`) pairing 9 pre-baked 512×512 seamless WebP albedo/Sobel-normal/roughness sets (`assets/textures/art/`: clapboard timber, weathered oak, board-formed concrete, Bremen Klinker brick, slate shingles, interlocking pavers, wild meadow turf, woven twill, chunky knit wool) with world-space triplanar metric tiling, vertical ground-contact AO, and TSL whiteout normal blending for characters & NPCs. |
| `src/engine/frameStats.js` | Rolling 30-frame FPS/frame-time tracker, optional `?perf=1` live performance overlay, and automatic low-FPS quality-tier safeguard. |
| `src/data/weather.js` | Four-season solar ephemeris (`Spring`/`Summer`/`Autumn`/`Winter` + Exhibition Sep 18–24 & Live Bremen Open-Meteo/Bright Sky), 10 weather presets, smooth Dynamic Weather cycle, and snow/frost/ice/storm/foliage/particle climate drivers. |
| `src/world/atmosphere.js` | Preetham sky dome, directional sun/moon lighting, golden-hour & warm haze scattering, night starfield, dynamic fog/blizzard haze, snow-aware PMREM IBL, and thunderstorm 3D forked lightning flashes with delayed thunder events. |
| `src/world/terrain.js` | DGM1 binary elevation loader, bilinear `sampleTerrainHeight(x, z)`, seasonal DOP10 orthophoto + detail PBR blending, winter snow accumulation, hoarfrost, frozen reflective pond ice, and matching seasonal outer horizon skirt. |
| `src/world/roadsAndPlaces.js` | OSM road/path rebuilding, wet-road TSL puddles & rain ripples, wheel-tracked winter road snow, frozen Mittelkampsfleet streams, seasonal hedges/roofs, cycleways, streetlamps, signage, stables, and Bus 25 corridor. |
| `src/world/realSiteElements.js` | Real-today (2025/2026) Galopprennbahn Bremen site additions georeferenced to the 2025 DOP10 orthophoto & active *Galop de Porc* interim-use projects: Zielpfosten & Zielspiegel, track furlong posts, standing steeplechase hurdles, 2026 Grandstand stairs/loudspeaker/monitors, Flatterweg trailheads/Flatterfahnen/viewing decks/OSM infield fences, GaloppGarten (Zirkuswagen, Sportgarten container, Soccercourt, BMX ramp), Draußenschule (lakeside cabin, Sitzkreis, Schulgarten raised beds & polytunnel, walkable Ostsee jetty), BogenErfahrung archery range, ATLANTIC Hotel Biergarten/festoon lights/gazebo/Kinderspielplatz/twin Kassenhäuschen/flagpoles, always-visible Bremer Golf-Point Driving Range infrastructure, and west-side equestrian riding arenas. |
| `src/world/nature.js` | Multi-species seasonal GLB woodland (Spring blossoms, Summer emerald, Autumn copper/gold, thinned frosty Winter boughs), scrub, seasonal RVT-matched 3D grass with snow tips & GPU wake field, rain streaks, WebGPU-safe 3D swirling snowflakes, tumbling autumn leaves, spring blossom petals, summer dusk fireflies, mist, and birds. |
| `src/world/architecture.js` | Commentator tower interior/stairs/operable doors, 3 backlit exhibition wall placards, 1907 grandstand, ATLANTIC Hotel, Tote pavilion, track rails, 15 Draco-optimized white oval horses (`assets/models/oval-horse.glb`, 94% smaller than `Untitled.glb`), and procedural TSL 2026 facades (windows, Klinker brick, rooftop solar PV, dusk glow) for 630 surrounding Vahr / Neue Vahr buildings. |
| `src/world/gltfAssets.js` | Shared offline Draco-enabled (`./vendor/draco/`) `GLTFLoader` asset cache, UV validation, PBR material polish, static cloning, instanced GLB placement (`createInstancedGltfGroup`), and `SkeletonUtils.clone` skinned character cloning with padded frustum-cull bounds. |
| `src/world/bremen2026.js` | Real textured Draco GLB 2026 Bremen vehicles (`car_mercedes_eqs`, `car_audi_etron_gt`, `car_audi_q3`, `car_bmw_m4`, `car_tesla_x`) with Bremen `HB · ...E` EU plates, Intelligent Driver Model (IDM) Ludwig-Roselius-Allee traffic (stops for players/pedestrians/cyclists/Ampel red lights/slower cars with brake-light flare, nose-dive pitch, headlight flash & dual-tone horns), DHL Packstation 142 (`dhl_packstation.glb`), real GLB EV hyperchargers (`ev_charger`), bicycles (`bike_city`, `bike_ebike`), cargo bikes (`bike_cargo`), scooters (`escooter`), and delegates the rideable BSAG Line 25 fleet to `src/world/bsagBusSystem.js`. |
| `src/world/bsagBusSystem.js` | Interactive bidirectional Bremen BSAG Line 25 (`Weidedamm-Süd ⇄ Osterholz / Schweizer Eck`) articulated Mercedes-Benz eCitaro G fleet (`Wagen 4805` / `4806`, `bus_bsag.glb`) running a continuous closed Ludwig-Roselius-Allee loop serving 3 paired stops (`Stellichter Straße`, `Rennplatz`, `Georg-Gries-Straße`), with live dynamic DFI countdown boards, animated outward-sliding-plug doors, ECAS pneumatic kneeling, StVO § 20 blinkers, dual-screen 3D interior TFT Fahrgastmonitor & `WAGEN HÄLT` sign, red `STOP` / `Haltewunsch` (`Space`), VBN Tarifzone 100 / Preisstufe 1 `Entwerter` & `BOB Check-In` (`X`), 4 cabin viewpoints (`Q`/`A`/`D`: Window, Front, Standing Door 2, Articulated Rear), daytime all-doors vs post-21:00 `Vordereinstieg`, and post-20:00 `Ausstieg zwischen Haltestellen`. |
| `src/world/bsagBusVisuals.js` | Photo-grounded 2025/2026 BSAG eCitaro G exterior livery (`BSAG`, `DIE BSAG ELEKTRISIERT`, `HB · BS 4805E/4806E`), surgical per-primitive glTF shell carving (hollow cabin, open curbside doorways, open walk-through articulated *Drehkranz* turntable), 38 instanced *City Star Eco* seats upholstered in Nano Banana WebP PBR moquette (`bsag_seat_moquette`), anti-slip vinyl floor (`bsag_bus_floor`), *Nadelfilz* needle-felt walls (`bsag_needle_felt`), curved ceiling LED coves, swaying *Halteschlaufen* grab straps, digital eCitaro cockpit, batched sliding-plug doors, and a shared rigged BSAG driver + seated passenger pool. |
| `src/world/ecosystemBrain.js` | Shared zero-allocation sensory blackboard & living ecosystem coordinator: live 4-phase German StVO traffic signal controller (`green`/`amber`/`red`/`red_amber`), forward-corridor obstacle & predictive crossing perception for vehicles/bus/cyclists, spatial sensory stimulus bus (`bike_bell`, `car_horn`, `emergency_brake`, `thunder`, `camera_shutter`, `dog_woof`, `player_sprint`), flashlight-cone detection, and telemetry. |
| `src/world/bicycle.js` | Rideable Bremen e-bike (`bike_ebike.glb`) with `B` mount/dismount, `Shift` electric boost, `Space` + Steer rear-wheel powerslide drift (with exit grip surge, locked rear wheel, surface-matched pooled instanced dust/gravel/snow/water spray, and WebAudio tire skid), `K` brass bell, concentric wheel pivots, dynamic corner banking + counter-phase *Wiegetritt* frame sway, parked kickstand tilt, and live world-matrix IK bridge for the rider. |
| `src/world/cyclingBiomechanics.js` | Competitive road-cycling kinematics engine calibrated to `bike_ebike.glb` (170 mm crank circle, 58–108 RPM cadence, 16°–20° ankling ROM, out-of-saddle *Wiegetritt* sprinting & lateral bike sway, low aero breakaway tuck, pro outside-foot-down / inside-knee-out cornering, flat-track rear-wheel drift counter-steering & inside-foot dab, braking weight transfer, and standstill ground-planted foot). |
| `src/world/npcs.js` | Five named interactive 2026 Bremen locals (`npc_maren`, `npc_hannes`, `npc_lina`, `npc_tarek`, `npc_svenja`), individualized ambient joggers/strollers, dog-walker with attentive German Shepherd (`dog_shepherd.glb`), and five distinct German StVO cyclists riding articulated `bike_ebike`/`bike_city`/`bike_cargo` GLBs strictly along the Ludwig-Roselius-Allee red-brick cycleways, with smooth distance fade & weather wetness. |
| `src/world/npcCyclistBrain.js` | German StVO law-abiding cyclist brain (`Rechtsfahrgebot`, strict red-brick lane confinement, 4-phase Ampel stop-line queueing & foot-down waits, § 5 left-side overtaking with *Schulterblick* & *Handzeichen*, § 20 bus-stop caution), 5 individualized cycling archetypes (varying speeds, RPM cadences, torso leans, coasting rhythms & *Wiegetritt* surges), and calibrated 3D analytical Two-Bone Arm & Leg IK across `bike_ebike`, `bike_city`, and `bike_cargo`. |
| `src/world/npcWardrobe.js` | Curated 2026 Bremen NPC wardrobe system (14 distinct TSL fabric/tailoring outfits across named locals, joggers, dog-walker, stroller, and commuters) with zero-mesh-added rain beading and automatic temperature/season/daylight scarf, beanie & cap toggling. |
| `src/world/npcSchedule.js` | Temporal & spatial Bremen NPC presence rationalizer across 7 day periods, seasons, and weather (exhibition evening hours, morning/evening fitness waves, storm/blizzard stand-down, collision-free sheltering under the Tower, 1907 Grandstand, and Bus 25 shelter, plus active-dialogue guardrails). |
| `src/world/npcGait.js` | Empirically calibrated (`1.02 m/s` Walk / `2.75 m/s` Run) zero-foot-skating NPC walking & jogging biomechanics: 5 individualized gait signatures, leg-length-scaled stride locks, Trendelenburg pelvic list, contralateral thoracic counter-twist, stop-settle spring, uphill/downhill ankle pitch & VOR head stabilization. |
| `src/world/proRoadCyclists.js` | Bremen club road cyclists (*Rennradfahrer* — RSC Bremen Rot-Gold `#14` & Hanseatic Aero Celeste `#27`) cycling the surveyed Galopprennbahn `Flatterweg` asphalt cycle lane (`path 225`) in full TSL professional cycling uniforms (aero team jerseys, matte Lycra bib shorts, white high-cuff pro socks, BOA road cleats, and `head`-bone vented Kammtail aero helmets & iridescent wraparound sunglasses). |
| `src/world/npcBehavior.js` | Momentum steering with look-ahead spline tracking, social-force player/obstacle avoidance, Hall's proxemic zones (public awareness, greeting nod, engagement turn, intimate lean-back), centripetal turn banking, DGM1 terrain slope alignment, weather hunch, and naturalistic German Shepherd sniff/weave AI. |
| `src/game/i18n.js` | Bilingual **English / Deutsch** (`en` / `de`) localization store and UI/dialogue string resolver synced with the Title (`EN`/`DE` pills) and Options (`Language` selector) switchers and persisted in `localStorage`. |
| `src/game/questData.js` | Multi-stage `"Spuren der Rennbahn"` exploration quest definitions, stage-reactive bilingual NPC follow-up dialogues, archival placard copy, and Field Journal objective checks. |
| `src/game/gameplay.js` | Exploration gameplay loop: `"Spuren der Rennbahn"` quest state progression, 6 discoverable Bremen landmarks with subtle brass survey posts, weather- and stage-reactive NPC dialogue engine, backlit tower placard reader, 35mm Field Camera photo capture (`C`), Field Journal (`J`) with quest tracker persisted to `localStorage`, and minimap quest/landmark marker feed. |
| `src/game/debugApi.js` | Builds `window.__galoppWorld` debug actions, live telemetry snapshots, and automated test/audit bindings. |
| `src/world/projection.js` | Three-floor Muybridge galloping horse rear-projection shaders driven by player/pointer motion (`window.trackMotion`), volumetric TSL interior projector beams with floating dust motes, and interactive Projector Control Desk (`P` / `E` inside tower: F1–F3 toggles `1`/`2`/`3`, reactive/synced/freeze modes, speed/desync/scrub controls). |
| `src/world/splats.js` | Lazily loaded (`splats-3dgs` chunk) runtime drag-and-drop 3D Gaussian Splat loader and transform controls. |
| `src/world/character.js` | Loads `assets/models/character/visitor.glb`, runs locomotion/gesture `AnimationMixer`, procedural spine/head/hand layering, 3rd/1st-person chase camera, and volumetric night flashlight. |
| `src/world/sleepingHorse.js` | Loads `assets/models/sleeping-horse.glb`, conforms to DGM1 slope, drives REM breathing / ear twitch / tail sway morph targets, and provides the opening camera frame. |
| `src/physics/worldPhysics.js` | Deferred Rapier3D WASM world, trimesh/heightfield terrain & stairs colliders, kinematic player capsule with 4.5 cm ground-hysteresis floor snap, and rear door proximity detection. |
| `src/golf/courseData.js` | 9-hole Par 34 layout (tees, pins, par, hazards, driving range) across the 30 ha infield. |
| `src/golf/ballPhysics.js` | Dimpled aerodynamic drag, Magnus spin, wind shear, turf/green rolling physics, bunker damping, and water hazard checks (bundled in lazy `golf-course` chunk). |
| `src/golf/courseVisuals.js` | Tee markers, fairways, greens, flags, aiming arc, and ball trail rendering (bundled in lazy `golf-course` chunk). |
| `src/golf/golfGame.js` | Lazily loaded (`golf-course` chunk) golf state machine, 11-club bag, 3-click swing meter, scout camera, and scorecard tracking. |
| `src/audio/soundscape.js` | Spatialized 3D HRTF WebAudio engine anchored to a camera `AudioListener`: blends 8 real field-recorded Bremen foley tracks (`assets/audio/foley/`, `495 KB` total: sleeping-horse breathing, Eurasian blackbird song, North-Sea lowland wind/rain, 16mm projector, pond water, German street traffic, and pneumatic bus air-brake) with 126 Gemini TTS Opus `.ogg` voice clips (`65` English + BSAG Linie 25 German transit PA + ambient *"Moin!"* greetings in `assets/audio/voices/`, and `61` native North-German NPC clips in `assets/audio/voices/de/`), plus procedural footsteps, Doppler pass-bys, shutter/bell SFX, and independent Master / Ambience / SFX / Voices gain buses. |
| `src/ui/domRefs.js` | Centralized DOM element registry (`queryDomRefs`), HTML escaping, and shared easing helper. |
| `src/ui/hudRenderers.js` | Pure DOM renderers for Golf HUD, NPC Dialogue, Field Journal, Projector Control Desk, and seasonal weather summaries. |
| `src/ui/i18nBindings.js` | Bilingual English / Deutsch DOM localization binder keeping menus, Options, Journal, Projector Desk, and HUD prompts synced with `src/game/i18n.js`. |
| `src/ui/touchControls.js` | Auto-detected touch controls (overrideable in Options) featuring a left virtual thumbstick with outer-ring sprint, multi-touch right-side look drag, and an ergonomic right-hand action cluster for mobile and tablet play. |
| `src/ui/minimap.js` | Lower-right live DOP10 orthophoto minimap with player heading cone, zoom toggle (`M`), Bremen landmark labels, active quest objective pins, and e-bike location marker. |
| `src/styles.css` | Styling for the fade-in curtain, keyboard-navigable left menu with `EN`/`DE` language pill switcher, options sheet (including Language selector, Master/Ambience/Effects/Voices sliders, and touch-control toggle), projector desk panel, exit screen, responsive mobile/tablet HUD, minimap, and golf HUD. |

---

## 3. Coordinate Systems & Spatial Anchors

All world coordinates use a right-handed **Y-up** metric system (`1 unit = 1 meter`) centered on `SITE_BOUNDS` (`8.885–8.902° E`, `53.069–53.078° N`):

- `+X` = East, `-X` = West, `+Z` = South, `-Z` = North, `+Y` = Elevation relative to site datum (tower base = `5.190 m` DHHN2016).
- **`towerLocalToWorld(lx, ly, lz)`** (`src/config/site.js`) transforms coordinates relative to the commentator tower origin (`TOWER_POSITION`, rotated by `TOWER_ROTATION = -21.95°`).
  - `lz = -24 m` to `-48 m`: Main turf straightaway (`TRACK_NEAR_Z` to `TRACK_FAR_Z`).
  - `lz < -48 m`: Open grassy infield meadow (golf course & sleeping horse tableau).
  - Player spawn: `towerLocalToWorld(14.0, 0, -36.0)` facing the 1907 Grandstand & Commentator Tower.
  - Sleeping horse anchor: `towerLocalToWorld(32.0, 0, -74.0)` in open sunlit infield meadow (91 m from nearest pond, clear of track rails).

---

## 4. Application State Machine & Navigation

`src/main.js` manages four top-level states reflected on `document.body` (`state-title`, `state-playing`, `state-paused`, `state-exited`):

- **`title`**: Fixed low-angle 38° FOV camera framing the calm breathing black horse in the right-center meadow (homage to Steve McQueen's *Running Thunder*, 2007). The human character is completely hidden (`character.update(..., isTitleScreen = true)`). The left menu (`Start`, `Options`, `Exit`) includes a compact `EN` / `DE` bilingual switcher (mirrored in Options and persisted in `localStorage` via `src/game/i18n.js`) and supports full keyboard navigation (`ArrowUp`/`ArrowDown`, `W`/`S`, `Home`/`End`, `Enter`/`Space`, `Esc`).
- **`playing`**: Smooth 1.25 s camera glide from the opening frame into third-person exploration (`view = 'pov'`). Only the lower-right minimap stays visible. Pressing `Esc` transitions to `paused`.
- **`paused`**: Freezes player physics while keeping wind, birds, sleeping horse breathing, and character idle breathing alive; reveals the left menu with `Resume` / `Options` / `Exit`.
- **`exited`**: Quiet dark overlay returning to `title` via `Enter`/`Space`/`Esc` or button click.

### Views (`currentView`)

- `pov` — Walkable third-person or first-person (`V` toggles) exploration with Rapier physics.
- `golf` — 9-hole Par 34 course or driving range (`G` toggles).
- `projector` — Orbit view inside the three-floor commentator tower.
- `aerial` — High overview orbit across the full 1.8 km racecourse oval.

URL query overrides: `?view=pov|golf|projector|aerial` skips the title screen directly into gameplay; `?tier=balanced|high|ultra` overrides the initial quality tier; `?rt=off|low|high` overrides the initial WebGPU ray-tracing preset.

---

## 5. Character Animation & Physics Notes

`src/world/character.js` drives `assets/models/character/visitor.glb`, coupled to biomechanical on-foot locomotion in `src/physics/worldPhysics.js`:

- **Biomechanical speeds & gravity**: Calibrated to real Earth gravity (`-9.81 m/s²`), mocap-matched walk (`1.52 m/s`), slow meditative walk (`0.95 m/s` via `Alt`), and athletic run (`4.75 m/s`) speeds with accurate 2-step stride cadence (`1.42–2.75 m`), `0.09 s` coyote time, `0.10 s` jump input buffer, landing impact recovery (`landingImpact`), and `0.28×` air control.
- **Traction, slope & multi-surface physics**: Uses `terrainSystem.sampleSurfaceKind(wx, wz)` + site bounds to distinguish `asphalt`, `concrete_interior`, `metal_stair`, `wood` (1907 grandstand), `sand`/`gravel` (Sandbahn & Führring), `wet_turf`, and `turf` — driving per-surface foot-plant pivot inertia, uphill slowdown / gentle downhill assist, downhill terrain adhesion (`0.18 m`), and surface-matched footstep audio.
- **Clip blending & physical gait weight**: `Idle`, `Walk`, `Run`, `Jump` (speed-locked playback rates with zero foot skating), subtle pelvis vertical gait bounce & stance-leg hip weight shift, proportional landing absorb crouch, ground-coupled slope-conforming contact shadow, head-stabilized 1st-person gait bob, critically-damped 3rd-person follow cam, plus automatic/manual idle gestures (`CheckWatch`, `LookAround`, `H`).
- **Flashlight**: Pressing `F` smoothly blends right-arm bones toward exact Blender-extracted quaternions from the `FlashlightArm` clip and activates a spotlight + volumetric fog cone.
- **Wearables**: `Visitor_Beanie` (100% `head` bone) and `Visitor_WerderScarf` (multi-bone blend across `neck_01`, `spine_03`, `spine_02`, `clavicle_l/r`) are skinned directly inside `visitor.glb` with matte knit wool PBR overrides (`roughness: 0.91`, `metalness: 0`).

---

## 6. Debug & Automation Handle (`window.__galoppWorld`)

Exposed in `src/main.js` for scripted inspection and Chromium visual verification:

- Navigation & states: `start()`, `setAppState(state)`, `setView(view, instant)`
- Camera & character: `setCameraMode('third'|'first')`, `teleportPlayer(wx, wz, yaw)`, `setFlashlight(bool)`, `toggleFlashlight()`, `triggerGesture('CheckWatch'|'LookAround')`
- Time, seasons & weather: `jumpToMinute(min)`, `setExhibitionMinute(min)`, `setMode('exhibition'|'live')`, `setSeason('auto'|'spring'|'summer'|'autumn'|'winter')`, `cycleSeason()`, `setWeatherPreset(preset)`, `cycleWeather()`, `setDynamicWeather(bool)`, `triggerLightning()` (hotkeys: `T` cycles season, `R` cycles weather, `N` toggles seasonal day/night; URL query params: `?season=...&weather=...&dynamicWeather=1`)
- Gameplay, Projector, Bus & Bicycle: `interact()`, `capturePhoto()`, `setJournalOpen(bool)`, `boardBus()`, `exitBus()`, `requestBusStop()`, `validateBusTicket()`, `cycleBusSeat()`, `teleportToBusStop(stopId, summonBus)`, `getBusStates()`, `gameplay`, `npcs`, `bremen2026`, `projection`, `bicycle`
- Telemetry: `getTelemetry()` returns renderer backend, Rapier/DGM/model load flags, `characterVisible`, `sleepingHorseLoaded`, `selectedMenuItem`, `optionsOpen`, `journalOpen`, `dialogueOpen`, `parkedCarCount`, `trafficCount`, `npcCount`, `journal`, `activeGesture`, `grounded`, `appState`, `view`, entity counts, camera/player world coordinates, plus performance/LOD metrics (tier, NPC animation throttling, vehicle/shadow LOD), `"Spuren der Rennbahn"` quest state, Muybridge projector desk state (floor toggles, mode, speed/desync/scrub), and e-bike ride/position state.

---

## 7. Build, Performance & Deployment Invariants

`vite.config.js` bundles `src/` into `dist/bundle/` with manual chunks for `three-webgpu`, `three-addons`, `rapier-physics`, and on-demand lazy chunks for `golf-course` and `splats-3dgs`:

- **Deferred startup hydration**: Non-title GLB props/NPCs/vehicles and Rapier3D WASM hydrate in the background after the initial title-screen paint so the opening tableau appears without blocking on secondary assets.
- **Tiered LOD & animation throttling**: `balanced` / `high` / `ultra` tiers scale shadow-map resolution and vehicle/shadow LOD distances while `src/world/npcs.js` applies distance-based skeletal animation update throttling.
- **Static bundle assembly** (`copyStaticSubsitesPlugin()` on `closeBundle`):
  - Copies `assets/` into `dist/assets/` while **excluding `*.blend` and `*.blend1`** source files (also gitignored in `.gitignore`).
  - Copies `vendor/`, `map-sketches/`, and `topology/` while **excluding protected 1951–2019 historical aerials** (`PROTECTED_TOPOLOGY_FILES`).
  - Writes `dist/.nojekyll` for GitHub Pages static deployment.

---

## 8. Realism Subagent Roster (`.agents/subagents/`)

- **50 specialized realism subagents** (`01-solar-ephemeris.md` … `50-descartes-razor-qa.md`) organized across 10 non-overlapping clusters, inheriting shared invariants from `.agents/subagents/SHARED_PROTOCOL.md` with compact `system_prompt` budgets (~92 tokens average) and progressive disclosure via `.agents/skills/realism-subagents/SKILL.md`.
- **CLI & manifest**: `npm run subagents -- --list | --cluster <slug> | --show <id> | --validate | --build` (`scripts/subagents.mjs`) validates real codebase paths, token budgets, and code blocks, and regenerates `.agents/subagents/registry.json` and `.agents/subagents/REGISTRY.md`.
