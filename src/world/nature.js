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
import { classifyGolfSurface, isShortMowedGolfZone } from '../golf/courseData.js';

/**
 * Build a lush 3D curved, tapered multi-blade grass cluster geometry.
 * Includes angled outward ground-cover blades so soil gaps disappear up close,
 * plus taller arching crown blades that catch wind waves and sunlight!
 */
function create3DGrassClusterGeometry(bladeCount = 15, radius = 0.25, minH = 0.09, maxH = 0.27) {
  const segs = 3;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vertOffset = 0;

  for (let b = 0; b < bladeCount; b++) {
    const isUnderstory = b < Math.floor(bladeCount * 0.35);
    const angle = (b / bladeCount) * Math.PI * 2 + seededRandom(b, 601) * 0.72;
    const r = Math.pow(seededRandom(b, 602), 0.62) * radius;
    const bx = Math.cos(angle) * r;
    const bz = Math.sin(angle) * r;
    const yaw = isUnderstory ? angle + (seededRandom(b, 603) - 0.5) * 0.7 : seededRandom(b, 603) * Math.PI * 2;
    const h = isUnderstory
      ? THREE.MathUtils.lerp(minH * 0.8, minH * 1.45, seededRandom(b, 604))
      : THREE.MathUtils.lerp(minH * 1.15, maxH, seededRandom(b, 604));
    const baseW = THREE.MathUtils.lerp(0.022, 0.036, seededRandom(b, 605));
    // Understory blades splay wider outward to carpet the floor seamlessly
    const lean = isUnderstory
      ? THREE.MathUtils.lerp(0.11, 0.21, seededRandom(b, 606))
      : THREE.MathUtils.lerp(0.045, 0.16, seededRandom(b, 606));
    const sideX = Math.cos(yaw);
    const sideZ = Math.sin(yaw);
    const fwdX = -sideZ;
    const fwdZ = sideX;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const arch = t * t * lean;
      const y = h * (t - 0.14 * t * t * t);
      const cx = bx + fwdX * arch;
      const cz = bz + fwdZ * arch;

      // Soft blended upward/outward normal for velvety continuous meadow shading
      const nx = fwdX * (0.24 + 0.32 * t);
      const ny = 0.90 - 0.16 * t;
      const nz = fwdZ * (0.24 + 0.32 * t);
      const nLen = Math.hypot(nx, ny, nz) || 1;

      if (s < segs) {
        const halfW = baseW * (1 - t * 0.76) * 0.5;
        positions.push(cx - sideX * halfW, y, cz - sideZ * halfW);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(0, t);

        positions.push(cx + sideX * halfW, y, cz + sideZ * halfW);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(1, t);
      } else {
        positions.push(cx, y, cz);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(0.5, 1.0);
      }
    }

    for (let s = 0; s < segs - 1; s++) {
      const row0 = vertOffset + s * 2;
      const row1 = row0 + 2;
      indices.push(row0, row0 + 1, row1, row0 + 1, row1 + 1, row1);
    }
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

function create3DReedClumpGeometry() {
  return create3DGrassClusterGeometry(9, 0.25, 0.72, 1.38);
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

  // Shared live weather, player & golf-ball interaction uniforms
  const uWindDir = uniform(new THREE.Vector2(1, 0));
  const uWindStrength = uniform(0.6);
  const uWetness = uniform(0.25);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.4, -0.8));
  const uDaylight = uniform(0.2);
  const uPlayerPos = uniform(new THREE.Vector3(9999, 0, 9999));
  const uBallPos = uniform(new THREE.Vector3(9999, 99, 9999));
  const uBallVelXZ = uniform(new THREE.Vector2(0, 0));

  // -------------------------------------------------------------------------
  // 0. Live Persistent GPU Grass-Wake & Bend Field (128x128 world-anchored DataTexture!)
  //    R = bendX (-1..1), G = bendZ (-1..1), B = flatten/trample (0..1)
  //    Stamps continuous rolling golf ball furrows & footsteps that spring back over ~3.5 s!
  // -------------------------------------------------------------------------
  const WAKE_RES = 128;
  const WAKE_SPAN = 44.0; // covers 44 m x 44 m high-res wake window (~0.34 m/texel)
  const wakeData = new Uint8Array(WAKE_RES * WAKE_RES * 4);
  for (let i = 0; i < WAKE_RES * WAKE_RES; i++) {
    wakeData[i * 4] = 128;
    wakeData[i * 4 + 1] = 128;
    wakeData[i * 4 + 2] = 0;
    wakeData[i * 4 + 3] = 255;
  }
  const wakeTex = new THREE.DataTexture(wakeData, WAKE_RES, WAKE_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  wakeTex.minFilter = THREE.LinearFilter;
  wakeTex.magFilter = THREE.LinearFilter;
  wakeTex.wrapS = THREE.ClampToEdgeWrapping;
  wakeTex.wrapT = THREE.ClampToEdgeWrapping;
  wakeTex.needsUpdate = true;

  const uWakeCenter = uniform(new THREE.Vector2(TOWER_POSITION.x, TOWER_POSITION.z));
  let wakeOriginX = TOWER_POSITION.x;
  let wakeOriginZ = TOWER_POSITION.z;
  let wakeDirty = false;
  let wakeActivePixels = 0;
  let prevBallStamp = null;

  function recenterWake(targetX, targetZ) {
    const texelSize = WAKE_SPAN / WAKE_RES;
    const dxTex = Math.round((targetX - wakeOriginX) / texelSize);
    const dzTex = Math.round((targetZ - wakeOriginZ) / texelSize);
    if (Math.abs(dxTex) < 10 && Math.abs(dzTex) < 10) return;

    // Shift existing wake buffer by exact integer texels so carved trails stay world-locked!
    const copy = new Uint8Array(wakeData);
    for (let z = 0; z < WAKE_RES; z++) {
      const srcZ = z + dzTex;
      for (let x = 0; x < WAKE_RES; x++) {
        const srcX = x + dxTex;
        const dstI = (z * WAKE_RES + x) * 4;
        if (srcX >= 0 && srcX < WAKE_RES && srcZ >= 0 && srcZ < WAKE_RES) {
          const srcI = (srcZ * WAKE_RES + srcX) * 4;
          wakeData[dstI] = copy[srcI];
          wakeData[dstI + 1] = copy[srcI + 1];
          wakeData[dstI + 2] = copy[srcI + 2];
          wakeData[dstI + 3] = 255;
        } else {
          wakeData[dstI] = 128;
          wakeData[dstI + 1] = 128;
          wakeData[dstI + 2] = 0;
          wakeData[dstI + 3] = 255;
        }
      }
    }
    wakeOriginX += dxTex * texelSize;
    wakeOriginZ += dzTex * texelSize;
    uWakeCenter.value.set(wakeOriginX, wakeOriginZ);
    wakeDirty = true;
  }

  function stampWakeDisc(wx, wz, radiusM, strength, dirX = 0, dirZ = 0) {
    const u = (wx - wakeOriginX) / WAKE_SPAN + 0.5;
    const v = (wz - wakeOriginZ) / WAKE_SPAN + 0.5;
    if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) return;

    const texelSize = WAKE_SPAN / WAKE_RES;
    const cx = u * (WAKE_RES - 1);
    const cz = v * (WAKE_RES - 1);
    const rTex = Math.max(1.2, radiusM / texelSize);
    const x0 = Math.max(0, Math.floor(cx - rTex));
    const x1 = Math.min(WAKE_RES - 1, Math.ceil(cx + rTex));
    const z0 = Math.max(0, Math.floor(cz - rTex));
    const z1 = Math.min(WAKE_RES - 1, Math.ceil(cz + rTex));

    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const rx = x - cx;
        const rz = z - cz;
        const dist = Math.hypot(rx, rz);
        if (dist > rTex) continue;
        const falloff = 1 - dist / rTex;
        const smoothF = falloff * falloff * (3 - 2 * falloff);
        const flatAdd = Math.min(1, smoothF * strength);

        // Blend radial outward parting + forward momentum push!
        let px = dist > 0.05 ? rx / dist : dirX;
        let pz = dist > 0.05 ? rz / dist : dirZ;
        px = px * 0.72 + dirX * 0.45;
        pz = pz * 0.72 + dirZ * 0.45;
        const pLen = Math.hypot(px, pz) || 1;
        px /= pLen;
        pz /= pLen;

        const idx = (z * WAKE_RES + x) * 4;
        const curFlat = wakeData[idx + 2] / 255;
        const nextFlat = Math.min(1, Math.max(curFlat, flatAdd));
        if (nextFlat > 0.01) {
          const curBx = (wakeData[idx] - 128) / 127;
          const curBz = (wakeData[idx + 1] - 128) / 127;
          const blend = Math.min(1, flatAdd * 0.85);
          const nBx = THREE.MathUtils.clamp(curBx * (1 - blend) + px * blend, -1, 1);
          const nBz = THREE.MathUtils.clamp(curBz * (1 - blend) + pz * blend, -1, 1);
          wakeData[idx] = Math.round(128 + nBx * 127);
          wakeData[idx + 1] = Math.round(128 + nBz * 127);
          wakeData[idx + 2] = Math.round(nextFlat * 255);
          wakeDirty = true;
          wakeActivePixels++;
        }
      }
    }
  }

  function stepWakeRecovery(delta) {
    if (wakeActivePixels <= 0 && !wakeDirty) return;
    // Elastic spring-back over ~3.5 seconds so parted golf trails stay visible then recover organically!
    const decay = Math.max(1, Math.round(delta * 68));
    let stillActive = 0;
    for (let i = 0; i < WAKE_RES * WAKE_RES; i++) {
      const idx = i * 4;
      const flat = wakeData[idx + 2];
      if (flat > 0) {
        const nextF = Math.max(0, flat - decay);
        wakeData[idx + 2] = nextF;
        if (nextF === 0) {
          wakeData[idx] = 128;
          wakeData[idx + 1] = 128;
        } else {
          // Relax bend direction gently toward neutral
          wakeData[idx] += Math.sign(128 - wakeData[idx]);
          wakeData[idx + 1] += Math.sign(128 - wakeData[idx + 1]);
          stillActive++;
        }
        wakeDirty = true;
      }
    }
    wakeActivePixels = stillActive;
    if (wakeDirty) {
      wakeTex.needsUpdate = true;
      wakeDirty = false;
    }
  }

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
  // 1. AAA Interactive 3D Curved-Blade Grass & Meadow System (~1,000,000+ blades!)
  //    Multi-layer traveling wind gusts + live golf ball parting + persistent wake trails!
  // -------------------------------------------------------------------------
  const grassMat = new THREE.MeshStandardNodeMaterial({
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0.0,
  });

  // Helper to sample wake texture in TSL (returns vec3(bendX, bendZ, flatten))
  const sampleGrassWake = Fn(([worldXZ]) => {
    const wuv = worldXZ.sub(uWakeCenter).div(WAKE_SPAN).add(0.5);
    const inBounds =
      smoothstep(0.0, 0.06, wuv.x)
        .mul(smoothstep(1.0, 0.94, wuv.x))
        .mul(smoothstep(0.0, 0.06, wuv.y))
        .mul(smoothstep(1.0, 0.94, wuv.y));
    const raw = texture(wakeTex, wuv.clamp(0.005, 0.995));
    const bx = raw.r.sub(0.5).mul(2.0).mul(inBounds);
    const bz = raw.g.sub(0.5).mul(2.0).mul(inBounds);
    const flat = raw.b.mul(inBounds);
    return vec3(bx, bz, flat);
  });

  grassMat.positionNode = Fn(() => {
    const pos = positionLocal.toVar();
    const h = clamp(uv().y, 0.0, 1.0);
    const bendWeight = pow(h, 1.75);

    const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    // Domain-warped traveling Bremen wind gusts + cross-eddies + crisp resonant blade flutter
    const warp = sin(worldOrigin.x.mul(0.032).add(time.mul(0.45)))
      .mul(cos(worldOrigin.z.mul(0.028).sub(time.mul(0.38))))
      .mul(1.8);
    const windPhase = dot(worldOrigin.xz, uWindDir.mul(0.095)).add(warp);
    const crossPhase = dot(worldOrigin.xz, vec2(uWindDir.y.negate(), uWindDir.x).mul(0.14));
    const speed = float(1.15).add(uWindStrength.mul(2.1));

    const macroGust = sin(time.mul(speed).sub(windPhase)).mul(0.62).add(0.45);
    const eddy = sin(time.mul(speed.mul(1.75)).sub(windPhase.mul(2.1)).add(crossPhase)).mul(0.32);
    const tipFlutter = sin(time.mul(float(3.6).add(uWindStrength.mul(3.4))).add(dot(worldOrigin.xz, vec2(3.7, 5.1)))).mul(0.14);

    // Steady directional wind lean + dynamic gust waves (compressing height slightly as blades arc over!)
    const windAmp = float(0.038).add(uWindStrength.mul(0.088));
    const swayAlong = bendWeight.mul(macroGust.add(eddy).add(tipFlutter)).mul(windAmp);
    const swayCross = bendWeight.mul(eddy.mul(0.55).add(tipFlutter.mul(0.6))).mul(windAmp);

    // 1. Live instantaneous golf-ball parting (razor-sharp radial separation right around the rolling ball!)
    const toBallXZ = worldOrigin.xz.sub(uBallPos.xz);
    const ballDistXZ = length(toBallXZ);
    const ballHeightGate = smoothstep(0.62, 0.05, worldOrigin.y.sub(uBallPos.y).abs());
    const ballPush = smoothstep(0.68, 0.06, ballDistXZ).mul(ballHeightGate).mul(bendWeight);
    const ballDir = toBallXZ.div(max(ballDistXZ, 0.002));
    // Blend radial outward parting with ball velocity push
    const ballBendX = ballDir.x.mul(0.92).add(uBallVelXZ.x.mul(0.32)).mul(ballPush).mul(0.34);
    const ballBendZ = ballDir.y.mul(0.92).add(uBallVelXZ.y.mul(0.32)).mul(ballPush).mul(0.34);

    // 2. Persistent GPU wake furrow behind rolling ball & walking player!
    const wake = sampleGrassWake(worldOrigin.xz);
    const wakeBend = wake.z.mul(bendWeight);
    const wakeDispX = wake.x.mul(wakeBend).mul(0.30);
    const wakeDispZ = wake.y.mul(wakeBend).mul(0.30);

    // 3. Live player footstep parting in Walk mode
    const toPlayer = worldOrigin.xz.sub(uPlayerPos.xz);
    const playerDist = length(toPlayer);
    const playerPush = smoothstep(1.38, 0.16, playerDist).mul(bendWeight).mul(0.24);
    const playerDir = toPlayer.div(max(playerDist, 0.001));

    const totalX = swayAlong.mul(uWindDir.x).sub(swayCross.mul(uWindDir.y)).add(ballBendX).add(wakeDispX).add(playerDir.x.mul(playerPush));
    const totalZ = swayAlong.mul(uWindDir.y).add(swayCross.mul(uWindDir.x)).add(ballBendZ).add(wakeDispZ).add(playerDir.y.mul(playerPush));
    const totalFlatten = clamp(ballPush.mul(0.88).add(wakeBend.mul(0.68)).add(playerPush.mul(1.4)), 0.0, 0.88);

    pos.x.addAssign(totalX);
    pos.z.addAssign(totalZ);
    // Preserve arc length as blades bend down cleanly toward soil!
    pos.y.mulAssign(float(1.0).sub(totalFlatten.mul(0.72)));
    return pos;
  })();

  grassMat.colorNode = Fn(() => {
    const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
    const variation = fract(sin(dot(worldOrigin.xz, vec2(12.9898, 78.233))).mul(43758.5453));
    const macroPatch = sin(worldOrigin.x.mul(0.038)).mul(cos(worldOrigin.z.mul(0.032))).mul(0.5).add(0.5);
    const h = clamp(uv().y, 0.0, 1.0);

    // Eastern rewilded infield shifts organically into September golden-ochre sedge (matching 2025 DOP10!)
    const rewildMix = smoothstep(20.0, 185.0, worldOrigin.x).mul(smoothstep(140.0, 40.0, worldOrigin.z));

    const rootGreen = vec3(0.025, 0.046, 0.014);
    const rootGolden = vec3(0.065, 0.056, 0.024);
    const tipLush = vec3(0.108, 0.172, 0.048);
    const tipDry = vec3(0.188, 0.165, 0.064);
    const tipWild = vec3(0.285, 0.238, 0.102);

    const rootColor = mix(rootGreen, rootGolden, rewildMix);
    const tipBase = mix(tipLush, tipDry, variation.mul(0.62).add(macroPatch.mul(0.38)));
    const tipColor = mix(tipBase, tipWild, rewildMix.mul(0.84));
    let col = mix(rootColor, tipColor, smoothstep(0.04, 0.90, h));
    col = col.mul(mix(0.80, 1.18, variation));

    // Subtle visual wake sheen: parted/bent turf shows slightly lighter underside sheen like real grass!
    const wake = sampleGrassWake(worldOrigin.xz);
    col = col.mul(float(1.0).add(wake.z.mul(0.22).mul(h)));

    // Wet darkening on damp Bremen grass
    col = col.mul(mix(float(1.0), float(0.62), uWetness.mul(0.72)));

    // Subsurface sunlight translucency through thin grass tips!
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const backLight = pow(max(dot(viewDir.negate(), normalize(uSunDir)), 0.0), 3.0);
    const sss = pow(h, 1.75).mul(uDaylight).mul(float(0.05).add(backLight.mul(0.28)));
    return col.add(vec3(0.26, 0.31, 0.08).mul(sss));
  })();

  grassMat.roughnessNode = Fn(() => mix(float(0.84), float(0.32), uWetness.mul(0.78)))();

  const heroTuftGeo = create3DGrassClusterGeometry(15, 0.24, 0.09, 0.26);
  const midTuftGeo = create3DGrassClusterGeometry(9, 0.28, 0.12, 0.30);
  const farTuftGeo = create3DGrassClusterGeometry(6, 0.30, 0.15, 0.32);
  const reedClumpGeo = create3DReedClumpGeometry();

  const isSmallScreen = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 560px)').matches;
  const heroCount = Math.round((isSmallScreen ? 7500 : 22000) * Math.min(1.2, qualityScale));
  const midRingCount = Math.round((isSmallScreen ? 9000 : 25000) * Math.min(1.2, qualityScale));
  const baseTrackCount = Math.round((isSmallScreen ? 15000 : 34000) * qualityScale);
  const baseLawnCount = Math.round((isSmallScreen ? 10000 : 26000) * qualityScale);

  const dummy = new THREE.Object3D();

  // Check if world (wx, wz) grows natural grass and return ecological height multiplier (fairway mowed vs wild rough!)
  const tmpTowerLoc = new THREE.Vector3();
  const cosNegTr = Math.cos(-TRACK_ROTATION);
  const sinNegTr = Math.sin(-TRACK_ROTATION);
  function sampleGrassHeightMul(wx, wz) {
    if (Math.abs(wx) > GROUND_WIDTH * 0.49 || Math.abs(wz) > GROUND_DEPTH * 0.49) return 0;
    if (isInPond(wx, wz, 0.5)) return 0;
    if (isShortMowedGolfZone(wx, wz)) return 0;
    if (sampleHardMaskCpu(wx, wz) > 0.48) return 0;

    tmpTowerLoc.set(wx, 0, wz);
    worldToTowerLocal(tmpTowerLoc, tmpTowerLoc);
    const tx = tmpTowerLoc.x;
    const tz = tmpTowerLoc.z;
    if (tx > -92 && tx < 65 && tz > -5.4 && tz < 32) return 0;
    if (tx > -5 && tx < 5.5 && tz > -4 && tz < 5) return 0;

    const rx = wx - TOWER_POSITION.x;
    const rz = wz - TOWER_POSITION.z;
    const trX = rx * cosNegTr + rz * sinNegTr;
    const trZ = -rx * sinNegTr + rz * cosNegTr;
    const rOval = ovalRadialDistance(trX, trZ);
    if (rOval > OVAL_SPEC.rOuter + 0.6 && rOval < OVAL_SPEC.rSandOuter - 0.3) return 0;
    if (trZ > -53 && trZ < -19 && trX > 246 && trX < 268) return 0;

    // Course-aware mowing: crisp manicured golf fairways (~5-6 cm), lush tall rough (~20-28 cm!)
    const surf = classifyGolfSurface(wx, wz);
    if (surf.lie === 'fairway') return 0.30;
    if (surf.lie === 'fringe') return 0.22;
    if (rOval >= OVAL_SPEC.rInner && rOval <= OVAL_SPEC.rOuter) return 0.72;
    return 1.08;
  }

  // --- Tier 1: Ultra-Dense Hero 3D Grass Carpet (0..15.5 m around active ball / player, ~390 blades/m²!) ---
  const heroGrass = new THREE.InstancedMesh(heroTuftGeo, grassMat, heroCount);
  heroGrass.name = 'Tier 1 ultra-dense interactive 3D hero grass carpet';
  heroGrass.receiveShadow = true;
  heroGrass.frustumCulled = false;
  scene.add(heroGrass);

  // --- Tier 2: Seamless Mid-Field 3D Grass Ring (13.5..52 m around viewer/ball, zero bald transitions!) ---
  const midGrass = new THREE.InstancedMesh(midTuftGeo, grassMat, midRingCount);
  midGrass.name = 'Tier 2 mid-field continuous 3D meadow carpet';
  midGrass.receiveShadow = true;
  midGrass.frustumCulled = false;
  scene.add(midGrass);

  let lastHeroCellX = 99999;
  let lastHeroCellZ = 99999;
  let lastMidCellX = 99999;
  let lastMidCellZ = 99999;

  function rebuildStreamingRing(mesh, count, rMin, rMax, snapStep, anchorX, anchorZ, lastX, lastZ, force) {
    const cx = Math.round(anchorX / snapStep) * snapStep;
    const cz = Math.round(anchorZ / snapStep) * snapStep;
    if (!force && cx === lastX && cz === lastZ) return [lastX, lastZ];

    const side = Math.ceil(Math.sqrt(count * (rMin > 0 ? 1.38 : 1.28)));
    const cellW = (rMax * 2) / side;
    let idx = 0;

    for (let gy = 0; gy < side && idx < count; gy++) {
      const wzBase = cz - rMax + gy * cellW;
      for (let gx = 0; gx < side && idx < count; gx++) {
        const wxBase = cx - rMax + gx * cellW;
        const cellHash = Math.round(wxBase * 10) * 73856093 + Math.round(wzBase * 10) * 19349663;
        const wx = wxBase + (seededRandom(cellHash, 1) - 0.5) * cellW * 0.95;
        const wz = wzBase + (seededRandom(cellHash, 2) - 0.5) * cellW * 0.95;

        const dist = Math.hypot(wx - cx, wz - cz);
        if (dist > rMax || dist < rMin) continue;
        const hMul = sampleGrassHeightMul(wx, wz);
        if (hMul <= 0) continue;

        const outerFade = 1 - THREE.MathUtils.smoothstep(dist, rMax * 0.62, rMax);
        const innerFade = rMin > 0 ? THREE.MathUtils.smoothstep(dist, rMin, rMin + 6.5) : 1.0;
        const fade = outerFade * innerFade;
        const h = sampleTerrainHeight(wx, wz);
        dummy.position.set(wx, h - 0.01, wz);
        dummy.rotation.set(0, seededRandom(cellHash, 3) * Math.PI * 2, 0);
        const scW = (0.92 + seededRandom(cellHash, 4) * 0.62) * (0.52 + 0.48 * fade);
        const scH = (0.82 + seededRandom(cellHash, 5) * 0.65) * hMul * (0.42 + 0.58 * fade);
        dummy.scale.set(scW, scH, scW);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    mesh.count = idx;
    mesh.instanceMatrix.needsUpdate = true;
    return [cx, cz];
  }

  function updateStreamingGrass(anchorX, anchorZ, force = false) {
    [lastHeroCellX, lastHeroCellZ] = rebuildStreamingRing(
      heroGrass, heroCount, 0, 16.5, 1.5, anchorX, anchorZ, lastHeroCellX, lastHeroCellZ, force
    );
    [lastMidCellX, lastMidCellZ] = rebuildStreamingRing(
      midGrass, midRingCount, 8.5, 55.0, 5.0, anchorX, anchorZ, lastMidCellX, lastMidCellZ, force
    );
  }

  updateStreamingGrass(TOWER_POSITION.x + 18, TOWER_POSITION.z - 34, true);

  // --- Tier 3A: Full 1.8 km Curved Oval Racecourse Turf ---
  const trackGrass = new THREE.InstancedMesh(farTuftGeo, grassMat, baseTrackCount);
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

    dummy.position.set(lx, terrainAtTrackLocal(lx, lz) - 0.006, lz);
    dummy.rotation.set(0, seededRandom(i, 23) * Math.PI * 2, 0);
    const w = 0.88 + seededRandom(i, 24) * 0.65;
    const h = 0.72 + seededRandom(i, 25) * 0.68;
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    trackGrass.setMatrixAt(placedTrack++, dummy.matrix);
  }
  trackGrass.count = placedTrack;
  trackGrass.instanceMatrix.needsUpdate = true;
  scene.add(trackGrass);

  // --- Tier 3B: Sloping Foreground Lawn + Rewilded Infield Meadows ---
  const lawnGrass = new THREE.InstancedMesh(farTuftGeo, grassMat, baseLawnCount);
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
      wildScale = tx > 240 ? 2.1 : 1.32;
    }

    dummy.position.set(lx, terrainAtTowerLocal(lx, lz) - 0.006, lz);
    dummy.rotation.set(0, seededRandom(i, 33) * Math.PI * 2, 0);
    const w = (0.90 + seededRandom(i, 34) * 0.65) * wildScale;
    const h = (0.76 + seededRandom(i, 35) * 0.76) * wildScale;
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    lawnGrass.setMatrixAt(placedLawn++, dummy.matrix);
  }
  lawnGrass.count = placedLawn;
  lawnGrass.instanceMatrix.needsUpdate = true;
  scene.add(lawnGrass);

  // --- Tier 3C: Pond Shoreline Reeds & Unmowed Rail-Post Tufts ---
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
  // -------------------------------------------------------------------------
  const treeRecords = [];
  if (natureData?.trees?.length) {
    for (const t of natureData.trees) treeRecords.push(t);
  }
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
    [14, 42, 18.2, 6.2, 1],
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

  const bySpecies = [[], [], []];
  treeRecords.forEach((rec) => {
    const sp = rec[4] === 1 ? 1 : rec[4] === 2 ? 2 : 0;
    bySpecies[sp].push(rec);
  });
  const scrubRecords = natureData?.scrub || [];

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

    mat.colorNode = Fn(() => {
      const texCol = texture(leafTex, uv()).rgb;
      const vCol = attribute('color', 'vec3');
      const worldOrigin = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz;
      const treeHash = fract(sin(dot(worldOrigin.xz, vec2(12.9898, 78.233))).mul(43758.5453));
      const autumn = smoothstep(0.62, 0.98, treeHash);
      const seasonalTint = mix(tintVec, vec3(1.16, 0.98, 0.62), autumn.mul(0.55));
      let col = texCol.mul(vCol).mul(seasonalTint).mul(mix(0.84, 1.12, treeHash));
      col = col.mul(mix(float(1.0), float(0.66), uWetness.mul(0.7)));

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
      if (matName.includes('foliage')) foliageGeo = obj.geometry;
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
    rainMeta.push({
      rx: (seededRandom(i, 101) - 0.5) * 90,
      ry: seededRandom(i, 102) * 34,
      rz: (seededRandom(i, 103) - 0.5) * 90,
      speed: 15 + seededRandom(i, 104) * 9,
    });
  }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({ color: 0xc8dae2, transparent: true, opacity: 0.0, depthWrite: false });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  scene.add(rainLines);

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

  /**
   * Update nature & live interactive grass wake physics.
   * @param {object|null} golfBallState - Optional { pos: Vector3, vel: Vector3, active: boolean }
   */
  function update(delta, nowSec, state, camPos, playerPos, golfBallState = null) {
    let anchorX = null;
    let anchorZ = null;

    if (golfBallState?.pos) {
      const bp = golfBallState.pos;
      const bv = golfBallState.vel;
      const gy = sampleTerrainHeight(bp.x, bp.z);
      const alt = bp.y - gy;
      uBallPos.value.copy(bp);
      const bSpd = Math.hypot(bv.x, bv.z);
      uBallVelXZ.value.set(bSpd > 0.05 ? bv.x / bSpd : 0, bSpd > 0.05 ? bv.z / bSpd : 0);

      // Anchor ultra-dense hero grass & wake window cleanly on the golf ball (or camera during flight)!
      anchorX = bp.x;
      anchorZ = bp.z;
      recenterWake(bp.x, bp.z);

      // Stamp continuous grass furrow wake wherever the ball skims, bounces, or rolls through grass!
      if (alt < 0.42) {
        const dirX = bSpd > 0.05 ? bv.x / bSpd : 0;
        const dirZ = bSpd > 0.05 ? bv.z / bSpd : 0;
        const wakeStr = THREE.MathUtils.clamp(0.45 + bSpd * 0.08, 0.42, 1.0);
        if (prevBallStamp && prevBallStamp.distanceTo(bp) < 6.0) {
          const segDist = prevBallStamp.distanceTo(bp);
          const steps = Math.max(1, Math.min(12, Math.ceil(segDist / 0.25)));
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            stampWakeDisc(
              prevBallStamp.x + (bp.x - prevBallStamp.x) * t,
              prevBallStamp.z + (bp.z - prevBallStamp.z) * t,
              0.56,
              wakeStr,
              dirX,
              dirZ
            );
          }
        } else {
          stampWakeDisc(bp.x, bp.z, 0.56, wakeStr, dirX, dirZ);
        }
        prevBallStamp = bp.clone();
      } else {
        prevBallStamp = null;
      }
    } else {
      uBallPos.value.set(9999, 99, 9999);
      prevBallStamp = null;
    }

    if (playerPos) {
      uPlayerPos.value.copy(playerPos);
      anchorX = playerPos.x;
      anchorZ = playerPos.z;
      recenterWake(playerPos.x, playerPos.z);
      stampWakeDisc(playerPos.x, playerPos.z, 1.05, 0.85, 0, 0);
    } else {
      uPlayerPos.value.set(9999, 0, 9999);
      if (anchorX === null && camPos && camPos.y < 36) {
        anchorX = camPos.x;
        anchorZ = camPos.z;
      }
    }

    if (anchorX !== null && anchorZ !== null) {
      updateStreamingGrass(anchorX, anchorZ);
    }
    stepWakeRecovery(delta);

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
    grassCount: heroCount + midRingCount + placedTrack + placedLawn + placedReeds,
    treeColliders,
    updateFromWeather,
    update,
  };
}
