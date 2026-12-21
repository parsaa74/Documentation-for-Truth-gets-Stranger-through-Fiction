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
import { createBicycleSystem } from './world/bicycle.js';
import { createGameplaySystem } from './game/gameplay.js';
import { getLang, setLang, onLangChange, t } from './game/i18n.js';
import { createPhysicsWorld } from './physics/worldPhysics.js';
import { createSoundscape } from './audio/soundscape.js';
import { createMinimap } from './ui/minimap.js';
import { createTouchControls } from './ui/touchControls.js';

const dom = {
  canvas: document.querySelector('#scene'),
  openingCurtain: document.querySelector('#openingCurtain'),
  loadingText: document.querySelector('#loadingText'),
  titleMenu: document.querySelector('#titleMenu'),
  titleLangEn: document.querySelector('#titleLangEn'),
  titleLangDe: document.querySelector('#titleLangDe'),
  btnStart: document.querySelector('#btnStart'),
  btnOptions: document.querySelector('#btnOptions'),
  btnExit: document.querySelector('#btnExit'),
  btnReturnField: document.querySelector('#btnReturnField'),
  optionsSheet: document.querySelector('#optionsSheet'),
  btnCloseOptions: document.querySelector('#btnCloseOptions'),
  optLang: document.querySelector('#optLang'),
  optLangLabel: document.querySelector('#optLangLabel'),
  optCameraMode: document.querySelector('#optCameraMode'),
  optActivity: document.querySelector('#optActivity'),
  optTouchControls: document.querySelector('#optTouchControls'),
  audioToggle: document.querySelector('#audioToggle'),
  audioMaster: document.querySelector('#audioMaster'),
  audioMasterOut: document.querySelector('#audioMasterOut'),
  audioAmbience: document.querySelector('#audioAmbience'),
  audioAmbienceOut: document.querySelector('#audioAmbienceOut'),
  audioSfx: document.querySelector('#audioSfx'),
  audioSfxOut: document.querySelector('#audioSfxOut'),
  audioVoices: document.querySelector('#audioVoices'),
  audioVoicesOut: document.querySelector('#audioVoicesOut'),
  audioVoicesLabel: document.querySelector('#audioVoicesLabel'),
  flashlightToggle: document.querySelector('#flashlightToggle'),
  presetDay: document.querySelector('#presetDay'),
  presetDusk: document.querySelector('#presetDusk'),
  presetNight: document.querySelector('#presetNight'),
  modeExhibition: document.querySelector('#modeExhibition'),
  modeLive: document.querySelector('#modeLive'),
  seasonLabel: document.querySelector('#seasonLabel'),
  seasonAuto: document.querySelector('#seasonAuto'),
  seasonSpring: document.querySelector('#seasonSpring'),
  seasonSummer: document.querySelector('#seasonSummer'),
  seasonAutumn: document.querySelector('#seasonAutumn'),
  seasonWinter: document.querySelector('#seasonWinter'),
  timeScrubberWrap: document.querySelector('#timeScrubberWrap'),
  eveningTime: document.querySelector('#eveningTime'),
  eveningTimeLabel: document.querySelector('#eveningTimeLabel'),
  weatherPreset: document.querySelector('#weatherPreset'),
  dynamicWeatherToggle: document.querySelector('#dynamicWeatherToggle'),
  weatherSummary: document.querySelector('#weatherSummary'),
  qualityTier: document.querySelector('#qualityTier'),
  gridToggle: document.querySelector('#gridToggle'),
  splatFileInput: document.querySelector('#splatFileInput'),
  splatStatus: document.querySelector('#splatStatus'),
  doorPrompt: document.querySelector('#doorPrompt'),
  nightHint: document.querySelector('#nightHint'),
  fieldToast: document.querySelector('#fieldToast'),
  shutterFlash: document.querySelector('#shutterFlash'),
  dialogueBox: document.querySelector('#dialogueBox'),
  dialogueSpeaker: document.querySelector('#dialogueSpeaker'),
  dialogueRole: document.querySelector('#dialogueRole'),
  dialogueText: document.querySelector('#dialogueText'),
  dialoguePage: document.querySelector('#dialoguePage'),
  journalSheet: document.querySelector('#journalSheet'),
  btnCloseJournal: document.querySelector('#btnCloseJournal'),
  journalSummary: document.querySelector('#journalSummary'),
  journalProgressFill: document.querySelector('#journalProgressFill'),
  journalQuestBadge: document.querySelector('#journalQuestBadge'),
  journalQuestTitle: document.querySelector('#journalQuestTitle'),
  journalQuestStage: document.querySelector('#journalQuestStage'),
  journalQuestSteps: document.querySelector('#journalQuestSteps'),
  journalLandmarks: document.querySelector('#journalLandmarks'),
  journalNpcs: document.querySelector('#journalNpcs'),
  journalPhotos: document.querySelector('#journalPhotos'),
  btnResetJournal: document.querySelector('#btnResetJournal'),
  projectorDeckBtn: document.querySelector('#projectorDeckBtn'),
  projectorPanel: document.querySelector('#projectorPanel'),
  projFloor0: document.querySelector('#projFloor0'),
  projFloor1: document.querySelector('#projFloor1'),
  projFloor2: document.querySelector('#projFloor2'),
  projModeReactive: document.querySelector('#projModeReactive'),
  projModeSynced: document.querySelector('#projModeSynced'),
  projModeFreeze: document.querySelector('#projModeFreeze'),
  projSpeed: document.querySelector('#projSpeed'),
  projSpeedOut: document.querySelector('#projSpeedOut'),
  projDesync: document.querySelector('#projDesync'),
  projDesyncOut: document.querySelector('#projDesyncOut'),
  projScrub: document.querySelector('#projScrub'),
  projScrubOut: document.querySelector('#projScrubOut'),
  projGridToggle: document.querySelector('#projGridToggle'),
  projResetBtn: document.querySelector('#projResetBtn'),
  btnCloseProjector: document.querySelector('#btnCloseProjector'),
  placardModal: document.querySelector('#placardModal'),
  placardFloor: document.querySelector('#placardFloor'),
  placardTitle: document.querySelector('#placardTitle'),
  placardSubtitle: document.querySelector('#placardSubtitle'),
  placardBody: document.querySelector('#placardBody'),
  btnClosePlacard: document.querySelector('#btnClosePlacard'),
  bikeHud: document.querySelector('#bikeHud'),
  bikeSpeedVal: document.querySelector('#bikeSpeedVal'),
  dropOverlay: document.querySelector('#dropOverlay'),
  minimapBtn: document.querySelector('#minimapBtn'),
  minimapCanvas: document.querySelector('#minimapCanvas'),
  minimapLocation: document.querySelector('#minimapLocation'),
  golfHud: document.querySelector('#golfHud'),
  golfHoleLabel: document.querySelector('#golfHoleLabel'),
  golfHoleMeta: document.querySelector('#golfHoleMeta'),
  golfRoundScore: document.querySelector('#golfRoundScore'),
  golfPrevHole: document.querySelector('#golfPrevHole'),
  golfNextHole: document.querySelector('#golfNextHole'),
  golfModeCourse: document.querySelector('#golfModeCourse'),
  golfModeRange: document.querySelector('#golfModeRange'),
  golfScoutBtn: document.querySelector('#golfScoutBtn'),
  golfCardBtn: document.querySelector('#golfCardBtn'),
  golfExitBtn: document.querySelector('#golfExitBtn'),
  golfBanner: document.querySelector('#golfBanner'),
  golfBannerTitle: document.querySelector('#golfBannerTitle'),
  golfBannerSub: document.querySelector('#golfBannerSub'),
  golfDistPin: document.querySelector('#golfDistPin'),
  golfLie: document.querySelector('#golfLie'),
  golfWindArrow: document.querySelector('#golfWindArrow'),
  golfWindVal: document.querySelector('#golfWindVal'),
  golfCarry: document.querySelector('#golfCarry'),
  golfTotal: document.querySelector('#golfTotal'),
  golfApex: document.querySelector('#golfApex'),
  golfBallSpeed: document.querySelector('#golfBallSpeed'),
  golfSpin: document.querySelector('#golfSpin'),
  golfPowerFill: document.querySelector('#golfPowerFill'),
  golfTargetTick: document.querySelector('#golfTargetTick'),
  golfSwingCursor: document.querySelector('#golfSwingCursor'),
  golfSwingBtn: document.querySelector('#golfSwingBtn'),
  golfClubPrev: document.querySelector('#golfClubPrev'),
  golfClubNext: document.querySelector('#golfClubNext'),
  golfClubName: document.querySelector('#golfClubName'),
  golfClubCarry: document.querySelector('#golfClubCarry'),
  golfShapeButtons: Array.from(document.querySelectorAll('[data-shape]')),
  golfLoftButtons: Array.from(document.querySelectorAll('[data-loft]')),
  golfScorecard: document.querySelector('#golfScorecard'),
  golfScoreRows: document.querySelector('#golfScoreRows'),
  golfResetRound: document.querySelector('#golfResetRound'),
  golfCloseCard: document.querySelector('#golfCloseCard'),
};

function ease(t) {
  return t * t * (3 - 2 * t);
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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
  controls.dampingFactor = 0.06;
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
  });

  // 3. Surveyed Bremen DGM1 Terrain + Weather Puddles + Real OSM Ponds
  if (dom.loadingText) dom.loadingText.textContent = 'Loading Bremen DGM1 terrain & orthophoto';
  const terrain = await createTerrainSystem(scene, engine.renderer, null);

  // 4. Rebuilt Photo-Grounded Roads, Bremen Red-Brick Cycleways, Bus 25, Führring, Stables & Places
  const roadsAndPlaces = createRoadsAndPlacesSystem(scene, terrain, { deferAssets: isTitleInitial });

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
  const character = createCharacterSystem(scene, terrain, engine.renderer, { deferModel: isTitleInitial });

  // 8B. Calm Sleeping Black Thoroughbred (`sleeping-horse.glb`, Running Thunder opening tableau!)
  const sleepingHorse = createSleepingHorseSystem(scene, terrain, engine.renderer);

  // 8C. Modern 2026 Bremen Vehicles, Live Ludwig-Roselius-Allee Traffic, BSAG eCitaro Bus 25 & Streetscape
  const bremen2026 = createBremen2026System(scene, terrain, terrain.natureData, { deferAssets: isTitleInitial });

  // 8D. Living 2026 Bremen NPCs (5 named interactive locals, joggers, dog walker, red-brick cycleway cyclists)
  const npcs = createNpcSystem(scene, terrain, terrain.natureData, { deferAssets: isTitleInitial });

  // 8E. Rideable Bremen E-Bicycles (3 stations + kickstand + dusk StVZO lighting)
  const bicycle = createBicycleSystem(scene, terrain, { deferAssets: isTitleInitial });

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
    return combinedDynamicObstacles;
  });

  // 10. Procedural Weather-Coupled Spatial WebAudio (HRTF beds, footsteps, thunder, bike, tower projectors)
  const soundscape = createSoundscape();
  atmosphere.onLightning(({ intensity, distM, delaySec }) => {
    soundscape.triggerThunder(intensity, distM, delaySec);
  });

  // 11. Live Lower-Right Georeferenced Minimap
  const minimap = createMinimap(dom.minimapCanvas, dom.minimapLocation, terrain.natureData);
  dom.minimapBtn?.addEventListener('click', () => minimap.toggleZoom());

  // Centralized Render Quality Tier Controller
  function applyQualityTier(tier) {
    const resolved = ['balanced', 'high', 'ultra'].includes(tier) ? tier : 'high';
    engine.setTier(resolved);
    const activeTier = engine.tier;
    if (dom.qualityTier && dom.qualityTier.value !== activeTier) {
      dom.qualityTier.value = activeTier;
    }
    nature.setQualityTier(activeTier);
    npcs.setQualityTier(activeTier);
    bremen2026.setQualityTier(activeTier);
    character.setQualityTier(activeTier);
    return activeTier;
  }
  applyQualityTier(initialTier);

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
    if (!dom.golfHud || !snap) return;
    if (snap.playMode === 'range') {
      dom.golfHoleLabel.textContent = 'Covered Driving Range';
      dom.golfHoleMeta.textContent = `Shot #${snap.strokeCount} · Targets 50–200 m`;
    } else {
      dom.golfHoleLabel.textContent = `Hole ${snap.hole.number} · ${snap.hole.name}`;
      dom.golfHoleMeta.textContent = `Par ${snap.hole.par} · ${snap.holeDistanceM} m · Stroke ${snap.strokeCount}`;
    }
    dom.golfRoundScore.textContent = golfFormatScoreToPar(snap.scoreToPar);
    dom.golfModeCourse.classList.toggle('active', snap.playMode === 'course');
    dom.golfModeRange.classList.toggle('active', snap.playMode === 'range');
    dom.golfScoutBtn.classList.toggle('active', snap.scoutMode);

    dom.golfBanner.classList.toggle('active', Boolean(snap.bannerText));
    if (snap.bannerText) {
      dom.golfBannerTitle.textContent = snap.bannerText;
      dom.golfBannerSub.textContent = snap.bannerSub || '';
    }

    dom.golfDistPin.textContent =
      snap.distToPinM < 20 ? `${snap.distToPinM.toFixed(1)} m` : `${Math.round(snap.distToPinM)} m`;
    dom.golfLie.textContent = snap.lie;
    dom.golfWindVal.textContent = `${snap.windSpeedKmh} km/h ${snap.windCardinal}`;
    dom.golfWindArrow.style.transform = `rotate(${snap.windRelativeDeg}deg)`;

    const t = snap.telemetry;
    dom.golfCarry.textContent = t.carryM > 0 ? `${t.carryM} m` : '—';
    dom.golfTotal.textContent = t.totalM > 0 ? `${t.totalM} m` : '—';
    dom.golfApex.textContent = t.apexM > 0 ? `${t.apexM.toFixed(1)} m` : '—';
    dom.golfBallSpeed.textContent = t.ballSpeedKmh > 0 ? `${t.ballSpeedKmh} km/h` : '—';
    dom.golfSpin.textContent = t.spinRpm > 0 ? `${t.spinRpm}` : '—';

    dom.golfClubName.textContent = `${snap.club.id} · ${snap.club.name}`;
    dom.golfClubCarry.textContent = snap.club.putter
      ? `Max roll ~${snap.club.carryM} m · DGM1 break`
      : `Carry ~${snap.club.carryM} m · ${snap.club.loftDeg}°`;

    dom.golfShapeButtons.forEach((b) => b.classList.toggle('active', Number(b.dataset.shape) === snap.shotShape));
    dom.golfLoftButtons.forEach((b) => b.classList.toggle('active', Number(b.dataset.loft) === snap.loftBias));

    const targetPct = 17.5 + Math.min(1.05, snap.targetPower) * 76;
    dom.golfTargetTick.style.left = `${targetPct}%`;

    if (snap.phase === 'idle') dom.golfSwingBtn.textContent = 'Swing (Space)';
    else if (snap.phase === 'power') dom.golfSwingBtn.textContent = 'Lock Power';
    else if (snap.phase === 'accuracy') dom.golfSwingBtn.textContent = 'Strike!';
    else if (snap.phase === 'flight') dom.golfSwingBtn.textContent = 'Fast-Fwd';
    else if (snap.phase === 'holeOut') dom.golfSwingBtn.textContent = 'Next Hole';

    if (dom.golfScoreRows && golfHoles && golfHoleDistanceMeters) {
      dom.golfScoreRows.innerHTML = snap.scorecard
        .map((row, idx) => {
          const dist = golfHoleDistanceMeters(golfHoles[idx]);
          const cur = snap.playMode === 'course' && idx === snap.holeIndex ? ' class="current"' : '';
          return `<tr data-hole="${idx}"${cur}><td>${row.hole}</td><td>${row.name}</td><td>${row.par}</td><td>${dist} m</td><td>${row.strokes ?? '—'}</td></tr>`;
        })
        .join('');
    }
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
    if (!dom.dialogueBox) return;
    const isOpen = Boolean(dlg?.open);
    dom.dialogueBox.classList.toggle('open', isOpen);
    dom.dialogueBox.setAttribute('aria-hidden', String(!isOpen));
    if (!isOpen) return;
    if (dom.dialogueSpeaker) dom.dialogueSpeaker.textContent = dlg.speaker;
    if (dom.dialogueRole) dom.dialogueRole.textContent = dlg.role;
    if (dom.dialogueText) dom.dialogueText.textContent = dlg.text;
    if (dom.dialoguePage) dom.dialoguePage.textContent = `${dlg.page} / ${dlg.total}`;
  }

  function renderJournal(snap) {
    const data = snap || gameplay?.getJournalSnapshot?.();
    if (!data || !dom.journalSummary || !dom.journalLandmarks || !dom.journalNpcs || !dom.journalPhotos) return;
    dom.journalSummary.textContent = t('journal.summary', {
      discovered: data.discoveredCount,
      totalLandmarks: data.totalLandmarks,
      met: data.metCount,
      totalNpcs: data.totalNpcs,
    });

    const q = data.quest;
    if (dom.journalProgressFill) {
      const totalItems =
        data.totalLandmarks + data.totalNpcs + (q?.totalStages || 0);
      const doneItems =
        data.discoveredCount + data.metCount + (q?.completedStages?.length || 0);
      const pct = totalItems > 0 ? Math.min(100, (doneItems / totalItems) * 100) : 0;
      dom.journalProgressFill.style.width = `${pct.toFixed(1)}%`;
    }

    if (q) {
      if (dom.journalQuestBadge) {
        dom.journalQuestBadge.textContent = q.completed ? t('journal.archiveComplete') : q.title;
      }
      if (dom.journalQuestTitle) {
        dom.journalQuestTitle.textContent = q.completed
          ? q.completionTitle
          : q.activeStage?.title || q.title;
      }
      if (dom.journalQuestStage) {
        dom.journalQuestStage.textContent = q.completed
          ? `${q.totalStages} / ${q.totalStages}`
          : t('journal.stageProgress', { stage: q.stageIndex + 1, total: q.totalStages });
      }
      if (dom.journalQuestSteps) {
        const stepsHtml = q.completed
          ? q.stages
              .map(
                (st) =>
                  `<li class="done"><strong>✓ ${escapeHtml(st.title)}</strong></li>`
              )
              .join('')
          : (q.activeStage?.objectives || [])
              .map(
                (obj) =>
                  `<li class="${obj.done ? 'done' : ''}"><span>${obj.done ? '✓ ' : '◇ '}${escapeHtml(obj.label)}</span></li>`
              )
              .join('');
        dom.journalQuestSteps.innerHTML = stepsHtml;
      }
    }

    dom.journalLandmarks.innerHTML = data.landmarks
      .map(
        (lm) =>
          `<li class="${lm.discovered ? 'done' : ''}"><strong>${lm.discovered ? '✓ ' : '◇ '}${escapeHtml(lm.title)}</strong><span>${escapeHtml(lm.discovered ? lm.note : lm.subtitle)}</span></li>`
      )
      .join('');
    dom.journalNpcs.innerHTML = data.npcs
      .map(
        (n) =>
          `<li class="${n.met ? 'done' : ''}"><strong>${n.met ? '✓ ' : '○ '}${escapeHtml(n.name)}</strong><span>${escapeHtml(n.role)}</span></li>`
      )
      .join('');
    if (!data.photos.length) {
      dom.journalPhotos.innerHTML = `<p class="journal-empty">${escapeHtml(t('journal.noPhotos'))}</p>`;
    } else {
      dom.journalPhotos.innerHTML = data.photos
        .filter((p) => p.dataUrl)
        .map(
          (p) =>
            `<figure class="journal-photo-card"><img src="${p.dataUrl}" alt="${escapeHtml(p.title)}"><figcaption>${escapeHtml(p.title)}</figcaption></figure>`
        )
        .join('');
    }
  }

  function syncProjectorPanelUi(cs) {
    if (!cs) return;
    const floorBtns = [dom.projFloor0, dom.projFloor1, dom.projFloor2];
    floorBtns.forEach((btn, idx) => {
      if (!btn) return;
      const on = Boolean(cs.floorsEnabled[idx]);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });

    const modeMap = [
      [dom.projModeReactive, 'reactive'],
      [dom.projModeSynced, 'synced'],
      [dom.projModeFreeze, 'freeze'],
    ];
    modeMap.forEach(([btn, mode]) => {
      if (!btn) return;
      const active = cs.mode === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    if (dom.projSpeed) dom.projSpeed.value = String(cs.speedScale);
    if (dom.projSpeedOut) dom.projSpeedOut.textContent = `${cs.speedScale.toFixed(2)}×`;
    if (dom.projDesync) dom.projDesync.value = String(cs.desyncAmount);
    if (dom.projDesyncOut) dom.projDesyncOut.textContent = `${Math.round(cs.desyncAmount * 100)}%`;
    if (dom.projScrub) dom.projScrub.value = String(cs.scrubPhase);
    if (dom.projScrubOut) dom.projScrubOut.textContent = `${Math.round(cs.scrubPhase * 100)}%`;

    architecture.updateConsoleLeds({
      ...cs,
      paused: cs.mode === 'freeze',
      floorEnabled: cs.floorsEnabled,
      speed: cs.speedScale,
    });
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

  function mountBike(stationIndexOrTarget = null) {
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

    const gy = terrain.sampleTerrainHeight(mounted.position.x, mounted.position.z);
    const eye = new THREE.Vector3(mounted.position.x, gy + 1.72, mounted.position.z);
    const fwdX = Math.sin(mounted.yaw);
    const fwdZ = Math.cos(mounted.yaw);
    const look = new THREE.Vector3(mounted.position.x + fwdX * 12, gy + 1.62, mounted.position.z + fwdZ * 12);
    physics.teleportEye(eye, look);
    physics.setLocomotionMode('bike', mounted.yaw);
    character.setRidingBike(true, {
      bikeHeading: mounted.yaw,
      bikeSpeed: 0,
      bikeLean: 0,
      bikeSteer: 0,
    });
    character.resetCameraSmooth();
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

    const gy = terrain.sampleTerrainHeight(stepOff.x, stepOff.z);
    const eye = new THREE.Vector3(stepOff.x, gy + 1.72, stepOff.z);
    const lookX = stepOff.x - Math.sin(physics.state.viewYaw) * 10;
    const lookZ = stepOff.z - Math.cos(physics.state.viewYaw) * 10;
    physics.teleportEye(eye, new THREE.Vector3(lookX, gy + 1.62, lookZ));
    character.setPoseAt(stepOff.x, stepOff.z, heading, gy);
    character.resetCameraSmooth();
    syncBikeHudVisibility(false);
    if (!silent) {
      showToast(t('toast.bikeParked'), 'bike');
    }
    return true;
  }

  function ringBikeBell() {
    bellCount++;
    soundscape.playBell();
    return bellCount;
  }

  function teleportToTowerFloor(floorIndex = 0) {
    triggerDeferredHydration();
    if (bicycle.isRiding()) dismountBike(true);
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
    onJournalChange: renderJournal,
    onToast: (msg) => showToast(msg, 'discovery'),
    onDialogueChange: renderDialogue,
    onDiscovery: (kind) => {
      soundscape.playDiscovery(kind === 'quest' ? 'secret' : kind);
    },
    onOpenProjectorDesk: () => setProjectorPanelOpen(true),
    onOpenPlacard: (p) => (p ? openPlacard(p) : closePlacard()),
    onMountBike: (target) => mountBike(target),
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
    if (dom.shutterFlash) {
      dom.shutterFlash.classList.add('flash');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => dom.shutterFlash?.classList.remove('flash'));
      });
    }
    return gameplay.captureFieldPhoto(physics.state.worldPos, weatherState);
  }

  function triggerPrimaryInteract() {
    const nearDoor = physics.nearestRearDoor();
    const extra = {
      placardOpen: Boolean(activePlacard),
      ridingBike: bicycle.isRiding(),
      playerFootY: physics.state.worldPos.y - 0.90,
    };
    return gameplay.triggerInteract(physics.state.worldPos, nearDoor, weatherState, extra);
  }

  // -------------------------------------------------------------------------
  // Dual-Mode Weather, Seasons & Bremen Solar Ephemeris
  // -------------------------------------------------------------------------
  const weatherCtrl = new WeatherController();
  let weatherState = weatherCtrl.getState();

  function getLocalizedSeasonName(seasonId) {
    if (seasonId === 'auto') return t('options.season.exhibition');
    return t(`options.season.${seasonId}`);
  }

  function getLocalizedWeatherName(descKey, fallback) {
    const key = `options.weather.${descKey}`;
    const localized = t(key);
    return localized === key ? fallback : localized;
  }

  function syncSeasonAndWeatherUi(state) {
    const seasonButtons = [
      [dom.seasonAuto, 'auto'],
      [dom.seasonSpring, 'spring'],
      [dom.seasonSummer, 'summer'],
      [dom.seasonAutumn, 'autumn'],
      [dom.seasonWinter, 'winter'],
    ];
    for (const [btn, id] of seasonButtons) {
      if (!btn) continue;
      const active = state.season === id;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    if (dom.eveningTime && state.mode === 'exhibition') {
      dom.eveningTime.value = String(state.exhibitionMinute);
    }
    if (dom.eveningTimeLabel) dom.eveningTimeLabel.textContent = state.timeLabel;
    if (dom.weatherPreset && dom.weatherPreset.value !== state.weatherPreset) {
      dom.weatherPreset.value = state.weatherPreset;
    }
    if (dom.dynamicWeatherToggle) {
      const dyn = Boolean(state.dynamicWeather);
      dom.dynamicWeatherToggle.classList.toggle('active', dyn);
      dom.dynamicWeatherToggle.textContent = dyn ? t('common.on') : t('common.off');
      dom.dynamicWeatherToggle.setAttribute('aria-pressed', String(dyn));
    }
    if (dom.weatherSummary) {
      const seasonText = getLocalizedSeasonName(state.effectiveSeason);
      const weatherText = getLocalizedWeatherName(state.descriptionKey, state.description);
      dom.weatherSummary.textContent = `${seasonText} · ${weatherText} · ${Math.round(state.weather.temperature_2m)}°C · ${Math.round(state.weather.wind_speed_10m)} km/h ${state.cardinalWind}`;
    }
  }

  function applyWeather(state) {
    weatherState = state;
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
  let cameraTween = null;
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
      if (document.pointerLockElement === dom.canvas) {
        document.exitPointerLock?.();
      }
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
    }

    if (isGolf) {
      controls.enabled = false;
      cameraTween = null;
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
      character.resetCameraSmooth();
      camera.fov = character.getCameraMode() === 'third' ? 50 : 62;
      camera.updateProjectionMatrix();
      if (appState === 'playing' && bicycle.isRiding()) {
        syncBikeHudVisibility(true);
      }
      if (!instant && appState === 'playing') {
        const wp = physics.state.worldPos;
        const footY = wp.y - 0.90;
        const yaw = physics.state.viewYaw;
        const fwdX = -Math.sin(yaw);
        const fwdZ = -Math.cos(yaw);
        const rightX = Math.cos(yaw);
        const rightZ = -Math.sin(yaw);
        const destP =
          character.getCameraMode() === 'third'
            ? new THREE.Vector3(wp.x - fwdX * 3.25 + rightX * 0.42, footY + 1.68, wp.z - fwdZ * 3.25 + rightZ * 0.42)
            : new THREE.Vector3(wp.x, footY + 1.72, wp.z);
        const destT = new THREE.Vector3(wp.x + rightX * 0.42 + fwdX * 1.4, footY + 1.54, wp.z + rightZ * 0.42 + fwdZ * 1.4);
        cameraTween = {
          fromP: camera.position.clone(),
          toP: destP,
          fromT: openingTargetBase.clone(),
          toT: destT,
          start: performance.now(),
          duration: reduceMotion ? 1 : 1250,
          onDone: () => character.resetCameraSmooth(),
        };
      }
      return;
    }

    // Orbit camera views ('projector' inside tower or 'aerial' site overview)
    if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
    controls.enabled = true;
    character.setVisible(true);
    const preset = cameraPresets[name] || cameraPresets.aerial;
    const presetPos = preset.position || preset.pos;
    camera.fov = preset.fov ?? 46;
    camera.updateProjectionMatrix();
    if (instant || reduceMotion) {
      camera.position.copy(presetPos);
      controls.target.copy(preset.target);
      controls.update();
      cameraTween = null;
    } else {
      cameraTween = {
        fromP: camera.position.clone(),
        toP: presetPos.clone(),
        fromT: controls.target.clone(),
        toT: preset.target.clone(),
        start: performance.now(),
        duration: 950,
      };
    }
  }

  function startExperience(instant = false) {
    triggerDeferredHydration();
    setOptionsOpen(false);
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
    dom.canvas.focus();
  }

  // Opening / Pause Side Menu Actions
  dom.btnStart?.addEventListener('click', () => startExperience(false));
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
      if (currentView === 'golf') {
        golf?.deactivate();
        document.body.classList.remove('golf-mode');
        dom.golfHud?.classList.remove('active');
        currentView = 'pov';
      }
      architecture.setViewMode('pov');
      projection.setViewMode('pov');
      setBodyState('title');
      camera.fov = 38;
      camera.updateProjectionMatrix();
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
    if (currentView === 'pov') {
      camera.fov = character.getCameraMode() === 'third' ? 50 : 62;
      camera.updateProjectionMatrix();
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
    if (nightHintShown || appState !== 'playing' || character.isFlashlightOn()) return;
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
  dom.gridToggle?.addEventListener('change', () => {
    setCalibrationGridState(dom.gridToggle.checked);
  });

  // Bilingual English / Deutsch UI Switcher
  function applyLanguage(lang) {
    const activeLang = lang === 'de' ? 'de' : 'en';
    document.documentElement.lang = activeLang;

    if (dom.titleLangEn) {
      dom.titleLangEn.classList.toggle('is-active', activeLang === 'en');
      dom.titleLangEn.setAttribute('aria-pressed', String(activeLang === 'en'));
    }
    if (dom.titleLangDe) {
      dom.titleLangDe.classList.toggle('is-active', activeLang === 'de');
      dom.titleLangDe.setAttribute('aria-pressed', String(activeLang === 'de'));
    }
    if (dom.optLang) {
      dom.optLang.value = activeLang;
    }

    const setText = (selOrEl, text) => {
      const el = typeof selOrEl === 'string' ? document.querySelector(selOrEl) : selOrEl;
      if (el) el.textContent = text;
    };
    const setAttr = (selOrEl, attr, val) => {
      const el = typeof selOrEl === 'string' ? document.querySelector(selOrEl) : selOrEl;
      if (el) el.setAttribute(attr, val);
    };

    // Title / Pause Menu & Exit Screen
    setText(dom.btnStart, appState === 'paused' ? t('menu.resume') : t('menu.start'));
    setText(dom.btnOptions, t('menu.options'));
    setText(dom.btnExit, t('menu.exit'));
    const menuKeyHint = document.querySelector('#titleMenu .menu-key-hint');
    if (menuKeyHint) {
      menuKeyHint.innerHTML = `<kbd>↑</kbd><kbd>↓</kbd> ${escapeHtml(t('menu.navigate'))} <span class="hint-sep">·</span> <kbd>Enter</kbd> ${escapeHtml(t('menu.select'))}`;
    }
    setText('#exitScreen .exit-note', t('exit.note'));
    setText(dom.btnReturnField, t('exit.return'));

    // Options Sheet
    setAttr(dom.optionsSheet, 'aria-label', t('options.title'));
    setText('#optionsSheet .options-head h2', t('options.title'));
    setText(dom.btnCloseOptions, t('common.close'));
    setAttr(dom.btnCloseOptions, 'aria-label', t('options.closeAria'));

    const optGroupKeys = [
      'options.group.experience',
      'options.group.atmosphere',
      'options.group.graphics',
      'options.group.controls',
      'options.group.archive',
    ];
    document.querySelectorAll('#optionsSheet .opt-group > h3').forEach((h3, i) => {
      if (optGroupKeys[i]) h3.textContent = t(optGroupKeys[i]);
    });

    setText(dom.optLangLabel || document.querySelector('label[for="optLang"]'), t('options.language'));
    setText('#optLang option[value="en"]', t('options.lang.en'));
    setText('#optLang option[value="de"]', t('options.lang.de'));

    setText('label[for="optCameraMode"]', t('options.camera'));
    setText('#optCameraMode option[value="third"]', t('options.camera.third'));
    setText('#optCameraMode option[value="first"]', t('options.camera.first'));

    setText('label[for="optActivity"]', t('options.mode'));
    setText('#optActivity option[value="pov"]', t('options.mode.pov'));
    setText('#optActivity option[value="golf"]', t('options.mode.golf'));
    setText('#optActivity option[value="projector"]', t('options.mode.projector'));
    setText('#optActivity option[value="aerial"]', t('options.mode.aerial'));

    setText('label[for="audioToggle"]', t('options.audio'));
    syncAudioToggleUi(soundscape.enabled);
    setText('label[for="audioMaster"]', t('options.audio.master'));
    setText('label[for="audioAmbience"]', t('options.audio.ambience'));
    setText('label[for="audioSfx"]', t('options.audio.sfx'));
    setText(dom.audioVoicesLabel || document.querySelector('label[for="audioVoices"]'), t('options.audio.voices'));

    setText('label[for="flashlightToggle"]', t('options.flashlight'));
    syncFlashlightUi(character.isFlashlightOn());

    setText('label[for="optTouchControls"]', t('options.touchControls'));
    setText('#optTouchControls option[value="auto"]', t('common.auto'));
    setText('#optTouchControls option[value="on"]', t('common.alwaysOn'));
    setText('#optTouchControls option[value="off"]', t('common.off'));

    setText(dom.modeExhibition?.closest('.opt-row')?.querySelector('label'), t('options.timeSource'));
    setText(dom.modeExhibition, t('options.timeSource.exhibition'));
    setText(dom.modeLive, t('options.timeSource.live'));
    setText(dom.seasonLabel, t('options.season'));
    setText(dom.seasonAuto, t('options.season.auto'));
    setText(dom.seasonSpring, t('options.season.spring'));
    setText(dom.seasonSummer, t('options.season.summer'));
    setText(dom.seasonAutumn, t('options.season.autumn'));
    setText(dom.seasonWinter, t('options.season.winter'));
    setText(dom.presetDay?.closest('.opt-row')?.querySelector('label'), t('options.lightingPreset'));
    setText(dom.presetDay, t('options.lighting.day'));
    setText(dom.presetDusk, t('options.lighting.dusk'));
    setText(dom.presetNight, t('options.lighting.night'));
    setText('#timeScrubberWrap .opt-slider-head span', t('options.timeOfDay'));

    setText('label[for="weatherPreset"]', t('options.weather'));
    setText('#weatherPreset option[value="auto"]', t('options.weather.auto'));
    setText('#weatherPreset option[value="clear"]', t('options.weather.clear'));
    setText('#weatherPreset option[value="partly_cloudy"]', t('options.weather.partly_cloudy'));
    setText('#weatherPreset option[value="golden_haze"]', t('options.weather.golden_haze'));
    setText('#weatherPreset option[value="bremen_overcast"]', t('options.weather.bremen_overcast'));
    setText('#weatherPreset option[value="drizzle"]', t('options.weather.drizzle'));
    setText('#weatherPreset option[value="rain_shower"]', t('options.weather.rain_shower'));
    setText('#weatherPreset option[value="thunderstorm"]', t('options.weather.thunderstorm'));
    setText('#weatherPreset option[value="mist"]', t('options.weather.mist'));
    setText('#weatherPreset option[value="snow_flurry"]', t('options.weather.snow_flurry'));
    setText('#weatherPreset option[value="blizzard"]', t('options.weather.blizzard'));
    setText('label[for="dynamicWeatherToggle"]', t('options.dynamicWeather'));
    syncSeasonAndWeatherUi(weatherState);

    setText('label[for="qualityTier"]', t('options.quality'));
    setText('#qualityTier option[value="balanced"]', t('options.quality.balanced'));
    setText('#qualityTier option[value="high"]', t('options.quality.high'));
    setText('#qualityTier option[value="ultra"]', t('options.quality.ultra'));
    setText('label[for="gridToggle"]', t('options.grid'));

    const ctrlKeys = [
      'controls.move',
      'controls.runJump',
      'controls.look',
      'controls.interact',
      'controls.photoJournal',
      'controls.camera',
      'controls.flashlight',
      'controls.gesture',
      'controls.dayNight',
      'controls.seasonWeather',
      'controls.mapGolf',
      'controls.bicycle',
      'controls.bikeBell',
      'controls.projectorDesk',
      'controls.menu',
    ];
    document.querySelectorAll('#optionsSheet .controls-list > div').forEach((row, i) => {
      const dt = row.querySelector('dt');
      if (dt && ctrlKeys[i]) dt.textContent = t(ctrlKeys[i]);
      if (i === 2) {
        const dd = row.querySelector('dd');
        if (dd) dd.textContent = t('controls.lookValue');
      }
    });

    setText('#optionsSheet a[href="./topology/"]', t('archive.topology'));
    setText('#optionsSheet a[href="./map-sketches/"]', t('archive.sketches'));
    setText('label[for="splatFileInput"]', t('archive.loadSplat'));
    setText('#dropOverlay p', t('archive.dropHint'));

    // Journal Sheet
    setAttr(dom.journalSheet, 'aria-label', t('journal.title'));
    setText('#journalSheet .options-head h2', t('journal.title'));
    setText(dom.btnCloseJournal, t('common.close'));
    setText(dom.journalLandmarks?.closest('.opt-group')?.querySelector('h3'), t('journal.landmarks'));
    setText(dom.journalNpcs?.closest('.opt-group')?.querySelector('h3'), t('journal.locals'));
    const contactHeader = dom.journalPhotos?.closest('.opt-group')?.querySelector('h3');
    if (contactHeader) {
      contactHeader.innerHTML = `${escapeHtml(t('journal.contactSheet'))} <span class="journal-hint">${escapeHtml(t('journal.contactHint'))}</span>`;
    }
    setText(dom.btnResetJournal, t('journal.clear'));

    // Projector Desk
    if (dom.projectorDeckBtn) {
      dom.projectorDeckBtn.innerHTML = `${escapeHtml(t('projector.button'))} <kbd>P</kbd>`;
    }
    setAttr(dom.projectorPanel, 'aria-label', t('projector.title'));
    setText('#projectorPanel .proj-title-wrap h2', t('projector.title'));
    setText('#projectorPanel .proj-sub', t('projector.subtitle'));
    setText(dom.btnCloseProjector, t('common.close'));
    setAttr(dom.btnCloseProjector, 'aria-label', t('projector.closeAria'));
    const projLabels = document.querySelectorAll('#projectorPanel .proj-label');
    if (projLabels[0]) projLabels[0].textContent = t('projector.activeFloors');
    if (projLabels[1]) projLabels[1].textContent = t('projector.playbackMode');
    setText('#projFloor0 span:last-child', t('projector.f1'));
    setText('#projFloor1 span:last-child', t('projector.f2'));
    setText('#projFloor2 span:last-child', t('projector.f3'));
    setText(dom.projModeReactive, t('projector.mode.reactive'));
    setText(dom.projModeSynced, t('projector.mode.synced'));
    setText(dom.projModeFreeze, t('projector.mode.freeze'));
    setText('label[for="projSpeed"]', t('projector.reelSpeed'));
    setText('label[for="projDesync"]', t('projector.floorDesync'));
    setText('label[for="projScrub"]', t('projector.phaseScrub'));
    const projGridLabel = dom.projGridToggle?.closest('label');
    if (projGridLabel) {
      let textNode = Array.from(projGridLabel.childNodes).find(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0
      );
      if (!textNode) {
        textNode = document.createTextNode('');
        projGridLabel.appendChild(textNode);
      }
      textNode.textContent = ` ${t('projector.calibrationGrid')}`;
    }
    setText(dom.projResetBtn, t('projector.reset'));

    // Placard, Dialogue, Bike, Night & Minimap HUD
    setAttr(dom.placardModal, 'aria-label', t('placard.aria'));
    setText(dom.btnClosePlacard, t('common.close'));
    setAttr(dom.btnClosePlacard, 'aria-label', t('placard.closeAria'));
    const dialogueHint = document.querySelector('#dialogueBox .dialogue-hint');
    if (dialogueHint) {
      dialogueHint.innerHTML = `<kbd>E</kbd> ${escapeHtml(t('dialogue.hint'))}`;
    }
    setText('#bikeHud .bike-hud-hint', t('bike.hudHint'));
    setText(dom.nightHint, t('night.hint'));
    setAttr(dom.minimapBtn, 'title', t('minimap.title'));

    // Refresh dynamic gameplay, journal, and open placard content
    lastPromptKey = '';
    gameplay.refreshLanguage?.();
    renderJournal();
    if (activePlacard?.id) {
      const updatedPlacard = gameplay.getPlacardById?.(activePlacard.id);
      if (updatedPlacard) openPlacard(updatedPlacard);
    }
  }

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

  // Desktop Mouse Look (supports BOTH effortless click-drag orbit AND Pointer Lock; ignores touch pointers)
  let draggingLook = false;
  let lastDragX = 0;
  let lastDragY = 0;
  let golfDragging = false;
  let golfDragLastX = 0;

  dom.canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    if (appState !== 'playing') return;
    if (currentView === 'pov') {
      draggingLook = true;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      if (e.button === 2 || e.detail === 2) {
        requestPointerLock();
      }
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
    draggingLook = false;
    golfDragging = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    if (appState !== 'playing') return;
    if (currentView === 'pov' && draggingLook && document.pointerLockElement !== dom.canvas) {
      const dx = e.clientX - lastDragX;
      const dy = e.clientY - lastDragY;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      physics.state.yaw -= dx * 0.0042;
      physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - dy * 0.0036, -0.68, 0.56);
    } else if (currentView === 'golf' && golfDragging && golf) {
      const dx = e.clientX - golfDragLastX;
      golfDragLastX = e.clientX;
      golf.adjustAim(dx * 0.0032);
    }
  });
  document.addEventListener('mousemove', (e) => {
    if (appState !== 'playing' || currentView !== 'pov' || document.pointerLockElement !== dom.canvas) return;
    const mx = THREE.MathUtils.clamp(e.movementX, -500, 500);
    const my = THREE.MathUtils.clamp(e.movementY, -500, 500);
    physics.state.yaw -= mx * 0.0021;
    physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - my * 0.0021, -0.68, 0.56);
  });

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
      camera.fov = next === 'third' ? 49 : 62;
      camera.updateProjectionMatrix();
      return;
    }
    if (e.code === 'KeyF' && !e.repeat && currentView === 'pov') {
      toggleFlashlightAction();
      return;
    }
    if (e.code === 'KeyH' && !e.repeat && currentView === 'pov' && !bicycle.isRiding()) {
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

  // Rolling 30-frame performance tracker
  const FRAME_WINDOW = 30;
  const frameTimesMs = new Float32Array(FRAME_WINDOW);
  let frameCursor = 0;
  let frameSamples = 0;

  function getPerformanceStats() {
    let sum = 0;
    for (let i = 0; i < frameSamples; i++) sum += frameTimesMs[i];
    const avgMs = frameSamples > 0 ? sum / frameSamples : 16.67;
    const fps = avgMs > 0.001 ? 1000 / avgMs : 60;
    const renderInfo = engine.renderer.info?.render;
    return {
      fps: Math.round(fps * 10) / 10,
      frameTimeMs: Math.round(avgMs * 100) / 100,
      drawCalls: renderInfo?.calls ?? 0,
      triangles: renderInfo?.triangles ?? 0,
    };
  }

  // Debug & Automation Handle
  window.__galoppWorld = {
    start: () => startExperience(true),
    setView,
    setAppState: setBodyState,
    setCameraMode: (m) => {
      character.setCameraMode(m);
      if (dom.optCameraMode) dom.optCameraMode.value = m;
    },
    setFlashlight: (on) => toggleFlashlightAction(Boolean(on)),
    toggleFlashlight: () => toggleFlashlightAction(),
    triggerGesture: (name) => character.triggerGesture(name),
    jumpToMinute,
    teleportPlayer: (wx, wz, yaw = 0) => {
      if (bicycle.isRiding()) dismountBike(true);
      const y = terrain.sampleTerrainHeight(wx, wz);
      const eye = new THREE.Vector3(wx, y + 1.72, wz);
      const look = new THREE.Vector3(wx - Math.sin(yaw) * 10, y + 1.6, wz - Math.cos(yaw) * 10);
      physics.teleportEye(eye, look);
      character.setPoseAt(wx, wz, yaw + Math.PI, y);
      character.resetCameraSmooth();
    },
    teleportToTowerFloor,
    setExhibitionMinute: (m) => {
      if (dom.eveningTime) dom.eveningTime.value = String(m);
      weatherCtrl.setExhibitionMinute(m);
    },
    setMode: (mode) => weatherCtrl.setMode(mode),
    setSeason: (season, opts) => weatherCtrl.setSeason(season, opts),
    cycleSeason: () => weatherCtrl.cycleSeason(),
    setWeatherPreset: (p) => {
      if (dom.weatherPreset) dom.weatherPreset.value = p;
      weatherCtrl.setWeatherPreset(p);
    },
    cycleWeather: () => weatherCtrl.cycleWeatherPreset(),
    setDynamicWeather: (enabled) => weatherCtrl.setDynamicWeather(enabled),
    triggerLightning: (opts) => atmosphere.triggerLightning(opts),
    interact: () => triggerPrimaryInteract(),
    capturePhoto: () => triggerFieldPhoto(),
    setJournalOpen,
    mountBike,
    dismountBike,
    ringBikeBell,
    setProjectorPanelOpen,
    setProjectorState: (patch) => {
      const next = projection.setConsoleState(patch);
      gameplay.recordProjectorUsed();
      return next;
    },
    openPlacard,
    closePlacard,
    ensureGolfLoaded,
    applyQualityTier,
    getLang,
    setLang,
    touchControls,
    bicycle,
    projection,
    gameplay,
    npcs,
    bremen2026,
    realSiteElements,
    get golf() {
      return golf;
    },
    get splats() {
      return splats;
    },
    getTelemetry: () => {
      const jSnap = gameplay.getJournalSnapshot();
      const projConsole = projection.getConsoleState();
      const bikeState = bicycle.getState();
      return {
        backend: engine.backendLabel,
        rapierReady: physics.rapierReady,
        dgmLoaded: Boolean(terrain.dgmGrid),
        characterLoaded: character.isLoaded(),
        characterVisible: character.root.visible,
        sleepingHorseLoaded: sleepingHorse.isLoaded(),
        selectedMenuItem: menuButtons[selectedMenuIdx]?.id ?? null,
        optionsOpen,
        journalOpen,
        projectorDeskOpen,
        placardOpen: Boolean(activePlacard),
        dialogueOpen: gameplay.isDialogueOpen(),
        parkedCarCount: bremen2026.parkedCarCount,
        trafficCount: bremen2026.trafficCount,
        npcCount: npcs.npcCount,
        journal: {
          landmarks: jSnap.discoveredCount,
          totalLandmarks: jSnap.totalLandmarks,
          npcsMet: jSnap.metCount,
          totalNpcs: jSnap.totalNpcs,
          photos: jSnap.photos.length,
        },
        quest: jSnap.quest,
        projector: {
          ...projConsole,
          panelOpen: projectorDeskOpen,
          visibility: Math.round(projection.visibility * 1000) / 1000,
          gridVisible: Boolean(dom.gridToggle?.checked),
        },
        bicycle: {
          ...bikeState,
          speedKmh: Math.round(Math.abs(physics.state.bikeSpeed || 0) * 3.6 * 10) / 10,
          bellCount,
        },
        locomotionMode: physics.getLocomotionMode(),
        qualityTier: engine.tier,
        performance: getPerformanceStats(),
        loadMs,
        lazyModules: {
          golf: Boolean(golf),
          splats: Boolean(splats),
          rapier: physics.rapierReady,
          hydrated: {
            character: character.isLoaded(),
            bremen2026: bremen2026.isHydrated(),
            npcs: npcs.isHydrated(),
            bicycle: bikeState.assetsReady,
          },
        },
        lod: {
          npcs: npcs.getLodStats(),
          vehicles: bremen2026.getLodStats(),
        },
        touchControls: touchControls.getState(),
        audio: {
          enabled: soundscape.enabled,
          volumes: soundscape.getVolumes(),
        },
        lang: getLang(),
        season: weatherState.season,
        effectiveSeason: weatherState.effectiveSeason,
        weatherPreset: weatherState.weatherPreset,
        dynamicWeather: weatherState.dynamicWeather,
        weatherDescription: weatherState.description,
        temperatureC: Math.round(weatherState.weather.temperature_2m * 10) / 10,
        snowCover: Math.round((weatherState.snowCover ?? 0) * 100) / 100,
        rainStrength: Math.round((weatherState.rainStrength ?? 0) * 100) / 100,
        snowStrength: Math.round((weatherState.snowStrength ?? 0) * 100) / 100,
        stormStrength: Math.round((weatherState.stormStrength ?? 0) * 100) / 100,
        iceStrength: Math.round((weatherState.iceStrength ?? 0) * 100) / 100,
        cameraMode: character.getCameraMode(),
        flashlightOn: character.isFlashlightOn(),
        activeGesture: character.getActiveGesture(),
        grounded: physics.state.grounded,
        vaulting: physics.state.vaulting,
        vaultableFenceCount: physics.vaultableFenceCount,
        footTelemetry: character.getFootTelemetry(),
        appState,
        view: currentView,
        treeCount: nature.treeCount,
        grassCount: nature.grassCount,
        roadCount: roadsAndPlaces.roadCount,
        pathCount: roadsAndPlaces.pathCount,
        realSiteZones: realSiteElements.zoneCount,
        realSiteFlags: realSiteElements.flagCount,
        realSiteColliders: realSiteElements.colliderCount,
        totalStaticColliders: physics.staticColliderCount,
        cameraPosition: camera.position.toArray().map((n) => Math.round(n * 10) / 10),
        playerPosition: physics.state.worldPos.toArray().map((n) => Math.round(n * 10) / 10),
      };
    },
  };

  // -------------------------------------------------------------------------
  // Main Real-Time Loop
  // -------------------------------------------------------------------------
  let lastFrame = performance.now();
  const titleCamPos = new THREE.Vector3();
  const titleCamTgt = new THREE.Vector3();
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

    frameTimesMs[frameCursor] = rawMs;
    frameCursor = (frameCursor + 1) % FRAME_WINDOW;
    if (frameSamples < FRAME_WINDOW) frameSamples++;

    let playerPos = null;
    let surfaceType = 'turf';
    let mapX = physics.state.worldPos.x;
    let mapZ = physics.state.worldPos.z;
    let mapYaw = physics.state.viewYaw;
    let physicsStep = null;
    let activeInteractCtx = null;

    if (appState === 'title' || appState === 'exited') {
      const driftX = reduceMotion ? 0 : Math.sin(nowSec * 0.14) * 0.07;
      const driftY = reduceMotion ? 0 : Math.sin(nowSec * 0.22) * 0.025;
      const driftZ = reduceMotion ? 0 : Math.cos(nowSec * 0.11) * 0.04;
      titleCamPos.set(openingCamBase.x + driftX, openingCamBase.y + driftY, openingCamBase.z + driftZ);
      titleCamTgt.set(openingTargetBase.x + driftX * 0.25, openingTargetBase.y, openingTargetBase.z);
      camera.position.copy(titleCamPos);
      camera.lookAt(titleCamTgt);

      character.update(delta, null, physics.state, camera, true, weatherState);
      playerPos = sleepingHorse.worldPosition;
    } else if (cameraTween) {
      const t = Math.min(1, (now - cameraTween.start) / cameraTween.duration);
      const e = ease(t);
      camera.position.lerpVectors(cameraTween.fromP, cameraTween.toP, e);
      const curT = titleCamTgt.lerpVectors(cameraTween.fromT, cameraTween.toT, e);
      if (controls.enabled) controls.target.copy(curT);
      else camera.lookAt(curT);
      character.update(delta, null, physics.state, camera, false, weatherState);
      playerPos = physics.state.worldPos;
      if (t >= 1) {
        const doneCb = cameraTween.onDone;
        cameraTween = null;
        if (doneCb) doneCb();
      }
    } else if (appState === 'paused') {
      character.update(delta, null, physics.state, camera, false, weatherState);
      playerPos = physics.state.worldPos;
    } else if (currentView === 'pov') {
      const isThird = character.getCameraMode() === 'third';
      const stepCam = isThird ? dummyCamObj : camera;
      const touchMove = touchControls.getMoveInput();
      const analogMove =
        touchMove.active && !activePlacard && !projectorDeskOpen && !journalOpen
          ? { forward: touchMove.forward, strafe: touchMove.right, sprint: touchMove.sprint }
          : null;

      const pov = physics.step(
        delta,
        movementKeys,
        stepCam,
        weatherState,
        reduceMotion,
        (surface, runMix) => {
          soundscape.triggerFootstep(surface, runMix);
        },
        analogMove
      );
      physicsStep = pov;

      if (bicycle.isRiding()) {
        character.setRidingBike(true, pov);
        if (dom.bikeSpeedVal) {
          dom.bikeSpeedVal.textContent = (Math.abs(pov.bikeSpeed || 0) * 3.6).toFixed(1);
        }
      }

      character.update(delta, pov, physics.state, camera, false, weatherState);
      maybeShowNightHint();
      playerPos = pov.worldPos;
      surfaceType = pov.surfaceType;
      mapX = pov.worldPos.x;
      mapZ = pov.worldPos.z;
      mapYaw = physics.state.viewYaw;

      if (pov.speed > 0.1) {
        projection.injectMotion(THREE.MathUtils.lerp(0.35, 1, Math.min(1, pov.speed / 6.4)));
      }
      const nearDoor = physics.nearestRearDoor();
      activeInteractCtx = gameplay.getInteractionContext(pov.worldPos, nearDoor, {
        placardOpen: Boolean(activePlacard),
        ridingBike: bicycle.isRiding(),
        playerFootY: pov.worldPos.y - 0.90,
      });
      if (!activeInteractCtx && !bicycle.isRiding() && !pov.vaulting && physics.getNearbyVaultableFence()) {
        activeInteractCtx = {
          type: 'vault',
          key: t('prompt.spaceKey'),
          label: t('prompt.jumpFence'),
        };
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
    sleepingHorse.update(nowSec, weatherState, camera.position);
    bremen2026.update(delta, weatherState, camera.position);
    npcs.update(delta, nowSec, appState === 'playing' ? physics.state.worldPos : null, weatherState, camera.position);
    bicycle.update(delta, nowSec, appState === 'playing' ? physics.state.worldPos : null, physicsStep, weatherState);
    gameplay.update(nowSec, appState === 'playing' ? physics.state.worldPos : null);
    atmosphere.update(delta, weatherState);
    nature.update(delta, nowSec, weatherState, camera.position, playerPos, golf ? golf.getBallPhysicsState() : null);

    const projRes = projection.update(delta, now, isInsideTower);

    const spatialCtx = {
      camera,
      bremen2026Snap: bremen2026.getAudioSnapshot(camera.position),
      npcSnap: npcs.getAudioSnapshot(camera.position),
      natureSnap: nature.getAudioSnapshot(camera.position),
      projectionState: projRes,
      sleepingHorsePos: sleepingHorse.worldPosition,
      playerBikeSpeed: bicycle.isRiding() ? Math.abs(physicsStep?.bikeSpeed || 0) : 0,
    };
    soundscape.update(nowSec, weatherState, surfaceType, spatialCtx);

    touchControls.setContext({
      appState,
      view: currentView,
      overlayOpen: Boolean(
        optionsOpen || journalOpen || projectorDeskOpen || activePlacard || gameplay.isDialogueOpen()
      ),
      interactContext: activeInteractCtx?.type === 'vault' ? null : activeInteractCtx,
      bikeActive: bicycle.isRiding(),
      flashlightOn: character.isFlashlightOn(),
    });

    if (appState === 'playing') {
      minimap.update(mapX, mapZ, mapYaw, gameplay.getMapMarkers(), {
        playerMode: bicycle.isRiding() ? 'bike' : 'foot',
      });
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
