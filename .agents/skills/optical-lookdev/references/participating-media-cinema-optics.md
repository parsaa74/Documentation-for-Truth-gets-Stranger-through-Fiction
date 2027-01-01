# Tier III — Participating Media, Coupled Micro-Dynamics, Velocity Optics & Filmic Color Science

Elevates naive *"particles + volumetric light + motion blur + color grade"* into physically **coupled** kinetic atmosphere, cinema shutter discipline, and **scene-referred** 35mm photographic color science.

---

## 1. Coupled World-State Micro-Dynamics (Beyond Naive Particle Spheres)

Particles only read as real when coupled to persistent ground state, real surface materials, and zero-GC GPU instancing:

- **Persistent GPU spatial deformation fields**:
  - Maintain the world-anchored `64×64` RGBA `DataTexture` grass-wake field (`wakeTex`, `36 m` span in `src/world/nature.js`) recording bend direction `(R, G)` and crush amplitude `(B)` with smooth temporal recovery — stamped by visitor footsteps, the sleeping thoroughbred's contact nest, and rolling golf balls, with sunlit sheen along crushed wake trails.
  - Couple road surface wear (`evalWheelWear()` in `src/world/roadsAndPlaces.js`) directly to winter salted slush bands (`evalSlushBand`), snow clearing, and puddle basin pools so tires carve physical tracks through snow and rain.
- **Zero-GC pooled surface-matched ejecta**:
  - Never allocate particle meshes per frame. Use pre-allocated hidden-when-idle `InstancedMesh` pools (`castShadow = false`) whose albedo, scale, drag, and emission velocity match `terrainSystem.sampleSurfaceKind(wx, wz)` + weather state — dry asphalt dust, wet water rooster-tail spray, gravel grit, turf clippings, or snow plumes scaled by real tire slip angle (`src/world/bicycle.js`) or foot landing impulse (`src/world/character.js`).
- **Multi-stratum atmospheric particles**:
  - Velocity-stretched rain streaks aligned to wind + fall vector, WebGPU-safe 3D swirling snowflakes, tumbling seasonal autumn leaves, spring blossom petals, summer dusk fireflies, lowland marsh mist, cold winter horse breath vapor (`src/world/sleepingHorse.js`), and frustum-bounded floating archival dust motes (`createFrustumDustMotes` in `src/world/projection.js`).

---

## 2. Participating Media & Bounded Volumetric Light

Hard-edged additive light cones and mismatched fog destroy depth cues immediately.

- **Horizon-synchronized aerial perspective**: Match atmospheric fog/mist chromaticity and density strictly to live Preetham horizon radiance, overcast wetness, and time of day (`src/world/atmosphere.js`) so distant Vahr silhouettes dissolve seamlessly into the sky horizon rather than cutting out dark against bright fog or glowing pale against dusk.
- **Bounded optical volumetric cones (`makeVolumetricBeamMaterial` in `src/world/projection.js`, flashlight cone in `src/world/character.js`)**:
  - Shape every beam with four physical attenuations:
    1. **Axial throw decay**: Near-lens soft ramp (`smoothstep(0, 0.06, v)`) × inverse-power falloff (`pow(1 - v * 0.76, 1.35)`) × target-plane taper (`smoothstep(1, 0.94, v)`).
    2. **Fresnel grazing-edge dissolution**: Multiply opacity by `pow(abs(dot(n, viewDir)), 1.55)` so the cone boundary softens organically from every viewing angle instead of showing hard polygon edges.
    3. **Participating-media gating**: Scale beam visibility by `(1 - daylight)` and ambient haze/rain/fog density — beams stay subtle or off in noon sun and bloom naturally in misty dusk/night or dim tower interiors.
    4. **Source modulation**: Couple projector frustums to 16mm shutter flicker + warm-center/cool-edge condenser lamp tint (`makeProjectionFilmMaterial`) and suspended dust motes that only illuminate inside the exact throw frustum.

### Frontier Upgrades — Participating Media
1. **Depth-softened volumetric intersections**: Where a flashlight, headlight, or projector cone enters concrete stairs, turf, or bushes, pass `sceneDepth` into the beam shader and fade alpha by `smoothstep(0.0, softThicknessM, sceneViewZ - fragViewZ)` to eliminate razor-hard intersection lines.
2. **Height-stratified Mie in-scattering fog**: In `Vahr Marsh Mist` and golden-hour dawn/dusk, compute analytical exponential altitude fog `exp(-max(positionWorld.y - basinDatumY, 0) * heightFalloff)` tinted by Henyey-Greenstein sun forward-scatter `pow(max(dot(viewDir, sunDir), 0), 6.0)` so mist hugs DGM1 lowland basins and Ostsee shorelines while upper sky stays clear.

---

## 3. Perceptual Velocity Architecture & 180° Shutter Discipline

Blanket full-screen motion blur destroys architectural legibility at walking speed, adds temporal smear artifacts, and violates `prefers-reduced-motion`. Encode speed through layered perceptual optics first:

1. **Spatial & optical camera velocity cues (`src/engine/cameraRig.js`)**:
   - Critically-damped Steadicam dolly lag (`dollyAnchor` leash) and weight impulses on step-off, sprint, landing, and drift transitions.
   - Subtle velocity-coupled FOV expansion during fast e-bike boost/sprint and high-speed lateral parallax framing (keeping quiet strolls dead-level at `39.5°` 35mm prime).
2. **Diegetic kinetic cues**:
   - Surface-matched drift/wheel spray plumes, velocity-tilted rain streaks, traveling grass wind-wave crests (`gustCrest`), wheel-spoke angular rotation, and Doppler audio pass-bys (`src/audio/soundscape.js`).
3. **Frontier Upgrade — Velocity-Gated 180° Shutter Streak**:
   - If adding screen-space motion blur for high-speed e-bike powerslides (`> 24 km/h`), Bus 25 pass-bys, or golf swings, gate it strictly by `smoothstep(6.5, 13.0, speedMps) * (reduceMotion ? 0 : 1)` using previous-frame view-projection reprojection (`prevViewProj * worldPos`) clamped to `<= 6–8 px` radial/directional samples — `0.0` cost and razor sharpness whenever strolling or paused.

---

## 4. Scene-Referred Filmic Color Science & Physical 35mm Lens Pipeline

All shading stays strictly **scene-referred linear HDR** until the final display transform in `src/engine/renderer.js`:

1. **HDR-clamped dusk-only emulsion halation (`createClampedBloom`)**:
   - Clamp incoming HDR radiance to `min(rgb, vec3(3.0))` before bloom so solar glints never white-wash the viewport.
   - Keep daytime `bloomNode.strength.value = 0.0`; enable only at dusk/night/interior projector peaks (`threshold: 2.4`, `radius: 0.28`) with warm multi-radius 35mm film halation tints (`(1.0, 1.0, 0.99)` inner core → `(1.12, 0.74, 0.58)` red-orange emulsion halo).
2. **ACES Filmic tone mapping (`THREE.ACESFilmicToneMapping`)**:
   - Maintain disciplined exposure (`~1.04`) coordinated with sky radiance and albedo caps (`<= 0.895`) so skies retain gradient saturation while deep shadows hold readable timber/masonry detail.
3. **35mm Documentary Film Grade (`applyFilmGrade` in `src/engine/renderer.js`)**:
   - **Middle-grey S-curve**: Pivot contrast gently around `18%` middle grey (`pow(luma / 0.18, 1.07) * 0.18`, clamped gain `0.86–1.14`) — preserves crisp highlight roll-off and true grounded crevice blacks (never add a flat additive grey black-lift veil!).
   - **Earthy documentary vibrance**: Restrained saturation lift (`mix(vec3(colLuma), col, 1.18)`) avoiding neon turf or clipped sky blues.
   - **Purely multiplicative split-toning**: Cool North-German shadow harmony (`vec3(0.94, 0.985, 1.045)` weighted by `1 - smoothstep(0.015, 0.28, luma)`) × warm sunlit highlight harmony (`vec3(1.038, 1.010, 0.958)` weighted by `smoothstep(0.18, 0.95, luma)`). Multiplicative tinting keeps black points anchored at true zero.
   - **Optical 35mm lens vignette**: Soft elliptical edge attenuation (`1.0 → 0.84` over `0.44–0.96` centered screen radius) framing the subject subtly without tunnel-vision darkening.
   - **Triangular-PDF native-pixel silver-halide grain**: Combine two independent Dave Hoskins sine-free hashes (`n1 - n2`) at native `screenCoordinate` with irrational frame offsets (`1.73`, `2.31`), luminance-weighted stronger in midtones/shadows (`grainWeight`) and quiet in skies (`amplitude: 0.0055`) — zero diagonal sin-hash banding.
