import { t } from '../game/i18n.js';
import { escapeHtml } from './domRefs.js';

/**
 * Applies the active English / Deutsch language across all static & dynamic
 * HUD elements, Options sheet labels, Journal, Projector Desk, and modals.
 */
export function createLanguageBinder({
  dom,
  getAppState,
  getWeatherState,
  soundscape,
  character,
  gameplay,
  syncAudioToggleUi,
  syncFlashlightUi,
  syncSeasonAndWeatherUi,
  renderJournal,
  getActivePlacard,
  openPlacard,
  resetPromptCache,
}) {
  const setText = (selOrEl, text) => {
    const el = typeof selOrEl === 'string' ? document.querySelector(selOrEl) : selOrEl;
    if (el) el.textContent = text;
  };
  const setAttr = (selOrEl, attr, val) => {
    const el = typeof selOrEl === 'string' ? document.querySelector(selOrEl) : selOrEl;
    if (el) el.setAttribute(attr, val);
  };

  return function applyLanguage(lang) {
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

    // Title / Pause Menu & Exit Screen
    setAttr('#scene', 'aria-label', t('scene.aria'));
    setText('#loadingText', t('loading.site'));
    setAttr('#titleMenu', 'aria-label', t('menu.aria'));
    setAttr('#titleMenu .lang-switch', 'aria-label', t('menu.langAria'));
    setText(dom.btnStart, getAppState() === 'paused' ? t('menu.resume') : t('menu.start'));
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
    syncSeasonAndWeatherUi(getWeatherState());

    setText('label[for="qualityTier"]', t('options.quality'));
    setText('#qualityTier option[value="balanced"]', t('options.quality.balanced'));
    setText('#qualityTier option[value="high"]', t('options.quality.high'));
    setText('#qualityTier option[value="ultra"]', t('options.quality.ultra'));
    setText('label[for="rayTracingMode"]', t('options.rayTracing'));
    setText('#rayTracingMode option[value="off"]', t('options.rayTracing.off'));
    setText('#rayTracingMode option[value="low"]', t('options.rayTracing.low'));
    setText('#rayTracingMode option[value="high"]', t('options.rayTracing.high'));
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
      'controls.bus25',
      'controls.projectorDesk',
      'controls.menu',
    ];
    document.querySelectorAll('#optionsSheet .controls-list > div').forEach((row, i) => {
      const dt = row.querySelector('dt');
      if (dt && ctrlKeys[i]) dt.textContent = t(ctrlKeys[i]);
      if (i === 2) {
        const dd = row.querySelector('dd');
        if (dd) dd.textContent = t('controls.lookValue');
      } else if (ctrlKeys[i] === 'controls.bus25') {
        const dd = row.querySelector('dd');
        if (dd) dd.textContent = t('controls.bus25Value');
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
    setAttr('#projectorPanel .proj-floors', 'aria-label', t('projector.floorsAria'));
    setAttr('#projectorPanel .proj-modes', 'aria-label', t('projector.modesAria'));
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
      dialogueHint.innerHTML = `<kbd>E</kbd> ${escapeHtml(t('dialogue.continue'))} <span class="hint-sep">·</span> <kbd>Esc</kbd> ${escapeHtml(t('common.close'))}`;
    }
    setText('#bikeHud .bike-hud-hint', t('bike.hudHint'));

    // BSAG Line 25 Bus HUD static labels
    setAttr(dom.busHud, 'aria-label', t('bus.aria'));
    setText(dom.busNextStopLabel, t('bus.nextStop'));
    setText(dom.btnBusStopLabel, t('bus.btnStop'));
    setText(dom.btnBusTicketLabel, t('bus.btnTicket'));
    setText(dom.btnBusExitLabel, t('bus.btnAlight'));

    setText(dom.nightHint, t('night.hint'));
    setAttr('#minimapDock', 'aria-label', t('minimap.aria'));
    setAttr(dom.minimapBtn, 'title', t('minimap.title'));

    // Golf HUD static chrome, labels, controls & scorecard
    setAttr(dom.golfHud, 'aria-label', t('golf.aria'));
    setAttr(dom.golfPrevHole, 'title', t('golf.prevHoleTitle'));
    setAttr(dom.golfNextHole, 'title', t('golf.nextHoleTitle'));
    setText('#golfHud .golf-score-pill > span', t('golf.round'));
    setText(dom.golfModeCourse, t('golf.nineHole'));
    setText(dom.golfModeRange, t('golf.range'));
    setText(dom.golfScoutBtn, t('golf.scout'));
    setText(dom.golfCardBtn, t('golf.card'));
    setText(dom.golfExitBtn, t('golf.explore'));
    setText('#golfHud .golf-pin-row > div:nth-child(1) > span', t('golf.toPin'));
    setText('#golfHud .golf-pin-row > div:nth-child(2) > span', t('golf.lie'));
    setText('#golfHud .golf-wind-box span', t('golf.wind'));
    const trackmanKeys = ['golf.carry', 'golf.total', 'golf.apex', 'golf.speed', 'golf.spin'];
    document.querySelectorAll('#golfTrackman > div > span').forEach((span, i) => {
      if (trackmanKeys[i]) span.textContent = t(trackmanKeys[i]);
    });
    setAttr('#golfSwingTrack .golf-sweet-zone', 'title', t('golf.sweetSpotTitle'));
    setAttr(dom.golfTargetTick, 'title', t('golf.targetPowerTitle'));
    setText(dom.golfSwingBtn, t('golf.swing'));
    setText('#golfHud .golf-keys-hint', t('golf.keysHint'));
    setAttr(dom.golfClubPrev, 'title', t('golf.clubPrevTitle'));
    setAttr(dom.golfClubNext, 'title', t('golf.clubNextTitle'));
    const golfPillGroups = document.querySelectorAll('#golfHud .golf-shape-row .golf-pill-group');
    if (golfPillGroups[0]) golfPillGroups[0].setAttribute('aria-label', t('golf.shapeAria'));
    if (golfPillGroups[1]) golfPillGroups[1].setAttribute('aria-label', t('golf.loftAria'));
    setText('#golfHud [data-shape="0"]', t('golf.shapeStraight'));
    setText('#golfHud [data-loft="-1"]', t('golf.loftLow'));
    setText('#golfHud [data-loft="0"]', t('golf.loftStd'));
    setText('#golfHud [data-loft="1"]', t('golf.loftHigh'));
    setText('#golfScorecard .golf-sc-head > strong', t('golf.cardTitle'));
    setText(dom.golfResetRound, t('common.reset'));
    const scoreCols = [null, 'golf.hole', 'golf.par', 'golf.dist', 'golf.score'];
    document.querySelectorAll('#golfScorecard thead th').forEach((th, i) => {
      if (scoreCols[i]) th.textContent = t(scoreCols[i]);
    });

    // Refresh dynamic gameplay, journal, and open placard content
    resetPromptCache?.();
    gameplay.refreshLanguage?.();
    renderJournal();
    const curPlacard = getActivePlacard?.();
    if (curPlacard?.id) {
      const updatedPlacard = gameplay.getPlacardById?.(curPlacard.id);
      if (updatedPlacard) openPlacard(updatedPlacard);
    }
  };
}
