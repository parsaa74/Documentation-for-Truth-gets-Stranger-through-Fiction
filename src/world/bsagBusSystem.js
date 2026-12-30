import * as THREE from 'three/webgpu';
import { loadCachedGltf, cloneStaticGltf } from './gltfAssets.js';
import { LRA_INTERSECTION } from './ecosystemBrain.js';
import {
  BSAG_DOOR_ZS,
  BSAG_CURB_X,
  BSAG_AXLE_ZS,
  createDualInteriorTftDisplay,
  upgradeBsagBusShell,
  buildBsagInteriorAndDoors,
  createSharedBsagOccupants,
} from './bsagBusVisuals.js';

/**
 * Authentic Bremen BSAG (Bremer Straßenbahn AG) Bus System — Linie 25
 * (`Weidedamm-Süd ⇄ Hauptbahnhof ⇄ Rennplatz ⇄ Osterholz / Schweizer Eck`)
 *
 * Implements real Bremen public transit rules & mechanics along the full
 * surveyed Ludwig-Roselius-Allee corridor:
 *  - Bidirectional continuous closed loop (~2.08 km, ZERO teleportation!) with
 *    two articulated Mercedes-Benz eCitaro G electric buses (`HB · BS 250E` & `251E`).
 *  - 3 paired real BSAG Line 25 stops (6 platforms):
 *      • Stellichter Straße (Vahrer Str. / Haupteingang)
 *      • Rennplatz (Galopprennbahn / ATLANTIC Hotel — live DFI boards both sides)
 *      • Georg-Gries-Straße (Ostsee / Draußenschule)
 *  - Real Bremen BSAG passenger rules:
 *      • Daytime (05:00–21:00): Einstieg an allen Türen (all 3 double doors open)
 *      • Evening (21:00–05:00): Vordereinstieg (front door boarding + show ticket)
 *      • Evening (20:00–05:00): Ausstieg zwischen Haltestellen (between-stops curbside drop-off)
 *      • Red STOP / Haltewunsch button (`Space`) illuminating 3D `WAGEN HÄLT` cabin sign
 *      • VBN Tarifzone 100 / Preisstufe 1 ticket validation (`Entwerter` / `BOB Check-In` via `X`)
 *      • ECAS pneumatic kneeling, animated sliding-plug door panels, green Türfreigabe LEDs,
 *        StVO § 20 right/left amber blinkers, live 3D interior TFT Fahrgastmonitor,
 *        and live DFI departure countdown boards (`sofort` / `1 min` / `2 min`...).
 */

const BUS_MODEL_URL = './assets/models/bremen2026/bus_bsag.glb';
const BUS_WHEEL_NAMES = [
  'BusWheel_FL',
  'BusWheel_FR',
  'BusWheel_ML',
  'BusWheel_MR',
  'BusWheel_RL',
  'BusWheel_RR',
];

// Bus-local curbside door Z centers (shared with bsagBusVisuals.js)
const BUS_DOOR_ZS = BSAG_DOOR_ZS;
const BUS_CURB_X = BSAG_CURB_X;

// 4 curated passenger viewpoints inside the photo-grounded BSAG eCitaro G
export const BUS_SEATS = [
  {
    id: 'window',
    labelEn: 'Window Seat · Galopprennbahn',
    labelDe: 'Fensterplatz · Galopprennbahn',
    shortEn: 'Window',
    shortDe: 'Fenster',
    seatPos: new THREE.Vector3(-0.94, 1.01, 4.46),
    eyePos: new THREE.Vector3(-0.82, 1.72, 4.52),
    lookYawOffset: -0.22, // angled gently forward-right out the panoramic window
  },
  {
    id: 'front',
    labelEn: 'Front Panoramic · Driver View',
    labelDe: 'Frontplatz · Panoramablick',
    shortEn: 'Front',
    shortDe: 'Vorne',
    seatPos: new THREE.Vector3(0.49, 1.01, 5.30),
    eyePos: new THREE.Vector3(0.42, 1.74, 5.38),
    lookYawOffset: 0.06, // past the real rigged BSAG driver, digital dash, dual TFT & wraparound windshield
  },
  {
    id: 'standing',
    labelEn: 'Standing · Door 2 & Entwerter',
    labelDe: 'Stehplatz · Tür 2 & Entwerter',
    shortEn: 'Stand',
    shortDe: 'Stehen',
    seatPos: new THREE.Vector3(-0.18, 0.58, 2.55),
    eyePos: new THREE.Vector3(-0.18, 2.02, 2.55),
    lookYawOffset: -0.52, // standing eye-level beside yellow grab rail, VBN Entwerter & open double doors
  },
  {
    id: 'rear',
    labelEn: 'Articulated Rear Coach',
    labelDe: 'Gelenk-Nachläufer',
    shortEn: 'Rear',
    shortDe: 'Hinten',
    seatPos: new THREE.Vector3(-0.49, 1.01, -5.72),
    eyePos: new THREE.Vector3(-0.42, 1.73, -5.64),
    lookYawOffset: 0.04, // unobstructed 18 m sightline straight through the open Drehkranz turntable!
  },
];

// Official Bremen BSAG Line 25 stops inside our surveyed Ludwig-Roselius-Allee corridor
export const BSAG_STOPS = [
  {
    id: 'georg_gries_w',
    pairId: 'georg_gries',
    direction: 'west',
    name: 'Georg-Gries-Straße',
    subtitleEn: 'Ostsee · Draußenschule',
    subtitleDe: 'Ostsee · Draußenschule',
    roadX: 380.0,
    roadZ: 208.3,
    platformX: 380.0,
    platformZ: 200.6,
    isHub: false,
  },
  {
    id: 'rennplatz_w',
    pairId: 'rennplatz',
    direction: 'west',
    name: 'Rennplatz',
    subtitleEn: 'Galopprennbahn · ATLANTIC Hotel',
    subtitleDe: 'Galopprennbahn · ATLANTIC Hotel',
    roadX: -104.0,
    roadZ: 202.85,
    platformX: -104.0,
    platformZ: 195.4,
    isHub: true,
  },
  {
    id: 'stellichter_w',
    pairId: 'stellichter',
    direction: 'west',
    name: 'Stellichter Straße',
    subtitleEn: 'Vahrer Straße · Main Gate',
    subtitleDe: 'Vahrer Straße · Haupteingang',
    roadX: -355.0,
    roadZ: 218.22,
    platformX: -355.0,
    platformZ: 210.5,
    isHub: false,
  },
  {
    id: 'stellichter_e',
    pairId: 'stellichter',
    direction: 'east',
    name: 'Stellichter Straße',
    subtitleEn: 'Vahrer Straße · Main Gate',
    subtitleDe: 'Vahrer Straße · Haupteingang',
    roadX: -355.0,
    roadZ: 228.46,
    platformX: -355.0,
    platformZ: 235.9,
    isHub: false,
  },
  {
    id: 'rennplatz_e',
    pairId: 'rennplatz',
    direction: 'east',
    name: 'Rennplatz',
    subtitleEn: 'Galopprennbahn · ATLANTIC Hotel',
    subtitleDe: 'Galopprennbahn · ATLANTIC Hotel',
    roadX: -104.0,
    roadZ: 220.8,
    platformX: -104.0,
    platformZ: 228.4,
    isHub: true,
  },
  {
    id: 'georg_gries_e',
    pairId: 'georg_gries',
    direction: 'east',
    name: 'Georg-Gries-Straße',
    subtitleEn: 'Ostsee · Toward Osterholz',
    subtitleDe: 'Ostsee · Richtung Osterholz',
    roadX: 380.0,
    roadZ: 222.0,
    platformX: 380.0,
    platformZ: 229.6,
    isHub: false,
  },
];

const DIRECTION_META = {
  west: {
    destination: 'Weidedamm-Süd',
    via: 'Hauptbahnhof · Domsheide',
    shortDest: 'Weidedamm',
    laneId: 1,
    stopsOrder: ['georg_gries_w', 'rennplatz_w', 'stellichter_w'],
  },
  east: {
    destination: 'Osterholz',
    via: 'Blockdiek · Schweizer Eck',
    shortDest: 'Osterholz',
    laneId: 0,
    stopsOrder: ['stellichter_e', 'rennplatz_e', 'georg_gries_e'],
  },
};

/** Extract local Bremen (Europe/Berlin) hour & minute from weatherState or fallback Date. */
function getBremenClock(weatherState) {
  if (weatherState?.timeLabel) {
    const m = String(weatherState.timeLabel).match(/(\d{1,2}):(\d{2})/);
    if (m) {
      const hour = Number(m[1]) % 24;
      const minute = Number(m[2]) % 60;
      return {
        hour,
        minute,
        label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      };
    }
  }
  if (typeof weatherState?.exhibitionMinute === 'number') {
    const totalM = ((Math.floor(weatherState.exhibitionMinute) % 1440) + 1440) % 1440;
    const hour = Math.floor(totalM / 60);
    const minute = totalM % 60;
    return {
      hour,
      minute,
      label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    };
  }
  const now = new Date();
  const h = now.getHours();
  const min = now.getMinutes();
  return {
    hour: h,
    minute: min,
    label: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
  };
}

function isVordereinstiegHour(hour) {
  return hour >= 21 || hour < 5;
}

function isBetweenStopsHour(hour) {
  return hour >= 20 || hour < 5;
}

/** Build a smooth closed bidirectional polyline connecting eastbound & westbound LRA carriageways. */
function buildClosedBusLoop(natureData) {
  const lraRoads = (natureData?.roads || []).filter(
    (r) => (r.name || '').includes('Ludwig-Roselius') && r.points?.length >= 4
  );

  // Eastbound south carriageway (-470.6 -> +552.4)
  const eastSeg = lraRoads.find(
    (r) => r.points.length >= 16 && r.points[0][0] < r.points[r.points.length - 1][0]
  )?.points || [
    [-470.6, 218.8], [-355, 228.5], [-104, 220.8], [150, 221.4], [380, 222.0], [552.4, 222.5],
  ];

  // Westbound north carriageway (+552.2 -> -399.2 -> -470.5)
  const westMain = lraRoads.find(
    (r) => r.points.length >= 16 && r.points[0][0] > r.points[r.points.length - 1][0]
  )?.points || [
    [552.2, 209.7], [380, 208.3], [150, 198.4], [-104, 202.85], [-355, 218.2], [-399.2, 219.2],
  ];
  const westTail = lraRoads.find(
    (r) => r.points.length >= 5 && r.points.length < 16 && r.points[0][0] > r.points[r.points.length - 1][0] && r.points[0][0] < -350
  )?.points || [[-399.2, 219.2], [-434, 216.3], [-470.5, 205.7]];

  const westSeg = [...westMain];
  if (westTail.length > 1) {
    const tailStart = westTail[0];
    const mainEnd = westMain[westMain.length - 1];
    const startIdx = Math.hypot(tailStart[0] - mainEnd[0], tailStart[1] - mainEnd[1]) < 2.0 ? 1 : 0;
    for (let i = startIdx; i < westTail.length; i++) westSeg.push(westTail[i]);
  }

  // Smooth semicircular turnaround arcs joining eastbound <-> westbound at both map boundaries
  function buildTurnArc(pStart, pEnd, dirSign, steps = 9) {
    const cx = (pStart[0] + pEnd[0]) * 0.5;
    const cz = (pStart[1] + pEnd[1]) * 0.5;
    const r = Math.max(4.5, Math.hypot(pEnd[0] - pStart[0], pEnd[1] - pStart[1]) * 0.5);
    const out = [];
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const angle = t * Math.PI;
      // dirSign > 0 curves east (+X), dirSign < 0 curves west (-X)
      const x = cx + dirSign * Math.sin(angle) * r;
      const z = pStart[1] + (pEnd[1] - pStart[1]) * (0.5 - 0.5 * Math.cos(angle));
      out.push([x, z]);
    }
    return out;
  }

  const eastEnd = eastSeg[eastSeg.length - 1];
  const westStart = westSeg[0];
  const westEnd = westSeg[westSeg.length - 1];
  const eastStart = eastSeg[0];

  const eastArc = buildTurnArc(eastEnd, westStart, +1, 9);
  const westArc = buildTurnArc(westEnd, eastStart, -1, 9);

  // Full closed loop: [Eastbound] -> [East Turnaround] -> [Westbound] -> [West Turnaround] -> [close]
  const pts = [];
  const metaDir = []; // 'east' | 'turn_east' | 'west' | 'turn_west'
  const pushPts = (arr, tag) => {
    for (let i = 0; i < arr.length; i++) {
      const p = arr[i];
      if (pts.length > 0 && Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) < 0.25) {
        continue;
      }
      pts.push(p);
      metaDir.push(tag);
    }
  };
  pushPts(eastSeg, 'east');
  pushPts(eastArc, 'turn_east');
  pushPts(westSeg, 'west');
  pushPts(westArc, 'turn_west');
  pts.push([eastStart[0], eastStart[1]]);
  metaDir.push('east');

  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const totalLen = cum[cum.length - 1] || 1;

  function sample(dist, out = null) {
    const d = ((dist % totalLen) + totalLen) % totalLen;
    let lo = 0;
    let hi = cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
    const t = (d - cum[lo]) / segLen;
    const p0 = pts[lo];
    const p1 = pts[lo + 1];
    const x = p0[0] + (p1[0] - p0[0]) * t;
    const z = p0[1] + (p1[1] - p0[1]) * t;

    // Smooth tangent using small chord across loop so turns don't snap
    const dA = ((d - 2.2) % totalLen + totalLen) % totalLen;
    const dB = ((d + 2.2) % totalLen + totalLen) % totalLen;
    const sampleRaw = (dd) => {
      let a = 0;
      let b = cum.length - 1;
      while (a + 1 < b) {
        const m = (a + b) >> 1;
        if (cum[m] <= dd) a = m;
        else b = m;
      }
      const sl = Math.max(0.001, cum[a + 1] - cum[a]);
      const tt = (dd - cum[a]) / sl;
      return [
        pts[a][0] + (pts[a + 1][0] - pts[a][0]) * tt,
        pts[a][1] + (pts[a + 1][1] - pts[a][1]) * tt,
      ];
    };
    const [ax, az] = sampleRaw(dA);
    const [bx, bz] = sampleRaw(dB);
    const yaw = Math.atan2(bx - ax, bz - az);

    const tag = metaDir[lo] || 'west';
    const isTurn = tag === 'turn_east' || tag === 'turn_west';
    const direction = tag === 'east' || tag === 'turn_east' ? 'east' : 'west';

    if (out) {
      out.x = x;
      out.z = z;
      out.yaw = yaw;
      out.direction = direction;
      out.isTurn = isTurn;
      out.tag = tag;
      return out;
    }
    return { x, z, yaw, direction, isTurn, tag };
  }

  function findNearestDist(tx, tz, dirFilter = null) {
    let bestS = 0;
    let bestD2 = Infinity;
    const tmp = { x: 0, z: 0, yaw: 0, direction: 'west', isTurn: false, tag: 'west' };
    for (let s = 0; s < totalLen; s += 1.5) {
      sample(s, tmp);
      if (dirFilter && (tmp.direction !== dirFilter || tmp.isTurn)) continue;
      const d2 = (tmp.x - tx) ** 2 + (tmp.z - tz) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestS = s;
      }
    }
    return bestS;
  }

  return { totalLen, sample, findNearestDist, pts };
}

/** Generate crisp BSAG amber dot-matrix exterior destination texture (`25 Weidedamm-Süd` / `25 Osterholz`). */
function createBusLedMatrixTexture(lineNum, destination, subtext = '', width = 512, height = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#07090a';
  ctx.fillRect(0, 0, width, height);

  // Subtle LED matrix grid sheen
  ctx.fillStyle = 'rgba(255, 175, 42, 0.04)';
  for (let y = 4; y < height; y += 6) {
    ctx.fillRect(0, y, width, 2);
  }

  // Amber glowing BSAG line number pill
  ctx.fillStyle = '#ffb82e';
  ctx.shadowColor = '#ff8c10';
  ctx.shadowBlur = 10;
  ctx.font = 'bold 82px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(lineNum, 18, height * 0.54);

  // Vertical divider
  ctx.fillStyle = 'rgba(255, 184, 46, 0.35)';
  ctx.shadowBlur = 0;
  ctx.fillRect(132, 16, 3, height - 32);

  // Destination + optional via subtext
  ctx.fillStyle = '#ffc144';
  ctx.shadowColor = '#ff9212';
  ctx.shadowBlur = 8;
  if (subtext) {
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(destination, 152, height * 0.37);
    ctx.fillStyle = '#e5a432';
    ctx.font = '600 22px sans-serif';
    ctx.fillText(subtext, 152, height * 0.75);
  } else {
    ctx.font = 'bold 46px sans-serif';
    ctx.fillText(destination, 152, height * 0.54);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // glTF UV convention matching bus_bsag.glb LED matrix quads
  return tex;
}

/** Create & update the live 3D BSAG Interior TFT Passenger Information Monitor canvas. */
function createInteriorTftDisplay() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  let lastSig = '';

  function redraw({ direction, nextStopName, atStopName, haltewunsch, clockLabel, vordereinstieg }) {
    const sig = `${direction}|${nextStopName}|${atStopName || ''}|${haltewunsch ? 1 : 0}|${clockLabel}|${vordereinstieg ? 1 : 0}`;
    if (sig === lastSig) return;
    lastSig = sig;

    const meta = DIRECTION_META[direction] || DIRECTION_META.west;
    ctx.fillStyle = '#0e1318';
    ctx.fillRect(0, 0, 512, 256);

    // Top BSAG crimson header bar
    ctx.fillStyle = '#c41e3a';
    ctx.fillRect(0, 0, 512, 58);

    // White line pill [25]
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(14, 10, 62, 38);
    ctx.fillStyle = '#c41e3a';
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('25', 45, 30);

    // Destination title
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(meta.destination, 90, 29);

    // Bremen clock right-aligned
    ctx.fillStyle = '#f8e6c2';
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(clockLabel, 496, 29);

    // Next stop readout
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9db0bd';
    ctx.font = '600 18px sans-serif';
    ctx.fillText(atStopName ? 'AKTUELLE HALTESTELLE' : 'NÄCHSTER HALT', 22, 86);

    ctx.fillStyle = '#f4f7f5';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(atStopName || nextStopName || 'Rennplatz', 22, 124);

    // Stop chain dots along Ludwig-Roselius-Allee
    const stopIds = meta.stopsOrder;
    const activeName = atStopName || nextStopName;
    const baseY = 178;
    ctx.strokeStyle = '#3d4c58';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(46, baseY);
    ctx.lineTo(466, baseY);
    ctx.stroke();

    stopIds.forEach((sid, idx) => {
      const st = BSAG_STOPS.find((s) => s.id === sid);
      const sx = 46 + idx * 210;
      const isCur = st && st.name === activeName;
      ctx.fillStyle = isCur ? '#ffb82e' : '#7b8d9a';
      ctx.beginPath();
      ctx.arc(sx, baseY, isCur ? 10 : 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isCur ? '#ffffff' : '#96a7b4';
      ctx.font = isCur ? 'bold 16px sans-serif' : '500 14px sans-serif';
      ctx.textAlign = idx === 0 ? 'left' : idx === 2 ? 'right' : 'center';
      ctx.fillText(st ? st.name.replace('Straße', 'Str.') : '', sx, baseY + 26);
    });

    // Bottom status bar: WAGEN HÄLT crimson alert OR BSAG Bremen VBN info
    if (haltewunsch) {
      ctx.fillStyle = '#d91f38';
      ctx.fillRect(0, 214, 512, 42);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('WAGEN HÄLT · STOP REQUESTED', 256, 236);
    } else {
      ctx.fillStyle = '#172028';
      ctx.fillRect(0, 214, 512, 42);
      ctx.fillStyle = vordereinstieg ? '#f5c76b' : '#8fa3b0';
      ctx.font = '600 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        vordereinstieg
          ? 'BSAG · Ab 21:00 Uhr: Einstieg vorne · Ausstieg zwischen Haltestellen'
          : 'BSAG Bremen · VBN Tarifzone 100 · Preisstufe 1',
        256,
        236
      );
    }

    tex.needsUpdate = true;
  }

  return { tex, redraw };
}

/** Create & update a LIVE BSAG DFI (Dynamische Fahrgastinformation) departure countdown board. */
function createLiveDfiBoard(stopLabel = 'BSAG · Rennplatz') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 224;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  let lastSig = '';

  function redraw(westEtaText, eastEtaText, clockLabel) {
    const sig = `${westEtaText}|${eastEtaText}|${clockLabel}`;
    if (sig === lastSig) return;
    lastSig = sig;

    ctx.fillStyle = '#080b0d';
    ctx.fillRect(0, 0, 512, 224);

    // Subtle DFI header bar
    ctx.fillStyle = '#151c20';
    ctx.fillRect(0, 0, 512, 42);
    ctx.fillStyle = '#d8dee2';
    ctx.font = 'bold 21px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(stopLabel, 16, 22);
    ctx.fillStyle = '#ffb838';
    ctx.font = 'bold 22px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(clockLabel, 496, 22);

    // Amber dot-matrix departure rows
    const rows = [
      { line: '25', dest: 'Weidedamm-Süd', eta: westEtaText, y: 92 },
      { line: '25', dest: 'Osterholz', eta: eastEtaText, y: 152 },
    ];
    ctx.shadowColor = '#ff9618';
    ctx.shadowBlur = 9;
    for (const r of rows) {
      ctx.fillStyle = '#ffb838';
      ctx.font = 'bold 34px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(r.line, 18, r.y);
      ctx.font = 'bold 30px monospace';
      ctx.fillText(r.dest, 82, r.y);
      ctx.textAlign = 'right';
      ctx.fillStyle = r.eta === 'sofort' ? '#ffe078' : '#ffb838';
      ctx.fillText(r.eta, 494, r.y);
    }

    // Bottom VBN info ticker
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#9aa8b0';
    ctx.font = '500 17px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('VBN Preisstufe 1 · eCitaro G Elektromobilität', 18, 200);

    tex.needsUpdate = true;
  }

  return { tex, redraw };
}

/**
 * Create the complete interactive Bremen BSAG Bus 25 System.
 */
export function createBsagBusSystem({
  root,
  terrainSystem,
  natureData,
  enqueueAssetLoad,
  attachShadowMeshes,
  syncEntryCastShadow,
  sharedMaterials,
  qualityTiers,
  getQualityTier,
  staticColliders,
}) {
  const sampleH = (x, z) =>
    terrainSystem.sampleVisualGroundHeight
      ? terrainSystem.sampleVisualGroundHeight(x, z)
      : terrainSystem.sampleTerrainHeight(x, z);
  const { headlightMat, taillightMat, shadowMat, chargerBodyMat } = sharedMaterials;

  const loop = buildClosedBusLoop(natureData);

  // Precompute exact arc-length distances along the closed loop for all 6 stops & both Ampel stop lines
  const stops = BSAG_STOPS.map((st) => ({
    ...st,
    dist: loop.findNearestDist(st.roadX, st.roadZ, st.direction),
  }));
  const eastSignalStopDist = loop.findNearestDist(LRA_INTERSECTION.eastStopX, LRA_INTERSECTION.zSouth, 'east');
  const westSignalStopDist = loop.findNearestDist(LRA_INTERSECTION.westStopX, LRA_INTERSECTION.zNorth, 'west');

  // Shared pre-rendered BSAG exterior amber LED destination textures (Westbound & Eastbound)
  const ledTextures = {
    west: {
      front: createBusLedMatrixTexture('25', 'Weidedamm-Süd', 'Hbf · Domsheide · Rennplatz', 512, 128),
      side: createBusLedMatrixTexture('25', 'Weidedamm-Süd', '', 512, 128),
    },
    east: {
      front: createBusLedMatrixTexture('25', 'Osterholz', 'Blockdiek · Schweizer Eck', 512, 128),
      side: createBusLedMatrixTexture('25', 'Osterholz / Schweizer Eck', '', 512, 128),
    },
  };

  // Crisp illuminated "WAGEN HÄLT" 3D overhead stop-request indicator texture!
  const wagenHaeltTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#2a080d';
    g.fillRect(0, 0, 256, 64);
    g.strokeStyle = '#ff384c';
    g.lineWidth = 4;
    g.strokeRect(4, 4, 248, 56);
    g.fillStyle = '#ffedf0';
    g.font = 'bold 31px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('WAGEN HÄLT', 128, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();

  // -------------------------------------------------------------------------
  // LIVE BSAG Digital DFI Departure Boards at Rennplatz (Westbound & Eastbound!)
  // -------------------------------------------------------------------------
  const dfiBoards = [];
  function mountDfiBoard(wx, wz, yaw, stopLabel) {
    // Ground directly on the raised BSAG sidewalk/pad surface via sampleVisualGroundHeight
    const wy = sampleH(wx, wz);
    const dfiG = new THREE.Group();
    dfiG.name = `BSAG Live DFI Board (${stopLabel})`;
    dfiG.position.set(wx, wy, wz);
    dfiG.rotation.y = yaw;
    staticColliders.push({ x: wx, y: wy + 1.55, z: wz, sx: 0.45, sy: 3.1, sz: 0.35, yaw });

    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.36, 3.15, 0.18), chargerBodyMat);
    pylon.position.y = 1.56; // 1.5 cm base embed keeps pylon dead-flush on sloped sidewalks
    pylon.castShadow = true;
    dfiG.add(pylon);

    const board = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.62, 0.16), chargerBodyMat);
    board.position.set(0.42, 2.72, 0);
    board.castShadow = true;
    dfiG.add(board);

    const liveDfi = createLiveDfiBoard(stopLabel);
    liveDfi.redraw('1 min', '3 min', '16:15');
    const dfiMat = new THREE.MeshStandardNodeMaterial({
      map: liveDfi.tex,
      emissiveMap: liveDfi.tex,
      emissive: 0xffffff,
      emissiveIntensity: 0.98,
      roughness: 0.24,
    });
    const screenF = new THREE.Mesh(new THREE.PlaneGeometry(1.08, 0.52), dfiMat);
    screenF.position.set(0.42, 2.72, 0.085);
    dfiG.add(screenF);
    const screenB = screenF.clone();
    screenB.rotation.y = Math.PI;
    screenB.position.z = -0.085;
    dfiG.add(screenB);

    root.add(dfiG);
    dfiBoards.push(liveDfi);
  }

  // Existing Rennplatz Westbound DFI + paired Rennplatz Eastbound DFI (clear of red-brick cycleways)
  mountDfiBoard(-100.2, 195.3, 0.142, 'BSAG · Rennplatz (Ri. Weidedamm)');
  mountDfiBoard(-107.8, 228.4, Math.PI, 'BSAG · Rennplatz (Ri. Osterholz)');

  // -------------------------------------------------------------------------
  // Instantiate 2 Articulated BSAG eCitaro G Buses (180° offset along the loop!)
  // -------------------------------------------------------------------------
  const rennplatzW = stops.find((s) => s.id === 'rennplatz_w');
  const rennplatzE = stops.find((s) => s.id === 'rennplatz_e');

  const busConfigs = [
    {
      id: 'bus_bsag_25a',
      fleetNo: '4805',
      plate: 'HB · BS 4805E',
      initDist: ((rennplatzW.dist - 36) % loop.totalLen + loop.totalLen) % loop.totalLen,
    },
    {
      id: 'bus_bsag_25b',
      fleetNo: '4806',
      plate: 'HB · BS 4806E',
      initDist: ((rennplatzE.dist - 95) % loop.totalLen + loop.totalLen) % loop.totalLen,
    },
  ];

  const AXLE_Z_FRONT = BSAG_AXLE_ZS[0];
  const AXLE_Z_MID = BSAG_AXLE_ZS[1];
  const AXLE_Z_REAR = BSAG_AXLE_ZS[2];
  const AXLE_SPAN = AXLE_Z_FRONT - AXLE_Z_REAR;
  const WHEEL_HALF_TRACK = 1.13;

  /**
   * Seat an 18 m articulated bus & all 6 wheels dead-flush on the exact rendered asphalt road ribbon:
   *  - Fits longitudinal road pitch across the 11.8 m front-to-rear wheelbase and gentle lateral crown roll
   *  - Adjusts each individual wheel's suspension Y inside `busWheelsGroup` (sibling of `busBodyTilt`) so
   *    wheelBottomY === sampleVisualGroundHeight(wx, wz) with ZERO sinking or floating during cruising,
   *    hard braking pitch-dive, or ECAS curbside kneeling!
   */
  function groundBusToRoad(b, yaw, dt = 0) {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const hF = sampleH(b.x + AXLE_Z_FRONT * sinY, b.z + AXLE_Z_FRONT * cosY);
    const hM = sampleH(b.x + AXLE_Z_MID * sinY, b.z + AXLE_Z_MID * cosY);
    const hR = sampleH(b.x + AXLE_Z_REAR * sinY, b.z + AXLE_Z_REAR * cosY);
    const hLeft = sampleH(
      b.x + WHEEL_HALF_TRACK * cosY + AXLE_Z_MID * sinY,
      b.z - WHEEL_HALF_TRACK * sinY + AXLE_Z_MID * cosY
    );
    const hRight = sampleH(
      b.x - WHEEL_HALF_TRACK * cosY + AXLE_Z_MID * sinY,
      b.z + WHEEL_HALF_TRACK * sinY + AXLE_Z_MID * cosY
    );

    // Positive Rx in YXZ Euler pitches +Z (front) DOWN, so pitch = -atan2(hF - hR, span)
    const rawPitch = THREE.MathUtils.clamp(-Math.atan2(hF - hR, AXLE_SPAN), -0.09, 0.09);
    // Positive Rz lifts +X (left/roadside) UP; clamp tightly so an adjacent raised curb never tilts the chassis
    const rawRoll = THREE.MathUtils.clamp(Math.atan2(hLeft - hRight, WHEEL_HALF_TRACK * 2), -0.032, 0.032);

    if (dt > 0) {
      const k = 1 - Math.exp(-Math.min(dt, 0.1) * 14.0);
      b.roadPitch += (rawPitch - b.roadPitch) * k;
      b.roadRoll += (rawRoll - b.roadRoll) * k;
    } else {
      b.roadPitch = rawPitch;
      b.roadRoll = rawRoll;
    }

    // Interpolated road elevation at z=0 with gentle crest lift when middle axle crowns above front-rear chord
    const hOrigin = hR + (hF - hR) * (-AXLE_Z_REAR / AXLE_SPAN);
    const hMidChord = hR + (hF - hR) * ((AXLE_Z_MID - AXLE_Z_REAR) / AXLE_SPAN);
    b.y = hOrigin + Math.max(0, hM - hMidChord) * 0.5;
    b.yaw = yaw;

    b.group.position.set(b.x, b.y, b.z);
    b.group.rotation.set(b.roadPitch, yaw, b.roadRoll, 'YXZ');

    // Per-wheel exact road contact: wheelBottomY === hWheel (zero sink, zero float!)
    if (b.wheels.length > 0) {
      const sinP = Math.sin(b.roadPitch);
      const sinR = Math.sin(b.roadRoll);
      for (let wi = 0; wi < b.wheels.length; wi++) {
        const w = b.wheels[wi];
        const bx = w.userData.baseX;
        const bz = w.userData.baseZ;
        const wx = b.x + bx * cosY + bz * sinY;
        const wz = b.z - bx * sinY + bz * cosY;
        const hWheel = sampleH(wx, wz);
        const planeY = b.y - bz * sinP + bx * sinR;
        // Clamp suspension travel inside wheel-arch cavity clearance
        const suspY = THREE.MathUtils.clamp(hWheel - planeY, -0.045, 0.045);
        w.position.y = w.userData.baseY + suspY;
      }
    }
  }

  const buses = busConfigs.map((cfg, busIndex) => {
    const busRoot = new THREE.Group();
    busRoot.name = `BSAG Line 25 eCitaro G #${busIndex + 1} (${cfg.plate})`;
    root.add(busRoot);

    const busBodyTilt = new THREE.Group();
    busBodyTilt.name = `BusBodySuspensionGroup_${busIndex}`;
    busRoot.add(busBodyTilt);

    // Sibling wheel group under busRoot keeps all 6 tires 100% grounded while busBodyTilt kneels & dives!
    const busWheelsGroup = new THREE.Group();
    busWheelsGroup.name = `BusWheelsGroup_${busIndex}`;
    busRoot.add(busWheelsGroup);

    const tft = createDualInteriorTftDisplay(DIRECTION_META);
    const tftMat = new THREE.MeshStandardNodeMaterial({
      map: tft.tex,
      emissiveMap: tft.tex,
      emissive: 0xffffff,
      emissiveIntensity: 0.96,
      roughness: 0.22,
    });
    const wagenHaeltMat = new THREE.MeshStandardNodeMaterial({
      map: wagenHaeltTex,
      emissiveMap: wagenHaeltTex,
      color: 0x52121a,
      emissive: 0xff2238,
      emissiveIntensity: 0.08,
      roughness: 0.26,
    });
    const entwerterLedMat = new THREE.MeshStandardNodeMaterial({
      color: 0x164026,
      emissive: 0x22e868,
      emissiveIntensity: 0.16,
      roughness: 0.24,
    });
    const blinkerLeftMat = new THREE.MeshStandardNodeMaterial({
      color: 0x6b4208,
      emissive: 0xff9a12,
      emissiveIntensity: 0.05,
      roughness: 0.22,
    });
    const blinkerRightMat = new THREE.MeshStandardNodeMaterial({
      color: 0x6b4208,
      emissive: 0xff9a12,
      emissiveIntensity: 0.05,
      roughness: 0.22,
    });
    const doorReleaseMat = new THREE.MeshStandardNodeMaterial({
      color: 0x10381e,
      emissive: 0x24ee68,
      emissiveIntensity: 0.05,
      roughness: 0.2,
    });
    const stepLightMat = new THREE.MeshStandardNodeMaterial({
      color: 0xffe6b0,
      emissive: 0xffd27a,
      emissiveIntensity: 0.0,
      roughness: 0.3,
    });

    // Build authentic photo-grounded BSAG eCitaro G walk-through interior, City Star Eco moquette seats,
    // open Drehkranz turntable, Nadelfilz walls, swaying grab straps, dual TFT & true 3D sliding-plug doors!
    const visualKit = buildBsagInteriorAndDoors(busBodyTilt, {
      tftMat,
      wagenHaeltMat,
      entwerterLedMat,
      doorReleaseMat,
      stepLightMat,
    });
    const doorVisuals = visualKit.doorVisuals;

    // Front & Rear Amber Blinker Pods (Left = +X roadside, Right = -X curbside)
    for (const [sx, mat] of [[1, blinkerLeftMat], [-1, blinkerRightMat]]) {
      const fB = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.075, 0.07), mat);
      fB.position.set(sx * 1.15, 1.07, 8.92);
      const rB = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.07), mat);
      rB.position.set(sx * 1.12, 0.84, -9.04);
      busBodyTilt.add(fB, rB);
    }

    const initSample = loop.sample(cfg.initDist);
    const initX = initSample.x - Math.cos(initSample.yaw) * 1.45;
    const initZ = initSample.z + Math.sin(initSample.yaw) * 1.45;
    const initY = sampleH(initX, initZ);

    const bus = {
      index: busIndex,
      id: cfg.id,
      fleetNo: cfg.fleetNo,
      plate: cfg.plate,
      group: busRoot,
      bodyTilt: busBodyTilt,
      wheelsGroup: busWheelsGroup,
      wheels: [],
      duskMaterials: { headlight: [], taillight: [], cabin: [] },
      glassMaterials: { side: [], windshield: [] },
      ledMaterials: { front: [], side: [] },
      appliedLedDirection: null,
      hlMat: null,
      tlMat: null,
      tft,
      wagenHaeltMat,
      entwerterLedMat,
      blinkerLeftMat,
      blinkerRightMat,
      doorReleaseMat,
      stepLightMat,
      doorVisuals,
      visualKit,
      prevYaw: initSample.yaw,
      lastYawRate: 0,
      lastAccel: 0,
      steerWheelAngle: 0,
      wheelSpinRad: 0,
      roadPitch: 0,
      roadRoll: 0,
      castingShadow: qualityTiers[getQualityTier()].shadowDist > 0,
      shadowMeshes: null,

      // Live motion & BSAG state
      dist: cfg.initDist,
      direction: initSample.direction,
      x: initX,
      y: initY,
      z: initZ,
      yaw: initSample.yaw,
      curSpeed: 9.8,
      brakeLevel: 0,
      pitchDive: 0,
      kneelAmt: 0,
      doorOpenAmt: 0,
      curbPull: 1.45,
      blinkerMode: 'none', // 'none' | 'right' | 'left'
      yieldState: 'cruise',
      blockedTimer: 0,
      hornCooldown: 0,
      hissCooldown: 0,

      // BSAG stop lifecycle
      stopTimer: 0,
      dwellElapsed: 0,
      dwellHoldExt: 0,
      doorClosingBeepPlayed: false,
      currentStop: null,
      lastServicedStopId: null,
      haltewunsch: false,
      midBlockStopRequested: false,
      midBlockStopDist: null,
      isMidBlockStop: false,
      frontDoorOnly: false,
      justStopped: false,
      justDeparted: false,
      justDoorBeep: false,
      justArrivedStopId: null,
      justDepartedStopId: null,
      nextStop: null,
      distToNextStop: 999,
      lastTftClock: '',
    };

    groundBusToRoad(bus, initSample.yaw, 0);

    // Hydrate cached bus_bsag.glb into busBodyTilt, carving open cabin/doors/turntable & applying 2025 BSAG livery
    enqueueAssetLoad(1, () =>
      loadCachedGltf(BUS_MODEL_URL)
        .then((gltf) => {
          const clone = cloneStaticGltf(gltf);
          const box = gltf.userData.bbox;
          const size = gltf.userData.size;
          const yOff = box && Number.isFinite(box.min.y) ? -box.min.y : 0;
          upgradeBsagBusShell(clone, { fleetNo: cfg.fleetNo, plate: cfg.plate, yOffset: yOff });
          if (yOff !== 0) {
            clone.position.y += yOff;
          }
          busBodyTilt.add(clone);
          // Collect all shadow-casting meshes (body + all 6 wheels) before reparenting wheels to busWheelsGroup
          attachShadowMeshes(bus, clone);

          // Reparent all 6 rotating wheels directly under busRoot (busWheelsGroup) with exact measured
          // tire bottom flush at y = 0.000 m so kneeling & braking pitch-dive NEVER sink/lift tires!
          bus.wheels.length = 0;
          for (const wheelName of BUS_WHEEL_NAMES) {
            const wheelGroup = clone.getObjectByName(wheelName);
            if (!wheelGroup) continue;
            const localX = wheelGroup.position.x;
            const localZ = wheelGroup.position.z;
            let localMinY = 0;
            wheelGroup.traverse((o) => {
              if (o.isMesh && o.geometry) {
                if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
                if (o.geometry.boundingBox && o.geometry.boundingBox.min.y < localMinY) {
                  localMinY = o.geometry.boundingBox.min.y;
                }
              }
            });
            const wheelRadius = localMinY < -0.1 ? -localMinY : 0.4956;
            busWheelsGroup.add(wheelGroup);
            wheelGroup.position.set(localX, wheelRadius, localZ);
            wheelGroup.rotation.order = 'YXZ';
            wheelGroup.userData.baseX = localX;
            wheelGroup.userData.baseY = wheelRadius;
            wheelGroup.userData.baseZ = localZ;
            wheelGroup.userData.radius = wheelRadius;
            wheelGroup.userData.isSteerable = wheelName === 'BusWheel_FL' || wheelName === 'BusWheel_FR';
            bus.wheels.push(wheelGroup);
          }

          // Snap all 6 freshly loaded wheels onto the exact rendered road surface immediately
          groundBusToRoad(bus, bus.yaw, 0);

          // Clone per-bus dynamic materials (LED headsigns, lights, interior clarity glass)
          const clonedMap = new Map();
          clone.traverse((obj) => {
            if (!obj.isMesh || !obj.material) return;
            const isArr = Array.isArray(obj.material);
            const mats = isArr ? obj.material : [obj.material];
            const nextMats = mats.map((m) => {
              if (!m || !m.name) return m;
              const needUnique =
                m.name === 'Bus_HeadlightLED' ||
                m.name === 'Bus_TaillightLED' ||
                m.name === 'Bus_CabinGlow' ||
                m.name === 'Bus_TintedGlass' ||
                m.name === 'Bus_Windshield' ||
                m.name === 'BSAG_LED_Front' ||
                m.name === 'BSAG_LED_Side';
              if (!needUnique) return m;
              if (!clonedMap.has(m)) {
                const cm = m.clone();
                clonedMap.set(m, cm);
                if (m.name === 'Bus_HeadlightLED') bus.duskMaterials.headlight.push(cm);
                else if (m.name === 'Bus_TaillightLED') bus.duskMaterials.taillight.push(cm);
                else if (m.name === 'Bus_CabinGlow') bus.duskMaterials.cabin.push(cm);
                else if (m.name === 'Bus_TintedGlass') bus.glassMaterials.side.push(cm);
                else if (m.name === 'Bus_Windshield') bus.glassMaterials.windshield.push(cm);
                else if (m.name === 'BSAG_LED_Front') bus.ledMaterials.front.push(cm);
                else if (m.name === 'BSAG_LED_Side') bus.ledMaterials.side.push(cm);
              }
              return clonedMap.get(m);
            });
            obj.material = isArr ? nextMats : nextMats[0];
          });

          bus.appliedLedDirection = null; // force immediate direction sync on next tick

          if (size) {
            const shadow = new THREE.Mesh(
              new THREE.PlaneGeometry(size.x + 0.45, size.z + 0.45),
              shadowMat
            );
            shadow.rotation.x = -Math.PI / 2;
            shadow.position.y = 0.006; // flush right on asphalt under tire contact patches (never cuts sidewalls)
            busRoot.add(shadow);
          }

          const maxZ = box ? box.max.z : 8.95;
          const minZ = box ? box.min.z : -9.05;
          bus.hlMat = headlightMat.clone();
          bus.tlMat = taillightMat.clone();
          for (const sx of [-1, 1]) {
            const hlAccent = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.10, 0.05), bus.hlMat);
            hlAccent.position.set(sx * 0.96, 0.96, maxZ - 0.035);
            busBodyTilt.add(hlAccent);

            const tlAccent = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.36, 0.05), bus.tlMat);
            tlAccent.position.set(sx * 1.12, 1.24, minZ + 0.02);
            busBodyTilt.add(tlAccent);
          }
        })
        .catch(() => {})
    );

    return bus;
  });

  // Single shared rigged BSAG driver + seated fellow passenger pool (moves to boarded or closest bus!)
  const sharedOccupants = createSharedBsagOccupants(buses, enqueueAssetLoad);

  // -------------------------------------------------------------------------
  // Onboard Passenger & VBN Ticket State
  // -------------------------------------------------------------------------
  let ridingBusIndex = -1;
  let seatIndex = 0;
  let ticketStatus = 'none'; // 'none' | 'einzelticket' | 'bob'
  let ridesCompleted = 0;
  let lastClock = { hour: 16, minute: 15, label: '16:15' };
  let dfiRefreshTimer = 99;
  let interiorGlassClearActive = false;

  // Reusable math scratch (zero per-frame allocations)
  const tmpSample = { x: 0, z: 0, yaw: 0, direction: 'west', isTurn: false, tag: 'west' };
  const tmpSeatWorld = new THREE.Vector3();
  const tmpEyeWorld = new THREE.Vector3();
  const tmpDoorWorld = new THREE.Vector3();
  const driverCtx = {
    yawRate: 0,
    steerAngle: 0,
    speed: 0,
    accel: 0,
    brakeLevel: 0,
    stopTimer: 0,
    dwellElapsed: 0,
    doorOpenAmt: 0,
    blinkerMode: 'none',
    yieldState: 'cruise',
    steeringPivot: null,
  };
  const passengerPoseOut = {
    riding: false,
    busIndex: -1,
    busId: null,
    fleetNo: '',
    plate: '',
    direction: 'west',
    destination: 'Weidedamm-Süd',
    via: 'Hauptbahnhof · Domsheide',
    speedKmh: 0,
    speedMs: 0,
    stopped: false,
    doorsOpen: false,
    doorOpenAmt: 0,
    kneeling: false,
    haltewunsch: false,
    midBlockStopRequested: false,
    vordereinstieg: false,
    betweenStopsAllowed: false,
    ticketStatus: 'none',
    clockLabel: '16:15',
    currentStopName: null,
    nextStopName: 'Rennplatz',
    nextStopDistM: 0,
    seatIndex: 0,
    seat: BUS_SEATS[0],
    busYaw: 0,
    busPitch: 0,
    busRoll: 0,
    busCenter: new THREE.Vector3(),
    seatWorldPos: new THREE.Vector3(),
    eyeWorldPos: new THREE.Vector3(),
    lookYawOffset: 0,
  };

  function forwardArcDist(fromDist, toDist) {
    return ((toDist - fromDist) % loop.totalLen + loop.totalLen) % loop.totalLen;
  }

  function findNextStopForBus(bus) {
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < stops.length; i++) {
      const st = stops[i];
      const d = forwardArcDist(bus.dist, st.dist);
      // Skip a stop we just serviced within the last few meters
      if (st.id === bus.lastServicedStopId && d > loop.totalLen - 30) continue;
      if (d < bestDist) {
        bestDist = d;
        best = st;
      }
    }
    return { stop: best, dist: bestDist };
  }

  function syncBusLedDirection(bus) {
    if (bus.appliedLedDirection === bus.direction) return;
    if (bus.ledMaterials.front.length === 0 && bus.ledMaterials.side.length === 0) return;
    const set = ledTextures[bus.direction] || ledTextures.west;
    for (const m of bus.ledMaterials.front) {
      m.map = set.front;
      m.emissiveMap = set.front;
      m.needsUpdate = true;
    }
    for (const m of bus.ledMaterials.side) {
      m.map = set.side;
      m.emissiveMap = set.side;
      m.needsUpdate = true;
    }
    bus.appliedLedDirection = bus.direction;
  }

  /** Toggle interior window clarity when player is riding inside in 1st-person mode. */
  function setInteriorWindowClarity(clearInterior) {
    const want = Boolean(clearInterior) && ridingBusIndex >= 0;
    if (want === interiorGlassClearActive && ridingBusIndex >= 0) return;
    interiorGlassClearActive = want;
    for (let i = 0; i < buses.length; i++) {
      const b = buses[i];
      const isClear = want && i === ridingBusIndex;
      for (const m of b.glassMaterials.side) {
        m.opacity = isClear ? 0.20 : 0.68;
      }
      for (const m of b.glassMaterials.windshield) {
        m.opacity = isClear ? 0.16 : 0.54;
      }
    }
  }

  /** Compute curbside world point directly outside door `doorIdx` (0=front, 1=mid, 2=rear). */
  function getDoorWorldPosition(bus, doorIdx = 0, out = tmpDoorWorld) {
    const dz = BUS_DOOR_ZS[THREE.MathUtils.clamp(doorIdx, 0, BUS_DOOR_ZS.length - 1)];
    const sinY = Math.sin(bus.yaw);
    const cosY = Math.cos(bus.yaw);
    // Local (-1.27, 0, dz) rotated by yaw
    out.set(
      bus.x + BUS_CURB_X * cosY + dz * sinY,
      bus.y,
      bus.z - BUS_CURB_X * sinY + dz * cosY
    );
    return out;
  }

  /** Check if player is waiting near any BSAG stop platform. */
  function getNearestStopToPoint(pos, maxDist = 14.0) {
    if (!pos) return null;
    let best = null;
    let bestD = maxDist;
    for (let i = 0; i < stops.length; i++) {
      const st = stops[i];
      const d = Math.hypot(pos.x - st.platformX, pos.z - st.platformZ);
      if (d < bestD) {
        bestD = d;
        best = { stop: st, dist: d };
      }
    }
    return best;
  }

  /**
   * Detect if player is standing next to a stopped/boarding BSAG Line 25 bus!
   * Returns metadata for contextual `[E] Board Bus 25` prompt (or approaching arrival info at a stop).
   */
  function getBoardableBus(playerPos, maxDist = 8.2) {
    if (ridingBusIndex >= 0 || !playerPos) return null;
    const vordereinstieg = isVordereinstiegHour(lastClock.hour);

    let best = null;
    let bestDist = maxDist;

    for (let i = 0; i < buses.length; i++) {
      const b = buses[i];
      if (!b.group.visible) continue;
      // Allow boarding when bus is stopped or nearly stopped with doors open/opening (or pulling into bay)
      const isBoardingReady = b.curSpeed < 1.8 && (b.stopTimer > 0 || b.doorOpenAmt > 0.15);
      if (!isBoardingReady) continue;

      // Measure closest distance to active doors (or bus curbside flank)
      const activeDoorIndices = vordereinstieg ? [0] : [0, 1, 2];
      let minDoorDist = Infinity;
      let closestDoorIdx = 0;
      for (const di of activeDoorIndices) {
        getDoorWorldPosition(b, di, tmpDoorWorld);
        const d = Math.hypot(playerPos.x - tmpDoorWorld.x, playerPos.z - tmpDoorWorld.z);
        if (d < minDoorDist) {
          minDoorDist = d;
          closestDoorIdx = di;
        }
      }
      // After 21:00 (Vordereinstieg), also allow detecting near middle/rear door so we can smoothly guide to front door
      let nearRearAfter21 = false;
      if (vordereinstieg && minDoorDist > maxDist) {
        for (const di of [1, 2]) {
          getDoorWorldPosition(b, di, tmpDoorWorld);
          const d = Math.hypot(playerPos.x - tmpDoorWorld.x, playerPos.z - tmpDoorWorld.z);
          if (d < maxDist) {
            minDoorDist = d;
            closestDoorIdx = 0;
            nearRearAfter21 = true;
            break;
          }
        }
      }

      if (minDoorDist < bestDist) {
        bestDist = minDoorDist;
        const meta = DIRECTION_META[b.direction] || DIRECTION_META.west;
        best = {
          busIndex: i,
          busId: b.id,
          fleetNo: b.fleetNo,
          plate: b.plate,
          direction: b.direction,
          destination: meta.destination,
          via: meta.via,
          stopName: b.currentStop?.name || 'Rennplatz',
          doorIndex: closestDoorIdx,
          distance: minDoorDist,
          vordereinstieg,
          nearRearAfter21,
        };
      }
    }
    return best;
  }

  /** Get live arrival info for the nearest stop platform the player is waiting at. */
  function getWaitingStopInfo(playerPos) {
    if (ridingBusIndex >= 0 || !playerPos) return null;
    const near = getNearestStopToPoint(playerPos, 9.0);
    if (!near) return null;
    const st = near.stop;
    let bestEtaSec = Infinity;
    let bestBus = null;
    for (const b of buses) {
      const arcD = forwardArcDist(b.dist, st.dist);
      const etaSec = arcD / 9.4;
      if (etaSec < bestEtaSec) {
        bestEtaSec = etaSec;
        bestBus = b;
      }
    }
    const meta = DIRECTION_META[st.direction] || DIRECTION_META.west;
    return {
      stopId: st.id,
      stopName: st.name,
      direction: st.direction,
      destination: meta.destination,
      etaSec: Math.round(bestEtaSec),
      etaMin: Math.max(0, Math.ceil(bestEtaSec / 60)),
      arrivingNow: bestEtaSec < 14,
      busIndex: bestBus?.index ?? 0,
      vordereinstieg: isVordereinstiegHour(lastClock.hour),
    };
  }

  function boardBus(busIndexOrTarget = null, opts = {}) {
    if (ridingBusIndex >= 0) return { ok: false, reason: 'already_riding' };

    let idx = -1;
    let vordereinstiegNotice = false;
    if (typeof busIndexOrTarget === 'number' && busIndexOrTarget >= 0 && busIndexOrTarget < buses.length) {
      idx = busIndexOrTarget;
    } else if (busIndexOrTarget && typeof busIndexOrTarget.busIndex === 'number') {
      idx = busIndexOrTarget.busIndex;
      vordereinstiegNotice = Boolean(busIndexOrTarget.nearRearAfter21);
    } else {
      // Pick closest bus (or nearest stopped bus)
      let bestD = Infinity;
      const refPos = opts?.playerPos || null;
      for (let i = 0; i < buses.length; i++) {
        const b = buses[i];
        const d = refPos ? Math.hypot(b.x - refPos.x, b.z - refPos.z) : i;
        if (d < bestD) {
          bestD = d;
          idx = i;
        }
      }
    }

    if (idx < 0 || idx >= buses.length) return { ok: false, reason: 'no_bus' };
    const bus = buses[idx];
    ridingBusIndex = idx;
    seatIndex = 0;
    ridesCompleted++;
    bus.haltewunsch = false;
    bus.midBlockStopRequested = false;

    // Ensure bus is visible & updated immediately
    bus.group.visible = true;
    bus.group.updateMatrixWorld(true);
    setInteriorWindowClarity(opts?.firstPerson !== false);

    const meta = DIRECTION_META[bus.direction] || DIRECTION_META.west;
    return {
      ok: true,
      busIndex: idx,
      busId: bus.id,
      direction: bus.direction,
      destination: meta.destination,
      via: meta.via,
      stopName: bus.currentStop?.name || bus.nextStop?.name || 'Rennplatz',
      vordereinstieg: isVordereinstiegHour(lastClock.hour),
      vordereinstiegNotice,
      ticketStatus,
      pose: getPassengerPose(),
    };
  }

  function requestStop() {
    if (ridingBusIndex < 0) return { ok: false, reason: 'not_riding' };
    const bus = buses[ridingBusIndex];
    const betweenAllowed = isBetweenStopsHour(lastClock.hour);

    // If bus is already stopped with doors open, inform player they can step off now
    if (bus.stopTimer > 0 && bus.doorOpenAmt > 0.35) {
      return {
        ok: true,
        alreadyStopped: true,
        haltewunsch: bus.haltewunsch,
        stopName: bus.currentStop?.name || 'Rennplatz',
      };
    }

    // Authentic BSAG Bremen evening rule (after 20:00): pressing STOP a second time between stops
    // triggers "Ausstieg zwischen Haltestellen" (curbside drop-off via front door!)
    if (bus.haltewunsch && betweenAllowed && !bus.midBlockStopRequested && bus.distToNextStop > 42) {
      const sampleNow = loop.sample(bus.dist, tmpSample);
      if (!sampleNow.isTurn) {
        bus.midBlockStopRequested = true;
        bus.midBlockStopDist = (bus.dist + 30) % loop.totalLen;
        return {
          ok: true,
          haltewunsch: true,
          midBlock: true,
          stopName: 'Zwischenhalt · Ludwig-Roselius-Allee',
        };
      }
    }

    const wasRequested = bus.haltewunsch;
    bus.haltewunsch = true;
    return {
      ok: true,
      haltewunsch: true,
      midBlock: bus.midBlockStopRequested,
      newlyPressed: !wasRequested,
      stopName: bus.nextStop?.name || 'Rennplatz',
      betweenStopsAvailable: betweenAllowed && bus.distToNextStop > 42,
    };
  }

  function validateTicket() {
    if (ridingBusIndex < 0) return { ok: false, reason: 'not_riding' };
    if (ticketStatus === 'none') {
      ticketStatus = 'einzelticket';
    } else if (ticketStatus === 'einzelticket') {
      ticketStatus = 'bob';
    } else {
      ticketStatus = 'einzelticket';
    }
    const bus = buses[ridingBusIndex];
    bus.entwerterLedMat.emissiveIntensity = 2.4;
    return {
      ok: true,
      ticketStatus,
      kind: ticketStatus === 'bob' ? 'bob' : 'stamp',
    };
  }

  function cycleSeat(dir = 1) {
    if (ridingBusIndex < 0) return null;
    seatIndex = ((seatIndex + (dir >= 0 ? 1 : -1)) % BUS_SEATS.length + BUS_SEATS.length) % BUS_SEATS.length;
    return {
      seatIndex,
      seat: BUS_SEATS[seatIndex],
      pose: getPassengerPose(),
    };
  }

  function alightBus(force = false) {
    if (ridingBusIndex < 0) return { ok: false, reason: 'not_riding' };
    const bus = buses[ridingBusIndex];
    const canExitNow = force || (bus.curSpeed < 0.8 && (bus.stopTimer > 0 || bus.doorOpenAmt > 0.25));

    if (!canExitNow) {
      // Authentic Bremen transit rule: you cannot jump out of a moving bus!
      // Automatically press STOP / Haltewunsch so the bus pulls in at the next stop.
      const req = requestStop();
      return {
        ok: false,
        reason: 'moving',
        haltewunschTriggered: true,
        midBlock: Boolean(req.midBlock),
        nextStopName: req.stopName || bus.nextStop?.name || 'Rennplatz',
      };
    }

    // Step safely onto the curbside sidewalk outside Door 1 (after 20:00 mid-block / front) or Door 2 (regular stop)!
    const exitDoorIdx = bus.isMidBlockStop || isVordereinstiegHour(lastClock.hour) ? 0 : 1;
    const dz = BUS_DOOR_ZS[exitDoorIdx];
    const sinY = Math.sin(bus.yaw);
    const cosY = Math.cos(bus.yaw);
    const curbStepX = -2.85; // 1.58 m clear of bus curbside body -> squarely on the open sidewalk!
    const exitX = bus.x + curbStepX * cosY + dz * sinY;
    const exitZ = bus.z - curbStepX * sinY + dz * cosY;
    const exitY = sampleH(exitX, exitZ);
    // Face forward along the open sidewalk (parallel to the bus!) so 3rd-person follow cam
    // sits cleanly down the open sidewalk behind the player instead of clipping into the bus hull!
    const outwardYaw = bus.yaw;
    const stopName = bus.isMidBlockStop
      ? 'Ludwig-Roselius-Allee (Zwischenhalt)'
      : bus.currentStop?.name || 'Rennplatz';

    bus.haltewunsch = false;
    bus.midBlockStopRequested = false;
    ridingBusIndex = -1;
    setInteriorWindowClarity(false);

    return {
      ok: true,
      x: exitX,
      y: exitY,
      z: exitZ,
      outwardYaw,
      stopName,
    };
  }

  /** Compute zero-allocation live world-space seated pose for character & cameraRig. */
  function getPassengerPose() {
    if (ridingBusIndex < 0) {
      passengerPoseOut.riding = false;
      passengerPoseOut.busIndex = -1;
      return passengerPoseOut;
    }
    const bus = buses[ridingBusIndex];
    const seat = BUS_SEATS[seatIndex] || BUS_SEATS[0];
    const meta = DIRECTION_META[bus.direction] || DIRECTION_META.west;

    bus.group.updateMatrixWorld(true);
    tmpSeatWorld.copy(seat.seatPos).applyMatrix4(bus.bodyTilt.matrixWorld);
    tmpEyeWorld.copy(seat.eyePos).applyMatrix4(bus.bodyTilt.matrixWorld);

    passengerPoseOut.riding = true;
    passengerPoseOut.busIndex = ridingBusIndex;
    passengerPoseOut.busId = bus.id;
    passengerPoseOut.fleetNo = bus.fleetNo;
    passengerPoseOut.plate = bus.plate;
    passengerPoseOut.direction = bus.direction;
    passengerPoseOut.destination = meta.destination;
    passengerPoseOut.via = meta.via;
    passengerPoseOut.speedMs = bus.curSpeed;
    passengerPoseOut.speedKmh = Math.round(bus.curSpeed * 3.6 * 10) / 10;
    passengerPoseOut.stopped = bus.stopTimer > 0 && bus.curSpeed < 0.35;
    passengerPoseOut.doorsOpen = bus.doorOpenAmt > 0.35;
    passengerPoseOut.doorOpenAmt = Math.round(bus.doorOpenAmt * 100) / 100;
    passengerPoseOut.kneeling = bus.kneelAmt > 0.3;
    passengerPoseOut.haltewunsch = bus.haltewunsch;
    passengerPoseOut.midBlockStopRequested = bus.midBlockStopRequested;
    passengerPoseOut.vordereinstieg = isVordereinstiegHour(lastClock.hour);
    passengerPoseOut.betweenStopsAllowed = isBetweenStopsHour(lastClock.hour);
    passengerPoseOut.ticketStatus = ticketStatus;
    passengerPoseOut.clockLabel = lastClock.label;
    passengerPoseOut.currentStopName = bus.currentStop?.name || (bus.isMidBlockStop ? 'Zwischenhalt' : null);
    passengerPoseOut.nextStopName = bus.nextStop?.name || 'Rennplatz';
    passengerPoseOut.nextStopDistM = Math.round(bus.distToNextStop);
    passengerPoseOut.seatIndex = seatIndex;
    passengerPoseOut.seat = seat;
    passengerPoseOut.busYaw = bus.yaw;
    passengerPoseOut.busPitch = bus.roadPitch + bus.bodyTilt.rotation.x;
    passengerPoseOut.busRoll = bus.roadRoll + bus.bodyTilt.rotation.z;
    passengerPoseOut.busCenter.set(bus.x, bus.y, bus.z);
    passengerPoseOut.seatWorldPos.copy(tmpSeatWorld);
    passengerPoseOut.eyeWorldPos.copy(tmpEyeWorld);
    passengerPoseOut.lookYawOffset = seat.lookYawOffset;
    return passengerPoseOut;
  }

  /** Step both BSAG Line 25 articulated buses, doors, kneeling, TFTs, and live DFI boards. */
  function update(dt, nowSec, {
    weatherState = null,
    cameraPos = null,
    playerPos = null,
    ecosystem = null,
    audioHooks = null,
    hlIntensity = 0.45,
    tlIntensity = 0.55,
    cabinIntensity = 0.15,
    weatherSpeedMul = 1.0,
    signalShouldStop = false,
  } = {}) {
    lastClock = getBremenClock(weatherState);
    const vordereinstieg = isVordereinstiegHour(lastClock.hour);
    const blinkerWave = Math.sin(nowSec * 9.8) > 0.0;

    const tierCfg = qualityTiers[getQualityTier()];
    const hasCam = cameraPos != null && Number.isFinite(cameraPos.x) && Number.isFinite(cameraPos.z);
    const camX = hasCam ? cameraPos.x : 0;
    const camY = hasCam && Number.isFinite(cameraPos.y) ? cameraPos.y : 0;
    const camZ = hasCam ? cameraPos.z : 0;
    const hasCamY = hasCam && Number.isFinite(cameraPos.y);
    const cullDistSq = tierCfg.cullDist * tierCfg.cullDist;
    const shadowEnabled = tierCfg.shadowDist > 0;
    const shadowDistSq = tierCfg.shadowDist * tierCfg.shadowDist;

    let visibleCount = 0;
    let culledCount = 0;

    // Check if an off-bus player is waiting near any stop platform
    const waitingNear = ridingBusIndex < 0 ? getNearestStopToPoint(playerPos, 15.0) : null;

    for (let bi = 0; bi < buses.length; bi++) {
      const b = buses[bi];
      const isPlayerOnThisBus = bi === ridingBusIndex;

      if (b.hornCooldown > 0) b.hornCooldown = Math.max(0, b.hornCooldown - dt);
      if (b.hissCooldown > 0) b.hissCooldown = Math.max(0, b.hissCooldown - dt);

      // Refresh nearest upcoming stop
      const { stop: nextStop, dist: distToStop } = findNextStopForBus(b);
      b.nextStop = nextStop;
      b.distToNextStop = distToStop;
      b.frontDoorOnly = vordereinstieg;

      // Determine whether the bus should pull in at `nextStop` (authentic BSAG Bedarfshalt logic!)
      const playerWaitingAtNextStop = Boolean(waitingNear && nextStop && waitingNear.stop.id === nextStop.id);
      const shouldStopAtNext = Boolean(
        nextStop &&
        (nextStop.isHub || playerWaitingAtNextStop || (isPlayerOnThisBus && b.haltewunsch))
      );

      // Determine active target stop distance (regular stop OR after-20:00 mid-block stop!)
      let effectiveStopDist = shouldStopAtNext ? distToStop : Infinity;
      let effectiveIsMidBlock = false;
      if (isPlayerOnThisBus && b.midBlockStopRequested && b.midBlockStopDist !== null) {
        const dMid = forwardArcDist(b.dist, b.midBlockStopDist);
        if (dMid < effectiveStopDist && dMid < 85) {
          effectiveStopDist = dMid;
          effectiveIsMidBlock = true;
        }
      }

      const curSample = loop.sample(b.dist, tmpSample);
      const baseSpeed = curSample.isTurn ? 4.8 : 10.6;
      const freeSpeed = baseSpeed * weatherSpeedMul;
      let targetSpeed = freeSpeed;
      let nextState = 'cruise';
      let personBlocking = false;
      let minGap = Infinity;
      let wantCurbPull = 1.45;
      let wantBlinker = 'none';

      if (b.stopTimer > 0) {
        b.dwellElapsed += dt;
        // Friendly Bremen driver holds doors briefly if player is walking right up to the door outside!
        let holdForBoarder = false;
        if (!isPlayerOnThisBus && playerPos && b.dwellHoldExt < 4.5 && b.stopTimer < 2.2) {
          const distP = Math.hypot(playerPos.x - b.x, playerPos.z - b.z);
          if (distP < 11.0 && distP > 1.2) {
            holdForBoarder = true;
            b.dwellHoldExt += dt;
          }
        }
        if (!holdForBoarder) {
          b.stopTimer -= dt;
        }

        // Play BSAG door-closing warning beep 1.4 s before departure & turn on StVO § 20 left blinker!
        if (b.stopTimer <= 1.55 && b.stopTimer > 0) {
          wantBlinker = 'left';
          if (!b.doorClosingBeepPlayed) {
            b.doorClosingBeepPlayed = true;
            b.justDoorBeep = true;
            audioHooks?.playBusDoorBeep?.({ x: b.x, y: b.y, z: b.z }, isPlayerOnThisBus);
          }
        }

        if (b.stopTimer <= 0) {
          b.stopTimer = 0;
          b.justDeparted = true;
          b.justDepartedStopId = b.currentStop?.id || null;
          b.lastServicedStopId = b.currentStop?.id || b.lastServicedStopId;
          b.currentStop = null;
          b.isMidBlockStop = false;
          b.haltewunsch = false;
          b.midBlockStopRequested = false;
          b.midBlockStopDist = null;
          b.dwellElapsed = 0;
          b.dwellHoldExt = 0;
          b.doorClosingBeepPlayed = false;
          targetSpeed = 2.6;
          wantBlinker = 'left';
        } else {
          targetSpeed = 0;
          nextState = 'bus_stop';
          wantCurbPull = 2.18;
        }
      } else if (effectiveStopDist < 2.4 && (effectiveIsMidBlock || nextStop?.id !== b.lastServicedStopId)) {
        // Arrived cleanly at curb bay!
        b.stopTimer = isPlayerOnThisBus || playerWaitingAtNextStop ? 9.5 : 6.8;
        b.dwellElapsed = 0;
        b.dwellHoldExt = 0;
        b.doorClosingBeepPlayed = false;
        b.isMidBlockStop = effectiveIsMidBlock;
        b.currentStop = effectiveIsMidBlock ? null : nextStop;
        b.justStopped = true;
        b.justArrivedStopId = effectiveIsMidBlock ? 'midblock' : nextStop?.id || null;
        b.haltewunsch = false;
        b.midBlockStopRequested = false;
        b.midBlockStopDist = null;
        targetSpeed = 0;
        nextState = 'bus_stop';
        wantCurbPull = 2.18;
        wantBlinker = 'right';
      } else if (effectiveStopDist < 34.0 && (effectiveIsMidBlock || nextStop?.id !== b.lastServicedStopId)) {
        // Smooth deceleration & curbside pull-in with right amber turn indicator!
        const approachT = THREE.MathUtils.clamp(effectiveStopDist / 34.0, 0, 1);
        targetSpeed = THREE.MathUtils.lerp(1.8, freeSpeed, Math.sqrt(approachT));
        wantCurbPull = THREE.MathUtils.lerp(2.18, 1.45, approachT);
        wantBlinker = 'right';
        nextState = 'bus_stop';
      } else if (nextStop && distToStop > 48 && b.lastServicedStopId === nextStop.id) {
        b.lastServicedStopId = null;
      } else if (b.lastServicedStopId && b.curSpeed < 4.5 && b.curbPull > 1.55) {
        // StVO § 20 left blinker while pulling back out into the carriageway!
        wantBlinker = 'left';
      }

      // Obey both Westbound & Eastbound live StVO traffic signals at Ludwig-Roselius-Allee crosswalk
      if (signalShouldStop && b.stopTimer <= 0 && !curSample.isTurn) {
        const sigDist = b.direction === 'east' ? eastSignalStopDist : westSignalStopDist;
        const distToSig = forwardArcDist(b.dist, sigDist);
        if (distToSig <= 34.0 && (distToSig >= 8.5 || b.curSpeed < 3.5)) {
          const stopGap = Math.max(0, distToSig - 9.2);
          const safeV = stopGap <= 0.6 ? 0 : Math.sqrt(2 * 2.8 * stopGap);
          if (safeV < targetSpeed) {
            targetSpeed = safeV;
            nextState = 'traffic_light';
          }
        }
      }

      // Forward-corridor hazard perception (other vehicles, pedestrians, cyclists, off-bus player!)
      if (ecosystem && b.stopTimer <= 0) {
        const laneId = DIRECTION_META[b.direction]?.laneId ?? 1;
        const busHit = ecosystem.queryForwardCorridor(b.x, b.z, b.yaw, 28.0, 1.95, {
          excludeRef: b.group,
          ownHalfL: 8.95,
          ownLaneId: laneId,
          sameLaneOnly: true,
          predictSec: 1.0,
        });
        if (busHit.blocked) {
          // Never brake for the player who is currently riding INSIDE this bus!
          const ignoreSelfRider =
            isPlayerOnThisBus && (busHit.obstacleKind === 'player' || busHit.obstacleKind === 'player_bike');
          if (!ignoreSelfRider) {
            minGap = busHit.minGap;
            const isLiving = busHit.obstacleKind !== 'vehicle' && busHit.obstacleKind !== 'bus';
            const margin = isLiving ? 2.8 : 5.2;
            const netGap = Math.max(0, busHit.minGap - margin);
            if (isLiving) {
              personBlocking = busHit.minGap < 15.0;
              const safeV = netGap <= 0.1 ? 0 : Math.sqrt(2 * 4.2 * netGap);
              if (safeV < targetSpeed) {
                targetSpeed = safeV;
                nextState = 'yielding_pedestrian';
              }
            } else {
              const safeV = netGap <= 0.1 ? 0 : busHit.obstacleSpeed + Math.sqrt(2 * 2.6 * netGap);
              if (safeV < targetSpeed) {
                targetSpeed = safeV;
                nextState = 'follow';
              }
            }
          }
        }
      }

      const prevSpd = b.curSpeed;
      if (targetSpeed < b.curSpeed) {
        const decel = personBlocking ? 7.8 : 4.2;
        b.curSpeed = Math.max(targetSpeed, b.curSpeed - decel * dt);
      } else {
        b.curSpeed = Math.min(targetSpeed, b.curSpeed + 2.4 * dt);
      }
      if (personBlocking && minGap <= 2.6) b.curSpeed = 0;

      const dv = dt > 1e-4 ? (b.curSpeed - prevSpd) / dt : 0;
      b.lastAccel = dv;
      const isBraking = dv < -0.5 || (b.curSpeed < 0.6 && nextState !== 'cruise');
      b.brakeLevel += ((isBraking ? 1.0 : 0.0) - b.brakeLevel) * (1 - Math.exp(-dt * 10.0));
      // Authentic heavy air-suspension nose dip (<=4.2 cm at front axle, safely clear of wheel-arch flares!)
      b.pitchDive += (THREE.MathUtils.clamp(-dv * 0.0016, -0.0045, 0.007) - b.pitchDive) * (1 - Math.exp(-dt * 8.0));

      // Pneumatic emergency brake hiss & bus horn if blocked by pedestrian in roadway
      if (personBlocking && prevSpd > 4.5 && b.curSpeed < prevSpd - 0.15 && b.hissCooldown <= 0) {
        b.hissCooldown = 4.0;
        audioHooks?.playBrakeHiss?.({ x: b.x, y: b.y, z: b.z }, true);
        ecosystem?.emitStimulus('emergency_brake', b.x, b.z, 28.0, 0.9, 2.2);
      }
      if (personBlocking && b.curSpeed < 1.2) {
        b.blockedTimer += dt;
        if (b.blockedTimer > 1.4 && b.hornCooldown <= 0) {
          b.hornCooldown = 5.2;
          audioHooks?.playCarHorn?.({ x: b.x, y: b.y, z: b.z }, 'bus');
          ecosystem?.emitStimulus('car_horn', b.x, b.z, 42.0, 1.15, 3.0);
          if (ecosystem) ecosystem.stats.totalHorns++;
        }
      } else {
        b.blockedTimer = Math.max(0, b.blockedTimer - dt * 1.5);
      }
      b.yieldState = nextState;

      if (ecosystem) {
        if (b.curSpeed < 0.35) ecosystem.stats.stoppedVehicles++;
        if (b.yieldState !== 'cruise') ecosystem.stats.yieldingVehicles++;
      }

      // Smooth curb pull, ECAS pneumatic kneeling, and sliding-plug door animation
      const prevCurbPull = b.curbPull;
      b.curbPull += (wantCurbPull - b.curbPull) * (1 - Math.exp(-dt * 3.8));
      const curbPullRate = dt > 1e-4 ? (b.curbPull - prevCurbPull) / dt : 0;
      const wantKneel = b.stopTimer > 0.7 && b.curSpeed < 0.25 ? 1.0 : 0.0;
      b.kneelAmt += (wantKneel - b.kneelAmt) * (1 - Math.exp(-dt * 4.2));
      const wantDoors = b.stopTimer > 1.15 && b.curSpeed < 0.2 ? 1.0 : 0.0;
      b.doorOpenAmt += (wantDoors - b.doorOpenAmt) * (1 - Math.exp(-dt * 5.2));
      b.blinkerMode = wantBlinker;

      // Update true 3D outward-sliding-plug glass doors (Außenschwenkschiebetüren), green Türfreigabe LEDs & entry step lights
      const activeFrontOnly = b.frontDoorOnly || b.isMidBlockStop;
      b.doorReleaseMat.emissiveIntensity = b.doorOpenAmt > 0.12 ? 2.4 : 0.05;
      b.stepLightMat.emissiveIntensity = b.doorOpenAmt * 2.1;
      for (let di = 0; di < b.doorVisuals.length; di++) {
        const dvVis = b.doorVisuals[di];
        const doorAllowed = !activeFrontOnly || di === 0;
        const openW = doorAllowed ? b.doorOpenAmt : 0;
        // Authentic 2-stage plug-door kinematics: first swing outward 8.5 cm, then slide smoothly apart 58 cm!
        const popOut = Math.min(1.0, openW * 3.2);
        const glide = Math.max(0.0, (openW - 0.15) / 0.85);
        const slideOut = -0.015 - 0.085 * popOut;
        const slideSlide = 0.58 * glide;
        dvVis.leafFront.position.set(slideOut, 0, 0.31 + slideSlide);
        dvVis.leafRear.position.set(slideOut, 0, -0.31 - slideSlide);
        dvVis.releaseRing.visible = doorAllowed || openW < 0.03;
      }

      // Update exterior headlights, taillights, cabin glow, blinkers, WAGEN HÄLT & Entwerter LED
      const busTlGlow = tlIntensity + b.brakeLevel * 3.4;
      if (b.tlMat) b.tlMat.emissiveIntensity = busTlGlow;
      if (b.hlMat) b.hlMat.emissiveIntensity = hlIntensity + (b.hornCooldown > 4.6 ? 3.2 : 0);
      for (const m of b.duskMaterials.headlight) m.emissiveIntensity = hlIntensity;
      for (const m of b.duskMaterials.taillight) m.emissiveIntensity = busTlGlow;
      for (const m of b.duskMaterials.cabin) m.emissiveIntensity = Math.max(cabinIntensity, isPlayerOnThisBus ? 0.42 : 0);

      b.blinkerLeftMat.emissiveIntensity = b.blinkerMode === 'left' && blinkerWave ? 3.2 : 0.04;
      b.blinkerRightMat.emissiveIntensity = b.blinkerMode === 'right' && blinkerWave ? 3.2 : 0.04;
      b.wagenHaeltMat.emissiveIntensity = b.haltewunsch ? 2.8 : 0.04;
      b.entwerterLedMat.emissiveIntensity =
        isPlayerOnThisBus && ticketStatus !== 'none'
          ? 1.65
          : Math.max(0.12, b.entwerterLedMat.emissiveIntensity - dt * 1.4);

      // Advance bus position along closed Ludwig-Roselius-Allee loop
      b.dist = (b.dist + b.curSpeed * dt) % loop.totalLen;
      const bp = loop.sample(b.dist, tmpSample);
      b.direction = bp.direction;
      syncBusLedDirection(b);

      b.x = bp.x - Math.cos(bp.yaw) * b.curbPull;
      b.z = bp.z + Math.sin(bp.yaw) * b.curbPull;
      let dYaw = (bp.yaw - b.prevYaw) % (Math.PI * 2);
      if (dYaw > Math.PI) dYaw -= Math.PI * 2;
      if (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const yawRate = dt > 1e-4 ? dYaw / dt : 0;
      b.prevYaw = bp.yaw;
      b.lastYawRate = yawRate;

      // Ground bus chassis & all 6 tires dead-flush onto the exact visual asphalt road surface!
      groundBusToRoad(b, bp.yaw, dt);

      // Smooth steering wheel angle from road curvature + curb pull-in/out + organic straightaway micro-corrections
      const movingBlend = THREE.MathUtils.clamp(b.curSpeed / 4.5, 0, 1);
      const microSteer = (Math.sin(nowSec * 1.15 + bi * 2.1) * 0.032 + Math.sin(nowSec * 2.55 + bi) * 0.014) * movingBlend;
      const targetSteer = THREE.MathUtils.clamp(-yawRate * 2.25 + curbPullRate * 0.78 + microSteer, -1.15, 1.15);
      b.steerWheelAngle += (targetSteer - b.steerWheelAngle) * (1 - Math.exp(-Math.min(dt, 0.1) * 6.0));

      // Apply ECAS kneeling (-3.4 cm center drop + 0.018 rad curb tilt = 5.4 cm curbside step drop,
      // clear of dark wheel-arch drums!) + braking pitch-dive to bodyTilt while wheels remain planted on road!
      b.bodyTilt.position.y = -b.kneelAmt * 0.034;
      b.bodyTilt.rotation.set(b.pitchDive, 0, b.kneelAmt * 0.018, 'YXZ');

      // Update live 3D dual-screen interior TFT monitor + swaying grab straps + steering wheel + rigged driver
      b.tft.redraw({
        direction: b.direction,
        nextStopName: b.nextStop?.name || 'Rennplatz',
        atStopName: b.currentStop?.name || (b.isMidBlockStop ? 'Zwischenhalt' : null),
        haltewunsch: b.haltewunsch,
        clockLabel: lastClock.label,
        vordereinstieg,
        stopsList: stops,
        tempC: weatherState?.weather?.temperature_2m ?? 16,
        fleetNo: b.fleetNo,
      });

      if (b.visualKit) {
        const duskFactor = THREE.MathUtils.clamp(1.0 - (weatherState?.daylight ?? 0.8), 0, 1);
        b.visualKit.updateInteriorDynamics(dt, {
          accelMs2: dv,
          yawRate,
          steerAngle: b.steerWheelAngle,
          cabinIntensity: Math.max(cabinIntensity, isPlayerOnThisBus ? 0.58 : 0.25),
          duskFactor,
          isOnboard: isPlayerOnThisBus,
          nowSec,
        });
      }

      // Visibility & shadow LOD (NEVER cull the bus the player is riding!)
      let busVis = true;
      let busShouldCast = shadowEnabled;
      if (hasCam && !isPlayerOnThisBus) {
        const bdx = b.x - camX;
        const bdy = hasCamY ? b.y - camY : 0;
        const bdz = b.z - camZ;
        const bd2 = bdx * bdx + bdy * bdy + bdz * bdz;
        busVis = bd2 <= cullDistSq;
        busShouldCast = busVis && shadowEnabled && bd2 <= shadowDistSq;
      }
      if (b.group.visible !== busVis) b.group.visible = busVis;
      syncEntryCastShadow(b, busShouldCast);

      if (busVis) {
        visibleCount++;
        if (b.wheels.length > 0) {
          const wheelR = b.wheels[0].userData.radius || 0.4956;
          if (b.curSpeed > 0) {
            b.wheelSpinRad = (b.wheelSpinRad + (b.curSpeed * dt) / wheelR) % (Math.PI * 2);
          }
          const frontSteerYaw = THREE.MathUtils.clamp(-b.steerWheelAngle * 0.095, -0.11, 0.11);
          for (let wi = 0; wi < b.wheels.length; wi++) {
            const w = b.wheels[wi];
            w.rotation.x = b.wheelSpinRad;
            if (w.userData.isSteerable) {
              w.rotation.y = frontSteerYaw;
            }
          }
        }
      } else {
        culledCount++;
      }
    }

    // Attach shared rigged BSAG driver + seated passenger to whichever bus is boarded or closest to camera
    let occBusIdx = ridingBusIndex >= 0 ? ridingBusIndex : 0;
    let occNear = ridingBusIndex >= 0;
    if (ridingBusIndex < 0 && hasCam) {
      let bestD2 = Infinity;
      for (let bi = 0; bi < buses.length; bi++) {
        const d2 = (buses[bi].x - camX) ** 2 + (buses[bi].z - camZ) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          occBusIdx = bi;
        }
      }
      occNear = bestD2 < 2400;
    }
    const occBus = buses[occBusIdx];
    if (occBus) {
      driverCtx.yawRate = occBus.lastYawRate;
      driverCtx.steerAngle = occBus.steerWheelAngle;
      driverCtx.speed = occBus.curSpeed;
      driverCtx.accel = occBus.lastAccel;
      driverCtx.brakeLevel = occBus.brakeLevel;
      driverCtx.stopTimer = occBus.stopTimer;
      driverCtx.dwellElapsed = occBus.dwellElapsed;
      driverCtx.doorOpenAmt = occBus.doorOpenAmt;
      driverCtx.blinkerMode = occBus.blinkerMode;
      driverCtx.yieldState = occBus.yieldState;
      driverCtx.steeringPivot = occBus.visualKit?.steeringPivot || null;
      sharedOccupants.update(dt, nowSec, occBusIdx, driverCtx, occNear);
    }

    // Refresh LIVE BSAG DFI countdown boards at Rennplatz (~1 Hz)
    dfiRefreshTimer += dt;
    if (dfiRefreshTimer >= 1.0) {
      dfiRefreshTimer = 0;
      const formatEta = (stopObj) => {
        let bestSec = Infinity;
        for (const b of buses) {
          if (b.currentStop?.id === stopObj.id && b.stopTimer > 0) return 'sofort';
          const d = forwardArcDist(b.dist, stopObj.dist);
          const sec = d / 9.2;
          if (sec < bestSec) bestSec = sec;
        }
        if (bestSec < 18) return 'sofort';
        return `${Math.max(1, Math.ceil(bestSec / 60))} min`;
      };
      const wEta = formatEta(rennplatzW);
      const eEta = formatEta(rennplatzE);
      for (const board of dfiBoards) {
        board.redraw(wEta, eEta, lastClock.label);
      }
    }

    return { visibleCount, culledCount };
  }

  function registerVehiclesInEcosystem(ecosystem) {
    if (!ecosystem) return;
    for (let i = 0; i < buses.length; i++) {
      const b = buses[i];
      const laneId = DIRECTION_META[b.direction]?.laneId ?? 1;
      ecosystem.registerVehicle(b.group, b.x, b.z, b.yaw, b.curSpeed, 1.35, 8.95, laneId, b.brakeLevel > 0.25);
    }
  }

  function appendDynamicObstacles(targetList) {
    for (let i = 0; i < buses.length; i++) {
      // Never collide/push player out of the bus they are currently riding!
      if (i === ridingBusIndex) continue;
      const b = buses[i];
      if (!b.group.visible) continue;
      targetList.push({
        x: b.x,
        z: b.z,
        hx: 1.32,
        hz: 8.85,
        yaw: b.yaw,
        yMin: b.y - 0.3,
        yMax: b.y + 3.2,
      });
    }
  }

  function getAudioSnapshot(listenerPos) {
    // Prioritize onboard bus if riding, otherwise nearest bus to listener
    let chosen = ridingBusIndex >= 0 ? buses[ridingBusIndex] : buses[0];
    if (ridingBusIndex < 0 && listenerPos && Number.isFinite(listenerPos.x)) {
      let bestD2 = Infinity;
      for (const b of buses) {
        const d2 = (b.x - listenerPos.x) ** 2 + (b.z - listenerPos.z) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          chosen = b;
        }
      }
    }
    const snap = {
      x: chosen.x,
      y: chosen.y,
      z: chosen.z,
      speed: chosen.curSpeed,
      stopped: chosen.stopTimer > 0,
      justStopped: chosen.justStopped,
      justDeparted: chosen.justDeparted,
      justDoorBeep: chosen.justDoorBeep,
      arrivedStopId: chosen.justArrivedStopId,
      departedStopId: chosen.justDepartedStopId,
      direction: chosen.direction,
      onboard: ridingBusIndex >= 0,
    };
    // Clear one-shot edge flags across all buses after sampling
    for (const b of buses) {
      b.justStopped = false;
      b.justDeparted = false;
      b.justDoorBeep = false;
      b.justArrivedStopId = null;
      b.justDepartedStopId = null;
    }
    return snap;
  }

  function getBusStates() {
    return buses.map((b) => {
      const meta = DIRECTION_META[b.direction] || DIRECTION_META.west;
      return {
        id: b.id,
        fleetNo: b.fleetNo,
        plate: b.plate,
        model: 'bus_bsag',
        direction: b.direction,
        destination: meta.destination,
        x: Math.round(b.x * 10) / 10,
        z: Math.round(b.z * 10) / 10,
        yaw: Math.round(b.yaw * 100) / 100,
        speed: Math.round(b.curSpeed * 100) / 100,
        speedKmh: Math.round(b.curSpeed * 3.6 * 10) / 10,
        brakeLevel: Math.round(b.brakeLevel * 100) / 100,
        yieldState: b.yieldState,
        blockedTimer: Math.round(b.blockedTimer * 10) / 10,
        stopped: b.stopTimer > 0,
        doorsOpen: b.doorOpenAmt > 0.35,
        kneeling: b.kneelAmt > 0.3,
        haltewunsch: b.haltewunsch,
        currentStop: b.currentStop?.name || null,
        nextStop: b.nextStop?.name || null,
        distToNextStop: Math.round(b.distToNextStop),
        playerOnboard: b.index === ridingBusIndex,
      };
    });
  }

  function getMinimapMarkers() {
    const out = [];
    for (const st of stops) {
      out.push({
        kind: 'bus_stop',
        id: st.id,
        x: st.platformX,
        z: st.platformZ,
        name: st.name,
        direction: st.direction,
      });
    }
    for (const b of buses) {
      out.push({
        kind: 'bus',
        id: b.id,
        x: b.x,
        z: b.z,
        yaw: b.yaw,
        direction: b.direction,
        active: b.index === ridingBusIndex,
      });
    }
    return out;
  }

  function syncQualityShadows(shadowEnabled) {
    if (!shadowEnabled) {
      for (const b of buses) syncEntryCastShadow(b, false);
    }
  }

  /** Helper for automated verification & fast-travel testing: bring a bus to a stop cleanly! */
  function summonBusToStop(stopId = 'rennplatz_w', busIdx = 0) {
    const st = stops.find((s) => s.id === stopId) || rennplatzW;
    const b = buses[THREE.MathUtils.clamp(busIdx, 0, buses.length - 1)];
    b.dist = st.dist;
    b.curSpeed = 0;
    b.stopTimer = 11.0;
    b.dwellElapsed = 0;
    b.dwellHoldExt = 0;
    b.doorClosingBeepPlayed = false;
    b.currentStop = st;
    b.lastServicedStopId = null;
    b.isMidBlockStop = false;
    b.kneelAmt = 1.0;
    b.doorOpenAmt = 1.0;
    b.curbPull = 2.18;
    const bp = loop.sample(b.dist, tmpSample);
    b.direction = bp.direction;
    b.x = bp.x - Math.cos(bp.yaw) * b.curbPull;
    b.z = bp.z + Math.sin(bp.yaw) * b.curbPull;
    b.prevYaw = bp.yaw;
    b.lastYawRate = 0;
    b.steerWheelAngle = 0;
    groundBusToRoad(b, bp.yaw, 0);
    b.bodyTilt.position.y = -0.034;
    b.bodyTilt.rotation.set(0, 0, 0.018, 'YXZ');
    b.group.visible = true;
    syncBusLedDirection(b);
    return { busIndex: b.index, stop: st, x: b.x, y: b.y, z: b.z, yaw: b.yaw };
  }

  return {
    buses,
    stops,
    busRoot: buses[0].group,
    busCount: buses.length,
    isRiding: () => ridingBusIndex >= 0,
    getRidingBusIndex: () => ridingBusIndex,
    getTicketStatus: () => ticketStatus,
    getRidesCompleted: () => ridesCompleted,
    getBoardableBus,
    getWaitingStopInfo,
    boardBus,
    alightBus,
    requestStop,
    validateTicket,
    cycleSeat,
    setInteriorWindowClarity,
    getPassengerPose,
    getBusStates,
    getMinimapMarkers,
    registerVehiclesInEcosystem,
    appendDynamicObstacles,
    getAudioSnapshot,
    syncQualityShadows,
    summonBusToStop,
    update,
  };
}
