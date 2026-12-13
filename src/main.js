import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  DEFAULT_EXHIBITION_MINUTE,
  TOWER_POSITION,
  buildCameraPresets,
} from './config/site.js';
import { WeatherController } from './data/weather.js';
import { createWorldRenderer } from './engine/renderer.js';
import { createAtmosphere } from './world/atmosphere.js';
import { createTerrainSystem } from './world/terrain.js';
import { createNatureSystem } from './world/nature.js';
import { createArchitectureSystem } from './world/architecture.js';
import { createProjectionSystem } from './world/projection.js';
import { createSplatSystem } from './world/splats.js';
import { createPhysicsWorld } from './physics/worldPhysics.js';
import { createSoundscape } from './audio/soundscape.js';

const dom = {
  canvas: document.querySelector('#scene'),
  loading: document.querySelector('#sceneLoading'),
  loadingText: document.querySelector('#loadingText'),
  motionState: document.querySelector('#motionState'),
  motionValue: document.querySelector('#motionValue'),
  motionMeter: document.querySelector('#motionMeter'),
  weatherState: document.querySelector('#weatherState'),
  weatherMetrics: document.querySelector('#weatherMetrics'),
  eveningTime: document.querySelector('#eveningTime'),
  eveningTimeLabel: document.querySelector('#eveningTimeLabel'),
  timeScrubberWrap: document.querySelector('#timeScrubberWrap'),
  modeExhibition: document.querySelector('#modeExhibition'),
  modeLive: document.querySelector('#modeLive'),
  viewButtons: Array.from(document.querySelectorAll('.view-switch button')),
  audioToggle: document.querySelector('#audioToggle'),
  studioToggle: document.querySelector('#studioToggle'),
  studioDrawer: document.querySelector('#studioDrawer'),
  weatherPreset: document.querySelector('#weatherPreset'),
  qualityTier: document.querySelector('#qualityTier'),
  gridToggle: document.querySelector('#gridToggle'),
  splatStatus: document.querySelector('#splatStatus'),
  splatFileInput: document.querySelector('#splatFileInput'),
  splatCopyManifest: document.querySelector('#splatCopyManifest'),
  splatClear: document.querySelector('#splatClear'),
  splatHideShell: document.querySelector('#splatHideShell'),
  splatFlipY: document.querySelector('#splatFlipY'),
  splatOffsetX: document.querySelector('#splatOffsetX'),
  splatOffsetY: document.querySelector('#splatOffsetY'),
  splatOffsetZ: document.querySelector('#splatOffsetZ'),
  splatYaw: document.querySelector('#splatYaw'),
  splatScale: document.querySelector('#splatScale'),
  splatOffsetXVal: document.querySelector('#splatOffsetXVal'),
  splatOffsetYVal: document.querySelector('#splatOffsetYVal'),
  splatOffsetZVal: document.querySelector('#splatOffsetZVal'),
  splatYawVal: document.querySelector('#splatYawVal'),
  splatScaleVal: document.querySelector('#splatScaleVal'),
  telBackend: document.querySelector('#telBackend'),
  telPhysics: document.querySelector('#telPhysics'),
  telTerrain: document.querySelector('#telTerrain'),
  telNature: document.querySelector('#telNature'),
  telSolar: document.querySelector('#telSolar'),
  telContrast: document.querySelector('#telContrast'),
  povHud: document.querySelector('#povHud'),
  povLockState: document.querySelector('#povLockState'),
  povSpeed: document.querySelector('#povSpeed'),
  doorPrompt: document.querySelector('#doorPrompt'),
  dropOverlay: document.querySelector('#dropOverlay'),
};

function ease(t) {
  return t * t * (3 - 2 * t);
}

async function bootstrap() {
  const params = new URLSearchParams(window.location.search);
  const initialTier = params.get('quality') || 'high';
  if (dom.qualityTier && ['balanced', 'high', 'ultra'].includes(initialTier)) {
    dom.qualityTier.value = initialTier;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c1419);

  const camera = new THREE.PerspectiveCamera(
    42,
    (dom.canvas.clientWidth || window.innerWidth) / (dom.canvas.clientHeight || window.innerHeight),
    0.1,
    3600
  );

  const controls = new OrbitControls(camera, dom.canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 6;
  controls.maxDistance = 950;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.target.copy(TOWER_POSITION).setY(6.3);

  // 1. Initialize WebGPU Renderer (with automatic WebGL2 fallback), CSM, GTAO & Bloom
  const engine = await createWorldRenderer(dom.canvas, scene, camera, initialTier);
  dom.telBackend.textContent = engine.backendLabel;

  // 2. Physical Sky + Volumetric Clouds + Dynamic IBL
  const atmosphere = createAtmosphere(scene, engine.renderer, {
    sunLight: engine.sunLight,
    moonFill: engine.moonFill,
    hemiLight: engine.hemiLight,
    bloomNode: engine.bloomNode,
  });

  // 3. Surveyed Bremen DGM1 Terrain + Weather Puddles + Real OSM Ponds
  dom.loadingText.textContent = 'Loading Bremen DGM1 1 m LiDAR & DOP10 imagery…';
  const terrain = await createTerrainSystem(scene, engine.renderer, () => {
    dom.loading.classList.add('done');
  });
  dom.telTerrain.textContent = terrain.dgmMeta
    ? `DGM1 1 m (${terrain.dgmMeta.towerBaseElevationDHHN2016} m)`
    : 'Procedural fallback';

  // 4. Georeferenced Biome Nature (479+ trees, GPU wind-swaying grass, rain, mist, birds)
  const grassScale = initialTier === 'ultra' ? 1.35 : initialTier === 'balanced' ? 0.55 : 1.0;
  const nature = createNatureSystem(scene, terrain, grassScale);
  dom.telNature.textContent = `${nature.treeCount} trees · ${nature.scrubCount} scrub · ${Math.round(nature.grassCount / 1000)}k 3D tufts`;

  // 5. Photo-Grounded Commentator Tower PBR Shell + 3-Floor Interiors + LoD2 Context
  const architecture = createArchitectureSystem(scene, engine.renderer, terrain);

  // 6. Three-Floor Muybridge Rear-Projection Installation + 15 White Sculpted Horses
  const projection = createProjectionSystem(scene, architecture.tower, terrain);

  // 7. 3D Gaussian Splatting (3DGS) Hybrid Layer (auto-loads assets/splats/manifest.json if enabled)
  const splats = createSplatSystem(architecture.tower, architecture);
  splats.loadManifest().catch(() => {});

  // 8. Rapier3D WASM Physics Engine (DGM1 heightfield + tower walls/stairs/doors/trees)
  dom.loadingText.textContent = 'Starting Rapier3D physics & live Bremen telemetry…';
  const physics = await createPhysicsWorld(terrain, nature, architecture.rearDoors);
  dom.telPhysics.textContent = physics.rapierReady ? 'Rapier3D WASM' : 'Kinematic fallback';

  // 9. Procedural Weather-Coupled Spatial WebAudio
  const soundscape = createSoundscape();

  // 10. Dual-Mode Weather & Bremen Solar Ephemeris (Exhibition 18–24 Sep + Live Bremen Now)
  const weatherCtrl = new WeatherController();
  let weatherState = weatherCtrl.getState();

  function applyWeather(state) {
    weatherState = state;
    atmosphere.updateFromWeather(state);
    terrain.updateFromWeather(state);
    nature.updateFromWeather(state);
    architecture.updateFromWeather(state);
    projection.updateFromWeather(state);

    dom.eveningTimeLabel.textContent = state.timeLabel;
    dom.weatherState.textContent = `${state.sourceLabel} — ${state.description}`;
    const precipLabel = state.mode === 'live' ? `${state.weather.precipitation.toFixed(1)} mm/h` : `${state.weather.precipitation.toFixed(1)} mm/6h`;
    dom.weatherMetrics.textContent = `${state.weather.temperature_2m.toFixed(0)}°C, ${precipLabel}, ${state.weather.wind_speed_10m.toFixed(0)} km/h ${state.cardinalWind}`;

    dom.telSolar.textContent = `${state.solar.altitude.toFixed(1)}° alt · ${state.solar.azimuth.toFixed(0)}° az`;
    dom.telContrast.textContent = `${Math.round(projection.visibility * 100)}%`;

    dom.modeExhibition.classList.toggle('active', state.mode === 'exhibition');
    dom.modeLive.classList.toggle('active', state.mode === 'live');
    dom.timeScrubberWrap.classList.toggle('disabled', state.mode === 'live');
  }

  weatherCtrl.onChange(applyWeather);
  await weatherCtrl.init();

  // URL parameter overrides (handy for deep links & screenshot verification)
  if (params.has('minute')) {
    const m = Number(params.get('minute'));
    if (Number.isFinite(m)) {
      dom.eveningTime.value = String(m);
      weatherCtrl.setExhibitionMinute(m);
    }
  } else if (params.get('mode') === 'live') {
    weatherCtrl.setMode('live');
  }
  if (params.has('weather') && dom.weatherPreset) {
    dom.weatherPreset.value = params.get('weather');
    weatherCtrl.setWeatherPreset(params.get('weather'));
  }

  // Camera view management
  const presets = buildCameraPresets(terrain.sampleTerrainHeight);
  let currentView = 'audience';
  let cameraTween = null;
  const movementKeys = new Set();
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  function requestPointerLock() {
    try {
      const req = dom.canvas.requestPointerLock?.();
      if (req?.catch) req.catch(() => {});
    } catch {
      // ignore
    }
  }

  function setView(name, immediate = false) {
    if (!presets[name]) return;
    const leavingPov = currentView === 'pov' && name !== 'pov';
    currentView = name;
    const preset = presets[name];

    if (name === 'pov') {
      cameraTween = null;
      controls.enabled = false;
      camera.fov = 62;
      camera.updateProjectionMatrix();
      camera.rotation.order = 'YXZ';
      physics.teleportEye(preset.position, preset.target);
      camera.position.copy(preset.position);
      camera.lookAt(preset.target);
      dom.povHud.classList.add('active');
      dom.canvas.focus({ preventScroll: true });
      dom.povLockState.textContent = 'Click scene to look';
    } else {
      if (leavingPov && document.pointerLockElement === dom.canvas) {
        document.exitPointerLock?.();
      }
      movementKeys.clear();
      controls.enabled = true;
      camera.fov = 42;
      camera.updateProjectionMatrix();
      dom.povHud.classList.remove('active');
      dom.doorPrompt.classList.remove('active');
      if (immediate) {
        camera.position.copy(preset.position);
        controls.target.copy(preset.target);
        controls.update();
      } else {
        cameraTween = {
          start: performance.now(),
          duration: 1050,
          fromP: camera.position.clone(),
          toP: preset.position.clone(),
          fromT: controls.target.clone(),
          toT: preset.target.clone(),
        };
      }
    }

    architecture.setViewMode(name);
    projection.setViewMode(name);
    dom.viewButtons.forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  }

  setView(params.get('view') || 'audience', true);

  // Fallback dismiss loading banner even if orthophoto loaded before listener registered
  setTimeout(() => dom.loading.classList.add('done'), 1400);

  // -------------------------------------------------------------------------
  // UI & Input Wiring
  // -------------------------------------------------------------------------
  dom.viewButtons.forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.view)));

  dom.modeExhibition.addEventListener('click', () => {
    weatherCtrl.setMode('exhibition');
  });
  dom.modeLive.addEventListener('click', () => {
    weatherCtrl.setMode('live');
  });
  dom.eveningTime.addEventListener('input', (e) => {
    weatherCtrl.setExhibitionMinute(Number(e.target.value));
  });

  dom.weatherPreset.addEventListener('change', (e) => {
    weatherCtrl.setWeatherPreset(e.target.value);
  });

  dom.qualityTier.addEventListener('change', (e) => {
    engine.setTier(e.target.value);
  });

  dom.gridToggle.addEventListener('change', (e) => {
    projection.setCalibrationGrid(e.target.checked);
  });

  dom.audioToggle.addEventListener('click', async () => {
    const next = await soundscape.setEnabled(!soundscape.enabled);
    dom.audioToggle.textContent = next ? 'Sound on' : 'Sound off';
    dom.audioToggle.classList.toggle('active', next);
    dom.audioToggle.setAttribute('aria-pressed', String(next));
  });

  dom.studioToggle.addEventListener('click', () => {
    const open = dom.studioDrawer.classList.toggle('open');
    dom.studioToggle.classList.toggle('active', open);
    dom.studioToggle.setAttribute('aria-expanded', String(open));
  });

  // 3DGS Studio controls & drag-and-drop
  splats.onChange((status) => {
    if (status.loaded && status.meta) {
      dom.splatStatus.textContent = `Mounted ${status.meta.name} (${status.meta.count.toLocaleString()} splats). Live 3-floor projections & Rapier colliders remain active.`;
    } else {
      dom.splatStatus.innerHTML =
        'Ready for real tower/grounds capture. Drop a <code>.spz</code>, <code>.ply</code>, <code>.ksplat</code>, or <code>.splat</code> file anywhere to composite with the live 3-floor projection.';
    }
    dom.splatHideShell.checked = status.transform.hideProceduralShell;
    dom.splatFlipY.checked = status.transform.flipY;
    dom.splatOffsetX.value = status.transform.offsetX;
    dom.splatOffsetY.value = status.transform.offsetY;
    dom.splatOffsetZ.value = status.transform.offsetZ;
    dom.splatYaw.value = status.transform.yawDeg;
    dom.splatScale.value = status.transform.scale;
    dom.splatOffsetXVal.textContent = Number(status.transform.offsetX).toFixed(2);
    dom.splatOffsetYVal.textContent = Number(status.transform.offsetY).toFixed(2);
    dom.splatOffsetZVal.textContent = Number(status.transform.offsetZ).toFixed(2);
    dom.splatYawVal.textContent = `${Number(status.transform.yawDeg).toFixed(1)}°`;
    dom.splatScaleVal.textContent = Number(status.transform.scale).toFixed(2);
  });

  async function handleSplatFile(file) {
    if (!file) return;
    dom.splatStatus.textContent = `Loading ${file.name}…`;
    try {
      await splats.loadFromFile(file);
    } catch (err) {
      dom.splatStatus.textContent = `Could not load ${file.name}: ${err.message}`;
    }
  }

  dom.splatFileInput.addEventListener('change', (e) => {
    handleSplatFile(e.target.files?.[0]);
    e.target.value = '';
  });
  dom.splatClear.addEventListener('click', () => splats.clearSplat());
  dom.splatCopyManifest.addEventListener('click', async () => {
    const json = splats.exportManifestJson();
    try {
      await navigator.clipboard.writeText(json);
      dom.splatCopyManifest.textContent = 'Copied!';
      setTimeout(() => (dom.splatCopyManifest.textContent = 'Copy manifest'), 1600);
    } catch {
      console.log(json);
    }
  });

  const bindTransformSlider = (input, key) => {
    input.addEventListener('input', () => splats.updateTransform({ [key]: Number(input.value) }));
  };
  bindTransformSlider(dom.splatOffsetX, 'offsetX');
  bindTransformSlider(dom.splatOffsetY, 'offsetY');
  bindTransformSlider(dom.splatOffsetZ, 'offsetZ');
  bindTransformSlider(dom.splatYaw, 'yawDeg');
  bindTransformSlider(dom.splatScale, 'scale');
  dom.splatHideShell.addEventListener('change', () =>
    splats.updateTransform({ hideProceduralShell: dom.splatHideShell.checked })
  );
  dom.splatFlipY.addEventListener('change', () =>
    splats.updateTransform({ flipY: dom.splatFlipY.checked })
  );

  // Full-viewport drag-and-drop for 3DGS files
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dom.dropOverlay.classList.add('active');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dom.dropOverlay.classList.remove('active');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dom.dropOverlay.classList.remove('active');
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      dom.studioDrawer.classList.add('open');
      dom.studioToggle.classList.add('active');
      handleSplatFile(file);
    }
  });

  // Pointer & keyboard interaction
  let pointerSample = null;
  dom.canvas.addEventListener('pointerdown', () => {
    if (currentView === 'pov') {
      if (document.pointerLockElement !== dom.canvas) requestPointerLock();
    } else {
      projection.injectMotion(0.75);
    }
  });
  dom.canvas.addEventListener('pointermove', (e) => {
    if (currentView === 'pov') return;
    const now = performance.now();
    if (pointerSample) {
      const dt = Math.max(8, now - pointerSample.time);
      const speed = Math.hypot(e.clientX - pointerSample.x, e.clientY - pointerSample.y) / dt;
      if (speed > 0.035) projection.injectMotion(Math.min(1, speed * 1.7));
    }
    pointerSample = { x: e.clientX, y: e.clientY, time: now };
  });
  dom.canvas.addEventListener('pointerleave', () => {
    pointerSample = null;
  });

  document.addEventListener('mousemove', (e) => {
    if (currentView !== 'pov' || document.pointerLockElement !== dom.canvas) return;
    const mx = THREE.MathUtils.clamp(e.movementX, -500, 500);
    const my = THREE.MathUtils.clamp(e.movementY, -500, 500);
    physics.state.yaw -= mx * 0.0019;
    physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - my * 0.0019, -Math.PI * 0.47, Math.PI * 0.47);
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === dom.canvas;
    dom.povLockState.textContent = locked ? 'Mouse captured' : 'Click scene to look';
  });

  const moveCodes = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'ShiftLeft', 'ShiftRight',
  ]);
  window.addEventListener('keydown', (e) => {
    if (currentView !== 'pov') return;
    if (e.code === 'KeyE' && !e.repeat) {
      const door = physics.nearestRearDoor();
      if (door) {
        door.open = !door.open;
        door.targetAngle = door.open ? -Math.PI * 0.56 : 0;
      }
      e.preventDefault();
      return;
    }
    if (e.code === 'Space' && !e.repeat) {
      physics.jump();
      e.preventDefault();
      return;
    }
    if (moveCodes.has(e.code)) {
      movementKeys.add(e.code);
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => movementKeys.delete(e.code));
  window.addEventListener('blur', () => movementKeys.clear());
  window.addEventListener('resize', () => engine.resize());

  // Expose lightweight debug & inspection handle for verification / OSC bridges
  window.__galoppWorld = {
    setView,
    setExhibitionMinute: (m) => {
      dom.eveningTime.value = String(m);
      weatherCtrl.setExhibitionMinute(m);
    },
    setMode: (mode) => weatherCtrl.setMode(mode),
    setWeatherPreset: (p) => {
      dom.weatherPreset.value = p;
      weatherCtrl.setWeatherPreset(p);
    },
    injectMotion: (amt) => projection.injectMotion(amt),
    getTelemetry: () => ({
      backend: engine.backendLabel,
      rapierReady: physics.rapierReady,
      dgmLoaded: Boolean(terrain.dgmGrid),
      treeCount: nature.treeCount,
      grassCount: nature.grassCount,
      view: currentView,
      weatherMode: weatherState.mode,
      solarAltitude: weatherState.solar.altitude,
      projectionVisibility: projection.visibility,
      cameraPosition: camera.position.toArray().map((n) => Math.round(n * 10) / 10),
      controlsTarget: controls.target.toArray().map((n) => Math.round(n * 10) / 10),
      splatStatus: splats.getStatus(),
    }),
  };

  // -------------------------------------------------------------------------
  // Main Real-Time Loop
  // -------------------------------------------------------------------------
  let lastFrame = performance.now();
  function animate(now) {
    const rawDelta = Math.min(0.25, (now - lastFrame) / 1000);
    const delta = Math.min(0.08, Math.max(0.001, rawDelta));
    lastFrame = now;
    const nowSec = now * 0.001;

    if (cameraTween) {
      const t = Math.min(1, (now - cameraTween.start) / cameraTween.duration);
      const e = ease(t);
      camera.position.lerpVectors(cameraTween.fromP, cameraTween.toP, e);
      controls.target.lerpVectors(cameraTween.fromT, cameraTween.toT, e);
      if (t >= 1) cameraTween = null;
    }

    let playerPos = null;
    let surfaceType = 'turf';
    if (currentView === 'pov') {
      const pov = physics.step(delta, movementKeys, camera, weatherState, reduceMotion, (surface, runMix) => {
        soundscape.triggerFootstep(surface, runMix);
      });
      playerPos = pov.worldPos;
      surfaceType = pov.surfaceType;
      if (pov.speed > 0.1) {
        projection.injectMotion(THREE.MathUtils.lerp(0.35, 1, Math.min(1, pov.speed / 12.5)));
      }
      dom.povSpeed.textContent = `${pov.movementState} — ${pov.speed.toFixed(1)} m/s (${(pov.speed * 3.6).toFixed(0)} km/h)`;

      const nearDoor = physics.nearestRearDoor();
      dom.doorPrompt.classList.toggle('active', Boolean(nearDoor));
      if (nearDoor) {
        dom.doorPrompt.textContent = nearDoor.open ? 'Press E to close rear door' : 'Press E to open rear door';
      }
    } else if (controls.enabled) {
      controls.update();
    }

    architecture.updateDoors(delta);
    atmosphere.update(delta, weatherState);
    nature.update(delta, nowSec, weatherState, camera.position, playerPos);
    soundscape.update(nowSec, weatherState, surfaceType);

    const motion = projection.update(delta, now);
    const pct = Math.round(motion.energy * 100);
    dom.motionMeter.style.setProperty('--motion', `${pct}%`);
    dom.motionValue.textContent = String(pct).padStart(3, '0');
    dom.motionState.textContent = motion.active
      ? 'Moving — clocks released'
      : motion.energy > 0.05
        ? 'Decay'
        : 'Still — frame held';
    dom.motionState.classList.toggle('active', motion.active);

    engine.render();
  }

  engine.renderer.setAnimationLoop(animate);
}

bootstrap().catch((err) => {
  console.error('Galopprennbahn WebGPU bootstrap failed:', err);
  if (dom.loadingText) {
    dom.loadingText.textContent = `Engine failed to start: ${err.message}`;
  }
});
