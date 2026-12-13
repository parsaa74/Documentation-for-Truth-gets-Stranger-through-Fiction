import * as THREE from 'three/webgpu';
import {
  Fn,
  positionLocal,
  positionWorld,
  modelWorldMatrix,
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
  vec4,
  float,
  pow,
  length,
  max,
  normalize,
  time,
  cameraPosition,
} from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  GROUND_DEPTH,
  GROUND_WIDTH,
  OVAL_SPEC,
  TOWER_POSITION,
  TOWER_ROTATION,
  TRACK_ROTATION,
  ovalRadialDistance,
  sampleOvalLoop,
  seededRandom,
  towerLocalToTrackLocal,
  worldToTowerLocal,
} from '../config/site.js';
import { isShortMowedGolfZone } from '../golf/courseData.js';

/**
 * Build a genuine 3D curved, tapered multi-blade grass tuft geometry (no flat alpha-billboard cutouts!).
 * Each tuft has `bladeCount` individual arched 3D grass ribbons with varying height, lean, width & curl.
 */
function create3DGrassClusterGeometry(bladeCount = 11, radius = 0.22, minH = 0.14, maxH = 0.29) {
  const segs = 3;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vertOffset = 0;

  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI * 2 + seededRandom(b, 601) * 0.65;
    const r = Math.pow(seededRandom(b, 602), 0.65) * radius;
    const bx = Math.cos(angle) * r;
    const bz = Math.sin(angle) * r;
    const yaw = seededRandom(b, 603) * Math.PI * 2;
    const h = THREE.MathUtils.lerp(minH, maxH, seededRandom(b, 604));
    const baseW = THREE.MathUtils.lerp(0.018, 0.032, seededRandom(b, 605));
    const lean = THREE.MathUtils.lerp(0.04, 0.15, seededRandom(b, 606));
    const sideX = Math.cos(yaw);
    const sideZ = Math.sin(yaw);
    const fwdX = -sideZ;
    const fwdZ = sideX;

    // 3 quad levels + tapered pointed tip vertex
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const arch = t * t * lean;
      const y = h * (t - 0.12 * t * t * t);
      const cx = bx + fwdX * arch;
      const cz = bz + fwdZ * arch;

      // Normal tilts gently upward toward sky for soft continuous turf lighting
      const nx = fwdX * (0.28 + 0.35 * t);
      const ny = 0.88 - 0.18 * t;
      const nz = fwdZ * (0.28 + 0.35 * t);
      const nLen = Math.hypot(nx, ny, nz) || 1;

      if (s < segs) {
        const halfW = baseW * (1 - t * 0.78) * 0.5;
        positions.push(cx - sideX * halfW, y, cz - sideZ * halfW);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(0, t);

        positions.push(cx + sideX * halfW, y, cz + sideZ * halfW);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(1, t);
      } else {
        // Pointed blade tip
        positions.push(cx, y, cz);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(0.5, 1.0);
      }
    }

    // Triangles for the lower quads
    for (let s = 0; s < segs - 1; s++) {
      const row0 = vertOffset + s * 2;
      const row1 = row0 + 2;
      indices.push(row0, row0 + 1, row1, row0 + 1, row1 + 1, row1);
    }
    // Tip triangle
    const lastRow = vertOffset + (segs - 1) * 2;
    const tipIdx = lastRow + 2;
    indices.push(lastRow, lastRow + 1, tipIdx);
    vertOffset += segs * 2 + 1;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

/** Build a tall 7-stalk swaying shoreline reed / sedge clump geometry for the 12 Bremen ponds. */
function create3DReedClumpGeometry() {
  return create3DGrassClusterGeometry(8, 0.24, 0.72, 1.38);
}

export function createNatureSystem(scene, terrainSystem, qualityScale = 1.0) {
  const {
    sampleTerrainHeight,
    terrainAtTrackLocal,
    terrainAtTowerLocal,
    natureData,
    railPostWorldPositions,
    isInPond,
    sampleHardMaskCpu,
  } = terrainSystem;

  // Shared live weather & player interaction uniforms
  const uWindDir = uniform(new THREE.Vector2(1, 0));
  const uWindStrength = uniform(0.6);
  const uWetness = uniform(0.25);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.4, -0.8));
  const uDaylight = uniform(0.2);
  const uPlayerPos = uniform(new THREE.Vector3(9999, 0, 9999));

  const texLoader = new THREE.TextureLoader();
  const loadColorTex = (url, repeat = false) => {
    const t = texLoader.load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  const loadDataTex = (url, repeat = false) => {
    const t = texLoader.load(url);
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };

  // -------------------------------------------------------------------------
  // 1. AAA 3D Curved-Blade Grass & Meadow System (with subsurface sun translucency + player parting)
  // -------------------------------------------------------------------------
  const grassMat = new THREE.MeshStandardNodeMaterial({
    side: THREE.DoubleSide,
    roughness: 0.84,
    metalness: 0.0,
  });

  // Organic gusting wind wave + radial player trampling bend in TSL vertex stage
  grassMat.positionNode = Fn(() => {
    const pos = positionLocal.toVar();
    const h = clamp(uv().y, 0.0, 1.0);
    const bendWeight = pow(h, 1.85);

    const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const windPhase = dot(worldOrigin.xz, uWindDir.mul(0.11));
    const gustPhase = dot(worldOrigin.xz, vec2(uWindDir.y.negate(), uWindDir.x).mul(0.058));
    const speed = float(0.88).add(uWindStrength.mul(1.65));

    // Rolling macro wind wave across the 30 ha meadow + crisp tip flutter
    const wave = sin(time.mul(speed).add(windPhase))
      .mul(0.72)
      .add(sin(time.mul(speed.mul(1.9)).add(windPhase.mul(2.3)).add(gustPhase)).mul(0.28));
    const gustBoost = float(0.55).add(sin(time.mul(0.55).add(gustPhase)).mul(0.45));
    const sway = bendWeight.mul(wave.add(0.32).mul(gustBoost)).mul(float(0.042).add(uWindStrength.mul(0.072)));

    // Interactive radial player parting when walking/sprinting through the turf
    const toBlade = worldOrigin.xz.sub(uPlayerPos.xz);
    const playerDist = length(toBlade);
    const pushStrength = smoothstep(1.38, 0.16, playerDist).mul(bendWeight).mul(0.24);
    const pushDir = toBlade.div(max(playerDist, 0.001));

    pos.x.addAssign(sway.mul(uWindDir.x).add(pushDir.x.mul(pushStrength)));
    pos.z.addAssign(sway.mul(uWindDir.y).add(pushDir.y.mul(pushStrength)));
    pos.y.subAssign(pushStrength.mul(0.36));
    return pos;
  })();

  // Linear-space North-German meadow palette with root AO + subsurface sun translucency!
  grassMat.colorNode = Fn(() => {
    const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const variation = fract(sin(dot(worldOrigin.xz, vec2(12.9898, 78.233))).mul(43758.5453));
    const macroPatch = sin(worldOrigin.x.mul(0.035)).mul(cos(worldOrigin.z.mul(0.032))).mul(0.5).add(0.5);
    const h = clamp(uv().y, 0.0, 1.0);

    // Eastern rewilded infield (x > 30) transitions naturally into September golden-ochre sedge (matching 2025 DOP10!)
    const rewildMix = smoothstep(20.0, 185.0, worldOrigin.x).mul(smoothstep(140.0, 40.0, worldOrigin.z));

    const rootGreen = vec3(0.028, 0.048, 0.016);
    const rootGolden = vec3(0.068, 0.058, 0.026);
    const tipLush = vec3(0.105, 0.165, 0.046);
    const tipDry = vec3(0.185, 0.162, 0.064);
    const tipWild = vec3(0.285, 0.238, 0.102);

    const rootColor = mix(rootGreen, rootGolden, rewildMix);
    const tipBase = mix(tipLush, tipDry, variation.mul(0.65).add(macroPatch.mul(0.35)));
    const tipColor = mix(tipBase, tipWild, rewildMix.mul(0.84));
    let col = mix(rootColor, tipColor, smoothstep(0.04, 0.92, h));
    col = col.mul(mix(0.82, 1.16, variation));
    // Wet darkening on damp Bremen grass
    col = col.mul(mix(float(1.0), float(0.62), uWetness.mul(0.72)));

    // Subsurface backlighting when looking into low morning/evening sun across the grass blades!
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const backLight = pow(max(dot(viewDir.negate(), normalize(uSunDir)), 0.0), 3.2);
    const sss = pow(h, 1.8).mul(uDaylight).mul(float(0.045).add(backLight.mul(0.24)));
    return col.add(vec3(0.26, 0.30, 0.08).mul(sss));
  })();

  grassMat.roughnessNode = Fn(() => mix(float(0.86), float(0.34), uWetness.mul(0.78)))();

  const nearTuftGeo = create3DGrassClusterGeometry(12, 0.23, 0.13, 0.27);
  const midTuftGeo = create3DGrassClusterGeometry(7, 0.26, 0.16, 0.32);
  const reedClumpGeo = create3DReedClumpGeometry();

  const isSmallScreen = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 560px)').matches;
  const nearCount = Math.round((isSmallScreen ? 5500 : 15500) * Math.min(1.15, qualityScale));
  const baseTrackCount = Math.round((isSmallScreen ? 15000 : 38000) * qualityScale);
  const baseLawnCount = Math.round((isSmallScreen ? 10000 : 28000) * qualityScale);

  const dummy = new THREE.Object3D();

  // Helper: check if world position is clear for natural grass growth (excludes buildings, asphalt, Sandbahn & ponds)
  const tmpTowerLoc = new THREE.Vector3();
  const cosNegTr = Math.cos(-TRACK_ROTATION);
  const sinNegTr = Math.sin(-TRACK_ROTATION);
  function canGrowGrassAt(wx, wz) {
    if (Math.abs(wx) > GROUND_WIDTH * 0.49 || Math.abs(wz) > GROUND_DEPTH * 0.49) return false;
    if (isInPond(wx, wz, 0.6)) return false;
    if (isShortMowedGolfZone(wx, wz)) return false;
    if (sampleHardMaskCpu(wx, wz) > 0.48) return false;

    // Exclude tower, historic grandstand, rear glass canopy, and ATLANTIC hotel footprints
    tmpTowerLoc.set(wx, 0, wz);
    worldToTowerLocal(tmpTowerLoc, tmpTowerLoc);
    const tx = tmpTowerLoc.x;
    const tz = tmpTowerLoc.z;
    if (tx > -92 && tx < 65 && tz > -5.4 && tz < 32) return false;
    if (tx > -5 && tx < 5.5 && tz > -4 && tz < 5) return false;

    // Exclude the tan compacted Sandbahn service lane (leave only its turf borders)
    const rx = wx - TOWER_POSITION.x;
    const rz = wz - TOWER_POSITION.z;
    const trX = rx * cosNegTr + rz * sinNegTr;
    const trZ = -rx * sinNegTr + rz * cosNegTr;
    const rOval = ovalRadialDistance(trX, trZ);
    if (rOval > OVAL_SPEC.rOuter + 0.6 && rOval < OVAL_SPEC.rSandOuter - 0.3) return false;
    // Public S-curved gravel crossing
    if (trZ > -53 && trZ < -19 && trX > 246 && trX < 268) return false;
    return true;
  }

  // --- Zone 0: Player-Centered Ultra-Dense 3D Grass Carpet (0..26 m around viewer in Walk/Audience!) ---
  const nearGrass = new THREE.InstancedMesh(nearTuftGeo, grassMat, nearCount);
  nearGrass.name = 'Player-centered dense 3D grass carpet';
  nearGrass.receiveShadow = true;
  nearGrass.frustumCulled = false;
  scene.add(nearGrass);

  // Precompute deterministic world-snapped jittered polar/grid offsets for zero-popping streaming
  const nearRadius = 25.0;
  const nearGridStep = 2.0;
  let lastNearCellX = 99999;
  let lastNearCellZ = 99999;

  function rebuildNearGrass(anchorX, anchorZ, force = false) {
    const cx = Math.round(anchorX / nearGridStep) * nearGridStep;
    const cz = Math.round(anchorZ / nearGridStep) * nearGridStep;
    if (!force && cx === lastNearCellX && cz === lastNearCellZ) return;
    lastNearCellX = cx;
    lastNearCellZ = cz;

    const side = Math.ceil(Math.sqrt(nearCount));
    const cellW = (nearRadius * 2) / side;
    let idx = 0;

    for (let gy = 0; gy < side && idx < nearCount; gy++) {
      for (let gx = 0; gx < side && idx < nearCount; gx++) {
        // World-stable cell coordinates so blades NEVER shimmer or swim as the player walks!
        const wxBase = cx - nearRadius + gx * cellW;
        const wzBase = cz - nearRadius + gy * cellW;
        const cellHash = Math.round(wxBase * 10) * 73856093 + Math.round(wzBase * 10) * 19349663;
        const jx = (seededRandom(cellHash, 1) - 0.5) * cellW * 0.92;
        const jz = (seededRandom(cellHash, 2) - 0.5) * cellW * 0.92;
        const wx = wxBase + jx;
        const wz = wzBase + jz;

        const dist = Math.hypot(wx - cx, wz - cz);
        if (dist > nearRadius) continue;
        if (!canGrowGrassAt(wx, wz)) continue;

        const edgeFade = 1 - THREE.MathUtils.smoothstep(dist, nearRadius * 0.68, nearRadius);
        const h = sampleTerrainHeight(wx, wz);
        dummy.position.set(wx, h - 0.008, wz);
        dummy.rotation.set(0, seededRandom(cellHash, 3) * Math.PI * 2, 0);
        const scW = (0.85 + seededRandom(cellHash, 4) * 0.55) * (0.45 + 0.55 * edgeFade);
        const scH = (0.78 + seededRandom(cellHash, 5) * 0.68) * (0.35 + 0.65 * edgeFade);
        dummy.scale.set(scW, scH, scW);
        dummy.updateMatrix();
        nearGrass.setMatrixAt(idx++, dummy.matrix);
      }
    }
    nearGrass.count = idx;
    nearGrass.instanceMatrix.needsUpdate = true;
  }

  // Initialize dense near-field carpet around the Walk spawn / foreground immediately
  rebuildNearGrass(TOWER_POSITION.x + 18, TOWER_POSITION.z - 34, true);

  // --- Zone A: Full 1.8 km Curved Oval Racecourse Turf (3D curved blades!) ---
  const trackGrass = new THREE.InstancedMesh(midTuftGeo, grassMat, baseTrackCount);
  trackGrass.name = 'GPU-animated 3D curved oval racecourse turf';
  trackGrass.position.copy(TOWER_POSITION);
  trackGrass.rotation.y = TRACK_ROTATION;
  trackGrass.receiveShadow = true;

  const ovalSpine = sampleOvalLoop((OVAL_SPEC.rInner + OVAL_SPEC.rOuter) * 0.5, 4.0);
  const trackHalfBand = (OVAL_SPEC.rOuter - OVAL_SPEC.rInner) * 0.48;
  let placedTrack = 0;

  for (let i = 0; i < baseTrackCount; i++) {
    let lx;
    let lz;
    if (i < baseTrackCount * 0.58) {
      const s = seededRandom(i, 21);
      const u = (s + seededRandom(i, 26)) * 0.5;
      lx = THREE.MathUtils.lerp(-115, 235, u);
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

    if (lz > -52 && lz < -20 && lx > 246 && lx < 268) continue;

    dummy.position.set(lx, terrainAtTrackLocal(lx, lz) - 0.005, lz);
    dummy.rotation.set(0, seededRandom(i, 23) * Math.PI * 2, 0);
    const w = 0.85 + seededRandom(i, 24) * 0.65;
    const h = 0.72 + seededRandom(i, 25) * 0.68;
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    trackGrass.setMatrixAt(placedTrack++, dummy.matrix);
  }
  trackGrass.count = placedTrack;
  trackGrass.instanceMatrix.needsUpdate = true;
  scene.add(trackGrass);

  // --- Zone B: Tightly Bounded Sloping Foreground Lawn + Rewilded Infield Meadows ---
  const lawnGrass = new THREE.InstancedMesh(midTuftGeo, grassMat, baseLawnCount);
  lawnGrass.name = 'Tower sloping lawn & rewilded Galopprennbahn infield meadow';
  lawnGrass.position.copy(TOWER_POSITION);
  lawnGrass.rotation.y = TOWER_ROTATION;
  lawnGrass.receiveShadow = true;

  let placedLawn = 0;
  for (let i = 0; i < baseLawnCount * 1.65 && placedLawn < baseLawnCount; i++) {
    let lx;
    let lz;
    let wildScale = 1.0;

    if (i % 5 !== 0) {
      const angle = seededRandom(i, 31) * Math.PI * 2;
      const rad = Math.pow(seededRandom(i, 32), 0.72);
      lx = 8 + Math.cos(angle) * rad * 56;
      lz = -12.5 + Math.sin(angle) * rad * 15;
      if (lz > -3.0) continue;
      if (lx < -5 && lz > -6.0) continue;
      if (lx > 57 && lz > -13.0) continue;
      const tl = towerLocalToTrackLocal(lx, lz);
      const rOval = ovalRadialDistance(tl.x, tl.z);
      if (rOval < OVAL_SPEC.rSandOuter + 0.5) continue;
      wildScale = 0.96;
    } else {
      const angle = seededRandom(i, 36) * Math.PI * 2;
      const rad = Math.sqrt(seededRandom(i, 37));
      const tx = OVAL_SPEC.cx + Math.cos(angle) * rad * (OVAL_SPEC.straightHalf + OVAL_SPEC.rInner - 18);
      const tz = OVAL_SPEC.cz + Math.sin(angle) * rad * (OVAL_SPEC.rInner - 14);
      if (ovalRadialDistance(tx, tz) > OVAL_SPEC.rInner - 5) continue;
      const dRot = TRACK_ROTATION - TOWER_ROTATION;
      lx = tx * Math.cos(dRot) + tz * Math.sin(dRot);
      lz = -tx * Math.sin(dRot) + tz * Math.cos(dRot);
      const wxCheck = TOWER_POSITION.x + lx * Math.cos(TOWER_ROTATION) + lz * Math.sin(TOWER_ROTATION);
      const wzCheck = TOWER_POSITION.z - lx * Math.sin(TOWER_ROTATION) + lz * Math.cos(TOWER_ROTATION);
      if (isShortMowedGolfZone(wxCheck, wzCheck)) continue;
      wildScale = tx > 240 ? 2.15 : 1.38;
    }

    dummy.position.set(lx, terrainAtTowerLocal(lx, lz) - 0.005, lz);
    dummy.rotation.set(0, seededRandom(i, 33) * Math.PI * 2, 0);
    const w = (0.88 + seededRandom(i, 34) * 0.65) * wildScale;
    const h = (0.76 + seededRandom(i, 35) * 0.78) * wildScale;
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    lawnGrass.setMatrixAt(placedLawn++, dummy.matrix);
  }
  lawnGrass.count = placedLawn;
  lawnGrass.instanceMatrix.needsUpdate = true;
  scene.add(lawnGrass);

  // --- Zone C: Shoreline Reeds & Cattails + Unmowed White Rail-Post Weed Clumps ---
  const reedPositions = [];
  if (natureData?.water?.length) {
    for (const pond of natureData.water) {
      const pts = pond.points;
      if (!pts || pts.length < 3) continue;
      for (let i = 0; i < pts.length; i++) {
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[(i + 1) % pts.length];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const steps = Math.max(1, Math.round(segLen / 1.7));
        for (let s = 0; s < steps; s++) {
          const t = s / steps;
          const idx = reedPositions.length;
          const jx = (seededRandom(idx, 91) - 0.5) * 2.4;
          const jz = (seededRandom(idx, 92) - 0.5) * 2.4;
          reedPositions.push([x0 + (x1 - x0) * t + jx, z0 + (z1 - z0) * t + jz, 1.0]);
        }
      }
    }
  }
  // Also tuck tall unmowed grass tufts right around white racecourse rail post bases (real-world mowing detail!)
  if (railPostWorldPositions?.length) {
    for (let i = 0; i < railPostWorldPositions.length; i++) {
      const [px, pz] = railPostWorldPositions[i];
      for (let k = 0; k < 2; k++) {
        const ang = seededRandom(i * 3 + k, 141) * Math.PI * 2;
        const rad = 0.14 + seededRandom(i * 3 + k, 142) * 0.34;
        reedPositions.push([px + Math.cos(ang) * rad, pz + Math.sin(ang) * rad, 0.34]);
      }
    }
  }

  let placedReeds = 0;
  if (reedPositions.length > 0) {
    const reedMesh = new THREE.InstancedMesh(reedClumpGeo, grassMat, reedPositions.length);
    reedMesh.name = 'Pond shoreline reeds & rail-post unmowed tufts';
    reedMesh.receiveShadow = true;
    reedPositions.forEach(([wx, wz, scaleMul], i) => {
      dummy.position.set(wx, sampleTerrainHeight(wx, wz) - 0.04, wz);
      dummy.rotation.set(0, seededRandom(i, 93) * Math.PI * 2, 0);
      const rw = (0.85 + seededRandom(i, 94) * 0.65) * (scaleMul > 0.6 ? 1.15 : 0.72);
      const rh = (0.75 + seededRandom(i, 95) * 0.55) * scaleMul;
      dummy.scale.set(rw, rh, rw);
      dummy.updateMatrix();
      reedMesh.setMatrixAt(placedReeds++, dummy.matrix);
    });
    reedMesh.instanceMatrix.needsUpdate = true;
    scene.add(reedMesh);
  }

  // -------------------------------------------------------------------------
  // 2. Multi-Species Handcrafted Botanical GLB Forest + Hawthorn Scrub Undergrowth
  //    (Bremen Oak/Linden, Silver Birch, Pond Willow, Hawthorn Scrub)
  // -------------------------------------------------------------------------
  const treeRecords = [];
  if (natureData?.trees?.length) {
    for (const t of natureData.trees) {
      treeRecords.push(t);
    }
  }
  // Ensure iconic mature Bremen oaks frame the tower & curved Führring saddle paddock behind the grandstand
  const backdropTrees = [
    [-22, 16, 17.5, 6.2, 0],
    [-12, 18, 19.5, 6.8, 0],
    [-2, 20, 18.8, 6.5, 0],
    [10, 22, 19.2, 6.6, 0],
    [22, 26, 18.5, 6.4, 0],
    [34, 29, 20.0, 7.0, 0],
    [46, 32, 19.0, 6.5, 0],
    [58, 30, 18.4, 6.4, 0],
    [-34, 24, 17.8, 6.2, 0],
    [14, 42, 18.2, 6.2, 1], // Silver Birch beside paddock ring
    [28, 40, 19.4, 6.8, 0],
    [44, 45, 19.0, 6.6, 0],
    [66, 26, 17.5, 6.2, 0],
  ];
  for (const [lx, lz, h, c, sp] of backdropTrees) {
    const wx = TOWER_POSITION.x + lx * Math.cos(TOWER_ROTATION) + lz * Math.sin(TOWER_ROTATION);
    const wz = TOWER_POSITION.z - lx * Math.sin(TOWER_ROTATION) + lz * Math.cos(TOWER_ROTATION);
    if (treeRecords.every((t) => Math.hypot(t[0] - wx, t[1] - wz) > 6.5)) {
      treeRecords.push([wx, wz, h, c, sp]);
    }
  }

  // Populate Rapier trunk colliders synchronously right now (with exact ground y + trunk height!)
  const treeColliders = [];
  for (const [wx, wz, height] of treeRecords) {
    if (Math.hypot(wx - TOWER_POSITION.x, wz - TOWER_POSITION.z) < 220) {
      treeColliders.push({
        x: wx,
        y: sampleTerrainHeight(wx, wz),
        z: wz,
        height: Math.max(3.5, height * 0.45),
        radius: Math.max(0.28, height * 0.03),
      });
    }
  }

  // Group tree instances by species (0 = Bremen Oak, 1 = Silver Birch, 2 = Pond Willow)
  const bySpecies = [[], [], []];
  treeRecords.forEach((rec) => {
    const sp = rec[4] === 1 ? 1 : rec[4] === 2 ? 2 : 0;
    bySpecies[sp].push(rec);
  });
  const scrubRecords = natureData?.scrub || [];

  // Shared PBR bark textures + species botanical leaf atlases
  const barkNormalTex = loadDataTex('./assets/textures/pbr/bark-normal.png', true);
  const oakBarkTex = loadColorTex('./assets/textures/pbr/bark-oak.jpg', true);
  const birchBarkTex = loadColorTex('./assets/textures/pbr/bark-birch.jpg', true);

  function createBarkMaterial(albedoTex, tintHex = 0xffffff) {
    const mat = new THREE.MeshStandardNodeMaterial({
      color: tintHex,
      map: albedoTex,
      roughness: 0.92,
      metalness: 0.0,
    });
    mat.normalNode = normalMap(texture(barkNormalTex, uv().mul(vec2(1.5, 2.2))), vec2(1.15, 1.15));
    mat.colorNode = Fn(() => {
      const texCol = texture(albedoTex, uv()).rgb;
      const vAo = attribute('color', 'vec3');
      const wetDark = mix(float(1.0), float(0.68), uWetness.mul(0.75));
      return texCol.mul(vAo).mul(wetDark);
    })();
    return mat;
  }

  function createFoliageMaterial(leafAtlasUrl, tintVec, swayAmp = 0.032) {
    const leafTex = loadColorTex(leafAtlasUrl, false);
    const mat = new THREE.MeshStandardNodeMaterial({
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.78,
      metalness: 0.0,
    });

    // Wind sway on outer upper canopy boughs
    mat.positionNode = Fn(() => {
      const pos = positionLocal.toVar();
      const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
      const hMask = smoothstep(0.18, 0.96, pos.y);
      const phase = dot(worldOrigin.xz, vec2(0.08, 0.11)).add(pos.x.mul(2.4)).add(pos.z.mul(2.1));
      const gust = sin(time.mul(float(1.05).add(uWindStrength.mul(1.45))).add(phase));
      const disp = gust.mul(hMask).mul(float(swayAmp * 0.45).add(uWindStrength.mul(swayAmp)));
      pos.x.addAssign(disp.mul(uWindDir.x));
      pos.z.addAssign(disp.mul(uWindDir.y));
      return pos;
    })();

    mat.opacityNode = Fn(() => texture(leafTex, uv()).a)();

    // Rich botanical albedo * baked spherical crown AO * per-tree autumn variation + sunlit leaf translucency!
    mat.colorNode = Fn(() => {
      const texCol = texture(leafTex, uv()).rgb;
      const vCol = attribute('color', 'vec3');
      const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
      const treeHash = fract(sin(dot(worldOrigin.xz, vec2(12.9898, 78.233))).mul(43758.5453));
      const autumn = smoothstep(0.62, 0.98, treeHash);
      const seasonalTint = mix(tintVec, vec3(1.16, 0.98, 0.62), autumn.mul(0.55));
      let col = texCol.mul(vCol).mul(seasonalTint).mul(mix(0.84, 1.12, treeHash));
      col = col.mul(mix(float(1.0), float(0.66), uWetness.mul(0.7)));

      // Soft sun subsurface glow through leaf edges
      const viewDir = normalize(cameraPosition.sub(positionWorld));
      const backSun = pow(max(dot(viewDir.negate(), normalize(uSunDir)), 0.0), 2.8);
      const rimGlow = vec3(0.18, 0.24, 0.07).mul(backSun.mul(uDaylight).mul(0.28));
      return col.add(rimGlow);
    })();

    mat.roughnessNode = Fn(() => mix(float(0.80), float(0.40), uWetness.mul(0.75)))();
    return mat;
  }

  const oakBarkMat = createBarkMaterial(oakBarkTex, 0xffffff);
  const birchBarkMat = createBarkMaterial(birchBarkTex, 0xffffff);
  const willowBarkMat = createBarkMaterial(oakBarkTex, 0xbab4a4);

  const speciesConfigs = [
    {
      name: 'Bremen Oak & Linden forest',
      url: './assets/models/trees/bremen-oak.glb',
      barkMat: oakBarkMat,
      foliageMat: createFoliageMaterial('./assets/textures/foliage/oak-leaves.png', vec3(0.92, 0.98, 0.88), 0.032),
      records: bySpecies[0],
      xzScaleMul: 2.85,
      yScaleMul: 1.04,
    },
    {
      name: 'Silver Birch woodland',
      url: './assets/models/trees/silver-birch.glb',
      barkMat: birchBarkMat,
      foliageMat: createFoliageMaterial('./assets/textures/foliage/birch-leaves.png', vec3(1.02, 1.04, 0.86), 0.044),
      records: bySpecies[1],
      xzScaleMul: 2.25,
      yScaleMul: 1.08,
    },
    {
      name: 'Pondside Weeping Willow grove',
      url: './assets/models/trees/pond-willow.glb',
      barkMat: willowBarkMat,
      foliageMat: createFoliageMaterial('./assets/textures/foliage/willow-leaves.png', vec3(0.92, 1.02, 0.90), 0.052),
      records: bySpecies[2],
      xzScaleMul: 2.75,
      yScaleMul: 0.96,
    },
  ];

  const gltfLoader = new GLTFLoader();
  const forestGroup = new THREE.Group();
  forestGroup.name = 'Multi-species Bremen Galopprennbahn woodland';
  scene.add(forestGroup);

  function extractWoodAndFoliage(gltfScene) {
    let woodGeo = null;
    let foliageGeo = null;
    gltfScene.traverse((obj) => {
      if (!obj.isMesh) return;
      const matName = (obj.material?.name || '').toLowerCase();
      if (matName.includes('bark') || !woodGeo) {
        if (!woodGeo && !matName.includes('foliage')) woodGeo = obj.geometry;
      }
      if (matName.includes('foliage')) {
        foliageGeo = obj.geometry;
      }
    });
    return { woodGeo, foliageGeo };
  }

  for (const cfg of speciesConfigs) {
    if (!cfg.records.length) continue;
    gltfLoader.load(
      cfg.url,
      (gltf) => {
        const { woodGeo, foliageGeo } = extractWoodAndFoliage(gltf.scene);
        if (!woodGeo || !foliageGeo) return;
        const count = cfg.records.length;
        const woodInst = new THREE.InstancedMesh(woodGeo, cfg.barkMat, count);
        const foliageInst = new THREE.InstancedMesh(foliageGeo, cfg.foliageMat, count);
        woodInst.name = `${cfg.name} (trunks)`;
        foliageInst.name = `${cfg.name} (canopies)`;
        woodInst.castShadow = true;
        woodInst.receiveShadow = true;
        foliageInst.castShadow = true;
        foliageInst.receiveShadow = true;

        cfg.records.forEach(([wx, wz, height, crownRad], i) => {
          const y = sampleTerrainHeight(wx, wz) - 0.08;
          const yaw = seededRandom(i, 71) * Math.PI * 2;
          const leanX = (seededRandom(i, 72) - 0.5) * 0.065;
          const leanZ = (seededRandom(i, 73) - 0.5) * 0.065;
          const scY = height * cfg.yScaleMul;
          const scXZ = Math.max(height * 1.04, crownRad * cfg.xzScaleMul);
          dummy.position.set(wx, y, wz);
          dummy.rotation.set(leanX, yaw, leanZ);
          dummy.scale.set(scXZ, scY, scXZ);
          dummy.updateMatrix();
          woodInst.setMatrixAt(i, dummy.matrix);
          foliageInst.setMatrixAt(i, dummy.matrix);
        });
        woodInst.instanceMatrix.needsUpdate = true;
        foliageInst.instanceMatrix.needsUpdate = true;
        forestGroup.add(woodInst, foliageInst);
      },
      undefined,
      (err) => console.warn(`Botanical GLB failed (${cfg.url}):`, err)
    );
  }

  // Mount ~232 Hawthorn / Scrub undergrowth thickets around tree bases, ditches & pond banks!
  if (scrubRecords.length > 0) {
    const scrubFoliageMat = createFoliageMaterial(
      './assets/textures/foliage/scrub-leaves.png',
      vec3(0.86, 0.94, 0.80),
      0.024
    );
    gltfLoader.load(
      './assets/models/trees/hawthorn-scrub.glb',
      (gltf) => {
        const { woodGeo, foliageGeo } = extractWoodAndFoliage(gltf.scene);
        if (!woodGeo || !foliageGeo) return;
        const count = scrubRecords.length;
        const swInst = new THREE.InstancedMesh(woodGeo, oakBarkMat, count);
        const sfInst = new THREE.InstancedMesh(foliageGeo, scrubFoliageMat, count);
        sfInst.name = 'Hawthorn & paddock scrub undergrowth';
        sfInst.castShadow = true;
        sfInst.receiveShadow = true;

        scrubRecords.forEach(([wx, wz, h, rad], i) => {
          dummy.position.set(wx, sampleTerrainHeight(wx, wz) - 0.06, wz);
          dummy.rotation.set(0, seededRandom(i, 81) * Math.PI * 2, 0);
          dummy.scale.set(rad * 1.15, h, rad * 1.15);
          dummy.updateMatrix();
          swInst.setMatrixAt(i, dummy.matrix);
          sfInst.setMatrixAt(i, dummy.matrix);
        });
        swInst.instanceMatrix.needsUpdate = true;
        sfInst.instanceMatrix.needsUpdate = true;
        forestGroup.add(swInst, sfInst);
      },
      undefined,
      (err) => console.warn('Scrub GLB failed:', err)
    );
  }

  // -------------------------------------------------------------------------
  // 3. Weather-Driven Rain Streaks + Low Marshland Mist + Bremen Birds
  // -------------------------------------------------------------------------
  const rainCount = isSmallScreen ? 900 : 2200;
  const rainGeo = new THREE.BufferGeometry();
  const rainPos = new Float32Array(rainCount * 6);
  const rainMeta = [];
  for (let i = 0; i < rainCount; i++) {
    const rx = (seededRandom(i, 101) - 0.5) * 90;
    const ry = seededRandom(i, 102) * 34;
    const rz = (seededRandom(i, 103) - 0.5) * 90;
    const speed = 15 + seededRandom(i, 104) * 9;
    rainMeta.push({ rx, ry, rz, speed });
  }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xc8dae2,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  scene.add(rainLines);

  // Low-lying marshland ground mist ribbons drifting across ponds & infield
  const mistCanvas = document.createElement('canvas');
  mistCanvas.width = mistCanvas.height = 128;
  const mctx = mistCanvas.getContext('2d');
  const mg = mctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  mg.addColorStop(0, 'rgba(218, 228, 226, 0.32)');
  mg.addColorStop(0.5, 'rgba(192, 206, 204, 0.14)');
  mg.addColorStop(1, 'rgba(180, 196, 194, 0.0)');
  mctx.fillStyle = mg;
  mctx.fillRect(0, 0, 128, 128);
  const mistTex = new THREE.CanvasTexture(mistCanvas);

  const mistMat = new THREE.MeshBasicMaterial({
    map: mistTex,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mistGroup = new THREE.Group();
  const mistPlanes = [];
  const mistGeo = new THREE.PlaneGeometry(58, 14);
  for (let i = 0; i < 24; i++) {
    const m = new THREE.Mesh(mistGeo, mistMat);
    const angle = seededRandom(i, 121) * Math.PI * 2;
    const dist = 35 + seededRandom(i, 122) * 260;
    const wx = TOWER_POSITION.x + Math.cos(angle) * dist;
    const wz = TOWER_POSITION.z + Math.sin(angle) * dist;
    m.position.set(wx, sampleTerrainHeight(wx, wz) + 4.2 + seededRandom(i, 123) * 3.5, wz);
    m.rotation.y = seededRandom(i, 124) * Math.PI;
    mistGroup.add(m);
    mistPlanes.push({ mesh: m, baseX: wx, baseZ: wz, phase: seededRandom(i, 125) * 6.28 });
  }
  scene.add(mistGroup);

  // Ambient Bremen birds gliding above the infield ponds & trees during daylight
  const birdCount = 12;
  const birdWingGeo = new THREE.BufferGeometry();
  birdWingGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-0.38, 0.05, 0, 0, 0, 0.12, 0, 0, -0.1, 0, 0, 0.12, 0.38, 0.05, 0, 0, 0, -0.1]), 3)
  );
  birdWingGeo.computeVertexNormals();
  const birdMat = new THREE.MeshStandardNodeMaterial({ color: 0x1d2324, roughness: 0.85, side: THREE.DoubleSide });
  const birdGroup = new THREE.Group();
  const birds = [];
  for (let i = 0; i < birdCount; i++) {
    const mesh = new THREE.Mesh(birdWingGeo, birdMat);
    birdGroup.add(mesh);
    birds.push({
      mesh,
      radius: 45 + seededRandom(i, 131) * 145,
      height: 22 + seededRandom(i, 132) * 34,
      speed: 0.08 + seededRandom(i, 133) * 0.08,
      phase: seededRandom(i, 134) * Math.PI * 2,
      flapSpeed: 5.5 + seededRandom(i, 135) * 3.5,
    });
  }
  scene.add(birdGroup);

  function updateFromWeather(state) {
    uWindDir.value.copy(state.windVector);
    uWindStrength.value = state.windStrength;
    uWetness.value = state.wetness;
    uSunDir.value.copy(state.sunDirection);
    uDaylight.value = state.daylight;

    rainMat.opacity = THREE.MathUtils.clamp(state.rainStrength * 0.42, 0, 0.46);
    rainLines.visible = state.rainStrength > 0.04;
    mistMat.opacity = THREE.MathUtils.clamp(state.mistStrength * 0.55 + state.humidity * 0.12, 0, 0.52);
    mistGroup.visible = mistMat.opacity > 0.02;
    birdGroup.visible = state.daylight > 0.18 && state.rainStrength < 0.6;
  }

  function update(delta, nowSec, state, camPos, playerPos) {
    if (playerPos) {
      uPlayerPos.value.copy(playerPos);
      rebuildNearGrass(playerPos.x, playerPos.z);
    } else if (camPos) {
      uPlayerPos.value.set(9999, 0, 9999);
      // Keep dense near-field 3D grass anchored around camera when hovering near ground
      if (camPos.y < 32) {
        rebuildNearGrass(camPos.x, camPos.z);
      }
    }

    if (rainLines.visible && camPos) {
      const posAttr = rainGeo.attributes.position;
      const arr = posAttr.array;
      const wx = state.windVector.x * (1.2 + state.windStrength * 3.8);
      const wz = state.windVector.y * (1.2 + state.windStrength * 3.8);
      for (let i = 0; i < rainCount; i++) {
        const m = rainMeta[i];
        m.ry -= m.speed * delta;
        m.rx += wx * delta;
        m.rz += wz * delta;
        if (m.ry < -2) m.ry += 36;
        if (m.rx > 45) m.rx -= 90;
        if (m.rx < -45) m.rx += 90;
        if (m.rz > 45) m.rz -= 90;
        if (m.rz < -45) m.rz += 90;
        const x = camPos.x + m.rx;
        const y = Math.max(0, camPos.y - 6) + m.ry;
        const z = camPos.z + m.rz;
        const base = i * 6;
        arr[base] = x;
        arr[base + 1] = y;
        arr[base + 2] = z;
        arr[base + 3] = x + wx * 0.045;
        arr[base + 4] = y - 0.68;
        arr[base + 5] = z + wz * 0.045;
      }
      posAttr.needsUpdate = true;
    }

    if (mistGroup.visible) {
      for (const mp of mistPlanes) {
        mp.mesh.position.x = mp.baseX + Math.sin(nowSec * 0.08 + mp.phase) * 18;
        mp.mesh.position.z = mp.baseZ + Math.cos(nowSec * 0.06 + mp.phase) * 14;
        if (camPos) mp.mesh.lookAt(camPos.x, mp.mesh.position.y, camPos.z);
      }
    }

    if (birdGroup.visible) {
      for (const b of birds) {
        const a = nowSec * b.speed + b.phase;
        const bx = TOWER_POSITION.x + Math.cos(a) * b.radius;
        const bz = TOWER_POSITION.z + Math.sin(a) * b.radius;
        b.mesh.position.set(bx, b.height + Math.sin(nowSec * 0.7 + b.phase) * 2.5, bz);
        b.mesh.rotation.y = -a;
        b.mesh.scale.y = 0.3 + Math.abs(Math.sin(nowSec * b.flapSpeed + b.phase)) * 1.6;
      }
    }
  }

  return {
    treeCount: treeRecords.length,
    scrubCount: scrubRecords.length,
    grassCount: nearCount + placedTrack + placedLawn + placedReeds,
    treeColliders,
    updateFromWeather,
    update,
  };
}
