import * as THREE from 'three/webgpu';
import {
  Fn,
  positionWorld,
  normalWorld,
  cameraPosition,
  uv,
  uniform,
  texture,
  mix,
  clamp,
  smoothstep,
  sin,
  dot,
  pow,
  abs,
  max,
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
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  FLOOR_SPECS,
  OVAL_SPEC,
  PROJECTOR_PROFILE,
  TOWER_POSITION,
  TRACK_ROTATION,
  seededRandom,
} from '../config/site.js';

const HORSE_VIDEO_URL = './assets/video/muybridge-race-horse.webm';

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
    if (!obj.isSkinnedMesh) return;
    obj.skeleton.update();
    const baked = obj.geometry.clone();
    const pos = baked.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      obj.getVertexPosition(i, vertex);
      pos.setXYZ(i, vertex.x, vertex.y, vertex.z);
    }
    pos.needsUpdate = true;
    baked.deleteAttribute('skinIndex');
    baked.deleteAttribute('skinWeight');
    baked.morphAttributes = {};
    baked.applyMatrix4(obj.matrixWorld);
    baked.computeVertexNormals();
    baked.computeBoundingBox();
    geometries[obj.material.name] = baked;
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

  // TSL Rear-Projection Diffusion Film Material (multi-tap scatter + hotspot + grain)
  function makeProjectionFilmMaterial(canvasTex) {
    const uOpacity = uniform(0.92);
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const texel = vec2(7.0 / 1024.0, 3.5 / 256.0);

    const evalFilm = Fn(() => {
      const center = texture(canvasTex, uv());
      const s1 = texture(canvasTex, uv().add(vec2(texel.x, 0.0))).rgb;
      const s2 = texture(canvasTex, uv().sub(vec2(texel.x, 0.0))).rgb;
      const s3 = texture(canvasTex, uv().add(vec2(0.0, texel.y))).rgb;
      const s4 = texture(canvasTex, uv().sub(vec2(0.0, texel.y))).rgb;
      const scatter = s1.add(s2).add(s3).add(s4).mul(0.25);

      const viewDir = normalize(cameraPosition.sub(positionWorld));
      const facing = abs(dot(normalize(normalWorld), viewDir));
      const viewGain = mix(0.46, 1.0, pow(facing, 0.45));

      const p = uv().mul(2.0).sub(1.0);
      const hotspot = float(1.0).sub(clamp(dot(p, p), 0.0, 1.0).mul(0.22));
      const grain = mix(0.97, 1.03, hash2(uv().mul(vec2(320.0, 90.0)).add(floor(time.mul(10.0)))));

      // Slight warm-green rear-projection film transmission + bright HDR boost for natural WebGPU Bloom!
      const diffused = center.rgb.mul(0.72).add(scatter.mul(0.32)).mul(vec3(1.06, 1.03, 0.94));
      const col = diffused.mul(viewGain).mul(hotspot).mul(grain).mul(1.22);
      const alpha = center.a.mul(viewGain).mul(uOpacity);
      return vec4(col, alpha);
    });

    mat.colorNode = evalFilm().rgb;
    mat.opacityNode = evalFilm().a;
    return { mat, uOpacity };
  }

  function addFacadePlane(w, h, x, y, z, mat) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.PI;
    group.add(mesh);
    return mesh;
  }

  // Three independent floor projection players + physical Acer H6517ST rigs
  const steelMat = new THREE.MeshStandardNodeMaterial({ color: 0x323a38, metalness: 0.56, roughness: 0.36 });
  const lensMat = new THREE.MeshBasicNodeMaterial({ color: 0xdbe9ff });

  const projectionFloors = FLOOR_SPECS.map((spec, floorIndex) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const canvasTex = new THREE.CanvasTexture(canvas);
    canvasTex.colorSpace = THREE.SRGBColorSpace;

    const glassPane = addFacadePlane(spec.width, spec.height, spec.x, spec.y, -2.44, darkGlassMat);
    glassPane.renderOrder = 1;

    const { mat: filmMat, uOpacity: filmOpacity } = makeProjectionFilmMaterial(canvasTex);
    const filmSurface = addFacadePlane(spec.width, spec.height, spec.x, spec.y, -2.415, filmMat);
    filmSurface.renderOrder = 3;

    const reflectionSurface = addFacadePlane(spec.width, spec.height, spec.x, spec.y, -2.465, glassReflectionMat);
    reflectionSurface.renderOrder = 4;

    // Luminous spill onto wet concrete mullions & lawn
    const spillLight = new THREE.PointLight(0xf5f0e2, 0, 5.2, 1.8);
    spillLight.position.set(spec.x, spec.y, -2.75);
    group.add(spillLight);

    // Physical projector chassis + throw frustum cone (visible in Inside / calibration grid view)
    const targetLocal = new THREE.Vector3(spec.x, spec.y, -2.14);
    const projectorLocal = new THREE.Vector3(spec.x, spec.y, targetLocal.z + spec.throwDistance);
    const dir = targetLocal.clone().sub(projectorLocal);
    const beamMat = new THREE.MeshBasicNodeMaterial({
      color: 0xe6efff,
      transparent: true,
      opacity: 0.05,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(createFrustumGeometry(spec.width, spec.fullFrameHeight, dir.length()), beamMat);
    beam.position.copy(projectorLocal).add(targetLocal).multiplyScalar(0.5);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    beam.visible = false;
    group.add(beam);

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
      chassis,
      video,
      phase: floorIndex * 0.11,
      hasFrame: false,
      visibility: 0.9,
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

  const horseBodyMat = new THREE.MeshStandardNodeMaterial({
    color: 0xf4f3ec,
    emissive: 0x262622,
    emissiveIntensity: 0.08,
    roughness: 0.54,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const horseEyeMat = new THREE.MeshStandardNodeMaterial({ color: 0x111513, roughness: 0.22, metalness: 0.06 });
  const horseHairMat = new THREE.MeshStandardNodeMaterial({
    color: 0xe2e3da,
    emissive: 0x1c1c18,
    emissiveIntensity: 0.06,
    roughness: 0.84,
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

  new GLTFLoader().load(
    './assets/models/Untitled.glb',
    (gltf) => {
      const idleClip = gltf.animations.find((c) => /idle/i.test(c.name)) || gltf.animations[0];
      gltf.scene.traverse((obj) => {
        if (obj.isMesh && obj.material?.name === 'M_Hair' && obj.material.map) {
          horseHairMat.alphaMap = obj.material.map;
          horseHairMat.needsUpdate = true;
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
      const occupied = [];
      for (let i = 0; i < 15; i++) {
        const poseIdx = Math.min(poseCount - 1, Math.floor(seededRandom(i, 84) * poseCount));
        const model = new THREE.Group();
        matNames.forEach((n) => {
          if (!poseFrames[poseIdx][n]) return;
          const m = new THREE.Mesh(poseFrames[poseIdx][n], matMap[n]);
          m.castShadow = true;
          m.receiveShadow = true;
          model.add(m);
        });
        const targetH = THREE.MathUtils.lerp(1.52, 1.78, seededRandom(i, 81));
        model.scale.setScalar(targetH);

        let x = 0;
        let z = 0;
        const westBendX = OVAL_SPEC.cx - OVAL_SPEC.straightHalf;
        for (let attempt = 0; attempt < 36; attempt++) {
          const s = i * 37 + attempt * 11;
          x = THREE.MathUtils.lerp(-28, 128, seededRandom(s, 85));
          const r = THREE.MathUtils.lerp(OVAL_SPEC.rInner + 4.5, OVAL_SPEC.rOuter - 4.5, seededRandom(s, 86));
          const dx = Math.max(0, westBendX - x);
          z = OVAL_SPEC.cz + Math.sqrt(Math.max(1, r * r - dx * dx));
          if (occupied.every((p) => Math.hypot(x - p.x, z - p.z) > 7.5)) break;
        }
        occupied.push({ x, z });

        const hGroup = new THREE.Group();
        hGroup.name = `White GLB horse ${i + 1}`;
        hGroup.add(model);
        const contactShadow = new THREE.Mesh(horseShadowGeo, horseShadowMat);
        contactShadow.position.y = 0.035;
        hGroup.add(contactShadow);
        hGroup.rotation.y = THREE.MathUtils.lerp(-Math.PI, Math.PI, seededRandom(i, 87));
        const baseTiltX = THREE.MathUtils.lerp(-0.012, 0.012, seededRandom(i, 88));
        const baseTiltZ = THREE.MathUtils.lerp(-0.016, 0.016, seededRandom(i, 89));
        hGroup.rotation.x = baseTiltX;
        hGroup.rotation.z = baseTiltZ;
        hGroup.position.set(x, terrainAtTrackLocal(x, z) + 0.02, z);
        horseField.add(hGroup);
        whiteHorses.push({
          group: hGroup,
          model,
          x,
          z,
          baseScale: targetH,
          baseTiltX,
          baseTiltZ,
          phase: seededRandom(i, 83) * Math.PI * 2,
        });
      }
    },
    undefined,
    (err) => console.warn('Horse GLB unavailable:', err)
  );

  // Motion & temporal clock state
  let motionImpulse = 0;
  let motionLevel = 0;
  let lastMotionEvent = 0;
  let lastTemporalJump = 0;
  let elapsed = 0;
  let showGrid = false;
  let currentView = 'audience';
  let projectionVisibility = 0.9;

  function injectMotion(amount = 1) {
    motionImpulse = Math.min(1.4, Math.max(motionImpulse, amount));
    lastMotionEvent = performance.now();
  }
  window.trackMotion = injectMotion;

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
      f.filmOpacity.value = 0.96 * f.visibility;
      f.filmSurface.visible = f.visibility > 0.005;
      f.spillLight.intensity = f.visibility * THREE.MathUtils.clamp(f.screenLuminance * 0.055, 0.35, 2.2);
      f.beam.visible = (currentView === 'projector' || showGrid) && f.visibility > 0.005;
      f.beamMat.opacity = 0.05 * f.visibility;
      visSum += f.visibility;
    });
    projectionVisibility = visSum / projectionFloors.length;
  }

  function setViewMode(name) {
    currentView = name;
    projectionFloors.forEach((f) => {
      f.beam.visible = (name === 'projector' || showGrid) && f.visibility > 0.005;
    });
  }

  function setCalibrationGrid(enabled) {
    showGrid = Boolean(enabled);
    projectionFloors.forEach((f) => {
      f.beam.visible = (currentView === 'projector' || showGrid) && f.visibility > 0.005;
    });
  }

  function update(delta, nowMs) {
    elapsed = (elapsed + delta) % 54;

    // Decay & smooth track activity impulse
    motionImpulse *= Math.exp(-delta * 1.55);
    motionLevel += (motionImpulse - motionLevel) * Math.min(1, delta * 9);
    const energy = THREE.MathUtils.clamp(motionLevel, 0, 1);

    const baseRate = 0.08 + energy * 0.92;
    const rates = [baseRate + energy * 1.7, Math.max(0.08, baseRate - energy * 0.7), baseRate + energy * 2.6];
    projectionFloors.forEach((f, idx) => {
      if (energy < 0.025) {
        if (!f.video.paused) f.video.pause();
        return;
      }
      f.video.playbackRate = rates[idx];
      if (f.video.paused) f.video.play().catch(() => {});
    });

    if (energy > 0.16 && nowMs - lastTemporalJump > Math.max(120, 480 - energy * 340)) {
      lastTemporalJump = nowMs;
      projectionFloors.forEach((f, idx) => {
        if (!f.video.duration || f.video.readyState < 2) return;
        const dir = idx === 1 ? -1 : 1;
        const jump = dir * energy * (0.12 + Math.random() * 0.72) * (idx + 1);
        f.video.currentTime = (f.video.currentTime + f.video.duration + jump) % f.video.duration;
        f.phase += jump;
      });
    }

    // Draw 3-floor fractured Muybridge frames onto canvases
    projectionFloors.forEach((f, floorIdx) => {
      const { canvas, ctx, texture: tex, video } = f;
      const w = canvas.width;
      const h = canvas.height;
      const ready = video.readyState >= 2;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      const fade = !ready && f.hasFrame ? 0.025 : energy > 0.04 ? 0.36 + (1 - energy) * 0.34 : 1;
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

        const slices = 9 + Math.floor(energy * 18);
        for (let i = 0; i < slices && energy > 0.035; i++) {
          const sy = Math.floor((i * video.videoHeight) / slices);
          const sh = Math.ceil(video.videoHeight / slices);
          const dy = Math.floor((i * h) / slices);
          const dh = Math.ceil(h / slices) + 1;
          const wave = Math.sin(elapsed * 8 + i * 2.31 + f.phase * 5);
          const jump = wave * energy * (20 + floorIdx * 17) + (Math.random() - 0.5) * energy * 18;
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = 0.14 + energy * 0.5;
          ctx.filter = `grayscale(1) invert(1) contrast(2.3) sepia(1) saturate(4.5) hue-rotate(${floorIdx * 92 + i * 3}deg)`;
          ctx.drawImage(video, 0, sy, video.videoWidth, sh, jump, dy, w, dh);
          ctx.restore();
        }
      } else if (!f.hasFrame) {
        // Warm archival placeholder silhouette while WebM stream initializes
        ctx.fillStyle = 'rgba(232, 224, 200, 0.85)';
        ctx.font = '500 20px Moderat, system-ui, sans-serif';
        ctx.fillText('Muybridge 1887 · buffering optical feed…', 28, 138);
      }

      if (energy > 0.1) {
        ctx.fillStyle = `rgba(235, 226, 192, ${energy * 0.34})`;
        for (let i = 0; i < Math.floor(energy * 20); i++) {
          const y = (i * 71 + floorIdx * 29 + Math.floor(elapsed * 90)) % h;
          ctx.fillRect(0, y, w, 1 + (i % 3));
        }
      }

      ctx.fillStyle = `rgba(235, 228, 204, ${0.32 + energy * 0.45})`;
      ctx.font = '13px Moderat, system-ui, sans-serif';
      const tc = ready ? video.currentTime.toFixed(2).padStart(5, '0') : '--.--';
      ctx.fillText(`Floor 0${3 - floorIdx}  /  t ${tc}s  /  Δ ${f.phase.toFixed(2)}`, 20, 24);

      if (!showGrid) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-in';
        const hGrad = ctx.createLinearGradient(0, 0, w, 0);
        hGrad.addColorStop(0, 'rgba(255,255,255,.58)');
        hGrad.addColorStop(0.16, 'rgba(255,255,255,.92)');
        hGrad.addColorStop(0.5, 'rgba(255,255,255,1)');
        hGrad.addColorStop(0.84, 'rgba(255,255,255,.92)');
        hGrad.addColorStop(1, 'rgba(255,255,255,.58)');
        ctx.fillStyle = hGrad;
        ctx.fillRect(0, 0, w, h);
        const vGrad = ctx.createLinearGradient(0, 0, 0, h);
        vGrad.addColorStop(0, 'rgba(255,255,255,.72)');
        vGrad.addColorStop(0.48, 'rgba(255,255,255,1)');
        vGrad.addColorStop(1, 'rgba(255,255,255,.68)');
        ctx.fillStyle = vGrad;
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

    // Subtle breathing on the 15 stationary white horses
    whiteHorses.forEach((horse) => {
      const p = nowMs * 0.00055 + horse.phase;
      const gy = terrainAtTrackLocal(horse.x, horse.z) + 0.02;
      horse.group.position.set(horse.x, gy + Math.sin(p) * 0.006, horse.z);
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
      active: nowMs - lastMotionEvent < 950,
      visibility: projectionVisibility,
    };
  }

  return {
    projectionFloors,
    whiteHorses,
    injectMotion,
    updateFromWeather,
    setViewMode,
    setCalibrationGrid,
    update,
    get visibility() {
      return projectionVisibility;
    },
  };
}
