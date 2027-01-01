import * as THREE from 'three/webgpu';
import {
  Fn,
  uv,
  uniform,
  texture,
  normalMap,
  mix,
  clamp,
  smoothstep,
  step,
  sin,
  cos,
  dot,
  floor,
  fract,
  abs,
  pow,
  length,
  vec2,
  vec3,
  float,
  positionWorld,
  time,
  cameraPosition,
  cameraViewMatrix,
  vec4,
  normalize,
} from 'three/tsl';
import {
  GROUND_DEPTH,
  GROUND_WIDTH,
  TOWER_POSITION,
  TOWER_ROTATION,
  TRACK_ROTATION,
  OVAL_SPEC,
  sampleOvalLoop,
  seededRandom,
} from '../config/site.js';
import { loadCachedGltf, createInstancedGltfGroup } from './gltfAssets.js';
import { batchStaticMeshes } from '../engine/meshBatcher.js';
import { createWorldPbrMaterial, getPbrTextureSet, worldXZNormalToView } from '../engine/pbrTextures.js';

const FURNITURE_MODEL_URLS = {
  park_bench: './assets/models/bremen2026/park_bench.glb',
  trash_bin: './assets/models/bremen2026/trash_bin.glb',
};

/**
 * Build a single merged terrain-conforming ribbon BufferGeometry from an array of polylines.
 * Each item: { points: [[wx, wz], ...], halfWidth: number, yOffset?: number, flag?: number }
 * UV: u = 0..1 across width, v = cumulative distance in meters along centerline.
 * Vertex attribute `aFlag` encodes road class (0 = single lane, 1 = 2-lane dashed, 2 = 4-lane boulevard).
 */
function buildMergedRibbonGeometry(items, sampleTerrainHeight, defaultYOffset = 0.04, maxSegLen = 6.0) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const flags = [];
  const indices = [];
  let vBase = 0;

  for (const item of items) {
    const rawPts = item.points;
    if (!rawPts || rawPts.length < 2) continue;

    // Subdivide long straight segments so ribbons hug DGM1 terrain undulations cleanly without clipping
    const pts = [rawPts[0]];
    for (let i = 0; i < rawPts.length - 1; i++) {
      const [x0, z0] = rawPts[i];
      const [x1, z1] = rawPts[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      const subs = Math.max(1, Math.ceil(len / maxSegLen));
      for (let s = 1; s <= subs; s++) {
        const t = s / subs;
        pts.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
      }
    }
    if (pts.length < 2) continue;

    const hw = item.halfWidth;
    const yOff = item.yOffset ?? defaultYOffset;
    const flagVal = item.flag ?? 0;
    let distAcc = 0;

    for (let i = 0; i < pts.length; i++) {
      const [wx, wz] = pts[i];
      if (i > 0) {
        distAcc += Math.hypot(wx - pts[i - 1][0], wz - pts[i - 1][1]);
      }
      // Smooth averaged tangent for clean mitered corners
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let tx = next[0] - prev[0];
      let tz = next[1] - prev[1];
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen;
      tz /= tLen;
      const nx = -tz;
      const nz = tx;

      const lx = wx - nx * hw;
      const lz = wz - nz * hw;
      const rx = wx + nx * hw;
      const rz = wz + nz * hw;

      const ly = sampleTerrainHeight(lx, lz) + yOff;
      const ry = sampleTerrainHeight(rx, rz) + yOff;

      positions.push(lx, ly, lz, rx, ry, rz);
      normals.push(0, 1, 0, 0, 1, 0);
      uvs.push(0, distAcc, 1, distAcc);
      flags.push(flagVal, flagVal);
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const a = vBase + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Counter-clockwise from above (+Y normal) so road/path ribbons face upward and are never back-face culled
      indices.push(a, b, c, b, d, c);
    }
    vBase += pts.length * 2;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aFlag', new THREE.Float32BufferAttribute(flags, 1));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Build raised bevelled granite curb rails flanking primary roads (Ludwig-Roselius-Allee, Vahrer Straße).
 */
function buildMergedCurbGeometry(items, sampleTerrainHeight, curbW = 0.24, curbH = 0.14) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vBase = 0;

  for (const item of items) {
    const rawPts = item.points;
    if (!rawPts || rawPts.length < 2) continue;
    const pts = [rawPts[0]];
    for (let i = 0; i < rawPts.length - 1; i++) {
      const [x0, z0] = rawPts[i];
      const [x1, z1] = rawPts[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.2) continue;
      const subs = Math.max(1, Math.ceil(len / 8.0));
      for (let s = 1; s <= subs; s++) {
        const t = s / subs;
        pts.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
      }
    }
    if (pts.length < 2) continue;

    for (const side of [-1, 1]) {
      const offset = item.halfWidth * side;
      const outSign = side;
      let distAcc = 0;
      for (let i = 0; i < pts.length; i++) {
        const [wx, wz] = pts[i];
        if (i > 0) distAcc += Math.hypot(wx - pts[i - 1][0], wz - pts[i - 1][1]);
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        let tx = next[0] - prev[0];
        let tz = next[1] - prev[1];
        const tLen = Math.hypot(tx, tz) || 1;
        tx /= tLen;
        tz /= tLen;
        const nx = -tz;
        const nz = tx;

        const ix = wx + nx * offset;
        const iz = wz + nz * offset;
        const ox = wx + nx * (offset + outSign * curbW);
        const oz = wz + nz * (offset + outSign * curbW);
        const hy = sampleTerrainHeight(ix, iz);

        // 3 vertices per cross-section: road-side bottom -> inner top -> outer top
        positions.push(
          ix, hy + 0.02, iz,
          ix + nx * (outSign * 0.04), hy + curbH, iz + nz * (outSign * 0.04),
          ox, hy + curbH, oz
        );
        normals.push(
          -nx * outSign * 0.7, 0.7, -nz * outSign * 0.7,
          0, 1, 0,
          nx * outSign * 0.3, 0.95, nz * outSign * 0.3
        );
        uvs.push(
          0.0, distAcc * 0.4,
          0.4, distAcc * 0.4,
          1.0, distAcc * 0.4
        );
      }

      for (let i = 0; i < pts.length - 1; i++) {
        const r0 = vBase + i * 3;
        const r1 = r0 + 3;
        // Counter-clockwise outward (+Y top & inward road-facing bevel normals) on both sides
        if (side > 0) {
          indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
          indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
        } else {
          indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
          indices.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
        }
      }
      vBase += pts.length * 3;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Rebuilds the real Bremen Galopprennbahn road network, red-brick cycle lanes, stone promenades,
 * Mittelkampsfleet creeks & bridges, Ludwig-Roselius-Allee BSAG Bus Stop (Line 25), traffic lights,
 * Shell petrol station, Führring parade ring, Eventzelt, historic stables & horse-walkers,
 * and track-side heritage details grounded directly in 2025/2026 photos & OSM polylines.
 */
/**
 * Build continuous, direction-ordered Ludwig-Roselius-Allee red-brick cycleway
 * centerlines (`north` westbound East->West, `south` eastbound West->East)
 * offset 5.25 m from the OSM carriageway centerlines. Single source of truth
 * shared by the rendered Klinker ribbons and the German StVO NPC cyclist system.
 */
export function buildLraRedCycleways(roads = []) {
  const lraSegs = (roads || []).filter(
    (rd) => (rd.name || '').includes('Ludwig-Roselius') && (rd.points?.length || 0) >= 4
  );

  const stitchSide = (sideDir) => {
    const matching = lraSegs
      .filter((rd) => {
        const avgZ = rd.points.reduce((s, q) => s + q[1], 0) / rd.points.length;
        return sideDir < 0 ? avgZ < 216 : avgZ >= 216;
      })
      .map((rd) => {
        const pts = rd.points.map((p) => [p[0], p[1]]);
        // North lane flows Westbound (+X -> -X); South lane flows Eastbound (-X -> +X)
        const flowsRight =
          sideDir < 0 ? pts[0][0] >= pts[pts.length - 1][0] : pts[0][0] <= pts[pts.length - 1][0];
        if (!flowsRight) pts.reverse();
        return pts;
      });

    matching.sort((a, b) => (sideDir < 0 ? b[0][0] - a[0][0] : a[0][0] - b[0][0]));
    const stitched = [];
    for (const seg of matching) {
      for (const pt of seg) {
        if (stitched.length > 0) {
          const last = stitched[stitched.length - 1];
          if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 1.5) continue;
        }
        stitched.push(pt);
      }
    }
    if (stitched.length < 2) return [];

    const offsetPts = [];
    for (let i = 0; i < stitched.length; i++) {
      const prev = stitched[Math.max(0, i - 1)];
      const next = stitched[Math.min(stitched.length - 1, i + 1)];
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      let nx = -dz / len;
      let nz = dx / len;
      if (nz * sideDir < 0) {
        nx = -nx;
        nz = -nz;
      }
      offsetPts.push([stitched[i][0] + nx * 5.25, stitched[i][1] + nz * 5.25]);
    }
    return offsetPts;
  };

  return {
    halfWidth: 0.95,
    north: stitchSide(-1),
    south: stitchSide(1),
  };
}

export function createRoadsAndPlacesSystem(scene, terrainSystem, options = {}) {
  const { deferAssets = false } = options;
  const { sampleTerrainHeight, natureData } = terrainSystem;
  const rootGroup = new THREE.Group();
  rootGroup.name = 'Photo-grounded Bremen roads, infrastructure & Galopprennbahn places';
  scene.add(rootGroup);

  const uWetness = uniform(0.25);
  const uRainStrength = uniform(0.0);
  const uDaylight = uniform(0.45);
  const uLampGlow = uniform(0.25);
  const uSnowCover = uniform(0.0);
  const uIceStrength = uniform(0.0);
  const uRtLevel = uniform(0.0);

  const hash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
  const vnoise = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
    return mix(
      mix(hash2(i), hash2(i.add(vec2(1.0, 0.0))), u.x),
      mix(hash2(i.add(vec2(0.0, 1.0))), hash2(i.add(vec2(1.0, 1.0))), u.x),
      u.y
    );
  });

  const evalSnowFree = Fn(() => float(1.0).sub(smoothstep(float(0.08), float(0.34), uSnowCover)));

  // Porous moisture darkening activates strictly above uWetness >= 0.28 so clear/overcast days stay matte
  const evalPorousDamp = Fn(() => smoothstep(float(0.28), float(0.68), uWetness).mul(evalSnowFree()));

  // Procedural wet-road & plaza puddle + capillary meniscus rim (freezes away under snow)
  // Standing pools form slightly after porous soak (> 0.32) for physical damp-vs-flooded separation
  const evalRoadPuddleData = Fn(([worldXZ, rutBias]) => {
    const wetGate = smoothstep(float(0.32), float(0.88), uWetness).mul(evalSnowFree());
    const macro = vnoise(worldXZ.mul(0.11));
    const detail = vnoise(worldXZ.mul(0.37).add(vec2(17.3, 9.1)));
    const basinRaw = macro.mul(0.68).add(detail.mul(0.32)).add(rutBias.mul(0.26)).mul(wetGate.mul(0.58).add(0.48));
    const puddleLo = mix(float(0.56), float(0.46), uRtLevel);
    const puddleHi = mix(float(0.78), float(0.70), uRtLevel);
    const puddle = smoothstep(puddleLo, puddleHi, basinRaw).mul(wetGate);
    const capillary = smoothstep(puddleLo.sub(0.11), puddleLo.add(0.02), basinRaw).mul(float(1.0).sub(puddle)).mul(wetGate);
    return vec2(puddle, capillary);
  });

  const evalRoadPuddle = Fn(([worldXZ, rutBias]) => evalRoadPuddleData(worldXZ, rutBias).x);

  // Quadratic chroma-deepening porosity curve avoids pow(0) NaNs, keeps wet road paint crisp, and enriches brick
  const evalPorousWetColor = Fn(([col, puddle, meniscus]) => {
    const damp = evalPorousDamp();
    const saturated = col.mul(col).mul(0.68).add(col.mul(0.40));
    const wetCol = mix(col, saturated, damp.mul(0.88));
    const soakCol = mix(wetCol, wetCol.mul(0.74), meniscus.mul(0.55));
    return mix(soakCol, soakCol.mul(0.64), puddle.mul(0.72));
  });

  // Procedural snow drift dusting on roads/paths (wheel tracks stay darker/cleared on active lanes!)
  const evalRoadSnow = Fn(([worldXZ, clearFactor]) => {
    const drift = vnoise(worldXZ.mul(0.14)).mul(0.65).add(vnoise(worldXZ.mul(0.55)).mul(0.35));
    const raw = smoothstep(float(0.20).add(clearFactor.mul(0.42)), float(0.85), uSnowCover.add(drift.sub(0.45).mul(0.4)));
    return clamp(raw.mul(smoothstep(0.02, 0.16, uSnowCover)), 0.0, 1.0);
  });

  // Textured winter snow albedo with subtle drift shading & near-field view-dependent micro-crystal glints (<= 0.89)
  const evalRoadSnowColor = Fn(([worldXZ]) => {
    const camDist = length(positionWorld.sub(cameraPosition));
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const glintDist = float(1.0).sub(smoothstep(float(2.5), float(22.0), camDist));
    const glintCell = floor(worldXZ.mul(16.0));
    const glintViewBin = floor(viewDir.xz.mul(9.0));
    const glintHash = hash2(glintCell.add(glintViewBin.mul(vec2(17.0, 31.0))));
    const crystalGlint = smoothstep(float(0.966), float(0.996), glintHash)
      .mul(0.070)
      .mul(uDaylight)
      .mul(glintDist);
    const drift = vnoise(worldXZ.mul(0.28)).mul(0.62).add(vnoise(worldXZ.mul(1.45)).mul(0.38));
    const snowTrough = vec3(0.65, 0.72, 0.81);
    const snowCrest = mix(vec3(0.75, 0.80, 0.87), vec3(0.82, 0.84, 0.88), uDaylight);
    return clamp(
      mix(snowTrough, snowCrest, drift).add(vec3(crystalGlint, crystalGlint.mul(0.98), crystalGlint.mul(0.94))),
      vec3(0.0),
      vec3(0.89)
    );
  });

  // Jittered-cell expanding concentric raindrop impact ripple — returns vec3(nxPerturb, nzPerturb, energy)
  const evalRainRippleLayer = Fn(([worldXZ, scale, speed, seedOffset]) => {
    const scaled = worldXZ.mul(scale).add(seedOffset);
    const cellId = floor(scaled);
    const localUv = fract(scaled);
    const rndA = hash2(cellId);
    const rndB = hash2(cellId.add(vec2(31.7, 17.3)));
    // Drop centers stay in [0.30, 0.70] so max outer radius (0.24 + 0.055) never clips cell borders
    const dropCenter = vec2(rndA.mul(0.40).add(0.30), rndB.mul(0.40).add(0.30));
    const phase = fract(time.mul(speed).add(rndA.mul(3.17).add(rndB.mul(1.73))));
    const delta = localUv.sub(dropCenter);
    const dist = length(delta).max(0.001);
    const radius = phase.mul(0.24);
    const radialOffset = dist.sub(radius);
    const waveBand = float(1.0).sub(smoothstep(float(0.0), float(0.055), abs(radialOffset)));
    const wave = sin(radialOffset.mul(68.0)).mul(waveBand);
    const lifeFade = float(1.0).sub(phase);
    const amp = wave.mul(lifeFade.mul(lifeFade)).mul(smoothstep(float(0.0), float(0.08), phase));
    const dir = delta.div(dist);
    return vec3(dir.x.mul(amp), dir.y.mul(amp), abs(amp));
  });

  // Two offset jittered ripple layers, distance-faded past 34 m to eliminate WebGPU aliasing shimmer
  const evalRainRippleNormal = Fn(([worldXZ]) => {
    const camDist = length(positionWorld.sub(cameraPosition));
    const distFade = float(1.0).sub(smoothstep(float(5.0), float(34.0), camDist));
    const gain = distFade.mul(uRainStrength).mul(evalSnowFree());
    const rA = evalRainRippleLayer(worldXZ, float(1.55), float(1.45), vec2(0.0, 0.0));
    const rB = evalRainRippleLayer(worldXZ, float(2.15), float(1.85), vec2(13.4, 29.1));
    return rA.add(rB).mul(0.5).mul(gain);
  });

  // Blend dry view-space normal into gravity-level world-up puddle normal perturbed by concentric rain ripples
  const evalPuddleWaterNormalView = Fn(([baseNView, puddle, worldXZ]) => {
    const ripple = evalRainRippleNormal(worldXZ);
    const waterNWorld = normalize(vec3(ripple.x.mul(0.32), float(1.0), ripple.y.mul(0.32)));
    const waterNView = cameraViewMatrix.mul(vec4(waterNWorld, float(0.0))).xyz.normalize();
    return mix(baseNView, waterNView, puddle).normalize();
  });

  const texLoader = new THREE.TextureLoader();
  const asphaltPbrSet = getPbrTextureSet('asphalt_road', 1, 1, 8);
  const sandPbrSet = getPbrTextureSet('sand_gravel', 1, 1, 8);
  const paverPbrSet = getPbrTextureSet('paver_blocks', 1, 1, 8);
  const asphaltNormalTex = asphaltPbrSet.normalMap;
  const sandNormalTex = sandPbrSet.normalMap;

  // 37-degree rotated 2-octave anti-tiled world-XZ sampler for seamless photographic road/gravel detail
  const sampleRoadAntiTiled = Fn(([tex, scaleA, scaleB]) => {
    const p = positionWorld.xz;
    const uvA = p.mul(scaleA);
    const rotP = vec2(
      p.x.mul(0.7986).sub(p.y.mul(0.6018)),
      p.x.mul(0.6018).add(p.y.mul(0.7986))
    );
    const uvB = rotP.mul(scaleB).add(vec2(0.37, 0.21));
    const blendW = vnoise(p.mul(0.11)).mul(0.52).add(0.24);
    return mix(texture(tex, uvA).rgb, texture(tex, uvB).rgb, blendW);
  });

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

  // =========================================================================
  // 1. REAL OSM 3D ROAD NETWORK (127 ROADS: ASPHALT, LANE MARKINGS & CURBS)
  // =========================================================================
  const majorRoads = [];
  const minorRoads = [];
  const redCycleways = [];
  const stoneFootpaths = [];
  const gravelPaths = [];

  for (const rd of natureData?.roads || []) {
    const pts = rd.points;
    if (!pts || pts.length < 2) continue;
    const kind = rd.kind || 'service';
    const name = rd.name || '';
    const isAllee = name.includes('Ludwig-Roselius') || name.includes('Vahrer');

    if (kind === 'secondary' || isAllee) {
      majorRoads.push({ points: pts, halfWidth: isAllee ? 3.85 : 3.45, yOffset: 0.075, flag: 1.0 });
    } else if (kind === 'tertiary') {
      majorRoads.push({ points: pts, halfWidth: 3.1, yOffset: 0.072, flag: 1.0 });
    } else if (kind === 'residential') {
      minorRoads.push({ points: pts, halfWidth: 2.65, yOffset: 0.065, flag: 0.0 });
    } else {
      minorRoads.push({ points: pts, halfWidth: 2.05, yOffset: 0.060, flag: 0.0 });
    }
  }

  for (const p of natureData?.paths || []) {
    const pts = p.points;
    if (!pts || pts.length < 2) continue;
    const kind = p.kind || 'footway';
    const surf = p.surface || '';
    if (kind === 'cycleway') {
      redCycleways.push({ points: pts, halfWidth: 1.15, yOffset: 0.070, flag: 0.0 });
    } else if (surf === 'compacted' || surf === 'gravel' || surf === 'dirt' || kind === 'track') {
      gravelPaths.push({ points: pts, halfWidth: 1.35, yOffset: 0.055, flag: 0.0 });
    } else if (surf === 'asphalt') {
      const isFlatterweg = pts.length >= 30 && pts[0][0] > 50 && pts[0][1] < -150;
      if (isFlatterweg) {
        // Smooth Catmull-Rom subdivision across the surveyed 3.4m-wide Flatterweg curve (C0068!)
        const smoothPts = [];
        for (let i = 0; i < pts.length; i++) {
          smoothPts.push(pts[i]);
          if (i < pts.length - 1 && i >= 12 && i <= 29) {
            const p0 = pts[Math.max(0, i - 1)];
            const p1 = pts[i];
            const p2 = pts[i + 1];
            const p3 = pts[Math.min(pts.length - 1, i + 2)];
            for (const t of [0.33, 0.67]) {
              const t2 = t * t;
              const t3 = t2 * t;
              const cx = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
              const cz = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
              smoothPts.push([cx, cz]);
            }
          }
        }
        minorRoads.push({ points: smoothPts, halfWidth: 1.72, yOffset: 0.068, flag: 0.0 });
      } else {
        minorRoads.push({ points: pts, halfWidth: 1.25, yOffset: 0.062, flag: 0.0 });
      }
    } else {
      stoneFootpaths.push({ points: pts, halfWidth: 1.05, yOffset: 0.068, flag: 0.0 });
    }
  }

  // Dedicated flanking Bremen red-brick cycle lanes along Ludwig-Roselius-Allee (stitched continuous East<->West!)
  const lraCycleways = buildLraRedCycleways(natureData?.roads);
  if (lraCycleways.north.length >= 2) {
    redCycleways.push({ points: lraCycleways.north, halfWidth: lraCycleways.halfWidth, yOffset: 0.078, flag: 0.0 });
  }
  if (lraCycleways.south.length >= 2) {
    redCycleways.push({ points: lraCycleways.south, halfWidth: lraCycleways.halfWidth, yOffset: 0.078, flag: 0.0 });
  }

  // Walkable/rideable paved surface meshes registered for exact O(1) spatial-grid height lookup
  const pavementSurfaceMeshes = [];
  const registerPavementMesh = (mesh) => {
    if (mesh?.isMesh && mesh.geometry?.attributes?.position) {
      pavementSurfaceMeshes.push(mesh);
    }
  };

  // --- Photorealistic German Asphalt TSL Material (major roads with crisp dashed lane + solid edge lines) ---
  function createAsphaltMaterial(withLaneMarkings = true) {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.84,
      metalness: 0.0,
      envMapIntensity: 0.44,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const evalWheelWear = Fn(() => {
      const u = uv().x;
      const trackA = smoothstep(0.16, 0.0, abs(u.sub(0.26)));
      const trackB = smoothstep(0.16, 0.0, abs(u.sub(0.74)));
      return clamp(trackA.add(trackB), 0.0, 1.0);
    });
    // Wet dark road-salt slush band forming along thawed wheel-track boundaries on salted Bremen roads
    const evalSlushBand = Fn(([roadSnow, wear]) => {
      const snowGate = smoothstep(float(0.15), float(0.45), uSnowCover);
      const slushNoise = vnoise(positionWorld.xz.mul(1.85)).mul(0.55).add(0.45);
      const edgeBand = smoothstep(float(0.04), float(0.32), roadSnow).mul(
        float(1.0).sub(smoothstep(float(0.28), float(0.78), roadSnow))
      );
      return clamp(
        edgeBand
          .mul(wear.mul(0.85).add(0.15))
          .mul(slushNoise)
          .mul(snowGate)
          .mul(withLaneMarkings ? float(1.0) : float(0.58)),
        float(0.0),
        float(1.0)
      );
    });
    // Subtle meandering German bitumen tar-sealant crack repair lines (catch low grazing sun realistically!)
    const evalTarCrack = Fn(() => {
      const p = positionWorld.xz;
      const warpA = vnoise(p.mul(0.28)).sub(0.5).mul(2.4);
      const warpB = vnoise(p.mul(0.75).add(vec2(19.7, 5.3))).sub(0.5).mul(0.75);
      const ridgeA = abs(vnoise(vec2(p.x.mul(0.16).add(warpA), p.y.mul(0.16).add(warpB))).sub(0.5));
      const ridgeB = abs(vnoise(vec2(p.x.mul(0.29).sub(warpB), p.y.mul(0.29).add(warpA.mul(0.6))).add(vec2(41.2, 13.8))).sub(0.5));
      const patchGate = smoothstep(float(0.36), float(0.68), vnoise(p.mul(0.065).add(vec2(7.1, 22.4))));
      const seamA = smoothstep(float(0.011), float(0.0025), ridgeA);
      const seamB = smoothstep(float(0.009), float(0.0022), ridgeB).mul(0.75);
      const camDist = length(positionWorld.sub(cameraPosition));
      const distFade = float(1.0).sub(smoothstep(float(12.0), float(52.0), camDist));
      return clamp(seamA.add(seamB), float(0.0), float(1.0)).mul(patchGate).mul(distFade);
    });
    mat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const nBroad = vnoise(positionWorld.xz.mul(0.14));
      const nPatch = vnoise(positionWorld.xz.mul(0.58).add(vec2(13.1, 7.4)));
      // 1024px photogrammetry dark basalt German tarmac: coarse patch + crisp close basalt stones (contrast-preserved!)
      const photoAsphalt = sampleRoadAntiTiled(asphaltPbrSet.map, float(0.38), float(1.28));
      const asphaltContrast = clamp(
        photoAsphalt.sub(vec3(0.052, 0.051, 0.048)).mul(1.95).add(vec3(0.052, 0.051, 0.048)),
        vec3(0.016, 0.016, 0.015),
        vec3(0.24, 0.24, 0.23)
      );
      const wear = evalWheelWear();
      const tarCrack = evalTarCrack();
      // Subtle worn bitumen darkening in wheel ruts + macro asphalt patch weathering
      const patchMod = mix(float(0.78), float(1.18), nBroad.mul(0.62).add(nPatch.mul(0.38)));
      let col = asphaltContrast.mul(1.28).mul(patchMod).mul(mix(float(1.0), float(0.70), wear.mul(0.68)));
      // Dark poured bitumen tar-sealant crack repairs
      col = mix(col, vec3(0.016, 0.016, 0.018), tarCrack.mul(0.86));
      // Grounded gutter grime / silt / leaf-mulch darkening directly along both road curbs
      const gutterGrime = float(1.0)
        .sub(smoothstep(float(0.0), float(0.11), u).mul(smoothstep(float(1.0), float(0.89), u)));
      col = mix(col, vec3(0.042, 0.040, 0.035).mul(patchMod), gutterGrime.mul(0.58));

      if (withLaneMarkings) {
        // Crisp German RMS-1 Schmalstrich road markings (~14 cm solid edge lines & dashed center Leitlinie)
        const leftEdge = smoothstep(0.013, 0.0085, abs(u.sub(0.042)));
        const rightEdge = smoothstep(0.013, 0.0085, abs(u.sub(0.958)));
        // Dashed German center lane line (Leitlinie: 3m paint, 6m gap = 9m cycle)
        const dashOn = step(0.66, fract(v.div(9.0)));
        const centerLine = smoothstep(0.0115, 0.0072, abs(u.sub(0.5))).mul(dashOn);
        const aggregateChip = clamp(dot(asphaltContrast, vec3(0.33, 0.34, 0.33)).mul(16.5), 0.68, 1.12);
        const paintMask = clamp(leftEdge.add(rightEdge).add(centerLine), 0.0, 1.0);
        col = mix(col, vec3(0.58, 0.59, 0.55).mul(aggregateChip), paintMask.mul(0.86));
      }
      // Porous damp asphalt darkening + meniscus soak rim + standing puddles + salted slush ruts & drifted road snow
      const puddleData = evalRoadPuddleData(positionWorld.xz, wear);
      col = evalPorousWetColor(col, puddleData.x, puddleData.y);
      const roadSnow = evalRoadSnow(positionWorld.xz, wear.mul(withLaneMarkings ? 1.15 : 0.65));
      const slushBand = evalSlushBand(roadSnow, wear);
      const winterCol = mix(col, vec3(0.068, 0.074, 0.086), slushBand.mul(0.76));
      return mix(winterCol, evalRoadSnowColor(positionWorld.xz), roadSnow.mul(0.88));
    })();
    mat.normalNode = Fn(() => {
      const wear = evalWheelWear();
      const roadPuddle = evalRoadPuddle(positionWorld.xz, wear);
      const roadSnow = evalRoadSnow(positionWorld.xz, wear.mul(withLaneMarkings ? 1.15 : 0.65));
      const camDist = length(positionWorld.sub(cameraPosition));
      const distFade = smoothstep(75.0, 4.0, camDist).mul(0.74).add(0.26);
      const nScale = float(1.42).mul(distFade).mul(float(1.0).sub(roadSnow.mul(0.62)));
      // Dual-scale world-XZ stone aggregate normal relief so grazing sun rakes crisp basalt grit
      const nCoarse = texture(asphaltNormalTex, positionWorld.xz.mul(0.42)).rgb;
      const nFine = texture(asphaltNormalTex, positionWorld.xz.mul(1.32)).rgb;
      const combinedN = mix(nCoarse, nFine, float(0.48));
      const roadNView = worldXZNormalToView(combinedN, nScale);
      return evalPuddleWaterNormalView(roadNView, roadPuddle.mul(0.94), positionWorld.xz);
    })();
    mat.roughnessNode = Fn(() => {
      const wear = evalWheelWear();
      const tarCrack = evalTarCrack();
      const puddleData = evalRoadPuddleData(positionWorld.xz, wear);
      const roadPuddle = puddleData.x;
      const roadMeniscus = puddleData.y;
      const roadSnow = evalRoadSnow(positionWorld.xz, wear.mul(withLaneMarkings ? 1.15 : 0.65));
      const slushBand = evalSlushBand(roadSnow, wear);
      const wetGlaze = smoothstep(float(0.28), float(0.90), uWetness).mul(evalSnowFree());
      // True matte dry German basalt tarmac (0.82-0.96 kills grazing sky wash; tire tracks 0.78-0.90; tar seams 0.38!)
      const photoR = texture(asphaltPbrSet.roughnessMap, positionWorld.xz.mul(0.55)).r;
      const dryShoulder = float(0.84).add(photoR.mul(0.14));
      const dryTrack = float(0.77).add(photoR.mul(0.13));
      const dryRough = mix(mix(dryShoulder, dryTrack, wear.mul(0.78)), float(0.38), tarCrack.mul(0.82));
      const dampRough = mix(dryRough, mix(float(0.36), float(0.20), uRtLevel), wetGlaze.mul(0.88));
      const baseRough = mix(dampRough, float(0.12), roadMeniscus.mul(0.62));
      const ripple = evalRainRippleNormal(positionWorld.xz);
      const puddleRough = mix(float(0.035), float(0.022), uRtLevel).add(ripple.z.mul(0.065));
      const dryOrWetRough = mix(baseRough, puddleRough, roadPuddle);
      const slushRough = mix(dryOrWetRough, float(0.26), slushBand.mul(0.82));
      return clamp(mix(slushRough, float(0.76), roadSnow), float(0.022), float(0.97));
    })();
    mat.metalnessNode = Fn(() => {
      const wear = evalWheelWear();
      const roadSnow = evalRoadSnow(positionWorld.xz, wear.mul(withLaneMarkings ? 1.15 : 0.65));
      return evalRoadPuddle(positionWorld.xz, wear).mul(0.02).mul(float(1.0).sub(roadSnow));
    })();
    return mat;
  }

  const majorRoadMat = createAsphaltMaterial(true);
  const minorRoadMat = createAsphaltMaterial(false);

  if (majorRoads.length > 0) {
    const g = buildMergedRibbonGeometry(majorRoads, sampleTerrainHeight, 0.075, 4.5);
    const m = new THREE.Mesh(g, majorRoadMat);
    m.receiveShadow = true;
    rootGroup.add(m);
    registerPavementMesh(m);

    // Raised granite curbstones along Ludwig-Roselius-Allee & Vahrer Straße!
    const curbMat = createWorldPbrMaterial('concrete_paver', 0x999d99, { tileMeters: 1.2, roughness: 0.93, normalStrength: 1.25 });
    const curbGeo = buildMergedCurbGeometry(majorRoads, sampleTerrainHeight, 0.26, 0.18);
    const curbMesh = new THREE.Mesh(curbGeo, curbMat);
    curbMesh.castShadow = true;
    curbMesh.receiveShadow = true;
    rootGroup.add(curbMesh);
  }

  if (minorRoads.length > 0) {
    const g = buildMergedRibbonGeometry(minorRoads, sampleTerrainHeight, 0.065, 5.0);
    const m = new THREE.Mesh(g, minorRoadMat);
    m.receiveShadow = true;
    rootGroup.add(m);
    registerPavementMesh(m);
  }

  // --- Bremen Red-Brick Cycle Lanes (Klinker Radweg!) ---
  const redCycleMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 0.46,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const evalCycleRut = Fn(() => smoothstep(float(0.24), float(0.0), abs(uv().x.sub(0.5))).mul(0.35));
  // Staggered running-bond Bremen Klinker pavers with distance-anti-aliased mortar joints & per-brick kiln seed
  const evalCycleBrickData = Fn(() => {
    const camDist = length(positionWorld.sub(cameraPosition));
    const detailFade = float(1.0).sub(smoothstep(float(10.0), float(44.0), camDist));
    const rowCoord = uv().y.mul(5.0);
    const rowIdx = floor(rowCoord);
    const rowShift = fract(rowIdx.mul(0.5));
    const colCoord = uv().x.mul(8.0).add(rowShift);
    const colIdx = floor(colCoord);
    const brickU = fract(colCoord);
    const brickV = fract(rowCoord);
    const edgeU = float(0.5).sub(abs(brickU.sub(0.5)));
    const edgeV = float(0.5).sub(abs(brickV.sub(0.5)));
    const brickFaceRaw = smoothstep(float(0.025), float(0.075), edgeU)
      .mul(smoothstep(float(0.025), float(0.075), edgeV));
    const brickFace = mix(float(0.84), brickFaceRaw, detailFade);
    const brickRnd = hash2(vec2(colIdx, rowIdx));
    const brickRnd2 = hash2(vec2(colIdx.add(19.3), rowIdx.add(7.1)));
    return vec3(brickFace, brickRnd, brickRnd2);
  });
  redCycleMat.colorNode = Fn(() => {
    const brickData = evalCycleBrickData();
    const brickFace = brickData.x;
    const brickRnd = brickData.y;
    const brickRnd2 = brickData.z;
    const macroPatch = vnoise(positionWorld.xz.mul(0.24)).mul(0.65)
      .add(vnoise(positionWorld.xz.mul(1.35).add(vec2(7.4, 15.2))).mul(0.35));
    // Authentic muted Bremen kiln-fired terracotta-red & iron-clinker brick pavers (non-periodic)
    const warmTerracotta = vec3(0.315, 0.145, 0.102);
    const mutedBrick = vec3(0.255, 0.118, 0.090);
    const darkClinker = vec3(0.185, 0.096, 0.082);
    const kilnCol = mix(
      mix(mutedBrick, warmTerracotta, brickRnd),
      darkClinker,
      smoothstep(float(0.76), float(0.98), brickRnd2).mul(0.75)
    );
    const brickCol = kilnCol.mul(macroPatch.mul(0.22).add(0.89));
    const edgeVerge = float(1.0).sub(
      smoothstep(float(0.0), float(0.13), uv().x).mul(smoothstep(float(1.0), float(0.87), uv().x))
    );
    const jointCol = mix(vec3(0.125, 0.112, 0.102), vec3(0.115, 0.135, 0.095), edgeVerge.mul(0.55));
    const rut = evalCycleRut();
    let col = mix(jointCol, brickCol, brickFace);
    col = mix(col, col.mul(0.90), rut.mul(0.45));
    col = mix(col, vec3(0.195, 0.182, 0.155), edgeVerge.mul(0.22).mul(macroPatch));
    const puddleData = evalRoadPuddleData(positionWorld.xz, rut);
    const wetCol = evalPorousWetColor(col, puddleData.x, puddleData.y);
    const cycleSnow = evalRoadSnow(positionWorld.xz, rut.mul(0.65));
    return mix(wetCol, evalRoadSnowColor(positionWorld.xz), cycleSnow.mul(0.84));
  })();
  redCycleMat.normalNode = Fn(() => {
    const cycleRut = evalCycleRut();
    const roadPuddle = evalRoadPuddle(positionWorld.xz, cycleRut);
    const cycleSnow = evalRoadSnow(positionWorld.xz, cycleRut.mul(0.65));
    const camDist = length(positionWorld.sub(cameraPosition));
    const distFade = smoothstep(55.0, 4.0, camDist).mul(0.72).add(0.28);
    const nScale = float(0.62).mul(distFade).mul(float(1.0).sub(cycleSnow.mul(0.60)));
    const brickNView = worldXZNormalToView(texture(asphaltNormalTex, positionWorld.xz.mul(0.95)).rgb, nScale);
    return evalPuddleWaterNormalView(brickNView, roadPuddle.mul(0.92), positionWorld.xz);
  })();
  redCycleMat.roughnessNode = Fn(() => {
    const cycleRut = evalCycleRut();
    const brickData = evalCycleBrickData();
    const brickFace = brickData.x;
    const brickRnd = brickData.y;
    const puddleData = evalRoadPuddleData(positionWorld.xz, cycleRut);
    const roadPuddle = puddleData.x;
    const roadMeniscus = puddleData.y;
    const wetGlaze = smoothstep(float(0.28), float(0.90), uWetness).mul(evalSnowFree());
    // Vitrified kiln-fired Bremen Klinker faces catch subtle sheen (0.68-0.82); sandy joints stay matte (0.95)
    const faceRough = mix(float(0.82), float(0.68), cycleRut.mul(0.65).add(brickRnd.mul(0.35)));
    const dryRough = mix(float(0.94), faceRough, brickFace);
    const dampRough = mix(dryRough, mix(float(0.46), float(0.26), brickFace), wetGlaze.mul(0.80));
    const baseRough = mix(dampRough, float(0.18), roadMeniscus.mul(0.45));
    const ripple = evalRainRippleNormal(positionWorld.xz);
    const puddleRough = float(0.035).add(ripple.z.mul(0.08));
    const cycleSnow = evalRoadSnow(positionWorld.xz, cycleRut.mul(0.65));
    return clamp(mix(mix(baseRough, puddleRough, roadPuddle), float(0.76), cycleSnow), float(0.035), float(0.96));
  })();
  redCycleMat.metalnessNode = Fn(() => {
    const cycleRut = evalCycleRut();
    const cycleSnow = evalRoadSnow(positionWorld.xz, cycleRut.mul(0.65));
    return evalRoadPuddle(positionWorld.xz, cycleRut).mul(0.02).mul(float(1.0).sub(cycleSnow));
  })();

  if (redCycleways.length > 0) {
    const g = buildMergedRibbonGeometry(redCycleways, sampleTerrainHeight, 0.13, 5.0);
    const m = new THREE.Mesh(g, redCycleMat);
    m.receiveShadow = true;
    rootGroup.add(m);
    registerPavementMesh(m);
  }

  // --- Grey Concrete Sidewalk Pavers & Sattelplatz Stone Promenade ---
  const paverMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.38,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  // Running-bond Bremen Gehwegplatten flagstones with non-periodic mineral weathering & distance-faded seams
  const evalPaverSlabData = Fn(() => {
    const camDist = length(positionWorld.sub(cameraPosition));
    const detailFade = float(1.0).sub(smoothstep(float(12.0), float(56.0), camDist));
    const rowCoord = positionWorld.z.mul(1.35);
    const rowIdx = floor(rowCoord);
    const rowShift = fract(rowIdx.mul(0.5));
    const colCoord = positionWorld.x.mul(2.0).add(rowShift);
    const colIdx = floor(colCoord);
    const tileU = fract(colCoord);
    const tileV = fract(rowCoord);
    const edgeU = float(0.5).sub(abs(tileU.sub(0.5)));
    const edgeV = float(0.5).sub(abs(tileV.sub(0.5)));
    const seamRaw = smoothstep(float(0.016), float(0.048), edgeU)
      .mul(smoothstep(float(0.016), float(0.048), edgeV));
    const slabFace = mix(float(0.89), seamRaw, detailFade);
    const slabRnd = hash2(vec2(colIdx, rowIdx));
    const macroPatch = vnoise(positionWorld.xz.mul(0.11)).mul(0.62)
      .add(vnoise(positionWorld.xz.mul(0.47).add(vec2(19.4, 7.2))).mul(0.38));
    return vec3(slabFace, slabRnd, macroPatch);
  });
  paverMat.colorNode = Fn(() => {
    const slabData = evalPaverSlabData();
    const slabFace = slabData.x;
    const slabRnd = slabData.y;
    const macroPatch = slabData.z;
    const stoneDetail = sampleRoadAntiTiled(paverPbrSet.map, float(0.55), float(1.18));
    const stoneGrain = clamp(dot(stoneDetail, vec3(0.33, 0.34, 0.33)).mul(1.55), 0.72, 1.24);
    const coolConcrete = vec3(0.245, 0.244, 0.236);
    const warmSandstone = vec3(0.295, 0.282, 0.256);
    const slab = mix(coolConcrete, warmSandstone, slabRnd.mul(0.75).add(macroPatch.mul(0.25)))
      .mul(macroPatch.mul(0.20).add(0.89))
      .mul(stoneGrain);
    const mossNoise = smoothstep(float(0.58), float(0.86), vnoise(positionWorld.xz.mul(0.38).add(vec2(5.1, 13.7))));
    const joint = mix(vec3(0.115, 0.110, 0.104), vec3(0.108, 0.138, 0.088), mossNoise.mul(0.68));
    const col = mix(joint, slab, slabFace);
    const puddleData = evalRoadPuddleData(positionWorld.xz, float(0.0));
    const wetCol = evalPorousWetColor(col, puddleData.x, puddleData.y);
    const paverSnow = evalRoadSnow(positionWorld.xz, float(0.25));
    return mix(wetCol, evalRoadSnowColor(positionWorld.xz), paverSnow.mul(0.84));
  })();
  paverMat.normalNode = Fn(() => {
    const roadPuddle = evalRoadPuddle(positionWorld.xz, float(0.0));
    const paverSnow = evalRoadSnow(positionWorld.xz, float(0.25));
    const camDist = length(positionWorld.sub(cameraPosition));
    const distFade = smoothstep(52.0, 4.0, camDist);
    // Analytical 3D chamfered bevel around every running-bond Gehwegplatten slab seam + stone grit normal
    const rowCoord = positionWorld.z.mul(1.35);
    const rowShift = fract(floor(rowCoord).mul(0.5));
    const tileU = fract(positionWorld.x.mul(2.0).add(rowShift));
    const tileV = fract(rowCoord);
    const bevelX = smoothstep(float(0.07), float(0.018), tileU).negate().add(smoothstep(float(0.93), float(0.982), tileU));
    const bevelZ = smoothstep(float(0.07), float(0.018), tileV).negate().add(smoothstep(float(0.93), float(0.982), tileV));
    const rawTex = texture(asphaltNormalTex, positionWorld.xz.mul(0.8)).rgb;
    const bevelAmp = float(0.24).mul(distFade);
    const combinedRgb = clamp(
      vec3(rawTex.r.add(bevelX.mul(bevelAmp)), rawTex.g.add(bevelZ.mul(bevelAmp)), rawTex.b),
      vec3(0.0),
      vec3(1.0)
    );
    const nScale = float(0.58).mul(distFade.mul(0.70).add(0.30)).mul(float(1.0).sub(paverSnow.mul(0.60)));
    const paverNView = worldXZNormalToView(combinedRgb, nScale);
    return evalPuddleWaterNormalView(paverNView, roadPuddle.mul(0.92), positionWorld.xz);
  })();
  paverMat.roughnessNode = Fn(() => {
    const slabData = evalPaverSlabData();
    const slabFace = slabData.x;
    const slabRnd = slabData.y;
    const puddleData = evalRoadPuddleData(positionWorld.xz, float(0.0));
    const roadPuddle = puddleData.x;
    const roadMeniscus = puddleData.y;
    const wetGlaze = smoothstep(float(0.28), float(0.90), uWetness).mul(evalSnowFree());
    const dryRough = mix(float(0.96), mix(float(0.84), float(0.94), slabRnd), slabFace);
    const dampRough = mix(dryRough, mix(float(0.50), float(0.32), slabFace), wetGlaze.mul(0.80));
    const baseRough = mix(dampRough, float(0.18), roadMeniscus.mul(0.45));
    const ripple = evalRainRippleNormal(positionWorld.xz);
    const puddleRough = float(0.035).add(ripple.z.mul(0.08));
    const paverSnow = evalRoadSnow(positionWorld.xz, float(0.25));
    return clamp(mix(mix(baseRough, puddleRough, roadPuddle), float(0.76), paverSnow), float(0.035), float(0.96));
  })();
  paverMat.metalnessNode = Fn(() => {
    const paverSnow = evalRoadSnow(positionWorld.xz, float(0.25));
    return evalRoadPuddle(positionWorld.xz, float(0.0)).mul(0.02).mul(float(1.0).sub(paverSnow));
  })();

  if (stoneFootpaths.length > 0) {
    const g = buildMergedRibbonGeometry(stoneFootpaths, sampleTerrainHeight, 0.125, 5.0);
    const m = new THREE.Mesh(g, paverMat);
    m.receiveShadow = true;
    rootGroup.add(m);
    registerPavementMesh(m);
  }

  // --- Compacted Warm Limestone-Gravel Park Paths (Spazierwege) ---
  const gravelMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.93,
    metalness: 0.0,
    envMapIntensity: 0.34,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  gravelMat.colorNode = Fn(() => {
    // 1024px photogrammetry crushed limestone gravel with 37-deg rotated anti-tiling & organic grassy verges
    const photoGravel = sampleRoadAntiTiled(sandPbrSet.map, float(0.48), float(1.12));
    const macroPatch = vnoise(positionWorld.xz.mul(0.20)).mul(0.60)
      .add(vnoise(positionWorld.xz.mul(0.88).add(vec2(11.3, 4.7))).mul(0.40));
    const edgeWobble = vnoise(positionWorld.xz.mul(1.35)).sub(0.5).mul(0.075);
    const uWobbled = clamp(uv().x.add(edgeWobble), float(0.0), float(1.0));
    const edgeFade = smoothstep(float(0.0), float(0.16), uWobbled).mul(smoothstep(float(1.0), float(0.84), uWobbled));
    const crown = smoothstep(float(0.36), float(0.0), abs(uv().x.sub(0.5)));
    const base = photoGravel.mul(vec3(0.76, 0.75, 0.72)).mul(macroPatch.mul(0.26).add(0.84).add(crown.mul(0.10)));
    const rim = vec3(0.155, 0.172, 0.118);
    const gravelBase = mix(rim, base, edgeFade);
    const gravelPool = evalRoadPuddleData(positionWorld.xz, float(-0.08));
    const gravelCol = evalPorousWetColor(gravelBase, gravelPool.x.mul(0.55), gravelPool.y.mul(0.80));
    const gravelSnow = evalRoadSnow(positionWorld.xz, float(0.12));
    return mix(gravelCol, evalRoadSnowColor(positionWorld.xz), gravelSnow.mul(0.92));
  })();
  gravelMat.normalNode = Fn(() => {
    const gravelPool = evalRoadPuddle(positionWorld.xz, float(-0.08));
    const gravelSnow = evalRoadSnow(positionWorld.xz, float(0.12));
    const camDist = length(positionWorld.sub(cameraPosition));
    const distFade = smoothstep(55.0, 4.0, camDist).mul(0.72).add(0.28);
    const nScale = float(0.78).mul(distFade).mul(float(1.0).sub(gravelSnow.mul(0.62)));
    const gravelNView = worldXZNormalToView(texture(sandNormalTex, positionWorld.xz.mul(0.7)).rgb, nScale);
    return evalPuddleWaterNormalView(gravelNView, gravelPool.mul(0.45), positionWorld.xz);
  })();
  gravelMat.roughnessNode = Fn(() => {
    const gravelPool = evalRoadPuddleData(positionWorld.xz, float(-0.08));
    const wetGlaze = smoothstep(float(0.28), float(0.90), uWetness).mul(evalSnowFree());
    const dampRough = mix(float(0.96), float(0.56), wetGlaze.mul(0.78));
    const soakRough = mix(dampRough, float(0.32), gravelPool.y.mul(0.45));
    const puddleRough = mix(soakRough, float(0.16), gravelPool.x.mul(0.65));
    const gravelSnow = evalRoadSnow(positionWorld.xz, float(0.12));
    return clamp(mix(puddleRough, float(0.78), gravelSnow), float(0.14), float(0.98));
  })();

  if (gravelPaths.length > 0) {
    const g = buildMergedRibbonGeometry(gravelPaths, sampleTerrainHeight, 0.036, 5.5);
    const m = new THREE.Mesh(g, gravelMat);
    m.receiveShadow = true;
    rootGroup.add(m);
    registerPavementMesh(m);
  }

  // =========================================================================
  // 2. MITTELKAMPSFLEET REAL OSM STREAM CHANNELS (32 WATERWAYS) + TIMBER BRIDGES
  // =========================================================================
  const streamItems = (natureData?.waterways || [])
    .filter((w) => w.points?.length >= 2)
    .map((w) => ({ points: w.points, halfWidth: 1.55, yOffset: -0.02, flag: 0 }));

  if (streamItems.length > 0) {
    const streamMat = new THREE.MeshPhysicalNodeMaterial({
      roughness: 0.08,
      metalness: 0.06,
      clearcoat: 0.9,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: true,
    });
    // Layered frozen creek ice masks: vec3(bankCenter, stressCracks, snowDriftMask)
    const evalStreamIceData = Fn(() => {
      const bank = smoothstep(float(0.0), float(0.22), uv().x).mul(
        float(1.0).sub(smoothstep(float(0.78), float(1.0), uv().x))
      );
      const iceMacro = vnoise(positionWorld.xz.mul(0.32));
      const crackA = float(1.0).sub(
        smoothstep(float(0.0), float(0.055), abs(vnoise(positionWorld.xz.mul(0.95)).sub(0.5)))
      );
      const crackB = float(1.0).sub(
        smoothstep(float(0.0), float(0.036), abs(vnoise(positionWorld.xz.mul(2.25).add(vec2(4.1, 2.7))).sub(0.5)))
      );
      const cracks = clamp(crackA.mul(0.65).add(crackB.mul(0.42)), float(0.0), float(1.0));
      const bankShelf = float(1.0).sub(bank);
      const snowDrift = clamp(
        bankShelf.mul(0.75).add(smoothstep(float(0.45), float(0.80), iceMacro).mul(uSnowCover).mul(0.65)),
        float(0.0),
        float(0.92)
      );
      return vec3(bank, cracks, snowDrift);
    });
    // Directional Mittelkampsfleet current ripples + raindrop rings — returns vec3(nx, nz, energy)
    const evalStreamRipples = Fn(() => {
      const liquidMask = float(1.0).sub(uIceStrength);
      const camDist = length(positionWorld.sub(cameraPosition));
      const farFade = float(1.0).sub(smoothstep(float(10.0), float(82.0), camDist));
      const across = uv().x;
      const along = uv().y;
      const centerMask = smoothstep(float(0.0), float(0.24), across).mul(
        float(1.0).sub(smoothstep(float(0.76), float(1.0), across))
      );
      // Faster flow along channel centerline, slower sheared eddies near banks
      const flowWarp = vnoise(positionWorld.xz.mul(0.85)).sub(0.5).mul(1.65);
      const phA = along.mul(2.15).sub(time.mul(float(1.35).add(centerMask.mul(0.65)))).add(across.mul(4.6)).add(flowWarp);
      const phB = along.mul(4.85).sub(time.mul(2.75)).sub(across.mul(6.4)).add(flowWarp.mul(1.4));
      const slopeA = cos(phA);
      const slopeB = cos(phB);
      const flowGain = float(0.055).mul(farFade).mul(float(0.35).add(centerMask.mul(0.65)));
      const rainRip = evalRainRippleNormal(positionWorld.xz);
      const nx = slopeA.mul(0.72).add(slopeB.mul(-0.42)).mul(flowGain).add(rainRip.x.mul(0.24)).mul(liquidMask);
      const nz = slopeA.mul(0.55).add(slopeB.mul(0.68)).mul(flowGain).add(rainRip.y.mul(0.24)).mul(liquidMask);
      const energy = clamp(
        abs(sin(phA).mul(0.58).add(sin(phB).mul(0.42))).mul(0.35).mul(farFade).add(rainRip.z.mul(0.85)),
        float(0.0),
        float(1.0)
      ).mul(liquidMask);
      return vec3(nx, nz, energy);
    });
    streamMat.normalNode = Fn(() => {
      const rip = evalStreamRipples();
      const liquidNWorld = normalize(vec3(rip.x.mul(-1.0), float(1.0), rip.y.mul(-1.0)));
      const camDist = length(positionWorld.sub(cameraPosition));
      const iceFade = float(1.0).sub(smoothstep(float(8.0), float(46.0), camDist));
      const iceData = evalStreamIceData();
      const iceNx = vnoise(positionWorld.xz.mul(1.5).add(vec2(0.16, 0.0)))
        .sub(vnoise(positionWorld.xz.mul(1.5).sub(vec2(0.16, 0.0))))
        .mul(float(0.09).add(iceData.y.mul(0.13)))
        .mul(iceFade);
      const iceNz = vnoise(positionWorld.xz.mul(1.5).add(vec2(0.0, 0.16)))
        .sub(vnoise(positionWorld.xz.mul(1.5).sub(vec2(0.0, 0.16))))
        .mul(float(0.09).add(iceData.y.mul(0.13)))
        .mul(iceFade);
      const iceNWorld = normalize(vec3(iceNx, float(1.0), iceNz));
      const nWorld = normalize(mix(liquidNWorld, iceNWorld, uIceStrength));
      return normalize(cameraViewMatrix.mul(vec4(nWorld.x, nWorld.y, nWorld.z, float(0.0))).xyz);
    })();
    streamMat.colorNode = Fn(() => {
      const liquidMask = float(1.0).sub(uIceStrength);
      const rip = evalStreamRipples();
      const iceData = evalStreamIceData();
      const bank = iceData.x;
      const cracks = iceData.y;
      const snowDrift = iceData.z;

      const liquidNWorld = normalize(vec3(rip.x.mul(-1.0), float(1.0), rip.y.mul(-1.0)));
      const viewDir = normalize(cameraPosition.sub(positionWorld));
      const nDotV = clamp(dot(liquidNWorld, viewDir), float(0.0001), float(1.0));
      const fresnel = float(0.02).add(
        pow(clamp(float(1.0).sub(nDotV), float(0.0001), float(1.0)), float(5.0)).mul(0.88)
      );

      // Downstream current sheen + aerated edge ripples fading cleanly into wet muddy banks
      const edgeFoam = smoothstep(float(0.08), float(0.24), bank)
        .mul(float(1.0).sub(smoothstep(float(0.26), float(0.56), bank)))
        .mul(smoothstep(float(0.45), float(0.85), vnoise(vec2(uv().x.mul(5.0), uv().y.mul(1.6).sub(time.mul(1.1))))))
        .mul(0.22)
        .mul(liquidMask);
      const waterBody = mix(vec3(0.036, 0.072, 0.058), vec3(0.28, 0.31, 0.28), edgeFoam)
        .mul(mix(0.45, 1.05, uDaylight));
      const skyBase = mix(vec3(0.28, 0.36, 0.41), vec3(0.20, 0.24, 0.27), uRainStrength.mul(0.55));
      const staticSkyWeight = mix(float(0.78), float(0.38), uRtLevel);
      const waterLit = mix(
        waterBody,
        skyBase.mul(mix(0.28, 1.02, uDaylight)),
        clamp(fresnel.mul(staticSkyWeight).add(0.05), float(0.0), float(0.84))
      ).add(rip.z.mul(0.026).mul(mix(0.35, 1.0, uDaylight)));
      const wetMud = mix(vec3(0.095, 0.088, 0.062), vec3(0.058, 0.052, 0.036), smoothstep(float(0.28), float(0.85), uWetness));
      const bankCol = mix(wetMud.mul(mix(0.45, 1.02, uDaylight)), vec3(0.70, 0.76, 0.83), uSnowCover.mul(0.85));
      const liquidCol = mix(bankCol, waterLit, bank);

      const iceBase = mix(vec3(0.24, 0.36, 0.46), vec3(0.44, 0.56, 0.65), vnoise(positionWorld.xz.mul(0.32)));
      const crackedIce = mix(iceBase, vec3(0.74, 0.81, 0.88), cracks.mul(0.54));
      const iceCol = clamp(
        mix(crackedIce, vec3(0.74, 0.80, 0.87), snowDrift).mul(mix(0.42, 1.02, uDaylight)),
        vec3(0.0),
        vec3(0.89)
      );
      return mix(liquidCol, iceCol, uIceStrength);
    })();
    streamMat.roughnessNode = Fn(() => {
      const rip = evalStreamRipples();
      const iceData = evalStreamIceData();
      const liquidRough = clamp(
        float(0.058).add(uRainStrength.mul(0.075)).add(rip.z.mul(0.078)),
        float(0.04),
        float(0.28)
      );
      const glazed = float(0.13).add(iceData.y.mul(0.24));
      const iceRough = clamp(mix(glazed, float(0.74), iceData.z), float(0.10), float(0.80));
      return mix(liquidRough, iceRough, uIceStrength);
    })();
    streamMat.clearcoatNode = Fn(() => {
      const snowDrift = evalStreamIceData().z;
      return mix(float(0.90), float(0.48).mul(float(1.0).sub(snowDrift)), uIceStrength);
    })();
    streamMat.opacityNode = Fn(() =>
      smoothstep(float(0.0), float(0.18), uv().x)
        .mul(float(1.0).sub(smoothstep(float(0.82), float(1.0), uv().x)))
        .mul(mix(float(0.88), float(0.96), uIceStrength))
    )();
    const streamGeo = buildMergedRibbonGeometry(streamItems, sampleTerrainHeight, 0.015, 5.0);
    const streamMesh = new THREE.Mesh(streamGeo, streamMat);
    streamMesh.receiveShadow = true;
    rootGroup.add(streamMesh);
  }

  // =========================================================================
  // 3. PEDESTRIAN CROSSWALKS, TRAFFIC LIGHTS, BSAG BUS STOP (LINE 25) & BUS
  //    Grounded directly in aerial-02.jpg & aerial-03.jpg along Ludwig-Roselius-Allee!
  // =========================================================================
  const whitePaintMat = createWorldPbrMaterial('concrete_paver', 0xd5d9d3, { tileMeters: 1.2, normalStrength: 0.90 });
  const darkSteelMat = createWorldPbrMaterial('metal_weathered', 0x3e4647, { tileMeters: 1.1, metalness: 0.50, normalStrength: 0.90 });
  const galvSteelMat = createWorldPbrMaterial('metal_weathered', 0x99a1a3, { tileMeters: 1.2, metalness: 0.54, normalStrength: 0.90 });
  const glassShelterMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x9ac0c8,
    roughness: 0.10,
    metalness: 0.08,
    envMapIntensity: 0.92,
    transparent: true,
    opacity: 0.42,
  });
  const woodBenchMat = createWorldPbrMaterial('wood_weathered', 0x825938, { tileMeters: 1.05, normalStrength: 1.0 });
  const hedgeDarkMat = createWorldPbrMaterial('soil_turf', 0x2c4727, { tileMeters: 0.85, metalness: 0.0, normalStrength: 0.95 });

  const addBox = (parent, size, pos, mat, rot = [0, 0, 0]) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // --- 3A. Crosswalks (Zebrastreifen) flush on Ludwig-Roselius-Allee & Vahrer Str. ---
  // Deferred until exact pavement height grid is built so stripes rest 1 cm flush on the road ribbon
  const crosswalkDefs = [
    [-136, 207.4, 0.142, 7.2, 6], // Main entrance north carriageway
    [-136, 220.7, 0.0, 7.2, 6],   // Main entrance south carriageway
    [-464, 212.0, 0.12, 7.4, 6],  // Vahrer Straße junction
  ];

  // --- 3B. Live 4-Phase German StVO Cantilever Traffic Lights (Ampeln) at Main Entrance Intersection ---
  const signalLensGroup = new THREE.Group();
  signalLensGroup.name = 'Live StVO Traffic Signal Lenses';
  rootGroup.add(signalLensGroup);

  const lraRedMat = new THREE.MeshStandardNodeMaterial({ color: 0x3a100c, emissive: 0xff2f1e, emissiveIntensity: 0.05 });
  const lraAmberMat = new THREE.MeshStandardNodeMaterial({ color: 0x3e2d08, emissive: 0xffb624, emissiveIntensity: 0.05 });
  const lraGreenMat = new THREE.MeshStandardNodeMaterial({ color: 0x0e381c, emissive: 0x24e664, emissiveIntensity: 2.2 });
  const sideRedMat = new THREE.MeshStandardNodeMaterial({ color: 0x3a100c, emissive: 0xff2f1e, emissiveIntensity: 2.2 });
  const sideAmberMat = new THREE.MeshStandardNodeMaterial({ color: 0x3e2d08, emissive: 0xffb624, emissiveIntensity: 0.05 });
  const sideGreenMat = new THREE.MeshStandardNodeMaterial({ color: 0x0e381c, emissive: 0x24e664, emissiveIntensity: 0.05 });
  const lensGeo = new THREE.SphereGeometry(0.082, 8, 8);

  function addTrafficLight(wx, wz, yaw, isLra = true) {
    const wy = sampleTerrainHeight(wx, wz);
    const g = new THREE.Group();
    g.position.set(wx, wy, wz);
    g.rotation.y = yaw;
    addBox(g, [0.16, 5.8, 0.16], [0, 2.9, 0], darkSteelMat);
    addBox(g, [4.6, 0.14, 0.14], [2.3, 5.65, 0], darkSteelMat);
    // Overhead 3-aspect vehicle housing + lower pedestrian/auxiliary signal housing
    addBox(g, [0.34, 0.96, 0.28], [3.6, 5.25, 0], darkSteelMat);
    addBox(g, [0.30, 0.88, 0.24], [0.22, 2.85, 0], darkSteelMat);
    rootGroup.add(g);

    // Mount live emissive Red / Amber / Green lenses in unbatched signalLensGroup
    const lg = new THREE.Group();
    lg.position.set(wx, wy, wz);
    lg.rotation.y = yaw;
    const rMat = isLra ? lraRedMat : sideRedMat;
    const aMat = isLra ? lraAmberMat : sideAmberMat;
    const gMat = isLra ? lraGreenMat : sideGreenMat;
    for (const [hx, hy, hz] of [[3.6, 5.25, 0.14], [0.22, 2.85, 0.13]]) {
      const lr = new THREE.Mesh(lensGeo, rMat);
      lr.position.set(hx, hy + 0.27, hz);
      const la = new THREE.Mesh(lensGeo, aMat);
      la.position.set(hx, hy, hz);
      const lgr = new THREE.Mesh(lensGeo, gMat);
      lgr.position.set(hx, hy - 0.27, hz);
      lg.add(lr, la, lgr);
    }
    signalLensGroup.add(lg);
  }
  // Mounted on curb/sidewalk verges cleanly outside the red-brick Radweg (0% cycleway obstruction)
  addTrafficLight(-129, 202.6, Math.PI * 0.95, true);
  addTrafficLight(-149, 228.35, Math.PI * 0.45, true);
  addTrafficLight(-130, 227.95, Math.PI * 0.5, false);

  function updateTrafficSignals(signalState) {
    if (!signalState) return;
    const onGlow = 2.4;
    const offGlow = 0.04;
    lraRedMat.emissiveIntensity = signalState.lraRed ? onGlow : offGlow;
    lraAmberMat.emissiveIntensity = signalState.lraAmber ? onGlow : offGlow;
    lraGreenMat.emissiveIntensity = signalState.lraGreen ? onGlow : offGlow;
    sideRedMat.emissiveIntensity = signalState.sideRed ? onGlow : offGlow;
    sideAmberMat.emissiveIntensity = signalState.sideAmber ? onGlow : offGlow;
    sideGreenMat.emissiveIntensity = signalState.sideGreen ? onGlow : offGlow;
  }

  // --- 3C. BSAG Bus Stop "Rennplatz" (Line 25) + Iconic Articulated BSAG Blue/White City Bus (aerial-02.jpg!) ---
  const colliders = [];
  const regBox = (x, y, z, sx, sy, sz, yaw = 0, pitchX = 0, rollZ = 0, extra = null) => {
    colliders.push(extra ? { x, y, z, sx, sy, sz, yaw, pitchX, rollZ, ...extra } : { x, y, z, sx, sy, sz, yaw, pitchX, rollZ });
  };
  const regCyl = (x, y, z, r, h) => {
    colliders.push({ type: 'cylinder', x, y, z, r, h });
  };
  const groupLocalToWorld = (gx, gy, gz, yaw, lx, ly, lz) => {
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    return [gx + lx * cy + lz * sy, gy + ly, gz - lx * sy + lz * cy];
  };

  const busStopGroup = new THREE.Group();
  const bsX = -104;
  const bsZ = 194.9;
  const bsY = sampleTerrainHeight(bsX, bsZ) + 0.10;
  busStopGroup.position.set(bsX, bsY, bsZ);
  busStopGroup.rotation.y = 0.142;
  // Modern German glass-and-anthracite bus shelter
  addBox(busStopGroup, [4.6, 0.11, 1.85], [0, 2.58, 0], darkSteelMat);
  for (const px of [-2.15, 0, 2.15]) {
    addBox(busStopGroup, [0.09, 2.58, 0.09], [px, 1.29, -0.82], darkSteelMat);
  }
  addBox(busStopGroup, [4.3, 2.25, 0.04], [0, 1.32, -0.82], glassShelterMat);
  addBox(busStopGroup, [0.04, 2.25, 1.55], [-2.15, 1.32, -0.05], glassShelterMat);
  // Solid colliders for bus shelter glass walls & signpost
  {
    const [bx1, by1, bz1] = groupLocalToWorld(bsX, bsY, bsZ, 0.142, 0, 1.32, -0.82);
    regBox(bx1, by1, bz1, 4.45, 2.5, 0.16, 0.142);
    const [bx2, by2, bz2] = groupLocalToWorld(bsX, bsY, bsZ, 0.142, -2.15, 1.32, -0.05);
    regBox(bx2, by2, bz2, 0.16, 2.5, 1.65, 0.142);
    const [bx3, by3, bz3] = groupLocalToWorld(bsX, bsY, bsZ, 0.142, 2.7, 1.45, 0.45);
    regCyl(bx3, by3, bz3, 0.14, 2.9);
  }
  // Official German yellow/green circular "H" Haltestelle sign on pole!
  addBox(busStopGroup, [0.07, 2.9, 0.07], [2.7, 1.45, 0.45], galvSteelMat);
  const hSignCanvas = document.createElement('canvas');
  hSignCanvas.width = hSignCanvas.height = 128;
  const hctx = hSignCanvas.getContext('2d');
  hctx.fillStyle = '#f2c724';
  hctx.beginPath();
  hctx.arc(64, 64, 60, 0, Math.PI * 2);
  hctx.fill();
  hctx.lineWidth = 10;
  hctx.strokeStyle = '#1b7a3d';
  hctx.stroke();
  hctx.fillStyle = '#1b7a3d';
  hctx.font = 'bold 78px sans-serif';
  hctx.textAlign = 'center';
  hctx.textBaseline = 'middle';
  hctx.fillText('H', 64, 68);
  const hSignTex = new THREE.CanvasTexture(hSignCanvas);
  hSignTex.colorSpace = THREE.SRGBColorSpace;
  const hSignMat = new THREE.MeshStandardNodeMaterial({ map: hSignTex, roughness: 0.35 });
  const hSignGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.04, 20);
  hSignGeo.rotateX(Math.PI / 2);

  const createBsagStopBladeMat = (stopTitle, lineStr = '25') => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const g = c.getContext('2d');
    g.fillStyle = '#f4f5f0';
    g.fillRect(0, 0, 256, 96);
    g.fillStyle = '#c41e3a';
    g.fillRect(0, 0, 256, 34);
    g.fillStyle = '#ffffff';
    g.font = 'bold 20px sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText('BSAG · BREMEN', 10, 17);
    g.fillStyle = '#c41e3a';
    g.fillRect(10, 44, 52, 42);
    g.fillStyle = '#ffffff';
    g.font = 'bold 28px sans-serif';
    g.textAlign = 'center';
    g.fillText(lineStr, 36, 66);
    g.fillStyle = '#182024';
    g.font = 'bold 22px sans-serif';
    g.textAlign = 'left';
    g.fillText(stopTitle, 72, 66);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardNodeMaterial({ map: tex, roughness: 0.38 });
  };

  const hSignDisk = new THREE.Mesh(hSignGeo, hSignMat);
  hSignDisk.position.set(2.7, 2.75, 0.45);
  busStopGroup.add(hSignDisk);
  addBox(busStopGroup, [0.84, 0.30, 0.04], [3.16, 2.28, 0.45], createBsagStopBladeMat('Rennplatz'));
  rootGroup.add(busStopGroup);

  // Additional paired BSAG Line 25 platforms set cleanly on the sidewalk behind the red-brick Radweg
  const extraBsagStops = [
    { name: 'Rennplatz', wx: -104.0, wz: 228.9, yaw: Math.PI, withShelter: true },
    { name: 'Stellichter Str.', wx: -355.0, wz: 210.2, yaw: 0.02, withShelter: true },
    { name: 'Stellichter Str.', wx: -355.0, wz: 236.2, yaw: Math.PI - 0.08, withShelter: false },
    { name: 'Georg-Gries-Str.', wx: 380.0, wz: 200.4, yaw: -0.05, withShelter: false },
    { name: 'Georg-Gries-Str.', wx: 380.0, wz: 230.0, yaw: Math.PI, withShelter: true },
  ];
  const bsagBladeMats = new Map();
  const bsagPadRects = [];

  for (const st of extraBsagStops) {
    const sy = sampleTerrainHeight(st.wx, st.wz) + 0.10;
    const sg = new THREE.Group();
    sg.position.set(st.wx, sy, st.wz);
    sg.rotation.y = st.yaw;

    // Concrete waiting pad flush on DGM1 sidewalk
    const padW = st.withShelter ? 7.2 : 4.2;
    const padD = 2.6;
    const padGeo = new THREE.PlaneGeometry(padW, padD, 3, 2);
    padGeo.rotateX(-Math.PI / 2);
    const padPos = padGeo.attributes.position;
    const cY = Math.cos(st.yaw);
    const sY = Math.sin(st.yaw);
    for (let i = 0; i < padPos.count; i++) {
      const px = padPos.getX(i);
      const pz = padPos.getZ(i);
      const rwX = st.wx + px * cY + pz * sY;
      const rwZ = st.wz - px * sY + pz * cY;
      padPos.setY(i, sampleTerrainHeight(rwX, rwZ) + 0.125 - sy);
    }
    padPos.needsUpdate = true;
    padGeo.computeVertexNormals();
    const padMesh = new THREE.Mesh(padGeo, paverMat);
    padMesh.receiveShadow = true;
    sg.add(padMesh);
    registerPavementMesh(padMesh);
    bsagPadRects.push({ wx: st.wx, wz: st.wz, w: padW + 1.0, d: padD + 1.0, yaw: st.yaw });

    if (st.withShelter) {
      addBox(sg, [4.6, 0.11, 1.85], [0, 2.58, 0], darkSteelMat);
      for (const px of [-2.15, 0, 2.15]) {
        addBox(sg, [0.09, 2.58, 0.09], [px, 1.29, -0.82], darkSteelMat);
      }
      addBox(sg, [4.3, 2.25, 0.04], [0, 1.32, -0.82], glassShelterMat);
      addBox(sg, [0.04, 2.25, 1.55], [-2.15, 1.32, -0.05], glassShelterMat);
      // Integrated wooden shelter bench
      addBox(sg, [2.1, 0.07, 0.44], [0.2, 0.48, -0.46], woodBenchMat);
      for (const bx of [-0.65, 1.05]) {
        addBox(sg, [0.07, 0.46, 0.36], [bx, 0.23, -0.46], darkSteelMat);
      }
      const [bx1, by1, bz1] = groupLocalToWorld(st.wx, sy, st.wz, st.yaw, 0, 1.32, -0.82);
      regBox(bx1, by1, bz1, 4.45, 2.5, 0.16, st.yaw);
      const [bx2, by2, bz2] = groupLocalToWorld(st.wx, sy, st.wz, st.yaw, -2.15, 1.32, -0.05);
      regBox(bx2, by2, bz2, 0.16, 2.5, 1.65, st.yaw);
    }

    const mastX = st.withShelter ? 2.7 : 0.0;
    const mastZ = st.withShelter ? 0.45 : 0.0;
    addBox(sg, [0.07, 2.9, 0.07], [mastX, 1.45, mastZ], galvSteelMat);
    // Timetable vitrine case on mast
    addBox(sg, [0.38, 0.62, 0.08], [mastX, 1.42, mastZ + 0.06], darkSteelMat);
    const disk = new THREE.Mesh(hSignGeo, hSignMat);
    disk.position.set(mastX, 2.75, mastZ);
    sg.add(disk);
    if (!bsagBladeMats.has(st.name)) {
      bsagBladeMats.set(st.name, createBsagStopBladeMat(st.name));
    }
    addBox(sg, [0.84, 0.30, 0.04], [mastX + 0.46, 2.28, mastZ], bsagBladeMats.get(st.name));

    const [mx, my, mz] = groupLocalToWorld(st.wx, sy, st.wz, st.yaw, mastX, 1.45, mastZ);
    regCyl(mx, my, mz, 0.14, 2.9);
    rootGroup.add(sg);
  }

  // Note: Live animated 2026 BSAG Mercedes-Benz eCitaro G (Line 25) is rendered by src/world/bremen2026.js!

  // --- 3D. Petrol Station (Tankstelle opposite Main Entrance on South Side of Ludwig-Roselius-Allee, aerial-02/03!) ---
  const fuelGroup = new THREE.Group();
  const fX = 2.0;
  const fZ = 248.0;
  fuelGroup.position.set(fX, sampleTerrainHeight(fX, fZ), fZ);
  fuelGroup.rotation.y = 0.02;
  const canopyWhiteMat = new THREE.MeshStandardNodeMaterial({ color: 0xeaece8, roughness: 0.45, metalness: 0.1 });
  const fuelYellowMat = new THREE.MeshStandardNodeMaterial({ color: 0xe3b622, roughness: 0.38, metalness: 0.12 });
  const fuelRedMat = new THREE.MeshStandardNodeMaterial({ color: 0xc22f24, roughness: 0.4, metalness: 0.1 });
  const shopWallMat = new THREE.MeshStandardNodeMaterial({ color: 0xc8cbc4, roughness: 0.85 });
  // Twin fuel canopies with yellow/red fascia & steel support columns
  for (const cx of [-6.5, 6.5]) {
    addBox(fuelGroup, [11.2, 0.62, 12.5], [cx, 4.95, 0], canopyWhiteMat);
    addBox(fuelGroup, [11.35, 0.34, 12.65], [cx, 5.05, 0], fuelYellowMat);
    addBox(fuelGroup, [11.38, 0.12, 12.68], [cx, 4.78, 0], fuelRedMat);
    for (const pz of [-3.2, 3.2]) {
      addBox(fuelGroup, [0.42, 4.65, 0.42], [cx, 2.32, pz], canopyWhiteMat);
      // Fuel pump dispensers
      addBox(fuelGroup, [0.95, 1.55, 0.56], [cx, 0.88, pz + 1.3], fuelYellowMat);
    }
  }
  // Forecourt convenience shop & glowing price totem
  const shopGlassMat = new THREE.MeshPhysicalNodeMaterial({ color: 0x16242c, roughness: 0.08, metalness: 0.3 });
  addBox(fuelGroup, [15.5, 3.6, 8.5], [0, 1.8, 12.2], shopWallMat);
  addBox(fuelGroup, [13.2, 2.4, 0.14], [0, 1.4, 7.9], shopGlassMat);
  addBox(fuelGroup, [1.2, 6.2, 0.38], [-15.2, 3.1, -9.5], fuelYellowMat);
  addBox(fuelGroup, [1.24, 1.1, 0.42], [-15.2, 5.4, -9.5], fuelRedMat);
  rootGroup.add(fuelGroup);
  // Solid colliders for Shell petrol station shop, canopy columns, fuel pump islands & price totem
  {
    const fY = sampleTerrainHeight(fX, fZ);
    const [sx, sy, sz] = groupLocalToWorld(fX, fY, fZ, 0.02, 0, 1.8, 12.2);
    regBox(sx, sy, sz, 15.6, 3.6, 8.6, 0.02);
    const [tx, ty, tz] = groupLocalToWorld(fX, fY, fZ, 0.02, -15.2, 3.1, -9.5);
    regBox(tx, ty, tz, 1.3, 6.2, 0.5, 0.02);
    for (const cx of [-6.5, 6.5]) {
      for (const pz of [-3.2, 3.2]) {
        const [px, py, pzW] = groupLocalToWorld(fX, fY, fZ, 0.02, cx, 2.32, pz);
        regBox(px, py, pzW, 0.5, 4.65, 0.5, 0.02);
        const [ix, iy, iz] = groupLocalToWorld(fX, fY, fZ, 0.02, cx, 0.88, pz + 1.3);
        regBox(ix, iy, iz, 1.1, 1.65, 0.72, 0.02);
      }
    }
  }

  // =========================================================================
  // 4. ICONIC GALOPPRENNBAHN PLACES (GROUNDED DIRECTLY IN AERIAL-02/03 & GRANDSTAND.JPG!)
  // =========================================================================

  // --- 4A. Broad Sandstone Sattelplatz Plaza, ATLANTIC Hotel Forecourt & 3D PBR Parking Lots ---
  const plazaCoords = [
    { lx: -36, lz: 22.0, w: 108, d: 16.5 }, // ATLANTIC Hotel south arrival forecourt (flush to facade, clear of garden lawn)
    { lx: 38, lz: 30, w: 64, d: 28 },       // Sattelplatz under & behind glass conservatory
    { lx: 118, lz: 4, w: 48, d: 24 },       // East Eventzelt concrete/gravel apron (aligned to real open apron east of Tote)
  ];
  for (const p of plazaCoords) {
    const [wx, wz] = towerToWorld(p.lx, p.lz);
    const geom = new THREE.PlaneGeometry(p.w, p.d, 10, 8);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const rwX = wx + px * cosTw + pz * sinTw;
      const rwZ = wz - px * sinTw + pz * cosTw;
      pos.setY(i, sampleTerrainHeight(rwX, rwZ) + 0.12);
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    const m = new THREE.Mesh(geom, paverMat);
    m.position.set(wx, 0, wz);
    m.rotation.y = TOWER_ROTATION;
    m.receiveShadow = true;
    rootGroup.add(m);
    registerPavementMesh(m);
  }

  // Circular Stone Entrance Plaza at the main Galopprennbahn arrival turnaround (-302.5, 183.0)
  const entrancePlaza = { wx: -302.5, wz: 183.0, radius: 11.4 };
  {
    const segs = 28;
    const rings = 3;
    const geom = new THREE.CircleGeometry(entrancePlaza.radius, segs);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      pos.setY(i, sampleTerrainHeight(entrancePlaza.wx + px, entrancePlaza.wz + pz) + 0.125);
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    const m = new THREE.Mesh(geom, paverMat);
    m.position.set(entrancePlaza.wx, 0, entrancePlaza.wz);
    m.receiveShadow = true;
    rootGroup.add(m);
    registerPavementMesh(m);
    void rings;
  }

  // Real Terrain-Conforming 3D PBR Parking Lots (ATLANTIC West Lot, ATLANTIC South Lot, LRA South Bay)
  // Replaces raw aerial ground with weathered Bremen asphalt, crisp painted stall lines & concrete wheel stops!
  const parkingLotSpecs = [
    { name: 'ATLANTIC Hotel West Car Park', wx: -311.8, wz: 56.0, w: 19.6, d: 59.0, yaw: 0.0 },
    (() => {
      const [wx, wz] = towerToWorld(-98.5, 50.8);
      return { name: 'ATLANTIC Hotel South Car Park', wx, wz, w: 40.5, d: 39.5, yaw: TOWER_ROTATION };
    })(),
    { name: 'Ludwig-Roselius-Allee South Parking Bay', wx: -259.0, wz: 226.4, w: 110.0, d: 5.2, yaw: 0.0 },
  ];
  const lotCurbMat = createWorldPbrMaterial('concrete_paver', 0x9b9f9a, { tileMeters: 1.15, roughness: 0.93, normalStrength: 1.2 });

  const addLotStripe = (wx, wz, lenX, lenZ, yaw, yOff = 0.138) => {
    const wy = sampleTerrainHeight(wx, wz) + yOff;
    const m = new THREE.Mesh(new THREE.BoxGeometry(lenX, 0.016, lenZ), whitePaintMat);
    m.position.set(wx, wy, wz);
    m.rotation.y = yaw;
    m.receiveShadow = true;
    rootGroup.add(m);
  };
  const addWheelStop = (wx, wz, len, yaw) => {
    const wy = sampleTerrainHeight(wx, wz) + 0.175;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.11, 0.16), lotCurbMat);
    m.position.set(wx, wy, wz);
    m.rotation.y = yaw;
    m.castShadow = false;
    m.receiveShadow = true;
    rootGroup.add(m);
  };

  // Dedicated non-periodic 1024px photogrammetry asphalt parking-lot shader
  const parkingLotMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.84,
    metalness: 0.0,
    envMapIntensity: 0.44,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  parkingLotMat.colorNode = Fn(() => {
    const photoAsphalt = sampleRoadAntiTiled(asphaltPbrSet.map, float(0.38), float(0.92));
    const patch = vnoise(positionWorld.xz.mul(0.09)).mul(0.65).add(vnoise(positionWorld.xz.mul(0.45)).mul(0.35));
    let col = photoAsphalt.mul(1.58).mul(mix(float(0.82), float(1.18), patch));
    const puddleData = evalRoadPuddleData(positionWorld.xz, float(0.05));
    col = evalPorousWetColor(col, puddleData.x, puddleData.y);
    const lotSnow = evalRoadSnow(positionWorld.xz, float(0.28));
    return mix(col, evalRoadSnowColor(positionWorld.xz), lotSnow.mul(0.86));
  })();
  parkingLotMat.normalNode = Fn(() => {
    const lotPuddle = evalRoadPuddle(positionWorld.xz, float(0.05));
    const lotSnow = evalRoadSnow(positionWorld.xz, float(0.28));
    const camDist = length(positionWorld.sub(cameraPosition));
    const distFade = smoothstep(65.0, 5.0, camDist).mul(0.70).add(0.30);
    const nScale = float(0.68).mul(distFade).mul(float(1.0).sub(lotSnow.mul(0.60)));
    const lotNView = worldXZNormalToView(texture(asphaltNormalTex, positionWorld.xz.mul(0.62)).rgb, nScale);
    return evalPuddleWaterNormalView(lotNView, lotPuddle.mul(0.94), positionWorld.xz);
  })();
  parkingLotMat.roughnessNode = Fn(() => {
    const puddleData = evalRoadPuddleData(positionWorld.xz, float(0.05));
    const lotPuddle = puddleData.x;
    const lotMeniscus = puddleData.y;
    const lotSnow = evalRoadSnow(positionWorld.xz, float(0.28));
    const wetGlaze = smoothstep(float(0.28), float(0.90), uWetness).mul(evalSnowFree());
    const patchR = vnoise(positionWorld.xz.mul(0.32)).mul(0.14).add(0.74);
    const dampRough = mix(patchR, float(0.26), wetGlaze.mul(0.82));
    const baseRough = mix(dampRough, float(0.18), lotMeniscus.mul(0.45));
    const ripple = evalRainRippleNormal(positionWorld.xz);
    const puddleRough = float(0.035).add(ripple.z.mul(0.08));
    return clamp(mix(mix(baseRough, puddleRough, lotPuddle), float(0.76), lotSnow), float(0.035), float(0.96));
  })();
  parkingLotMat.metalnessNode = Fn(() => {
    const lotSnow = evalRoadSnow(positionWorld.xz, float(0.28));
    return evalRoadPuddle(positionWorld.xz, float(0.05)).mul(0.02).mul(float(1.0).sub(lotSnow));
  })();

  for (const lot of parkingLotSpecs) {
    const cosL = Math.cos(lot.yaw);
    const sinL = Math.sin(lot.yaw);
    const segX = Math.max(4, Math.round(lot.w / 4.5));
    const segZ = Math.max(4, Math.round(lot.d / 4.5));
    const geom = new THREE.PlaneGeometry(lot.w, lot.d, segX, segZ);
    geom.rotateX(-Math.PI / 2);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const rwX = lot.wx + px * cosL + pz * sinL;
      const rwZ = lot.wz - px * sinL + pz * cosL;
      pos.setY(i, sampleTerrainHeight(rwX, rwZ) + 0.122);
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    const pad = new THREE.Mesh(geom, parkingLotMat);
    pad.name = lot.name;
    pad.position.set(lot.wx, 0, lot.wz);
    pad.rotation.y = lot.yaw;
    pad.receiveShadow = true;
    rootGroup.add(pad);
    registerPavementMesh(pad);
  }

  // Painted white parking stall dividers & wheel stops — ATLANTIC Hotel West Car Park (exact user view!)
  // East column (18 bays, wz = 29..82) & West column north of LoD2 carport (12 bays, wz = 29..64)
  for (let i = 0; i <= 18; i++) {
    const wz = 28.5 + i * 2.95;
    addLotStripe(-305.4, wz, 5.1, 0.11, 0);
    if (i < 18) addWheelStop(-303.2, wz + 1.475, 1.85, Math.PI * 0.5);
  }
  for (let i = 0; i <= 12; i++) {
    const wz = 28.5 + i * 2.95;
    addLotStripe(-317.8, wz, 5.1, 0.11, 0);
    if (i < 12) addWheelStop(-320.0, wz + 1.475, 1.85, Math.PI * 0.5);
  }
  // White curb-edge aisle stripes flanking the 6.6 m central driving lane
  addLotStripe(-308.0, 55.2, 0.11, 53.5, 0);
  addLotStripe(-315.2, 46.2, 0.11, 35.6, 0);

  // Painted white parking stall dividers & wheel stops — ATLANTIC Hotel South Car Park (3 angled rows!)
  for (const rowZ of [36.5, 50.5, 64.5]) {
    for (let i = 0; i <= 11; i++) {
      const lx = -116.5 + i * 3.15;
      const [wx, wz] = towerToWorld(lx, rowZ);
      addLotStripe(wx, wz, 0.11, 5.0, TOWER_ROTATION);
      if (i < 11) {
        const [sx, sz] = towerToWorld(lx + 1.575, rowZ - 2.15);
        addWheelStop(sx, sz, 1.85, TOWER_ROTATION);
      }
    }
  }

  // Painted bay markings along Ludwig-Roselius-Allee South Parking Bay
  for (let i = 0; i <= 16; i++) {
    const wx = -310.0 + i * 6.4;
    addLotStripe(wx, 226.4, 0.12, 4.6, 0);
  }
  addLotStripe(-259.0, 224.0, 108.0, 0.13, 0);

  // --- 4B. Historic Führring (Oval Parade Ring + Stepped Boxwood Hedges behind Grandstand, aerial-02.jpg!) ---
  const fuhrGroup = new THREE.Group();
  const [fhrX, fhrZ] = towerToWorld(48, 46);
  fuhrGroup.position.set(fhrX, 0, fhrZ);
  fuhrGroup.rotation.y = TOWER_ROTATION;
  const fhrPtsOuter = [];
  const fhrPtsInner = [];
  const fhrSegs = 40;
  for (let i = 0; i <= fhrSegs; i++) {
    const a = (i / fhrSegs) * Math.PI * 2;
    const rx = Math.cos(a) * 18.5;
    const rz = Math.sin(a) * 11.2;
    const [gx, gz] = towerToWorld(48 + rx, 46 + rz);
    fhrPtsOuter.push([gx, gz]);
    const [ix, iz] = towerToWorld(48 + rx * 0.72, 46 + rz * 0.68);
    fhrPtsInner.push([ix, iz]);
  }
  const fhrTrackGeo = buildMergedRibbonGeometry(
    [{ points: fhrPtsOuter, halfWidth: 2.35, yOffset: 0.046 }],
    sampleTerrainHeight,
    0.046,
    3.5
  );
  const fhrTrackMesh = new THREE.Mesh(fhrTrackGeo, gravelMat);
  fhrTrackMesh.receiveShadow = true;
  rootGroup.add(fhrTrackMesh);
  registerPavementMesh(fhrTrackMesh);

  // White parade ring posts & rails (leaving 2 pedestrian entry gates at i=10 & i=30) + stepped boxwood hedges!
  const whiteRailMat = new THREE.MeshStandardNodeMaterial({ color: 0xe6e8e2, roughness: 0.56 });
  for (let i = 0; i < fhrSegs; i++) {
    if (i === 10 || i === 30) continue;
    const [x0, z0] = fhrPtsInner[i];
    const [x1, z1] = fhrPtsInner[(i + 1) % fhrSegs];
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const yaw = -Math.atan2(z1 - z0, x1 - x0);
    const h = sampleTerrainHeight(mx, mz);
    addBox(rootGroup, [len + 0.06, 0.08, 0.06], [mx, h + 1.02, mz], whiteRailMat, [0, yaw, 0]);
    regBox(mx, h + 0.56, mz, len + 0.08, 1.12, 0.16, yaw, 0, 0, { vaultable: true });
    if (i % 2 === 0) {
      addBox(rootGroup, [0.09, 1.08, 0.09], [x0, sampleTerrainHeight(x0, z0) + 0.54, z0], whiteRailMat);
    }
  }
  // Stepped geometric clipped hedges bordering the south arc of the Führring (distinctive in aerial-02.jpg!)
  for (let k = 0; k < 6; k++) {
    const [hx, hz] = towerToWorld(42 + k * 4.4, 58 + k * 0.8);
    const hh = sampleTerrainHeight(hx, hz);
    addBox(rootGroup, [2.6, 1.15, 1.1], [hx, hh + 0.56, hz], hedgeDarkMat, [0, TOWER_ROTATION, 0]);
    regBox(hx, hh + 0.62, hz, 2.65, 1.25, 1.15, TOWER_ROTATION);
  }

  // --- 4C. Iconic White Event Tent (Eventzelt / Festzelt) + East Lawn Picnic Planters (aerial-02/03!) ---
  const tentGroup = new THREE.Group();
  const [tX, tZ] = towerToWorld(120, 3);
  const tY = sampleTerrainHeight(tX, tZ);
  tentGroup.position.set(tX, tY, tZ);
  tentGroup.rotation.y = TOWER_ROTATION + 0.06;
  const tentVinylMat = createWorldPbrMaterial('fabric_woven', 0xe2e4dd, { tileMeters: 1.15, roughness: 0.90, normalStrength: 1.1 });
  const tentWindowMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x2a363c,
    roughness: 0.22,
    metalness: 0.18,
    envMapIntensity: 0.38,
  });
  // Main barrel/gable white marquee hall (26 m x 14 m) with faceted apse ends
  addBox(tentGroup, [22.0, 3.6, 13.4], [0, 1.8, 0], tentVinylMat);
  const roofPitchL = addBox(tentGroup, [22.2, 0.24, 7.3], [0, 4.45, -3.35], tentVinylMat, [0.24, 0, 0]);
  const roofPitchR = addBox(tentGroup, [22.2, 0.24, 7.3], [0, 4.45, 3.35], tentVinylMat, [-0.24, 0, 0]);
  void roofPitchL;
  void roofPitchR;
  // Faceted octagonal end caps + arched dark marquee windows
  for (const ex of [-11.0, 11.0]) {
    const endWall = new THREE.Mesh(new THREE.CylinderGeometry(6.7, 6.7, 3.6, 8), tentVinylMat);
    endWall.position.set(ex, 1.8, 0);
    endWall.castShadow = true;
    tentGroup.add(endWall);
    const endRoof = new THREE.Mesh(new THREE.ConeGeometry(6.95, 2.0, 8), tentVinylMat);
    endRoof.position.set(ex, 4.6, 0);
    endRoof.castShadow = true;
    tentGroup.add(endRoof);
  }
  for (let i = -3; i <= 3; i++) {
    addBox(tentGroup, [1.85, 2.1, 0.08], [i * 2.95, 1.65, -6.72], tentWindowMat);
    addBox(tentGroup, [1.85, 2.1, 0.08], [i * 2.95, 1.65, 6.72], tentWindowMat);
  }
  rootGroup.add(tentGroup);
  // Solid Eventzelt main hall + octagonal apse end colliders
  regBox(tX, tY + 1.85, tZ, 22.2, 3.7, 13.6, TOWER_ROTATION + 0.06);
  for (const ex of [-11.0, 11.0]) {
    const [ax, ay, az] = groupLocalToWorld(tX, tY, tZ, TOWER_ROTATION + 0.06, ex, 1.85, 0);
    regCyl(ax, ay, az, 6.75, 3.7);
  }

  // 6 Square Wooden Picnic/Planter Tables on the East Lawn (sunk 25 cm deep into slope so corners stay grounded!)
  for (const [plx, plz] of [[86, -8], [94, -14], [102, -6], [88, -19], [98, -21], [107, -15]]) {
    const [wx, wz] = towerToWorld(plx, plz);
    const wy = sampleTerrainHeight(wx, wz);
    addBox(rootGroup, [2.4, 0.72, 2.4], [wx, wy + 0.09, wz], woodBenchMat, [0, TOWER_ROTATION, 0]);
    addBox(rootGroup, [1.5, 0.55, 1.5], [wx, wy + 0.42, wz], hedgeDarkMat, [0, TOWER_ROTATION, 0]);
    regBox(wx, wy + 0.45, wz, 2.45, 0.90, 2.45, TOWER_ROTATION);
  }

  // --- 4D. Covered Horse Walker (Führmaschine) beside the real West Equestrian Riding Arenas & Stables! ---
  // (Previously misplaced over the ATLANTIC Hotel West & South Car Parks; real stables are LoD2/OSM buildings at -340, -185!)
  const terracottaRoofMat = createWorldPbrMaterial('slate_roof', 0x9a4d34, { tileMeters: 1.5, normalStrength: 1.0 });
  const walkerRoofMat = createWorldPbrMaterial('slate_roof', 0x354f45, { tileMeters: 1.5, metalness: 0.04, normalStrength: 1.0 });

  {
    const wx = -355.0;
    const wz = -88.0;
    const wr = 8.8;
    const wy = sampleTerrainHeight(wx, wz);
    const wg = new THREE.Group();
    wg.position.set(wx, wy, wz);
    const ringWall = new THREE.Mesh(new THREE.CylinderGeometry(wr, wr, 2.4, 16, 1, true), woodBenchMat);
    ringWall.position.y = 1.2;
    ringWall.castShadow = true;
    wg.add(ringWall);
    const coneRoof = new THREE.Mesh(new THREE.ConeGeometry(wr + 0.8, 3.2, 16), walkerRoofMat);
    coneRoof.position.y = 4.2;
    coneRoof.castShadow = true;
    wg.add(coneRoof);
    rootGroup.add(wg);
    regCyl(wx, wy + 1.5, wz, wr + 0.1, 3.0);
  }

  // --- 4E. Home-Straight Authentic 2025/2026 White Timber Paddock Fence & Grandstand Terrace Park Benches ---
  // Clean weathered white wooden heritage rail panels in front of the 1907 Grandstand (matches 2025/2026 C0068 site)
  const heritageRailWhiteMat = createWorldPbrMaterial('wood_painted', 0xe2dfd5, { tileMeters: 1.25, normalStrength: 0.85 });
  for (let i = 0; i < 6; i++) {
    const tx = 8 + i * 10.2;
    const tz = OVAL_SPEC.cz + OVAL_SPEC.rInner + 0.65;
    const [wx, wz] = trackToWorld(tx, tz);
    const wy = sampleTerrainHeight(wx, wz);
    addBox(rootGroup, [9.6, 0.11, 0.07], [wx, wy + 0.92, wz], heritageRailWhiteMat, [0, TRACK_ROTATION, 0]);
    addBox(rootGroup, [9.6, 0.09, 0.06], [wx, wy + 0.50, wz], heritageRailWhiteMat, [0, TRACK_ROTATION, 0]);
    regBox(wx, wy + 0.50, wz, 9.65, 1.0, 0.18, TRACK_ROTATION, 0, 0, { vaultable: true });
  }

  // Real Draco GLB street furniture: Victorian park benches (`park_bench.glb`, 1.85m wide, seat faces +Z)
  // and urban trash bins (`trash_bin.glb`, 0.95m tall) placed cleanly across Grandstand lawn,
  // Sattelplatz promenade, ATLANTIC Hotel forecourt, and Bus 25 waiting zone.
  const furnitureGroup = new THREE.Group();
  furnitureGroup.name = 'Street furniture (park benches & urban trash bins)';
  rootGroup.add(furnitureGroup);

  const benchSlots = [];
  const binSlots = [];

  const registerFurnitureSlot = (slotList, parent, pos, yaw, label) => {
    const anchor = new THREE.Group();
    anchor.name = label;
    anchor.position.set(pos[0], pos[1], pos[2]);
    anchor.rotation.y = yaw;
    parent.add(anchor);
    slotList.push(anchor);
    // Register solid world-space physics collider for every bench & trash bin
    let wx = pos[0], wy = pos[1], wz = pos[2], wYaw = yaw;
    if (parent === busStopGroup) {
      [wx, wy, wz] = groupLocalToWorld(bsX, bsY, bsZ, 0.142, pos[0], pos[1], pos[2]);
      wYaw = yaw + 0.142;
    }
    if (slotList === benchSlots) {
      regBox(wx, wy + 0.48, wz, 1.85, 0.96, 0.72, wYaw);
    } else {
      regCyl(wx, wy + 0.50, wz, 0.30, 1.0);
    }
    return anchor;
  };

  const cosBs = Math.cos(0.142);
  const sinBs = Math.sin(0.142);
  const busLocalToWorld = (lx, lz) => [
    bsX + lx * cosBs + lz * sinBs,
    bsZ - lx * sinBs + lz * cosBs,
  ];

  // 10 benches along the Grandstand lawn apron (facing -Z in towerLocal -> straight onto the racecourse)
  for (let i = 0; i < 10; i++) {
    const [wx, wz] = towerToWorld(8 + i * 5.8, -5.2);
    registerFurnitureSlot(
      benchSlots,
      furnitureGroup,
      [wx, sampleTerrainHeight(wx, wz), wz],
      TOWER_ROTATION + Math.PI,
      `Park Bench (Grandstand apron #${i + 1})`
    );
  }

  // 4 benches along the Sattelplatz promenade under the glass conservatory (centered between canopy columns,
  // seated facing +Z in towerLocal toward the Führring parade ring & plaza)
  for (const [idx, lx] of [29.4, 39.0, 48.7, 58.4].entries()) {
    const [wx, wz] = towerToWorld(lx, 29.0);
    registerFurnitureSlot(
      benchSlots,
      furnitureGroup,
      [wx, sampleTerrainHeight(wx, wz) + 0.12, wz],
      TOWER_ROTATION,
      `Park Bench (Sattelplatz promenade #${idx + 1})`
    );
  }

  // 2 benches at the BSAG Bus 25 "Rennplatz" waiting zone (facing +Z toward Ludwig-Roselius-Allee)
  registerFurnitureSlot(
    benchSlots,
    busStopGroup,
    [0.35, 0, -0.34],
    0,
    'Park Bench (Bus 25 shelter)'
  );
  {
    const [wx, wz] = busLocalToWorld(6.1, -0.15);
    registerFurnitureSlot(
      benchSlots,
      furnitureGroup,
      [wx, sampleTerrainHeight(wx, wz) + 0.125, wz],
      0.142,
      'Park Bench (Bus 25 waiting promenade)'
    );
  }

  // 9 urban trash bins beside key benches, ATLANTIC Hotel forecourt edge, Sattelplatz, and Bus 25 shelter
  const towerBinSpecs = [
    { lx: 6.4, lz: -5.2, yOff: 0.0, yaw: TOWER_ROTATION + Math.PI, label: 'Trash Bin (Grandstand west)' },
    { lx: 34.1, lz: -5.2, yOff: 0.0, yaw: TOWER_ROTATION + Math.PI, label: 'Trash Bin (Grandstand center)' },
    { lx: 61.8, lz: -5.2, yOff: 0.0, yaw: TOWER_ROTATION + Math.PI, label: 'Trash Bin (Grandstand east)' },
    { lx: 27.6, lz: 29.0, yOff: 0.12, yaw: TOWER_ROTATION, label: 'Trash Bin (Sattelplatz west)' },
    { lx: 60.2, lz: 29.0, yOff: 0.12, yaw: TOWER_ROTATION, label: 'Trash Bin (Sattelplatz east)' },
    { lx: -17.5, lz: 22.2, yOff: 0.12, yaw: TOWER_ROTATION, label: 'Trash Bin (ATLANTIC Hotel forecourt east)' },
    { lx: -37.5, lz: 22.5, yOff: 0.12, yaw: TOWER_ROTATION, label: 'Trash Bin (ATLANTIC Hotel forecourt west)' },
  ];
  for (const spec of towerBinSpecs) {
    const [wx, wz] = towerToWorld(spec.lx, spec.lz);
    registerFurnitureSlot(
      binSlots,
      furnitureGroup,
      [wx, sampleTerrainHeight(wx, wz) + spec.yOff, wz],
      spec.yaw,
      spec.label
    );
  }
  registerFurnitureSlot(
    binSlots,
    busStopGroup,
    [2.28, 0, -0.34],
    0,
    'Trash Bin (Bus 25 shelter)'
  );
  {
    const [wx, wz] = busLocalToWorld(7.7, -0.15);
    registerFurnitureSlot(
      binSlots,
      furnitureGroup,
      [wx, sampleTerrainHeight(wx, wz) + 0.125, wz],
      0.142,
      'Trash Bin (Bus 25 waiting zone)'
    );
  }
  for (const [idx, st] of extraBsagStops.entries()) {
    const lx = st.withShelter ? 2.28 : -0.85;
    const lz = st.withShelter ? -0.34 : -0.15;
    const [wx, , wz] = groupLocalToWorld(st.wx, 0, st.wz, st.yaw, lx, 0, lz);
    registerFurnitureSlot(
      binSlots,
      furnitureGroup,
      [wx, sampleTerrainHeight(wx, wz) + 0.125, wz],
      st.yaw,
      `Trash Bin (BSAG ${st.name} #${idx + 1})`
    );
  }

  let furnitureHydratePromise = null;
  function hydrateAssets() {
    if (furnitureHydratePromise) return furnitureHydratePromise;
    rootGroup.updateMatrixWorld(true);
    const collectSlotTransforms = (slots) =>
      slots.map((slot) => {
        slot.updateMatrixWorld(true);
        return { matrix: slot.matrixWorld.clone() };
      });
    furnitureHydratePromise = Promise.all([
      loadCachedGltf(FURNITURE_MODEL_URLS.park_bench)
        .then((gltf) => {
          const instBenches = createInstancedGltfGroup(gltf, collectSlotTransforms(benchSlots), {
            name: 'Instanced Park Benches',
            castShadow: true,
            receiveShadow: true,
          });
          furnitureGroup.add(instBenches);
        })
        .catch(() => {}),
      loadCachedGltf(FURNITURE_MODEL_URLS.trash_bin)
        .then((gltf) => {
          const instBins = createInstancedGltfGroup(gltf, collectSlotTransforms(binSlots), {
            name: 'Instanced Street Trash Bins',
            castShadow: false,
            receiveShadow: true,
          });
          furnitureGroup.add(instBins);
        })
        .catch(() => {}),
    ]);
    return furnitureHydratePromise;
  }

  if (!deferAssets) {
    hydrateAssets();
  }

  // --- 4F. Parked & Moving 2026 Modern Bremen Vehicles handled by src/world/bremen2026.js ---

  // --- 4G. Wooden Footbridges across Mittelkampsfleet Streams (Park am Mittelkampsfleet!) ---
  const bridgeCoords = [
    [138, 12, 0.25],
    [48, -32, -0.4],
    [290, 56, 0.18],
  ];
  for (const [bx, bz, byaw] of bridgeCoords) {
    const by = sampleTerrainHeight(bx, bz);
    const bg = new THREE.Group();
    bg.position.set(bx, by + 0.28, bz);
    bg.rotation.y = byaw;
    addBox(bg, [5.6, 0.14, 2.1], [0, 0, 0], woodBenchMat);
    for (const rz of [-0.98, 0.98]) {
      addBox(bg, [5.6, 0.09, 0.09], [0, 0.96, rz], woodBenchMat);
      for (const px of [-2.5, 0, 2.5]) {
        addBox(bg, [0.11, 1.05, 0.11], [px, 0.48, rz], woodBenchMat);
      }
    }
    rootGroup.add(bg);
    // Walkable bridge deck + gentle approach ramps + solid side guardrails
    regBox(bx, by + 0.28, bz, 5.6, 0.14, 2.1, byaw);
    for (const endSign of [-1, 1]) {
      const [rx, ry, rz] = groupLocalToWorld(bx, by + 0.12, bz, byaw, endSign * 3.15, 0, 0);
      regBox(rx, ry, rz, 0.95, 0.14, 2.1, byaw, 0, -endSign * 0.28);
    }
    for (const rz of [-0.98, 0.98]) {
      const [gx, gy, gz] = groupLocalToWorld(bx, by + 0.28, bz, byaw, 0, 0.56, rz);
      regBox(gx, gy, gz, 5.65, 1.12, 0.14, byaw);
    }
  }

  // =========================================================================
  // 5. Fast 512x512 CPU Road/Path/Plaza Exclusion Mask so ZERO grass pokes through
  //    asphalt lanes, red-brick cycleways, stone sidewalks, crosswalks, or plazas!
  // =========================================================================
  const MASK_RES = 512;
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskCanvas.height = MASK_RES;
  const mctx = maskCanvas.getContext('2d');
  mctx.fillStyle = '#000';
  mctx.fillRect(0, 0, MASK_RES, MASK_RES);
  mctx.strokeStyle = '#fff';
  mctx.fillStyle = '#fff';
  mctx.lineCap = 'round';
  mctx.lineJoin = 'round';
  const toMx = (wx) => ((wx / GROUND_WIDTH) + 0.5) * MASK_RES;
  const toMz = (wz) => ((wz / GROUND_DEPTH) + 0.5) * MASK_RES;
  const pxPerM = MASK_RES / GROUND_WIDTH;

  const paintRibbonMask = (list, extraMargin = 0.55) => {
    for (const item of list) {
      if (!item.points || item.points.length < 2) continue;
      mctx.lineWidth = Math.max(1.8, (item.halfWidth * 2 + extraMargin * 2) * pxPerM);
      mctx.beginPath();
      item.points.forEach(([wx, wz], idx) => {
        const x = toMx(wx);
        const y = toMz(wz);
        if (idx === 0) mctx.moveTo(x, y);
        else mctx.lineTo(x, y);
      });
      mctx.stroke();
    }
  };
  paintRibbonMask(majorRoads, 2.4);
  paintRibbonMask(minorRoads, 1.45);
  paintRibbonMask(redCycleways, 0.9);
  paintRibbonMask(stoneFootpaths, 0.7);
  paintRibbonMask(gravelPaths, 0.6);
  paintRibbonMask([{ points: fhrPtsOuter, halfWidth: 2.6 }], 0.4);

  // Paint the 3 stone plazas, circular entrance plaza, and all 3D parking lots so ZERO grass pokes through pavement!
  for (const p of plazaCoords) {
    const [wx, wz] = towerToWorld(p.lx, p.lz);
    mctx.save();
    mctx.translate(toMx(wx), toMz(wz));
    mctx.rotate(-TOWER_ROTATION);
    mctx.fillRect(-p.w * 0.5 * pxPerM, -p.d * 0.5 * pxPerM, p.w * pxPerM, p.d * pxPerM);
    mctx.restore();
  }
  mctx.beginPath();
  mctx.arc(toMx(entrancePlaza.wx), toMz(entrancePlaza.wz), (entrancePlaza.radius + 0.8) * pxPerM, 0, Math.PI * 2);
  mctx.fill();
  for (const lot of parkingLotSpecs) {
    mctx.save();
    mctx.translate(toMx(lot.wx), toMz(lot.wz));
    mctx.rotate(-lot.yaw);
    const padW = (lot.w + 1.2) * pxPerM;
    const padD = (lot.d + 1.2) * pxPerM;
    mctx.fillRect(-padW * 0.5, -padD * 0.5, padW, padD);
    mctx.restore();
  }
  for (const pad of bsagPadRects) {
    mctx.save();
    mctx.translate(toMx(pad.wx), toMz(pad.wz));
    mctx.rotate(-pad.yaw);
    const pw = pad.w * pxPerM;
    const pd = pad.d * pxPerM;
    mctx.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
    mctx.restore();
  }
  const maskBytes = mctx.getImageData(0, 0, MASK_RES, MASK_RES).data;

  function isOnHardInfrastructure(wx, wz) {
    const ix = Math.round(toMx(wx));
    const iz = Math.round(toMz(wz));
    if (ix < 0 || ix >= MASK_RES || iz < 0 || iz >= MASK_RES) return false;
    return maskBytes[(iz * MASK_RES + ix) * 4] > 64;
  }

  // Pre-allocated seasonal tint targets (zero heap allocations in updateFromWeather)
  const _colHedgeSpring = new THREE.Color(0x2d4a23);
  const _colHedgeAutumn = new THREE.Color(0x523f1e);
  const _colHedgeSnow = new THREE.Color(0xb8c5d0);
  const _colTerracottaSnow = new THREE.Color(0xd0dae2);
  const _colWalkerSnow = new THREE.Color(0xcbd6e0);

  function updateFromWeather(state) {
    uWetness.value = state.wetness;
    uRainStrength.value = state.rainStrength ?? 0;
    uDaylight.value = state.daylight;
    uSnowCover.value = state.snowCover ?? 0;
    uIceStrength.value = state.iceStrength ?? 0;
    const lampNeed = Math.max(1 - state.daylight, (state.stormStrength ?? 0) * 0.72);
    uLampGlow.value = THREE.MathUtils.smoothstep(lampNeed, 0.35, 0.85);

    const snow = state.snowCover ?? 0;
    const autumn = state.foliageAutumn ?? 0;
    const spring = state.foliageSpring ?? 0;
    hedgeDarkMat.color
      .setHex(0x20351d)
      .lerp(_colHedgeSpring, spring * 0.65)
      .lerp(_colHedgeAutumn, autumn * 0.72)
      .lerp(_colHedgeSnow, snow * 0.62);
    terracottaRoofMat.color
      .setHex(0x8d442d)
      .lerp(_colTerracottaSnow, snow * 0.72);
    walkerRoofMat.color
      .setHex(0x2c4239)
      .lerp(_colWalkerSnow, snow * 0.78);
  }

  // =========================================================================
  // 5b. Exact O(1) Spatial-Grid Pavement Height Index (zero-GC exact triangle Y lookup
  //     for roads, cycleways, sidewalks, plazas, BSAG pads & parking lots!)
  // =========================================================================
  const SURF_CELL = 4.0;
  const SURF_MIN_X = -GROUND_WIDTH * 0.5 - 4.0;
  const SURF_MIN_Z = -GROUND_DEPTH * 0.5 - 4.0;
  const SURF_COLS = Math.ceil((GROUND_WIDTH + 8.0) / SURF_CELL);
  const SURF_ROWS = Math.ceil((GROUND_DEPTH + 8.0) / SURF_CELL);

  rootGroup.updateMatrixWorld(true);
  const surfTriCoords = [];
  const surfCellLists = new Array(SURF_COLS * SURF_ROWS);
  const _svA = new THREE.Vector3();
  const _svB = new THREE.Vector3();
  const _svC = new THREE.Vector3();

  for (const mesh of pavementSurfaceMeshes) {
    const geom = mesh.geometry;
    const pos = geom.attributes.position;
    const idx = geom.index;
    const matW = mesh.matrixWorld;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      _svA.fromBufferAttribute(pos, i0).applyMatrix4(matW);
      _svB.fromBufferAttribute(pos, i1).applyMatrix4(matW);
      _svC.fromBufferAttribute(pos, i2).applyMatrix4(matW);

      const abx = _svB.x - _svA.x;
      const abz = _svB.z - _svA.z;
      const acx = _svC.x - _svA.x;
      const acz = _svC.z - _svA.z;
      const det = abx * acz - abz * acx;
      if (Math.abs(det) < 1e-6) continue;

      const triId = surfTriCoords.length / 9;
      surfTriCoords.push(
        _svA.x, _svA.y, _svA.z,
        _svB.x, _svB.y, _svB.z,
        _svC.x, _svC.y, _svC.z
      );

      const minX = Math.min(_svA.x, _svB.x, _svC.x);
      const maxX = Math.max(_svA.x, _svB.x, _svC.x);
      const minZ = Math.min(_svA.z, _svB.z, _svC.z);
      const maxZ = Math.max(_svA.z, _svB.z, _svC.z);
      const c0 = Math.max(0, Math.min(SURF_COLS - 1, Math.floor((minX - SURF_MIN_X) / SURF_CELL)));
      const c1 = Math.max(0, Math.min(SURF_COLS - 1, Math.floor((maxX - SURF_MIN_X) / SURF_CELL)));
      const r0 = Math.max(0, Math.min(SURF_ROWS - 1, Math.floor((minZ - SURF_MIN_Z) / SURF_CELL)));
      const r1 = Math.max(0, Math.min(SURF_ROWS - 1, Math.floor((maxZ - SURF_MIN_Z) / SURF_CELL)));
      for (let r = r0; r <= r1; r++) {
        const rowBase = r * SURF_COLS;
        for (let c = c0; c <= c1; c++) {
          const cellIdx = rowBase + c;
          let bucket = surfCellLists[cellIdx];
          if (!bucket) {
            bucket = [];
            surfCellLists[cellIdx] = bucket;
          }
          bucket.push(triId);
        }
      }
    }
  }
  const surfTris = new Float32Array(surfTriCoords);

  function sampleSurfaceHeight(wx, wz, baseTerrainY = null) {
    const baseY = baseTerrainY !== null ? baseTerrainY : sampleTerrainHeight(wx, wz);
    const col = Math.floor((wx - SURF_MIN_X) / SURF_CELL);
    const row = Math.floor((wz - SURF_MIN_Z) / SURF_CELL);
    if (col < 0 || col >= SURF_COLS || row < 0 || row >= SURF_ROWS) return baseY;
    const bucket = surfCellLists[row * SURF_COLS + col];
    if (!bucket) return baseY;

    let bestY = baseY;
    const eps = 1e-4;
    for (let i = 0; i < bucket.length; i++) {
      const o = bucket[i] * 9;
      const ax = surfTris[o];
      const ay = surfTris[o + 1];
      const az = surfTris[o + 2];
      const bx = surfTris[o + 3];
      const by = surfTris[o + 4];
      const bz = surfTris[o + 5];
      const cx = surfTris[o + 6];
      const cy = surfTris[o + 7];
      const cz = surfTris[o + 8];

      const v0x = cx - ax;
      const v0z = cz - az;
      const v1x = bx - ax;
      const v1z = bz - az;
      const v2x = wx - ax;
      const v2z = wz - az;

      const denom = v0x * v1z - v1x * v0z;
      if (Math.abs(denom) < 1e-7) continue;
      const invDenom = 1.0 / denom;
      const u = (v2x * v1z - v1x * v2z) * invDenom;
      if (u < -eps || u > 1.0 + eps) continue;
      const v = (v0x * v2z - v2x * v0z) * invDenom;
      if (v < -eps || u + v > 1.0 + eps) continue;

      const hitY = ay + u * (cy - ay) + v * (by - ay);
      if (hitY > bestY) bestY = hitY;
    }
    return bestY;
  }

  // Place crosswalk zebra stripes 1 cm flush on the exact road surface triangle (zero floating!)
  for (const [wx, wz, yaw, lengthM, stripes] of crosswalkDefs) {
    const grp = new THREE.Group();
    const baseRoadY = sampleSurfaceHeight(wx, wz);
    grp.position.set(wx, baseRoadY + 0.008, wz);
    grp.rotation.y = yaw;
    const spacing = lengthM / stripes;
    const cY = Math.cos(yaw);
    const sY = Math.sin(yaw);
    for (let i = 0; i < stripes; i++) {
      const z = -lengthM * 0.5 + (i + 0.5) * spacing;
      const barWx = wx + z * sY;
      const barWz = wz + z * cY;
      const barY = sampleSurfaceHeight(barWx, barWz) - baseRoadY;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.016, spacing * 0.46), whitePaintMat);
      bar.position.set(0, barY, z);
      bar.receiveShadow = true;
      grp.add(bar);
    }
    rootGroup.add(grp);
  }

  // Merge static procedural road/sign/stable/bridge/lamp geometry into minimal draw calls
  batchStaticMeshes(rootGroup, {
    exclude: [furnitureGroup, signalLensGroup],
    label: 'RoadsAndPlaces',
  });

  return {
    rootGroup,
    roadCount: majorRoads.length + minorRoads.length,
    pathCount: redCycleways.length + stoneFootpaths.length + gravelPaths.length,
    benchCount: benchSlots.length,
    binCount: binSlots.length,
    getColliders: () => colliders,
    getLraCycleways: () => lraCycleways,
    hydrateAssets,
    hydrateFurniture: hydrateAssets,
    isOnHardInfrastructure,
    sampleSurfaceHeight,
    updateTrafficSignals,
    updateFromWeather,
    setRayTracingLevel: (level = 0.0) => {
      uRtLevel.value = THREE.MathUtils.clamp(level, 0, 1);
    },
  };
}
