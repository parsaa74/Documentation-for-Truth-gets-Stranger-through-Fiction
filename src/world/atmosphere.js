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
  vec4,
  float,
  sin,
  cos,
  fract,
  floor,
  time,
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
  sky.mieCoefficient.value = 0.0055;
  sky.mieDirectionalG.value = 0.82;
  sky.cloudScale.value = 0.00024;
  sky.cloudSpeed.value = 0.000028;
  sky.cloudCoverage.value = 0.55;
  sky.cloudDensity.value = 0.48;
  sky.cloudElevation.value = 0.48;
  sky.showSunDisc.value = 1;
  scene.add(sky);

  // 2. Twilight / Night & Overcast Atmospheric Dome overlay
  // Preetham scattering drops to pure black well below the horizon; this thin additive/alpha
  // twilight dome preserves Bremen's luminous north-German dusk glow, moonlight scatter & cloud deck.
  const uNightTop = uniform(new THREE.Color(0x0b1523));
  const uNightHorizon = uniform(new THREE.Color(0x1f3042));
  const uOvercastColor = uniform(new THREE.Color(0x6e787b));
  const uNightOpacity = uniform(0.0);
  const uOvercastMix = uniform(0.0);
  const uGoldenHour = uniform(0.0);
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
    const horizonBand = smoothstep(0.34, -0.05, dir.y);
    const horizonGlow = pow(sunDot, 5.0).mul(horizonBand).mul(0.45);
    const twilightTint = vec3(0.42, 0.25, 0.16).mul(horizonGlow);
    const goldenScatter = vec3(0.95, 0.48, 0.16)
      .mul(float(0.24).add(pow(sunDot, 3.2).mul(0.72)))
      .mul(horizonBand)
      .mul(uGoldenHour);

    // Drifting low north-German cloud veil at night / heavy overcast
    const planeUv = dir.xz.div(max(dir.y, 0.12).add(0.18)).mul(1.85).add(uWindOffset);
    const c1 = noise2(planeUv);
    const c2 = noise2(planeUv.mul(2.3).add(vec3(3.1, 1.7, 0).xy));
    const c3 = noise2(planeUv.mul(5.1).sub(uWindOffset.mul(0.5)));
    const cloudFbm = c1.mul(0.52).add(c2.mul(0.31)).add(c3.mul(0.17));
    const cloudLayer = smoothstep(0.35, 0.78, cloudFbm).mul(smoothstep(0.01, 0.24, dir.y));

    const skyWithClouds = mix(baseSky.add(twilightTint), uOvercastColor, cloudLayer.mul(uOvercastMix));
    const goldenHorizonCol = vec3(0.96, 0.52, 0.20).mul(float(0.68).add(pow(sunDot, 3.5).mul(0.52)));
    const lowNightGolden = uGoldenHour.mul(horizonBand).mul(float(1.0).sub(uNightOpacity)).mul(0.75);
    return mix(skyWithClouds.add(goldenScatter.mul(0.55)), goldenHorizonCol, lowNightGolden);
  })();

  nightMat.opacityNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    const goldenHorizonAlpha = smoothstep(0.34, -0.04, dir.y)
      .mul(float(0.14).add(pow(sunDot, 3.2).mul(0.26)))
      .mul(uGoldenHour);
    return max(uNightOpacity, goldenHorizonAlpha);
  })();
  const nightDome = new THREE.Mesh(new THREE.SphereGeometry(2800, 32, 20), nightMat);
  nightDome.name = 'Twilight and overcast cloud veil';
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
    // Slight star color temperature variation (blue-white to warm amber)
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

  // 4. Exponential distance fog tuned for North German atmospheric depth
  scene.fog = new THREE.FogExp2(0x28343c, 0.00105);

  // 5. Dynamic IBL environment map via PMREMGenerator from a lightweight sky scene
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new SkyMesh();
  envSky.scale.setScalar(100);
  envSky.showSunDisc.value = 0;
  envScene.add(envSky);

  // Ground bounce sphere inside envScene so puddles & wet metallic hoods reflect green turf below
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
    const key = `${Math.round(weatherState.solar.altitude / 3)}_${Math.round(weatherState.cloud * 5)}`;
    if (key === lastEnvKey || envUpdating) return;
    lastEnvKey = key;
    envUpdating = true;
    try {
      // Clamp sun slightly above -2 deg in envSky so night IBL retains subtle deep-blue sky reflections
      const envSun = weatherState.sunDirection.clone();
      envSun.y = Math.max(envSun.y, -0.025);
      envSky.sunPosition.value.copy(envSun).multiplyScalar(450000);
      envSky.turbidity.value = sky.turbidity.value;
      envSky.rayleigh.value = sky.rayleigh.value;
      envSky.mieCoefficient.value = sky.mieCoefficient.value;
      envSky.cloudCoverage.value = sky.cloudCoverage.value;
      envSky.cloudDensity.value = sky.cloudDensity.value;
      envGroundMat.color.setHex(0x161f16).lerp(new THREE.Color(0x42523d), weatherState.daylight);

      const nextRT = pmrem.fromScene(envScene, 0.04);
      if (envRT) envRT.dispose();
      envRT = nextRT;
      scene.environment = envRT.texture;
      scene.environmentIntensity =
        THREE.MathUtils.lerp(0.42, 0.72, weatherState.daylight) * (1 - weatherState.cloud * 0.14);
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
      mistStrength,
      weather,
    } = state;

    // Update physical Preetham sky + clouds (controlled Mie glow prevents sunrise/sunset white-out clipping!)
    sky.sunPosition.value.copy(sunDirection).multiplyScalar(450000);
    sky.turbidity.value = THREE.MathUtils.lerp(1.8, 7.6, cloud * 0.65 + humidity * 0.35);
    sky.rayleigh.value = THREE.MathUtils.lerp(2.7, 0.9, cloud * 0.65) * THREE.MathUtils.lerp(0.35, 1.0, daylight);
    sky.mieCoefficient.value = THREE.MathUtils.lerp(0.0018, 0.0054, humidity * 0.45 + goldenHour * 0.55);
    sky.mieDirectionalG.value = THREE.MathUtils.lerp(0.89, 0.78, cloud);

    const lowCloud = (weather.cloud_cover_low ?? weather.cloud_cover) / 100;
    sky.cloudCoverage.value = THREE.MathUtils.clamp(0.12 + cloud * 0.78, 0.08, 0.94);
    sky.cloudDensity.value = THREE.MathUtils.clamp(0.25 + lowCloud * 0.65 + rainStrength * 0.2, 0.15, 0.95);
    sky.cloudElevation.value = THREE.MathUtils.lerp(0.62, 0.28, lowCloud);
    sky.cloudSpeed.value = 0.000012 + (weather.wind_speed_10m / 30) * 0.00005;
    sky.showSunDisc.value = cloud < 0.88 && solar.altitude > -1 ? 1 : 0;

    // Night & overcast sky veil smoothly takes over below civil twilight and during thick Bremen overcast
    uSunDir.value.copy(sunDirection);
    uGoldenHour.value = goldenHour * (1 - cloud * 0.65);
    const nightFade = 1 - THREE.MathUtils.smoothstep(solar.altitude, -5.5, 4.5);
    const heavyOvercastDay = THREE.MathUtils.smoothstep(cloud, 0.68, 0.98) * daylight * 0.48;
    uNightOpacity.value = THREE.MathUtils.clamp(Math.max(nightFade * 0.96, heavyOvercastDay), 0, 0.97);
    uOvercastMix.value = THREE.MathUtils.clamp(cloud * 0.82, 0, 0.88);
    uNightTop.value
      .setHex(0x07101c)
      .lerp(new THREE.Color(0x1b2d42), THREE.MathUtils.smoothstep(solar.altitude, -14, 0))
      .lerp(new THREE.Color(0x6d777a), heavyOvercastDay);
    uNightHorizon.value
      .setHex(0x111d2a)
      .lerp(new THREE.Color(0x3a4d60), THREE.MathUtils.smoothstep(solar.altitude, -10, 0))
      .lerp(new THREE.Color(0xb67754), goldenHour * 0.72)
      .lerp(new THREE.Color(0x98a0a0), heavyOvercastDay);
    uOvercastColor.value
      .setHex(0x212b32)
      .lerp(new THREE.Color(0x8c9394), daylight * (1 - rainStrength * 0.35));

    // Stars visible only on clear dark skies
    starMat.opacity = THREE.MathUtils.smoothstep(-solar.altitude, 2, 10) * (1 - cloud * 0.92) * 0.85;
    stars.visible = starMat.opacity > 0.01;

    // Sun directional light & CSM alignment
    lights.sunLight.position.copy(TOWER_POSITION).addScaledVector(sunDirection, 220);
    lights.sunLight.target.position.copy(TOWER_POSITION).setY(4);
    lights.sunLight.target.updateMatrixWorld();

    const sunDirectIntensity = directSun * 2.65 * (1 - cloud * 0.68);
    lights.sunLight.intensity = sunDirectIntensity;
    const lowSunWarm = (1 - THREE.MathUtils.smoothstep(solar.altitude, -1, 10)) * (1 - cloud * 0.55);
    lights.sunLight.color
      .setHex(0xffa463)
      .lerp(new THREE.Color(0xfff3dd), THREE.MathUtils.smoothstep(solar.altitude, 2, 22))
      .lerp(new THREE.Color(0xff984f), lowSunWarm * 0.72)
      .lerp(new THREE.Color(0xcbd5db), cloud * 0.42);

    // Cool north-German blue-hour key angled toward the track facade so tower masonry & arch read at dusk
    lights.moonFill.position.set(TOWER_POSITION.x + 110, 88, TOWER_POSITION.z - 135);
    lights.moonFill.intensity = THREE.MathUtils.lerp(0.95, 0.28, daylight);
    lights.moonFill.color.setHex(0x88a8cc).lerp(new THREE.Color(0xb4c8d4), daylight);

    // Hemisphere sky/ground bounce
    lights.hemiLight.intensity = THREE.MathUtils.lerp(0.76, 0.86, daylight) * (1 - rainStrength * 0.14);
    lights.hemiLight.color
      .setHex(0x617a9c)
      .lerp(new THREE.Color(0xcbd6dc), daylight)
      .lerp(new THREE.Color(0x949c9e), cloud * 0.52);
    lights.hemiLight.groundColor
      .setHex(0x233126)
      .lerp(new THREE.Color(0x4b583e), daylight)
      .lerp(new THREE.Color(0x2c3829), state.wetness * 0.35);

    // Fog / aerial perspective: crisp clear days (0.00014), moody mist/rain when humid
    const visFactor = 1 - THREE.MathUtils.smoothstep(weather.visibility_m ?? 18000, 1800, 26000);
    scene.fog.density =
      0.00014 +
      humidity * 0.00014 +
      rainStrength * 0.00062 +
      mistStrength * 0.00135 +
      visFactor * 0.00068;
    scene.fog.color
      .setHex(0x162230)
      .lerp(new THREE.Color(0xb6bec0), daylight * 0.85)
      .lerp(new THREE.Color(0xdfa072), goldenHour * (1 - cloud * 0.45) * 0.54)
      .lerp(new THREE.Color(0x788082), cloud * 0.48 + rainStrength * 0.22);

    // Calibrated ACES exposure: ~1.04 at twilight, ~0.56 at golden hour (preserves amber sunrise), ~0.48 at midday
    const highSun = THREE.MathUtils.smoothstep(solar.altitude, 6, 26);
    renderer.toneMappingExposure =
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.04, 0.56, daylight), 0.48, highSun) *
      (1 + cloud * 0.14 * daylight);

    if (lights?.bloomNode?.strength) {
      // Restrained optical halo at twilight/night + subtle golden-hour warmth
      lights.bloomNode.strength.value =
        THREE.MathUtils.lerp(0.22, 0.015, daylight) + goldenHour * 0.045;
    }

    refreshEnvironment(state);
  }

  function update(delta, state) {
    const speed = 0.006 + state.windStrength * 0.012;
    windAccumX += state.windVector.x * speed * delta;
    windAccumZ += state.windVector.y * speed * delta;
    uWindOffset.value.set(windAccumX, windAccumZ);
  }

  return {
    sky,
    nightDome,
    stars,
    updateFromWeather,
    update,
  };
}
