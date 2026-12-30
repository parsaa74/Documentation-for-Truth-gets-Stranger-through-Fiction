import * as THREE from 'three/webgpu';
import {
  Fn,
  positionWorld,
  positionLocal,
  normalWorld,
  cameraPosition,
  uv,
  attribute,
  uniform,
  texture,
  mix,
  clamp,
  smoothstep,
  sin,
  cos,
  dot,
  pow,
  abs,
  max,
  min,
  fract,
  floor,
  normalize,
  reflect,
  vec2,
  vec3,
  vec4,
  float,
  frontFacing,
  select,
  time,
} from 'three/tsl';
import {
  FLOOR_SPECS,
  OVAL_SPEC,
  PROJECTOR_PROFILE,
  TOWER_POSITION,
  TRACK_ROTATION,
  seededRandom,
  towerLocalToWorld,
} from '../config/site.js';
import { loadCachedGltf } from './gltfAssets.js';
import { getPbrTextureSet } from '../engine/pbrTextures.js';

const HORSE_VIDEO_URL = './assets/video/muybridge-race-horse.webm';
const OVAL_HORSE_GLB_URL = './assets/models/oval-horse.glb';
const DUST_MOTE_COUNT = 45;

const DEFAULT_CONSOLE_STATE = {
  mode: 'reactive',
  floorsEnabled: [true, true, true],
  speedScale: 1.0,
  desyncAmount: 0.65,
  scrubPhase: 0.0,
};

function createFrustumGeometry(width, height, length) {
  const nx = 0.025;
  const nz = 0.014;
  const fx = width * 0.5;
  const fz = height * 0.5;
  const y0 = -length * 0.5;
  const y1 = length * 0.5;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -nx, y0, -nz, nx, y0, -nz, nx, y0, nz, -nx, y0, nz,
        -fx, y1, -fz, fx, y1, -fz, fx, y1, fz, -fx, y1, fz,
      ],
      3
    )
  );
  geom.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute(
      [
        0, 0, 1, 0, 0, 0, 1, 0,
        0, 1, 1, 1, 0, 1, 1, 1,
      ],
      2
    )
  );
  geom.setIndex([
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
  ]);
  geom.computeVertexNormals();
  return geom;
}

function bakeHorsePose(source) {
  const geometries = {};
  const vertex = new THREE.Vector3();
  source.updateMatrixWorld(true);
  source.traverse((obj) => {
    if (!obj.isMesh) return;
    const matName = obj.material?.name;
    if (!matName) return;
    const baked = obj.geometry.clone();
    if (obj.isSkinnedMesh && obj.skeleton) {
      obj.skeleton.update();
      const pos = baked.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        obj.getVertexPosition(i, vertex);
        pos.setXYZ(i, vertex.x, vertex.y, vertex.z);
      }
      pos.needsUpdate = true;
      baked.deleteAttribute('skinIndex');
      baked.deleteAttribute('skinWeight');
    }
    baked.morphAttributes = {};
    baked.applyMatrix4(obj.matrixWorld);
    baked.computeVertexNormals();
    baked.computeBoundingBox();
    geometries[matName] = baked;
  });
  return geometries;
}

export function createProjectionSystem(scene, tower, terrainSystem) {
  const { terrainAtTrackLocal } = terrainSystem;
  const group = new THREE.Group();
  group.name = 'Three-floor Muybridge rear-projection installation';
  tower.add(group);

  // Shared weather uniforms for outer wet glass reflection & rain streaks (TSL)
  const uSkyTop = uniform(new THREE.Color(0x162436));
  const uSkyHorizon = uniform(new THREE.Color(0x526470));
  const uSunColor = uniform(new THREE.Color(0xffd7a8));
  const uSunDir = uniform(new THREE.Vector3(0.2, 0.3, -0.9));
  const uDaylight = uniform(0.15);
  const uWetness = uniform(0.35);

  const hash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));

  // Wet outer glazing Fresnel + sky reflection + animated rain streaks (100% WebGPU TSL!)
  const glassReflectionMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const glassEval = Fn(() => {
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const n = select(frontFacing, normalize(normalWorld), normalize(normalWorld).negate());
    const facing = abs(dot(n, viewDir));
    const fresnel = float(0.04).add(pow(float(1.0).sub(facing), 5.0).mul(0.42));
    const refl = reflect(viewDir.negate(), n);
    const skyAmt = smoothstep(-0.12, 0.62, refl.y);
    const reflCol = mix(uSkyHorizon, uSkyTop, skyAmt).mul(mix(0.84, 1.1, smoothstep(0.04, 0.96, uv().y)));
    const sunGlint = pow(max(dot(refl, normalize(uSunDir)), 0.0), 160.0);

    // Animated rainwater beads & rivulets rolling down the tower glass
    const streakCol = floor(uv().x.mul(42.0));
    const colSeed = hash2(vec2(streakCol, 2.0));
    const dropPhase = fract(uv().y.mul(4.5).add(time.mul(colSeed.mul(0.35).add(0.12))).add(colSeed));
    const rivulet = smoothstep(0.95, 1.0, sin(uv().x.mul(126.0).add(colSeed.mul(6.283))).mul(0.5).add(0.5));
    const rainTrace = rivulet.mul(smoothstep(0.55, 0.98, dropPhase)).mul(uWetness);

    const baseAlpha = mix(float(0.025), float(0.085), uDaylight);
    const alpha = clamp(
      baseAlpha.add(fresnel.mul(mix(0.42, 0.92, uDaylight))).add(sunGlint.mul(0.75)).add(rainTrace.mul(0.16)),
      0.0,
      0.74
    );
    const finalCol = reflCol.add(uSunColor.mul(sunGlint.mul(1.8))).add(vec3(rainTrace.mul(0.22)));
    return vec4(finalCol, alpha);
  });

  glassReflectionMat.colorNode = glassEval().rgb;
  glassReflectionMat.opacityNode = glassEval().a;

  const darkGlassMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0xeaf4f1,
    metalness: 0.0,
    roughness: 0.05,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // TSL Rear-Projection Diffusion Film Material (crop-true 16:9 optical cone, lateral CA, clamped scatter & HDR-safe bloom)
  function makeProjectionFilmMaterial(canvasTex, cropRatio = 1.0) {
    const uOpacity = uniform(0.92);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const texel = vec2(7.0 / 1024.0, 3.5 / 256.0);
    const uvMin = vec2(0.002, 0.002);
    const uvMax = vec2(0.998, 0.998);
    const lensCrop = float(THREE.MathUtils.clamp(cropRatio, 0.1, 1.0));

    const evalFilm = Fn(() => {
      const u = uv();
      const pRaw = u.mul(2.0).sub(1.0);
      // True coordinate inside Acer H6517ST 16:9 full-frame cone (F1/F2 crop ~0.34-0.35 vertically; F3 ~0.95)
      const pLens = vec2(pRaw.x, pRaw.y.mul(lensCrop));
      const radial2 = clamp(dot(pLens, pLens), 0.0, 1.0);

      // Subtle lateral R/B chromatic dispersion from the 0.50:1 short-throw lens near outer edges
      const caShift = pLens.mul(vec2(0.0028, 0.0014)).mul(radial2);
      const rChan = texture(canvasTex, clamp(u.add(caShift), uvMin, uvMax)).r;
      const gSample = texture(canvasTex, u);
      const bChan = texture(canvasTex, clamp(u.sub(caShift), uvMin, uvMax)).b;
      const centerRgb = vec3(rChan, gSample.g, bChan);

      // UV-clamped 4-tap phosphor diffusion scatter (prevents border wrap/bleed along window seams)
      const s1 = texture(canvasTex, clamp(u.add(vec2(texel.x, 0.0)), uvMin, uvMax)).rgb;
      const s2 = texture(canvasTex, clamp(u.sub(vec2(texel.x, 0.0)), uvMin, uvMax)).rgb;
      const s3 = texture(canvasTex, clamp(u.add(vec2(0.0, texel.y)), uvMin, uvMax)).rgb;
      const s4 = texture(canvasTex, clamp(u.sub(vec2(0.0, texel.y)), uvMin, uvMax)).rgb;
      const scatter = s1.add(s2).add(s3).add(s4).mul(0.25);

      const viewDir = normalize(cameraPosition.sub(positionWorld));
      const facing = abs(dot(normalize(normalWorld), viewDir));
      const viewGain = mix(0.46, 1.0, pow(facing, 0.45));

      // Short-throw illumination falloff & warm-center / cool-edge condenser tint
      const hotspot = float(1.0).sub(radial2.mul(0.24));
      const lampTint = mix(vec3(1.07, 1.02, 0.92), vec3(0.97, 1.0, 1.03), radial2);
      const grain = mix(0.97, 1.03, hash2(u.mul(vec2(320.0, 90.0)).add(floor(time.mul(10.0)))));

      const diffused = centerRgb.mul(0.70).add(scatter.mul(0.32)).mul(lampTint);
      const col = min(diffused.mul(viewGain).mul(hotspot).mul(grain).mul(1.20), vec3(2.8));
      const alpha = gSample.a.mul(viewGain).mul(uOpacity);
      return vec4(col, alpha);
    });

    const filmRes = evalFilm();
    mat.colorNode = filmRes.rgb;
    mat.opacityNode = filmRes.a;
    return { mat, uOpacity };
  }

  function addFacadePlane(w, h, x, y, z, mat) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.PI;
    group.add(mesh);
    return mesh;
  }

  // Soft TSL volumetric projector beam with axial throw decay, Fresnel grazing-edge falloff & tungsten shutter flicker
  function makeVolumetricBeamMaterial(phaseOffset) {
    const uIntensity = uniform(0.0);
    const uEnergy = uniform(0.0);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const evalBeam = Fn(() => {
      const v = uv().y; // 0 at projector lens -> 1 at rear-projection film
      const u = uv().x; // 0..1 across each frustum face

      const lensStart = smoothstep(0.0, 0.06, v);
      const throwDecay = pow(float(1.0).sub(v.mul(0.76)), 1.35);
      const screenEnd = smoothstep(1.0, 0.94, v);
      const axialFade = lensStart.mul(throwDecay).mul(screenEnd);

      const viewDir = normalize(cameraPosition.sub(positionWorld));
      const n = select(frontFacing, normalize(normalWorld), normalize(normalWorld).negate());
      const facing = abs(dot(n, viewDir));
      const fresnelSoft = pow(facing, 1.55);

      const lateral = pow(max(sin(u.mul(Math.PI)), 0.0), 0.65);
      const cornerSoft = mix(0.38, 1.0, lateral);

      const haze = float(0.9).add(
        sin(v.mul(14.0).sub(time.mul(0.65)).add(u.mul(6.283)).add(phaseOffset)).mul(0.1)
      );

      const gateA = sin(time.mul(38.0).add(phaseOffset * 1.7)).mul(0.5).add(0.5);
      const gateB = sin(time.mul(19.7).add(phaseOffset * 3.1)).mul(0.5).add(0.5);
      const flicker = float(1.0).sub(uEnergy.mul(0.24).mul(gateA.mul(0.62).add(gateB.mul(0.38))));
      const activityLift = float(0.9).add(uEnergy.mul(0.22));

      const tint = vec3(1.0, 0.92, 0.76).mul(mix(1.12, 0.88, v));
      const col = tint.mul(flicker).mul(haze).mul(activityLift);
      const alpha = clamp(axialFade.mul(fresnelSoft).mul(cornerSoft).mul(uIntensity), 0.0, 0.85);
      return vec4(col, alpha);
    });

    const beamRes = evalBeam();
    mat.colorNode = beamRes.rgb;
    mat.opacityNode = beamRes.a;
    return { mat, uIntensity, uEnergy };
  }

  // Floating warm-cream archival dust motes suspended inside each projector's frustum (TSL GPU drift & twinkle)
  function createFrustumDustMotes(spec, projectorLocal, targetLocal, floorIndex) {
    const positions = new Float32Array(DUST_MOTE_COUNT * 3);
    const seeds = new Float32Array(DUST_MOTE_COUNT * 4);
    for (let i = 0; i < DUST_MOTE_COUNT; i++) {
      const s = floorIndex * 100 + i + 1;
      const t = 0.08 + seededRandom(s, 11) * 0.88;
      const halfW = THREE.MathUtils.lerp(0.05, spec.width * 0.44, t);
      const halfH = THREE.MathUtils.lerp(0.03, spec.fullFrameHeight * 0.42, t);
      positions[i * 3] = spec.x + (seededRandom(s, 12) * 2 - 1) * halfW;
      positions[i * 3 + 1] = spec.y + (seededRandom(s, 13) * 2 - 1) * halfH;
      positions[i * 3 + 2] = THREE.MathUtils.lerp(projectorLocal.z, targetLocal.z, t);

      seeds[i * 4] = seededRandom(s, 14) * Math.PI * 2;
      seeds[i * 4 + 1] = 0.35 + seededRandom(s, 15) * 0.65;
      seeds[i * 4 + 2] = 1.1 + seededRandom(s, 16) * 2.2;
      seeds[i * 4 + 3] = t;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    geom.computeBoundingSphere();

    const uOpacity = uniform(0.0);
    const uEnergy = uniform(0.0);
    const mat = new THREE.PointsNodeMaterial({
      size: 0.055,
      sizeAttenuation: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const aSeed = attribute('aSeed', 'vec4');
    const driftPhase = time.mul(aSeed.y).add(aSeed.x);
    const drift = vec3(
      sin(driftPhase.mul(0.85)).mul(0.065),
      cos(driftPhase.mul(0.62)).mul(0.055).add(sin(driftPhase.mul(0.35)).mul(0.025)),
      sin(driftPhase.mul(0.51).add(1.7)).mul(0.045)
    );
    mat.positionNode = positionLocal.add(drift);

    const twinkle = float(0.42).add(
      float(0.58).mul(sin(time.mul(aSeed.z).add(aSeed.x.mul(3.7))).mul(0.5).add(0.5))
    );
    const depthFade = mix(1.0, 0.48, aSeed.w);
    const gatePulse = float(1.0).sub(uEnergy.mul(0.14).mul(sin(time.mul(34.0).add(aSeed.x)).mul(0.5).add(0.5)));

    mat.colorNode = vec3(1.0, 0.94, 0.80).mul(gatePulse);
    mat.opacityNode = clamp(twinkle.mul(depthFade).mul(uOpacity), 0.0, 0.92);

    const points = new THREE.Points(geom, mat);
    points.name = `Projector dust motes F${floorIndex + 1}`;
    points.renderOrder = 2;
    points.visible = false;
    group.add(points);
    return { points, uOpacity, uEnergy };
  }

  // Three independent floor projection players + physical Acer H6517ST rigs
  const steelMat = new THREE.MeshStandardNodeMaterial({ color: 0x323a38, metalness: 0.56, roughness: 0.36 });
  const lensMat = new THREE.MeshBasicNodeMaterial({ color: 0xdbe9ff });
  const projectorWorldPositions = [];

  const projectionFloors = FLOOR_SPECS.map((spec, floorIndex) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const canvasTex = new THREE.CanvasTexture(canvas);
    canvasTex.colorSpace = THREE.SRGBColorSpace;

    const glassPane = addFacadePlane(spec.width, spec.height, spec.x, spec.y, -2.44, darkGlassMat);
    glassPane.renderOrder = 1;

    const cropRatio = spec.height / Math.max(0.001, spec.fullFrameHeight);
    const { mat: filmMat, uOpacity: filmOpacity } = makeProjectionFilmMaterial(canvasTex, cropRatio);
    const filmSurface = addFacadePlane(spec.width, spec.height, spec.x, spec.y, -2.415, filmMat);
    filmSurface.renderOrder = 3;

    const reflectionSurface = addFacadePlane(spec.width, spec.height, spec.x, spec.y, -2.465, glassReflectionMat);
    reflectionSurface.renderOrder = 4;

    // Luminous spill onto wet concrete mullions & lawn
    const spillLight = new THREE.PointLight(0xf5f0e2, 0, 5.2, 1.8);
    spillLight.position.set(spec.x, spec.y, -2.75);
    group.add(spillLight);

    // Physical projector chassis + volumetric TSL throw frustum + suspended dust motes
    const targetLocal = new THREE.Vector3(spec.x, spec.y, -2.14);
    const projectorLocal = new THREE.Vector3(spec.x, spec.y, targetLocal.z + spec.throwDistance);
    const worldPos = towerLocalToWorld(projectorLocal.x, projectorLocal.y, projectorLocal.z);
    projectorWorldPositions.push(worldPos);

    const dir = targetLocal.clone().sub(projectorLocal);
    const {
      mat: beamMat,
      uIntensity: uBeamIntensity,
      uEnergy: uBeamEnergy,
    } = makeVolumetricBeamMaterial(floorIndex * 2.13);
    const beam = new THREE.Mesh(createFrustumGeometry(spec.width, spec.fullFrameHeight, dir.length()), beamMat);
    beam.position.copy(projectorLocal).add(targetLocal).multiplyScalar(0.5);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    beam.renderOrder = 2;
    beam.visible = false;
    group.add(beam);

    const {
      points: dustMotes,
      uOpacity: uMoteOpacity,
      uEnergy: uMoteEnergy,
    } = createFrustumDustMotes(spec, projectorLocal, targetLocal, floorIndex);

    const chassis = new THREE.Group();
    chassis.name = PROJECTOR_PROFILE.model;
    chassis.position.copy(projectorLocal);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.314, 0.093, 0.223), steelMat);
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.025), lensMat);
    lens.position.set(0, 0, -0.124);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.035, 0.34), steelMat);
    plate.position.set(0, -0.075, 0.02);
    chassis.add(body, lens, plate);
    group.add(chassis);

    const video = document.createElement('video');
    video.src = HORSE_VIDEO_URL;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.addEventListener(
      'loadeddata',
      () => {
        if (floorIndex > 0 && video.duration) video.currentTime = (floorIndex * 0.11) % video.duration;
        video.pause();
      },
      { once: true }
    );
    video.load();

    return {
      ...spec,
      floor: floorIndex,
      worldPos,
      canvas,
      ctx,
      texture: canvasTex,
      filmMat,
      filmOpacity,
      filmSurface,
      reflectionSurface,
      spillLight,
      beam,
      beamMat,
      uBeamIntensity,
      uBeamEnergy,
      dustMotes,
      uMoteOpacity,
      uMoteEnergy,
      chassis,
      video,
      phase: floorIndex * 0.11,
      hasFrame: false,
      visibility: 0.9,
      power: 1.0,
    };
  });

  // -------------------------------------------------------------------------
  // Fifteen Stationary White Sculpted GLB Horses along the DOP10 track
  // -------------------------------------------------------------------------
  const whiteHorses = [];
  const horseField = new THREE.Group();
  horseField.name = 'Fifteen stationary white GLB horses';
  horseField.position.copy(TOWER_POSITION);
  horseField.rotation.y = TRACK_ROTATION;
  scene.add(horseField);

  const horseCoatTex = getPbrTextureSet('horse_coat', 3, 3, 8);
  const horseBodyMat = new THREE.MeshStandardNodeMaterial({
    color: 0xece8df,
    map: horseCoatTex.map,
    normalMap: horseCoatTex.normalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: horseCoatTex.roughnessMap,
    roughness: 0.74,
    metalness: 0.0,
    envMapIntensity: 0.48,
    side: THREE.DoubleSide,
  });
  const horseEyeMat = new THREE.MeshStandardNodeMaterial({ color: 0x111513, roughness: 0.12, metalness: 0.05, envMapIntensity: 0.90 });
  const horseHairMat = new THREE.MeshStandardNodeMaterial({
    color: 0xe0dcd3,
    map: horseCoatTex.map,
    normalMap: horseCoatTex.normalMap,
    normalScale: new THREE.Vector2(0.50, 0.50),
    roughness: 0.82,
    metalness: 0.0,
    envMapIntensity: 0.40,
    side: THREE.DoubleSide,
    alphaTest: 0.48,
  });

  // Soft elliptical hoof/belly contact AO shadow decal grounding each horse cleanly into the turf
  const horseShadowCanvas = document.createElement('canvas');
  horseShadowCanvas.width = horseShadowCanvas.height = 128;
  const hsCtx = horseShadowCanvas.getContext('2d');
  const hsGrad = hsCtx.createRadialGradient(64, 64, 8, 64, 64, 60);
  hsGrad.addColorStop(0, 'rgba(8, 13, 9, 0.62)');
  hsGrad.addColorStop(0.52, 'rgba(8, 13, 9, 0.28)');
  hsGrad.addColorStop(1, 'rgba(8, 13, 9, 0.0)');
  hsCtx.fillStyle = hsGrad;
  hsCtx.fillRect(0, 0, 128, 128);
  const horseShadowTex = new THREE.CanvasTexture(horseShadowCanvas);
  const horseShadowMat = new THREE.MeshBasicMaterial({
    map: horseShadowTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const horseShadowGeo = new THREE.PlaneGeometry(1.35, 2.55);
  horseShadowGeo.rotateX(-Math.PI / 2);

  // Precompute exact deterministic placements & solid physics colliders for all 15 track horses synchronously
  const horsePlacements = [];
  const horseColliders = [];
  {
    const occupied = [];
    const westBendX = OVAL_SPEC.cx - OVAL_SPEC.straightHalf;
    const cosTk = Math.cos(TRACK_ROTATION);
    const sinTk = Math.sin(TRACK_ROTATION);
    for (let i = 0; i < 15; i++) {
      const targetH = THREE.MathUtils.lerp(1.52, 1.78, seededRandom(i, 81));
      let x = 0;
      let z = 0;
      for (let attempt = 0; attempt < 36; attempt++) {
        const s = i * 37 + attempt * 11;
        x = THREE.MathUtils.lerp(-28, 128, seededRandom(s, 85));
        const r = THREE.MathUtils.lerp(OVAL_SPEC.rInner + 4.5, OVAL_SPEC.rOuter - 4.5, seededRandom(s, 86));
        const dx = Math.max(0, westBendX - x);
        z = OVAL_SPEC.cz + Math.sqrt(Math.max(1, r * r - dx * dx));
        if (occupied.every((p) => Math.hypot(x - p.x, z - p.z) > 7.5)) break;
      }
      occupied.push({ x, z });
      const rotY = THREE.MathUtils.lerp(-Math.PI, Math.PI, seededRandom(i, 87));
      const baseTiltX = THREE.MathUtils.lerp(-0.012, 0.012, seededRandom(i, 88));
      const baseTiltZ = THREE.MathUtils.lerp(-0.016, 0.016, seededRandom(i, 89));
      const gy = terrainAtTrackLocal(x, z) + 0.02;
      horsePlacements.push({ i, x, z, gy, targetH, rotY, baseTiltX, baseTiltZ });
      const wx = TOWER_POSITION.x + x * cosTk + z * sinTk;
      const wz = TOWER_POSITION.z - x * sinTk + z * cosTk;
      horseColliders.push({
        x: wx,
        y: gy + targetH * 0.5,
        z: wz,
        sx: 0.72 * (targetH / 1.65),
        sy: targetH * 0.96,
        sz: 1.78 * (targetH / 1.65),
        yaw: rotY + TRACK_ROTATION,
      });
    }
  }

  loadCachedGltf(OVAL_HORSE_GLB_URL)
    .then((gltf) => {
      const idleClip = gltf.animations.find((c) => /idle/i.test(c.name)) || gltf.animations[0];
      gltf.scene.traverse((obj) => {
        if (obj.isMesh && obj.material?.name === 'M_Hair') {
          const hairTex = obj.material.alphaMap || obj.material.map;
          if (hairTex) {
            horseHairMat.alphaMap = hairTex;
            horseHairMat.needsUpdate = true;
          }
        }
      });

      const poseCount = 3;
      const poseFrames = [];
      const mixer = new THREE.AnimationMixer(gltf.scene);
      if (idleClip) mixer.clipAction(idleClip).play();
      for (let p = 0; p < poseCount; p++) {
        if (idleClip) mixer.setTime(idleClip.duration * (0.12 + p * 0.31));
        poseFrames.push(bakeHorsePose(gltf.scene));
      }

      const matNames = ['M_Body', 'M_Eye', 'M_Hair'];
      const refBounds = new THREE.Box3().makeEmpty();
      matNames.forEach((n) => {
        if (poseFrames[0][n]?.boundingBox) refBounds.union(poseFrames[0][n].boundingBox);
      });
      const refCenter = refBounds.getCenter(new THREE.Vector3());
      const refSize = refBounds.getSize(new THREE.Vector3());
      const normScale = 1 / Math.max(0.001, refSize.y);
      poseFrames.forEach((frame) =>
        matNames.forEach((n) => {
          const g = frame[n];
          if (!g) return;
          g.translate(-refCenter.x, -refBounds.min.y, -refCenter.z);
          g.scale(normScale, normScale, normScale);
          g.computeBoundingBox();
          g.computeBoundingSphere();
        })
      );

      const matMap = { M_Body: horseBodyMat, M_Eye: horseEyeMat, M_Hair: horseHairMat };
      for (const hp of horsePlacements) {
        const { i, x, z, gy, targetH, rotY, baseTiltX, baseTiltZ } = hp;
        const poseIdx = Math.min(poseCount - 1, Math.floor(seededRandom(i, 84) * poseCount));
        const model = new THREE.Group();
        const castHorseShadow = i < 6;
        matNames.forEach((n) => {
          if (!poseFrames[poseIdx][n]) return;
          const m = new THREE.Mesh(poseFrames[poseIdx][n], matMap[n]);
          m.castShadow = castHorseShadow;
          m.receiveShadow = true;
          model.add(m);
        });
        model.scale.setScalar(targetH);

        const hGroup = new THREE.Group();
        hGroup.name = `White GLB horse ${i + 1}`;
        hGroup.add(model);
        const contactShadow = new THREE.Mesh(horseShadowGeo, horseShadowMat);
        contactShadow.position.y = 0.035;
        hGroup.add(contactShadow);
        hGroup.rotation.y = rotY;
        hGroup.rotation.x = baseTiltX;
        hGroup.rotation.z = baseTiltZ;
        hGroup.position.set(x, gy, z);
        horseField.add(hGroup);
        whiteHorses.push({
          group: hGroup,
          model,
          x,
          z,
          gy,
          baseScale: targetH,
          baseTiltX,
          baseTiltZ,
          phase: seededRandom(i, 83) * Math.PI * 2,
        });
      }
    })
    .catch((err) => console.warn('Horse GLB unavailable:', err));

  // Motion, temporal clock & interactive 3-floor Muybridge desk state
  let motionImpulse = 0;
  let motionLevel = 0;
  let lastMotionEvent = 0;
  let lastTemporalJump = 0;
  let elapsed = 0;
  let showGrid = false;
  let currentView = 'audience';
  let projectionVisibility = 0.9;
  let lastInsideTower = false;
  let syncedCyclePhase = 0;
  let syncNeedsAlign = true;

  const consoleState = {
    mode: DEFAULT_CONSOLE_STATE.mode,
    floorsEnabled: [...DEFAULT_CONSOLE_STATE.floorsEnabled],
    speedScale: DEFAULT_CONSOLE_STATE.speedScale,
    desyncAmount: DEFAULT_CONSOLE_STATE.desyncAmount,
    scrubPhase: DEFAULT_CONSOLE_STATE.scrubPhase,
  };
  const consoleListeners = new Set();

  function getConsoleState() {
    return {
      mode: consoleState.mode,
      floorsEnabled: [...consoleState.floorsEnabled],
      speedScale: consoleState.speedScale,
      desyncAmount: consoleState.desyncAmount,
      scrubPhase: consoleState.scrubPhase,
    };
  }

  function emitConsoleChange() {
    const snapshot = getConsoleState();
    consoleListeners.forEach((cb) => cb(snapshot));
  }

  function onConsoleChange(cb) {
    if (typeof cb !== 'function') return () => {};
    consoleListeners.add(cb);
    return () => consoleListeners.delete(cb);
  }

  function setConsoleState(patch = {}) {
    if (!patch || typeof patch !== 'object') return getConsoleState();
    let changed = false;

    if (
      (patch.mode === 'reactive' || patch.mode === 'synced' || patch.mode === 'freeze') &&
      patch.mode !== consoleState.mode
    ) {
      consoleState.mode = patch.mode;
      if (patch.mode === 'synced') syncNeedsAlign = true;
      changed = true;
    }

    if (Array.isArray(patch.floorsEnabled)) {
      for (let i = 0; i < 3; i++) {
        if (i < patch.floorsEnabled.length) {
          const next = Boolean(patch.floorsEnabled[i]);
          if (next !== consoleState.floorsEnabled[i]) {
            consoleState.floorsEnabled[i] = next;
            if (next) syncNeedsAlign = true;
            changed = true;
          }
        }
      }
    }

    if (typeof patch.speedScale === 'number' && Number.isFinite(patch.speedScale)) {
      const next = THREE.MathUtils.clamp(patch.speedScale, 0.25, 2.5);
      if (Math.abs(next - consoleState.speedScale) > 1e-4) {
        consoleState.speedScale = next;
        changed = true;
      }
    }

    if (typeof patch.desyncAmount === 'number' && Number.isFinite(patch.desyncAmount)) {
      const next = THREE.MathUtils.clamp(patch.desyncAmount, 0, 1);
      if (Math.abs(next - consoleState.desyncAmount) > 1e-4) {
        consoleState.desyncAmount = next;
        syncNeedsAlign = true;
        changed = true;
      }
    }

    if (typeof patch.scrubPhase === 'number' && Number.isFinite(patch.scrubPhase)) {
      const next = THREE.MathUtils.clamp(patch.scrubPhase, 0, 1);
      if (Math.abs(next - consoleState.scrubPhase) > 1e-4) {
        consoleState.scrubPhase = next;
        syncNeedsAlign = true;
        changed = true;
      }
    }

    if (changed) emitConsoleChange();
    return getConsoleState();
  }

  function toggleFloor(idx) {
    if (idx < 0 || idx >= 3) return false;
    consoleState.floorsEnabled[idx] = !consoleState.floorsEnabled[idx];
    if (consoleState.floorsEnabled[idx]) syncNeedsAlign = true;
    emitConsoleChange();
    return consoleState.floorsEnabled[idx];
  }

  function resetConsole() {
    consoleState.mode = DEFAULT_CONSOLE_STATE.mode;
    consoleState.floorsEnabled = [...DEFAULT_CONSOLE_STATE.floorsEnabled];
    consoleState.speedScale = DEFAULT_CONSOLE_STATE.speedScale;
    consoleState.desyncAmount = DEFAULT_CONSOLE_STATE.desyncAmount;
    consoleState.scrubPhase = DEFAULT_CONSOLE_STATE.scrubPhase;
    syncNeedsAlign = true;
    emitConsoleChange();
    return getConsoleState();
  }

  function injectMotion(amount = 1) {
    motionImpulse = Math.min(1.4, Math.max(motionImpulse, amount));
    lastMotionEvent = performance.now();
  }
  window.trackMotion = injectMotion;

  function applyFloorOpticalState(isInsideTower = lastInsideTower, beamEnergy = 0) {
    const showConeView = currentView === 'projector' || showGrid || isInsideTower;
    const insideBoost = isInsideTower ? 1.85 : 1.0;

    projectionFloors.forEach((f, idx) => {
      const enabled = consoleState.floorsEnabled[idx];
      const effectiveVis = f.visibility * f.power;

      f.filmOpacity.value = 0.96 * effectiveVis;
      f.filmSurface.visible = effectiveVis > 0.005;
      f.spillLight.intensity = effectiveVis * THREE.MathUtils.clamp(f.screenLuminance * 0.055, 0.35, 2.2);

      const showBeam = showConeView && f.visibility > 0.008 && (enabled || f.power > 0.008);
      f.beam.visible = showBeam;
      f.dustMotes.visible = showBeam;
      f.uBeamIntensity.value = showBeam ? effectiveVis * 0.24 * insideBoost : 0;
      f.uBeamEnergy.value = beamEnergy;
      f.uMoteOpacity.value = showBeam ? effectiveVis * (isInsideTower ? 0.82 : 0.48) : 0;
      f.uMoteEnergy.value = beamEnergy;
    });
  }

  function updateFromWeather(state) {
    uDaylight.value = state.daylight;
    uWetness.value = state.wetness;
    uSunDir.value.copy(state.sunDirection);
    uSkyTop.value.setHex(0x0b1624).lerp(new THREE.Color(0x52809c), state.daylight);
    uSkyHorizon.value
      .setHex(0x1b2b38)
      .lerp(new THREE.Color(0xaac2c7), state.daylight)
      .lerp(new THREE.Color(0xe59767), state.goldenHour * 0.78);
    uSunColor.value.setHex(0xffb478).lerp(new THREE.Color(0xfff4df), state.directSun);
    // Keep subtle twilight luminosity on sculpted white horses at dusk, zero artificial self-glow under bright sun
    const horseGlow = THREE.MathUtils.lerp(0.14, 0.015, state.daylight);
    horseBodyMat.emissiveIntensity = horseGlow;
    horseHairMat.emissiveIntensity = horseGlow * 0.7;

    // Optical ambient-lux washout across the 3 projection windows
    let visSum = 0;
    projectionFloors.forEach((f) => {
      const ambientLum = (state.ambientLux * PROJECTOR_PROFILE.filmReflectance) / Math.PI;
      const contrast = f.screenLuminance / (f.screenLuminance + ambientLum);
      const nightOut = 0.58 + 0.42 * (1 - Math.exp(-f.screenLuminance / 24));
      f.visibility = Math.pow(contrast, 0.86) * nightOut;
      visSum += f.visibility;
    });
    projectionVisibility = visSum / projectionFloors.length;
    applyFloorOpticalState(lastInsideTower, motionLevel);
  }

  function setViewMode(name) {
    currentView = name;
    applyFloorOpticalState(lastInsideTower, motionLevel);
  }

  function setCalibrationGrid(enabled) {
    showGrid = Boolean(enabled);
    applyFloorOpticalState(lastInsideTower, motionLevel);
  }

  function update(delta, nowMs, isInsideTower = false) {
    lastInsideTower = Boolean(isInsideTower);
    elapsed = (elapsed + delta) % 54;

    // Smooth per-floor power dimmer when individual floors are toggled on/off
    const powerStep = Math.min(1, delta * 7.5);
    projectionFloors.forEach((f, idx) => {
      const targetPower = consoleState.floorsEnabled[idx] ? 1 : 0;
      f.power += (targetPower - f.power) * powerStep;
      if (Math.abs(targetPower - f.power) < 0.002) f.power = targetPower;
    });

    // Decay & smooth track activity impulse
    motionImpulse *= Math.exp(-delta * 1.55);
    motionLevel += (motionImpulse - motionLevel) * Math.min(1, delta * 9);
    const motionEnergy = THREE.MathUtils.clamp(motionLevel, 0, 1);

    const { mode, speedScale, desyncAmount, scrubPhase } = consoleState;
    let energy = motionEnergy;
    let active = nowMs - lastMotionEvent < 950;
    let jumped = false;

    if (mode === 'reactive') {
      const baseRate = (0.08 + motionEnergy * 0.92) * speedScale;
      const dScale = desyncAmount / 0.65;
      const rateOffsets = [
        motionEnergy * 1.7 * dScale,
        -motionEnergy * 0.7 * dScale,
        motionEnergy * 2.6 * dScale,
      ];

      projectionFloors.forEach((f, idx) => {
        if (motionEnergy < 0.025 || !consoleState.floorsEnabled[idx]) {
          if (!f.video.paused) f.video.pause();
          return;
        }
        f.video.playbackRate = THREE.MathUtils.clamp(baseRate + rateOffsets[idx] * speedScale, 0.08, 4.5);
        if (f.video.paused) f.video.play().catch(() => {});
      });

      const jumpInterval = Math.max(120, (480 - motionEnergy * 340) / Math.max(0.4, speedScale));
      if (motionEnergy > 0.16 && desyncAmount > 0.02 && nowMs - lastTemporalJump > jumpInterval) {
        lastTemporalJump = nowMs;
        jumped = true;
        projectionFloors.forEach((f, idx) => {
          if (!consoleState.floorsEnabled[idx] || !f.video.duration || f.video.readyState < 2) return;
          const dir = idx === 1 ? -1 : 1;
          const jump = dir * motionEnergy * (0.12 + Math.random() * 0.72) * (idx + 1) * dScale;
          f.video.currentTime = (f.video.currentTime + f.video.duration + jump) % f.video.duration;
          f.phase += jump;
        });
      }
    } else if (mode === 'synced') {
      const refDur = projectionFloors.find((f) => f.video.duration > 0)?.video.duration || 1.6;
      syncedCyclePhase = (syncedCyclePhase + (delta * speedScale) / refDur) % 1;
      energy = Math.max(motionEnergy, THREE.MathUtils.clamp(0.32 * speedScale, 0.2, 0.65));
      active = consoleState.floorsEnabled.some(Boolean);

      let allReadyAligned = true;
      projectionFloors.forEach((f, idx) => {
        const floorOffset = idx * 0.14 * desyncAmount;
        f.phase = (scrubPhase + floorOffset) % 1;
        if (!consoleState.floorsEnabled[idx]) {
          if (!f.video.paused) f.video.pause();
          return;
        }
        f.video.playbackRate = THREE.MathUtils.clamp(speedScale, 0.25, 2.5);
        if (f.video.readyState >= 2 && f.video.duration > 0) {
          if (syncNeedsAlign) {
            const normPhase = (((syncedCyclePhase + scrubPhase + floorOffset) % 1) + 1) % 1;
            f.video.currentTime = normPhase * Math.max(0.001, f.video.duration - 0.002);
          }
          if (f.video.paused) f.video.play().catch(() => {});
        } else {
          allReadyAligned = false;
        }
      });
      if (syncNeedsAlign && allReadyAligned) syncNeedsAlign = false;
    } else {
      // 'freeze' mode: hold Muybridge plate cleanly at scrubPhase + floor desync spacing
      energy = 0;
      active = false;
      projectionFloors.forEach((f, idx) => {
        if (!f.video.paused) f.video.pause();
        const floorOffset = idx * 0.14 * desyncAmount;
        const normPhase = (((scrubPhase + floorOffset) % 1) + 1) % 1;
        f.phase = normPhase;
        if (f.video.readyState >= 2 && f.video.duration > 0) {
          const targetTime = normPhase * Math.max(0.001, f.video.duration - 0.002);
          if (Math.abs(f.video.currentTime - targetTime) > 0.008) {
            f.video.currentTime = targetTime;
          }
        }
      });
    }

    // Update film, spill light, volumetric beams & dust motes each frame
    applyFloorOpticalState(lastInsideTower, energy);

    // Draw 3-floor fractured Muybridge frames onto canvases (throttled to ~24 FPS, skipped when hidden/static)
    const sliceGain = mode === 'reactive' ? desyncAmount / 0.65 : mode === 'synced' ? desyncAmount * 0.65 : 0;
    const minDrawIntervalMs = isInsideTower ? 33 : energy > 0.04 ? 48 : 120;
    projectionFloors.forEach((f, floorIdx) => {
      if ((f.power <= 0.004 && !consoleState.floorsEnabled[floorIdx]) || !f.filmSurface.visible) return;
      const { canvas, ctx, texture: tex, video } = f;
      const w = canvas.width;
      const h = canvas.height;
      const ready = video.readyState >= 2;

      // Skip redundant software Canvas2D renders + GPU texture uploads when image hasn't changed
      const drawSig = `${mode}|${showGrid ? 1 : 0}|${ready ? video.currentTime.toFixed(2) : 'buf'}|${energy.toFixed(2)}|${f.phase.toFixed(2)}`;
      if (f.lastDrawSig === drawSig && f.hasFrame) return;
      if (f.lastCanvasDrawMs && nowMs - f.lastCanvasDrawMs < minDrawIntervalMs && f.hasFrame && !showGrid) {
        return;
      }
      f.lastDrawSig = drawSig;
      f.lastCanvasDrawMs = nowMs;

      // Cache edge-feather gradients once per floor canvas
      if (!f.hGrad) {
        const hg = ctx.createLinearGradient(0, 0, w, 0);
        hg.addColorStop(0, 'rgba(255,255,255,.58)');
        hg.addColorStop(0.16, 'rgba(255,255,255,.92)');
        hg.addColorStop(0.5, 'rgba(255,255,255,1)');
        hg.addColorStop(0.84, 'rgba(255,255,255,.92)');
        hg.addColorStop(1, 'rgba(255,255,255,.58)');
        const vg = ctx.createLinearGradient(0, 0, 0, h);
        vg.addColorStop(0, 'rgba(255,255,255,.72)');
        vg.addColorStop(0.48, 'rgba(255,255,255,1)');
        vg.addColorStop(1, 'rgba(255,255,255,.68)');
        f.hGrad = hg;
        f.vGrad = vg;
      }

      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      const fade =
        mode === 'freeze'
          ? 1
          : !ready && f.hasFrame
            ? 0.025
            : energy > 0.04
              ? 0.36 + (1 - energy) * 0.34
              : 1;
      ctx.fillStyle = fade === 1 ? '#010403' : `rgba(1,4,3,${fade})`;
      ctx.fillRect(0, 0, w, h);

      if (ready) {
        f.hasFrame = true;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.76 + energy * 0.2;
        ctx.filter = `grayscale(1) invert(1) contrast(${1.55 + energy * 1.8}) brightness(${0.75 + energy * 0.35})`;
        ctx.drawImage(video, 0, 0, w, h);
        ctx.restore();

        const slices = Math.min(10, 5 + Math.floor(energy * 6));
        if (energy > 0.045 && sliceGain > 0.01) {
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = (0.14 + energy * 0.45) * Math.min(1.2, sliceGain);
          ctx.filter = `grayscale(1) invert(1) contrast(2.2) sepia(1) saturate(4.2) hue-rotate(${floorIdx * 92}deg)`;
          for (let i = 0; i < slices; i++) {
            const sy = Math.floor((i * video.videoHeight) / slices);
            const sh = Math.ceil(video.videoHeight / slices);
            const dy = Math.floor((i * h) / slices);
            const dh = Math.ceil(h / slices) + 1;
            const wave = Math.sin(elapsed * 8 + i * 2.31 + f.phase * 5);
            const jump = (wave * energy * (20 + floorIdx * 17) + (Math.random() - 0.5) * energy * 18) * sliceGain;
            ctx.drawImage(video, 0, sy, video.videoWidth, sh, jump, dy, w, dh);
          }
          ctx.restore();
        }
      } else if (!f.hasFrame) {
        ctx.fillStyle = 'rgba(232, 224, 200, 0.85)';
        ctx.font = '500 20px Moderat, system-ui, sans-serif';
        ctx.fillText('Muybridge 1887 · buffering optical feed…', 28, 138);
      }

      if (energy > 0.1) {
        ctx.fillStyle = `rgba(235, 226, 192, ${energy * 0.34})`;
        for (let i = 0; i < Math.floor(energy * 16); i++) {
          const y = (i * 71 + floorIdx * 29 + Math.floor(elapsed * 90)) % h;
          ctx.fillRect(0, y, w, 1 + (i % 3));
        }
      }

      ctx.fillStyle = `rgba(235, 228, 204, ${0.32 + energy * 0.45})`;
      ctx.font = '13px Moderat, system-ui, sans-serif';
      const tc = ready ? video.currentTime.toFixed(2).padStart(5, '0') : '--.--';
      ctx.fillText(`Floor 0${floorIdx + 1}  /  t ${tc}s  /  Δ ${f.phase.toFixed(2)}`, 20, 24);

      if (!showGrid) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = f.hGrad;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = f.vGrad;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      } else {
        ctx.strokeStyle = 'rgba(240,104,68,.92)';
        ctx.lineWidth = 2;
        for (let x = 0; x <= w; x += 64) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
        for (let y = 0; y <= h; y += 32) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      }
      tex.needsUpdate = true;
    });

    // Subtle breathing on the 15 stationary white horses (using precomputed ground elevation)
    whiteHorses.forEach((horse) => {
      const p = nowMs * 0.00055 + horse.phase;
      horse.group.position.set(horse.x, horse.gy + Math.sin(p) * 0.006, horse.z);
      horse.group.rotation.z = horse.baseTiltZ + Math.sin(p * 0.73) * 0.0025;
      horse.group.rotation.x = horse.baseTiltX + Math.cos(p * 0.61) * 0.0015;
      const breath = 1 + Math.sin(p * 1.17) * 0.0018;
      horse.model.scale.set(
        horse.baseScale / Math.sqrt(breath),
        horse.baseScale * breath,
        horse.baseScale / Math.sqrt(breath)
      );
    });

    return {
      energy,
      active,
      visibility: projectionVisibility,
      jumped,
      projectorWorldPositions,
    };
  }

  return {
    projectionFloors,
    projectorWorldPositions,
    whiteHorses,
    getColliders: () => horseColliders,
    injectMotion,
    updateFromWeather,
    setViewMode,
    setCalibrationGrid,
    setGridVisible: setCalibrationGrid,
    setConsoleState,
    getConsoleState,
    toggleFloor,
    resetConsole,
    onConsoleChange,
    update,
    get visibility() {
      return projectionVisibility;
    },
  };
}
