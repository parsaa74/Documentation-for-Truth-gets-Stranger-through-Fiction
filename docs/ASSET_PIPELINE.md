# Asset & Geodata Pipeline Guide

How to regenerate, modify, and verify 3D models, textures, and geodata assets in this repository.

---

## 1. Playable Character (`assets/models/character/visitor.glb`)

- **Source file (gitignored, local)**: `assets/models/character/visitor.blend`
- **Runtime bundle**: `assets/models/character/visitor.glb` (embedded WebP textures, skinned armature `Visitor_Rig`, 7 NLA clips: `Idle`, `Walk`, `Run`, `Jump`, `FlashlightArm`, `CheckWatch`, `LookAround`).
- **Beanie & SV Werder Bremen Scarf generator**: `scripts/add_beanie_and_werder_scarf.py`

### Regenerating or editing the Beanie & Werder Bremen Scarf

The script is idempotent: it removes any previous `Visitor_Beanie` and `Visitor_WerderScarf` objects/materials/images, restores original hair coordinates from a stored custom property (`orig_hair_verts`) before tucking crown hair beneath the beanie, generates procedural knit albedo & tangent-space normal maps, weights both meshes to `Visitor_Rig`, saves `visitor.blend`, exports `visitor.glb`, and renders 4 EEVEE verification angles (`front_upper`, `back_third`, `side_left`, `closeup_head`).

```bash
BEANIE_VERIFY_DIR=/tmp/visitor_beanie_verify \
  blender --background assets/models/character/visitor.blend \
  --python scripts/add_beanie_and_werder_scarf.py
```

#### Key design & rigging details to preserve
- **Rest-pose coordinate frame in Blender**: Character faces `-Y`, `+Z` up, `+X` character-left, `-X` character-right.
- **Hair tuck**: Vertices of `Visitor_Body.short02` above the tilted beanie brim plane (`z_brim = 1.668 - 0.16 * (y + 0.06)`) are smoothly compressed toward the skull core so hair never pokes through while sideburns and nape hair stay visible.
- **Beanie (`Visitor_Beanie`)**: 144 circumferential segments (4 verts per rib across 36 ribs to avoid Nyquist aliasing), weighted `1.0` to bone `head`.
- **Werder Bremen Scarf (`Visitor_WerderScarf`)**: Single continuous Catmull-Rom plush ribbon with front-right chest drape (`u = 0..0.25`), vertical neck collar wrap (`u = 0.25..0.75`), and over-the-left-shoulder back drape (`u = 0.75..1.0`) so the green-and-white stripes, upright Werder `W` Raute crests, `WERDER`/`BREMEN` woven bands, and 24 green/white yarn fringes are clearly visible from both third-person rear and front cameras. Multi-bone weighted across `neck_01`, `spine_03`, `spine_02`, and subtle `clavicle_l/r`.
- **Blender 5.3 headless texture packing note**: When creating procedural images via `img.pixels.foreach_set(...)`, save to a temporary PNG and reload via `bpy.data.images.load(...)` before calling `img.pack()` so EEVEE and the glTF 2.0 exporter always embed the generated pixels cleanly.
- **glTF export flags**: Always export with `export_animation_mode="NLA_TRACKS"`, `export_skins=True`, `export_image_format="WEBP"` (`quality=85`), and `export_apply=False` so all 7 clips remain intact for `src/world/character.js`.

---

## 2. Sleeping Horse Opening Asset (`assets/models/sleeping-horse.glb`)

- **Source file (gitignored, local)**: `assets/models/sleeping-horse.blend`
- **Runtime bundle**: `assets/models/sleeping-horse.glb` (~4.9 MB, WebP textures).
- **Runtime loader**: `src/world/sleepingHorse.js`

### Structure & Conventions
- Exported as non-skinned static meshes (`SleepingHorse_Body_Mesh`, `SleepingHorse_Eyes_Mesh`, `SleepingHorse_Hair_Mesh`) in calm lateral recumbency resting on the left side with closed eyelids and velvety obsidian-black thoroughbred PBR coat (`roughness: 0.42` in `sleepingHorse.js`).
- **Baked Morph Targets (Shape Keys)** driven at 60 FPS in `sleepingHorse.js`:
  - `BreathInhale` — ~7.4 s asymmetric REM sleep ribcage expansion & settle cycle.
  - `EarFlick` — Occasional calm sleeping ear micro-twitch every 10–16 s.
  - `TailRelax` — Wind-coupled tail and mane whisper modulated by live `weatherState.windSpeedKmh`.
- **Orientation**: In Three.js Y-up local space, `+X` points toward the horse's head, `-X` toward the tail, `+Z` toward the belly/folded legs (opening camera side), and `-Z` toward the dorsal mane.
- **PBR Texturing & Ground Settlement (`scripts/upgrade_sleeping_horse.py`)**: Reads `assets/models/sleeping-horse.blend` non-destructively, settles the resting ribcage/rump/neck/cheek/lower legs flush onto `Z = 0` (`z_min ≈ -0.024 m`) while pinning `BreathInhale` ground-contact vertices, generates 1024×1024 anatomical WebP PBR maps (directional brushed dark-bay coat albedo with meadow dust & ground-contact AO, tangent-space hair/hoof normal map, packed metallicRoughness map, and coarse mane/tail hair texture), and exports Draco-compressed `assets/models/sleeping-horse.glb` (`2.34 MB`, loaded via `loadCachedGltf`). Paired at runtime in `src/world/sleepingHorse.js` & `src/world/nature.js` with a terrain-conforming compressed-turf contact nest, 224-tuft parted perimeter grass ring, and elliptical flattened-meadow weight imprint.
  ```bash
  blender --background assets/models/sleeping-horse.blend --python scripts/upgrade_sleeping_horse.py
  ```

---

## 3. Real 2026 Bremen 3D Models (Cars, Bikes, EV Chargers, Dog & Rigged NPCs)

All modern Bremen vehicles, mobility props, companion dog, and rigged NPCs are exported as **Draco-compressed (level 6) + WebP (max 512px) GLBs**, decoded offline via the local WASM Draco decoder vendored at `vendor/draco/` and loaded through the shared cache in `src/world/gltfAssets.js`.

### 3a. BlenderKit Vehicles, EV Charger, Bikes, Street Furniture & Dog (`assets/models/bremen2026/*.glb`)
- **Fetch script**: `scripts/fetch_bremen_3d_assets.py` — Downloads free CC0 / Royalty-Free `.glb` models from BlenderKit's public search API into `/tmp/bremen_bk_raw/` with full attribution metadata (`manifest.json`).
- **Optimize & normalize script**: `scripts/optimize_bremen_3d_assets.py` — Removes studio backdrop/helper meshes (including the dog's custom rig `Icosphere`), normalizes orientation so **Blender `-Y` == Three.js `+Z` forward**, scales to exact real-world metric dimensions, grounds flush at `Z = 0`, downscales embedded textures to `<= 512px`, applies gentle high-poly caps (`140k` vehicles, `90k` bikes, `60k` props, `55k` animals), exports Draco+WebP GLBs (including `park_bench.glb` at `0.27 MB` and `trash_bin.glb` at `0.14 MB`), and renders 3/4 EEVEE verification thumbnails with a forward arrow indicator.
- Supports single-asset re-runs via `ONLY_KEYS=dog_shepherd ASSET_VERIFY_DIR=... blender --background --python scripts/optimize_bremen_3d_assets.py`.

### 3b. First-Party Bremen Hero Props & Optimized Oval Horse (`scripts/build_bremen_hero_props.py`)
- **Generator & optimizer script**: `scripts/build_bremen_hero_props.py` — Builds and exports Draco+WebP hero props and the optimized oval horse:
  - `assets/models/bremen2026/bus_bsag.glb` (`0.50 MB`) — BSAG eCitaro G Line 25 articulated bus with named `BusWheel_*` groups for wheel rotation.
  - `assets/models/bremen2026/dhl_packstation.glb` (`0.22 MB`) — DHL Packstation 142 locker terminal.
  - `assets/models/oval-horse.glb` (`0.68 MB`) — Draco+WebP optimized oval horse (94% smaller than `Untitled.glb`).
- **Reproducible command**:
  ```bash
  blender --background --python scripts/build_bremen_hero_props.py
  ```

### 3c. Photorealistic Rigged 2026 Bremen NPCs (`assets/models/npcs/npc_*.glb`)
- **Generator script**: `scripts/generate_bremen_npcs.py` — Derives 5 distinct rigged & animated Bremen locals (`npc_maren.glb`, `npc_hannes.glb`, `npc_lina.glb`, `npc_tarek.glb`, `npc_svenja.glb`, `4.28 MB` total) directly from `assets/models/character/visitor.blend`.
- Preserves MakeHuman/MPFB2 PBR face/skin/eye/cloth textures and 4 skeletal NLA animation clips (`Idle`, `Walk`, `Run`, `LookAround`).
- Splits `Visitor_Body.male_casualsuit05` by polygon vertical coordinate (`z <= 0.955`) into independent Jacket and Trousers material slots so wardrobe re-tinting and waterproof vs. matte PBR roughness have zero color bleed, replaces non-Werder scarves with a clean woven wool rib texture, and adds skinned bob hairstyles, commuter cycling helmet, golf cap, and roll-top backpacks.
- Run via `NPC_VERIFY_DIR=/tmp/npc_verify blender --background --python scripts/generate_bremen_npcs.py`.

---

## 4. Bilingual Voiceover & Field-Recorded Bremen Foley Audio

The 3D HRTF soundscape (`src/audio/soundscape.js`) and bilingual English / Deutsch UI (`src/game/i18n.js`, controlled via the Title `EN`/`DE` switcher or the `Language` dropdown in Options and persisted in `localStorage`) pair real field recordings with language-matched voice clips, mixed via independent **Master**, **Ambience**, **Effects**, and **Voices** sliders in Options.

### 4a. Bilingual Gemini TTS Voice Clips (`126` Opus `.ogg` clips)
- **English + Transit & Ambient pack (`assets/audio/voices/`, `65` clips)**: English NPC dialogue lines, BSAG Linie 25 German transit PA announcements, and ambient *"Moin!"* greetings.
  - **Generator script**: `scripts/generate_bremen_voices.py`
- **Native North-German NPC pack (`assets/audio/voices/de/`, `61` clips)**: Native North-German dialogue clips played automatically when Deutsch (`de`) is selected.
  - **Generator script**: `scripts/generate_bremen_voices_de.py`
- **Reproducible commands**:
  ```bash
  python3 scripts/generate_bremen_voices.py
  python3 scripts/generate_bremen_voices_de.py
  ```

### 4b. Field-Recorded Bremen Foley Tracks (`assets/audio/foley/`, `8` tracks · `495 KB` total)
- **Fetch & transcode script**: `scripts/fetch_bremen_foley.py` — Downloads and normalizes 8 real field-recorded environmental and mechanical foley tracks into compact runtime audio under `assets/audio/foley/` (`495 KB` total):
  1. Sleeping-horse breathing (spatialized at the opening infield meadow horse)
  2. Eurasian blackbird song (infield trees & treeline)
  3. North-Sea lowland wind (dynamic weather-coupled meadow ambience)
  4. North-Sea rain (weather-reactive rainfall bed)
  5. 16mm projector mechanism (commentator tower interior Muybridge array)
  6. Pond water (carved infield OSM ponds)
  7. German street traffic (Ludwig-Roselius-Allee corridor bed)
  8. Pneumatic bus air-brake (BSAG eCitaro G Bus 25 stops)
- **Reproducible command**:
  ```bash
  python3 scripts/fetch_bremen_foley.py
  ```

---

## 5. Bremen Geodata, Architecture & Botanical Assets

| Script | Purpose | Output |
| --- | --- | --- |
| `scripts/fetch_bremen_world_data.py` (`npm run data:bremen`) | Downloads Bremen 1 m LiDAR DGM1, 2025 DOP10 orthophoto, DOM1 canopy, and OSM nature/roads/ponds. | `assets/geodata/dgm1-terrain.{bin,json}`, `site-orthophoto-2025-hd.jpg`, `site-surface-mask.png`, `site-nature.json` |
| `scripts/fetch_weather_outlook.py` (`npm run data:weather`) | Refreshes the Sep 18–24 2026 ECMWF EC46 exhibition weather table. | `assets/data/weather-outlook.json` |
| `scripts/generate_world_assets.py` | Generates procedural botanical GLB tree species (oak/linden, silver birch, pond willow) and tileable PBR ground textures. | `assets/models/trees/*.glb`, `assets/textures/*` |
| `scripts/citygml_to_glb.py`, `scripts/extract_citygml_context.py` | Converts official Bremen March 2026 LoD2 CityGML building shells into georeferenced GLBs. | `assets/models/commentator-tower*-lod2.glb` |
| `scripts/splat_pipeline/` | Video frame extraction and 3D Gaussian Splat training scripts for photogrammetry captures. | Custom `.spz` / `.ply` / `.ksplat` / `.splat` files dropped into the viewport |

---

## 6. Verification Checklist After Asset Changes

1. Run `npm run build` and verify updated `.glb` timestamps in `dist/assets/models/` (confirm no `.blend` files are copied to `dist/`).
2. Start `npm run preview` (`http://localhost:4173/`) and inspect in Chromium:
   - **Opening screen**: Calm sleeping horse centered right of the menu, zero overlap with menu buttons, `characterVisible === false`, zero console errors.
   - **Keyboard menu**: `ArrowDown`/`ArrowUp` wrap cleanly across `Start`/`Options`/`Exit`; `Enter` opens Options and moves focus inside; `Esc` closes Options and restores focus; `Enter` on `Start` transitions smoothly into gameplay.
   - **Gameplay & character**: Inspect rear 3rd-person view, front 3/4 view during `CheckWatch` (`H`), walking/running (`WASD` + `Shift`), and night mist flashlight (`N`, `F`) for clean skinning, material roughness, and zero mesh clipping.
