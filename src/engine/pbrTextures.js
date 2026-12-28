import * as THREE from 'three/webgpu';
import {
  Fn,
  uv,
  positionWorld,
  normalWorld,
  texture,
  normalMap,
  normalize,
  abs,
  pow,
  vec2,
  vec3,
  float,
  mix,
  clamp,
  smoothstep,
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
  'wood_painted',
  'wood_weathered',
  'concrete_paver',
  'klinker_brick',
  'slate_roof',
  'paver_blocks',
  'soil_turf',
  'fabric_woven',
  'knit_wool',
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
        const rib = Math.sin(nx * Math.PI * 24) * 0.5 + 0.5;
        const brush = fbmTile(nx, ny, 48, 8, 3, 61);
        const patina = fbmTile(nx, ny, 7, 7, 3, 67);
        const rustSpot = Math.max(0, patina - 0.64) * 2.8;
        const lum = 192 + (rib - 0.5) * 34 + (brush - 0.5) * 38 + (patina - 0.5) * 32 + fine * 14;
        ar = lum + rustSpot * 24;
        ag = lum - rustSpot * 8;
        ab = lum - rustSpot * 24;
        h = clamp01(0.5 + (rib - 0.5) * 0.34 + (brush - 0.5) * 0.28 + (patina - 0.5) * 0.22);
        rough = 176 + patina * 64 + rustSpot * 30;
        normalStrength = 3.0;
      } else if (kind === 'pvc_weathered') {
        const dust = fbmTile(nx, ny, 8, 8, 3, 73);
        const scuff = fbmTile(nx, ny, 36, 12, 3, 79);
        const streak = fbmTile(nx, ny, 4, 24, 2, 81);
        const lum = 216 + (dust - 0.5) * 34 + (scuff - 0.5) * 28 - Math.max(0, streak - 0.58) * 34 + fine * 10;
        ar = lum;
        ag = lum + 1;
        ab = lum - 5;
        h = clamp01(0.5 + (scuff - 0.5) * 0.36 + (dust - 0.5) * 0.18 + fine * 0.08);
        rough = 212 + dust * 36 + fine * 10;
        normalStrength = 2.4;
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

/**
 * Create a world-space triplanar TSL `MeshStandardNodeMaterial` whose 512x512 albedo,
 * tangent-space normal, and roughness maps tile cleanly in real metric meters (`tileMeters`)
 * regardless of mesh scale or geometry UV stretching (Grandstand beams, hotel walls,
 * pavers, roofs, fences, rails, Zirkuswagen, stables, curbs).
 */
export function createWorldPbrMaterial(kind, colorHex, opts = {}) {
  const {
    tileMeters = 1.4,
    roughness = 0.90,
    metalness = 0.02,
    envMapIntensity = 0.20,
    normalStrength = 1.15,
    albedoBoost = 1.16,
    side = THREE.FrontSide,
    transparent = false,
    opacity = 1.0,
    maxAniso = 8,
  } = opts;

  const texSet = getPbrTextureSet(kind, 1, 1, maxAniso);
  const baseCol = new THREE.Color(colorHex);
  const invTile = 1.0 / Math.max(0.15, tileMeters);

  const mat = new THREE.MeshStandardNodeMaterial({
    color: colorHex,
    roughness,
    metalness,
    envMapIntensity,
    side,
    transparent,
    opacity,
  });

  // Neutralize luminance of neutral/colored photographic WebP maps so bright architectural surfaces stay luminous
  const effBoost = kind === 'soil_turf' || kind === 'klinker_brick' || kind === 'slate_roof' ? 1.24 : albedoBoost;

  const evalTriplanarWeights = Fn(() => {
    const w = pow(abs(normalWorld), vec3(4.0));
    const sum = w.x.add(w.y).add(w.z).max(0.0001);
    return w.div(sum);
  });

  const uvX = positionWorld.zy.mul(invTile);
  const uvY = positionWorld.xz.mul(invTile);
  const uvZ = positionWorld.xy.mul(invTile);

  // Neutralize the dark average of our 512px albedo canvas (~0.78) so bright painted wood & plaster
  // keep crisp contrast WITHOUT making the scene dimmer!
  const tintVec = vec3(baseCol.r * effBoost, baseCol.g * effBoost, baseCol.b * effBoost);

  mat.colorNode = Fn(() => {
    const w = evalTriplanarWeights();
    const cx = texture(texSet.map, uvX).rgb;
    const cy = texture(texSet.map, uvY).rgb;
    const cz = texture(texSet.map, uvZ).rgb;
    const texCol = cx.mul(w.x).add(cy.mul(w.y)).add(cz.mul(w.z));
    // Soft vertical earth-splash grounding AO near ground + subtle warm upward sky-bounce
    const groundAo = mix(float(0.80), float(1.0), smoothstep(-0.3, 1.35, positionWorld.y));
    const upLift = float(1.0).add(normalWorld.y.max(0.0).mul(0.06));
    return texCol.mul(tintVec).mul(groundAo).mul(upLift);
  })();

  mat.normalNode = Fn(() => {
    const w = evalTriplanarWeights();
    const nx = texture(texSet.normalMap, uvX).rgb;
    const ny = texture(texSet.normalMap, uvY).rgb;
    const nz = texture(texSet.normalMap, uvZ).rgb;
    const blended = nx.mul(w.x).add(ny.mul(w.y)).add(nz.mul(w.z));
    return normalMap(blended, vec2(normalStrength, normalStrength));
  })();

  mat.roughnessNode = Fn(() => {
    const w = evalTriplanarWeights();
    const rx = texture(texSet.roughnessMap, uvX).r;
    const ry = texture(texSet.roughnessMap, uvY).r;
    const rz = texture(texSet.roughnessMap, uvZ).r;
    const rTex = rx.mul(w.x).add(ry.mul(w.y)).add(rz.mul(w.z));
    return clamp(mix(float(roughness * 0.88), float(Math.min(0.99, roughness * 1.08)), rTex), 0.12, 0.99);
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
    normalStrength = 0.95,
    baseNormalScale = 1.0,
    roughness = 0.90,
    metalness = 0.0,
    envMapIntensity = 0.16,
    sheen = 0.0,
    sheenRoughness = 0.92,
    sheenColor = 0x808884,
    maxAniso = 8,
  } = opts;

  const texSet = getPbrTextureSet(kind, 1, 1, maxAniso);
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
    envMapIntensity,
  });
  if (sheen > 0) {
    mat.sheen = sheen;
    mat.sheenRoughness = sheenRoughness;
    mat.sheenColor = new THREE.Color(sheenColor);
  }
  if (srcMat.map) srcMat.map.anisotropy = maxAniso;
  if (srcMat.normalMap) srcMat.normalMap.anisotropy = maxAniso;

  const colTint = srcMat.color
    ? vec3(srcMat.color.r, srcMat.color.g, srcMat.color.b)
    : vec3(1.0, 1.0, 1.0);
  const detUv = uv().mul(detailScale);

  // Composite original GLB albedo with crisp 512px micro-texture contrast (normalized to preserve brightness!)
  mat.colorNode = Fn(() => {
    const baseRgb = srcMat.map ? texture(srcMat.map, uv()).rgb.mul(colTint) : colTint;
    const detRgb = texture(texSet.map, detUv).rgb;
    // Normalize detail around 1.0 (canvas average ~0.82 -> detRgb * 1.22 centers bright/dark micro-contrast)
    const mod = mix(vec3(1.0), detRgb.mul(albedoBoost), albedoMix);
    return baseRgb.mul(mod);
  })();

  // Whiteout tangent-space normal blend: combines GLB fold/sculpt normalMap + 512px weave/pore/leather detail normalMap!
  mat.normalNode = Fn(() => {
    const detN = texture(texSet.normalMap, detUv).rgb.mul(2.0).sub(1.0);
    if (srcMat.normalMap) {
      const baseN = texture(srcMat.normalMap, uv()).rgb.mul(2.0).sub(1.0);
      const bx = baseN.x.mul(baseNormalScale).add(detN.x.mul(normalStrength));
      const by = baseN.y.mul(baseNormalScale).add(detN.y.mul(normalStrength));
      const bz = baseN.z.max(0.15);
      const merged = normalize(vec3(bx, by, bz)).mul(0.5).add(0.5);
      return normalMap(merged, vec2(1.0, 1.0));
    }
    return normalMap(texture(texSet.normalMap, detUv).rgb, vec2(normalStrength, normalStrength));
  })();

  mat.roughnessNode = Fn(() => {
    const rVal = texture(texSet.roughnessMap, detUv).r;
    return clamp(mix(float(roughness * 0.86), float(Math.min(0.99, roughness * 1.08)), rVal), 0.18, 0.99);
  })();

  mat.userData = { ...(srcMat.userData || {}), _baseRoughness: roughness };
  return mat;
}
