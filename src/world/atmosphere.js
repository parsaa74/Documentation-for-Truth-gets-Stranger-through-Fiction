import * as THREE from 'three/webgpu';
import {
  Fn,
  positionWorld,
  cameraPosition,
  normalize,
  uniform,
  mix,
  smoothstep,
  pow,
  max,
  dot,
  vec3,
  float,
  sin,
  fract,
  floor,
} from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { TOWER_POSITION, seededRandom } from '../config/site.js';

export function createAtmosphere(scene, renderer, lights) {
  // 1. Native Three.js WebGPU Preetham SkyMesh with built-in volumetric procedural clouds
  const sky = new SkyMesh();
  sky.name = 'Physical Preetham sky and volumetric clouds';
  sky.scale.setScalar(4200);
  sky.turbidity.value = 4.2;
  sky.rayleigh.value = 1.85;
  sky.mieCoefficient.value = 0.0028;
  sky.mieDirectionalG.value = 0.74;
  sky.cloudScale.value = 0.00024;
  sky.cloudSpeed.value = 0.000028;
  sky.cloudCoverage.value = 0.55;
  sky.cloudDensity.value = 0.48;
  sky.cloudElevation.value = 0.48;
  sky.showSunDisc.value = 0;
  scene.add(sky);

  // 2. Twilight / Night, Overcast, Storm & Lightning Atmospheric Dome overlay
  const uNightTop = uniform(new THREE.Color(0x0b1523));
  const uNightHorizon = uniform(new THREE.Color(0x1f3042));
  const uOvercastColor = uniform(new THREE.Color(0x6e787b));
  const uNightOpacity = uniform(0.0);
  const uOvercastMix = uniform(0.0);
  const uGoldenHour = uniform(0.0);
  const uHazeWarmth = uniform(0.0);
  const uSnowSkyTint = uniform(0.0);
  const uLightningFlash = uniform(0.0);
  const uLightningDir = uniform(new THREE.Vector3(0.4, 0.35, -0.85));
  const uSunDir = uniform(new THREE.Vector3(0, 0.3, -1));
  const uWindOffset = uniform(new THREE.Vector2(0, 0));

  const hash2 = Fn(([p]) => fract(sin(dot(p, vec3(127.1, 311.7, 74.7).xy)).mul(43758.5453)));
  const noise2 = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
    const a = hash2(i);
    const b = hash2(i.add(vec3(1, 0, 0).xy));
    const c = hash2(i.add(vec3(0, 1, 0).xy));
    const d = hash2(i.add(vec3(1, 1, 0).xy));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  });

  const nightMat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
  });

  nightMat.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const h = smoothstep(-0.08, 0.52, dir.y);
    const baseSky = mix(uNightHorizon, uNightTop, h);

    // Subtle residual twilight glow & warm golden-hour amber scatter on the horizon
    const sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    const horizonBand = smoothstep(0.36, -0.05, dir.y);
    const horizonGlow = pow(sunDot, 5.0).mul(horizonBand).mul(0.45);
    const twilightTint = vec3(0.42, 0.25, 0.16).mul(horizonGlow);

    const warmMix = max(uGoldenHour, uHazeWarmth.mul(0.65));
    const goldenScatter = vec3(0.95, 0.50, 0.18)
      .mul(float(0.24).add(pow(sunDot, 3.0).mul(0.72)))
      .mul(horizonBand)
      .mul(warmMix);

    // Drifting low north-German cloud veil at night / heavy overcast / thunderstorm / snowstorm
    const planeUv = dir.xz.div(max(dir.y, 0.12).add(0.18)).mul(1.85).add(uWindOffset);
    const c1 = noise2(planeUv);
    const c2 = noise2(planeUv.mul(2.3).add(vec3(3.1, 1.7, 0).xy));
    const c3 = noise2(planeUv.mul(5.1).sub(uWindOffset.mul(0.5)));
    const cloudFbm = c1.mul(0.52).add(c2.mul(0.31)).add(c3.mul(0.17));
    const cloudLayer = smoothstep(0.34, 0.78, cloudFbm).mul(smoothstep(0.01, 0.24, dir.y));

    let skyWithClouds = mix(baseSky.add(twilightTint), uOvercastColor, cloudLayer.mul(uOvercastMix));

    // Crisp winter silver-blue sky uplift during snowy overcast/blizzards
    const winterVeil = vec3(0.72, 0.78, 0.86);
    skyWithClouds = mix(skyWithClouds, winterVeil, uSnowSkyTint.mul(cloudLayer.mul(0.55).add(0.18)).mul(0.42));

    const goldenHorizonCol = vec3(0.96, 0.54, 0.22).mul(float(0.68).add(pow(sunDot, 3.5).mul(0.52)));
    const lowNightGolden = warmMix.mul(horizonBand).mul(float(1.0).sub(uNightOpacity)).mul(0.72);
    let finalSky = mix(skyWithClouds.add(goldenScatter.mul(0.55)), goldenHorizonCol, lowNightGolden);

    // Thunderstorm internal cloud-sheet lightning illumination centered near strike azimuth
    const boltAlign = pow(max(dot(dir, normalize(uLightningDir)), 0.0), 3.0);
    const sheetGlow = float(0.32).add(boltAlign.mul(1.15)).mul(float(0.45).add(cloudFbm.mul(0.75)));
    finalSky = finalSky.add(vec3(0.68, 0.80, 1.0).mul(uLightningFlash).mul(sheetGlow));

    return finalSky;
  })();

  nightMat.opacityNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    const warmMix = max(uGoldenHour, uHazeWarmth.mul(0.55));
    const goldenHorizonAlpha = smoothstep(0.34, -0.04, dir.y)
      .mul(float(0.14).add(pow(sunDot, 3.2).mul(0.26)))
      .mul(warmMix);
    const flashAlpha = uLightningFlash.mul(0.45);
    return max(max(uNightOpacity, goldenHorizonAlpha), flashAlpha);
  })();
  const nightDome = new THREE.Mesh(new THREE.SphereGeometry(2800, 32, 20), nightMat);
  nightDome.name = 'Twilight, storm and overcast cloud veil';
  nightDome.renderOrder = -2;
  scene.add(nightDome);

  // 3. Crisp Astronomical Starfield (fades automatically with daylight and cloud cover)
  const starCount = 1100;
  const starPositions = new Float32Array(starCount * 3);
  const starColors = new Float32Array(starCount * 3);
  const cTmp = new THREE.Color();
  for (let i = 0; i < starCount; i++) {
    const theta = seededRandom(i, 101) * Math.PI * 2;
    const phi = Math.acos(0.08 + seededRandom(i, 102) * 0.92);
    const r = 1900 + seededRandom(i, 103) * 400;
    starPositions[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
    starPositions[i * 3 + 1] = Math.cos(phi) * r;
    starPositions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    cTmp.setHSL(0.56 + (seededRandom(i, 104) - 0.5) * 0.14, 0.28, 0.78 + seededRandom(i, 105) * 0.22);
    starColors[i * 3] = cTmp.r;
    starColors[i * 3 + 1] = cTmp.g;
    starColors[i * 3 + 2] = cTmp.b;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const starMat = new THREE.PointsNodeMaterial({
    vertexColors: true,
    size: 2.2,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'Bremen night sky stars';
  scene.add(stars);

  // 3b. Procedural 3D Thunderstorm Lightning Flash Light & Forked Horizon Bolt
  const lightningLight = new THREE.DirectionalLight(0xd9ecff, 0);
  lightningLight.position.set(TOWER_POSITION.x + 140, 260, TOWER_POSITION.z - 280);
  lightningLight.target.position.copy(TOWER_POSITION);
  scene.add(lightningLight);
  scene.add(lightningLight.target);

  const BOLT_MAX_SEGS = 42;
  const boltPos = new Float32Array(BOLT_MAX_SEGS * 6);
  const boltGeo = new THREE.BufferGeometry();
  boltGeo.setAttribute('position', new THREE.BufferAttribute(boltPos, 3));
  const boltMat = new THREE.LineBasicMaterial({
    color: 0xe6f4ff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    fog: false,
  });
  const lightningBolt = new THREE.LineSegments(boltGeo, boltMat);
  lightningBolt.name = 'Weser thunderstorm lightning bolt';
  lightningBolt.frustumCulled = false;
  lightningBolt.visible = false;
  scene.add(lightningBolt);

  const lightningListeners = new Set();
  function onLightning(fn) {
    if (typeof fn === 'function') lightningListeners.add(fn);
    return () => lightningListeners.delete(fn);
  }

  let nextLightningIn = 3.2;
  let flashElapsed = 99;
  let flashDuration = 0.42;
  let flashPeak = 0;
  let baseExposure = 0.56;

  function rebuildLightningBolt(azimuthRad, distM) {
    const baseX = TOWER_POSITION.x + Math.sin(azimuthRad) * distM;
    const baseZ = TOWER_POSITION.z - Math.cos(azimuthRad) * distM;
    const perpX = Math.cos(azimuthRad);
    const perpZ = Math.sin(azimuthRad);
    const topY = 340 + Math.random() * 110;
    const botY = 6 + Math.random() * 18;
    const mainSteps = 16;
    let segIdx = 0;

    let px = baseX;
    let py = topY;
    let pz = baseZ;

    const pushSeg = (x0, y0, z0, x1, y1, z1) => {
      if (segIdx >= BOLT_MAX_SEGS) return;
      const o = segIdx * 6;
      boltPos[o] = x0;
      boltPos[o + 1] = y0;
      boltPos[o + 2] = z0;
      boltPos[o + 3] = x1;
      boltPos[o + 4] = y1;
      boltPos[o + 5] = z1;
      segIdx++;
    };

    for (let i = 1; i <= mainSteps; i++) {
      const t = i / mainSteps;
      const jitter = (Math.random() - 0.5) * 44 * (1 - t * 0.45);
      const nx = px + perpX * jitter + (Math.random() - 0.5) * 14;
      const ny = THREE.MathUtils.lerp(topY, botY, t);
      const nz = pz + perpZ * jitter + (Math.random() - 0.5) * 14;
      pushSeg(px, py, pz, nx, ny, nz);

      // Add dramatic fork branches on upper-mid trunk
      if (i >= 3 && i <= 11 && Math.random() < 0.48 && segIdx < BOLT_MAX_SEGS - 5) {
        let bx = nx;
        let by = ny;
        let bz = nz;
        const side = Math.random() < 0.5 ? -1 : 1;
        const bSteps = 3 + Math.floor(Math.random() * 3);
        for (let b = 0; b < bSteps; b++) {
          const nbx = bx + perpX * side * (16 + Math.random() * 20);
          const nby = by - (18 + Math.random() * 18);
          const nbz = bz + perpZ * side * (16 + Math.random() * 20);
          pushSeg(bx, by, bz, nbx, nby, nbz);
          bx = nbx;
          by = nby;
          bz = nbz;
        }
      }
      px = nx;
      py = ny;
      pz = nz;
    }

    // Zero unused segment vertices
    for (let i = segIdx; i < BOLT_MAX_SEGS; i++) {
      const o = i * 6;
      boltPos[o] = boltPos[o + 1] = boltPos[o + 2] = 0;
      boltPos[o + 3] = boltPos[o + 4] = boltPos[o + 5] = 0;
    }
    boltGeo.attributes.position.needsUpdate = true;
    boltGeo.setDrawRange(0, segIdx * 2);
  }

  function triggerLightning(options = {}) {
    const az =
      typeof options.azimuthRad === 'number'
        ? options.azimuthRad
        : -0.9 + Math.random() * 2.2; // favors North/West/East horizons visible over the track
    const distM = typeof options.distM === 'number' ? options.distM : 520 + Math.random() * 640;
    const intensity = typeof options.intensity === 'number' ? options.intensity : 0.72 + Math.random() * 0.28;

    rebuildLightningBolt(az, distM);
    uLightningDir.value.set(Math.sin(az) * 0.85, 0.36, -Math.cos(az) * 0.85).normalize();
    lightningLight.position.set(
      TOWER_POSITION.x + Math.sin(az) * 260,
      240,
      TOWER_POSITION.z - Math.cos(az) * 260
    );
    lightningLight.target.position.copy(TOWER_POSITION);
    lightningLight.target.updateMatrixWorld();

    flashElapsed = 0;
    flashDuration = 0.38 + Math.random() * 0.16;
    flashPeak = intensity;

    // Realistic sound travel delay (clamped slightly so thunder always connects perceptually)
    const delaySec = THREE.MathUtils.clamp(distM / 343, 0.45, 3.6);
    const evt = { intensity, distM, delaySec, azimuthRad: az };
    lightningListeners.forEach((fn) => {
      try {
        fn(evt);
      } catch {
        // isolate listener error
      }
    });
    return evt;
  }

  // 4. Exponential distance fog tuned for North German atmospheric depth
  scene.fog = new THREE.FogExp2(0x28343c, 0.00105);

  // 5. Dynamic IBL environment map via PMREMGenerator from a lightweight sky scene
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new SkyMesh();
  envSky.scale.setScalar(100);
  envSky.showSunDisc.value = 0;
  envScene.add(envSky);

  // Ground bounce sphere inside envScene so puddles, wet hoods & snow reflect seasonal ground below
  const envGroundMat = new THREE.MeshBasicNodeMaterial({
    color: 0x263224,
    side: THREE.BackSide,
  });
  const envGround = new THREE.Mesh(
    new THREE.SphereGeometry(48, 16, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
    envGroundMat
  );
  envScene.add(envGround);

  let envRT = null;
  let lastEnvKey = '';
  let envUpdating = false;
  let windAccumX = 0;
  let windAccumZ = 0;

  async function refreshEnvironment(weatherState) {
    const snowBucket = Math.round((weatherState.snowCover ?? 0) * 4);
    const autBucket = Math.round((weatherState.foliageAutumn ?? 0) * 3);
    const stormBucket = Math.round((weatherState.stormStrength ?? 0) * 2);
    const key = `${Math.round(weatherState.solar.altitude / 3)}_${Math.round(weatherState.cloud * 5)}_${snowBucket}_${autBucket}_${stormBucket}`;
    if (key === lastEnvKey || envUpdating) return;
    lastEnvKey = key;
    envUpdating = true;
    try {
      const envSun = weatherState.sunDirection.clone();
      envSun.y = Math.max(envSun.y, -0.025);
      envSky.sunPosition.value.copy(envSun).multiplyScalar(450000);
      envSky.turbidity.value = sky.turbidity.value;
      envSky.rayleigh.value = sky.rayleigh.value;
      envSky.mieCoefficient.value = sky.mieCoefficient.value;
      envSky.cloudCoverage.value = sky.cloudCoverage.value;
      envSky.cloudDensity.value = sky.cloudDensity.value;

      const snowCov = weatherState.snowCover ?? 0;
      const autMix = weatherState.foliageAutumn ?? 0;
      const dayBaseGround = new THREE.Color(0x42523d)
        .lerp(new THREE.Color(0x5d4c32), autMix * 0.72)
        .lerp(new THREE.Color(0xc2d0dc), snowCov * 0.88);
      const nightBaseGround = new THREE.Color(0x161f16)
        .lerp(new THREE.Color(0x324252), snowCov * 0.72);
      envGroundMat.color.copy(nightBaseGround).lerp(dayBaseGround, weatherState.daylight);

      const nextRT = pmrem.fromScene(envScene, 0.04);
      if (envRT) envRT.dispose();
      envRT = nextRT;
      scene.environment = envRT.texture;
      const stormDim = 1 - (weatherState.stormStrength ?? 0) * 0.34;
      const snowLift = 1 + snowCov * 0.14 * weatherState.daylight;
      // Keep specular sky-IBL low so matte fabrics, skin & wood NEVER turn shiny/plastic!
      scene.environmentIntensity =
        THREE.MathUtils.lerp(0.16, 0.24, weatherState.daylight) *
        (1 - weatherState.cloud * 0.16) *
        stormDim *
        snowLift;
    } catch (err) {
      console.warn('PMREM sky update skipped:', err);
    } finally {
      envUpdating = false;
    }
  }

  function updateFromWeather(state) {
    const {
      solar,
      sunDirection,
      daylight,
      directSun,
      goldenHour,
      cloud,
      humidity,
      rainStrength,
      snowStrength = 0,
      snowCover = 0,
      stormStrength = 0,
      hazeStrength = 0,
      mistStrength,
      foliageAutumn = 0,
      foliageSpring = 0,
      weather,
    } = state;

    // Physical Preetham sky + sculpted North-German coastal cumulus clouds (Caspar David Friedrich lowland sky!)
    sky.sunPosition.value.copy(sunDirection).multiplyScalar(450000);
    sky.turbidity.value = THREE.MathUtils.lerp(
      2.35,
      8.8,
      THREE.MathUtils.clamp(cloud * 0.58 + humidity * 0.28 + hazeStrength * 0.45 + snowStrength * 0.28, 0, 1)
    );
    const springSkyBoost = 1 + foliageSpring * 0.12;
    sky.rayleigh.value =
      THREE.MathUtils.lerp(3.05 * springSkyBoost, 1.05, cloud * 0.62) *
      THREE.MathUtils.lerp(0.38, 1.0, daylight) *
      (1 - snowCover * 0.14);
    sky.mieCoefficient.value = THREE.MathUtils.lerp(
      0.0018,
      0.0044,
      THREE.MathUtils.clamp(humidity * 0.38 + goldenHour * 0.45 + hazeStrength * 0.55, 0, 1)
    );
    sky.mieDirectionalG.value = THREE.MathUtils.lerp(0.76, 0.66, Math.max(cloud, hazeStrength * 0.6));

    const lowCloud = (weather.cloud_cover_low ?? weather.cloud_cover) / 100;
    // Sculpt distinct puffy coastal cumulus even on clear days (0.36 floor instead of flat empty sky!)
    sky.cloudScale.value = 0.00030;
    sky.cloudCoverage.value = THREE.MathUtils.clamp(0.36 + cloud * 0.58 + stormStrength * 0.10, 0.34, 0.98);
    sky.cloudDensity.value = THREE.MathUtils.clamp(
      0.46 + lowCloud * 0.48 + rainStrength * 0.16 + stormStrength * 0.22 + snowStrength * 0.14,
      0.42,
      0.98
    );
    sky.cloudElevation.value = THREE.MathUtils.lerp(0.56, 0.24, Math.min(1, lowCloud + stormStrength * 0.25));
    sky.cloudSpeed.value = 0.000016 + (weather.wind_speed_10m / 30) * 0.00006;
    // Keep showSunDisc off so Preetham HDR sun radiance spikes never bleach the camera when facing south
    sky.showSunDisc.value = 0;

    // Night, overcast, thunderstorm & winter snow veil
    uSunDir.value.copy(sunDirection);
    uGoldenHour.value = goldenHour * (1 - cloud * 0.65) * (1 - stormStrength * 0.85);
    uHazeWarmth.value = hazeStrength * daylight * (1 - cloud * 0.5);
    uSnowSkyTint.value = THREE.MathUtils.clamp((snowStrength * 0.85 + snowCover * 0.35) * daylight, 0, 1);

    const nightFade = 1 - THREE.MathUtils.smoothstep(solar.altitude, -5.5, 4.5);
    const heavyOvercastDay =
      THREE.MathUtils.smoothstep(cloud, 0.65, 0.98) *
      daylight *
      (0.46 + stormStrength * 0.40 + snowStrength * 0.28);
    uNightOpacity.value = THREE.MathUtils.clamp(Math.max(nightFade * 0.96, heavyOvercastDay), 0, 0.97);
    uOvercastMix.value = THREE.MathUtils.clamp(cloud * 0.82 + stormStrength * 0.15, 0, 0.94);

    uNightTop.value
      .setHex(0x07101c)
      .lerp(new THREE.Color(0x1b2d42), THREE.MathUtils.smoothstep(solar.altitude, -14, 0))
      .lerp(new THREE.Color(0x6d777a), heavyOvercastDay * (1 - stormStrength * 0.7))
      .lerp(new THREE.Color(0x212936), stormStrength * 0.82)
      .lerp(new THREE.Color(0x9aa8b8), snowStrength * daylight * 0.68);

    uNightHorizon.value
      .setHex(0x111d2a)
      .lerp(new THREE.Color(0x3a4d60), THREE.MathUtils.smoothstep(solar.altitude, -10, 0))
      .lerp(new THREE.Color(0xb67754), goldenHour * (1 - stormStrength) * 0.72)
      .lerp(new THREE.Color(0x98a0a0), heavyOvercastDay * (1 - stormStrength * 0.65))
      .lerp(new THREE.Color(0x35404d), stormStrength * 0.78)
      .lerp(new THREE.Color(0xc5d1de), snowStrength * daylight * 0.74);

    uOvercastColor.value
      .setHex(0x212b32)
      .lerp(new THREE.Color(0x8c9394), daylight * (1 - rainStrength * 0.32))
      .lerp(new THREE.Color(0x2a3340), stormStrength * 0.76)
      .lerp(new THREE.Color(0xb8c5d3), snowStrength * daylight * 0.72);

    // Stars visible only on clear dark skies
    starMat.opacity = THREE.MathUtils.smoothstep(-solar.altitude, 2, 10) * (1 - cloud * 0.92) * 0.85;
    stars.visible = starMat.opacity > 0.01;

    // Sun directional light & CSM alignment
    lights.sunLight.position.copy(TOWER_POSITION).addScaledVector(sunDirection, 220);
    lights.sunLight.target.position.copy(TOWER_POSITION).setY(4);
    lights.sunLight.target.updateMatrixWorld();

    const sunDirectIntensity =
      directSun *
      2.75 *
      (1 - cloud * 0.68) *
      (1 - stormStrength * 0.78) *
      (1 - snowStrength * 0.55);
    lights.sunLight.intensity = sunDirectIntensity;
    const lowSunWarm = (1 - THREE.MathUtils.smoothstep(solar.altitude, -1, 10)) * (1 - cloud * 0.55);
    lights.sunLight.color
      .setHex(0xffa463)
      .lerp(new THREE.Color(0xfff3dd), THREE.MathUtils.smoothstep(solar.altitude, 2, 22))
      .lerp(new THREE.Color(0xff984f), Math.min(1, lowSunWarm * 0.72 + hazeStrength * 0.35 + foliageAutumn * 0.14))
      .lerp(new THREE.Color(0xeaf2fc), snowCover * 0.38 * (1 - lowSunWarm * 0.6))
      .lerp(new THREE.Color(0xcbd5db), cloud * 0.42);

    // Cool blue-hour / winter moon fill
    lights.moonFill.position.set(TOWER_POSITION.x + 110, 88, TOWER_POSITION.z - 135);
    lights.moonFill.intensity =
      THREE.MathUtils.lerp(0.95, 0.28, daylight) * (1 + snowCover * 0.32 * (1 - daylight)) * (1 - stormStrength * 0.35);
    lights.moonFill.color
      .setHex(0x88a8cc)
      .lerp(new THREE.Color(0xb4c8d4), daylight)
      .lerp(new THREE.Color(0xaec6e2), snowCover * 0.45);

    // Clean natural daylight diffuse hemisphere fill (bright readable textures & shadows, zero specular shine!)
    lights.hemiLight.intensity =
      THREE.MathUtils.lerp(0.68, 1.12, daylight) *
      (1 - rainStrength * 0.14) *
      (1 - stormStrength * 0.28) *
      (1 + snowCover * 0.22 * daylight);
    lights.hemiLight.color
      .setHex(0x617a9c)
      .lerp(new THREE.Color(0xcbd6dc), daylight)
      .lerp(new THREE.Color(0xd2e0f0), foliageSpring * 0.24 * daylight)
      .lerp(new THREE.Color(0x949c9e), cloud * 0.52)
      .lerp(new THREE.Color(0x4b5868), stormStrength * 0.62)
      .lerp(new THREE.Color(0xd8e4f0), snowCover * 0.36 * daylight);

    const dayGroundCol = new THREE.Color(0x4b583e)
      .lerp(new THREE.Color(0x586b40), foliageSpring * 0.55)
      .lerp(new THREE.Color(0x635032), foliageAutumn * 0.72)
      .lerp(new THREE.Color(0x9cb2c8), snowCover * 0.85);
    const nightGroundCol = new THREE.Color(0x233126).lerp(new THREE.Color(0x36485c), snowCover * 0.65);
    lights.hemiLight.groundColor
      .copy(nightGroundCol)
      .lerp(dayGroundCol, daylight)
      .lerp(new THREE.Color(0x2c3829), state.wetness * 0.35);

    // Painterly North-German atmospheric aerial perspective (softens distant Vahr blocks into misty depth!)
    const visFactor = 1 - THREE.MathUtils.smoothstep(weather.visibility_m ?? 18000, 1400, 26000);
    scene.fog.density =
      0.00052 +
      humidity * 0.00018 +
      rainStrength * 0.00062 +
      stormStrength * 0.00072 +
      snowStrength * 0.00145 +
      mistStrength * 0.00145 +
      hazeStrength * 0.00058 +
      visFactor * 0.00072;

    scene.fog.color
      .setHex(0x162230)
      .lerp(new THREE.Color(0xc2ccd0), daylight * 0.88)
      .lerp(new THREE.Color(0xdcc09b), Math.min(1, daylight * 0.26 + goldenHour * (1 - cloud * 0.45) * 0.56 + hazeStrength * daylight * 0.46))
      .lerp(new THREE.Color(0x7c868a), cloud * 0.48 + rainStrength * 0.22)
      .lerp(new THREE.Color(0x343e4c), stormStrength * 0.65)
      .lerp(
        new THREE.Color(0x223042).lerp(new THREE.Color(0xd2dde8), daylight),
        THREE.MathUtils.clamp(snowStrength * 0.78 + snowCover * 0.36, 0, 0.92)
      );

    // Natural bright-yet-matte documentary ACES exposure (textures pop cleanly; bloom & sun glare stay OFF in daylight)
    const highSun = THREE.MathUtils.smoothstep(solar.altitude, 6, 26);
    baseExposure =
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.02, 0.72, daylight), 0.66, highSun) *
      (1 + cloud * 0.12 * daylight) *
      (1 - snowCover * 0.14 * daylight) *
      (1 - stormStrength * 0.12 * daylight);
    renderer.toneMappingExposure = baseExposure;

    if (lights?.bloomNode?.strength) {
      // Strictly dusk/night bloom only (0.0 throughout daylight so sky & bright facades never glare)
      const duskBloom = (1 - THREE.MathUtils.smoothstep(daylight, 0.10, 0.40)) * 0.14;
      lights.bloomNode.strength.value = duskBloom;
    }

    refreshEnvironment(state);
  }

  function update(delta, state) {
    const speed = 0.006 + state.windStrength * 0.012;
    windAccumX += state.windVector.x * speed * delta;
    windAccumZ += state.windVector.y * speed * delta;
    uWindOffset.value.set(windAccumX, windAccumZ);

    // Thunderstorm procedural lightning scheduling & multi-stroke flicker envelope
    const storm = state.stormStrength ?? 0;
    if (storm > 0.35) {
      nextLightningIn -= delta;
      if (nextLightningIn <= 0) {
        triggerLightning();
        const freqScale = THREE.MathUtils.lerp(1.6, 0.78, storm);
        nextLightningIn = (4.8 + Math.random() * 7.5) * freqScale;
      }
    } else {
      nextLightningIn = Math.min(nextLightningIn, 2.4);
    }

    if (flashElapsed < flashDuration) {
      flashElapsed += delta;
      const u = flashElapsed / flashDuration;
      // Realistic double-stroke return flash (sharp primary peak -> dip -> secondary peak -> exponential tail)
      let pulse = 0;
      if (u < 0.16) {
        pulse = Math.sin((u / 0.16) * Math.PI);
      } else if (u < 0.28) {
        pulse = 0.18;
      } else if (u < 0.52) {
        pulse = 0.22 + 0.78 * Math.sin(((u - 0.28) / 0.24) * Math.PI);
      } else {
        pulse = Math.max(0, 1 - (u - 0.52) / 0.48) ** 2.2 * 0.45;
      }
      const val = pulse * flashPeak;
      uLightningFlash.value = val;
      lightningLight.intensity = val * 4.8;
      boltMat.opacity = THREE.MathUtils.clamp(val * 1.4, 0, 1);
      lightningBolt.visible = boltMat.opacity > 0.05;
      renderer.toneMappingExposure = baseExposure + val * 0.15;
    } else if (uLightningFlash.value > 0.001 || lightningBolt.visible) {
      uLightningFlash.value = 0;
      lightningLight.intensity = 0;
      boltMat.opacity = 0;
      lightningBolt.visible = false;
      renderer.toneMappingExposure = baseExposure;
    }
  }

  return {
    sky,
    nightDome,
    stars,
    lightningBolt,
    onLightning,
    triggerLightning,
    updateFromWeather,
    update,
  };
}
