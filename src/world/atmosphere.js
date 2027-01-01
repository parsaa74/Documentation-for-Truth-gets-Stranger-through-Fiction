import * as THREE from 'three/webgpu';
import {
  Fn,
  positionWorld,
  cameraPosition,
  normalize,
  uniform,
  attribute,
  clamp,
  mix,
  smoothstep,
  pow,
  max,
  dot,
  vec3,
  vec4,
  float,
  sin,
  fract,
  floor,
} from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { TOWER_POSITION, seededRandom } from '../config/site.js';

/** Continuous Planckian correlated color temperature (Kelvin) -> linear Three.js Color (allocation-free). */
function kelvinToLinearColor(kelvin, targetColor) {
  const t = THREE.MathUtils.clamp(kelvin, 1800, 12000) / 100;
  let r;
  let g;
  let b;
  if (t <= 66) {
    r = 1;
    g = THREE.MathUtils.clamp((99.4708025861 * Math.log(t) - 161.1195681661) / 255, 0, 1);
    b =
      t <= 19
        ? 0
        : THREE.MathUtils.clamp((138.5177312231 * Math.log(t - 10) - 305.0447927307) / 255, 0, 1);
  } else {
    r = THREE.MathUtils.clamp((329.698727446 * Math.pow(t - 60, -0.1332047592)) / 255, 0, 1);
    g = THREE.MathUtils.clamp((288.1221695283 * Math.pow(t - 60, -0.0755148492)) / 255, 0, 1);
    b = 1;
  }
  return targetColor.setRGB(r, g, b, THREE.SRGBColorSpace);
}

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
  const uTwilight = uniform(0.0);
  const uHazeWarmth = uniform(0.0);
  const uSnowSkyTint = uniform(0.0);
  const uStormStrength = uniform(0.0);
  const uStormFrontDir = uniform(new THREE.Vector2(-0.88, 0.47));
  const uLightningFlash = uniform(0.0);
  const uLightningSheetBoost = uniform(1.0);
  const uLightningDir = uniform(new THREE.Vector3(0.4, 0.35, -0.85));
  const uSunDir = uniform(new THREE.Vector3(0, 0.3, -1));
  const uWindOffset = uniform(new THREE.Vector2(0, 0));
  const uWindDir = uniform(new THREE.Vector2(0.86, 0.51));
  const uCloudLow = uniform(0.36);
  const uCloudMid = uniform(0.42);
  const uCloudHigh = uniform(0.28);
  const uDaylight = uniform(0.5);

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

  // Curved atmospheric shell projection prevents flat-plane UV pinching near the Bremen horizon
  const shellUv = Fn(([dir, heightScale]) => {
    const yPos = max(dir.y, 0.0);
    const denom = yPos.add(yPos.mul(yPos).add(0.085).sqrt());
    return dir.xz.div(denom).mul(heightScale);
  });

  const nightMat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
  });

  const nightDomeOut = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const sunUnit = normalize(uSunDir);
    const h = smoothstep(-0.08, 0.52, dir.y);
    const baseSky = mix(uNightHorizon, uNightTop, h);

    // Subtle residual twilight glow & warm golden-hour amber scatter on the solar horizon
    const cosTheta = dot(dir, sunUnit);
    const sunDot = max(cosTheta, 0.0);
    const antiSunDot = max(dot(dir, sunUnit.negate()), 0.0);
    const horizonBand = smoothstep(0.36, -0.05, dir.y);
    const horizonGlow = pow(sunDot, 5.0).mul(horizonBand).mul(0.45);
    const twilightTint = vec3(0.42, 0.25, 0.16).mul(horizonGlow);

    // Anti-solar Belt of Venus (rose-magenta arch ~6-20 deg above horizon) above Earth's indigo shadow wedge
    const antiAzimuth = pow(antiSunDot, 2.2);
    const venusBand = smoothstep(0.01, 0.12, dir.y).mul(smoothstep(0.36, 0.15, dir.y));
    const beltOfVenus = vec3(0.56, 0.28, 0.37)
      .mul(antiAzimuth)
      .mul(venusBand)
      .mul(uTwilight)
      .mul(float(0.46));

    const earthShadowBand = smoothstep(0.11, -0.02, dir.y);
    const earthShadowMask = antiAzimuth.mul(earthShadowBand).mul(uTwilight).mul(float(0.42));

    // Chappuis ozone zenith deepening during civil/nautical blue-hour twilight
    const chappuisZenith = vec3(0.05, 0.14, 0.30)
      .mul(smoothstep(0.16, 0.85, dir.y))
      .mul(uTwilight)
      .mul(float(0.28).add(uNightOpacity.mul(0.42)));

    const antiClearance = float(1.0).sub(antiAzimuth.mul(uTwilight).mul(0.78));
    const warmMix = max(uGoldenHour, uHazeWarmth.mul(0.65));
    const goldenScatter = vec3(0.95, 0.50, 0.18)
      .mul(float(0.24).mul(antiClearance).add(pow(sunDot, 3.0).mul(0.72)))
      .mul(horizonBand)
      .mul(warmMix);

    // Stratified North-Sea low/mid cloud deck projected onto a curved atmospheric shell
    const lowMidUv = shellUv(dir, float(2.45)).add(uWindOffset);
    const c1 = noise2(lowMidUv);
    const c2 = noise2(lowMidUv.mul(2.35).add(vec3(3.1, 1.7, 0.0).xy));
    const c3 = noise2(lowMidUv.mul(4.9).sub(uWindOffset.mul(0.55)));
    const cloudFbm = c1.mul(0.50).add(c2.mul(0.32)).add(c3.mul(0.18));

    const deckCover = max(uCloudLow, uCloudMid.mul(0.85));
    const cloudLo = float(0.46).sub(deckCover.mul(0.20));
    const cloudHi = float(0.82).sub(deckCover.mul(0.10));
    const cloudLayer = smoothstep(cloudLo, cloudHi, cloudFbm).mul(smoothstep(0.015, 0.22, dir.y));

    // Henyey-Greenstein forward-scatter silver lining + directional cloud-base self-shadowing
    const g = float(0.72);
    const hgDenom = max(float(1.0).add(g.mul(g)).sub(g.mul(2.0).mul(cosTheta)), 0.06);
    const silverLining = float(1.0).sub(g.mul(g)).div(pow(hgDenom, 1.5)).mul(0.18).min(1.4);

    const sunStepUv = lowMidUv.add(sunUnit.xz.mul(0.20));
    const densityTowardSun = noise2(sunStepUv);
    const rimLight = float(1.0).sub(smoothstep(0.34, 0.76, densityTowardSun)).mul(silverLining).mul(uDaylight);

    const undersideShade = mix(float(0.76), float(1.0), smoothstep(0.22, 0.78, cloudFbm).mul(0.55).add(0.45));
    const silverTint = mix(vec3(0.96, 0.94, 0.90), vec3(1.0, 0.76, 0.50), uGoldenHour);
    const cloudLitCol = mix(uOvercastColor.mul(undersideShade), silverTint, rimLight.mul(0.72).min(0.82));

    const twilightSky = mix(
      baseSky.add(twilightTint).add(chappuisZenith),
      vec3(0.08, 0.13, 0.24),
      earthShadowMask
    ).add(beltOfVenus);

    let skyWithClouds = mix(twilightSky, cloudLitCol, cloudLayer.mul(uOvercastMix));

    // Directional Weser squall-wall darkening & greenish-slate hail belly along incoming wind bearing
    const dirHoriz = dir.xz.div(max(dot(dir.xz, dir.xz).add(0.0001).sqrt(), 0.001));
    const squallAlign = smoothstep(-0.22, 0.85, dot(dirHoriz, uStormFrontDir));
    const bellyBand = float(1.0).sub(smoothstep(0.04, 0.48, dir.y));
    const hailSlate = vec3(0.085, 0.145, 0.165);
    const squallShelf = vec3(0.055, 0.082, 0.118);
    const stormBellyCol = mix(squallShelf, hailSlate, smoothstep(0.32, 0.78, cloudFbm));
    const stormMask = clamp(
      uStormStrength.mul(squallAlign).mul(bellyBand).mul(float(0.68).add(cloudFbm.mul(0.55))).mul(0.52),
      0.0,
      0.62
    );
    skyWithClouds = mix(skyWithClouds, stormBellyCol, stormMask);

    // Crisp winter silver-blue sky uplift during snowy overcast/blizzards
    const winterVeil = vec3(0.72, 0.78, 0.86);
    skyWithClouds = mix(skyWithClouds, winterVeil, uSnowSkyTint.mul(cloudLayer.mul(0.55).add(0.18)).mul(0.42));

    const goldenHorizonCol = vec3(0.96, 0.54, 0.22).mul(float(0.68).add(pow(sunDot, 3.5).mul(0.52)));
    const lowNightGolden = warmMix.mul(horizonBand).mul(float(1.0).sub(uNightOpacity)).mul(antiClearance).mul(0.72);
    let finalSky = mix(skyWithClouds.add(goldenScatter.mul(0.55)), goldenHorizonCol, lowNightGolden);

    // Thunderstorm internal cloud-sheet lightning illumination centered near strike azimuth (boosted for IC flashes)
    const boltAlign = pow(max(dot(dir, normalize(uLightningDir)), 0.0), 3.0);
    const overheadDeckGlow = smoothstep(0.06, 0.65, dir.y).mul(uLightningSheetBoost.sub(1.0)).mul(0.55);
    const sheetGlow = float(0.28)
      .add(boltAlign.mul(1.18))
      .add(overheadDeckGlow)
      .mul(float(0.45).add(cloudFbm.mul(0.75)))
      .mul(uLightningSheetBoost);
    const sheetCol = mix(vec3(0.62, 0.78, 1.0), vec3(0.84, 0.91, 1.0), boltAlign);
    finalSky = finalSky.add(sheetCol.mul(uLightningFlash).mul(sheetGlow).min(vec3(1.45, 1.55, 1.75)));

    const goldenHorizonAlpha = smoothstep(0.34, -0.04, dir.y)
      .mul(float(0.14).add(pow(sunDot, 3.2).mul(0.26)))
      .mul(max(uGoldenHour, uHazeWarmth.mul(0.55)));
    const twilightArchAlpha = smoothstep(0.42, -0.02, dir.y)
      .mul(pow(antiSunDot, 2.0))
      .mul(uTwilight)
      .mul(float(0.34));
    const flashAlpha = clamp(
      uLightningFlash.mul(float(0.42).add(uLightningSheetBoost.sub(1.0).mul(0.22))),
      0.0,
      0.72
    );
    const baseAlpha = max(max(uNightOpacity, max(goldenHorizonAlpha, twilightArchAlpha)), flashAlpha);

    // High-altitude wind-sheared cirrus filaments (advected 1.9x faster along windVector, 2 noise taps)
    const cirrusShell = shellUv(dir, float(1.15)).add(uWindOffset.mul(1.9));
    const cirrusAlong = dot(cirrusShell, uWindDir);
    const cirrusAcross = cirrusShell.y.mul(uWindDir.x).sub(cirrusShell.x.mul(uWindDir.y));
    const cirrusUv = vec3(cirrusAlong, cirrusAcross.mul(2.5), 0.0).xy;
    const cirrusWarp = noise2(cirrusUv.mul(1.7));
    const cirrusField = noise2(
      cirrusUv.add(vec3(cirrusWarp.mul(0.55), cirrusWarp.mul(0.25), 0.0).xy)
    );
    const cirrusMask = smoothstep(float(0.68).sub(uCloudHigh.mul(0.26)), float(0.88), cirrusField)
      .mul(uCloudHigh)
      .mul(smoothstep(0.03, 0.20, dir.y));

    const cirrusBaseCol = mix(
      vec3(0.86, 0.90, 0.95),
      vec3(1.0, 0.78, 0.54),
      max(uGoldenHour, uTwilight.mul(0.7))
    );
    const cirrusCol = cirrusBaseCol
      .mul(uDaylight.mul(0.76).add(0.10))
      .add(silverTint.mul(silverLining.mul(0.18).mul(uDaylight)))
      .min(vec3(1.15, 1.15, 1.15));

    const cirrusAlpha = cirrusMask
      .mul(0.42)
      .mul(float(1.0).sub(uNightOpacity.mul(0.72)))
      .mul(uDaylight.mul(0.78).add(0.22));

    // Porter-Duff composite cirrus over dome so daytime cirrus stays luminous over crisp Preetham cumulus
    const outAlpha = baseAlpha.add(cirrusAlpha.mul(float(1.0).sub(baseAlpha)));
    const premulCol = finalSky
      .mul(baseAlpha)
      .mul(float(1.0).sub(cirrusAlpha))
      .add(cirrusCol.mul(cirrusAlpha));
    const outCol = premulCol.div(max(outAlpha, 0.0001));

    return vec4(outCol, outAlpha);
  })();

  nightMat.colorNode = nightDomeOut.xyz;
  nightMat.opacityNode = nightDomeOut.w;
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

  // 3b. Procedural 3D Thunderstorm Lightning Flash Light & Hierarchical Forked Bolt (1 draw call, 0 shadows)
  const lightningLight = new THREE.DirectionalLight(0xd9ecff, 0);
  lightningLight.castShadow = false;
  lightningLight.position.set(TOWER_POSITION.x + 140, 260, TOWER_POSITION.z - 280);
  lightningLight.target.position.copy(TOWER_POSITION);
  scene.add(lightningLight);
  scene.add(lightningLight.target);

  const BOLT_MAX_SEGS = 64;
  const boltPos = new Float32Array(BOLT_MAX_SEGS * 6);
  const boltInt = new Float32Array(BOLT_MAX_SEGS * 2);
  const boltGeo = new THREE.BufferGeometry();
  boltGeo.setAttribute('position', new THREE.BufferAttribute(boltPos, 3));
  boltGeo.setAttribute('aIntensity', new THREE.BufferAttribute(boltInt, 1));
  const uBoltAlpha = uniform(0.0);
  const boltMat = new THREE.LineBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
  });
  boltMat.colorNode = Fn(() => {
    const w = attribute('aIntensity', 'float');
    // Hot white plasma main trunk -> dimmer electric blue-violet leader forks & twigs (HDR <= 2.2)
    const coreCol = mix(vec3(0.54, 0.70, 1.0), vec3(0.95, 0.98, 1.0), w);
    return coreCol.mul(w.mul(1.35).add(0.35)).min(vec3(1.95, 2.05, 2.20));
  })();
  boltMat.opacityNode = Fn(() =>
    clamp(attribute('aIntensity', 'float').mul(uBoltAlpha), 0.0, 1.0)
  )();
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
  let flashDuration = 0.44;
  let flashPeak = 0;
  let flashDistM = 650;
  let flashIsCloudToGround = true;
  let prevStormStrength = 0;
  let baseExposure = 0.56;

  function rebuildLightningBolt(azimuthRad, distM) {
    const baseX = TOWER_POSITION.x + Math.sin(azimuthRad) * distM;
    const baseZ = TOWER_POSITION.z - Math.cos(azimuthRad) * distM;
    const perpX = Math.cos(azimuthRad);
    const perpZ = Math.sin(azimuthRad);
    const topY = 340 + Math.random() * 115;
    const botY = 6 + Math.random() * 16;
    const mainSteps = 18;
    let segIdx = 0;

    let px = baseX;
    let py = topY;
    let pz = baseZ;

    const pushSeg = (x0, y0, z0, x1, y1, z1, int0, int1 = int0) => {
      if (segIdx >= BOLT_MAX_SEGS) return;
      const o = segIdx * 6;
      boltPos[o] = x0;
      boltPos[o + 1] = y0;
      boltPos[o + 2] = z0;
      boltPos[o + 3] = x1;
      boltPos[o + 4] = y1;
      boltPos[o + 5] = z1;
      const io = segIdx * 2;
      boltInt[io] = int0;
      boltInt[io + 1] = int1;
      segIdx++;
    };

    for (let i = 1; i <= mainSteps; i++) {
      const t0 = (i - 1) / mainSteps;
      const t = i / mainSteps;
      const jitter = (Math.random() - 0.5) * 46 * (1 - t * 0.45);
      const nx = px + perpX * jitter + (Math.random() - 0.5) * 14;
      const ny = THREE.MathUtils.lerp(topY, botY, t);
      const nz = pz + perpZ * jitter + (Math.random() - 0.5) * 14;
      pushSeg(px, py, pz, nx, ny, nz, 1.0 - t0 * 0.08, 1.0 - t * 0.08);

      // Primary fractal forks on upper-mid trunk (35-58% brightness) + secondary twigs (20-35%)
      if (i >= 2 && i <= 13 && Math.random() < 0.52 && segIdx < BOLT_MAX_SEGS - 7) {
        let bx = nx;
        let by = ny;
        let bz = nz;
        const side = Math.random() < 0.5 ? -1 : 1;
        const bSteps = 3 + Math.floor(Math.random() * 3);
        for (let b = 0; b < bSteps; b++) {
          const bt0 = b / bSteps;
          const bt1 = (b + 1) / bSteps;
          const nbx = bx + perpX * side * (15 + Math.random() * 21) + (Math.random() - 0.5) * 8;
          const nby = by - (17 + Math.random() * 19);
          const nbz = bz + perpZ * side * (15 + Math.random() * 21) + (Math.random() - 0.5) * 8;
          pushSeg(
            bx,
            by,
            bz,
            nbx,
            nby,
            nbz,
            THREE.MathUtils.lerp(0.58, 0.36, bt0),
            THREE.MathUtils.lerp(0.58, 0.36, bt1)
          );

          if (b >= 1 && b < bSteps - 1 && Math.random() < 0.46 && segIdx < BOLT_MAX_SEGS - 3) {
            let tx = nbx;
            let ty = nby;
            let tz = nbz;
            const twigSide = Math.random() < 0.65 ? side : -side;
            const tSteps = 2;
            for (let ts = 0; ts < tSteps; ts++) {
              const ntx = tx + perpX * twigSide * (10 + Math.random() * 14);
              const nty = ty - (12 + Math.random() * 13);
              const ntz = tz + perpZ * twigSide * (10 + Math.random() * 14);
              pushSeg(
                tx,
                ty,
                tz,
                ntx,
                nty,
                ntz,
                THREE.MathUtils.lerp(0.35, 0.20, ts / tSteps),
                THREE.MathUtils.lerp(0.35, 0.20, (ts + 1) / tSteps)
              );
              tx = ntx;
              ty = nty;
              tz = ntz;
            }
          }

          bx = nbx;
          by = nby;
          bz = nbz;
        }
      }
      px = nx;
      py = ny;
      pz = nz;
    }

    // Zero unused segment vertices & intensity attributes
    for (let i = segIdx; i < BOLT_MAX_SEGS; i++) {
      const o = i * 6;
      boltPos[o] = boltPos[o + 1] = boltPos[o + 2] = 0;
      boltPos[o + 3] = boltPos[o + 4] = boltPos[o + 5] = 0;
      const io = i * 2;
      boltInt[io] = 0;
      boltInt[io + 1] = 0;
    }
    boltGeo.attributes.position.needsUpdate = true;
    boltGeo.attributes.aIntensity.needsUpdate = true;
    boltGeo.setDrawRange(0, segIdx * 2);
  }

  function triggerLightning(options = {}) {
    const az =
      typeof options.azimuthRad === 'number'
        ? options.azimuthRad
        : -0.9 + Math.random() * 2.2; // favors North/West/East horizons visible over the track
    const distM = typeof options.distM === 'number' ? options.distM : 520 + Math.random() * 640;
    const intensity = typeof options.intensity === 'number' ? options.intensity : 0.72 + Math.random() * 0.28;
    const hasExplicitTarget = typeof options.azimuthRad === 'number' || typeof options.distM === 'number';
    const strikeType =
      options.type === 'ic' || options.type === 'cg'
        ? options.type
        : hasExplicitTarget
          ? 'cg'
          : Math.random() < 0.62
            ? 'cg'
            : 'ic';
    const isCG = strikeType === 'cg';

    flashIsCloudToGround = isCG;
    flashDistM = distM;
    uLightningSheetBoost.value = isCG ? 1.0 : 1.48;

    if (isCG) {
      rebuildLightningBolt(az, distM);
      uLightningDir.value.set(Math.sin(az) * 0.86, 0.34, -Math.cos(az) * 0.86).normalize();
    } else {
      uBoltAlpha.value = 0;
      lightningBolt.visible = false;
      uLightningDir.value.set(Math.sin(az) * 0.72, 0.56, -Math.cos(az) * 0.72).normalize();
    }

    lightningLight.position.set(
      TOWER_POSITION.x + Math.sin(az) * (isCG ? 260 : 210),
      isCG ? 240 : 290,
      TOWER_POSITION.z - Math.cos(az) * (isCG ? 260 : 210)
    );
    lightningLight.target.position.copy(TOWER_POSITION);
    lightningLight.target.updateMatrixWorld();

    flashElapsed = 0;
    flashDuration = isCG ? 0.40 + Math.random() * 0.16 : 0.44 + Math.random() * 0.18;
    flashPeak = intensity;

    // Realistic sound travel delay (clamped slightly so thunder always connects perceptually)
    const delaySec = THREE.MathUtils.clamp(distM / 343, 0.45, 3.6);
    const evt = { intensity, distM, delaySec, azimuthRad: az, type: strikeType };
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

  // Pre-allocated scratch vectors & palette colors (zero per-update / per-frame GC allocations)
  const _tmpEnvSun = new THREE.Vector3();
  const _tmpColorA = new THREE.Color();
  const _tmpColorB = new THREE.Color();
  const _colEnvDayGrass = new THREE.Color(0x4d5e45);
  const _colEnvDayAut = new THREE.Color(0x6b5638);
  const _colEnvDaySnow = new THREE.Color(0xc8d6e2);
  const _colEnvNightGrass = new THREE.Color(0x161f16);
  const _colEnvNightSnow = new THREE.Color(0x324252);
  const _colNightTopTwilight = new THREE.Color(0x1b2d42);
  const _colNightTopChappuis = new THREE.Color(0x152b4f);
  const _colNightTopOvercast = new THREE.Color(0x9ea8af);
  const _colNightTopStorm = new THREE.Color(0x212936);
  const _colNightTopSnow = new THREE.Color(0x9aa8b8);
  const _colNightHorTwilight = new THREE.Color(0x3a4d60);
  const _colNightHorGolden = new THREE.Color(0xb67754);
  const _colNightHorOvercast = new THREE.Color(0xd2d8dc);
  const _colNightHorStorm = new THREE.Color(0x35404d);
  const _colNightHorSnow = new THREE.Color(0xc5d1de);
  const _colOvercastDay = new THREE.Color(0xc2c8cc);
  const _colOvercastStorm = new THREE.Color(0x2a3340);
  const _colOvercastSnow = new THREE.Color(0xb8c5d3);
  const _colSunAutumnWarm = new THREE.Color(0xff984f);
  const _colSunSnow = new THREE.Color(0xeaf2fc);
  const _colSunOvercast = new THREE.Color(0xcbd5db);
  const _colMoonNew = new THREE.Color(0x6e8cb4);
  const _colMoonFull = new THREE.Color(0xa6bdd8);
  const _colMoonDayFill = new THREE.Color(0xb4c8d4);
  const _colMoonSnow = new THREE.Color(0xaec6e2);
  const _colHemiDay = new THREE.Color(0x9bc0de);
  const _colHemiSpring = new THREE.Color(0xd2e0f0);
  const _colHemiChappuis = new THREE.Color(0x5274a8);
  const _colHemiOvercast = new THREE.Color(0x949c9e);
  const _colHemiStorm = new THREE.Color(0x4b5868);
  const _colHemiSnow = new THREE.Color(0xd8e4f0);
  const _colHemiGroundDay = new THREE.Color(0x4d5c36);
  const _colHemiGroundSpring = new THREE.Color(0x586b40);
  const _colHemiGroundAut = new THREE.Color(0x635032);
  const _colHemiGroundSnow = new THREE.Color(0x9cb2c8);
  const _colHemiGroundNight = new THREE.Color(0x233126);
  const _colHemiGroundNightSnow = new THREE.Color(0x36485c);
  const _colHemiGroundWet = new THREE.Color(0x2c3829);
  const _colFogDay = new THREE.Color(0xa8becf);
  const _colFogGolden = new THREE.Color(0xdcc09b);
  const _colFogTwilightBlue = new THREE.Color(0x2c4268);
  const _colFogOvercast = new THREE.Color(0xb8c0c4);
  const _colFogStorm = new THREE.Color(0x343e4c);
  const _colFogSnowNight = new THREE.Color(0x223042);
  const _colFogSnowDay = new THREE.Color(0xd2dde8);
  const _rtLightDir = new THREE.Vector3(0.45, 0.55, -0.70);
  const _rtSunColor = new THREE.Color(0xfff1d6);
  const _rtSkyZenith = new THREE.Color(0x3a6494);
  const _rtSkyHorizon = new THREE.Color(0xa6bec9);
  const _rtGroundBounce = new THREE.Color(0x3c4a35);
  const _colRtZenithDay = new THREE.Color(0x3c6da1);
  const _colRtZenithNight = new THREE.Color(0x0b1524);
  const _colRtZenithOvercast = new THREE.Color(0xa2abb0);

  let envRT = null;
  let hasEnv = false;
  let lastEnvAlt = -999;
  let lastEnvCloud = -1;
  let lastEnvSnow = -1;
  let lastEnvAut = -1;
  let lastEnvStorm = -1;
  let envUpdating = false;
  let windAccumX = 0;
  let windAccumZ = 0;

  async function refreshEnvironment(weatherState) {
    const solarAlt = weatherState.solar.altitude;
    const cloudVal = weatherState.cloud;
    const snowCov = weatherState.snowCover ?? 0;
    const autMix = weatherState.foliageAutumn ?? 0;
    const stormVal = weatherState.stormStrength ?? 0;

    // Continuous hysteresis guards prevent PMREM stall/popping across bucket edges during time scrubbing
    const needsRebuild =
      !hasEnv ||
      Math.abs(solarAlt - lastEnvAlt) >= 2.5 ||
      Math.abs(cloudVal - lastEnvCloud) >= 0.18 ||
      Math.abs(snowCov - lastEnvSnow) >= 0.22 ||
      Math.abs(autMix - lastEnvAut) >= 0.28 ||
      Math.abs(stormVal - lastEnvStorm) >= 0.35;

    // Physical PMREM sky IBL tuned for Preetham HDR sky radiance: crisp grazing sheen on
    // glass, metal, PVC & wet puddles without blue-washing dry horizontal asphalt or turf
    const stormDim = 1 - stormVal * 0.34;
    const snowLift = 1 + snowCov * 0.14 * weatherState.daylight;
    const rtActiveScale = lights?.isRayTracingActive?.() ? 0.90 : 1.0;
    const targetEnvIntensity = Math.min(
      0.48,
      THREE.MathUtils.lerp(0.22, 0.44, weatherState.daylight) *
        (1 - cloudVal * 0.14) *
        stormDim *
        snowLift *
        rtActiveScale
    );

    if (!needsRebuild || envUpdating) {
      if (hasEnv) scene.environmentIntensity = targetEnvIntensity;
      return;
    }

    hasEnv = true;
    lastEnvAlt = solarAlt;
    lastEnvCloud = cloudVal;
    lastEnvSnow = snowCov;
    lastEnvAut = autMix;
    lastEnvStorm = stormVal;
    envUpdating = true;
    try {
      _tmpEnvSun.copy(weatherState.sunDirection);
      _tmpEnvSun.y = Math.max(_tmpEnvSun.y, -0.025);
      envSky.sunPosition.value.copy(_tmpEnvSun).multiplyScalar(450000);
      envSky.turbidity.value = sky.turbidity.value;
      envSky.rayleigh.value = sky.rayleigh.value;
      envSky.mieCoefficient.value = sky.mieCoefficient.value;
      envSky.mieDirectionalG.value = sky.mieDirectionalG.value;
      envSky.cloudScale.value = sky.cloudScale.value;
      envSky.cloudCoverage.value = sky.cloudCoverage.value;
      envSky.cloudDensity.value = sky.cloudDensity.value;
      envSky.cloudElevation.value = sky.cloudElevation.value;

      _tmpColorA
        .copy(_colEnvDayGrass)
        .lerp(_colEnvDayAut, autMix * 0.72)
        .lerp(_colEnvDaySnow, snowCov * 0.88);
      _tmpColorB.copy(_colEnvNightGrass).lerp(_colEnvNightSnow, snowCov * 0.72);
      envGroundMat.color.copy(_tmpColorB).lerp(_tmpColorA, weatherState.daylight);

      const nextRT = pmrem.fromScene(envScene, 0.04);
      if (envRT) envRT.dispose();
      envRT = nextRT;
      scene.environment = envRT.texture;
      scene.environmentIntensity = targetEnvIntensity;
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
      lunar,
      daylight,
      directSun,
      goldenHour,
      twilight = 0,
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

    const geomAlt = solar.geomAltitude ?? solar.altitude;
    const airMass = solar.airMass ?? 1.6;

    // Physical Preetham sky + sculpted North-German coastal cumulus clouds (Caspar David Friedrich lowland sky!)
    sky.sunPosition.value.copy(sunDirection).multiplyScalar(450000);
    sky.turbidity.value = THREE.MathUtils.lerp(
      2.2,
      8.2,
      THREE.MathUtils.clamp(cloud * 0.58 + humidity * 0.28 + hazeStrength * 0.45 + snowStrength * 0.28, 0, 1)
    );
    const springSkyBoost = 1 + foliageSpring * 0.08;
    // Attenuate Preetham Rayleigh radiance smoothly at high Spring/Summer solar elevations (>10 deg)
    // so mid-afternoon North-Sea skies stay rich cerulean blue with crisp cumulus instead of clipping pure white
    const highSunRayleighAtten = THREE.MathUtils.lerp(
      1.0,
      0.26,
      THREE.MathUtils.smoothstep(solar.altitude, 10, 44)
    );
    sky.rayleigh.value =
      THREE.MathUtils.lerp(1.55 * springSkyBoost, 0.62, cloud * 0.62) *
      highSunRayleighAtten *
      THREE.MathUtils.lerp(0.38, 1.0, daylight) *
      (1 - snowCover * 0.14);
    const lowSunAirMassFactor = THREE.MathUtils.smoothstep(airMass, 2.5, 16.0);
    sky.mieCoefficient.value = THREE.MathUtils.lerp(
      0.0022,
      0.0046,
      THREE.MathUtils.clamp(
        humidity * 0.36 + goldenHour * 0.36 + lowSunAirMassFactor * 0.18 + hazeStrength * 0.55,
        0,
        1
      )
    );
    sky.mieDirectionalG.value = THREE.MathUtils.lerp(0.80, 0.68, Math.max(cloud, hazeStrength * 0.6));

    const lowCloud = THREE.MathUtils.clamp((weather.cloud_cover_low ?? weather.cloud_cover) / 100, 0, 1);
    const midCloud = THREE.MathUtils.clamp((weather.cloud_cover_mid ?? weather.cloud_cover * 0.65) / 100, 0, 1);
    const highCloud = THREE.MathUtils.clamp((weather.cloud_cover_high ?? weather.cloud_cover * 0.45) / 100, 0, 1);
    uCloudLow.value = lowCloud;
    uCloudMid.value = midCloud;
    uCloudHigh.value = highCloud;
    uDaylight.value = daylight;
    if (state.windVector) {
      const wLen = Math.hypot(state.windVector.x, state.windVector.y);
      if (wLen > 1e-4) {
        const invW = 1 / wLen;
        uWindDir.value.set(state.windVector.x * invW, state.windVector.y * invW);
        uStormFrontDir.value.set(-uWindDir.value.x, -uWindDir.value.y);
      }
    }
    uStormStrength.value = stormStrength;

    // Keep crisp cerulean sky breathing between fluffy coastal cumulus on clear afternoons
    sky.cloudScale.value = THREE.MathUtils.lerp(0.00032, 0.00022, lowCloud * 0.7 + stormStrength * 0.3);
    sky.cloudCoverage.value = THREE.MathUtils.clamp(
      0.14 + lowCloud * 0.54 + midCloud * 0.22 + stormStrength * 0.12,
      0.14,
      0.98
    );
    sky.cloudDensity.value = THREE.MathUtils.clamp(
      0.30 + lowCloud * 0.48 + rainStrength * 0.16 + stormStrength * 0.22 + snowStrength * 0.14,
      0.28,
      0.98
    );
    sky.cloudElevation.value = THREE.MathUtils.lerp(
      0.58,
      0.24,
      Math.min(1, lowCloud * 0.85 + stormStrength * 0.25)
    );
    const gustSpeed = weather.wind_gusts_10m ?? weather.wind_speed_10m;
    sky.cloudSpeed.value = 0.000014 + ((weather.wind_speed_10m + gustSpeed * 0.25) / 36) * 0.00006;
    // Keep showSunDisc off so Preetham HDR sun radiance spikes never bleach the camera when facing south
    sky.showSunDisc.value = 0;

    // Night, twilight (Belt of Venus / Chappuis ozone), overcast, thunderstorm & winter snow veil
    uSunDir.value.copy(sunDirection);
    uGoldenHour.value = goldenHour * (1 - cloud * 0.65) * (1 - stormStrength * 0.85);
    uTwilight.value = twilight * (1 - cloud * 0.78) * (1 - stormStrength * 0.90);
    uHazeWarmth.value = hazeStrength * daylight * (1 - cloud * 0.5);
    uSnowSkyTint.value = THREE.MathUtils.clamp((snowStrength * 0.85 + snowCover * 0.35) * daylight, 0, 1);

    const nightFade = 1 - THREE.MathUtils.smoothstep(geomAlt, -5.5, 4.5);
    const heavyOvercastDay =
      THREE.MathUtils.smoothstep(cloud, 0.62, 0.94) *
      daylight *
      (0.92 + stormStrength * 0.08);
    uNightOpacity.value = THREE.MathUtils.clamp(Math.max(nightFade * 0.96, heavyOvercastDay), 0, 0.97);
    uOvercastMix.value = THREE.MathUtils.clamp(cloud * 0.88 + stormStrength * 0.12, 0, 0.96);

    uNightTop.value
      .setHex(0x07101c)
      .lerp(_colNightTopTwilight, THREE.MathUtils.smoothstep(geomAlt, -14, 0))
      .lerp(_colNightTopChappuis, uTwilight.value * 0.55)
      .lerp(_colNightTopOvercast, heavyOvercastDay * (1 - stormStrength * 0.7))
      .lerp(_colNightTopStorm, stormStrength * 0.82)
      .lerp(_colNightTopSnow, snowStrength * daylight * 0.68);

    uNightHorizon.value
      .setHex(0x111d2a)
      .lerp(_colNightHorTwilight, THREE.MathUtils.smoothstep(geomAlt, -10, 0))
      .lerp(_colNightHorGolden, goldenHour * (1 - stormStrength) * 0.72)
      .lerp(_colNightHorOvercast, heavyOvercastDay * (1 - stormStrength * 0.65))
      .lerp(_colNightHorStorm, stormStrength * 0.78)
      .lerp(_colNightHorSnow, snowStrength * daylight * 0.74);

    uOvercastColor.value
      .setHex(0x212b32)
      .lerp(_colOvercastDay, daylight * (1 - rainStrength * 0.32))
      .lerp(_colOvercastStorm, stormStrength * 0.76)
      .lerp(_colOvercastSnow, snowStrength * daylight * 0.72);

    // Date-coupled lunar ephemeris & starfield astronomical washout
    const lunarAlt = lunar?.altitude ?? 24;
    const lunarAz = lunar?.azimuth ?? 140;
    const lunarIllum = lunar?.illumination ?? 0.55;
    const lunarAboveHorizon = THREE.MathUtils.smoothstep(lunarAlt, -6, 14);

    // Stars visible only on clear dark skies (modulated gently by full-moon sky washout)
    const moonStarAtten = 1 - lunarIllum * lunarAboveHorizon * 0.24;
    starMat.opacity =
      THREE.MathUtils.smoothstep(-geomAlt, 2.5, 10.5) * (1 - cloud * 0.92) * moonStarAtten * 0.85;
    stars.visible = starMat.opacity > 0.01;

    // Sun directional light & CSM alignment
    lights.sunLight.position.copy(TOWER_POSITION).addScaledVector(sunDirection, 220);
    lights.sunLight.target.position.copy(TOWER_POSITION).setY(4);
    lights.sunLight.target.updateMatrixWorld();

    // Physical Kasten-Young optical air-mass transmittance & continuous Planckian Kelvin color curve
    const airMassTransmittance = THREE.MathUtils.lerp(
      0.48,
      1.0,
      Math.exp(-0.055 * Math.max(0, airMass - 1))
    );
    const sunDirectIntensity =
      directSun *
      airMassTransmittance *
      3.15 *
      (1 - cloud * 0.68) *
      (1 - stormStrength * 0.78) *
      (1 - snowStrength * 0.55);
    lights.sunLight.intensity = sunDirectIntensity;

    const effectiveAirMass = airMass * (1 + hazeStrength * 0.65);
    const solarKelvin = 1980 + 3550 * Math.exp(-0.155 * Math.max(0, effectiveAirMass - 1));
    kelvinToLinearColor(solarKelvin, lights.sunLight.color);
    const lowSunWarm = (1 - THREE.MathUtils.smoothstep(solar.altitude, -0.5, 11)) * (1 - cloud * 0.55);
    lights.sunLight.color
      .lerp(_colSunAutumnWarm, Math.min(0.45, foliageAutumn * 0.14 + hazeStrength * 0.22))
      .lerp(_colSunSnow, snowCover * 0.24 * (1 - lowSunWarm * 0.65))
      .lerp(_colSunOvercast, cloud * 0.42);

    // Date-coupled cool blue-hour / lunar fill (elevation smoothly bounded above horizon so fill never inverts)
    const lunarAltEff = THREE.MathUtils.lerp(
      28,
      Math.max(18, lunarAlt),
      THREE.MathUtils.smoothstep(lunarAlt, -8, 22)
    );
    const lunarAltRad = THREE.MathUtils.degToRad(lunarAltEff);
    const lunarAzRad = THREE.MathUtils.degToRad(lunarAz);
    const lunarDist = 185;
    lights.moonFill.position.set(
      TOWER_POSITION.x + Math.sin(lunarAzRad) * Math.cos(lunarAltRad) * lunarDist,
      Math.sin(lunarAltRad) * lunarDist,
      TOWER_POSITION.z - Math.cos(lunarAzRad) * Math.cos(lunarAltRad) * lunarDist
    );
    const lunarFlux = 0.38 + 0.62 * lunarIllum * (0.35 + 0.65 * lunarAboveHorizon);
    lights.moonFill.intensity =
      THREE.MathUtils.lerp(0.86 * lunarFlux, 0.18, daylight) *
      (1 + snowCover * 0.32 * (1 - daylight)) *
      (1 - cloud * 0.30 * (1 - daylight)) *
      (1 - stormStrength * 0.35);
    lights.moonFill.color
      .copy(_colMoonNew)
      .lerp(_colMoonFull, lunarIllum * lunarAboveHorizon)
      .lerp(_colMoonDayFill, daylight)
      .lerp(_colMoonSnow, snowCover * 0.45);

    // Balanced diffuse hemisphere fill paired with PMREM IBL for airy architectural shadows & natural skies
    lights.hemiLight.intensity =
      THREE.MathUtils.lerp(0.56, 0.96, daylight) *
      (1 + THREE.MathUtils.smoothstep(cloud, 0.65, 0.95) * 0.24 * daylight) *
      (1 - rainStrength * 0.10) *
      (1 - stormStrength * 0.26) *
      (1 + snowCover * 0.20 * daylight);
    lights.hemiLight.color
      .setHex(0x617a9c)
      .lerp(_colHemiDay, daylight)
      .lerp(_colHemiSpring, foliageSpring * 0.24 * daylight)
      .lerp(_colHemiChappuis, twilight * (1 - daylight * 0.65) * (1 - cloud * 0.6) * (1 - stormStrength) * 0.32)
      .lerp(_colHemiOvercast, cloud * 0.52)
      .lerp(_colHemiStorm, stormStrength * 0.62)
      .lerp(_colHemiSnow, snowCover * 0.36 * daylight);

    _tmpColorA
      .copy(_colHemiGroundDay)
      .lerp(_colHemiGroundSpring, foliageSpring * 0.55)
      .lerp(_colHemiGroundAut, foliageAutumn * 0.72)
      .lerp(_colHemiGroundSnow, snowCover * 0.85);
    _tmpColorB.copy(_colHemiGroundNight).lerp(_colHemiGroundNightSnow, snowCover * 0.65);
    lights.hemiLight.groundColor
      .copy(_tmpColorB)
      .lerp(_tmpColorA, daylight)
      .lerp(_colHemiGroundWet, state.wetness * 0.35 * (1 - snowCover * 0.85));

    // Painterly North-German atmospheric aerial perspective (softens distant Vahr blocks into misty depth!)
    const visFactor = 1 - THREE.MathUtils.smoothstep(weather.visibility_m ?? 18000, 1400, 26000);
    scene.fog.density =
      0.00068 +
      humidity * 0.00018 +
      rainStrength * 0.00062 +
      stormStrength * 0.00072 +
      snowStrength * 0.00145 +
      mistStrength * 0.00145 +
      hazeStrength * 0.00058 +
      visFactor * 0.00072;

    scene.fog.color
      .setHex(0x162230)
      .lerp(_colFogDay, daylight * 0.88)
      .lerp(
        _colFogGolden,
        Math.min(1, daylight * 0.26 + goldenHour * (1 - cloud * 0.45) * 0.56 + hazeStrength * daylight * 0.46)
      )
      .lerp(_colFogTwilightBlue, twilight * (1 - daylight) * (1 - cloud * 0.65) * (1 - stormStrength) * 0.36)
      .lerp(_colFogOvercast, THREE.MathUtils.smoothstep(cloud, 0.55, 0.96) * 0.78 + rainStrength * 0.16)
      .lerp(_colFogStorm, stormStrength * 0.65)
      .lerp(
        _tmpColorA.copy(_colFogSnowNight).lerp(_colFogSnowDay, daylight),
        THREE.MathUtils.clamp(snowStrength * 0.78 + snowCover * 0.36, 0, 0.92)
      );

    // Natural bright-yet-matte documentary ACES exposure (textures pop cleanly; bloom & sun glare stay OFF in daylight)
    const highSun = THREE.MathUtils.smoothstep(solar.altitude, 6, 26);
    baseExposure =
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(1.02, 0.68, daylight), 0.59, highSun) *
      (1 + cloud * 0.12 * daylight) *
      (1 - snowCover * 0.16 * daylight) *
      (1 - stormStrength * 0.12 * daylight);
    if (prevStormStrength >= 0.1 && stormStrength < 0.1) {
      // Switching out of thunderstorm mid-flash must cleanly extinguish bolt & restore baseExposure
      flashElapsed = flashDuration;
      uLightningFlash.value = 0;
      uBoltAlpha.value = 0;
      lightningLight.intensity = 0;
      lightningBolt.visible = false;
    }
    prevStormStrength = stormStrength;
    renderer.toneMappingExposure = baseExposure;

    if (lights?.bloomNode?.strength) {
      // Strictly dusk/night bloom only (0.0 throughout daylight so sky & bright facades never glare)
      const duskBloom = (1 - THREE.MathUtils.smoothstep(daylight, 0.10, 0.40)) * 0.14;
      lights.bloomNode.strength.value = duskBloom;
    }

    // Sync live solar/lunar vector & Bremen sky radiance into the WebGPU TSL ray-tracing pass
    if (lights?.updateRayTracingContext) {
      const useSunRay = sunDirectIntensity > 0.14 && sunDirection.y > 0.025;
      if (useSunRay) {
        _rtLightDir.copy(sunDirection).normalize();
        _rtSunColor.copy(lights.sunLight.color);
      } else {
        _rtLightDir.copy(lights.moonFill.position).sub(TOWER_POSITION).normalize();
        _rtSunColor.copy(lights.moonFill.color).multiplyScalar(0.55);
      }
      const directRayFactor = useSunRay
        ? THREE.MathUtils.clamp((sunDirectIntensity / 2.6) * (1 - cloud * 0.55) * (1 - mistStrength * 0.65), 0, 1)
        : THREE.MathUtils.clamp(lights.moonFill.intensity * 0.42 * (1 - cloud * 0.72), 0, 0.42);
      _rtSkyZenith
        .copy(_colRtZenithNight)
        .lerp(_colRtZenithDay, daylight)
        .lerp(_colRtZenithOvercast, Math.min(1, cloud * 0.72 + stormStrength * 0.45))
        .lerp(_colHemiSnow, snowCover * 0.25 * daylight);
      _rtSkyHorizon.copy(scene.fog.color);
      _rtGroundBounce.copy(lights.hemiLight.groundColor).multiplyScalar(0.58 + daylight * 0.42);
      lights.updateRayTracingContext({
        sunDirWorld: _rtLightDir,
        sunColor: _rtSunColor,
        skyZenith: _rtSkyZenith,
        skyHorizon: _rtSkyHorizon,
        groundBounce: _rtGroundBounce,
        directLightFactor: directRayFactor,
        daylight,
        overcast: Math.min(1, cloud * 0.85 + stormStrength * 0.35),
        wetness: state.wetness ?? 0,
      });
    }

    refreshEnvironment(state);
  }

  function update(delta, state) {
    const speed = 0.006 + state.windStrength * 0.012;
    const wx = state.windVector.x;
    const wz = state.windVector.y;
    windAccumX += wx * speed * delta;
    windAccumZ += wz * speed * delta;
    uWindOffset.value.set(windAccumX, windAccumZ);
    const wLen = Math.hypot(wx, wz);
    if (wLen > 1e-4) {
      const invW = 1 / wLen;
      uWindDir.value.set(wx * invW, wz * invW);
      uStormFrontDir.value.set(-uWindDir.value.x, -uWindDir.value.y);
    }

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
      // Physically-staged 5-phase return-stroke envelope: leader pre-glow -> primary peak -> dip -> dart return -> tail
      let pulse = 0;
      if (u < 0.08) {
        pulse = (u / 0.08) * 0.24;
      } else if (u < 0.22) {
        pulse = 0.24 + 0.76 * Math.sin(((u - 0.08) / 0.14) * Math.PI);
      } else if (u < 0.34) {
        pulse = 0.14;
      } else if (u < 0.56) {
        pulse = 0.16 + 0.70 * Math.sin(((u - 0.34) / 0.22) * Math.PI);
      } else {
        pulse = Math.max(0, 1 - (u - 0.56) / 0.44) ** 2.4 * 0.40;
      }
      const distAtten = THREE.MathUtils.clamp(1.25 - flashDistM / 1500, 0.38, 1.0);
      const val = pulse * flashPeak * distAtten;
      uLightningFlash.value = val;
      uBoltAlpha.value = flashIsCloudToGround
        ? THREE.MathUtils.clamp(pulse * flashPeak * 1.48, 0, 1)
        : 0;
      lightningLight.intensity = val * (flashIsCloudToGround ? 4.6 : 3.2);
      lightningBolt.visible = flashIsCloudToGround && uBoltAlpha.value > 0.04;
      // Strictly clamp exposure bump to +0.16 so sky/buildings never clip to whiteout
      renderer.toneMappingExposure = baseExposure + Math.min(0.16, val * 0.15);
    } else if (uLightningFlash.value > 0.001 || uBoltAlpha.value > 0.001 || lightningBolt.visible) {
      uLightningFlash.value = 0;
      uBoltAlpha.value = 0;
      lightningLight.intensity = 0;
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
