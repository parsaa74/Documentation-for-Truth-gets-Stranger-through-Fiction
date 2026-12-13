import * as THREE from 'three/webgpu';
import {
  Fn,
  positionWorld,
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
  float,
  max,
  abs,
  pow,
  length,
  time,
  cameraPosition,
  normalize,
} from 'three/tsl';
import {
  DETAIL_CENTER,
  DETAIL_DEPTH,
  DETAIL_WIDTH,
  GROUND_DEPTH,
  GROUND_WIDTH,
  OVAL_SPEC,
  TOWER_POSITION,
  TOWER_ROTATION,
  TRACK_ROTATION,
  sampleOvalLoop,
} from '../config/site.js';

function fallbackRawHeight(x, z) {
  return Math.sin(x * 0.012) * 0.38 + Math.sin(z * 0.018 + 0.7) * 0.25 + Math.sin((x + z) * 0.032) * 0.09;
}

export async function createTerrainSystem(scene, renderer, onOrthophotoLoaded) {
  // 1. Load real Bremen 1 m LiDAR DGM1 grid + metadata + surface mask + OSM nature polygons
  let dgmGrid = null;
  let dgmMeta = null;
  let natureData = null;

  const [metaRes, binRes, natureRes] = await Promise.allSettled([
    fetch('./assets/geodata/dgm1-terrain.json').then((r) => (r.ok ? r.json() : null)),
    fetch('./assets/geodata/dgm1-terrain.bin').then((r) => (r.ok ? r.arrayBuffer() : null)),
    fetch('./assets/geodata/site-nature.json').then((r) => (r.ok ? r.json() : null)),
  ]);

  if (metaRes.status === 'fulfilled' && metaRes.value && binRes.status === 'fulfilled' && binRes.value) {
    dgmMeta = metaRes.value;
    dgmGrid = new Float32Array(binRes.value);
  }
  if (natureRes.status === 'fulfilled' && natureRes.value) {
    natureData = natureRes.value;
  }

  const gridW = dgmMeta?.width || 256;
  const gridH = dgmMeta?.height || 256;
  const fallbackDatum = fallbackRawHeight(TOWER_POSITION.x, TOWER_POSITION.z);

  function sampleRawDgm(worldX, worldZ) {
    if (!dgmGrid) {
      return fallbackRawHeight(worldX, worldZ) - fallbackDatum;
    }
    const u = THREE.MathUtils.clamp(worldX / GROUND_WIDTH + 0.5, 0, 1);
    const v = THREE.MathUtils.clamp(worldZ / GROUND_DEPTH + 0.5, 0, 1);
    const fx = u * (gridW - 1);
    const fy = v * (gridH - 1);
    const x0 = Math.min(gridW - 2, Math.floor(fx));
    const y0 = Math.min(gridH - 2, Math.floor(fy));
    const dx = fx - x0;
    const dy = fy - y0;
    const h00 = dgmGrid[y0 * gridW + x0];
    const h10 = dgmGrid[y0 * gridW + x0 + 1];
    const h01 = dgmGrid[(y0 + 1) * gridW + x0];
    const h11 = dgmGrid[(y0 + 1) * gridW + x0 + 1];
    return (h00 * (1 - dx) + h10 * dx) * (1 - dy) + (h01 * (1 - dx) + h11 * dx) * dy;
  }

  const towerDgmDatum = sampleRawDgm(TOWER_POSITION.x, TOWER_POSITION.z);

  // Authoritative surveyed terrain height (m relative to tower base = 0.0).
  // Only flattens the immediate 4.5..11.5 m plinth right under the tower so the real
  // grassy embankment slope in front of the tower & down beside the hotel remains authentic.
  function sampleTerrainHeight(worldX, worldZ) {
    const distTower = Math.hypot(worldX - TOWER_POSITION.x, worldZ - TOWER_POSITION.z);
    const padBlend = THREE.MathUtils.smoothstep(distTower, 4.5, 11.5);
    return (sampleRawDgm(worldX, worldZ) - towerDgmDatum) * padBlend;
  }

  function terrainAtTowerLocal(localX, localZ) {
    const wx = TOWER_POSITION.x + localX * Math.cos(TOWER_ROTATION) + localZ * Math.sin(TOWER_ROTATION);
    const wz = TOWER_POSITION.z - localX * Math.sin(TOWER_ROTATION) + localZ * Math.cos(TOWER_ROTATION);
    return sampleTerrainHeight(wx, wz);
  }

  function terrainAtTrackLocal(localX, localZ) {
    const wx = TOWER_POSITION.x + localX * Math.cos(TRACK_ROTATION) + localZ * Math.sin(TRACK_ROTATION);
    const wz = TOWER_POSITION.z - localX * Math.sin(TRACK_ROTATION) + localZ * Math.cos(TRACK_ROTATION);
    return sampleTerrainHeight(wx, wz);
  }

  // 2. Load textures — prefer crisp 3200x2808 official 2025 HD DOP10 orthophoto
  const texLoader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.getMaxAnisotropy ? renderer.getMaxAnisotropy() : 8);

  const loadTex = (url, isColor = true, onLoad = null, fallbackUrl = null) => {
    const t = texLoader.load(
      url,
      (loaded) => {
        if (isColor) loaded.colorSpace = THREE.SRGBColorSpace;
        loaded.anisotropy = maxAniso;
        if (onLoad) onLoad(loaded);
      },
      undefined,
      () => {
        if (fallbackUrl) {
          texLoader.load(fallbackUrl, (fb) => {
            t.image = fb.image;
            t.needsUpdate = true;
            if (onLoad) onLoad(t);
          });
        } else if (onLoad) {
          onLoad(null);
        }
      }
    );
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    return t;
  };

  const orthoTex = loadTex(
    './assets/geodata/site-orthophoto-2025-hd.jpg',
    true,
    () => {
      if (onOrthophotoLoaded) onOrthophotoLoaded(true);
    },
    './assets/reference/site-orthophoto-2025.jpg'
  );
  const detailTex = loadTex('./assets/reference/tower-orthophoto-2025-detail.jpg', true);
  const surfaceMaskTex = loadTex('./assets/geodata/site-surface-mask.png', false);
  const trackGrassTex = loadTex('./assets/textures/racecourse-grass.jpg', true);
  trackGrassTex.wrapS = trackGrassTex.wrapT = THREE.RepeatWrapping;

  const uWetness = uniform(0.25);
  const uRainStrength = uniform(0.0);
  const uDaylight = uniform(0.2);
  const uWindVec = uniform(new THREE.Vector2(1, 0));
  const uWindSpeed = uniform(0.5);

  const hash2 = Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
  const vnoise = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
    return mix(
      mix(hash2(i), hash2(i.add(vec2(1, 0))), u.x),
      mix(hash2(i.add(vec2(0, 1))), hash2(i.add(vec2(1, 1))), u.x),
      u.y
    );
  });

  function makeTerrainGeometry(width, depth, segX, segZ, centerX = 0, centerZ = 0, yOffset = 0) {
    const geom = new THREE.PlaneGeometry(width, depth, segX, segZ);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const wx = centerX + pos.getX(i);
      const wz = centerZ - pos.getY(i);
      pos.setZ(i, sampleTerrainHeight(wx, wz) + yOffset);
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    return geom;
  }

  // Exact stadium-oval radial distance directly inside TSL so the curved 1.8 km turf track,
  // tan Sandbahn service lane, and rewilded infield blend seamlessly into the real 2025 DOP10!
  const cosTr = Math.cos(-TRACK_ROTATION);
  const sinTr = Math.sin(-TRACK_ROTATION);

  const evalOvalRadial = Fn(() => {
    const rx = positionWorld.x.sub(TOWER_POSITION.x);
    const rz = positionWorld.z.sub(TOWER_POSITION.z);
    const tx = rx.mul(cosTr).add(rz.mul(sinTr));
    const tz = rx.mul(-sinTr).add(rz.mul(cosTr));
    const dx = max(float(0.0), abs(tx.sub(OVAL_SPEC.cx)).sub(OVAL_SPEC.straightHalf));
    const dz = tz.sub(OVAL_SPEC.cz);
    return length(vec2(dx, dz));
  });

  // 3. Reality-Grounded Multi-Biome PBR Terrain Material (TSL)
  function createTerrainMaterial(baseOrthoTex, isDetail = false) {
    const mat = new THREE.MeshStandardNodeMaterial({
      metalness: 0.0,
      roughness: 0.92,
    });

    const worldSiteUv = Fn(() =>
      vec2(
        positionWorld.x.div(GROUND_WIDTH).add(0.5),
        float(1.0).sub(positionWorld.z.div(GROUND_DEPTH).add(0.5))
      ).clamp(0.001, 0.999)
    );

    const microDetail = Fn(() => {
      const broad = vnoise(positionWorld.xz.mul(0.24));
      const med = vnoise(positionWorld.xz.mul(1.35));
      const fine = vnoise(positionWorld.xz.mul(6.5));
      return broad.mul(0.45).add(med.mul(0.35)).add(fine.mul(0.2));
    });

    const puddleAmount = Fn(() => {
      const mask = texture(surfaceMaskTex, worldSiteUv());
      const basin = mask.r;
      const noisePatch = vnoise(positionWorld.xz.mul(0.14));
      const poolRaw = basin.mul(0.72).add(noisePatch.mul(0.32));
      const wetGate = smoothstep(0.26, 0.92, uWetness);
      return smoothstep(0.58, 0.82, poolRaw.mul(wetGate.mul(0.85).add(0.35))).mul(wetGate);
    });

    mat.colorNode = Fn(() => {
      const orthoColor = texture(baseOrthoTex, uv()).rgb;
      const mask = texture(surfaceMaskTex, worldSiteUv());
      const turfMask = mask.g;
      const hardMask = mask.b;
      const micro = microDetail();
      const grassTile = texture(trackGrassTex, positionWorld.xz.mul(0.11)).rgb;

      const dist = length(positionWorld.sub(cameraPosition));
      const closeFactor = smoothstep(95.0, 10.0, dist);

      // Curved oval bands: mown racecourse turf ring vs tan Sandbahn service track
      const rOval = evalOvalRadial();
      const onTurfOval =
        smoothstep(OVAL_SPEC.rInner - 1.5, OVAL_SPEC.rInner + 1.5, rOval)
          .mul(smoothstep(OVAL_SPEC.rOuter + 1.5, OVAL_SPEC.rOuter - 1.5, rOval));
      const onSandLane =
        smoothstep(OVAL_SPEC.rOuter - 0.8, OVAL_SPEC.rOuter + 0.8, rOval)
          .mul(smoothstep(OVAL_SPEC.rSandOuter + 1.2, OVAL_SPEC.rSandOuter - 1.2, rOval));

      // Preserve the authentic 2025 Bremen DOP10 palette (lush western green + golden-ochre eastern meadow + real roads)
      let col = orthoColor.mul(isDetail ? 0.84 : 0.82);

      // Close-up micro-turf texture modulated by real DOP10 hue (no fake uniform neon green!)
      const naturalTurf = col.mul(mix(vec3(0.76, 0.84, 0.68), grassTile.mul(1.65), 0.45));
      col = mix(col, naturalTurf, turfMask.mul(closeFactor.mul(0.8).add(0.12)));

      // Subtle mown racecourse stripe enhancement strictly along the curved 1.8 km oval
      const mowStripe = sin(rOval.mul(1.25)).mul(0.045).add(1.0);
      const ovalTurfCol = mix(col, grassTile.mul(vec3(0.7, 0.86, 0.54)).mul(mowStripe), 0.34);
      col = mix(col, ovalTurfCol, onTurfOval.mul(float(1.0).sub(hardMask.mul(0.85))));

      // Authentic compacted sandy-gravel service lane (Sandbahn) in linear color space (warm tan-ochre clay/sand)
      const sandGrain = vec3(0.22, 0.165, 0.105).mul(mix(0.8, 1.22, micro));
      col = mix(col, mix(col, sandGrain, 0.62), onSandLane.mul(closeFactor.mul(0.55).add(0.35)));

      // Crisp mineral grain on real roads, parking lots & S-curved gravel trail
      const hardGrain = col.mul(mix(0.86, 1.12, micro));
      col = mix(col, hardGrain, hardMask.mul(closeFactor).mul(0.75));

      // Wet darkening & reflective rainwater puddles in real DGM1 basins
      col = col.mul(mix(float(1.0), float(0.58), uWetness.mul(0.8)));
      const puddle = puddleAmount();
      col = mix(col, vec3(0.04, 0.06, 0.07), puddle.mul(0.72));
      return col;
    })();

    mat.roughnessNode = Fn(() => {
      const mask = texture(surfaceMaskTex, worldSiteUv());
      const micro = microDetail();
      const puddle = puddleAmount();
      const baseRough = mix(0.95, 0.78, mask.b).add(micro.sub(0.5).mul(0.12));
      const wetRough = mix(baseRough, float(0.44), uWetness.mul(0.7));
      const ripple = sin(length(fract(positionWorld.xz.mul(1.8)).sub(0.5)).mul(28.0).sub(time.mul(9.0)))
        .mul(0.5)
        .add(0.5);
      const puddleRough = float(0.045).add(ripple.mul(uRainStrength).mul(0.055));
      return clamp(mix(wetRough, puddleRough, puddle), 0.03, 0.98);
    })();

    mat.metalnessNode = Fn(() => puddleAmount().mul(0.18))();
    return mat;
  }

  // Main 1.14 km x 1.00 km Bremen DGM1 terrain mesh (high subdivision for crisp ditches & banks)
  const groundMat = createTerrainMaterial(orthoTex, false);
  const groundMesh = new THREE.Mesh(makeTerrainGeometry(GROUND_WIDTH, GROUND_DEPTH, 256, 224, 0, 0, -0.02), groundMat);
  groundMesh.name = 'Bremen DGM1 1m LiDAR terrain';
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.receiveShadow = true;
  scene.add(groundMesh);

  // Seamless high-res DOP10 detail inset around tower, grandstand, hotel & paddock (feathered edges!)
  const detailMat = createTerrainMaterial(detailTex, true);
  detailMat.transparent = true;
  detailMat.opacityNode = Fn(() => {
    const u = uv();
    const fx = smoothstep(0.0, 0.08, u.x).mul(smoothstep(1.0, 0.92, u.x));
    const fy = smoothstep(0.0, 0.08, u.y).mul(smoothstep(1.0, 0.92, u.y));
    return fx.mul(fy);
  })();
  const detailMesh = new THREE.Mesh(
    makeTerrainGeometry(DETAIL_WIDTH, DETAIL_DEPTH, 128, 96, DETAIL_CENTER.x, DETAIL_CENTER.z, 0.004),
    detailMat
  );
  detailMesh.name = 'High-resolution DOP10 tower precinct';
  detailMesh.rotation.x = -Math.PI / 2;
  detailMesh.position.set(DETAIL_CENTER.x, 0, DETAIL_CENTER.z);
  detailMesh.receiveShadow = true;
  scene.add(detailMesh);

  // 4. Full 1.8 km Curved White Racecourse Rails (inner oval + outer oval + Sandbahn boundary)
  const racecourseGroup = new THREE.Group();
  racecourseGroup.name = 'Full 1.8 km Galopprennbahn curved race rails';
  racecourseGroup.position.copy(TOWER_POSITION);
  racecourseGroup.rotation.y = TRACK_ROTATION;
  scene.add(racecourseGroup);

  const railSegments = [];
  const railPosts = [];

  function addCurvedRailLoop(points, isClosed = true, gapTest = null) {
    const count = isClosed ? points.length : points.length - 1;
    for (let i = 0; i < count; i++) {
      const [x0, z0] = points[i];
      const [x1, z1] = points[(i + 1) % points.length];
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      if (gapTest && gapTest(mx, mz)) continue;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.2) continue;
      const y0 = terrainAtTrackLocal(x0, z0);
      const y1 = terrainAtTrackLocal(x1, z1);
      const ym = (y0 + y1) * 0.5;
      const yaw = -Math.atan2(dz, dx);
      const pitch = Math.atan2(y1 - y0, segLen);
      railSegments.push({ x: mx, y: ym + 0.68, z: mz, len: segLen + 0.08, yaw, pitch, scaleY: 1.0 });
      railSegments.push({ x: mx, y: ym + 1.02, z: mz, len: segLen + 0.08, yaw, pitch, scaleY: 0.72 });
      railPosts.push({ x: x0, y: y0 + 0.58, z: z0, yaw });
    }
  }

  // Leave a clean walkway gap where the real public S-path crosses the south straight (~trackX 245..268)
  const pathCrossingGap = (tx, tz) => tz > -54 && tz < -16 && tx > 246 && tx < 268;
  addCurvedRailLoop(sampleOvalLoop(OVAL_SPEC.rOuter, 5.2), true, pathCrossingGap);
  addCurvedRailLoop(sampleOvalLoop(OVAL_SPEC.rInner, 5.2), true, pathCrossingGap);

  // Outer wooden boundary rail separating the tower/grandstand lawn from the Sandbahn service track
  const sandBoundaryPts = [];
  for (let x = -95; x <= 238; x += 5.5) {
    sandBoundaryPts.push([x, OVAL_SPEC.cz + OVAL_SPEC.rSandOuter]);
  }
  addCurvedRailLoop(sandBoundaryPts, false, null);

  const railMat = new THREE.MeshStandardNodeMaterial({
    color: 0xe4e5dc,
    roughness: 0.74,
    metalness: 0.04,
  });
  const dummy = new THREE.Object3D();
  const railBarMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.095, 0.085), railMat, railSegments.length);
  railBarMesh.castShadow = true;
  railBarMesh.receiveShadow = true;
  railSegments.forEach((r, i) => {
    dummy.position.set(r.x, r.y, r.z);
    dummy.rotation.order = 'YXZ';
    dummy.rotation.set(0, r.yaw, r.pitch);
    dummy.scale.set(r.len, r.scaleY, 1);
    dummy.updateMatrix();
    railBarMesh.setMatrixAt(i, dummy.matrix);
  });
  railBarMesh.instanceMatrix.needsUpdate = true;
  racecourseGroup.add(railBarMesh);

  const railPostMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1.18, 0.1), railMat, railPosts.length);
  railPostMesh.castShadow = true;
  railPostMesh.receiveShadow = true;
  railPosts.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    railPostMesh.setMatrixAt(i, dummy.matrix);
  });
  railPostMesh.instanceMatrix.needsUpdate = true;
  racecourseGroup.add(railPostMesh);

  // 5. Real Galopprennbahn OSM Water Ponds (clipped in-bounds, reflective wind-rippled TSL water)
  const waterGroup = new THREE.Group();
  waterGroup.name = 'Georeferenced Galopprennbahn ponds';
  scene.add(waterGroup);

  const waterMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x162621,
    roughness: 0.06,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    transparent: true,
    opacity: 0.93,
  });

  waterMat.colorNode = Fn(() => {
    const wuv = positionWorld.xz.mul(0.22).add(uWindVec.mul(time.mul(uWindSpeed.mul(0.35))));
    const w1 = sin(wuv.x.mul(3.4).add(wuv.y.mul(2.1)).add(time.mul(1.8)));
    const w2 = cos(wuv.x.mul(-2.7).add(wuv.y.mul(4.3)).sub(time.mul(1.4)));
    const ripple = w1.add(w2).mul(0.5);

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(float(1.0).sub(max(viewDir.y, 0.0)), 4.0);
    const deepTint = vec3(0.05, 0.09, 0.075).mul(mix(0.45, 1.1, uDaylight));
    const skyReflect = vec3(0.32, 0.42, 0.48).mul(mix(0.28, 1.08, uDaylight));
    return mix(deepTint, skyReflect, clamp(fresnel.mul(0.78).add(0.12), 0.0, 0.92)).add(ripple.mul(0.018));
  })();

  waterMat.roughnessNode = Fn(() => {
    const wuv = positionWorld.xz.mul(0.65).add(uWindVec.mul(time.mul(0.45)));
    const chop = sin(wuv.x.mul(5.0).add(time.mul(2.4))).mul(cos(wuv.y.mul(4.5).sub(time.mul(2.0))));
    return clamp(
      float(0.055).add(uWindSpeed.mul(0.04)).add(uRainStrength.mul(0.07)).add(chop.mul(0.025)),
      0.03,
      0.28
    );
  })();

  if (natureData?.water?.length) {
    for (const pond of natureData.water) {
      const pts = pond.points;
      if (!pts || pts.length < 3) continue;
      let minH = Infinity;
      for (const [wx, wz] of pts) {
        const h = sampleTerrainHeight(wx, wz);
        if (h < minH) minH = h;
      }
      const waterY = minH + 0.16;
      const shape = new THREE.Shape();
      pts.forEach(([wx, wz], idx) => (idx === 0 ? shape.moveTo(wx, -wz) : shape.lineTo(wx, -wz)));
      shape.closePath();
      const geom = new THREE.ShapeGeometry(shape, 4);
      geom.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geom, waterMat);
      mesh.position.y = waterY;
      mesh.receiveShadow = true;
      waterGroup.add(mesh);
    }
  }

  // Subtle surveyed site datum rim
  const rimEdge = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(GROUND_WIDTH, 1.0, GROUND_DEPTH)),
    new THREE.LineBasicMaterial({ color: 0x6f7f76, transparent: true, opacity: 0.2 })
  );
  rimEdge.position.y = -0.6;
  scene.add(rimEdge);

  function updateFromWeather(state) {
    uWetness.value = state.wetness;
    uRainStrength.value = state.rainStrength;
    uDaylight.value = state.daylight;
    uWindVec.value.copy(state.windVector);
    uWindSpeed.value = state.windStrength;
  }

  return {
    dgmMeta,
    dgmGrid,
    natureData,
    groundMesh,
    detailMesh,
    racecourseGroup,
    waterGroup,
    sampleTerrainHeight,
    terrainAtTowerLocal,
    terrainAtTrackLocal,
    updateFromWeather,
  };
}
