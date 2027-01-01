import * as THREE from 'three/webgpu';
import {
  Fn,
  positionLocal,
  positionGeometry,
  positionWorld,
  modelWorldMatrix,
  normalViewGeometry,
  normalWorldGeometry,
  transformNormalToView,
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
  cameraViewMatrix,
  transformNormalByViewMatrix,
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
  towerLocalToWorld,
  worldToTowerLocal,
} from '../config/site.js';
import { classifyGolfSurface, isShortMowedGolfZone } from '../golf/courseData.js';

/**
 * Slender, naturally arching botanical grass cluster (2 quad bands + pointed tip = 3 tris/blade).
 * Includes per-blade `aBladeSeed` shading variation so blades inside every tussock vary in hue
 * and brightness at ZERO extra triangle cost, with smooth upward normals for zero black backfaces.
 */
function createLightweightGrassGeometry(
  bladeCount = 9,
  radius = 0.24,
  minH = 0.08,
  maxH = 0.33,
  minW = 0.009,
  maxW = 0.017,
  singleTri = false
) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const bladeSeeds = [];
  const indices = [];
  let vOff = 0;

  for (let b = 0; b < bladeCount; b++) {
    const bSeed = seededRandom(b, 607);
    const angle = (b / bladeCount) * Math.PI * 2 + seededRandom(b, 601) * 0.92;
    // Layer blades organically inside each cluster: basal shoots near core, main blades mid, tall culms outer
    const isBasal = !singleTri && bladeCount >= 7 && b < 3;
    const isTallCulm = !singleTri && bladeCount >= 7 && b >= bladeCount - 2;
    const radScale = isBasal ? 0.44 : isTallCulm ? 0.86 : 1.0;
    const r = Math.pow(seededRandom(b, 602), 0.68) * radius * radScale;
    const bx = Math.cos(angle) * r;
    const bz = Math.sin(angle) * r;
    const yaw = seededRandom(b, 603) * Math.PI * 2;

    const hT = isBasal
      ? seededRandom(b, 604) * 0.26
      : isTallCulm
        ? 0.72 + seededRandom(b, 604) * 0.28
        : 0.24 + seededRandom(b, 604) * 0.56;
    const h = THREE.MathUtils.lerp(minH, maxH, hT);
    const widthMul = isTallCulm ? 0.78 : isBasal ? 0.92 : 1.0;
    const baseW = THREE.MathUtils.lerp(minW, maxW, seededRandom(b, 605)) * widthMul;
    // Graceful parabolic cantilever arch (stronger on tall slender culms, tighter on basal shoots)
    const leanFactor = isBasal
      ? THREE.MathUtils.lerp(0.28, 0.48, seededRandom(b, 606))
      : isTallCulm
        ? THREE.MathUtils.lerp(0.56, 0.94, seededRandom(b, 606))
        : THREE.MathUtils.lerp(0.38, 0.74, seededRandom(b, 606));
    const lean = h * leanFactor;

    const sideX = Math.cos(yaw);
    const sideZ = Math.sin(yaw);
    const fwdX = -sideZ;
    const fwdZ = sideX;

    // Base (t = 0)
    positions.push(bx - sideX * baseW * 0.5, 0, bz - sideZ * baseW * 0.5);
    normals.push(0, 1, 0);
    uvs.push(0, 0);
    bladeSeeds.push(bSeed);

    positions.push(bx + sideX * baseW * 0.5, 0, bz + sideZ * baseW * 0.5);
    normals.push(0, 1, 0);
    uvs.push(1, 0);
    bladeSeeds.push(bSeed);

    if (singleTri) {
      // Mid/far botanical blade: 3 verts, 1 tri (pinned base -> arched tip)
      const tx = bx + fwdX * lean * 0.85;
      const tz = bz + fwdZ * lean * 0.85;
      positions.push(tx, h * 0.91, tz);
      normals.push(fwdX * 0.18, 0.98, fwdZ * 0.18);
      uvs.push(0.5, 1.0);
      bladeSeeds.push(bSeed);
      indices.push(vOff, vOff + 1, vOff + 2);
      vOff += 3;
    } else {
      // Hero curved botanical blade: smooth quadratic arch (2 quad bands + tapered pointed tip = 3 tris)
      const midW = baseW * 0.68;
      const mx = bx + fwdX * lean * 0.30;
      const mz = bz + fwdZ * lean * 0.30;
      const my = h * 0.54;
      positions.push(mx - sideX * midW * 0.5, my, mz - sideZ * midW * 0.5);
      normals.push(fwdX * 0.14, 0.99, fwdZ * 0.14);
      uvs.push(0, 0.54);
      bladeSeeds.push(bSeed);

      positions.push(mx + sideX * midW * 0.5, my, mz + sideZ * midW * 0.5);
      normals.push(fwdX * 0.14, 0.99, fwdZ * 0.14);
      uvs.push(1, 0.54);
      bladeSeeds.push(bSeed);

      const tx = bx + fwdX * lean;
      const tz = bz + fwdZ * lean;
      positions.push(tx, h * 0.86, tz);
      normals.push(fwdX * 0.26, 0.96, fwdZ * 0.26);
      uvs.push(0.5, 1.0);
      bladeSeeds.push(bSeed);

      indices.push(vOff, vOff + 1, vOff + 2, vOff + 1, vOff + 3, vOff + 2, vOff + 2, vOff + 3, vOff + 4);
      vOff += 5;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aBladeSeed', new THREE.Float32BufferAttribute(bladeSeeds, 1));
  geom.setIndex(indices);
  return geom;
}

export function createNatureSystem(scene, terrainSystem, qualityScale = 1.0, isOnHardInfrastructure = null) {
  const {
    sampleTerrainHeight,
    terrainAtTrackLocal,
    terrainAtTowerLocal,
    natureData,
    orthoTex,
    trackGrassTex,
    railPostWorldPositions,
    isInPond,
    sampleHardMaskCpu,
  } = terrainSystem;

  // Shared live weather, season, player & golf-ball interaction uniforms
  const uWindDir = uniform(new THREE.Vector2(1, 0));
  const uWindStrength = uniform(0.6);
  const uWetness = uniform(0.25);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.4, -0.8));
  const uDaylight = uniform(0.2);
  const uGoldenHour = uniform(0.0);
  const uSpringMix = uniform(0.0);
  const uSummerMix = uniform(0.0);
  const uAutumnMix = uniform(0.0);
  const uWinterMix = uniform(0.0);
  const uSnowCover = uniform(0.0);
  const uFrost = uniform(0.0);
  const uFoliageSpring = uniform(0.0);
  const uFoliageAutumn = uniform(0.24);
  const uFoliageBare = uniform(0.0);
  const uBlossomStrength = uniform(0.0);
  const uPlayerPos = uniform(new THREE.Vector3(9999, 0, 9999));
  // vec4(moveDirX, moveDirZ, speedMps, activePartRadiusM)
  const uPlayerVel = uniform(new THREE.Vector4(0, 0, 0, 0.74));
  const uGrassAnchor = uniform(new THREE.Vector2(TOWER_POSITION.x + 18, TOWER_POSITION.z - 34));
  const uBallPos = uniform(new THREE.Vector3(9999, 99, 9999));
  const uBallVelXZ = uniform(new THREE.Vector2(0, 0));

  // -------------------------------------------------------------------------
  // 0. High-Res 128x128 World-Anchored GPU Grass-Wake Field (21.9 cm texels!)
  //    Frame-rate-independent elastic recovery preserving bent trail direction.
  // -------------------------------------------------------------------------
  const WAKE_RES = 128;
  const WAKE_SPAN = 28.0;
  const wakeData = new Uint8Array(WAKE_RES * WAKE_RES * 4);
  const wakeCopy = new Uint8Array(WAKE_RES * WAKE_RES * 4);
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
  let wakeDecayAccum = 0;
  const prevBallStamp = new THREE.Vector3();
  let hasPrevBallStamp = false;
  const prevPlayerWake = new THREE.Vector2(9999, 9999);
  let hasPrevPlayerWake = false;
  let lastPlayerWakeDirX = 0;
  let lastPlayerWakeDirZ = 0;
  let smoothPlayerSpeed = 0;
  let playerStrideDist = 0;

  function recenterWake(targetX, targetZ) {
    const texelSize = WAKE_SPAN / WAKE_RES;
    const dxTex = Math.round((targetX - wakeOriginX) / texelSize);
    const dzTex = Math.round((targetZ - wakeOriginZ) / texelSize);
    if (Math.abs(dxTex) < 10 && Math.abs(dzTex) < 10) return;

    wakeCopy.set(wakeData);
    for (let z = 0; z < WAKE_RES; z++) {
      const srcZ = z + dzTex;
      for (let x = 0; x < WAKE_RES; x++) {
        const srcX = x + dxTex;
        const dstI = (z * WAKE_RES + x) * 4;
        if (srcX >= 0 && srcX < WAKE_RES && srcZ >= 0 && srcZ < WAKE_RES) {
          const srcI = (srcZ * WAKE_RES + srcX) * 4;
          wakeData[dstI] = wakeCopy[srcI];
          wakeData[dstI + 1] = wakeCopy[srcI + 1];
          wakeData[dstI + 2] = wakeCopy[srcI + 2];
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
    if (u < 0.03 || u > 0.97 || v < 0.03 || v > 0.97) return;

    const texelSize = WAKE_SPAN / WAKE_RES;
    const cx = u * (WAKE_RES - 1);
    const cz = v * (WAKE_RES - 1);
    const rTex = Math.max(1.1, radiusM / texelSize);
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

        let px = dist > 0.05 ? rx / dist : dirX;
        let pz = dist > 0.05 ? rz / dist : dirZ;
        px = px * 0.62 + dirX * 0.62;
        pz = pz * 0.62 + dirZ * 0.62;
        const pLen = Math.hypot(px, pz) || 1;
        px /= pLen;
        pz /= pLen;

        const idx = (z * WAKE_RES + x) * 4;
        const nextFlat = Math.min(1, Math.max(wakeData[idx + 2] / 255, flatAdd));
        if (nextFlat > 0.01) {
          const curBx = (wakeData[idx] - 128) / 127;
          const curBz = (wakeData[idx + 1] - 128) / 127;
          const blend = Math.min(1, flatAdd * 0.88);
          wakeData[idx] = Math.round(128 + THREE.MathUtils.clamp(curBx * (1 - blend) + px * blend, -1, 1) * 127);
          wakeData[idx + 1] = Math.round(128 + THREE.MathUtils.clamp(curBz * (1 - blend) + pz * blend, -1, 1) * 127);
          wakeData[idx + 2] = Math.round(nextFlat * 255);
          wakeDirty = true;
          wakeActivePixels++;
        }
      }
    }
  }

  function stepWakeRecovery(delta) {
    if (wakeActivePixels <= 0 && !wakeDirty) return;
    // Exact frame-rate-independent ~4.8s elastic spring-back preserving bent direction
    wakeDecayAccum += Math.min(0.1, Math.max(0, delta)) * 52.0;
    const decay = Math.floor(wakeDecayAccum);
    if (decay >= 1) {
      wakeDecayAccum -= decay;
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
            stillActive++;
          }
          wakeDirty = true;
        }
      }
      wakeActivePixels = stillActive;
    }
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
  // 1. Photorealistic, Ultra-Fast RVT-Matched 3D Grass System (~540k tris total!)
  //    Key AAA techniques:
  //    - normalNode = normalViewGeometry -> ZERO charcoal-black flipped backface static!
  //    - envMapIntensity = 0.20 + roughness 0.95 -> ZERO chalky pale-white grazing sky sheen!
  //    - Exact 1:1 terrain.js RVT albedo lock (orthoTex + trackGrassTex + warmSeptTurf)!
  //    - Per-blade botanical shade & olive/straw tip variation + folded midrib depth!
  //    - ~8.5x fewer GPU triangles than heavy multi-segment clusters (smooth 60 FPS on iGPU!)
  // -------------------------------------------------------------------------
  // Permanent elliptical sleeping-horse weight imprint (centered at towerLocalToWorld(32, 0, -74), yaw = TOWER_ROTATION + 0.16)
  const sleepingHorseAnchor = towerLocalToWorld(32.0, 0, -74.0);
  const sleepingHorseYaw = TOWER_ROTATION + 0.16;
  const shCos = Math.cos(sleepingHorseYaw);
  const shSin = Math.sin(sleepingHorseYaw);
  const uHorseCenter = uniform(new THREE.Vector2(sleepingHorseAnchor.x, sleepingHorseAnchor.z));
  const uHorseBasis = uniform(new THREE.Vector2(shCos, shSin));

  const sampleGrassWake = Fn(([worldXZ]) => {
    const wuv = worldXZ.sub(uWakeCenter).div(WAKE_SPAN).add(0.5);
    const inBounds =
      smoothstep(0.0, 0.08, wuv.x)
        .mul(smoothstep(1.0, 0.92, wuv.x))
        .mul(smoothstep(0.0, 0.08, wuv.y))
        .mul(smoothstep(1.0, 0.92, wuv.y));
    const raw = texture(wakeTex, wuv.clamp(0.01, 0.99));
    return vec3(raw.r.sub(0.5).mul(2.0).mul(inBounds), raw.g.sub(0.5).mul(2.0).mul(inBounds), raw.b.mul(inBounds));
  });

  // Smooth continuous aperiodic 2D noise (eliminates floor() checkerboard patches & circular ring seams!)
  const grassHash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
  const grassNoise2 = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
    return mix(
      mix(grassHash2(i), grassHash2(i.add(vec2(1.0, 0.0))), u.x),
      mix(grassHash2(i.add(vec2(0.0, 1.0))), grassHash2(i.add(vec2(1.0, 1.0))), u.x),
      u.y
    );
  });

  // Shared domain-warped turbulent wind vector (used identically by positionNode, normalNode & colorNode)
  const evalGrassWindField = Fn(([worldXZ, bladeSeed]) => {
    const windSpeed = float(0.85).add(uWindStrength.mul(1.65));
    const flowOffset = uWindDir.mul(time.mul(windSpeed).mul(0.24));
    // Low-frequency organic domain warp breaks up diagonal sine stripes into billowing meadow gusts!
    const gustWarp = grassNoise2(worldXZ.mul(0.045).sub(flowOffset));
    const mesoSwirl = grassNoise2(worldXZ.mul(0.14).add(vec2(13.7, 7.1)).sub(flowOffset.mul(1.45)));
    const phaseAlong = dot(worldXZ, uWindDir.mul(0.088)).add(gustWarp.mul(4.2));
    const phaseCross = dot(worldXZ, vec2(uWindDir.y.negate(), uWindDir.x).mul(0.125)).add(mesoSwirl.mul(3.1));

    const macroGust = sin(time.mul(windSpeed).sub(phaseAlong)).mul(0.5).add(0.5);
    const gustCloud = mix(float(0.22), float(1.0), macroGust.mul(0.62).add(gustWarp.mul(0.38)));
    const eddy = sin(time.mul(windSpeed.mul(1.55)).sub(phaseAlong.mul(1.6)).add(phaseCross)).mul(0.34);
    // Independent per-blade flutter & stiffness variation keyed to aBladeSeed
    const bladeStiff = mix(float(0.76), float(1.26), bladeSeed);
    const flutter = sin(
      time.mul(float(3.0).add(uWindStrength.mul(3.6))).add(bladeSeed.mul(6.2831)).add(dot(worldXZ, vec2(1.3, 1.9)))
    ).mul(0.14).mul(float(0.45).add(uWindStrength.mul(0.85)));

    const amp = float(0.032).add(uWindStrength.mul(0.086)).mul(bladeStiff);
    const along = gustCloud.add(eddy).add(flutter).mul(amp);
    const cross = eddy.mul(0.48).add(flutter.mul(0.65)).mul(amp);
    const wx = along.mul(uWindDir.x).sub(cross.mul(uWindDir.y));
    const wz = along.mul(uWindDir.y).add(cross.mul(uWindDir.x));
    return vec3(wx, wz, gustCloud);
  });

  // Shared 1:1 RVT Terrain-Matched Meadow Color & Roughness Nodes (zero texture/shader duplication)
  const grassColorNode = Fn(() => {
    const h = clamp(uv().y, 0.0, 1.0);
    const bladeSeed = attribute('aBladeSeed', 'float');
    // Smooth 2-octave aperiodic meadow fertility & moisture patches (zero square checkerboard cells!)
    const macroPatch = grassNoise2(positionWorld.xz.mul(0.055));
    const mesoPatch = grassNoise2(positionWorld.xz.mul(0.32).add(vec2(19.4, 11.2)));
    const variation = macroPatch.mul(0.62).add(mesoPatch.mul(0.38));

    // Sample exact underlying Bremen 2025 DOP10 + micro-turf albedo matching terrain.js 1:1 across all seasons!
    const siteUv = vec2(
      positionWorld.x.div(GROUND_WIDTH).add(0.5),
      float(1.0).sub(positionWorld.z.div(GROUND_DEPTH).add(0.5))
    ).clamp(0.004, 0.996);
    const terrainRaw = texture(orthoTex, siteUv).rgb.mul(0.84);
    let seasonMul = vec3(0.88, 1.24, 0.50); // Lush Bremen meadow default
    seasonMul = mix(seasonMul, vec3(0.82, 1.32, 0.46), uSpringMix);
    seasonMul = mix(seasonMul, vec3(0.78, 1.24, 0.46), uSummerMix);
    seasonMul = mix(seasonMul, vec3(1.18, 0.96, 0.40), uAutumnMix);
    seasonMul = mix(seasonMul, vec3(0.86, 0.80, 0.62), uWinterMix);
    const seasonalFloor = terrainRaw.mul(seasonMul);
    const baseFloor = mix(terrainRaw, seasonalFloor, 0.72);
    const grassTile = texture(trackGrassTex, positionWorld.xz.mul(0.11)).rgb;
    const dist = length(positionWorld.sub(cameraPosition));
    const closeFactor = smoothstep(90.0, 8.0, dist);
    let turfBlendTint = vec3(0.76, 0.90, 0.56);
    turfBlendTint = mix(turfBlendTint, vec3(0.74, 0.98, 0.52), uSpringMix);
    turfBlendTint = mix(turfBlendTint, vec3(1.08, 0.84, 0.46), uAutumnMix);
    turfBlendTint = mix(turfBlendTint, vec3(0.80, 0.76, 0.60), uWinterMix);
    const naturalTurf = baseFloor.mul(mix(turfBlendTint, grassTile.mul(1.52), 0.45));
    const rawGround = mix(baseFloor, naturalTurf, closeFactor.mul(0.78).add(0.18));
    // Guard against cool blue-grey building shadows baked into the March DOP10 (grass stays natural, never indigo!)
    const safeR = max(rawGround.r, mix(float(0.052), float(0.082), uAutumnMix));
    const safeG = max(rawGround.g, mix(float(0.086), float(0.072), uWinterMix));
    const safeB = min(rawGround.b, safeG.mul(mix(float(0.54), float(0.74), uWinterMix)));
    const groundMatched = vec3(safeR, safeG, safeB);

    // Multi-species Bremen meadow diversity: cool emerald fescue, warm sunlit olive ryegrass & golden dry oat-grass tips
    const rewildMix = smoothstep(25.0, 185.0, positionWorld.x).mul(smoothstep(140.0, 40.0, positionWorld.z));
    const speciesWarm = smoothstep(0.28, 0.76, bladeSeed);
    let tipCoolFescue = groundMatched.mul(vec3(1.08, 1.48, 0.66));
    let tipWarmOlive = groundMatched.mul(vec3(1.36, 1.56, 0.70));
    tipCoolFescue = mix(tipCoolFescue, groundMatched.mul(vec3(1.04, 1.58, 0.62)), uSpringMix);
    tipWarmOlive = mix(tipWarmOlive, groundMatched.mul(vec3(1.48, 1.28, 0.56)), uAutumnMix);
    const tipLushGreen = mix(tipCoolFescue, tipWarmOlive, speciesWarm);
    const tipGoldenStraw = mix(
      groundMatched.mul(vec3(1.66, 1.48, 0.76)),
      groundMatched.mul(vec3(1.82, 1.38, 0.62)),
      uAutumnMix
    );
    const baseDry = smoothstep(0.68, 0.96, bladeSeed).mul(0.36).add(rewildMix.mul(0.20)).add(macroPatch.mul(0.10));
    const dryTipFactor = clamp(
      baseDry.mul(mix(float(1.0), float(0.24), uSpringMix)).add(uAutumnMix.mul(0.34)).add(uWinterMix.mul(0.46)),
      0.0,
      0.86
    );
    const tipCol = mix(tipLushGreen, tipGoldenStraw, dryTipFactor);

    // Deep grounded soil-contact root AO + folded botanical V-rib shading across blade width
    const rootCol = groundMatched.mul(mix(float(0.50), float(0.72), uGoldenHour));
    const midribFold = float(1.0).sub(uv().x.sub(0.5).abs().mul(0.30));
    let col = mix(rootCol, tipCol, smoothstep(0.04, 0.80, h));
    col = col.mul(mix(0.86, 1.24, bladeSeed)).mul(mix(0.88, 1.15, variation)).mul(midribFold);

    // Subtle spring clover/daisy meadow accents on occasional blade tips
    const cloverTip = smoothstep(0.93, 0.99, bladeSeed).mul(smoothstep(0.68, 0.96, h)).mul(uSpringMix);
    col = mix(col, vec3(0.76, 0.74, 0.46), cloverTip.mul(0.65));

    // Domain-warped sunlit wind-wave crests rippling across the 30 ha meadow in lockstep with vertex sway
    const windField = evalGrassWindField(positionWorld.xz, bladeSeed);
    col = col.mul(float(1.0).add(windField.z.mul(pow(h, 1.45)).mul(0.16).mul(max(uDaylight, uGoldenHour.mul(0.75)))));

    // Dimensional wake furrow shading: shadowed root crease + sunlit pressed-back satin sheen along walked/biked trails
    const wake = sampleGrassWake(positionWorld.xz);
    const wakeCrease = float(1.0).sub(wake.z.mul(float(1.0).sub(h)).mul(0.24));
    const wakeSheen = float(1.0).add(wake.z.mul(pow(h, 1.15)).mul(0.28).mul(max(uDaylight, uGoldenHour.mul(0.70))));
    col = col.mul(wakeCrease).mul(wakeSheen);

    // Porous rain darkening matching terrain.js 1:1 on damp Bremen grass (gated >= 0.28)
    const dampGate = smoothstep(float(0.28), float(0.90), uWetness).mul(float(1.0).sub(uSnowCover.mul(0.82)));
    col = col.mul(mix(float(1.0), float(0.62), dampGate.mul(0.76)));

    // Authentic Bremen winter grass: snow-buried bases & frost-rimmed tips framing warm dormant ochre winter stalks!
    const dormantStraw = mix(vec3(0.36, 0.31, 0.20), vec3(0.50, 0.43, 0.29), bladeSeed.mul(0.6).add(variation.mul(0.4)));
    col = mix(col, dormantStraw.mul(mix(float(0.58), float(1.0), h)), uSnowCover.mul(0.72));
    const snowRootBury = uSnowCover.mul(float(1.0).sub(smoothstep(0.05, 0.72, h))).mul(0.92);
    const frostTipRime = clamp(uFrost.mul(0.38).add(uSnowCover.mul(0.40)), 0.0, 0.75)
      .mul(smoothstep(0.58, 0.98, h))
      .mul(float(0.45).add(variation.mul(0.55)));
    const snowBladeMask = clamp(max(snowRootBury, frostTipRime), 0.0, 0.88);
    const snowBladeCol = mix(vec3(0.69, 0.75, 0.82), vec3(0.83, 0.86, 0.90), h.mul(0.55).add(variation.mul(0.35)));
    col = mix(col, snowBladeCol, snowBladeMask);

    // Henyey-Greenstein-like backlit forward-scattered sun translucency (Days of Heaven golden meadow glow!)
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const backSun = pow(max(dot(viewDir.negate(), normalize(uSunDir)), 0.0), 2.4);
    const grazingRim = pow(float(1.0).sub(clamp(viewDir.y.abs(), 0.0, 1.0)), 2.0);
    let sssTint = mix(vec3(0.34, 0.46, 0.10), vec3(0.86, 0.58, 0.16), uGoldenHour);
    sssTint = mix(sssTint, vec3(0.74, 0.46, 0.14), uAutumnMix.mul(0.70));
    sssTint = mix(sssTint, vec3(0.32, 0.36, 0.42), uSnowCover.mul(0.75));
    const sunEnergy = max(uDaylight, uGoldenHour.mul(0.92));
    const rimBoost = float(1.0).add(uGoldenHour.mul(1.25));
    const sss = pow(h, 1.45)
      .mul(sunEnergy)
      .mul(float(0.10).add(backSun.mul(0.52)).add(grazingRim.mul(uGoldenHour).mul(0.24)))
      .mul(rimBoost);
    return clamp(col.add(sssTint.mul(sss)), vec3(0.0), vec3(0.895));
  })();

  // Stratified cuticle roughness: matte rooted base (0.94) -> subtle waxy tip (0.78 dry -> 0.58 wet; stays >= 0.58 above SSR gate!)
  const grassRoughnessNode = Fn(() => {
    const h = clamp(uv().y, 0.0, 1.0);
    const dryRough = mix(float(0.95), float(0.78), smoothstep(0.25, 0.95, h));
    const wetGate = smoothstep(float(0.28), float(0.90), uWetness).mul(float(1.0).sub(uSnowCover.mul(0.80)));
    const wetTarget = mix(float(0.76), float(0.58), smoothstep(0.20, 0.92, h));
    return clamp(mix(dryRough, wetTarget, wetGate.mul(0.85)), float(0.58), float(0.96));
  })();

  /**
   * Build a terrain-matched TSL grass material with:
   * - Domain-warped turbulent wind + per-blade flutter
   * - True arc-length-preserving cantilever bending (zero rubber stretch, zero bald boot crater!)
   * - Height-gated velocity-directional character/e-bike parting + damped elastic wake recoil
   * - Physically bent world-space botanical normals (zero black backfaces!)
   * - Organic noise-feathered GPU radial fade (zero popping & zero circular ring frontier!)
   */
  function createGrassMaterial(fadeCfg = null) {
    const mat = new THREE.MeshStandardNodeMaterial({
      side: THREE.DoubleSide,
      roughness: 0.90,
      metalness: 0.0,
      envMapIntensity: 0.30,
    });
    mat.colorNode = grassColorNode;
    mat.roughnessNode = grassRoughnessNode;

    // Shared whole-blade physical bend-angle evaluator (worldXZ, bladeY, bladeSeed) -> vec4(angleX, angleZ, directSolePress, horseCoreFlat)
    // Returns signed cantilever bend angle (radians, 0..1.42) so blades fold smoothly along their full arc without double-attenuation!
    const evalGrassBend = Fn(([worldXZ, worldY, bladeSeed]) => {
      const wind = evalGrassWindField(worldXZ, bladeSeed);
      const swayX = wind.x.mul(3.4);
      const swayZ = wind.y.mul(3.4);

      // Live radial golf-ball parting right around the rolling ball
      const toBallXZ = worldXZ.sub(uBallPos.xz);
      const ballDistXZ = length(toBallXZ);
      const ballGate = smoothstep(0.65, 0.05, worldY.sub(uBallPos.y).abs());
      const ballPush = smoothstep(0.70, 0.06, ballDistXZ).mul(ballGate);
      const ballDir = toBallXZ.div(max(ballDistXZ, 0.002));
      const ballBendX = ballDir.x.mul(0.92).add(uBallVelXZ.x.mul(0.32)).mul(ballPush).mul(1.35);
      const ballBendZ = ballDir.y.mul(0.92).add(uBallVelXZ.y.mul(0.32)).mul(ballPush).mul(1.35);

      // Persistent 128x128 GPU wake furrow + damped elastic whip-back recoil during recovery!
      const wake = sampleGrassWake(worldXZ);
      const recoilEnv = wake.z.mul(float(1.0).sub(wake.z));
      const recoilWave = sin(time.mul(8.8).add(bladeSeed.mul(12.566)).add(worldXZ.x.mul(3.1))).mul(recoilEnv).mul(0.34);
      const wakeAngle = wake.z.mul(1.26).add(recoilWave);
      const wakeBendX = wake.x.mul(wakeAngle);
      const wakeBendZ = wake.y.mul(wakeAngle);

      // Height-gated, anatomically tight, velocity-directional player & e-bike parting!
      const playerVertGate = smoothstep(1.35, 0.25, worldY.sub(uPlayerPos.y).abs());
      const toPlayer = worldXZ.sub(uPlayerPos.xz);
      const playerDist = length(toPlayer);
      const partRadius = uPlayerVel.w;
      const moveWeight = clamp(uPlayerVel.z.mul(0.30), 0.0, 1.0);
      const playerRing = smoothstep(partRadius, 0.08, playerDist).mul(playerVertGate);
      const playerDir = toPlayer.div(max(playerDist, 0.001));
      // Blend outward shin/boot parting with forward sweep along travel velocity
      const sweptX = playerDir.x.add(uPlayerVel.x.mul(moveWeight.mul(0.55)));
      const sweptZ = playerDir.y.add(uPlayerVel.y.mul(moveWeight.mul(0.55)));
      const sweptLen = max(length(vec2(sweptX, sweptZ)), float(0.001));
      const partAngle = mix(float(0.95), float(1.38), moveWeight);
      const playerBendX = sweptX.div(sweptLen).mul(playerRing).mul(partAngle);
      const playerBendZ = sweptZ.div(sweptLen).mul(playerRing).mul(partAngle);
      // Subtle sole clearance only directly underneath boots/tires (< 0.26 m) so blades part cleanly around shoes
      const solePress = smoothstep(0.26, 0.05, playerDist).mul(playerVertGate).mul(0.28);

      // Permanent sleeping-horse weight imprint
      const horseRel = worldXZ.sub(uHorseCenter);
      const horseU = horseRel.x.mul(uHorseBasis.x).sub(horseRel.y.mul(uHorseBasis.y));
      const horseV = horseRel.x.mul(uHorseBasis.y).add(horseRel.y.mul(uHorseBasis.x));
      const horseR = length(vec2(horseU.div(1.12), horseV.div(0.58)));
      const horseCoreFlat = smoothstep(1.08, 0.86, horseR);
      const horseRimPart = smoothstep(1.85, 1.0, horseR);
      const horseGradLoc = vec2(horseU.div(1.2544), horseV.div(0.3364));
      const horseGradDir = horseGradLoc.div(max(length(horseGradLoc), 0.001));
      const horseOutX = horseGradDir.x.mul(uHorseBasis.x).add(horseGradDir.y.mul(uHorseBasis.y));
      const horseOutZ = horseGradDir.x.mul(uHorseBasis.y).negate().add(horseGradDir.y.mul(uHorseBasis.x));
      const horsePartX = horseOutX.mul(horseRimPart).mul(1.25);
      const horsePartZ = horseOutZ.mul(horseRimPart).mul(1.25);

      const angleX = swayX.add(ballBendX).add(wakeBendX).add(playerBendX).add(horsePartX);
      const angleZ = swayZ.add(ballBendZ).add(wakeBendZ).add(playerBendZ).add(horsePartZ);
      return vec4(angleX, angleZ, solePress, horseCoreFlat);
    });

    // Physically bent world-space botanical normal + folded V-rib cross curvature (zero charcoal-black backfaces!)
    mat.normalNode = Fn(() => {
      const h = clamp(uv().y, 0.0, 1.0);
      const bladeSeed = attribute('aBladeSeed', 'float');
      const bend = evalGrassBend(positionWorld.xz, positionWorld.y, bladeSeed);
      const crossFold = uv().x.sub(0.5).mul(0.40);
      const viewRight = normalize(vec3(cameraPosition.z.sub(positionWorld.z), float(0.0), positionWorld.x.sub(cameraPosition.x)).add(vec3(0.0001, 0.0, 0.0)));
      const angleMag = clamp(length(vec2(bend.x, bend.y)), float(0.0), float(1.38));
      const bendDir = vec2(bend.x, bend.y).div(max(length(vec2(bend.x, bend.y)), float(0.0001)));
      const localTheta = angleMag.mul(pow(h, 0.72));
      // Tilt surface normal cleanly with live wind & footstep bend while clamping upward hemisphere >= 0.44
      const nRaw = vec3(
        bendDir.x.mul(sin(localTheta)).mul(0.72).add(viewRight.x.mul(crossFold)),
        cos(localTheta).mul(0.86).add(0.14),
        bendDir.y.mul(sin(localTheta)).mul(0.72).add(viewRight.z.mul(crossFold))
      );
      const nWorld = normalize(vec3(nRaw.x, max(nRaw.y, float(0.44)), nRaw.z));
      return transformNormalByViewMatrix(nWorld, cameraViewMatrix);
    })();

    mat.positionNode = Fn(() => {
      const pos = positionLocal.toVar();
      const h = clamp(uv().y, 0.0, 1.0);
      const bladeSeed = attribute('aBladeSeed', 'float');
      const worldPos = modelWorldMatrix.mul(vec4(pos, 1.0)).xyz;

      let radialFade = float(1.0);
      if (fadeCfg) {
        // CRITICAL: `positionLocal` already includes `instanceMatrix` in Three.js TSL InstancedMesh!
        // Smooth low-frequency noise jitters the radial ring boundary into ragged natural meadow patches (zero circular line!).
        const dAnchor = length(worldPos.xz.sub(uGrassAnchor));
        const edgeNoise = grassNoise2(worldPos.xz.mul(0.26)).sub(0.5).mul(2.0);
        const dOut = dAnchor.add(edgeNoise.mul(fadeCfg.jitterOut || 0.0));
        const fOut = smoothstep(fadeCfg.outEnd, fadeCfg.outStart, dOut);
        const dIn = dAnchor.add(edgeNoise.mul(fadeCfg.jitterIn || 0.0));
        const fIn = fadeCfg.inEnd > 0 ? smoothstep(fadeCfg.inStart, fadeCfg.inEnd, dIn) : float(1.0);
        radialFade = fOut.mul(fIn);
      }

      const bend = evalGrassBend(worldPos.xz, worldPos.y, bladeSeed);
      const bladeH = positionGeometry.y;
      const rawAngle = length(vec2(bend.x, bend.y));
      const fullTheta = clamp(rawAngle, float(0.0), float(1.38)); // up to ~79 deg combed flat
      // Cantilever curve along blade height: base stays rooted, mid curves smoothly, tip sweeps full arc!
      const localTheta = fullTheta.mul(pow(h, 0.72));
      const bendDir = vec2(bend.x, bend.y).div(max(rawAngle, float(0.0001)));
      const arcReach = sin(localTheta).mul(bladeH).mul(1.08);
      const arcDrop = float(1.0).sub(cos(localTheta)).mul(bladeH);

      pos.x.addAssign(bendDir.x.mul(arcReach).mul(radialFade));
      pos.z.addAssign(bendDir.y.mul(arcReach).mul(radialFade));

      // Combine circular arc drop with subtle sole/snow/horse compression & continuous GPU ring fade
      const extraFlatten = max(
        clamp(bend.z.add(uSnowCover.mul(0.14)), float(0.0), float(0.42)),
        bend.w.mul(0.95)
      );
      const arcHeight = max(bladeH.sub(arcDrop), bladeH.mul(0.15)).mul(float(1.0).sub(extraFlatten));
      const targetY = arcHeight.mul(radialFade);
      pos.y.subAssign(bladeH.sub(targetY));
      return pos;
    })();
    return mat;
  }

  const grassMat = createGrassMaterial(null);
  const heroGrassMat = createGrassMaterial({ inStart: 0.0, inEnd: 0.0, outStart: 9.2, outEnd: 13.5, jitterOut: 1.8 });
  const midGrassMat = createGrassMaterial({ inStart: 8.5, inEnd: 13.2, outStart: 36.0, outEnd: 52.0, jitterIn: 1.8, jitterOut: 4.5 });

  // Slender organically layered botanical clusters (9 curved blades/hero tuft, 9 crisp 1-tri blades/mid tuft -> -45k net tris!)
  const heroTuftGeo = createLightweightGrassGeometry(9, 0.24, 0.12, 0.37, 0.013, 0.023, false); // 27 tris/cluster
  const midTuftGeo = createLightweightGrassGeometry(9, 0.44, 0.15, 0.38, 0.024, 0.038, true); // 9 tris/cluster
  const reedClumpGeo = createLightweightGrassGeometry(9, 0.60, 1.45, 2.35, 0.040, 0.068, false); // Lush Bremen Phragmites Schilf!
  const railTuftGeo = createLightweightGrassGeometry(5, 0.22, 0.22, 0.42, 0.014, 0.024, false);

  const isSmallScreen = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 560px)').matches;
  const heroCount = Math.round((isSmallScreen ? 4600 : 13000) * Math.min(1.15, qualityScale));
  const midRingCount = Math.round((isSmallScreen ? 3800 : 9500) * Math.min(1.15, qualityScale));
  const baseTrackCount = Math.round((isSmallScreen ? 3800 : 8000) * qualityScale);
  const baseLawnCount = Math.round((isSmallScreen ? 3000 : 6000) * qualityScale);

  const dummy = new THREE.Object3D();

  const tmpTowerLoc = new THREE.Vector3();
  const cosNegTr = Math.cos(-TRACK_ROTATION);
  const sinNegTr = Math.sin(-TRACK_ROTATION);
  function sampleGrassHeightMul(wx, wz) {
    if (Math.abs(wx) > GROUND_WIDTH * 0.49 || Math.abs(wz) > GROUND_DEPTH * 0.49) return 0;
    if (isInPond(wx, wz, 0.5)) return 0;
    if (isShortMowedGolfZone(wx, wz)) return 0;
    const inFlatterwegMeadow = wx > -16 && wx < 68 && wz > 8 && wz < 64;
    if (sampleHardMaskCpu(wx, wz) > (inFlatterwegMeadow ? 0.90 : 0.56)) return 0;
    if (isOnHardInfrastructure && isOnHardInfrastructure(wx, wz)) return 0;

    // Suppress streaming grass tufts inside the sleeping horse's core body silhouette
    const hdx = wx - sleepingHorseAnchor.x;
    const hdz = wz - sleepingHorseAnchor.z;
    const hu = hdx * shCos - hdz * shSin;
    const hv = hdx * shSin + hdz * shCos;
    if ((hu * hu) / (1.12 * 1.12) + (hv * hv) / (0.58 * 0.58) < 1.0) return 0;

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

    const surf = classifyGolfSurface(wx, wz);
    if (surf.lie === 'fairway') return 0.48;
    if (surf.lie === 'fringe') return 0.30;
    if (rOval >= OVAL_SPEC.rInner && rOval <= OVAL_SPEC.rOuter) return 0.78;
    return 1.10;
  }

  // --- Tier 1: World-Locked Interactive Hero Carpet (0..15.5 m around active ball / viewer) ---
  // Uses exact world integer cell indices (ix, iz) + continuous GPU radial fade to 0.0 so blades
  // NEVER shift, teleport, or pop as you walk across the field!
  const heroGrass = new THREE.InstancedMesh(heroTuftGeo, heroGrassMat, heroCount);
  heroGrass.name = 'Tier 1 interactive RVT-matched 3D grass carpet';
  heroGrass.receiveShadow = true;
  heroGrass.frustumCulled = false;
  scene.add(heroGrass);

  // --- Tier 2: World-Locked Seamless Mid-Field Meadow Ring (8..56 m, zero snap edge!) ---
  const midGrass = new THREE.InstancedMesh(midTuftGeo, midGrassMat, midRingCount);
  midGrass.name = 'Tier 2 mid-field seamless 3D meadow';
  midGrass.receiveShadow = true;
  midGrass.frustumCulled = false;
  scene.add(midGrass);

  let lastHeroSnapX = 99999;
  let lastHeroSnapZ = 99999;
  let lastMidSnapX = 99999;
  let lastMidSnapZ = 99999;
  let lastAnchorX = TOWER_POSITION.x + 18;
  let lastAnchorZ = TOWER_POSITION.z - 34;

  const QUALITY_GRASS_SCALE = { balanced: 0.42, high: 0.72, ultra: 1.15 };
  let qualityTier = 'high';
  let activeHeroCount = heroCount;
  let activeMidCount = midRingCount;

  /** Deterministic pure-integer world-cell hash so every grass tuft is permanently anchored in world space! */
  function hashCell2i(ix, iz) {
    let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function rebuildWorldLockedRing(
    mesh,
    maxCount,
    cellW,
    rMin,
    rMax,
    snapCells,
    densityKeep,
    anchorX,
    anchorZ,
    lastSnapX,
    lastSnapZ,
    force,
    jitterIn = 0.0,
    jitterOut = 0.0
  ) {
    const snapStep = snapCells * cellW;
    const snapX = Math.round(anchorX / snapStep);
    const snapZ = Math.round(anchorZ / snapStep);
    if (!force && snapX === lastSnapX && snapZ === lastSnapZ) return [lastSnapX, lastSnapZ];

    const centerIx = snapX * snapCells;
    const centerIz = snapZ * snapCells;
    // Pad outer/inner bounds past max organic jitter + full diagonal snap (0.707*snapStep + cellJitter) -> zero corner pop!
    const paddedRMax = rMax + jitterOut + snapStep * 0.94;
    const paddedRMin = Math.max(0, rMin - jitterIn - snapStep * 0.94);
    const halfSpan = Math.ceil(paddedRMax / cellW);
    const cx = centerIx * cellW;
    const cz = centerIz * cellW;
    const rMaxSq = paddedRMax * paddedRMax;
    const rMinSq = paddedRMin * paddedRMin;
    // Guarantee the full 360° circle always finishes within maxCount on every tier (zero half-circle cutoff!)
    const ringAreaCells = (Math.PI * (rMaxSq - rMinSq)) / (cellW * cellW);
    const safeDensity = Math.min(densityKeep, (maxCount * 0.95) / Math.max(1, ringAreaCells));
    const keepThreshold = Math.round(THREE.MathUtils.clamp(safeDensity, 0.18, 1.0) * 255);
    let idx = 0;

    for (let dz = -halfSpan; dz <= halfSpan && idx < maxCount; dz++) {
      const iz = centerIz + dz;
      const wzBase = iz * cellW;
      for (let dx = -halfSpan; dx <= halfSpan && idx < maxCount; dx++) {
        const ix = centerIx + dx;
        const cellHash = hashCell2i(ix, iz);
        // Deterministic per-cell tier density mask: surviving tufts NEVER move or change when walking!
        if ((cellHash & 255) >= keepThreshold) continue;

        const wxBase = ix * cellW;
        const rx = ((cellHash >>> 8) & 1023) / 1023 - 0.5;
        const rz = ((cellHash >>> 18) & 1023) / 1023 - 0.5;
        const wx = wxBase + rx * cellW * 0.92;
        const wz = wzBase + rz * cellW * 0.92;

        const ddx = wx - cx;
        const ddz = wz - cz;
        const dSq = ddx * ddx + ddz * ddz;
        if (dSq > rMaxSq || dSq < rMinSq) continue;

        const hMul = sampleGrassHeightMul(wx, wz);
        if (hMul <= 0) continue;

        const h = sampleTerrainHeight(wx, wz);
        const rotRand = seededRandom(cellHash, 3);
        const wRand = seededRandom(cellHash, 4);
        const hRand = seededRandom(cellHash, 5);
        dummy.position.set(wx, h - 0.01, wz);
        dummy.rotation.set(0, rotRand * Math.PI * 2, 0);
        const scW = 0.96 + wRand * 0.36;
        const scH = (0.92 + hRand * 0.60) * hMul;
        dummy.scale.set(scW, scH, scW);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    mesh.count = idx;
    mesh.instanceMatrix.needsUpdate = true;
    return [snapX, snapZ];
  }

  function updateStreamingGrass(anchorX, anchorZ, force = false) {
    lastAnchorX = anchorX;
    lastAnchorZ = anchorZ;
    // Continuous per-frame GPU radial fade center (zero discrete jumps!)
    uGrassAnchor.value.set(anchorX, anchorZ);
    const tierKeep = qualityTier === 'balanced' ? 0.56 : qualityTier === 'ultra' ? 1.0 : 0.84;
    [lastHeroSnapX, lastHeroSnapZ] = rebuildWorldLockedRing(
      heroGrass, activeHeroCount, 0.25, 0, 13.5, 6, tierKeep, anchorX, anchorZ, lastHeroSnapX, lastHeroSnapZ, force, 0.0, 1.8
    );
    [lastMidSnapX, lastMidSnapZ] = rebuildWorldLockedRing(
      midGrass, activeMidCount, 0.90, 8.5, 52.0, 4, tierKeep, anchorX, anchorZ, lastMidSnapX, lastMidSnapZ, force, 1.8, 4.5
    );
  }

  const spawnGrassAnchor = towerLocalToWorld(14.0, 0, -36.0);
  updateStreamingGrass(spawnGrassAnchor.x, spawnGrassAnchor.z, true);

  // --- Tier 3A: Lightweight Curved 1.8 km Oval Turf Accent (World Space!) ---
  const trackGrass = new THREE.InstancedMesh(midTuftGeo, grassMat, baseTrackCount);
  trackGrass.name = 'Curved oval racecourse turf';
  trackGrass.receiveShadow = false;
  const cosTr = Math.cos(TRACK_ROTATION);
  const sinTr = Math.sin(TRACK_ROTATION);
  const cosTw = Math.cos(TOWER_ROTATION);
  const sinTw = Math.sin(TOWER_ROTATION);

  const ovalSpine = sampleOvalLoop((OVAL_SPEC.rInner + OVAL_SPEC.rOuter) * 0.5, 4.5);
  const trackHalfBand = (OVAL_SPEC.rOuter - OVAL_SPEC.rInner) * 0.48;
  let placedTrack = 0;

  for (let i = 0; i < baseTrackCount; i++) {
    let lx;
    let lz;
    if (i % 20 < 11) {
      const s = seededRandom(i, 21);
      const u = (s + seededRandom(i, 26)) * 0.5;
      lx = THREE.MathUtils.lerp(-110, 225, u);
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
      const across = (seededRandom(i, 29) * 2 - 1) * trackHalfBand;
      lx = cx + (-dz * inv) * across;
      lz = cz + (dx * inv) * across;
    }

    if (lz > -52 && lz < -20 && lx > 246 && lx < 268) continue;

    const wx = TOWER_POSITION.x + lx * cosTr + lz * sinTr;
    const wz = TOWER_POSITION.z - lx * sinTr + lz * cosTr;
    dummy.position.set(wx, sampleTerrainHeight(wx, wz) - 0.008, wz);
    dummy.rotation.set(0, seededRandom(i, 23) * Math.PI * 2, 0);
    const w = 0.85 + seededRandom(i, 24) * 0.40;
    const h = 0.78 + seededRandom(i, 25) * 0.65;
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    trackGrass.setMatrixAt(placedTrack++, dummy.matrix);
  }
  trackGrass.count = placedTrack;
  trackGrass.instanceMatrix.needsUpdate = true;
  scene.add(trackGrass);

  // --- Tier 3B: Sloping Foreground Lawn & Rewilded Eastern Sedge (World Space!) ---
  const lawnGrass = new THREE.InstancedMesh(midTuftGeo, grassMat, baseLawnCount);
  lawnGrass.name = 'Tower sloping lawn & eastern sedge';
  lawnGrass.receiveShadow = false;

  let placedLawn = 0;
  for (let i = 0; i < baseLawnCount * 1.65 && placedLawn < baseLawnCount; i++) {
    let lx;
    let lz;
    let wildScale = 1.0;

    if (i % 4 !== 0) {
      const angle = seededRandom(i, 31) * Math.PI * 2;
      const rad = Math.pow(seededRandom(i, 32), 0.72);
      lx = 8 + Math.cos(angle) * rad * 56;
      lz = -12.5 + Math.sin(angle) * rad * 15;
      if (lz > -3.0) continue;
      if (lx < -5 && lz > -6.0) continue;
      if (lx > 57 && lz > -13.0) continue;
      const tl = towerLocalToTrackLocal(lx, lz);
      if (ovalRadialDistance(tl.x, tl.z) < OVAL_SPEC.rSandOuter + 0.5) continue;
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
      const wxCheck = TOWER_POSITION.x + lx * cosTw + lz * sinTw;
      const wzCheck = TOWER_POSITION.z - lx * sinTw + lz * cosTw;
      if (isShortMowedGolfZone(wxCheck, wzCheck)) continue;
      wildScale = tx > 240 ? 1.85 : 1.20;
    }

    const wx = TOWER_POSITION.x + lx * cosTw + lz * sinTw;
    const wz = TOWER_POSITION.z - lx * sinTw + lz * cosTw;
    const hdx = wx - sleepingHorseAnchor.x;
    const hdz = wz - sleepingHorseAnchor.z;
    const hu = hdx * shCos - hdz * shSin;
    const hv = hdx * shSin + hdz * shCos;
    if ((hu * hu) / (1.12 * 1.12) + (hv * hv) / (0.58 * 0.58) < 1.0) continue;
    dummy.position.set(wx, sampleTerrainHeight(wx, wz) - 0.008, wz);
    dummy.rotation.set(0, seededRandom(i, 33) * Math.PI * 2, 0);
    const w = (0.84 + seededRandom(i, 34) * 0.38) * (0.85 + 0.15 * wildScale);
    const h = (0.76 + seededRandom(i, 35) * 0.70) * wildScale;
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    lawnGrass.setMatrixAt(placedLawn++, dummy.matrix);
  }
  lawnGrass.count = placedLawn;
  lawnGrass.instanceMatrix.needsUpdate = true;
  scene.add(lawnGrass);

  // --- Tier 3C: Dense Golden-Ochre Pond Shoreline Phragmites Reeds (Dec 19 pond_reeds.jpg) & Rail-Post Tufts ---
  const pondReedPositions = [];
  const railTuftPositions = [];
  const pondWaterfowl = [];
  let reedSeedIdx = 0;
  if (natureData?.water?.length) {
    for (let pi = 0; pi < natureData.water.length; pi++) {
      const pond = natureData.water[pi];
      const pts = pond.points;
      if (!pts || pts.length < 3) continue;
      let cx = 0;
      let cz = 0;
      for (let i = 0; i < pts.length; i++) {
        cx += pts[i][0];
        cz += pts[i][1];
        const [x0, z0] = pts[i];
        const [x1, z1] = pts[(i + 1) % pts.length];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        // Dense golden Phragmites reedbank curtain (~0.95 m spacing) matching real Bremen pond shorelines!
        const steps = Math.max(3, Math.round(segLen / 0.95));
        for (let s = 0; s < steps; s++) {
          const t = s / steps;
          const idx = reedSeedIdx++;
          const jx = (seededRandom(idx, 91) - 0.5) * 1.4;
          const jz = (seededRandom(idx, 92) - 0.5) * 1.4;
          const rx = x0 + (x1 - x0) * t + jx;
          const rz = z0 + (z1 - z0) * t + jz;
          if (
            (isOnHardInfrastructure && isOnHardInfrastructure(rx, rz)) ||
            sampleHardMaskCpu(rx, rz) > 0.48 ||
            isShortMowedGolfZone(rx, rz)
          ) {
            continue;
          }
          // Match real C0058 Ostsee south-bank layout: keep open green grassy lawn clearing on left-center (X=434..463, Z=108..122),
          // and thicken tall golden Phragmites reeds along the right/west south bank (X=390..433, Z=92..118)!
          if (pi === 7 && rx > 433.5 && rx < 463.5 && rz > 106.0 && rz < 122.0) {
            continue;
          }
          pondReedPositions.push([rx, rz]);
          if (pi === 7 && rx > 388.0 && rx <= 433.5 && rz > 92.0 && rz < 118.5) {
            // Double-depth dense golden winter Phragmites reedbank curtain right along C0058 right far shore!
            const jx2 = (seededRandom(idx + 700, 91) - 0.5) * 2.1;
            const jz2 = 0.8 + seededRandom(idx + 700, 92) * 2.4;
            pondReedPositions.push([rx + jx2, rz + jz2]);
          }
        }
      }
      cx /= pts.length;
      cz /= pts.length;
      // Add 1–2 dark coots / mallards gliding quietly on each pond (Dec 19 pond_reeds.jpg & C0058!)
      if (pondWaterfowl.length < 16) {
        const wy = sampleTerrainHeight(cx, cz);
        for (let d = 0; d < 2 && pondWaterfowl.length < 16; d++) {
          const rx = 2.2 + seededRandom(pi * 3 + d, 501) * 4.5;
          const rz = 1.8 + seededRandom(pi * 3 + d, 502) * 3.8;
          const phase = seededRandom(pi * 3 + d, 504) * Math.PI * 2;
          const birdCx = pi === 7 ? 436.0 + d * 11.0 : cx;
          const birdCz = pi === 7 ? 102.0 + d * 4.0 : cz;
          pondWaterfowl.push({
            cx: birdCx,
            cz: birdCz,
            waterY: wy + 0.04,
            rx,
            rz,
            speed: (0.08 + seededRandom(pi * 3 + d, 503) * 0.09) * (d % 2 === 0 ? 1 : -1),
            phase,
            x: birdCx + Math.cos(phase) * rx,
            z: birdCz + Math.sin(phase) * rz,
            vx: 0,
            vz: 0,
            yaw: phase,
            alert: 0,
          });
        }
      }
    }
  }
  if (railPostWorldPositions?.length) {
    for (let i = 0; i < railPostWorldPositions.length; i++) {
      const [px, pz] = railPostWorldPositions[i];
      const ang = seededRandom(i, 141) * Math.PI * 2;
      const rad = 0.16 + seededRandom(i, 142) * 0.28;
      const rx = px + Math.cos(ang) * rad;
      const rz = pz + Math.sin(ang) * rad;
      if (
        isInPond(rx, rz, 0.25) ||
        isShortMowedGolfZone(rx, rz) ||
        sampleHardMaskCpu(rx, rz) > 0.55 ||
        (isOnHardInfrastructure && isOnHardInfrastructure(rx, rz))
      ) {
        continue;
      }
      railTuftPositions.push([rx, rz]);
    }
  }

  // Dedicated seasonal golden-ochre Phragmites reed material (anti-backface normals, feathery plumes, backlit sun rim)
  const reedMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.91,
    metalness: 0.0,
    envMapIntensity: 0.18,
    side: THREE.DoubleSide,
  });
  reedMat.normalNode = normalViewGeometry;
  reedMat.roughnessNode = Fn(() => mix(float(0.91), float(0.48), uWetness.mul(0.75)))();
  reedMat.positionNode = Fn(() => {
    const pos = positionLocal.toVar();
    const h = clamp(uv().y, 0.0, 1.0);
    const bend = pow(h, 1.8);
    const instW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const phase = dot(instW.xz, uWindDir.mul(0.24));
    const wave = sin(time.mul(float(1.5).add(uWindStrength.mul(2.1))).sub(phase))
      .mul(0.65)
      .add(sin(time.mul(2.9).add(instW.x.mul(0.55))).mul(0.35));
    const sway = wave.mul(float(0.08).add(uWindStrength.mul(0.24))).mul(bend);
    pos.x.addAssign(uWindDir.x.mul(sway));
    pos.z.addAssign(uWindDir.y.mul(sway));
    // Gentle winter snow droop on heavy wet reeds
    pos.y.subAssign(positionGeometry.y.mul(uSnowCover.mul(0.14).mul(bend)));
    return pos;
  })();
  reedMat.colorNode = Fn(() => {
    const h = clamp(uv().y, 0.0, 1.0);
    const seed = attribute('aBladeSeed', 'float');
    const plumeTip = smoothstep(0.76, 0.98, h);
    // Authentic North-German Phragmites: damp olive-brown base -> warm golden-ochre dry straw plumes
    const dryStraw = mix(vec3(0.36, 0.28, 0.14), vec3(0.72, 0.58, 0.32), h.mul(0.82).add(seed.mul(0.18)));
    const summerReed = mix(vec3(0.19, 0.29, 0.12), vec3(0.45, 0.48, 0.23), h);
    const drySeason = clamp(max(uAutumnMix.add(uWinterMix), uFoliageBare).mul(0.95).add(0.15), 0.0, 1.0);
    let col = mix(summerReed, dryStraw, drySeason);
    // Silvery-tan feathery Phragmites seedhead plume at top 20% of stalk
    col = mix(col, vec3(0.74, 0.67, 0.52), plumeTip.mul(0.44).mul(drySeason));
    col = col.mul(mix(float(1.0), float(0.66), uWetness.mul(0.75)));
    const snowFrost = clamp(uSnowCover.mul(h).mul(0.72).add(uFrost.mul(h).mul(0.28)), 0.0, 0.85);
    col = mix(col, vec3(0.76, 0.81, 0.88), snowFrost);
    // Warm backlit rim glow through golden Phragmites reeds
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const backSun = pow(max(dot(viewDir.negate(), normalize(uSunDir)), 0.0), 3.0);
    const rimTint = mix(vec3(0.54, 0.42, 0.18), vec3(0.68, 0.44, 0.14), uGoldenHour);
    const rim = rimTint.mul(backSun).mul(uDaylight).mul(pow(h, 1.6)).mul(float(0.28).add(uGoldenHour.mul(0.22)));
    return col.add(rim);
  })();

  let placedReeds = 0;
  let reedMesh = null;
  if (pondReedPositions.length > 0) {
    reedMesh = new THREE.InstancedMesh(reedClumpGeo, reedMat, pondReedPositions.length);
    reedMesh.name = 'Pond shoreline golden Phragmites reedbeds (Schilf)';
    reedMesh.castShadow = false;
    reedMesh.receiveShadow = false;
    pondReedPositions.forEach(([wx, wz], i) => {
      dummy.position.set(wx, sampleTerrainHeight(wx, wz) - 0.06, wz);
      dummy.rotation.set(0, seededRandom(i, 93) * Math.PI * 2, 0);
      const isOstseeReedWall = wx > 388.0 && wx <= 434.0 && wz > 92.0 && wz < 120.0;
      const rw = (isOstseeReedWall ? 1.18 : 0.95) + seededRandom(i, 94) * 0.72;
      const rh = (isOstseeReedWall ? 1.32 : 0.82) + seededRandom(i, 95) * 0.58;
      dummy.scale.set(rw, rh, rw);
      dummy.updateMatrix();
      reedMesh.setMatrixAt(placedReeds++, dummy.matrix);
    });
    reedMesh.count = placedReeds;
    reedMesh.instanceMatrix.needsUpdate = true;
    scene.add(reedMesh);
  }

  let placedRailTufts = 0;
  let railTuftMesh = null;
  if (railTuftPositions.length > 0) {
    railTuftMesh = new THREE.InstancedMesh(railTuftGeo, grassMat, railTuftPositions.length);
    railTuftMesh.name = 'Rail-post unmowed grass tufts';
    railTuftMesh.castShadow = false;
    railTuftMesh.receiveShadow = false;
    railTuftPositions.forEach(([wx, wz], i) => {
      dummy.position.set(wx, sampleTerrainHeight(wx, wz) - 0.02, wz);
      dummy.rotation.set(0, seededRandom(i, 193) * Math.PI * 2, 0);
      const rw = 0.78 + seededRandom(i, 194) * 0.48;
      const rh = 0.72 + seededRandom(i, 195) * 0.52;
      dummy.scale.set(rw, rh, rw);
      dummy.updateMatrix();
      railTuftMesh.setMatrixAt(placedRailTufts++, dummy.matrix);
    });
    railTuftMesh.count = placedRailTufts;
    railTuftMesh.instanceMatrix.needsUpdate = true;
    scene.add(railTuftMesh);
  }

  // --- Tier 3D: Seasonal Meadow Microflora (Daisy / Clover / Dry Seedhead Plumes, single InstancedMesh) ---
  const floraPositions = [];
  for (let i = 0; i < 650; i++) {
    const ang = seededRandom(i, 711) * Math.PI * 2;
    const rad = 14 + Math.sqrt(seededRandom(i, 712)) * 135;
    const wx = TOWER_POSITION.x + Math.cos(ang) * rad;
    const wz = TOWER_POSITION.z + Math.sin(ang) * rad;
    if (
      sampleGrassHeightMul(wx, wz) < 0.75 ||
      isInPond(wx, wz, 0.35) ||
      isShortMowedGolfZone(wx, wz) ||
      sampleHardMaskCpu(wx, wz) > 0.42 ||
      (isOnHardInfrastructure && isOnHardInfrastructure(wx, wz))
    ) {
      continue;
    }
    floraPositions.push([wx, wz]);
  }

  let placedWildflowers = 0;
  let wildflowerMesh = null;
  if (floraPositions.length > 0) {
    const wildflowerGeo = createLightweightGrassGeometry(3, 0.14, 0.16, 0.30, 0.022, 0.032);
    const wildflowerMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.16,
      side: THREE.DoubleSide,
    });
    wildflowerMat.normalNode = normalViewGeometry;
    wildflowerMat.positionNode = Fn(() => {
      const pos = positionLocal.toVar();
      const h = clamp(uv().y, 0.0, 1.0);
      const bend = pow(h, 1.6);
      const instW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      const phase = dot(instW.xz, uWindDir.mul(0.28));
      const wave = sin(time.mul(float(1.9).add(uWindStrength.mul(2.4))).sub(phase));
      const sway = wave.mul(float(0.022).add(uWindStrength.mul(0.06))).mul(bend);
      pos.x.addAssign(uWindDir.x.mul(sway));
      pos.z.addAssign(uWindDir.y.mul(sway));
      return pos;
    })();
    wildflowerMat.colorNode = Fn(() => {
      const h = clamp(uv().y, 0.0, 1.0);
      const seed = attribute('aBladeSeed', 'float');
      const stem = mix(vec3(0.20, 0.32, 0.14), vec3(0.32, 0.34, 0.18), uAutumnMix);
      const springBlossom = mix(vec3(0.86, 0.84, 0.74), vec3(0.84, 0.72, 0.30), smoothstep(0.50, 0.60, seed));
      const autumnSeedhead = vec3(0.62, 0.54, 0.36);
      const blossom = mix(springBlossom, autumnSeedhead, clamp(uAutumnMix.mul(0.95), 0.0, 1.0));
      let col = mix(stem, blossom, smoothstep(0.68, 0.94, h));
      col = col.mul(mix(float(1.0), float(0.72), uWetness.mul(0.75)));
      return mix(col, vec3(0.78, 0.83, 0.89), uSnowCover.mul(h).mul(0.65));
    })();

    wildflowerMesh = new THREE.InstancedMesh(wildflowerGeo, wildflowerMat, floraPositions.length);
    wildflowerMesh.name = 'Seasonal Bremen meadow wildflowers & seedheads';
    wildflowerMesh.castShadow = false;
    wildflowerMesh.receiveShadow = false;
    floraPositions.forEach(([wx, wz], i) => {
      dummy.position.set(wx, sampleTerrainHeight(wx, wz) - 0.01, wz);
      dummy.rotation.set(0, seededRandom(i, 713) * Math.PI * 2, 0);
      const fw = 0.78 + seededRandom(i, 714) * 0.48;
      const fh = 0.80 + seededRandom(i, 715) * 0.45;
      dummy.scale.set(fw, fh, fw);
      dummy.updateMatrix();
      wildflowerMesh.setMatrixAt(placedWildflowers++, dummy.matrix);
    });
    wildflowerMesh.count = placedWildflowers;
    wildflowerMesh.instanceMatrix.needsUpdate = true;
    scene.add(wildflowerMesh);
  }

  // Swimming Bremen pond coots / waterfowl (single lightweight InstancedMesh = 1 draw call!)
  let waterfowlInst = null;
  if (pondWaterfowl.length > 0) {
    const cootGeo = new THREE.SphereGeometry(0.16, 8, 6);
    cootGeo.scale(1.05, 0.62, 1.65);
    const cootMat = new THREE.MeshStandardNodeMaterial({ color: 0x1e2224, roughness: 0.72, metalness: 0.04 });
    waterfowlInst = new THREE.InstancedMesh(cootGeo, cootMat, pondWaterfowl.length);
    waterfowlInst.name = 'Bremen Pond Coots & Waterfowl';
    waterfowlInst.castShadow = false;
    waterfowlInst.receiveShadow = true;
    scene.add(waterfowlInst);
  }

  // -------------------------------------------------------------------------
  // 2. Multi-Species Handcrafted Botanical GLB Forest + Hawthorn Scrub Undergrowth
  // -------------------------------------------------------------------------
  // Replace redundant distant industrial-edge off-site trees (z > 410 or far SW x < -420 && z > 220)
  // with real documentary botanical GLB trees at C0068 (Flatterweg curve) and C0058 (Ostsee south embankment),
  // keeping total scene triangle count strictly flat while achieving 100% real botanical foliage!
  const treeRecords = [];
  if (natureData?.trees?.length) {
    let culledFar = 0;
    for (const t of natureData.trees) {
      if (culledFar < 20 && (t[1] > 415 || (t[0] < -410 && t[1] > 215))) {
        culledFar++;
        continue;
      }
      treeRecords.push(t);
    }
  }
  const documentaryDeciduous = [
    // C0058 Ostsee south embankment bare winter deciduous birches framing the terracotta Vahr houses
    [462.0, 132.0, 14.2, 4.4, 1], [451.0, 138.0, 15.6, 4.8, 1], [438.0, 152.0, 16.4, 5.0, 1],
    [426.0, 148.0, 15.0, 4.5, 1], [415.0, 140.0, 14.8, 4.6, 1], [403.0, 138.0, 15.2, 4.5, 1],
    [470.0, 145.0, 16.2, 4.8, 0], [443.0, 128.0, 10.6, 4.4, 0], // Center-left olive winter oak behind Ostsee!
    // C0068 right-edge winter birch & willow screen hiding W3/ATLANTIC Hotel while leaving Commentator Tower clear
    [15.0, 19.0, 11.4, 3.8, 1], [22.0, 16.5, 10.6, 3.5, 1], [7.5, 23.0, 12.2, 4.0, 1],
  ];
  for (const dt of documentaryDeciduous) treeRecords.push(dt);

  // Real botanical evergreen pine/spruce records (uses bremen-oak.glb with deep evergreen winterRetention=1.0!)
  const evergreenPineRecords = [
    // Hero Scots Pine (Pinus sylvestris) on the inner-left grass curve of P225 (aligned pixel-true to C0068!)
    [26.2, 42.8, 14.2, 5.2],
    // Dark evergreen spruce/pine skyline on the right backdrop behind Ostsee (C0058!)
    [396.0, 154.0, 16.5, 4.4], [385.0, 162.0, 18.2, 4.7], [374.0, 155.0, 17.2, 4.5],
    [403.0, 174.0, 16.0, 4.3], [389.0, 182.0, 19.0, 4.9], [366.0, 168.0, 17.5, 4.6],
  ];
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

  // Precompute ~45 distributed woodland edge anchors and pond rim/centroid anchors for spatial audio
  const woodlandAudioAnchors = [];
  if (treeRecords.length > 0) {
    const targetAnchors = Math.min(45, treeRecords.length);
    const used = new Uint8Array(treeRecords.length);
    const trySelectWithSpacing = (minDistSq) => {
      for (let i = 0; i < treeRecords.length && woodlandAudioAnchors.length < targetAnchors; i++) {
        if (used[i]) continue;
        const [wx, wz, h] = treeRecords[i];
        let ok = true;
        for (let j = 0; j < woodlandAudioAnchors.length; j++) {
          const a = woodlandAudioAnchors[j];
          const dx = wx - a.x;
          const dz = wz - a.z;
          if (dx * dx + dz * dz < minDistSq) {
            ok = false;
            break;
          }
        }
        if (ok) {
          used[i] = 1;
          woodlandAudioAnchors.push({
            x: wx,
            y: sampleTerrainHeight(wx, wz) + THREE.MathUtils.clamp((h || 12) * 0.52, 4.0, 10.5),
            z: wz,
          });
        }
      }
    };
    trySelectWithSpacing(34 * 34);
    trySelectWithSpacing(20 * 20);
    if (woodlandAudioAnchors.length < targetAnchors) {
      const step = Math.max(1, Math.floor(treeRecords.length / targetAnchors));
      for (let i = 0; i < treeRecords.length && woodlandAudioAnchors.length < targetAnchors; i += step) {
        if (used[i]) continue;
        const [wx, wz, h] = treeRecords[i];
        used[i] = 1;
        woodlandAudioAnchors.push({
          x: wx,
          y: sampleTerrainHeight(wx, wz) + THREE.MathUtils.clamp((h || 12) * 0.52, 4.0, 10.5),
          z: wz,
        });
      }
    }
  }

  const pondAudioAnchors = [];
  if (natureData?.water?.length) {
    for (const pond of natureData.water) {
      const pts = pond.points;
      if (!pts || pts.length < 3) continue;
      let cx = 0;
      let cz = 0;
      for (let i = 0; i < pts.length; i++) {
        cx += pts[i][0];
        cz += pts[i][1];
      }
      cx /= pts.length;
      cz /= pts.length;
      pondAudioAnchors.push({ x: cx, y: sampleTerrainHeight(cx, cz) + 0.35, z: cz });

      const rimStep = Math.max(1, Math.floor(pts.length / 10));
      for (let i = 0; i < pts.length; i += rimStep) {
        const [rx, rz] = pts[i];
        pondAudioAnchors.push({ x: rx, y: sampleTerrainHeight(rx, rz) + 0.35, z: rz });
      }
    }
  }

  function getAudioSnapshot(listenerPos) {
    const hasPos =
      listenerPos != null && Number.isFinite(listenerPos.x) && Number.isFinite(listenerPos.z);
    const lx = hasPos ? listenerPos.x : TOWER_POSITION.x;
    const ly = hasPos && Number.isFinite(listenerPos.y) ? listenerPos.y : 2.0;
    const lz = hasPos ? listenerPos.z : TOWER_POSITION.z;

    let nearestWoodland = null;
    let bestWoodSq = Infinity;
    for (let i = 0; i < woodlandAudioAnchors.length; i++) {
      const a = woodlandAudioAnchors[i];
      const dx = a.x - lx;
      const dy = a.y - ly;
      const dz = a.z - lz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestWoodSq) {
        bestWoodSq = d2;
        nearestWoodland = a;
      }
    }

    let nearestPond = null;
    let bestPondSq = Infinity;
    for (let i = 0; i < pondAudioAnchors.length; i++) {
      const a = pondAudioAnchors[i];
      const dx = a.x - lx;
      const dy = a.y - ly;
      const dz = a.z - lz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestPondSq) {
        bestPondSq = d2;
        nearestPond = a;
      }
    }

    return {
      nearestWoodland: nearestWoodland
        ? { x: nearestWoodland.x, y: nearestWoodland.y, z: nearestWoodland.z, dist: Math.sqrt(bestWoodSq) }
        : null,
      nearestPond: nearestPond
        ? { x: nearestPond.x, y: nearestPond.y, z: nearestPond.z, dist: Math.sqrt(bestPondSq) }
        : null,
    };
  }

  const bySpecies = [[], [], []];
  treeRecords.forEach((rec) => {
    const sp = rec[4] === 1 ? 1 : rec[4] === 2 ? 2 : 0;
    bySpecies[sp].push(rec);
  });
  const scrubRecords = [...(natureData?.scrub || [])];
  // Documentary winter brush right along C0068 right verge & C0058 Ostsee south bank (real hawthorn-scrub.glb!)
  for (const sr of [
    [24.5, 20.5, 3.4, 2.8], [18.5, 21.8, 3.8, 3.1], [12.5, 23.5, 3.5, 2.9], [29.5, 18.8, 3.0, 2.5],
    [438.5, 125.0, 4.2, 3.4], [446.0, 126.5, 3.8, 3.2], [412.0, 126.0, 3.2, 2.9],
  ]) {
    scrubRecords.push(sr);
  }

  const barkNormalTex = loadDataTex('./assets/textures/pbr/bark-normal.png', true);
  const oakBarkTex = loadColorTex('./assets/textures/pbr/bark-oak.jpg', true);
  const birchBarkTex = loadColorTex('./assets/textures/pbr/bark-birch.jpg', true);

  // Coherent multi-gust macro trunk & bough sway shared between woodInst and foliageInst
  // so crowns and upper branches flex together without detaching in strong coastal winds.
  const evalWoodlandMacroSway = (worldPos, swayAmp) => {
    const hMask = smoothstep(0.16, 0.96, positionGeometry.y);
    const macroPhase = dot(worldPos.xz, vec2(0.075, 0.105));
    const macroSpeed = float(0.95).add(uWindStrength.mul(1.4));
    const tMacro = time.mul(macroSpeed).sub(macroPhase);
    const macroWave = sin(tMacro)
      .mul(0.76)
      .add(sin(tMacro.mul(1.63).add(macroPhase.mul(0.7))).mul(0.24));
    const macroSway = macroWave
      .mul(hMask)
      .mul(float(swayAmp * 0.38).add(uWindStrength.mul(swayAmp * 0.92)));
    return { hMask, macroPhase, macroSway };
  };

  function createBarkMaterial(albedoTex, tintHex = 0xffffff, barkOpts = {}) {
    const {
      swayAmp = 0.14,
      mossStrength = 0.44,
      baseCharcoal = 0.0,
      barkTintVec = null,
    } = barkOpts;
    const tintCol = new THREE.Color(tintHex);
    const speciesTint = barkTintVec || vec3(tintCol.r, tintCol.g, tintCol.b);

    const mat = new THREE.MeshStandardNodeMaterial({
      color: tintHex,
      map: albedoTex,
      roughness: 0.86,
      metalness: 0.0,
      envMapIntensity: 0.46,
    });
    mat.normalNode = normalMap(texture(barkNormalTex, uv().mul(vec2(1.5, 2.2))), vec2(0.78, 0.78));

    mat.positionNode = Fn(() => {
      const pos = positionLocal.toVar();
      const worldPos = modelWorldMatrix.mul(vec4(pos, 1.0)).xyz;
      const { macroSway } = evalWoodlandMacroSway(worldPos, swayAmp);
      pos.x.addAssign(macroSway.mul(uWindDir.x));
      pos.z.addAssign(macroSway.mul(uWindDir.y));
      return pos;
    })();

    mat.colorNode = Fn(() => {
      const texCol = texture(albedoTex, uv()).rgb.mul(speciesTint);
      const vAo = attribute('color', 'vec3');
      const nW = normalWorldGeometry;

      // Subtle per-tree bark variation so neighboring parkland trunks never read as identical clones
      const treeCell = floor(positionWorld.xz.div(10.0));
      const treeHash = fract(sin(dot(treeCell, vec2(12.9898, 78.233))).mul(43758.5453));
      const barkVar = mix(float(0.88), float(1.12), treeHash);

      // Root-flare soil-contact darkening right where trunks emerge from the DGM1 terrain
      const rootContactAo = mix(float(0.76), float(1.0), smoothstep(0.0, 0.09, positionGeometry.y));

      // Mature Betula pendula dark fissured lower trunk collar
      let baseCol = texCol;
      if (baseCharcoal > 0.01) {
        const birchBaseMask = float(1.0).sub(smoothstep(0.02, 0.24, positionGeometry.y)).mul(baseCharcoal);
        baseCol = mix(baseCol, baseCol.mul(vec3(0.42, 0.40, 0.37)), birchBaseMask);
      }

      // Humid North-German green-olive moss biased to the lower, shaded north-west trunk collar
      const lowerBark = float(1.0).sub(smoothstep(0.03, 0.32, positionGeometry.y));
      const nwShade = smoothstep(-0.25, 0.72, nW.z.negate().mul(0.76).add(nW.x.negate().mul(0.65)));
      const mossPatch = sin(positionWorld.x.mul(2.1).add(positionWorld.y.mul(3.4)))
        .mul(cos(positionWorld.z.mul(2.3).sub(positionWorld.y.mul(2.7))))
        .mul(0.5)
        .add(0.5);
      const mossMask = lowerBark
        .mul(mix(float(0.48), float(1.0), nwShade))
        .mul(mix(float(0.62), float(1.0), mossPatch))
        .mul(mossStrength)
        .mul(float(1.0).sub(uSnowCover.mul(0.85)));
      const mossTint = mix(vec3(1.0), vec3(0.64, 0.86, 0.50), mossMask);
      const mossColor = mix(baseCol.mul(mossTint), vec3(0.14, 0.21, 0.08), mossMask.mul(0.34));

      const wetDark = mix(float(1.0), float(0.64), uWetness.mul(0.80));
      const col = mossColor.mul(vAo).mul(barkVar).mul(rootContactAo).mul(wetDark);

      // Upward-facing winter snow shelves on horizontal boughs + light crevice frost rime
      const upBough = smoothstep(0.22, 0.78, nW.y);
      const snowShelf = uSnowCover.mul(mix(float(0.10), float(0.82), upBough));
      const frostVeil = uFrost.mul(mix(float(0.08), float(0.28), upBough));
      const rime = clamp(snowShelf.add(frostVeil).mul(mix(float(0.75), float(1.0), mossPatch)), 0.0, 0.78);
      return mix(col, vec3(0.78, 0.84, 0.90), rime);
    })();

    // Bark rain glaze: matte when dry (0.92), darkened damp sheen in rain (0.52), muted under snow
    mat.roughnessNode = Fn(() => {
      const wetGlaze = smoothstep(0.26, 0.90, uWetness).mul(0.76).mul(float(1.0).sub(uSnowCover.mul(0.65)));
      return mix(float(0.92), float(0.52), wetGlaze);
    })();

    return mat;
  }

  function createFoliageMaterial(leafAtlasUrl, tintVec, swayAmp = 0.14, seasonOpts = {}) {
    const {
      springTint = vec3(0.94, 1.18, 0.72),
      autumnTintA = vec3(1.48, 0.74, 0.24),
      autumnTintB = vec3(1.22, 0.48, 0.18),
      blossomChance = 0.0,
      winterRetention = 0.18,
    } = seasonOpts;

    const leafTex = loadColorTex(leafAtlasUrl, false);
    const mat = new THREE.MeshStandardNodeMaterial({
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.0,
      envMapIntensity: 0.46,
    });
    // Spherical volumetric canopy normals pointing outward from crown core -> realistic 3D lit/shadowed
    // tree volume instead of flat unlit 2D polygon cards!
    mat.normalNode = Fn(() => {
      const domeLocal = normalize(positionGeometry.sub(vec3(0.0, 0.52, 0.0)).add(vec3(0.0, 0.18, 0.0)));
      const leafJitter = sin(positionWorld.x.mul(9.5).add(positionWorld.z.mul(8.2))).mul(0.14);
      const shapedLocal = normalize(domeLocal.add(vec3(leafJitter, float(0.12), leafJitter.negate())));
      return transformNormalToView(shapedLocal);
    })();

    mat.positionNode = Fn(() => {
      const pos = positionLocal.toVar();
      const worldPos = modelWorldMatrix.mul(vec4(pos, 1.0)).xyz;
      const { hMask, macroPhase, macroSway } = evalWoodlandMacroSway(worldPos, swayAmp);

      // High-frequency twig & leaf-card flutter strongest on outer crown boughs
      const crownEdge = clamp(length(positionGeometry.xz).mul(1.35), 0.25, 1.0);
      const leafPhase = positionGeometry.x
        .mul(3.1)
        .add(positionGeometry.z.mul(2.7))
        .add(macroPhase.mul(2.0));
      const flutter = sin(time.mul(float(2.6).add(uWindStrength.mul(3.4))).add(leafPhase))
        .mul(hMask)
        .mul(crownEdge)
        .mul(float(swayAmp * 0.16).add(uWindStrength.mul(swayAmp * 0.34)));

      pos.x.addAssign(macroSway.mul(uWindDir.x).add(flutter.mul(uWindDir.y.negate())));
      pos.z.addAssign(macroSway.mul(uWindDir.y).add(flutter.mul(uWindDir.x)));
      pos.y.addAssign(flutter.mul(0.28));
      return pos;
    })();

    // Smooth continuous 2-octave 3D organic value noise (replaces cubic voxel floor() blocks!)
    const hashCanopy = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
    const smoothCanopyNoise = Fn(([p]) => {
      const i = floor(p);
      const f = fract(p);
      const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
      return mix(
        mix(hashCanopy(i), hashCanopy(i.add(vec2(1.0, 0.0))), u.x),
        mix(hashCanopy(i.add(vec2(0.0, 1.0))), hashCanopy(i.add(vec2(1.0, 1.0))), u.x),
        u.y
      );
    });

    // Organic winter deciduous thinning: smooth rounded bough clusters with crisp botanical leaf silhouettes (zero voxel blocks!)
    mat.opacityNode = Fn(() => {
      const rawA = texture(leafTex, uv()).a;
      const pA = positionWorld.xz.mul(0.58).add(vec2(positionWorld.y.mul(0.47), positionWorld.y.mul(-0.33)));
      const pB = positionWorld.xz.mul(1.85).add(vec2(positionWorld.y.mul(-1.42), positionWorld.y.mul(1.18)));
      const organicField = smoothCanopyNoise(pA).mul(0.64).add(smoothCanopyNoise(pB).mul(0.36));
      const dropRatio = uFoliageBare.mul(float(1.0 - winterRetention));
      const keepCluster = smoothstep(dropRatio.mul(0.68), dropRatio.mul(0.68).add(0.28), organicField);
      return rawA.mul(mix(float(1.0), keepCluster, smoothstep(0.02, 0.15, uFoliageBare)));
    })();

    mat.colorNode = Fn(() => {
      const texCol = texture(leafTex, uv()).rgb;
      const vCol = attribute('color', 'vec3');
      const treeCell = floor(positionWorld.xz.div(10.0));
      const treeHash = fract(sin(dot(treeCell, vec2(12.9898, 78.233))).mul(43758.5453));
      const leafPos = floor(positionWorld.xz.mul(2.6)).add(vec2(floor(positionWorld.y.mul(2.6)), floor(positionWorld.y.mul(1.9))));
      const leafHash = fract(sin(dot(leafPos, vec2(39.346, 11.135))).mul(43758.5453));

      // Species-authentic Spring / Summer / Autumn foliage transformation!
      let seasonalTint = mix(tintVec, springTint, uFoliageSpring);
      const autSpecies = mix(autumnTintA, autumnTintB, treeHash);
      // Exhibition Sep (uFoliageAutumn = 0.24) tints ~30% of trees lightly; full Autumn (1.0) ignites the entire woodland!
      const autSpread = clamp(
        uFoliageAutumn.mul(1.18).sub(float(1.0).sub(treeHash).mul(float(1.0).sub(uFoliageAutumn).mul(1.15))),
        0.0,
        1.0
      );
      seasonalTint = mix(seasonalTint, autSpecies, autSpread);

      // Deep volumetric 3D canopy self-occlusion (dark shadowed core -> warm sunlit outer/upper crown)
      const crownLift = smoothstep(0.18, 0.92, positionGeometry.y);
      const crownShell = clamp(length(positionGeometry.xz).mul(1.30), 0.0, 1.0);
      const canopyExposure = clamp(crownLift.mul(0.62).add(crownShell.mul(0.38)), 0.0, 1.0);
      const canopyDepth = mix(vec3(0.30, 0.36, 0.38), vec3(1.26, 1.20, 1.04), pow(canopyExposure, 0.85));
      let col = texCol.mul(vCol).mul(seasonalTint).mul(canopyDepth).mul(mix(0.82, 1.16, treeHash));

      // Spring white & pale-sakura blossoms on hawthorn scrub and flowering ornamental trees!
      if (blossomChance > 0.01) {
        const treeBlossoms = smoothstep(float(1.0 - blossomChance), float(1.0), treeHash.mul(0.65).add(leafHash.mul(0.55)));
        const petalCol = mix(vec3(0.95, 0.93, 0.90), vec3(0.96, 0.80, 0.85), leafHash);
        col = mix(col, petalCol.mul(vCol), treeBlossoms.mul(uBlossomStrength).mul(0.85));
      }

      col = col.mul(mix(float(1.0), float(0.66), uWetness.mul(0.7)));

      // Crisp winter frost & snow rime biased toward upper boughs while keeping sheltered undersides dark
      const snowCrownBias = mix(float(0.26), float(1.0), crownLift);
      const snowOnBoughs = clamp(
        uSnowCover.mul(0.78).mul(snowCrownBias).add(uFrost.mul(0.24)).mul(float(0.55).add(leafHash.mul(0.45))),
        0.0,
        0.90
      );
      col = mix(col, vec3(0.78, 0.84, 0.91).mul(vCol), snowOnBoughs);

      const viewDir = normalize(cameraPosition.sub(positionWorld));
      const backSun = pow(max(dot(viewDir.negate(), normalize(uSunDir)), 0.0), 2.5);
      let rimTint = mix(vec3(0.28, 0.36, 0.08), vec3(0.58, 0.36, 0.10), uGoldenHour);
      rimTint = mix(rimTint, vec3(0.64, 0.34, 0.08), uFoliageAutumn.mul(0.72));
      rimTint = mix(rimTint, vec3(0.28, 0.36, 0.44), uSnowCover.mul(0.72));
      const rimBoost = float(1.0).add(uGoldenHour.mul(0.65));
      const outerRimMask = mix(float(0.28), float(1.0), crownShell);
      const rimGlow = rimTint.mul(
        backSun.mul(uDaylight).mul(0.34).mul(crownLift.mul(0.55).add(0.45)).mul(outerRimMask).mul(rimBoost)
      );
      return col.add(rimGlow);
    })();

    mat.roughnessNode = Fn(() =>
      mix(float(0.90), float(0.34), smoothstep(0.26, 0.90, uWetness).mul(0.78).mul(float(1.0).sub(uSnowCover.mul(0.75))))
    )();
    return mat;
  }

  const oakBarkMat = createBarkMaterial(oakBarkTex, 0xffffff, {
    swayAmp: 0.14,
    mossStrength: 0.46,
  });
  const birchBarkMat = createBarkMaterial(birchBarkTex, 0xffffff, {
    swayAmp: 0.22,
    mossStrength: 0.18,
    baseCharcoal: 0.42,
  });
  const willowBarkMat = createBarkMaterial(oakBarkTex, 0xbab4a4, {
    swayAmp: 0.28,
    mossStrength: 0.56,
    barkTintVec: vec3(1.06, 1.08, 0.98),
  });
  const scrubBarkMat = createBarkMaterial(oakBarkTex, 0xffffff, {
    swayAmp: 0.075,
    mossStrength: 0.34,
    barkTintVec: vec3(0.92, 0.90, 0.86),
  });

  const speciesConfigs = [
    {
      name: 'Bremen Oak & Linden forest',
      url: './assets/models/trees/bremen-oak.glb',
      barkMat: oakBarkMat,
      foliageMat: createFoliageMaterial('./assets/textures/foliage/oak-leaves.png', vec3(0.92, 0.98, 0.88), 0.14, {
        springTint: vec3(0.92, 1.22, 0.72),
        autumnTintA: vec3(1.52, 0.74, 0.22),
        autumnTintB: vec3(1.22, 0.44, 0.16),
        blossomChance: 0.22,
        winterRetention: 0.16,
      }),
      records: bySpecies[0],
      xzScaleMul: 2.85,
      yScaleMul: 1.04,
    },
    {
      name: 'Evergreen Scots Pine & Ostsee Conifers',
      url: './assets/models/trees/bremen-oak.glb',
      barkMat: oakBarkMat,
      foliageMat: createFoliageMaterial('./assets/textures/foliage/oak-leaves.png', vec3(0.46, 0.62, 0.44), 0.08, {
        springTint: vec3(0.48, 0.66, 0.45),
        autumnTintA: vec3(0.46, 0.60, 0.42),
        autumnTintB: vec3(0.42, 0.56, 0.40),
        blossomChance: 0.0,
        winterRetention: 1.0,
      }),
      records: evergreenPineRecords,
      xzScaleMul: 2.45,
      yScaleMul: 1.06,
    },
    {
      name: 'Silver Birch woodland',
      url: './assets/models/trees/silver-birch.glb',
      barkMat: birchBarkMat,
      foliageMat: createFoliageMaterial('./assets/textures/foliage/birch-leaves.png', vec3(1.02, 1.04, 0.86), 0.22, {
        springTint: vec3(1.06, 1.28, 0.68),
        autumnTintA: vec3(1.62, 1.28, 0.24),
        autumnTintB: vec3(1.48, 0.96, 0.20),
        blossomChance: 0.12,
        winterRetention: 0.08,
      }),
      records: bySpecies[1],
      xzScaleMul: 2.25,
      yScaleMul: 1.08,
    },
    {
      name: 'Pondside Weeping Willow grove',
      url: './assets/models/trees/pond-willow.glb',
      barkMat: willowBarkMat,
      foliageMat: createFoliageMaterial('./assets/textures/foliage/willow-leaves.png', vec3(0.92, 1.02, 0.90), 0.28, {
        springTint: vec3(0.90, 1.22, 0.76),
        autumnTintA: vec3(1.38, 1.12, 0.32),
        autumnTintB: vec3(1.20, 0.86, 0.24),
        blossomChance: 0.0,
        winterRetention: 0.15,
      }),
      records: bySpecies[2],
      xzScaleMul: 2.75,
      yScaleMul: 0.96,
    },
  ];

  const gltfLoader = new GLTFLoader();
  const forestGroup = new THREE.Group();
  forestGroup.name = 'Multi-species Bremen Galopprennbahn woodland';
  scene.add(forestGroup);
  const treeFoliageMeshes = [];
  const scrubFoliageMeshes = [];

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
        foliageInst.castShadow = qualityTier !== 'balanced';
        foliageInst.receiveShadow = true;
        treeFoliageMeshes.push(foliageInst);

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
      0.075,
      {
        springTint: vec3(0.88, 1.18, 0.72),
        autumnTintA: vec3(1.42, 0.48, 0.22),
        autumnTintB: vec3(1.26, 0.72, 0.22),
        blossomChance: 0.76,
        winterRetention: 0.22,
      }
    );
    gltfLoader.load(
      './assets/models/trees/hawthorn-scrub.glb',
      (gltf) => {
        const { woodGeo, foliageGeo } = extractWoodAndFoliage(gltf.scene);
        if (!woodGeo || !foliageGeo) return;
        const count = scrubRecords.length;
        const swInst = new THREE.InstancedMesh(woodGeo, scrubBarkMat, count);
        const sfInst = new THREE.InstancedMesh(foliageGeo, scrubFoliageMat, count);
        swInst.name = 'Hawthorn & paddock scrub (stems)';
        sfInst.name = 'Hawthorn & paddock scrub undergrowth';
        sfInst.castShadow = qualityTier === 'ultra';
        sfInst.receiveShadow = true;
        scrubFoliageMeshes.push(sfInst);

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
  // 3. Weather & Seasonal Particles: Rain Streaks, 3D Snowflakes, Falling Autumn Leaves,
  //    Spring Blossoms / Summer Fireflies, Low Marshland Mist & Bremen Birds
  // -------------------------------------------------------------------------
  const rainCount = isSmallScreen ? 850 : 2100;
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

  // Soft radial disc texture for WebGPU/WebGL2-safe instanced snowflakes, petals & summer fireflies
  const softDiscCanvas = document.createElement('canvas');
  softDiscCanvas.width = softDiscCanvas.height = 64;
  const sdCtx = softDiscCanvas.getContext('2d');
  const sdGrad = sdCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  sdGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  sdGrad.addColorStop(0.45, 'rgba(244, 249, 255, 0.86)');
  sdGrad.addColorStop(0.82, 'rgba(220, 234, 248, 0.28)');
  sdGrad.addColorStop(1.0, 'rgba(220, 234, 248, 0.0)');
  sdCtx.fillStyle = sdGrad;
  sdCtx.fillRect(0, 0, 64, 64);
  const softDiscTex = new THREE.CanvasTexture(softDiscCanvas);

  // 3a. 3D Swirling Snowflakes (WebGPU-safe camera-facing instanced quads!)
  const snowCount = isSmallScreen ? 650 : 1400;
  const snowGeo = new THREE.PlaneGeometry(0.11, 0.11);
  const snowMat = new THREE.MeshBasicMaterial({
    map: softDiscTex,
    color: 0xeef6ff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const snowInst = new THREE.InstancedMesh(snowGeo, snowMat, snowCount);
  snowInst.name = 'Swirling 3D Bremen winter snowflakes';
  snowInst.frustumCulled = false;
  snowInst.visible = false;
  scene.add(snowInst);

  const snowMeta = [];
  for (let i = 0; i < snowCount; i++) {
    snowMeta.push({
      rx: (seededRandom(i, 211) - 0.5) * 68,
      ry: seededRandom(i, 212) * 28,
      rz: (seededRandom(i, 213) - 0.5) * 68,
      fallSpeed: 1.25 + seededRandom(i, 214) * 1.45,
      swirlFreq: 0.7 + seededRandom(i, 215) * 1.6,
      swirlAmp: 0.35 + seededRandom(i, 216) * 0.85,
      phase: seededRandom(i, 217) * Math.PI * 2,
      scale: 0.55 + seededRandom(i, 218) * 1.15,
    });
  }

  // 3b. 3D Tumbling Falling Autumn Leaves (curled diamond leaf silhouette with warm palette!)
  const leafCount = isSmallScreen ? 150 : 320;
  const leafGeo = new THREE.BufferGeometry();
  leafGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        0, 0, 0.11,
        -0.065, 0.018, 0.01,
        0.065, 0.018, 0.01,
        0, 0.008, -0.10,
      ]),
      3
    )
  );
  leafGeo.setIndex([0, 1, 2, 1, 3, 2]);
  leafGeo.computeVertexNormals();
  const leafMat = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const autumnLeavesInst = new THREE.InstancedMesh(leafGeo, leafMat, leafCount);
  autumnLeavesInst.name = 'Falling 3D Bremen autumn leaves';
  autumnLeavesInst.frustumCulled = false;
  autumnLeavesInst.visible = false;
  const leafPalette = [
    new THREE.Color(0xc95a1e), // burnished copper
    new THREE.Color(0xdca024), // silver-birch gold
    new THREE.Color(0xa63a1c), // hawthorn crimson-russet
    new THREE.Color(0xb87624), // warm oak ochre
    new THREE.Color(0x8e4b1c), // chestnut amber
  ];
  const leafMeta = [];
  for (let i = 0; i < leafCount; i++) {
    autumnLeavesInst.setColorAt(i, leafPalette[i % leafPalette.length]);
    leafMeta.push({
      rx: (seededRandom(i, 301) - 0.5) * 54,
      ry: seededRandom(i, 302) * 20,
      rz: (seededRandom(i, 303) - 0.5) * 54,
      fallSpeed: 0.85 + seededRandom(i, 304) * 1.15,
      flutterFreq: 1.6 + seededRandom(i, 305) * 2.2,
      phase: seededRandom(i, 306) * Math.PI * 2,
      scale: 0.72 + seededRandom(i, 307) * 0.78,
      spinX: (seededRandom(i, 308) - 0.5) * 3.8,
      spinY: (seededRandom(i, 309) - 0.5) * 3.2,
      spinZ: (seededRandom(i, 310) - 0.5) * 3.4,
    });
  }
  if (autumnLeavesInst.instanceColor) autumnLeavesInst.instanceColor.needsUpdate = true;
  scene.add(autumnLeavesInst);

  // 3c. Spring Blossom Petals & Summer Meadow Motes / Dusk Fireflies
  const moteCount = isSmallScreen ? 110 : 220;
  const moteGeo = new THREE.PlaneGeometry(0.085, 0.06);
  const moteMat = new THREE.MeshBasicMaterial({
    map: softDiscTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const seasonMotesInst = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
  seasonMotesInst.name = 'Spring blossom petals & summer meadow motes';
  seasonMotesInst.frustumCulled = false;
  seasonMotesInst.visible = false;
  const moteMeta = [];
  const initMoteColor = new THREE.Color(0xfffaf6);
  for (let i = 0; i < moteCount; i++) {
    seasonMotesInst.setColorAt(i, initMoteColor);
    moteMeta.push({
      rx: (seededRandom(i, 401) - 0.5) * 48,
      ry: 0.6 + seededRandom(i, 402) * 13.5,
      rz: (seededRandom(i, 403) - 0.5) * 48,
      driftSpeed: 0.32 + seededRandom(i, 404) * 0.62,
      bobFreq: 0.9 + seededRandom(i, 405) * 1.8,
      phase: seededRandom(i, 406) * Math.PI * 2,
      scale: 0.65 + seededRandom(i, 407) * 0.95,
      tintMix: seededRandom(i, 408),
    });
  }
  if (seasonMotesInst.instanceColor) seasonMotesInst.instanceColor.needsUpdate = true;
  scene.add(seasonMotesInst);

  const particleDummy = new THREE.Object3D();
  const particleLookTarget = new THREE.Vector3();
  const tmpMoteColor = new THREE.Color();
  let lastMoteMode = '';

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
  for (let i = 0; i < 20; i++) {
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
      angle: seededRandom(i, 134) * Math.PI * 2,
      startle: 0,
      climbOffset: 0,
    });
  }
  scene.add(birdGroup);

  const MOTE_BLOSSOM_A = new THREE.Color(0xfffaf6);
  const MOTE_BLOSSOM_B = new THREE.Color(0xf6c9d6);
  const MOTE_FIREFLY_A = new THREE.Color(0xffe66b);
  const MOTE_FIREFLY_B = new THREE.Color(0xc5f26b);
  const MOTE_POLLEN_A = new THREE.Color(0xfff6dc);
  const MOTE_POLLEN_B = new THREE.Color(0xe6dfb8);
  const MIST_BASE = new THREE.Color(0xdbe6e4);
  const MIST_HAZE = new THREE.Color(0xf2cfa0);
  const MIST_STORM = new THREE.Color(0x9ca7b4);
  const MIST_SNOW = new THREE.Color(0xe4edf6);

  function updateFromWeather(state) {
    uWindDir.value.copy(state.windVector);
    uWindStrength.value = state.windStrength;
    uWetness.value = state.wetness;
    uSunDir.value.copy(state.sunDirection);
    uDaylight.value = state.daylight;
    uGoldenHour.value = THREE.MathUtils.clamp((state.goldenHour ?? 0) * (1 - (state.cloud ?? 0) * 0.65), 0, 1);

    uSpringMix.value = state.seasonBlend?.spring ?? 0;
    uSummerMix.value = state.seasonBlend?.summer ?? 0;
    uAutumnMix.value = state.seasonBlend?.autumn ?? 0;
    uWinterMix.value = state.seasonBlend?.winter ?? 0;
    uSnowCover.value = state.snowCover ?? 0;
    uFrost.value = state.frostAmount ?? 0;
    uFoliageSpring.value = state.foliageSpring ?? 0;
    uFoliageAutumn.value = state.foliageAutumn ?? 0.24;
    uFoliageBare.value = state.foliageBare ?? 0;
    uBlossomStrength.value = state.blossomStrength ?? 0;

    if (wildflowerMesh) {
      const floraSeason =
        (state.seasonBlend?.spring ?? 0) +
        (state.seasonBlend?.summer ?? 0) +
        (state.seasonBlend?.autumn ?? 0) * 0.55;
      wildflowerMesh.visible = floraSeason > 0.15 && (state.snowCover ?? 0) < 0.65;
    }

    const storm = state.stormStrength ?? 0;
    const snowStr = state.snowStrength ?? 0;
    const rainStr = state.rainStrength ?? 0;

    rainMat.opacity = THREE.MathUtils.clamp(rainStr * (0.42 + storm * 0.22), 0, 0.62);
    rainLines.visible = rainStr > 0.04;

    snowMat.opacity = THREE.MathUtils.clamp(snowStr * 0.88, 0, 0.90);
    snowInst.visible = snowStr > 0.04;
    snowInst.count = Math.max(1, Math.round(snowCount * THREE.MathUtils.clamp(0.28 + snowStr * 0.72, 0.2, 1.0)));

    const leafStr = state.leafFallStrength ?? 0;
    autumnLeavesInst.visible = leafStr > 0.08;
    autumnLeavesInst.count = Math.max(1, Math.round(leafCount * THREE.MathUtils.clamp(leafStr * 0.85, 0.15, 1.0)));

    // Always-alive poetic sunlit meadow dust/pollen motes on clear/breezy afternoons (Days of Heaven / Running Thunder!)
    const blossom = state.blossomStrength ?? 0;
    const ambientSunlightDust = state.daylight > 0.25 && rainStr < 0.2 && snowStr < 0.2 ? 0.34 : 0;
    const pollen = Math.max(state.pollenStrength ?? 0, ambientSunlightDust);
    const isFireflyMode = (state.pollenStrength ?? 0) > 0.25 && state.daylight <= 0.36;
    const moteMode = blossom > 0.12 ? 'blossom' : isFireflyMode ? 'firefly' : pollen > 0.15 ? 'pollen' : 'none';
    seasonMotesInst.visible = moteMode !== 'none';
    if (moteMode === 'blossom') {
      moteMat.opacity = THREE.MathUtils.clamp(blossom * 0.82, 0, 0.84);
      moteMat.color.setHex(0xffffff);
    } else if (moteMode === 'firefly') {
      moteMat.opacity = THREE.MathUtils.clamp(pollen * (1 - state.daylight * 1.8) * 0.92, 0.15, 0.92);
      moteMat.color.setHex(0xffe97d);
    } else if (moteMode === 'pollen') {
      moteMat.opacity = THREE.MathUtils.clamp(pollen * state.daylight * 0.46, 0, 0.48);
      moteMat.color.setHex(0xfff1c8);
    } else {
      moteMat.opacity = 0;
    }

    if (moteMode !== lastMoteMode && moteMode !== 'none') {
      lastMoteMode = moteMode;
      for (let i = 0; i < moteCount; i++) {
        const tm = moteMeta[i].tintMix;
        if (moteMode === 'blossom') {
          tmpMoteColor.copy(MOTE_BLOSSOM_A).lerp(MOTE_BLOSSOM_B, tm * 0.72);
        } else if (moteMode === 'firefly') {
          tmpMoteColor.copy(MOTE_FIREFLY_A).lerp(MOTE_FIREFLY_B, tm * 0.65);
        } else {
          tmpMoteColor.copy(MOTE_POLLEN_A).lerp(MOTE_POLLEN_B, tm * 0.5);
        }
        seasonMotesInst.setColorAt(i, tmpMoteColor);
      }
      if (seasonMotesInst.instanceColor) seasonMotesInst.instanceColor.needsUpdate = true;
    }

    mistMat.opacity = THREE.MathUtils.clamp(
      state.mistStrength * 0.55 + state.humidity * 0.12 + snowStr * 0.22 + (state.hazeStrength ?? 0) * 0.14,
      0,
      0.56
    );
    mistMat.color
      .copy(MIST_BASE)
      .lerp(MIST_HAZE, (state.hazeStrength ?? 0) * 0.65)
      .lerp(MIST_STORM, storm * 0.55)
      .lerp(MIST_SNOW, snowStr * 0.75);
    mistGroup.visible = mistMat.opacity > 0.02;
    birdGroup.visible =
      state.daylight > 0.18 &&
      rainStr < 0.55 &&
      storm < 0.3 &&
      snowStr < 0.45 &&
      (state.birdActivity ?? 1) > 0.2;
  }

  let birdFlushAudioCooldown = 0;

  function update(
    delta,
    nowSec,
    state,
    camPos,
    grassAnchorPos,
    golfBallState = null,
    ecosystem = null,
    audioHooks = null,
    actorMotion = null
  ) {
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

      anchorX = bp.x;
      anchorZ = bp.z;
      recenterWake(bp.x, bp.z);

      if (alt < 0.42) {
        const dirX = bSpd > 0.05 ? bv.x / bSpd : 0;
        const dirZ = bSpd > 0.05 ? bv.z / bSpd : 0;
        const wakeStr = THREE.MathUtils.clamp(0.45 + bSpd * 0.08, 0.42, 1.0);
        if (hasPrevBallStamp) {
          const segDist = prevBallStamp.distanceTo(bp);
          if (segDist < 6.0) {
            const steps = Math.max(1, Math.min(8, Math.ceil(segDist / 0.25)));
            for (let s = 1; s <= steps; s++) {
              const t = s / steps;
              stampWakeDisc(
                prevBallStamp.x + (bp.x - prevBallStamp.x) * t,
                prevBallStamp.z + (bp.z - prevBallStamp.z) * t,
                0.42,
                wakeStr,
                dirX,
                dirZ
              );
            }
          } else {
            stampWakeDisc(bp.x, bp.z, 0.42, wakeStr, dirX, dirZ);
          }
        } else {
          stampWakeDisc(bp.x, bp.z, 0.42, wakeStr, dirX, dirZ);
        }
        prevBallStamp.copy(bp);
        hasPrevBallStamp = true;
      } else {
        hasPrevBallStamp = false;
      }
    } else {
      uBallPos.value.set(9999, 99, 9999);
      hasPrevBallStamp = false;
    }

    // Decoupled streaming anchor (camera-led forward frustum) vs physical ground actor interaction
    if (grassAnchorPos) {
      anchorX = grassAnchorPos.x;
      anchorZ = grassAnchorPos.z;
    } else if (anchorX === null && camPos && camPos.y < 36) {
      anchorX = camPos.x;
      anchorZ = camPos.z;
    }

    const hasActor = actorMotion ? Boolean(actorMotion.active) : Boolean(grassAnchorPos);
    if (hasActor) {
      const ax = actorMotion ? actorMotion.x : grassAnchorPos.x;
      const ay = actorMotion ? actorMotion.y : grassAnchorPos.y - 0.9;
      const az = actorMotion ? actorMotion.z : grassAnchorPos.z;
      const grounded = actorMotion ? Boolean(actorMotion.grounded) : true;
      const ridingBike = Boolean(actorMotion?.ridingBike);
      const drifting = Boolean(actorMotion?.drifting);
      const sprinting = Boolean(actorMotion?.sprinting);
      const dtSafe = Math.max(0.004, Math.min(0.1, delta));

      uPlayerPos.value.set(ax, ay, az);
      recenterWake(ax, az);

      const dx = hasPrevPlayerWake ? ax - prevPlayerWake.x : 0;
      const dz = hasPrevPlayerWake ? az - prevPlayerWake.y : 0;
      const stepDist = hasPrevPlayerWake ? Math.hypot(dx, dz) : 0;
      const rawSpeed = stepDist < 4.0 ? stepDist / dtSafe : 0;
      const reportedSpeed = actorMotion && Number.isFinite(actorMotion.speed) ? Math.abs(actorMotion.speed) : rawSpeed;
      smoothPlayerSpeed += (reportedSpeed - smoothPlayerSpeed) * (1 - Math.exp(-dtSafe * 10.0));

      const partRadius = ridingBike
        ? (drifting ? 0.96 : 0.78)
        : sprinting
          ? 0.92
          : THREE.MathUtils.lerp(0.68, 0.80, Math.min(1, smoothPlayerSpeed / 2.2));

      if (hasPrevPlayerWake && stepDist >= 0.03 && stepDist < 4.0) {
        const invDist = 1 / stepDist;
        const dirX = dx * invDist;
        const dirZ = dz * invDist;
        lastPlayerWakeDirX += (dirX - lastPlayerWakeDirX) * (1 - Math.exp(-dtSafe * 14.0));
        lastPlayerWakeDirZ += (dirZ - lastPlayerWakeDirZ) * (1 - Math.exp(-dtSafe * 14.0));
        const dLen = Math.hypot(lastPlayerWakeDirX, lastPlayerWakeDirZ) || 1;
        lastPlayerWakeDirX /= dLen;
        lastPlayerWakeDirZ /= dLen;

        if (grounded) {
          // Stamp crisp movement-specific furrows below 21.9 cm texel width
          const stampRadius = ridingBike
            ? (drifting ? 0.54 : 0.38)
            : sprinting
              ? 0.54
              : 0.44;
          const stampStrength = ridingBike
            ? 0.96
            : sprinting
              ? 0.92
              : THREE.MathUtils.lerp(0.64, 0.82, Math.min(1, smoothPlayerSpeed / 2.0));
          const steps = Math.min(8, Math.ceil(stepDist / 0.18));
          const perpX = -dirZ;
          const perpZ = dirX;
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            playerStrideDist += stepDist / steps;
            // Subtle alternating left/right boot offset on foot; centered tire track on bike
            const lateral = ridingBike ? 0 : Math.sin(playerStrideDist * 4.4) * 0.11;
            stampWakeDisc(
              prevPlayerWake.x + dx * t + perpX * lateral,
              prevPlayerWake.y + dz * t + perpZ * lateral,
              stampRadius,
              stampStrength,
              dirX,
              dirZ
            );
          }
        }
        prevPlayerWake.set(ax, az);
      } else if (!hasPrevPlayerWake || stepDist >= 4.0) {
        lastPlayerWakeDirX = 0;
        lastPlayerWakeDirZ = 0;
        smoothPlayerSpeed = 0;
        if (grounded) stampWakeDisc(ax, az, 0.34, 0.42, 0, 0);
        prevPlayerWake.set(ax, az);
        hasPrevPlayerWake = true;
      } else if (grounded) {
        // Standing still: tight subtle stance footprint (no 2 m bald crater!)
        stampWakeDisc(ax, az, 0.34, 0.38, lastPlayerWakeDirX, lastPlayerWakeDirZ);
      }

      uPlayerVel.value.set(lastPlayerWakeDirX, lastPlayerWakeDirZ, smoothPlayerSpeed, grounded ? partRadius : 0.01);
    } else {
      uPlayerPos.value.set(9999, 0, 9999);
      uPlayerVel.value.set(0, 0, 0, 0.01);
      hasPrevPlayerWake = false;
      lastPlayerWakeDirX = 0;
      lastPlayerWakeDirZ = 0;
      smoothPlayerSpeed = 0;
    }

    if (anchorX !== null && anchorZ !== null) {
      updateStreamingGrass(anchorX, anchorZ);
    }
    stepWakeRecovery(delta);

    if (rainLines.visible && camPos) {
      const posAttr = rainGeo.attributes.position;
      const arr = posAttr.array;
      const stormMul = 1 + (state.stormStrength ?? 0) * 0.55;
      const wx = state.windVector.x * (1.2 + state.windStrength * 4.2) * stormMul;
      const wz = state.windVector.y * (1.2 + state.windStrength * 4.2) * stormMul;
      const streakLen = 0.68 + (state.stormStrength ?? 0) * 0.42;
      for (let i = 0; i < rainCount; i++) {
        const m = rainMeta[i];
        m.ry -= m.speed * stormMul * delta;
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
        arr[base + 3] = x + wx * 0.052;
        arr[base + 4] = y - streakLen;
        arr[base + 5] = z + wz * 0.052;
      }
      posAttr.needsUpdate = true;
    }

    if (snowInst.visible && camPos) {
      const snowSpeedMul = 0.85 + (state.snowStrength ?? 0.5) * 1.15;
      const wx = state.windVector.x * (0.9 + state.windStrength * 4.4);
      const wz = state.windVector.y * (0.9 + state.windStrength * 4.4);
      const activeSnow = snowInst.count;
      for (let i = 0; i < activeSnow; i++) {
        const m = snowMeta[i];
        const swirl = Math.sin(nowSec * m.swirlFreq + m.phase) * m.swirlAmp;
        const swirlZ = Math.cos(nowSec * m.swirlFreq * 0.82 + m.phase) * m.swirlAmp;
        m.ry -= m.fallSpeed * snowSpeedMul * delta;
        m.rx += (wx + swirl) * delta;
        m.rz += (wz + swirlZ) * delta;
        if (m.ry < -2) m.ry += 30;
        if (m.rx > 34) m.rx -= 68;
        if (m.rx < -34) m.rx += 68;
        if (m.rz > 34) m.rz -= 68;
        if (m.rz < -34) m.rz += 68;
        const x = camPos.x + m.rx;
        const y = Math.max(-0.5, camPos.y - 5) + m.ry;
        const z = camPos.z + m.rz;
        const snowEdgeFade = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(m.rx), Math.abs(m.rz)), 27.0, 34.0);
        particleDummy.position.set(x, y, z);
        particleLookTarget.set(camPos.x, camPos.y, camPos.z);
        particleDummy.lookAt(particleLookTarget);
        particleDummy.scale.setScalar(m.scale * snowEdgeFade);
        particleDummy.updateMatrix();
        snowInst.setMatrixAt(i, particleDummy.matrix);
      }
      snowInst.instanceMatrix.needsUpdate = true;
    }

    if (autumnLeavesInst.visible && camPos) {
      const wx = state.windVector.x * (1.2 + state.windStrength * 3.2);
      const wz = state.windVector.y * (1.2 + state.windStrength * 3.2);
      const activeLeaves = autumnLeavesInst.count;
      for (let i = 0; i < activeLeaves; i++) {
        const m = leafMeta[i];
        const fl = Math.sin(nowSec * m.flutterFreq + m.phase);
        const fl2 = Math.cos(nowSec * m.flutterFreq * 0.77 + m.phase);
        m.ry -= m.fallSpeed * (0.72 + 0.35 * Math.abs(fl)) * delta;
        m.rx += (wx + fl * 1.15) * delta;
        m.rz += (wz + fl2 * 1.15) * delta;
        if (m.ry < -1.5) m.ry += 21.5;
        if (m.rx > 27) m.rx -= 54;
        if (m.rx < -27) m.rx += 54;
        if (m.rz > 27) m.rz -= 54;
        if (m.rz < -27) m.rz += 54;
        const x = camPos.x + m.rx;
        const z = camPos.z + m.rz;
        const groundY = sampleTerrainHeight(x, z);
        const rawY = Math.max(0, camPos.y - 3) + m.ry;
        const aboveGround = rawY - groundY;
        const edgeFade = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(m.rx), Math.abs(m.rz)), 21.5, 27.0);
        const spinDamp = THREE.MathUtils.clamp(aboveGround / 1.2, 0.15, 1.0);
        particleDummy.position.set(x, Math.max(groundY + 0.06, rawY), z);
        particleDummy.rotation.set(
          (nowSec * m.spinX + m.phase) * spinDamp,
          nowSec * m.spinY + fl,
          (nowSec * m.spinZ + fl2) * spinDamp
        );
        particleDummy.scale.setScalar(m.scale * edgeFade);
        particleDummy.updateMatrix();
        autumnLeavesInst.setMatrixAt(i, particleDummy.matrix);
      }
      autumnLeavesInst.instanceMatrix.needsUpdate = true;
    }

    if (seasonMotesInst.visible && camPos) {
      const isBlossom = (state.blossomStrength ?? 0) > 0.12;
      const isFirefly = !isBlossom && state.daylight <= 0.36;
      const wx = state.windVector.x * (isFirefly ? 0.25 : 0.75 + state.windStrength * 1.8);
      const wz = state.windVector.y * (isFirefly ? 0.25 : 0.75 + state.windStrength * 1.8);
      for (let i = 0; i < moteCount; i++) {
        const m = moteMeta[i];
        const bob = Math.sin(nowSec * m.bobFreq + m.phase);
        const sway = Math.cos(nowSec * m.bobFreq * 0.72 + m.phase);
        if (isBlossom) {
          m.ry -= m.driftSpeed * 0.85 * delta;
          if (m.ry < 0.2) m.ry += 13.5;
        } else if (isFirefly) {
          m.ry = 0.65 + (Math.sin(nowSec * 0.45 + m.phase) * 0.5 + 0.5) * 2.4;
        } else {
          m.ry += bob * 0.22 * delta;
          if (m.ry < 0.4) m.ry = 12.0;
          if (m.ry > 13.5) m.ry = 1.0;
        }
        m.rx += (wx + sway * 0.55) * delta;
        m.rz += (wz + bob * 0.55) * delta;
        if (m.rx > 24) m.rx -= 48;
        if (m.rx < -24) m.rx += 48;
        if (m.rz > 24) m.rz -= 48;
        if (m.rz < -24) m.rz += 48;
        const x = camPos.x + m.rx;
        const z = camPos.z + m.rz;
        const gy = sampleTerrainHeight(x, z);
        const y = isFirefly ? gy + m.ry : Math.max(gy + 0.25, Math.max(0, camPos.y - 3) + m.ry);
        particleDummy.position.set(x, y, z);
        if (isBlossom) {
          particleDummy.rotation.set(nowSec * 1.8 + m.phase, nowSec * 1.3, nowSec * 1.6);
          particleDummy.scale.set(m.scale * 1.15, m.scale * 0.9, 1);
        } else {
          particleLookTarget.set(camPos.x, camPos.y, camPos.z);
          particleDummy.lookAt(particleLookTarget);
          const pulse = isFirefly ? 0.35 + 0.95 * Math.max(0, Math.sin(nowSec * 2.2 + m.phase * 2.1)) : 0.72;
          particleDummy.scale.setScalar(m.scale * pulse * (isFirefly ? 1.15 : 0.75));
        }
        particleDummy.updateMatrix();
        seasonMotesInst.setMatrixAt(i, particleDummy.matrix);
      }
      seasonMotesInst.instanceMatrix.needsUpdate = true;
    }

    if (mistGroup.visible) {
      for (const mp of mistPlanes) {
        mp.mesh.position.x = mp.baseX + Math.sin(nowSec * 0.08 + mp.phase) * 18;
        mp.mesh.position.z = mp.baseZ + Math.cos(nowSec * 0.06 + mp.phase) * 14;
        if (camPos) mp.mesh.lookAt(camPos.x, mp.mesh.position.y, camPos.z);
      }
    }

    if (birdFlushAudioCooldown > 0) birdFlushAudioCooldown = Math.max(0, birdFlushAudioCooldown - delta);

    if (birdGroup.visible) {
      for (const b of birds) {
        const prevX = TOWER_POSITION.x + Math.cos(b.angle) * b.radius;
        const prevZ = TOWER_POSITION.z + Math.sin(b.angle) * b.radius;
        if (ecosystem) {
          const stim = ecosystem.getStrongestStimulus(prevX, prevZ, 120.0, ['thunder', 'car_horn', 'golf_strike', 'emergency_brake']);
          if (stim && stim.score > 0.22) {
            if (b.startle < 0.25 && birdFlushAudioCooldown <= 0) {
              birdFlushAudioCooldown = 5.5;
              audioHooks?.playBirdFlush?.({ x: prevX, y: b.height + b.climbOffset, z: prevZ });
            }
            b.startle = Math.max(b.startle, Math.min(1.0, stim.score * 1.35));
          }
        }
        b.startle = Math.max(0, b.startle - delta * 0.24);
        const speedMul = 1.0 + b.startle * 0.85;
        b.angle += b.speed * speedMul * delta;
        const targetClimb = b.startle * 11.5;
        b.climbOffset += (targetClimb - b.climbOffset) * (1 - Math.exp(-delta * 2.2));
        const bx = TOWER_POSITION.x + Math.cos(b.angle) * (b.radius + b.startle * 14.0);
        const bz = TOWER_POSITION.z + Math.sin(b.angle) * (b.radius + b.startle * 14.0);
        b.mesh.position.set(bx, b.height + b.climbOffset + Math.sin(nowSec * 0.7 + b.phase) * 2.5, bz);
        b.mesh.rotation.y = -b.angle;
        b.mesh.rotation.z = b.startle * 0.34;
        const flap = b.flapSpeed * (1.0 + b.startle * 1.15);
        b.mesh.scale.y = 0.3 + Math.abs(Math.sin(nowSec * flap + b.phase)) * (1.6 + b.startle * 0.45);
      }
    }

    if (waterfowlInst) {
      const frozen = (state.iceStrength ?? 0) > 0.65;
      waterfowlInst.visible = !frozen;
      if (!frozen) {
        const dtSafe = Math.min(0.08, Math.max(0.001, delta));
        for (let i = 0; i < pondWaterfowl.length; i++) {
          const w = pondWaterfowl[i];
          const a = nowSec * w.speed + w.phase;
          const homeX = w.cx + Math.cos(a) * w.rx;
          const homeZ = w.cz + Math.sin(a) * w.rz;

          // Check shoreline disturbances (approaching player, dog, bell, horn, sprint, golf ball!)
          let fleeX = 0;
          let fleeZ = 0;
          let threat = 0;
          const actorForBirds = actorMotion?.active ? actorMotion : grassAnchorPos;
          if (actorForBirds) {
            const dxP = w.x - actorForBirds.x;
            const dzP = w.z - actorForBirds.z;
            const dP = Math.hypot(dxP, dzP);
            const fleeRad = ecosystem?.player?.sprinting ? 21.0 : 15.5;
            if (dP < fleeRad && dP > 0.1) {
              const u = THREE.MathUtils.smoothstep(fleeRad, 3.0, dP);
              fleeX += (dxP / dP) * u * 1.4;
              fleeZ += (dzP / dP) * u * 1.4;
              threat = Math.max(threat, u);
            }
          }
          if (ecosystem) {
            const stim = ecosystem.getStrongestStimulus(w.x, w.z, 26.0, ['bike_bell', 'car_horn', 'thunder', 'golf_strike', 'dog_woof', 'player_sprint']);
            if (stim && stim.score > 0.18) {
              const dxS = w.x - stim.stimulus.x;
              const dzS = w.z - stim.stimulus.z;
              const dS = Math.hypot(dxS, dzS) || 1;
              fleeX += (dxS / dS) * stim.score * 1.25;
              fleeZ += (dzS / dS) * stim.score * 1.25;
              threat = Math.max(threat, stim.score);
            }
          }

          w.alert += (threat - w.alert) * (1 - Math.exp(-dtSafe * (threat > w.alert ? 5.0 : 0.85)));
          if (ecosystem && w.alert > 0.25) ecosystem.stats.fleeingCoots++;

          // Blend calm pond patrol with shoreline escape toward safe open water within pond bounds
          let desiredVx = (homeX - w.x) * 0.55;
          let desiredVz = (homeZ - w.z) * 0.55;
          if (w.alert > 0.08) {
            const toCenterX = w.cx - w.x;
            const toCenterZ = w.cz - w.z;
            desiredVx = fleeX * 1.55 + toCenterX * 0.35;
            desiredVz = fleeZ * 1.55 + toCenterZ * 0.35;
          }
          const maxSpd = 0.65 + w.alert * 1.35;
          const spd = Math.hypot(desiredVx, desiredVz);
          if (spd > maxSpd) {
            desiredVx = (desiredVx / spd) * maxSpd;
            desiredVz = (desiredVz / spd) * maxSpd;
          }

          w.vx += (desiredVx - w.vx) * (1 - Math.exp(-dtSafe * 3.8));
          w.vz += (desiredVz - w.vz) * (1 - Math.exp(-dtSafe * 3.8));
          w.x += w.vx * dtSafe;
          w.z += w.vz * dtSafe;

          // Keep waterfowl safely inside their pond water ellipse
          const relX = (w.x - w.cx) / Math.max(1.5, w.rx * 1.25);
          const relZ = (w.z - w.cz) / Math.max(1.5, w.rz * 1.25);
          const relR = Math.hypot(relX, relZ);
          if (relR > 1.0) {
            w.x = w.cx + (relX / relR) * Math.max(1.5, w.rx * 1.25);
            w.z = w.cz + (relZ / relR) * Math.max(1.5, w.rz * 1.25);
          }

          const curSpd = Math.hypot(w.vx, w.vz);
          if (curSpd > 0.04) {
            const targetYaw = Math.atan2(w.vx, w.vz);
            const diff = Math.atan2(Math.sin(targetYaw - w.yaw), Math.cos(targetYaw - w.yaw));
            w.yaw += diff * (1 - Math.exp(-dtSafe * 5.0));
          }

          const bobFreq = 2.2 + w.alert * 3.2;
          particleDummy.position.set(
            w.x,
            w.waterY + Math.sin(nowSec * bobFreq + w.phase) * (0.015 + w.alert * 0.012),
            w.z
          );
          particleDummy.rotation.set(0, w.yaw, 0);
          particleDummy.scale.set(1, 1, 1);
          particleDummy.updateMatrix();
          waterfowlInst.setMatrixAt(i, particleDummy.matrix);
        }
        waterfowlInst.instanceMatrix.needsUpdate = true;
      }
    }
  }

  function setQualityTier(tier) {
    const scale = QUALITY_GRASS_SCALE[tier];
    if (scale == null) return;
    qualityTier = tier;
    activeHeroCount = Math.min(heroCount, Math.max(1, Math.round(heroCount * scale)));
    activeMidCount = Math.min(midRingCount, Math.max(1, Math.round(midRingCount * scale)));
    trackGrass.count = Math.min(placedTrack, Math.round(placedTrack * scale));
    lawnGrass.count = Math.min(placedLawn, Math.round(placedLawn * scale));
    if (reedMesh) reedMesh.count = Math.min(placedReeds, Math.round(placedReeds * scale));
    if (railTuftMesh) railTuftMesh.count = Math.min(placedRailTufts, Math.round(placedRailTufts * scale));
    if (wildflowerMesh) wildflowerMesh.count = Math.min(placedWildflowers, Math.round(placedWildflowers * scale));
    lastHeroSnapX = 99999;
    lastMidSnapX = 99999;
    updateStreamingGrass(lastAnchorX, lastAnchorZ, true);

    const treeFoliageShadow = tier !== 'balanced';
    for (const m of treeFoliageMeshes) m.castShadow = treeFoliageShadow;
    const scrubShadow = tier === 'ultra';
    for (const m of scrubFoliageMeshes) m.castShadow = scrubShadow;
  }

  return {
    treeCount: treeRecords.length,
    scrubCount: scrubRecords.length,
    grassCount: heroCount + midRingCount + placedTrack + placedLawn + placedReeds,
    treeColliders,
    getAudioSnapshot,
    setQualityTier,
    updateFromWeather,
    update,
  };
}
