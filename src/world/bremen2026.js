import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
  seededRandom,
} from '../config/site.js';
import { loadCachedGltf, cloneStaticGltf, createInstancedGltfGroup } from './gltfAssets.js';

/**
 * Modern 2026 Bremen vehicles, live Ludwig-Roselius-Allee traffic, animated
 * BSAG Mercedes-Benz eCitaro G (Line 25), EV hyperchargers, bicycles, e-bikes,
 * Lastenräder (cargo bikes), scooters, BSAG digital transit display, DHL Packstation,
 * and rooftop PV arrays.
 *
 * Uses real, textured, Draco-compressed GLB 3D models (`assets/models/bremen2026/*.glb`)
 * for every car, BSAG eCitaro G bus, DHL Packstation, EV charger, bicycle, e-bike,
 * cargo bike, and scooter — paired with authentic Bremen EU license plates (`HB · ...E`)
 * and dusk-reactive LED lights.
 */

const MODEL_URLS = {
  eqs: './assets/models/bremen2026/car_mercedes_eqs.glb',
  etron: './assets/models/bremen2026/car_audi_etron_gt.glb',
  q3: './assets/models/bremen2026/car_audi_q3.glb',
  m4: './assets/models/bremen2026/car_bmw_m4.glb',
  tesla: './assets/models/bremen2026/car_tesla_x.glb',
  bus_bsag: './assets/models/bremen2026/bus_bsag.glb',
  dhl_packstation: './assets/models/bremen2026/dhl_packstation.glb',
  ev_charger: './assets/models/bremen2026/ev_charger.glb',
  bike_city: './assets/models/bremen2026/bike_city.glb',
  bike_ebike: './assets/models/bremen2026/bike_ebike.glb',
  bike_cargo: './assets/models/bremen2026/bike_cargo.glb',
  escooter: './assets/models/bremen2026/escooter.glb',
};

const QUALITY_TIERS = {
  balanced: { cullDist: 145, shadowDist: 0 },
  high: { cullDist: 210, shadowDist: 55 },
  ultra: { cullDist: 300, shadowDist: 105 },
};

const BUS_WHEEL_NAMES = [
  'BusWheel_FL',
  'BusWheel_FR',
  'BusWheel_ML',
  'BusWheel_MR',
  'BusWheel_RL',
  'BusWheel_RR',
];

const VEHICLE_LABELS = {
  eqs: 'Mercedes-Benz EQS (2026 Electric, Werk Bremen Lineage)',
  etron: 'Audi e-tron GT quattro (2026 Electric)',
  q3: 'Audi RS Q3 Sportback',
  m4: 'BMW M4 Competition',
  tesla: 'Tesla Model X (Electric SUV)',
};

const cosTw = Math.cos(TOWER_ROTATION);
const sinTw = Math.sin(TOWER_ROTATION);
function towerToWorld(lx, lz) {
  return [
    TOWER_POSITION.x + lx * cosTw + lz * sinTw,
    TOWER_POSITION.z - lx * sinTw + lz * cosTw,
  ];
}

/** Generate a crisp German EU Bremen license plate texture (`HB · XX 2026E`). */
function createBremenPlateTexture(codeText = 'HB · EQ 2026E') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f3f4ef';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#1a1e22';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 60);
  // EU blue left strip with 'D'
  ctx.fillStyle = '#0e4296';
  ctx.fillRect(4, 4, 30, 56);
  ctx.fillStyle = '#f6d136';
  ctx.beginPath();
  ctx.arc(19, 20, 7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('D', 19, 44);
  // German FE-Schrift-inspired crisp plate text
  ctx.fillStyle = '#111518';
  ctx.font = 'bold 26px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(codeText, 144, 34);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Generate a glowing amber LED transit destination display texture. */
function createLedDisplayTexture(lines, width = 512, height = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#090b0c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ffb838';
  ctx.shadowColor = '#ff9818';
  ctx.shadowBlur = 10;
  ctx.textBaseline = 'middle';
  if (lines.length === 1) {
    ctx.font = 'bold 54px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(lines[0], width * 0.5, height * 0.52);
  } else {
    const rowH = height / (lines.length + 0.5);
    ctx.font = `bold ${Math.round(rowH * 0.62)}px monospace`;
    ctx.textAlign = 'left';
    lines.forEach((line, i) => {
      ctx.fillText(line, 18, rowH * (i + 0.78));
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Sample a polyline spline at arc-length distance `s` (returns { x, z, yaw }). */
function buildPolylineSampler(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const totalLen = cum[cum.length - 1] || 1;
  function sample(dist) {
    const d = ((dist % totalLen) + totalLen) % totalLen;
    let lo = 0;
    let hi = cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
    const t = (d - cum[lo]) / segLen;
    const p0 = points[lo];
    const p1 = points[lo + 1];
    const x = p0[0] + (p1[0] - p0[0]) * t;
    const z = p0[1] + (p1[1] - p0[1]) * t;
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    // +Z forward convention -> yaw = atan2(dx, dz)
    const yaw = Math.atan2(dx, dz);
    return { x, z, yaw };
  }
  return { totalLen, sample };
}

/** Find the closest point on one or more 2D polylines to `(px, pz)`. */
function closestPointOnPolylines(polylines, px, pz) {
  let bestX = -40;
  let bestZ = 215;
  let bestD2 = Infinity;
  for (const pts of polylines) {
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0];
      const az = pts[i][1];
      const bx = pts[i + 1][0];
      const bz = pts[i + 1][1];
      const abx = bx - ax;
      const abz = bz - az;
      const lenSq = abx * abx + abz * abz;
      let t = lenSq > 1e-6 ? ((px - ax) * abx + (pz - az) * abz) / lenSq : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const cx = ax + abx * t;
      const cz = az + abz * t;
      const dx = px - cx;
      const dz = pz - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestX = cx;
        bestZ = cz;
      }
    }
  }
  return { x: bestX, z: bestZ };
}

export function createBremen2026System(scene, terrainSystem, natureData = null, options = {}) {
  const { deferAssets = false, qualityTier: initialQualityTier = 'high' } = options;

  const root = new THREE.Group();
  root.name = 'Modern 2026 Bremen vehicles, traffic & streetscape';
  scene.add(root);

  const sampleH = (x, z) => terrainSystem.sampleTerrainHeight(x, z);

  // Quality tier & LOD state
  let qualityTier = QUALITY_TIERS[initialQualityTier] ? initialQualityTier : 'high';
  let parkedCheckTimer = Infinity; // force evaluation on first camera update
  let visibleParkedCount = 0;
  let culledParkedCount = 0;
  const lodStats = { visibleVehicles: 0, culledVehicles: 0 };

  // Deferred GLB asset hydration queue (batch 0: cars, batch 1: hero props, batch 2: bikes/scooters)
  const pendingLoads = [];
  let hydrated = !deferAssets;
  let hydrationPromise = null;

  function enqueueAssetLoad(batch, loaderFn) {
    if (!deferAssets || hydrated) {
      return loaderFn();
    }
    pendingLoads.push({ batch, run: loaderFn });
    return null;
  }

  function hydrateAssets() {
    if (hydrationPromise) return hydrationPromise;
    if (hydrated) {
      hydrationPromise = Promise.resolve();
      return hydrationPromise;
    }
    hydrated = true;
    const queued = pendingLoads.splice(0, pendingLoads.length);
    const batch0 = queued.filter((q) => q.batch === 0);
    const batch1 = queued.filter((q) => q.batch === 1);
    const batch2 = queued.filter((q) => q.batch >= 2);

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const runBatch = (items) => Promise.allSettled(items.map((item) => item.run()));

    hydrationPromise = (async () => {
      const p0 = runBatch(batch0);
      const p1 = batch1.length > 0 ? delay(250).then(() => runBatch(batch1)) : Promise.resolve();
      const p2 = batch2.length > 0 ? delay(500).then(() => runBatch(batch2)) : Promise.resolve();
      await Promise.all([p0, p1, p2]);
    })();

    return hydrationPromise;
  }

  /** Collect shadow-casting meshes from a loaded GLB clone and sync current castShadow state. */
  function attachShadowMeshes(entry, clone) {
    const meshes = [];
    clone.traverse((obj) => {
      if (obj.isMesh) {
        meshes.push(obj);
        obj.castShadow = entry.castingShadow;
      }
    });
    entry.shadowMeshes = meshes;
  }

  /** Toggle castShadow on an entry's meshes only when the boolean actually flips. */
  function syncEntryCastShadow(entry, shouldCast) {
    if (entry.castingShadow === shouldCast) return;
    entry.castingShadow = shouldCast;
    const meshes = entry.shadowMeshes;
    if (!meshes) return;
    for (let i = 0; i < meshes.length; i++) {
      meshes[i].castShadow = shouldCast;
    }
  }

  // Shared PBR materials for signage, bus, contact shadows & dusk-reactive LED strips
  const alloyMat = new THREE.MeshStandardNodeMaterial({ color: 0xc8cfd4, roughness: 0.24, metalness: 0.84 });
  const headlightMat = new THREE.MeshStandardNodeMaterial({
    color: 0xf4f8ff,
    emissive: 0xeaf4ff,
    emissiveIntensity: 0.45,
    roughness: 0.12,
  });
  const taillightMat = new THREE.MeshStandardNodeMaterial({
    color: 0xb81818,
    emissive: 0xff2218,
    emissiveIntensity: 0.55,
    roughness: 0.18,
  });
  const amberLedMat = new THREE.MeshStandardNodeMaterial({
    color: 0xffb830,
    emissive: 0xff9a14,
    emissiveIntensity: 0.9,
    roughness: 0.28,
  });
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x050806,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  // Shared Bremen EU plate pool
  const plateCodes = [
    'HB · EQ 2026E',
    'HB · MB 418E',
    'HB · AU 704E',
    'HB · BZ 1899E',
    'HB · SV 1907E',
    'HB · BM 312E',
    'HB · TX 880E',
    'HB · HB 260E',
  ];
  const plateMats = plateCodes.map(
    (code) => new THREE.MeshStandardNodeMaterial({ map: createBremenPlateTexture(code), roughness: 0.36, metalness: 0.08 })
  );
  const plateGeo = new THREE.PlaneGeometry(0.52, 0.115);

  /**
   * Create an async-hydrated real GLB car anchor group (+Z forward, grounded at Y=0).
   * Fits authentic Bremen `HB · ...E` front/rear plates + soft contact shadow + optional
   * dusk-reactive LED headlights/taillights for moving traffic cars.
   */
  function createRealCarSlot(modelKey, plateIdx = 0, isMoving = false, shadowEntry = null) {
    const g = new THREE.Group();
    g.name = VEHICLE_LABELS[modelKey] || '2026 Bremen Vehicle';

    enqueueAssetLoad(0, () =>
      loadCachedGltf(MODEL_URLS[modelKey] || MODEL_URLS.eqs)
        .then((gltf) => {
          const clone = cloneStaticGltf(gltf);
          g.add(clone);
          if (shadowEntry) {
            attachShadowMeshes(shadowEntry, clone);
          } else if (QUALITY_TIERS[qualityTier].shadowDist <= 0) {
            clone.traverse((o) => {
              if (o.isMesh) o.castShadow = false;
            });
          }

          const box = gltf.userData.bbox;
          const size = gltf.userData.size;
          const halfW = Math.max(0.85, size.x * 0.5);
          const minZ = box.min.z;
          const maxZ = box.max.z;

          // Ground contact shadow beneath real car tires
          const shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(size.x + 0.36, size.z + 0.28),
            shadowMat
          );
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.y = 0.03;
          g.add(shadow);

          // Authentic Bremen EU License Plates fitted flush at bumper noses
          const pMat = plateMats[plateIdx % plateMats.length];
          const plateY = Math.max(0.36, Math.min(0.58, size.y * 0.32));
          const pFront = new THREE.Mesh(plateGeo, pMat);
          pFront.position.set(0, plateY, maxZ + 0.015);
          g.add(pFront);
          const pRear = new THREE.Mesh(plateGeo, pMat);
          pRear.rotation.y = Math.PI;
          pRear.position.set(0, plateY + 0.06, minZ - 0.015);
          g.add(pRear);

          // Dusk-reactive LED headlamp & taillamp glow dots on cruising traffic vehicles
          if (isMoving) {
            const hlY = size.y * 0.48;
            const tlY = size.y * 0.54;
            for (const sx of [-1, 1]) {
              const hl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.06), headlightMat);
              hl.position.set(sx * (halfW * 0.68), hlY, maxZ - 0.06);
              g.add(hl);
              const tl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.06), taillightMat);
              tl.position.set(sx * (halfW * 0.66), tlY, minZ + 0.05);
              g.add(tl);
            }
          }
        })
        .catch(() => {})
    );

    return g;
  }

  /** Helper to mount a real static GLB prop into a positioned anchor group. */
  function createRealPropSlot(
    urlKey,
    { shadowW = 0, shadowL = 0, batch = 2, groundFlush = false, castShadow = false } = {}
  ) {
    const g = new THREE.Group();
    enqueueAssetLoad(batch, () =>
      loadCachedGltf(MODEL_URLS[urlKey])
        .then((gltf) => {
          const clone = cloneStaticGltf(gltf);
          if (!castShadow) {
            clone.traverse((o) => {
              if (o.isMesh) o.castShadow = false;
            });
          }
          const box = gltf.userData.bbox;
          const size = gltf.userData.size;
          if (groundFlush && box && Number.isFinite(box.min.y)) {
            clone.position.y -= box.min.y;
          }
          g.add(clone);
          if (shadowW > 0 && shadowL > 0) {
            const shadow = new THREE.Mesh(new THREE.PlaneGeometry(shadowW, shadowL), shadowMat);
            shadow.rotation.x = -Math.PI / 2;
            shadow.position.y = 0.025;
            g.add(shadow);
          } else if (groundFlush && size) {
            const shadow = new THREE.Mesh(
              new THREE.PlaneGeometry(size.x + 0.35, size.z + 0.35),
              shadowMat
            );
            shadow.rotation.x = -Math.PI / 2;
            shadow.position.y = 0.025;
            g.add(shadow);
          }
        })
        .catch(() => {})
    );
    return g;
  }

  // =========================================================================
  // 1. PARKED 2026 BREMEN CAR FLEET (ATLANTIC Hotel + East Event Plaza!)
  // =========================================================================
  const modernFleetPool = [
    'eqs',    // Mercedes-Benz EQS (Electric flagship)
    'tesla',  // Pearl White Tesla Model X
    'q3',     // Metallic Blue Audi RS Q3 Sportback
    'etron',  // Obsidian Black Audi e-tron GT quattro
    'm4',     // Matte Anthracite BMW M4 Competition
    'eqs',
    'q3',
    'tesla',
    'm4',
    'etron',
  ];

  const parkedSpecs = [];
  // ATLANTIC Hotel South Car Park — Row 1 (including 4 EV Hypercharger bays at i=0..3!)
  for (let i = 0; i < 9; i++) {
    const [wx, wz] = towerToWorld(-48 + i * 3.25, 44);
    parkedSpecs.push({ wx, wz, yaw: TOWER_ROTATION + Math.PI * 0.46, idx: i });
  }
  // ATLANTIC Hotel South Car Park — Row 2
  for (let i = 0; i < 7; i++) {
    const [wx, wz] = towerToWorld(-46 + i * 3.3, 57.5);
    parkedSpecs.push({ wx, wz, yaw: TOWER_ROTATION - Math.PI * 0.54, idx: i + 9 });
  }
  // ATLANTIC Hotel Arrival Drop-off (2 flagship EVs right out front!)
  {
    const [wx1, wz1] = towerToWorld(-24, 24.5);
    const [wx2, wz2] = towerToWorld(-31, 25.0);
    parkedSpecs.push({ wx: wx1, wz: wz1, yaw: TOWER_ROTATION + Math.PI * 0.5, idx: 3 }); // Audi e-tron GT
    parkedSpecs.push({ wx: wx2, wz: wz2, yaw: TOWER_ROTATION + Math.PI * 0.5, idx: 0 }); // Mercedes-Benz EQS
  }
  // East Event Plaza lot
  for (let i = 0; i < 6; i++) {
    const [wx, wz] = towerToWorld(117 + i * 3.3, 33.5);
    parkedSpecs.push({ wx, wz, yaw: TOWER_ROTATION + Math.PI * 0.5, idx: i + 16 });
  }

  const staticColliders = [];
  const parkedEntries = [];
  const parkedByModel = new Map();
  const parkedInstancedGroups = [];
  const parkedFleetRoot = new THREE.Group();
  parkedFleetRoot.name = 'Instanced 2026 Parked Bremen Fleet';
  root.add(parkedFleetRoot);

  parkedSpecs.forEach((p, idx) => {
    const wy = sampleH(p.wx, p.wz);
    const carYaw = p.yaw + (seededRandom(idx + 7, 3) - 0.5) * 0.05;
    staticColliders.push({
      x: p.wx,
      y: wy + 0.78,
      z: p.wz,
      sx: 2.02,
      sy: 1.56,
      sz: 4.58,
      yaw: p.yaw,
    });
    const modelKey = modernFleetPool[p.idx % modernFleetPool.length];
    const placement = { x: p.wx, y: wy + 0.08, z: p.wz, yaw: carYaw, idx };
    if (!parkedByModel.has(modelKey)) parkedByModel.set(modelKey, []);
    parkedByModel.get(modelKey).push(placement);
    parkedEntries.push({
      x: p.wx,
      y: wy + 0.08,
      z: p.wz,
      castingShadow: false,
      shadowMeshes: null,
    });
  });

  // Hydrate all 24 parked vehicles as 5 instanced GLB batches (collapses ~550 meshes -> ~90 InstancedMeshes!)
  const unitShadowPlaneGeo = new THREE.PlaneGeometry(1, 1);
  unitShadowPlaneGeo.rotateX(-Math.PI / 2);
  const instShadowDummy = new THREE.Object3D();

  for (const [modelKey, placements] of parkedByModel.entries()) {
    enqueueAssetLoad(0, () =>
      loadCachedGltf(MODEL_URLS[modelKey] || MODEL_URLS.eqs)
        .then((gltf) => {
          const castCarShadow = qualityTier === 'ultra';
          const instGroup = createInstancedGltfGroup(gltf, placements, {
            name: `Parked_${modelKey}_Instanced`,
            castShadow: castCarShadow,
            receiveShadow: true,
          });
          parkedFleetRoot.add(instGroup);
          parkedInstancedGroups.push(instGroup);

          // Single instanced contact shadow + Bremen EU front/rear plates for all instances of this model
          const box = gltf.userData.bbox;
          const size = gltf.userData.size;
          if (size && box) {
            const shadowInst = new THREE.InstancedMesh(unitShadowPlaneGeo, shadowMat, placements.length);
            const pMat = plateMats[placements[0].idx % plateMats.length];
            const plateInst = new THREE.InstancedMesh(plateGeo, pMat, placements.length * 2);
            const plateY = Math.max(0.36, Math.min(0.58, size.y * 0.32));
            const maxZ = box.max.z + 0.015;
            const minZ = box.min.z - 0.015;
            let pIdx = 0;

            for (let i = 0; i < placements.length; i++) {
              const pl = placements[i];
              instShadowDummy.position.set(pl.x, pl.y + 0.03, pl.z);
              instShadowDummy.rotation.set(0, pl.yaw, 0);
              instShadowDummy.scale.set(size.x + 0.36, 1, size.z + 0.28);
              instShadowDummy.updateMatrix();
              shadowInst.setMatrixAt(i, instShadowDummy.matrix);

              const sinY = Math.sin(pl.yaw);
              const cosY = Math.cos(pl.yaw);
              instShadowDummy.position.set(pl.x + sinY * maxZ, pl.y + plateY, pl.z + cosY * maxZ);
              instShadowDummy.rotation.set(0, pl.yaw, 0);
              instShadowDummy.scale.set(1, 1, 1);
              instShadowDummy.updateMatrix();
              plateInst.setMatrixAt(pIdx++, instShadowDummy.matrix);

              instShadowDummy.position.set(pl.x + sinY * minZ, pl.y + plateY + 0.06, pl.z + cosY * minZ);
              instShadowDummy.rotation.set(0, pl.yaw + Math.PI, 0);
              instShadowDummy.scale.set(1, 1, 1);
              instShadowDummy.updateMatrix();
              plateInst.setMatrixAt(pIdx++, instShadowDummy.matrix);
            }
            shadowInst.instanceMatrix.needsUpdate = true;
            plateInst.instanceMatrix.needsUpdate = true;
            parkedFleetRoot.add(shadowInst, plateInst);
          }
        })
        .catch(() => {})
    );
  }
  visibleParkedCount = parkedEntries.length;

  // =========================================================================
  // 2. swb / EnBW 2026 EV HYPERCHARGER STATIONS (Real EV Charger GLB!)
  // =========================================================================
  const chargerBodyMat = new THREE.MeshStandardNodeMaterial({ color: 0x1c2226, roughness: 0.36, metalness: 0.52 });
  const chargerAccentMat = new THREE.MeshStandardNodeMaterial({
    color: 0x19b86c,
    emissive: 0x19d47a,
    emissiveIntensity: 1.15,
    roughness: 0.22,
  });
  const evBayPaintMat = new THREE.MeshStandardNodeMaterial({
    color: 0x1c7849,
    roughness: 0.84,
    metalness: 0.02,
  });

  for (let i = 0; i < 4; i++) {
    const [bx, bz] = towerToWorld(-48 + i * 3.25, 44);
    const by = sampleH(bx, bz);
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 4.9), evBayPaintMat);
    bay.rotation.x = -Math.PI / 2;
    bay.rotation.z = -(TOWER_ROTATION + Math.PI * 0.46);
    bay.position.set(bx, by + 0.135, bz);
    bay.receiveShadow = true;
    root.add(bay);
  }

  // 2 Real 3D EV Hypercharger pedestals between bays (0-1 and 2-3) + protective steel bollards
  for (const offsetIdx of [0.5, 2.5]) {
    const [cx, cz] = towerToWorld(-48 + offsetIdx * 3.25, 40.6);
    const cy = sampleH(cx, cz);
    const cg = createRealPropSlot('ev_charger', { shadowW: 1.0, shadowL: 0.85, batch: 1, castShadow: true });
    cg.name = 'swb / EnBW 300kW EV Hypercharger';
    cg.position.set(cx, cy + 0.06, cz);
    cg.rotation.y = TOWER_ROTATION;
    // Subtle glowing green charging status LED strip & protective steel bollards
    const statusLed = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.06), chargerAccentMat);
    statusLed.position.set(0, 2.12, 0.28);
    cg.add(statusLed);
    for (const sx of [-0.62, 0.62]) {
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 8), alloyMat);
      bollard.position.set(sx, 0.39, 0.56);
      bollard.castShadow = true;
      cg.add(bollard);
    }
    root.add(cg);
    staticColliders.push({ x: cx, y: cy + 1.05, z: cz, sx: 1.5, sy: 2.1, sz: 1.15, yaw: TOWER_ROTATION });
  }

  // =========================================================================
  // 3. 2026 BSAG DIGITAL TRANSIT DISPLAY (DFI) + REAL BREMEN BIKES, E-BIKES,
  //    LASTENRÄDER (CARGO BIKES) & SCOOTERS!
  // =========================================================================
  {
    const dfiX = -100.2;
    const dfiZ = 197.8;
    const dfiY = sampleH(dfiX, dfiZ) + 0.10;
    const dfiG = new THREE.Group();
    dfiG.position.set(dfiX, dfiY, dfiZ);
    dfiG.rotation.y = 0.142;
    staticColliders.push({ x: dfiX, y: dfiY + 1.55, z: dfiZ, sx: 0.45, sy: 3.1, sz: 0.35, yaw: 0.142 });
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.36, 3.15, 0.18), chargerBodyMat);
    pylon.position.y = 1.58;
    pylon.castShadow = true;
    dfiG.add(pylon);
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.62, 0.16), chargerBodyMat);
    board.position.set(0.42, 2.72, 0);
    board.castShadow = true;
    dfiG.add(board);
    const dfiTex = createLedDisplayTexture(['25 Weidedamm   2 min', '25 Osterholz   6 min', 'BSAG · Rennplatz'], 512, 224);
    const dfiMat = new THREE.MeshStandardNodeMaterial({
      map: dfiTex,
      emissiveMap: dfiTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.25,
    });
    const screenF = new THREE.Mesh(new THREE.PlaneGeometry(1.08, 0.52), dfiMat);
    screenF.position.set(0.42, 2.72, 0.085);
    dfiG.add(screenF);
    const screenB = screenF.clone();
    screenB.rotation.y = Math.PI;
    screenB.position.z = -0.085;
    dfiG.add(screenB);
    root.add(dfiG);
  }

  // Place real 3D Bremen bicycles, e-bikes, wooden-bed cargo bikes & motor scooters at racks!
  const bikeClusters = [
    { lx: -3.5, lz: 23.5, yaw: TOWER_ROTATION, bikes: 4, cargo: true, scooters: 2, label: 'ATLANTIC Hotel Forecourt Bike Rack' },
    { lx: 22, lz: 16, yaw: TOWER_ROTATION + 0.1, bikes: 4, cargo: true, scooters: 1, label: 'Sattelplatz Bike Rack' },
    { wx: -109.5, wz: 196.2, yaw: 0.142, bikes: 3, cargo: false, scooters: 1, label: 'Rennplatz Bus 25 Stop Bike Rack' },
  ];
  const bikeRackPositions = [];
  const rackPropsByModel = new Map();
  const rackShadowPlacements = [];
  const hoopGeo = new THREE.TorusGeometry(0.38, 0.025, 6, 12, Math.PI);

  bikeClusters.forEach((cl, ci) => {
    const [cx, cz] = cl.wx !== undefined ? [cl.wx, cl.wz] : towerToWorld(cl.lx, cl.lz);
    bikeRackPositions.push({ x: cx, z: cz, yaw: cl.yaw, label: cl.label });
    const cy = sampleH(cx, cz) + 0.08;
    const cosY = Math.cos(cl.yaw);
    const sinY = Math.sin(cl.yaw);
    const toW = (lx, lz) => [cx + lx * cosY + lz * sinY, cz - lx * sinY + lz * cosY];

    const hoopInst = new THREE.InstancedMesh(hoopGeo, alloyMat, cl.bikes);
    for (let i = 0; i < cl.bikes; i++) {
      const [hx, hz] = toW(i * 1.18, 0);
      instShadowDummy.position.set(hx, cy + 0.42, hz);
      instShadowDummy.rotation.set(0, cl.yaw + Math.PI / 2, 0);
      instShadowDummy.scale.set(1, 1, 1);
      instShadowDummy.updateMatrix();
      hoopInst.setMatrixAt(i, instShadowDummy.matrix);

      const bikeKey = cl.cargo && i === 0
        ? 'bike_cargo'
        : (ci + i) % 2 === 0
          ? 'bike_ebike'
          : 'bike_city';
      const [bx, bz] = toW(i * 1.18 + 0.24, 0.05);
      const bYaw = cl.yaw + 0.08 * ((i % 2) ? 1 : -1);
      if (!rackPropsByModel.has(bikeKey)) rackPropsByModel.set(bikeKey, []);
      rackPropsByModel.get(bikeKey).push({ x: bx, y: cy, z: bz, yaw: bYaw });
      rackShadowPlacements.push({ x: bx, y: cy + 0.025, z: bz, yaw: bYaw, w: 0.72, l: bikeKey === 'bike_cargo' ? 2.25 : 1.75 });
    }
    hoopInst.instanceMatrix.needsUpdate = true;
    root.add(hoopInst);

    for (let s = 0; s < cl.scooters; s++) {
      const [sx, sz] = toW(cl.bikes * 1.18 + 0.85 + s * 1.15, 0.18);
      const sYaw = cl.yaw + 0.28 + s * 0.35;
      if (!rackPropsByModel.has('escooter')) rackPropsByModel.set('escooter', []);
      rackPropsByModel.get('escooter').push({ x: sx, y: cy, z: sz, yaw: sYaw });
      rackShadowPlacements.push({ x: sx, y: cy + 0.025, z: sz, yaw: sYaw, w: 0.85, l: 1.75 });
    }

    const rackSpan = cl.bikes * 1.18 + cl.scooters * 1.15 + 0.6;
    const midOff = rackSpan * 0.5 - 0.3;
    staticColliders.push({
      x: cx + midOff * Math.cos(cl.yaw),
      y: cy - 0.08 + 0.65,
      z: cz - midOff * Math.sin(cl.yaw),
      sx: rackSpan,
      sy: 1.25,
      sz: 1.75,
      yaw: cl.yaw,
    });
  });

  // Hydrate all parked rack bikes, cargo bikes & scooters as 4 instanced batches!
  if (rackShadowPlacements.length > 0) {
    const rackShadows = new THREE.InstancedMesh(unitShadowPlaneGeo, shadowMat, rackShadowPlacements.length);
    rackShadowPlacements.forEach((sp, i) => {
      instShadowDummy.position.set(sp.x, sp.y, sp.z);
      instShadowDummy.rotation.set(0, sp.yaw, 0);
      instShadowDummy.scale.set(sp.w, 1, sp.l);
      instShadowDummy.updateMatrix();
      rackShadows.setMatrixAt(i, instShadowDummy.matrix);
    });
    rackShadows.instanceMatrix.needsUpdate = true;
    root.add(rackShadows);
  }
  for (const [propKey, placements] of rackPropsByModel.entries()) {
    enqueueAssetLoad(2, () =>
      loadCachedGltf(MODEL_URLS[propKey])
        .then((gltf) => {
          const instGroup = createInstancedGltfGroup(gltf, placements, {
            name: `Parked_${propKey}_Instanced`,
            castShadow: false,
            receiveShadow: true,
          });
          root.add(instGroup);
        })
        .catch(() => {})
    );
  }

  // DHL Packstation 142 (Real Draco GLB, grounded flush on terrain at exact position & yaw)
  {
    const px = -12.5;
    const pz = 238.0;
    const py = sampleH(px, pz) + 0.06;
    const pg = createRealPropSlot('dhl_packstation', { batch: 1, groundFlush: true, castShadow: true });
    pg.name = 'DHL Packstation 142 (2026)';
    pg.position.set(px, py, pz);
    pg.rotation.y = Math.PI + 0.12;
    root.add(pg);
    staticColliders.push({ x: px, y: py + 1.15, z: pz, sx: 4.4, sy: 2.3, sz: 1.05, yaw: Math.PI + 0.12 });
  }

  // 2026 Rooftop Solar PV Arrays on the Eventzelt service annex & stables
  const solarMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x0f1b2e,
    roughness: 0.14,
    metalness: 0.45,
    clearcoat: 0.85,
  });
  for (const [slx, slz, yawOff] of [[-108, 48, 0.05], [-116, 76, 0.05]]) {
    const [sx, sz] = towerToWorld(slx, slz);
    const sy = sampleH(sx, sz);
    const pv = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.08, 3.2), solarMat);
    pv.position.set(sx, sy + 4.18, sz);
    pv.rotation.set(0.34, TOWER_ROTATION + yawOff, 0);
    root.add(pv);
  }

  // =========================================================================
  // 4. ANIMATED 2026 BSAG MERCEDES-BENZ eCITARO G (LINE 25) + LIVE GLB TRAFFIC!
  // =========================================================================
  const lraRoads = (natureData?.roads || []).filter(
    (r) => r.name === 'Ludwig-Roselius-Allee' && r.points?.length >= 8
  );
  const eastboundPts =
    lraRoads.find((r) => r.points[0][0] < r.points[r.points.length - 1][0])?.points || [
      [-420, 219], [-200, 220], [0, 221], [240, 222], [480, 222],
    ];
  const westboundPts =
    lraRoads.find((r) => r.points[0][0] > r.points[r.points.length - 1][0])?.points || [
      [480, 210], [200, 211], [-104, 204], [-220, 212], [-390, 219],
    ];
  const lraPolylines = [eastboundPts, westboundPts];

  const eastSampler = buildPolylineSampler(eastboundPts);
  const westSampler = buildPolylineSampler(westboundPts);

  // Real Draco GLB 2026 BSAG Mercedes-Benz eCitaro G Articulated Electric Bus
  const busRoot = new THREE.Group();
  busRoot.name = 'BSAG Line 25 Mercedes-Benz eCitaro G (2026 Electric)';
  root.add(busRoot);

  const busWheels = [];
  const busDuskMaterials = { headlight: [], taillight: [], cabin: [] };
  const busEntry = {
    group: busRoot,
    castingShadow: QUALITY_TIERS[qualityTier].shadowDist > 0,
    shadowMeshes: null,
  };

  enqueueAssetLoad(1, () =>
    loadCachedGltf(MODEL_URLS.bus_bsag)
      .then((gltf) => {
        const clone = cloneStaticGltf(gltf);
        const box = gltf.userData.bbox;
        const size = gltf.userData.size;
        if (box && Number.isFinite(box.min.y)) {
          clone.position.y -= box.min.y;
        }
        busRoot.add(clone);
        attachShadowMeshes(busEntry, clone);

        // Bind the 6 named articulated bus wheel groups for travel-proportional spin
        busWheels.length = 0;
        for (const wheelName of BUS_WHEEL_NAMES) {
          const wheelGroup = clone.getObjectByName(wheelName);
          if (wheelGroup) busWheels.push(wheelGroup);
        }

        // Capture unique dusk-reactive emissive GLB materials on the bus
        const seenMats = new Set();
        clone.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m || !m.name || seenMats.has(m)) continue;
            seenMats.add(m);
            if (m.name === 'Bus_HeadlightLED') busDuskMaterials.headlight.push(m);
            else if (m.name === 'Bus_TaillightLED') busDuskMaterials.taillight.push(m);
            else if (m.name === 'Bus_CabinGlow') busDuskMaterials.cabin.push(m);
          }
        });

        // Soft ground contact shadow beneath bus
        if (size) {
          const shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(size.x + 0.45, size.z + 0.45),
            shadowMat
          );
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.y = 0.03;
          busRoot.add(shadow);
        }

        // Subtle dusk-reactive front headlight & rear taillight glow accents
        const maxZ = box ? box.max.z : 8.95;
        const minZ = box ? box.min.z : -9.05;
        for (const sx of [-1, 1]) {
          const hlAccent = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.09, 0.04), headlightMat);
          hlAccent.position.set(sx * 0.96, 0.96, maxZ - 0.035);
          busRoot.add(hlAccent);

          const tlAccent = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.32, 0.04), taillightMat);
          tlAccent.position.set(sx * 1.12, 1.24, minZ + 0.02);
          busRoot.add(tlAccent);
        }
      })
      .catch(() => {})
  );

  let busStopDist = westSampler.totalLen * 0.62;
  let bestStopD2 = Infinity;
  for (let s = 0; s < westSampler.totalLen; s += 4) {
    const p = westSampler.sample(s);
    const d2 = (p.x - -104) ** 2 + (p.z - 203.2) ** 2;
    if (d2 < bestStopD2) {
      bestStopD2 = d2;
      busStopDist = s;
    }
  }

  // Spawn 10 live cruising real-GLB 2026 Bremen traffic cars along both carriageways!
  const trafficAgents = [];
  const trafficDefs = [
    { sampler: eastSampler, dist: 80, speed: 12.8, model: 'eqs', laneOff: 1.6 },
    { sampler: eastSampler, dist: 245, speed: 13.6, model: 'q3', laneOff: 1.6 },
    { sampler: eastSampler, dist: 430, speed: 12.2, model: 'tesla', laneOff: 1.6 },
    { sampler: eastSampler, dist: 620, speed: 13.2, model: 'm4', laneOff: 1.6 },
    { sampler: eastSampler, dist: 820, speed: 14.1, model: 'etron', laneOff: 1.6 },
    { sampler: westSampler, dist: 120, speed: 13.0, model: 'tesla', laneOff: 1.5 },
    { sampler: westSampler, dist: 310, speed: 12.4, model: 'eqs', laneOff: 1.5 },
    { sampler: westSampler, dist: 510, speed: 11.8, model: 'q3', laneOff: 1.5 },
    { sampler: westSampler, dist: 720, speed: 13.5, model: 'etron', laneOff: 1.5 },
    { sampler: westSampler, dist: 910, speed: 12.9, model: 'm4', laneOff: 1.5 },
  ];

  trafficDefs.forEach((td, i) => {
    const initDist = td.dist % td.sampler.totalLen;
    const p = td.sampler.sample(initDist);
    const wx = p.x - Math.cos(p.yaw) * td.laneOff;
    const wz = p.z + Math.sin(p.yaw) * td.laneOff;
    const wy = sampleH(wx, wz) + 0.07;

    const agent = {
      mesh: null,
      sampler: td.sampler,
      dist: initDist,
      speed: td.speed,
      laneOff: td.laneOff,
      x: wx,
      y: wy,
      z: wz,
      vx: Math.sin(p.yaw) * td.speed,
      vz: Math.cos(p.yaw) * td.speed,
      yaw: p.yaw,
      culled: false,
      cullRecheckTimer: 0,
      heightTick: i % 3,
      castingShadow: QUALITY_TIERS[qualityTier].shadowDist > 0,
      shadowMeshes: null,
    };
    const mesh = createRealCarSlot(td.model, i + 2, true, agent);
    mesh.position.set(wx, wy, wz);
    mesh.rotation.set(0, p.yaw, 0);
    agent.mesh = mesh;
    root.add(mesh);
    trafficAgents.push(agent);
  });

  let busDist = (busStopDist - 32 + westSampler.totalLen) % westSampler.totalLen;
  let busStopTimer = 0;
  let busWasAtStop = false;
  let busJustStopped = false;
  let busJustDeparted = false;
  let busCurrentSpeed = 10.6;

  // Initialize bus world pose before first update
  {
    const bp = westSampler.sample(busDist);
    const bwx = bp.x - Math.cos(bp.yaw) * 1.45;
    const bwz = bp.z + Math.sin(bp.yaw) * 1.45;
    const bwy = sampleH(bwx, bwz) + 0.08;
    busRoot.position.set(bwx, bwy, bwz);
    busRoot.rotation.set(0, bp.yaw, 0);
  }

  lodStats.visibleVehicles = parkedEntries.length + trafficAgents.length + 1;
  lodStats.culledVehicles = 0;

  function setQualityTier(tier) {
    if (!QUALITY_TIERS[tier] || tier === qualityTier) return;
    qualityTier = tier;
    parkedCheckTimer = Infinity;
    const wantParkedShadow = tier === 'ultra';
    for (const grp of parkedInstancedGroups) {
      grp.userData.castingShadow = wantParkedShadow;
      grp.traverse((o) => {
        if (o.isMesh) o.castShadow = wantParkedShadow;
      });
    }
    if (QUALITY_TIERS[tier].shadowDist <= 0) {
      for (const a of trafficAgents) syncEntryCastShadow(a, false);
      syncEntryCastShadow(busEntry, false);
    }
  }

  function getLodStats() {
    return {
      visibleVehicles: lodStats.visibleVehicles,
      culledVehicles: lodStats.culledVehicles,
    };
  }

  function getAudioSnapshot(listenerPos) {
    const hasListener =
      listenerPos != null &&
      Number.isFinite(listenerPos.x) &&
      Number.isFinite(listenerPos.z);
    const lx = hasListener ? listenerPos.x : -40;
    const ly = hasListener && Number.isFinite(listenerPos.y) ? listenerPos.y : 0;
    const lz = hasListener ? listenerPos.z : 215;

    const lra2D = closestPointOnPolylines(lraPolylines, lx, lz);
    const lraPoint = {
      x: lra2D.x,
      y: sampleH(lra2D.x, lra2D.z) + 0.8,
      z: lra2D.z,
    };

    let nearestCar = null;
    if (trafficAgents.length > 0) {
      let bestAgent = null;
      let bestDistSq = Infinity;
      for (let i = 0; i < trafficAgents.length; i++) {
        const a = trafficAgents[i];
        const dx = a.x - lx;
        const dy = hasListener && Number.isFinite(listenerPos.y) ? a.y - ly : 0;
        const dz = a.z - lz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestAgent = a;
        }
      }
      if (bestAgent) {
        nearestCar = {
          x: bestAgent.x,
          y: bestAgent.y,
          z: bestAgent.z,
          vx: bestAgent.vx,
          vz: bestAgent.vz,
          speed: bestAgent.speed,
          dist: Math.sqrt(bestDistSq),
        };
      }
    }

    const bus = {
      x: busRoot.position.x,
      y: busRoot.position.y,
      z: busRoot.position.z,
      speed: busCurrentSpeed,
      stopped: busStopTimer > 0,
      justStopped: busJustStopped,
      justDeparted: busJustDeparted,
    };

    // Clear one-shot edge flags after reading
    busJustStopped = false;
    busJustDeparted = false;

    return { lraPoint, nearestCar, bus };
  }

  function update(delta, weatherState = null, cameraPos = null) {
    const dt = Math.min(0.08, Math.max(0.001, delta));
    const dusk = 1 - THREE.MathUtils.smoothstep(weatherState?.daylight ?? 0.8, 0.08, 0.55);

    const hlIntensity = 0.45 + dusk * 2.2;
    const tlIntensity = 0.55 + dusk * 1.9;
    const cabinIntensity = 0.06 + dusk * 0.82;
    headlightMat.emissiveIntensity = hlIntensity;
    taillightMat.emissiveIntensity = tlIntensity;
    amberLedMat.emissiveIntensity = 0.85 + dusk * 0.9;
    for (let i = 0; i < busDuskMaterials.headlight.length; i++) {
      busDuskMaterials.headlight[i].emissiveIntensity = hlIntensity;
    }
    for (let i = 0; i < busDuskMaterials.taillight.length; i++) {
      busDuskMaterials.taillight[i].emissiveIntensity = tlIntensity;
    }
    for (let i = 0; i < busDuskMaterials.cabin.length; i++) {
      busDuskMaterials.cabin[i].emissiveIntensity = cabinIntensity;
    }

    const tierCfg = QUALITY_TIERS[qualityTier];
    const hasCam =
      cameraPos != null &&
      Number.isFinite(cameraPos.x) &&
      Number.isFinite(cameraPos.z);
    const camX = hasCam ? cameraPos.x : 0;
    const camY = hasCam && Number.isFinite(cameraPos.y) ? cameraPos.y : 0;
    const camZ = hasCam ? cameraPos.z : 0;
    const hasCamY = hasCam && Number.isFinite(cameraPos.y);
    const cullDistSq = tierCfg.cullDist * tierCfg.cullDist;
    const shadowEnabled = tierCfg.shadowDist > 0;
    const shadowDistSq = tierCfg.shadowDist * tierCfg.shadowDist;
    const farThrottleDistSq = (tierCfg.cullDist * 0.6) * (tierCfg.cullDist * 0.6);

    // Lazily check parked car fleet shadow/distance state every 0.5s
    parkedCheckTimer += dt;
    if (parkedCheckTimer >= 0.5) {
      parkedCheckTimer = 0;
      let visP = 0;
      let culP = 0;
      let anyNearShadow = false;
      for (let i = 0; i < parkedEntries.length; i++) {
        const pe = parkedEntries[i];
        let vis = true;
        if (hasCam) {
          const dx = pe.x - camX;
          const dy = hasCamY ? pe.y - camY : 0;
          const dz = pe.z - camZ;
          const d2 = dx * dx + dy * dy + dz * dz;
          vis = d2 <= cullDistSq;
          if (vis && shadowEnabled && d2 <= shadowDistSq) anyNearShadow = true;
        } else if (shadowEnabled) {
          anyNearShadow = true;
        }
        if (vis) visP++;
        else culP++;
      }
      parkedFleetRoot.visible = visP > 0;
      const wantParkedShadow = qualityTier === 'ultra' && anyNearShadow;
      for (const grp of parkedInstancedGroups) {
        if (grp.userData.castingShadow !== wantParkedShadow) {
          grp.userData.castingShadow = wantParkedShadow;
          grp.traverse((o) => {
            if (o.isMesh) o.castShadow = wantParkedShadow;
          });
        }
      }
      visibleParkedCount = visP;
      culledParkedCount = culP;
    }

    let visibleDynamic = 0;
    let culledDynamic = 0;

    for (let i = 0; i < trafficAgents.length; i++) {
      const a = trafficAgents[i];
      a.dist = (a.dist + a.speed * dt) % a.sampler.totalLen;

      // Throttle culled car re-checks to ~5 Hz while keeping distance advancing
      if (hasCam && a.culled) {
        a.cullRecheckTimer += dt;
        if (a.cullRecheckTimer < 0.2) {
          a.x += a.vx * dt;
          a.z += a.vz * dt;
          culledDynamic++;
          continue;
        }
        a.cullRecheckTimer = 0;
      }

      const p = a.sampler.sample(a.dist);
      const rx = -Math.cos(p.yaw) * a.laneOff;
      const rz = Math.sin(p.yaw) * a.laneOff;
      const wx = p.x + rx;
      const wz = p.z + rz;
      a.x = wx;
      a.z = wz;
      a.yaw = p.yaw;
      a.vx = Math.sin(p.yaw) * a.speed;
      a.vz = Math.cos(p.yaw) * a.speed;

      let vis = true;
      let d2 = 0;
      if (hasCam) {
        const dx = wx - camX;
        const dy = hasCamY ? a.y - camY : 0;
        const dz = wz - camZ;
        d2 = dx * dx + dy * dy + dz * dz;
        vis = d2 <= cullDistSq;
      }

      a.culled = !vis;
      if (a.mesh.visible !== vis) a.mesh.visible = vis;

      if (!vis) {
        syncEntryCastShadow(a, false);
        culledDynamic++;
        continue;
      }

      visibleDynamic++;
      const shouldCast = shadowEnabled && (!hasCam || d2 <= shadowDistSq);
      syncEntryCastShadow(a, shouldCast);

      // Throttle terrain height lookup for distant visible cars
      a.heightTick = (a.heightTick + 1) % 3;
      if (!hasCam || d2 <= farThrottleDistSq || a.heightTick === 0) {
        a.y = sampleH(wx, wz) + 0.07;
      }
      a.mesh.position.set(wx, a.y, wz);
      a.mesh.rotation.set(0, p.yaw, 0);
    }

    // BSAG Line 25 eCitaro G route & stop dwell state machine
    const distToStop = ((busStopDist - busDist) + westSampler.totalLen) % westSampler.totalLen;
    let busSpeed = 10.6;
    if (busStopTimer > 0) {
      busStopTimer -= dt;
      if (busStopTimer <= 0) {
        busStopTimer = 0;
        busJustDeparted = true;
        busSpeed = 2.2;
      } else {
        busSpeed = 0;
      }
    } else if (distToStop < 2.2 && !busWasAtStop) {
      busStopTimer = 7.0;
      busWasAtStop = true;
      busJustStopped = true;
      busSpeed = 0;
    } else if (distToStop < 28 && !busWasAtStop) {
      busSpeed = THREE.MathUtils.lerp(2.2, 10.6, distToStop / 28);
    } else if (distToStop > 45) {
      busWasAtStop = false;
    }
    busCurrentSpeed = busSpeed;

    busDist = (busDist + busSpeed * dt) % westSampler.totalLen;
    const bp = westSampler.sample(busDist);
    const curbPull = busStopTimer > 0 || (distToStop < 28 && !busWasAtStop) ? 2.1 : 1.45;
    const bwx = bp.x - Math.cos(bp.yaw) * curbPull;
    const bwz = bp.z + Math.sin(bp.yaw) * curbPull;
    const bwy = sampleH(bwx, bwz) + 0.08;
    busRoot.position.set(bwx, bwy, bwz);
    busRoot.rotation.set(0, bp.yaw, 0);

    let busVis = true;
    let busShouldCast = shadowEnabled;
    if (hasCam) {
      const bdx = bwx - camX;
      const bdy = hasCamY ? bwy - camY : 0;
      const bdz = bwz - camZ;
      const bd2 = bdx * bdx + bdy * bdy + bdz * bdz;
      busVis = bd2 <= cullDistSq;
      busShouldCast = busVis && shadowEnabled && bd2 <= shadowDistSq;
    }
    if (busRoot.visible !== busVis) busRoot.visible = busVis;
    syncEntryCastShadow(busEntry, busShouldCast);
    if (busVis) {
      visibleDynamic++;
      if (busSpeed > 0 && busWheels.length > 0) {
        const wheelSpin = (busSpeed * dt) / 0.51;
        for (let i = 0; i < busWheels.length; i++) {
          busWheels[i].rotation.x += wheelSpin;
        }
      }
    } else {
      culledDynamic++;
    }

    lodStats.visibleVehicles = visibleParkedCount + visibleDynamic;
    lodStats.culledVehicles = culledParkedCount + culledDynamic;
  }

  const dynamicObstacles = [];
  function getDynamicObstacles() {
    dynamicObstacles.length = 0;
    for (let i = 0; i < trafficAgents.length; i++) {
      const a = trafficAgents[i];
      if (!a.mesh?.visible) continue;
      dynamicObstacles.push({
        x: a.x,
        z: a.z,
        hx: 1.02,
        hz: 2.32,
        yaw: a.mesh.rotation.y,
        yMin: a.y - 0.3,
        yMax: a.y + 1.85,
      });
    }
    if (busRoot.visible) {
      dynamicObstacles.push({
        x: busRoot.position.x,
        z: busRoot.position.z,
        hx: 1.32,
        hz: 8.85,
        yaw: busRoot.rotation.y,
        yMin: busRoot.position.y - 0.3,
        yMax: busRoot.position.y + 3.2,
      });
    }
    return dynamicObstacles;
  }

  return {
    root,
    parkedCarCount: parkedSpecs.length,
    trafficCount: trafficAgents.length + 1,
    busRoot,
    bikeRackPositions,
    getColliders: () => staticColliders,
    getDynamicObstacles,
    update,
    getAudioSnapshot,
    hydrateAssets,
    isHydrated: () => hydrated,
    setQualityTier,
    getLodStats,
  };
}
