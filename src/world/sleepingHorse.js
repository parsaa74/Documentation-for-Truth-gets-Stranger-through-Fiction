import * as THREE from 'three/webgpu';
import {
  Fn,
  positionLocal,
  positionWorld,
  modelWorldMatrix,
  normalViewGeometry,
  uv,
  uniform,
  texture,
  attribute,
  mix,
  clamp,
  smoothstep,
  sin,
  dot,
  floor,
  fract,
  vec2,
  vec3,
  vec4,
  float,
  pow,
  length,
  max,
  min,
  normalize,
  time,
  cameraPosition,
} from 'three/tsl';
import { GROUND_DEPTH, GROUND_WIDTH, TOWER_ROTATION, seededRandom, towerLocalToWorld } from '../config/site.js';
import { loadCachedGltf } from './gltfAssets.js';

/**
 * Curved multi-blade botanical meadow tuft for the parted contact ring hugging the
 * resting horse's flank, belly, hooves, neck, and jaw. Smooth sky-up normals prevent
 * harsh dark backface flipping.
 */
function createPartedMeadowTuftGeometry(bladeCount = 6) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const bladeSeeds = [];
  const indices = [];
  let vOff = 0;

  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI * 2 + seededRandom(b, 811) * 0.72;
    const rad = Math.pow(seededRandom(b, 812), 0.65) * 0.13;
    const bx = Math.cos(angle) * rad;
    const bz = Math.sin(angle) * rad;
    // Bias individual blades gently toward local +Z (outward away from horse) with natural spread
    const yaw = (seededRandom(b, 813) - 0.5) * 1.45;
    const h = THREE.MathUtils.lerp(0.14, 0.30, seededRandom(b, 814));
    const baseW = THREE.MathUtils.lerp(0.013, 0.022, seededRandom(b, 815));
    const lean = h * THREE.MathUtils.lerp(0.58, 1.08, seededRandom(b, 816));
    const bSeed = seededRandom(b, 817);

    const sideX = Math.cos(yaw);
    const sideZ = -Math.sin(yaw);
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);

    // Base (t = 0)
    positions.push(bx - sideX * baseW * 0.5, 0, bz - sideZ * baseW * 0.5);
    normals.push(0, 1, 0);
    uvs.push(0, 0);
    bladeSeeds.push(bSeed);

    positions.push(bx + sideX * baseW * 0.5, 0, bz + sideZ * baseW * 0.5);
    normals.push(0, 1, 0);
    uvs.push(1, 0);
    bladeSeeds.push(bSeed);

    // Mid (t = 0.52)
    const midW = baseW * 0.52;
    const mx = bx + fwdX * lean * 0.38;
    const mz = bz + fwdZ * lean * 0.38;
    const my = h * 0.58;
    positions.push(mx - sideX * midW * 0.5, my, mz - sideZ * midW * 0.5);
    normals.push(fwdX * 0.15, 0.99, fwdZ * 0.15);
    uvs.push(0, 0.52);
    bladeSeeds.push(bSeed);

    positions.push(mx + sideX * midW * 0.5, my, mz + sideZ * midW * 0.5);
    normals.push(fwdX * 0.15, 0.99, fwdZ * 0.15);
    uvs.push(1, 0.52);
    bladeSeeds.push(bSeed);

    // Gracefully arched pointed tip (t = 1.0)
    const tx = bx + fwdX * lean;
    const tz = bz + fwdZ * lean;
    positions.push(tx, h * 0.88, tz);
    normals.push(fwdX * 0.26, 0.96, fwdZ * 0.26);
    uvs.push(0.5, 1.0);
    bladeSeeds.push(bSeed);

    indices.push(vOff, vOff + 1, vOff + 2, vOff + 1, vOff + 3, vOff + 2, vOff + 2, vOff + 3, vOff + 4);
    vOff += 5;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aBladeSeed', new THREE.Float32BufferAttribute(bladeSeeds, 1));
  geom.setIndex(indices);
  return geom;
}

/**
 * Paint a 512x512 multi-lobe anatomical contact AO + compressed meadow-turf & damp-earth
 * nest texture aligned 1:1 with the horse's local XZ footprint (lx in [-W/2, W/2], lz in [-H/2, H/2]).
 */
function createAnatomicalContactNestTexture(planeW, planeH) {
  const res = 512;
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, res, res);

  const toPxX = (lx) => ((lx + planeW * 0.5) / planeW) * res;
  const toPxY = (lz) => ((lz + planeH * 0.5) / planeH) * res;
  const sx = res / planeW;
  const sy = res / planeH;

  function drawLobe(lx, lz, rx, rz, rotRad, stops) {
    ctx.save();
    ctx.translate(toPxX(lx), toPxY(lz));
    ctx.rotate(rotRad);
    ctx.scale(rx * sx, rz * sy);
    const g = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1.0);
    for (const [stop, color] of stops) g.addColorStop(stop, color);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 1. Broad flattened / compressed olive-earth meadow bed pressed down by the 500 kg body
  drawLobe(-0.02, -0.04, 1.46, 1.04, 0.04, [
    [0.0, 'rgba(30, 34, 18, 0.56)'],
    [0.52, 'rgba(36, 42, 20, 0.34)'],
    [0.82, 'rgba(42, 48, 24, 0.14)'],
    [1.0, 'rgba(42, 48, 24, 0.0)'],
  ]);

  // 2. Subtle radially crushed grass blades / flattened thatch impressions around the nest
  ctx.save();
  for (let i = 0; i < 180; i++) {
    const a = seededRandom(i, 901) * Math.PI * 2;
    const rad = 0.55 + seededRandom(i, 902) * 0.68;
    const lx = Math.cos(a) * rad * 1.15;
    const lz = Math.sin(a) * rad * 0.78 - 0.05;
    const len = 0.14 + seededRandom(i, 903) * 0.24;
    const outAngle = Math.atan2(lz * 1.35, lx) + (seededRandom(i, 904) - 0.5) * 0.35;
    const alpha = (1.0 - THREE.MathUtils.smoothstep(rad, 0.85, 1.25)) * 0.22;
    ctx.strokeStyle = i % 3 === 0 ? `rgba(54, 58, 28, ${alpha.toFixed(3)})` : `rgba(18, 22, 11, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 1.6 + seededRandom(i, 905) * 2.2;
    ctx.beginPath();
    ctx.moveTo(toPxX(lx), toPxY(lz));
    ctx.lineTo(toPxX(lx + Math.cos(outAngle) * len), toPxY(lz + Math.sin(outAngle) * len));
    ctx.stroke();
  }
  ctx.restore();

  // 3. Multi-lobe anatomical deep contact AO + damp compressed loam right beneath resting body parts
  //    (glTF local coords: +X = head, -X = tail, -Z = dorsal/mane, +Z = belly/folded legs)
  const deepContact = [
    [0.0, 'rgba(8, 10, 6, 0.86)'],
    [0.48, 'rgba(13, 15, 9, 0.62)'],
    [0.78, 'rgba(20, 23, 13, 0.24)'],
    [1.0, 'rgba(20, 23, 13, 0.0)'],
  ];
  const limbContact = [
    [0.0, 'rgba(10, 11, 7, 0.78)'],
    [0.50, 'rgba(18, 19, 12, 0.48)'],
    [0.82, 'rgba(28, 29, 17, 0.16)'],
    [1.0, 'rgba(28, 29, 17, 0.0)'],
  ];

  // Ribcage & barrel (deepest weight bearing!)
  drawLobe(-0.14, -0.34, 0.62, 0.38, -0.05, deepContact);
  // Hip & rump
  drawLobe(-0.78, -0.40, 0.44, 0.36, 0.12, deepContact);
  // Shoulder & lower chest
  drawLobe(0.32, -0.28, 0.36, 0.32, -0.10, deepContact);
  // Neck & throatlatch
  drawLobe(0.66, -0.50, 0.28, 0.22, -0.24, limbContact);
  // Resting cheek, jaw & muzzle
  drawLobe(0.96, -0.42, 0.26, 0.24, 0.15, deepContact);
  // Rear hind leg & hoof extending outward (+Z)
  drawLobe(-0.90, 0.42, 0.19, 0.46, 0.08, limbContact);
  // Tucked forward hind hoof & pastern
  drawLobe(-0.20, 0.48, 0.26, 0.22, -0.22, limbContact);
  // Front legs & lower hoof pressing into turf (+X, +Z)
  drawLobe(0.46, 0.46, 0.24, 0.46, -0.28, limbContact);
  // Soft tail fan shadow behind rump
  drawLobe(-1.05, -0.46, 0.28, 0.22, 0.22, [
    [0.0, 'rgba(10, 12, 7, 0.56)'],
    [0.6, 'rgba(16, 18, 11, 0.24)'],
    [1.0, 'rgba(16, 18, 11, 0.0)'],
  ]);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build a 28x20 terrain-conforming mesh snapped vertex-by-vertex to real DGM1 height
 * (`sampleTerrainHeight(wx, wz) + 0.014`) in world space so there is zero floating or clipping.
 */
function createTerrainConformingContactNest(worldAnchor, yaw, terrainSystem, maxAniso) {
  const planeW = 3.25;
  const planeH = 2.35;
  const segX = 28;
  const segZ = 20;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  const vertCount = (segX + 1) * (segZ + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  let ptr = 0;
  let uvPtr = 0;
  for (let iz = 0; iz <= segZ; iz++) {
    const tz = iz / segZ;
    const lz = (tz - 0.5) * planeH;
    for (let ix = 0; ix <= segX; ix++) {
      const tx = ix / segX;
      const lx = (tx - 0.5) * planeW;

      const wx = worldAnchor.x + lx * cosY + lz * sinY;
      const wz = worldAnchor.z - lx * sinY + lz * cosY;
      const wy = terrainSystem.sampleTerrainHeight(wx, wz) + 0.014;

      positions[ptr] = wx;
      positions[ptr + 1] = wy;
      positions[ptr + 2] = wz;
      normals[ptr] = 0;
      normals[ptr + 1] = 1;
      normals[ptr + 2] = 0;
      ptr += 3;

      uvs[uvPtr] = tx;
      uvs[uvPtr + 1] = 1.0 - tz;
      uvPtr += 2;
    }
  }

  const stride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  const nestTex = createAnatomicalContactNestTexture(planeW, planeH);
  nestTex.anisotropy = maxAniso;

  const mat = new THREE.MeshStandardMaterial({
    map: nestTex,
    transparent: true,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.18,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'SleepingHorse_TerrainConformingContactNest';
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  return mesh;
}

/**
 * Create ~224 parted, outward-leaning Bremen meadow-grass tufts hugging the horse's
 * perimeter contour (flank, belly, hooves, neck, jaw) so tall grass nestles over the silhouette.
 */
function createPartedGrassContactRing(worldAnchor, yaw, terrainSystem) {
  const uWindDir = uniform(new THREE.Vector2(1, 0));
  const uWindStrength = uniform(0.55);
  const uWetness = uniform(0.22);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.4, -0.8));
  const uDaylight = uniform(0.7);
  const uGoldenHour = uniform(0.15);
  const uSpringMix = uniform(0.0);
  const uSummerMix = uniform(0.0);
  const uAutumnMix = uniform(0.0);
  const uWinterMix = uniform(0.0);
  const uSnowCover = uniform(0.0);
  const uFrost = uniform(0.0);

  const grassMat = new THREE.MeshStandardNodeMaterial({
    side: THREE.DoubleSide,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.20,
  });
  grassMat.normalNode = normalViewGeometry;

  // Gentle wind sway synchronized with meadow gusts
  grassMat.positionNode = Fn(() => {
    const pos = positionLocal.toVar();
    const h = clamp(uv().y, 0.0, 1.0);
    const bendWeight = pow(h, 1.65);
    const worldPos = modelWorldMatrix.mul(vec4(pos, 1.0)).xyz;
    const windPhase = dot(worldPos.xz, uWindDir.mul(0.095));
    const speed = float(1.1).add(uWindStrength.mul(1.85));
    const gust = sin(time.mul(speed).sub(windPhase)).mul(0.55).add(0.42);
    const flutter = sin(time.mul(speed.mul(1.75)).sub(windPhase.mul(2.1))).mul(0.24);
    const amp = float(0.024).add(uWindStrength.mul(0.056));
    const disp = bendWeight.mul(gust.add(flutter)).mul(amp);
    pos.x.addAssign(disp.mul(uWindDir.x));
    pos.z.addAssign(disp.mul(uWindDir.y));
    return pos;
  })();

  // RVT-matched Bremen meadow greens & dry straw tips (matches nature.js 1:1!)
  const hasRvt = Boolean(terrainSystem?.orthoTex && terrainSystem?.trackGrassTex);
  grassMat.colorNode = Fn(() => {
    const h = clamp(uv().y, 0.0, 1.0);
    const bladeSeed = attribute('aBladeSeed', 'float');
    const patchCell = floor(positionWorld.xz.mul(0.85));
    const variation = fract(sin(dot(patchCell, vec2(12.9898, 78.233))).mul(43758.5453));

    let groundMatched;
    if (hasRvt) {
      const siteUv = vec2(
        positionWorld.x.div(GROUND_WIDTH).add(0.5),
        float(1.0).sub(positionWorld.z.div(GROUND_DEPTH).add(0.5))
      ).clamp(0.004, 0.996);
      const terrainRaw = texture(terrainSystem.orthoTex, siteUv).rgb.mul(0.83);
      let seasonMul = vec3(0.84, 1.14, 0.48);
      seasonMul = mix(seasonMul, vec3(0.80, 1.28, 0.44), uSpringMix);
      seasonMul = mix(seasonMul, vec3(0.74, 1.17, 0.43), uSummerMix);
      seasonMul = mix(seasonMul, vec3(1.16, 0.94, 0.36), uAutumnMix);
      seasonMul = mix(seasonMul, vec3(0.76, 0.80, 0.66), uWinterMix);
      const baseFloor = mix(terrainRaw, terrainRaw.mul(seasonMul), 0.72);
      const grassTile = texture(terrainSystem.trackGrassTex, positionWorld.xz.mul(0.11)).rgb;
      let turfBlendTint = vec3(0.76, 0.90, 0.56);
      turfBlendTint = mix(turfBlendTint, vec3(0.74, 0.98, 0.52), uSpringMix);
      turfBlendTint = mix(turfBlendTint, vec3(1.06, 0.80, 0.42), uAutumnMix);
      turfBlendTint = mix(turfBlendTint, vec3(0.72, 0.76, 0.66), uWinterMix);
      const naturalTurf = baseFloor.mul(mix(turfBlendTint, grassTile.mul(1.52), 0.45));
      const rawGround = mix(baseFloor, naturalTurf, 0.94);
      const safeR = max(rawGround.r, mix(float(0.046), float(0.072), uAutumnMix));
      const safeG = max(rawGround.g, mix(float(0.082), float(0.068), uWinterMix));
      const safeB = min(rawGround.b, safeG.mul(mix(float(0.54), float(0.76), uWinterMix)));
      groundMatched = vec3(safeR, safeG, safeB);
    } else {
      groundMatched = vec3(0.078, 0.135, 0.046);
    }

    let tipLushGreen = groundMatched.mul(vec3(1.06, 1.26, 0.72));
    tipLushGreen = mix(tipLushGreen, groundMatched.mul(vec3(1.02, 1.38, 0.66)), uSpringMix);
    tipLushGreen = mix(tipLushGreen, groundMatched.mul(vec3(1.26, 1.02, 0.50)), uAutumnMix);
    const tipGoldenStraw = mix(
      groundMatched.mul(vec3(1.44, 1.32, 0.66)),
      groundMatched.mul(vec3(1.52, 1.04, 0.44)),
      uAutumnMix
    );
    const dryTip = clamp(
      smoothstep(0.64, 0.96, bladeSeed).mul(0.56).mul(mix(float(1.0), float(0.28), uSpringMix)).add(uAutumnMix.mul(0.45)).add(uWinterMix.mul(0.5)),
      0.0,
      0.92
    );
    const tipCol = mix(tipLushGreen, tipGoldenStraw, dryTip);

    // Deeper shaded roots hugging the horse's dark coat, sunlit tips arching outward
    const rootCol = groundMatched.mul(0.52);
    const across = float(1.0).sub(uv().x.sub(0.5).abs().mul(0.28));
    let col = mix(rootCol, tipCol, smoothstep(0.08, 0.92, h));
    col = col.mul(mix(0.82, 1.16, bladeSeed)).mul(mix(0.90, 1.10, variation)).mul(across);
    col = col.mul(mix(float(1.0), float(0.58), uWetness.mul(0.8)));

    const snowBladeMask = clamp(
      uSnowCover.mul(float(0.60).add(float(1.0).sub(h).mul(0.42))).add(uFrost.mul(h).mul(0.30)),
      0.0,
      0.92
    );
    const snowBladeCol = mix(vec3(0.66, 0.72, 0.80), vec3(0.82, 0.86, 0.92), h.mul(0.6).add(variation.mul(0.3)));
    col = mix(col, snowBladeCol, snowBladeMask);

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const backSun = pow(max(dot(viewDir.negate(), normalize(uSunDir)), 0.0), 3.4);
    let sssTint = mix(vec3(0.24, 0.30, 0.06), vec3(0.48, 0.30, 0.08), uGoldenHour);
    sssTint = mix(sssTint, vec3(0.46, 0.26, 0.06), uAutumnMix.mul(0.75));
    sssTint = mix(sssTint, vec3(0.24, 0.30, 0.38), uSnowCover.mul(0.75));
    const sss = pow(h, 1.8).mul(uDaylight).mul(float(0.026).add(backSun.mul(0.18)));
    return col.add(sssTint.mul(sss));
  })();

  grassMat.roughnessNode = Fn(() => mix(float(0.94), float(0.46), uWetness.mul(0.76)))();

  // Anatomical perimeter contour waypoints in horse local XZ (+X head, -Z dorsal, +Z belly/hooves)
  const contour = [
    [-1.16, -0.58], // tail dock / rump corner
    [-1.20, -0.28], // rear rump
    [-1.12, 0.10],  // rear thigh
    [-1.08, 0.56],  // rear hind cannon
    [-0.94, 0.86],  // rear hind hoof tip
    [-0.72, 0.80],  // between hind legs
    [-0.45, 0.66],  // hind fetlock
    [-0.18, 0.72],  // tucked hind hoof
    [0.06, 0.56],   // belly / flank bay
    [0.24, 0.64],   // elbow / upper foreleg
    [0.44, 0.88],   // front cannon
    [0.68, 0.90],   // front hoof tip
    [0.74, 0.52],   // front leg anterior
    [0.64, 0.10],   // lower chest / brisket
    [0.86, -0.08],  // throatlatch / muzzle front
    [1.14, -0.24],  // muzzle / cheek front
    [1.22, -0.52],  // poll / ears tip
    [1.00, -0.78],  // crest / upper neck
    [0.64, -0.92],  // mane crest
    [0.24, -0.90],  // withers
    [-0.24, -0.88], // mid spine
    [-0.76, -0.90], // croup / hip crest
  ];

  // Compute cumulative arc length along closed contour for uniform perimeter placement
  const segLens = [];
  let totalLen = 0;
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i];
    const b = contour[(i + 1) % contour.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segLens.push(d);
    totalLen += d;
  }

  function sampleContour(s) {
    let rem = ((s % totalLen) + totalLen) % totalLen;
    for (let i = 0; i < contour.length; i++) {
      if (rem <= segLens[i] || i === contour.length - 1) {
        const t = segLens[i] > 1e-4 ? rem / segLens[i] : 0;
        const a = contour[i];
        const b = contour[(i + 1) % contour.length];
        const lx = a[0] + (b[0] - a[0]) * t;
        const lz = a[1] + (b[1] - a[1]) * t;
        // Outward normal from closed CCW-ish contour (verify sign against center (0, -0.15))
        let nx = b[1] - a[1];
        let nz = -(b[0] - a[0]);
        const nLen = Math.hypot(nx, nz) || 1;
        nx /= nLen;
        nz /= nLen;
        if (nx * lx + nz * (lz + 0.15) < 0) {
          nx = -nx;
          nz = -nz;
        }
        return { lx, lz, nx, nz };
      }
      rem -= segLens[i];
    }
    return { lx: 0, lz: 0.8, nx: 0, nz: 1 };
  }

  const tuftCount = 224;
  const tuftGeo = createPartedMeadowTuftGeometry(6);
  const inst = new THREE.InstancedMesh(tuftGeo, grassMat, tuftCount);
  inst.name = 'SleepingHorse_PartedGrassContactRing';
  inst.receiveShadow = true;
  inst.frustumCulled = false;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);
  const outAxis = new THREE.Vector3();
  const qYaw = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion();

  for (let i = 0; i < tuftCount; i++) {
    // 2 concentric hugging bands: inner silhouette-overlapping ring (136 tufts) + outer parted rim (88 tufts)
    const isInner = i < 136;
    const bandIdx = isInner ? i : i - 136;
    const bandTotal = isInner ? 136 : tuftCount - 136;
    const s = ((bandIdx + seededRandom(i, 701) * 0.85) / bandTotal) * totalLen;
    const pt = sampleContour(s);

    // Inner tufts tuck tightly right against the coat edge (0.00..0.14m out), outer rim hugs 0.14..0.38m out
    const radialOff = isInner
      ? -0.02 + seededRandom(i, 702) * 0.16
      : 0.15 + seededRandom(i, 702) * 0.25;
    const lx = pt.lx + pt.nx * radialOff;
    const lz = pt.lz + pt.nz * radialOff;

    const wx = worldAnchor.x + lx * cosY + lz * sinY;
    const wz = worldAnchor.z - lx * sinY + lz * cosY;
    const wy = terrainSystem.sampleTerrainHeight(wx, wz) - 0.016;

    // Outward world direction away from resting horse
    const outWx = pt.nx * cosY + pt.nz * sinY;
    const outWz = -pt.nx * sinY + pt.nz * cosY;
    const outYaw = Math.atan2(outWx, outWz) + (seededRandom(i, 703) - 0.5) * 0.48;

    // Lean outward away from the coat (inner ring pushed slightly flatter by the horse's mass!)
    const tiltRad = isInner
      ? THREE.MathUtils.lerp(0.32, 0.68, seededRandom(i, 704))
      : THREE.MathUtils.lerp(0.18, 0.44, seededRandom(i, 704));

    qYaw.setFromAxisAngle(upVec, outYaw);
    outAxis.set(Math.cos(outYaw), 0, -Math.sin(outYaw));
    qTilt.setFromAxisAngle(outAxis, tiltRad);

    dummy.position.set(wx, wy, wz);
    dummy.quaternion.copy(qTilt).multiply(qYaw);

    // Slightly taller feathery blades around the camera-facing belly/legs & rump silhouette!
    const isCameraSide = lz > -0.15;
    const scW = 0.85 + seededRandom(i, 705) * 0.55;
    const scH =
      (isInner ? 0.92 : 1.08) *
      (isCameraSide ? 1.08 : 0.96) *
      (0.76 + seededRandom(i, 706) * 0.64);
    dummy.scale.set(scW, scH, scW);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;

  return {
    mesh: inst,
    updateWeather(weatherState) {
      if (!weatherState) return;
      if (weatherState.windVector) uWindDir.value.copy(weatherState.windVector);
      if (weatherState.windStrength != null) {
        uWindStrength.value = weatherState.windStrength;
      } else if (weatherState.windSpeedKmh != null) {
        uWindStrength.value = Math.min(1.5, weatherState.windSpeedKmh / 24);
      }
      if (weatherState.wetness != null) uWetness.value = weatherState.wetness;
      if (weatherState.sunDirection) uSunDir.value.copy(weatherState.sunDirection);
      if (weatherState.daylight != null) uDaylight.value = weatherState.daylight;
      if (weatherState.goldenHour != null) {
        uGoldenHour.value = THREE.MathUtils.clamp(
          weatherState.goldenHour * (1 - (weatherState.cloud ?? 0) * 0.65),
          0,
          1
        );
      }
      uSpringMix.value = weatherState.seasonBlend?.spring ?? 0;
      uSummerMix.value = weatherState.seasonBlend?.summer ?? 0;
      uAutumnMix.value = weatherState.seasonBlend?.autumn ?? 0;
      uWinterMix.value = weatherState.seasonBlend?.winter ?? 0;
      uSnowCover.value = weatherState.snowCover ?? 0;
      uFrost.value = weatherState.frostAmount ?? 0;
    },
  };
}

/**
 * Loads the calm sleeping photorealistic thoroughbred (`assets/models/sleeping-horse.glb`),
 * composed in quiet lateral recumbency nestled deeply into the sunlit Bremen meadow grass
 * as a living, gently breathing homage to Steve McQueen's "Running Thunder" (2007).
 */
export function createSleepingHorseSystem(scene, terrainSystem, renderer = null) {
  const root = new THREE.Group();
  root.name = 'Calm sleeping black horse (Running Thunder opening tableau)';
  scene.add(root);

  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() || 8;

  // Place on a wide-open, unobstructed sunlit infield meadow patch well inside the inner rail
  // so the background behind the sleeping horse is pure swaying meadow, distant trees & sky!
  const worldAnchor = towerLocalToWorld(32.0, 0, -74.0);
  const groundY = terrainSystem.sampleTerrainHeight(worldAnchor.x, worldAnchor.z);

  // Align horse gently angled across the right-center foreground of the opening composition
  const yaw = TOWER_ROTATION + 0.16;
  // Settle flush / slightly nestled into the compressed turf bed (never floating!)
  root.position.set(worldAnchor.x, groundY - 0.01, worldAnchor.z);

  // Conform sleeping horse smoothly to the real surveyed DGM1 meadow slope
  const fwdX = Math.cos(yaw);
  const fwdZ = -Math.sin(yaw);
  const sideX = Math.sin(yaw);
  const sideZ = Math.cos(yaw);
  const hHead = terrainSystem.sampleTerrainHeight(worldAnchor.x + fwdX * 1.0, worldAnchor.z + fwdZ * 1.0);
  const hTail = terrainSystem.sampleTerrainHeight(worldAnchor.x - fwdX * 1.0, worldAnchor.z - fwdZ * 1.0);
  const hBack = terrainSystem.sampleTerrainHeight(worldAnchor.x - sideX * 0.8, worldAnchor.z - sideZ * 0.8);
  const hBelly = terrainSystem.sampleTerrainHeight(worldAnchor.x + sideX * 0.8, worldAnchor.z + sideZ * 0.8);
  const slopeAlongSpine = Math.atan2(hHead - hTail, 2.0);
  const slopeAcrossFlank = Math.atan2(hBack - hBelly, 1.6);

  root.rotation.order = 'YXZ';
  root.rotation.set(-slopeAcrossFlank * 0.85, yaw, slopeAlongSpine * 0.85);

  // Terrain-conforming subdivided anatomical contact nest (28x20 snapped vertex-by-vertex to DGM1 terrain)
  const contactNest = createTerrainConformingContactNest(worldAnchor, yaw, terrainSystem, maxAniso);
  scene.add(contactNest);

  // Lush parted meadow-grass contact ring (~224 curved tufts hugging flank, belly, hooves, neck & jaw)
  const partedGrassRing = createPartedGrassContactRing(worldAnchor, yaw, terrainSystem);
  scene.add(partedGrassRing.mesh);

  const morphMeshes = [];
  let loaded = false;

  loadCachedGltf('./assets/models/sleeping-horse.glb')
    .then((gltf) => {
      const model = gltf.scene;
      model.name = 'SleepingHorse_GLB';
      model.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;

        if (obj.morphTargetDictionary && obj.morphTargetInfluences) {
          morphMeshes.push({
            mesh: obj,
            iBreath: obj.morphTargetDictionary.BreathInhale ?? -1,
            iEar: obj.morphTargetDictionary.EarFlick ?? -1,
            iTail: obj.morphTargetDictionary.TailRelax ?? -1,
          });
        }

        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          if (m.map) m.map.anisotropy = maxAniso;
          if (m.normalMap) m.normalMap.anisotropy = maxAniso;
          if (m.roughnessMap) m.roughnessMap.anisotropy = maxAniso;
          const n = (m.name || '').toLowerCase();
          if (n.includes('hair')) {
            m.side = THREE.DoubleSide;
            m.transparent = false;
            m.alphaTest = 0.28;
            m.depthWrite = true;
            m.roughness = 0.50;
            m.metalness = 0.0;
            m.envMapIntensity = 0.62;
          } else if (n.includes('body')) {
            // Preserve baked anatomical roughnessMap (sleek brushed coat / velvet muzzle / matte dusty underside / satin hooves)
            m.roughness = 1.0;
            m.metalness = 0.0;
            m.envMapIntensity = 0.72;
            if (m.normalScale) m.normalScale.set(0.85, 0.85);
          } else if (n.includes('eye')) {
            m.roughness = 0.08;
            m.metalness = 0.02;
          }
          m.needsUpdate = true;
        }
      });

      root.add(model);
      loaded = true;
    })
    .catch((err) => {
      console.error('Failed to load sleeping-horse.glb:', err);
    });

  // Subtle cold-air breath vapor rising rhythmically from the sleeping thoroughbred's muzzle in Winter / frost!
  const breathCanvas = document.createElement('canvas');
  breathCanvas.width = breathCanvas.height = 64;
  const bCtx = breathCanvas.getContext('2d');
  const bGrad = bCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
  bGrad.addColorStop(0.0, 'rgba(235, 244, 252, 0.42)');
  bGrad.addColorStop(0.55, 'rgba(220, 234, 246, 0.16)');
  bGrad.addColorStop(1.0, 'rgba(220, 234, 246, 0.0)');
  bCtx.fillStyle = bGrad;
  bCtx.fillRect(0, 0, 64, 64);
  const breathTex = new THREE.CanvasTexture(breathCanvas);

  const BREATH_COUNT = 10;
  const breathMat = new THREE.MeshBasicMaterial({
    map: breathTex,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const breathGeo = new THREE.PlaneGeometry(0.42, 0.42);
  const breathInst = new THREE.InstancedMesh(breathGeo, breathMat, BREATH_COUNT);
  breathInst.name = 'SleepingHorse_ColdBreathVapor';
  breathInst.frustumCulled = false;
  breathInst.visible = false;
  scene.add(breathInst);

  root.updateMatrixWorld(true);
  const muzzleWorld = new THREE.Vector3(1.04, 0.25, -0.34).applyMatrix4(root.matrixWorld);
  const breathDummy = new THREE.Object3D();
  // Pre-allocated fixed-capacity ring buffer (zero per-frame allocations)
  const breathPool = Array.from({ length: BREATH_COUNT }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    maxAge: 2.3,
  }));
  let breathCursor = 0;
  let prevBreathSec = 0;
  let breathSpawnAcc = 0;

  // Organic deep-sleep animation state + subtle living sensory reflexes (ears & breath respond to visitors/sounds!)
  let nextEarTime = 6.5;
  let earStart = -10;
  let sensoryAlert = 0;

  function update(nowSec, weatherState = null, cameraPos = null, ecosystem = null) {
    partedGrassRing.updateWeather(weatherState);
    const dt = prevBreathSec > 0 ? Math.min(0.1, Math.max(0.001, nowSec - prevBreathSec)) : 0.016;
    prevBreathSec = nowSec;

    // Gentle living sensory awareness (stays peacefully resting, ears swivel & breath deepens subtly on nearby sounds)
    let targetAlert = 0;
    if (ecosystem) {
      if (ecosystem.player.active) {
        const dP = Math.hypot(ecosystem.player.x - worldAnchor.x, ecosystem.player.z - worldAnchor.z);
        if (dP < 9.5) {
          const paceBoost = ecosystem.player.sprinting ? 0.55 : 0.22;
          targetAlert = Math.max(targetAlert, THREE.MathUtils.smoothstep(9.5, 2.5, dP) * paceBoost);
        }
      }
      const stim = ecosystem.getStrongestStimulus(worldAnchor.x, worldAnchor.z, 65.0, ['bike_bell', 'car_horn', 'thunder', 'dog_woof', 'player_sprint']);
      if (stim && stim.score > 0.16) {
        targetAlert = Math.max(targetAlert, Math.min(0.95, stim.score * 0.95));
        if (nowSec - earStart > 1.6) {
          earStart = nowSec; // Immediate natural equine ear flick toward sudden sound!
        }
      }
    }
    sensoryAlert += (targetAlert - sensoryAlert) * (1 - Math.exp(-dt * (targetAlert > sensoryAlert ? 3.5 : 0.65)));

    // Slow calm equine lateral-recumbency sleep breath (~7.4 s cycle, subtly deeper when alerted)
    const cycleT = (nowSec / 7.4) % 1.0;

    // Emit gentle warm breath vapor wisps during the exhale phase when Bremen air is frosty (< 5°C)
    const coldBreath = weatherState?.coldBreath ?? 0;
    if (coldBreath > 0.14 && cycleT >= 0.48 && cycleT <= 0.86) {
      breathSpawnAcc += dt;
      if (breathSpawnAcc >= 0.34) {
        breathSpawnAcc = 0;
        const exhaleU = (cycleT - 0.48) / 0.38;
        const exhaleJet = 0.08 + 0.12 * Math.sin(exhaleU * Math.PI) + sensoryAlert * 0.06;
        const wVec = weatherState?.windVector;
        const wStr = weatherState?.windStrength ?? 0.35;
        const slot = breathPool[breathCursor];
        breathCursor = (breathCursor + 1) % BREATH_COUNT;
        slot.active = true;
        slot.x = muzzleWorld.x + (Math.random() - 0.5) * 0.05;
        slot.y = muzzleWorld.y;
        slot.z = muzzleWorld.z + (Math.random() - 0.5) * 0.05;
        slot.vx = (wVec ? wVec.x * wStr * 0.35 : 0.08) + fwdX * exhaleJet + (Math.random() - 0.5) * 0.05;
        slot.vy = 0.16 + Math.random() * 0.08;
        slot.vz = (wVec ? wVec.y * wStr * 0.35 : 0.04) + fwdZ * exhaleJet + (Math.random() - 0.5) * 0.05;
        slot.age = 0;
        slot.maxAge = 2.0 + Math.random() * 0.6;
      }
    }
    let aliveBreath = 0;
    for (let i = 0; i < BREATH_COUNT; i++) {
      const p = breathPool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge || coldBreath <= 0.12) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.exp(-dt * 0.9);
      p.vz *= Math.exp(-dt * 0.9);
      p.vy *= Math.exp(-dt * 0.65);
      const u = p.age / p.maxAge;
      const sc = (0.32 + u * 1.45) * Math.sin(u * Math.PI);
      breathDummy.position.set(p.x, p.y, p.z);
      if (cameraPos) breathDummy.lookAt(cameraPos);
      else breathDummy.rotation.set(0, yaw, 0);
      breathDummy.scale.setScalar(Math.max(0.01, sc));
      breathDummy.updateMatrix();
      breathInst.setMatrixAt(aliveBreath++, breathDummy.matrix);
    }
    breathInst.count = aliveBreath;
    breathMat.opacity = THREE.MathUtils.clamp(coldBreath * 0.58, 0, 0.58);
    breathInst.visible = aliveBreath > 0 && coldBreath > 0.12;
    if (aliveBreath > 0) breathInst.instanceMatrix.needsUpdate = true;

    if (!loaded || morphMeshes.length === 0) return;

    let breath = 0;
    if (cycleT < 0.36) {
      const u = cycleT / 0.36;
      breath = 0.5 - 0.5 * Math.cos(u * Math.PI);
    } else if (cycleT < 0.46) {
      breath = 1.0;
    } else if (cycleT < 0.88) {
      const u = (cycleT - 0.46) / 0.42;
      breath = 0.5 + 0.5 * Math.cos(u * Math.PI);
    } else {
      breath = 0.0;
    }
    const breathDepth = Math.min(1.08, 0.84 + 0.16 * Math.sin(nowSec * 0.11) + sensoryAlert * 0.16);
    const breathVal = Math.min(1.0, breath * breathDepth);

    // Calm sleeping ear micro-twitch + responsive ear swivel when visitors or sounds pass nearby
    if (nowSec >= nextEarTime) {
      earStart = nowSec;
      nextEarTime = nowSec + 10.5 + ((Math.sin(nowSec * 1.73) * 0.5 + 0.5) * 5.5);
    }
    let earVal = sensoryAlert * 0.42;
    const earAge = nowSec - earStart;
    if (earAge >= 0 && earAge < 0.65) {
      earVal = Math.min(1.0, Math.max(earVal, Math.sin((earAge / 0.65) * Math.PI) ** 1.6 * (0.72 + sensoryAlert * 0.25)));
    }

    // Gentle wind-synchronized tail & mane whisper
    const windStrength = Math.min(1.5, (weatherState?.windSpeedKmh ?? 16) / 22);
    const tailVal =
      (0.32 + 0.28 * Math.sin(nowSec * 0.72) + 0.14 * Math.sin(nowSec * 1.65)) *
      (0.55 + 0.45 * windStrength);

    for (const entry of morphMeshes) {
      const inf = entry.mesh.morphTargetInfluences;
      if (entry.iBreath >= 0) inf[entry.iBreath] = breathVal;
      if (entry.iEar >= 0) inf[entry.iEar] = earVal;
      if (entry.iTail >= 0) inf[entry.iTail] = Math.max(0, Math.min(1, tailVal));
    }
  }

  /**
   * Compute the exact low, contemplative, painterly "Running Thunder" (2007) camera framing:
   * camera sits low inside the wind-blown grass looking across the calm sleeping black horse,
   * shifted subtly so the horse anchors the center-right two-thirds while the left opening menu stays uncluttered!
   */
  function getOpeningCameraFrame() {
    const localCam = new THREE.Vector3(0.45, 0.98, 4.55);
    const localTarget = new THREE.Vector3(-0.68, 0.36, 0.05);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toWorld = (v) => {
      const wx = worldAnchor.x + v.x * cosY + v.z * sinY;
      const wz = worldAnchor.z - v.x * sinY + v.z * cosY;
      const wy = terrainSystem.sampleTerrainHeight(wx, wz) + v.y;
      return new THREE.Vector3(wx, wy, wz);
    };
    return {
      position: toWorld(localCam),
      target: toWorld(localTarget),
    };
  }

  // Solid oriented collider matching the resting thoroughbred's anatomical body & neck/head footprint
  const colliders = [
    {
      x: worldAnchor.x,
      y: groundY + 0.55,
      z: worldAnchor.z,
      sx: 2.25,
      sy: 1.12,
      sz: 1.16,
      yaw,
    },
  ];

  return {
    root,
    worldPosition: worldAnchor.clone().setY(groundY),
    isLoaded: () => loaded,
    getColliders: () => colliders,
    getOpeningCameraFrame,
    update,
  };
}
