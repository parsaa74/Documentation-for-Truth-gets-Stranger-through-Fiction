import { t } from '../game/i18n.js';
import { escapeHtml } from './domRefs.js';

/**
 * Pure DOM view renderers for Golf HUD, NPC Dialogue, Field Journal,
 * Projector Control Desk, and Seasonal Weather summary.
 */

export function getLocalizedSeasonName(seasonId) {
  if (seasonId === 'auto') return t('options.season.exhibition');
  return t(`options.season.${seasonId}`);
}

export function getLocalizedWeatherName(descKey, fallback) {
  const key = `options.weather.${descKey}`;
  const localized = t(key);
  return localized === key ? fallback : localized;
}

export function renderGolfHudView(dom, snap, helpers) {
  if (!dom.golfHud || !snap) return;
  const { formatScoreToPar, holes, holeDistanceMeters } = helpers;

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

  const tel = snap.telemetry;
  dom.golfCarry.textContent = tel.carryM > 0 ? `${tel.carryM} m` : '—';
  dom.golfTotal.textContent = tel.totalM > 0 ? `${tel.totalM} m` : '—';
  dom.golfApex.textContent = tel.apexM > 0 ? `${tel.apexM.toFixed(1)} m` : '—';
  dom.golfBallSpeed.textContent = tel.ballSpeedKmh > 0 ? `${tel.ballSpeedKmh} km/h` : '—';
  dom.golfSpin.textContent = tel.spinRpm > 0 ? `${tel.spinRpm}` : '—';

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

  if (dom.golfScoreRows && holes && holeDistanceMeters) {
    dom.golfScoreRows.innerHTML = snap.scorecard
      .map((row, idx) => {
        const dist = holeDistanceMeters(holes[idx]);
        const cur = snap.playMode === 'course' && idx === snap.holeIndex ? ' class="current"' : '';
        return `<tr data-hole="${idx}"${cur}><td>${row.hole}</td><td>${row.name}</td><td>${row.par}</td><td>${dist} m</td><td>${row.strokes ?? '—'}</td></tr>`;
      })
      .join('');
  }
}

export function renderDialogueView(dom, dlg) {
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

export function renderJournalView(dom, data) {
  if (!data || !dom.journalSummary || !dom.journalLandmarks || !dom.journalNpcs || !dom.journalPhotos) return;
  dom.journalSummary.textContent = t('journal.summary', {
    discovered: data.discoveredCount,
    totalLandmarks: data.totalLandmarks,
    met: data.metCount,
    totalNpcs: data.totalNpcs,
  });

  const q = data.quest;
  if (dom.journalProgressFill) {
    const totalItems = data.totalLandmarks + data.totalNpcs + (q?.totalStages || 0);
    const doneItems = data.discoveredCount + data.metCount + (q?.completedStages?.length || 0);
    const pct = totalItems > 0 ? Math.min(100, (doneItems / totalItems) * 100) : 0;
    dom.journalProgressFill.style.width = `${pct.toFixed(1)}%`;
  }

  if (q) {
    if (dom.journalQuestBadge) {
      dom.journalQuestBadge.textContent = q.completed ? t('journal.archiveComplete') : q.title;
    }
    if (dom.journalQuestTitle) {
      dom.journalQuestTitle.textContent = q.completed ? q.completionTitle : q.activeStage?.title || q.title;
    }
    if (dom.journalQuestStage) {
      dom.journalQuestStage.textContent = q.completed
        ? `${q.totalStages} / ${q.totalStages}`
        : t('journal.stageProgress', { stage: q.stageIndex + 1, total: q.totalStages });
    }
    if (dom.journalQuestSteps) {
      const stepsHtml = q.completed
        ? q.stages.map((st) => `<li class="done"><strong>✓ ${escapeHtml(st.title)}</strong></li>`).join('')
        : (q.activeStage?.objectives || [])
            .map((obj) => `<li class="${obj.done ? 'done' : ''}"><span>${obj.done ? '✓ ' : '◇ '}${escapeHtml(obj.label)}</span></li>`)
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

export function syncProjectorPanelView(dom, architecture, cs) {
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

export function syncSeasonAndWeatherView(dom, state) {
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
