import * as THREE from 'three/webgpu';
import {
  Fn,
  positionWorld,
  uv,
  uniform,
  texture,
  normalMap,
  attribute,
  mix,
  clamp,
  smoothstep,
  sin,
  cos,
  dot,
  fract,
  floor,
  vec2,
  vec3,
  float,
  max,
  abs,
  pow,
  length,
  time,
  cameraPosition,
  normalize,
} from 'three/tsl';
import {
  DETAIL_CENTER,
  DETAIL_DEPTH,
  DETAIL_WIDTH,
  GROUND_DEPTH,
  GROUND_WIDTH,
  OVAL_SPEC,
  TOWER_POSITION,
  TOWER_ROTATION,
  TRACK_ROTATION,
  sampleOvalLoop,
} from '../config/site.js';
import { getPbrTextureSet, createWorldPbrMaterial } from '../engine/pbrTextures.js';

function fallbackRawHeight(x, z) {
  return Math.sin(x * 0.012) * 0.38 + Math.sin(z * 0.018 + 0.7) * 0.25 + Math.sin((x + z) * 0.032) * 0.09;
}

/** Fast 2D point-in-polygon + distance-to-boundary check for pond basin carving. */
function pointInPolyAndDist(px, pz, pts) {
  let inside = false;
  let minD2 = Infinity;
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
    const dx = xj - xi;
    const dz = zj - zi;
    const denom = dx * dx + dz * dz;
    const t = denom < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - xi) * dx + (pz - zi) * dz) / denom));
    const cx = xi + dx * t;
    const cz = zi + dz * t;
    const d2 = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
    if (d2 < minD2) minD2 = d2;
  }
  return { inside, dist: Math.sqrt(minD2) };
}

export async function createTerrainSystem(scene, renderer, onOrthophotoLoaded) {
  // 1. Load real Bremen 1 m LiDAR DGM1 grid + metadata + OSM nature polygons
  let dgmGrid = null;
  let dgmMeta = null;
  let natureData = null;

  const [metaRes, binRes, natureRes] = await Promise.allSettled([
    fetch('./assets/geodata/dgm1-terrain.json').then((r) => (r.ok ? r.json() : null)),
    fetch('./assets/geodata/dgm1-terrain.bin').then((r) => (r.ok ? r.arrayBuffer() : null)),
    fetch('./assets/geodata/site-nature.json').then((r) => (r.ok ? r.json() : null)),
  ]);

  if (metaRes.status === 'fulfilled' && metaRes.value && binRes.status === 'fulfilled' && binRes.value) {
    dgmMeta = metaRes.value;
    dgmGrid = new Float32Array(binRes.value);
  }
  if (natureRes.status === 'fulfilled' && natureRes.value) {
    natureData = natureRes.value;
  }

  // Precompute bounding boxes for all 12 real OSM ponds so terrain carving is O(1) almost everywhere
  const pondBounds = (natureData?.water || [])
    .filter((p) => p.points && p.points.length >= 3)
    .map((p) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of p.points) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return { name: p.name || '', points: p.points, minX, maxX, minZ, maxZ };
    });

  function pondCarveDepth(wx, wz) {
    let carve = 0;
    for (let i = 0; i < pondBounds.length; i++) {
      const pb = pondBounds[i];
      if (wx < pb.minX - 5 || wx > pb.maxX + 5 || wz < pb.minZ - 5 || wz > pb.maxZ + 5) continue;
      const res = pointInPolyAndDist(wx, wz, pb.points);
      if (res.inside) {
        // Smooth natural bowl down to -0.82 m inside every Bremen pond
        const d = 0.16 + THREE.MathUtils.smoothstep(res.dist, 0.0, 6.5) * 0.66;
        if (d > carve) carve = d;
      } else if (res.dist < 4.5) {
        // Gentle sloped bank rim right outside shoreline
        const rim = (1 - THREE.MathUtils.smoothstep(res.dist, 0.0, 4.5)) * 0.16;
        if (rim > carve) carve = rim;
      }
    }
    return carve;
  }

  function isInPond(wx, wz, margin = 1.2) {
    for (let i = 0; i < pondBounds.length; i++) {
      const pb = pondBounds[i];
      if (wx < pb.minX - margin || wx > pb.maxX + margin || wz < pb.minZ - margin || wz > pb.maxZ + margin) continue;
      const res = pointInPolyAndDist(wx, wz, pb.points);
      if (res.inside || res.dist < margin) return true;
    }
    return false;
  }

  const gridW = dgmMeta?.width || 256;
  const gridH = dgmMeta?.height || 256;
  const fallbackDatum = fallbackRawHeight(TOWER_POSITION.x, TOWER_POSITION.z);

  function sampleRawDgm(worldX, worldZ) {
    if (!dgmGrid) {
      return fallbackRawHeight(worldX, worldZ) - fallbackDatum;
    }
    const u = THREE.MathUtils.clamp(worldX / GROUND_WIDTH + 0.5, 0, 1);
    const v = THREE.MathUtils.clamp(worldZ / GROUND_DEPTH + 0.5, 0, 1);
    const fx = u * (gridW - 1);
    const fy = v * (gridH - 1);
    const x0 = Math.min(gridW - 2, Math.floor(fx));
    const y0 = Math.min(gridH - 2, Math.floor(fy));
    const dx = fx - x0;
    const dy = fy - y0;
    const h00 = dgmGrid[y0 * gridW + x0];
    const h10 = dgmGrid[y0 * gridW + x0 + 1];
    const h01 = dgmGrid[(y0 + 1) * gridW + x0];
    const h11 = dgmGrid[(y0 + 1) * gridW + x0 + 1];
    return (h00 * (1 - dx) + h10 * dx) * (1 - dy) + (h01 * (1 - dx) + h11 * dx) * dy;
  }

  const towerDgmDatum = sampleRawDgm(TOWER_POSITION.x, TOWER_POSITION.z);

  // Authoritative surveyed terrain height (m relative to tower base = 0.0),
  // with carved pond basins & minimal 4.5..11.5 m tower plinth blend.
  function sampleTerrainHeight(worldX, worldZ) {
    const distTower = Math.hypot(worldX - TOWER_POSITION.x, worldZ - TOWER_POSITION.z);
    const padBlend = THREE.MathUtils.smoothstep(distTower, 4.5, 11.5);
    const raw = (sampleRawDgm(worldX, worldZ) - towerDgmDatum) * padBlend;
    return raw - pondCarveDepth(worldX, worldZ);
  }

  function terrainAtTowerLocal(localX, localZ) {
    const wx = TOWER_POSITION.x + localX * Math.cos(TOWER_ROTATION) + localZ * Math.sin(TOWER_ROTATION);
    const wz = TOWER_POSITION.z - localX * Math.sin(TOWER_ROTATION) + localZ * Math.cos(TOWER_ROTATION);
    return sampleTerrainHeight(wx, wz);
  }

  function terrainAtTrackLocal(localX, localZ) {
    const wx = TOWER_POSITION.x + localX * Math.cos(TRACK_ROTATION) + localZ * Math.sin(TRACK_ROTATION);
    const wz = TOWER_POSITION.z - localX * Math.sin(TRACK_ROTATION) + localZ * Math.cos(TRACK_ROTATION);
    return sampleTerrainHeight(wx, wz);
  }

  // 2. Load textures — crisp 3200x2808 official 2025 HD DOP10 + tileable PBR normal maps
  const texLoader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.getMaxAnisotropy ? renderer.getMaxAnisotropy() : 8);

  const loadTex = (url, isColor = true, onLoad = null, fallbackUrl = null, repeat = false) => {
    const t = texLoader.load(
      url,
      (loaded) => {
        if (isColor) loaded.colorSpace = THREE.SRGBColorSpace;
        loaded.anisotropy = maxAniso;
        if (onLoad) onLoad(loaded);
      },
      undefined,
      () => {
        if (fallbackUrl) {
          texLoader.load(fallbackUrl, (fb) => {
            t.image = fb.image;
            t.needsUpdate = true;
            if (onLoad) onLoad(t);
          });
        } else if (onLoad) {
          onLoad(null);
        }
      }
    );
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    return t;
  };

  const orthoTex = loadTex(
    './assets/geodata/site-orthophoto-2025-hd.jpg',
    true,
    () => {
      if (onOrthophotoLoaded) onOrthophotoLoaded(true);
    },
    './assets/reference/site-orthophoto-2025.jpg'
  );
  const detailTex = loadTex('./assets/reference/tower-orthophoto-2025-detail.jpg', true);
  const surfaceMaskTex = loadTex('./assets/geodata/site-surface-mask.png', false);
  const trackGrassTex = loadTex('./assets/textures/racecourse-grass.jpg', true, null, null, true);

  // Tileable PBR micro-relief normal maps for close-up ground realism in Walk mode
  const turfNormalTex = loadTex('./assets/textures/pbr/turf-normal.png', false, null, null, true);
  const sandNormalTex = loadTex('./assets/textures/pbr/sand-normal.png', false, null, null, true);
  const asphaltNormalTex = loadTex('./assets/textures/pbr/asphalt-normal.png', false, null, null, true);

  // Also cache CPU-side surface mask pixels so near-field 3D grass skips asphalt/buildings cleanly
  let maskDataCpu = null;
  let maskSizeCpu = 0;
  let maskHeightCpu = 0;
  const maskProbeImg = new Image();
  maskProbeImg.onload = () => {
    const c = document.createElement('canvas');
    c.width = maskProbeImg.width;
    c.height = maskProbeImg.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(maskProbeImg, 0, 0);
    maskDataCpu = ctx.getImageData(0, 0, c.width, c.height).data;
    maskSizeCpu = c.width;
    maskHeightCpu = c.height;
  };
  maskProbeImg.src = './assets/geodata/site-surface-mask.png';

  function sampleHardMaskCpu(wx, wz) {
    if (!maskDataCpu || !maskSizeCpu) return 0;
    const mh = maskHeightCpu || maskSizeCpu;
    const px = Math.max(0, Math.min(maskSizeCpu - 1, Math.round((wx / GROUND_WIDTH + 0.5) * (maskSizeCpu - 1))));
    const pz = Math.max(0, Math.min(mh - 1, Math.round((wz / GROUND_DEPTH + 0.5) * (mh - 1))));
    return maskDataCpu[(pz * maskSizeCpu + px) * 4 + 2] / 255;
  }

  const cosTwCpu = Math.cos(-TOWER_ROTATION);
  const sinTwCpu = Math.sin(-TOWER_ROTATION);
  const cosTrCpu = Math.cos(-TRACK_ROTATION);
  const sinTrCpu = Math.sin(-TRACK_ROTATION);

  function sampleSurfaceKind(wx, wz) {
    const lrx = wx - TOWER_POSITION.x;
    const lrz = wz - TOWER_POSITION.z;

    // 1. 1907 Grandstand timber terrace/steps & Führring gravel-sand parade ring (towerLocal)
    const tlx = lrx * cosTwCpu + lrz * sinTwCpu;
    const tlz = -lrx * sinTwCpu + lrz * cosTwCpu;
    if (tlx >= 6 && tlx <= 66 && tlz >= -5 && tlz <= 16) {
      return 'wood';
    }
    const fhrEllR = Math.hypot((tlx - 48) / 18.5, (tlz - 46) / 11.2);
    if (fhrEllR >= 0.78 && fhrEllR <= 1.22) {
      return 'sand';
    }

    // 2. Curved Sandbahn service lane outside the 1.8 km racecourse oval (trackLocal)
    const tx = lrx * cosTrCpu + lrz * sinTrCpu;
    const tz = -lrx * sinTrCpu + lrz * cosTrCpu;
    const odx = Math.max(0, Math.abs(tx - OVAL_SPEC.cx) - OVAL_SPEC.straightHalf);
    const odz = tz - OVAL_SPEC.cz;
    const rOval = Math.hypot(odx, odz);
    if (rOval >= OVAL_SPEC.rOuter - 0.5 && rOval <= OVAL_SPEC.rSandOuter + 0.8) {
      return 'sand';
    }

    // 3. Cached CPU surface mask (R = basin, G = turf, B = hard asphalt/plazas/cycleways)
    if (!maskDataCpu || !maskSizeCpu) return 'turf';
    const mh = maskHeightCpu || maskSizeCpu;
    const px = Math.max(0, Math.min(maskSizeCpu - 1, Math.round((wx / GROUND_WIDTH + 0.5) * (maskSizeCpu - 1))));
    const pz = Math.max(0, Math.min(mh - 1, Math.round((wz / GROUND_DEPTH + 0.5) * (mh - 1))));
    const idx = (pz * maskSizeCpu + px) * 4;
    const maskR = maskDataCpu[idx] / 255;
    const maskG = maskDataCpu[idx + 1] / 255;
    const maskB = maskDataCpu[idx + 2] / 255;

    if (maskB > 0.45) return 'asphalt';
    if (maskG > 0.35 || maskR > 0.35) return 'turf';
    return 'turf';
  }

  const uWetness = uniform(0.25);
  const uRainStrength = uniform(0.0);
  const uDaylight = uniform(0.2);
  const uWindVec = uniform(new THREE.Vector2(1, 0));
  const uWindSpeed = uniform(0.5);
  const uSpringMix = uniform(0.0);
  const uSummerMix = uniform(0.0);
  const uAutumnMix = uniform(0.0);
  const uWinterMix = uniform(0.0);
  const uSnowCover = uniform(0.0);
  const uFrost = uniform(0.0);
  const uIceStrength = uniform(0.0);

  const hash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
  const vnoise = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
    return mix(
      mix(hash2(i), hash2(i.add(vec2(1, 0))), u.x),
      mix(hash2(i.add(vec2(0, 1))), hash2(i.add(vec2(1, 1))), u.x),
      u.y
    );
  });

  function makeTerrainGeometry(width, depth, segX, segZ, centerX = 0, centerZ = 0, yOffset = 0) {
    const geom = new THREE.PlaneGeometry(width, depth, segX, segZ);
    const pos = geom.attributes.position;
    const bankArr = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const wx = centerX + pos.getX(i);
      const wz = centerZ - pos.getY(i);
      const carve = pondCarveDepth(wx, wz);
      const distTower = Math.hypot(wx - TOWER_POSITION.x, wz - TOWER_POSITION.z);
      const padBlend = THREE.MathUtils.smoothstep(distTower, 4.5, 11.5);
      const h = (sampleRawDgm(wx, wz) - towerDgmDatum) * padBlend - carve;
      pos.setZ(i, h + yOffset);
      bankArr[i] = Math.min(1, carve / 0.35);
    }
    geom.setAttribute('aBank', new THREE.BufferAttribute(bankArr, 1));
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    return geom;
  }

  // Exact stadium-oval radial distance directly inside TSL
  const cosTr = Math.cos(-TRACK_ROTATION);
  const sinTr = Math.sin(-TRACK_ROTATION);

  const evalOvalRadial = Fn(() => {
    const rx = positionWorld.x.sub(TOWER_POSITION.x);
    const rz = positionWorld.z.sub(TOWER_POSITION.z);
    const tx = rx.mul(cosTr).add(rz.mul(sinTr));
    const tz = rx.mul(-sinTr).add(rz.mul(cosTr));
    const dx = max(float(0.0), abs(tx.sub(OVAL_SPEC.cx)).sub(OVAL_SPEC.straightHalf));
    const dz = tz.sub(OVAL_SPEC.cz);
    return length(vec2(dx, dz));
  });

  // 3. Reality-Grounded Multi-Biome PBR Terrain Material (TSL + Real Micro-Normal Relief)
  const closeTurfSet = getPbrTextureSet('soil_turf', 1, 1, maxAniso);
  function createTerrainMaterial(baseOrthoTex, isDetail = false) {
    const mat = new THREE.MeshStandardNodeMaterial({
      metalness: 0.0,
      roughness: 0.95,
      envMapIntensity: 0.20,
    });

    const worldSiteUv = Fn(() =>
      vec2(
        positionWorld.x.div(GROUND_WIDTH).add(0.5),
        float(1.0).sub(positionWorld.z.div(GROUND_DEPTH).add(0.5))
      ).clamp(0.001, 0.999)
    );

    const microDetail = Fn(() => {
      const broad = vnoise(positionWorld.xz.mul(0.24));
      const med = vnoise(positionWorld.xz.mul(1.35));
      const fine = vnoise(positionWorld.xz.mul(6.5));
      return broad.mul(0.45).add(med.mul(0.35)).add(fine.mul(0.2));
    });

    const puddleAmount = Fn(() => {
      const mask = texture(surfaceMaskTex, worldSiteUv());
      const basin = mask.r;
      const noisePatch = vnoise(positionWorld.xz.mul(0.14));
      const poolRaw = basin.mul(0.72).add(noisePatch.mul(0.32));
      const wetGate = smoothstep(0.26, 0.92, uWetness).mul(float(1.0).sub(smoothstep(0.08, 0.35, uSnowCover)));
      return smoothstep(0.58, 0.82, poolRaw.mul(wetGate.mul(0.85).add(0.35))).mul(wetGate);
    });

    const evalSnowAmount = Fn(() => {
      const mask = texture(surfaceMaskTex, worldSiteUv());
      const hardMask = mask.b;
      const macroSnow = vnoise(positionWorld.xz.mul(0.032));
      const medSnow = vnoise(positionWorld.xz.mul(0.19));
      const drift = macroSnow.mul(0.62).add(medSnow.mul(0.38));
      const surfaceResist = hardMask.mul(0.24);
      const rawSnow = smoothstep(float(0.16).add(surfaceResist), float(0.84), uSnowCover.add(drift.sub(0.42).mul(0.45)));
      return clamp(rawSnow.mul(smoothstep(0.02, 0.18, uSnowCover)), 0.0, 1.0);
    });

    mat.colorNode = Fn(() => {
      const orthoColor = texture(baseOrthoTex, uv()).rgb;
      const mask = texture(surfaceMaskTex, worldSiteUv());
      const turfMask = mask.g;
      const hardMask = mask.b;
      const bankWet = attribute('aBank', 'float');
      const micro = microDetail();
      // Dual-scale anti-tiled turf albedo sampling so close-up ground never looks blurry or repetitive
      const grassTileA = texture(trackGrassTex, positionWorld.xz.mul(0.11)).rgb;
      const grassTileB = texture(trackGrassTex, positionWorld.xz.mul(0.37).add(vec2(0.31, 0.67))).rgb;
      const grassTile = mix(grassTileA, grassTileB, 0.42);

      const dist = length(positionWorld.sub(cameraPosition));
      const closeFactor = smoothstep(90.0, 8.0, dist);

      // Curved oval bands: mown racecourse turf ring vs tan Sandbahn service track
      const rOval = evalOvalRadial();
      const onTurfOval =
        smoothstep(OVAL_SPEC.rInner - 1.5, OVAL_SPEC.rInner + 1.5, rOval)
          .mul(smoothstep(OVAL_SPEC.rOuter + 1.5, OVAL_SPEC.rOuter - 1.5, rOval));
      const onSandLane =
        smoothstep(OVAL_SPEC.rOuter - 0.8, OVAL_SPEC.rOuter + 0.8, rOval)
          .mul(smoothstep(OVAL_SPEC.rSandOuter + 1.2, OVAL_SPEC.rSandOuter - 1.2, rOval));

      // Preserve authentic 2025 Bremen DOP10 detail with full 4-season living botanical turf shifts!
      let col = orthoColor.mul(isDetail ? 0.85 : 0.83);
      let seasonMul = vec3(0.84, 1.14, 0.48); // Exhibition late-Sep default
      seasonMul = mix(seasonMul, vec3(0.80, 1.28, 0.44), uSpringMix); // Vibrant fresh April spring
      seasonMul = mix(seasonMul, vec3(0.74, 1.17, 0.43), uSummerMix); // Deep lush midsummer emerald
      seasonMul = mix(seasonMul, vec3(1.16, 0.94, 0.36), uAutumnMix); // Golden-ochre October meadow
      seasonMul = mix(seasonMul, vec3(0.76, 0.80, 0.66), uWinterMix); // Dormant frosted winter turf

      const seasonalTurf = col.mul(seasonMul);
      col = mix(col, seasonalTurf, turfMask.mul(0.74).mul(float(1.0).sub(hardMask)));

      // Rich micro-textured turf blended tightly with real DOP10 hue + crisp close-up 512px meadow earth/thatch detail
      let turfBlendTint = vec3(0.84, 0.98, 0.62);
      turfBlendTint = mix(turfBlendTint, vec3(0.80, 1.06, 0.56), uSpringMix);
      turfBlendTint = mix(turfBlendTint, vec3(1.14, 0.88, 0.46), uAutumnMix);
      turfBlendTint = mix(turfBlendTint, vec3(0.78, 0.82, 0.72), uWinterMix);
      const naturalTurf = col.mul(mix(turfBlendTint, grassTile.mul(1.62), 0.48));
      col = mix(col, naturalTurf, turfMask.mul(closeFactor.mul(0.78).add(0.18)));

      // Crisp near-field photographic meadow turf & clover (< 34 m) so the ground around your boots looks rich & real!
      const nearDetail = smoothstep(34.0, 3.5, dist);
      const crispA = texture(closeTurfSet.map, positionWorld.xz.mul(0.48)).rgb;
      const crispB = texture(closeTurfSet.map, positionWorld.xz.mul(1.25).add(vec2(0.41, 0.19))).rgb;
      const crispMeadow = mix(crispA, crispB, 0.44).mul(1.18);
      let nearSeasonTint = vec3(1.02, 1.06, 0.92);
      nearSeasonTint = mix(nearSeasonTint, vec3(0.96, 1.16, 0.86), uSpringMix);
      nearSeasonTint = mix(nearSeasonTint, vec3(1.18, 1.00, 0.78), uAutumnMix);
      nearSeasonTint = mix(nearSeasonTint, vec3(0.88, 0.92, 0.96), uWinterMix);
      const turfNearCol = mix(col, crispMeadow.mul(nearSeasonTint), nearDetail.mul(0.68).mul(turfMask).mul(float(1.0).sub(hardMask)));
      col = turfNearCol;

      // Subtle spring daisy/clover wildflower flecks & autumn fallen-leaf litter dappling on turf
      const speckNoise = vnoise(positionWorld.xz.mul(2.85));
      const springFlower = smoothstep(0.84, 0.95, speckNoise).mul(uSpringMix).mul(turfMask).mul(float(1.0).sub(hardMask));
      col = mix(col, vec3(0.56, 0.54, 0.32), springFlower.mul(0.45).mul(closeFactor));

      const leafPatch = smoothstep(0.52, 0.82, vnoise(positionWorld.xz.mul(0.32))).mul(smoothstep(0.45, 0.86, speckNoise));
      const leafCol = mix(vec3(0.36, 0.16, 0.045), vec3(0.48, 0.28, 0.06), micro);
      col = mix(col, leafCol, leafPatch.mul(uAutumnMix).mul(0.48).mul(closeFactor.mul(0.75).add(0.25)));

      // Mown racecourse stripe enhancement strictly along the curved 1.8 km oval
      const mowStripe = sin(rOval.mul(1.25)).mul(0.042).add(1.0);
      let ovalTint = vec3(0.62, 0.78, 0.46);
      ovalTint = mix(ovalTint, vec3(0.60, 0.86, 0.44), uSpringMix);
      ovalTint = mix(ovalTint, vec3(0.82, 0.68, 0.36), uAutumnMix);
      ovalTint = mix(ovalTint, vec3(0.58, 0.62, 0.54), uWinterMix);
      const ovalTurfCol = mix(col, grassTile.mul(ovalTint).mul(mowStripe), 0.38);
      col = mix(col, ovalTurfCol, onTurfOval.mul(float(1.0).sub(hardMask.mul(0.85))));

      // Compacted Sandbahn service lane with parallel maintenance wheel/hoof ruts
      const ruts = sin(rOval.mul(2.85).add(micro.mul(1.6))).mul(0.075).add(0.96);
      const sandGrain = vec3(0.22, 0.165, 0.105).mul(mix(0.78, 1.24, micro)).mul(ruts);
      col = mix(col, mix(col, sandGrain, 0.66), onSandLane.mul(closeFactor.mul(0.55).add(0.38)));

      // Crisp mineral aggregate grain on roads, parking lots & S-curved gravel trail
      const hardGrain = col.mul(mix(0.82, 1.16, micro));
      col = mix(col, hardGrain, hardMask.mul(closeFactor).mul(0.82));

      // Wet dark muddy pond-bank shoreline soil inside carved pond basins
      const mudColor = vec3(0.075, 0.062, 0.044).mul(mix(0.8, 1.15, micro));
      col = mix(col, mudColor, bankWet.mul(0.82).mul(float(1.0).sub(uSnowCover.mul(0.65))));

      // Wet darkening & reflective rainwater puddles in real DGM1 basins
      col = col.mul(mix(float(1.0), float(0.58), uWetness.mul(0.8)));
      const puddle = puddleAmount();
      col = mix(col, vec3(0.04, 0.06, 0.07), puddle.mul(0.72));

      // Crisp hoarfrost dusting & multi-scale winter snow blanket!
      const frostLayer = smoothstep(0.35, 0.85, micro).mul(uFrost).mul(0.30).mul(float(1.0).sub(uSnowCover));
      col = mix(col, vec3(0.66, 0.72, 0.78), frostLayer);

      const snowAmt = evalSnowAmount();
      const snowSparkle = smoothstep(0.78, 0.97, vnoise(positionWorld.xz.mul(5.8))).mul(0.06).mul(uDaylight);
      const snowCol = mix(vec3(0.68, 0.74, 0.82), vec3(0.80, 0.84, 0.90), micro.mul(0.65).add(0.2)).add(snowSparkle);
      col = mix(col, snowCol, snowAmt);

      // Softly blend the outermost 38 m rim of the 1.14 km site slab into the surrounding Bremen lowland palette
      if (!isDetail) {
        const rimX = smoothstep(GROUND_WIDTH * 0.5 - 38.0, GROUND_WIDTH * 0.5 - 2.0, abs(positionWorld.x));
        const rimZ = smoothstep(GROUND_DEPTH * 0.5 - 38.0, GROUND_DEPTH * 0.5 - 2.0, abs(positionWorld.z));
        const rimBlend = max(rimX, rimZ);
        const macro = vnoise(positionWorld.xz.mul(0.011)).mul(0.6).add(vnoise(positionWorld.xz.mul(0.042)).mul(0.4));
        let farA = vec3(0.105, 0.132, 0.088);
        let farB = vec3(0.185, 0.195, 0.165);
        farA = mix(farA, vec3(0.10, 0.155, 0.085), uSpringMix);
        farA = mix(farA, vec3(0.165, 0.122, 0.068), uAutumnMix);
        farB = mix(farB, vec3(0.235, 0.175, 0.115), uAutumnMix);
        let farBremen = mix(farA, farB, macro).mul(mix(float(1.0), float(0.62), uWetness.mul(0.75)));
        farBremen = mix(farBremen, vec3(0.72, 0.77, 0.84), uSnowCover.mul(0.88));
        col = mix(col, farBremen, rimBlend);
      }
      return col;
    })();

    // Multi-biome tangent-space PBR micro-normal relief (fades naturally with distance to prevent aliasing)
    mat.normalNode = Fn(() => {
      const mask = texture(surfaceMaskTex, worldSiteUv());
      const dist = length(positionWorld.sub(cameraPosition));
      const nearWeight = smoothstep(75.0, 5.0, dist);
      const rOval = evalOvalRadial();
      const onSandLane =
        smoothstep(OVAL_SPEC.rOuter - 0.8, OVAL_SPEC.rOuter + 0.8, rOval)
          .mul(smoothstep(OVAL_SPEC.rSandOuter + 1.2, OVAL_SPEC.rSandOuter - 1.2, rOval));

      const turfN = texture(turfNormalTex, positionWorld.xz.mul(0.32)).rgb;
      const closeN = texture(closeTurfSet.normalMap, positionWorld.xz.mul(1.35)).rgb;
      const nearMicro = smoothstep(32.0, 3.0, dist);
      const combinedTurfN = mix(turfN, closeN, nearMicro.mul(0.68));
      const sandN = texture(sandNormalTex, positionWorld.xz.mul(0.55)).rgb;
      const hardN = texture(asphaltNormalTex, positionWorld.xz.mul(0.75)).rgb;

      let blended = mix(combinedTurfN, hardN, mask.b);
      blended = mix(blended, sandN, onSandLane);
      const snowSoften = float(1.0).sub(evalSnowAmount().mul(0.55));
      const strength = nearWeight.mul(float(1.0).sub(puddleAmount().mul(0.85))).mul(snowSoften).mul(1.28);
      return normalMap(blended, vec2(strength, strength));
    })();

    mat.roughnessNode = Fn(() => {
      const mask = texture(surfaceMaskTex, worldSiteUv());
      const bankWet = attribute('aBank', 'float');
      const micro = microDetail();
      const puddle = puddleAmount();
      const snowAmt = evalSnowAmount();
      const baseRough = mix(0.96, 0.86, mask.b).add(micro.sub(0.5).mul(0.10));
      const bankRough = mix(baseRough, float(0.42), bankWet.mul(0.80));
      const wetGlaze = smoothstep(0.28, 0.92, uWetness);
      const wetRough = mix(bankRough, float(0.46), wetGlaze.mul(0.75));
      const ripple = sin(length(fract(positionWorld.xz.mul(1.8)).sub(0.5)).mul(28.0).sub(time.mul(9.0)))
        .mul(0.5)
        .add(0.5);
      const puddleRough = float(0.045).add(ripple.mul(uRainStrength).mul(0.055));
      const liquidRough = mix(wetRough, puddleRough, puddle);
      const snowRough = float(0.76).sub(micro.mul(0.10));
      return clamp(mix(liquidRough, snowRough, snowAmt), 0.04, 0.99);
    })();

    mat.metalnessNode = Fn(() => puddleAmount().mul(0.18).mul(float(1.0).sub(evalSnowAmount())))();
    return mat;
  }

  // Main 1.14 km x 1.00 km Bremen DGM1 terrain mesh (higher 288x256 resolution for crisp pond banks & ditches!)
  const groundMat = createTerrainMaterial(orthoTex, false);
  const groundMesh = new THREE.Mesh(makeTerrainGeometry(GROUND_WIDTH, GROUND_DEPTH, 288, 256, 0, 0, -0.02), groundMat);
  groundMesh.name = 'Bremen DGM1 1m LiDAR terrain';
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  scene.add(groundMesh);

  // Seamless high-res DOP10 detail inset around tower, grandstand, hotel & paddock
  const detailMat = createTerrainMaterial(detailTex, true);
  detailMat.transparent = true;
  detailMat.opacityNode = Fn(() => {
    const u = uv();
    const fx = smoothstep(0.0, 0.08, u.x).mul(smoothstep(1.0, 0.92, u.x));
    const fy = smoothstep(0.0, 0.08, u.y).mul(smoothstep(1.0, 0.92, u.y));
    return fx.mul(fy);
  })();
  const detailMesh = new THREE.Mesh(
    makeTerrainGeometry(DETAIL_WIDTH, DETAIL_DEPTH, 128, 96, DETAIL_CENTER.x, DETAIL_CENTER.z, 0.004),
    detailMat
  );
  detailMesh.name = 'High-resolution DOP10 tower precinct';
  detailMesh.rotation.x = -Math.PI / 2;
  detailMesh.position.set(DETAIL_CENTER.x, 0, DETAIL_CENTER.z);
  detailMesh.receiveShadow = true;
  scene.add(detailMesh);

  // 3b. Seamless 4.2 km Surrounding Bremen Lowland Horizon Skirt (zero edge streaking, smooth countryside blend!)
  const skirtMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.97, metalness: 0.0, envMapIntensity: 0.18 });
  skirtMat.colorNode = Fn(() => {
    const n1 = vnoise(positionWorld.xz.mul(0.011));
    const n2 = vnoise(positionWorld.xz.mul(0.042));
    const n3 = vnoise(positionWorld.xz.mul(0.0032));
    const macro = n1.mul(0.6).add(n2.mul(0.4));
    // Matches the exact feathered rim palette of groundMesh across all 4 seasons + winter snow!
    let farA = vec3(0.105, 0.132, 0.088);
    let farB = vec3(0.185, 0.195, 0.165);
    farA = mix(farA, vec3(0.10, 0.155, 0.085), uSpringMix);
    farA = mix(farA, vec3(0.165, 0.122, 0.068), uAutumnMix);
    farB = mix(farB, vec3(0.235, 0.175, 0.115), uAutumnMix);
    const nearRim = mix(farA, farB, macro);
    const farCountryside = mix(farA.mul(0.92), farB.mul(0.90), n3.mul(0.55).add(n1.mul(0.45)));
    const outX = max(float(0.0), abs(positionWorld.x).sub(GROUND_WIDTH * 0.5));
    const outZ = max(float(0.0), abs(positionWorld.z).sub(GROUND_DEPTH * 0.5));
    const edgeDist = length(vec2(outX, outZ));
    let baseCol = mix(nearRim, farCountryside, smoothstep(20.0, 420.0, edgeDist)).mul(
      mix(float(1.0), float(0.62), uWetness.mul(0.75))
    );
    const snowCol = mix(vec3(0.68, 0.74, 0.82), vec3(0.76, 0.81, 0.88), macro);
    return mix(baseCol, snowCol, uSnowCover.mul(0.88));
  })();

  const skirtGroup = new THREE.Group();
  skirtGroup.name = 'Bremen lowland horizon surround skirt';
  const outerSpan = 3800;
  const hw = GROUND_WIDTH * 0.5;
  const hd = GROUND_DEPTH * 0.5;
  const skirtStrips = [
    // North, South, West, East flush aprons seamlessly continuing outside the DGM1 boundary
    { w: outerSpan, d: (outerSpan - GROUND_DEPTH) * 0.5, cx: 0, cz: -(hd + (outerSpan - GROUND_DEPTH) * 0.25) },
    { w: outerSpan, d: (outerSpan - GROUND_DEPTH) * 0.5, cx: 0, cz: hd + (outerSpan - GROUND_DEPTH) * 0.25 },
    { w: (outerSpan - GROUND_WIDTH) * 0.5, d: GROUND_DEPTH, cx: -(hw + (outerSpan - GROUND_WIDTH) * 0.25), cz: 0 },
    { w: (outerSpan - GROUND_WIDTH) * 0.5, d: GROUND_DEPTH, cx: hw + (outerSpan - GROUND_WIDTH) * 0.25, cz: 0 },
  ];
  for (const st of skirtStrips) {
    const sg = new THREE.PlaneGeometry(st.w, st.d, 28, 28);
    const pos = sg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const wx = st.cx + pos.getX(i);
      const wz = st.cz - pos.getY(i);
      const clampedX = THREE.MathUtils.clamp(wx, -hw + 2, hw - 2);
      const clampedZ = THREE.MathUtils.clamp(wz, -hd + 2, hd - 2);
      const borderH = sampleTerrainHeight(clampedX, clampedZ);
      const outD = Math.hypot(wx - clampedX, wz - clampedZ);
      const fade = Math.exp(-outD / 260);
      pos.setZ(i, borderH * fade - 0.08 - (1 - fade) * 0.5);
    }
    pos.needsUpdate = true;
    sg.computeVertexNormals();
    const sm = new THREE.Mesh(sg, skirtMat);
    sm.rotation.x = -Math.PI / 2;
    sm.position.set(st.cx, 0, st.cz);
    sm.receiveShadow = true;
    skirtGroup.add(sm);
  }
  scene.add(skirtGroup);

  // 4. Full 1.8 km Curved White Racecourse Rails (inner oval + outer oval + Sandbahn boundary)
  const racecourseGroup = new THREE.Group();
  racecourseGroup.name = 'Full 1.8 km Galopprennbahn curved race rails';
  racecourseGroup.position.copy(TOWER_POSITION);
  racecourseGroup.rotation.y = TRACK_ROTATION;
  scene.add(racecourseGroup);

  const railSegments = [];
  const railPosts = [];
  const railPostWorldPositions = [];
  const railColliders = [];
  const cosTk = Math.cos(TRACK_ROTATION);
  const sinTk = Math.sin(TRACK_ROTATION);

  function addCurvedRailLoop(points, isClosed = true, gapTest = null) {
    const count = isClosed ? points.length : points.length - 1;
    for (let i = 0; i < count; i++) {
      const [x0, z0] = points[i];
      const [x1, z1] = points[(i + 1) % points.length];
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      if (gapTest && gapTest(mx, mz)) continue;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.2) continue;
      const yaw = -Math.atan2(dz, dx);
      const h0 = terrainAtTrackLocal(x0, z0);
      const h1 = terrainAtTrackLocal(x1, z1);
      const mh = (h0 + h1) * 0.5;
      railSegments.push({ x: mx, y: mh + 1.06, z: mz, len: segLen + 0.08, yaw });
      railSegments.push({ x: mx, y: mh + 0.58, z: mz, len: segLen + 0.08, yaw });
      railPosts.push({ x: x0, y: h0 + 0.59, z: z0, yaw });
      // Store world coordinates for unmowed grass/weed tufts around rail post bases
      const wx = TOWER_POSITION.x + x0 * cosTk + z0 * sinTk;
      const wz = TOWER_POSITION.z - x0 * sinTk + z0 * cosTk;
      railPostWorldPositions.push([wx, wz]);
      // Exact 1:1 solid physics collider (vaultable by pressing Space!) matching visual top rail surface (mh + 1.115 m)
      const mwx = TOWER_POSITION.x + mx * cosTk + mz * sinTk;
      const mwz = TOWER_POSITION.z - mx * sinTk + mz * cosTk;
      railColliders.push({
        x: mwx,
        y: mh + 0.56,
        z: mwz,
        sx: segLen + 0.08,
        sy: 1.12,
        sz: 0.16,
        yaw: yaw + TRACK_ROTATION,
        vaultable: true,
      });
    }
  }

  // Real pedestrian crossings (east Flatterweg axis + central Commentator Tower/Grandstand crossing)
  const centralTowerCrossing = (mx, mz) => mz > -65 && mz < 5 && mx > 6 && mx < 16;
  const publicPathGap = (mx, mz) =>
    (mz > -55 && mz < -16 && mx > 246 && mx < 268) || centralTowerCrossing(mx, mz);
  const innerRailGap = (mx, mz) =>
    publicPathGap(mx, mz) || (mx < -68 && mz > -222 && mz < -124); // Opens west bend for Bremer Golf-Point Driving Range!
  addCurvedRailLoop(sampleOvalLoop(OVAL_SPEC.rOuter, 5.2), true, publicPathGap);
  addCurvedRailLoop(sampleOvalLoop(OVAL_SPEC.rInner, 5.2), true, innerRailGap);

  const sandBoundaryLoop = sampleOvalLoop(OVAL_SPEC.rSandOuter, 5.2);
  const sandSouthArc = sandBoundaryLoop.filter(([x, z]) => z > -92 && x > -95 && x < 245);
  addCurvedRailLoop(sandSouthArc, false, publicPathGap);

  const railMat = createWorldPbrMaterial('pvc_weathered', 0xe2e4dc, {
    tileMeters: 0.9,
    roughness: 0.87,
    metalness: 0.01,
    envMapIntensity: 0.18,
    normalStrength: 1.0,
    maxAniso,
  });
  const dummy = new THREE.Object3D();

  // Photo-exact Galopprennbahn Bremen twin-tube white PVC running rail (Dec 19 track_rails footage):
  // two parallel horizontal round tubes at top (z = ±0.105 m) + lower single rail, bridged by transverse rungs at posts
  const railTubeGeo = new THREE.CylinderGeometry(0.052, 0.052, 1, 8);
  railTubeGeo.rotateZ(Math.PI / 2);
  const twinRailCount = railSegments.length + Math.ceil(railSegments.length * 0.5);
  const railBarMesh = new THREE.InstancedMesh(railTubeGeo, railMat, twinRailCount);
  railBarMesh.castShadow = true;
  railBarMesh.receiveShadow = true;
  let barIdx = 0;
  for (let i = 0; i < railSegments.length; i++) {
    const s = railSegments[i];
    const isTop = i % 2 === 0;
    if (isTop) {
      // Twin parallel top PVC pipes spaced 0.21 m apart
      const nx = Math.sin(s.yaw);
      const nz = Math.cos(s.yaw);
      for (const off of [-0.105, 0.105]) {
        dummy.position.set(s.x + nx * off, s.y, s.z + nz * off);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.scale.set(s.len, 1, 1);
        dummy.updateMatrix();
        railBarMesh.setMatrixAt(barIdx++, dummy.matrix);
      }
    } else {
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(s.len, 0.72, 0.72);
      dummy.updateMatrix();
      railBarMesh.setMatrixAt(barIdx++, dummy.matrix);
    }
  }
  railBarMesh.count = barIdx;
  railBarMesh.instanceMatrix.needsUpdate = true;
  racecourseGroup.add(railBarMesh);

  // White posts + horizontal transverse PVC spacer rungs linking the twin top tubes at every post
  const railPostMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.095, 1.14, 0.095), railMat, railPosts.length);
  railPostMesh.castShadow = true;
  railPostMesh.receiveShadow = true;
  const rungGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.25, 6);
  rungGeo.rotateX(Math.PI / 2);
  const railRungMesh = new THREE.InstancedMesh(rungGeo, railMat, railPosts.length);
  railRungMesh.castShadow = false;
  railRungMesh.receiveShadow = true;
  railPosts.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    railPostMesh.setMatrixAt(i, dummy.matrix);

    dummy.position.set(p.x, p.y + 0.47, p.z);
    dummy.updateMatrix();
    railRungMesh.setMatrixAt(i, dummy.matrix);
  });
  railPostMesh.instanceMatrix.needsUpdate = true;
  railRungMesh.instanceMatrix.needsUpdate = true;
  racecourseGroup.add(railPostMesh, railRungMesh);

  // 4b. Ludwig-Roselius-Allee Streetlamps & Tramway Catenary Poles (real OSM polylines!)
  const uLampGlow = uniform(0.35);
  const poleMat = new THREE.MeshStandardNodeMaterial({ color: 0x474f4c, roughness: 0.45, metalness: 0.65 });
  const lampHeadMat = new THREE.MeshStandardNodeMaterial({ color: 0x3b4240, roughness: 0.35, metalness: 0.5 });
  lampHeadMat.emissiveNode = Fn(() => vec3(1.0, 0.78, 0.44).mul(uLampGlow).mul(2.4))();

  const lampPlacements = [];
  const tramPlacements = [];
  for (const rd of natureData?.roads || []) {
    const pts = rd.points || [];
    if (pts.length < 2) continue;
    const isAllee = (rd.name || '').includes('Ludwig-Roselius') && rd.kind !== 'tram';
    const isTram = rd.kind === 'tram';
    if (!isAllee && !isTram) continue;
    let accum = 0;
    const stepM = isTram ? 42 : 34;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 1) continue;
      const nx = -(z1 - z0) / segLen;
      const nz = (x1 - x0) / segLen;
      const yaw = -Math.atan2(z1 - z0, x1 - x0);
      let d = stepM - accum;
      while (d <= segLen) {
        const u = d / segLen;
        const wx = x0 + (x1 - x0) * u;
        const wz = z0 + (z1 - z0) * u;
        if (isTram) {
          if (tramPlacements.every((p) => Math.hypot(p.x - wx, p.z - wz) > 26)) {
            tramPlacements.push({ x: wx, z: wz, yaw });
          }
        } else {
          const lx = wx + nx * 6.8;
          const lz = wz + nz * 6.8;
          if (lampPlacements.every((p) => Math.hypot(p.x - lx, p.z - lz) > 22)) {
            lampPlacements.push({ x: lx, z: lz, yaw });
          }
        }
        d += stepM;
      }
      accum = (accum + segLen) % stepM;
    }
  }

  if (lampPlacements.length > 0) {
    const poleMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.11, 7.2, 6), poleMat, lampPlacements.length);
    const armMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 0.08, 1.5), poleMat, lampPlacements.length);
    const bulbMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.32, 0.1, 0.56), lampHeadMat, lampPlacements.length);
    lampPlacements.forEach((lp, i) => {
      const h = sampleTerrainHeight(lp.x, lp.z);
      dummy.position.set(lp.x, h + 3.6, lp.z);
      dummy.rotation.set(0, lp.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(lp.x, h + 7.15, lp.z);
      dummy.updateMatrix();
      armMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(lp.x, h + 7.05, lp.z);
      dummy.updateMatrix();
      bulbMesh.setMatrixAt(i, dummy.matrix);
    });
    poleMesh.instanceMatrix.needsUpdate = true;
    armMesh.instanceMatrix.needsUpdate = true;
    bulbMesh.instanceMatrix.needsUpdate = true;
    scene.add(poleMesh, armMesh, bulbMesh);
  }

  if (tramPlacements.length > 0) {
    const mastMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.13, 6.8, 6), poleMat, tramPlacements.length);
    tramPlacements.forEach((tp, i) => {
      const h = sampleTerrainHeight(tp.x, tp.z);
      dummy.position.set(tp.x, h + 3.4, tp.z);
      dummy.rotation.set(0, tp.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mastMesh.setMatrixAt(i, dummy.matrix);
    });
    mastMesh.instanceMatrix.needsUpdate = true;
    scene.add(mastMesh);
  }

  // 5. Carved Real OSM Water Ponds with Depth-Based Turbidity & Feathered Wet Shorelines!
  const waterGroup = new THREE.Group();
  waterGroup.name = 'Georeferenced carved Galopprennbahn ponds';
  scene.add(waterGroup);

  const waterMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x162621,
    roughness: 0.055,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.045,
    transparent: true,
    depthWrite: false,
  });

  waterMat.colorNode = Fn(() => {
    const depthVal = attribute('aDepth', 'float');
    const wuv = positionWorld.xz.mul(0.24).add(uWindVec.mul(time.mul(uWindSpeed.mul(0.35))));
    const w1 = sin(wuv.x.mul(3.4).add(wuv.y.mul(2.1)).add(time.mul(1.8)));
    const w2 = cos(wuv.x.mul(-2.7).add(wuv.y.mul(4.3)).sub(time.mul(1.4)));
    const ripple = w1.add(w2).mul(0.5).mul(float(1.0).sub(uIceStrength));

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(float(1.0).sub(max(viewDir.y, 0.0)), 4.0);
    // Shallow muddy amber-olive shoreline -> deep dark reflective green-teal center
    const shallowTint = vec3(0.11, 0.105, 0.068).mul(mix(0.45, 1.05, uDaylight));
    const deepTint = vec3(0.032, 0.068, 0.058).mul(mix(0.45, 1.05, uDaylight));
    const bodyCol = mix(shallowTint, deepTint, smoothstep(0.05, 0.55, depthVal));
    const skyReflect = vec3(0.30, 0.39, 0.44).mul(mix(0.28, 1.04, uDaylight));
    const liquidCol = mix(bodyCol, skyReflect, clamp(fresnel.mul(0.76).add(0.1), 0.0, 0.90)).add(ripple.mul(0.016));

    // Frozen winter pond ice with translucent glacial blue-slate core & snow-frosted shoreline shelf
    const iceNoise = vnoise(positionWorld.xz.mul(0.32));
    const crackNoise = smoothstep(0.46, 0.52, abs(vnoise(positionWorld.xz.mul(1.15)).sub(0.5)).mul(2.0));
    const shoreFrost = float(1.0).sub(smoothstep(0.08, 0.50, depthVal));
    const iceCore = mix(vec3(0.34, 0.46, 0.56), vec3(0.54, 0.64, 0.72), iceNoise.mul(0.65).add(crackNoise.mul(0.25)));
    const frozenCol = mix(iceCore, vec3(0.74, 0.80, 0.87), clamp(shoreFrost.mul(0.75).add(uSnowCover.mul(0.32)), 0.0, 0.95))
      .mul(mix(0.42, 1.06, uDaylight));
    return mix(liquidCol, frozenCol, uIceStrength);
  })();

  waterMat.opacityNode = Fn(() => {
    const depthVal = attribute('aDepth', 'float');
    // Feathered soft water margin where carved bank meets surface (solidifies cleanly when frozen)
    return smoothstep(0.0, 0.24, depthVal).mul(mix(float(0.94), float(0.99), uIceStrength));
  })();

  waterMat.roughnessNode = Fn(() => {
    const wuv = positionWorld.xz.mul(0.65).add(uWindVec.mul(time.mul(0.45)));
    const chop = sin(wuv.x.mul(5.0).add(time.mul(2.4))).mul(cos(wuv.y.mul(4.5).sub(time.mul(2.0))));
    const liquidRough = clamp(
      float(0.05).add(uWindSpeed.mul(0.04)).add(uRainStrength.mul(0.07)).add(chop.mul(0.025)),
      0.03,
      0.26
    );
    const icePatch = vnoise(positionWorld.xz.mul(0.42));
    const iceRough = mix(float(0.14), float(0.44), icePatch.mul(0.6).add(uSnowCover.mul(0.4)));
    return mix(liquidRough, iceRough, uIceStrength);
  })();

  for (const pb of pondBounds) {
    const pts = pb.points;
    let sumH = 0;
    for (const [wx, wz] of pts) {
      const distTower = Math.hypot(wx - TOWER_POSITION.x, wz - TOWER_POSITION.z);
      const padBlend = THREE.MathUtils.smoothstep(distTower, 4.5, 11.5);
      sumH += (sampleRawDgm(wx, wz) - towerDgmDatum) * padBlend;
    }
    const rimH = sumH / pts.length;
    const waterY = rimH - 0.14; // Sits naturally recessed inside the carved DGM1 basin!

    // Build an outward-expanded & subdivided grid-clipped water surface with true per-vertex depth
    const shape = new THREE.Shape();
    pts.forEach(([wx, wz], idx) => (idx === 0 ? shape.moveTo(wx, -wz) : shape.lineTo(wx, -wz)));
    shape.closePath();
    const geom = new THREE.ShapeGeometry(shape, 4);
    geom.rotateX(-Math.PI / 2);

    // Compute exact shoreline distance -> water depth at every vertex
    const pos = geom.attributes.position;
    const depthArr = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const groundY = sampleTerrainHeight(vx, vz);
      depthArr[i] = Math.max(0.02, waterY - groundY + 0.16);
    }
    geom.setAttribute('aDepth', new THREE.BufferAttribute(depthArr, 1));

    const mesh = new THREE.Mesh(geom, waterMat);
    mesh.position.y = waterY;
    mesh.receiveShadow = true;
    waterGroup.add(mesh);
  }

  function updateFromWeather(state) {
    uWetness.value = state.wetness;
    uRainStrength.value = state.rainStrength;
    uDaylight.value = state.daylight;
    uWindVec.value.copy(state.windVector);
    uWindSpeed.value = state.windStrength;
    uSpringMix.value = state.seasonBlend?.spring ?? 0;
    uSummerMix.value = state.seasonBlend?.summer ?? 0;
    uAutumnMix.value = state.seasonBlend?.autumn ?? 0;
    uWinterMix.value = state.seasonBlend?.winter ?? 0;
    uSnowCover.value = state.snowCover ?? 0;
    uFrost.value = state.frostAmount ?? 0;
    uIceStrength.value = state.iceStrength ?? 0;
    // Streetlamps turn on organically at dusk/twilight and in dark storms
    const lampNeed = Math.max(1 - state.daylight, (state.stormStrength ?? 0) * 0.72);
    uLampGlow.value = THREE.MathUtils.smoothstep(lampNeed, 0.35, 0.85);
  }

  return {
    dgmMeta,
    dgmGrid,
    natureData,
    orthoTex,
    trackGrassTex,
    groundMesh,
    detailMesh,
    racecourseGroup,
    waterGroup,
    railPostWorldPositions,
    getColliders: () => railColliders,
    sampleTerrainHeight,
    terrainAtTowerLocal,
    terrainAtTrackLocal,
    isInPond,
    sampleHardMaskCpu,
    sampleSurfaceKind,
    updateFromWeather,
  };
}
