import * as THREE from 'three/webgpu';
import {
  Fn,
  uv,
  positionWorld,
  normalWorld,
  normalWorldGeometry,
  cameraPosition,
  cameraViewMatrix,
  transformNormalByViewMatrix,
  texture,
  normalMap,
  normalize,
  cross,
  abs,
  dot,
  pow,
  floor,
  fract,
  sin,
  step,
  length,
  vec2,
  vec3,
  float,
  mix,
  clamp,
  smoothstep,
  uniform,
  materialRoughness,
} from 'three/tsl';

/**
 * Art-Directed PBR Surface Library + World-Space Triplanar TSL Materials
 * for Galopprennbahn Bremen.
 *
 * Hero surfaces (`wood_painted`, `wood_weathered`, `concrete_paver`, `klinker_brick`,
 * `slate_roof`, `paver_blocks`, `soil_turf`, `fabric_woven`, `knit_wool`) load pre-baked
 * 512x512 seamless photographic WebP albedo + Sobel tangent-space normal + roughness maps
 * from `./assets/textures/art/`, while secondary organic/technical surfaces (`skin_micro`,
 * `leather_worn`, `horse_coat`, `metal_weathered`, `pvc_weathered`) synthesize cached
 * 256x256 Sobel-normal procedural sets.
 */

const textureCache = new Map();
const webpLoader = new THREE.TextureLoader();

const ART_WEBP_KINDS = new Set([
  'asphalt_road',
  'sand_gravel',
  'wood_painted',
  'wood_weathered',
  'concrete_paver',
  'klinker_brick',
  'slate_roof',
  'paver_blocks',
  'soil_turf',
  'fabric_woven',
  'knit_wool',
  'bsag_seat_moquette',
  'bsag_bus_floor',
  'bsag_needle_felt',
]);

function loadArtWebpSet(kind, repeatX = 1, repeatY = 1, maxAniso = 8) {
  const prep = (url, isColor) => {
    const tex = webpLoader.load(url);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = maxAniso;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  const base = `./assets/textures/art/${kind}`;
  const map = prep(`${base}_albedo.webp`, true);
  const nMap = prep(`${base}_normal.webp`, false);
  const rMap = prep(`${base}_rough.webp`, false);
  return { map, normalMap: nMap, bumpMap: rMap, roughnessMap: rMap };
}

function hash2(ix, iy, seed = 1) {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileNoise(nx, ny, px, py, seed = 1) {
  const x = ((nx % 1) + 1) % 1 * px;
  const y = ((ny % 1) + 1) % 1 * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % px) + px) % px;
  const x1 = (x0 + 1) % px;
  const y0 = ((iy % py) + py) % py;
  const y1 = (y0 + 1) % py;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function fbmTile(nx, ny, basePx, basePy, octaves = 3, seed = 1) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let o = 0; o < octaves; o++) {
    sum += tileNoise(nx, ny, px, py, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function configureTex(canvas, isColor, repeatX, repeatY, maxAniso) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Convert a seamless float heightfield (`0..1`, length `size * size`) into a crisp
 * tangent-space RGB normal map via wrap-around 3x3 Sobel filter.
 */
function buildNormalCanvasFromHeight(heightField, size, strength = 2.6) {
  const nCanvas = document.createElement('canvas');
  nCanvas.width = nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d');
  const nImg = nCtx.createImageData(size, size);
  const mask = size - 1; // power-of-two wrap mask

  for (let y = 0; y < size; y++) {
    const ym = (y - 1) & mask;
    const yp = (y + 1) & mask;
    const rowM = ym * size;
    const row0 = y * size;
    const rowP = yp * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      const tl = heightField[rowM + xm];
      const tc = heightField[rowM + x];
      const tr = heightField[rowM + xp];
      const ml = heightField[row0 + xm];
      const mr = heightField[row0 + xp];
      const bl = heightField[rowP + xm];
      const bc = heightField[rowP + x];
      const br = heightField[rowP + xp];

      const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (row0 + x) * 4;
      nImg.data[idx] = THREE.MathUtils.clamp(Math.round((-dx * invLen * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round((-dy * invLen * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round((dz * invLen * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  return nCanvas;
}

function generateMaps(kind, size = 512, repeatX = 1, repeatY = 1, maxAniso = 8) {
  const aCanvas = document.createElement('canvas');
  const bCanvas = document.createElement('canvas');
  const rCanvas = document.createElement('canvas');
  aCanvas.width = aCanvas.height = size;
  bCanvas.width = bCanvas.height = size;
  rCanvas.width = rCanvas.height = size;

  const aCtx = aCanvas.getContext('2d');
  const bCtx = bCanvas.getContext('2d');
  const rCtx = rCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const heightField = new Float32Array(size * size);

  let normalStrength = 2.8;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const pIdx = y * size + x;
      const idx = pIdx * 4;
      const fine = hash2(x, y, 7) - 0.5;

      let ar = 220;
      let ag = 220;
      let ab = 220;
      let h = 0.5;
      let rough = 226;

      if (kind === 'wood_weathered' || kind === 'wood_painted') {
        const isWeather = kind === 'wood_weathered';
        const plankCount = isWeather ? 6 : 8;
        const plankRow = Math.floor(ny * plankCount);
        const plankV = (ny * plankCount) % 1;
        const plankOff = hash2(plankRow, 3, 13);
        const plankTone = (hash2(plankRow, 9, 17) - 0.5) * (isWeather ? 38 : 22);
        const seamDist = Math.min(plankV, 1 - plankV);
        const seam = seamDist < 0.045 ? 1 - seamDist / 0.045 : 0;
        const jointX = ((nx + plankOff) % 1);
        const buttJoint = jointX < 0.008 ? 0.85 : 0;
        const groove = Math.max(seam, buttJoint);

        const grainWarp = fbmTile(nx + plankOff, ny, 4, 24, 3, 11);
        const rings = Math.sin((ny * 36 + grainWarp * 6.5) * Math.PI * 2) * 0.5 + 0.5;
        const fineFibers = fbmTile(nx, ny, 6, 96, 2, 19);
        const weatherPatch = fbmTile(nx, ny, 6, 6, 3, 23);

        const lum = isWeather
          ? 172 + plankTone + rings * 54 + (fineFibers - 0.5) * 34 + (weatherPatch - 0.5) * 44 + fine * 16 - groove * 110
          : 212 + plankTone + rings * 28 + (fineFibers - 0.5) * 20 + (weatherPatch - 0.5) * 26 + fine * 12 - groove * 88;
        ar = lum + (isWeather ? 8 : 2);
        ag = lum + (isWeather ? 1 : 1);
        ab = lum - (isWeather ? 14 : 4);
        h = clamp01(0.58 + (rings - 0.5) * 0.34 + (fineFibers - 0.5) * 0.22 + fine * 0.06 - groove * 0.55);
        rough = isWeather
          ? 226 + (1 - rings) * 22 + groove * 24
          : 214 + (1 - rings) * 24 + weatherPatch * 18 + groove * 28;
        normalStrength = isWeather ? 3.8 : 3.2;
      } else if (kind === 'concrete_paver') {
        // Rendered Bremen plaster / cast architectural concrete with aggregate pitting & rain streaks
        const nMacro = fbmTile(nx, ny, 5, 5, 3, 37);
        const nMed = fbmTile(nx, ny, 18, 18, 3, 41);
        const nGrit = fbmTile(nx, ny, 64, 64, 2, 43);
        const rainStreak = Math.pow(Math.max(0, Math.sin(nx * Math.PI * 14 + nMacro * 3.2)), 4.0) * (0.45 + 0.55 * nMed);
        const formJointY = Math.min((ny * 2) % 1, 1 - ((ny * 2) % 1)) < 0.014 ? 1 : 0;
        const lum = 202 + (nMacro - 0.5) * 58 + (nMed - 0.5) * 38 + (nGrit - 0.5) * 26 - rainStreak * 38 - formJointY * 62 + fine * 20;
        ar = lum + 1;
        ag = lum + 1;
        ab = lum - 3;
        h = clamp01(0.55 + (nMed - 0.5) * 0.38 + (nGrit - 0.5) * 0.32 + fine * 0.10 - formJointY * 0.48);
        rough = 228 + (1 - nMed) * 22 + fine * 10;
        normalStrength = 3.4;
      } else if (kind === 'paver_blocks') {
        // Interlocking German concrete pavers / Klinker bricks with crisp recessed mortar joints & grit
        const cols = 6;
        const rows = 12;
        const row = Math.floor(ny * rows);
        const bx = (nx * cols + (row % 2) * 0.5) % 1;
        const by = (ny * rows) % 1;
        const colIdx = Math.floor((nx * cols + (row % 2) * 0.5) % cols);
        const dxEdge = Math.min(bx, 1 - bx);
        const dyEdge = Math.min(by, 1 - by);
        const seam = dxEdge < 0.055 || dyEdge < 0.085 ? 1 : 0;
        const bevel = Math.min(1, Math.min(dxEdge / 0.10, dyEdge / 0.14));
        const blockHash = hash2(colIdx, row, 53);
        const grit = fbmTile(nx, ny, 32, 32, 3, 59);
        const moss = seam ? fbmTile(nx, ny, 10, 10, 2, 63) : 0;
        const lum = seam
          ? 86 + (grit - 0.5) * 26 + fine * 14
          : 192 + (blockHash - 0.5) * 46 + (grit - 0.5) * 34 + fine * 18;
        ar = lum + (seam ? -8 * moss : 2);
        ag = lum + (seam ? 14 * moss : 0);
        ab = lum - (seam ? 10 * moss : 3);
        h = seam ? 0.10 + grit * 0.08 : clamp01(0.42 + bevel * 0.44 + (grit - 0.5) * 0.20 + fine * 0.06);
        rough = seam ? 252 : 222 + (1 - grit) * 28;
        normalStrength = 4.2;
      } else if (kind === 'metal_weathered') {
        // Authentic galvanized / weathered Bremen steel: anisotropic micro-brush + zinc spangle + subtle oxide patina
        const brush = fbmTile(nx, ny, 48, 6, 3, 61);
        const spangle = fbmTile(nx, ny, 14, 14, 3, 65);
        const patina = fbmTile(nx, ny, 6, 6, 3, 67);
        const wearScuff = fbmTile(nx, ny, 24, 24, 2, 71);
        const rustSpot = Math.max(0, patina - 0.68) * 2.4;
        const lum = 188 + (brush - 0.5) * 30 + (spangle - 0.5) * 28 + (patina - 0.5) * 24 + (wearScuff - 0.5) * 14 + fine * 10;
        ar = lum + rustSpot * 22;
        ag = lum - rustSpot * 6;
        ab = lum - rustSpot * 20;
        h = clamp01(0.5 + (brush - 0.5) * 0.28 + (spangle - 0.5) * 0.22 + (patina - 0.5) * 0.20 + (wearScuff - 0.5) * 0.14);
        rough = 136 + patina * 78 + (1 - brush) * 24 + rustSpot * 38;
        normalStrength = 2.1;
      } else if (kind === 'pvc_weathered') {
        // Semi-matte weathered outdoor PVC rail plastic with subtle sun-chalking & rain scuffs
        const dust = fbmTile(nx, ny, 7, 7, 3, 73);
        const scuff = fbmTile(nx, ny, 28, 10, 3, 79);
        const streak = fbmTile(nx, ny, 5, 18, 2, 81);
        const lum = 220 + (dust - 0.5) * 26 + (scuff - 0.5) * 20 - Math.max(0, streak - 0.60) * 24 + fine * 7;
        ar = lum;
        ag = lum + 1;
        ab = lum - 3;
        h = clamp01(0.5 + (scuff - 0.5) * 0.24 + (dust - 0.5) * 0.14 + fine * 0.05);
        rough = 148 + dust * 62 + scuff * 24 + fine * 8;
        normalStrength = 1.6;
      } else if (kind === 'fabric_woven') {
        // Bold tactile woven twill / cotton canvas threads (reads clearly on jackets, coats & jeans!)
        const freq = 40;
        const warp = Math.sin(nx * Math.PI * 2 * freq);
        const weft = Math.sin(ny * Math.PI * 2 * freq);
        const twill = Math.sin((nx + ny) * Math.PI * 2 * (freq * 0.75));
        const slubX = fbmTile(nx, ny, 4, 32, 2, 83);
        const slubY = fbmTile(nx, ny, 32, 4, 2, 85);
        const crease = fbmTile(nx, ny, 6, 6, 3, 87);
        const weave = warp * 0.34 + weft * 0.34 + twill * 0.32;
        const lum = 208 + weave * 38 + (slubX - 0.5) * 28 + (slubY - 0.5) * 28 + (crease - 0.5) * 34 + fine * 16;
        ar = ag = ab = lum;
        h = clamp01(0.5 + weave * 0.34 + (slubX - 0.5) * 0.18 + (slubY - 0.5) * 0.18 + fine * 0.08);
        rough = 236 + (0.5 - weave * 0.25) * 18 + fine * 8;
        normalStrength = 3.6;
      } else if (kind === 'knit_wool') {
        // Chunky ribbed V-stitch knitted wool for Werder scarf, beanies & winter sweaters
        const cols = 22;
        const rows = 36;
        const ux = (nx * cols) % 1;
        const uy = (ny * rows) % 1;
        const vStitch = Math.sin((uy + Math.abs(ux - 0.5) * 1.15) * Math.PI * 2);
        const rib = Math.cos(ux * Math.PI * 2);
        const fuzz = fbmTile(nx, ny, 48, 48, 2, 91);
        const yarn = vStitch * 0.52 + rib * 0.48;
        const lum = 206 + yarn * 44 + (fuzz - 0.5) * 30 + fine * 20;
        ar = ag = ab = lum;
        h = clamp01(0.5 + yarn * 0.42 + (fuzz - 0.5) * 0.18 + fine * 0.08);
        rough = 246 + fine * 8;
        normalStrength = 4.4;
      } else if (kind === 'skin_micro') {
        // Fine velvety matte human skin pores & subtle warm/cool dermal micro-variation
        const blush = fbmTile(nx, ny, 5, 5, 3, 89);
        const dermal = fbmTile(nx, ny, 16, 16, 3, 93);
        const pores = fbmTile(nx, ny, 64, 64, 2, 97);
        const lum = 236 + (dermal - 0.5) * 14 + (pores - 0.5) * 10 + fine * 5;
        ar = lum + (blush - 0.45) * 10 + 3;
        ag = lum - (blush - 0.5) * 3;
        ab = lum - (blush - 0.45) * 7 - 2;
        h = clamp01(0.52 + (pores - 0.5) * 0.24 + (dermal - 0.5) * 0.10 + fine * 0.04);
        rough = 212 + (1 - pores) * 28 + (dermal - 0.5) * 14;
        normalStrength = 1.4;
      } else if (kind === 'leather_worn') {
        const pebble = fbmTile(nx, ny, 44, 44, 2, 101);
        const crease = fbmTile(nx, ny, 8, 16, 3, 103);
        const scuff = fbmTile(nx, ny, 14, 6, 2, 105);
        const lum = 202 + (pebble - 0.5) * 38 + (crease - 0.5) * 46 + (scuff - 0.5) * 22 + fine * 14;
        ar = lum + 3;
        ag = lum + 1;
        ab = lum - 3;
        h = clamp01(0.5 + (pebble - 0.5) * 0.42 + (crease - 0.5) * 0.36 + fine * 0.08);
        rough = 186 + (1 - crease) * 48 + pebble * 20;
        normalStrength = 3.6;
      } else if (kind === 'horse_coat') {
        // Soft silky-matte short equine hair + gentle organic dapple mottling (natural coat, never bark-like!)
        const fineCoat = fbmTile(nx, ny, 42, 28, 3, 131);
        const dapple = fbmTile(nx, ny, 7, 7, 3, 137);
        const muscleShade = fbmTile(nx, ny, 4, 4, 2, 139);
        const lum = 228 + (fineCoat - 0.5) * 16 + (dapple - 0.5) * 22 + (muscleShade - 0.5) * 14 + fine * 6;
        ar = lum + 2;
        ag = lum + 1;
        ab = lum - 4;
        h = clamp01(0.5 + (fineCoat - 0.5) * 0.24 + (dapple - 0.5) * 0.10 + fine * 0.05);
        rough = 226 + (1 - fineCoat) * 20 + fine * 6;
        normalStrength = 1.25;
      } else if (kind === 'soil_turf') {
        // Crisp meadow earth, dry thatch & micro grass-blade texture for ground, hedges & soil beds
        const clod = fbmTile(nx, ny, 14, 14, 3, 107);
        const blades = fbmTile(nx, ny, 56, 24, 3, 109);
        const thatch = fbmTile(nx, ny, 24, 56, 2, 111);
        const mixDetail = blades * 0.55 + thatch * 0.45;
        const lum = 182 + (clod - 0.5) * 66 + (mixDetail - 0.5) * 58 + fine * 28;
        ar = lum + (thatch > 0.58 ? 10 : 2);
        ag = lum + (blades > 0.52 ? 8 : 0);
        ab = lum - 10;
        h = clamp01(0.5 + (clod - 0.5) * 0.42 + (mixDetail - 0.5) * 0.44 + fine * 0.14);
        rough = 244 + fine * 10;
        normalStrength = 4.2;
      } else if (kind === 'slate_roof') {
        // Overlapping crisp Bremen dark slate shingles / roof tiles with stepped shadow edges
        const cols = 8;
        const rows = 14;
        const row = Math.floor(ny * rows);
        const sx = (nx * cols + (row % 2) * 0.5) % 1;
        const sy = (ny * rows) % 1;
        const colIdx = Math.floor((nx * cols + (row % 2) * 0.5) % cols);
        const bottomLap = sy < 0.12 ? 1 : 0;
        const sideGap = sx < 0.045 || sx > 0.955 ? 1 : 0;
        const edge = Math.max(bottomLap, sideGap);
        const tileVar = hash2(colIdx, row, 113);
        const grain = fbmTile(nx, ny, 24, 24, 3, 127);
        const lum = 192 + (tileVar - 0.5) * 52 + (grain - 0.5) * 30 - bottomLap * 72 - sideGap * 58 + fine * 14;
        ar = lum - 2;
        ag = lum;
        ab = lum + 4;
        h = edge ? 0.12 : clamp01(0.36 + sy * 0.46 + (grain - 0.5) * 0.22);
        rough = 218 + (1 - grain) * 28 + edge * 24;
        normalStrength = 4.4;
      }

      aImg.data[idx] = THREE.MathUtils.clamp(Math.round(ar), 0, 255);
      aImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round(ag), 0, 255);
      aImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round(ab), 0, 255);
      aImg.data[idx + 3] = 255;

      heightField[pIdx] = h;
      const bv = THREE.MathUtils.clamp(Math.round(h * 255), 0, 255);
      bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;

      const rv = THREE.MathUtils.clamp(Math.round(rough), 0, 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const nCanvas = buildNormalCanvasFromHeight(heightField, size, normalStrength);

  return {
    map: configureTex(aCanvas, true, repeatX, repeatY, maxAniso),
    normalMap: configureTex(nCanvas, false, repeatX, repeatY, maxAniso),
    bumpMap: configureTex(bCanvas, false, repeatX, repeatY, maxAniso),
    roughnessMap: configureTex(rCanvas, false, repeatX, repeatY, maxAniso),
  };
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Return a cached 512x512 `{ map, normalMap, bumpMap, roughnessMap }` PBR texture set.
 * Kinds: `wood_weathered`, `wood_painted`, `concrete_paver`, `paver_blocks`,
 * `metal_weathered`, `pvc_weathered`, `fabric_woven`, `knit_wool`, `skin_micro`,
 * `leather_worn`, `horse_coat`, `soil_turf`, `slate_roof`.
 */
export function getPbrTextureSet(kind, repeatX = 1, repeatY = 1, maxAniso = 8) {
  const key = `${kind}:${repeatX}:${repeatY}`;
  if (textureCache.has(key)) return textureCache.get(key);
  if (ART_WEBP_KINDS.has(kind)) {
    const set = loadArtWebpSet(kind, repeatX, repeatY, maxAniso);
    textureCache.set(key, set);
    return set;
  }
  const baseKey = `${kind}:1:1`;
  let base = textureCache.get(baseKey);
  if (!base) {
    // 256x256 seamless Sobel normal + albedo + roughness (~4 mm/texel at 1 m tile, 4x faster boot & 75% less VRAM)
    base = generateMaps(kind, 256, 1, 1, maxAniso);
    textureCache.set(baseKey, base);
  }
  if (repeatX === 1 && repeatY === 1) return base;
  const cloneWithRepeat = (src) => {
    const t = src.clone();
    t.repeat.set(repeatX, repeatY);
    t.needsUpdate = true;
    return t;
  };
  const derived = {
    map: cloneWithRepeat(base.map),
    normalMap: cloneWithRepeat(base.normalMap),
    bumpMap: cloneWithRepeat(base.bumpMap),
    roughnessMap: cloneWithRepeat(base.roughnessMap),
  };
  textureCache.set(key, derived);
  return derived;
}

const uWorldPbrWetness = uniform(0.0);
const uWorldPbrSnow = uniform(0.0);
const uWorldPbrRtLevel = uniform(0.0);

/**
 * Update shared world-space architectural weather patina uniforms (wet darkening + snow ledge dusting).
 */
export function setWorldPbrWeather(wetness = 0.0, snowCover = 0.0) {
  uWorldPbrWetness.value = THREE.MathUtils.clamp(wetness, 0, 1);
  uWorldPbrSnow.value = THREE.MathUtils.clamp(snowCover, 0, 1);
}

/**
 * Inform world PBR materials whether real-time WebGPU ray tracing is active (0 = off, 0.5 = low, 1 = high).
 */
export function setWorldPbrRayTracing(rtLevel = 0.0) {
  uWorldPbrRtLevel.value = THREE.MathUtils.clamp(rtLevel, 0, 1);
}

const triHash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
const triNoise2 = Fn(([p]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  return mix(
    mix(triHash2(i), triHash2(i.add(vec2(1.0, 0.0))), u.x),
    mix(triHash2(i.add(vec2(0.0, 1.0))), triHash2(i.add(vec2(1.0, 1.0))), u.x),
    u.y
  );
});

/**
 * Transform a tangent-space RGB normal sampled in world XZ coordinates (`u = +X`, `v = +Z`)
 * directly into view space using `normalWorldGeometry` — zero mesh `UV0` dependency.
 * Fixes flipped terrain bitangents, rotated road/path tangents, and zero-UV geometries.
 */
export const worldXZNormalToView = Fn(([normalRgb, strength]) => {
  const n = normalize(normalWorldGeometry);
  const tn = normalRgb.mul(2.0).sub(1.0);
  const tAxis = normalize(cross(n, vec3(0.0, 0.0, 1.0)).add(vec3(0.0001, 0.0, 0.0)));
  const bAxis = normalize(cross(tAxis, n));
  const nWorld = normalize(
    tAxis
      .mul(tn.x.mul(strength))
      .add(bAxis.mul(tn.y.mul(strength)))
      .add(n.mul(tn.z.max(0.08)))
  );
  return transformNormalByViewMatrix(nWorld, cameraViewMatrix);
});

/**
 * Transform a world-space facade/roof tangent normal (sampled with sign-safe wall horizontal
 * `u` and world-Y `v`, or roof XZ) into view space using `normalWorldGeometry` — zero `UV0`
 * dependency so zero-UV LoD2 CityGML meshes and OSM extrusions receive accurate normal lighting.
 */
export const worldFacadeNormalToView = Fn(([normalRgb, strength, isRoof]) => {
  const n = normalize(normalWorldGeometry);
  const tn = normalRgb.mul(2.0).sub(1.0);
  const tx = tn.x.mul(strength);
  const ty = tn.y.mul(strength);
  const tz = tn.z.max(0.08);

  const signX = step(0.0, n.x).mul(2.0).sub(1.0);
  const signY = step(0.0, n.y).mul(2.0).sub(1.0);
  const signZ = step(0.0, n.z).mul(2.0).sub(1.0);
  const useXPlane = step(abs(n.z), abs(n.x));

  const nWallZ = vec3(tx.mul(signZ).add(n.x), ty.add(n.y), tz.mul(n.z));
  const nWallX = vec3(tz.mul(n.x), ty.add(n.y), tx.negate().mul(signX).add(n.z));
  const nWall = mix(nWallZ, nWallX, useXPlane);
  const nRoof = vec3(tx.add(n.x), tz.mul(n.y), ty.negate().mul(signY).add(n.z));
  const nWorld = normalize(mix(nWall, nRoof, isRoof));
  return transformNormalByViewMatrix(nWorld, cameraViewMatrix);
});

/**
 * Per-material physical calibration profiles for the WebP / procedural PBR library:
 * - `meanRgb`: measured linear RGB mean of the source albedo map (prevents double-darkening
 *   or chroma-squaring when tinting pre-colored albedos like `wood_weathered` or `soil_turf`)
 * - `chromaKeep`: fraction of source chroma variation kept vs luminance-only detail
 * - `roughRange`: physically grounded `[min, max]` GGX roughness span
 * - `texRough`: `[lo, hi]` value band present in the source `*_rough.webp` file (unpacked to 0..1)
 * - `normalGain`: compensates for Sobel normal map amplitude so surfaces read sculptural, not noisy
 * - `envMap`: balanced sky IBL multiplier paired with calibrated `scene.environmentIntensity`
 * - `wetRough`: target wet-weather roughness multiplier under rain
 * - `isotropic`: enables 37°-rotated 2-octave anti-tiling on non-directional materials
 */
const WORLD_PBR_PROFILES = {
  asphalt_road: {
    meanRgb: [0.053, 0.052, 0.048],
    chromaKeep: 0.80,
    roughRange: [0.58, 0.92],
    texRough: [0.56, 0.94],
    normalGain: 0.72,
    envMap: 0.44,
    wetRough: 0.30,
    isotropic: true,
  },
  sand_gravel: {
    meanRgb: [0.444, 0.374, 0.287],
    chromaKeep: 0.72,
    roughRange: [0.76, 0.96],
    texRough: [0.72, 0.96],
    normalGain: 0.68,
    envMap: 0.36,
    wetRough: 0.46,
    isotropic: true,
  },
  wood_painted: {
    meanRgb: [0.711, 0.683, 0.599],
    chromaKeep: 0.52,
    roughRange: [0.50, 0.86],
    texRough: [0.48, 0.88],
    normalGain: 0.92,
    envMap: 0.52,
    wetRough: 0.40,
    isotropic: false,
  },
  wood_weathered: {
    meanRgb: [0.289, 0.227, 0.175],
    chromaKeep: 0.68,
    roughRange: [0.62, 0.94],
    texRough: [0.58, 0.94],
    normalGain: 0.84,
    envMap: 0.46,
    wetRough: 0.42,
    isotropic: false,
  },
  concrete_paver: {
    meanRgb: [0.434, 0.408, 0.351],
    chromaKeep: 0.72,
    roughRange: [0.64, 0.94],
    texRough: [0.60, 0.94],
    normalGain: 0.72,
    envMap: 0.48,
    wetRough: 0.36,
    isotropic: true,
  },
  paver_blocks: {
    meanRgb: [0.70, 0.60, 0.47],
    chromaKeep: 0.72,
    roughRange: [0.58, 0.94],
    texRough: [0.80, 0.97],
    normalGain: 0.56,
    envMap: 0.52,
    wetRough: 0.34,
    isotropic: false,
  },
  klinker_brick: {
    meanRgb: [0.26, 0.13, 0.08],
    chromaKeep: 0.82,
    roughRange: [0.52, 0.92],
    texRough: [0.82, 0.98],
    normalGain: 0.60,
    envMap: 0.56,
    wetRough: 0.36,
    isotropic: false,
  },
  slate_roof: {
    meanRgb: [0.075, 0.083, 0.088],
    chromaKeep: 0.68,
    roughRange: [0.46, 0.86],
    texRough: [0.44, 0.88],
    normalGain: 0.88,
    envMap: 0.58,
    wetRough: 0.32,
    isotropic: false,
  },
  soil_turf: {
    meanRgb: [0.106, 0.128, 0.033],
    chromaKeep: 0.62,
    roughRange: [0.80, 0.97],
    texRough: [0.76, 0.98],
    normalGain: 0.65,
    envMap: 0.34,
    wetRough: 0.50,
    isotropic: true,
  },
  fabric_woven: {
    meanRgb: [0.69, 0.67, 0.61],
    chromaKeep: 0.50,
    roughRange: [0.82, 0.96],
    texRough: [0.82, 0.98],
    normalGain: 0.44,
    envMap: 0.36,
    wetRough: 0.60,
    isotropic: false,
  },
  knit_wool: {
    meanRgb: [0.66, 0.66, 0.63],
    chromaKeep: 0.50,
    roughRange: [0.86, 0.98],
    texRough: [0.84, 0.98],
    normalGain: 0.48,
    envMap: 0.34,
    wetRough: 0.66,
    isotropic: false,
  },
  metal_weathered: {
    meanRgb: [0.54, 0.54, 0.54],
    chromaKeep: 0.70,
    roughRange: [0.30, 0.66],
    texRough: [0.52, 0.92],
    normalGain: 0.64,
    envMap: 0.86,
    wetRough: 0.50,
    isotropic: true,
  },
  pvc_weathered: {
    meanRgb: [0.68, 0.68, 0.64],
    chromaKeep: 0.48,
    roughRange: [0.42, 0.70],
    texRough: [0.58, 0.92],
    normalGain: 0.52,
    envMap: 0.58,
    wetRough: 0.34,
    isotropic: true,
  },
};

/**
 * Create a world-space triplanar TSL `MeshStandardNodeMaterial` using true Whiteout
 * world-space normal mapping (zero mesh `UV0` dependency), white-balanced albedo
 * normalization (zero double-tinting), unpacked physical roughness contrast, dual-scale
 * isotropic anti-tiling, and live rain/snow weather response.
 */
export function createWorldPbrMaterial(kind, colorHex, opts = {}) {
  const profile = WORLD_PBR_PROFILES[kind] || WORLD_PBR_PROFILES.concrete_paver;
  const {
    tileMeters = 1.4,
    roughness = null,
    metalness = 0.02,
    envMapIntensity = null,
    normalStrength = 1.0,
    albedoBoost = 1.0,
    patinaStrength = kind === 'pvc_weathered' ? 0.48 : 1.0,
    groundAoHeight = 1.35,
    side = THREE.FrontSide,
    transparent = false,
    opacity = 1.0,
    maxAniso = 8,
  } = opts;

  const texSet = getPbrTextureSet(kind, 1, 1, maxAniso);
  const baseCol = new THREE.Color(colorHex);
  const invTile = 1.0 / Math.max(0.15, tileMeters);

  // Calibrate roughness range from physical material profile; caller `roughness` shifts gently rather than flattening
  const [profMinR, profMaxR] = profile.roughRange;
  const profMidR = (profMinR + profMaxR) * 0.5;
  const callerBias = roughness !== null ? THREE.MathUtils.clamp((roughness - 0.90) * 0.35, -0.14, 0.08) : 0.0;
  const effMinR = THREE.MathUtils.clamp(profMinR + callerBias, metalness > 0.25 ? 0.16 : 0.26, 0.90);
  const effMaxR = THREE.MathUtils.clamp(profMaxR + callerBias, effMinR + 0.14, 0.98);
  const effEnvMap = envMapIntensity !== null ? Math.max(envMapIntensity, profile.envMap * 0.78) : profile.envMap;
  const effNormStrength = THREE.MathUtils.clamp(normalStrength * profile.normalGain, 0.18, 1.15);

  const mat = new THREE.MeshStandardNodeMaterial({
    color: colorHex,
    roughness: profMidR,
    metalness,
    envMapIntensity: effEnvMap,
    side,
    transparent,
    opacity,
  });

  const evalTriplanarBasis = () => {
    const n = normalize(normalWorldGeometry);
    const wRaw = pow(abs(n), vec3(4.0));
    const w = wRaw.div(wRaw.x.add(wRaw.y).add(wRaw.z).max(0.0001));
    const signX = step(0.0, n.x).mul(2.0).sub(1.0);
    const signY = step(0.0, n.y).mul(2.0).sub(1.0);
    const signZ = step(0.0, n.z).mul(2.0).sub(1.0);
    // Exact right-handed world-space triplanar coordinates matching OpenGL +Y normal convention
    const uvX = vec2(positionWorld.z.mul(signX.negate()), positionWorld.y).mul(invTile);
    const uvY = vec2(positionWorld.x, positionWorld.z.mul(signY.negate())).mul(invTile);
    const uvZ = vec2(positionWorld.x.mul(signZ), positionWorld.y).mul(invTile);
    return { n, w, signX, signY, signZ, uvX, uvY, uvZ };
  };

  // 37-degree rotated secondary UV for isotropic materials (eliminates periodic tiling grid)
  const rotUv2 = (p) =>
    vec2(p.x.mul(0.7986).sub(p.y.mul(0.6018)), p.x.mul(0.6018).add(p.y.mul(0.7986))).mul(0.47).add(vec2(0.37, 0.19));

  const meanLuma = profile.meanRgb[0] * 0.2126 + profile.meanRgb[1] * 0.7152 + profile.meanRgb[2] * 0.0722;
  const invMeanVec = vec3(
    1.0 / Math.max(0.03, profile.meanRgb[0]),
    1.0 / Math.max(0.03, profile.meanRgb[1]),
    1.0 / Math.max(0.03, profile.meanRgb[2])
  );
  const invMeanLuma = 1.0 / Math.max(0.03, meanLuma);
  const tintVec = vec3(baseCol.r * albedoBoost, baseCol.g * albedoBoost, baseCol.b * albedoBoost);
  const [texRoughLo, texRoughHi] = profile.texRough;
  const invTexRoughSpan = 1.0 / Math.max(0.06, texRoughHi - texRoughLo);

  mat.colorNode = Fn(() => {
    const b = evalTriplanarBasis();
    let cx = texture(texSet.map, b.uvX).rgb;
    let cy = texture(texSet.map, b.uvY).rgb;
    let cz = texture(texSet.map, b.uvZ).rgb;

    if (profile.isotropic) {
      // Dual-scale rotated anti-tiling on non-directional materials (concrete, turf, metal, PVC)
      const mixW = triNoise2(positionWorld.xz.mul(0.11).add(positionWorld.y.mul(0.09))).mul(0.48).add(0.24);
      cx = mix(cx, texture(texSet.map, rotUv2(b.uvX)).rgb, mixW);
      cy = mix(cy, texture(texSet.map, rotUv2(b.uvY)).rgb, mixW);
      cz = mix(cz, texture(texSet.map, rotUv2(b.uvZ)).rgb, mixW);
    }

    const rawTex = cx.mul(b.w.x).add(cy.mul(b.w.y)).add(cz.mul(b.w.z));
    // White-balance source texture around 1.0 so pre-colored maps never double-darken or muddy `colorHex`
    const texNeutral = clamp(rawTex.mul(invMeanVec), vec3(0.18), vec3(2.15));
    const texLuma = clamp(dot(rawTex, vec3(0.2126, 0.7152, 0.0722)).mul(invMeanLuma), 0.18, 1.95);
    const detailMod = mix(vec3(texLuma), texNeutral, float(profile.chromaKeep));

    // Multi-frequency world-space anti-tiling patina + authentic North-German vertical rainwater runoff streaks
    const macroLow = triNoise2(positionWorld.xz.mul(0.085).add(positionWorld.y.mul(0.055)));
    const macroMed = triNoise2(positionWorld.xz.mul(0.31).add(vec2(17.3, 9.1)).add(positionWorld.y.mul(0.19)));
    const streakA = triNoise2(vec2(positionWorld.x.add(positionWorld.z).mul(0.75), positionWorld.y.mul(0.11)));
    const streakB = triNoise2(vec2(positionWorld.x.sub(positionWorld.z).mul(1.85), positionWorld.y.mul(0.18)));
    const rainStreak = smoothstep(0.56, 0.90, streakA.mul(0.65).add(streakB.mul(0.35))).mul(float(1.0).sub(abs(b.n.y)));
    const macroField = macroLow.mul(0.62).add(macroMed.mul(0.38));
    const macroShade = mix(float(0.84), float(1.12), macroField).sub(rainStreak.mul(patinaStrength * 0.14));
    const weatherHue = mix(vec3(0.95, 0.98, 1.02), vec3(1.04, 1.01, 0.96), macroLow);

    // Subtle north-facing (-Z) & upward damp moss/lichen patina for Bremen's humid maritime climate
    const northDamp = clamp(b.n.z.negate().mul(0.65).add(b.n.y.max(0.0).mul(0.42)), 0.0, 1.0);
    const mossMask = smoothstep(0.54, 0.88, macroField).mul(northDamp).mul(patinaStrength * 0.16);
    const baseAlbed = clamp(detailMod.mul(tintVec).mul(macroShade).mul(weatherHue), vec3(0.0), vec3(0.90));
    const weatheredCol = mix(baseAlbed, vec3(0.14, 0.19, 0.11), mossMask);

    // Architectural grounding AO near earth + deep under-soffit/arch/overhang bounce shadow (`n.y < 0`)
    const groundAo = mix(float(0.74), float(1.0), smoothstep(-0.3, groundAoHeight, positionWorld.y));
    const soffitAo = mix(float(0.52), float(1.0), smoothstep(-0.68, 0.08, b.n.y));

    // Porous rain darkening & winter upward-facing ledge snow dusting
    const rainGate = smoothstep(0.28, 0.88, uWorldPbrWetness).mul(float(1.0).sub(uWorldPbrSnow));
    const wetDark = mix(float(1.0), float(0.66), rainGate.mul(0.74));
    const snowLedge = smoothstep(0.58, 0.90, b.n.y).mul(smoothstep(0.10, 0.76, uWorldPbrSnow));
    return mix(weatheredCol.mul(groundAo).mul(soffitAo).mul(wetDark), vec3(0.76, 0.81, 0.87), snowLedge.mul(0.82));
  })();

  // True Whiteout World-Space Triplanar Normal Mapping (zero UV0 dependency, exact on all 6 faces!)
  mat.normalNode = Fn(() => {
    const b = evalTriplanarBasis();
    const camDist = length(positionWorld.sub(cameraPosition));
    // Smoothly taper high-frequency normal relief at medium-far distance to prevent sub-pixel shimmer
    const distScale = smoothstep(72.0, 6.0, camDist).mul(0.66).add(0.34);
    const s = float(effNormStrength).mul(distScale);

    const tnx = texture(texSet.normalMap, b.uvX).rgb.mul(2.0).sub(1.0);
    const tny = texture(texSet.normalMap, b.uvY).rgb.mul(2.0).sub(1.0);
    const tnz = texture(texSet.normalMap, b.uvZ).rgb.mul(2.0).sub(1.0);

    const nX = vec3(tnx.z.max(0.08).mul(b.n.x), tnx.y.mul(s).add(b.n.y), tnx.x.negate().mul(s).mul(b.signX).add(b.n.z));
    const nY = vec3(tny.x.mul(s).add(b.n.x), tny.z.max(0.08).mul(b.n.y), tny.y.negate().mul(s).mul(b.signY).add(b.n.z));
    const nZ = vec3(tnz.x.mul(s).mul(b.signZ).add(b.n.x), tnz.y.mul(s).add(b.n.y), tnz.z.max(0.08).mul(b.n.z));

    const nWorld = normalize(nX.mul(b.w.x).add(nY.mul(b.w.y)).add(nZ.mul(b.w.z)));
    return transformNormalByViewMatrix(nWorld, cameraViewMatrix);
  })();

  mat.roughnessNode = Fn(() => {
    const b = evalTriplanarBasis();
    const rx = texture(texSet.roughnessMap, b.uvX).r;
    const ry = texture(texSet.roughnessMap, b.uvY).r;
    const rz = texture(texSet.roughnessMap, b.uvZ).r;
    const rTex = rx.mul(b.w.x).add(ry.mul(b.w.y)).add(rz.mul(b.w.z));
    // Unpack narrow source roughness map band into full [0..1] micro-roughness contrast
    const rNorm = clamp(rTex.sub(texRoughLo).mul(invTexRoughSpan), 0.0, 1.0);
    const macroRough = triNoise2(positionWorld.xz.mul(0.16).add(positionWorld.y.mul(0.11))).sub(0.5).mul(0.14);
    const dryRough = clamp(mix(float(effMinR), float(effMaxR), rNorm).add(macroRough), 0.14, 0.98);

    // Rain wetness lowers surface roughness for realistic wet sheen; winter snow restores matte snow roughness
    const rainGate = smoothstep(0.28, 0.88, uWorldPbrWetness).mul(float(1.0).sub(uWorldPbrSnow));
    const wetFloor = mix(float(0.16), float(0.11), uWorldPbrRtLevel);
    const wetRough = mix(dryRough, dryRough.mul(profile.wetRough).max(wetFloor), rainGate.mul(0.84));
    const snowLedge = smoothstep(0.58, 0.90, b.n.y).mul(smoothstep(0.10, 0.76, uWorldPbrSnow));
    return clamp(mix(wetRough, float(0.76), snowLedge.mul(0.82)), 0.10, 0.98);
  })();

  return mat;
}

/**
 * Upgrade a GLTF/skinned MeshStandardMaterial into a WebGPU TSL NodeMaterial that
 * composites BOTH the original GLB base/normal maps AND a high-res 512x512 detail
 * albedo + tangent-space normal + roughness set (fixes Three.js ignoring `bumpMap`
 * whenever a GLB material already carries a `normalMap`!).
 */
export function upgradeCharacterPbrMaterial(srcMat, kind, opts = {}) {
  const {
    detailScale = 8.0,
    albedoMix = 0.52,
    albedoBoost = 1.24,
    albedoLift = 1.0,
    normalStrength = 0.95,
    baseNormalScale = 1.0,
    roughness = 0.90,
    metalness = 0.0,
    envMapIntensity = 0.16,
    sheen = 0.0,
    sheenRoughness = 0.92,
    sheenColor = 0x808884,
    fuzzStrength = kind === 'knit_wool' ? 0.09 : 0.0,
    skinWarmth = kind === 'skin_micro' ? 0.16 : 0.0,
    rainDarken = (kind === 'fabric_woven' || kind === 'knit_wool')
      ? 0.22
      : (kind === 'leather_worn' ? 0.16 : 0.0),
    wetnessUniform = null,
    maxAniso = 8,
  } = opts;

  const profile = WORLD_PBR_PROFILES[kind] || null;
  const effNormalStrength = profile ? normalStrength * Math.min(1.0, profile.normalGain * 1.15) : normalStrength;
  const effEnvMap = Math.max(envMapIntensity, kind === 'leather_worn' ? 0.52 : kind === 'skin_micro' ? 0.28 : 0.34);
  const [texRoughLo, texRoughHi] = profile ? profile.texRough : [0.72, 0.98];
  const invTexRoughSpan = 1.0 / Math.max(0.08, texRoughHi - texRoughLo);

  const texSet = getPbrTextureSet(kind, 1, 1, maxAniso);
  const sourceNormalMap = srcMat.normalMap || srcMat.userData?._charPbrSourceNormalMap || null;
  const MatCtor = sheen > 0 ? THREE.MeshPhysicalNodeMaterial : THREE.MeshStandardNodeMaterial;
  const mat = new MatCtor({
    name: srcMat.name || kind,
    color: srcMat.color ? srcMat.color.clone() : new THREE.Color(0xffffff),
    map: srcMat.map || null,
    alphaMap: srcMat.alphaMap || null,
    side: srcMat.side ?? THREE.FrontSide,
    transparent: Boolean(srcMat.transparent),
    opacity: srcMat.opacity ?? 1.0,
    alphaTest: srcMat.alphaTest ?? 0,
    depthWrite: srcMat.depthWrite ?? true,
    roughness,
    metalness,
    envMapIntensity: effEnvMap,
  });
  if (sheen > 0) {
    mat.sheen = sheen;
    mat.sheenRoughness = sheenRoughness;
    mat.sheenColor = new THREE.Color(sheenColor);
  }
  if (srcMat.map) srcMat.map.anisotropy = maxAniso;
  if (sourceNormalMap) sourceNormalMap.anisotropy = maxAniso;

  const colTint = srcMat.color
    ? vec3(srcMat.color.r, srcMat.color.g, srcMat.color.b)
    : vec3(1.0, 1.0, 1.0);
  const detUv = uv().mul(detailScale);
  const roughSpan = Math.max(0.16, roughness * 0.34);

  // Composite original GLB albedo with crisp 512px micro-texture, optional grazing cloth fuzz,
  // warm dermal terminator wrap (matte skin, zero plastic glare), and capillary rain darkening.
  mat.colorNode = Fn(() => {
    const baseRgb = srcMat.map ? texture(srcMat.map, uv()).rgb.mul(colTint) : colTint;
    const detRgb = texture(texSet.map, detUv).rgb;
    // Normalize detail around 1.0 (canvas average ~0.82 -> detRgb * 1.22 centers bright/dark micro-contrast)
    const mod = mix(vec3(1.0), detRgb.mul(albedoBoost), albedoMix);
    let col = albedoLift !== 1.0 ? baseRgb.mul(albedoLift).mul(mod) : baseRgb.mul(mod);

    if (fuzzStrength > 0 || skinWarmth > 0) {
      const vDir = normalize(cameraPosition.sub(positionWorld));
      const nDotV = abs(dot(normalize(normalWorld), vDir));
      const grazing = pow(clamp(float(1.0).sub(nDotV), 0.0001, 1.0), 3.2);
      if (fuzzStrength > 0) {
        // Soft textile micro-fiber rim scatter on coats, knit wool & denim
        col = col.add(mix(col, vec3(0.62, 0.66, 0.68), 0.55).mul(grazing).mul(fuzzStrength));
      }
      if (skinWarmth > 0) {
        // Subtle warm dermal hemoglobin wrap at grazing angles (zero glossy plastic highlight!)
        const dermalRim = vec3(0.28, 0.10, 0.06).mul(grazing).mul(skinWarmth);
        col = col.add(dermalRim.mul(col.max(vec3(0.08))));
      }
    }

    if (rainDarken > 0) {
      // Capillary darkening tracks live mat.roughness drops from weather coupling (zero effect when dry)
      const roughDamp = smoothstep(0.05, roughSpan, float(roughness).sub(materialRoughness));
      const dampAmt = wetnessUniform
        ? roughDamp.max(smoothstep(0.28, 0.90, wetnessUniform))
        : roughDamp;
      col = col.mul(mix(float(1.0), float(1.0 - rainDarken), dampAmt));
    }

    return col;
  })();

  // Whiteout tangent-space normal blend: combines GLB fold/sculpt normalMap + calibrated detail normalMap
  mat.normalNode = Fn(() => {
    const detN = texture(texSet.normalMap, detUv).rgb.mul(2.0).sub(1.0);
    if (sourceNormalMap) {
      const baseN = texture(sourceNormalMap, uv()).rgb.mul(2.0).sub(1.0);
      const bx = baseN.x.mul(baseNormalScale).add(detN.x.mul(effNormalStrength));
      const by = baseN.y.mul(baseNormalScale).add(detN.y.mul(effNormalStrength));
      const bz = baseN.z.max(0.15);
      const merged = normalize(vec3(bx, by, bz)).mul(0.5).add(0.5);
      return normalMap(merged, vec2(1.0, 1.0));
    }
    return normalMap(texture(texSet.normalMap, detUv).rgb, vec2(effNormalStrength, effNormalStrength));
  })();

  // Unpack narrow source roughness map band into micro-roughness variation + live weather coupling
  mat.roughnessNode = Fn(() => {
    const rRaw = texture(texSet.roughnessMap, detUv).r;
    const rNorm = clamp(rRaw.sub(texRoughLo).mul(invTexRoughSpan), 0.0, 1.0);
    const baseR = wetnessUniform
      ? mix(
          materialRoughness,
          materialRoughness.mul(0.62).max(0.38),
          smoothstep(0.28, 0.90, wetnessUniform).mul(0.74)
        )
      : materialRoughness;
    return clamp(mix(baseR.mul(0.80), baseR.mul(1.12).min(0.98), rNorm), 0.16, 0.98);
  })();

  mat.userData = {
    ...(srcMat.userData || {}),
    _baseRoughness: roughness,
    _charPbrSourceNormalMap: sourceNormalMap,
    _charPbrPolished: true,
  };
  return mat;
}
