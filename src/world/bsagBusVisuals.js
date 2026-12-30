import * as THREE from 'three/webgpu';
import { getPbrTextureSet } from '../engine/pbrTextures.js';
import { batchStaticMeshes, ensureMeshUvs } from '../engine/meshBatcher.js';
import { loadCachedGltf, cloneSkinnedGltf } from './gltfAssets.js';
import { addWorldBoneRot } from './npcBehavior.js';

/**
 * Photo-grounded BSAG Bremen Mercedes-Benz eCitaro G (`Wagen 4805 / 4806`)
 * exterior livery, surgical shell doorway/turntable carving, authentic
 * City Star Eco moquette interior, swaying grab straps, dual-screen TFT
 * passenger display, animated outward-sliding-plug glass doors, and real
 * rigged BSAG driver + fellow Bremen passengers.
 */

export const BSAG_DOOR_ZS = [7.785, 2.705, -4.245];
export const BSAG_CURB_X = -1.27;
export const BSAG_AXLE_ZS = [6.055, 0.485, -5.745];
const BSAG_WHEEL_BAYS = [
  [5.38, 6.72],
  [-0.18, 1.15],
  [-6.42, -5.08],
];

const DRIVER_MODEL_URL = './assets/models/npcs/npc_tarek.glb';
const PASSENGER_MODEL_URLS = [
  './assets/models/npcs/npc_maren.glb',
  './assets/models/npcs/npc_svenja.glb',
];

const carvedGeometryCache = new WeakMap();

// ---------------------------------------------------------------------------
// 1. High-Res Authentic BSAG Bremen 2025/2026 eCitaro G Canvas Textures
// ---------------------------------------------------------------------------

/** Crisp 1024x512 BSAG Bremen side corporate livery (crimson #C41E3A + pearl white + DIE BSAG ELEKTRISIERT). */
function createBsagSideLiveryTexture(fleetNo = '4805') {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  // Upper pearl white corporate coat
  ctx.fillStyle = '#f1f3ef';
  ctx.fillRect(0, 0, w, h);

  // Iconic BSAG Bremen crimson red lower body band with subtle angled modern swoosh
  ctx.fillStyle = '#c41e3a';
  ctx.fillRect(0, Math.round(h * 0.33), w, Math.round(h * 0.54));

  // Dynamic diagonal crimson-to-white electric accent sweep on the right
  ctx.fillStyle = '#d92746';
  ctx.beginPath();
  ctx.moveTo(w * 0.62, h * 0.33);
  ctx.lineTo(w * 0.72, h * 0.16);
  ctx.lineTo(w * 0.79, h * 0.16);
  ctx.lineTo(w * 0.69, h * 0.33);
  ctx.closePath();
  ctx.fill();

  // Crisp silver/light-grey metallic pinstripe separating white & crimson
  ctx.fillStyle = '#d8dde2';
  ctx.fillRect(0, Math.round(h * 0.315), w, 10);

  // Dark anthracite lower protective rub-rail skirt
  ctx.fillStyle = '#24282d';
  ctx.fillRect(0, Math.round(h * 0.865), w, Math.round(h * 0.135));
  ctx.fillStyle = '#363c42';
  ctx.fillRect(0, Math.round(h * 0.865), w, 6);

  // Subtle vertical body panel seams (realistic Mercedes eCitaro aluminum skin)
  ctx.strokeStyle = 'rgba(20, 12, 16, 0.22)';
  ctx.lineWidth = 2;
  for (let x = 128; x < w; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h * 0.86);
    ctx.stroke();
  }

  // Bold white BSAG Bremen corporate wordmark on crimson belt
  ctx.fillStyle = '#fafbf9';
  ctx.font = '900 108px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('BSAG', 42, h * 0.58);

  // Official Bremen BSAG electric fleet slogan pill: "DIE BSAG ELEKTRISIERT"
  ctx.fillStyle = '#f6f8f5';
  ctx.beginPath();
  ctx.roundRect(386, h * 0.43, 520, 108, 18);
  ctx.fill();

  // Zero-emission electric pulse green accent dot + bolt bar
  ctx.fillStyle = '#189e58';
  ctx.beginPath();
  ctx.arc(426, h * 0.535, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('⚡', 426, h * 0.54);

  ctx.fillStyle = '#c41e3a';
  ctx.font = '900 32px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('DIE BSAG ELEKTRISIERT', 456, h * 0.505);

  ctx.fillStyle = '#2f373f';
  ctx.font = '700 21px sans-serif';
  ctx.fillText('Mercedes-Benz eCitaro G · 100% Emissionsfrei', 456, h * 0.59);

  // Fleet number badge (e.g., 4805) in white upper band + VBN square mark
  ctx.fillStyle = '#262b30';
  ctx.font = 'bold 42px monospace';
  ctx.textAlign = 'left';
  ctx.fillText(fleetNo, 44, h * 0.17);

  // VBN Bremen transit association badge on lower right
  ctx.fillStyle = '#164c8e';
  ctx.beginPath();
  ctx.roundRect(926, h * 0.45, 76, 86, 10);
  ctx.fill();
  ctx.fillStyle = '#f5c72e';
  ctx.fillRect(926, h * 0.45 + 62, 76, 12);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('VBN', 964, h * 0.52);

  // Blue DIN wheelchair / stroller boarding icon in upper right
  ctx.fillStyle = '#13559c';
  ctx.beginPath();
  ctx.roundRect(840, h * 0.08, 72, 72, 10);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(872, h * 0.08 + 47, 13, 0.3, Math.PI * 1.8);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(874, h * 0.08 + 20, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(874, h * 0.08 + 27);
  ctx.lineTo(874, h * 0.08 + 42);
  ctx.lineTo(890, h * 0.08 + 42);
  ctx.lineTo(895, h * 0.08 + 56);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // glTF UV convention (0,0 top-left) matching bus_bsag.glb
  tex.anisotropy = 8;
  return tex;
}

/** Authentic Bremen EU E-plate (`HB · BS 4805E`). */
function createBremenPlateTexture(plateText) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f4f6f0';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#181c20';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 60);
  ctx.fillStyle = '#0f4498';
  ctx.fillRect(4, 4, 32, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('D', 20, 44);
  ctx.strokeStyle = '#f5d238';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(20, 18, 8, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#14181c';
  ctx.font = 'bold 25px monospace';
  ctx.fillText(plateText, 146, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // glTF UV convention matching bus_bsag.glb
  return tex;
}

/** Authentic Mercedes-Benz eCitaro digital cockpit instrument cluster. */
function createCockpitDashTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#090d12';
  ctx.fillRect(0, 0, 512, 192);

  // Left speedometer ring
  ctx.strokeStyle = '#1f3648';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(112, 104, 66, Math.PI * 0.75, Math.PI * 2.25);
  ctx.stroke();
  ctx.strokeStyle = '#38c8ff';
  ctx.beginPath();
  ctx.arc(112, 104, 66, Math.PI * 0.75, Math.PI * 1.38);
  ctx.stroke();
  ctx.fillStyle = '#f0f7ff';
  ctx.font = 'bold 34px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('38', 112, 98);
  ctx.fillStyle = '#7ea2b8';
  ctx.font = '600 14px sans-serif';
  ctx.fillText('km/h', 112, 128);

  // Center EV NMC3 battery & route telemetry
  ctx.fillStyle = '#121a22';
  ctx.beginPath();
  ctx.roundRect(198, 22, 138, 148, 10);
  ctx.fill();
  ctx.fillStyle = '#c41e3a';
  ctx.fillRect(206, 30, 38, 26);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('25', 225, 44);
  ctx.fillStyle = '#dbe6ee';
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('eCitaro G', 252, 44);

  // SOC Green battery bar
  ctx.fillStyle = '#253540';
  ctx.fillRect(210, 74, 112, 18);
  ctx.fillStyle = '#28db76';
  ctx.fillRect(212, 76, 98, 14);
  ctx.fillStyle = '#a8f0c6';
  ctx.font = 'bold 14px monospace';
  ctx.fillText('SOC 91% · 248 km', 210, 108);

  // Door status lamps
  for (let d = 0; d < 3; d++) {
    ctx.fillStyle = d === 0 ? '#28db76' : '#3a4c58';
    ctx.fillRect(210 + d * 38, 128, 30, 22);
    ctx.fillStyle = '#07120c';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`T${d + 1}`, 225 + d * 38, 140);
  }

  // Right EV power / regen gauge
  ctx.strokeStyle = '#1f3648';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(414, 104, 62, Math.PI * 0.75, Math.PI * 2.25);
  ctx.stroke();
  ctx.strokeStyle = '#28db76';
  ctx.beginPath();
  ctx.arc(414, 104, 62, Math.PI * 0.75, Math.PI * 1.15);
  ctx.stroke();
  ctx.fillStyle = '#28db76';
  ctx.font = 'bold 22px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('READY', 414, 96);
  ctx.fillStyle = '#8fa9b8';
  ctx.font = '600 13px sans-serif';
  ctx.fillText('D · RECUP', 414, 122);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp VBN / BSAG blue-and-yellow ticket validator faceplate + BOB NFC emblem. */
function createEntwerterFaceTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 384;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#144b8f';
  ctx.fillRect(0, 0, 256, 384);

  // Yellow BSAG/VBN ticket insertion mouth header
  ctx.fillStyle = '#f2c122';
  ctx.fillRect(14, 16, 228, 92);
  ctx.fillStyle = '#111518';
  ctx.fillRect(36, 46, 184, 24);
  ctx.fillStyle = '#182430';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ENTWERTER · VBN', 128, 92);

  // BOB contactless NFC check-in pad
  ctx.fillStyle = '#0e3263';
  ctx.beginPath();
  ctx.roundRect(26, 134, 204, 168, 16);
  ctx.fill();
  ctx.strokeStyle = '#3cc4ff';
  ctx.lineWidth = 4;
  for (const r of [20, 34, 48]) {
    ctx.beginPath();
    ctx.arc(128, 206, r, -0.75, 0.75);
    ctx.stroke();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px sans-serif';
  ctx.fillText('BOB', 128, 268);
  ctx.fillStyle = '#9cd2f8';
  ctx.font = '600 15px sans-serif';
  ctx.fillText('Check-In · Preisstufe 1', 128, 290);

  // BSAG crimson footer strip
  ctx.fillStyle = '#c41e3a';
  ctx.fillRect(0, 336, 256, 48);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('BSAG BREMEN', 128, 362);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp red German bus STOP push-button icon texture. */
function createStopButtonTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#202428';
  ctx.fillRect(0, 0, 128, 256);
  ctx.fillStyle = '#d41c2c';
  ctx.beginPath();
  ctx.roundRect(14, 24, 100, 208, 18);
  ctx.fill();
  ctx.strokeStyle = '#ff6b78';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('STOP', 64, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp circular ribbed articulated turntable (Drehkranz) floor texture. */
function createTurntableFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2d3238';
  ctx.fillRect(0, 0, 512, 512);

  const cx = 256;
  const cy = 256;
  // Concentric brushed steel & dark anti-slip rubber rings
  for (let r = 246; r >= 24; r -= 14) {
    ctx.strokeStyle = r % 28 === 0 ? '#49515a' : '#22262b';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Yellow safety edge border around rotating disc
  ctx.strokeStyle = '#e5b818';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, 244, 0, Math.PI * 2);
  ctx.stroke();

  // Center brushed aluminum hub plate with 8 bolt dots
  ctx.fillStyle = '#5c646d';
  ctx.beginPath();
  ctx.arc(cx, cy, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#24282e';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * 24, cy + Math.sin(a) * 24, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Authentic BSAG Bremen Dual-Screen Widescreen TFT Passenger Monitor (Doppelmonitor, 1024x256):
 *  - Left screen: crimson BSAG line 25 header, Bremen clock, vertical stop chain & WAGEN HÄLT alert
 *  - Right screen: Rennplatz / Galopprennbahn context, VBN Tarifzone 100 / BOB Check-In & live weather
 */
export function createDualInteriorTftDisplay(directionMeta) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  let lastSig = '';

  function redraw({
    direction,
    nextStopName,
    atStopName,
    haltewunsch,
    clockLabel,
    vordereinstieg,
    stopsList,
    tempC = 16,
    fleetNo = '4805',
  }) {
    const sig = `${direction}|${nextStopName}|${atStopName || ''}|${haltewunsch ? 1 : 0}|${clockLabel}|${vordereinstieg ? 1 : 0}|${Math.round(tempC)}`;
    if (sig === lastSig) return;
    lastSig = sig;

    const meta = directionMeta[direction] || directionMeta.west;
    ctx.fillStyle = '#0c1116';
    ctx.fillRect(0, 0, 1024, 256);

    // Center thin metallic bezel split between Left & Right TFT panels
    ctx.fillStyle = '#1b2229';
    ctx.fillRect(508, 0, 8, 256);

    // === LEFT SCREEN (0..508): Route & Next Stops ===
    ctx.fillStyle = '#c41e3a';
    ctx.fillRect(0, 0, 508, 56);

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(14, 9, 64, 38, 6);
    ctx.fill();
    ctx.fillStyle = '#c41e3a';
    ctx.font = '900 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('25', 46, 29);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(meta.destination, 92, 28);

    ctx.fillStyle = '#ffebc2';
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(clockLabel, 492, 28);

    // Active / Next Stop headline
    ctx.textAlign = 'left';
    ctx.fillStyle = '#92a8b8';
    ctx.font = '700 15px sans-serif';
    ctx.fillText(atStopName ? 'AKTUELLE HALTESTELLE' : 'NÄCHSTER HALT', 20, 78);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 31px sans-serif';
    ctx.fillText(atStopName || nextStopName || 'Rennplatz', 20, 110);

    // Horizontal BSAG crimson stop progression line
    const order = meta.stopsOrder || [];
    const activeName = atStopName || nextStopName;
    const lineY = 162;
    ctx.strokeStyle = '#c41e3a';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(42, lineY);
    ctx.lineTo(466, lineY);
    ctx.stroke();

    order.forEach((sid, idx) => {
      const st = stopsList.find((s) => s.id === sid);
      const sx = 42 + idx * 212;
      const isCur = st && st.name === activeName;
      ctx.fillStyle = isCur ? '#ffb82e' : '#f1f4f6';
      ctx.beginPath();
      ctx.arc(sx, lineY, isCur ? 10 : 6, 0, Math.PI * 2);
      ctx.fill();
      if (isCur) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      ctx.fillStyle = isCur ? '#ffffff' : '#9fb2c0';
      ctx.font = isCur ? 'bold 16px sans-serif' : '500 14px sans-serif';
      ctx.textAlign = idx === 0 ? 'left' : idx === 2 ? 'right' : 'center';
      ctx.fillText(st ? st.name.replace('Straße', 'Str.') : '', sx, lineY + 26);
    });

    // Bottom status bar on Left Screen: WAGEN HÄLT or VBN zone
    if (haltewunsch) {
      ctx.fillStyle = '#d91f38';
      ctx.fillRect(0, 212, 508, 44);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('WAGEN HÄLT · STOP REQUESTED', 254, 235);
    } else {
      ctx.fillStyle = '#151e27';
      ctx.fillRect(0, 212, 508, 44);
      ctx.fillStyle = vordereinstieg ? '#f5c76b' : '#92a8b8';
      ctx.font = '600 15px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        vordereinstieg
          ? 'Ab 21:00 Uhr: Vordereinstieg · Ausstieg zwischen Haltestellen'
          : `BSAG Wagen ${fleetNo} · eCitaro G Elektromobilität`,
        254,
        235
      );
    }

    // === RIGHT SCREEN (516..1024): Bremen Transit Info & Transfers ===
    ctx.fillStyle = '#151e28';
    ctx.fillRect(516, 0, 508, 56);
    ctx.fillStyle = '#f2f5f7';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('BSAG · Bremer Straßenbahn AG', 534, 28);
    ctx.fillStyle = '#7bd9a2';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(tempC)}°C`, 1006, 28);

    // Next landmark & connections box
    ctx.fillStyle = '#131b23';
    ctx.beginPath();
    ctx.roundRect(534, 72, 472, 124, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#f2c122';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('BREMEN-VAHR · GALOPPRENNBAHN', 552, 98);

    ctx.fillStyle = '#eef2f5';
    ctx.font = '600 19px sans-serif';
    ctx.fillText('Rennplatz · ATLANTIC Hotel · Flatterweg', 552, 128);

    ctx.fillStyle = '#9bb0be';
    ctx.font = '500 16px sans-serif';
    ctx.fillText(
      direction === 'west'
        ? 'Weiter über: Vahrer Str. · Hauptbahnhof · Domsheide'
        : 'Weiter über: Blockdiek · Klinikum Bremen-Ost · Schweizer Eck',
      552,
      158
    );

    ctx.fillStyle = '#73c6f5';
    ctx.font = '600 15px sans-serif';
    ctx.fillText('VBN Tarifzone 100 · Preisstufe 1 · BOB Check-In an Tür 1 & 2', 552, 182);

    // Bottom BSAG red corporate footer strip on right screen
    ctx.fillStyle = '#c41e3a';
    ctx.fillRect(516, 212, 508, 44);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('DIE BSAG ELEKTRISIERT · 100% EMISSIONSFREI IN BREMEN', 770, 235);

    tex.needsUpdate = true;
  }

  return { tex, redraw };
}

// ---------------------------------------------------------------------------
// 2. Surgical Shell Carving on `bus_bsag.glb` (Hollow Cabin + Open Doors + Open Turntable!)
// ---------------------------------------------------------------------------

function carveTrianglesForMaterial(sourceGeo, matName, yOffset = 0) {
  const cacheKey = `${matName}:${Math.round(yOffset * 1000)}`;
  let matCache = carvedGeometryCache.get(sourceGeo);
  if (matCache && matCache.has(cacheKey)) {
    return matCache.get(cacheKey);
  }

  const pos = sourceGeo.getAttribute('position');
  if (!pos) return sourceGeo;

  const idxAttr = sourceGeo.getIndex();
  const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(pos.count / 3);
  const newIndices = [];
  let removed = 0;

  for (let t = 0; t < triCount; t++) {
    const a = idxAttr ? idxAttr.getX(t * 3) : t * 3;
    const b = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
    const c = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

    const ax = pos.getX(a), ay = pos.getY(a) + yOffset, az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b) + yOffset, bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c) + yOffset, cz = pos.getZ(c);

    const mx = (ax + bx + cx) / 3;
    const my = (ay + by + cy) / 3;
    const mz = (az + bz + cz) / 3;

    // Triangle face normal to distinguish horizontal caps / transverse bulkheads from outer side skins
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    const anyY = Math.abs(ny) / nLen;
    const anyZ = Math.abs(nz) / nLen;

    // 1. Hollow out solid BSAG_Crimson waist sill & lower skirt interior caps/end-walls (keep exterior outer flanks, bumpers & roof stripe!)
    if (matName === 'BSAG_Crimson') {
      const inInteriorZ = mz > -8.62 && mz < 8.62;
      const inSkirtHeight = my > 0.44 && my < 1.38;
      if (inInteriorZ && inSkirtHeight) {
        // Remove horizontal top/bottom caps spanning cabin AND transverse interior end-caps between wheel arches
        if (Math.abs(mx) < 1.23 && (anyY > 0.45 || anyZ > 0.45)) {
          removed++;
          continue;
        }
        // Remove any inner face strictly inside cabin walls
        if (Math.abs(mx) < 1.18) {
          removed++;
          continue;
        }
      }
    }

    // 2. Hollow out solid Artic_Core & Artic_Pleat interior plug so Rear Coach has a 100% open walk-through turntable!
    if (matName === 'Bus_ArticBellows' || matName === 'Bus_DarkTrim') {
      if (mz > -1.96 && mz < -0.30 && my > 0.50 && my < 2.50) {
        // Keep only outer left/right corrugated bellows faces (|mx| >= 1.12); remove interior core & transverse walls!
        if (Math.abs(mx) < 1.12 || anyZ > 0.55) {
          removed++;
          continue;
        }
      }
    }

    // 2b. Carve out static GLB Driver_Wheel disc (z-fights our animated 3-spoke steering wheel)
    //     and shallow GLB flat WheelWell plates (replaced by deeper matte-black curved wheel-arch cavities)
    if (matName === 'Bus_DarkTrim') {
      if (mx > 0.35 && mx < 0.95 && my > 1.05 && my < 1.56 && mz > 7.70 && mz < 8.18) {
        removed++;
        continue;
      }
      if (Math.abs(mx) > 0.845 && Math.abs(mx) < 0.975 && my < 1.02) {
        let inAxleWell = false;
        for (let ai = 0; ai < BSAG_AXLE_ZS.length; ai++) {
          if (Math.abs(mz - BSAG_AXLE_ZS[ai]) < 0.63) {
            inAxleWell = true;
            break;
          }
        }
        if (inAxleWell) {
          removed++;
          continue;
        }
      }
    }

    // 2c. Remove misplaced rear side amber marker that sits inside the rear wheel-arch flare opening
    if (matName === 'Bus_AmberMarker' && mz > -6.36 && mz < -6.20 && my < 0.56) {
      removed++;
      continue;
    }

    // 3. Punch all 3 curbside passenger doorways cleanly open on -X so true 3D sliding-plug doors reveal the cabin!
    if (mx < -1.08 && my > 0.36 && my < 2.48) {
      let inDoor = false;
      for (let di = 0; di < BSAG_DOOR_ZS.length; di++) {
        if (Math.abs(mz - BSAG_DOOR_ZS[di]) < 0.66) {
          inDoor = true;
          break;
        }
      }
      if (
        inDoor &&
        (matName === 'Bus_TintedGlass' ||
          matName === 'Bus_Windshield' ||
          matName === 'BSAG_Crimson' ||
          matName === 'Bus_DarkTrim' ||
          matName === 'Bus_GlossFascia')
      ) {
        removed++;
        continue;
      }
    }

    newIndices.push(a, b, c);
  }

  let result = sourceGeo;
  if (removed > 0) {
    result = sourceGeo.clone();
    const IndexCtor = pos.count > 65535 ? Uint32Array : Uint16Array;
    result.setIndex(new THREE.BufferAttribute(new IndexCtor(newIndices), 1));
    result.clearGroups();
    result.computeBoundingBox();
    result.computeBoundingSphere();
  }

  if (!matCache) {
    matCache = new Map();
    carvedGeometryCache.set(sourceGeo, matCache);
  }
  matCache.set(cacheKey, result);
  return result;
}

/**
 * Apply surgical hollow-shell carving + authentic 2025/2026 BSAG Bremen exterior & floor PBR upgrades
 * directly onto a cloned `bus_bsag.glb` instance (handles glTF split primitive meshes cleanly!).
 */
export function upgradeBsagBusShell(clone, { fleetNo = '4805', plate = 'HB · BS 4805E', yOffset = 0 } = {}) {
  const liveryTex = createBsagSideLiveryTexture(fleetNo);
  const plateTex = createBremenPlateTexture(plate);
  const floorPbr = getPbrTextureSet('bsag_bus_floor', 3, 18, 8);

  clone.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    // Polish rotating wheel materials cleanly without altering wheel hierarchy or bounds
    if (obj.name.startsWith('BusWheel_') || obj.parent?.name?.startsWith('BusWheel_')) {
      const wArr = Array.isArray(obj.material);
      const wMats = wArr ? obj.material : [obj.material];
      const polishedWheels = wMats.map((m) => {
        if (!m || !m.name) return m;
        if (m.name === 'Bus_TireRubber') {
          const cm = m.clone();
          cm.color.setHex(0x16191d);
          cm.roughness = 0.88;
          cm.metalness = 0.02;
          cm.envMapIntensity = 0.18;
          cm.needsUpdate = true;
          return cm;
        }
        if (m.name === 'Bus_AlloyRim') {
          const cm = m.clone();
          cm.color.setHex(0xc4cbd1);
          cm.roughness = 0.28;
          cm.metalness = 0.78;
          cm.envMapIntensity = 0.52;
          cm.needsUpdate = true;
          return cm;
        }
        if (m.name === 'Bus_AxleHub') {
          const cm = m.clone();
          cm.color.setHex(0x23282e);
          cm.roughness = 0.48;
          cm.metalness = 0.45;
          cm.envMapIntensity = 0.28;
          cm.needsUpdate = true;
          return cm;
        }
        return m;
      });
      obj.material = wArr ? polishedWheels : polishedWheels[0];
      return;
    }

    const isArr = Array.isArray(obj.material);
    const mats = isArr ? obj.material : [obj.material];
    const primaryName = mats[0]?.name || '';

    // Hide primitive interior cubes/poles/ceiling/floor slabs completely so sculpted wheel-notched cabin replaces them!
    if (
      !isArr &&
      (primaryName === 'Bus_InteriorSeat' ||
        primaryName === 'Bus_GrabPoleYellow' ||
        primaryName === 'Bus_CabinGlow' ||
        primaryName === 'Bus_InteriorFloor')
    ) {
      obj.visible = false;
      return;
    }

    // Carve open interior waist slabs, articulated turntable tunnel, static GLB wheel-wells/steering disc,
    // misplaced rear amber marker, and all 3 curbside passenger doorways!
    if (
      !isArr &&
      obj.geometry &&
      (primaryName === 'BSAG_Crimson' ||
        primaryName === 'Bus_ArticBellows' ||
        primaryName === 'Bus_DarkTrim' ||
        primaryName === 'Bus_AmberMarker' ||
        primaryName === 'Bus_TintedGlass' ||
        primaryName === 'Bus_Windshield' ||
        primaryName === 'Bus_GlossFascia')
    ) {
      obj.geometry = carveTrianglesForMaterial(obj.geometry, primaryName, yOffset);
    }

    const upgraded = mats.map((m) => {
      if (!m || !m.name) return m;
      const nm = m.name;
      if (nm === 'BSAG_SideLivery') {
        const cm = m.clone();
        cm.map = liveryTex;
        cm.roughness = 0.24;
        cm.metalness = 0.10;
        cm.envMapIntensity = 0.45;
        cm.needsUpdate = true;
        return cm;
      }
      if (nm === 'Bus_Plate') {
        const cm = m.clone();
        cm.map = plateTex;
        cm.roughness = 0.32;
        cm.needsUpdate = true;
        return cm;
      }
      if (nm === 'BSAG_Crimson') {
        const cm = m.clone();
        cm.color.setHex(0xc41e3a);
        cm.map = null;
        cm.normalMap = null;
        cm.roughnessMap = null;
        cm.roughness = 0.24;
        cm.metalness = 0.14;
        cm.envMapIntensity = 0.42;
        cm.side = THREE.DoubleSide;
        cm.needsUpdate = true;
        return cm;
      }
      if (nm === 'BSAG_PearlWhite') {
        const cm = m.clone();
        cm.color.setHex(0xf1f3ef);
        cm.map = null;
        cm.normalMap = null;
        cm.roughnessMap = null;
        cm.roughness = 0.22;
        cm.metalness = 0.08;
        cm.envMapIntensity = 0.40;
        cm.needsUpdate = true;
        return cm;
      }
      if (nm === 'Bus_InteriorFloor') {
        const cm = m.clone();
        cm.color.setHex(0xffffff);
        cm.map = floorPbr.map;
        cm.normalMap = floorPbr.normalMap;
        cm.normalScale = new THREE.Vector2(0.55, 0.55);
        cm.roughnessMap = floorPbr.roughnessMap;
        cm.roughness = 0.78;
        cm.metalness = 0.04;
        cm.envMapIntensity = 0.22;
        cm.needsUpdate = true;
        return cm;
      }
      if (nm === 'Bus_ArticBellows') {
        const cm = m.clone();
        cm.color.setHex(0x23272c);
        cm.map = null;
        cm.normalMap = null;
        cm.roughnessMap = null;
        cm.roughness = 0.78;
        cm.metalness = 0.04;
        cm.side = THREE.DoubleSide;
        cm.needsUpdate = true;
        return cm;
      }
      if (nm === 'Bus_TintedGlass' || nm === 'Bus_Windshield') {
        m.side = THREE.DoubleSide;
        m.depthWrite = false;
        m.needsUpdate = true;
      }
      return m;
    });

    obj.material = isArr ? upgraded : upgraded[0];
  });
}

// ---------------------------------------------------------------------------
// 3. Sculpted BSAG eCitaro G Interior Cabin, City Star Eco Seats & True Doors
// ---------------------------------------------------------------------------

// Shared static textures & materials across both BSAG Line 25 coaches (zero duplication!)
let sharedBusKit = null;
function getSharedBusKit() {
  if (sharedBusKit) return sharedBusKit;

  const moquettePbr = getPbrTextureSet('bsag_seat_moquette', 1.4, 1.4, 8);
  const floorPbr = getPbrTextureSet('bsag_bus_floor', 3, 18, 8);
  const feltPbr = getPbrTextureSet('bsag_needle_felt', 6, 1.4, 8);
  const dashTex = createCockpitDashTexture();
  const entwerterTex = createEntwerterFaceTexture();
  const stopBtnTex = createStopButtonTexture();
  const turntableTex = createTurntableFloorTexture();

  const floorMat = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    map: floorPbr.map,
    normalMap: floorPbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: floorPbr.roughnessMap,
    roughness: 0.78,
    metalness: 0.04,
    envMapIntensity: 0.22,
  });

  const turntableMat = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    map: turntableTex,
    roughness: 0.62,
    metalness: 0.28,
    envMapIntensity: 0.25,
  });

  const needleFeltMat = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    map: feltPbr.map,
    normalMap: feltPbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: feltPbr.roughnessMap,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.16,
  });

  const moquetteMat = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    map: moquettePbr.map,
    normalMap: moquettePbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: moquettePbr.roughnessMap,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.16,
  });

  const seatShellMat = new THREE.MeshStandardNodeMaterial({
    color: 0x262a30,
    roughness: 0.46,
    metalness: 0.14,
    envMapIntensity: 0.24,
  });

  const seatFrameMat = new THREE.MeshStandardNodeMaterial({
    color: 0x454c54,
    roughness: 0.34,
    metalness: 0.72,
    envMapIntensity: 0.35,
  });

  const yellowPoleMat = new THREE.MeshStandardNodeMaterial({
    color: 0xeeb90c, // RAL 1023 Traffic Yellow (BSAG / German VDV transit accessibility standard)
    roughness: 0.28,
    metalness: 0.32,
    envMapIntensity: 0.38,
  });

  const ceilingWhiteMat = new THREE.MeshStandardNodeMaterial({
    color: 0xebeae4,
    roughness: 0.62,
    metalness: 0.04,
    envMapIntensity: 0.18,
  });

  const darkTrimMat = new THREE.MeshStandardNodeMaterial({
    color: 0x1a1e23,
    roughness: 0.44,
    metalness: 0.28,
    envMapIntensity: 0.26,
  });

  const aluminumSillMat = new THREE.MeshStandardNodeMaterial({
    color: 0x9aa3ab,
    roughness: 0.32,
    metalness: 0.78,
    envMapIntensity: 0.40,
  });

  const wheelchairBlueMat = new THREE.MeshStandardNodeMaterial({
    color: 0x144f94,
    roughness: 0.68,
    metalness: 0.05,
    envMapIntensity: 0.20,
  });

  const safetyYellowMat = new THREE.MeshStandardNodeMaterial({
    color: 0xf2c21a,
    roughness: 0.56,
    metalness: 0.06,
  });

  const bsagRedKickMat = new THREE.MeshStandardNodeMaterial({
    color: 0xc41e3a,
    roughness: 0.26,
    metalness: 0.12,
    envMapIntensity: 0.38,
  });

  const doorGlassMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x15252d,
    roughness: 0.06,
    metalness: 0.16,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const partitionGlassMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xd4e6ee,
    roughness: 0.06,
    metalness: 0.04,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const dashScreenMat = new THREE.MeshStandardNodeMaterial({
    map: dashTex,
    emissiveMap: dashTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.92,
    roughness: 0.22,
  });

  const entwerterFaceMat = new THREE.MeshStandardNodeMaterial({
    map: entwerterTex,
    roughness: 0.34,
    metalness: 0.16,
  });

  const entwerterBodyMat = new THREE.MeshStandardNodeMaterial({
    color: 0x154b8c,
    roughness: 0.38,
    metalness: 0.22,
  });

  const stopBtnMat = new THREE.MeshStandardNodeMaterial({
    map: stopBtnTex,
    emissiveMap: stopBtnTex,
    emissive: 0xff2838,
    emissiveIntensity: 0.28,
    roughness: 0.32,
  });

  const strapMat = new THREE.MeshStandardNodeMaterial({
    color: 0x252a30,
    roughness: 0.72,
    metalness: 0.08,
  });

  const bellowsInnerMat = new THREE.MeshStandardNodeMaterial({
    color: 0x111418,
    roughness: 0.92,
    metalness: 0.04,
    envMapIntensity: 0.08,
    side: THREE.DoubleSide,
  });

  sharedBusKit = {
    floorMat,
    turntableMat,
    needleFeltMat,
    moquetteMat,
    seatShellMat,
    seatFrameMat,
    yellowPoleMat,
    ceilingWhiteMat,
    darkTrimMat,
    aluminumSillMat,
    wheelchairBlueMat,
    safetyYellowMat,
    bsagRedKickMat,
    doorGlassMat,
    partitionGlassMat,
    dashScreenMat,
    entwerterFaceMat,
    entwerterBodyMat,
    stopBtnMat,
    strapMat,
    bellowsInnerMat,
  };
  return sharedBusKit;
}

/**
 * Seat placement specs (Bus-local Three.js coords: +Z forward, +Y up, -X curbside right, +X roadside left).
 * Facing `+Z` (rotY = 0) or `-Z` (rotY = PI) for realistic German 4-seat conference bays!
 */
const CITY_STAR_ECO_SEATS = [
  // Front coach — Curbside right (-X): single & double cantilevered seats clear of Door 1 (7.78) & Door 2 (2.70)
  { x: -0.94, z: 6.28, rotY: 0 },
  { x: -0.94, z: 5.38, rotY: 0 },
  { x: -0.49, z: 5.38, rotY: 0 },
  { x: -0.94, z: 4.46, rotY: 0 },
  { x: -0.49, z: 4.46, rotY: 0 },
  { x: -0.94, z: 0.78, rotY: 0 },
  { x: -0.49, z: 0.78, rotY: 0 },
  { x: -0.94, z: -0.06, rotY: 0 },
  { x: -0.49, z: -0.06, rotY: 0 },

  // Front coach — Roadside left (+X): clear of Driver Cab (z > 6.8) and Wheelchair Bay (z in 1.65..3.50)
  { x: 0.94, z: 6.22, rotY: 0 },
  { x: 0.94, z: 5.30, rotY: 0 },
  { x: 0.49, z: 5.30, rotY: 0 },
  { x: 0.94, z: 4.38, rotY: 0 },
  { x: 0.49, z: 4.38, rotY: 0 },
  { x: 0.94, z: 0.78, rotY: 0 },
  { x: 0.49, z: 0.78, rotY: 0 },
  { x: 0.94, z: -0.06, rotY: 0 },
  { x: 0.49, z: -0.06, rotY: 0 },

  // Rear articulated coach — Curbside right (-X): clear of Door 3 (-4.245)
  { x: -0.94, z: -2.62, rotY: 0 },
  { x: -0.49, z: -2.62, rotY: 0 },
  { x: -0.94, z: -5.72, rotY: 0 },
  { x: -0.49, z: -5.72, rotY: 0 },
  { x: -0.94, z: -6.68, rotY: 0 },
  { x: -0.49, z: -6.68, rotY: 0 },

  // Rear articulated coach — Roadside left (+X) + rear bench row
  { x: 0.94, z: -2.62, rotY: 0 },
  { x: 0.49, z: -2.62, rotY: 0 },
  { x: 0.94, z: -3.58, rotY: 0 },
  { x: 0.49, z: -3.58, rotY: 0 },
  { x: 0.94, z: -4.76, rotY: 0 },
  { x: 0.49, z: -4.76, rotY: 0 },
  { x: 0.94, z: -5.72, rotY: 0 },
  { x: 0.49, z: -5.72, rotY: 0 },
  { x: 0.94, z: -6.68, rotY: 0 },
  { x: 0.49, z: -6.68, rotY: 0 },
  // Rearmost 4-across elevated lounge row against rear bulkhead
  { x: -0.82, z: -7.65, rotY: 0 },
  { x: -0.28, z: -7.65, rotY: 0 },
  { x: 0.28, z: -7.65, rotY: 0 },
  { x: 0.82, z: -7.65, rotY: 0 },
];

/**
 * Build the complete photo-authentic BSAG eCitaro G cabin, City Star Eco seats,
 * open walk-through articulated turntable, Nadelfilz walls, ceiling LED coves,
 * swaying grab straps, dual TFT displays, VBN Entwerter, cockpit, and true
 * outward-sliding-plug glass doors.
 */
export function buildBsagInteriorAndDoors(
  busBodyTilt,
  { tftMat, wagenHaeltMat, entwerterLedMat, doorReleaseMat, stepLightMat }
) {
  const kit = getSharedBusKit();
  const interiorStatic = new THREE.Group();
  interiorStatic.name = 'BSAG_Interior_Static';
  busBodyTilt.add(interiorStatic);

  // Per-bus dynamic warm cabin ceiling LED material (brightens smoothly at dusk/night or when boarded)
  const cabinLedMat = new THREE.MeshStandardNodeMaterial({
    color: 0xfff8eb,
    emissive: 0xffe8c2,
    emissiveIntensity: 0.72,
    roughness: 0.28,
  });

  const addBox = (w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    interiorStatic.add(m);
    return m;
  };
  const addCyl = (rTop, rBot, len, segs, x, y, z, mat, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, segs), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    interiorStatic.add(m);
    return m;
  };

  // --- A. Continuous Low-Floor Deck (Wheel-Arch Notched!) + Open Circular Articulated Turntable (Drehkranz) ---
  // Full-width deck (2.34 m, |x|<=1.17) between wheel wells; narrowed aisle deck (1.66 m, |x|<=0.83) across
  // all 3 axle wheel bays so zero floor geometry ever slices into any of the 6 rotating tires or rims!
  const floorSpans = [
    [6.72, 8.66, 2.34],   // Driver cockpit & Door 1 foyer
    [5.38, 6.72, 1.66],   // Front axle aisle between FL/FR wheel housings
    [1.15, 5.38, 2.34],   // Front salon, Door 2 & wheelchair bay
    [-0.18, 1.15, 1.66],  // Middle axle aisle between ML/MR wheel housings
    [-0.36, -0.18, 2.14], // Front turntable threshold
    [-5.08, -1.84, 2.34], // Rear salon & Door 3 foyer
    [-6.42, -5.08, 1.66], // Rear axle aisle between RL/RR wheel housings
    [-8.60, -6.42, 2.34], // Rearmost 4-across lounge deck
  ];
  for (const [z0, z1, width] of floorSpans) {
    addBox(width, 0.05, z1 - z0, 0, 0.555, (z0 + z1) * 0.5, kit.floorMat);
  }
  // Bridge floor under turntable + circular ribbed Drehkranz disc at z = -1.145
  addBox(2.14, 0.04, 1.56, 0, 0.552, -1.145, kit.floorMat);
  const turntableDisc = new THREE.Mesh(new THREE.CylinderGeometry(1.04, 1.04, 0.025, 28), kit.turntableMat);
  turntableDisc.position.set(0, 0.578, -1.145);
  interiorStatic.add(turntableDisc);

  // Inner pleated accordion bellows side walls & arch ceiling framing the open walk-through tunnel!
  for (let k = 0; k < 7; k++) {
    const pz = -1.80 + k * 0.218;
    const pleatX = k % 2 === 0 ? 1.07 : 1.13;
    addBox(0.06, 1.94, 0.14, -pleatX, 1.54, pz, kit.bellowsInnerMat);
    addBox(0.06, 1.94, 0.14, pleatX, 1.54, pz, kit.bellowsInnerMat);
    addBox(2.22, 0.06, 0.14, 0, 2.48 + (k % 2 === 0 ? -0.02 : 0.02), pz, kit.bellowsInnerMat);
  }
  // Curved brushed-steel portal frames fore & aft of the articulation joint
  for (const fz of [-0.36, -1.90]) {
    addBox(0.09, 1.94, 0.09, -1.11, 1.54, fz, kit.darkTrimMat);
    addBox(0.09, 1.94, 0.09, 1.11, 1.54, fz, kit.darkTrimMat);
    addBox(2.30, 0.10, 0.09, 0, 2.46, fz, kit.darkTrimMat);
  }

  // Bright yellow anti-slip boarding threshold strips at all 3 curbside doors
  for (const dz of BSAG_DOOR_ZS) {
    addBox(0.16, 0.012, 1.24, -1.16, 0.585, dz, kit.safetyYellowMat);
    // Warm recessed doorway step-well LED strip
    const stepBar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.022, 1.16), stepLightMat);
    stepBar.position.set(-1.22, 0.58, dz);
    busBodyTilt.add(stepBar);
  }

  // --- B. Authentic BSAG Nadelfilz Side Walls (Notched Cleanly Over Wheel Arches!) + Sculpted Dark Wheel Wells ---
  // Splits each side wall against the 3 axle wheel bays so ZERO white Nadelfilz wall or heater cove
  // ever intrudes into the open wheel arches below y = 1.11 m.
  const addNotchedSideWall = (sx, segZ0, segZ1) => {
    // Continuous brushed aluminum window sill along full span (y = 1.31 m, strictly above wheel arches)
    addBox(0.09, 0.035, segZ1 - segZ0, sx * 1.19, 1.31, (segZ0 + segZ1) * 0.5, kit.aluminumSillMat);

    // Collect sorted cut boundaries intersecting [segZ0, segZ1]
    const cuts = [segZ0, segZ1];
    for (const [bz0, bz1] of BSAG_WHEEL_BAYS) {
      if (bz0 > segZ0 && bz0 < segZ1) cuts.push(bz0);
      if (bz1 > segZ0 && bz1 < segZ1) cuts.push(bz1);
    }
    cuts.sort((a, b) => a - b);

    for (let ci = 0; ci < cuts.length - 1; ci++) {
      const a = cuts[ci];
      const b = cuts[ci + 1];
      const len = b - a;
      if (len < 0.04) continue;
      const zc = (a + b) * 0.5;
      let inWheelBay = false;
      for (const [bz0, bz1] of BSAG_WHEEL_BAYS) {
        if (zc > bz0 && zc < bz1) {
          inWheelBay = true;
          break;
        }
      }
      if (inWheelBay) {
        // Above Radkasten only (y = 1.11..1.30 m), completely concealed behind exterior crimson waist sill
        addBox(0.05, 0.19, len, sx * 1.20, 1.205, zc, kit.needleFeltMat);
      } else {
        // Full cabin height Nadelfilz (y = 0.58..1.30 m) + lower floor heater cove
        addBox(0.05, 0.72, len, sx * 1.20, 0.94, zc, kit.needleFeltMat);
        if (len > 0.14) {
          addBox(0.08, 0.14, len - 0.04, sx * 1.16, 0.65, zc, kit.darkTrimMat);
        }
      }
    }
  };

  // Roadside (+X) continuous wall panels (front + rear coaches)
  addNotchedSideWall(1, -0.25, 8.60);
  addNotchedSideWall(1, -8.60, -1.88);

  // Curbside (-X) Nadelfilz wall segments cleanly interrupted at all 3 open doorways!
  const curbSpans = [
    [3.38, 7.10],   // Between Door 2 & Door 1
    [-0.36, 2.02],  // Between Artic & Door 2
    [-3.56, -1.92], // Between Door 3 & Artic
    [-8.58, -4.92], // Behind Door 3 to rear bulkhead
  ];
  for (const [z0, z1] of curbSpans) {
    addNotchedSideWall(-1, z0, z1);
  }
  // Rear interior Nadelfilz bulkhead below rear window
  addBox(2.38, 1.18, 0.08, 0, 1.18, -8.56, kit.needleFeltMat);

  // --- B2. Pitch-Dark Recessed Wheel-Well Cavities, Crimson Arch Spandrels & Interior Radkästen (All 6 Wheels!) ---
  // Curved inner arch drum (r = 0.562 m gives 6.6 cm radial clearance over r = 0.4956 m tire, even at full ECAS kneel!)
  const archDrumGeo = new THREE.CylinderGeometry(0.562, 0.562, 0.40, 16, 1, true, -0.22, Math.PI + 0.44);
  // Seamless BSAG Crimson upper-corner spandrel masks sealing the rectangular skirt cutout cleanly to the circular flare
  const rArc = 0.592;
  const uOuter = 0.636;
  const vTop = 0.548;
  const uTop = Math.sqrt(rArc * rArc - vTop * vTop);
  const angTop = Math.atan2(vTop, uTop);
  const spandrelFrontShape = new THREE.Shape();
  spandrelFrontShape.moveTo(rArc, 0);
  spandrelFrontShape.lineTo(uOuter, 0);
  spandrelFrontShape.lineTo(uOuter, vTop);
  spandrelFrontShape.lineTo(uTop, vTop);
  spandrelFrontShape.absarc(0, 0, rArc, angTop, 0, true);
  spandrelFrontShape.closePath();
  const spandrelRearShape = new THREE.Shape();
  spandrelRearShape.moveTo(-uOuter, 0);
  spandrelRearShape.lineTo(-rArc, 0);
  spandrelRearShape.absarc(0, 0, rArc, Math.PI, Math.PI - angTop, true);
  spandrelRearShape.lineTo(-uOuter, vTop);
  spandrelRearShape.closePath();
  const spandrelFrontGeo = new THREE.ShapeGeometry(spandrelFrontShape, 10);
  const spandrelRearGeo = new THREE.ShapeGeometry(spandrelRearShape, 10);

  for (let ai = 0; ai < BSAG_AXLE_ZS.length; ai++) {
    const az = BSAG_AXLE_ZS[ai];
    for (const sx of [-1, 1]) {
      // 1. Matte-black curved wheel-arch drum liner directly behind exterior rubber flare (|x| = 0.85..1.25)
      const drum = new THREE.Mesh(archDrumGeo, kit.bellowsInnerMat);
      drum.position.set(sx * 1.05, 0.495, az);
      drum.rotation.z = Math.PI * 0.5;
      interiorStatic.add(drum);

      // 2. Deep matte-black inner wheel-well back wall (|x| = 0.855, 12.5 cm inboard of tire inner sidewall!)
      addBox(0.035, 0.78, 1.24, sx * 0.855, 0.69, az, kit.bellowsInnerMat);

      // 3. Lower front & rear matte-black splash-guard bulkheads sealing below the semicircle to the crimson skirt
      addBox(0.39, 0.34, 0.03, sx * 1.05, 0.46, az + 0.615, kit.bellowsInnerMat);
      addBox(0.39, 0.34, 0.03, sx * 1.05, 0.46, az - 0.615, kit.bellowsInnerMat);

      // 4. Exterior BSAG Crimson spandrels (|x| = 1.266, 4 mm behind outer skirt & flare — zero z-fighting!)
      const spRotY = sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      const spF = new THREE.Mesh(spandrelFrontGeo, kit.bsagRedKickMat);
      spF.position.set(sx * 1.266, 0.495, az);
      spF.rotation.y = spRotY;
      const spR = new THREE.Mesh(spandrelRearGeo, kit.bsagRedKickMat);
      spR.position.set(sx * 1.266, 0.495, az);
      spR.rotation.y = spRotY;
      interiorStatic.add(spF, spR);

      // 5. Interior anthracite Radkasten (wheel-housing pedestal supporting elevated over-axle window seats)
      addBox(0.38, 0.04, 1.32, sx * 1.03, 1.085, az, kit.darkTrimMat);
      addBox(0.03, 0.53, 1.32, sx * 0.845, 0.82, az, kit.darkTrimMat);
      addBox(0.38, 0.53, 0.03, sx * 1.03, 0.82, az + 0.65, kit.darkTrimMat);
      addBox(0.38, 0.53, 0.03, sx * 1.03, 0.82, az - 0.65, kit.darkTrimMat);
    }
  }

  // Wheelchair & Stroller Bay (Mehrzweckbereich) opposite Door 2 (+X, z in 1.65..3.45)
  addBox(0.08, 0.44, 1.55, 1.14, 1.16, 2.55, kit.wheelchairBlueMat); // Padded leaning bolster
  addBox(0.06, 0.04, 1.55, 1.12, 1.40, 2.55, kit.yellowPoleMat);      // Horizontal bay rail
  addBox(0.74, 0.008, 0.92, 0.66, 0.585, 2.55, kit.wheelchairBlueMat); // Floor bay mark

  // --- C. Sculpted Pearl-White Curved eCitaro Ceiling Coves + Twin Recessed Warm LED Strips ---
  const ceilSections = [
    { zc: 4.16, len: 8.88 },
    { zc: -5.22, len: 6.68 },
  ];
  for (const sec of ceilSections) {
    // Central satin pearl-white ceiling panel
    addBox(1.48, 0.045, sec.len, 0, 2.51, sec.zc, kit.ceilingWhiteMat);
    // Left & right angled perimeter ceiling coves (classic Mercedes eCitaro interior silhouette)
    addBox(0.46, 0.045, sec.len, -0.94, 2.43, sec.zc, kit.ceilingWhiteMat, 0, 0, 0.34);
    addBox(0.46, 0.045, sec.len, 0.94, 2.43, sec.zc, kit.ceilingWhiteMat, 0, 0, -0.34);
    // Twin continuous recessed warm-white cabin LED strips along cove edges
    for (const sx of [-0.71, 0.71]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.024, sec.len - 0.16), cabinLedMat);
      strip.position.set(sx, 2.485, sec.zc);
      busBodyTilt.add(strip);
      // Dark aluminum AC diffuser slot strip parallel to LED
      addBox(0.04, 0.015, sec.len - 0.30, sx * 0.84, 2.488, sec.zc, kit.darkTrimMat);
    }
  }

  // --- D. Signal-Yellow (RAL 1023) Overhead & Vertical Grab-Rail Network + Contoured STOP Buttons ---
  // Continuous twin longitudinal overhead grab rails down Front & Rear coaches
  for (const sx of [-0.45, 0.45]) {
    addCyl(0.018, 0.018, 8.10, 8, sx, 2.24, 3.85, kit.yellowPoleMat, Math.PI * 0.5, 0, 0);
    addCyl(0.018, 0.018, 5.95, 8, sx, 2.24, -4.92, kit.yellowPoleMat, Math.PI * 0.5, 0, 0);
  }
  // Curved vertical stanchions + ceiling mount hangers
  const poleZs = [6.88, 5.10, 3.44, 1.88, 0.28, -2.06, -3.52, -4.98, -6.52];
  for (const pz of poleZs) {
    for (const sx of [-0.45, 0.45]) {
      // Keep the Mehrzweckbereich (+X at Door 2) open for wheelchairs/strollers
      if (sx > 0 && Math.abs(pz - 3.44) < 0.2) continue;
      addCyl(0.018, 0.018, 1.92, 8, sx, 1.54, pz, kit.yellowPoleMat);
      // Ceiling hanger bracket
      addCyl(0.014, 0.014, 0.26, 6, sx, 2.37, pz, kit.darkTrimMat);
    }
  }
  // Horizontal yellow guard rails flanking the articulated turntable walls
  for (const sx of [-0.94, 0.94]) {
    addCyl(0.018, 0.018, 1.56, 8, sx, 1.24, -1.145, kit.yellowPoleMat, Math.PI * 0.5, 0, 0);
  }
  // Contoured Red BSAG STOP / Haltewunsch push-buttons on stanchions
  for (const pz of [5.10, 3.44, 1.88, 0.28, -2.06, -4.98]) {
    for (const sx of [-0.45, 0.45]) {
      if (sx > 0 && Math.abs(pz - 3.44) < 0.2) continue;
      addBox(0.052, 0.115, 0.056, sx, 1.28, pz, kit.stopBtnMat);
    }
  }
  // Blue wheelchair / stroller STOP button in Mehrzweckbereich
  addBox(0.055, 0.11, 0.055, 1.11, 1.06, 2.55, kit.wheelchairBlueMat);

  // --- E. Dual-Screen Widescreen BSAG TFT Monitors (Front & Rear) + WAGEN HÄLT Indicator ---
  for (const mz of [6.62, -2.08]) {
    // Sleek dark brushed aluminum dual-monitor housing + ceiling suspension struts (clear of Door 1 pole at 6.88!)
    addBox(1.16, 0.32, 0.065, 0, 2.27, mz, kit.darkTrimMat);
    addCyl(0.016, 0.016, 0.22, 6, -0.36, 2.44, mz, kit.darkTrimMat);
    addCyl(0.016, 0.016, 0.22, 6, 0.36, 2.44, mz, kit.darkTrimMat);

    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.10, 0.275), tftMat);
    screen.rotation.y = Math.PI; // Faces -Z toward seated passengers
    screen.position.set(0, 2.27, mz - 0.036);
    busBodyTilt.add(screen);

    // Crimson illuminated WAGEN HÄLT bar right beneath dual TFT
    addBox(0.46, 0.082, 0.048, 0, 2.05, mz, kit.darkTrimMat);
    const whFace = new THREE.Mesh(new THREE.PlaneGeometry(0.43, 0.068), wagenHaeltMat);
    whFace.rotation.y = Math.PI;
    whFace.position.set(0, 2.05, mz - 0.027);
    busBodyTilt.add(whFace);
  }

  // --- F. Detailed VBN / BSAG Blue-Yellow Ticket Validators (Entwerter + BOB NFC) ---
  for (const ez of [6.88, 1.88]) {
    addBox(0.15, 0.28, 0.14, -0.45, 1.38, ez - 0.07, kit.entwerterBodyMat);
    addBox(0.145, 0.26, 0.012, -0.45, 1.38, ez - 0.142, kit.entwerterFaceMat);
    addBox(0.12, 0.055, 0.035, -0.45, 1.48, ez - 0.148, kit.safetyYellowMat);
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.022, 0.016), entwerterLedMat);
    led.position.set(-0.45, 1.52, ez - 0.148);
    busBodyTilt.add(led);
  }

  // --- G. Mercedes-Benz eCitaro Driver Cockpit, Digital Binnacle, Zahltisch & Safety Glass Cab ---
  // Sculpted wraparound driver console + angled digital instrument cluster
  addBox(1.06, 0.56, 0.62, 0.62, 0.88, 8.18, kit.darkTrimMat);
  const dashScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.165), kit.dashScreenMat);
  dashScreen.position.set(0.64, 1.24, 8.06);
  dashScreen.rotation.set(-0.42, Math.PI, 0);
  busBodyTilt.add(dashScreen);
  // BSAG Zahltisch (curbside driver fare desk + ticket printer beside aisle)
  addBox(0.32, 0.14, 0.44, 0.16, 1.20, 7.72, kit.darkTrimMat);
  addBox(0.18, 0.16, 0.14, 0.16, 1.32, 7.82, kit.aluminumSillMat);
  // Driver ergonomic Grammer pneumatic captain's chair
  addBox(0.48, 0.12, 0.48, 0.64, 0.96, 7.40, kit.seatShellMat);
  addBox(0.46, 0.68, 0.11, 0.64, 1.34, 7.16, kit.seatShellMat, -0.10, 0, 0);
  addBox(0.40, 0.54, 0.05, 0.64, 1.34, 7.21, kit.moquetteMat, -0.10, 0, 0);
  // Pneumatic seat base pedestal
  addCyl(0.09, 0.11, 0.34, 10, 0.64, 0.75, 7.40, kit.darkTrimMat);
  // Steering column shaft connecting console to interactive steering wheel hub
  addCyl(0.040, 0.048, 0.46, 10, 0.64, 1.155, 7.94, kit.darkTrimMat, -0.55, 0, 0);
  // Curved-look safety glass driver cabin partition (post + lower modesty panel + clear acrylic glazing)
  addBox(0.04, 0.64, 1.08, 0.12, 0.90, 7.36, kit.darkTrimMat);
  addBox(0.88, 0.64, 0.04, 0.56, 0.90, 6.84, kit.darkTrimMat);
  addCyl(0.02, 0.02, 1.88, 8, 0.12, 1.54, 6.84, kit.aluminumSillMat);
  addCyl(0.02, 0.02, 1.88, 8, 0.12, 1.54, 7.90, kit.aluminumSillMat);
  const cabGlassSide = new THREE.Mesh(new THREE.BoxGeometry(0.022, 1.18, 1.04), kit.partitionGlassMat);
  cabGlassSide.position.set(0.12, 1.80, 7.36);
  busBodyTilt.add(cabGlassSide);
  const cabGlassRear = new THREE.Mesh(new THREE.BoxGeometry(0.88, 1.18, 0.022), kit.partitionGlassMat);
  cabGlassRear.position.set(0.56, 1.80, 6.84);
  busBodyTilt.add(cabGlassRear);

  // Interactive steering column + rotating 3-spoke Mercedes eCitaro steering wheel
  const steeringPivot = new THREE.Group();
  steeringPivot.position.set(0.64, 1.35, 7.82);
  steeringPivot.rotation.set(0.56, 0, 0);
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.020, 8, 22), kit.darkTrimMat);
  const wheelHub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 12), kit.darkTrimMat);
  wheelHub.rotation.x = Math.PI * 0.5;
  const spokeH = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.032, 0.022), kit.aluminumSillMat);
  const spokeV = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.20, 0.022), kit.aluminumSillMat);
  spokeV.position.y = -0.10;
  steeringPivot.add(wheelRim, wheelHub, spokeH, spokeV);
  busBodyTilt.add(steeringPivot);

  // Batch all static interior primitives down to ~10 draw calls!
  ensureMeshUvs(interiorStatic);
  batchStaticMeshes(interiorStatic, { label: 'BSAG_InteriorStatic' });

  // --- H. 38 Sculpted Mercedes-Benz "City Star Eco" Seats via 4 InstancedMeshes (0 extra shadow casters!) ---
  const seatCount = CITY_STAR_ECO_SEATS.length;
  const shellGeo = new THREE.BoxGeometry(0.43, 0.58, 0.055);
  const seatBaseShellGeo = new THREE.BoxGeometry(0.43, 0.065, 0.43);
  const cushionGeo = new THREE.BoxGeometry(0.39, 0.055, 0.39);
  const backPadGeo = new THREE.BoxGeometry(0.39, 0.49, 0.048);
  const handleGeo = new THREE.BoxGeometry(0.16, 0.036, 0.045);
  const legGeo = new THREE.BoxGeometry(0.045, 0.38, 0.045);

  const instBackShell = new THREE.InstancedMesh(shellGeo, kit.seatShellMat, seatCount);
  const instBaseShell = new THREE.InstancedMesh(seatBaseShellGeo, kit.seatShellMat, seatCount);
  const instCushion = new THREE.InstancedMesh(cushionGeo, kit.moquetteMat, seatCount);
  const instBackPad = new THREE.InstancedMesh(backPadGeo, kit.moquetteMat, seatCount);
  const instHandle = new THREE.InstancedMesh(handleGeo, kit.yellowPoleMat, seatCount);
  const instLeg = new THREE.InstancedMesh(legGeo, kit.seatFrameMat, seatCount);

  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.15);
  const qYaw = new THREE.Quaternion();
  const p3 = new THREE.Vector3();
  const s3 = new THREE.Vector3(1, 1, 1);
  const s3LegShort = new THREE.Vector3(1, 0.18, 1);

  for (let i = 0; i < seatCount; i++) {
    const st = CITY_STAR_ECO_SEATS[i];
    // Window seats mounted directly above the 3 axle Radkästen sit cleanly on top of the wheel housing
    // (+0.16 m authentic low-floor eCitaro pedestal step) so zero seat shells or legs clip into tires!
    let overWheelHousing = false;
    if (Math.abs(st.x) > 0.75) {
      for (let ai = 0; ai < BSAG_AXLE_ZS.length; ai++) {
        if (Math.abs(st.z - BSAG_AXLE_ZS[ai]) < 0.70) {
          overWheelHousing = true;
          break;
        }
      }
    }
    const yLift = overWheelHousing ? 0.16 : 0;
    qYaw.setFromAxisAngle(new THREE.Vector3(0, 1, 0), st.rotY);

    // Molded seat pan shell
    p3.set(st.x, 0.96 + yLift, st.z);
    m4.compose(p3, qYaw, s3);
    instBaseShell.setMatrixAt(i, m4);

    // Sculpted moquette seat cushion pad
    p3.set(st.x, 1.01 + yLift, st.z + 0.01);
    m4.compose(p3, qYaw, s3);
    instCushion.setMatrixAt(i, m4);

    // Ergonomic reclined dark-anthracite rear shell
    q4.copy(qYaw).multiply(qTilt);
    p3.set(st.x, 1.29 + yLift, st.z - 0.195);
    m4.compose(p3, q4, s3);
    instBackShell.setMatrixAt(i, m4);

    // BSAG red/grey woven moquette backrest pad
    p3.set(st.x, 1.30 + yLift, st.z - 0.155);
    m4.compose(p3, q4, s3);
    instBackPad.setMatrixAt(i, m4);

    // Signal-yellow top aisle grab handle on every City Star Eco seatback
    const aisleSign = st.x < 0 ? 1 : -1;
    p3.set(st.x + aisleSign * 0.11, 1.59 + yLift, st.z - 0.24);
    m4.compose(p3, qYaw, s3);
    instHandle.setMatrixAt(i, m4);

    // Cantilevered support leg (shortened onto Radkasten top deck when over a wheel housing)
    if (overWheelHousing) {
      p3.set(st.x, 1.095, st.z - 0.06);
      m4.compose(p3, qYaw, s3LegShort);
    } else {
      p3.set(st.x, 0.76, st.z - 0.06);
      m4.compose(p3, qYaw, s3);
    }
    instLeg.setMatrixAt(i, m4);
  }

  for (const inst of [instBackShell, instBaseShell, instCushion, instBackPad, instHandle, instLeg]) {
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = false;
    inst.receiveShadow = true;
    busBodyTilt.add(inst);
  }

  // --- I. 14 Physically Swaying Hanging Grab Straps (Halteschlaufen) on Overhead Yellow Rails ---
  const strapAnchors = [];
  for (const sz of [6.15, 5.45, 4.15, 3.05, 2.25, 1.15, -2.85, -4.15, -5.45]) {
    strapAnchors.push({ x: -0.45, y: 2.22, z: sz, phase: sz * 0.7 });
    if (sz < 2.0 || sz > 3.6) {
      strapAnchors.push({ x: 0.45, y: 2.22, z: sz, phase: sz * 0.7 + 1.3 });
    }
  }
  const strapGeo = new THREE.BoxGeometry(0.032, 0.24, 0.018);
  strapGeo.translate(0, -0.12, 0); // Pivot at top rail ring!
  const instStraps = new THREE.InstancedMesh(strapGeo, kit.strapMat, strapAnchors.length);
  instStraps.castShadow = false;
  busBodyTilt.add(instStraps);

  // --- J. True 3D Animated Outward-Sliding-Plug Glass Double Doors (Außenschwenkschiebetüren) ---
  // ZERO fake painted cardboard posters: real framed glass leaves slide open revealing the real 3D cabin!
  function buildDoorLeaf(isFrontLeaf) {
    const leaf = new THREE.Group();
    const frameW = 0.044;
    const h = 1.94;
    const w = 0.61;
    // Matte black perimeter mullions (top, bottom, left, right)
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(frameW, 0.08, w), kit.darkTrimMat);
    topBar.position.y = h * 0.5 - 0.04;
    const botKick = new THREE.Mesh(new THREE.BoxGeometry(frameW + 0.004, 0.22, w), kit.bsagRedKickMat);
    botKick.position.y = -h * 0.5 + 0.11;
    const outerStile = new THREE.Mesh(new THREE.BoxGeometry(frameW, h, 0.055), kit.darkTrimMat);
    outerStile.position.z = (isFrontLeaf ? 1 : -1) * (w * 0.5 - 0.028);
    const innerStile = new THREE.Mesh(new THREE.BoxGeometry(frameW, h, 0.045), kit.darkTrimMat);
    innerStile.position.z = (isFrontLeaf ? -1 : 1) * (w * 0.5 - 0.022);
    // Clear tinted panoramic glass pane
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.018, h - 0.30, w - 0.10), kit.doorGlassMat);
    pane.position.y = 0.07;
    // Interior signal-yellow horizontal grab handle across glass pane
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.030, w - 0.16), kit.yellowPoleMat);
    rail.position.set(0.032, -0.14, 0);
    leaf.add(topBar, botKick, outerStile, innerStile, pane, rail);
    ensureMeshUvs(leaf);
    batchStaticMeshes(leaf, { label: 'BSAG_DoorLeaf' });
    return leaf;
  }

  const doorVisuals = BSAG_DOOR_ZS.map((dz, di) => {
    const dGrp = new THREE.Group();
    dGrp.position.set(BSAG_CURB_X, 1.45, dz);

    const leafFront = buildDoorLeaf(true);
    leafFront.position.set(-0.015, 0, 0.31);
    const leafRear = buildDoorLeaf(false);
    leafRear.position.set(-0.015, 0, -0.31);
    dGrp.add(leafFront, leafRear);

    // Exterior illuminated green Türfreigabe door-open button beside each doorway
    const releaseRing = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.022, 14), doorReleaseMat);
    releaseRing.rotation.z = Math.PI * 0.5;
    releaseRing.position.set(-0.024, -0.26, -0.74);
    dGrp.add(releaseRing);

    busBodyTilt.add(dGrp);
    return { index: di, z: dz, group: dGrp, leafFront, leafRear, releaseRing };
  });

  // Warm cozy evening cabin interior lights (castShadow = false, visible ONLY when actively lit so daytime fragment cost = 0!)
  const cabinLightFront = new THREE.PointLight(0xffe9c8, 0, 14.0, 1.25);
  cabinLightFront.position.set(0, 2.32, 4.4);
  cabinLightFront.visible = false;
  const cabinLightRear = new THREE.PointLight(0xffe9c8, 0, 13.0, 1.25);
  cabinLightRear.position.set(0, 2.32, -4.4);
  cabinLightRear.visible = false;
  busBodyTilt.add(cabinLightFront, cabinLightRear);

  // --- K. Dynamic Interior Updates (Swaying Straps, Steering Wheel, Cabin LEDs & Dusk Interior Lights) ---
  let strapSwing = 0;
  let strapSwingVel = 0;
  const _strapM = new THREE.Matrix4();
  const _strapQ = new THREE.Quaternion();
  const _strapE = new THREE.Euler();
  const _strapP = new THREE.Vector3();
  const _strapS = new THREE.Vector3(1, 1, 1);

  function updateInteriorDynamics(
    dt,
    {
      accelMs2 = 0,
      yawRate = 0,
      steerAngle = null,
      cabinIntensity = 0.45,
      duskFactor = 0,
      isOnboard = false,
      nowSec = 0,
    } = {}
  ) {
    // Damped pendulum physics for overhead hanging grab straps (Halteschlaufen)
    const targetAngle = THREE.MathUtils.clamp(-accelMs2 * 0.065, -0.38, 0.38);
    const springAcc = (targetAngle - strapSwing) * 28.0 - strapSwingVel * 5.2;
    strapSwingVel += springAcc * dt;
    strapSwing += strapSwingVel * dt;
    const rollAngle = THREE.MathUtils.clamp(yawRate * 0.22, -0.22, 0.22);

    for (let i = 0; i < strapAnchors.length; i++) {
      const a = strapAnchors[i];
      const micro = Math.sin(nowSec * 2.4 + a.phase) * 0.018;
      _strapE.set(strapSwing + micro, 0, rollAngle + micro * 0.5);
      _strapQ.setFromEuler(_strapE);
      _strapP.set(a.x, a.y, a.z);
      _strapM.compose(_strapP, _strapQ, _strapS);
      instStraps.setMatrixAt(i, _strapM);
    }
    instStraps.instanceMatrix.needsUpdate = true;

    // Rotate 3-spoke Mercedes eCitaro steering wheel smoothly with road curvature & curb pull-in
    steeringPivot.rotation.z =
      typeof steerAngle === 'number'
        ? THREE.MathUtils.clamp(steerAngle, -1.25, 1.25)
        : THREE.MathUtils.clamp(-yawRate * 2.1, -1.25, 1.25);

    // Smooth warm cabin LED cove brightness + cozy night interior lighting (visible ONLY when onboard or dusk!)
    cabinLedMat.emissiveIntensity = THREE.MathUtils.clamp(0.48 + cabinIntensity * 1.35, 0.45, 1.95);
    const lightPower = isOnboard ? 0.55 + duskFactor * 4.8 : (duskFactor > 0.2 ? duskFactor * 1.8 : 0);
    const lit = lightPower > 0.05;
    cabinLightFront.visible = lit;
    cabinLightRear.visible = lit;
    if (lit) {
      cabinLightFront.intensity = lightPower;
      cabinLightRear.intensity = lightPower * 0.92;
    }
  }

  return {
    doorVisuals,
    cabinLedMat,
    steeringPivot,
    updateInteriorDynamics,
  };
}

// ---------------------------------------------------------------------------
// 4. Real Rigged BSAG Bus Driver + Seated Fellow Bremen Passengers (Zero Lego Boxes!)
// ---------------------------------------------------------------------------

// Reusable zero-allocation scratch math objects for bus-aligned rigged occupant posing & 2-bone arm IK
const _occBusQ = new THREE.Quaternion();
const _occFwd = new THREE.Vector3();
const _occRight = new THREE.Vector3();
const _occLeft = new THREE.Vector3();
const _occUp = new THREE.Vector3();
const _ikShoulder = new THREE.Vector3();
const _ikElbow = new THREE.Vector3();
const _ikWrist = new THREE.Vector3();
const _ikTarget = new THREE.Vector3();
const _ikHT = new THREE.Vector3();
const _ikU = new THREE.Vector3();
const _ikV = new THREE.Vector3();
const _ikElbowNew = new THREE.Vector3();
const _ikDirOld = new THREE.Vector3();
const _ikDirNew = new THREE.Vector3();
const _ikDeltaQ = new THREE.Quaternion();
const _ikParentQ = new THREE.Quaternion();
const _ikBoneWorldQ = new THREE.Quaternion();
const _ikTargetWorldQ = new THREE.Quaternion();
const _ikRimTargetL = new THREE.Vector3();
const _ikRimTargetR = new THREE.Vector3();
const _ikSwitchTargetR = new THREE.Vector3();
const _ikPoleL = new THREE.Vector3();
const _ikPoleR = new THREE.Vector3();
const _fingerEuler = new THREE.Euler();
const _fingerQ = new THREE.Quaternion();

const DRIVER_LEFT_FINGERS = ['index_01_l', 'middle_01_l', 'ring_01_l', 'pinky_01_l', 'index_02_l', 'middle_02_l', 'ring_02_l', 'pinky_02_l'];
const DRIVER_RIGHT_FINGERS = ['index_01_r', 'middle_01_r', 'ring_01_r', 'pinky_01_r', 'index_02_r', 'middle_02_r', 'ring_02_r', 'pinky_02_r'];

/** Apply a world-axis bone rotation and sync its world matrix immediately so children inherit exact axes. */
function addWorldBoneRotSync(bone, worldAxis, angle) {
  if (!bone || !bone.parent || Math.abs(angle) < 1e-4) return;
  addWorldBoneRot(bone, worldAxis, angle);
  bone.updateMatrixWorld(true);
}

/** Apply a world-space quaternion delta cleanly in parent-local bone space (zero allocations). */
function applyOccWorldQuatDelta(bone, deltaWorldQ) {
  if (!bone || !bone.parent) return;
  bone.parent.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_ikParentQ);
  bone.getWorldQuaternion(_ikBoneWorldQ);
  _ikTargetWorldQ.copy(deltaWorldQ).multiply(_ikBoneWorldQ);
  bone.quaternion.copy(_ikParentQ).invert().multiply(_ikTargetWorldQ);
  bone.updateMatrixWorld(true);
}

/** Analytical zero-GC 2-bone arm IK locking the BSAG driver's hands onto the rotating 3-spoke steering wheel. */
function solveOccupantTwoBoneArmIK(upperArmBone, lowerArmBone, handBone, targetWorldPos, elbowPoleWorld, blendW = 1.0) {
  if (!upperArmBone || !lowerArmBone || !handBone || blendW < 0.01) return;
  upperArmBone.getWorldPosition(_ikShoulder);
  lowerArmBone.getWorldPosition(_ikElbow);
  handBone.getWorldPosition(_ikWrist);

  const L1 = Math.max(0.18, _ikShoulder.distanceTo(_ikElbow));
  const L2 = Math.max(0.18, _ikElbow.distanceTo(_ikWrist));

  _ikTarget.lerpVectors(_ikWrist, targetWorldPos, THREE.MathUtils.clamp(blendW, 0, 1));
  _ikHT.subVectors(_ikTarget, _ikShoulder);
  let d = _ikHT.length();
  if (d < 1e-4) return;

  const minReach = Math.abs(L1 - L2) + 0.05;
  const maxReach = (L1 + L2) * 0.985;
  if (d > maxReach) {
    _ikHT.multiplyScalar(maxReach / d);
    d = maxReach;
  } else if (d < minReach) {
    _ikHT.multiplyScalar(minReach / d);
    d = minReach;
  }
  _ikTarget.copy(_ikShoulder).add(_ikHT);
  _ikU.copy(_ikHT).multiplyScalar(1 / d);

  _ikV.copy(elbowPoleWorld).addScaledVector(_ikU, -elbowPoleWorld.dot(_ikU));
  if (_ikV.lengthSq() < 1e-5) {
    _ikV.copy(_occUp).addScaledVector(_ikU, -_occUp.dot(_ikU));
  }
  _ikV.normalize();

  const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  const y = Math.sqrt(Math.max(0, L1 * L1 - x * x));
  _ikElbowNew.copy(_ikShoulder).addScaledVector(_ikU, x).addScaledVector(_ikV, y);

  _ikDirOld.subVectors(_ikElbow, _ikShoulder).normalize();
  _ikDirNew.subVectors(_ikElbowNew, _ikShoulder).normalize();
  if (_ikDirOld.dot(_ikDirNew) < 0.99998) {
    _ikDeltaQ.setFromUnitVectors(_ikDirOld, _ikDirNew);
    applyOccWorldQuatDelta(upperArmBone, _ikDeltaQ);
  }

  lowerArmBone.getWorldPosition(_ikElbow);
  handBone.getWorldPosition(_ikWrist);
  _ikDirOld.subVectors(_ikWrist, _ikElbow).normalize();
  _ikDirNew.subVectors(_ikTarget, _ikElbow).normalize();
  if (_ikDirOld.dot(_ikDirNew) < 0.99998) {
    _ikDeltaQ.setFromUnitVectors(_ikDirOld, _ikDirNew);
    applyOccWorldQuatDelta(lowerArmBone, _ikDeltaQ);
  }
}

function curlDriverFingers(bones, fingerList, curlRad) {
  if (Math.abs(curlRad) < 1e-4) return;
  _fingerEuler.set(curlRad, 0, 0);
  _fingerQ.setFromEuler(_fingerEuler);
  for (let i = 0; i < fingerList.length; i++) {
    const b = bones[fingerList[i]];
    if (b) b.quaternion.multiply(_fingerQ);
  }
}

function poseRiggedOccupant(occ, busBodyTilt, dt, nowSec, ctx) {
  const { bones, isDriver, phase, anim, model, basePos } = occ;
  if (!bones) return;

  // Ensure bus & occupant bone transforms are strictly synced to current animation frame before world-axis posing
  busBodyTilt.updateMatrixWorld(true);
  busBodyTilt.getWorldQuaternion(_occBusQ);
  // Bus local: +Z forward, -X curbside right, +X roadside left, +Y up
  _occFwd.set(0, 0, 1).applyQuaternion(_occBusQ).normalize();
  _occRight.set(-1, 0, 0).applyQuaternion(_occBusQ).normalize();
  _occLeft.copy(_occRight).negate();
  _occUp.set(0, 1, 0).applyQuaternion(_occBusQ).normalize();

  const speed = ctx.speed || 0;
  const yawRate = ctx.yawRate || 0;
  const brakeLevel = ctx.brakeLevel || 0;
  const accel = ctx.accel || 0;
  const speedNorm = THREE.MathUtils.clamp(speed / 8.5, 0, 1);

  // Subtle Grammer pneumatic air-suspension seat micro-bob & road-surface compliance (zero when stationary)
  anim.roadBobPhase += (speed * 1.45 + 0.35) * dt;
  const roadBob =
    (Math.sin(anim.roadBobPhase) * 0.65 + Math.sin(anim.roadBobPhase * 2.37 + phase) * 0.35) *
    0.0065 *
    speedNorm;
  model.position.set(basePos[0], basePos[1] + roadBob, basePos[2]);
  model.updateMatrixWorld(true);

  // Multi-harmonic organic breathing (slow calm inhale/exhale)
  const breath = Math.sin(nowSec * 1.42 + phase) * 0.8 + Math.sin(nowSec * 2.84 + phase + 0.4) * 0.2;
  const smoothRate = 1 - Math.exp(-Math.min(dt, 0.1) * 5.2);

  // Inertial braking torso pitch & cornering lateral counter-lean
  const targetBrakeLean = THREE.MathUtils.clamp(brakeLevel * 0.055 - accel * 0.008, -0.03, 0.075);
  const targetCornerSway = THREE.MathUtils.clamp(speed * yawRate * 0.018, -0.065, 0.065);
  anim.torsoLean += (targetBrakeLean - anim.torsoLean) * smoothRate;
  anim.torsoSway += (targetCornerSway - anim.torsoSway) * smoothRate;

  // Seated hip & knee flexion (buttocks flush on cushion, shoes planted cleanly on bus floor/pedals)
  addWorldBoneRotSync(bones.pelvis, _occLeft, -0.05);
  if (Math.abs(anim.torsoSway) > 1e-4) {
    addWorldBoneRotSync(bones.pelvis, _occFwd, anim.torsoSway * 0.35);
  }
  if (bones.thigh_l) addWorldBoneRotSync(bones.thigh_l, _occRight, isDriver ? 1.38 : 1.42);
  if (bones.calf_l) addWorldBoneRotSync(bones.calf_l, _occLeft, isDriver ? 1.36 : 1.44);
  if (bones.foot_l) addWorldBoneRotSync(bones.foot_l, _occRight, isDriver ? 0.14 : 0.08);
  // Right foot subtly modulates accelerator/brake pedal when driving!
  const pedalFlex = isDriver ? 0.08 - speedNorm * 0.12 + brakeLevel * 0.10 : 0.08;
  if (bones.thigh_r) addWorldBoneRotSync(bones.thigh_r, _occRight, isDriver ? 1.36 : 1.42);
  if (bones.calf_r) addWorldBoneRotSync(bones.calf_r, _occLeft, isDriver ? 1.32 : 1.44);
  if (bones.foot_r) addWorldBoneRotSync(bones.foot_r, _occRight, pedalFlex);

  if (isDriver) {
    const steerAngle = typeof ctx.steerAngle === 'number' ? ctx.steerAngle : THREE.MathUtils.clamp(-yawRate * 2.1, -1.15, 1.15);
    const stopTimer = ctx.stopTimer || 0;
    const dwellElapsed = ctx.dwellElapsed || 0;
    const doorOpenAmt = ctx.doorOpenAmt || 0;
    const blinkerMode = ctx.blinkerMode || 'none';
    const yieldState = ctx.yieldState || 'cruise';

    // --- A. Authentic Bremen BSAG Bus Driver Gaze Choreography (Doors, Mirrors & Traffic Scan) ---
    let targetHeadYaw = 0;
    let targetHeadPitch = 0.02;
    let targetRightGrip = 1.0;

    if (stopTimer > 1.75 && doorOpenAmt > 0.15) {
      // Docked at Haltestelle with doors open: welcome Door 1 boarders -> glance up at interior mirror -> check right mirror
      targetRightGrip = 0.22; // Relax right hand toward door controls / Zahltisch while parked
      const dwellBeat = dwellElapsed % 6.4;
      if (dwellElapsed < 2.1 || dwellBeat < 2.2) {
        // Warm glance right toward Door 1 & Zahltisch (greeting passengers / checking VBN tickets)
        targetHeadYaw = -0.50;
        targetHeadPitch = 0.07;
      } else if (dwellBeat < 4.2) {
        // Quick check up-right at interior panoramic mirror (Doors 2 & 3 boarding flow)
        targetHeadYaw = -0.22;
        targetHeadPitch = -0.13;
      } else {
        // Check right wing mirror for late runners on the Rennplatz platform
        targetHeadYaw = -0.44;
        targetHeadPitch = 0.02;
      }
    } else if ((stopTimer > 0 && stopTimer <= 1.75) || blinkerMode === 'left') {
      // StVO § 20 departure: doors closing / left blinker flashing -> attentive LEFT wing-mirror shoulder check!
      const pullOutCheck = speed < 3.2 ? 1.0 : THREE.MathUtils.clamp(1.0 - (speed - 3.2) / 3.0, 0, 1);
      targetHeadYaw = 0.46 * pullOutCheck + THREE.MathUtils.clamp(yawRate * 0.42, -0.28, 0.28) * (1 - pullOutCheck);
      targetHeadPitch = 0.02;
      targetRightGrip = 1.0; // Both hands firmly back on steering wheel before moving off!
    } else if (blinkerMode === 'right' || yieldState === 'bus_stop') {
      // Approaching Haltestelle: alternating right wing-mirror curb alignment & platform gaze
      const mirrorPulse = Math.sin(nowSec * 1.15 + phase) > -0.25 ? 1.0 : 0.35;
      targetHeadYaw = -0.38 * mirrorPulse;
      targetHeadPitch = 0.04;
      targetRightGrip = 1.0;
    } else if (yieldState === 'yielding_pedestrian' || yieldState === 'traffic_light') {
      // Attentive crosswalk scan while yielding
      targetHeadYaw = Math.sin(nowSec * 0.95 + phase) * 0.16;
      targetHeadPitch = 0.05;
      targetRightGrip = 1.0;
    } else {
      // Cruising along Ludwig-Roselius-Allee: look smoothly into turns + calm organic mirror & Radweg glances
      const curveLook = THREE.MathUtils.clamp(yawRate * 0.52 - steerAngle * 0.10, -0.34, 0.34);
      const scanWave = Math.sin(nowSec * 0.31 + phase) + 0.5 * Math.sin(nowSec * 0.73 + phase * 1.7);
      let mirrorGlance = 0;
      let dashDip = 0;
      if (scanWave > 1.12) {
        mirrorGlance = 0.28; // Quick roadside left mirror check
      } else if (scanWave < -1.12) {
        mirrorGlance = -0.26; // Quick curbside red-brick Radweg cyclist check
      } else if (Math.abs(Math.sin(nowSec * 0.21 + 1.2)) > 0.96) {
        dashDip = 0.09; // Brief digital speedometer/SOC glance
      }
      targetHeadYaw = THREE.MathUtils.clamp(curveLook + mirrorGlance, -0.45, 0.45);
      targetHeadPitch = 0.015 + dashDip;
      targetRightGrip = 1.0;
    }

    const headRate = 1 - Math.exp(-Math.min(dt, 0.1) * 4.4);
    const gripRate = 1 - Math.exp(-Math.min(dt, 0.1) * 4.0);
    anim.headYaw += (targetHeadYaw - anim.headYaw) * headRate;
    anim.headPitch += (targetHeadPitch - anim.headPitch) * headRate;
    anim.rightGrip += (targetRightGrip - anim.rightGrip) * gripRate;

    // --- B. Organic Torso Posture: Breathing, Road Compliance, Steering Counter-Lean & Spine Twist ---
    // Note: on upright segments (+Y), positive rotation around _occLeft (+X) pitches FORWARD/DOWN (+Z).
    const roadPitchMicro = roadBob * 1.6;
    const spineForward = 0.055 + anim.torsoLean + roadPitchMicro;
    addWorldBoneRotSync(bones.spine_01, _occLeft, spineForward * 0.55);
    addWorldBoneRotSync(bones.spine_01, _occFwd, -anim.torsoSway * 0.75);
    addWorldBoneRotSync(bones.spine_02, _occLeft, spineForward * 0.45 - breath * 0.014);
    addWorldBoneRotSync(bones.spine_02, _occFwd, -anim.torsoSway * 0.45);
    addWorldBoneRotSync(bones.spine_03, _occLeft, -breath * 0.012);
    addWorldBoneRotSync(bones.spine_03, _occUp, anim.headYaw * 0.18);

    // Subtle clavicle follow-through with steering wheel rotation + breathing rise
    // (+_occFwd lifts LEFT clavicle UP & drops RIGHT clavicle DOWN, matching positive right-turn steerAngle!)
    const steerClav = THREE.MathUtils.clamp(steerAngle * 0.075, -0.09, 0.09);
    if (bones.clavicle_l) {
      addWorldBoneRotSync(bones.clavicle_l, _occFwd, -0.025 + breath * 0.012 + steerClav);
      addWorldBoneRotSync(bones.clavicle_l, _occUp, -0.06);
    }
    if (bones.clavicle_r) {
      addWorldBoneRotSync(bones.clavicle_r, _occFwd, 0.025 - breath * 0.012 + steerClav * anim.rightGrip);
      addWorldBoneRotSync(bones.clavicle_r, _occUp, 0.06 * anim.rightGrip);
    }

    // Neck + Head gaze distribution (natural subtle head tilt into turns & mirror checks + breath stabilization)
    const headRoll = THREE.MathUtils.clamp(-anim.headYaw * 0.11 - anim.torsoSway * 0.4, -0.14, 0.14);
    addWorldBoneRotSync(bones.neck_01, _occUp, anim.headYaw * 0.34);
    addWorldBoneRotSync(bones.neck_01, _occLeft, anim.headPitch * 0.36 + breath * 0.010);
    addWorldBoneRotSync(bones.head, _occUp, anim.headYaw * 0.48);
    addWorldBoneRotSync(bones.head, _occLeft, anim.headPitch * 0.64);
    addWorldBoneRotSync(bones.head, _occFwd, headRoll);

    // --- C. Exact Two-Bone Arm IK Locking Hands onto the Live Rotating 3-Spoke eCitaro Steering Wheel ---
    const steeringPivot = ctx.steeringPivot;
    if (steeringPivot && bones.upperarm_l && bones.lowerarm_l && bones.hand_l && bones.upperarm_r && bones.lowerarm_r && bones.hand_r) {
      steeringPivot.updateMatrixWorld(true);
      const rimR = 0.205;
      // 9:30 left grip & 2:30 right grip in steeringPivot local coordinates (offset -5.5 cm toward driver for palm wrap)
      _ikRimTargetL.set(rimR * 0.984, rimR * 0.179, -0.055).applyMatrix4(steeringPivot.matrixWorld);
      _ikRimTargetR.set(-rimR * 0.984, rimR * 0.179, -0.055).applyMatrix4(steeringPivot.matrixWorld);

      // When parked at a Haltestelle with doors open, right hand relaxes over toward curbside door-control switches / Zahltisch
      if (anim.rightGrip < 0.995) {
        _ikSwitchTargetR.set(0.28, 1.24, 7.72).applyMatrix4(busBodyTilt.matrixWorld);
        _ikRimTargetR.lerp(_ikSwitchTargetR, 1.0 - anim.rightGrip);
      }

      // Natural relaxed downward-outward-backward elbow poles (zero robotic chicken-wing!)
      _ikPoleL
        .copy(_occLeft)
        .multiplyScalar(0.55)
        .addScaledVector(_occUp, -0.72)
        .addScaledVector(_occFwd, -0.45)
        .normalize();
      _ikPoleR
        .copy(_occRight)
        .multiplyScalar(0.55)
        .addScaledVector(_occUp, -0.72)
        .addScaledVector(_occFwd, -0.45)
        .normalize();

      solveOccupantTwoBoneArmIK(bones.upperarm_l, bones.lowerarm_l, bones.hand_l, _ikRimTargetL, _ikPoleL, 1.0);
      solveOccupantTwoBoneArmIK(bones.upperarm_r, bones.lowerarm_r, bones.hand_r, _ikRimTargetR, _ikPoleR, 1.0);

      // Curled hands gripping the steering rim (right hand relaxes gently when on door controls)
      curlDriverFingers(bones, DRIVER_LEFT_FINGERS, 0.56);
      curlDriverFingers(bones, DRIVER_RIGHT_FINGERS, 0.22 + 0.34 * anim.rightGrip);
    } else {
      // Fallback steering arm pose (correct sign: positive steerAngle = right turn = left arm UP, right arm DOWN!)
      const steerArmLift = THREE.MathUtils.clamp(steerAngle * 0.26, -0.28, 0.28);
      if (bones.upperarm_l) {
        addWorldBoneRotSync(bones.upperarm_l, _occFwd, -0.10);
        addWorldBoneRotSync(bones.upperarm_l, _occRight, 0.96 + steerArmLift);
        addWorldBoneRotSync(bones.upperarm_l, _occUp, -0.18);
      }
      if (bones.upperarm_r) {
        addWorldBoneRotSync(bones.upperarm_r, _occFwd, 0.10);
        addWorldBoneRotSync(bones.upperarm_r, _occRight, 0.96 - steerArmLift);
        addWorldBoneRotSync(bones.upperarm_r, _occUp, 0.18);
      }
      if (bones.lowerarm_l) addWorldBoneRotSync(bones.lowerarm_l, _occRight, 0.44);
      if (bones.lowerarm_r) addWorldBoneRotSync(bones.lowerarm_r, _occRight, 0.44);
    }
  } else {
    // Relaxed seated Bremen passenger: organic breathing, braking sway, hands resting in lap & panoramic window gazing
    addWorldBoneRotSync(bones.spine_01, _occLeft, 0.04 + anim.torsoLean * 0.7);
    addWorldBoneRotSync(bones.spine_01, _occFwd, -anim.torsoSway * 0.65);
    addWorldBoneRotSync(bones.spine_02, _occLeft, 0.02 - breath * 0.015 + anim.torsoLean * 0.4);
    if (bones.upperarm_l) {
      addWorldBoneRotSync(bones.upperarm_l, _occFwd, -0.12);
      addWorldBoneRotSync(bones.upperarm_l, _occRight, 0.40);
    }
    if (bones.upperarm_r) {
      addWorldBoneRotSync(bones.upperarm_r, _occFwd, 0.12);
      addWorldBoneRotSync(bones.upperarm_r, _occRight, 0.40);
    }
    if (bones.lowerarm_l) addWorldBoneRotSync(bones.lowerarm_l, _occRight, 0.54);
    if (bones.lowerarm_r) addWorldBoneRotSync(bones.lowerarm_r, _occRight, 0.54);

    const targetLook = Math.sin(nowSec * 0.27 + phase) * 0.34 + Math.sin(nowSec * 0.61 + phase) * 0.08;
    const pRate = 1 - Math.exp(-Math.min(dt, 0.1) * 3.5);
    anim.headYaw += (targetLook - anim.headYaw) * pRate;
    if (bones.neck_01) addWorldBoneRotSync(bones.neck_01, _occUp, anim.headYaw * 0.38);
    if (bones.head) {
      addWorldBoneRotSync(bones.head, _occUp, anim.headYaw * 0.62);
      addWorldBoneRotSync(bones.head, _occLeft, Math.sin(nowSec * 0.19 + phase) * 0.05);
    }
  }
}

function collectOccupantBones(root) {
  const names = [
    'pelvis',
    'spine_01',
    'spine_02',
    'spine_03',
    'neck_01',
    'head',
    'clavicle_l',
    'clavicle_r',
    'upperarm_l',
    'lowerarm_l',
    'hand_l',
    'upperarm_r',
    'lowerarm_r',
    'hand_r',
    'thigh_l',
    'calf_l',
    'foot_l',
    'thigh_r',
    'calf_r',
    'foot_r',
    ...DRIVER_LEFT_FINGERS,
    ...DRIVER_RIGHT_FINGERS,
  ];
  const bones = {};
  root.traverse((o) => {
    if (o.isBone && names.includes(o.name)) {
      bones[o.name] = o;
    }
  });
  return bones;
}

/**
 * Create a single shared rigged BSAG Bus Driver + 1 fellow seated Bremen passenger
 * (using already-cached NPC GLBs, ~110k tris instead of 330k across both coaches!)
 * that seamlessly attaches to whichever BSAG Line 25 bus is boarded or closest to the camera.
 */
export function createSharedBsagOccupants(buses, enqueueAssetLoad) {
  const holder = new THREE.Group();
  holder.name = 'BSAG_SharedRiggedOccupants';
  let attachedBusIdx = -1;

  const occupants = [];
  const specs = [
    {
      url: DRIVER_MODEL_URL,
      isDriver: true,
      // Pelvis height 0.98 m above model origin -> y=0.12 seats buttocks dead-flush on captain's chair (1.02 m),
      // boots planted on cockpit floor (0.58 m), eyes framed squarely inside panoramic windshield (1.85 m)!
      pos: [0.64, 0.12, 7.40],
      rotY: 0,
      phase: 0.4,
    },
    {
      url: PASSENGER_MODEL_URLS[0],
      isDriver: false,
      // Pelvis height 0.92 m -> y=0.18 seats buttocks flush on City Star Eco moquette cushion (1.03 m)
      pos: [0.94, 0.18, 4.38],
      rotY: 0,
      phase: 2.4,
    },
  ];

  for (const sp of specs) {
    enqueueAssetLoad(3, () =>
      loadCachedGltf(sp.url, { isCharacter: true })
        .then((gltf) => {
          const model = cloneSkinnedGltf(gltf);
          model.position.set(sp.pos[0], sp.pos[1], sp.pos[2]);
          model.rotation.y = sp.rotY;
          model.traverse((o) => {
            if (o.isMesh) {
              o.castShadow = false;
              o.receiveShadow = true;
              // Hide outdoor hiking backpack on seated bus driver/passengers so it never clips through seatbacks!
              if (/backpack/i.test(o.name)) {
                o.visible = false;
              }
            }
          });
          let mixer = null;
          const idleClip = (gltf.animations || []).find((c) => /idle/i.test(c.name)) || gltf.animations?.[0];
          if (idleClip) {
            mixer = new THREE.AnimationMixer(model);
            const act = mixer.clipAction(idleClip);
            act.play();
            act.time = (sp.phase * 1.37) % Math.max(0.1, idleClip.duration);
          }
          const bones = collectOccupantBones(model);
          holder.add(model);
          occupants.push({
            model,
            mixer,
            bones,
            isDriver: sp.isDriver,
            phase: sp.phase,
            basePos: sp.pos,
            anim: {
              headYaw: 0,
              headPitch: 0.02,
              torsoLean: 0,
              torsoSway: 0,
              rightGrip: 1.0,
              roadBobPhase: sp.phase * 3.1,
            },
          });
        })
        .catch(() => {})
    );
  }

  // Zero-GC fallback driver context when caller passes a plain numeric yawRate
  const fallbackCtx = {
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

  let accumDt = 0;
  function update(dt, nowSec, targetBusIdx, yawRateOrCtx, isNearOrOnboard) {
    const bus = buses[targetBusIdx];
    if (!bus) return;
    if (attachedBusIdx !== targetBusIdx) {
      attachedBusIdx = targetBusIdx;
      bus.bodyTilt.add(holder);
    }
    holder.visible = isNearOrOnboard && bus.group.visible;
    if (!holder.visible || !occupants.length) return;

    accumDt += dt;
    if (!isNearOrOnboard && accumDt < 0.16) return;
    const stepDt = accumDt;
    accumDt = 0;

    let ctx = yawRateOrCtx;
    if (typeof yawRateOrCtx !== 'object' || yawRateOrCtx === null) {
      fallbackCtx.yawRate = Number(yawRateOrCtx) || 0;
      fallbackCtx.steerAngle = THREE.MathUtils.clamp(-fallbackCtx.yawRate * 2.1, -1.15, 1.15);
      fallbackCtx.speed = bus.curSpeed || 0;
      fallbackCtx.brakeLevel = bus.brakeLevel || 0;
      fallbackCtx.stopTimer = bus.stopTimer || 0;
      fallbackCtx.dwellElapsed = bus.dwellElapsed || 0;
      fallbackCtx.doorOpenAmt = bus.doorOpenAmt || 0;
      fallbackCtx.blinkerMode = bus.blinkerMode || 'none';
      fallbackCtx.yieldState = bus.yieldState || 'cruise';
      fallbackCtx.steeringPivot = bus.visualKit?.steeringPivot || null;
      ctx = fallbackCtx;
    }

    for (let i = 0; i < occupants.length; i++) {
      const occ = occupants[i];
      if (occ.mixer) occ.mixer.update(stepDt);
      poseRiggedOccupant(occ, bus.bodyTilt, stepDt, nowSec, ctx);
    }
  }

  return { holder, update };
}
