import * as THREE from 'three/webgpu';
import {
  Fn,
  positionLocal,
  positionWorld,
  modelWorldMatrix,
  uv,
  uniform,
  texture,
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
  vec4,
  float,
  pow,
  length,
  max,
  normalize,
  time,
  cameraPosition,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  GROUND_DEPTH,
  GROUND_WIDTH,
  OVAL_SPEC,
  TOWER_POSITION,
  TOWER_ROTATION,
  TRACK_FAR_Z,
  TRACK_NEAR_Z,
  TRACK_ROTATION,
  ovalRadialDistance,
  sampleOvalLoop,
  seededRandom,
  towerLocalToTrackLocal,
} from '../config/site.js';

/** Generate a crisp procedural deciduous leaf-cluster sprig alpha+albedo texture. */
function createLeafClusterTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  // Fine dark twigs at the heart of the cluster
  ctx.strokeStyle = 'rgba(42, 34, 24, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.95);
  ctx.quadraticCurveTo(size * 0.48, size * 0.55, size * 0.52, size * 0.16);
  ctx.moveTo(size * 0.5, size * 0.68);
  ctx.lineTo(size * 0.22, size * 0.44);
  ctx.moveTo(size * 0.5, size * 0.58);
  ctx.lineTo(size * 0.78, size * 0.36);
  ctx.stroke();

  // 110 overlapping botanical leaves forming an airy North-German deciduous bough
  for (let i = 0; i < 110; i++) {
    const angle = seededRandom(i, 401) * Math.PI * 2;
    const rad = Math.pow(seededRandom(i, 402), 0.65) * size * 0.37;
    const cx = size * 0.5 + Math.cos(angle) * rad;
    const cy = size * 0.5 + Math.sin(angle) * rad * 0.9;
    const rot = angle + (seededRandom(i, 403) - 0.5) * 1.6;
    const rx = 10 + seededRandom(i, 404) * 14;
    const ry = 5 + seededRandom(i, 405) * 7;
    const shade = 0.62 + seededRandom(i, 406) * 0.48;
    const warm = seededRandom(i, 407) > 0.84 ? 26 : 0; // subtle September leaf warmth

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.fillStyle = `rgb(${Math.round((52 + warm) * shade)}, ${Math.round((86 + warm * 0.4) * shade)}, ${Math.round(38 * shade)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  return tex;
}

/** Generate subtle fissured bark texture for instanced tree trunks. */
function createBarkTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#3c342b';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 240; i++) {
    const x = seededRandom(i, 501) * size;
    const y = seededRandom(i, 502) * size;
    const h = 14 + seededRandom(i, 503) * 34;
    const dark = seededRandom(i, 504) > 0.45;
    ctx.fillStyle = dark ? 'rgba(22,19,15,0.45)' : 'rgba(96,88,74,0.32)';
    ctx.fillRect(x, y, 2 + seededRandom(i, 505) * 3, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Build a merged botanical tree trunk + main forked branches geometry (height normalized to 1.0). */
function createTreeTrunkGeometry() {
  const parts = [];
  const mainTrunk = new THREE.CylinderGeometry(0.022, 0.056, 0.62, 6, 3);
  mainTrunk.translate(0, 0.31, 0);
  parts.push(mainTrunk);

  const branchSpecs = [
    [0.012, 0.026, 0.34, 0.44, 0.48, 0.3],
    [0.011, 0.024, 0.32, 0.48, -0.52, 2.35],
    [0.010, 0.022, 0.30, 0.52, 0.44, 4.45],
  ];
  for (const [rTop, rBot, len, startY, tilt, yaw] of branchSpecs) {
    const br = new THREE.CylinderGeometry(rTop, rBot, len, 5);
    br.translate(0, len * 0.5, 0);
    br.rotateZ(tilt);
    br.rotateY(yaw);
    br.translate(0, startY, 0);
    parts.push(br);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/** Build an organic volumetric cluster of 34 layered foliage sprigs forming a lush natural dome. */
function createTreeCrownGeometry() {
  const cards = [];
  const count = 34;
  for (let i = 0; i < count; i++) {
    const phi = Math.acos(1 - 2 * ((i + 0.5) / count));
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const shell = i < 8 ? 0.16 : 0.32 + seededRandom(i, 601) * 0.24;
    const cx = Math.sin(phi) * Math.cos(theta) * shell;
    const cy = 0.7 + Math.cos(phi) * shell * 0.52;
    const cz = Math.sin(phi) * Math.sin(theta) * shell;
    const cardSize = 0.36 + seededRandom(i, 602) * 0.18;

    const card = new THREE.PlaneGeometry(cardSize, cardSize);
    card.rotateY(theta + seededRandom(i, 603) * 1.2);
    card.rotateX((seededRandom(i, 604) - 0.5) * 0.9);
    card.translate(cx, cy, cz);

    // Smooth dome normals pointing outward from crown core for rich volumetric canopy shading
    const pos = card.attributes.position;
    const norm = card.attributes.normal;
    const v = new THREE.Vector3();
    for (let k = 0; k < pos.count; k++) {
      v.set(pos.getX(k), (pos.getY(k) - 0.64) * 1.25, pos.getZ(k)).normalize();
      norm.setXYZ(k, v.x, Math.max(v.y, -0.1), v.z);
    }
    cards.push(card);
  }
  const merged = mergeGeometries(cards, false);
  cards.forEach((c) => c.dispose());
  return merged;
}

/** Generate soft misty glow sprite for ground fog ribbons. */
function createMistTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(218, 228, 226, 0.34)');
  grad.addColorStop(0.5, 'rgba(195, 210, 212, 0.14)');
  grad.addColorStop(1, 'rgba(195, 210, 212, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createNatureSystem(scene, terrainSystem, qualityScale = 1.0) {
  const { sampleTerrainHeight, terrainAtTrackLocal, terrainAtTowerLocal, natureData } = terrainSystem;

  // Shared live weather & player interaction uniforms
  const uWindDir = uniform(new THREE.Vector2(1, 0));
  const uWindStrength = uniform(0.6);
  const uWetness = uniform(0.25);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.4, -0.8));
  const uDaylight = uniform(0.2);
  const uPlayerPos = uniform(new THREE.Vector3(9999, 0, 9999));

  const texLoader = new THREE.TextureLoader();
  const grassAlphaTex = texLoader.load('./assets/textures/racecourse-tuft-alpha.png');

  // -------------------------------------------------------------------------
  // 1. GPU-Animated TSL Grass & Meadow System (with live wind gusts + player bending!)
  // -------------------------------------------------------------------------
  const grassMat = new THREE.MeshStandardNodeMaterial({
    alphaMap: grassAlphaTex,
    alphaTest: 0.26,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.0,
  });

  // Compute organic gusting wind bend + radial player trample bend directly in TSL vertex stage
  grassMat.positionNode = Fn(() => {
    const pos = positionLocal.toVar();
    const h = clamp(uv().y, 0.0, 1.0);
    const bendWeight = pow(h, 1.75);

    const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const windPhase = dot(worldOrigin.xz, uWindDir.mul(0.11));
    const gustPhase = dot(worldOrigin.xz, vec2(uWindDir.y.negate(), uWindDir.x).mul(0.055));
    const speed = float(0.85).add(uWindStrength.mul(1.6));

    // Rolling macro wind wave across the 30 ha field + crisp flutter
    const wave = sin(time.mul(speed).add(windPhase)).mul(0.72)
      .add(sin(time.mul(speed.mul(1.85)).add(windPhase.mul(2.3)).add(gustPhase)).mul(0.28));
    const gustBoost = float(0.55).add(sin(time.mul(0.55).add(gustPhase)).mul(0.45));
    const sway = bendWeight.mul(wave.add(0.32).mul(gustBoost)).mul(float(0.045).add(uWindStrength.mul(0.075)));

    // Interactive radial player parting when walking/sprinting through the turf
    const toBlade = worldOrigin.xz.sub(uPlayerPos.xz);
    const playerDist = length(toBlade);
    const pushStrength = smoothstep(1.35, 0.18, playerDist).mul(bendWeight).mul(0.22);
    const pushDir = toBlade.div(max(playerDist, 0.001));

    pos.x.addAssign(sway.mul(uWindDir.x).add(pushDir.x.mul(pushStrength)));
    pos.z.addAssign(sway.mul(uWindDir.y).add(pushDir.y.mul(pushStrength)));
    pos.y.subAssign(pushStrength.mul(0.38));
    return pos;
  })();

  grassMat.colorNode = Fn(() => {
    const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const variation = fract(sin(dot(worldOrigin.xz, vec2(12.9898, 78.233))).mul(43758.5453));
    const h = clamp(uv().y, 0.0, 1.0);
    // Eastern rewilded infield (x > 40) shifts organically into September golden-ochre sedge/meadow (matching 2025 DOP10!)
    const rewildMix = smoothstep(20.0, 190.0, worldOrigin.x).mul(smoothstep(140.0, 45.0, worldOrigin.z));
    const rootGreen = vec3(0.042, 0.068, 0.024);
    const rootGolden = vec3(0.088, 0.078, 0.036);
    const tipLush = vec3(0.115, 0.175, 0.055);
    const tipDry = vec3(0.185, 0.165, 0.068);
    const tipWild = vec3(0.285, 0.24, 0.105);

    const rootColor = mix(rootGreen, rootGolden, rewildMix);
    const tipBase = mix(tipLush, tipDry, variation);
    const tipColor = mix(tipBase, tipWild, rewildMix.mul(0.82));
    let col = mix(rootColor, tipColor, smoothstep(0.06, 0.92, h));
    col = col.mul(mix(0.8, 1.15, variation));
    // Wet darkening on damp German turf
    col = col.mul(mix(float(1.0), float(0.6), uWetness.mul(0.72)));
    // Subtle sun translucency on grass tips when sun is up
    const sunLift = pow(h, 2.0).mul(uDaylight).mul(0.055);
    return col.add(vec3(0.14, 0.19, 0.06).mul(sunLift));
  })();

  grassMat.roughnessNode = Fn(() => mix(float(0.92), float(0.38), uWetness.mul(0.78)))();

  // Crossed 3-card tuft geometry (fuller lush meadow blades)
  const cardA = new THREE.PlaneGeometry(0.46, 0.26, 1, 2);
  cardA.translate(0, 0.13, 0);
  const cardB = cardA.clone();
  cardB.rotateY(Math.PI * 0.33);
  const cardC = cardA.clone();
  cardC.rotateY(Math.PI * 0.66);
  const tuftGeo = mergeGeometries([cardA, cardB, cardC], false);
  cardA.dispose();
  cardB.dispose();
  cardC.dispose();

  const isSmallScreen = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 560px)').matches;
  const baseTrackCount = Math.round((isSmallScreen ? 18000 : 54000) * qualityScale);
  const baseLawnCount = Math.round((isSmallScreen ? 12000 : 42000) * qualityScale);

  // Zone A: Organic curved turf carpet following the REAL 1.8 km stadium oval (no hard rectangular cutoff!)
  const trackGrass = new THREE.InstancedMesh(tuftGeo, grassMat, baseTrackCount);
  trackGrass.name = 'GPU-animated curved oval racecourse turf';
  trackGrass.position.copy(TOWER_POSITION);
  trackGrass.rotation.y = TRACK_ROTATION;
  trackGrass.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const ovalSpine = sampleOvalLoop((OVAL_SPEC.rInner + OVAL_SPEC.rOuter) * 0.5, 4.0);
  const trackHalfBand = (OVAL_SPEC.rOuter - OVAL_SPEC.rInner) * 0.48;
  let placedTrack = 0;

  for (let i = 0; i < baseTrackCount; i++) {
    // 62% concentrated densely along the home straight & west bend near tower/Walk POV;
    // 38% distributed seamlessly around the entire 1.8 km curved oval!
    let lx;
    let lz;
    if (i < baseTrackCount * 0.62) {
      const s = seededRandom(i, 21);
      // Smooth bell-feathered along-track distribution centered near tower/grandstand (no hard box edges!)
      const u = (s + seededRandom(i, 26)) * 0.5;
      lx = THREE.MathUtils.lerp(-115, 235, u);
      // Curve smoothly onto the western bend if lx < OVAL_SPEC.cx - OVAL_SPEC.straightHalf (= +42)
      const bendStart = OVAL_SPEC.cx - OVAL_SPEC.straightHalf;
      const radialOffset = THREE.MathUtils.lerp(OVAL_SPEC.rInner + 0.5, OVAL_SPEC.rOuter - 0.5, seededRandom(i, 22));
      if (lx < bendStart) {
        const dx = bendStart - lx;
        if (dx >= radialOffset - 1) continue;
        lz = OVAL_SPEC.cz + Math.sqrt(Math.max(1, radialOffset * radialOffset - dx * dx));
      } else {
        lz = OVAL_SPEC.cz + radialOffset;
      }
    } else {
      const segIdx = Math.floor(seededRandom(i, 27) * ovalSpine.length);
      const [px0, pz0] = ovalSpine[segIdx];
      const [px1, pz1] = ovalSpine[(segIdx + 1) % ovalSpine.length];
      const t = seededRandom(i, 28);
      const cx = px0 + (px1 - px0) * t;
      const cz = pz0 + (pz1 - pz0) * t;
      const dx = px1 - px0;
      const dz = pz1 - pz0;
      const inv = 1 / Math.max(0.001, Math.hypot(dx, dz));
      const nx = -dz * inv;
      const nz = dx * inv;
      const across = (seededRandom(i, 29) * 2 - 1) * trackHalfBand;
      lx = cx + nx * across;
      lz = cz + nz * across;
    }

    // Leave open crossing for the S-curved public gravel path
    if (lz > -52 && lz < -20 && lx > 246 && lx < 268) continue;

    dummy.position.set(lx, terrainAtTrackLocal(lx, lz) + 0.015, lz);
    dummy.rotation.set(0, seededRandom(i, 23) * Math.PI, 0);
    const w = 0.72 + seededRandom(i, 24) * 0.58;
    const h = 0.62 + seededRandom(i, 25) * 0.62;
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    trackGrass.setMatrixAt(placedTrack++, dummy.matrix);
  }
  trackGrass.count = placedTrack;
  trackGrass.instanceMatrix.needsUpdate = true;
  scene.add(trackGrass);

  // Zone B: Feathered sloping foreground lawn (between tower/grandstand and Sandbahn!) + rewilded infield meadows
  const lawnGrass = new THREE.InstancedMesh(tuftGeo, grassMat, baseLawnCount);
  lawnGrass.name = 'Tower sloping lawn & rewilded Galopprennbahn infield meadow';
  lawnGrass.position.copy(TOWER_POSITION);
  lawnGrass.rotation.y = TOWER_ROTATION;
  lawnGrass.receiveShadow = true;

  let placedLawn = 0;
  for (let i = 0; i < baseLawnCount * 1.6 && placedLawn < baseLawnCount; i++) {
    let lx;
    let lz;
    let wildScale = 1.0;

    if (i % 5 !== 0) {
      // Feathered elliptical lawn directly in front of tower, wooden grandstand & hotel terrace
      const angle = seededRandom(i, 31) * Math.PI * 2;
      const rad = Math.pow(seededRandom(i, 32), 0.72);
      lx = 8 + Math.cos(angle) * rad * 56;
      lz = -12.5 + Math.sin(angle) * rad * 15;
      // Keep strictly clear of buildings (grandstand Z > -2.5, hotel Z > -5.6) & east paved walkway
      if (lz > -3.0) continue;
      if (lx < -5 && lz > -6.0) continue;
      if (lx > 57 && lz > -13.0) continue;
      // Exclude the tan Sandbahn service track & curved turf track (already covered by Zone A)
      const tl = towerLocalToTrackLocal(lx, lz);
      const rOval = ovalRadialDistance(tl.x, tl.z);
      if (rOval < OVAL_SPEC.rSandOuter + 0.5) continue;
      wildScale = 0.94;
    } else {
      // Sweeping wild meadow tufts scattered organically across the 30 ha infield (west lawn + golden eastern sedge!)
      const angle = seededRandom(i, 36) * Math.PI * 2;
      const rad = Math.sqrt(seededRandom(i, 37));
      const tx = OVAL_SPEC.cx + Math.cos(angle) * rad * (OVAL_SPEC.straightHalf + OVAL_SPEC.rInner - 18);
      const tz = OVAL_SPEC.cz + Math.sin(angle) * rad * (OVAL_SPEC.rInner - 14);
      if (ovalRadialDistance(tx, tz) > OVAL_SPEC.rInner - 5) continue;
      // Convert trackLocal -> towerLocal
      const dRot = TRACK_ROTATION - TOWER_ROTATION;
      lx = tx * Math.cos(dRot) + tz * Math.sin(dRot);
      lz = -tx * Math.sin(dRot) + tz * Math.cos(dRot);
      wildScale = tx > 240 ? 2.15 : 1.35; // taller wild golden sedge in eastern rewilded half!
    }

    dummy.position.set(lx, terrainAtTowerLocal(lx, lz) + 0.01, lz);
    dummy.rotation.set(0, seededRandom(i, 33) * Math.PI, 0);
    const w = (0.82 + seededRandom(i, 34) * 0.62) * wildScale;
    const h = (0.7 + seededRandom(i, 35) * 0.78) * wildScale;
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    lawnGrass.setMatrixAt(placedLawn++, dummy.matrix);
  }
  lawnGrass.count = placedLawn;
  lawnGrass.instanceMatrix.needsUpdate = true;
  scene.add(lawnGrass);

  // Zone C: Tall swaying shoreline reeds & cattails ringing every real OSM Galopprennbahn pond!
  const reedPositions = [];
  if (natureData?.water?.length) {
    for (const pond of natureData.water) {
      const pts = pond.points;
      if (!pts || pts.length < 3) continue;
      for (let i = 0; i < pts.length; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[(i + 1) % pts.length];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const steps = Math.max(1, Math.round(segLen / 1.8));
        for (let s = 0; s < steps; s++) {
          const u = s / steps;
          const jitterX = (seededRandom(reedPositions.length, 441) - 0.5) * 2.4;
          const jitterZ = (seededRandom(reedPositions.length, 442) - 0.5) * 2.4;
          const wx = x0 + (x1 - x0) * u + jitterX;
          const wz = z0 + (z1 - z0) * u + jitterZ;
          if (Math.abs(wx) < GROUND_WIDTH * 0.49 && Math.abs(wz) < GROUND_DEPTH * 0.49) {
            reedPositions.push([wx, wz]);
          }
        }
      }
    }
  }
  let reedCount = 0;
  if (reedPositions.length > 0) {
    const maxReeds = Math.min(reedPositions.length, Math.round(3200 * qualityScale));
    const reedMesh = new THREE.InstancedMesh(tuftGeo, grassMat, maxReeds);
    reedMesh.name = 'Galopprennbahn pond shoreline reeds';
    for (let i = 0; i < maxReeds; i++) {
      const [wx, wz] = reedPositions[Math.floor((i * reedPositions.length) / maxReeds)];
      dummy.position.set(wx, sampleTerrainHeight(wx, wz) - 0.04, wz);
      dummy.rotation.set(0, seededRandom(i, 443) * Math.PI, 0);
      const rw = 1.6 + seededRandom(i, 444) * 1.4;
      const rh = 3.2 + seededRandom(i, 445) * 3.1; // tall 0.9..1.7 m reeds along pond edges!
      dummy.scale.set(rw, rh, rw);
      dummy.updateMatrix();
      reedMesh.setMatrixAt(i, dummy.matrix);
    }
    reedMesh.instanceMatrix.needsUpdate = true;
    scene.add(reedMesh);
    reedCount = maxReeds;
  }

  // -------------------------------------------------------------------------
  // 2. Real Georeferenced Bremen Galopprennbahn Trees (DOM1/DOP10 + OSM!)
  // -------------------------------------------------------------------------
  const leafTex = createLeafClusterTexture();
  const barkTex = createBarkTexture();
  const trunkGeo = createTreeTrunkGeometry();
  const crownGeo = createTreeCrownGeometry();

  const trunkMat = new THREE.MeshStandardNodeMaterial({
    map: barkTex,
    roughness: 0.94,
    metalness: 0.0,
  });

  const crownMat = new THREE.MeshStandardNodeMaterial({
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0.0,
  });

  // Wire leaf alpha cutout explicitly into TSL opacityNode so every card renders crisp botanical leaves!
  crownMat.opacityNode = texture(leafTex, uv()).a;

  // Live canopy wind sway in TSL vertex stage
  crownMat.positionNode = Fn(() => {
    const pos = positionLocal.toVar();
    const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const phase = dot(worldOrigin.xz, uWindDir.mul(0.065));
    const speed = float(0.65).add(uWindStrength.mul(1.1));
    const heightWeight = smoothstep(0.32, 1.05, pos.y);
    const sway = sin(time.mul(speed).add(phase)).mul(0.045)
      .add(sin(time.mul(speed.mul(2.3)).add(pos.x.mul(6.0)).add(phase)).mul(0.014));
    const amp = sway.mul(heightWeight).mul(float(0.5).add(uWindStrength));
    pos.x.addAssign(amp.mul(uWindDir.x));
    pos.z.addAssign(amp.mul(uWindDir.y));
    return pos;
  })();

  // Backlit subsurface leaf scattering + per-tree ecological tint + inner crown AO + wet leaf sheen
  crownMat.colorNode = Fn(() => {
    const texCol = texture(leafTex, uv()).rgb;
    const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const seed = fract(sin(dot(worldOrigin.xz, vec2(41.2, 91.7))).mul(43758.5453));
    const tint = mix(vec3(0.72, 0.88, 0.64), vec3(1.04, 0.92, 0.62), seed);
    const crownShade = smoothstep(0.35, 1.05, positionLocal.y).mul(0.45).add(0.55);
    let col = texCol.mul(tint).mul(crownShade).mul(mix(float(1.0), float(0.66), uWetness.mul(0.65)));

    // Subsurface sunlight translucency when looking toward the sun through the canopy
    const viewDir = normalize(positionWorld.sub(cameraPosition));
    const backlit = pow(max(dot(viewDir, normalize(uSunDir)), 0.0), 4.0).mul(uDaylight);
    col = col.add(vec3(0.18, 0.24, 0.07).mul(backlit));
    return col;
  })();

  crownMat.roughnessNode = Fn(() => mix(float(0.84), float(0.35), uWetness.mul(0.7)))();

  // Merge real dataset trees + guaranteed lush backdrop trees right behind the tower glass arch
  // & inside the curved saddle paddock ring (Führring) visible in aerial-02.jpg!
  const treeRecords = Array.isArray(natureData?.trees) ? [...natureData.trees] : [];
  const backdropOffsets = [
    [-6, 15, 16.5, 5.2, 0],
    [0, 17, 18.0, 5.8, 0],
    [7, 16, 15.8, 5.0, 2],
    [-13, 18, 17.2, 5.5, 0],
    [14, 19, 14.6, 4.8, 3],
    [-19, 13, 16.0, 5.2, 0],
    [-26, 22, 18.4, 6.0, 0],
    // Tall chestnut/oak trees inside the Führring paddock ring behind the rear glass conservatory!
    [22, 42, 19.5, 6.2, 0],
    [34, 46, 20.8, 6.5, 0],
    [46, 44, 18.6, 5.8, 0],
    [54, 38, 17.4, 5.4, 2],
  ];
  for (const [lx, lz, h, crown, sp] of backdropOffsets) {
    const wx = TOWER_POSITION.x + lx * Math.cos(TOWER_ROTATION) + lz * Math.sin(TOWER_ROTATION);
    const wz = TOWER_POSITION.z - lx * Math.sin(TOWER_ROTATION) + lz * Math.cos(TOWER_ROTATION);
    treeRecords.push([wx, wz, h, crown, sp]);
  }

  const treeCount = treeRecords.length;
  const treeTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, treeCount));
  const treeCrowns = new THREE.InstancedMesh(crownGeo, crownMat, Math.max(1, treeCount));
  treeTrunks.name = 'Georeferenced Bremen tree trunks';
  treeCrowns.name = 'Georeferenced Bremen tree canopies';
  treeTrunks.castShadow = true;
  treeTrunks.receiveShadow = true;
  treeCrowns.castShadow = true;
  treeCrowns.receiveShadow = true;

  const treeColliders = [];
  for (let i = 0; i < treeCount; i++) {
    const [wx, wz, height, crownRad, species] = treeRecords[i];
    const groundY = sampleTerrainHeight(wx, wz) - 0.15;
    const yaw = seededRandom(i, 701) * Math.PI * 2;
    const leanX = (seededRandom(i, 702) - 0.5) * 0.06;
    const leanZ = (seededRandom(i, 703) - 0.5) * 0.06;

    // Trunk scales by tree height
    dummy.position.set(wx, groundY, wz);
    dummy.rotation.set(leanX, yaw, leanZ);
    dummy.scale.set(height * 0.72, height, height * 0.72);
    dummy.updateMatrix();
    treeTrunks.setMatrixAt(i, dummy.matrix);

    // Broad lush North-German deciduous oak/linden crowns (vs narrow pine for species 1)
    const crownScaleXZ = species === 1 ? Math.max(2.6, crownRad * 1.15) : Math.max(4.6, crownRad * 2.1);
    const crownScaleY = species === 1 ? height * 0.96 : height * 0.72;
    dummy.position.set(wx, groundY + (species === 1 ? 0 : height * 0.18), wz);
    dummy.scale.set(crownScaleXZ, crownScaleY, crownScaleXZ);
    dummy.updateMatrix();
    treeCrowns.setMatrixAt(i, dummy.matrix);

    // Register trunk collider for nearby trees within 220 m of tower
    if (Math.hypot(wx - TOWER_POSITION.x, wz - TOWER_POSITION.z) < 220) {
      treeColliders.push({ x: wx, y: groundY, z: wz, radius: Math.max(0.24, height * 0.025), height: height * 0.55 });
    }
  }
  treeTrunks.count = treeCount;
  treeCrowns.count = treeCount;
  treeTrunks.instanceMatrix.needsUpdate = true;
  treeCrowns.instanceMatrix.needsUpdate = true;
  scene.add(treeTrunks);
  scene.add(treeCrowns);

  // -------------------------------------------------------------------------
  // 3. 3D Wind-Driven Rain Streaks + Low Dew-Point Ground Mist + Soaring Birds
  // -------------------------------------------------------------------------
  const rainCount = isSmallScreen ? 550 : 1400;
  const rainPositions = new Float32Array(rainCount * 6);
  const rainDrops = [];
  for (let i = 0; i < rainCount; i++) {
    rainDrops.push({
      x: THREE.MathUtils.lerp(-58, 58, seededRandom(i, 801)),
      y: THREE.MathUtils.lerp(0, 40, seededRandom(i, 802)),
      z: THREE.MathUtils.lerp(-58, 58, seededRandom(i, 803)),
      length: THREE.MathUtils.lerp(0.45, 1.25, seededRandom(i, 804)),
    });
  }
  const rainGeo = new THREE.BufferGeometry();
  const rainPosAttr = new THREE.BufferAttribute(rainPositions, 3);
  rainPosAttr.setUsage(THREE.DynamicDrawUsage);
  rainGeo.setAttribute('position', rainPosAttr);
  const rainMat = new THREE.LineBasicNodeMaterial({
    color: 0xb8d0dc,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
  rainMesh.name = 'Wind-driven rain streaks';
  rainMesh.visible = false;
  rainMesh.frustumCulled = false;
  scene.add(rainMesh);

  // Low ground mist sprites drifting across wet DGM1 infield pockets
  const mistTex = createMistTexture();
  const mistGroup = new THREE.Group();
  mistGroup.name = 'Dew-point ground mist';
  const mistMat = new THREE.SpriteMaterial({
    map: mistTex,
    color: 0xc9d7d8,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const mistSprites = [];
  for (let i = 0; i < 28; i++) {
    const sp = new THREE.Sprite(mistMat);
    const angle = seededRandom(i, 901) * Math.PI * 2;
    const dist = 18 + seededRandom(i, 902) * 140;
    const wx = TOWER_POSITION.x + Math.cos(angle) * dist;
    const wz = TOWER_POSITION.z + Math.sin(angle) * dist;
    const wy = sampleTerrainHeight(wx, wz) + 2.4 + seededRandom(i, 903) * 2.5;
    sp.position.set(wx, wy, wz);
    const s = 26 + seededRandom(i, 904) * 32;
    sp.scale.set(s, s * 0.28, 1);
    mistGroup.add(sp);
    mistSprites.push({ sprite: sp, baseX: wx, baseZ: wz, phase: seededRandom(i, 905) * Math.PI * 2 });
  }
  scene.add(mistGroup);

  // Soaring ambient birds circling high above the Galopprennbahn (echoing reference photo!)
  const birdGeo = new THREE.BufferGeometry();
  birdGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        0, 0, 0.22, -0.58, 0.08, -0.05, 0, 0, -0.14,
        0, 0, 0.22, 0, 0, -0.14, 0.58, 0.08, -0.05,
      ],
      3
    )
  );
  birdGeo.computeVertexNormals();
  const birdMat = new THREE.MeshBasicNodeMaterial({ color: 0x1a2024, side: THREE.DoubleSide });
  const birdCount = 9;
  const birds = new THREE.InstancedMesh(birdGeo, birdMat, birdCount);
  birds.name = 'Soaring Galopprennbahn birds';
  const birdSeeds = Array.from({ length: birdCount }, (_, i) => ({
    radius: 34 + seededRandom(i, 951) * 58,
    height: 24 + seededRandom(i, 952) * 26,
    speed: 0.14 + seededRandom(i, 953) * 0.1,
    phase: seededRandom(i, 954) * Math.PI * 2,
    flapRate: 4.5 + seededRandom(i, 955) * 2.2,
  }));
  scene.add(birds);

  function updateFromWeather(state) {
    uWindDir.value.copy(state.windVector);
    uWindStrength.value = state.windStrength;
    uWetness.value = state.wetness;
    uSunDir.value.copy(state.sunDirection);
    uDaylight.value = state.daylight;

    // Mist opacity scales with real dew-point spread & rain humidity
    const mistOp = THREE.MathUtils.clamp(state.mistStrength * 0.58 + state.rainStrength * 0.2, 0, 0.62);
    mistMat.opacity = mistOp;
    mistMat.color.setHex(0x2d3a40).lerp(new THREE.Color(0xcad8da), state.daylight);
    mistGroup.visible = mistOp > 0.02;

    // Birds roost at deep night
    birds.visible = state.daylight > 0.08 && state.rainStrength < 0.7;
  }

  function update(delta, nowSec, state, cameraPos, playerWorldPos) {
    if (playerWorldPos) {
      uPlayerPos.value.copy(playerWorldPos);
    } else {
      uPlayerPos.value.set(9999, 0, 9999);
    }

    // Rain update
    const strength = state.rainStrength;
    rainMesh.visible = strength > 0.01 && cameraPos.y < 85;
    if (rainMesh.visible) {
      rainMat.opacity = 0.14 + strength * 0.36;
      rainMesh.position.set(cameraPos.x, 0, cameraPos.z);
      const driftX = state.windVector.x * (state.weather.wind_speed_10m / 3.6) * 0.2;
      const driftZ = state.windVector.y * (state.weather.wind_speed_10m / 3.6) * 0.2;
      const fallSpeed = 14 + strength * 12;
      const arr = rainPosAttr.array;
      for (let i = 0; i < rainDrops.length; i++) {
        const drop = rainDrops[i];
        drop.y -= fallSpeed * delta;
        drop.x += driftX * delta;
        drop.z += driftZ * delta;
        if (drop.y < -1) {
          drop.y += 41;
          drop.x = THREE.MathUtils.lerp(-58, 58, seededRandom(i + Math.floor(nowSec), 805));
          drop.z = THREE.MathUtils.lerp(-58, 58, seededRandom(i + Math.floor(nowSec), 806));
        }
        if (drop.x < -60) drop.x += 120;
        else if (drop.x > 60) drop.x -= 120;
        if (drop.z < -60) drop.z += 120;
        else if (drop.z > 60) drop.z -= 120;
        const o = i * 6;
        arr[o] = drop.x;
        arr[o + 1] = drop.y;
        arr[o + 2] = drop.z;
        arr[o + 3] = drop.x - driftX * 0.085;
        arr[o + 4] = drop.y + drop.length;
        arr[o + 5] = drop.z - driftZ * 0.085;
      }
      rainPosAttr.needsUpdate = true;
    }

    // Slow drifting ground mist
    if (mistGroup.visible) {
      for (const m of mistSprites) {
        const drift = nowSec * (0.4 + state.windStrength * 0.8);
        m.sprite.position.x = m.baseX + Math.sin(drift * 0.06 + m.phase) * 9;
        m.sprite.position.z = m.baseZ + Math.cos(drift * 0.05 + m.phase) * 9;
      }
    }

    // Gliding birds
    if (birds.visible) {
      for (let i = 0; i < birdCount; i++) {
        const b = birdSeeds[i];
        const a = nowSec * b.speed + b.phase;
        const bx = TOWER_POSITION.x + Math.cos(a) * b.radius;
        const bz = TOWER_POSITION.z + Math.sin(a) * b.radius;
        const by = b.height + Math.sin(a * 2.1 + b.phase) * 2.2;
        const flap = 0.75 + Math.sin(nowSec * b.flapRate + b.phase) * 0.45;
        dummy.position.set(bx, by, bz);
        dummy.rotation.set(0, -a, Math.sin(a) * 0.16);
        dummy.scale.set(1.15, flap, 1.15);
        dummy.updateMatrix();
        birds.setMatrixAt(i, dummy.matrix);
      }
      birds.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    trackGrass,
    lawnGrass,
    treeTrunks,
    treeCrowns,
    treeColliders,
    treeCount,
    grassCount: placedTrack + placedLawn + reedCount,
    updateFromWeather,
    update,
  };
}
