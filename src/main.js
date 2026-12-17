import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
  buildCameraPresets,
  towerLocalToWorld,
} from './config/site.js';
import { WeatherController } from './data/weather.js';
import { createWorldRenderer } from './engine/renderer.js';
import { createAtmosphere } from './world/atmosphere.js';
import { createTerrainSystem } from './world/terrain.js';
import { createNatureSystem } from './world/nature.js';
import { createRoadsAndPlacesSystem } from './world/roadsAndPlaces.js';
import { createArchitectureSystem } from './world/architecture.js';
import { createProjectionSystem } from './world/projection.js';
import { createSplatSystem } from './world/splats.js';
import { createCharacterSystem } from './world/character.js';
import { createSleepingHorseSystem } from './world/sleepingHorse.js';
import { createBremen2026System } from './world/bremen2026.js';
import { createNpcSystem } from './world/npcs.js';
import { createGameplaySystem } from './game/gameplay.js';
import { createPhysicsWorld } from './physics/worldPhysics.js';
import { createSoundscape } from './audio/soundscape.js';
import { createGolfGame, formatScoreToPar } from './golf/golfGame.js';
import { GOLF_HOLES, holeDistanceMeters } from './golf/courseData.js';
import { createMinimap } from './ui/minimap.js';

const dom = {
  canvas: document.querySelector('#scene'),
  openingCurtain: document.querySelector('#openingCurtain'),
  loadingText: document.querySelector('#loadingText'),
  titleMenu: document.querySelector('#titleMenu'),
  btnStart: document.querySelector('#btnStart'),
  btnOptions: document.querySelector('#btnOptions'),
  btnExit: document.querySelector('#btnExit'),
  btnReturnField: document.querySelector('#btnReturnField'),
  optionsSheet: document.querySelector('#optionsSheet'),
  btnCloseOptions: document.querySelector('#btnCloseOptions'),
  optCameraMode: document.querySelector('#optCameraMode'),
  optActivity: document.querySelector('#optActivity'),
  audioToggle: document.querySelector('#audioToggle'),
  flashlightToggle: document.querySelector('#flashlightToggle'),
  presetDay: document.querySelector('#presetDay'),
  presetDusk: document.querySelector('#presetDusk'),
  presetNight: document.querySelector('#presetNight'),
  modeExhibition: document.querySelector('#modeExhibition'),
  modeLive: document.querySelector('#modeLive'),
  timeScrubberWrap: document.querySelector('#timeScrubberWrap'),
  eveningTime: document.querySelector('#eveningTime'),
  eveningTimeLabel: document.querySelector('#eveningTimeLabel'),
  weatherPreset: document.querySelector('#weatherPreset'),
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
  journalLandmarks: document.querySelector('#journalLandmarks'),
  journalNpcs: document.querySelector('#journalNpcs'),
  journalPhotos: document.querySelector('#journalPhotos'),
  btnResetJournal: document.querySelector('#btnResetJournal'),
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

async function bootstrap() {
  const params = new URLSearchParams(window.location.search);
  const initialTier = params.get('quality') || 'high';
  if (dom.qualityTier && ['balanced', 'high', 'ultra'].includes(initialTier)) {
    dom.qualityTier.value = initialTier;
  }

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
  const roadsAndPlaces = createRoadsAndPlacesSystem(scene, terrain);

  // 5. Georeferenced Biome Nature (372 trees, 232 scrub, ultra-fast RVT-matched 3D grass, wind, birds)
  const grassScale = initialTier === 'ultra' ? 1.25 : initialTier === 'balanced' ? 0.65 : 1.0;
  const nature = createNatureSystem(scene, terrain, grassScale, roadsAndPlaces.isOnHardInfrastructure);

  // 6. Photo-Grounded Commentator Tower + 1907 Alte Tribüne + ATLANTIC Hotel + LoD2 Context
  const architecture = createArchitectureSystem(scene, engine.renderer, terrain);

  // 7. Three-Floor Muybridge Rear-Projection Installation + 15 White Sculpted Horses
  const projection = createProjectionSystem(scene, architecture.tower, terrain);

  // 8. 3D Gaussian Splatting (3DGS) Hybrid Layer
  const splats = createSplatSystem(architecture.tower, architecture);
  splats.loadManifest().catch(() => {});

  // 9. Realistic Rigged & Animated Blender Playable Character (`visitor.glb`) + Volumetric Night Flashlight
  const character = createCharacterSystem(scene, terrain, engine.renderer);

  // 9B. Calm Sleeping Black Thoroughbred (`sleeping-horse.glb`, Running Thunder opening tableau!)
  const sleepingHorse = createSleepingHorseSystem(scene, terrain, engine.renderer);

  // 9C. Modern 2026 Bremen Vehicles, Live Ludwig-Roselius-Allee Traffic, BSAG eCitaro Bus 25 & Streetscape
  const bremen2026 = createBremen2026System(scene, terrain, terrain.natureData);

  // 9D. Living 2026 Bremen NPCs (5 named interactive locals, joggers, dog walker, red-brick cycleway cyclists)
  const npcs = createNpcSystem(scene, terrain, terrain.natureData);

  // 9E. Exploration Gameplay (NPC dialogue, 6 Bremen landmarks, 35mm Field Camera, Field Journal)
  let toastTimer = null;
  let journalOpen = false;
  function showToast(msg) {
    if (!dom.fieldToast) return;
    dom.fieldToast.textContent = msg;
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
    if (!dom.journalSummary || !dom.journalLandmarks || !dom.journalNpcs || !dom.journalPhotos) return;
    dom.journalSummary.textContent = `${snap.discoveredCount} / ${snap.totalLandmarks} Landmarks · ${snap.metCount} / ${snap.totalNpcs} Bremen Locals`;
    dom.journalLandmarks.innerHTML = snap.landmarks
      .map(
        (lm) =>
          `<li class="${lm.discovered ? 'done' : ''}"><strong>${lm.discovered ? '✓ ' : '◇ '}${lm.title}</strong><span>${lm.discovered ? lm.note : lm.subtitle}</span></li>`
      )
      .join('');
    dom.journalNpcs.innerHTML = snap.npcs
      .map(
        (n) =>
          `<li class="${n.met ? 'done' : ''}"><strong>${n.met ? '✓ ' : '○ '}${n.name}</strong><span>${n.role}</span></li>`
      )
      .join('');
    if (!snap.photos.length) {
      dom.journalPhotos.innerHTML = '<p class="journal-empty">No field photos captured yet.</p>';
    } else {
      dom.journalPhotos.innerHTML = snap.photos
        .filter((p) => p.dataUrl)
        .map(
          (p) =>
            `<figure class="journal-photo-card"><img src="${p.dataUrl}" alt="${p.title}"><figcaption>${p.title}</figcaption></figure>`
        )
        .join('');
    }
  }
  const gameplay = createGameplaySystem({
    scene,
    terrainSystem: terrain,
    npcSystem: npcs,
    sleepingHorse,
    canvas: dom.canvas,
    onJournalChange: renderJournal,
    onToast: showToast,
    onDialogueChange: renderDialogue,
  });
  renderJournal(gameplay.getJournalSnapshot());

  function setJournalOpen(open) {
    journalOpen = Boolean(open);
    dom.journalSheet?.classList.toggle('open', journalOpen);
    dom.journalSheet?.setAttribute('aria-hidden', String(!journalOpen));
    if (journalOpen) {
      renderJournal(gameplay.getJournalSnapshot());
      if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
    }
  }
  dom.btnCloseJournal?.addEventListener('click', () => setJournalOpen(false));
  dom.btnResetJournal?.addEventListener('click', () => gameplay.resetProgress());
  dom.dialogueBox?.addEventListener('click', () => gameplay.advanceDialogue());

  function triggerFieldPhoto() {
    if (dom.shutterFlash) {
      dom.shutterFlash.classList.add('flash');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => dom.shutterFlash?.classList.remove('flash'));
      });
    }
    return gameplay.captureFieldPhoto(physics.state.worldPos, weatherState);
  }

  // 10. Rapier3D WASM Physics Engine
  if (dom.loadingText) dom.loadingText.textContent = 'Starting Rapier3D physics & Bremen telemetry';
  const physics = await createPhysicsWorld(terrain, nature, architecture.rearDoors);

  // 11. Procedural Weather-Coupled Spatial WebAudio (live wind blowing through grass + footsteps)
  const soundscape = createSoundscape();

  // 12. Hyper-Real 9-Hole Galopprennbahn Bremen Golf Course & Driving Range
  const golf = createGolfGame(scene, terrain, nature, soundscape);

  // 13. Live Lower-Right Georeferenced Minimap
  const minimap = createMinimap(dom.minimapCanvas, dom.minimapLocation, terrain.natureData);
  dom.minimapBtn?.addEventListener('click', () => minimap.toggleZoom());

  function renderGolfHud(snap) {
    if (!dom.golfHud) return;
    if (snap.playMode === 'range') {
      dom.golfHoleLabel.textContent = 'Covered Driving Range';
      dom.golfHoleMeta.textContent = `Shot #${snap.strokeCount} · Targets 50–200 m`;
    } else {
      dom.golfHoleLabel.textContent = `Hole ${snap.hole.number} · ${snap.hole.name}`;
      dom.golfHoleMeta.textContent = `Par ${snap.hole.par} · ${snap.holeDistanceM} m · Stroke ${snap.strokeCount}`;
    }
    dom.golfRoundScore.textContent = formatScoreToPar(snap.scoreToPar);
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

    dom.golfScoreRows.innerHTML = snap.scorecard
      .map((row, idx) => {
        const dist = holeDistanceMeters(GOLF_HOLES[idx]);
        const cur = snap.playMode === 'course' && idx === snap.holeIndex ? ' class="current"' : '';
        return `<tr data-hole="${idx}"${cur}><td>${row.hole}</td><td>${row.name}</td><td>${row.par}</td><td>${dist} m</td><td>${row.strokes ?? '—'}</td></tr>`;
      })
      .join('');
  }
  golf.onChange(renderGolfHud);

  // 14. Dual-Mode Weather & Bremen Solar Ephemeris (defaults to breezy golden 16:15 September wind!)
  const weatherCtrl = new WeatherController();
  let weatherState = weatherCtrl.getState();

  function applyWeather(state) {
    weatherState = state;
    atmosphere.updateFromWeather(state);
    terrain.updateFromWeather(state);
    nature.updateFromWeather(state);
    roadsAndPlaces.updateFromWeather(state);
    architecture.updateFromWeather(state);
    projection.updateFromWeather(state);

    if (dom.eveningTimeLabel) dom.eveningTimeLabel.textContent = state.timeLabel;
    if (dom.weatherSummary) {
      dom.weatherSummary.textContent = `${state.description} · ${state.weather.temperature_2m.toFixed(0)}°C · ${state.weather.wind_speed_10m.toFixed(0)} km/h ${state.cardinalWind}`;
    }
  }
  weatherCtrl.onChange(applyWeather);

  const initialMinute = params.has('minute') ? Number(params.get('minute')) : 975; // 16:15 golden wind!
  const initialWeather = params.get('weather') || 'clear';
  const initialMode = params.get('mode') || 'exhibition';
  if (dom.eveningTime) dom.eveningTime.value = String(initialMinute);
  if (dom.weatherPreset) dom.weatherPreset.value = initialWeather;
  weatherCtrl.setExhibitionMinute(initialMinute);
  weatherCtrl.setWeatherPreset(initialWeather);
  weatherCtrl.setMode(initialMode === 'live' ? 'live' : 'exhibition');
  if (initialMode === 'live') {
    dom.modeLive?.classList.add('active');
    dom.modeExhibition?.classList.remove('active');
    dom.timeScrubberWrap?.classList.add('disabled');
  }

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
  // Character faces smoothly toward the Tower & Grandstand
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
      dom.btnStart.textContent = next === 'paused' ? 'Resume' : 'Start';
    }
    if (next !== 'playing') {
      movementKeys.clear();
      if (document.pointerLockElement === dom.canvas) {
        document.exitPointerLock?.();
      }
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

    const isGolf = name === 'golf';
    document.body.classList.toggle('golf-mode', isGolf);
    dom.golfHud?.classList.toggle('active', isGolf && appState === 'playing');
    if (dom.doorPrompt && name !== 'pov') dom.doorPrompt.classList.remove('active');

    if (isGolf) {
      controls.enabled = false;
      cameraTween = null;
      character.setVisible(false);
      gameplay.closeDialogue();
      setJournalOpen(false);
      gameplay.markGolfPlayed();
      if (document.pointerLockElement === dom.canvas) document.exitPointerLock?.();
      golf.activate(camera);
      renderGolfHud(golf.getSnapshot());
      return;
    } else if (prev === 'golf') {
      golf.deactivate();
      dom.golfScorecard?.classList.remove('open');
    }

    if (name === 'pov') {
      controls.enabled = false;
      character.resetCameraSmooth();
      camera.fov = character.getCameraMode() === 'third' ? 50 : 62;
      camera.updateProjectionMatrix();
      if (!instant && appState === 'playing') {
        // Compute destination 3rd-person chase camera pose for seamless cinematic glide-in!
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
    camera.fov = preset.fov;
    camera.updateProjectionMatrix();
    if (instant || reduceMotion) {
      camera.position.copy(preset.pos);
      controls.target.copy(preset.target);
      controls.update();
      cameraTween = null;
    } else {
      cameraTween = {
        fromP: camera.position.clone(),
        toP: preset.pos.clone(),
        fromT: controls.target.clone(),
        toT: preset.target.clone(),
        start: performance.now(),
        duration: 950,
      };
    }
  }

  function startExperience(instant = false) {
    setOptionsOpen(false);
    const wasTitle = appState === 'title';
    setBodyState('playing');
    // Automatically enable gentle wind-through-grass ambient audio on explicit user click
    if (!instant && !soundscape.enabled) {
      soundscape.setEnabled(true).then((ok) => {
        if (dom.audioToggle) {
          dom.audioToggle.classList.toggle('active', ok);
          dom.audioToggle.textContent = ok ? 'On' : 'Off';
          dom.audioToggle.setAttribute('aria-pressed', String(ok));
        }
      });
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
    if (appState === 'paused') {
      // Return smoothly to the wind-swept opening title vista
      if (currentView === 'golf') {
        golf.deactivate();
        document.body.classList.remove('golf-mode');
        dom.golfHud?.classList.remove('active');
        currentView = 'pov';
      }
      setBodyState('title');
      camera.fov = 38;
      camera.updateProjectionMatrix();
    } else {
      soundscape.setEnabled(false);
      if (dom.audioToggle) {
        dom.audioToggle.classList.remove('active');
        dom.audioToggle.textContent = 'Off';
      }
      setBodyState('exited');
    }
  });
  dom.btnReturnField?.addEventListener('click', () => {
    setBodyState('title');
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
      dom.audioToggle.classList.remove('active');
      dom.audioToggle.textContent = 'Off';
      dom.audioToggle.setAttribute('aria-pressed', 'false');
    } else {
      const ok = await soundscape.setEnabled(true);
      dom.audioToggle.classList.toggle('active', ok);
      dom.audioToggle.textContent = ok ? 'On' : 'Off';
      dom.audioToggle.setAttribute('aria-pressed', String(ok));
    }
  });
  function syncFlashlightUi(on) {
    if (!dom.flashlightToggle) return;
    dom.flashlightToggle.classList.toggle('active', on);
    dom.flashlightToggle.textContent = on ? 'On' : 'Off';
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
  dom.presetDay?.addEventListener('click', () => jumpToMinute(975));   // 16:15 Golden afternoon
  dom.presetDusk?.addEventListener('click', () => jumpToMinute(1180)); // 19:40 Blue hour dusk
  dom.presetNight?.addEventListener('click', () => jumpToMinute(1365)); // 22:45 Bremen night!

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
  dom.qualityTier?.addEventListener('change', () => {
    engine.applyQualityTier(dom.qualityTier.value);
  });
  dom.gridToggle?.addEventListener('change', () => {
    projection.setGridVisible(dom.gridToggle.checked);
  });

  // Golf HUD buttons
  dom.golfPrevHole?.addEventListener('click', () => golf.prevHole());
  dom.golfNextHole?.addEventListener('click', () => golf.nextHole());
  dom.golfModeCourse?.addEventListener('click', () => golf.setPlayMode('course'));
  dom.golfModeRange?.addEventListener('click', () => golf.setPlayMode('range'));
  dom.golfScoutBtn?.addEventListener('click', () => golf.toggleScout());
  dom.golfCardBtn?.addEventListener('click', () => dom.golfScorecard?.classList.toggle('open'));
  dom.golfExitBtn?.addEventListener('click', () => setView('pov', false));
  dom.golfCloseCard?.addEventListener('click', () => dom.golfScorecard?.classList.remove('open'));
  dom.golfResetRound?.addEventListener('click', () => golf.resetRound());
  dom.golfSwingBtn?.addEventListener('click', () => golf.triggerSwingAction());
  dom.golfClubPrev?.addEventListener('click', () => golf.selectClub(-1));
  dom.golfClubNext?.addEventListener('click', () => golf.selectClub(1));
  dom.golfShapeButtons.forEach((b) => b.addEventListener('click', () => golf.setShotShape(Number(b.dataset.shape))));
  dom.golfLoftButtons.forEach((b) => b.addEventListener('click', () => golf.setLoftBias(Number(b.dataset.loft))));
  dom.golfScoreRows?.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-hole]');
    if (!tr) return;
    golf.setPlayMode('course');
    golf.selectHole(Number(tr.dataset.hole));
    dom.golfScorecard?.classList.remove('open');
  });

  // 3DGS File Loader & Drag-and-Drop
  splats.onChange((status) => {
    if (!dom.splatStatus) return;
    dom.splatStatus.textContent = status.loaded
      ? `3DGS active: ${status.meta?.label || 'custom capture'}`
      : '';
  });
  async function handleSplatFile(file) {
    if (!file) return;
    if (dom.splatStatus) dom.splatStatus.textContent = `Loading ${file.name}…`;
    try {
      await splats.loadFromFile(file);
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

  // Mouse Look (supports BOTH effortless click-drag orbit AND Pointer Lock!)
  let draggingLook = false;
  let lastDragX = 0;
  let lastDragY = 0;
  let golfDragging = false;
  let golfDragLastX = 0;

  dom.canvas.addEventListener('pointerdown', (e) => {
    if (appState !== 'playing') return;
    if (currentView === 'pov') {
      draggingLook = true;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      // Double-click or right-click / center click locks pointer cleanly; single drag orbits immediately!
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
  window.addEventListener('pointerup', () => {
    draggingLook = false;
    golfDragging = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (appState !== 'playing') return;
    if (currentView === 'pov' && draggingLook && document.pointerLockElement !== dom.canvas) {
      const dx = e.clientX - lastDragX;
      const dy = e.clientY - lastDragY;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      physics.state.yaw -= dx * 0.0042;
      physics.state.pitch = THREE.MathUtils.clamp(physics.state.pitch - dy * 0.0036, -0.68, 0.56);
    } else if (currentView === 'golf' && golfDragging) {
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
        // Let native <select> handle up/down only when user explicitly opened it; otherwise cycle controls cleanly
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

    // Keyboard navigation for Opening & Pause menus (ArrowUp/Down, W/S, Home/End, Enter/Space)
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
    if (e.code === 'KeyH' && !e.repeat && currentView === 'pov') {
      character.triggerGesture();
      return;
    }
    if (e.code === 'KeyN' && !e.repeat) {
      const isNight = (weatherState?.daylight ?? 0.5) < 0.16;
      jumpToMinute(isNight ? 975 : 1365);
      return;
    }
    if (e.code === 'KeyJ' && !e.repeat) {
      setJournalOpen(!journalOpen);
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyC' && !e.repeat && currentView === 'pov' && !journalOpen) {
      triggerFieldPhoto();
      e.preventDefault();
      return;
    }

    if (currentView === 'golf') {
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
      const nearDoor = physics.nearestRearDoor();
      gameplay.triggerInteract(physics.state.worldPos, nearDoor, weatherState);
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

  // Check URL direct-launch overrides (?view=... skips title into gameplay cleanly; bare / plays full fade-in opening!)
  const requestedView = params.get('view');
  if (requestedView && ['pov', 'golf', 'projector', 'aerial'].includes(requestedView)) {
    currentView = requestedView;
    setBodyState('playing');
    setView(requestedView, true);
    dom.openingCurtain?.classList.add('revealed');
    document.body.classList.add('world-revealed');
  } else {
    // Contemplative Running Thunder opening: low fixed lens beside the calm sleeping black horse in swaying grass
    camera.fov = 38;
    camera.updateProjectionMatrix();
    camera.position.copy(openingCamBase);
    camera.lookAt(openingTargetBase);
    character.setVisible(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        dom.openingCurtain?.classList.add('revealed');
        setTimeout(() => {
          document.body.classList.add('world-revealed');
          if (appState === 'title') setMenuSelection(0, true);
        }, 650);
      });
    });
  }

  // Debug & automation handle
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
      const y = terrain.sampleTerrainHeight(wx, wz);
      const eye = new THREE.Vector3(wx, y + 1.72, wz);
      const look = new THREE.Vector3(wx - Math.sin(yaw) * 10, y + 1.6, wz - Math.cos(yaw) * 10);
      physics.teleportEye(eye, look);
      character.setPoseAt(wx, wz, yaw + Math.PI, y);
      character.resetCameraSmooth();
    },
    setExhibitionMinute: (m) => {
      if (dom.eveningTime) dom.eveningTime.value = String(m);
      weatherCtrl.setExhibitionMinute(m);
    },
    setMode: (mode) => weatherCtrl.setMode(mode),
    setWeatherPreset: (p) => {
      if (dom.weatherPreset) dom.weatherPreset.value = p;
      weatherCtrl.setWeatherPreset(p);
    },
    interact: () => gameplay.triggerInteract(physics.state.worldPos, physics.nearestRearDoor(), weatherState),
    capturePhoto: () => triggerFieldPhoto(),
    setJournalOpen,
    gameplay,
    npcs,
    bremen2026,
    golf,
    getTelemetry: () => ({
      backend: engine.backendLabel,
      rapierReady: physics.rapierReady,
      dgmLoaded: Boolean(terrain.dgmGrid),
      characterLoaded: character.isLoaded(),
      characterVisible: character.root.visible,
      sleepingHorseLoaded: sleepingHorse.isLoaded(),
      selectedMenuItem: menuButtons[selectedMenuIdx]?.id ?? null,
      optionsOpen,
      journalOpen,
      dialogueOpen: gameplay.isDialogueOpen(),
      parkedCarCount: bremen2026.parkedCarCount,
      trafficCount: bremen2026.trafficCount,
      npcCount: npcs.npcCount,
      journal: {
        landmarks: gameplay.getJournalSnapshot().discoveredCount,
        totalLandmarks: gameplay.getJournalSnapshot().totalLandmarks,
        npcsMet: gameplay.getJournalSnapshot().metCount,
        totalNpcs: gameplay.getJournalSnapshot().totalNpcs,
        photos: gameplay.getJournalSnapshot().photos.length,
      },
      cameraMode: character.getCameraMode(),
      flashlightOn: character.isFlashlightOn(),
      activeGesture: character.getActiveGesture(),
      grounded: physics.state.grounded,
      appState,
      view: currentView,
      treeCount: nature.treeCount,
      grassCount: nature.grassCount,
      roadCount: roadsAndPlaces.roadCount,
      pathCount: roadsAndPlaces.pathCount,
      cameraPosition: camera.position.toArray().map((n) => Math.round(n * 10) / 10),
      playerPosition: physics.state.worldPos.toArray().map((n) => Math.round(n * 10) / 10),
    }),
  };

  // -------------------------------------------------------------------------
  // Main Real-Time Loop
  // -------------------------------------------------------------------------
  let lastFrame = performance.now();
  const titleCamPos = new THREE.Vector3();
  const titleCamTgt = new THREE.Vector3();

  function animate(now) {
    const rawDelta = Math.min(0.25, (now - lastFrame) / 1000);
    const delta = Math.min(0.08, Math.max(0.001, rawDelta));
    lastFrame = now;
    const nowSec = now * 0.001;

    let playerPos = null;
    let surfaceType = 'turf';
    let mapX = physics.state.worldPos.x;
    let mapZ = physics.state.worldPos.z;
    let mapYaw = physics.state.viewYaw;

    if (appState === 'title' || appState === 'exited') {
      // Quiet, near-stationary 16mm painterly framing of the calm sleeping black horse in wind-blown grass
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
      // Freeze movement while keeping wind & character gentle idle breathing alive
      character.update(delta, null, physics.state, camera, false, weatherState);
      playerPos = physics.state.worldPos;
    } else if (currentView === 'pov') {
      // Step Rapier physics; in 3rd-person pass dummy camera so character.js drives smooth chase camera!
      const isThird = character.getCameraMode() === 'third';
      const dummyCam = isThird ? { position: new THREE.Vector3(), rotation: new THREE.Euler(), fov: 49, updateProjectionMatrix() {} } : camera;
      const pov = physics.step(delta, movementKeys, dummyCam, weatherState, reduceMotion, (surface, runMix) => {
        soundscape.triggerFootstep(surface, runMix);
      });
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
      const ctx = gameplay.getInteractionContext(pov.worldPos, nearDoor);
      dom.doorPrompt?.classList.toggle('active', Boolean(ctx) && ctx.type !== 'dialogue');
      if (ctx && ctx.type !== 'dialogue' && dom.doorPrompt) {
        dom.doorPrompt.textContent = ctx.label;
      }
    } else if (currentView === 'golf') {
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
      const fwd = new THREE.Vector3();
      camera.getWorldDirection(fwd);
      mapYaw = Math.atan2(-fwd.x, -fwd.z);
    } else {
      golf.update(delta, nowSec, weatherState, camera, null);
      if (controls.enabled) controls.update();
      character.update(delta, null, physics.state, camera, false, weatherState);
      mapX = controls.target.x;
      mapZ = controls.target.z;
      const fwd = new THREE.Vector3();
      camera.getWorldDirection(fwd);
      mapYaw = Math.atan2(-fwd.x, -fwd.z);
    }

    architecture.updateDoors(delta);
    sleepingHorse.update(nowSec, weatherState);
    bremen2026.update(delta, weatherState);
    npcs.update(delta, nowSec, appState === 'playing' ? physics.state.worldPos : null, weatherState);
    gameplay.update(nowSec, appState === 'playing' ? physics.state.worldPos : null);
    atmosphere.update(delta, weatherState);
    nature.update(delta, nowSec, weatherState, camera.position, playerPos, golf.getBallPhysicsState());
    soundscape.update(nowSec, weatherState, surfaceType);
    projection.update(delta, now);

    if (appState === 'playing') {
      minimap.update(mapX, mapZ, mapYaw, gameplay.getMapMarkers());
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
