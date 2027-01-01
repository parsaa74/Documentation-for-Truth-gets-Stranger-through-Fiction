import * as THREE from 'three/webgpu';
import {
  Fn,
  positionLocal,
  positionWorld,
  uv,
  uniform,
  texture,
  normalMap,
  mix,
  clamp,
  smoothstep,
  sin,
  cos,
  dot,
  vec2,
  vec3,
  float,
  length,
  time,
} from 'three/tsl';
import { DRIVING_RANGE, GOLF_BUNKERS, GOLF_HOLES, holePinXZ } from './courseData.js';
import { sampleTerrainNormal } from './ballPhysics.js';
import { worldXZNormalToView } from '../engine/pbrTextures.js';

/** Build a terrain-conforming organic radial disc geometry (used for greens, fringes, tees & bunkers). */
function createConformingDisc(cx, cz, rx, rz, rot, sampleTerrainHeight, yOffset = 0.035, depression = 0, segR = 10, segA = 32) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  // Center vertex
  const hC = sampleTerrainHeight(cx, cz) + yOffset - depression;
  positions.push(cx, hC, cz);
  uvs.push(0.5, 0.5);

  for (let r = 1; r <= segR; r++) {
    const rt = r / segR;
    for (let a = 0; a < segA; a++) {
      const ang = (a / segA) * Math.PI * 2;
      // Subtle organic kidney contour warp
      const warp = 1 + 0.075 * Math.sin(ang * 2 + cx * 0.13) + 0.045 * Math.cos(ang * 3 - cz * 0.11);
      const lx = Math.cos(ang) * rx * rt * warp;
      const lz = Math.sin(ang) * rz * rt * warp;
      const wx = cx + lx * cosR - lz * sinR;
      const wz = cz + lx * sinR + lz * cosR;
      const bowl = depression * Math.max(0, 1 - rt * rt);
      const hy = sampleTerrainHeight(wx, wz) + yOffset - bowl;
      positions.push(wx, hy, wz);
      uvs.push(0.5 + Math.cos(ang) * 0.5 * rt, 0.5 + Math.sin(ang) * 0.5 * rt);
    }
  }

  // Center fan
  for (let a = 0; a < segA; a++) {
    const nextA = (a + 1) % segA;
    indices.push(0, 1 + nextA, 1 + a);
  }
  // Concentric rings
  for (let r = 1; r < segR; r++) {
    const row0 = 1 + (r - 1) * segA;
    const row1 = 1 + r * segA;
    for (let a = 0; a < segA; a++) {
      const nextA = (a + 1) % segA;
      indices.push(row0 + a, row0 + nextA, row1 + a);
      indices.push(row0 + nextA, row1 + nextA, row1 + a);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/** Generate crisp numbered flag pennant texture (CanvasTexture). */
function createFlagTexture(label, bgHex = '#c94932', fgHex = '#f5f0e2') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 160);
  // Subtle woven cloth grain + border trim
  ctx.strokeStyle = 'rgba(255, 248, 224, 0.45)';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 240, 144);
  ctx.fillStyle = fgHex;
  ctx.font = '600 84px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(label), 124, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Generate procedural urethane golf ball dimple normal map + crisp pro alignment stripe albedo! */
function createGolfBallTextures() {
  const S = 256;
  // 1. Albedo: pearlescent urethane white + subtle grey tour alignment stripe so rolling spin is unmistakably visible!
  const aCan = document.createElement('canvas');
  aCan.width = aCan.height = S;
  const actx = aCan.getContext('2d');
  actx.fillStyle = '#f8f8f5';
  actx.fillRect(0, 0, S, S);
  // Subtle equator alignment line + brand stamp
  actx.fillStyle = '#333b37';
  actx.fillRect(0, S * 0.488, S, S * 0.024);
  actx.fillStyle = '#c5a044';
  actx.fillRect(S * 0.2, S * 0.494, S * 0.6, S * 0.012);
  const albedo = new THREE.CanvasTexture(aCan);
  albedo.colorSpace = THREE.SRGBColorSpace;

  // 2. Dimple normal map (hexagonal staggered concave dimples)
  const nCan = document.createElement('canvas');
  nCan.width = nCan.height = S;
  const nctx = nCan.getContext('2d');
  const img = nctx.createImageData(S, S);
  const cols = 16;
  const rows = 10;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const fy = (y / S) * rows;
      const rowI = Math.floor(fy);
      const fx = (x / S) * cols + (rowI % 2) * 0.5;
      const dx = (fx - Math.floor(fx) - 0.5) * 2.0;
      const dy = (fy - rowI - 0.5) * 2.0;
      const r2 = dx * dx + dy * dy;
      let nx = 0;
      let ny = 0;
      if (r2 < 0.62) {
        nx = dx * 0.55;
        ny = dy * 0.55;
      }
      const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny));
      const p = (y * S + x) * 4;
      img.data[p] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[p + 3] = 255;
    }
  }
  nctx.putImageData(img, 0, 0);
  const normal = new THREE.CanvasTexture(nCan);
  return { albedo, normal };
}

export function createGolfCourseVisuals(scene, terrainSystem, options = {}) {
  const { hasPermanentDrivingRange = false } = options;
  const { sampleTerrainHeight } = terrainSystem;
  const courseGroup = new THREE.Group();
  courseGroup.name = 'Bremen Galopprennbahn 9-Hole Golf Course';
  scene.add(courseGroup);

  const uWindDir = uniform(new THREE.Vector2(1, 0));
  const uWindSpeed = uniform(0.45);
  const uWetness = uniform(0.2);
  const uSpringMix = uniform(0.0);
  const uAutumnMix = uniform(0.0);
  const uSnowCover = uniform(0.0);

  const texLoader = new THREE.TextureLoader();
  const sandNormalTex = texLoader.load('./assets/textures/pbr/sand-normal.png');
  sandNormalTex.wrapS = sandNormalTex.wrapT = THREE.RepeatWrapping;
  const turfNormalTex = texLoader.load('./assets/textures/pbr/turf-normal.png');
  turfNormalTex.wrapS = turfNormalTex.wrapT = THREE.RepeatWrapping;

  // -------------------------------------------------------------------------
  // 1. Mowed Striped Putting Greens + Fringe Collar Material (TSL)
  // -------------------------------------------------------------------------
  const greenMat = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    roughness: 0.78,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  const stripePhaseA = Fn(() =>
    smoothstep(0.30, 0.70, sin(positionWorld.x.mul(1.15).add(positionWorld.z.mul(0.65))).mul(0.5).add(0.5))
  );
  const stripePhaseB = Fn(() =>
    smoothstep(0.25, 0.75, sin(positionWorld.x.mul(-0.65).add(positionWorld.z.mul(1.15))).mul(0.5).add(0.5))
  );

  greenMat.colorNode = Fn(() => {
    const u = uv();
    const r = length(u.sub(vec2(0.5, 0.5))).mul(2.0);
    // Double-cut checkerboard bentgrass mower stripes + seasonal emerald -> amber -> frosted winter greens!
    const checker = stripePhaseA().mul(0.72).add(stripePhaseB().mul(0.28));
    let bentA = vec3(0.066, 0.172, 0.044);
    let bentB = vec3(0.096, 0.218, 0.056);
    let fringeCol = vec3(0.052, 0.130, 0.035);
    bentA = mix(bentA, vec3(0.072, 0.205, 0.044), uSpringMix);
    bentB = mix(bentB, vec3(0.105, 0.255, 0.054), uSpringMix);
    bentA = mix(bentA, vec3(0.135, 0.145, 0.042), uAutumnMix);
    bentB = mix(bentB, vec3(0.172, 0.170, 0.048), uAutumnMix);
    fringeCol = mix(fringeCol, vec3(0.125, 0.112, 0.038), uAutumnMix);
    const greenCore = mix(bentA, bentB, checker);
    let col = mix(greenCore, fringeCol, smoothstep(0.75, 0.88, r));
    col = col.mul(mix(float(1.0), float(0.66), uWetness.mul(0.75)));
    return mix(col, vec3(0.72, 0.78, 0.85), uSnowCover.mul(0.76));
  })();

  greenMat.opacityNode = Fn(() => {
    const r = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    return smoothstep(1.0, 0.85, r).mul(0.95);
  })();

  greenMat.normalNode = worldXZNormalToView(texture(turfNormalTex, positionWorld.xz.mul(0.45)).rgb, float(0.45));
  greenMat.roughnessNode = Fn(() => {
    const nap = stripePhaseA().sub(0.5).mul(0.05).mul(float(1.0).sub(uWetness.mul(0.6)));
    return clamp(mix(float(0.80), float(0.34), uWetness.mul(0.75)).add(nap), 0.28, 0.92);
  })();

  // -------------------------------------------------------------------------
  // 2. Sculpted Contoured White-Sand Bunker Material (TSL)
  // -------------------------------------------------------------------------
  const bunkerMat = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    roughness: 0.94,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  bunkerMat.colorNode = Fn(() => {
    const r = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    // Concentric contour rake lines hugging each bunker bowl + cross-wind sand drift ripples
    const concentricRake = sin(r.mul(28.0)).mul(0.032);
    const driftRipple = sin(positionWorld.x.mul(4.5).add(positionWorld.z.mul(2.2))).mul(0.025);
    const rakeShade = float(0.99).add(concentricRake).add(driftRipple);

    // Authentic matte Bremen quartz bunker sand (linear RGB), darker damp rim shadow & turf lip collar
    const brightSand = vec3(0.51, 0.43, 0.29).mul(rakeShade);
    const rimShadow = vec3(0.28, 0.23, 0.15);
    const lipTurf = mix(vec3(0.075, 0.14, 0.042), vec3(0.125, 0.112, 0.038), uAutumnMix);

    let col = mix(brightSand, rimShadow, smoothstep(0.64, 0.88, r));
    col = mix(col, lipTurf, smoothstep(0.87, 0.96, r).mul(0.65));
    col = col.mul(mix(float(1.0), float(0.60), uWetness.mul(0.82)));
    return mix(col, vec3(0.76, 0.81, 0.88), uSnowCover.mul(0.72));
  })();

  bunkerMat.opacityNode = Fn(() => {
    const r = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    return smoothstep(1.0, 0.80, r).mul(0.97);
  })();

  bunkerMat.normalNode = worldXZNormalToView(texture(sandNormalTex, positionWorld.xz.mul(0.6)).rgb, float(0.85));
  bunkerMat.roughnessNode = Fn(() => mix(float(0.95), float(0.58), uWetness.mul(0.75)))();

  for (const b of GOLF_BUNKERS) {
    const geom = createConformingDisc(b.x, b.z, b.rx, b.rz, b.rot, sampleTerrainHeight, 0.04, 0.18, 8, 28);
    const mesh = new THREE.Mesh(geom, bunkerMat);
    mesh.receiveShadow = true;
    courseGroup.add(mesh);
  }

  // -------------------------------------------------------------------------
  // 3. All 9 Putting Greens, Cups, Live Wind-Fluttering Flagsticks & Tee Boxes
  // -------------------------------------------------------------------------
  const poleMat = new THREE.MeshStandardNodeMaterial({ color: 0xf4f1e6, roughness: 0.35, metalness: 0.12 });
  const cupRimMat = new THREE.MeshStandardNodeMaterial({ color: 0xefefef, roughness: 0.4 });
  const cupDarkMat = new THREE.MeshBasicMaterial({ color: 0x050706 });
  const teeMarkerMat = new THREE.MeshStandardNodeMaterial({ color: 0xe6d49b, roughness: 0.4, metalness: 0.28 });
  const teePostMat = new THREE.MeshStandardNodeMaterial({ color: 0x5c4734, roughness: 0.88 });

  const holeFlags = []; // { holeNumber, group, pinPos, flagMesh }

  function createWindFlagMaterial(tex) {
    const mat = new THREE.MeshStandardNodeMaterial({
      side: THREE.DoubleSide,
      roughness: 0.72,
      metalness: 0.0,
    });
    mat.colorNode = Fn(() => texture(tex, uv()).rgb)();
    // Cloth wave rippling smoothly away from the pole along the live Bremen wind!
    mat.positionNode = Fn(() => {
      const pos = positionLocal.toVar();
      const t = clamp(uv().x, 0.0, 1.0);
      const waveFreq = float(5.5).add(uWindSpeed.mul(6.5));
      const wave = sin(t.mul(8.5).sub(time.mul(waveFreq))).mul(0.065).add(
        sin(t.mul(15.0).sub(time.mul(waveFreq.mul(1.6)))).mul(0.025)
      );
      pos.z.addAssign(wave.mul(t).mul(float(0.35).add(uWindSpeed.mul(1.1))));
      // Droop slightly when wind is dead calm
      const droop = float(1.0).sub(clamp(uWindSpeed.mul(1.5), 0.0, 1.0)).mul(0.14).mul(t);
      pos.y.subAssign(droop);
      return pos;
    })();
    return mat;
  }

  const flagPlaneGeo = new THREE.PlaneGeometry(0.56, 0.36, 10, 4);
  flagPlaneGeo.translate(0.28, 0, 0);

  for (const hole of GOLF_HOLES) {
    // Putting green + fringe disc
    const gGeom = createConformingDisc(
      hole.green[0],
      hole.green[1],
      hole.greenRadius + 1.8,
      hole.greenRadius + 1.4,
      hole.number * 0.7,
      sampleTerrainHeight,
      0.032,
      0,
      10,
      36
    );
    const gMesh = new THREE.Mesh(gGeom, greenMat);
    gMesh.receiveShadow = true;
    courseGroup.add(gMesh);

    // Tee box mown deck + twin brass/cream tee markers
    const [tx, tz] = hole.tee;
    const tGeom = createConformingDisc(tx, tz, 4.2, 3.2, 0.2, sampleTerrainHeight, 0.028, 0, 4, 16);
    const tMesh = new THREE.Mesh(tGeom, greenMat);
    tMesh.receiveShadow = true;
    courseGroup.add(tMesh);

    const firstTgt = hole.fairway?.[0] || hole.green;
    const aimAng = Math.atan2(firstTgt[1] - tz, firstTgt[0] - tx);
    const perpX = -Math.sin(aimAng);
    const perpZ = Math.cos(aimAng);
    for (const side of [-1.75, 1.75]) {
      const mx = tx + perpX * side;
      const mz = tz + perpZ * side;
      const marker = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), teeMarkerMat);
      marker.position.set(mx, sampleTerrainHeight(mx, mz) + 0.085, mz);
      marker.castShadow = true;
      courseGroup.add(marker);
    }
    // Weathered oak tee sign post beside the tee box
    const sx = tx + perpX * 3.1;
    const sz = tz + perpZ * 3.1;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.82, 0.11), teePostMat);
    post.position.set(sx, sampleTerrainHeight(sx, sz) + 0.41, sz);
    post.castShadow = true;
    courseGroup.add(post);

    // Regulation 108 mm Golf Cup + White Liner + Fiberglass Flagstick + Numbered Pennant
    const [px, pz] = holePinXZ(hole);
    const py = sampleTerrainHeight(px, pz);

    const cupHole = new THREE.Mesh(new THREE.CircleGeometry(0.056, 18), cupDarkMat);
    cupHole.rotation.x = -Math.PI / 2;
    cupHole.position.set(px, py + 0.042, pz);
    courseGroup.add(cupHole);

    const cupRim = new THREE.Mesh(new THREE.RingGeometry(0.054, 0.072, 18), cupRimMat);
    cupRim.rotation.x = -Math.PI / 2;
    cupRim.position.set(px, py + 0.043, pz);
    courseGroup.add(cupRim);

    const flagGroup = new THREE.Group();
    flagGroup.position.set(px, py + 0.03, pz);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 2.35, 8), poleMat);
    stick.position.y = 1.175;
    stick.castShadow = true;
    flagGroup.add(stick);

    const flagTex = createFlagTexture(hole.number, hole.number === 9 ? '#c59c42' : '#be4530', '#fbf7ea');
    const flagMesh = new THREE.Mesh(flagPlaneGeo, createWindFlagMaterial(flagTex));
    flagMesh.position.set(0, 2.12, 0);
    flagMesh.castShadow = true;
    flagGroup.add(flagMesh);
    courseGroup.add(flagGroup);

    holeFlags.push({ holeNumber: hole.number, group: flagGroup, flagMesh, pinPos: new THREE.Vector3(px, py, pz) });
  }

  // -------------------------------------------------------------------------
  // 4. Real Covered Bremen Driving Range Pavilion (skipped if already mounted permanently by realSiteElements.js)
  // -------------------------------------------------------------------------
  if (!hasPermanentDrivingRange) {
  const rangeGroup = new THREE.Group();
  rangeGroup.name = 'Bremen Galopprennbahn Covered Driving Range';
  const [rcx, rcz] = DRIVING_RANGE.shelterCenter;
  const rcy = sampleTerrainHeight(rcx, rcz);
  rangeGroup.position.set(rcx, rcy, rcz);
  rangeGroup.rotation.y = THREE.MathUtils.degToRad(DRIVING_RANGE.shelterYawDeg);

  const rangeWoodMat = new THREE.MeshStandardNodeMaterial({ color: 0x62503e, roughness: 0.88 });
  const rangeRoofMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xd9e1df,
    roughness: 0.34,
    metalness: 0.08,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
  });
  const rangeMatTurf = new THREE.MeshStandardNodeMaterial({ color: 0x264b24, roughness: 0.86 });
  const rangeSteelMat = new THREE.MeshStandardNodeMaterial({ color: 0xcfd4d0, roughness: 0.45, metalness: 0.55 });

  const sLen = DRIVING_RANGE.shelterLength;
  const sDep = DRIVING_RANGE.shelterDepth;
  // Concrete tee slab floor
  const slab = new THREE.Mesh(new THREE.BoxGeometry(sDep, 0.22, sLen), new THREE.MeshStandardNodeMaterial({ color: 0x8f928d, roughness: 0.92 }));
  slab.position.set(0, 0.11, 0);
  slab.receiveShadow = true;
  rangeGroup.add(slab);

  // Sloped translucent white polycarbonate roof (matches the bright white roof strip in 2025 DOP10!)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(sDep + 1.4, 0.14, sLen + 0.8), rangeRoofMat);
  roof.position.set(0.3, 3.65, 0);
  roof.rotation.z = -0.11;
  roof.castShadow = true;
  rangeGroup.add(roof);

  // Back wall + 18 individual driving bay dividers + hitting mats
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.1, sLen), rangeWoodMat);
  backWall.position.set(-sDep * 0.48, 1.65, 0);
  backWall.castShadow = true;
  rangeGroup.add(backWall);

  const bayCount = 16;
  const baySpacing = sLen / bayCount;
  for (let i = 0; i <= bayCount; i++) {
    const bz = -sLen * 0.5 + i * baySpacing;
    // Front & back posts
    const fPost = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.85, 0.14), rangeSteelMat);
    fPost.position.set(sDep * 0.45, 1.92, bz);
    fPost.castShadow = true;
    rangeGroup.add(fPost);

    const rafter = new THREE.Mesh(new THREE.BoxGeometry(sDep + 1.2, 0.14, 0.12), rangeSteelMat);
    rafter.position.set(0.2, 3.52, bz);
    rafter.rotation.z = -0.11;
    rangeGroup.add(rafter);

    if (i < bayCount) {
      // Low bay divider + synthetic hitting mat
      const div = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.95, 0.08), rangeWoodMat);
      div.position.set(0.4, 0.65, bz);
      rangeGroup.add(div);

      const matMesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.04, 1.5), rangeMatTurf);
      matMesh.position.set(1.6, 0.24, bz + baySpacing * 0.5);
      rangeGroup.add(matMesh);
    }
  }
  courseGroup.add(rangeGroup);
  }

  // Driving Range Distance Target Flags (50 m / 100 m / 150 m / 200 m)
  const rangeFlagColors = ['#3c8d64', '#d8a642', '#cc5a3b', '#3a6f9c'];
  DRIVING_RANGE.targets.forEach((tgt, idx) => {
    const [tx, tz] = tgt.pos;
    const ty = sampleTerrainHeight(tx, tz);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 3.1, 24),
      new THREE.MeshBasicMaterial({ color: rangeFlagColors[idx], side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(tx, ty + 0.05, tz);
    courseGroup.add(ring);

    const fg = new THREE.Group();
    fg.position.set(tx, ty + 0.02, tz);
    const st = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 2.5, 8), poleMat);
    st.position.y = 1.25;
    fg.add(st);
    const fl = new THREE.Mesh(flagPlaneGeo, createWindFlagMaterial(createFlagTexture(tgt.distM, rangeFlagColors[idx], '#ffffff')));
    fl.position.set(0, 2.25, 0);
    fg.add(fl);
    courseGroup.add(fg);
    holeFlags.push({ holeNumber: -1, group: fg, flagMesh: fl, pinPos: new THREE.Vector3(tx, ty, tz) });
  });

  // -------------------------------------------------------------------------
  // 5. Active Gameplay Overlay Visuals (Ball, Broadcast Tracer, Aim Arc,
  //    PGA Green-Reading Slope-Bead Grid, Animated Club, Impact Particles)
  // -------------------------------------------------------------------------
  const gameplayGroup = new THREE.Group();
  gameplayGroup.name = 'Active Golf Gameplay Visuals';
  gameplayGroup.visible = false;
  scene.add(gameplayGroup);

  // High-visibility dimpled urethane golf ball (with real spin alignment stripe & dimple normal map!)
  const ballTex = createGolfBallTextures();
  const ballMat = new THREE.MeshStandardNodeMaterial({
    map: ballTex.albedo,
    normalMap: ballTex.normal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    emissive: 0x262824,
    emissiveIntensity: 0.14,
    roughness: 0.22,
    metalness: 0.04,
  });
  const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.030, 22, 16), ballMat);
  ballMesh.castShadow = true;
  gameplayGroup.add(ballMesh);

  // Authentic wooden golf tee beneath the ball on tee shots
  const teePegMat = new THREE.MeshStandardNodeMaterial({ color: 0xe6d7b8, roughness: 0.65 });
  const teePegMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.004, 0.068, 8), teePegMat);
  teePegMesh.visible = false;
  gameplayGroup.add(teePegMesh);

  const ballShadowMat = new THREE.MeshBasicMaterial({ color: 0x050806, transparent: true, opacity: 0.5, depthWrite: false });
  const ballShadowMesh = new THREE.Mesh(new THREE.CircleGeometry(0.075, 14), ballShadowMat);
  ballShadowMesh.rotation.x = -Math.PI / 2;
  gameplayGroup.add(ballShadowMesh);

  // Sleek Broadcast Shot Tracer (subtle thin comet stream that stays clean in close follow-cam)
  const maxTracerDots = 140;
  const tracerDotGeo = new THREE.SphereGeometry(0.042, 8, 6);
  const tracerDotMat = new THREE.MeshBasicMaterial({ color: 0xffe599, transparent: true, opacity: 0.48 });
  const tracerInst = new THREE.InstancedMesh(tracerDotGeo, tracerDotMat, maxTracerDots);
  tracerInst.count = 0;
  tracerInst.frustumCulled = false;
  gameplayGroup.add(tracerInst);

  // Refined 3D Predictive Aim Arc (clean small beads + subtle ground landing reticle)
  const maxAimDots = 44;
  const aimDotGeo = new THREE.SphereGeometry(0.055, 8, 6);
  const aimDotMat = new THREE.MeshBasicMaterial({ color: 0xf7e3a1, transparent: true, opacity: 0.72 });
  const aimInst = new THREE.InstancedMesh(aimDotGeo, aimDotMat, maxAimDots);
  aimInst.count = 0;
  aimInst.frustumCulled = false;
  gameplayGroup.add(aimInst);

  const reticleGroup = new THREE.Group();
  const retOuter = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.56, 32),
    new THREE.MeshBasicMaterial({ color: 0xe9d59c, side: THREE.DoubleSide, transparent: true, opacity: 0.78, depthWrite: false })
  );
  retOuter.rotation.x = -Math.PI / 2;
  const retInner = new THREE.Mesh(
    new THREE.CircleGeometry(0.16, 16),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false })
  );
  retInner.rotation.x = -Math.PI / 2;
  reticleGroup.add(retOuter, retInner);
  gameplayGroup.add(reticleGroup);

  // Animated 3D Golf Club (pivots around golfer's shoulder/hands above the ball!)
  const clubPivot = new THREE.Group();
  const shaftMat = new THREE.MeshStandardNodeMaterial({ color: 0x2a2f32, roughness: 0.25, metalness: 0.82 });
  const gripMat = new THREE.MeshStandardNodeMaterial({ color: 0x161818, roughness: 0.9 });
  const headMat = new THREE.MeshStandardNodeMaterial({ color: 0xd8dce0, roughness: 0.22, metalness: 0.88 });

  const clubArm = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.011, 1.06, 8), shaftMat);
  shaft.position.y = -0.53;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.013, 0.26, 8), gripMat);
  grip.position.y = -0.13;
  const clubHead = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.055, 0.048), headMat);
  clubHead.position.set(0.045, -1.06, 0);
  clubArm.add(shaft, grip, clubHead);
  clubPivot.add(clubArm);
  gameplayGroup.add(clubPivot);

  // PGA-Style Green-Reading Animated Slope-Bead Grid!
  const greenGridGroup = new THREE.Group();
  greenGridGroup.visible = false;
  const gridN = 9;
  const gridSpacing = 1.45;
  const gridLineVerts = new Float32Array((gridN * (gridN - 1) * 2 * 2) * 3);
  const gridLineGeo = new THREE.BufferGeometry();
  gridLineGeo.setAttribute('position', new THREE.BufferAttribute(gridLineVerts, 3));
  const gridLineMesh = new THREE.LineSegments(
    gridLineGeo,
    new THREE.LineBasicMaterial({ color: 0xcbe3cf, transparent: true, opacity: 0.34, depthWrite: false })
  );
  greenGridGroup.add(gridLineMesh);

  // Flowing luminous beads sliding along each grid segment in the exact downhill DGM1 break direction!
  const beadCount = gridN * gridN;
  const beadGeo = new THREE.SphereGeometry(0.042, 8, 6);
  const beadMat = new THREE.MeshBasicMaterial({ color: 0xf4df8c, transparent: true, opacity: 0.88 });
  const beadInst = new THREE.InstancedMesh(beadGeo, beadMat, beadCount);
  greenGridGroup.add(beadInst);
  gameplayGroup.add(greenGridGroup);

  const slopeCells = [];
  let lastGridCenterX = 99999;
  let lastGridCenterZ = 99999;
  const tmpNrm = new THREE.Vector3();
  const tmpDummy = new THREE.Object3D();

  function refreshGreenGrid(centerX, centerZ) {
    if (Math.hypot(centerX - lastGridCenterX, centerZ - lastGridCenterZ) < 0.8) return;
    lastGridCenterX = centerX;
    lastGridCenterZ = centerZ;
    slopeCells.length = 0;

    const half = ((gridN - 1) * gridSpacing) * 0.5;
    const pts = [];
    for (let j = 0; j < gridN; j++) {
      for (let i = 0; i < gridN; i++) {
        const wx = centerX - half + i * gridSpacing;
        const wz = centerZ - half + j * gridSpacing;
        const wy = sampleTerrainHeight(wx, wz) + 0.06;
        pts.push([wx, wy, wz]);
        sampleTerrainNormal(sampleTerrainHeight, wx, wz, 0.45, tmpNrm);
        // Downhill slope vector in XZ
        slopeCells.push({
          x: wx,
          z: wz,
          sx: tmpNrm.x,
          sz: tmpNrm.z,
          slopeMag: Math.hypot(tmpNrm.x, tmpNrm.z),
          phase: (i * 0.31 + j * 0.57) % 1,
        });
      }
    }

    let ptr = 0;
    for (let j = 0; j < gridN; j++) {
      for (let i = 0; i < gridN - 1; i++) {
        const a = pts[j * gridN + i];
        const b = pts[j * gridN + i + 1];
        gridLineVerts[ptr++] = a[0]; gridLineVerts[ptr++] = a[1]; gridLineVerts[ptr++] = a[2];
        gridLineVerts[ptr++] = b[0]; gridLineVerts[ptr++] = b[1]; gridLineVerts[ptr++] = b[2];
      }
    }
    for (let j = 0; j < gridN - 1; j++) {
      for (let i = 0; i < gridN; i++) {
        const a = pts[j * gridN + i];
        const b = pts[(j + 1) * gridN + i];
        gridLineVerts[ptr++] = a[0]; gridLineVerts[ptr++] = a[1]; gridLineVerts[ptr++] = a[2];
        gridLineVerts[ptr++] = b[0]; gridLineVerts[ptr++] = b[1]; gridLineVerts[ptr++] = b[2];
      }
    }
    gridLineGeo.attributes.position.needsUpdate = true;
  }

  // Impact Particle Bursts (turf divot blades, bunker sand puffs, water splash droplets!)
  const maxParticles = 72;
  const pGeo = new THREE.BoxGeometry(0.055, 0.055, 0.055);
  const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
  const particleInst = new THREE.InstancedMesh(pGeo, pMat, maxParticles);
  particleInst.count = 0;
  particleInst.visible = false;
  particleInst.frustumCulled = false;
  gameplayGroup.add(particleInst);

  const _colWater = new THREE.Color(0xcce6f2);
  const _colBunker = new THREE.Color(0xe8d4a6);
  const _colTurf = new THREE.Color(0x527d38);
  const _colDew = new THREE.Color(0xdceef2);
  for (let i = 0; i < maxParticles; i++) {
    particleInst.setColorAt(i, _colTurf);
  }
  if (particleInst.instanceColor) particleInst.instanceColor.needsUpdate = true;

  const particlePool = Array.from({ length: maxParticles }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 1,
    color: _colTurf,
  }));
  let particleCursor = 0;

  function allocParticle(x, y, z, vx, vy, vz, life, maxLife, color) {
    const slot = particlePool[particleCursor];
    particleCursor = (particleCursor + 1) % maxParticles;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.life = life;
    slot.maxLife = maxLife;
    slot.color = color;
  }

  function spawnBurst(pos, kind = 'turf', count = 22) {
    const col = kind === 'water' ? _colWater : kind === 'bunker' ? _colBunker : _colTurf;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (kind === 'water' ? 3.2 : 2.1) + Math.random() * 4.2;
      const up = (kind === 'water' ? 4.4 : 2.5) + Math.random() * 3.8;
      allocParticle(
        pos.x,
        pos.y + 0.05,
        pos.z,
        Math.cos(ang) * spd,
        up,
        Math.sin(ang) * spd,
        0.45 + Math.random() * 0.45,
        0.9,
        col
      );
    }
  }

  function spawnRollSpray(pos, vel, lie = 'fairway', wetness = 0.2) {
    // Fine turf clippings & morning dew droplets flicked backward off the spinning golf ball!
    const isWet = wetness > 0.35 && Math.random() < 0.55;
    const col = lie === 'bunker' ? _colBunker : isWet ? _colDew : _colTurf;
    const hSpd = Math.hypot(vel.x, vel.z) || 1;
    const bx = -vel.x / hSpd;
    const bz = -vel.z / hSpd;
    const count = lie === 'rough' ? 5 : 3;
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.4;
      allocParticle(
        pos.x + (Math.random() - 0.5) * 0.08,
        pos.y + 0.02,
        pos.z + (Math.random() - 0.5) * 0.08,
        bx * (0.8 + Math.random() * 1.4) + -bz * spread,
        0.8 + Math.random() * 1.5,
        bz * (0.8 + Math.random() * 1.4) + bx * spread,
        0.22 + Math.random() * 0.22,
        0.45,
        col
      );
    }
  }

  function updateFromWeather(state) {
    uWindDir.value.copy(state.windVector);
    uWindSpeed.value = state.windStrength;
    uWetness.value = state.wetness;
    uSpringMix.value = state.seasonBlend?.spring ?? 0;
    uAutumnMix.value = state.seasonBlend?.autumn ?? 0;
    uSnowCover.value = state.snowCover ?? 0;
    // Align every flag pennant smoothly downwind with the real Bremen meteorological wind direction!
    const windYaw = -Math.atan2(state.windVector.y, state.windVector.x);
    for (const f of holeFlags) {
      f.flagMesh.rotation.y = windYaw;
    }
  }

  function updateVisuals({
    delta,
    nowSec,
    isGolfMode,
    ballPos,
    ballQuat,
    isRolling,
    showTeePeg,
    cameraPos,
    trailPoints,
    aimArc,
    showAim,
    showGreenGrid,
    greenGridCenter,
    activeHoleNum,
    clubAngleRad,
    aimYawRad,
    isPutter,
    showClub,
  }) {
    gameplayGroup.visible = isGolfMode;
    if (!isGolfMode) return;

    // 1. Golf ball position + real tumbling quaternion + distance-adaptive visibility scale + tee peg + shadow
    ballMesh.position.copy(ballPos);
    if (ballQuat) ballMesh.quaternion.copy(ballQuat);
    const camDist = cameraPos ? cameraPos.distanceTo(ballPos) : 4;
    // Stay crisp & physically proportioned up close while rolling through grass; scale gently at 100+ m!
    const visScale = isRolling
      ? THREE.MathUtils.clamp(0.95 + camDist * 0.012, 0.95, 2.2)
      : THREE.MathUtils.clamp(0.95 + camDist * 0.018, 0.95, 3.8);
    ballMesh.scale.setScalar(visScale);

    const gy = sampleTerrainHeight(ballPos.x, ballPos.z);
    teePegMesh.visible = Boolean(showTeePeg);
    if (showTeePeg) {
      teePegMesh.position.set(ballPos.x, gy + 0.024, ballPos.z);
    }

    ballShadowMesh.position.set(ballPos.x, gy + 0.032, ballPos.z);
    const alt = Math.max(0, ballPos.y - gy);
    const shScale = Math.max(0.42, 1.15 - alt * 0.04);
    ballShadowMesh.scale.setScalar(shScale);
    ballShadowMat.opacity = THREE.MathUtils.clamp(0.5 - alt * 0.025, 0.06, 0.5);

    // 2. Volumetric Broadcast Shot Tracer Comet Stream (keeps immediate space around rolling ball crystal clear!)
    if (trailPoints && trailPoints.length > 1) {
      const totalPts = trailPoints.length;
      const sampleN = Math.min(maxTracerDots, totalPts);
      let outIdx = 0;
      for (let i = 0; i < sampleN; i++) {
        const srcIdx = Math.floor((i / Math.max(1, sampleN - 1)) * (totalPts - 1));
        const p = trailPoints[srcIdx];
        if (isRolling && p.distanceTo(ballPos) < 1.1) continue;
        const ageT = i / Math.max(1, sampleN - 1);
        const distScale = THREE.MathUtils.clamp(0.4 + (cameraPos ? cameraPos.distanceTo(p) * 0.013 : 0.35), 0.4, 2.0);
        tmpDummy.position.copy(p);
        tmpDummy.rotation.set(0, 0, 0);
        tmpDummy.scale.setScalar((0.32 + ageT * 0.85) * distScale * (isRolling ? 0.65 : 1.0));
        tmpDummy.updateMatrix();
        tracerInst.setMatrixAt(outIdx++, tmpDummy.matrix);
      }
      tracerInst.count = outIdx;
      tracerInst.instanceMatrix.needsUpdate = true;
      tracerInst.visible = outIdx > 0;
    } else {
      tracerInst.visible = false;
    }

    // 3. Volumetric Predictive 3D Aim Arc + Pulsing Ground Reticle
    if (showAim && aimArc?.points?.length > 1) {
      const pts = aimArc.points;
      const sampleN = Math.min(maxAimDots, pts.length);
      for (let i = 0; i < sampleN; i++) {
        const srcIdx = Math.floor((i / Math.max(1, sampleN - 1)) * (pts.length - 1));
        const p = pts[srcIdx];
        const t = i / Math.max(1, sampleN - 1);
        const distScale = THREE.MathUtils.clamp(0.35 + (cameraPos ? cameraPos.distanceTo(p) * 0.014 : 0.35), 0.35, 2.4);
        tmpDummy.position.copy(p);
        tmpDummy.rotation.set(0, 0, 0);
        // Subtle animated flow pulse moving forward along the trajectory arc!
        const pulse = 0.8 + 0.3 * Math.sin(t * 18 - nowSec * 5.0);
        tmpDummy.scale.setScalar((0.45 + Math.sin(t * Math.PI) * 0.65) * distScale * pulse);
        tmpDummy.updateMatrix();
        aimInst.setMatrixAt(i, tmpDummy.matrix);
      }
      aimInst.count = sampleN;
      aimInst.instanceMatrix.needsUpdate = true;
      aimInst.visible = true;

      if (aimArc.landing) {
        reticleGroup.visible = true;
        reticleGroup.position.set(aimArc.landing.x, sampleTerrainHeight(aimArc.landing.x, aimArc.landing.z) + 0.06, aimArc.landing.z);
        const pulse = 0.92 + Math.sin(nowSec * 3.8) * 0.1;
        retOuter.scale.setScalar(pulse);
      }
    } else {
      aimInst.visible = false;
      reticleGroup.visible = false;
    }

    // 4. Animated 3D Golf Club positioned neatly beside the ball along aim line
    clubPivot.visible = showClub;
    if (showClub) {
      const fwdX = Math.cos(aimYawRad);
      const fwdZ = Math.sin(aimYawRad);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      clubPivot.position.set(ballPos.x + rightX * 0.42, ballPos.y + 1.06, ballPos.z + rightZ * 0.42);
      clubPivot.rotation.set(0, -aimYawRad, 0);
      // Swing arc rotates smoothly backward (+Z) on backswing and whips forward (-Z) through impact!
      clubArm.rotation.set(0.28, 0, clubAngleRad);
      clubHead.scale.set(isPutter ? 1.15 : 1.0, isPutter ? 0.65 : 1.0, isPutter ? 0.6 : 1.35);
    }

    // 5. Pull active hole's flagstick slightly when putting close (< 5.5 m) so pin never blocks putts
    for (const f of holeFlags) {
      if (f.holeNumber === activeHoleNum) {
        const d = Math.hypot(ballPos.x - f.pinPos.x, ballPos.z - f.pinPos.z);
        f.group.visible = d > 4.2;
      } else {
        f.group.visible = true;
      }
    }

    // 6. Green-reading animated downhill slope-bead contour grid!
    greenGridGroup.visible = Boolean(showGreenGrid && greenGridCenter);
    if (greenGridGroup.visible) {
      refreshGreenGrid(greenGridCenter.x, greenGridCenter.z);
      for (let i = 0; i < slopeCells.length; i++) {
        const cell = slopeCells[i];
        const speed = 0.25 + Math.min(2.2, cell.slopeMag * 28.0);
        const t = (cell.phase + nowSec * speed) % 1;
        const dirLen = Math.max(0.001, cell.slopeMag);
        const travel = Math.min(0.65, cell.slopeMag * 12.0) * (t - 0.5);
        const bx = cell.x + (cell.sx / dirLen) * travel;
        const bz = cell.z + (cell.sz / dirLen) * travel;
        const by = sampleTerrainHeight(bx, bz) + 0.085;
        const fade = Math.sin(t * Math.PI);
        tmpDummy.position.set(bx, by, bz);
        tmpDummy.scale.setScalar(0.55 + fade * 0.85);
        tmpDummy.updateMatrix();
        beadInst.setMatrixAt(i, tmpDummy.matrix);
      }
      beadInst.instanceMatrix.needsUpdate = true;
    }

    // 7. Update impact burst particles
    let alive = 0;
    for (let i = 0; i < maxParticles; i++) {
      const p = particlePool[i];
      if (!p.active) continue;
      p.life -= delta;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vy -= 11.5 * delta;
      p.x += p.vx * delta;
      p.y += p.vy * delta;
      p.z += p.vz * delta;
      tmpDummy.position.set(p.x, p.y, p.z);
      tmpDummy.rotation.set(p.life * 6, p.life * 4, 0);
      tmpDummy.scale.setScalar(Math.max(0.15, (p.life / p.maxLife) * 1.1));
      tmpDummy.updateMatrix();
      particleInst.setMatrixAt(alive, tmpDummy.matrix);
      particleInst.setColorAt(alive, p.color);
      alive++;
    }
    particleInst.count = alive;
    particleInst.visible = alive > 0;
    if (alive > 0) {
      particleInst.instanceMatrix.needsUpdate = true;
      if (particleInst.instanceColor) particleInst.instanceColor.needsUpdate = true;
    }
  }

  return {
    courseGroup,
    gameplayGroup,
    spawnBurst,
    spawnRollSpray,
    updateFromWeather,
    updateVisuals,
  };
}
