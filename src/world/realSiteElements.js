import * as THREE from 'three/webgpu';
import {
  Fn,
  positionLocal,
  positionWorld,
  normalWorld,
  uv,
  uniform,
  texture,
  clamp,
  sin,
  cos,
  mix,
  smoothstep,
  vec3,
  float,
  time,
} from 'three/tsl';
import {
  OVAL_SPEC,
  TOWER_POSITION,
  TOWER_ROTATION,
  TRACK_ROTATION,
  sampleOvalLoop,
  seededRandom,
} from '../config/site.js';
import { batchStaticMeshes } from '../engine/meshBatcher.js';
import { createWorldPbrMaterial } from '../engine/pbrTextures.js';

/**
 * Real-world 2025/2026 Galopprennbahn Bremen site elements grounded directly in the
 * 2025 Bremen DOP10 orthophoto, on-site 2026 photography, OpenStreetMap polylines,
 * and active ZwischenZeitZentrale ("Galop de Porc") interim-use projects:
 *
 *  1. Historic Zielpfosten (Winning Post), Zielspiegel (Photo-Finish Mirror),
 *     track distance posts, standing steeplechase brush hurdles & 2026 Grandstand details
 *  2. Galop de Porc / Flatterweg public cross-park axis (trailhead totems, gates,
 *     wind-animated Bas&Aer Flatterfahnen pennants, 4 viewing decks, OSM infield fences)
 *  3. GaloppGarten (Sportgarten e.V.): Zirkuswagen, Verleih-Container, fenced
 *     Soccercourt, wooden BMX/skate ramp & community benches along the north Flatterweg
 *  4. Draußenschule ("Schule am See", Oberschule Sebaldsbrück): lakeside timber
 *     classroom cabin, Sitzkreis fire-ring, tool shed, GemüseAckerdemie Schulgarten
 *     with raised beds & polytunnel, and Ostsee wooden observation pier
 *  5. BogenErfahrung traditional longbow archery range (4 target butts on tripods,
 *     backstop netting, bow rack & shelter)
 *  6. ATLANTIC Hotel Biergarten (tables, parasols, evening festoon garlands),
 *     Garden Gazebo, Kinderspielplatz (playground), twin historic Kassenhäuschen
 *     entrance ticket booths & 10 tall white hotel/entrance flagpoles
 *  7. Always-visible Bremer Golf-Point Driving Range infrastructure (floodlight masts,
 *     bay mats/dividers, ball dispenser, high protective netting, feather flags & yardage boards)
 *  8. West-side Equestrian Riding Arenas (sand Dressurviereck with A–F letters &
 *     show-jumping obstacles, 3 lunging paddocks, and Turnierplatz white perimeter rail)
 */

function makeSignTexture({
  width = 512,
  height = 256,
  bg = '#1b2620',
  border = '#d8b96f',
  kicker = '',
  title = '',
  subtitle = '',
  lines = [],
  kickerColor = '#e4c26b',
  titleColor = '#f6f3e8',
  bodyColor = '#d4d8ce',
  accentBar = null,
}) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  if (accentBar) {
    ctx.fillStyle = accentBar;
    ctx.fillRect(0, 0, width, Math.round(height * 0.12));
  }

  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = Math.max(4, Math.round(height * 0.02));
    ctx.strokeRect(10, 10, width - 20, height - 20);
  }

  const maxTextW = width - 44;
  let y = accentBar ? height * 0.28 : height * 0.22;
  if (kicker) {
    ctx.fillStyle = kickerColor;
    ctx.font = `700 ${Math.round(height * 0.080)}px "Inter", "Helvetica Neue", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(kicker, width * 0.5, y, maxTextW);
    y += height * 0.16;
  }

  if (title) {
    ctx.fillStyle = titleColor;
    ctx.font = `800 ${Math.round(height * 0.160)}px "Inter", "Helvetica Neue", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, width * 0.5, y, maxTextW);
    y += height * 0.16;
  }

  if (subtitle) {
    ctx.fillStyle = kickerColor;
    ctx.font = `600 ${Math.round(height * 0.088)}px "Inter", "Helvetica Neue", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(subtitle, width * 0.5, y, maxTextW);
    y += height * 0.13;
  }

  if (lines.length) {
    ctx.fillStyle = bodyColor;
    ctx.font = `500 ${Math.round(height * 0.072)}px "Inter", "Helvetica Neue", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const line of lines) {
      ctx.fillText(line, width * 0.5, y, maxTextW);
      y += height * 0.105;
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeArcheryTargetTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#c8aa68';
  ctx.fillRect(0, 0, S, S);
  const cx = S * 0.5;
  const cy = S * 0.5;
  const rings = [
    [116, '#f2f0e6'],
    [94, '#1b1e20'],
    [72, '#2272b5'],
    [50, '#cc3328'],
    [28, '#f0c42a'],
    [12, '#e2ad18'],
  ];
  for (const [r, col] of rings) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeZielDiscTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#b92226';
  ctx.beginPath();
  ctx.arc(128, 128, 126, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f5f2e8';
  ctx.beginPath();
  ctx.arc(128, 128, 86, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#b92226';
  ctx.beginPath();
  ctx.arc(128, 128, 42, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeOddsScreenTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0e1714';
  ctx.fillRect(0, 0, 256, 160);
  ctx.fillStyle = '#1e4232';
  ctx.fillRect(0, 0, 256, 30);
  ctx.fillStyle = '#f0de9c';
  ctx.font = 'bold 15px monospace';
  ctx.fillText('GALOPPRENNBAHN BREMEN', 16, 20);
  ctx.fillStyle = '#b6e2c8';
  ctx.font = '13px monospace';
  const rows = [
    '1  WESERSTERN    2,4',
    '2  VAHRER WIND   4,1',
    '3  HANSEAT       6,5',
    '4  NORDLICHT     9,0',
    '5  ROLANDSBLITZ 11,5',
  ];
  rows.forEach((r, i) => ctx.fillText(r, 16, 54 + i * 21));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeVerticalBannerTexture(title, accentHex = '#183654', stripeHex = '#c9a452') {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f4f3ee';
  ctx.fillRect(0, 0, 160, 512);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 160, 96);
  ctx.fillStyle = stripeHex;
  ctx.fillRect(0, 96, 160, 14);
  ctx.fillRect(0, 442, 160, 12);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 454, 160, 58);

  ctx.save();
  ctx.translate(80, 276);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = accentHex;
  ctx.font = '700 32px "Inter", "Helvetica Neue", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePennantTexture(bgHex, stripeHex) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = stripeHex;
  ctx.fillRect(0, 44, 256, 36);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDistancePostTexture(label) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2f1eb';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#1b2620';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 116, 116);
  ctx.fillStyle = '#141918';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 64, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeReadyToRideTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);
  ctx.save();
  ctx.font = '900 132px "Inter", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Slight 3D steel-cut edge highlight + signature Galopprennbahn cobalt steel blue (#355e9c)
  ctx.fillStyle = '#1f3961';
  ctx.fillText('Ready', 262, 168);
  ctx.fillText('to ride?', 262, 344);
  ctx.fillStyle = '#3867ab';
  ctx.fillText('Ready', 256, 162);
  ctx.fillText('to ride?', 256, 338);
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeAbsperrbandTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 32;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2f1eb';
  ctx.fillRect(0, 0, 256, 32);
  ctx.fillStyle = '#c92522';
  for (let x = -32; x < 288; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 24, 0);
    ctx.lineTo(x + 12, 32);
    ctx.lineTo(x - 12, 32);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(6, 1);
  return tex;
}

function makeSchulgelaendePlankTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 144;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#8b8779';
  ctx.fillRect(0, 0, 512, 144);
  for (let y = 0; y < 144; y += 6) {
    ctx.fillStyle = y % 12 === 0 ? 'rgba(42,38,30,0.12)' : 'rgba(220,218,205,0.06)';
    ctx.fillRect(0, y, 512, 3);
  }
  ctx.fillStyle = '#255a3b';
  ctx.font = '800 44px "Inter", "Helvetica Neue", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SCHULGELÄNDE', 256, 38);
  ctx.strokeStyle = '#235e86';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(68, 72);
  ctx.bezierCurveTo(150, 58, 210, 86, 256, 72);
  ctx.bezierCurveTo(302, 58, 362, 86, 444, 72);
  ctx.stroke();
  ctx.fillStyle = '#214d70';
  ctx.font = '700 22px "Inter", "Helvetica Neue", sans-serif';
  ctx.fillText('der', 256, 72);
  ctx.font = '700 32px "Inter", "Helvetica Neue", sans-serif';
  ctx.fillText('Oberschule Sebaldsbrück', 256, 112);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSchulgebietPoleSignTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 360;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ecece6';
  ctx.fillRect(0, 0, 256, 360);
  ctx.strokeStyle = '#2c302e';
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, 244, 348);
  ctx.fillStyle = '#1b1f1d';
  ctx.font = '800 32px "Inter", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Schulgebiet', 128, 44);
  // Mini site map inset
  ctx.fillStyle = '#d8dfd0';
  ctx.fillRect(26, 66, 204, 110);
  ctx.fillStyle = '#cf5a8a';
  ctx.beginPath();
  ctx.arc(178, 128, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#333834';
  ctx.font = '600 13px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Schulgebiet · Oberschule Sebaldsbrück', 24, 198);
  // 4 red prohibition rings (dogs, swimming, fishing, litter)
  for (let i = 0; i < 4; i++) {
    const cx = 46 + i * 54;
    const cy = 266;
    ctx.strokeStyle = '#bd2624';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy - 12);
    ctx.lineTo(cx + 12, cy + 12);
    ctx.stroke();
  }
  ctx.fillStyle = '#404542';
  ctx.font = '600 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('FREIE HANSESTADT BREMEN', 128, 330);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMeshNetTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(26, 36, 30, 0.72)';
  ctx.lineWidth = 2.5;
  for (let i = 0; i <= 128; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(128, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createRealSiteElementsSystem(scene, terrainSystem, options = {}) {
  const { sampleTerrainHeight, natureData } = terrainSystem;
  const root = new THREE.Group();
  root.name = 'Real 2025/2026 Galopprennbahn Bremen Site Elements';
  scene.add(root);

  // Live weather uniforms
  const uWindSpeed = uniform(0.45);
  const uWetness = uniform(0.22);
  const uSnowCover = uniform(0.0);
  const uFrost = uniform(0.0);

  const cosTw = Math.cos(TOWER_ROTATION);
  const sinTw = Math.sin(TOWER_ROTATION);
  const towerToWorld = (lx, lz) => [
    TOWER_POSITION.x + lx * cosTw + lz * sinTw,
    TOWER_POSITION.z - lx * sinTw + lz * cosTw,
  ];
  const cosTk = Math.cos(TRACK_ROTATION);
  const sinTk = Math.sin(TRACK_ROTATION);
  const trackToWorld = (tx, tz) => [
    TOWER_POSITION.x + tx * cosTk + tz * sinTk,
    TOWER_POSITION.z - tx * sinTk + tz * cosTk,
  ];

  // Physics colliders & grass-exclusion footprints registered by each zone
  const colliders = []; // { x, y, z, sx, sy, sz, yaw }
  const grassExcludeRects = []; // { cx, cz, hw, hd, cos, sin }

  const registerCollider = (x, y, z, sx, sy, sz, yaw = 0, extra = null) => {
    colliders.push(extra ? { x, y, z, sx, sy, sz, yaw, ...extra } : { x, y, z, sx, sy, sz, yaw });
  };
  const registerGrassExclude = (cx, cz, width, depth, yaw = 0) => {
    grassExcludeRects.push({
      cx,
      cz,
      hw: width * 0.5,
      hd: depth * 0.5,
      cos: Math.cos(yaw),
      sin: Math.sin(yaw),
    });
  };

  /** Build a terrain-conforming rectangular ground patch (zero floating/clipping on DGM1 slopes!). */
  function createTerrainConformingRect(cx, cz, width, depth, yaw, yOffset, mat, segX = 10, segZ = 10) {
    const geom = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    const cY = Math.cos(yaw);
    const sY = Math.sin(yaw);
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = cx + lx * cY + lz * sY;
      const wz = cz - lx * sY + lz * cY;
      pos.setY(i, sampleTerrainHeight(wx, wz) + yOffset);
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(cx, 0, cz);
    mesh.rotation.y = yaw;
    mesh.receiveShadow = true;
    return mesh;
  }

  // Shared World-Space Triplanar PBR Materials (physically calibrated roughness/IBL profiles via pbrTextures.js)
  const whitePaintMat = createWorldPbrMaterial('wood_painted', 0xe2e0d7, { tileMeters: 1.1, normalStrength: 0.95 });
  const redPaintMat = createWorldPbrMaterial('wood_painted', 0xb8342d, { tileMeters: 1.1, normalStrength: 0.95 });
  const bluePaintMat = createWorldPbrMaterial('wood_painted', 0x31608a, { tileMeters: 1.1, normalStrength: 0.95 });
  const darkSlateMat = createWorldPbrMaterial('slate_roof', 0x434a4c, { tileMeters: 1.5, metalness: 0.05, normalStrength: 1.0 });
  const galvSteelMat = createWorldPbrMaterial('metal_weathered', 0x98a2a4, { tileMeters: 1.2, metalness: 0.54, normalStrength: 0.90 });
  const darkSteelMat = createWorldPbrMaterial('metal_weathered', 0x374042, { tileMeters: 1.1, metalness: 0.46, normalStrength: 0.90 });
  const larchWoodMat = createWorldPbrMaterial('wood_weathered', 0x987551, { tileMeters: 1.05, normalStrength: 1.0 });
  const weatheredOakMat = createWorldPbrMaterial('wood_weathered', 0x7a634c, { tileMeters: 1.1, normalStrength: 1.0 });
  const darkTimberMat = createWorldPbrMaterial('wood_weathered', 0x5c4a38, { tileMeters: 1.1, normalStrength: 1.0 });
  const concreteMat = createWorldPbrMaterial('concrete_paver', 0xb6b9b2, { tileMeters: 1.6, normalStrength: 0.95 });
  const creamCanvasMat = createWorldPbrMaterial('fabric_woven', 0xe6dfd0, { tileMeters: 0.75, metalness: 0.0, side: THREE.DoubleSide, normalStrength: 0.85 });
  const brushHedgeMat = createWorldPbrMaterial('soil_turf', 0x424c2d, { tileMeters: 0.85, metalness: 0.0, normalStrength: 0.95 });
  const sportGreenMat = createWorldPbrMaterial('metal_weathered', 0x2b7550, { tileMeters: 1.2, metalness: 0.24, normalStrength: 0.85 });
  const cobaltContainerMat = createWorldPbrMaterial('metal_weathered', 0x2d5e96, { tileMeters: 1.35, metalness: 0.30, normalStrength: 0.95 });
  const limeCheekMat = createWorldPbrMaterial('wood_painted', 0x57ba46, { tileMeters: 1.0, normalStrength: 0.95 });
  const pastelBlueCheekMat = createWorldPbrMaterial('wood_painted', 0x99cbd6, { tileMeters: 1.0, normalStrength: 0.95 });
  const paverMat = createWorldPbrMaterial('paver_blocks', 0x969891, { tileMeters: 0.95, normalStrength: 1.0 });
  const darkEarthMoundMat = createWorldPbrMaterial('soil_turf', 0x493b2c, { tileMeters: 0.75, metalness: 0.0, normalStrength: 0.95 });
  const charcoalWagonMat = createWorldPbrMaterial('wood_painted', 0x35393d, { tileMeters: 1.15, normalStrength: 0.95 });
  const wagonTealMat = createWorldPbrMaterial('wood_painted', 0x306a6d, { tileMeters: 1.1, normalStrength: 0.95 });
  const wagonOchreMat = createWorldPbrMaterial('wood_painted', 0xd19b41, { tileMeters: 1.1, normalStrength: 0.95 });
  const richSoilMat = createWorldPbrMaterial('soil_turf', 0x453526, { tileMeters: 0.8, metalness: 0.0, normalStrength: 0.95 });
  const cropGreenMat = createWorldPbrMaterial('soil_turf', 0x447536, { tileMeters: 0.75, metalness: 0.0, normalStrength: 0.90 });
  const sandFootingMat = createWorldPbrMaterial('sand_gravel', 0xd6c6a0, { tileMeters: 1.35, metalness: 0.0, normalStrength: 0.90 });

  // Compose live TSL rain dampening + upward-facing winter snow/frost onto shared world PBR materials (0 extra meshes/allocs)
  const evalPorousDamp = Fn(() => {
    const snowFree = float(1.0).sub(smoothstep(float(0.08), float(0.34), uSnowCover));
    return smoothstep(float(0.28), float(0.76), uWetness).mul(snowFree);
  });
  const evalSnowDust = Fn(([snowScale]) => {
    const upMask = smoothstep(float(0.26), float(0.78), normalWorld.y);
    const drift = sin(positionWorld.x.mul(0.24).add(positionWorld.z.mul(0.19)))
      .mul(0.18)
      .add(cos(positionWorld.x.mul(0.61).sub(positionWorld.z.mul(0.53))).mul(0.12));
    const patch = clamp(float(0.72).add(drift), 0.28, 1.0);
    const snowMix = clamp(uSnowCover.mul(snowScale).mul(upMask).mul(patch), 0.0, 0.90);
    const frostMix = clamp(uFrost.mul(0.24).mul(upMask), 0.0, 0.26);
    return clamp(snowMix.add(frostMix), 0.0, 0.90);
  });
  const applyWeatherToWorldMat = (mat, { rainDarken = 0.24, wetRoughMin = 0.28, snowScale = 0.72 } = {}) => {
    const baseColNode = mat.colorNode;
    const baseRoughNode = mat.roughnessNode;
    mat.colorNode = Fn(() => {
      const damp = evalPorousDamp();
      const wetCol = baseColNode.mul(float(1.0).sub(damp.mul(rainDarken)));
      const snowMask = evalSnowDust(float(snowScale));
      return mix(wetCol, vec3(0.78, 0.83, 0.89), snowMask);
    })();
    mat.roughnessNode = Fn(() => {
      const damp = evalPorousDamp();
      const wetRough = mix(baseRoughNode, float(wetRoughMin), damp.mul(0.85));
      const snowMask = evalSnowDust(float(snowScale));
      return mix(wetRough, float(0.72), snowMask);
    })();
    return mat;
  };

  for (const mat of [larchWoodMat, weatheredOakMat, darkTimberMat]) {
    applyWeatherToWorldMat(mat, { rainDarken: 0.34, wetRoughMin: 0.30, snowScale: 0.78 });
  }
  for (const mat of [
    whitePaintMat,
    redPaintMat,
    bluePaintMat,
    limeCheekMat,
    pastelBlueCheekMat,
    charcoalWagonMat,
    wagonTealMat,
    wagonOchreMat,
  ]) {
    applyWeatherToWorldMat(mat, { rainDarken: 0.12, wetRoughMin: 0.22, snowScale: 0.68 });
  }
  for (const mat of [concreteMat, paverMat]) {
    applyWeatherToWorldMat(mat, { rainDarken: 0.26, wetRoughMin: 0.24, snowScale: 0.74 });
  }
  applyWeatherToWorldMat(darkSlateMat, { rainDarken: 0.22, wetRoughMin: 0.20, snowScale: 0.86 });
  for (const mat of [galvSteelMat, darkSteelMat, sportGreenMat, cobaltContainerMat]) {
    applyWeatherToWorldMat(mat, { rainDarken: 0.08, wetRoughMin: 0.20, snowScale: 0.58 });
  }
  for (const mat of [richSoilMat, darkEarthMoundMat, brushHedgeMat, sandFootingMat]) {
    applyWeatherToWorldMat(mat, { rainDarken: 0.32, wetRoughMin: 0.36, snowScale: 0.84 });
  }
  applyWeatherToWorldMat(cropGreenMat, { rainDarken: 0.20, wetRoughMin: 0.34, snowScale: 0.64 });
  applyWeatherToWorldMat(creamCanvasMat, { rainDarken: 0.22, wetRoughMin: 0.46, snowScale: 0.78 });

  const mirrorMat = new THREE.MeshStandardNodeMaterial({ color: 0xdbe6e5, roughness: 0.08, metalness: 0.90, envMapIntensity: 0.65 });
  const polyTunnelMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xe4ece8,
    roughness: 0.36,
    metalness: 0.02,
    transparent: true,
    opacity: 0.52,
    side: THREE.DoubleSide,
  });

  // Dusk-reactive emissive materials
  const warmCabinWindowMat = new THREE.MeshStandardNodeMaterial({
    color: 0x2d3a3c,
    emissive: 0xffc870,
    emissiveIntensity: 0.15,
    roughness: 0.14,
    metalness: 0.22,
  });
  const festoonBulbMat = new THREE.MeshStandardNodeMaterial({
    color: 0xfff3d4,
    emissive: 0xffcb66,
    emissiveIntensity: 0.18,
    roughness: 0.28,
  });
  const floodlightLedMat = new THREE.MeshStandardNodeMaterial({
    color: 0xf0f6ff,
    emissive: 0xe8f2ff,
    emissiveIntensity: 0.12,
    roughness: 0.2,
  });
  const oddsScreenTex = makeOddsScreenTexture();
  const oddsScreenMat = new THREE.MeshStandardNodeMaterial({
    map: oddsScreenTex,
    emissiveMap: oddsScreenTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.42,
    roughness: 0.25,
  });

  const netTex = makeMeshNetTexture();
  netTex.repeat.set(8, 3);
  const highNetMat = new THREE.MeshStandardNodeMaterial({
    color: 0x1e2822,
    map: netTex,
    transparent: true,
    opacity: 0.72,
    roughness: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const addBox = (parent, size, pos, mat, rot = null, cast = true) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    m.castShadow = cast;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Wind-fluttering cloth material builder (aligned along local +X away from flagpole)
  const windFlags = []; // { mesh, baseYaw }
  function createFlutterFlagMaterial(tex, amp = 0.085) {
    const mat = new THREE.MeshStandardNodeMaterial({
      side: THREE.DoubleSide,
      roughness: 0.74,
      metalness: 0.0,
    });
    mat.colorNode = Fn(() => {
      const baseTex = texture(tex, uv()).rgb;
      return baseTex.mul(float(1.0).sub(evalPorousDamp().mul(0.18)));
    })();
    mat.roughnessNode = Fn(() => mix(float(0.74), float(0.38), evalPorousDamp().mul(0.85)))();
    mat.positionNode = Fn(() => {
      const pos = positionLocal.toVar();
      const t = clamp(uv().x, 0.0, 1.0);
      const freq = float(4.8).add(uWindSpeed.mul(5.8));
      const wave = sin(t.mul(7.5).sub(time.mul(freq))).mul(amp).add(
        sin(t.mul(13.0).sub(time.mul(freq.mul(1.55)))).mul(amp * 0.35)
      );
      pos.z.addAssign(wave.mul(t).mul(float(0.35).add(uWindSpeed.mul(1.1))));
      return pos;
    })();
    return mat;
  }

  let elementGroupsCount = 0;

  // =========================================================================
  // 1. HISTORIC ZIELPFOSTEN (WINNING POST), ZIELSPIEGEL (PHOTO-FINISH MIRROR),
  //    DISTANCE MARKERS, STEEPLECHASE HURDLES & 2026 GRANDSTAND DETAILS
  // =========================================================================
  {
    const racingGroup = new THREE.Group();
    racingGroup.name = 'Zielpfosten, Zielspiegel, Hurdles & Grandstand On-Site Details';
    root.add(racingGroup);

    const zielDiscTex = makeZielDiscTexture();
    const zielDiscMat = new THREE.MeshStandardNodeMaterial({ map: zielDiscTex, roughness: 0.38, metalness: 0.06 });

    // 1A. Outer Winning Post (Zielpfosten) on south outer rail straight across from Commentator Tower
    {
      const [wx, wz] = towerToWorld(0.0, -24.1);
      const wy = sampleTerrainHeight(wx, wz);
      const g = new THREE.Group();
      g.position.set(wx, wy, wz);
      g.rotation.y = TOWER_ROTATION;
      // Concrete footing collar + crisp white tapered post + red collar bands + concentric target disc
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.32, 12), concreteMat);
      base.position.y = 0.16;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.095, 3.85, 12), whitePaintMat);
      pole.position.y = 2.02;
      pole.castShadow = true;
      const band1 = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.092, 0.24, 12), redPaintMat);
      band1.position.y = 1.35;
      const band2 = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.082, 0.24, 12), redPaintMat);
      band2.position.y = 2.55;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.075, 24), zielDiscMat);
      disc.rotation.x = Math.PI / 2;
      disc.position.y = 4.18;
      disc.castShadow = true;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.036, 8, 24), whitePaintMat);
      rim.position.y = 4.18;
      g.add(base, pole, band1, band2, disc, rim);
      racingGroup.add(g);
      registerCollider(wx, wy + 1.5, wz, 0.5, 3.0, 0.5, TOWER_ROTATION);
    }

    // 1B. Inner Photo-Finish Mirror Box (Zielspiegel) & Inner Winning Post aligned to Tower optical axis
    {
      const [wx, wz] = towerToWorld(0.0, -47.7);
      const wy = sampleTerrainHeight(wx, wz);
      const g = new THREE.Group();
      g.position.set(wx, wy, wz);
      g.rotation.y = TOWER_ROTATION;
      // White steel mirror housing frame angled gently toward the tower's 3rd-floor photo-finish slit
      addBox(g, [0.42, 3.45, 0.22], [0, 1.72, 0], whitePaintMat);
      addBox(g, [0.28, 2.85, 0.06], [0, 1.78, 0.11], mirrorMat, [-0.07, 0, 0], false);
      addBox(g, [0.56, 0.14, 0.44], [0, 3.48, 0.06], redPaintMat);
      // Matching white/red inner Zielpfosten disc above the mirror
      const finialPole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.72, 10), whitePaintMat);
      finialPole.position.y = 3.84;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.065, 20), zielDiscMat);
      disc.rotation.x = Math.PI / 2;
      disc.position.y = 4.35;
      g.add(finialPole, disc);
      racingGroup.add(g);
      registerCollider(wx, wy + 1.5, wz, 0.6, 3.0, 0.5, TOWER_ROTATION);
    }

    // 1C. Furlong / Meter Distance Marker Posts along the inner oval straight & bends
    const distMarkers = [
      { tx: 185, tz: OVAL_SPEC.cz + OVAL_SPEC.rInner - 1.2, label: '200' },
      { tx: 375, tz: OVAL_SPEC.cz + OVAL_SPEC.rInner - 1.2, label: '400' },
      { tx: 540, tz: OVAL_SPEC.cz + OVAL_SPEC.rInner - 2.0, label: '600' },
      { tx: 540, tz: OVAL_SPEC.cz - OVAL_SPEC.rInner + 2.0, label: '1000' },
      { tx: 290, tz: OVAL_SPEC.cz - OVAL_SPEC.rInner + 1.2, label: '1200' },
      { tx: 90, tz: OVAL_SPEC.cz - OVAL_SPEC.rInner + 1.2, label: '1400' },
    ];
    for (const dm of distMarkers) {
      const [wx, wz] = trackToWorld(dm.tx, dm.tz);
      const wy = sampleTerrainHeight(wx, wz);
      const g = new THREE.Group();
      g.position.set(wx, wy, wz);
      g.rotation.y = TRACK_ROTATION;
      addBox(g, [0.09, 1.75, 0.09], [0, 0.88, 0], whitePaintMat);
      const boardTex = makeDistancePostTexture(dm.label);
      const boardMat = new THREE.MeshStandardNodeMaterial({ map: boardTex, roughness: 0.45 });
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.46, 0.06), [
        whitePaintMat, whitePaintMat, whitePaintMat, whitePaintMat, boardMat, boardMat,
      ]);
      sign.position.set(0, 1.85, 0);
      sign.castShadow = true;
      g.add(sign);
      racingGroup.add(g);
    }

    // 1D. Standing Steeplechase Obstacles — mix of historic brush hurdles & real Dec 19
    //     chunky weathered-timber A-frame steeplechase jumps with red-and-white striped wing poles!
    const hurdleDefs = [
      { x: 39.0, z: -153.0, yaw: TRACK_ROTATION + 0.04, w: 12.5, style: 'brush' },
      { x: 73.0, z: -145.0, yaw: TRACK_ROTATION + 0.04, w: 12.0, style: 'aframe' },
      { x: 118.0, z: -132.0, yaw: TRACK_ROTATION + 1.48, w: 11.5, style: 'brush' },
      { x: 107.0, z: -83.0, yaw: TRACK_ROTATION + 0.72, w: 10.5, style: 'aframe' },
      { x: 366.0, z: -84.0, yaw: TRACK_ROTATION + 1.52, w: 11.0, style: 'brush' },
    ];
    for (const hd of hurdleDefs) {
      const hy = sampleTerrainHeight(hd.x, hd.z);
      const hg = new THREE.Group();
      hg.position.set(hd.x, hy, hd.z);
      hg.rotation.y = hd.yaw;
      if (hd.style === 'aframe') {
        // Photo-exact Dec 19 (C0063–C0066) chunky slatted timber A-frame ramp obstacle + red/white diagonal poles
        const span = 5.4;
        addBox(hg, [1.85, 1.38, 2.35], [0, 0.69, 0], weatheredOakMat);
        // Slatted sloping timber ramp decks on left & right shoulders
        addBox(hg, [2.45, 0.14, 2.30], [-1.85, 0.74, 0], weatheredOakMat, [0, 0, 0.56]);
        addBox(hg, [2.45, 0.14, 2.30], [1.85, 0.74, 0], weatheredOakMat, [0, 0, -0.56]);
        // Heavy vertical timber posts
        for (const px of [-0.95, 0.95]) {
          for (const pz of [-1.05, 1.05]) {
            addBox(hg, [0.16, 1.85, 0.16], [px, 0.92, pz], darkTimberMat);
          }
        }
        // Signature thick red-and-white striped diagonal wing poles meeting at the peak (front & rear faces!)
        const poleGeoDiag = new THREE.CylinderGeometry(0.068, 0.068, 0.72, 8);
        for (const fz of [-1.22, 1.22]) {
          for (const sx of [-1, 1]) {
            for (let seg = 0; seg < 4; seg++) {
              const t = (seg + 0.5) / 4;
              const px = sx * THREE.MathUtils.lerp(0.18, 2.92, t);
              const py = THREE.MathUtils.lerp(2.05, 0.34, t);
              const segMesh = new THREE.Mesh(poleGeoDiag, seg % 2 === 0 ? redPaintMat : whitePaintMat);
              segMesh.position.set(px, py, fz);
              segMesh.rotation.z = sx * 1.01;
              segMesh.castShadow = true;
              hg.add(segMesh);
            }
          }
        }
        racingGroup.add(hg);
        registerCollider(hd.x, hy + 0.85, hd.z, span, 1.7, 2.5, hd.yaw);
      } else {
        // Timber jump crib + dense sloped birch-brush fill + white take-off guard rail + flared white wings
        addBox(hg, [hd.w, 0.56, 0.65], [0, 0.28, 0], weatheredOakMat);
        addBox(hg, [hd.w - 0.15, 0.92, 0.58], [0, 0.88, -0.06], brushHedgeMat, [-0.22, 0, 0]);
        addBox(hg, [hd.w + 0.2, 0.14, 0.12], [0, 0.44, 0.42], whitePaintMat);
        for (const sx of [-1, 1]) {
          const wingX = sx * (hd.w * 0.5 + 0.55);
          addBox(hg, [0.10, 1.52, 0.10], [wingX, 0.76, 0.0], whitePaintMat);
          addBox(hg, [0.10, 1.12, 0.10], [wingX + sx * 0.52, 0.56, 0.78], whitePaintMat);
          addBox(hg, [1.05, 0.10, 0.07], [wingX + sx * 0.25, 1.15, 0.36], whitePaintMat, [0, -sx * 0.62, -sx * 0.28]);
          addBox(hg, [1.05, 0.10, 0.07], [wingX + sx * 0.25, 0.62, 0.36], whitePaintMat, [0, -sx * 0.62, -sx * 0.12]);
        }
        racingGroup.add(hg);
        registerCollider(hd.x, hy + 0.65, hd.z, hd.w + 1.0, 1.3, 0.9, hd.yaw, { vaultable: true });
      }
    }

    // 1D2. Real Dark-Steel Overhead Track Service / Timing Gantry Frame (east chute — keeps C0068 Grandstand vista unobstructed)
    {
      const [gx, gz] = trackToWorld(235.0, -36.0);
      const gy = sampleTerrainHeight(gx, gz);
      const gantryG = new THREE.Group();
      gantryG.name = 'Track Overhead Steel Gantry';
      gantryG.position.set(gx, gy, gz);
      gantryG.rotation.y = TRACK_ROTATION;
      addBox(gantryG, [0.18, 4.65, 0.18], [0, 2.32, -4.4], darkSteelMat);
      addBox(gantryG, [0.18, 4.65, 0.18], [0, 2.32, 4.4], darkSteelMat);
      addBox(gantryG, [0.18, 0.18, 9.0], [0, 4.62, 0], darkSteelMat);
      racingGroup.add(gantryG);
      registerCollider(gx, gy + 2.2, gz - 4.4, 0.35, 4.5, 0.35, TRACK_ROTATION);
      registerCollider(gx, gy + 2.2, gz + 4.4, 0.35, 4.5, 0.35, TRACK_ROTATION);
    }

    // 1E. On-site 2026 Grandstand Details (commentator-tower-ground-2026.jpg & grandstand.jpg)
    //     - Concrete entry stairs with galvanized handrail beside tower side stair
    //     - Vintage outdoor horn loudspeaker (Trichterlautsprecher) under grandstand eave
    //     - Hanging odds monitors & wooden folding loge chairs along the 1907 colonnade
    {
      const [sx, sz] = towerToWorld(6.35, -3.15);
      const sy = sampleTerrainHeight(sx, sz);
      const stairG = new THREE.Group();
      stairG.position.set(sx, sy, sz);
      stairG.rotation.y = TOWER_ROTATION;
      for (let i = 0; i < 6; i++) {
        addBox(stairG, [2.15, 0.17, 0.32], [0, 0.085 + i * 0.17, -0.85 + i * 0.30], concreteMat);
      }
      for (const rx of [-1.02, 1.02]) {
        addBox(stairG, [0.045, 0.92, 0.045], [rx, 0.52, -0.82], galvSteelMat);
        addBox(stairG, [0.045, 0.92, 0.045], [rx, 1.48, 0.68], galvSteelMat);
        addBox(stairG, [0.045, 0.045, 1.85], [rx, 1.44, -0.06], galvSteelMat, [0.54, 0, 0]);
      }
      racingGroup.add(stairG);

      // Vintage horn loudspeaker mounted under the 1907 grandstand gable beside the tower
      const [hx, hz] = towerToWorld(4.78, -2.55);
      const hy = sampleTerrainHeight(hx, hz);
      const hornG = new THREE.Group();
      hornG.position.set(hx, hy + 4.92, hz);
      hornG.rotation.y = TOWER_ROTATION;
      const bell = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.36, 12, 1, true), galvSteelMat);
      bell.rotation.x = Math.PI * 0.58;
      const driver = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.14, 10), darkSlateMat);
      driver.rotation.x = Math.PI * 0.58;
      driver.position.set(0, 0.05, 0.21);
      hornG.add(bell, driver);
      racingGroup.add(hornG);

      // 4 Suspended race/odds display monitors anchored cleanly into the 1907 arched timber headers (grandstand.jpg)
      for (const bayIdx of [1, 4, 7, 10]) {
        const lx = 4.75 + (bayIdx + 0.5) * (57.85 / 12);
        const [mx, mz] = towerToWorld(lx, -2.22);
        const my = sampleTerrainHeight(mx, mz);
        const mountY = my + 3.72;
        const archHeaderY = TOWER_POSITION.y + 5.26;
        const rodH = Math.max(0.55, archHeaderY - mountY - 0.18);
        const mg = new THREE.Group();
        mg.position.set(mx, mountY, mz);
        mg.rotation.y = TOWER_ROTATION;
        addBox(mg, [0.04, rodH, 0.04], [0, 0.18 + rodH * 0.5, 0], darkSteelMat, null, false);
        addBox(mg, [0.14, 0.04, 0.14], [0, 0.18 + rodH - 0.02, 0], darkSteelMat, null, false);
        addBox(mg, [0.84, 0.54, 0.08], [0, 0, 0], darkSteelMat, [0.14, 0, 0], false);
        const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.46), oddsScreenMat);
        screen.position.set(0, 0, 0.046);
        screen.rotation.x = 0.14;
        mg.add(screen);
        const screenBack = screen.clone();
        screenBack.position.set(0, 0, -0.046);
        screenBack.rotation.y = Math.PI;
        screenBack.rotation.x = -0.14;
        mg.add(screenBack);
        racingGroup.add(mg);
      }
    }
    elementGroupsCount++;
  }

  // =========================================================================
  // 2. GALOP DE PORC / FLATTERWEG (2020–2026 ZWISCHENZEITZENTRALE AXIS)
  //    Trailhead gates, info totems, Bas&Aer fluttering pennants, 4 rest decks & OSM fences
  // =========================================================================
  {
    const flatterGroup = new THREE.Group();
    flatterGroup.name = 'Galop de Porc · Flatterweg Infrastructure';
    root.add(flatterGroup);

    const trailheadSignTex = makeSignTexture({
      width: 512,
      height: 320,
      bg: '#1c2822',
      border: '#e5bc4b',
      accentBar: '#e5bc4b',
      kicker: 'ZWISCHENZEITZENTRALE BREMEN · 2020–2028',
      title: 'GALOP DE PORC',
      subtitle: 'FLATTERWEG · HEMELINGEN ↔ NEUE VAHR',
      lines: [
        'GaloppGarten (Sportgarten e.V.) · Draußenschule',
        'BogenErfahrung · Bremer Golf-Point · Geläuf',
      ],
    });
    const trailheadSignMat = new THREE.MeshStandardNodeMaterial({ map: trailheadSignTex, roughness: 0.46 });

    function addTrailheadGate(wx, wz, yaw, label) {
      const wy = sampleTerrainHeight(wx, wz);
      const g = new THREE.Group();
      g.name = label;
      g.position.set(wx, wy, wz);
      g.rotation.y = yaw;

      // Galvanized steel park entrance bollards + swung-open barrier arm (pedestrians & cyclists welcome)
      addBox(g, [0.14, 1.15, 0.14], [-2.55, 0.58, 0], galvSteelMat);
      addBox(g, [0.14, 1.15, 0.14], [2.55, 0.58, 0], galvSteelMat);
      addBox(g, [0.10, 0.10, 2.85], [-2.55, 0.96, 1.42], whitePaintMat);
      addBox(g, [0.11, 0.11, 0.42], [-2.55, 0.96, 0.65], redPaintMat);
      addBox(g, [0.11, 0.11, 0.42], [-2.55, 0.96, 1.65], redPaintMat);
      addBox(g, [0.11, 0.11, 0.42], [-2.55, 0.96, 2.45], redPaintMat);

      // Timber double-post Galop de Porc info board beside gate
      addBox(g, [0.12, 2.35, 0.12], [3.4, 1.18, 0], larchWoodMat);
      addBox(g, [0.12, 2.35, 0.12], [5.15, 1.18, 0], larchWoodMat);
      addBox(g, [2.05, 0.14, 0.48], [4.28, 2.38, 0], darkSlateMat);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(1.72, 1.08, 0.07), [
        larchWoodMat, larchWoodMat, larchWoodMat, larchWoodMat, trailheadSignMat, trailheadSignMat,
      ]);
      panel.position.set(4.28, 1.68, 0);
      panel.castShadow = true;
      g.add(panel);

      flatterGroup.add(g);
      registerCollider(wx + Math.cos(yaw) * 4.28, wy + 1.2, wz - Math.sin(yaw) * 4.28, 2.1, 2.4, 0.5, yaw);
    }

    addTrailheadGate(130.5, 189.0, 0.08, 'Flatterweg South Trailhead (Ludwig-Roselius-Allee)');
    addTrailheadGate(157.5, -193.5, Math.PI + 0.12, 'Flatterweg North Trailhead (Neue Vahr)');

    // 4 Concrete & Timber Flatterweg Rest / Viewing Platforms at exact 2025 DOP10 coordinates!
    const deckCoords = [
      { x: 21.0, z: 62.0, yaw: 0.42, name: 'Flatterweg South Curve Rest Deck' },
      { x: 61.0, z: 5.0, yaw: -0.58, name: 'Flatterweg Middle Pond Viewing Deck' },
      { x: 100.0, z: -30.0, yaw: -0.92, name: 'Flatterweg Central Meadow Platform' },
      { x: 117.0, z: -72.0, yaw: -0.45, name: 'Flatterweg North Pond Rest Deck' },
    ];
    for (const dk of deckCoords) {
      const dy = sampleTerrainHeight(dk.x, dk.z);
      const g = new THREE.Group();
      g.name = dk.name;
      g.position.set(dk.x, dy, dk.z);
      g.rotation.y = dk.yaw;

      // Low concrete & larch plank viewing pad (5.2 m x 3.2 m)
      addBox(g, [5.2, 0.24, 3.2], [0, 0.12, 0], concreteMat);
      addBox(g, [4.8, 0.06, 2.8], [0, 0.27, 0], larchWoodMat);
      // Rustic oak park bench + backrest
      addBox(g, [2.1, 0.08, 0.48], [0, 0.72, -0.68], weatheredOakMat);
      addBox(g, [2.1, 0.36, 0.07], [0, 1.02, -0.92], weatheredOakMat, [-0.14, 0, 0]);
      for (const lx of [-0.82, 0.82]) {
        addBox(g, [0.09, 0.44, 0.44], [lx, 0.48, -0.68], darkSteelMat);
      }
      // Small angled wooden lectern plaque + pair of bike hoops
      addBox(g, [0.08, 0.92, 0.08], [1.85, 0.72, 0.65], darkTimberMat);
      addBox(g, [0.58, 0.05, 0.42], [1.85, 1.18, 0.65], larchWoodMat, [0.48, 0, 0]);
      for (const bx of [-1.85, -1.25]) {
        const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.025, 6, 12, Math.PI), galvSteelMat);
        hoop.position.set(bx, 0.62, 0.85);
        g.add(hoop);
      }

      flatterGroup.add(g);
      registerGrassExclude(dk.x, dk.z, 6.2, 4.2, dk.yaw);
      registerCollider(dk.x, dy + 0.15, dk.z, 5.2, 0.30, 3.2, dk.yaw);
    }

    // Iconic Wind-Animated "Flatterfahnen" (Bas&Aer / Neue Wolle fluttering fabric pennants along Flatterweg!)
    const flatterPath = (natureData?.paths || []).find(
      (p) => p.surface === 'asphalt' && p.points?.length >= 30 && p.points[0][0] > 50 && p.points[0][1] < -150
    );
    const flatterPts = flatterPath?.points || [
      [131, 185], [116, 130], [72, 102], [28, 82], [6, 62], [16, 36], [52, 18], [80, -26], [108, -62], [142, -108], [148, -150], [156, -186],
    ];
    const pennantPalette = [
      ['#d6a335', '#f3ead2'], // warm Bremen ochre
      ['#b53b2e', '#ede6d8'], // Hanseatic crimson
      ['#2d5e7a', '#dce5ea'], // Weser slate blue
      ['#366847', '#e8e2cc'], // Rennbahn turf green
      ['#d97834', '#f4ede0'], // terracotta orange
    ];
    const pennantMats = pennantPalette.map(([a, b]) => createFlutterFlagMaterial(makePennantTexture(a, b), 0.095));
    const pennantGeo = new THREE.PlaneGeometry(0.72, 0.34, 8, 2);
    pennantGeo.translate(0.36, 0, 0);

    // Sample ~22 alternating-side bamboo/timber poles along the curving Flatterweg
    const poleGeo = new THREE.CylinderGeometry(0.024, 0.036, 3.65, 6);
    let accum = 8.0;
    let flagIdx = 0;
    for (let i = 0; i < flatterPts.length - 1; i++) {
      const [x0, z0] = flatterPts[i];
      const [x1, z1] = flatterPts[i + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 0.5) continue;
      const nx = -(z1 - z0) / segLen;
      const nz = (x1 - x0) / segLen;
      let d = 22.0 - accum;
      while (d <= segLen && flagIdx < 24) {
        const u = d / segLen;
        const side = flagIdx % 2 === 0 ? 1 : -1;
        const px = x0 + (x1 - x0) * u + nx * (2.65 * side);
        const pz = z0 + (z1 - z0) * u + nz * (2.65 * side);
        // Keep the iconic C0068 curved Flatterweg sightline toward the 1907 Grandstand open (matches Dec 2025 site)
        if (px > 2.0 && px < 58.0 && pz > 8.0 && pz < 58.0) {
          flagIdx++;
          d += 22.0;
          continue;
        }
        const py = sampleTerrainHeight(px, pz);

        const pole = new THREE.Mesh(poleGeo, larchWoodMat);
        pole.position.set(px, py + 1.82, pz);
        pole.rotation.z = (seededRandom(flagIdx, 21) - 0.5) * 0.05;
        pole.castShadow = true;
        flatterGroup.add(pole);

        const flag = new THREE.Mesh(pennantGeo, pennantMats[flagIdx % pennantMats.length]);
        flag.position.set(px, py + 3.42, pz);
        flag.castShadow = false;
        flatterGroup.add(flag);
        windFlags.push({ mesh: flag, offsetYaw: (seededRandom(flagIdx, 22) - 0.5) * 0.14 });

        flagIdx++;
        d += 22.0;
      }
      accum = (accum + segLen) % 22.0;
    }

    // 2B. Real Dec 19 Sculptural Blue "Ready to ride?" Sign + Red/White Striped Absperrband Ribbon Trail!
    {
      const [rx, rz] = towerToWorld(28.0, -59.5);
      const ry = sampleTerrainHeight(rx, rz);
      const rtrG = new THREE.Group();
      rtrG.name = 'Ready to ride? Sculptural Sign & Flatterband';
      rtrG.position.set(rx, ry, rz);
      rtrG.rotation.y = TOWER_ROTATION + 0.22;

      // Twin slightly tilted dark steel posts holding laser-cut cobalt blue "Ready / to ride?" sign
      addBox(rtrG, [0.055, 2.55, 0.055], [-0.42, 1.26, 0], darkSteelMat, [0, 0, 0.07]);
      addBox(rtrG, [0.055, 2.38, 0.055], [0.46, 1.18, 0], darkSteelMat, [0, 0, 0.07]);
      const rtrMat = new THREE.MeshStandardNodeMaterial({
        map: makeReadyToRideTexture(),
        alphaTest: 0.42,
        transparent: false,
        side: THREE.DoubleSide,
        roughness: 0.42,
        metalness: 0.28,
      });
      const rtrPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 1.95), rtrMat);
      rtrPanel.position.set(0.04, 1.92, 0.04);
      rtrPanel.rotation.z = 0.05;
      rtrPanel.castShadow = true;
      rtrG.add(rtrPanel);

      // Authentic red-and-white striped Absperrband (Flatterband) on wooden stakes behind the sign!
      const bandTex = makeAbsperrbandTexture();
      const bandMat = new THREE.MeshStandardNodeMaterial({
        map: bandTex,
        side: THREE.DoubleSide,
        roughness: 0.36,
        metalness: 0.02,
      });
      const stakeCoords = [
        [-8.5, -2.2], [-4.5, -1.8], [-0.8, -2.0], [3.2, -1.9], [7.4, -2.3], [11.5, -2.8],
        [-7.2, -5.8], [-2.8, -5.4], [1.6, -5.6], [6.2, -5.9], [10.4, -6.2],
      ];
      for (const [sx, sz] of stakeCoords) {
        const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 1.12, 6), larchWoodMat);
        stake.position.set(sx, 0.56, sz);
        stake.castShadow = true;
        rtrG.add(stake);
      }
      const addBandSpan = (ax, az, bx, bz, yH) => {
        const len = Math.hypot(bx - ax, bz - az);
        const ang = -Math.atan2(bz - az, bx - ax);
        const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.085), bandMat);
        ribbon.position.set((ax + bx) * 0.5, yH, (az + bz) * 0.5);
        ribbon.rotation.y = ang;
        rtrG.add(ribbon);
      };
      for (let i = 0; i < 5; i++) {
        addBandSpan(stakeCoords[i][0], stakeCoords[i][1], stakeCoords[i + 1][0], stakeCoords[i + 1][1], 0.92);
        addBandSpan(stakeCoords[i][0], stakeCoords[i][1], stakeCoords[i + 1][0], stakeCoords[i + 1][1], 0.56);
      }
      for (let i = 6; i < 10; i++) {
        addBandSpan(stakeCoords[i][0], stakeCoords[i][1], stakeCoords[i + 1][0], stakeCoords[i + 1][1], 0.88);
      }
      flatterGroup.add(rtrG);
      registerCollider(rx, ry + 1.2, rz, 1.1, 2.4, 0.35, TOWER_ROTATION + 0.22);
    }

    // 2C. Real Dec 19 Lime-Green & Pastel-Blue Timber Reclining Lounger Benches (Liegebänke)
    //     on interlocking gray concrete-paver pads beside the Flatterweg & meadow paths (C0053/C0054/P1188335)!
    const loungerDefs = [
      { x: 26.5, z: 48.0, yaw: -0.62, cheekMat: limeCheekMat, twinMat: pastelBlueCheekMat },
      { x: 52.0, z: 22.0, yaw: -1.15, cheekMat: limeCheekMat, twinMat: pastelBlueCheekMat },
      { x: 96.0, z: -42.0, yaw: 0.72, cheekMat: pastelBlueCheekMat, twinMat: limeCheekMat },
      { x: 146.0, z: -122.0, yaw: -0.35, cheekMat: limeCheekMat, twinMat: null },
    ];
    for (const lg of loungerDefs) {
      const ly = sampleTerrainHeight(lg.x, lg.z);
      const lGroup = new THREE.Group();
      lGroup.position.set(lg.x, ly, lg.z);
      lGroup.rotation.y = lg.yaw;

      // Interlocking concrete paver pad flush with meadow grass
      addBox(lGroup, [lg.twinMat ? 4.8 : 2.9, 0.10, 2.75], [lg.twinMat ? 1.0 : 0, 0.05, 0], paverMat, null, false);

      const buildLounger = (ox, cheekMat) => {
        // Bold painted side cheeks (lime-green / pastel-blue!)
        for (const sx of [-0.74, 0.74]) {
          addBox(lGroup, [0.09, 0.56, 1.18], [ox + sx, 0.34, 0.14], cheekMat);
          addBox(lGroup, [0.09, 0.94, 0.54], [ox + sx, 0.62, -0.48], cheekMat, [-0.34, 0, 0]);
        }
        // Horizontal weathered-timber seat slats + reclined backrest slats
        for (let s = 0; s < 5; s++) {
          addBox(lGroup, [1.52, 0.055, 0.16], [ox, 0.44 + s * 0.015, 0.62 - s * 0.19], weatheredOakMat, [0.08, 0, 0]);
        }
        for (let b = 0; b < 5; b++) {
          addBox(lGroup, [1.52, 0.055, 0.16], [ox, 0.64 + b * 0.155, -0.32 - b * 0.068], weatheredOakMat, [-1.18, 0, 0]);
        }
      };

      buildLounger(0, lg.cheekMat);
      if (lg.twinMat) buildLounger(2.15, lg.twinMat);

      // Slender galvanized curved-hood Bremen park path lamp beside the paver pad (visible in C0054)
      const poleM = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.058, 4.15, 8), galvSteelMat);
      poleM.position.set(-1.75, 2.08, -1.15);
      poleM.castShadow = true;
      const lampCap = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.11, 10), darkSlateMat);
      lampCap.position.set(-1.75, 4.18, -1.15);
      const lampGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.11, 0.06, 10), floodlightLedMat);
      lampGlow.position.set(-1.75, 4.11, -1.15);
      lGroup.add(poleM, lampCap, lampGlow);

      flatterGroup.add(lGroup);
      registerGrassExclude(lg.x, lg.z, lg.twinMat ? 5.8 : 3.6, 3.6, lg.yaw);
      registerCollider(lg.x, ly + 0.55, lg.z, 1.6, 1.1, 1.35, lg.yaw);
    }

    // 2D. Authentic Bremen Meadow Molehills (Maulwurfshügel — Dec 19 green_lounger.jpg, galoppgarten.jpg & C0068!)
    //     Single lightweight InstancedMesh (faceted clod geo saves ~5k tris while adding authentic C0068 path-verge mounds)
    {
      const moleGeo = new THREE.DodecahedronGeometry(0.24, 0);
      moleGeo.scale(1.18, 0.52, 1.08);
      const molePos = [];
      const clusterCenters = [
        [20, -16], [42, 20], [88, -38], [156, -98], [176, -86],
        [-12, -46], [56, -68], [122, -74], [210, -45], [312, 52],
        [26, 35], [37, 29], [46, 20], [19, 27],
      ];
      for (let c = 0; c < clusterCenters.length; c++) {
        const [cx, cz] = clusterCenters[c];
        const count = 8 + Math.floor(seededRandom(c, 401) * 4);
        for (let k = 0; k < count; k++) {
          const idx = c * 20 + k;
          const ang = seededRandom(idx, 402) * Math.PI * 2;
          const rad = 2.0 + seededRandom(idx, 403) * 14.0;
          const mx = cx + Math.cos(ang) * rad;
          const mz = cz + Math.sin(ang) * rad;
          const my = sampleTerrainHeight(mx, mz);
          if (my < -0.5) continue;
          molePos.push([mx, my, mz, 0.72 + seededRandom(idx, 404) * 0.65, seededRandom(idx, 405) * Math.PI * 2]);
        }
      }
      if (molePos.length > 0) {
        const moleInst = new THREE.InstancedMesh(moleGeo, darkEarthMoundMat, molePos.length);
        moleInst.name = 'Bremen Meadow Molehills (Maulwurfshügel)';
        moleInst.castShadow = false;
        moleInst.receiveShadow = true;
        const mDummy = new THREE.Object3D();
        molePos.forEach(([mx, my, mz, sc, rot], idx) => {
          mDummy.position.set(mx, my + 0.04 * sc, mz);
          mDummy.rotation.set(0, rot, 0);
          mDummy.scale.set(sc, sc * 0.85, sc);
          mDummy.updateMatrix();
          moleInst.setMatrixAt(idx, mDummy.matrix);
        });
        moleInst.instanceMatrix.needsUpdate = true;
        flatterGroup.add(moleInst);
      }
    }

    // 2E. Documentary C0068 Flatterweg Curve & C0058 Ostsee Architectural/Ground Details (field-to-world)
    //     Tilted dark-grey Bremen park trash bin at (25.6, 32.8), galvanized Bremen park path lamp at (22.8, 25.4),
    //     low rustic timber paddock posts, and delicate dried winter weed stalks.
    //     (Hero Scots Pine, Ostsee conifers, winter birches & olive oak are placed as real botanical GLBs in nature.js!)
    {
      const docGroup = new THREE.Group();
      docGroup.name = 'Documentary C0068 Flatterweg & C0058 Ostsee Props';
      flatterGroup.add(docGroup);

      const dryWeedMat = createWorldPbrMaterial('wood_weathered', 0x5c5142, { tileMeters: 0.8, normalStrength: 0.85 });
      applyWeatherToWorldMat(dryWeedMat, { rainDarken: 0.24, wetRoughMin: 0.36, snowScale: 0.55 });

      // A. Tilted Dark-Grey Bremen Pole-Mounted Park Trash Bin (Mülleimer) on the inner grass curve of P225 (C0068!)
      {
        const bx = 22.8;
        const bz = 34.4;
        const by = sampleTerrainHeight(bx, bz);
        const bg = new THREE.Group();
        bg.position.set(bx, by - 0.04, bz);
        bg.rotation.set(0.03, 0.45, 0.165); // Distinctive real ~9.5 deg lean toward the grass!
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 1.12, 6), darkSteelMat);
        post.position.set(0, 0.56, 0);
        post.castShadow = true;
        addBox(bg, [0.36, 0.62, 0.28], [0, 0.86, 0.12], charcoalWagonMat);
        addBox(bg, [0.39, 0.06, 0.31], [0, 1.24, 0.11], charcoalWagonMat, [-0.14, 0, 0]);
        addBox(bg, [0.32, 0.10, 0.04], [0, 1.18, 0.24], darkSteelMat);
        bg.add(post);
        docGroup.add(bg);
        registerCollider(bx, by + 0.6, bz, 0.45, 1.2, 0.45, 0);
      }

      // B. Slender Galvanized Bremen Park Path Lamp on the right grass verge of the P225 bend (C0068!)
      {
        const lx = 26.2;
        const lz = 25.0;
        const ly = sampleTerrainHeight(lx, lz);
        const lg = new THREE.Group();
        lg.position.set(lx, ly - 0.04, lz);
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.062, 4.35, 8), galvSteelMat);
        mast.position.y = 2.18;
        mast.castShadow = true;
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.052, 0.18, 8), galvSteelMat);
        collar.position.y = 4.28;
        const saucer = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.10, 10), darkSlateMat);
        saucer.position.y = 4.44;
        const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.09, 0.08, 8), floodlightLedMat);
        glow.position.y = 4.36;
        lg.add(mast, collar, saucer, glow);
        docGroup.add(lg);
        registerCollider(lx, ly + 2.0, lz, 0.25, 4.0, 0.25, 0);
      }

      // C. Low Rustic Timber Paddock Fence Posts behind the P225 curve (organic height/lean variation, no cloned poles!)
      const paddockPostCoords = [
        [3.0, 44.0], [7.5, 40.5], [12.0, 38.0], [16.5, 36.2], [20.5, 35.4],
        [4.5, 52.5], [9.5, 49.5], [15.5, 47.0], [22.0, 45.2], [28.5, 44.0],
      ];
      paddockPostCoords.forEach(([fx, fz], pi) => {
        const fy = sampleTerrainHeight(fx, fz);
        const postH = 0.74 + seededRandom(pi, 641) * 0.22;
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.060, postH, 6), weatheredOakMat);
        p.position.set(fx, fy + postH * 0.44, fz);
        p.rotation.set((seededRandom(pi, 642) - 0.5) * 0.08, seededRandom(pi, 643) * Math.PI, (seededRandom(pi, 644) - 0.5) * 0.08);
        p.castShadow = false;
        docGroup.add(p);
      });

      // Solid trunk collider for Hero Scots Pine placed as real botanical GLB in nature.js at (26.2, 42.8)
      registerCollider(26.2, sampleTerrainHeight(26.2, 42.8) + 2.5, 42.8, 0.95, 5.0, 0.95, 0);
    }

    // Real OSM Infield Perimeter Timber/Wire Fences (hedges[0] & hedges[9] in site-nature.json!)
    const fencePosts = [];
    const fenceRails = [];
    for (const h of natureData?.hedges || []) {
      if (h.kind !== 'fence' || !h.points || h.points.length < 15) continue;
      const pts = h.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[i + 1];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        if (segLen < 1.0) continue;
        const steps = Math.max(1, Math.round(segLen / 4.2));
        const yaw = -Math.atan2(z1 - z0, x1 - x0);
        for (let s = 0; s < steps; s++) {
          const ax = x0 + ((x1 - x0) * s) / steps;
          const az = z0 + ((z1 - z0) * s) / steps;
          const bx = x0 + ((x1 - x0) * (s + 1)) / steps;
          const bz = z0 + ((z1 - z0) * (s + 1)) / steps;
          const mx = (ax + bx) * 0.5;
          const mz = (az + bz) * 0.5;
          // Leave clean pedestrian openings where the Flatterweg crosses!
          if (Math.hypot(mx - 125, mz - 122) < 9 || Math.hypot(mx - 150, mz + 140) < 11) continue;
          const len = Math.hypot(bx - ax, bz - az);
          const ha = sampleTerrainHeight(ax, az);
          const hm = sampleTerrainHeight(mx, mz);
          fencePosts.push({ x: ax, y: ha + 0.62, z: az, yaw });
          fenceRails.push({ x: mx, y: hm + 1.08, z: mz, len: len + 0.04, yaw });
          fenceRails.push({ x: mx, y: hm + 0.58, z: mz, len: len + 0.04, yaw });
          // Solid fence collider per visible span (preserving Flatterweg pedestrian openings; vaultable with Space!)
          registerCollider(mx, hm + 0.59, mz, len + 0.06, 1.18, 0.16, yaw, { vaultable: true });
        }
      }
    }
    if (fencePosts.length > 0) {
      const dummy = new THREE.Object3D();
      const postInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.055, 0.065, 1.24, 6), weatheredOakMat, fencePosts.length);
      fencePosts.forEach((p, idx) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        postInst.setMatrixAt(idx, dummy.matrix);
      });
      postInst.instanceMatrix.needsUpdate = true;
      postInst.castShadow = true;
      postInst.receiveShadow = true;

      const railInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.06, 0.045), darkTimberMat, fenceRails.length);
      fenceRails.forEach((r, idx) => {
        dummy.position.set(r.x, r.y, r.z);
        dummy.rotation.set(0, r.yaw, 0);
        dummy.scale.set(r.len, 1, 1);
        dummy.updateMatrix();
        railInst.setMatrixAt(idx, dummy.matrix);
      });
      railInst.instanceMatrix.needsUpdate = true;
      flatterGroup.add(postInst, railInst);
    }
    elementGroupsCount++;
  }

  // =========================================================================
  // 3. GALOPPGARTEN (SPORTGARTEN E.V.) ALONG NORTH FLATTERWEG (x=158..198, z=-148..-118)
  //    Zirkuswagen, Verleih-Container, fenced Soccercourt & BMX/Skate ramp
  // =========================================================================
  {
    const ggGroup = new THREE.Group();
    ggGroup.name = 'GaloppGarten · Sportgarten e.V.';
    root.add(ggGroup);

    // 3A. Iconic Wooden Circus Wagon (Zirkuswagen) in the open GaloppGarten infield clearing beside the north Flatterweg
    {
      const wx = 183.5;
      const wz = -104.0;
      const wy = sampleTerrainHeight(wx, wz);
      const yaw = -0.18;
      const wg = new THREE.Group();
      wg.name = 'GaloppGarten Zirkuswagen';
      wg.position.set(wx, wy, wz);
      wg.rotation.y = yaw;

      // Steel undercarriage chassis & 4 iron-rimmed spoke wheels
      addBox(wg, [7.6, 0.24, 2.35], [0, 0.78, 0], darkSteelMat);
      for (const lx of [-2.45, 2.45]) {
        for (const lz of [-1.18, 1.18]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.14, 16), darkSteelMat);
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(lx, 0.46, lz);
          wheel.castShadow = true;
          wg.add(wheel);
          const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.16, 12), wagonOchreMat);
          rim.rotation.x = Math.PI / 2;
          rim.position.set(lx, 0.46, lz);
          wg.add(rim);
        }
      }
      // Painted charcoal timber cabin body + crimson framing pilasters (exact Dec 19 galoppgarten.jpg!)
      addBox(wg, [7.8, 2.22, 2.52], [0, 2.0, 0], charcoalWagonMat);
      for (const cx of [-3.86, 0, 3.86]) {
        for (const cz of [-1.24, 1.24]) {
          addBox(wg, [0.14, 2.26, 0.14], [cx, 2.0, cz], redPaintMat);
        }
      }
      // Subtle colorful mural art panels & green info poster on the dark Zirkuswagen flank
      addBox(wg, [1.45, 1.15, 0.04], [-1.35, 1.72, 1.28], wagonTealMat, null, false);
      addBox(wg, [0.88, 1.22, 0.04], [2.75, 1.92, 1.28], sportGreenMat, null, false);
      // Signature symmetrical arched barrel roof crown (+X -> +Y under rotation.z = PI/2)
      const barrelRoof = new THREE.Mesh(
        new THREE.CylinderGeometry(1.52, 1.52, 8.35, 16, 1, false, Math.PI * 0.14, Math.PI * 0.72),
        darkSlateMat
      );
      barrelRoof.rotation.z = Math.PI / 2;
      barrelRoof.position.set(0, 2.36, 0);
      barrelRoof.castShadow = true;
      wg.add(barrelRoof);
      // Warm evening windows with crimson frames + chimney pipe
      for (const fx of [-2.1, 0.2, 2.2]) {
        addBox(wg, [0.92, 0.88, 0.08], [fx, 2.15, 1.28], redPaintMat);
        addBox(wg, [0.76, 0.72, 0.09], [fx, 2.15, 1.29], warmCabinWindowMat, null, false);
        addBox(wg, [0.92, 0.88, 0.08], [fx, 2.15, -1.28], redPaintMat);
        addBox(wg, [0.76, 0.72, 0.09], [fx, 2.15, -1.29], warmCabinWindowMat, null, false);
      }
      const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.95, 8), darkSteelMat);
      chimney.position.set(-2.6, 4.25, 0.55);
      wg.add(chimney);
      // Rear/side wooden entrance steps + iconic raised open-frame wooden canopy with white pitched roof (galoppgarten.jpg!)
      addBox(wg, [1.15, 0.14, 0.95], [4.35, 0.90, 0], larchWoodMat);
      for (let st = 0; st < 4; st++) {
        addBox(wg, [0.28, 0.12, 0.90], [4.95 + st * 0.26, 0.72 - st * 0.21, 0], larchWoodMat);
      }
      addBox(wg, [3.2, 0.14, 2.1], [-2.2, 1.02, 2.55], weatheredOakMat);
      for (const px of [-3.65, -0.75]) {
        for (const pz of [1.62, 3.48]) {
          addBox(wg, [0.10, 2.25, 0.10], [px, 1.12, pz], larchWoodMat);
        }
      }
      addBox(wg, [3.55, 0.08, 1.38], [-2.2, 2.55, 2.05], whitePaintMat, [-0.52, 0, 0]);
      addBox(wg, [3.55, 0.08, 1.38], [-2.2, 2.55, 3.05], whitePaintMat, [0.52, 0, 0]);

      ggGroup.add(wg);
      registerGrassExclude(wx, wz, 10.5, 6.2, yaw);
      registerCollider(wx, wy + 1.8, wz, 8.2, 3.6, 2.9, yaw);
    }

    // 3B. Sportgarten Cobalt-Blue 20ft Corrugated Rental Container (Dec 19 galoppgarten.jpg!) at (186.5, -96.0)
    {
      const cx = 186.5;
      const cz = -96.0;
      const cy = sampleTerrainHeight(cx, cz);
      const yaw = -0.18;
      const cg = new THREE.Group();
      cg.name = 'Sportgarten Verleih-Container';
      cg.position.set(cx, cy, cz);
      cg.rotation.y = yaw;
      addBox(cg, [6.06, 2.58, 2.44], [0, 1.29, 0], cobaltContainerMat);
      // Corrugated vertical steel ribs along sides + galvanized vertical door locking bars
      for (let i = -9; i <= 9; i++) {
        addBox(cg, [0.07, 2.32, 2.52], [i * 0.30, 1.29, 0], cobaltContainerMat, null, false);
      }
      for (const lx of [-2.4, -0.9, 0.9, 2.4]) {
        addBox(cg, [0.04, 2.42, 0.05], [lx, 1.29, 1.26], galvSteelMat, null, false);
      }
      const ggSignTex = makeSignTexture({
        width: 512,
        height: 160,
        bg: '#163f2a',
        border: '#f0cc52',
        kicker: 'SPORTGARTEN E.V. · GALOP DE PORC',
        title: 'GALOPPGARTEN',
        subtitle: 'Soccercourt · BMX · Bewegungspark',
      });
      const ggSignMat = new THREE.MeshStandardNodeMaterial({ map: ggSignTex, roughness: 0.48 });
      const signFace = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.35), ggSignMat);
      signFace.position.set(0, 1.55, 1.28);
      cg.add(signFace);
      const signFaceBack = signFace.clone();
      signFaceBack.rotation.y = Math.PI;
      signFaceBack.position.z = -1.28;
      cg.add(signFaceBack);

      ggGroup.add(cg);
      registerGrassExclude(cx, cz, 7.2, 3.6, yaw);
      registerCollider(cx, cy + 1.3, cz, 6.2, 2.6, 2.6, yaw);
    }

    // 3C. Fenced Mini-Soccer Court (Soccercourt / Käfig, 14m x 9m) at (168.0, -96.0)
    {
      const sx = 168.0;
      const sz = -96.0;
      const sy = sampleTerrainHeight(sx, sz);
      const yaw = -0.18;
      const scg = new THREE.Group();
      scg.name = 'GaloppGarten Soccercourt';
      scg.position.set(sx, sy, sz);
      scg.rotation.y = yaw;

      // Striped artificial turf pitch with crisp white court lines
      const pitchCanvas = document.createElement('canvas');
      pitchCanvas.width = 512;
      pitchCanvas.height = 320;
      const pctx = pitchCanvas.getContext('2d');
      for (let s = 0; s < 8; s++) {
        pctx.fillStyle = s % 2 === 0 ? '#2b6b36' : '#337a3f';
        pctx.fillRect(s * 64, 0, 64, 320);
      }
      pctx.strokeStyle = 'rgba(245, 245, 240, 0.88)';
      pctx.lineWidth = 5;
      pctx.strokeRect(18, 18, 476, 284);
      pctx.beginPath();
      pctx.moveTo(256, 18);
      pctx.lineTo(256, 302);
      pctx.stroke();
      pctx.beginPath();
      pctx.arc(256, 160, 46, 0, Math.PI * 2);
      pctx.stroke();
      pctx.strokeRect(18, 92, 62, 136);
      pctx.strokeRect(432, 92, 62, 136);
      const pitchTex = new THREE.CanvasTexture(pitchCanvas);
      pitchTex.colorSpace = THREE.SRGBColorSpace;
      const pitchMat = new THREE.MeshStandardNodeMaterial({
        map: pitchTex,
        roughness: 0.86,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      pitchMat.colorNode = Fn(() => {
        const wetCol = texture(pitchTex, uv()).rgb.mul(float(1.0).sub(evalPorousDamp().mul(0.24)));
        return mix(wetCol, vec3(0.78, 0.83, 0.89), evalSnowDust(float(0.76)));
      })();
      pitchMat.roughnessNode = Fn(() => {
        const wetRough = mix(float(0.86), float(0.34), evalPorousDamp().mul(0.85));
        return mix(wetRough, float(0.74), evalSnowDust(float(0.76)));
      })();
      const pitchMesh = createTerrainConformingRect(
        sx,
        sz,
        14.0,
        9.0,
        yaw,
        0.09,
        pitchMat,
        6,
        4
      );
      ggGroup.add(pitchMesh);

      // Timber kickboards (1.05 m high) + galvanized posts + upper mesh ball-stop netting (leaving a south entry gap!)
      const halfL = 7.0;
      const halfW = 4.5;
      addBox(scg, [14.0, 1.05, 0.14], [0, 0.56, -halfW], larchWoodMat);
      addBox(scg, [5.6, 1.05, 0.14], [-4.2, 0.56, halfW], larchWoodMat);
      addBox(scg, [5.6, 1.05, 0.14], [4.2, 0.56, halfW], larchWoodMat); // 2.8m center doorway open!
      addBox(scg, [0.14, 1.05, 9.0], [-halfL, 0.56, 0], larchWoodMat);
      addBox(scg, [0.14, 1.05, 9.0], [halfL, 0.56, 0], larchWoodMat);

      // Upper wire mesh ball-catch walls (2.85 m total height) + steel corner/side posts
      const netNorth = new THREE.Mesh(new THREE.PlaneGeometry(14.0, 1.8), highNetMat);
      netNorth.position.set(0, 1.98, -halfW);
      scg.add(netNorth);
      for (const ex of [-halfL, halfL]) {
        const netEnd = new THREE.Mesh(new THREE.PlaneGeometry(9.0, 1.8), highNetMat);
        netEnd.rotation.y = Math.PI / 2;
        netEnd.position.set(ex, 1.98, 0);
        scg.add(netEnd);
      }
      for (let i = -3; i <= 3; i++) {
        addBox(scg, [0.08, 2.95, 0.08], [i * 2.33, 1.48, -halfW], galvSteelMat);
        if (i !== 0) addBox(scg, [0.08, 2.95, 0.08], [i * 2.33, 1.48, halfW], galvSteelMat);
      }
      // Twin white steel mini-goals at east & west ends
      for (const side of [-1, 1]) {
        const gx = side * (halfL - 0.55);
        addBox(scg, [0.08, 1.55, 0.08], [gx, 0.82, -1.25], whitePaintMat);
        addBox(scg, [0.08, 1.55, 0.08], [gx, 0.82, 1.25], whitePaintMat);
        addBox(scg, [0.08, 0.08, 2.58], [gx, 1.58, 0], whitePaintMat);
        const goalNet = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 1.5), highNetMat);
        goalNet.rotation.y = Math.PI / 2;
        goalNet.position.set(gx + side * 0.42, 0.82, 0);
        scg.add(goalNet);
      }

      ggGroup.add(scg);
      registerGrassExclude(sx, sz, 15.6, 10.6, yaw);
      // Perimeter colliders keeping center doorway open so player can walk inside the Soccercourt!
      const cY = Math.cos(yaw);
      const sY = Math.sin(yaw);
      const scLocal = (lx, lz) => [sx + lx * cY + lz * sY, sz - lx * sY + lz * cY];
      const [nx, nz] = scLocal(0, -halfW);
      registerCollider(nx, sy + 1.4, nz, 14.2, 2.8, 0.35, yaw);
      const [wx1, wz1] = scLocal(-halfL, 0);
      registerCollider(wx1, sy + 1.4, wz1, 0.35, 2.8, 9.2, yaw);
      const [ex1, ez1] = scLocal(halfL, 0);
      registerCollider(ex1, sy + 1.4, ez1, 0.35, 2.8, 9.2, yaw);
    }

    // 3D. Mobile Wooden BMX / Skate Ramp + Slackline Posts + Picnic Bench at (174.0, -83.5)
    {
      const rx = 174.0;
      const rz = -83.5;
      const ry = sampleTerrainHeight(rx, rz);
      const yaw = 0.25;
      const rg = new THREE.Group();
      rg.position.set(rx, ry, rz);
      rg.rotation.y = yaw;
      // Double-sided timber BMX/skate funbox / mini-ramp
      addBox(rg, [2.4, 0.95, 2.6], [0, 0.48, 0], larchWoodMat);
      addBox(rg, [2.4, 0.14, 2.4], [0, 0.48, 2.2], weatheredOakMat, [0.42, 0, 0]);
      addBox(rg, [2.4, 0.14, 2.4], [0, 0.48, -2.2], weatheredOakMat, [-0.42, 0, 0]);
      // Slackline pair of anchored timber posts + taut nylon line
      addBox(rg, [0.16, 1.35, 0.16], [5.2, 0.68, -2.0], darkTimberMat);
      addBox(rg, [0.16, 1.35, 0.16], [5.2, 0.68, 4.8], darkTimberMat);
      addBox(rg, [0.05, 0.02, 6.8], [5.2, 0.65, 1.4], wagonOchreMat, null, false);
      ggGroup.add(rg);
      registerGrassExclude(rx, rz, 4.5, 8.2, yaw);
      registerCollider(rx, ry + 0.5, rz, 2.6, 1.0, 6.4, yaw);
    }
    elementGroupsCount++;
  }

  // =========================================================================
  // 4. DRAUSSENSCHULE ("SCHULE AM SEE" — OBERSCHULE SEBALDSBRÜCK) AT EASTERN LAKE
  //    Exact 2025 DOP10 locations: cabin (378, 91), shed/bauwagen (398, 113),
  //    GemüseAckerdemie Schulgarten (315, 29), and Ostsee wooden jetty (472, 80)
  // =========================================================================
  {
    const dsGroup = new THREE.Group();
    dsGroup.name = 'Draußenschule · Oberschule Sebaldsbrück (Ostsee)';
    root.add(dsGroup);

    // 4A. Lakeside Timber Classroom Cabin (Schule am See) at exact 2025 orthophoto spot (378.0, 91.0)
    {
      const cx = 378.0;
      const cz = 91.0;
      const cy = sampleTerrainHeight(cx, cz);
      const yaw = -0.52; // Facing northeast across the Ostsee lake!
      const cg = new THREE.Group();
      cg.name = 'Draußenschule Timber Classroom Cabin';
      cg.position.set(cx, cy, cz);
      cg.rotation.y = yaw;

      // Raised timber deck platform + wooden cabin walls + overhanging gabled slate roof
      addBox(cg, [8.6, 0.28, 7.2], [0, 0.14, 0.5], weatheredOakMat);
      addBox(cg, [7.8, 2.75, 5.2], [0, 1.65, -0.35], larchWoodMat);
      // Gable roof slopes + porch posts
      addBox(cg, [8.8, 0.16, 4.2], [0, 3.68, -1.78], darkSlateMat, [-0.34, 0, 0]);
      addBox(cg, [8.8, 0.16, 4.5], [0, 3.62, 1.65], darkSlateMat, [0.34, 0, 0]);
      for (const px of [-3.9, 0, 3.9]) {
        addBox(cg, [0.15, 2.85, 0.15], [px, 1.68, 3.55], darkTimberMat);
      }
      // Framed cabin windows (warm evening glow on front + both side walls) + wooden door
      for (const wx of [-2.4, 2.4]) {
        addBox(cg, [1.35, 1.12, 0.10], [wx, 1.85, 2.28], whitePaintMat);
        addBox(cg, [1.18, 0.96, 0.12], [wx, 1.85, 2.29], warmCabinWindowMat, null, false);
      }
      for (const sideX of [-3.92, 3.92]) {
        addBox(cg, [0.10, 1.12, 1.65], [sideX, 1.85, -0.35], whitePaintMat);
        addBox(cg, [0.12, 0.96, 1.48], [sideX, 1.85, -0.35], warmCabinWindowMat, null, false);
      }
      addBox(cg, [1.15, 2.15, 0.12], [0, 1.35, 2.28], darkTimberMat);

      // Outdoor Blackboard Easel on the covered porch + Circular Log-Stool Sitzkreis & Fire-Ring beside cabin!
      addBox(cg, [1.35, 0.92, 0.06], [-2.8, 1.45, 3.15], darkSlateMat);
      addBox(cg, [1.45, 0.08, 0.10], [-2.8, 1.92, 3.15], larchWoodMat);
      addBox(cg, [1.45, 0.08, 0.10], [-2.8, 0.98, 3.15], larchWoodMat);

      // Circular outdoor learning circle (Sitzkreis — 10 weathered timber stools cleanly outside porch deck!)
      const ringCenter = new THREE.Vector3(8.5, 0, 2.4);
      const cobbleMat = new THREE.MeshStandardNodeMaterial({ color: 0x5c605c, roughness: 0.94 });
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.46, 10), weatheredOakMat);
        stool.position.set(ringCenter.x + Math.cos(a) * 3.0, 0.23, ringCenter.z + Math.sin(a) * 3.0);
        stool.castShadow = true;
        cg.add(stool);
      }
      for (let s = 0; s < 12; s++) {
        const a = (s / 12) * Math.PI * 2;
        const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), cobbleMat);
        stone.scale.set(1.1, 0.52, 0.95);
        stone.position.set(ringCenter.x + Math.cos(a) * 0.76, 0.08, ringCenter.z + Math.sin(a) * 0.76);
        stone.rotation.y = s * 0.7;
        cg.add(stone);
      }
      const ashBed = new THREE.Mesh(new THREE.CircleGeometry(0.62, 12), darkSlateMat);
      ashBed.rotation.x = -Math.PI / 2;
      ashBed.position.set(ringCenter.x, 0.05, ringCenter.z);
      cg.add(ashBed);

      dsGroup.add(cg);
      registerGrassExclude(cx, cz, 10.5, 9.0, yaw);
      registerCollider(cx, cy + 1.8, cz, 8.2, 3.6, 5.6, yaw);
    }

    // 4A2. Real Dec 19 "SCHULGELÄNDE der Oberschule Sebaldsbrück" Wooden Gate + Official "Schulgebiet" Pole Sign (schul_gate.jpg!)
    {
      const gx = 368.5;
      const gz = 93.0;
      const gy = sampleTerrainHeight(gx, gz);
      const yaw = -0.52;
      const gateG = new THREE.Group();
      gateG.name = 'Schulgelände Oberschule Sebaldsbrück Entry Gate';
      gateG.position.set(gx, gy, gz);
      gateG.rotation.y = yaw;

      // Rustic 3-plank horizontal weathered oak fence with hand-painted top sign plank
      for (const px of [-1.45, 1.45]) {
        addBox(gateG, [0.15, 1.32, 0.15], [px, 0.66, 0], weatheredOakMat);
      }
      addBox(gateG, [3.15, 0.24, 0.06], [0, 0.36, 0.08], weatheredOakMat);
      addBox(gateG, [3.15, 0.24, 0.06], [0, 0.72, 0.08], weatheredOakMat);
      const plankMat = new THREE.MeshStandardNodeMaterial({ map: makeSchulgelaendePlankTexture(), roughness: 0.86 });
      const signPlank = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.34, 0.06), [
        weatheredOakMat, weatheredOakMat, weatheredOakMat, weatheredOakMat, plankMat, plankMat,
      ]);
      signPlank.position.set(0, 1.12, 0.09);
      signPlank.castShadow = true;
      gateG.add(signPlank);

      // Official white metal "Schulgebiet" German warning pole sign standing right behind the timber gate
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 2.78, 8), galvSteelMat);
      pole.position.set(0.18, 1.39, -0.18);
      pole.castShadow = true;
      const metalSignMat = new THREE.MeshStandardNodeMaterial({ map: makeSchulgebietPoleSignTexture(), roughness: 0.38 });
      const metalSign = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.96, 0.03), [
        galvSteelMat, galvSteelMat, galvSteelMat, galvSteelMat, metalSignMat, whitePaintMat,
      ]);
      metalSign.position.set(0.18, 2.38, -0.16);
      metalSign.castShadow = true;
      gateG.add(pole, metalSign);

      dsGroup.add(gateG);
      registerCollider(gx, gy + 0.68, gz, 3.2, 1.36, 0.35, yaw, { vaultable: true });
    }

    // 4B. School Tool Shed & Rainwater Barrels at exact 2025 orthophoto spot (398.0, 113.0)
    {
      const sx = 398.0;
      const sz = 113.0;
      const sy = sampleTerrainHeight(sx, sz);
      const sg = new THREE.Group();
      sg.position.set(sx, sy, sz);
      sg.rotation.y = 0.15;
      addBox(sg, [4.6, 2.35, 3.2], [0, 1.18, 0], weatheredOakMat);
      addBox(sg, [5.1, 0.14, 3.7], [0, 2.45, 0], darkSlateMat, [0.14, 0, 0]);
      // Twin blue rainwater collection barrels (Regentonnen)
      for (const bz of [-0.65, 0.55]) {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.34, 0.96, 12), bluePaintMat);
        barrel.position.set(2.75, 0.48, bz);
        barrel.castShadow = true;
        sg.add(barrel);
      }
      dsGroup.add(sg);
      registerCollider(sx, sy + 1.2, sz, 4.8, 2.4, 3.4, 0.15);
    }

    // 4C. GemüseAckerdemie School Vegetable Garden (Schulgarten) at exact 2025 DOP10 plot (315.0, 29.0)!
    {
      const gx = 315.0;
      const gz = 29.0;
      const gy = sampleTerrainHeight(gx, gz);
      const yaw = -0.26;
      const gg = new THREE.Group();
      gg.name = 'Draußenschule GemüseAckerdemie Schulgarten';
      gg.position.set(gx, gy, gz);
      gg.rotation.y = yaw;

      // Broad tilled dark-earth vegetable garden patch (38 m x 22 m conforming flush to DGM1 terrain!)
      const soilPad = createTerrainConformingRect(gx, gz, 38.0, 22.0, yaw, 0.06, richSoilMat, 12, 8);
      dsGroup.add(soilPad);

      const gCos = Math.cos(yaw);
      const gSin = Math.sin(yaw);
      const gardenDy = (lx, lz) => sampleTerrainHeight(gx + lx * gCos + lz * gSin, gz - lx * gSin + lz * gCos) - gy;

      // 9 parallel tilled vegetable mounds with lush green crop foliage rows (terrain-snapped!)
      for (let r = -4; r <= 4; r++) {
        const rz = r * 2.15;
        const dy = gardenDy(-5.5, rz);
        addBox(gg, [22.0, 0.16, 0.92], [-5.5, dy + 0.10, rz], richSoilMat, null, false);
        addBox(gg, [21.2, 0.24, 0.56], [-5.5, dy + 0.24, rz], cropGreenMat, null, false);
      }

      // 6 Larch-Timber Raised Vegetable Beds (Hochbeete) on east half of garden
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 2; col++) {
          const bx = 9.2 + col * 4.2;
          const bz = -5.5 + row * 4.8;
          const dy = gardenDy(bx, bz);
          addBox(gg, [3.1, 0.78, 1.35], [bx, dy + 0.39, bz], larchWoodMat);
          addBox(gg, [2.9, 0.12, 1.15], [bx, dy + 0.76, bz], richSoilMat, null, false);
          addBox(gg, [2.6, 0.22, 0.85], [bx, dy + 0.88, bz], cropGreenMat, null, false);
        }
      }

      // Translucent arched Polytunnel Greenhouse (Folientunnel, 7.2 m x 3.3 m, clear of all 6 raised beds!)
      const tunnelDy = gardenDy(12.2, 8.2);
      const tunnel = new THREE.Mesh(
        new THREE.CylinderGeometry(1.65, 1.65, 7.2, 14, 1, true, Math.PI * 0.0, Math.PI),
        polyTunnelMat
      );
      tunnel.rotation.z = Math.PI / 2;
      tunnel.position.set(12.2, tunnelDy + 0.05, 8.2);
      gg.add(tunnel);
      for (let h = -2; h <= 2; h++) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(1.65, 0.032, 6, 16, Math.PI), galvSteelMat);
        rib.rotation.y = Math.PI / 2;
        rib.position.set(12.2 + h * 1.75, tunnelDy + 0.05, 8.2);
        gg.add(rib);
      }

      // Wooden "Draußenschule · Oberschule Sebaldsbrück" Garden Signpost
      const dsSignTex = makeSignTexture({
        width: 512,
        height: 256,
        bg: '#233322',
        border: '#c7aa63',
        kicker: 'OBERSCHULE SEBALDSBRÜCK · SCHULE AM SEE',
        title: 'DRAUSSENSCHULE',
        subtitle: 'GemüseAckerdemie · Natur & Handwerk',
      });
      const dsSignMat = new THREE.MeshStandardNodeMaterial({ map: dsSignTex, roughness: 0.5 });
      addBox(gg, [0.10, 1.85, 0.10], [18.5, 0.92, -9.8], larchWoodMat);
      addBox(gg, [0.10, 1.85, 0.10], [20.1, 0.92, -9.8], larchWoodMat);
      const dsBoard = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.86, 0.06), [
        larchWoodMat, larchWoodMat, larchWoodMat, larchWoodMat, dsSignMat, dsSignMat,
      ]);
      dsBoard.position.set(19.3, 1.48, -9.8);
      gg.add(dsBoard);

      dsGroup.add(gg);
      registerGrassExclude(gx, gz, 41.0, 25.0, yaw);
    }

    // 4D. Walkable Wooden Observation Pier (Holzsteg am Ostsee) at exact east-bank spot (478.2, 78.5)!
    {
      const bankX = 478.2;
      const bankZ = 78.5;
      const bankY = sampleTerrainHeight(bankX, bankZ);
      const deckY = bankY + 0.34;
      const pierLen = 9.0;
      const pierW = 2.55;
      const pg = new THREE.Group();
      pg.name = 'Ostsee Wooden Observation Jetty (Holzsteg)';
      pg.position.set(bankX - pierLen * 0.5, deckY, bankZ);
      // Individual weathered oak planks + timber pilings extending down into lakebed + connected handrail posts
      addBox(pg, [pierLen, 0.12, pierW], [0, 0, 0], weatheredOakMat);
      for (let i = 0; i < 4; i++) {
        const px = -pierLen * 0.44 + (pierLen * 0.88 * i) / 3;
        // North pilings extend cleanly up into the handrail (y = 0.98); south bollards rise 0.48 m as mooring posts
        const northPiling = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.115, 2.65, 8), darkTimberMat);
        northPiling.position.set(px, -0.34, -1.08);
        northPiling.castShadow = true;
        pg.add(northPiling);
        const southPiling = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.115, 2.15, 8), darkTimberMat);
        southPiling.position.set(px, -0.59, 1.08);
        southPiling.castShadow = true;
        pg.add(southPiling);
      }
      // Solid connected top & mid handrails along north edge + bench overlooking the water at the lakeward tip
      addBox(pg, [pierLen - 0.85, 0.08, 0.09], [0, 0.96, -1.08], larchWoodMat);
      addBox(pg, [pierLen - 0.85, 0.06, 0.07], [0, 0.52, -1.08], larchWoodMat);
      addBox(pg, [0.46, 0.08, 1.85], [-pierLen * 0.5 + 0.55, 0.46, 0], larchWoodMat);
      dsGroup.add(pg);
      // Walkable deck collider so visitors can literally stroll out onto the Ostsee jetty!
      registerCollider(bankX - pierLen * 0.5, deckY - 0.04, bankZ, pierLen, 0.18, pierW, 0);
    }
    elementGroupsCount++;
  }

  // =========================================================================
  // 5. BOGENERFAHRUNG (TRADITIONAL LONGBOW ARCHERY RANGE — NORTH EAST INFIELD)
  //    Strictly inside the inner oval rail just north of the Ostsee lake (408, -46)
  // =========================================================================
  {
    const archGroup = new THREE.Group();
    archGroup.name = 'BogenErfahrung · Traditional Longbow Archery Range';
    root.add(archGroup);

    const cx = 408.0;
    const cz = -46.0;
    const cy = sampleTerrainHeight(cx, cz);
    const yaw = 0.24;
    const ag = new THREE.Group();
    ag.position.set(cx, cy, cz);
    ag.rotation.y = yaw;

    const targetTex = makeArcheryTargetTexture();
    const targetFaceMat = new THREE.MeshStandardNodeMaterial({ map: targetTex, roughness: 0.72 });
    const strawMat = new THREE.MeshStandardNodeMaterial({ color: 0xc2a35c, roughness: 0.96 });

    // 4 Straw-Bale / Foam Target Butts on Wooden A-Frame Tripods with lodged wooden arrows!
    for (let i = 0; i < 4; i++) {
      const tx = -7.5 + i * 5.0;
      const tz = -5.5;
      const tg = new THREE.Group();
      tg.position.set(tx, 0, tz);
      // Wooden A-frame tripod stand
      addBox(tg, [0.09, 1.95, 0.09], [-0.46, 0.94, 0], larchWoodMat, [0.12, 0, -0.18]);
      addBox(tg, [0.09, 1.95, 0.09], [0.46, 0.94, 0], larchWoodMat, [0.12, 0, 0.18]);
      addBox(tg, [0.09, 1.98, 0.09], [0, 0.92, -0.58], larchWoodMat, [-0.36, 0, 0]);
      // Thick circular straw target boss + crisp 5-ring target face
      const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.24, 20), [strawMat, targetFaceMat, strawMat]);
      boss.rotation.x = Math.PI / 2 - 0.12;
      boss.position.set(0, 1.18, 0.08);
      boss.castShadow = true;
      tg.add(boss);
      // 3 fletched arrows embedded in the bullseye
      for (let a = 0; a < 3; a++) {
        const ax = (seededRandom(i * 5 + a, 71) - 0.5) * 0.34;
        const ay = (seededRandom(i * 5 + a, 72) - 0.5) * 0.34;
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.62, 5), larchWoodMat);
        shaft.rotation.x = Math.PI / 2 - 0.08;
        shaft.position.set(ax, 1.18 + ay, 0.44);
        tg.add(shaft);
      }
      ag.add(tg);
    }

    // Dark-green protective arrow backstop safety net behind all 4 targets
    const netGeo = new THREE.PlaneGeometry(21.5, 3.1);
    const backNet = new THREE.Mesh(netGeo, highNetMat);
    backNet.position.set(0, 1.58, -7.8);
    ag.add(backNet);
    for (const px of [-10.8, -3.6, 3.6, 10.8]) {
      addBox(ag, [0.11, 3.3, 0.11], [px, 1.65, -7.8], darkTimberMat);
    }

    // Shooting-line timber pegs (14 m forward) + Wooden Bow Rack with 4 Curved Longbows + Equipment Hut!
    for (let i = 0; i < 4; i++) {
      addBox(ag, [0.09, 0.58, 0.09], [-7.5 + i * 5.0, 0.29, 8.2], whitePaintMat);
    }
    // Wooden bow rack holding 4 traditional wooden longbows
    addBox(ag, [2.2, 0.10, 0.55], [10.8, 0.06, 6.4], larchWoodMat);
    addBox(ag, [2.2, 0.08, 0.08], [10.8, 1.38, 6.2], larchWoodMat);
    addBox(ag, [0.08, 1.45, 0.08], [9.8, 0.72, 6.2], larchWoodMat);
    addBox(ag, [0.08, 1.45, 0.08], [11.8, 0.72, 6.2], larchWoodMat);
    for (let b = 0; b < 4; b++) {
      const bow = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.022, 6, 16, Math.PI * 0.65), darkTimberMat);
      bow.position.set(10.1 + b * 0.45, 0.92, 6.18);
      bow.rotation.y = Math.PI / 2;
      bow.rotation.z = -Math.PI * 0.32;
      ag.add(bow);
    }
    // Small wooden equipment shelter & BogenErfahrung sign
    addBox(ag, [3.8, 2.3, 2.8], [13.2, 1.15, 0.8], weatheredOakMat);
    addBox(ag, [4.3, 0.14, 3.3], [13.2, 2.38, 0.8], darkSlateMat, [0.14, 0, 0]);
    const archSignTex = makeSignTexture({
      width: 512,
      height: 220,
      bg: '#242b23',
      border: '#d6ae55',
      kicker: 'GALOP DE PORC · GALOPPRENNBAHN BREMEN',
      title: 'BOGENERFAHRUNG',
      subtitle: 'Intuitives Bogenschießen mit dem Langbogen',
    });
    const archSignMat = new THREE.MeshStandardNodeMaterial({ map: archSignTex, roughness: 0.48 });
    const archBoard = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 0.76), archSignMat);
    archBoard.position.set(13.2, 1.62, 2.24);
    ag.add(archBoard);

    archGroup.add(ag);
    registerGrassExclude(cx, cz, 24.0, 16.0, yaw);
    const cY = Math.cos(yaw);
    const sY = Math.sin(yaw);
    registerCollider(cx + 13.2 * cY + 0.8 * sY, cy + 1.2, cz - 13.2 * sY + 0.8 * cY, 4.0, 2.4, 3.0, yaw);
    // Arrow backstop netting wall + bow rack + 4 target tripods
    registerCollider(cx - 7.8 * sY, cy + 1.6, cz - 7.8 * cY, 21.6, 3.2, 0.24, yaw);
    registerCollider(cx + 10.8 * cY + 6.3 * sY, cy + 0.75, cz - 10.8 * sY + 6.3 * cY, 2.3, 1.5, 0.65, yaw);
    for (let i = 0; i < 4; i++) {
      const txL = -7.5 + i * 5.0;
      const tzL = -5.6;
      registerCollider(cx + txL * cY + tzL * sY, cy + 0.9, cz - txL * sY + tzL * cY, 1.2, 1.8, 0.9, yaw);
    }
    elementGroupsCount++;
  }

  // =========================================================================
  // 6. ATLANTIC HOTEL BIERGARTEN, KINDERSPIELPLATZ (PLAYGROUND), GARDEN GAZEBO,
  //    TWIN HISTORIC KASSENHÄUSCHEN ENTRANCE BOOTHS & 10 WHITE HOTEL FLAGPOLES
  // =========================================================================
  {
    const hotelZone = new THREE.Group();
    hotelZone.name = 'ATLANTIC Hotel Biergarten, Playground, Kassenhäuschen & Flagpoles';
    root.add(hotelZone);

    // 6A. Biergarten Bierzeltgarnituren (wooden tables + twin benches) & Cream Patio Umbrellas
    //     Clustered cleanly south of the 3 real LoD2 Biergarten pavilions (x=-212..-183, z=159..173)
    const tableSpots = [
      [-210.5, 162.8, 0.22, true],
      [-205.5, 164.5, 0.22, false],
      [-200.5, 161.2, 0.18, true],
      [-195.2, 163.0, 0.20, true],
      [-190.2, 164.6, 0.22, false],
      [-185.0, 166.2, 0.24, true],
      [-207.8, 169.4, 0.22, true],
      [-201.4, 168.0, 0.22, false],
      [-195.6, 169.8, 0.22, true],
      [-189.4, 171.0, 0.24, false],
    ];
    for (const [tx, tz, yaw, hasParasol] of tableSpots) {
      const ty = sampleTerrainHeight(tx, tz) + 0.08;
      const tg = new THREE.Group();
      tg.position.set(tx, ty, tz);
      tg.rotation.y = yaw;
      // Classic German wooden beer garden table (2.2 m x 0.72 m) + twin flanking benches
      addBox(tg, [2.2, 0.06, 0.72], [0, 0.76, 0], larchWoodMat);
      for (const lx of [-0.85, 0.85]) {
        addBox(tg, [0.06, 0.74, 0.56], [lx, 0.37, 0], sportGreenMat);
      }
      for (const bz of [-0.72, 0.72]) {
        addBox(tg, [2.2, 0.055, 0.28], [0, 0.46, bz], larchWoodMat);
        for (const lx of [-0.85, 0.85]) {
          addBox(tg, [0.05, 0.44, 0.24], [lx, 0.22, bz], sportGreenMat);
        }
      }
      // Tall wooden-pole cream Biergarten parasol umbrella
      if (hasParasol) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 2.75, 8), darkTimberMat);
        pole.position.y = 1.38;
        pole.castShadow = true;
        const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.75, 0.58, 8), creamCanvasMat);
        canopy.position.y = 2.62;
        canopy.castShadow = true;
        tg.add(pole, canopy);
      }
      hotelZone.add(tg);
    }
    registerGrassExclude(-198.0, 166.5, 29.0, 15.0, 0.22);

    // Warm Dusk Festoon String Lights (Lichterketten) draped between the 3 LoD2 Biergarten Pavilions!
    const festoonAnchors = [
      [-208.3, 154.4, 3.6],
      [-197.0, 151.8, 3.6],
      [-185.8, 156.4, 3.6],
      [-196.0, 166.5, 3.5],
      [-209.0, 165.0, 3.5],
    ];
    const festoonPairs = [[0, 1], [1, 2], [0, 4], [1, 3], [2, 3], [4, 3]];
    const bulbGeo = new THREE.SphereGeometry(0.065, 6, 6);
    const bulbPositions = [];
    for (const [ai, bi] of festoonPairs) {
      const a = festoonAnchors[ai];
      const b = festoonAnchors[bi];
      const ya = sampleTerrainHeight(a[0], a[1]) + a[2];
      const yb = sampleTerrainHeight(b[0], b[1]) + b[2];
      const pA = new THREE.Vector3(a[0], ya, a[1]);
      const pB = new THREE.Vector3(b[0], yb, b[1]);
      const segs = 10;
      const curvePts = [];
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const pt = pA.clone().lerp(pB, u);
        pt.y -= Math.sin(u * Math.PI) * 0.65; // graceful catenary sag
        curvePts.push(pt);
        if (s > 0 && s < segs) bulbPositions.push(pt);
      }
      const wire = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curvePts), 14, 0.012, 4, false),
        darkSteelMat
      );
      hotelZone.add(wire);
    }
    const bulbInst = new THREE.InstancedMesh(bulbGeo, festoonBulbMat, bulbPositions.length);
    const bDummy = new THREE.Object3D();
    bulbPositions.forEach((pt, idx) => {
      bDummy.position.copy(pt);
      bDummy.updateMatrix();
      bulbInst.setMatrixAt(idx, bDummy.matrix);
    });
    bulbInst.instanceMatrix.needsUpdate = true;
    hotelZone.add(bulbInst);

    // 6B. White Garden Gazebo Pavilion in the south meadow (-246.0, 172.0 — visible in aerial-radio-bremen.jpg!)
    {
      const gx = -246.0;
      const gz = 172.0;
      const gy = sampleTerrainHeight(gx, gz);
      const gg = new THREE.Group();
      gg.name = 'Hotel Garden Gazebo Pavilion';
      gg.position.set(gx, gy, gz);
      gg.rotation.y = TOWER_ROTATION;
      addBox(gg, [4.2, 0.22, 4.2], [0, 0.11, 0], concreteMat);
      for (const cx of [-1.85, 1.85]) {
        for (const cz of [-1.85, 1.85]) {
          addBox(gg, [0.18, 2.55, 0.18], [cx, 1.48, cz], whitePaintMat);
        }
      }
      // White paneled wainscot railings on 3 sides + dark slate pyramid roof
      addBox(gg, [3.8, 0.95, 0.12], [0, 0.70, -1.85], whitePaintMat);
      addBox(gg, [0.12, 0.95, 3.8], [-1.85, 0.70, 0], whitePaintMat);
      addBox(gg, [0.12, 0.95, 3.8], [1.85, 0.70, 0], whitePaintMat);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(3.35, 1.45, 4), darkSlateMat);
      roof.position.y = 3.45;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      gg.add(roof);
      hotelZone.add(gg);
      registerGrassExclude(gx, gz, 5.2, 5.2, TOWER_ROTATION);
      registerCollider(gx, gy + 1.5, gz, 4.3, 3.0, 4.3, TOWER_ROTATION);
    }

    // 6C. ATLANTIC Hotel Children's Playground (Kinderspielplatz) at exact 2025 DOP10 spot (-255.0, 162.0)!
    {
      const px = -255.0;
      const pz = 162.0;
      const py = sampleTerrainHeight(px, pz);
      const yaw = 0.18;
      const pg = new THREE.Group();
      pg.name = 'ATLANTIC Hotel Kinderspielplatz (Playground)';
      pg.position.set(px, py, pz);
      pg.rotation.y = yaw;

      // Timber-framed golden sandpit (11 m x 7.5 m, conforming to DGM1 terrain!)
      const sandPad = createTerrainConformingRect(px, pz, 10.8, 7.2, yaw, 0.08, sandFootingMat, 6, 4);
      hotelZone.add(sandPad);
      addBox(pg, [11.0, 0.24, 0.22], [0, 0.12, -3.65], larchWoodMat);
      addBox(pg, [11.0, 0.24, 0.22], [0, 0.12, 3.65], larchWoodMat);
      addBox(pg, [0.22, 0.24, 7.4], [-5.45, 0.12, 0], larchWoodMat);
      addBox(pg, [0.22, 0.24, 7.4], [5.45, 0.12, 0], larchWoodMat);

      // Wooden Climbing Tower (Kletterturm) with cedar gable roof & stainless steel slide (Rutsche)!
      const tx = -2.4;
      const tz = -0.5;
      for (const lx of [-0.95, 0.95]) {
        for (const lz of [-0.95, 0.95]) {
          addBox(pg, [0.14, 3.15, 0.14], [tx + lx, 1.58, tz + lz], larchWoodMat);
        }
      }
      addBox(pg, [2.05, 0.14, 2.05], [tx, 1.48, tz], weatheredOakMat);
      addBox(pg, [2.05, 0.82, 0.08], [tx, 1.95, tz - 0.98], larchWoodMat);
      addBox(pg, [0.08, 0.82, 2.05], [tx - 0.98, 1.95, tz], larchWoodMat);
      addBox(pg, [2.35, 0.12, 1.45], [tx, 3.32, tz - 0.56], redPaintMat, [-0.42, 0, 0]);
      addBox(pg, [2.35, 0.12, 1.45], [tx, 3.32, tz + 0.56], redPaintMat, [0.42, 0, 0]);
      // Stainless steel slide chute descending +Z
      addBox(pg, [0.64, 0.08, 2.75], [tx, 0.82, tz + 2.05], galvSteelMat, [0.54, 0, 0]);
      addBox(pg, [0.06, 0.22, 2.75], [tx - 0.33, 0.92, tz + 2.05], galvSteelMat, [0.54, 0, 0]);
      addBox(pg, [0.06, 0.22, 2.75], [tx + 0.33, 0.92, tz + 2.05], galvSteelMat, [0.54, 0, 0]);
      // Timber ladder rungs on east side
      for (let r = 0; r < 5; r++) {
        addBox(pg, [0.06, 0.06, 0.72], [tx + 1.12 + r * 0.14, 0.28 + r * 0.28, tz], weatheredOakMat);
      }

      // A-Frame Wooden Double Swing Set (Doppelschaukel) on east half of sandpit
      const swX = 2.6;
      addBox(pg, [3.4, 0.16, 0.16], [swX, 2.62, 0], larchWoodMat);
      for (const sx of [-1.55, 1.55]) {
        addBox(pg, [0.13, 2.85, 0.13], [swX + sx, 1.32, -0.72], larchWoodMat, [0.28, 0, 0]);
        addBox(pg, [0.13, 2.85, 0.13], [swX + sx, 1.32, 0.72], larchWoodMat, [-0.28, 0, 0]);
      }
      for (const seatX of [swX - 0.65, swX + 0.65]) {
        addBox(pg, [0.025, 1.95, 0.025], [seatX - 0.22, 1.62, 0], galvSteelMat, null, false);
        addBox(pg, [0.025, 1.95, 0.025], [seatX + 0.22, 1.62, 0], galvSteelMat, null, false);
        addBox(pg, [0.48, 0.06, 0.22], [seatX, 0.65, 0], darkSlateMat);
      }

      hotelZone.add(pg);
      registerGrassExclude(px, pz, 12.2, 8.6, yaw);
      const pcY = Math.cos(yaw);
      const psY = Math.sin(yaw);
      registerCollider(px + tx * pcY + tz * psY, py + 1.5, pz - tx * psY + tz * pcY, 2.2, 3.0, 2.2, yaw);
    }

    // 6D. Twin Historic Entrance Gate Ticket Booths (Kassenhäuschen) flanking main entrance (aerial-radio-bremen.jpg!)
    const kasseSpots = [
      { x: -279.0, z: 162.5, yaw: 0.48, label: 'Kassenhäuschen West' },
      { x: -272.2, z: 169.2, yaw: 0.48, label: 'Kassenhäuschen East' },
    ];
    for (const ks of kasseSpots) {
      const ky = sampleTerrainHeight(ks.x, ks.z);
      const kg = new THREE.Group();
      kg.name = ks.label;
      kg.position.set(ks.x, ky, ks.z);
      kg.rotation.y = ks.yaw;
      addBox(kg, [2.65, 2.55, 2.35], [0, 1.28, 0], whitePaintMat);
      addBox(kg, [1.45, 0.92, 0.10], [0, 1.56, 1.18], darkSteelMat);
      addBox(kg, [1.55, 0.08, 0.32], [0, 1.08, 1.28], larchWoodMat);
      const hipRoof = new THREE.Mesh(new THREE.ConeGeometry(2.35, 1.18, 4), darkSlateMat);
      hipRoof.position.y = 3.12;
      hipRoof.rotation.y = Math.PI / 4;
      hipRoof.castShadow = true;
      kg.add(hipRoof);
      hotelZone.add(kg);
      registerGrassExclude(ks.x, ks.z, 3.6, 3.4, ks.yaw);
      registerCollider(ks.x, ky + 1.4, ks.z, 2.8, 2.8, 2.5, ks.yaw);
    }

    // Heritage "GALOPPRENNBAHN BREMEN · SEIT 1907" Welcome Portal Sign beside circular entrance plaza
    {
      const ex = -298.5;
      const ez = 181.5;
      const ey = sampleTerrainHeight(ex, ez);
      const eg = new THREE.Group();
      eg.position.set(ex, ey, ez);
      eg.rotation.y = 0.15;
      const entTex = makeSignTexture({
        width: 512,
        height: 256,
        bg: '#16241d',
        border: '#d6b462',
        kicker: 'BREMEN-VAHR · LUDWIG-ROSELIUS-ALLEE',
        title: 'GALOPPRENNBAHN',
        subtitle: 'BREMEN · SEIT 1907',
        lines: ['ATLANTIC Hotel · Alte Tribüne · Geläuf · Golf-Point'],
      });
      const entMat = new THREE.MeshStandardNodeMaterial({ map: entTex, roughness: 0.42 });
      addBox(eg, [0.14, 2.55, 0.14], [-1.35, 1.28, 0], darkSteelMat);
      addBox(eg, [0.14, 2.55, 0.14], [1.35, 1.28, 0], darkSteelMat);
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.62, 1.32, 0.08), [
        darkSteelMat, darkSteelMat, darkSteelMat, darkSteelMat, entMat, entMat,
      ]);
      board.position.set(0, 1.82, 0);
      board.castShadow = true;
      eg.add(board);
      hotelZone.add(eg);
      registerCollider(ex, ey + 1.3, ez, 2.8, 2.6, 0.4, 0.15);
    }

    // 6E. 10 Tall White ATLANTIC Hotel & Galopprennbahn Flagpoles (exact 2025 DOP10 shadows!)
    const atlanticBannerMat = createFlutterFlagMaterial(
      makeVerticalBannerTexture('ATLANTIC', '#183552', '#c8a350'),
      0.065
    );
    const rennbahnBannerMat = createFlutterFlagMaterial(
      makeVerticalBannerTexture('RENNBAHN', '#1c4430', '#d8b65c'),
      0.065
    );
    const bannerGeo = new THREE.PlaneGeometry(0.92, 3.15, 6, 4);
    bannerGeo.translate(0.46, 0, 0);
    const mastGeo = new THREE.CylinderGeometry(0.042, 0.072, 8.2, 8);

    const flagPoleSpots = [
      // 5 Entrance Plaza Flagpoles (exact shadows at x=-296..-284, z=186 in crop_hotel_biergarten.jpg!)
      [-295.5, 186.5, true],
      [-292.6, 186.2, false],
      [-289.7, 185.9, true],
      [-286.8, 185.6, false],
      [-283.9, 185.3, true],
      // 5 ATLANTIC Hotel Forecourt Parking Flagpoles (aerial-radio-bremen.jpg!)
      [-285.5, 114.5, true],
      [-278.8, 116.8, true],
      [-272.1, 119.1, true],
      [-265.4, 121.4, true],
      [-258.7, 123.7, true],
    ];
    flagPoleSpots.forEach(([fx, fz, isHotel], idx) => {
      const fy = sampleTerrainHeight(fx, fz);
      const mast = new THREE.Mesh(mastGeo, whitePaintMat);
      mast.position.set(fx, fy + 4.1, fz);
      mast.castShadow = true;
      hotelZone.add(mast);
      // Outrigger arm + wind-fluttering vertical banner
      const banner = new THREE.Mesh(bannerGeo, isHotel ? atlanticBannerMat : rennbahnBannerMat);
      banner.position.set(fx, fy + 6.45, fz);
      hotelZone.add(banner);
      windFlags.push({ mesh: banner, offsetYaw: (seededRandom(idx, 31) - 0.5) * 0.1 });
    });
    elementGroupsCount++;
  }

  // =========================================================================
  // 7. BREMER GOLF-POINT DRIVING RANGE INFRASTRUCTURE (ALWAYS VISIBLE IN EXPLORATION!)
  //    Aligned cleanly to exact LoD2 range bays (-248, -76), zero overlap with Golf Mode
  // =========================================================================
  {
    const rangeInfra = new THREE.Group();
    rangeInfra.name = 'Bremer Golf-Point · Always-Visible Driving Range Infrastructure';
    root.add(rangeInfra);

    const rcx = -240.0;
    const rcz = -76.0;
    const rcy = sampleTerrainHeight(rcx, rcz);
    const rangeYaw = THREE.MathUtils.degToRad(-10.5);
    const rg = new THREE.Group();
    rg.position.set(rcx, rcy, rcz);
    rg.rotation.y = rangeYaw;

    // Front open 6.2m-deep covered hitting bay flush against the east face of the real LoD2 shelter:
    // dark-timber interior back wall cleanly masks LoD2 windows while leaving 5.1m clear behind the mats for Golf Mode!
    const apronLen = 76.0;
    addBox(rg, [0.16, 3.72, apronLen], [0.10, 1.88, 0], darkTimberMat);
    addBox(rg, [6.2, 0.18, apronLen], [3.2, 0.09, 0], concreteMat);
    const canopyRoof = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 0.10, apronLen + 0.8),
      new THREE.MeshPhysicalNodeMaterial({
        color: 0xdce5e2,
        roughness: 0.32,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      })
    );
    canopyRoof.position.set(3.4, 3.72, 0);
    canopyRoof.rotation.z = -0.07;
    canopyRoof.castShadow = true;
    rg.add(canopyRoof);

    const matGreen = new THREE.MeshStandardNodeMaterial({ color: 0x245526, roughness: 0.88 });
    const bayCount = 16;
    const bayStep = apronLen / bayCount;
    for (let i = 0; i <= bayCount; i++) {
      const bz = -apronLen * 0.5 + i * bayStep;
      addBox(rg, [0.12, 3.75, 0.12], [6.15, 1.88, bz], galvSteelMat);
      if (i < bayCount) {
        addBox(rg, [3.4, 0.92, 0.08], [3.9, 0.56, bz], larchWoodMat);
        addBox(rg, [1.55, 0.04, 1.55], [5.25, 0.20, bz + bayStep * 0.5], matGreen, null, false);
      }
    }

    // 4 Tall Galvanized Range Floodlight Masts (Flutlichtmasten, 11.2 m high) along the range roofline!
    for (const mz of [-32.0, -10.5, 10.5, 32.0]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 11.2, 8), galvSteelMat);
      pole.position.set(6.25, 5.6, mz);
      pole.castShadow = true;
      rg.add(pole);
      addBox(rg, [0.35, 0.18, 2.2], [6.45, 11.05, mz], darkSteelMat);
      for (const lz of [-0.72, 0.0, 0.72]) {
        addBox(rg, [0.22, 0.38, 0.42], [6.65, 10.95, mz + lz], floodlightLedMat, [0, 0, -0.35], false);
      }
    }

    // "BREMER GOLF-POINT · DRIVING RANGE" Fascia Signboard + Ball-Dispenser Machine near Pro-Shop Hut
    const gpTex = makeSignTexture({
      width: 512,
      height: 160,
      bg: '#153022',
      border: '#e0c068',
      kicker: 'GALOPPRENNBAHN BREMEN',
      title: 'BREMER GOLF-POINT',
      subtitle: 'Driving Range · 9-Loch Cross-Golf',
    });
    const gpMat = new THREE.MeshStandardNodeMaterial({ map: gpTex, roughness: 0.42 });
    const gpBoard = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.45), gpMat);
    gpBoard.rotation.y = Math.PI / 2;
    gpBoard.position.set(6.68, 3.86, -16.0);
    rg.add(gpBoard);

    // Automated Golf-Ball Dispenser Machine (Ballautomat) inside the walkway bay
    addBox(rg, [0.95, 1.85, 0.85], [0.75, 1.02, -17.5], sportGreenMat);
    addBox(rg, [0.06, 0.42, 0.56], [1.25, 1.42, -17.5], whitePaintMat, null, false);

    rangeInfra.add(rg);
    registerGrassExclude(rcx + 3.2, rcz, 8.2, 78.0, rangeYaw);
    // Solid colliders for Driving Range back timber wall, bay dividers, ball dispenser & floodlight masts
    const rCos = Math.cos(rangeYaw);
    const rSin = Math.sin(rangeYaw);
    const regRangeBox = (lx, ly, lz, sx, sy, sz) => {
      const wx = rcx + lx * rCos + lz * rSin;
      const wz = rcz - lx * rSin + lz * rCos;
      registerCollider(wx, rcy + ly, wz, sx, sy, sz, rangeYaw);
    };
    regRangeBox(0.10, 1.9, 0, 0.35, 3.8, apronLen);
    regRangeBox(0.75, 1.02, -17.5, 1.05, 1.9, 0.95);
    for (let i = 0; i < bayCount; i++) {
      const bz = -apronLen * 0.5 + i * bayStep;
      regRangeBox(3.9, 0.56, bz, 3.4, 1.05, 0.16);
    }
    for (const mz of [-32.0, -10.5, 10.5, 32.0]) {
      regRangeBox(6.25, 2.5, mz, 0.36, 5.0, 0.36);
    }

    // High Protective Ball-Catching Safety Netting Fence along south/west range curve (civic-ground-weser-kurier.jpg!)
    const netPts = [
      [-254.0, -32.0],
      [-248.0, -14.0],
      [-236.0, 2.0],
      [-216.0, 14.0],
      [-192.0, 22.0],
    ];
    for (let i = 0; i < netPts.length - 1; i++) {
      const [x0, z0] = netPts[i];
      const [x1, z1] = netPts[i + 1];
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const len = Math.hypot(x1 - x0, z1 - z0);
      const yaw = -Math.atan2(z1 - z0, x1 - x0);
      const hm = sampleTerrainHeight(mx, mz);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(len, 6.4), highNetMat);
      panel.position.set(mx, hm + 3.2, mz);
      panel.rotation.y = yaw;
      rangeInfra.add(panel);
      registerCollider(mx, hm + 3.2, mz, len, 6.4, 0.24, yaw);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 6.6, 6), darkSteelMat);
      post.position.set(x0, sampleTerrainHeight(x0, z0) + 3.3, z0);
      rangeInfra.add(post);
    }
    const lastNetPt = netPts[netPts.length - 1];
    const lastPost = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 6.6, 6), darkSteelMat);
    lastPost.position.set(lastNetPt[0], sampleTerrainHeight(lastNetPt[0], lastNetPt[1]) + 3.3, lastNetPt[1]);
    rangeInfra.add(lastPost);

    // 5 Advertising Feather Flags along the southwest Driving Range curve (visible in civic-ground-weser-kurier.jpg!)
    const rangeFlagMats = [
      createFlutterFlagMaterial(makeVerticalBannerTexture('GOLF-POINT', '#174f32', '#e4c25c'), 0.07),
      createFlutterFlagMaterial(makeVerticalBannerTexture('BREMEN', '#1b3e68', '#f0efe6'), 0.07),
      createFlutterFlagMaterial(makeVerticalBannerTexture('DRIVING', '#1e6e3f', '#f5f2e6'), 0.07),
    ];
    const featherGeo = new THREE.PlaneGeometry(0.68, 2.35, 6, 3);
    featherGeo.translate(0.34, 0, 0);
    const rangeFlagSpots = [
      [-232.0, 9.5],
      [-222.0, 15.0],
      [-212.0, 19.5],
      [-202.0, 23.0],
      [-192.0, 25.5],
    ];
    rangeFlagSpots.forEach(([fx, fz], idx) => {
      const fy = sampleTerrainHeight(fx, fz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.04, 4.4, 6), galvSteelMat);
      pole.position.set(fx, fy + 2.2, fz);
      rangeInfra.add(pole);
      const fl = new THREE.Mesh(featherGeo, rangeFlagMats[idx % rangeFlagMats.length]);
      fl.position.set(fx, fy + 3.1, fz);
      rangeInfra.add(fl);
      windFlags.push({ mesh: fl, offsetYaw: 0.05 });
    });

    // Always-visible 50m / 100m / 150m / 200m Yardage Signboards on the Driving Range outfield!
    const yardBoards = [
      { x: -190.0, z: -74.0, label: '50 m', col: '#2f7a53' },
      { x: -140.0, z: -70.0, label: '100 m', col: '#c7922e' },
      { x: -90.0, z: -66.0, label: '150 m', col: '#b84830' },
      { x: -40.0, z: -62.0, label: '200 m', col: '#2c5c88' },
    ];
    for (const yb of yardBoards) {
      const yy = sampleTerrainHeight(yb.x, yb.z);
      const yg = new THREE.Group();
      yg.position.set(yb.x, yy, yb.z);
      yg.rotation.y = -Math.PI / 2 - 0.16; // facing west toward the Driving Range bays!
      const yTex = makeSignTexture({
        width: 256,
        height: 160,
        bg: yb.col,
        border: '#f4f0e4',
        title: yb.label,
      });
      const yMat = new THREE.MeshStandardNodeMaterial({ map: yTex, roughness: 0.45 });
      addBox(yg, [0.07, 1.35, 0.07], [-0.55, 0.68, 0], whitePaintMat);
      addBox(yg, [0.07, 1.35, 0.07], [0.55, 0.68, 0], whitePaintMat);
      const sign = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.85, 0.07), [
        whitePaintMat, whitePaintMat, whitePaintMat, whitePaintMat, yMat, yMat,
      ]);
      sign.position.set(0, 1.15, 0);
      sign.castShadow = true;
      yg.add(sign);
      rangeInfra.add(yg);
      registerCollider(yb.x, yy + 0.85, yb.z, 1.45, 1.7, 0.25, -Math.PI / 2 - 0.16);
    }
    elementGroupsCount++;
  }

  // =========================================================================
  // 8. WEST-SIDE EQUESTRIAN RIDING ARENAS (REITPLÄTZE, DRESSURVIERECK & PADDOCKS)
  //    Exact 2025 DOP10 footprints in crop_west_range_stables.jpg!
  // =========================================================================
  {
    const eqGroup = new THREE.Group();
    eqGroup.name = 'West-Side Equestrian Riding Arenas & Paddocks';
    root.add(eqGroup);

    // 8A. Groomed Sand Dressage & Show-Jumping Arena (30 m x 62 m at -376, -180)
    {
      const ax = -376.0;
      const az = -180.0;
      const ay = sampleTerrainHeight(ax, az);
      const ag = new THREE.Group();
      ag.name = 'Sand Dressage & Jumping Arena (Reitplatz)';
      ag.position.set(ax, ay, az);

      const sandMesh = createTerrainConformingRect(ax, az, 30.0, 62.0, 0, 0.08, sandFootingMat, 10, 18);
      eqGroup.add(sandMesh);

      const arenaDy = (lx, lz) => sampleTerrainHeight(ax + lx, az + lz) - ay;

      // Crisp white low dressage rails framing the 30m x 62m rectangle (leaving 3.6m east entry gate open!)
      addBox(ag, [30.2, 0.42, 0.14], [0, arenaDy(0, -31.0) + 0.24, -31.0], whitePaintMat);
      addBox(ag, [30.2, 0.42, 0.14], [0, arenaDy(0, 31.0) + 0.24, 31.0], whitePaintMat);
      addBox(ag, [0.14, 0.42, 62.2], [-15.0, arenaDy(-15.0, 0) + 0.24, 0], whitePaintMat);
      addBox(ag, [0.14, 0.42, 29.2], [15.0, arenaDy(15.0, -16.4) + 0.24, -16.4], whitePaintMat);
      addBox(ag, [0.14, 0.42, 29.2], [15.0, arenaDy(15.0, 16.4) + 0.24, 16.4], whitePaintMat);
      registerCollider(ax, sampleTerrainHeight(ax, az - 31.0) + 0.45, az - 31.0, 30.2, 0.9, 0.22, 0, { vaultable: true });
      registerCollider(ax, sampleTerrainHeight(ax, az + 31.0) + 0.45, az + 31.0, 30.2, 0.9, 0.22, 0, { vaultable: true });
      registerCollider(ax - 15.0, sampleTerrainHeight(ax - 15.0, az) + 0.45, az, 0.22, 0.9, 62.2, 0, { vaultable: true });
      registerCollider(ax + 15.0, sampleTerrainHeight(ax + 15.0, az - 16.4) + 0.45, az - 16.4, 0.22, 0.9, 29.2, 0, { vaultable: true });
      registerCollider(ax + 15.0, sampleTerrainHeight(ax + 15.0, az + 16.4) + 0.45, az + 16.4, 0.22, 0.9, 29.2, 0, { vaultable: true });

      // 8 White Dressage Letter Cones/Markers (A, K, E, H, C, M, B, F)
      const dressageLetters = [
        ['A', 0, 31.8],
        ['C', 0, -31.8],
        ['K', -15.8, 22.0],
        ['E', -15.8, 0.0],
        ['H', -15.8, -22.0],
        ['F', 15.8, 22.0],
        ['B', 15.8, 0.0],
        ['M', 15.8, -22.0],
      ];
      for (const [ltr, lx, lz] of dressageLetters) {
        const lTex = makeDistancePostTexture(ltr);
        const lMat = new THREE.MeshStandardNodeMaterial({ map: lTex, roughness: 0.42 });
        const marker = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.42), [lMat, lMat, whitePaintMat, whitePaintMat, lMat, lMat]);
        marker.position.set(lx, arenaDy(lx, lz) + 0.34, lz);
        ag.add(marker);
      }

      // 4 Show-Jumping Obstacles (Sprunghindernisse — striped poles on white winged jump standards!)
      const jumpDefs = [
        [0, -14, 0.0, redPaintMat],
        [-5, 4, 0.35, bluePaintMat],
        [6, 12, -0.25, redPaintMat],
        [-2, 20, 0.12, bluePaintMat],
      ];
      for (const [jx, jz, jyaw, stripeMat] of jumpDefs) {
        const jg = new THREE.Group();
        jg.position.set(jx, arenaDy(jx, jz) + 0.08, jz);
        jg.rotation.y = jyaw;
        for (const sx of [-1.75, 1.75]) {
          addBox(jg, [0.12, 1.58, 0.12], [sx, 0.79, 0], whitePaintMat);
          addBox(jg, [0.46, 0.10, 0.65], [sx, 0.05, 0], whitePaintMat);
          addBox(jg, [0.10, 1.15, 0.48], [sx + Math.sign(sx) * 0.25, 0.62, 0], whitePaintMat);
        }
        // Two horizontal striped jumping poles
        for (const py of [0.68, 1.18]) {
          for (let seg = -2; seg <= 2; seg++) {
            const poleSeg = new THREE.Mesh(
              new THREE.CylinderGeometry(0.052, 0.052, 0.68, 8),
              seg % 2 === 0 ? stripeMat : whitePaintMat
            );
            poleSeg.rotation.z = Math.PI / 2;
            poleSeg.position.set(seg * 0.68, py, 0);
            poleSeg.castShadow = true;
            jg.add(poleSeg);
          }
        }
        ag.add(jg);
        registerCollider(ax + jx, sampleTerrainHeight(ax + jx, az + jz) + 0.64, az + jz, 4.1, 1.28, 0.42, jyaw, { vaultable: true });
      }

      eqGroup.add(ag);
      registerGrassExclude(ax, az, 33.0, 65.0, 0);
    }

    // 8B. 3 Square Sand Paddocks / Lunging Rings (-382, -125), (-358, -125), (-335, -125)
    for (const px of [-382.0, -358.0, -335.0]) {
      const pz = -125.0;
      const py = sampleTerrainHeight(px, pz);
      const pg = new THREE.Group();
      pg.position.set(px, py, pz);
      const sand = createTerrainConformingRect(px, pz, 18.5, 22.0, 0, 0.07, sandFootingMat, 6, 8);
      eqGroup.add(sand);
      // Brown oak post-and-rail paddock fencing (with 3.0m north access gate opening!)
      addBox(pg, [18.8, 0.08, 0.06], [0, 1.15, 11.0], weatheredOakMat);
      addBox(pg, [18.8, 0.08, 0.06], [0, 0.62, 11.0], weatheredOakMat);
      for (const nx of [-5.45, 5.45]) {
        addBox(pg, [7.9, 0.08, 0.06], [nx, 1.15, -11.0], weatheredOakMat);
        addBox(pg, [7.9, 0.08, 0.06], [nx, 0.62, -11.0], weatheredOakMat);
        registerCollider(px + nx, py + 0.60, pz - 11.0, 7.9, 1.20, 0.18, 0, { vaultable: true });
      }
      registerCollider(px, py + 0.60, pz + 11.0, 18.8, 1.20, 0.18, 0, { vaultable: true });
      for (const rx of [-9.3, 9.3]) {
        addBox(pg, [0.06, 0.08, 22.0], [rx, 1.15, 0], weatheredOakMat);
        addBox(pg, [0.06, 0.08, 22.0], [rx, 0.62, 0], weatheredOakMat);
        registerCollider(px + rx, py + 0.60, pz, 0.18, 1.20, 22.0, 0, { vaultable: true });
      }
      eqGroup.add(pg);
      registerGrassExclude(px, pz, 20.5, 24.0, 0);
    }

    // 8C. Grass Jumping Field (Turnierplatz, 56 m x 124 m at -425, -67) White Perimeter Rail
    {
      const tx = -425.0;
      const tz = -67.0;
      const ty = sampleTerrainHeight(tx, tz);
      const tg = new THREE.Group();
      tg.position.set(tx, ty, tz);
      for (const rz of [-62.0, 62.0]) {
        addBox(tg, [56.0, 0.09, 0.06], [0, 1.02, rz], whitePaintMat, null, false);
        addBox(tg, [56.0, 0.09, 0.06], [0, 0.54, rz], whitePaintMat, null, false);
        registerCollider(tx, ty + 0.56, tz + rz, 56.0, 1.12, 0.18, 0, { vaultable: true });
      }
      // West fence solid; East fence leaves a clean 6m center gate opening
      addBox(tg, [0.06, 0.09, 124.0], [-28.0, 1.02, 0], whitePaintMat, null, false);
      addBox(tg, [0.06, 0.09, 124.0], [-28.0, 0.54, 0], whitePaintMat, null, false);
      registerCollider(tx - 28.0, ty + 0.56, tz, 0.18, 1.12, 124.0, 0, { vaultable: true });
      for (const ez of [-32.5, 32.5]) {
        addBox(tg, [0.06, 0.09, 59.0], [28.0, 1.02, ez], whitePaintMat, null, false);
        addBox(tg, [0.06, 0.09, 59.0], [28.0, 0.54, ez], whitePaintMat, null, false);
        registerCollider(tx + 28.0, ty + 0.56, tz + ez, 0.18, 1.12, 59.0, 0, { vaultable: true });
      }
      eqGroup.add(tg);
    }
    elementGroupsCount++;
  }

  // Fast CPU grass-exclusion query for nature.js
  function isExcludedForGrass(wx, wz) {
    for (let i = 0; i < grassExcludeRects.length; i++) {
      const r = grassExcludeRects[i];
      const dx = wx - r.cx;
      const dz = wz - r.cz;
      const lx = dx * r.cos - dz * r.sin;
      const lz = dx * r.sin + dz * r.cos;
      if (Math.abs(lx) <= r.hw && Math.abs(lz) <= r.hd) return true;
    }
    return false;
  }

  function updateFromWeather(state) {
    uWindSpeed.value = state.windStrength ?? 0.45;
    uWetness.value = state.wetness ?? 0.22;

    // Align all fluttering banners & Flatterfahnen cleanly downwind!
    const windYaw = -Math.atan2(state.windVector.y, state.windVector.x);
    for (let i = 0; i < windFlags.length; i++) {
      const wf = windFlags[i];
      wf.mesh.rotation.y = windYaw + (wf.offsetYaw || 0);
    }

    // Dusk/night & storm warm illumination for Biergarten festoon lights, cabins, Driving Range floodlights & odds screens
    const duskGlow = THREE.MathUtils.clamp(
      (1 - THREE.MathUtils.smoothstep(state.solar?.altitude ?? 15, -3, 9)) + (state.stormStrength ?? 0) * 0.5,
      0,
      1.15
    );
    festoonBulbMat.emissiveIntensity = 0.08 + duskGlow * 2.4;
    warmCabinWindowMat.emissiveIntensity = 0.06 + duskGlow * 1.45;
    floodlightLedMat.emissiveIntensity = 0.08 + duskGlow * 2.6;
    oddsScreenMat.emissiveIntensity = 0.35 + duskGlow * 0.85;

    // Rain darkening, wet sheen & winter frost/snow accumulation via TSL uniforms (0 heap allocations)
    uSnowCover.value = state.snowCover ?? 0;
    uFrost.value = state.frostAmount ?? 0;
  }

  // 9. Distant Bremen Lowland Wind Turbine (Windkraftanlage — visible above horizon treeline in Dec 19 track_rails.jpg!)
  const turbineRotor = new THREE.Group();
  {
    const tx = 415.0;
    const tz = -540.0;
    const ty = sampleTerrainHeight(tx, tz);
    const turbineG = new THREE.Group();
    turbineG.name = 'Distant Bremen Lowland Wind Turbine';
    turbineG.position.set(tx, ty, tz);
    turbineG.rotation.y = -0.35;

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.85, 68.0, 10), whitePaintMat);
    mast.position.y = 34.0;
    mast.castShadow = false;
    const nacelle = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.3, 6.2), whitePaintMat);
    nacelle.position.set(0, 68.4, 0.4);
    turbineRotor.position.set(0, 68.4, 3.6);
    const hub = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), whitePaintMat);
    turbineRotor.add(hub);
    const bladeGeo = new THREE.BoxGeometry(0.95, 24.5, 0.24);
    bladeGeo.translate(0, 12.25, 0);
    for (let b = 0; b < 3; b++) {
      const blade = new THREE.Mesh(bladeGeo, whitePaintMat);
      blade.rotation.z = (b * Math.PI * 2) / 3;
      turbineRotor.add(blade);
    }
    turbineG.add(mast, nacelle, turbineRotor);
    root.add(turbineG);
  }

  function update(delta, nowSec, state) {
    const windStr = state?.windStrength ?? 0.45;
    turbineRotor.rotation.z -= delta * (0.28 + windStr * 0.95);
  }

  // Merge ~875 static site-element meshes by material & shadow state while preserving wind-rotated flags & wind turbine rotor
  const excludeList = windFlags.map((wf) => wf.mesh);
  turbineRotor.traverse((obj) => {
    if (obj.isMesh) excludeList.push(obj);
  });
  batchStaticMeshes(root, {
    exclude: excludeList,
    label: 'RealSite2026',
  });

  return {
    root,
    zoneCount: elementGroupsCount,
    flagCount: windFlags.length,
    colliderCount: colliders.length,
    getColliders: () => colliders,
    isExcludedForGrass,
    updateFromWeather,
    update,
  };
}
