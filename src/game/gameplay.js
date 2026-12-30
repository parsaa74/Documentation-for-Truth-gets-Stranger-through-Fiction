import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
} from '../config/site.js';
import {
  QUEST_TITLE,
  COMPLETION_TITLE,
  QUEST_STAGES,
  TOWER_PLACARDS,
  canonicalLandmarkId,
  isStageComplete,
  isReadyForSynthesis,
} from './questData.js';
import {
  getLang,
  t,
  LANDMARKS_DE,
  QUEST_DE,
  PLACARDS_DE,
  NPC_ROLES_DE,
} from './i18n.js';

/**
 * Exploration Gameplay System for Galopprennbahn Bremen (2026):
 *  - 6 discoverable Bremen landmarks & exhibition sites with subtle brass field beacons
 *  - 5-stage quest storyline ("Spuren der Rennbahn") + tower archival placards
 *  - Interactive dialogue engine for the 5 named Bremen NPCs (weather, night & quest reactive)
 *  - 35mm Field Camera photo capture (`C`) saving live viewport snapshots into the Field Journal (`J`)
 *  - Persistent progress in `localStorage` (v2, backward-compatible with v1) + minimap marker feed
 */

const STORAGE_KEY = 'galopprennbahn_bremen_journal_v1';
const STORAGE_VERSION = 2;
const DEFAULT_FOOT_OFFSET = 0.90;

const cosTw = Math.cos(TOWER_ROTATION);
const sinTw = Math.sin(TOWER_ROTATION);
const BIKE_LABEL_KEYS = {
  'Grandstand Promenade': 'bike.label.grandstand',
  'ATLANTIC Hotel Forecourt': 'bike.label.hotel',
  'Rennplatz Bus 25 Cycleway': 'bike.label.rennplatz',
};

function getLocalizedBikeLabel(bike) {
  const raw = bike?.label || bike?.name;
  if (!raw) return t('bike.defaultName');
  const key = BIKE_LABEL_KEYS[raw];
  return key ? t(key) : raw;
}

function towerToWorld(lx, lz) {
  return [
    TOWER_POSITION.x + lx * cosTw + lz * sinTw,
    TOWER_POSITION.z - lx * sinTw + lz * cosTw,
  ];
}

function getItemXZ(item) {
  if (!item) return null;
  const x = item.worldPos?.x ?? item.position?.x ?? item.x;
  const z = item.worldPos?.z ?? item.position?.z ?? item.z;
  if (typeof x !== 'number' || typeof z !== 'number') return null;
  return [x, z];
}

function getItemFloorY(item) {
  return item?.floorY ?? item?.worldPos?.y ?? item?.position?.y ?? item?.y ?? 0;
}

export function createGameplaySystem({
  scene,
  terrainSystem,
  npcSystem,
  sleepingHorse,
  canvas,
  onJournalChange = null,
  onToast = null,
  onDialogueChange = null,
  onDiscovery = null,
  onOpenProjectorDesk = null,
  onOpenPlacard = null,
  onMountBike = null,
  onBoardBus = null,
  onVoiceLine = null,
  onVoiceStop = null,
  architecture = null,
  bicycle = null,
  busSystem = null,
}) {
  const root = new THREE.Group();
  root.name = 'Bremen Field Archive Beacons';
  scene.add(root);

  const sampleH = (x, z) => terrainSystem.sampleTerrainHeight(x, z);

  // Load persisted progress safely (backward-compatible v1 -> v2 upgrade)
  const saved = {
    landmarks: [],
    npcs: [],
    golfPlayed: false,
    photoLandmarks: [],
    placardsRead: [],
    projectorUsed: false,
    bikeRidden: false,
    quest: {
      stageIndex: 0,
      completedStages: [],
      completed: false,
      epilogueSeen: false,
    },
  };

  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.landmarks)) {
        saved.landmarks = parsed.landmarks.map(canonicalLandmarkId);
      }
      if (Array.isArray(parsed.npcs)) saved.npcs = parsed.npcs;
      saved.golfPlayed = Boolean(parsed.golfPlayed);
      if (Array.isArray(parsed.photoLandmarks)) {
        saved.photoLandmarks = parsed.photoLandmarks.map(canonicalLandmarkId);
      }
      if (Array.isArray(parsed.placardsRead)) saved.placardsRead = parsed.placardsRead;
      saved.projectorUsed = Boolean(parsed.projectorUsed);
      saved.bikeRidden = Boolean(parsed.bikeRidden);
      if (parsed.quest && typeof parsed.quest === 'object') {
        saved.quest = {
          stageIndex: Number.isFinite(parsed.quest.stageIndex) ? parsed.quest.stageIndex : 0,
          completedStages: Array.isArray(parsed.quest.completedStages) ? parsed.quest.completedStages : [],
          completed: Boolean(parsed.quest.completed),
          epilogueSeen: Boolean(parsed.quest.epilogueSeen),
        };
      }
    }
  } catch {
    // Ignore storage restriction
  }

  const discoveredLandmarks = new Set(saved.landmarks);
  const metNpcs = new Set(saved.npcs);
  const photoLandmarks = new Set(saved.photoLandmarks);
  const placardsRead = new Set(saved.placardsRead);
  let golfPlayed = saved.golfPlayed;
  let projectorUsed = saved.projectorUsed;
  let bikeRidden = saved.bikeRidden;

  const questState = {
    stageIndex: saved.quest.stageIndex,
    completedStages: new Set(saved.quest.completedStages),
    completed: saved.quest.completed,
    epilogueSeen: saved.quest.epilogueSeen,
  };

  const photos = []; // in-memory session contact sheet [{ id, title, subtitle, dataUrl }]

  function persist() {
    try {
      window.localStorage?.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: STORAGE_VERSION,
          landmarks: Array.from(discoveredLandmarks),
          npcs: Array.from(metNpcs),
          golfPlayed,
          photoLandmarks: Array.from(photoLandmarks),
          placardsRead: Array.from(placardsRead),
          projectorUsed,
          bikeRidden,
          quest: {
            stageIndex: questState.stageIndex,
            completedStages: Array.from(questState.completedStages),
            completed: questState.completed,
            epilogueSeen: questState.epilogueSeen,
          },
        })
      );
    } catch {
      // Ignore quota/privacy restrictions
    }
  }

  // Restore NPC met flags
  for (const npc of npcSystem.namedNpcs) {
    if (metNpcs.has(npc.id)) npc.met = true;
  }

  // =========================================================================
  // 1. SIX BREMEN LANDMARKS & SUBTLE BRASS SURVEY BEACONS
  // =========================================================================
  const shPos = sleepingHorse.worldPosition;
  const landmarkDefs = [
    {
      id: 'tower-optical',
      title: 'Commentator Tower Optical Deck',
      subtitle: 'DEHB01ALp0000SXw · 3-Floor Rear Projection',
      pos: towerToWorld(0.0, -7.2),
      radius: 7.8,
      note: 'Three rear-projection floors run Eadweard Muybridge’s 1887 gallop sequence through frosted diffusion film; footsteps along the straightaway release and desynchronize the timelines.',
    },
    {
      id: 'grandstand-1907',
      title: '1907 Arched Timber Grandstand',
      subtitle: 'Alte Tribüne · Zielgerade',
      pos: towerToWorld(33.5, -5.8),
      radius: 8.0,
      note: 'Built in 1907 along the home straight of Bremen-Vahr. Twelve arched white timber bays and tiered benches still overlook the 1.8 km turf oval after racing ended in 2018.',
    },
    {
      id: 'running-thunder',
      title: 'Running Thunder Meadow',
      subtitle: 'Infield Lawn · Calm Sleeping Thoroughbred',
      pos: [shPos.x, shPos.z],
      radius: 9.5,
      noPost: true, // Never put a metal post right next to the sleeping horse!
      note: 'An obsidian-black thoroughbred resting peacefully in the wind-swept infield meadow — a quiet living echo of Steve McQueen’s 2007 35mm work "Running Thunder".',
    },
    {
      id: 'fuehrring',
      title: 'Historic Führring Parade Ring',
      subtitle: 'Sattelplatz & Stepped Boxwood Hedges',
      pos: towerToWorld(48.0, 46.0),
      radius: 9.0,
      note: 'The oval gravel parade ring behind the grandstand where jockeys mounted before post time, still framed by clipped hedges and historic chestnut and birch trees.',
    },
    {
      id: 'boulevard-2026',
      title: 'Ludwig-Roselius-Allee · 2026 Bremen',
      subtitle: 'BSAG eCitaro Line 25 · Red-Brick Cycleway',
      pos: [-104.0, 198.2],
      radius: 9.0,
      note: 'Modern Bremen-Vahr right outside the gates: quiet electric BSAG Line 25 articulated buses, cargo e-bikes on red-brick cycleways, swb EV hyperchargers, and Mercedes-Benz EQ models built down the road in Sebaldsbrück.',
    },
    {
      id: 'tote-golf',
      title: 'Tote Pavilion & Infield Golf',
      subtitle: '9-Hole Par 34 · Mittelkampsfleet Ponds',
      pos: towerToWorld(84.0, -8.5),
      radius: 9.0,
      note: 'Twin octagonal betting halls now border a 30-hectare infield reclaimed by twelve rain-fed ponds, silver birches, and a windy 9-hole golf course.',
    },
  ];

  const brassMat = new THREE.MeshStandardNodeMaterial({ color: 0xbfa05a, roughness: 0.34, metalness: 0.78 });
  const postDarkMat = new THREE.MeshStandardNodeMaterial({ color: 0x202624, roughness: 0.55, metalness: 0.45 });

  const landmarks = landmarkDefs.map((def) => {
    const [wx, wz] = def.pos;
    const wy = sampleH(wx, wz);
    const g = new THREE.Group();
    g.position.set(wx, wy, wz);

    let orbMat = null;
    let orb = null;
    if (!def.noPost) {
      // Tasteful Bremen archival survey marker post (dark steel slender post + subtle warm brass lens cap)
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.040, 1.05, 8), postDarkMat);
      post.position.y = 0.52;
      post.castShadow = true;
      const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.03), brassMat);
      plaque.position.set(0, 0.96, 0.03);
      plaque.rotation.x = -0.35;
      orbMat = new THREE.MeshStandardNodeMaterial({
        color: 0xf2d282,
        emissive: 0xd9be78,
        emissiveIntensity: discoveredLandmarks.has(def.id) ? 0.15 : 1.05,
        roughness: 0.25,
      });
      orb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), orbMat);
      orb.position.y = 1.12;
      g.add(post, plaque, orb);
      root.add(g);
    }

    return {
      ...def,
      worldPos: new THREE.Vector3(wx, wy, wz),
      orb,
      orbMat,
    };
  });

  function findLandmarkById(id) {
    if (!id) return null;
    const canon = canonicalLandmarkId(id);
    return landmarks.find((lm) => lm.id === canon || lm.id === id) || null;
  }

  function getLandmarkText(lm, lang = getLang()) {
    if (!lm) return { title: '', subtitle: '', note: '' };
    const de = lang === 'de' ? LANDMARKS_DE[lm.id] : null;
    return {
      title: de?.title || lm.title,
      subtitle: de?.subtitle || lm.subtitle,
      note: de?.note || lm.note,
    };
  }

  function getNpcRole(npc, lang = getLang()) {
    if (!npc) return '';
    if (typeof npc.getRole === 'function') return npc.getRole(lang);
    return lang === 'de' && NPC_ROLES_DE[npc.id] ? NPC_ROLES_DE[npc.id] : npc.role;
  }

  // =========================================================================
  // 2. QUEST ENGINE ("Spuren der Rennbahn") & ARCHIVAL PLACARDS
  // =========================================================================
  function buildQuestEvalState() {
    return {
      metNpcs,
      discoveredLandmarks,
      photoLandmarks,
      placardsRead,
      projectorUsed,
      bikeRidden,
      epilogueSeen: questState.epilogueSeen,
      photosCount: photos.length,
    };
  }

  function recalculateQuest({ silent = false } = {}) {
    const evalState = buildQuestEvalState();
    const newlyCompleted = [];

    for (let i = 0; i < 4; i++) {
      const st = QUEST_STAGES[i];
      if (isStageComplete(st, evalState) && !questState.completedStages.has(st.id)) {
        questState.completedStages.add(st.id);
        newlyCompleted.push(st);
      }
    }

    const readyForSynthesis = isReadyForSynthesis(evalState);
    if (questState.epilogueSeen) {
      questState.completed = true;
      const finalStage = QUEST_STAGES[4];
      if (!questState.completedStages.has(finalStage.id)) {
        questState.completedStages.add(finalStage.id);
        newlyCompleted.push(finalStage);
      }
    }

    if (questState.completed || readyForSynthesis) {
      questState.stageIndex = 4;
    } else {
      let nextIdx = 0;
      while (nextIdx < 4 && questState.completedStages.has(QUEST_STAGES[nextIdx].id)) {
        nextIdx++;
      }
      questState.stageIndex = nextIdx;
    }

    if (!silent && newlyCompleted.length > 0) {
      const isDe = getLang() === 'de';
      const compTitle = isDe ? QUEST_DE.completionTitle : COMPLETION_TITLE;
      for (const st of newlyCompleted) {
        const isFinal = st.id === 'curatorial-synthesis';
        const stTitle = (isDe && QUEST_DE.stages?.[st.id]?.title) || st.title;
        if (onToast) {
          onToast(
            isFinal
              ? t('toast.questComplete', { title: compTitle })
              : t('toast.questStageComplete', { title: stTitle })
          );
        }
        if (onDiscovery) {
          onDiscovery('quest', {
            stageId: st.id,
            stageIndex: st.index,
            title: stTitle,
            completed: questState.completed,
            completionTitle: isFinal ? compTitle : null,
          });
        }
      }
    }

    return newlyCompleted;
  }

  // Silently sync quest state with loaded save data
  recalculateQuest({ silent: true });

  function getQuestSnapshot() {
    const isDe = getLang() === 'de';
    const evalState = buildQuestEvalState();
    const readyForSynthesis = isReadyForSynthesis(evalState);
    const stages = QUEST_STAGES.map((st) => {
      const stDe = isDe ? QUEST_DE.stages?.[st.id] : null;
      const objectives = st.objectives.map((obj) => ({
        id: obj.id,
        kind: obj.kind,
        targetId: obj.targetId,
        label: stDe?.objectives?.[obj.id] || obj.label,
        done: obj.check(evalState),
      }));
      const done =
        questState.completedStages.has(st.id) ||
        (st.index < 4 ? objectives.every((o) => o.done) : questState.epilogueSeen);
      return {
        index: st.index,
        id: st.id,
        title: stDe?.title || st.title,
        summary: stDe?.summary || st.summary,
        done,
        objectives,
      };
    });

    const activeStage = stages[Math.min(questState.stageIndex, stages.length - 1)] || stages[0];
    const nextObjective = questState.completed
      ? null
      : activeStage.objectives.find((o) => !o.done) || activeStage.objectives[0] || null;

    return {
      title: isDe ? QUEST_DE.title : QUEST_TITLE,
      completionTitle: isDe ? QUEST_DE.completionTitle : COMPLETION_TITLE,
      stageIndex: questState.stageIndex,
      totalStages: QUEST_STAGES.length,
      completedStages: Array.from(questState.completedStages),
      completed: questState.completed,
      epilogueSeen: questState.epilogueSeen,
      readyForSynthesis,
      activeStage,
      stages,
      nextObjective,
    };
  }

  function getPlacardById(id) {
    if (!id) return null;
    const base = TOWER_PLACARDS.find((p) => p.id === id) || null;
    if (!base) return null;
    if (getLang() === 'de' && PLACARDS_DE[base.id]) {
      return { ...base, ...PLACARDS_DE[base.id] };
    }
    return base;
  }

  function recordProjectorUsed() {
    const isNew = !projectorUsed;
    projectorUsed = true;
    recalculateQuest();
    persist();
    emitJournal();
    if (isNew && onToast) {
      onToast(t('toast.projectorOperated'));
    }
    return isNew;
  }

  function recordBikeRidden() {
    const isNew = !bikeRidden;
    bikeRidden = true;
    recalculateQuest();
    persist();
    emitJournal();
    if (isNew && onToast) {
      onToast(t('toast.bikeLogged'));
    }
    return isNew;
  }

  function recordPlacardRead(id) {
    if (!id) return false;
    const isNew = !placardsRead.has(id);
    if (isNew) {
      placardsRead.add(id);
      recalculateQuest();
      persist();
      emitJournal();
    }
    return isNew;
  }

  // =========================================================================
  // 3. DIALOGUE STATE & INTERACTION ENGINE
  // =========================================================================
  let activeDialogue = null; // { npc, lines: string[], index: number, ctx: object }

  function emitJournal() {
    if (onJournalChange) onJournalChange(getJournalSnapshot());
  }

  function emitDialogue() {
    if (onDialogueChange) {
      onDialogueChange(
        activeDialogue
          ? {
              open: true,
              speaker: activeDialogue.npc.name,
              role: getNpcRole(activeDialogue.npc),
              text: activeDialogue.lines[activeDialogue.index],
              page: activeDialogue.index + 1,
              total: activeDialogue.lines.length,
            }
          : { open: false }
      );
    }
  }

  function openDialogue(npc, weatherState = null) {
    if (!npc) return;
    if (activeDialogue?.npc && activeDialogue.npc !== npc) {
      activeDialogue.npc.talking = false;
    }

    const lang = getLang();
    const alreadyMet = metNpcs.has(npc.id);
    const questSnap = getQuestSnapshot();
    const completingSynthesis =
      npc.id === 'maren' && questSnap.readyForSynthesis && !questState.epilogueSeen;

    const baseCtx = {
      isNight: (weatherState?.daylight ?? 0.7) < 0.22,
      isWet: (weatherState?.wetness ?? 0.2) > 0.45,
      alreadyMet,
      met: alreadyMet,
      completingSynthesis,
    };
    const ctx = {
      ...baseCtx,
      lang,
      quest: questSnap,
    };
    const lines = npc.getDialogue(ctx) || [];
    npc.talking = true;
    activeDialogue = { npc, lines, index: 0, ctx: baseCtx };

    const role = getNpcRole(npc, lang);
    let changed = false;
    if (!alreadyMet) {
      metNpcs.add(npc.id);
      npc.met = true;
      changed = true;
      if (onToast) onToast(t('toast.metNpc', { name: npc.name, role }));
      if (onDiscovery) onDiscovery('npc', { id: npc.id, name: npc.name, role });
    }

    if (completingSynthesis) {
      questState.epilogueSeen = true;
      questState.completed = true;
      changed = true;
    }

    if (changed) {
      recalculateQuest();
      persist();
      emitJournal();
    }

    emitDialogue();
    if (lines.length > 0) {
      onVoiceLine?.(npc.id, lines[0], npc.worldPos, lang);
    }
  }

  function advanceDialogue() {
    if (!activeDialogue) return false;
    if (activeDialogue.index + 1 < activeDialogue.lines.length) {
      activeDialogue.index++;
      emitDialogue();
      onVoiceLine?.(
        activeDialogue.npc.id,
        activeDialogue.lines[activeDialogue.index],
        activeDialogue.npc.worldPos,
        getLang()
      );
      return true;
    }
    closeDialogue();
    return false;
  }

  function closeDialogue() {
    if (!activeDialogue) return;
    activeDialogue.npc.talking = false;
    activeDialogue = null;
    emitDialogue();
    onVoiceStop?.();
  }

  function refreshLanguage() {
    const lang = getLang();
    if (activeDialogue) {
      const ctx = {
        ...activeDialogue.ctx,
        lang,
        quest: getQuestSnapshot(),
      };
      const nextLines = activeDialogue.npc.getDialogue(ctx) || [];
      if (nextLines.length > 0) {
        activeDialogue.lines = nextLines;
        activeDialogue.index = Math.min(activeDialogue.index, nextLines.length - 1);
        emitDialogue();
        onVoiceLine?.(
          activeDialogue.npc.id,
          activeDialogue.lines[activeDialogue.index],
          activeDialogue.npc.worldPos,
          lang
        );
      } else {
        closeDialogue();
      }
    }
    emitJournal();
  }

  function discoverLandmark(lm, photoUrl = null, { skipQuest = false } = {}) {
    if (!lm) return false;
    const loc = getLandmarkText(lm);
    const isNew = !discoveredLandmarks.has(lm.id);
    if (isNew) {
      discoveredLandmarks.add(lm.id);
      if (lm.orbMat) lm.orbMat.emissiveIntensity = 0.15;
    }
    if (photoUrl) {
      const existing = photos.find((p) => p.id === lm.id);
      const entry = {
        id: lm.id,
        title: loc.title,
        subtitle: loc.subtitle,
        dataUrl: photoUrl,
      };
      if (existing) Object.assign(existing, entry);
      else photos.unshift(entry);
      if (photos.length > 10) photos.pop();
    }
    if (isNew && onDiscovery) {
      onDiscovery('landmark', { id: lm.id, title: loc.title, subtitle: loc.subtitle });
    }
    if (!skipQuest) {
      recalculateQuest();
    }
    if (isNew || photoUrl) persist();
    emitJournal();
    if (onToast) {
      onToast(
        isNew
          ? t('toast.fieldNoteLogged', {
              count: discoveredLandmarks.size,
              total: landmarks.length,
              title: loc.title,
            })
          : t('toast.observedLandmark', { title: loc.title })
      );
    }
    return isNew;
  }

  function markGolfPlayed() {
    if (!golfPlayed) {
      golfPlayed = true;
      persist();
      emitJournal();
    }
  }

  function findNearestPhotoLandmark(playerPos) {
    if (!playerPos) return null;
    let best = null;
    let bestDist = Infinity;
    for (const lm of landmarks) {
      const limit = lm.id === 'running-thunder' ? 26.0 : lm.radius + 10.0;
      const d = Math.hypot(playerPos.x - lm.worldPos.x, playerPos.z - lm.worldPos.z);
      if (d <= limit && d < bestDist) {
        best = lm;
        bestDist = d;
      }
    }
    return best;
  }

  /** Capture a 35mm contact-sheet photo from the live canvas, automatically discovering nearby landmarks! */
  function captureFieldPhoto(playerPos, weatherState = null) {
    let dataUrl = null;
    try {
      const thumb = document.createElement('canvas');
      thumb.width = 320;
      thumb.height = 180;
      const tctx = thumb.getContext('2d');
      tctx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
      dataUrl = thumb.toDataURL('image/jpeg', 0.78);
    } catch {
      dataUrl = null;
    }

    const nearLm = findNearestPhotoLandmark(playerPos);
    if (nearLm) {
      const loc = getLandmarkText(nearLm);
      photoLandmarks.add(nearLm.id);
      discoverLandmark(nearLm, dataUrl, { skipQuest: true });
      if (onDiscovery) {
        onDiscovery('photo', { landmarkId: nearLm.id, title: loc.title });
      }
      recalculateQuest();
      persist();
      emitJournal();
      return { landmark: nearLm.id, title: loc.title, dataUrl };
    }

    const label = weatherState?.label || 'Galopprennbahn Bremen';
    const entry = {
      id: `snap-${Date.now()}`,
      title: t('toast.snapshotTitle'),
      subtitle: label,
      dataUrl,
    };
    photos.unshift(entry);
    if (photos.length > 10) photos.pop();
    if (onDiscovery) {
      onDiscovery('photo', { landmarkId: null, title: entry.title });
    }
    recalculateQuest();
    persist();
    emitJournal();
    if (onToast) onToast(t('toast.savedPhoto'));
    return { landmark: null, title: entry.title, dataUrl };
  }

  function findNearestLandmark(playerPos, maxOverride = null) {
    if (!playerPos) return null;
    let best = null;
    let bestDist = Infinity;
    for (const lm of landmarks) {
      const limit = maxOverride ?? lm.radius;
      const d = Math.hypot(playerPos.x - lm.worldPos.x, playerPos.z - lm.worldPos.z);
      if (d < limit && d < bestDist) {
        best = lm;
        bestDist = d;
      }
    }
    return best;
  }

  function findNearestInteriorItem(items, playerPos, footY, maxHorizDist) {
    if (!items || !items.length || !playerPos) return null;
    let best = null;
    let bestDist = maxHorizDist;
    for (const item of items) {
      const xz = getItemXZ(item);
      if (!xz) continue;
      const fy = getItemFloorY(item);
      if (Math.abs(footY - fy) >= 1.35) continue;
      const d = Math.hypot(playerPos.x - xz[0], playerPos.z - xz[1]);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  /**
   * Compute unified contextual prompt when exploring in POV mode.
   * Strict priority:
   *  1) Active dialogue
   *  2) Active placard
   *  3) nearestRearDoor
   *  4) Nearest architecture.interiorConsoles
   *  5) Nearest architecture.interiorPlacards
   *  6) Nearest named NPC (4.4 m)
   *  7) Nearest playable bike (3.2 m, when not already riding)
   *  8) Nearest landmark
   */
  function getInteractionContext(playerPos, nearestRearDoor = null, extra = {}) {
    if (activeDialogue) {
      return {
        type: 'dialogue',
        key: 'E',
        label: t('prompt.dialogueLabel'),
        prompt: t('prompt.dialogue'),
        target: activeDialogue.npc,
      };
    }

    if (extra?.placardOpen) {
      return {
        type: 'placard',
        key: 'E',
        label: t('prompt.placardCloseLabel'),
        prompt: t('prompt.placardClose'),
        target: null,
      };
    }

    if (nearestRearDoor) {
      const open = Boolean(nearestRearDoor.open);
      return {
        type: 'door',
        key: 'E',
        label: open ? t('prompt.doorCloseLabel') : t('prompt.doorOpenLabel'),
        prompt: open ? t('prompt.doorClose') : t('prompt.doorOpen'),
        target: nearestRearDoor,
      };
    }

    const footY =
      typeof extra?.playerFootY === 'number'
        ? extra.playerFootY
        : playerPos
          ? playerPos.y - DEFAULT_FOOT_OFFSET
          : 0;

    const consoleTarget = findNearestInteriorItem(
      architecture?.interiorConsoles,
      playerPos,
      footY,
      2.45
    );
    if (consoleTarget) {
      const title =
        getLang() === 'de'
          ? consoleTarget.floorLabel
            ? t('prompt.projectorDeskFloor', { floor: consoleTarget.floorLabel })
            : t('prompt.projectorDeskDefault')
          : consoleTarget.label ||
            (consoleTarget.floorLabel
              ? t('prompt.projectorDeskFloor', { floor: consoleTarget.floorLabel })
              : t('prompt.projectorDeskDefault'));
      return {
        type: 'projector-console',
        key: 'E',
        label: title,
        prompt: t('prompt.projectorDesk', { title }),
        target: consoleTarget,
      };
    }

    const placardTarget = findNearestInteriorItem(
      architecture?.interiorPlacards,
      playerPos,
      footY,
      2.15
    );
    if (placardTarget) {
      const placardId = placardTarget.id || placardTarget.placardId;
      const placardInfo = getPlacardById(placardId);
      const title = placardInfo?.title || placardTarget.title || t('prompt.placardDefault');
      return {
        type: 'placard',
        key: 'E',
        label: t('prompt.placardReadLabel', { title }),
        prompt: t('prompt.placardRead', { title }),
        target: placardTarget,
      };
    }

    const boardable =
      !extra?.ridingBus && typeof busSystem?.getBoardableBus === 'function'
        ? busSystem.getBoardableBus(playerPos, 6.4)
        : null;
    const npc = npcSystem.findNearestNpc(playerPos, 4.4);
    const npcDist = npc
      ? Math.hypot(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z)
      : Infinity;

    // Prioritize an open BSAG Bus 25 at a stop over nearby standing NPCs (e.g., Lina at Rennplatz)
    // unless the player is literally face-to-face (< 1.1m) with the NPC!
    if (boardable && !(npc && npcDist < 1.1 && npcDist < boardable.distance)) {
      const lblKey = boardable.vordereinstieg
        ? 'prompt.boardBusFrontLabel'
        : 'prompt.boardBusLabel';
      return {
        type: 'bus-board',
        key: 'E',
        label: t(lblKey, { dest: boardable.destination }),
        prompt: t('prompt.boardBus', { dest: boardable.destination }),
        target: boardable,
      };
    }

    if (npc) {
      const shortRole = getNpcRole(npc).split('·')[0].trim();
      return {
        type: 'npc',
        key: 'E',
        label: t('prompt.talkNpcLabel', { name: npc.name, role: shortRole }),
        prompt: t('prompt.talkNpc', { name: npc.name, role: shortRole }),
        target: npc,
      };
    }

    if (!extra?.ridingBike && !extra?.ridingBus && typeof bicycle?.getNearestMountableBike === 'function') {
      const bike = bicycle.getNearestMountableBike(playerPos, 3.2);
      if (bike) {
        const bikeName = getLocalizedBikeLabel(bike);
        return {
          type: 'bike',
          key: 'E',
          label: t('prompt.rideBikeLabel', { name: bikeName }),
          prompt: t('prompt.rideBike', { name: bikeName }),
          target: bike,
        };
      }
    }

    const lm = findNearestLandmark(playerPos);
    if (lm) {
      const loc = getLandmarkText(lm);
      const done = discoveredLandmarks.has(lm.id);
      const needsPhoto = !photoLandmarks.has(lm.id);
      if (!done) {
        return {
          type: 'landmark',
          key: 'E',
          label: t('prompt.landmarkLogLabel', { title: loc.title }),
          prompt: t('prompt.landmarkLog', { title: loc.title }),
          target: lm,
        };
      }
      return {
        type: 'landmark',
        key: 'C',
        label: needsPhoto ? t('prompt.landmarkPhotoLabel', { title: loc.title }) : loc.title,
        prompt: t('prompt.landmarkPhoto', { title: loc.title }),
        target: lm,
      };
    }

    if (!extra?.ridingBus && typeof busSystem?.getWaitingStopInfo === 'function') {
      const waitInfo = busSystem.getWaitingStopInfo(playerPos);
      if (waitInfo) {
        const eta = waitInfo.arrivingNow ? t('prompt.busArriving') : `${waitInfo.etaMin} min`;
        return {
          type: 'bus-wait',
          key: 'H',
          label: t('prompt.busWaitingLabel', {
            stop: waitInfo.stopName,
            dest: waitInfo.destination,
            eta,
          }),
          prompt: t('prompt.busWaitingLabel', {
            stop: waitInfo.stopName,
            dest: waitInfo.destination,
            eta,
          }),
          target: waitInfo,
        };
      }
    }

    return null;
  }

  function triggerInteract(playerPos, nearestRearDoor = null, weatherState = null, extra = {}) {
    const ctx = getInteractionContext(playerPos, nearestRearDoor, extra);
    if (!ctx) return { action: 'none' };

    if (ctx.type === 'dialogue') {
      advanceDialogue();
      return { action: 'dialogue' };
    }
    if (ctx.type === 'placard' && extra?.placardOpen) {
      if (onOpenPlacard) onOpenPlacard(null);
      return { action: 'placard-close' };
    }
    if (ctx.type === 'door' && ctx.target) {
      ctx.target.open = !ctx.target.open;
      ctx.target.targetAngle = ctx.target.open ? -Math.PI * 0.56 : 0;
      return { action: 'door', open: ctx.target.open };
    }
    if (ctx.type === 'projector-console') {
      recordProjectorUsed();
      if (onOpenProjectorDesk) onOpenProjectorDesk(ctx.target);
      return { action: 'projector-console', target: ctx.target };
    }
    if (ctx.type === 'placard' && ctx.target) {
      const placardId = ctx.target.id || ctx.target.placardId;
      const placard = getPlacardById(placardId) || ctx.target;
      recordPlacardRead(placard.id || placardId);
      if (onOpenPlacard) onOpenPlacard(placard);
      return { action: 'placard', id: placard.id || placardId, placard };
    }
    if (ctx.type === 'npc' && ctx.target) {
      openDialogue(ctx.target, weatherState);
      return { action: 'npc', id: ctx.target.id };
    }
    if (ctx.type === 'bus-board' && ctx.target) {
      const boarded = onBoardBus ? onBoardBus(ctx.target) : true;
      return { action: 'bus-board', target: ctx.target, ok: Boolean(boarded) };
    }
    if (ctx.type === 'bike' && ctx.target) {
      const mounted = onMountBike ? onMountBike(ctx.target) : true;
      if (mounted !== false) recordBikeRidden();
      return { action: 'bike', target: ctx.target };
    }
    if (ctx.type === 'landmark' && ctx.target) {
      discoverLandmark(ctx.target, null);
      return { action: 'landmark', id: ctx.target.id };
    }
    return { action: 'none' };
  }

  function resetProgress() {
    discoveredLandmarks.clear();
    metNpcs.clear();
    photoLandmarks.clear();
    placardsRead.clear();
    golfPlayed = false;
    projectorUsed = false;
    bikeRidden = false;
    questState.stageIndex = 0;
    questState.completedStages.clear();
    questState.completed = false;
    questState.epilogueSeen = false;
    photos.length = 0;
    for (const npc of npcSystem.namedNpcs) npc.met = false;
    for (const lm of landmarks) {
      if (lm.orbMat) lm.orbMat.emissiveIntensity = 1.05;
    }
    persist();
    emitJournal();
    if (onToast) onToast(t('toast.journalCleared'));
  }

  function getJournalSnapshot() {
    const lang = getLang();
    return {
      landmarks: landmarks.map((lm) => {
        const loc = getLandmarkText(lm, lang);
        return {
          id: lm.id,
          title: loc.title,
          subtitle: loc.subtitle,
          note: loc.note,
          discovered: discoveredLandmarks.has(lm.id),
          photographed: photoLandmarks.has(lm.id),
        };
      }),
      npcs: npcSystem.namedNpcs.map((n) => ({
        id: n.id,
        name: n.name,
        role: getNpcRole(n, lang),
        met: metNpcs.has(n.id),
      })),
      discoveredCount: discoveredLandmarks.size,
      totalLandmarks: landmarks.length,
      metCount: metNpcs.size,
      totalNpcs: npcSystem.namedNpcs.length,
      golfPlayed,
      projectorUsed,
      bikeRidden,
      photos: photos.map((p) => {
        const lm = findLandmarkById(p.id);
        if (lm) {
          const loc = getLandmarkText(lm, lang);
          return { ...p, title: loc.title, subtitle: loc.subtitle };
        }
        if (String(p.id).startsWith('snap-')) {
          return { ...p, title: t('toast.snapshotTitle') };
        }
        return { ...p };
      }),
      photoLandmarks: Array.from(photoLandmarks),
      placardsRead: Array.from(placardsRead),
      quest: getQuestSnapshot(),
    };
  }

  function resolveQuestMarker() {
    const q = getQuestSnapshot();
    if (q.completed || !q.nextObjective) return null;
    const obj = q.nextObjective;

    if (obj.kind === 'npc' || obj.kind === 'epilogue') {
      const npc =
        npcSystem.getNpcById?.(obj.targetId) ||
        npcSystem.namedNpcs.find((n) => n.id === obj.targetId);
      if (npc) {
        return { kind: 'quest', x: npc.worldPos.x, z: npc.worldPos.z, label: obj.label };
      }
    }

    if (obj.kind === 'landmark' || obj.kind === 'photo') {
      const lm = findLandmarkById(obj.targetId);
      if (lm) {
        return { kind: 'quest', x: lm.worldPos.x, z: lm.worldPos.z, label: obj.label };
      }
    }

    if (obj.kind === 'projector') {
      const firstConsole = architecture?.interiorConsoles?.[0];
      const xz = getItemXZ(firstConsole);
      return {
        kind: 'quest',
        x: xz ? xz[0] : TOWER_POSITION.x,
        z: xz ? xz[1] : TOWER_POSITION.z,
        label: obj.label,
      };
    }

    if (obj.kind === 'bike') {
      const bikeMarkers = bicycle?.getBikeMarkers?.() || [];
      if (bikeMarkers.length > 0 && typeof bikeMarkers[0].x === 'number') {
        return {
          kind: 'quest',
          x: bikeMarkers[0].x,
          z: bikeMarkers[0].z,
          label: obj.label,
        };
      }
      const lm = findLandmarkById('boulevard-2026');
      if (lm) {
        return { kind: 'quest', x: lm.worldPos.x, z: lm.worldPos.z, label: obj.label };
      }
    }

    return null;
  }

  function getMapMarkers() {
    const out = [];
    for (const lm of landmarks) {
      out.push({
        x: lm.worldPos.x,
        z: lm.worldPos.z,
        kind: 'landmark',
        done: discoveredLandmarks.has(lm.id),
      });
    }
    for (const npc of npcSystem.namedNpcs) {
      out.push({
        x: npc.worldPos.x,
        z: npc.worldPos.z,
        kind: 'npc',
        done: metNpcs.has(npc.id),
      });
    }
    if (typeof bicycle?.getBikeMarkers === 'function') {
      const bikes = bicycle.getBikeMarkers() || [];
      for (const b of bikes) {
        if (b && typeof b.x === 'number' && typeof b.z === 'number') {
          out.push({ ...b, kind: 'bike' });
        }
      }
    }
    if (typeof busSystem?.getMinimapMarkers === 'function') {
      const busMarks = busSystem.getMinimapMarkers() || [];
      for (const bm of busMarks) {
        if (bm && typeof bm.x === 'number' && typeof bm.z === 'number') {
          out.push(bm);
        }
      }
    }
    const questMarker = resolveQuestMarker();
    if (questMarker) {
      out.push(questMarker);
    }
    return out;
  }

  function update(nowSec, playerPos) {
    // Gentle pulse on undiscovered landmark brass orbs
    for (const lm of landmarks) {
      if (!lm.orb || !lm.orbMat) continue;
      if (!discoveredLandmarks.has(lm.id)) {
        lm.orb.position.y = 1.12 + Math.sin(nowSec * 2.2 + lm.worldPos.x) * 0.03;
        lm.orbMat.emissiveIntensity = 0.85 + Math.sin(nowSec * 2.6) * 0.30;
      }
    }
    // Auto-close dialogue if player walks far away (> 9.5 m)
    if (activeDialogue && playerPos) {
      const d = Math.hypot(
        playerPos.x - activeDialogue.npc.worldPos.x,
        playerPos.z - activeDialogue.npc.worldPos.z
      );
      if (d > 9.5) closeDialogue();
    }
  }

  return {
    root,
    isDialogueOpen: () => Boolean(activeDialogue),
    getActiveDialogueTarget: () => activeDialogue?.npc?.worldPos || null,
    openDialogue,
    advanceDialogue,
    closeDialogue,
    refreshLanguage,
    getInteractionContext,
    triggerInteract,
    captureFieldPhoto,
    capturePhoto: captureFieldPhoto,
    recordProjectorUsed,
    recordBikeRidden,
    recordPlacardRead,
    getQuestSnapshot,
    getPlacardById,
    markGolfPlayed,
    resetProgress,
    getJournalSnapshot,
    getMapMarkers,
    update,
  };
}
