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
  fract,
  abs,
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
      for (let i = 0; i < pts.length; i++) {
        const [wx, wz] = pts[i];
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
export function createRoadsAndPlacesSystem(scene, terrainSystem) {
  const { sampleTerrainHeight, natureData } = terrainSystem;
  const rootGroup = new THREE.Group();
  rootGroup.name = 'Photo-grounded Bremen roads, infrastructure & Galopprennbahn places';
  scene.add(rootGroup);

  const uWetness = uniform(0.25);
  const uDaylight = uniform(0.45);
  const uLampGlow = uniform(0.25);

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
      roughness: 0.86,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    mat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const grain = sin(positionWorld.x.mul(3.4).add(positionWorld.z.mul(2.9))).mul(0.015).add(
        sin(positionWorld.x.mul(13.5).sub(positionWorld.z.mul(11.2))).mul(0.012)
      );
      // Darker tire-wear tracks in the two wheel lanes (u ~ 0.25 and 0.75)
      const trackA = smoothstep(0.16, 0.0, abs(u.sub(0.26)));
      const trackB = smoothstep(0.16, 0.0, abs(u.sub(0.74)));
      const wear = clamp(trackA.add(trackB), 0.0, 1.0);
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
      // Subtle edge feathering into grass/curb
      return col.mul(mix(float(1.0), float(0.52), uWetness.mul(0.82)));
    })();
    mat.normalNode = normalMap(texture(asphaltNormalTex, positionWorld.xz.mul(0.55)), vec2(0.85, 0.85));
    mat.roughnessNode = Fn(() => mix(float(0.88), float(0.22), uWetness.mul(0.85)))();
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
    const curbMat = new THREE.MeshStandardNodeMaterial({ color: 0x8e918d, roughness: 0.90, metalness: 0.02 });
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
    roughness: 0.90,
    metalness: 0.01,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  redCycleMat.colorNode = Fn(() => {
    const brickU = fract(uv().x.mul(7.0));
    const brickV = fract(uv().y.mul(4.5));
    const mortar = step(0.07, brickU).mul(step(0.07, brickV));
    const tone = sin(positionWorld.x.mul(2.1).add(positionWorld.z.mul(1.7))).mul(0.018);
    // Authentic muted Bremen terracotta-red brick pavers
    const brickCol = vec3(0.27, 0.125, 0.095).add(tone);
    const jointCol = vec3(0.11, 0.095, 0.088);
    return mix(jointCol, brickCol, mortar.mul(0.78).add(0.22)).mul(mix(float(1.0), float(0.60), uWetness.mul(0.75)));
  })();
  redCycleMat.normalNode = normalMap(texture(asphaltNormalTex, positionWorld.xz.mul(0.95)), vec2(0.55, 0.55));
  redCycleMat.roughnessNode = Fn(() => mix(float(0.90), float(0.42), uWetness.mul(0.75)))();

  if (redCycleways.length > 0) {
    const g = buildMergedRibbonGeometry(redCycleways, sampleTerrainHeight, 0.13, 5.0);
    const m = new THREE.Mesh(g, redCycleMat);
    m.receiveShadow = true;
    rootGroup.add(m);
  }

  // --- Grey Concrete Sidewalk Pavers & Sattelplatz Stone Promenade ---
  const paverMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.91,
    metalness: 0.01,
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
    return mix(joint, slab, seam.mul(0.72).add(0.28)).mul(mix(float(1.0), float(0.58), uWetness.mul(0.75)));
  })();
  paverMat.normalNode = normalMap(texture(asphaltNormalTex, positionWorld.xz.mul(0.8)), vec2(0.5, 0.5));
  paverMat.roughnessNode = Fn(() => mix(float(0.91), float(0.38), uWetness.mul(0.75)))();

  if (stoneFootpaths.length > 0) {
    const g = buildMergedRibbonGeometry(stoneFootpaths, sampleTerrainHeight, 0.125, 5.0);
    const m = new THREE.Mesh(g, paverMat);
    m.receiveShadow = true;
    rootGroup.add(m);
  }

  // --- Compacted Warm Limestone-Gravel Park Paths (Spazierwege) ---
  const gravelMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.95,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  gravelMat.colorNode = Fn(() => {
    const n = sin(positionWorld.x.mul(4.5).add(positionWorld.z.mul(5.2))).mul(0.022);
    const edgeFade = smoothstep(0.0, 0.14, uv().x).mul(smoothstep(1.0, 0.86, uv().x));
    const base = vec3(0.30, 0.275, 0.225).add(n);
    const rim = vec3(0.18, 0.19, 0.14);
    return mix(rim, base, edgeFade).mul(mix(float(1.0), float(0.62), uWetness.mul(0.78)));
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
      const flow = sin(uv().y.mul(1.8).sub(time.mul(1.4))).mul(0.014);
      const bank = smoothstep(0.0, 0.22, uv().x).mul(smoothstep(1.0, 0.78, uv().x));
      const water = vec3(0.052, 0.088, 0.072).add(flow).mul(mix(0.45, 1.05, uDaylight));
      const bankCol = vec3(0.095, 0.088, 0.062);
      return mix(bankCol, water, bank);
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
  const whitePaintMat = new THREE.MeshStandardNodeMaterial({ color: 0xdce0da, roughness: 0.82, metalness: 0.02 });
  const darkSteelMat = new THREE.MeshStandardNodeMaterial({ color: 0x353c3d, roughness: 0.42, metalness: 0.65 });
  const galvSteelMat = new THREE.MeshStandardNodeMaterial({ color: 0x9aa2a4, roughness: 0.36, metalness: 0.72 });
  const glassShelterMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x9ac0c8,
    roughness: 0.08,
    metalness: 0.1,
    transparent: true,
    opacity: 0.42,
  });
  const woodBenchMat = new THREE.MeshStandardNodeMaterial({ color: 0x6f4a2e, roughness: 0.82, metalness: 0.02 });
  const hedgeDarkMat = new THREE.MeshStandardNodeMaterial({ color: 0x20351d, roughness: 0.94, metalness: 0.0 });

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
  const busStopGroup = new THREE.Group();
  const bsX = -104;
  const bsZ = 197.4;
  busStopGroup.position.set(bsX, sampleTerrainHeight(bsX, bsZ) + 0.10, bsZ);
  busStopGroup.rotation.y = 0.142;
  // Modern German glass-and-anthracite bus shelter
  addBox(busStopGroup, [4.6, 0.11, 1.85], [0, 2.58, 0], darkSteelMat);
  for (const px of [-2.15, 0, 2.15]) {
    addBox(busStopGroup, [0.09, 2.58, 0.09], [px, 1.29, -0.82], darkSteelMat);
  }
  addBox(busStopGroup, [4.3, 2.25, 0.04], [0, 1.32, -0.82], glassShelterMat);
  addBox(busStopGroup, [0.04, 2.25, 1.55], [-2.15, 1.32, -0.05], glassShelterMat);
  addBox(busStopGroup, [2.8, 0.08, 0.44], [0.4, 0.48, -0.52], woodBenchMat);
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

  // Articulated BSAG Bus (Line 25 — sleek white & Bremen cobalt-blue livery, directly from aerial-02.jpg!)
  const busGroup = new THREE.Group();
  const busX = -114;
  const busZ = 203.2;
  busGroup.position.set(busX, sampleTerrainHeight(busX, busZ) + 0.14, busZ);
  busGroup.rotation.y = 0.142;
  const busWhiteMat = new THREE.MeshStandardNodeMaterial({ color: 0xe6eae7, roughness: 0.32, metalness: 0.14 });
  const busBlueMat = new THREE.MeshStandardNodeMaterial({ color: 0x1e4d82, roughness: 0.36, metalness: 0.18 });
  const busGlassMat = new THREE.MeshPhysicalNodeMaterial({ color: 0x16242c, roughness: 0.08, metalness: 0.3 });
  const tireMat = new THREE.MeshStandardNodeMaterial({ color: 0x1c1e1e, roughness: 0.9 });
  // Front body + accordion bellows + rear articulated section (18 m total!)
  addBox(busGroup, [10.2, 2.45, 2.52], [3.6, 1.62, 0], busWhiteMat);
  addBox(busGroup, [10.24, 0.62, 2.54], [3.6, 0.72, 0], busBlueMat);
  addBox(busGroup, [9.6, 1.12, 2.55], [3.65, 1.85, 0], busGlassMat);
  addBox(busGroup, [1.45, 2.38, 2.42], [-2.2, 1.60, 0], darkSteelMat); // Articulated accordion joint
  addBox(busGroup, [6.4, 2.45, 2.52], [-6.1, 1.62, 0], busWhiteMat);
  addBox(busGroup, [6.44, 0.62, 2.54], [-6.1, 0.72, 0], busBlueMat);
  addBox(busGroup, [5.8, 1.12, 2.55], [-6.1, 1.85, 0], busGlassMat);
  // Roof AC pods & 6 rubber wheels
  addBox(busGroup, [3.2, 0.26, 1.6], [3.2, 2.95, 0], busWhiteMat);
  addBox(busGroup, [2.4, 0.26, 1.6], [-5.8, 2.95, 0], busWhiteMat);
  for (const wx of [6.4, 0.2, -6.8]) {
    for (const wz of [-1.22, 1.22]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.30, 14), tireMat);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(wx, 0.48, wz);
      busGroup.add(wheel);
    }
  }
  rootGroup.add(busGroup);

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
  addBox(fuelGroup, [15.5, 3.6, 8.5], [0, 1.8, 12.2], shopWallMat);
  addBox(fuelGroup, [13.2, 2.4, 0.14], [0, 1.4, 7.9], busGlassMat);
  addBox(fuelGroup, [1.2, 6.2, 0.38], [-15.2, 3.1, -9.5], fuelYellowMat);
  addBox(fuelGroup, [1.24, 1.1, 0.42], [-15.2, 5.4, -9.5], fuelRedMat);
  rootGroup.add(fuelGroup);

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

  // White parade ring posts & rails + iconic stepped boxwood hedges seen in aerial-02.jpg!
  const whiteRailMat = new THREE.MeshStandardNodeMaterial({ color: 0xe6e8e2, roughness: 0.56 });
  for (let i = 0; i < fhrSegs; i++) {
    const [x0, z0] = fhrPtsInner[i];
    const [x1, z1] = fhrPtsInner[(i + 1) % fhrSegs];
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const yaw = -Math.atan2(z1 - z0, x1 - x0);
    const h = sampleTerrainHeight(mx, mz);
    addBox(rootGroup, [len + 0.06, 0.08, 0.06], [mx, h + 1.02, mz], whiteRailMat, [0, yaw, 0]);
    if (i % 2 === 0) {
      addBox(rootGroup, [0.09, 1.08, 0.09], [x0, sampleTerrainHeight(x0, z0) + 0.54, z0], whiteRailMat);
    }
  }
  // Stepped geometric clipped hedges bordering the south arc of the Führring (distinctive in aerial-02.jpg!)
  for (let k = 0; k < 6; k++) {
    const [hx, hz] = towerToWorld(42 + k * 4.4, 58 + k * 0.8);
    const hh = sampleTerrainHeight(hx, hz);
    addBox(rootGroup, [2.6, 1.15, 1.1], [hx, hh + 0.56, hz], hedgeDarkMat, [0, TOWER_ROTATION, 0]);
  }

  // --- 4C. Iconic White Event Tent (Eventzelt / Festzelt) + East Lawn Picnic Planters (aerial-02/03!) ---
  const tentGroup = new THREE.Group();
  const [tX, tZ] = towerToWorld(121, 14);
  const tY = sampleTerrainHeight(tX, tZ);
  tentGroup.position.set(tX, tY, tZ);
  tentGroup.rotation.y = TOWER_ROTATION + 0.06;
  const tentVinylMat = new THREE.MeshStandardNodeMaterial({ color: 0xeceee8, roughness: 0.52, metalness: 0.02 });
  const tentWindowMat = new THREE.MeshPhysicalNodeMaterial({ color: 0x2a363c, roughness: 0.14, metalness: 0.25 });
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

  // 6 Square Wooden Picnic/Planter Tables on the East Lawn (exactly as seen in aerial-02.jpg & aerial-03.jpg!)
  for (const [plx, plz] of [[86, -8], [94, -14], [102, -6], [88, -19], [98, -21], [107, -15]]) {
    const [wx, wz] = towerToWorld(plx, plz);
    const wy = sampleTerrainHeight(wx, wz);
    addBox(rootGroup, [2.4, 0.45, 2.4], [wx, wy + 0.22, wz], woodBenchMat, [0, TOWER_ROTATION, 0]);
    addBox(rootGroup, [1.5, 0.55, 1.5], [wx, wy + 0.42, wz], hedgeDarkMat, [0, TOWER_ROTATION, 0]);
  }

  // --- 4D. Historic Horse Stables (Stallungen) & Circular Covered Horse Walkers (Führmaschinen, aerial-03.jpg!) ---
  const stableWallMat = new THREE.MeshStandardNodeMaterial({ color: 0xd6d2c6, roughness: 0.88 });
  const terracottaRoofMat = new THREE.MeshStandardNodeMaterial({ color: 0x8d442d, roughness: 0.78 });
  const walkerRoofMat = new THREE.MeshStandardNodeMaterial({ color: 0x2c4239, roughness: 0.72, metalness: 0.08 });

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
  }

  // --- 4E. Home-Straight Heritage Track Sponsor Boards & Grandstand Terrace Park Benches (grandstand.jpg!) ---
  const boardColors = [0x1c6943, 0xd8a828, 0x265985, 0xe8e4d5, 0xba3b2c];
  for (let i = 0; i < 18; i++) {
    const tx = -22 + i * 10.5;
    const tz = OVAL_SPEC.cz + OVAL_SPEC.rInner + 0.65; // inner straight running rail
    const [wx, wz] = trackToWorld(tx, tz);
    const wy = sampleTerrainHeight(wx, wz);
    const mat = new THREE.MeshStandardNodeMaterial({ color: boardColors[i % boardColors.length], roughness: 0.68 });
    addBox(rootGroup, [8.8, 0.82, 0.09], [wx, wy + 0.45, wz], mat, [0, TRACK_ROTATION, 0]);
  }

  // Classic wooden park benches along the Grandstand lawn apron & Sattelplatz promenade
  for (let i = 0; i < 10; i++) {
    const [wx, wz] = towerToWorld(8 + i * 5.8, -5.2);
    const wy = sampleTerrainHeight(wx, wz);
    const bg = new THREE.Group();
    bg.position.set(wx, wy, wz);
    bg.rotation.y = TOWER_ROTATION;
    addBox(bg, [1.85, 0.08, 0.46], [0, 0.46, 0], woodBenchMat);
    addBox(bg, [1.85, 0.42, 0.07], [0, 0.78, 0.22], woodBenchMat, [-0.14, 0, 0]);
    addBox(bg, [0.08, 0.46, 0.42], [-0.76, 0.23, 0], darkSteelMat);
    addBox(bg, [0.08, 0.46, 0.42], [0.76, 0.23, 0], darkSteelMat);
    rootGroup.add(bg);
  }

  // --- 4F. Instanced Parked Cars in ATLANTIC Hotel Car Park & Entrance Lot (aerial-02.jpg!) ---
  const carSpecs = [];
  // Row 1 & Row 2 in the angled ATLANTIC Hotel car park (south of hotel)
  for (let i = 0; i < 9; i++) {
    const [wx, wz] = towerToWorld(-48 + i * 3.1, 44);
    carSpecs.push({ wx, wz, yaw: TOWER_ROTATION + Math.PI * 0.46, seed: i + 1 });
  }
  for (let i = 0; i < 7; i++) {
    const [wx, wz] = towerToWorld(-46 + i * 3.2, 57);
    carSpecs.push({ wx, wz, yaw: TOWER_ROTATION - Math.PI * 0.54, seed: i + 19 });
  }
  // East event plaza lot cars
  for (let i = 0; i < 6; i++) {
    const [wx, wz] = towerToWorld(118 + i * 3.1, 33);
    carSpecs.push({ wx, wz, yaw: TOWER_ROTATION + Math.PI * 0.5, seed: i + 41 });
  }
  const carPalette = [0x262a2e, 0xcfd4d2, 0x4b5661, 0x1e334d, 0x7a2320, 0x8f948e];
  const carDummy = new THREE.Object3D();
  const carBodyMat = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.45 });
  const carCabinMat = new THREE.MeshStandardNodeMaterial({ color: 0x1e2830, roughness: 0.14, metalness: 0.32 });
  const carBodies = new THREE.InstancedMesh(new THREE.BoxGeometry(1.78, 0.72, 4.25), carBodyMat, carSpecs.length);
  const carCabins = new THREE.InstancedMesh(new THREE.BoxGeometry(1.52, 0.56, 2.25), carCabinMat, carSpecs.length);
  carBodies.castShadow = true;
  carBodies.receiveShadow = true;
  carCabins.castShadow = true;
  const tmpColor = new THREE.Color();
  carSpecs.forEach((c, idx) => {
    const y = sampleTerrainHeight(c.wx, c.wz);
    carDummy.position.set(c.wx, y + 0.58, c.wz);
    carDummy.rotation.set(0, c.yaw + (seededRandom(c.seed, 3) - 0.5) * 0.06, 0);
    carDummy.scale.set(1, 1, 1);
    carDummy.updateMatrix();
    carBodies.setMatrixAt(idx, carDummy.matrix);
    tmpColor.setHex(carPalette[idx % carPalette.length]);
    carBodies.setColorAt(idx, tmpColor);

    carDummy.position.set(c.wx, y + 1.15, c.wz);
    carDummy.updateMatrix();
    carCabins.setMatrixAt(idx, carDummy.matrix);
  });
  carBodies.instanceMatrix.needsUpdate = true;
  if (carBodies.instanceColor) carBodies.instanceColor.needsUpdate = true;
  carCabins.instanceMatrix.needsUpdate = true;
  rootGroup.add(carBodies, carCabins);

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
  paintRibbonMask(majorRoads, 0.8);
  paintRibbonMask(minorRoads, 0.5);
  paintRibbonMask(redCycleways, 0.45);
  paintRibbonMask(stoneFootpaths, 0.4);
  paintRibbonMask(gravelPaths, 0.4);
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
    uDaylight.value = state.daylight;
    uLampGlow.value = THREE.MathUtils.smoothstep(1 - state.daylight, 0.35, 0.85);
  }

  return {
    rootGroup,
    roadCount: majorRoads.length + minorRoads.length,
    pathCount: redCycleways.length + stoneFootpaths.length + gravelPaths.length,
    isOnHardInfrastructure,
    updateFromWeather,
  };
}
