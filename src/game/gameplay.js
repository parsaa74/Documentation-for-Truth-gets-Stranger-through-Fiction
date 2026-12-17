import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
} from '../config/site.js';

/**
 * Exploration Gameplay System for Galopprennbahn Bremen (2026):
 *  - 6 discoverable Bremen landmarks & exhibition sites with subtle brass field beacons
 *  - Interactive dialogue engine for the 5 named Bremen NPCs (weather & night reactive)
 *  - 35mm Field Camera photo capture (`C`) saving live viewport snapshots into the Field Journal (`J`)
 *  - Persistent progress in `localStorage` + minimap marker feed
 */

const STORAGE_KEY = 'galopprennbahn_bremen_journal_v1';

const cosTw = Math.cos(TOWER_ROTATION);
const sinTw = Math.sin(TOWER_ROTATION);
function towerToWorld(lx, lz) {
  return [
    TOWER_POSITION.x + lx * cosTw + lz * sinTw,
    TOWER_POSITION.z - lx * sinTw + lz * cosTw,
  ];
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
}) {
  const root = new THREE.Group();
  root.name = 'Bremen Field Archive Beacons';
  scene.add(root);

  const sampleH = (x, z) => terrainSystem.sampleTerrainHeight(x, z);

  // Load persisted progress safely
  let saved = { landmarks: [], npcs: [], golfPlayed: false };
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.landmarks)) saved.landmarks = parsed.landmarks;
      if (Array.isArray(parsed.npcs)) saved.npcs = parsed.npcs;
      saved.golfPlayed = Boolean(parsed.golfPlayed);
    }
  } catch {
    // Ignore storage restriction
  }

  const discoveredLandmarks = new Set(saved.landmarks);
  const metNpcs = new Set(saved.npcs);
  let golfPlayed = saved.golfPlayed;
  const photos = []; // in-memory session contact sheet [{ id, title, timeLabel, dataUrl }]

  function persist() {
    try {
      window.localStorage?.setItem(
        STORAGE_KEY,
        JSON.stringify({
          landmarks: Array.from(discoveredLandmarks),
          npcs: Array.from(metNpcs),
          golfPlayed,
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

  // =========================================================================
  // 2. DIALOGUE STATE & INTERACTION ENGINE
  // =========================================================================
  let activeDialogue = null; // { npc, lines: string[], index: number }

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
              role: activeDialogue.npc.role,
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
    const ctx = {
      isNight: (weatherState?.daylight ?? 0.7) < 0.22,
      isWet: (weatherState?.wetness ?? 0.2) > 0.45,
    };
    const lines = npc.getDialogue(ctx);
    npc.talking = true;
    activeDialogue = { npc, lines, index: 0 };

    if (!metNpcs.has(npc.id)) {
      metNpcs.add(npc.id);
      npc.met = true;
      persist();
      emitJournal();
      if (onToast) onToast(`Met ${npc.name} — ${npc.role}`);
    }
    emitDialogue();
  }

  function advanceDialogue() {
    if (!activeDialogue) return false;
    if (activeDialogue.index + 1 < activeDialogue.lines.length) {
      activeDialogue.index++;
      emitDialogue();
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
  }

  function discoverLandmark(lm, photoUrl = null) {
    if (!lm) return false;
    const isNew = !discoveredLandmarks.has(lm.id);
    if (isNew) {
      discoveredLandmarks.add(lm.id);
      if (lm.orbMat) lm.orbMat.emissiveIntensity = 0.15;
      persist();
    }
    if (photoUrl) {
      const existing = photos.find((p) => p.id === lm.id);
      const entry = {
        id: lm.id,
        title: lm.title,
        subtitle: lm.subtitle,
        dataUrl: photoUrl,
      };
      if (existing) Object.assign(existing, entry);
      else photos.unshift(entry);
      if (photos.length > 10) photos.pop();
    }
    emitJournal();
    if (onToast) {
      onToast(
        isNew
          ? `Field Note Logged (${discoveredLandmarks.size}/${landmarks.length}): ${lm.title}`
          : `Observed: ${lm.title}`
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

    const nearLm = findNearestLandmark(playerPos, 24.0);
    if (nearLm) {
      discoverLandmark(nearLm, dataUrl);
      return { landmark: nearLm.id, title: nearLm.title, dataUrl };
    }
    const label = weatherState?.label || 'Galopprennbahn Bremen';
    const entry = {
      id: `snap-${Date.now()}`,
      title: 'Bremen Field Snapshot',
      subtitle: label,
      dataUrl,
    };
    photos.unshift(entry);
    if (photos.length > 10) photos.pop();
    emitJournal();
    if (onToast) onToast('Saved 35mm field photo to Journal (J)');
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

  /** Compute unified contextual prompt when exploring in POV mode. */
  function getInteractionContext(playerPos, nearDoor = null) {
    if (activeDialogue) {
      return { type: 'dialogue', label: 'Press E / Space to continue · Esc to close' };
    }
    if (nearDoor) {
      return {
        type: 'door',
        target: nearDoor,
        label: nearDoor.open ? 'Press E to close tower door' : 'Press E to open tower door',
      };
    }
    const npc = npcSystem.findNearestNpc(playerPos, 4.4);
    if (npc) {
      return {
        type: 'npc',
        target: npc,
        label: `Press E to talk to ${npc.name} (${npc.role.split('·')[0].trim()})`,
      };
    }
    const lm = findNearestLandmark(playerPos);
    if (lm) {
      const done = discoveredLandmarks.has(lm.id);
      return {
        type: 'landmark',
        target: lm,
        label: done
          ? `${lm.title} · Press C to photograph`
          : `Press E to log field note: ${lm.title}`,
      };
    }
    return null;
  }

  function triggerInteract(playerPos, nearDoor = null, weatherState = null) {
    if (activeDialogue) {
      advanceDialogue();
      return { action: 'dialogue' };
    }
    if (nearDoor) {
      nearDoor.open = !nearDoor.open;
      nearDoor.targetAngle = nearDoor.open ? -Math.PI * 0.56 : 0;
      return { action: 'door', open: nearDoor.open };
    }
    const npc = npcSystem.findNearestNpc(playerPos, 4.4);
    if (npc) {
      openDialogue(npc, weatherState);
      return { action: 'npc', id: npc.id };
    }
    const lm = findNearestLandmark(playerPos);
    if (lm) {
      discoverLandmark(lm, null);
      return { action: 'landmark', id: lm.id };
    }
    return { action: 'none' };
  }

  function resetProgress() {
    discoveredLandmarks.clear();
    metNpcs.clear();
    golfPlayed = false;
    photos.length = 0;
    for (const npc of npcSystem.namedNpcs) npc.met = false;
    for (const lm of landmarks) {
      if (lm.orbMat) lm.orbMat.emissiveIntensity = 1.05;
    }
    persist();
    emitJournal();
    if (onToast) onToast('Field journal progress cleared');
  }

  function getJournalSnapshot() {
    return {
      landmarks: landmarks.map((lm) => ({
        id: lm.id,
        title: lm.title,
        subtitle: lm.subtitle,
        note: lm.note,
        discovered: discoveredLandmarks.has(lm.id),
      })),
      npcs: npcSystem.namedNpcs.map((n) => ({
        id: n.id,
        name: n.name,
        role: n.role,
        met: metNpcs.has(n.id),
      })),
      discoveredCount: discoveredLandmarks.size,
      totalLandmarks: landmarks.length,
      metCount: metNpcs.size,
      totalNpcs: npcSystem.namedNpcs.length,
      golfPlayed,
      photos: photos.slice(),
    };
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
    // Auto-close dialogue if player walks far away (> 9 m)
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
    openDialogue,
    advanceDialogue,
    closeDialogue,
    getInteractionContext,
    triggerInteract,
    captureFieldPhoto,
    markGolfPlayed,
    resetProgress,
    getJournalSnapshot,
    getMapMarkers,
    update,
  };
}
