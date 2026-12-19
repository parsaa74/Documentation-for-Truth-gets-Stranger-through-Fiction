# Third-party notices

## three-gpu-pathtracer

`vendor/three-gpu-pathtracer.js` bundles [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) 0.0.21 and [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) 0.8.3. Both are available under the MIT License.

> MIT License
>
> Copyright (c) 2021 Garrett Johnson
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

The same license terms apply to three-mesh-bvh, copyright (c) 2018 Garrett Johnson.

## Google Draco (glTF Mesh Compression Decoder)

`vendor/draco/` redistributes the Draco 3D geometry WASM/JS decoder (`draco_decoder.js`, `draco_decoder.wasm`, `draco_wasm_wrapper.js`) from [google/draco](https://github.com/google/draco) (bundled with Three.js) under the Apache License 2.0.

## 2026 Bremen 3D Vehicles, Mobility Props & Companion Models (`assets/models/bremen2026/`)

The following real textured 3D models were sourced from [BlenderKit](https://www.blenderkit.com/) Free Plan assets (CC0 Public Domain and BlenderKit Royalty-Free licenses), normalized to real-world metric dimensions, oriented `+Z` forward, and re-encoded with Draco + WebP via `scripts/optimize_bremen_3d_assets.py`:

| Local Asset | Original Title | Creator | License | Source URL |
| --- | --- | --- | --- | --- |
| `car_mercedes_eqs.glb` | Mercedes Benz EQS 2021 | Jayrenn Reeve | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/a908edf8-1e65-4a46-aef1-bacfab5686fc/ |
| `car_audi_etron_gt.glb` | Audi e-tron GT quattro Black | Ibrohim Toxirov | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/c3c28d91-3547-4b7b-9cc3-68d00d7a6993/ |
| `car_audi_q3.glb` | 2019 Audi RS Q3 Sportback | cgi Moon | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/0452bb5a-57b3-4eb2-bcf3-ecec4720565c/ |
| `car_bmw_m4.glb` | BMW M4 Competition | Seatla Morake | CC0 1.0 Public Domain | https://www.blenderkit.com/asset-gallery-detail/ade0d0cf-a3ec-4c9c-b242-a7b6abb27a9d/ |
| `car_tesla_x.glb` | Tesla Model X | cgi Moon | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/983e8f94-5a56-44a4-94d9-eed5e4cdcd6c/ |
| `ev_charger.glb` | EV Charging Station PL | Pierre-Louis Baril | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/da8bc49c-81de-413b-9bcb-34fba3ff9056/ |
| `bike_city.glb` | Blue Bicycle | Salman Ramezani | CC0 1.0 Public Domain | https://www.blenderkit.com/asset-gallery-detail/ef778d6c-78cc-49fd-9f34-2347c23fd915/ |
| `bike_ebike.glb` | Electric Bicycle | Adeel afzal | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/8eb2f794-dcb4-4b53-86ee-ec48b3341168/ |
| `bike_cargo.glb` | Robust heavy-duty cargo bike | Joachim Bornemann | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/98fc8a6b-5c18-4b3d-8135-41697f3df2d1/ |
| `escooter.glb` | Scooter | Russo 3D | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/79f39744-16e0-4957-9f7f-247f15089c67/ |
| `dog_shepherd.glb` | German Shepard | Paweł Wałasiewicz | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/d45d4039-660e-460d-b6e6-b3c2a4742a6c/ |
| `park_bench.glb` | Vintage Victorian Street Bench | Davide Tirindelli | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/5b75d159-90ae-4588-a085-1ecb35c3056a/ |
| `trash_bin.glb` | Urban Trash Bin | Bartłomiej Rzońca | BlenderKit Royalty-Free | https://www.blenderkit.com/asset-gallery-detail/72ffdfe0-8ea8-4c22-b6e2-bace8221ad0f/ |

Note: `bus_bsag.glb` (BSAG eCitaro G Line 25), `dhl_packstation.glb` (DHL Packstation 142), and `oval-horse.glb` (Draco+WebP optimized oval horse) are first-party/derivative assets generated via `scripts/build_bremen_hero_props.py`.

## MakeHuman / MPFB2 Character & NPC Assets (`assets/models/character/`, `assets/models/npcs/`)

The playable visitor (`visitor.glb`) and five Bremen NPCs (`npc_maren.glb`, `npc_hannes.glb`, `npc_lina.glb`, `npc_tarek.glb`, `npc_svenja.glb`) are built from [MakeHuman / MPFB2](http://www.makehumancommunity.org/) CC0 base human meshes and PBR clothing/skin/eye textures.

The playable visitor's optical-mocap `Idle`, `Walk`, and `Run` locomotion curves in `assets/models/character/visitor.glb` are retargeted via `scripts/upgrade_visitor_mocap_and_materials.py` from Three.js's official example asset [`Xbot.glb`](https://github.com/mrdoob/three.js/blob/dev/examples/models/gltf/Xbot.glb) (MIT License, Copyright © 2010–2026 three.js authors).

## Bremen Field-Recording Foley Audio (assets/audio/foley/)

The following open-licensed field recordings were sourced from [Wikimedia Commons](https://commons.wikimedia.org/) and normalized/encoded to Opus (`.ogg`, 48 kHz, 48 kbps VBR, highpass 35 Hz, EBU R128 −18 LUFS) via `scripts/fetch_bremen_foley.py`:

| Local Asset | Wikimedia Commons Source | Author | License |
| --- | --- | --- | --- |
| `meadow_wind.ogg` | [File:Het ruisen van de wind - SoundCloud - Beeld en Geluid.ogg](https://commons.wikimedia.org/wiki/File:Het_ruisen_van_de_wind_-_SoundCloud_-_Beeld_en_Geluid.ogg) | Beeld en Geluid | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) |
| `bremen_rain.ogg` | [File:Regen met druipwater - SoundCloud - Beeld en Geluid.ogg](https://commons.wikimedia.org/wiki/File:Regen_met_druipwater_-_SoundCloud_-_Beeld_en_Geluid.ogg) | Beeld en Geluid | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) |
| `horse_breathing.ogg` | [File:Horse sound effect.wav](https://commons.wikimedia.org/wiki/File:Horse_sound_effect.wav) | Zagzav12 | [CC0](http://creativecommons.org/publicdomain/zero/1.0/deed.en) |
| `bremen_birds.ogg` | [File:Common Blackbird song (Turdus merula).ogg](https://commons.wikimedia.org/wiki/File:Common_Blackbird_song_(Turdus_merula).ogg) | Diana Tudor | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) |
| `pond_water.ogg` | [File:Het kabbelen van water - SoundCloud - Beeld en Geluid.ogg](https://commons.wikimedia.org/wiki/File:Het_kabbelen_van_water_-_SoundCloud_-_Beeld_en_Geluid.ogg) | Beeld en Geluid | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) |
| `tower_projector.ogg` | [File:WWS Super8MovieProjector8211Projection.ogg](https://commons.wikimedia.org/wiki/File:WWS_Super8MovieProjector8211Projection.ogg) | Work With Sounds / La Fonderie | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) |
| `bremen_traffic.ogg` | [File:Ambient sound street traffic Berlin 2026-05-17.oga](https://commons.wikimedia.org/wiki/File:Ambient_sound_street_traffic_Berlin_2026-05-17.oga) | Panjamo | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) |
| `bus_airbrake.ogg` | [File:Train automatic inner door opening closing 02.ogg](https://commons.wikimedia.org/wiki/File:Train_automatic_inner_door_opening_closing_02.ogg) | ezwa | Public domain |

### First-Party / AI-Generated Audio (`assets/audio/voices/`)

Bilingual English and German NPC dialogues, BSAG Line 25 transit announcements, and ambient Bremen greetings in `assets/audio/voices/` are first-party AI-generated audio synthesized via Google Gemini TTS (`gemini-3.8-flash-tts`) using `scripts/generate_bremen_voices.py` and `scripts/generate_bremen_voices_de.py`.

## FluffyGrass

The shader-instanced racecourse grass is an original adaptation of the rendering ideas demonstrated by [thebenezer/FluffyGrass](https://github.com/thebenezer/FluffyGrass), commit `34745a1028067e90591bd388df60117edbefa23a`. No model or texture asset from that repository is distributed here; this project generates its own tuft mask and uses a shader integrated with Three.js r171 lighting and fog.

FluffyGrass is available under the following license:

> MIT License
>
> Copyright (c) 2023 Ebenezer
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
