import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
  TOWER_STORY_FLOORS,
  buildCameraPresets,
  towerLocalToWorld,
} from './config/site.js';
import { WeatherController } from './data/weather.js';
import { createWorldRenderer, detectDefaultQualityTier } from './engine/renderer.js';
import { setWorldPbrWeather, setWorldPbrRayTracing } from './engine/pbrTextures.js';
import { createCameraRig } from './engine/cameraRig.js';
import { createAtmosphere } from './world/atmosphere.js';
import { createTerrainSystem } from './world/terrain.js';
import { createNatureSystem } from './world/nature.js';
import { createRoadsAndPlacesSystem } from './world/roadsAndPlaces.js';
import { createRealSiteElementsSystem } from './world/realSiteElements.js';
import { createArchitectureSystem } from './world/architecture.js';
import { createProjectionSystem } from './world/projection.js';
import { createCharacterSystem } from './world/character.js';
import { createSleepingHorseSystem } from './world/sleepingHorse.js';
import { createBremen2026System } from './world/bremen2026.js';
import { createNpcSystem } from './world/npcs.js';
import { createProRoadCyclistSystem } from './world/proRoadCyclists.js';
import { createScheduleResult, evaluateNpcSchedule } from './world/npcSchedule.js';
import { createBicycleSystem } from './world/bicycle.js';
import { createEcosystemBrain } from './world/ecosystemBrain.js';
import { createGameplaySystem } from './game/gameplay.js';
import { getLang, setLang, onLangChange, t } from './game/i18n.js';
import { createPhysicsWorld } from './physics/worldPhysics.js';
import { createSoundscape } from './audio/soundscape.js';
import { createMinimap } from './ui/minimap.js';
import { createTouchControls } from './ui/touchControls.js';
import { queryDomRefs, escapeHtml } from './ui/domRefs.js';
import {
  getLocalizedSeasonName,
  getLocalizedWeatherName,
  renderGolfHudView,
  renderDialogueView,
  renderJournalView,
  syncProjectorPanelView,
  syncSeasonAndWeatherView,
} from './ui/hudRenderers.js';
import { createLanguageBinder } from './ui/i18nBindings.js';
import { createFrameStats } from './engine/frameStats.js';
import { createDebugApi } from './game/debugApi.js';

const dom = queryDomRefs();

async function bootstrap() {
  const bootStartMs = performance.now();
  const params = new URLSearchParams(window.location.search);
  const initialTier = detectDefaultQualityTier();
  if (dom.qualityTier && ['balanced', 'high', 'ultra'].includes(initialTier)) {
    dom.qualityTier.value = initialTier;
  }

  const requestedView = params.get('view');
  const isDirectLaunch = Boolean(
    requestedView && ['pov', 'golf', 'projector', 'aerial', 'audience'].includes(requestedView)
  );
  const isTitleInitial = !isDirectLaunch;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090f0c);

  const camera = new THREE.PerspectiveCamera(
    46,
    (dom.canvas.clientWidth || window.innerWidth) / (dom.canvas.clientHeight || window.innerHeight),
    0.1,
    3600
  );

  const controls = new OrbitControls(camera, dom.canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.rotateSpeed = 0.85;
  controls.panSpeed = 0.85;
  controls.zoomSpeed = 0.9;
  controls.minDistance = 6;
  controls.maxDistance = 950;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.enabled = false;

  // 1. WebGPU Renderer (with automatic WebGL2 fallback), CSM, GTAO & Bloom
  const engine = await createWorldRenderer(dom.canvas, scene, camera, initialTier);

  // 2. Physical Sky + Volumetric Clouds + Dynamic IBL
  const atmosphere = createAtmosphere(scene, engine.renderer, {
    sunLight: engine.sunLight,
    moonFill: engine.moonFill,
    hemiLight: engine.hemiLight,
    bloomNode: engine.bloomNode,
    updateRayTracingContext: engine.updateRayTracingContext,
    isRayTracingActive: () => engine.rayTracingMode !== 'off',
  });

  // 3. Surveyed Bremen DGM1 Terrain + Weather Puddles + Real OSM Ponds
  if (dom.loadingText) dom.loadingText.textContent = 'Loading Bremen DGM1 terrain & orthophoto';
  const terrain = await createTerrainSystem(scene, engine.renderer, null);

  // 3B. Firm, Dynamic & Cinematic Camera Rig (Steadicam springs, curved crane transitions, context lenses)
  const cameraRig = createCameraRig(camera, terrain);

  // 4. Rebuilt Photo-Grounded Roads, Bremen Red-Brick Cycleways, Bus 25, Führring, Stables & Places
  const roadsAndPlaces = createRoadsAndPlacesSystem(scene, terrain, { deferAssets: isTitleInitial });
  terrain.registerSurfaceHeightSampler(roadsAndPlaces.sampleSurfaceHeight);

  // 4b. Real 2025/2026 Galopprennbahn Site Elements (Zielpfosten, Flatterweg, GaloppGarten, Draußenschule,
  //     BogenErfahrung, Biergarten & Playground, Kassenhäuschen, Golf-Point Driving Range, Riding Arenas)
  const realSiteElements = createRealSiteElementsSystem(scene, terrain);
  const isOnHardOrSiteSurface = (wx, wz) =>
    roadsAndPlaces.isOnHardInfrastructure(wx, wz) || realSiteElements.isExcludedForGrass(wx, wz);

  // 5. Georeferenced Biome Nature (372 trees, 232 scrub, ultra-fast RVT-matched 3D grass, wind, birds)
  const grassScale = initialTier === 'ultra' ? 1.25 : initialTier === 'balanced' ? 0.65 : 1.0;
  const nature = createNatureSystem(scene, terrain, grassScale, isOnHardOrSiteSurface);

  // 6. Photo-Grounded Commentator Tower + 1907 Alte Tribüne + ATLANTIC Hotel + LoD2 Context
  const architecture = createArchitectureSystem(scene, engine.renderer, terrain);

  // 7. Three-Floor Muybridge Rear-Projection Installation + 15 White Sculpted Horses
  const projection = createProjectionSystem(scene, architecture.tower, terrain);

  // 8. Realistic Rigged & Animated Blender Playable Character (`visitor.glb`) + Volumetric Night Flashlight
  const character = createCharacterSystem(scene, terrain, engine.renderer, {
    deferModel: isTitleInitial,
    cameraRig,
  });

  // 8B. Calm Sleeping Black Thoroughbred (`sleeping-horse.glb`, Running Thunder opening tableau!)
  const sleepingHorse = createSleepingHorseSystem(scene, terrain, engine.renderer);

  // 8C. Modern 2026 Bremen Vehicles, Live Ludwig-Roselius-Allee Traffic, BSAG eCitaro Bus 25 & Streetscape
  const bremen2026 = createBremen2026System(scene, terrain, terrain.natureData, { deferAssets: isTitleInitial });
  const busSystem = bremen2026.busSystem;

  // 8D. Living 2026 Bremen NPCs (5 named interactive locals, joggers, dog walker, law-abiding red-brick cycleway cyclists)
  const npcs = createNpcSystem(scene, terrain, terrain.natureData, {
    deferAssets: isTitleInitial,
    lraCycleways: roadsAndPlaces.getLraCycleways(),
  });

  // 8D-2. Galopprennbahn Flatterweg Pro Road Cyclists (club Rennradfahrer in full pro team cycling kits!)
  const _proSched = createScheduleResult();
  const proCyclists = createProRoadCyclistSystem(scene, terrain, terrain.natureData, {
    deferAssets: isTitleInitial,
    qualityTier: initialTier,
    isPresentFn: (c, ctx) => evaluateNpcSchedule(c.id, null, ctx?.weatherState || weatherState, _proSched).present,
  });

  // 8E. Rideable Bremen E-Bicycles (3 stations + kickstand + dusk StVZO lighting)
  const bicycle = createBicycleSystem(scene, terrain, { deferAssets: isTitleInitial });

  // 8F. Shared Living Ecosystem Brain (traffic signals, vehicle IDM perception, cyclist/pedestrian/wildlife stimuli)
  const ecosystem = createEcosystemBrain();

  // 9. Rapier3D WASM Physics Engine (deferred on title screen for instant reveal)
  if (!isTitleInitial && dom.loadingText) {
    dom.loadingText.textContent = 'Starting Rapier3D physics & Bremen telemetry';
  }
  const allStaticColliders = [
    ...terrain.getColliders(),
    ...architecture.getColliders(),
    ...roadsAndPlaces.getColliders(),
    ...realSiteElements.getColliders(),
    ...sleepingHorse.getColliders(),
    ...projection.getColliders(),
    ...bremen2026.getColliders(),
  ];
  const physics = await createPhysicsWorld(terrain, nature, architecture.rearDoors, {
    deferRapier: isTitleInitial,
    extraColliders: allStaticColliders,
  });
  // Register exact Rapier trimesh wall colliders as Bremen LoD2 & OSM building meshes stream in
  architecture.onStaticMeshReady((meshObj, opts) => {
    physics.addStaticTrimeshFromObject(meshObj, opts);
  });
  // Live dynamic collision against moving vehicles, BSAG Line 25 electric bus, NPCs, joggers, cyclists & dog
  const combinedDynamicObstacles = [];
  physics.setDynamicObstaclesProvider(() => {
    combinedDynamicObstacles.length = 0;
    const veh = bremen2026.getDynamicObstacles();
    for (let i = 0; i < veh.length; i++) combinedDynamicObstacles.push(veh[i]);
    const people = npcs.getDynamicObstacles();
    for (let i = 0; i < people.length; i++) combinedDynamicObstacles.push(people[i]);
    const proObs = proCyclists.getDynamicObstacles();
    for (let i = 0; i < proObs.length; i++) combinedDynamicObstacles.push(proObs[i]);
    return combinedDynamicObstacles;
  });

  // 10. Procedural Weather-Coupled Spatial WebAudio (HRTF beds, footsteps, thunder, bike, tower projectors)
  const soundscape = createSoundscape();
  atmosphere.onLightning(({ intensity, distM, delaySec }) => {
    soundscape.triggerThunder(intensity, distM, delaySec);
    ecosystem.emitStimulus('thunder', TOWER_POSITION.x, TOWER_POSITION.z, 480.0, Math.max(0.75, intensity), 3.6);
  });

  // 11. Live Lower-Right Georeferenced Minimap
  const minimap = createMinimap(dom.minimapCanvas, dom.minimapLocation, terrain.natureData);
  dom.minimapBtn?.addEventListener('click', () => minimap.toggleZoom());

  // Centralized Render Quality Tier & WebGPU Ray Tracing Controller
  let weatherState = null;

  function syncRayTracingSystems(mode) {
    const rtLevel = mode === 'high' ? 1.0 : mode === 'low' ? 0.55 : 0.0;
    setWorldPbrRayTracing(rtLevel);
    terrain.setRayTracingLevel?.(rtLevel);
    roadsAndPlaces.setRayTracingLevel?.(rtLevel);
    if (dom.rayTracingMode) {
      dom.rayTracingMode.value = mode;
      dom.rayTracingMode.disabled = !engine.isWebGPU;
    }
  }

  function applyRayTracingMode(mode) {
    const activeMode = engine.setRayTracingMode(mode);
    syncRayTracingSystems(activeMode);
    if (weatherState) atmosphere.updateFromWeather(weatherState);
    return activeMode;
  }

  function applyQualityTier(tier, opts = {}) {
    const resolved = ['balanced', 'high', 'ultra'].includes(tier) ? tier : 'high';
    engine.setTier(resolved, opts);
    const activeTier = engine.tier;
    if (dom.qualityTier && dom.qualityTier.value !== activeTier) {
      dom.qualityTier.value = activeTier;
    }
    syncRayTracingSystems(engine.rayTracingMode);
    if (weatherState) atmosphere.updateFromWeather(weatherState);
    nature.setQualityTier(activeTier);
    npcs.setQualityTier(activeTier);
    proCyclists.setQualityTier(activeTier);
    bremen2026.setQualityTier(activeTier);
    character.setQualityTier(activeTier);
    return activeTier;
  }
  applyQualityTier(initialTier, { preserveRayTracing: true });

  // -------------------------------------------------------------------------
  // Deferred Hydration & Lazy Modules (Golf & 3DGS Splats)
  // -------------------------------------------------------------------------
  let hydrationPromise = null;
  function triggerDeferredHydration() {
    if (hydrationPromise) return hydrationPromise;
    hydrationPromise = Promise.allSettled([
      physics.initRapier(),
      character.loadModel(),
      bremen2026.hydrateAssets(),
      npcs.hydrateAssets(),
      proCyclists.hydrateAssets(),
      roadsAndPlaces.hydrateAssets(),
      bicycle.hydrateAssets(),
    ]);
    return hydrationPromise;
  }

  let golf = null;
  let golfFormatScoreToPar = (diff) => (diff === 0 ? 'E' : diff > 0 ? `+${diff}` : String(diff));
  let golfHoles = null;
  let golfHoleDistanceMeters = null;
  let golfLoadPromise = null;

  function renderGolfHud(snap) {
    renderGolfHudView(dom, snap, {
      formatScoreToPar: golfFormatScoreToPar,
      holes: golfHoles,
      holeDistanceMeters: golfHoleDistanceMeters,
    });
  }

  async function ensureGolfLoaded() {
    if (golf) return golf;
    if (golfLoadPromise) return golfLoadPromise;
    golfLoadPromise = Promise.all([import('./golf/golfGame.js'), import('./golf/courseData.js')])
      .then(([gameMod, dataMod]) => {
        golfFormatScoreToPar = gameMod.formatScoreToPar;
        golfHoles = dataMod.GOLF_HOLES;
        golfHoleDistanceMeters = dataMod.holeDistanceMeters;
        golf = gameMod.createGolfGame(scene, terrain, nature, soundscape, {
          hasPermanentDrivingRange: true,
        });
        golf.onChange(renderGolfHud);
        return golf;
      })
      .catch((err) => {
        console.warn('Could not load golf module:', err);
        golfLoadPromise = null;
        return null;
      });
    return golfLoadPromise;
  }

  let splats = null;
  let splatsLoadPromise = null;

  async function ensureSplatsLoaded() {
    if (splats) return splats;
    if (splatsLoadPromise) return splatsLoadPromise;
    splatsLoadPromise = import('./world/splats.js')
      .then(({ createSplatSystem }) => {
        splats = createSplatSystem(architecture.tower, architecture);
        splats.onChange((status) => {
          if (!dom.splatStatus) return;
          dom.splatStatus.textContent = status.loaded
            ? `3DGS active: ${status.meta?.name || status.meta?.label || 'custom capture'}`
            : '';
        });
        return splats;
      })
      .catch((err) => {
        console.warn('Could not load 3DGS splat module:', err);
        splatsLoadPromise = null;
        return null;
      });
    return splatsLoadPromise;
  }

  async function checkSplatManifestLazy() {
    try {
      const res = await fetch('./assets/splats/manifest.json');
      if (!res.ok) return;
      const manifest = await res.json();
      if (manifest?.enabled && manifest?.url) {
        const s = await ensureSplatsLoaded();
        if (s) await s.loadManifest();
      }
    } catch {
      // Manifest absent or disabled; keep 3DGS loaders unloaded
    }
  }

  // -------------------------------------------------------------------------
  // Exploration Gameplay, Quest Journal, Projector Desk, Placards & Bicycle
  // -------------------------------------------------------------------------
  let toastTimer = null;
  let journalOpen = false;
  let projectorDeskOpen = false;
  let activePlacard = null;
  let bellCount = 0;
  let lastPromptKey = '';

  const AUDIO_MUTE_STORAGE_KEY = 'galopprennbahn_audio_muted';
  function isAudioManuallyMuted() {
    try {
      return window.localStorage?.getItem(AUDIO_MUTE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }
  function setAudioManuallyMuted(muted) {
    try {
      window.localStorage?.setItem(AUDIO_MUTE_STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // Ignore storage restriction
    }
  }
  function syncAudioToggleUi(on) {
    if (!dom.audioToggle) return;
    const active = Boolean(on);
    dom.audioToggle.classList.toggle('active', active);
    dom.audioToggle.textContent = active ? t('common.on') : t('common.off');
    dom.audioToggle.setAttribute('aria-pressed', String(active));
  }

  function showToast(msg, kind = 'info') {
    if (!dom.fieldToast) return;
    dom.fieldToast.textContent = msg;
    dom.fieldToast.dataset.kind = kind || 'info';
    dom.fieldToast.classList.add('active');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.fieldToast?.classList.remove('active'), 3600);
  }

  function renderDialogue(dlg) {
    renderDialogueView(dom, dlg);
  }

  function renderJournal(snap) {
    renderJournalView(dom, snap || gameplay?.getJournalSnapshot?.());
  }

  function syncProjectorPanelUi(cs) {
    syncProjectorPanelView(dom, architecture, cs);
  }

  function setCalibrationGridState(enabled) {
    const on = Boolean(enabled);
    if (dom.gridToggle) dom.gridToggle.checked = on;
    if (dom.projGridToggle) dom.projGridToggle.checked = on;
    projection.setCalibrationGrid(on);
  }

  function setProjectorPanelOpen(open) {
    projectorDeskOpen = Boolean(open);
    if (dom.projectorPanel) {
      dom.projectorPanel.hidden = !projectorDeskOpen;
      dom.projectorPanel.classList.toggle('open', projectorDeskOpen);
      dom.projectorPanel.setAttribute('aria-hidden', String(!projectorDeskOpen));
    }
    if (dom.projectorDeckBtn) {
      dom.projectorDeckBtn.classList.toggle('open', projectorDeskOpen);
      dom.projectorDeckBtn.setAttribute('aria-expanded', String(projectorDeskOpen));
    }
    if (projectorDeskOpen) {
      syncProjectorPanelUi(projection.getConsoleState());
      gameplay.recordProjectorUsed();
      movementKeys.clear();
      if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
    }
  }

  function closePlacard() {
    if (!activePlacard && (!dom.placardModal || dom.placardModal.hidden)) return;
    activePlacard = null;
    if (dom.placardModal) {
      dom.placardModal.hidden = true;
      dom.placardModal.classList.remove('open');
      dom.placardModal.setAttribute('aria-hidden', 'true');
    }
  }

  function openPlacard(placardOrId) {
    const placard =
      typeof placardOrId === 'string'
        ? gameplay.getPlacardById(placardOrId)
        : placardOrId?.id && !placardOrId.body
          ? gameplay.getPlacardById(placardOrId.id) || placardOrId
          : placardOrId;
    if (!placard) {
      closePlacard();
      return null;
    }
    activePlacard = placard;
    if (dom.placardFloor) dom.placardFloor.textContent = placard.floorLabel || 'Commentator Tower Archive';
    if (dom.placardTitle) dom.placardTitle.textContent = placard.title || 'Archival Placard';
    if (dom.placardSubtitle) dom.placardSubtitle.textContent = placard.subtitle || '';
    if (dom.placardBody) {
      const paragraphs = Array.isArray(placard.body)
        ? placard.body
        : placard.body
          ? [String(placard.body)]
          : [];
      dom.placardBody.innerHTML = paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
    }
    if (dom.placardModal) {
      dom.placardModal.hidden = false;
      dom.placardModal.classList.add('open');
      dom.placardModal.setAttribute('aria-hidden', 'false');
    }
    movementKeys.clear();
    if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
    if (placard.id) gameplay.recordPlacardRead(placard.id);
    return placard;
  }

  function syncBikeHudVisibility(visible) {
    if (!dom.bikeHud) return;
    dom.bikeHud.hidden = !visible;
    dom.bikeHud.classList.toggle('active', Boolean(visible));
    dom.bikeHud.setAttribute('aria-hidden', String(!visible));
  }

  let preBusCameraMode = 'third';
  let lastBusYaw = 0;
  let lastBusHudSig = '';

  function wrapAngleDiff(a, b) {
    let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function syncBusHudVisibility(visible) {
    if (!dom.busHud) return;
    const show = Boolean(visible);
    dom.busHud.hidden = !show;
    dom.busHud.classList.toggle('active', show);
    dom.busHud.setAttribute('aria-hidden', String(!show));
    if (!show) lastBusHudSig = '';
  }

  function syncBusHud(pose) {
    if (!dom.busHud || !pose?.riding) {
      syncBusHudVisibility(false);
      return;
    }
    const lang = getLang();
    const seatShort = lang === 'de' ? pose.seat.shortDe : pose.seat.shortEn;
    const stopKicker = pose.stopped && pose.currentStopName ? t('bus.atStop') : t('bus.nextStop');
    const stopVal = pose.stopped && pose.currentStopName
      ? pose.currentStopName
      : `${pose.nextStopName} · ${pose.nextStopDistM} m`;
    const ticketTxt =
      pose.ticketStatus === 'bob'
        ? t('bus.ticketBob')
        : pose.ticketStatus === 'einzelticket'
          ? t('bus.ticketEinzel')
          : t('bus.ticketUnvalidated');
    const speedInt = Math.round(pose.speedKmh);
    const sig = `${lang}|${pose.destination}|${pose.haltewunsch}|${pose.midBlockStopRequested}|${pose.doorsOpen}|${pose.vordereinstieg}|${pose.betweenStopsAllowed}|${pose.ticketStatus}|${seatShort}|${stopKicker}|${stopVal}|${speedInt}`;
    if (sig === lastBusHudSig) return;
    lastBusHudSig = sig;

    if (dom.busDestVal) dom.busDestVal.textContent = pose.destination;
    if (dom.busViaVal) dom.busViaVal.textContent = `${pose.via} · ${pose.clockLabel}`;
    if (dom.busSpeedVal) dom.busSpeedVal.textContent = String(speedInt);
    if (dom.busNextStopLabel) dom.busNextStopLabel.textContent = stopKicker;
    if (dom.busNextStopVal) dom.busNextStopVal.textContent = stopVal;

    if (dom.busStopReqBadge) {
      const showReq = Boolean(pose.haltewunsch || pose.midBlockStopRequested);
      dom.busStopReqBadge.hidden = !showReq;
      dom.busStopReqBadge.textContent = t('bus.stopRequested');
    }
    if (dom.busTicketBadge) {
      dom.busTicketBadge.textContent = ticketTxt;
      dom.busTicketBadge.classList.toggle('is-valid', pose.ticketStatus !== 'none');
    }
    if (dom.busEveningBadge) {
      const showEv = Boolean(pose.vordereinstieg || pose.betweenStopsAllowed);
      dom.busEveningBadge.hidden = !showEv;
      dom.busEveningBadge.textContent = pose.vordereinstieg ? t('bus.eveningRule') : t('bus.betweenStopsRule');
    }
    if (dom.btnBusStop) {
      dom.btnBusStop.classList.toggle('is-requested', Boolean(pose.haltewunsch || pose.midBlockStopRequested));
    }
    if (dom.btnBusStopLabel) {
      dom.btnBusStopLabel.textContent =
        pose.haltewunsch && pose.betweenStopsAllowed && !pose.midBlockStopRequested && !pose.stopped
          ? t('bus.btnStopMidBlock')
          : t('bus.btnStop');
    }
    if (dom.btnBusTicketLabel) dom.btnBusTicketLabel.textContent = t('bus.btnTicket');
    if (dom.btnBusSeatLabel) dom.btnBusSeatLabel.textContent = t('bus.btnSeat', { seat: seatShort });
    if (dom.btnBusExit) {
      dom.btnBusExit.classList.toggle('is-ready', Boolean(pose.doorsOpen));
    }
    if (dom.btnBusExitLabel) {
      dom.btnBusExitLabel.textContent = pose.doorsOpen ? t('bus.btnAlightReady') : t('bus.btnAlight');
    }
  }

  function boardBus(busIndexOrTarget = null) {
    if (!busSystem) return false;
    if (busSystem.isRiding()) return true;
    triggerDeferredHydration();
    if (bicycle.isRiding()) dismountBike(true);
    gameplay.closeDialogue();
    setJournalOpen(false);
    setProjectorPanelOpen(false);
    closePlacard();

    preBusCameraMode = character.getCameraMode();
    const res = busSystem.boardBus(busIndexOrTarget, {
      playerPos: physics.state.worldPos,
      firstPerson: true,
    });
    if (!res?.ok) return false;

    const pose = res.pose;
    character.setCameraMode('first');
    if (dom.optCameraMode) dom.optCameraMode.value = 'first';
    physics.setLocomotionMode('bus');
    lastBusYaw = pose.busYaw;
    const initYaw = pose.busYaw + Math.PI + (pose.lookYawOffset || 0);
    physics.state.yaw = initYaw;
    physics.state.viewYaw = initYaw;
    physics.state.pitch = -0.04;
    physics.state.viewPitch = -0.04;
    character.setRidingBus(true, pose);
    character.resetCameraSmooth(62);
    syncBusHudVisibility(true);
    syncBusHud(pose);
    soundscape.playBusTransitChime();
    showToast(
      res.vordereinstieg
        ? t('toast.busBoardedFront', { dest: res.destination })
        : t('toast.busBoarded', { dest: res.destination }),
      'info'
    );
    return true;
  }

  function alightBus(force = false, silent = false) {
    if (!busSystem || !busSystem.isRiding()) return false;
    const res = busSystem.alightBus(force);
    if (!res.ok) {
      if (res.reason === 'moving' && res.haltewunschTriggered) {
        soundscape.playBusHaltewunsch();
        syncBusHud(busSystem.getPassengerPose());
        if (!silent) {
          showToast(
            res.midBlock
              ? t('toast.busMidBlockRequested')
              : t('toast.busMovingExit', { stop: res.nextStopName }),
            'info'
          );
        }
      }
      return false;
    }

    physics.setLocomotionMode('foot');
    character.setRidingBus(false, null);
    const restoreMode = preBusCameraMode === 'first' ? 'first' : 'third';
    character.setCameraMode(restoreMode);
    if (dom.optCameraMode) dom.optCameraMode.value = restoreMode;

    const gy = terrain.sampleVisualGroundHeight(res.x, res.z);
    const eye = new THREE.Vector3(res.x, gy + 1.72, res.z);
    const outX = Math.sin(res.outwardYaw);
    const outZ = Math.cos(res.outwardYaw);
    const look = new THREE.Vector3(res.x + outX * 10, gy + 1.62, res.z + outZ * 10);
    physics.teleportEye(eye, look);
    character.setPoseAt(res.x, res.z, res.outwardYaw, gy);
    character.resetCameraSmooth();
    syncBusHudVisibility(false);
    if (!silent) {
      showToast(t('toast.busAlighted', { stop: res.stopName }), 'info');
    }
    return true;
  }

  function requestBusStop() {
    if (!busSystem || !busSystem.isRiding()) return null;
    const res = busSystem.requestStop();
    if (!res?.ok) return res;
    if (!res.alreadyStopped) {
      soundscape.playBusHaltewunsch();
      showToast(
        res.midBlock
          ? t('toast.busMidBlockRequested')
          : t('toast.busStopRequested', { stop: res.stopName }),
        'info'
      );
    }
    syncBusHud(busSystem.getPassengerPose());
    return res;
  }

  function validateBusTicket() {
    if (!busSystem || !busSystem.isRiding()) return null;
    const res = busSystem.validateTicket();
    if (!res?.ok) return res;
    soundscape.playBusEntwerter(res.kind);
    showToast(
      res.ticketStatus === 'bob' ? t('toast.busTicketBob') : t('toast.busTicketStamped'),
      'discovery'
    );
    syncBusHud(busSystem.getPassengerPose());
    return res;
  }

  function cycleBusSeat(dir = 1) {
    if (!busSystem || !busSystem.isRiding()) return null;
    const res = busSystem.cycleSeat(dir);
    if (!res?.pose) return null;
    const pose = res.pose;
    const nextYaw = pose.busYaw + Math.PI + (pose.lookYawOffset || 0);
    physics.state.yaw = nextYaw;
    physics.state.viewYaw = nextYaw;
    physics.state.pitch = -0.04;
    physics.state.viewPitch = -0.04;
    character.setRidingBus(true, pose);
    syncBusHud(pose);
    const label = getLang() === 'de' ? res.seat.labelDe : res.seat.labelEn;
    showToast(t('toast.busSeatChanged', { seat: label }), 'info');
    return res;
  }

  dom.btnBusStop?.addEventListener('click', () => requestBusStop());
  dom.btnBusTicket?.addEventListener('click', () => validateBusTicket());
  dom.btnBusSeat?.addEventListener('click', () => cycleBusSeat(1));
  dom.btnBusExit?.addEventListener('click', () => alightBus(false));

  function mountBike(stationIndexOrTarget = null) {
    if (busSystem?.isRiding()) {
      showToast(t('toast.busAlightBeforeBike'), 'warn');
      return false;
    }
    if (physics.isInsideTowerOrStairs(physics.state.worldPos)) {
      showToast(t('toast.bikeStepOutside'), 'warn');
      return false;
    }
    triggerDeferredHydration();

    let mounted = null;
    if (typeof stationIndexOrTarget === 'number' && Number.isFinite(stationIndexOrTarget)) {
      mounted = bicycle.mount(stationIndexOrTarget);
    } else if (
      stationIndexOrTarget &&
      typeof stationIndexOrTarget === 'object' &&
      typeof stationIndexOrTarget.index === 'number'
    ) {
      mounted = bicycle.mount(stationIndexOrTarget.index);
    } else {
      const nearest = bicycle.getNearestMountableBike(physics.state.worldPos, 8.0);
      if (nearest) {
        mounted = bicycle.mount(nearest.index);
      } else {
        const summonYaw = physics.state.viewYaw + Math.PI;
        mounted = bicycle.mount(physics.state.worldPos, summonYaw);
      }
    }

    if (!mounted) return false;

    const gy = terrain.sampleVisualGroundHeight(mounted.position.x, mounted.position.z);
    const eye = new THREE.Vector3(mounted.position.x, gy + 1.72, mounted.position.z);
    const fwdX = Math.sin(mounted.yaw);
    const fwdZ = Math.cos(mounted.yaw);
    const look = new THREE.Vector3(mounted.position.x + fwdX * 12, gy + 1.62, mounted.position.z + fwdZ * 12);
    physics.teleportEye(eye, look);
    physics.setLocomotionMode('bike', mounted.yaw);
    character.setRidingBike(
      true,
      {
        bikeHeading: mounted.yaw,
        bikeSpeed: 0,
        bikeLean: 0,
        bikeSteer: 0,
      },
      bicycle.getActiveBikeKinematics()
    );
    syncBikeHudVisibility(true);
    if (dom.bikeSpeedVal) dom.bikeSpeedVal.textContent = '0.0';
    gameplay.recordBikeRidden();
    showToast(t('toast.bikeMounted', { label: mounted.label }), 'bike');
    return true;
  }

  function dismountBike(silent = false) {
    if (!bicycle.isRiding()) return false;
    const heading = physics.state.bikeHeading;
    const stepOff = bicycle.dismount(physics.state.worldPos, heading);
    physics.setLocomotionMode('foot');
    character.setRidingBike(false, null);

    const gy = terrain.sampleVisualGroundHeight(stepOff.x, stepOff.z);
    const eye = new THREE.Vector3(stepOff.x, gy + 1.72, stepOff.z);
    const lookX = stepOff.x - Math.sin(physics.state.viewYaw) * 10;
    const lookZ = stepOff.z - Math.cos(physics.state.viewYaw) * 10;
    physics.teleportEye(eye, new THREE.Vector3(lookX, gy + 1.62, lookZ));
    character.setPoseAt(stepOff.x, stepOff.z, heading, gy);
    syncBikeHudVisibility(false);
    movementKeys.delete('Space');
    if (dom.bikeHud) dom.bikeHud.classList.remove('drifting');
    if (dom.bikeDriftBadge) dom.bikeDriftBadge.hidden = true;
    if (!silent) {
      showToast(t('toast.bikeParked'), 'bike');
    }
    return true;
  }

  function ringBikeBell() {
    bellCount++;
    bicycle.triggerBellPulse?.();
    soundscape.playBell();
    if (appState === 'playing') {
      ecosystem.emitStimulus('bike_bell', physics.state.worldPos.x, physics.state.worldPos.z, 18.0, 1.0, 2.5);
    }
    return bellCount;
  }

  function teleportToTowerFloor(floorIndex = 0) {
    triggerDeferredHydration();
    if (bicycle.isRiding()) dismountBike(true);
    if (busSystem?.isRiding()) alightBus(true, true);
    const idx = THREE.MathUtils.clamp(Math.round(Number(floorIndex) || 0), 0, TOWER_STORY_FLOORS.length - 1);
    const floorY = TOWER_STORY_FLOORS[idx];
    const localX = idx === 2 ? -1.1 : 0.0;
    const targetX = idx === 2 ? -1.4 : 0.0;
    const eye = towerLocalToWorld(localX, floorY + 1.72, 1.12);
    const look = towerLocalToWorld(targetX, floorY + 1.48, -1.8);
    physics.teleportEye(eye, look);
    const faceYaw = Math.atan2(look.x - eye.x, look.z - eye.z);
    character.setPoseAt(eye.x, eye.z, faceYaw, floorY);
    character.resetCameraSmooth();
    if (currentView !== 'pov') setView('pov', true);
    return { floorIndex: idx, floorY, position: eye.toArray() };
  }

  const gameplay = createGameplaySystem({
    scene,
    terrainSystem: terrain,
    npcSystem: npcs,
    sleepingHorse,
    canvas: dom.canvas,
    architecture,
    bicycle,
    busSystem,
    onJournalChange: renderJournal,
    onToast: (msg) => showToast(msg, 'discovery'),
    onDialogueChange: renderDialogue,
    onDiscovery: (kind) => {
      soundscape.playDiscovery(kind === 'quest' ? 'secret' : kind);
    },
    onOpenProjectorDesk: () => setProjectorPanelOpen(true),
    onOpenPlacard: (p) => (p ? openPlacard(p) : closePlacard()),
    onMountBike: (target) => mountBike(target),
    onBoardBus: (target) => boardBus(target),
    onVoiceLine: (npcId, text, worldPos, lang) => soundscape.playNpcVoice(npcId, text, worldPos, lang),
    onVoiceStop: () => soundscape.stopNpcVoice(),
  });
  renderJournal(gameplay.getJournalSnapshot());

  // Sync projector UI + tower LEDs immediately and on every console state change
  projection.onConsoleChange(syncProjectorPanelUi);
  syncProjectorPanelUi(projection.getConsoleState());

  function setJournalOpen(open) {
    journalOpen = Boolean(open);
    dom.journalSheet?.classList.toggle('open', journalOpen);
    dom.journalSheet?.setAttribute('aria-hidden', String(!journalOpen));
    if (journalOpen) {
      renderJournal(gameplay.getJournalSnapshot());
      movementKeys.clear();
      if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
    }
  }
  dom.btnCloseJournal?.addEventListener('click', () => setJournalOpen(false));
  dom.btnResetJournal?.addEventListener('click', () => gameplay.resetProgress());
  dom.dialogueBox?.addEventListener('click', () => gameplay.advanceDialogue());
  dom.btnClosePlacard?.addEventListener('click', () => closePlacard());

  // Projector Desk Controls Wiring
  dom.projectorDeckBtn?.addEventListener('click', () => setProjectorPanelOpen(!projectorDeskOpen));
  dom.btnCloseProjector?.addEventListener('click', () => setProjectorPanelOpen(false));
  [dom.projFloor0, dom.projFloor1, dom.projFloor2].forEach((btn, idx) => {
    btn?.addEventListener('click', () => {
      projection.toggleFloor(idx);
      gameplay.recordProjectorUsed();
    });
  });
  [
    [dom.projModeReactive, 'reactive'],
    [dom.projModeSynced, 'synced'],
    [dom.projModeFreeze, 'freeze'],
  ].forEach(([btn, mode]) => {
    btn?.addEventListener('click', () => {
      projection.setConsoleState({ mode });
      gameplay.recordProjectorUsed();
    });
  });
  dom.projSpeed?.addEventListener('input', () => {
    projection.setConsoleState({ speedScale: Number(dom.projSpeed.value) });
    gameplay.recordProjectorUsed();
  });
  dom.projDesync?.addEventListener('input', () => {
    projection.setConsoleState({ desyncAmount: Number(dom.projDesync.value) });
    gameplay.recordProjectorUsed();
  });
  dom.projScrub?.addEventListener('input', () => {
    projection.setConsoleState({ scrubPhase: Number(dom.projScrub.value) });
    gameplay.recordProjectorUsed();
  });
  dom.projGridToggle?.addEventListener('change', () => {
    setCalibrationGridState(dom.projGridToggle.checked);
  });
  dom.projResetBtn?.addEventListener('click', () => {
    projection.resetConsole();
    setCalibrationGridState(false);
  });

  function triggerFieldPhoto() {
    soundscape.playShutter();
    if (appState === 'playing') {
      ecosystem.emitStimulus('camera_shutter', physics.state.worldPos.x, physics.state.worldPos.z, 13.0, 0.85, 2.2);
    }
    if (dom.shutterFlash) {
      dom.shutterFlash.classList.add('flash');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => dom.shutterFlash?.classList.remove('flash'));
      });
    }
    return gameplay.captureFieldPhoto(physics.state.worldPos, weatherState);
  }

  function triggerPrimaryInteract() {
    if (busSystem?.isRiding()) {
      const ok = alightBus(false);
      return { action: ok ? 'bus-alight' : 'bus-stop-requested' };
    }
    const nearDoor = physics.nearestRearDoor();
    const extra = {
      placardOpen: Boolean(activePlacard),
      ridingBike: bicycle.isRiding(),
      ridingBus: Boolean(busSystem?.isRiding()),
      playerFootY: physics.state.worldPos.y - 0.90,
    };
    return gameplay.triggerInteract(physics.state.worldPos, nearDoor, weatherState, extra);
  }

  // -------------------------------------------------------------------------
  // Dual-Mode Weather, Seasons & Bremen Solar Ephemeris
  // -------------------------------------------------------------------------
  const weatherCtrl = new WeatherController();
  weatherState = weatherCtrl.getState();

  function syncSeasonAndWeatherUi(state) {
    syncSeasonAndWeatherView(dom, state);
  }

  function applyWeather(state) {
    weatherState = state;
    setWorldPbrWeather(state.wetness ?? 0, state.snowCover ?? 0);
    atmosphere.updateFromWeather(state);
    terrain.updateFromWeather(state);
    nature.updateFromWeather(state);
    roadsAndPlaces.updateFromWeather(state);
    realSiteElements.updateFromWeather(state);
    architecture.updateFromWeather(state);
    projection.updateFromWeather(state);
    syncSeasonAndWeatherUi(state);
  }
  weatherCtrl.onChange(applyWeather);

  const initialSeason = params.get('season') || 'auto';
  const initialMinute = params.has('minute') ? Number(params.get('minute')) : null;
  const initialWeather = params.get('weather') || 'clear';
  const initialMode = params.get('mode') || 'exhibition';
  const initialDynamic = params.get('dynamicWeather') === '1' || params.get('dynamicWeather') === 'true';

  weatherCtrl.setSeason(initialSeason, { preserveSolarPhase: false });
  const resolvedMinute = initialMinute !== null && Number.isFinite(initialMinute)
    ? initialMinute
    : weatherCtrl.getPresetMinute('day');
  if (dom.eveningTime) dom.eveningTime.value = String(resolvedMinute);
  if (dom.weatherPreset) dom.weatherPreset.value = initialWeather;
  weatherCtrl.setExhibitionMinute(resolvedMinute);
  weatherCtrl.setWeatherPreset(initialWeather);
  if (initialDynamic) weatherCtrl.setDynamicWeather(true);
  weatherCtrl.setMode(initialMode === 'live' ? 'live' : 'exhibition');
  if (initialMode === 'live') {
    dom.modeLive?.classList.add('active');
    dom.modeExhibition?.classList.remove('active');
    dom.timeScrubberWrap?.classList.add('disabled');
  }
  weatherCtrl.loadExhibitionOutlook().then(() => {
    if (weatherCtrl.overridePreset === 'auto' && !weatherCtrl.dynamicWeather) weatherCtrl.emit();
  }).catch(() => {});

  // -------------------------------------------------------------------------
  // Opening Spawn & Camera Choreography
  // -------------------------------------------------------------------------
  const cameraPresets = buildCameraPresets(terrain.sampleTerrainHeight);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Spawn character standing cleanly on the sunlit meadow lawn 36 m in front of the 1907 Grandstand & Tower
  const spawnGround = towerLocalToWorld(14.0, 0, -36.0);
  const spawnY = terrain.sampleTerrainHeight(spawnGround.x, spawnGround.z);
  const spawnEye = new THREE.Vector3(spawnGround.x, spawnY + 1.72, spawnGround.z);
  const spawnLook = TOWER_POSITION.clone().add(new THREE.Vector3(6.0, 4.2, 0));

  physics.teleportEye(spawnEye, spawnLook);
  const spawnFacingYaw = Math.atan2(spawnLook.x - spawnGround.x, spawnLook.z - spawnGround.z);
  character.setPoseAt(spawnGround.x, spawnGround.z, spawnFacingYaw, spawnY);

  // Contemplative low-angle "Running Thunder" opening camera framing the calm sleeping black horse in swaying grass
  const openingFrame = sleepingHorse.getOpeningCameraFrame();
  const openingCamBase = openingFrame.position;
  const openingTargetBase = openingFrame.target;

  // Application states: 'title' | 'playing' | 'paused' | 'exited'
  let appState = 'title';
  let currentView = 'pov'; // 'pov' (3rd/1st person walk) | 'golf' | 'projector' | 'aerial'
  let optionsOpen = false;
  const movementKeys = new Set();

  // Keyboard & pointer synchronized menu navigation (Start / Options / Exit)
  const menuButtons = [dom.btnStart, dom.btnOptions, dom.btnExit].filter(Boolean);
  let selectedMenuIdx = 0;

  function setMenuSelection(idx, focusEl = false) {
    if (!menuButtons.length) return;
    selectedMenuIdx = ((idx % menuButtons.length) + menuButtons.length) % menuButtons.length;
    menuButtons.forEach((btn, i) => {
      const active = i === selectedMenuIdx;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-current', active ? 'true' : 'false');
    });
    if (focusEl) {
      menuButtons[selectedMenuIdx]?.focus({ preventScroll: true });
    }
  }

  menuButtons.forEach((btn, i) => {
    btn.addEventListener('pointerenter', () => setMenuSelection(i, false));
    btn.addEventListener('focus', () => setMenuSelection(i, false));
  });
  setMenuSelection(0, false);

  function getFocusableOptions() {
    if (!dom.optionsSheet) return [];
    return Array.from(
      dom.optionsSheet.querySelectorAll('button:not([disabled]), select:not([disabled]), input:not([disabled]), a[href]')
    ).filter((el) => el.offsetParent !== null);
  }

  function setBodyState(next) {
    appState = next;
    document.body.classList.remove('state-title', 'state-playing', 'state-paused', 'state-exited');
    document.body.classList.add(`state-${next}`);
    if (dom.btnStart) {
      dom.btnStart.textContent = next === 'paused' ? t('menu.resume') : t('menu.start');
    }
    if (next !== 'playing') {
      movementKeys.clear();
      document.body.classList.remove('has-door-prompt');
      dom.doorPrompt?.classList.remove('active');
      syncBikeHudVisibility(false);
    movementKeys.delete('Space');
    if (dom.bikeHud) dom.bikeHud.classList.remove('drifting');
    if (dom.bikeDriftBadge) dom.bikeDriftBadge.hidden = true;
      syncBusHudVisibility(false);
      if (document.pointerLockElement === dom.canvas) {
        document.exitPointerLock?.();
      }
    } else if (currentView === 'pov' && busSystem?.isRiding()) {
      syncBusHudVisibility(true);
    } else if (currentView === 'pov' && bicycle.isRiding()) {
      syncBikeHudVisibility(true);
    }
    if (next === 'title' || next === 'paused') {
      setMenuSelection(0, true);
    } else if (next === 'exited') {
      dom.btnReturnField?.focus({ preventScroll: true });
    }
  }

  function setOptionsOpen(open) {
    const wasOpen = optionsOpen;
    optionsOpen = Boolean(open);
    dom.optionsSheet?.classList.toggle('open', optionsOpen);
    dom.optionsSheet?.setAttribute('aria-hidden', String(!optionsOpen));
    if (optionsOpen) {
      requestAnimationFrame(() => {
        const firstControl = getFocusableOptions()[0];
        firstControl?.focus({ preventScroll: true });
      });
    } else if (wasOpen && (appState === 'title' || appState === 'paused')) {
      setMenuSelection(1, true);
    }
  }

  function requestPointerLock() {
    try {
      const p = dom.canvas.requestPointerLock?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      // Ignored in automated/headless browsers
    }
  }

  function setView(name, instant = false) {
    if (!['pov', 'golf', 'projector', 'aerial', 'audience'].includes(name)) return;
    if (name === 'audience') name = 'pov';
    const prev = currentView;
    currentView = name;
    if (dom.optActivity && ['pov', 'golf', 'projector', 'aerial'].includes(name)) {
      dom.optActivity.value = name;
    }

    if (name !== 'pov' && bicycle.isRiding()) {
      dismountBike(true);
    }
    if (name !== 'pov' && busSystem?.isRiding()) {
      alightBus(true, true);
    }
    if (name !== 'projector' && name !== 'pov' && projectorDeskOpen) {
      setProjectorPanelOpen(false);
    }
    if (name !== 'pov' && activePlacard) {
      closePlacard();
    }

    architecture.setViewMode(name);
    projection.setViewMode(name);

    const isGolf = name === 'golf';
    document.body.classList.toggle('golf-mode', isGolf);
    dom.golfHud?.classList.toggle('active', isGolf && appState === 'playing');
    if (name !== 'pov') {
      dom.doorPrompt?.classList.remove('active');
      document.body.classList.remove('has-door-prompt');
      syncBikeHudVisibility(false);
    movementKeys.delete('Space');
    if (dom.bikeHud) dom.bikeHud.classList.remove('drifting');
    if (dom.bikeDriftBadge) dom.bikeDriftBadge.hidden = true;
    }

    if (isGolf) {
      controls.enabled = false;
      cameraRig.cancelTransition();
      cameraRig.reset();
      character.setVisible(false);
      gameplay.closeDialogue();
      setJournalOpen(false);
      setProjectorPanelOpen(false);
      closePlacard();
      gameplay.markGolfPlayed();
      if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
      if (golf) {
        golf.activate(camera);
        renderGolfHud(golf.getSnapshot());
      } else {
        ensureGolfLoaded().then((g) => {
          if (g && currentView === 'golf') {
            g.activate(camera);
            renderGolfHud(g.getSnapshot());
          }
        });
      }
      return;
    } else if (prev === 'golf') {
      golf?.deactivate();
      dom.golfScorecard?.classList.remove('open');
    }

    if (name === 'pov') {
      controls.enabled = false;
      if (appState === 'playing' && bicycle.isRiding()) {
        syncBikeHudVisibility(true);
      }
      const followGoal = cameraRig.getRestingFollowFrame(
        physics.state.worldPos,
        physics.state.viewYaw,
        character.getCameraMode()
      );
      if (!instant && appState === 'playing' && !reduceMotion) {
        const fromTarget = prev === 'pov' ? openingTargetBase : controls.target;
        cameraRig.startTransition({
          fromPos: camera.position,
          toPos: followGoal.position,
          fromTarget,
          toTarget: followGoal.target,
          fromFov: camera.fov,
          toFov: followGoal.fov,
          durationMs: 1350,
          arcHeight: prev === 'pov' ? 1.85 : 0,
        });
      } else {
        cameraRig.cancelTransition();
        character.resetCameraSmooth(followGoal.fov);
      }
      return;
    }

    // Orbit camera views ('projector' inside tower or 'aerial' site overview)
    if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
    controls.enabled = true;
    character.setVisible(true);
    const preset = cameraPresets[name] || cameraPresets.aerial;
    const presetPos = preset.position || preset.pos;
    const presetFov = preset.fov ?? 46;
    if (instant || reduceMotion) {
      cameraRig.cancelTransition();
      cameraRig.reset(presetFov);
      camera.position.copy(presetPos);
      controls.target.copy(preset.target);
      controls.update();
    } else {
      const fromTarget =
        prev === 'pov'
          ? cameraRig.getRestingFollowFrame(
              physics.state.worldPos,
              physics.state.viewYaw,
              character.getCameraMode()
            ).target
          : controls.target;
      cameraRig.startTransition({
        fromPos: camera.position,
        toPos: presetPos,
        fromTarget,
        toTarget: preset.target,
        fromFov: camera.fov,
        toFov: presetFov,
        durationMs: 1100,
      });
    }
  }

  function startExperience(instant = false) {
    triggerDeferredHydration();
    setOptionsOpen(false);
    if (journalOpen) setJournalOpen(false);
    if (projectorDeskOpen) setProjectorPanelOpen(false);
    if (activePlacard) closePlacard();
    const wasTitle = appState === 'title';
    setBodyState('playing');
    if (!isAudioManuallyMuted() && !soundscape.enabled) {
      soundscape
        .setEnabled(true)
        .then((ok) => {
          syncAudioToggleUi(ok);
        })
        .catch(() => {});
    }
    setView(currentView, instant || !wasTitle);
    resetHoverLook();
    dom.canvas.focus({ preventScroll: true });
  }

  // Opening / Pause Side Menu Actions
  // Do NOT auto-engage hardware Pointer Lock on Start/click: on Wayland/Linux laptops,
  // re-locking after Esc/workspace switch causes broken relative deltas and forces click-drag.
  // Zero-click mousemove hover-look + smooth edge-pan + two-finger scroll works reliably forever!
  dom.btnStart?.addEventListener('click', () => {
    const wasTitle = appState === 'title';
    startExperience(!wasTitle);
  });
  dom.btnOptions?.addEventListener('click', () => setOptionsOpen(!optionsOpen));
  dom.btnCloseOptions?.addEventListener('click', () => setOptionsOpen(false));
  dom.btnExit?.addEventListener('click', () => {
    setOptionsOpen(false);
    setProjectorPanelOpen(false);
    closePlacard();
    setJournalOpen(false);
    gameplay.closeDialogue();
    if (appState === 'paused') {
      if (bicycle.isRiding()) dismountBike(true);
      if (busSystem?.isRiding()) alightBus(true, true);
      if (currentView === 'golf') {
        golf?.deactivate();
        document.body.classList.remove('golf-mode');
        dom.golfHud?.classList.remove('active');
        currentView = 'pov';
      }
      architecture.setViewMode('pov');
      projection.setViewMode('pov');
      setBodyState('title');
      cameraRig.cancelTransition();
      cameraRig.reset(38);
    } else {
      soundscape.setEnabled(false);
      syncAudioToggleUi(false);
      setBodyState('exited');
    }
  });
  dom.btnReturnField?.addEventListener('click', () => {
    setBodyState('title');
  });

  // Audio Mixer Sliders
  function syncAudioSlidersUi() {
    const vols = soundscape.getVolumes();
    const mPct = Math.round(vols.master * 100);
    const aPct = Math.round(vols.ambience * 100);
    const sPct = Math.round(vols.sfx * 100);
    const vPct = Math.round((vols.voices ?? 0.95) * 100);
    if (dom.audioMaster) dom.audioMaster.value = String(mPct);
    if (dom.audioMasterOut) dom.audioMasterOut.textContent = `${mPct}%`;
    if (dom.audioAmbience) dom.audioAmbience.value = String(aPct);
    if (dom.audioAmbienceOut) dom.audioAmbienceOut.textContent = `${aPct}%`;
    if (dom.audioSfx) dom.audioSfx.value = String(sPct);
    if (dom.audioSfxOut) dom.audioSfxOut.textContent = `${sPct}%`;
    if (dom.audioVoices) dom.audioVoices.value = String(vPct);
    if (dom.audioVoicesOut) dom.audioVoicesOut.textContent = `${vPct}%`;
  }
  syncAudioSlidersUi();

  dom.audioMaster?.addEventListener('input', () => {
    const v = Number(dom.audioMaster.value);
    soundscape.setVolumes({ master: v / 100 });
    if (dom.audioMasterOut) dom.audioMasterOut.textContent = `${Math.round(v)}%`;
  });
  dom.audioAmbience?.addEventListener('input', () => {
    const v = Number(dom.audioAmbience.value);
    soundscape.setVolumes({ ambience: v / 100 });
    if (dom.audioAmbienceOut) dom.audioAmbienceOut.textContent = `${Math.round(v)}%`;
  });
  dom.audioSfx?.addEventListener('input', () => {
    const v = Number(dom.audioSfx.value);
    soundscape.setVolumes({ sfx: v / 100 });
    if (dom.audioSfxOut) dom.audioSfxOut.textContent = `${Math.round(v)}%`;
  });
  dom.audioVoices?.addEventListener('input', () => {
    const v = Number(dom.audioVoices.value);
    soundscape.setVolumes({ voices: v / 100 });
    if (dom.audioVoicesOut) dom.audioVoicesOut.textContent = `${Math.round(v)}%`;
  });

  // Options Controls Wiring
  dom.optCameraMode?.addEventListener('change', () => {
    character.setCameraMode(dom.optCameraMode.value);
    if (busSystem?.isRiding()) {
      busSystem.setInteriorWindowClarity(dom.optCameraMode.value === 'first');
      character.resetCameraSmooth();
    }
  });
  dom.optActivity?.addEventListener('change', () => {
    const val = dom.optActivity.value;
    if (appState === 'title') {
      currentView = val;
    } else {
      setView(val, false);
    }
  });
  dom.audioToggle?.addEventListener('click', async () => {
    if (soundscape.enabled) {
      await soundscape.setEnabled(false);
      setAudioManuallyMuted(true);
      syncAudioToggleUi(false);
    } else {
      setAudioManuallyMuted(false);
      const ok = await soundscape.setEnabled(true).catch(() => false);
      syncAudioToggleUi(ok);
    }
  });

  function syncFlashlightUi(on) {
    if (!dom.flashlightToggle) return;
    dom.flashlightToggle.classList.toggle('active', on);
    dom.flashlightToggle.textContent = on ? t('common.on') : t('common.off');
    dom.flashlightToggle.setAttribute('aria-pressed', String(on));
  }

  let nightHintShown = false;
  let nightHintTimer = null;
  function maybeShowNightHint() {
    if (nightHintShown || appState !== 'playing' || character.isFlashlightOn() || busSystem?.isRiding()) return;
    if ((weatherState?.daylight ?? 1) < 0.14) {
      nightHintShown = true;
      dom.nightHint?.classList.add('active');
      clearTimeout(nightHintTimer);
      nightHintTimer = setTimeout(() => dom.nightHint?.classList.remove('active'), 4500);
    }
  }

  function toggleFlashlightAction(forceState = null) {
    const next = forceState === null ? character.toggleFlashlight() : character.setFlashlight(forceState);
    syncFlashlightUi(next);
    soundscape.playFlashlightClick(next);
    if (next) dom.nightHint?.classList.remove('active');
    return next;
  }

  function jumpToMinute(m) {
    dom.modeExhibition?.classList.add('active');
    dom.modeLive?.classList.remove('active');
    dom.timeScrubberWrap?.classList.remove('disabled');
    if (dom.eveningTime) dom.eveningTime.value = String(m);
    weatherCtrl.setMode('exhibition');
    weatherCtrl.setExhibitionMinute(m);
    maybeShowNightHint();
  }

  dom.flashlightToggle?.addEventListener('click', () => toggleFlashlightAction());
  dom.presetDay?.addEventListener('click', () => jumpToMinute(weatherCtrl.getPresetMinute('day')));
  dom.presetDusk?.addEventListener('click', () => jumpToMinute(weatherCtrl.getPresetMinute('dusk')));
  dom.presetNight?.addEventListener('click', () => jumpToMinute(weatherCtrl.getPresetMinute('night')));

  [dom.seasonAuto, dom.seasonSpring, dom.seasonSummer, dom.seasonAutumn, dom.seasonWinter].forEach((btn) => {
    btn?.addEventListener('click', () => {
      const targetSeason = btn.dataset.season || 'auto';
      weatherCtrl.setSeason(targetSeason);
      maybeShowNightHint();
    });
  });

  dom.modeExhibition?.addEventListener('click', () => {
    dom.modeExhibition.classList.add('active');
    dom.modeLive.classList.remove('active');
    dom.timeScrubberWrap?.classList.remove('disabled');
    weatherCtrl.setMode('exhibition');
  });
  dom.modeLive?.addEventListener('click', () => {
    dom.modeLive.classList.add('active');
    dom.modeExhibition.classList.remove('active');
    dom.timeScrubberWrap?.classList.add('disabled');
    weatherCtrl.setMode('live');
  });
  dom.eveningTime?.addEventListener('input', () => {
    weatherCtrl.setExhibitionMinute(Number(dom.eveningTime.value));
  });
  dom.weatherPreset?.addEventListener('change', () => {
    weatherCtrl.setWeatherPreset(dom.weatherPreset.value);
  });
  dom.dynamicWeatherToggle?.addEventListener('click', () => {
    const next = weatherCtrl.setDynamicWeather(!weatherCtrl.dynamicWeather);
    showToast(t(next ? 'toast.dynamicWeatherOn' : 'toast.dynamicWeatherOff'), 'info');
  });
  dom.qualityTier?.addEventListener('change', () => {
    applyQualityTier(dom.qualityTier.value);
  });
  dom.rayTracingMode?.addEventListener('change', () => {
    applyRayTracingMode(dom.rayTracingMode.value);
  });
  dom.gridToggle?.addEventListener('change', () => {
    setCalibrationGridState(dom.gridToggle.checked);
  });

  // Bilingual English / Deutsch UI Switcher
  const applyLanguage = createLanguageBinder({
    dom,
    getAppState: () => appState,
    getWeatherState: () => weatherState,
    soundscape,
    character,
    gameplay,
    syncAudioToggleUi,
    syncFlashlightUi,
    syncSeasonAndWeatherUi,
    renderJournal,
    getActivePlacard: () => activePlacard,
    openPlacard,
    resetPromptCache: () => {
      lastPromptKey = '';
    },
  });

  dom.titleLangEn?.addEventListener('click', () => setLang('en'));
  dom.titleLangDe?.addEventListener('click', () => setLang('de'));
  dom.optLang?.addEventListener('change', () => setLang(dom.optLang.value));
  onLangChange((lang) => applyLanguage(lang));
  applyLanguage(getLang());

  // Golf HUD buttons (guarded for lazy-loaded golf system)
  dom.golfPrevHole?.addEventListener('click', () => golf?.prevHole());
  dom.golfNextHole?.addEventListener('click', () => golf?.nextHole());
  dom.golfModeCourse?.addEventListener('click', () => golf?.setPlayMode('course'));
  dom.golfModeRange?.addEventListener('click', () => golf?.setPlayMode('range'));
  dom.golfScoutBtn?.addEventListener('click', () => golf?.toggleScout());
  dom.golfCardBtn?.addEventListener('click', () => dom.golfScorecard?.classList.toggle('open'));
  dom.golfExitBtn?.addEventListener('click', () => setView('pov', false));
  dom.golfCloseCard?.addEventListener('click', () => dom.golfScorecard?.classList.remove('open'));
  dom.golfResetRound?.addEventListener('click', () => golf?.resetRound());
  dom.golfSwingBtn?.addEventListener('click', () => golf?.triggerSwingAction());
  dom.golfClubPrev?.addEventListener('click', () => golf?.selectClub(-1));
  dom.golfClubNext?.addEventListener('click', () => golf?.selectClub(1));
  dom.golfShapeButtons.forEach((b) =>
    b.addEventListener('click', () => golf?.setShotShape(Number(b.dataset.shape)))
  );
  dom.golfLoftButtons.forEach((b) =>
    b.addEventListener('click', () => golf?.setLoftBias(Number(b.dataset.loft)))
  );
  dom.golfScoreRows?.addEventListener('click', (e) => {
    if (!golf) return;
    const tr = e.target.closest('tr[data-hole]');
    if (!tr) return;
    golf.setPlayMode('course');
    golf.selectHole(Number(tr.dataset.hole));
    dom.golfScorecard?.classList.remove('open');
  });

  // 3DGS File Loader & Drag-and-Drop (lazy-loaded on demand)
  async function handleSplatFile(file) {
    if (!file) return;
    if (dom.splatStatus) dom.splatStatus.textContent = `Loading ${file.name}…`;
    try {
      const s = await ensureSplatsLoaded();
      if (!s) throw new Error('3DGS module unavailable');
      await s.loadFromFile(file);
    } catch (err) {
      if (dom.splatStatus) dom.splatStatus.textContent = `Could not load ${file.name}: ${err.message}`;
    }
  }
  dom.splatFileInput?.addEventListener('change', (e) => {
    handleSplatFile(e.target.files?.[0]);
    e.target.value = '';
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dom.dropOverlay?.classList.add('active');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dom.dropOverlay?.classList.remove('active');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dom.dropOverlay?.classList.remove('active');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleSplatFile(file);
  });

  // -------------------------------------------------------------------------
  // Mobile / Tablet Touch Controls
  // -------------------------------------------------------------------------
  const touchControls = createTouchControls({
    container: document.body,
    canvas: dom.canvas,
    onLookDelta: (dx, dy) => {
      if (appState !== 'playing' || currentView !== 'pov') return;
      physics.state.yaw -= dx * 0.0046;
      physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - dy * 0.0038, -0.68, 0.56);
      if (Math.abs(dx) > 0.25 || Math.abs(dy) > 0.25) lastLookInputMs = performance.now();
    },
    onGolfAimDelta: (dx) => {
      if (appState !== 'playing' || currentView !== 'golf' || !golf) return;
      golf.adjustAim(dx * 0.0036);
    },
    onInteract: () => {
      if (appState !== 'playing' || currentView !== 'pov') return;
      triggerPrimaryInteract();
    },
    onPhoto: () => {
      if (appState !== 'playing' || currentView !== 'pov' || journalOpen) return;
      triggerFieldPhoto();
    },
    onJournal: () => {
      if (appState !== 'playing') return;
      setJournalOpen(!journalOpen);
    },
    onBike: () => {
      if (appState !== 'playing' || currentView !== 'pov') return;
      if (bicycle.isRiding()) dismountBike();
      else mountBike();
    },
    onJump: () => {
      if (appState !== 'playing' || currentView !== 'pov') return;
      physics.jump();
    },
    onPause: () => {
      if (appState === 'playing') {
        setBodyState('paused');
        dom.golfHud?.classList.remove('active');
      }
    },
    onFlashlight: () => {
      if (appState !== 'playing' || currentView !== 'pov') return;
      toggleFlashlightAction();
    },
  });

  if (dom.optTouchControls) {
    dom.optTouchControls.value = touchControls.getMode();
    dom.optTouchControls.addEventListener('change', () => {
      touchControls.setMode(dom.optTouchControls.value);
    });
  }

  // Desktop Zero-Click Free-Look Camera (100% reliable before & after Pause/Esc/Options/Tab switch!):
  //  - Moving cursor or gliding finger on trackpad ALWAYS rotates the camera immediately — NO clicking required
  //  - Smooth quadratic 12% viewport edge-pan allows effortless infinite 360° turning without Pointer Lock
  //  - Two-finger trackpad scroll (wheel) also pans camera smoothly in POV mode
  //  - Hardware Pointer Lock is strictly optional (press L to toggle), never auto-engaged on click/Start
  let hasHoverLook = false;
  let lastHoverX = 0;
  let lastHoverY = 0;
  let hoverEdgeTurn = 0;
  let lastTouchEventMs = -1e9;
  let autoWalk = false;
  let golfDragging = false;
  let golfDragLastX = 0;

  function isFreeLookBlocked() {
    return Boolean(
      appState !== 'playing' ||
      optionsOpen ||
      journalOpen ||
      projectorDeskOpen ||
      activePlacard ||
      gameplay.isDialogueOpen()
    );
  }

  function isInteractiveHudTarget(target) {
    return Boolean(
      target?.closest?.(
        'button, input, select, a, .options-sheet.open, .journal-sheet.open, .projector-panel:not([hidden]), .dialogue-box.open, .minimap-wrap, .bus-hud'
      )
    );
  }

  function resetHoverLook() {
    hasHoverLook = false;
    hoverEdgeTurn = 0;
  }

  window.addEventListener(
    'touchstart',
    () => {
      lastTouchEventMs = performance.now();
    },
    { passive: true }
  );

  dom.canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    if (appState !== 'playing') return;
    if (currentView === 'pov') {
      hasHoverLook = true;
      lastHoverX = e.clientX;
      lastHoverY = e.clientY;
      dom.canvas.focus({ preventScroll: true });
    } else if (currentView === 'golf') {
      golfDragging = true;
      golfDragLastX = e.clientX;
    }
  });
  dom.canvas.addEventListener('contextmenu', (e) => {
    if (appState === 'playing' && currentView === 'pov') e.preventDefault();
  });
  window.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') return;
    golfDragging = false;
  });
  document.addEventListener('mouseout', (e) => {
    // Only reset edge-pan when cursor actually leaves the browser viewport, never on child element crossings
    if (!e.relatedTarget) {
      resetHoverLook();
    }
  });
  document.addEventListener('pointerlockchange', resetHoverLook);

  let lastLookInputMs = -1e6;
  const tmpBlockingBusPos = new THREE.Vector3();
  const tmpBlockingNpcPos = new THREE.Vector3();
  const blockingContext = {
    horsePos: null,
    busPos: null,
    npcPos: null,
    lookIdleSec: 5.0,
  };

  function getBlockingToastLabel(mode) {
    return t(`camera.blocking.${mode}`);
  }

  // Unified mousemove handler: works identically in unlocked zero-click hover mode AND optional Pointer Lock
  window.addEventListener('mousemove', (e) => {
    if (performance.now() - lastTouchEventMs < 600) return;
    if (appState !== 'playing') {
      resetHoverLook();
      return;
    }

    if (currentView === 'golf') {
      if (golfDragging && golf) {
        const dx = e.clientX - golfDragLastX;
        golfDragLastX = e.clientX;
        golf.adjustAim(dx * 0.0032);
      }
      return;
    }

    if (currentView !== 'pov') return;
    if (isFreeLookBlocked()) {
      resetHoverLook();
      return;
    }

    if (document.pointerLockElement === dom.canvas) {
      const mx = THREE.MathUtils.clamp(e.movementX || 0, -450, 450);
      const my = THREE.MathUtils.clamp(e.movementY || 0, -450, 450);
      physics.state.yaw -= mx * 0.0024;
      physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - my * 0.0020, -0.68, 0.56);
      if (Math.abs(mx) > 0.5 || Math.abs(my) > 0.5) lastLookInputMs = performance.now();
      hoverEdgeTurn = 0;
      return;
    }

    if (isInteractiveHudTarget(e.target)) {
      resetHoverLook();
      return;
    }

    if (!hasHoverLook) {
      lastHoverX = e.clientX;
      lastHoverY = e.clientY;
      hasHoverLook = true;
      // Apply first-frame movementX/Y if available so waking from hover feels instant (zero dead first motion!)
      const initDx = THREE.MathUtils.clamp(e.movementX || 0, -60, 60);
      const initDy = THREE.MathUtils.clamp(e.movementY || 0, -60, 60);
      if (initDx !== 0 || initDy !== 0) {
        physics.state.yaw -= initDx * 0.0044;
        physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - initDy * 0.0034, -0.68, 0.56);
      }
      return;
    }

    let dx = e.clientX - lastHoverX;
    let dy = e.clientY - lastHoverY;
    if (dx === 0 && dy === 0 && (e.movementX || e.movementY)) {
      dx = e.movementX;
      dy = e.movementY;
    }
    dx = THREE.MathUtils.clamp(dx, -140, 140);
    dy = THREE.MathUtils.clamp(dy, -140, 140);
    lastHoverX = e.clientX;
    lastHoverY = e.clientY;

    physics.state.yaw -= dx * 0.0046;
    physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - dy * 0.0035, -0.68, 0.56);
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) lastLookInputMs = performance.now();

    // Smooth quadratic edge-pan in outer 12% viewport margins so trackpad 360° turning never hits a dead wall
    const vw = Math.max(320, window.innerWidth || 1280);
    const edgePx = vw * 0.12;
    if (e.clientX < edgePx) {
      const t = 1 - e.clientX / edgePx;
      hoverEdgeTurn = t * t;
    } else if (e.clientX > vw - edgePx) {
      const t = 1 - (vw - e.clientX) / edgePx;
      hoverEdgeTurn = -(t * t);
    } else {
      hoverEdgeTurn = 0;
    }
  });

  // Two-finger trackpad scroll pan in POV mode (allows smooth 360° turning without moving cursor!)
  dom.canvas.addEventListener(
    'wheel',
    (e) => {
      if (appState !== 'playing' || currentView !== 'pov' || isFreeLookBlocked()) return;
      e.preventDefault();
      const sx = THREE.MathUtils.clamp(e.deltaX, -120, 120);
      const sy = THREE.MathUtils.clamp(e.deltaY, -120, 120);
      if (Math.abs(sx) > 0.1) {
        physics.state.yaw -= sx * 0.0042;
        lastLookInputMs = performance.now();
      }
      if (Math.abs(sy) > 0.1) {
        physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - sy * 0.0024, -0.68, 0.56);
        lastLookInputMs = performance.now();
      }
    },
    { passive: false }
  );

  function isPlayerNearOrInsideTower() {
    const wp = physics.state.worldPos;
    const dist = Math.hypot(wp.x - TOWER_POSITION.x, wp.z - TOWER_POSITION.z);
    return physics.state.surfaceType === 'concrete_interior' || dist < 7;
  }

  // Keyboard Controls
  const moveCodes = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'ShiftLeft', 'ShiftRight',
  ]);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && !e.repeat) {
      if (optionsOpen) {
        setOptionsOpen(false);
        e.preventDefault();
        return;
      }
      if (projectorDeskOpen) {
        setProjectorPanelOpen(false);
        e.preventDefault();
        return;
      }
      if (activePlacard) {
        closePlacard();
        e.preventDefault();
        return;
      }
      if (gameplay.isDialogueOpen()) {
        gameplay.closeDialogue();
        e.preventDefault();
        return;
      }
      if (journalOpen) {
        setJournalOpen(false);
        e.preventDefault();
        return;
      }
      if (appState === 'exited') {
        dom.btnReturnField?.click();
        e.preventDefault();
        return;
      }
      if (appState === 'playing') {
        setBodyState('paused');
        dom.golfHud?.classList.remove('active');
        e.preventDefault();
        return;
      }
      if (appState === 'paused') {
        startExperience(true);
        e.preventDefault();
        return;
      }
    }

    // Keyboard navigation for Options sheet
    if (optionsOpen) {
      if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
        const active = document.activeElement;
        if (active?.tagName !== 'SELECT') {
          const items = getFocusableOptions();
          if (items.length) {
            const cur = items.indexOf(active);
            const dir = e.code === 'ArrowDown' ? 1 : -1;
            const next = cur < 0 ? 0 : (cur + dir + items.length) % items.length;
            items[next].focus({ preventScroll: true });
            e.preventDefault();
          }
        }
      }
      return;
    }

    // Keyboard navigation for Opening & Pause menus
    if (appState === 'title' || appState === 'paused') {
      if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        setMenuSelection(selectedMenuIdx + 1, true);
        e.preventDefault();
        return;
      }
      if (e.code === 'ArrowUp' || e.code === 'KeyW') {
        setMenuSelection(selectedMenuIdx - 1, true);
        e.preventDefault();
        return;
      }
      if (e.code === 'Home') {
        setMenuSelection(0, true);
        e.preventDefault();
        return;
      }
      if (e.code === 'End') {
        setMenuSelection(menuButtons.length - 1, true);
        e.preventDefault();
        return;
      }
      if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
        e.preventDefault();
        menuButtons[selectedMenuIdx]?.click();
        return;
      }
      return;
    }

    // Keyboard navigation for quiet Exit screen
    if (appState === 'exited') {
      if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
        e.preventDefault();
        dom.btnReturnField?.click();
      }
      return;
    }

    if (appState !== 'playing') return;

    // Projector Desk toggle (`P`) & Floor hotkeys (`1`, `2`, `3`)
    if (e.code === 'KeyP' && !e.repeat) {
      if (projectorDeskOpen || currentView === 'projector' || isPlayerNearOrInsideTower()) {
        setProjectorPanelOpen(!projectorDeskOpen);
        e.preventDefault();
        return;
      }
    }
    if (projectorDeskOpen && !e.repeat) {
      if (e.code === 'Digit1') {
        projection.toggleFloor(0);
        gameplay.recordProjectorUsed();
        e.preventDefault();
        return;
      }
      if (e.code === 'Digit2') {
        projection.toggleFloor(1);
        gameplay.recordProjectorUsed();
        e.preventDefault();
        return;
      }
      if (e.code === 'Digit3') {
        projection.toggleFloor(2);
        gameplay.recordProjectorUsed();
        e.preventDefault();
        return;
      }
    }

    if (e.code === 'KeyM' && !e.repeat) {
      minimap.toggleZoom();
      return;
    }
    if (e.code === 'KeyG' && !e.repeat) {
      setView(currentView === 'golf' ? 'pov' : 'golf', false);
      return;
    }
    if (e.code === 'KeyV' && !e.repeat && currentView === 'pov') {
      const next = character.getCameraMode() === 'third' ? 'first' : 'third';
      character.setCameraMode(next);
      if (dom.optCameraMode) dom.optCameraMode.value = next;
      if (busSystem?.isRiding()) {
        busSystem.setInteriorWindowClarity(next === 'first');
        character.resetCameraSmooth();
      }
      return;
    }
    if (
      e.code === 'KeyZ' &&
      !e.repeat &&
      currentView === 'pov' &&
      !isFreeLookBlocked() &&
      !busSystem?.isRiding() &&
      !bicycle.isRiding() &&
      character.getCameraMode() === 'third'
    ) {
      const nextBlock = cameraRig.cycleBlockingMode(e.shiftKey ? -1 : 1);
      showToast(t('toast.cameraBlocking', { mode: getBlockingToastLabel(nextBlock) }), 'info');
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyL' && !e.repeat && currentView === 'pov' && !isFreeLookBlocked()) {
      if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
      else requestPointerLock();
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyF' && !e.repeat && currentView === 'pov') {
      toggleFlashlightAction();
      return;
    }
    if (e.code === 'KeyH' && !e.repeat && currentView === 'pov' && !bicycle.isRiding() && !busSystem?.isRiding()) {
      character.triggerGesture();
      return;
    }
    if (e.code === 'KeyN' && !e.repeat) {
      const isNight = (weatherState?.daylight ?? 0.5) < 0.16;
      jumpToMinute(weatherCtrl.getPresetMinute(isNight ? 'day' : 'night'));
      return;
    }
    if (e.code === 'KeyT' && !e.repeat) {
      const nextSeason = weatherCtrl.cycleSeason();
      showToast(
        t('toast.seasonChanged', {
          season: getLocalizedSeasonName(nextSeason),
          time: weatherState.timeLabel,
        }),
        'info'
      );
      maybeShowNightHint();
      return;
    }
    if (e.code === 'KeyR' && !e.repeat) {
      weatherCtrl.cycleWeatherPreset();
      showToast(
        t('toast.weatherChanged', {
          weather: getLocalizedWeatherName(weatherState.descriptionKey, weatherState.description),
          temp: Math.round(weatherState.weather.temperature_2m),
        }),
        'info'
      );
      return;
    }
    if (e.code === 'KeyJ' && !e.repeat) {
      setJournalOpen(!journalOpen);
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyC' && !e.repeat && currentView === 'pov' && !journalOpen && !activePlacard && !projectorDeskOpen) {
      triggerFieldPhoto();
      e.preventDefault();
      return;
    }

    if (currentView === 'golf') {
      if (!golf) return;
      if (e.code === 'Space' && !e.repeat) { golf.triggerSwingAction(); e.preventDefault(); return; }
      if (e.code === 'KeyQ' && !e.repeat) { golf.selectClub(-1); e.preventDefault(); return; }
      if (e.code === 'KeyE' && !e.repeat) { golf.selectClub(1); e.preventDefault(); return; }
      if (e.code === 'KeyZ' && !e.repeat) {
        const cur = golf.getSnapshot().shotShape;
        golf.setShotShape(cur <= -1 ? 1 : cur - 1);
        e.preventDefault();
        return;
      }
      if (e.code === 'KeyX' && !e.repeat) {
        const cur = golf.getSnapshot().shotShape;
        golf.setShotShape(cur >= 1 ? -1 : cur + 1);
        e.preventDefault();
        return;
      }
      if (e.code === 'Tab' && !e.repeat) { golf.toggleScout(); e.preventDefault(); return; }
      if (moveCodes.has(e.code)) { movementKeys.add(e.code); e.preventDefault(); }
      return;
    }

    if (currentView !== 'pov') return;

    if (e.code === 'KeyE' && !e.repeat) {
      triggerPrimaryInteract();
      e.preventDefault();
      return;
    }
    if (activePlacard || projectorDeskOpen || journalOpen) {
      return;
    }
    if (busSystem?.isRiding()) {
      if (e.code === 'Space' && !e.repeat) {
        requestBusStop();
        e.preventDefault();
        return;
      }
      if (e.code === 'KeyX' && !e.repeat) {
        validateBusTicket();
        e.preventDefault();
        return;
      }
      if ((e.code === 'KeyQ' || e.code === 'KeyD' || e.code === 'ArrowRight') && !e.repeat) {
        cycleBusSeat(1);
        e.preventDefault();
        return;
      }
      if ((e.code === 'KeyA' || e.code === 'ArrowLeft') && !e.repeat) {
        cycleBusSeat(-1);
        e.preventDefault();
        return;
      }
      if (e.code === 'KeyB' && !e.repeat) {
        showToast(t('toast.busAlightBeforeBike'), 'warn');
        e.preventDefault();
        return;
      }
      return;
    }
    if (e.code === 'KeyB' && !e.repeat && !gameplay.isDialogueOpen()) {
      if (bicycle.isRiding()) dismountBike();
      else mountBike();
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyK' && !e.repeat && bicycle.isRiding()) {
      ringBikeBell();
      e.preventDefault();
      return;
    }
    if (gameplay.isDialogueOpen() && (e.code === 'Space' || e.code === 'Enter') && !e.repeat) {
      gameplay.advanceDialogue();
      e.preventDefault();
      return;
    }
    if (e.code === 'Space') {
      if (bicycle.isRiding()) {
        movementKeys.add('Space');
        e.preventDefault();
        return;
      }
      if (!e.repeat) {
        physics.jump();
      }
      e.preventDefault();
      return;
    }
    if (e.code === 'Tab' && !e.repeat && !gameplay.isDialogueOpen()) {
      autoWalk = !autoWalk;
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyS' && autoWalk) {
      autoWalk = false;
    }
    if (moveCodes.has(e.code)) {
      movementKeys.add(e.code);
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => movementKeys.delete(e.code));
  window.addEventListener('blur', () => {
    movementKeys.clear();
    autoWalk = false;
    resetHoverLook();
  });
  window.addEventListener('resize', () => engine.resize());

  // -------------------------------------------------------------------------
  // URL Direct-Launch vs Title Screen Reveal + Background Idle Hydration
  // -------------------------------------------------------------------------
  const loadMs = Math.round(performance.now() - bootStartMs);

  function scheduleIdleHydration() {
    const run = () => {
      triggerDeferredHydration();
      checkSplatManifestLazy();
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 2200 });
    } else {
      setTimeout(run, 1500);
    }
  }

  if (isDirectLaunch) {
    currentView = requestedView === 'audience' ? 'pov' : requestedView;
    triggerDeferredHydration();
    checkSplatManifestLazy();
    setBodyState('playing');
    setView(currentView, true);
    dom.openingCurtain?.classList.add('revealed');
    document.body.classList.add('world-revealed');
  } else {
    architecture.setViewMode('pov');
    projection.setViewMode('pov');
    camera.fov = 38;
    camera.updateProjectionMatrix();
    camera.position.copy(openingCamBase);
    camera.lookAt(openingTargetBase);
    character.setVisible(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        dom.openingCurtain?.classList.add('revealed');
        scheduleIdleHydration();
        setTimeout(() => {
          document.body.classList.add('world-revealed');
          if (appState === 'title') setMenuSelection(0, true);
        }, 650);
      });
    });
  }

  // Rolling frame-time / FPS tracker + optional `?perf=1` badge & auto-tier safeguard
  const explicitTier = params.has('tier') || params.has('quality');
  const frameStats = createFrameStats(engine, {
    showOverlay: params.get('perf') === '1',
    allowAutoDowngrade: !explicitTier,
    onAutoDowngrade: (nextTier) => applyQualityTier(nextTier),
  });

  let cinemaCameraOverride = null;
  const cinemaGrassAnchor = new THREE.Vector3();
  const grassCamFwd = new THREE.Vector3();
  const grassLeadAnchor = new THREE.Vector3();
  const grassActorMotion = {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    speed: 0,
    grounded: true,
    ridingBike: false,
    drifting: false,
    sprinting: false,
  };
  function applyCinemaCameraPose() {
    if (!cinemaCameraOverride) return;
    camera.position.set(
      cinemaCameraOverride.pos[0],
      cinemaCameraOverride.pos[1],
      cinemaCameraOverride.pos[2]
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(
      cinemaCameraOverride.lookAt[0],
      cinemaCameraOverride.lookAt[1],
      cinemaCameraOverride.lookAt[2]
    );
    if (cinemaCameraOverride.roll) {
      camera.rotateZ(cinemaCameraOverride.roll);
    }
    if (cinemaCameraOverride.fov != null && Math.abs(camera.fov - cinemaCameraOverride.fov) > 0.01) {
      camera.fov = cinemaCameraOverride.fov;
      camera.updateProjectionMatrix();
    }
    if (cinemaCameraOverride.hideCharacter) {
      character.root.visible = false;
    }
  }
  function setCinemaCamera(opts) {
    if (!opts) {
      cinemaCameraOverride = null;
      character.root.visible = appState !== 'title' && appState !== 'exited';
      return;
    }
    const pos = opts.pos || [camera.position.x, camera.position.y, camera.position.z];
    const look = opts.lookAt || opts.target || [0, 0, 0];
    cinemaCameraOverride = {
      pos: [Number(pos[0]), Number(pos[1]), Number(pos[2])],
      lookAt: [Number(look[0]), Number(look[1]), Number(look[2])],
      fov: opts.fov != null ? Number(opts.fov) : null,
      roll: opts.roll != null ? Number(opts.roll) : 0,
      hideCharacter: Boolean(opts.hideCharacter),
      grassLead: opts.grassLead != null ? Number(opts.grassLead) : 14.0,
    };
    applyCinemaCameraPose();
  }
  function clearCinemaCamera() {
    setCinemaCamera(null);
  }

  // Debug & Automation Handle
  window.__galoppWorld = createDebugApi({
    dom,
    camera,
    cameraRig,
    engine,
    atmosphere,
    terrain,
    roadsAndPlaces,
    realSiteElements,
    nature,
    projection,
    character,
    sleepingHorse,
    bremen2026,
    npcs,
    proCyclists,
    ecosystem,
    bicycle,
    physics,
    gameplay,
    soundscape,
    touchControls,
    weatherCtrl,
    frameStats,
    loadMs,
    getState: () => ({
      golf,
      splats,
      weatherState,
      appState,
      currentView,
      optionsOpen,
      journalOpen,
      projectorDeskOpen,
      activePlacard,
      bellCount,
      selectedMenuItemId: menuButtons[selectedMenuIdx]?.id ?? null,
    }),
    actions: {
      startExperience,
      setView,
      setBodyState,
      toggleFlashlightAction,
      jumpToMinute,
      teleportToTowerFloor,
      triggerPrimaryInteract,
      triggerFieldPhoto,
      setJournalOpen,
      mountBike,
      dismountBike,
      ringBikeBell,
      boardBus,
      alightBus,
      requestBusStop,
      validateBusTicket,
      cycleBusSeat,
      setProjectorPanelOpen,
      openPlacard,
      closePlacard,
      ensureGolfLoaded,
      applyQualityTier,
      applyRayTracingMode,
      setCinemaCamera,
      clearCinemaCamera,
    },
  });

  // -------------------------------------------------------------------------
  // Main Real-Time Loop
  // -------------------------------------------------------------------------
  let lastFrame = performance.now();
  const golfFwdTmp = new THREE.Vector3();
  const dummyCamObj = {
    position: new THREE.Vector3(),
    rotation: new THREE.Euler(),
    fov: 49,
    updateProjectionMatrix() {},
  };

  function setDoorPrompt(ctx) {
    const show = Boolean(ctx) && ctx.type !== 'dialogue' && !projectorDeskOpen && !activePlacard && !journalOpen;
    document.body.classList.toggle('has-door-prompt', show);
    if (!dom.doorPrompt) return;
    dom.doorPrompt.classList.toggle('active', show);
    if (!show) {
      lastPromptKey = '';
      return;
    }
    const key = ctx.key || 'E';
    const label = ctx.label || '';
    const sig = `${key}|${label}`;
    if (sig !== lastPromptKey) {
      lastPromptKey = sig;
      dom.doorPrompt.innerHTML = `<kbd>${escapeHtml(key)}</kbd><span>${escapeHtml(label)}</span>`;
    }
  }

  function animate(now) {
    const rawMs = Math.max(0.1, now - lastFrame);
    const rawDelta = Math.min(0.25, rawMs / 1000);
    const delta = Math.min(0.08, Math.max(0.001, rawDelta));
    lastFrame = now;
    const nowSec = now * 0.001;

    frameStats.recordFrame(rawMs);

    let playerPos = null;
    let surfaceType = 'turf';
    let mapX = physics.state.worldPos.x;
    let mapZ = physics.state.worldPos.z;
    let mapYaw = physics.state.viewYaw;
    let physicsStep = null;
    let activeInteractCtx = null;
    let trafficPreStepped = false;

    const playerLiveEarly = appState === 'playing' && currentView === 'pov';
    if (playerLiveEarly && busSystem?.isRiding()) {
      // ZERO 1-frame lag: step ecosystem, Ampeln & BSAG Bus 25 BEFORE camera & seated character update!
      ecosystem.beginFrame(delta, nowSec, {
        active: true,
        pos: physics.state.worldPos,
        yaw: physics.state.viewYaw,
        ridingBike: false,
        flashlightOn: character.isFlashlightOn(),
        sprinting: false,
      });
      roadsAndPlaces.updateTrafficSignals(ecosystem.signalState);
      bremen2026.update(delta, weatherState, camera.position, ecosystem, soundscape, physics.state.worldPos);
      trafficPreStepped = true;
    }

    if (appState === 'title' || appState === 'exited') {
      cameraRig.updateTitle(nowSec, openingCamBase, openingTargetBase, reduceMotion);
      character.update(delta, null, physics.state, camera, true, weatherState);
      playerPos = sleepingHorse.worldPosition;
    } else if (cameraRig.updateTransition(now, controls)) {
      character.update(delta, null, physics.state, camera, false, weatherState);
      playerPos = physics.state.worldPos;
    } else if (appState === 'paused') {
      character.update(delta, null, physics.state, camera, false, weatherState);
      playerPos = physics.state.worldPos;
    } else if (currentView === 'pov') {
      if (isFreeLookBlocked()) autoWalk = false;
      if (!isFreeLookBlocked()) {
        if (document.pointerLockElement !== dom.canvas && Math.abs(hoverEdgeTurn) > 0.005) {
          physics.state.yaw += hoverEdgeTurn * 2.25 * delta;
          lastLookInputMs = now;
        }
        // Smooth keyboard camera look when holding WASD + Arrow keys (useful when OS DWT suppresses trackpad while typing!)
        const wasdHeld =
          movementKeys.has('KeyW') ||
          movementKeys.has('KeyS') ||
          movementKeys.has('KeyA') ||
          movementKeys.has('KeyD');
        if (wasdHeld) {
          const arrowYaw = (movementKeys.has('ArrowLeft') ? 1 : 0) - (movementKeys.has('ArrowRight') ? 1 : 0);
          const arrowPitch = (movementKeys.has('ArrowUp') ? 1 : 0) - (movementKeys.has('ArrowDown') ? 1 : 0);
          if (arrowYaw !== 0) {
            physics.state.yaw += arrowYaw * 2.1 * delta;
            lastLookInputMs = now;
          }
          if (arrowPitch !== 0) {
            physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch + arrowPitch * 1.35 * delta, -0.68, 0.56);
            lastLookInputMs = now;
          }
        }
      }
      const isThird = character.getCameraMode() === 'third';
      // Always step physics against dummyCamObj so cameraRig.updateFirstPerson owns 1st-person
      // FOV, head-stabilized roll, and projection updates with zero per-frame fight or double-roll.
      const stepCam = dummyCamObj;
      const touchMove = touchControls.getMoveInput();
      const analogMove =
        touchMove.active && !activePlacard && !projectorDeskOpen && !journalOpen
          ? { forward: touchMove.forward, strafe: touchMove.right, sprint: touchMove.sprint }
          : autoWalk && !isFreeLookBlocked()
            ? { forward: 1, strafe: 0, sprint: movementKeys.has('ShiftLeft') || movementKeys.has('ShiftRight') }
            : null;

      const isRidingBus = Boolean(busSystem?.isRiding());
      let liveBusPose = null;
      if (isRidingBus) {
        liveBusPose = busSystem.getPassengerPose();
        busSystem.setInteriorWindowClarity(character.getCameraMode() === 'first');
        // Gently turn passenger gaze along bus curves & Vahrer Str. / Hinter dem Rennplatz turnarounds
        const dBusYaw = wrapAngleDiff(lastBusYaw, liveBusPose.busYaw);
        lastBusYaw = liveBusPose.busYaw;
        if (Math.abs(dBusYaw) < 0.8) {
          physics.state.yaw += dBusYaw;
          physics.state.viewYaw += dBusYaw;
        }
        syncBusHudVisibility(true);
        syncBusHud(liveBusPose);
      }

      const pov = physics.step(
        delta,
        movementKeys,
        stepCam,
        weatherState,
        reduceMotion,
        (surface, runMix) => {
          soundscape.triggerFootstep(surface, runMix);
        },
        analogMove,
        liveBusPose
      );
      physicsStep = pov;

      if (isRidingBus && liveBusPose) {
        character.setRidingBus(true, liveBusPose);
      } else {
        if (!isThird) {
          camera.position.copy(pov.eyePos);
          camera.rotation.set(physics.state.viewPitch, physics.state.viewYaw, 0, 'YXZ');
        }
        if (bicycle.isRiding()) {
          // Update bicycle physics/sway/world-matrices BEFORE character IK for zero 1-frame lag!
          bicycle.update(delta, nowSec, pov.worldPos, pov, weatherState);
          character.setRidingBike(true, pov, bicycle.getActiveBikeKinematics());
          if (dom.bikeSpeedVal) {
            dom.bikeSpeedVal.textContent = (Math.abs(pov.bikeSpeed || 0) * 3.6).toFixed(1);
          }
          const driftHudOn = (pov.bikeDriftMix || 0) > 0.18;
          if (dom.bikeHud) dom.bikeHud.classList.toggle('drifting', driftHudOn);
          if (dom.bikeDriftBadge) dom.bikeDriftBadge.hidden = !driftHudOn;
        }
      }

      // Populate zero-allocation directorial blocking context (live horse, Bus 25, nearest NPC & look idle)
      blockingContext.horsePos = sleepingHorse.isLoaded() ? sleepingHorse.worldPosition : null;
      blockingContext.busPos = null;
      if (busSystem?.buses?.length) {
        let bestBusDistSq = 34 * 34;
        for (let i = 0; i < busSystem.buses.length; i++) {
          const b = busSystem.buses[i];
          const dx = b.x - pov.worldPos.x;
          const dz = b.z - pov.worldPos.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestBusDistSq) {
            bestBusDistSq = d2;
            tmpBlockingBusPos.set(b.x, b.y, b.z);
            blockingContext.busPos = tmpBlockingBusPos;
          }
        }
      }
      blockingContext.npcPos = null;
      if (npcs.namedNpcs?.length) {
        let bestNpcDistSq = 17 * 17;
        for (let i = 0; i < npcs.namedNpcs.length; i++) {
          const n = npcs.namedNpcs[i];
          const gp = n.group?.position;
          if (!gp || n.group.visible === false) continue;
          const dx = gp.x - pov.worldPos.x;
          const dz = gp.z - pov.worldPos.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestNpcDistSq && d2 > 4.0) {
            bestNpcDistSq = d2;
            tmpBlockingNpcPos.copy(gp);
            blockingContext.npcPos = tmpBlockingNpcPos;
          }
        }
      }
      blockingContext.lookIdleSec = Math.max(0, (now - lastLookInputMs) * 0.001);

      character.update(delta, pov, physics.state, camera, false, weatherState, {
        dialogueTargetPos: gameplay.getActiveDialogueTarget(),
        blockingContext,
      });
      maybeShowNightHint();
      playerPos = pov.worldPos;
      surfaceType = pov.surfaceType;
      mapX = pov.worldPos.x;
      mapZ = pov.worldPos.z;
      mapYaw = physics.state.viewYaw;

      if (pov.speed > 0.1) {
        projection.injectMotion(THREE.MathUtils.lerp(0.35, 1, Math.min(1, pov.speed / 6.4)));
      }
      if (isRidingBus) {
        activeInteractCtx = null;
      } else {
        const nearDoor = physics.nearestRearDoor();
        activeInteractCtx = gameplay.getInteractionContext(pov.worldPos, nearDoor, {
          placardOpen: Boolean(activePlacard),
          ridingBike: bicycle.isRiding(),
          ridingBus: false,
          playerFootY: pov.worldPos.y - 0.90,
        });
        if (!activeInteractCtx && !bicycle.isRiding() && !pov.vaulting && physics.getNearbyVaultableFence()) {
          activeInteractCtx = {
            type: 'vault',
            key: t('prompt.spaceKey'),
            label: t('prompt.jumpFence'),
          };
        }
      }
      setDoorPrompt(activeInteractCtx);
    } else if (currentView === 'golf') {
      if (golf) {
        golf.update(delta, nowSec, weatherState, camera, movementKeys);
        const snap = golf.getSnapshot();
        const cursorPct = THREE.MathUtils.clamp(17.5 + snap.swingCursor * 76, 2, 98);
        if (dom.golfSwingCursor) dom.golfSwingCursor.style.left = `${cursorPct}%`;
        const fillAmt =
          snap.phase === 'power'
            ? snap.swingCursor
            : snap.phase === 'accuracy' || snap.phase === 'swingAnim'
              ? snap.lockedPower
              : 0;
        if (dom.golfPowerFill) dom.golfPowerFill.style.width = `${Math.max(0, Math.min(82, fillAmt * 76))}%`;
        if (snap.phase === 'flight' || snap.phase === 'swingAnim') {
          dom.golfCarry.textContent = snap.telemetry.carryM > 0 ? `${snap.telemetry.carryM} m` : '—';
          dom.golfTotal.textContent = `${snap.telemetry.totalM} m`;
          dom.golfApex.textContent = `${snap.telemetry.apexM.toFixed(1)} m`;
          dom.golfBallSpeed.textContent = `${snap.telemetry.ballSpeedKmh} km/h`;
          dom.golfSpin.textContent = `${snap.telemetry.spinRpm}`;
          dom.golfDistPin.textContent =
            snap.distToPinM < 20 ? `${snap.distToPinM.toFixed(1)} m` : `${Math.round(snap.distToPinM)} m`;
        }
        const ball = golf.getBallPhysicsState();
        mapX = ball?.pos?.x ?? camera.position.x;
        mapZ = ball?.pos?.z ?? camera.position.z;
      } else {
        mapX = camera.position.x;
        mapZ = camera.position.z;
      }
      camera.getWorldDirection(golfFwdTmp);
      mapYaw = Math.atan2(-golfFwdTmp.x, -golfFwdTmp.z);
    } else {
      golf?.update(delta, nowSec, weatherState, camera, null);
      if (controls.enabled) controls.update();
      character.update(delta, null, physics.state, camera, false, weatherState);
      mapX = controls.target.x;
      mapZ = controls.target.z;
      camera.getWorldDirection(golfFwdTmp);
      mapYaw = Math.atan2(-golfFwdTmp.x, -golfFwdTmp.z);
    }

    const distToTower = Math.hypot(
      physics.state.worldPos.x - TOWER_POSITION.x,
      physics.state.worldPos.z - TOWER_POSITION.z
    );
    const isInsideTower =
      appState === 'playing' &&
      (currentView === 'projector' || surfaceType === 'concrete_interior' || distToTower < 7);

    // Show/hide Projector Desk floating pill when in projector view or near/inside tower
    const showDeckBtn =
      appState === 'playing' &&
      (currentView === 'projector' || isInsideTower || projectorDeskOpen) &&
      currentView !== 'golf';
    if (dom.projectorDeckBtn) {
      dom.projectorDeckBtn.hidden = !showDeckBtn;
      dom.projectorDeckBtn.classList.toggle('active', showDeckBtn);
    }

    weatherCtrl.tick(delta);
    architecture.updateDoors(delta);
    realSiteElements.update(delta, nowSec, weatherState);

    // Step shared living ecosystem blackboard BEFORE vehicles, NPCs, cyclists, wildlife & sleeping horse!
    const playerLive = appState === 'playing' && currentView === 'pov';
    if (!trafficPreStepped) {
      ecosystem.beginFrame(delta, nowSec, {
        active: playerLive,
        pos: physics.state.worldPos,
        yaw: physics.state.viewYaw,
        ridingBike: bicycle.isRiding(),
        flashlightOn: character.isFlashlightOn(),
        sprinting: Boolean(physicsStep?.sprinting || (physicsStep?.speed || 0) > 3.6),
      });
      roadsAndPlaces.updateTrafficSignals(ecosystem.signalState);
      bremen2026.update(
        delta,
        weatherState,
        camera.position,
        ecosystem,
        soundscape,
        playerLive ? physics.state.worldPos : null
      );
    }
    if (cinemaCameraOverride) {
      applyCinemaCameraPose();
    }

    npcs.update(
      delta,
      nowSec,
      appState === 'playing' ? physics.state.worldPos : null,
      weatherState,
      camera.position,
      ecosystem,
      soundscape,
      sleepingHorse.worldPosition
    );
    proCyclists.update(
      delta,
      nowSec,
      appState === 'playing' ? physics.state.worldPos : null,
      weatherState,
      camera.position,
      ecosystem,
      soundscape
    );
    sleepingHorse.update(nowSec, weatherState, camera.position, ecosystem);
    if (!bicycle.isRiding() || currentView !== 'pov' || appState !== 'playing') {
      bicycle.update(delta, nowSec, appState === 'playing' ? physics.state.worldPos : null, physicsStep, weatherState);
    }
    gameplay.update(nowSec, appState === 'playing' ? physics.state.worldPos : null);
    atmosphere.update(delta, weatherState);
    let grassAnchorPos = null;
    if (cinemaCameraOverride) {
      const dx = cinemaCameraOverride.lookAt[0] - cinemaCameraOverride.pos[0];
      const dz = cinemaCameraOverride.lookAt[2] - cinemaCameraOverride.pos[2];
      const len = Math.hypot(dx, dz) || 1;
      const lead = Math.min(cinemaCameraOverride.grassLead ?? 14.0, len * 0.45);
      cinemaGrassAnchor.set(
        cinemaCameraOverride.pos[0] + (dx / len) * lead,
        cinemaCameraOverride.pos[1],
        cinemaCameraOverride.pos[2] + (dz / len) * lead
      );
      grassAnchorPos = cinemaGrassAnchor;
    } else if (playerPos) {
      // Lead streaming hero grass ring forward along camera sightline so 20+ m ahead stays unbroken without popping
      camera.getWorldDirection(grassCamFwd);
      const hLen = Math.hypot(grassCamFwd.x, grassCamFwd.z) || 1;
      const isFirstPerson = character.getCameraMode() === 'first';
      const speedBoost = Math.min(1.8, Math.abs(physicsStep?.speed || 0) * 0.28);
      const leadDist = (isFirstPerson ? 7.6 : 5.2) + speedBoost;
      grassLeadAnchor.set(
        playerPos.x + (grassCamFwd.x / hLen) * leadDist,
        playerPos.y,
        playerPos.z + (grassCamFwd.z / hLen) * leadDist
      );
      grassAnchorPos = grassLeadAnchor;
    } else if (camera.position.y < 36) {
      camera.getWorldDirection(grassCamFwd);
      const hLen = Math.hypot(grassCamFwd.x, grassCamFwd.z) || 1;
      grassLeadAnchor.set(
        camera.position.x + (grassCamFwd.x / hLen) * 8.0,
        camera.position.y,
        camera.position.z + (grassCamFwd.z / hLen) * 8.0
      );
      grassAnchorPos = grassLeadAnchor;
    }

    const actorVisibleAndLive = Boolean(
      playerPos &&
      appState === 'playing' &&
      currentView === 'pov' &&
      !(cinemaCameraOverride && cinemaCameraOverride.hideCharacter) &&
      !bremen2026.busSystem?.isRiding()
    );
    grassActorMotion.active = actorVisibleAndLive;
    if (actorVisibleAndLive) {
      grassActorMotion.x = playerPos.x;
      grassActorMotion.y = playerPos.y - 0.90;
      grassActorMotion.z = playerPos.z;
      grassActorMotion.speed = bicycle.isRiding()
        ? Math.abs(physicsStep?.bikeSpeed || 0)
        : Math.abs(physicsStep?.speed || 0);
      grassActorMotion.grounded = Boolean(physics.state.grounded) && !physics.state.vaulting;
      grassActorMotion.ridingBike = bicycle.isRiding();
      grassActorMotion.drifting = Boolean(physics.state.bikeDrifting);
      grassActorMotion.sprinting = Boolean(physicsStep?.sprinting || grassActorMotion.speed > 3.2);
    }

    nature.update(
      delta,
      nowSec,
      weatherState,
      camera.position,
      grassAnchorPos,
      golf ? golf.getBallPhysicsState() : null,
      ecosystem,
      soundscape,
      grassActorMotion
    );

    const projRes = projection.update(delta, now, isInsideTower);

    const npcSnap = npcs.getAudioSnapshot(camera.position);
    const proSnap = proCyclists.getAudioSnapshot(camera.position);
    if (proSnap.nearestCyclist && (!npcSnap.nearestCyclist || proSnap.nearestCyclist.dist < npcSnap.nearestCyclist.dist)) {
      npcSnap.nearestCyclist = proSnap.nearestCyclist;
    }

    const spatialCtx = {
      camera,
      bremen2026Snap: bremen2026.getAudioSnapshot(camera.position),
      npcSnap,
      natureSnap: nature.getAudioSnapshot(camera.position),
      projectionState: projRes,
      sleepingHorsePos: sleepingHorse.worldPosition,
      playerBikeSpeed: bicycle.isRiding() ? Math.abs(physicsStep?.bikeSpeed || 0) : 0,
      playerBikeDrift: bicycle.isRiding() ? (physicsStep?.bikeDriftMix || 0) : 0,
    };
    soundscape.update(nowSec, weatherState, surfaceType, spatialCtx);

    touchControls.setContext({
      appState,
      view: currentView,
      overlayOpen: Boolean(
        optionsOpen || journalOpen || projectorDeskOpen || activePlacard || gameplay.isDialogueOpen()
      ),
      interactContext: activeInteractCtx?.type === 'vault' || activeInteractCtx?.type === 'bus-wait' ? null : activeInteractCtx,
      bikeActive: bicycle.isRiding(),
      busActive: Boolean(busSystem?.isRiding()),
      flashlightOn: character.isFlashlightOn(),
    });

    if (appState === 'playing') {
      minimap.update(mapX, mapZ, mapYaw, gameplay.getMapMarkers(), {
        playerMode: busSystem?.isRiding() ? 'bus' : bicycle.isRiding() ? 'bike' : 'foot',
      });
    }

    if (cinemaCameraOverride) {
      applyCinemaCameraPose();
    }

    engine.render();
  }

  engine.renderer.setAnimationLoop(animate);
}

bootstrap().catch((err) => {
  console.error('Galopprennbahn WebGPU bootstrap failed:', err);
  if (dom.loadingText) {
    dom.loadingText.textContent = `Could not start world: ${err.message}`;
  }
});
