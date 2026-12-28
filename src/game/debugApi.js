import * as THREE from 'three/webgpu';
import { getLang, setLang } from './i18n.js';

/**
 * Constructs the `window.__galoppWorld` debug, telemetry, and automated
 * verification handle so `src/main.js` stays concise and focused on runtime loop.
 */
export function createDebugApi(ctx) {
  const {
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
    bicycle,
    physics,
    gameplay,
    soundscape,
    touchControls,
    weatherCtrl,
    frameStats,
    loadMs,
    getState,
    actions,
  } = ctx;

  return {
    start: (instant = true) => actions.startExperience(instant),
    setView: actions.setView,
    setAppState: actions.setBodyState,
    setCameraMode: (m) => {
      character.setCameraMode(m);
      if (dom.optCameraMode) dom.optCameraMode.value = m;
    },
    setFlashlight: (on) => actions.toggleFlashlightAction(Boolean(on)),
    toggleFlashlight: () => actions.toggleFlashlightAction(),
    triggerGesture: (name) => character.triggerGesture(name),
    jumpToMinute: actions.jumpToMinute,
    teleportPlayer: (wx, wz, yaw = 0) => {
      if (bicycle.isRiding()) actions.dismountBike(true);
      const y = terrain.sampleTerrainHeight(wx, wz);
      const eye = new THREE.Vector3(wx, y + 1.72, wz);
      const look = new THREE.Vector3(wx - Math.sin(yaw) * 10, y + 1.6, wz - Math.cos(yaw) * 10);
      physics.teleportEye(eye, look);
      character.setPoseAt(wx, wz, yaw + Math.PI, y);
      character.resetCameraSmooth();
    },
    teleportToTowerFloor: actions.teleportToTowerFloor,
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
    interact: () => actions.triggerPrimaryInteract(),
    capturePhoto: () => actions.triggerFieldPhoto(),
    setJournalOpen: actions.setJournalOpen,
    mountBike: actions.mountBike,
    dismountBike: actions.dismountBike,
    ringBikeBell: actions.ringBikeBell,
    setProjectorPanelOpen: actions.setProjectorPanelOpen,
    setProjectorState: (patch) => {
      const next = projection.setConsoleState(patch);
      gameplay.recordProjectorUsed();
      return next;
    },
    openPlacard: actions.openPlacard,
    closePlacard: actions.closePlacard,
    ensureGolfLoaded: actions.ensureGolfLoaded,
    applyQualityTier: actions.applyQualityTier,
    getLang,
    setLang,
    touchControls,
    cameraRig,
    bicycle,
    projection,
    gameplay,
    npcs,
    bremen2026,
    realSiteElements,
    get golf() {
      return getState().golf;
    },
    get splats() {
      return getState().splats;
    },
    getTelemetry: () => {
      const s = getState();
      const weatherState = s.weatherState;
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
        selectedMenuItem: s.selectedMenuItemId,
        optionsOpen: s.optionsOpen,
        journalOpen: s.journalOpen,
        projectorDeskOpen: s.projectorDeskOpen,
        placardOpen: Boolean(s.activePlacard),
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
          panelOpen: s.projectorDeskOpen,
          visibility: Math.round(projection.visibility * 1000) / 1000,
          gridVisible: Boolean(dom.gridToggle?.checked),
        },
        bicycle: {
          ...bikeState,
          speedKmh: Math.round(Math.abs(physics.state.bikeSpeed || 0) * 3.6 * 10) / 10,
          bellCount: s.bellCount,
          cycling: (() => {
            const k = bicycle.getActiveBikeKinematics?.();
            if (!k?.bio) return null;
            const b = k.bio;
            return {
              cadenceRpm: b.cadenceRpm,
              isPedaling: b.isPedaling,
              standMix: Math.round(b.standMix * 100) / 100,
              aeroMix: Math.round(b.aeroMix * 100) / 100,
              cornerMix: Math.round(b.cornerMix * 100) / 100,
              stopMix: Math.round(b.stopMix * 100) / 100,
              brakeMix: Math.round(b.brakeMix * 100) / 100,
              sprintSwayDeg: Math.round(THREE.MathUtils.radToDeg(b.sprintSway) * 10) / 10,
              cornerLeanDeg: Math.round(THREE.MathUtils.radToDeg(b.cornerLean) * 10) / 10,
            };
          })(),
        },
        locomotionMode: physics.getLocomotionMode(),
        qualityTier: engine.tier,
        performance: frameStats.getStats(),
        loadMs,
        lazyModules: {
          golf: Boolean(s.golf),
          splats: Boolean(s.splats),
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
        camera: cameraRig?.getTelemetry?.() ?? null,
        flashlightOn: character.isFlashlightOn(),
        activeGesture: character.getActiveGesture(),
        grounded: physics.state.grounded,
        vaulting: physics.state.vaulting,
        vaultableFenceCount: physics.vaultableFenceCount,
        footTelemetry: character.getFootTelemetry(),
        appState: s.appState,
        view: s.currentView,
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
}
