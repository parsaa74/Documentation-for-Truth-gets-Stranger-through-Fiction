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
  dot,
  floor,
  fract,
  abs,
  length,
  vec2,
  vec3,
  float,
  positionWorld,
  time,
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
import { createWorldPbrMaterial } from '../engine/pbrTextures.js';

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
      indices.push(a, c, b, b, c, d);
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
        if (side > 0) {
          indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
          indices.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
        } else {
          indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
          indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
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

  // Procedural wet-road & plaza puddle coverage (freezes away under snow)
  const evalRoadPuddle = Fn(([worldXZ, rutBias]) => {
    const wetGate = smoothstep(float(0.28), float(0.88), uWetness).mul(float(1.0).sub(smoothstep(0.08, 0.34, uSnowCover)));
    const macro = vnoise(worldXZ.mul(0.11));
    const detail = vnoise(worldXZ.mul(0.37).add(vec2(17.3, 9.1)));
    const basin = macro.mul(0.68).add(detail.mul(0.32)).add(rutBias.mul(0.26));
    return smoothstep(float(0.56), float(0.78), basin.mul(wetGate.mul(0.58).add(0.48))).mul(wetGate);
  });

  // Procedural snow drift dusting on roads/paths (wheel tracks stay darker/cleared on active lanes!)
  const evalRoadSnow = Fn(([worldXZ, clearFactor]) => {
    const drift = vnoise(worldXZ.mul(0.14)).mul(0.65).add(vnoise(worldXZ.mul(0.55)).mul(0.35));
    const raw = smoothstep(float(0.20).add(clearFactor.mul(0.42)), float(0.85), uSnowCover.add(drift.sub(0.45).mul(0.4)));
    return clamp(raw.mul(smoothstep(0.02, 0.16, uSnowCover)), 0.0, 1.0);
  });

  // Animated raindrop ripple micro-perturbation inside standing water puddles
  const evalRainRipple = Fn(([worldXZ]) => {
    const cellA = length(fract(worldXZ.mul(1.75)).sub(0.5));
    const cellB = length(fract(worldXZ.mul(2.35).add(vec2(0.37, 0.61))).sub(0.5));
    const ringA = sin(cellA.mul(28.0).sub(time.mul(9.2))).mul(0.5).add(0.5);
    const ringB = sin(cellB.mul(24.0).sub(time.mul(7.6))).mul(0.5).add(0.5);
    return mix(ringA, ringB, float(0.45));
  });

  const texLoader = new THREE.TextureLoader();
  const asphaltNormalTex = texLoader.load('./assets/textures/pbr/asphalt-normal.png');
  asphaltNormalTex.wrapS = asphaltNormalTex.wrapT = THREE.RepeatWrapping;
  const sandNormalTex = texLoader.load('./assets/textures/pbr/sand-normal.png');
  sandNormalTex.wrapS = sandNormalTex.wrapT = THREE.RepeatWrapping;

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
      majorRoads.push({ points: pts, halfWidth: isAllee ? 3.85 : 3.45, yOffset: 0.14, flag: 1.0 });
    } else if (kind === 'tertiary') {
      majorRoads.push({ points: pts, halfWidth: 3.1, yOffset: 0.135, flag: 1.0 });
    } else if (kind === 'residential') {
      minorRoads.push({ points: pts, halfWidth: 2.65, yOffset: 0.12, flag: 0.0 });
    } else {
      minorRoads.push({ points: pts, halfWidth: 2.05, yOffset: 0.115, flag: 0.0 });
    }
  }

  for (const p of natureData?.paths || []) {
    const pts = p.points;
    if (!pts || pts.length < 2) continue;
    const kind = p.kind || 'footway';
    const surf = p.surface || '';
    if (kind === 'cycleway') {
      redCycleways.push({ points: pts, halfWidth: 1.15, yOffset: 0.13, flag: 0.0 });
    } else if (surf === 'compacted' || surf === 'gravel' || surf === 'dirt' || kind === 'track') {
      gravelPaths.push({ points: pts, halfWidth: 1.35, yOffset: 0.10, flag: 0.0 });
    } else if (surf === 'asphalt') {
      minorRoads.push({ points: pts, halfWidth: 1.25, yOffset: 0.115, flag: 0.0 });
    } else {
      stoneFootpaths.push({ points: pts, halfWidth: 1.05, yOffset: 0.125, flag: 0.0 });
    }
  }

  // Also add dedicated flanking Bremen red-brick cycle lanes along Ludwig-Roselius-Allee (visible in aerial-02.jpg!)
  for (const rd of natureData?.roads || []) {
    if (!(rd.name || '').includes('Ludwig-Roselius') || (rd.points?.length || 0) < 4) continue;
    const offsetPts = [];
    const pts = rd.points;
    // Offset north of the north carriageway and south of the south carriageway
    const avgZ = pts.reduce((s, q) => s + q[1], 0) / pts.length;
    const sideDir = avgZ < 216 ? -1 : 1; // north side (-Z) or south side (+Z)
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      // Normal pointing toward +Z or -Z consistently
      let nx = -dz / len;
      let nz = dx / len;
      if (nz * sideDir < 0) {
        nx = -nx;
        nz = -nz;
      }
      offsetPts.push([pts[i][0] + nx * 5.25, pts[i][1] + nz * 5.25]);
    }
    redCycleways.push({ points: offsetPts, halfWidth: 0.95, yOffset: 0.13, flag: 0.0 });
  }

  // --- Photorealistic German Asphalt TSL Material (major roads with crisp dashed lane + solid edge lines) ---
  function createAsphaltMaterial(withLaneMarkings = true) {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.92,
      metalness: 0.01,
      envMapIntensity: 0.22,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const evalWheelWear = Fn(() => {
      const u = uv().x;
      const trackA = smoothstep(0.16, 0.0, abs(u.sub(0.26)));
      const trackB = smoothstep(0.16, 0.0, abs(u.sub(0.74)));
      return clamp(trackA.add(trackB), 0.0, 1.0);
    });
    mat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const grain = sin(positionWorld.x.mul(3.4).add(positionWorld.z.mul(2.9))).mul(0.015).add(
        sin(positionWorld.x.mul(13.5).sub(positionWorld.z.mul(11.2))).mul(0.012)
      );
      // Darker tire-wear tracks in the two wheel lanes (u ~ 0.26 and 0.74)
      const wear = evalWheelWear();
      let col = mix(vec3(0.115, 0.120, 0.126), vec3(0.082, 0.086, 0.091), wear.mul(0.55)).add(grain);

      if (withLaneMarkings) {
        // Crisp German solid white outer edge lines (Schmalstrich)
        const leftEdge = smoothstep(0.045, 0.032, abs(u.sub(0.055)));
        const rightEdge = smoothstep(0.045, 0.032, abs(u.sub(0.945)));
        // Dashed German center lane line (Leitlinie: 3m paint, 6m gap = 9m cycle)
        const dashOn = step(0.64, fract(v.div(9.0)));
        const centerLine = smoothstep(0.024, 0.012, abs(u.sub(0.5))).mul(dashOn);
        const paintMask = clamp(leftEdge.add(rightEdge).add(centerLine), 0.0, 1.0);
        // Slightly weathered thermoplastic road paint
        col = mix(col, vec3(0.68, 0.69, 0.66), paintMask.mul(0.86));
      }
      // Damp asphalt darkening + deepened rainwater puddle albedo + snow on road shoulders
      col = col.mul(mix(float(1.0), float(0.52), uWetness.mul(0.82)));
      const roadPuddle = evalRoadPuddle(positionWorld.xz, wear);
      col = mix(col, col.mul(0.62), roadPuddle.mul(0.75));
      const roadSnow = evalRoadSnow(positionWorld.xz, wear.mul(withLaneMarkings ? 1.15 : 0.65));
      return mix(col, vec3(0.74, 0.79, 0.86), roadSnow.mul(0.88));
    })();
    mat.normalNode = Fn(() => {
      const roadPuddle = evalRoadPuddle(positionWorld.xz, evalWheelWear());
      const nScale = float(0.85).mul(float(1.0).sub(roadPuddle.mul(0.88)));
      return normalMap(texture(asphaltNormalTex, positionWorld.xz.mul(0.55)).rgb, vec2(nScale, nScale));
    })();
    mat.roughnessNode = Fn(() => {
      const wear = evalWheelWear();
      const roadPuddle = evalRoadPuddle(positionWorld.xz, wear);
      const roadSnow = evalRoadSnow(positionWorld.xz, wear.mul(withLaneMarkings ? 1.15 : 0.65));
      const wetGlaze = smoothstep(0.28, 0.90, uWetness);
      const baseRough = mix(float(0.92), float(0.28), wetGlaze.mul(0.82));
      const rainRipple = evalRainRipple(positionWorld.xz);
      const puddleRough = float(0.045).add(rainRipple.mul(uRainStrength).mul(0.055));
      return clamp(mix(mix(baseRough, puddleRough, roadPuddle), float(0.74), roadSnow), float(0.04), float(0.97));
    })();
    mat.metalnessNode = Fn(() => evalRoadPuddle(positionWorld.xz, evalWheelWear()).mul(0.14))();
    return mat;
  }

  const majorRoadMat = createAsphaltMaterial(true);
  const minorRoadMat = createAsphaltMaterial(false);

  if (majorRoads.length > 0) {
    const g = buildMergedRibbonGeometry(majorRoads, sampleTerrainHeight, 0.14, 4.5);
    const m = new THREE.Mesh(g, majorRoadMat);
    m.receiveShadow = true;
    rootGroup.add(m);

    // Raised granite curbstones along Ludwig-Roselius-Allee & Vahrer Straße!
    const curbMat = createWorldPbrMaterial('concrete_paver', 0x999d99, { tileMeters: 1.2, roughness: 0.93, normalStrength: 1.25 });
    const curbGeo = buildMergedCurbGeometry(majorRoads, sampleTerrainHeight, 0.26, 0.25);
    const curbMesh = new THREE.Mesh(curbGeo, curbMat);
    curbMesh.castShadow = true;
    curbMesh.receiveShadow = true;
    rootGroup.add(curbMesh);
  }

  if (minorRoads.length > 0) {
    const g = buildMergedRibbonGeometry(minorRoads, sampleTerrainHeight, 0.115, 5.0);
    const m = new THREE.Mesh(g, minorRoadMat);
    m.receiveShadow = true;
    rootGroup.add(m);
  }

  // --- Bremen Red-Brick Cycle Lanes (Klinker Radweg!) ---
  const redCycleMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.92,
    metalness: 0.01,
    envMapIntensity: 0.20,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const evalCycleRut = Fn(() => smoothstep(0.24, 0.0, abs(uv().x.sub(0.5))).mul(0.35));
  redCycleMat.colorNode = Fn(() => {
    const brickU = fract(uv().x.mul(7.0));
    const brickV = fract(uv().y.mul(4.5));
    const mortar = step(0.07, brickU).mul(step(0.07, brickV));
    const tone = sin(positionWorld.x.mul(2.1).add(positionWorld.z.mul(1.7))).mul(0.018);
    // Authentic muted Bremen terracotta-red brick pavers
    const brickCol = vec3(0.27, 0.125, 0.095).add(tone);
    const jointCol = vec3(0.11, 0.095, 0.088);
    const col = mix(jointCol, brickCol, mortar.mul(0.78).add(0.22)).mul(mix(float(1.0), float(0.60), uWetness.mul(0.75)));
    const roadPuddle = evalRoadPuddle(positionWorld.xz, evalCycleRut());
    const wetCol = mix(col, col.mul(0.62), roadPuddle.mul(0.75));
    const cycleSnow = evalRoadSnow(positionWorld.xz, evalCycleRut().mul(0.65));
    return mix(wetCol, vec3(0.75, 0.80, 0.86), cycleSnow.mul(0.84));
  })();
  redCycleMat.normalNode = Fn(() => {
    const roadPuddle = evalRoadPuddle(positionWorld.xz, evalCycleRut());
    const nScale = float(0.55).mul(float(1.0).sub(roadPuddle.mul(0.88)));
    return normalMap(texture(asphaltNormalTex, positionWorld.xz.mul(0.95)).rgb, vec2(nScale, nScale));
  })();
  redCycleMat.roughnessNode = Fn(() => {
    const roadPuddle = evalRoadPuddle(positionWorld.xz, evalCycleRut());
    const wetGlaze = smoothstep(0.28, 0.90, uWetness);
    const baseRough = mix(float(0.92), float(0.44), wetGlaze.mul(0.75));
    const rainRipple = evalRainRipple(positionWorld.xz);
    const puddleRough = float(0.045).add(rainRipple.mul(uRainStrength).mul(0.055));
    return clamp(mix(baseRough, puddleRough, roadPuddle), float(0.04), float(0.97));
  })();
  redCycleMat.metalnessNode = Fn(() => evalRoadPuddle(positionWorld.xz, evalCycleRut()).mul(0.14))();

  if (redCycleways.length > 0) {
    const g = buildMergedRibbonGeometry(redCycleways, sampleTerrainHeight, 0.13, 5.0);
    const m = new THREE.Mesh(g, redCycleMat);
    m.receiveShadow = true;
    rootGroup.add(m);
  }

  // --- Grey Concrete Sidewalk Pavers & Sattelplatz Stone Promenade ---
  const paverMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.93,
    metalness: 0.01,
    envMapIntensity: 0.20,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  paverMat.colorNode = Fn(() => {
    const tileU = fract(positionWorld.x.mul(2.4));
    const tileV = fract(positionWorld.z.mul(2.4));
    const seam = step(0.055, tileU).mul(step(0.055, tileV));
    const warm = sin(positionWorld.x.mul(0.6).sub(positionWorld.z.mul(0.5))).mul(0.015);
    const slab = vec3(0.285, 0.278, 0.258).add(warm);
    const joint = vec3(0.145, 0.142, 0.135);
    const col = mix(joint, slab, seam.mul(0.72).add(0.28)).mul(mix(float(1.0), float(0.58), uWetness.mul(0.75)));
    const roadPuddle = evalRoadPuddle(positionWorld.xz, float(0.0));
    const wetCol = mix(col, col.mul(0.62), roadPuddle.mul(0.75));
    const paverSnow = evalRoadSnow(positionWorld.xz, float(0.25));
    return mix(wetCol, vec3(0.74, 0.79, 0.86), paverSnow.mul(0.84));
  })();
  paverMat.normalNode = Fn(() => {
    const roadPuddle = evalRoadPuddle(positionWorld.xz, float(0.0));
    const nScale = float(0.50).mul(float(1.0).sub(roadPuddle.mul(0.88)));
    return normalMap(texture(asphaltNormalTex, positionWorld.xz.mul(0.8)).rgb, vec2(nScale, nScale));
  })();
  paverMat.roughnessNode = Fn(() => {
    const roadPuddle = evalRoadPuddle(positionWorld.xz, float(0.0));
    const wetGlaze = smoothstep(0.28, 0.90, uWetness);
    const baseRough = mix(float(0.93), float(0.42), wetGlaze.mul(0.75));
    const rainRipple = evalRainRipple(positionWorld.xz);
    const puddleRough = float(0.045).add(rainRipple.mul(uRainStrength).mul(0.055));
    return clamp(mix(baseRough, puddleRough, roadPuddle), float(0.04), float(0.97));
  })();
  paverMat.metalnessNode = Fn(() => evalRoadPuddle(positionWorld.xz, float(0.0)).mul(0.14))();

  if (stoneFootpaths.length > 0) {
    const g = buildMergedRibbonGeometry(stoneFootpaths, sampleTerrainHeight, 0.125, 5.0);
    const m = new THREE.Mesh(g, paverMat);
    m.receiveShadow = true;
    rootGroup.add(m);
  }

  // --- Compacted Warm Limestone-Gravel Park Paths (Spazierwege) ---
  const gravelMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.16,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  gravelMat.colorNode = Fn(() => {
    const n = sin(positionWorld.x.mul(4.5).add(positionWorld.z.mul(5.2))).mul(0.022);
    const edgeFade = smoothstep(0.0, 0.14, uv().x).mul(smoothstep(1.0, 0.86, uv().x));
    const base = vec3(0.30, 0.275, 0.225).add(n);
    const rim = vec3(0.18, 0.19, 0.14);
    const gravelCol = mix(rim, base, edgeFade).mul(mix(float(1.0), float(0.62), uWetness.mul(0.78)));
    const gravelSnow = evalRoadSnow(positionWorld.xz, float(0.12));
    return mix(gravelCol, vec3(0.74, 0.79, 0.86), gravelSnow.mul(0.92));
  })();
  gravelMat.normalNode = normalMap(texture(sandNormalTex, positionWorld.xz.mul(0.7)), vec2(0.85, 0.85));

  if (gravelPaths.length > 0) {
    const g = buildMergedRibbonGeometry(gravelPaths, sampleTerrainHeight, 0.036, 5.5);
    const m = new THREE.Mesh(g, gravelMat);
    m.receiveShadow = true;
    rootGroup.add(m);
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
      depthWrite: false,
    });
    streamMat.colorNode = Fn(() => {
      const flow = sin(uv().y.mul(1.8).sub(time.mul(1.4))).mul(0.014).mul(float(1.0).sub(uIceStrength));
      const bank = smoothstep(0.0, 0.22, uv().x).mul(smoothstep(1.0, 0.78, uv().x));
      const water = vec3(0.052, 0.088, 0.072).add(flow).mul(mix(0.45, 1.05, uDaylight));
      const bankCol = mix(vec3(0.095, 0.088, 0.062), vec3(0.70, 0.76, 0.83), uSnowCover.mul(0.85));
      const liquidCol = mix(bankCol, water, bank);
      const iceCol = mix(vec3(0.46, 0.56, 0.65), vec3(0.74, 0.80, 0.87), float(1.0).sub(bank).mul(0.7).add(uSnowCover.mul(0.35))).mul(mix(0.45, 1.05, uDaylight));
      return mix(liquidCol, iceCol, uIceStrength);
    })();
    streamMat.opacityNode = Fn(() => smoothstep(0.0, 0.18, uv().x).mul(smoothstep(1.0, 0.82, uv().x)).mul(0.88))();
    const streamGeo = buildMergedRibbonGeometry(streamItems, sampleTerrainHeight, 0.015, 5.0);
    const streamMesh = new THREE.Mesh(streamGeo, streamMat);
    streamMesh.receiveShadow = true;
    rootGroup.add(streamMesh);
  }

  // =========================================================================
  // 3. PEDESTRIAN CROSSWALKS, TRAFFIC LIGHTS, BSAG BUS STOP (LINE 25) & BUS
  //    Grounded directly in aerial-02.jpg & aerial-03.jpg along Ludwig-Roselius-Allee!
  // =========================================================================
  const whitePaintMat = createWorldPbrMaterial('concrete_paver', 0xd5d9d3, { tileMeters: 1.2, roughness: 0.90, normalStrength: 1.0 });
  const darkSteelMat = createWorldPbrMaterial('metal_weathered', 0x3e4647, { tileMeters: 1.1, roughness: 0.70, metalness: 0.42, envMapIntensity: 0.28, normalStrength: 1.05 });
  const galvSteelMat = createWorldPbrMaterial('metal_weathered', 0x99a1a3, { tileMeters: 1.2, roughness: 0.66, metalness: 0.45, envMapIntensity: 0.28, normalStrength: 1.05 });
  const glassShelterMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x9ac0c8,
    roughness: 0.12,
    metalness: 0.08,
    envMapIntensity: 0.45,
    transparent: true,
    opacity: 0.42,
  });
  const woodBenchMat = createWorldPbrMaterial('wood_weathered', 0x825938, { tileMeters: 1.05, roughness: 0.92, normalStrength: 1.4 });
  const hedgeDarkMat = createWorldPbrMaterial('soil_turf', 0x2c4727, { tileMeters: 0.85, roughness: 0.96, metalness: 0.0, normalStrength: 1.45, envMapIntensity: 0.12 });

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
  function addCrosswalk(wx, wz, yaw, lengthM = 7.4, stripes = 6) {
    const grp = new THREE.Group();
    grp.position.set(wx, sampleTerrainHeight(wx, wz) + 0.165, wz);
    grp.rotation.y = yaw;
    const spacing = lengthM / stripes;
    for (let i = 0; i < stripes; i++) {
      const z = -lengthM * 0.5 + (i + 0.5) * spacing;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.02, spacing * 0.46), whitePaintMat);
      bar.position.set(0, 0, z);
      bar.receiveShadow = true;
      grp.add(bar);
    }
    rootGroup.add(grp);
  }
  addCrosswalk(-136, 207.4, 0.142, 7.2, 6); // Main entrance north carriageway
  addCrosswalk(-136, 220.7, 0.0, 7.2, 6);   // Main entrance south carriageway
  addCrosswalk(-464, 212.0, 0.12, 7.4, 6);  // Vahrer Straße junction

  // --- 3B. German Cantilever Traffic Lights (Ampeln) at Main Entrance Intersection ---
  const redGlowMat = new THREE.MeshStandardNodeMaterial({ color: 0xd93829, emissive: 0xff3b28, emissiveIntensity: 1.4 });
  const greenGlowMat = new THREE.MeshStandardNodeMaterial({ color: 0x26b858, emissive: 0x29e066, emissiveIntensity: 1.4 });

  function addTrafficLight(wx, wz, yaw, isGreen = true) {
    const g = new THREE.Group();
    g.position.set(wx, sampleTerrainHeight(wx, wz), wz);
    g.rotation.y = yaw;
    addBox(g, [0.16, 5.8, 0.16], [0, 2.9, 0], darkSteelMat);
    addBox(g, [4.6, 0.14, 0.14], [2.3, 5.65, 0], darkSteelMat);
    // Overhead signal housing + lower pedestrian signal housing
    addBox(g, [0.34, 0.92, 0.28], [3.6, 5.25, 0], darkSteelMat);
    addBox(g, [0.30, 0.86, 0.24], [0.22, 2.85, 0], darkSteelMat);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), isGreen ? greenGlowMat : redGlowMat);
    lens.position.set(3.6, isGreen ? 4.98 : 5.52, 0.14);
    g.add(lens);
    const lens2 = lens.clone();
    lens2.position.set(0.22, isGreen ? 2.58 : 3.10, 0.13);
    g.add(lens2);
    rootGroup.add(g);
  }
  addTrafficLight(-129, 202.5, Math.PI * 0.95, true);
  addTrafficLight(-149, 226.0, -0.05, true);
  addTrafficLight(-130, 225.2, Math.PI * 0.5, false);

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
  const bsZ = 197.4;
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
  const hSignDisk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.28, 0.04, 20),
    new THREE.MeshStandardNodeMaterial({ map: hSignTex, roughness: 0.35 })
  );
  hSignDisk.rotation.x = Math.PI / 2;
  hSignDisk.position.set(2.7, 2.75, 0.45);
  busStopGroup.add(hSignDisk);
  rootGroup.add(busStopGroup);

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

  // --- 4A. Broad Sandstone Sattelplatz Plaza & ATLANTIC Hotel Forecourt (behind Grandstand & Hotel!) ---
  const plazaCoords = [
    { lx: -24, lz: 28, w: 68, d: 34 }, // ATLANTIC Hotel rear arrival plaza
    { lx: 38, lz: 30, w: 64, d: 28 },  // Sattelplatz under & behind glass conservatory
    { lx: 118, lz: 22, w: 46, d: 34 }, // East Eventzelt concrete apron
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
  }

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
  const [tX, tZ] = towerToWorld(121, 14);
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

  // 6 Square Wooden Picnic/Planter Tables on the East Lawn (exactly as seen in aerial-02.jpg & aerial-03.jpg!)
  for (const [plx, plz] of [[86, -8], [94, -14], [102, -6], [88, -19], [98, -21], [107, -15]]) {
    const [wx, wz] = towerToWorld(plx, plz);
    const wy = sampleTerrainHeight(wx, wz);
    addBox(rootGroup, [2.4, 0.45, 2.4], [wx, wy + 0.22, wz], woodBenchMat, [0, TOWER_ROTATION, 0]);
    addBox(rootGroup, [1.5, 0.55, 1.5], [wx, wy + 0.42, wz], hedgeDarkMat, [0, TOWER_ROTATION, 0]);
    regBox(wx, wy + 0.45, wz, 2.45, 0.90, 2.45, TOWER_ROTATION);
  }

  // --- 4D. Historic Horse Stables (Stallungen) & Circular Covered Horse Walkers (Führmaschinen, aerial-03.jpg!) ---
  const stableWallMat = createWorldPbrMaterial('concrete_paver', 0xd6d1c5, { tileMeters: 1.8, roughness: 0.93, normalStrength: 1.25 });
  const terracottaRoofMat = createWorldPbrMaterial('slate_roof', 0x9a4d34, { tileMeters: 1.5, roughness: 0.90, normalStrength: 1.4 });
  const walkerRoofMat = createWorldPbrMaterial('slate_roof', 0x354f45, { tileMeters: 1.5, roughness: 0.88, metalness: 0.04, normalStrength: 1.35 });

  // Twin circular conical-roofed horse walkers (Führmaschinen) southwest behind ATLANTIC Hotel
  for (const [wlx, wlz, wr] of [[-126, 26, 9.2], [-146, 36, 9.8]]) {
    const [wx, wz] = towerToWorld(wlx, wlz);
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
  // Long terracotta-roofed stable wings around the southwest stable yard
  for (const [slx, slz, sw, sd, rotOff] of [
    [-108, 48, 32, 8.2, 0.05],
    [-116, 76, 38, 7.6, 0.05],
    [-142, 62, 8.0, 26, 0.05],
  ]) {
    const [wx, wz] = towerToWorld(slx, slz);
    const wy = sampleTerrainHeight(wx, wz);
    const sg = new THREE.Group();
    sg.position.set(wx, wy, wz);
    sg.rotation.y = TOWER_ROTATION + rotOff;
    addBox(sg, [sw, 3.3, sd], [0, 1.65, 0], stableWallMat);
    addBox(sg, [sw + 0.8, 0.28, sd * 0.58], [0, 3.85, -sd * 0.24], terracottaRoofMat, [0.34, 0, 0]);
    addBox(sg, [sw + 0.8, 0.28, sd * 0.58], [0, 3.85, sd * 0.24], terracottaRoofMat, [-0.34, 0, 0]);
    rootGroup.add(sg);
    regBox(wx, wy + 1.8, wz, sw + 0.2, 3.6, sd + 0.2, TOWER_ROTATION + rotOff);
  }

  // --- 4E. Home-Straight Heritage Track Sponsor Boards & Grandstand Terrace Park Benches (grandstand.jpg!) ---
  const boardColors = [0x22754c, 0xd4a62d, 0x2c6696, 0xe2dfd1, 0xbe4030];
  const boardMats = boardColors.map((c) =>
    createWorldPbrMaterial('wood_painted', c, { tileMeters: 1.25, roughness: 0.88, normalStrength: 0.78 })
  );
  for (let i = 0; i < 18; i++) {
    const tx = -22 + i * 10.5;
    const tz = OVAL_SPEC.cz + OVAL_SPEC.rInner + 0.65; // inner straight running rail
    const [wx, wz] = trackToWorld(tx, tz);
    const wy = sampleTerrainHeight(wx, wz);
    addBox(rootGroup, [8.8, 0.82, 0.09], [wx, wy + 0.45, wz], boardMats[i % boardMats.length], [0, TRACK_ROTATION, 0]);
    regBox(wx, wy + 0.45, wz, 8.85, 0.90, 0.18, TRACK_ROTATION, 0, 0, { vaultable: true });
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
  paintRibbonMask(minorRoads, 1.1);
  paintRibbonMask(redCycleways, 0.9);
  paintRibbonMask(stoneFootpaths, 0.7);
  paintRibbonMask(gravelPaths, 0.6);
  paintRibbonMask([{ points: fhrPtsOuter, halfWidth: 2.6 }], 0.4);

  // Paint the 3 stone plazas (Hotel arrival, Sattelplatz, Eventzelt concrete apron)
  for (const p of plazaCoords) {
    const [wx, wz] = towerToWorld(p.lx, p.lz);
    mctx.save();
    mctx.translate(toMx(wx), toMz(wz));
    mctx.rotate(-TOWER_ROTATION);
    mctx.fillRect(-p.w * 0.5 * pxPerM, -p.d * 0.5 * pxPerM, p.w * pxPerM, p.d * pxPerM);
    mctx.restore();
  }
  const maskBytes = mctx.getImageData(0, 0, MASK_RES, MASK_RES).data;

  function isOnHardInfrastructure(wx, wz) {
    const ix = Math.round(toMx(wx));
    const iz = Math.round(toMz(wz));
    if (ix < 0 || ix >= MASK_RES || iz < 0 || iz >= MASK_RES) return false;
    return maskBytes[(iz * MASK_RES + ix) * 4] > 64;
  }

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
      .lerp(new THREE.Color(0x2d4a23), spring * 0.65)
      .lerp(new THREE.Color(0x523f1e), autumn * 0.72)
      .lerp(new THREE.Color(0xb8c5d0), snow * 0.62);
    terracottaRoofMat.color
      .setHex(0x8d442d)
      .lerp(new THREE.Color(0xd0dae2), snow * 0.72);
    walkerRoofMat.color
      .setHex(0x2c4239)
      .lerp(new THREE.Color(0xcbd6e0), snow * 0.78);
  }

  // Merge static procedural road/sign/stable/bridge/lamp geometry into minimal draw calls
  batchStaticMeshes(rootGroup, {
    exclude: [furnitureGroup],
    label: 'RoadsAndPlaces',
  });

  return {
    rootGroup,
    roadCount: majorRoads.length + minorRoads.length,
    pathCount: redCycleways.length + stoneFootpaths.length + gravelPaths.length,
    benchCount: benchSlots.length,
    binCount: binSlots.length,
    getColliders: () => colliders,
    hydrateAssets,
    hydrateFurniture: hydrateAssets,
    isOnHardInfrastructure,
    updateFromWeather,
  };
}
