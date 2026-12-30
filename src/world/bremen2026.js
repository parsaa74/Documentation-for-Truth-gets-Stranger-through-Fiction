import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
  seededRandom,
} from '../config/site.js';
import { loadCachedGltf, cloneStaticGltf, createInstancedGltfGroup } from './gltfAssets.js';
import { LRA_INTERSECTION } from './ecosystemBrain.js';
import { createBsagBusSystem } from './bsagBusSystem.js';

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

/**
 * Continuous Treiber Intelligent Driver Model (IDM) longitudinal acceleration (m/s^2).
 * Zero allocations; handles free-flow, car-following, StVO Ampel virtual wall, and living hazards.
 */
function computeIdmAccel(v, v0, gap, leadV, aMax, bComf, T, s0, maxBrake) {
  const safeV0 = Math.max(0.5, v0);
  const vPos = Math.max(0, v);
  const ratio = vPos / safeV0;
  const r2 = ratio * ratio;
  const freeTerm = 1.0 - r2 * r2; // Exact Treiber delta = 4 exponent without Math.pow
  if (!Number.isFinite(gap)) {
    return THREE.MathUtils.clamp(aMax * freeTerm, -maxBrake, aMax);
  }
  const dv = vPos - Math.max(0, leadV);
  const sStar = s0 + Math.max(0, vPos * T + (vPos * dv) / (2.0 * Math.sqrt(Math.max(0.05, aMax * bComf))));
  const effGap = Math.max(0.15, gap);
  const ratioGap = sStar / effGap;
  const acc = aMax * (freeTerm - ratioGap * ratioGap);
  return THREE.MathUtils.clamp(acc, -maxBrake, aMax);
}

/** Sample a polyline spline at arc-length distance `s` (returns { x, z, yaw }, optional zero-GC `out`). */
function buildPolylineSampler(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const totalLen = cum[cum.length - 1] || 1;
  function sample(dist, out = null) {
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
    if (out) {
      out.x = x;
      out.z = z;
      out.yaw = yaw;
      return out;
    }
    return { x, z, yaw };
  }
  return { totalLen, sample };
}

/** Generate a soft radial-gradient ground contact shadow texture (matches bicycle.js, eliminates sharp edges). */
function createCarContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 12, 64, 64, 60);
  grad.addColorStop(0, 'rgba(5, 8, 6, 0.58)');
  grad.addColorStop(0.52, 'rgba(5, 8, 6, 0.34)');
  grad.addColorStop(0.80, 'rgba(5, 8, 6, 0.10)');
  grad.addColorStop(1, 'rgba(5, 8, 6, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Per-model native GLB lamp material bindings (verified against each GLB's sculpted headlight/taillight
 * primitives so moving cars illuminate directly from their contoured optics with ZERO protruding boxes).
 */
const CAR_LAMP_PROFILES = {
  eqs: {
    headlight: [
      { name: 'Mat MT.001', scale: 1.0, clearMap: true, color: 0xeef5ff, emissive: 0xeaf4ff },
    ],
    taillight: [
      { name: 'redlight _unique_back light', scale: 0.95, clearMap: true, color: 0xcc1414, emissive: 0xff2218 },
      { name: 'in light.001_Baked', scale: 1.15, clearMap: true, color: 0xff3020, emissive: 0xff2218 },
    ],
    clearLens: [],
  },
  etron: {
    headlight: [
      { name: 'Material.012', scale: 1.05, clearMap: true, color: 0xdff2ff, emissive: 0xe6f4ff },
      { name: 'Material.013', scale: 0.9, clearMap: true, color: 0xeef5ff, emissive: 0xeaf4ff },
      { name: 'Plane.062_Baked', scale: 1.0, clearMap: true, color: 0xf4f8ff, emissive: 0xeef6ff },
      { name: 'Plane.065_Baked', scale: 0.9, clearMap: true, color: 0xf4f8ff, emissive: 0xeef6ff },
    ],
    taillight: [
      { name: 'Material.008', scale: 1.05, clearMap: true, color: 0xc81818, emissive: 0xff2016 },
      { name: 'Material.007_unique_Plane.054', scale: 1.15, clearMap: true, color: 0xd81c18, emissive: 0xff2016 },
      { name: 'Material.009', scale: 0.55, clearMap: true, color: 0x6a0c0c, emissive: 0xff1e14 },
    ],
    clearLens: [
      { name: 'Plane.038_Baked', opacity: 0.22, color: 0xd8e6f4 },
      { name: 'Plane.037_Baked', opacity: 0.28, color: 0x660b0b },
    ],
  },
  q3: {
    headlight: [
      { name: 'Sphere.002_Baked', scale: 1.15, clearMap: true, color: 0xf6faff, emissive: 0xeef5ff },
      { name: 'Plane.067_Baked', scale: 0.42, clearMap: false, emissive: 0xdcecff },
    ],
    taillight: [
      { name: 'Plane.091_Baked', scale: 1.05, clearMap: false, emissive: 0xff2218 },
    ],
    clearLens: [],
    // Slim contour-swept flush brake strip tucked along Q3's curved rear lens (x=0.46..0.68, z=-2.13..-2.02)
    flushTailStrip: { x: 0.57, y: 0.885, z: -2.075, w: 0.24, h: 0.038, d: 0.022, rotY: -0.48 },
  },
  m4: {
    headlight: [
      { name: 'headlights', scale: 1.05, clearMap: true, color: 0xe8f7ff, emissive: 0xdcf4ff },
    ],
    taillight: [
      { name: 'Tail lights', scale: 1.05, clearMap: true, color: 0xd01818, emissive: 0xff1e14 },
      { name: 'Inner red Lights', scale: 0.7, clearMap: true, color: 0x901212, emissive: 0xff1c14 },
    ],
    clearLens: [],
  },
  tesla: {
    headlight: [
      { name: 'Plane.010_Baked', scale: 1.1, clearMap: true, color: 0xf4f8ff, emissive: 0xeef5ff },
      { name: 'FrontBumperLIghtsShield.001', scale: 0.5, clearMap: false, emissive: 0xeaf4ff },
    ],
    taillight: [
      { name: 'Plane.011_Baked', scale: 1.05, clearMap: false, emissive: 0xff2218 },
      { name: 'Plane.017_Baked', scale: 0.45, clearMap: false, emissive: 0xff2218 },
    ],
    clearLens: [
      { name: 'Plane.032_Baked', opacity: 0.20, color: 0xdce8f4 },
    ],
  },
};

const RIGHT_LANE_OFF = 1.75;
const LEFT_LANE_OFF = -1.55;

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
  const sampleVisualH = (x, z) =>
    terrainSystem.sampleVisualGroundHeight
      ? terrainSystem.sampleVisualGroundHeight(x, z)
      : terrainSystem.sampleTerrainHeight(x, z);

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
  const contactShadowTex = createCarContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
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
          if (box && Number.isFinite(box.min.y)) {
            clone.position.y -= box.min.y;
          }
          const minZ = box.min.z;
          const maxZ = box.max.z;

          // Soft radial-gradient ground contact shadow flush beneath real car tires (matching bicycle.js)
          const shadow = new THREE.Mesh(
            new THREE.PlaneGeometry(size.x + 0.56, size.z + 0.48),
            shadowMat
          );
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.y = 0.015;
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

          // Modulate each model's own sculpted GLB headlight/taillight materials (zero protruding boxes)
          if (isMoving && shadowEntry) {
            const profile = CAR_LAMP_PROFILES[modelKey];
            if (profile) {
              const hlMap = new Map(profile.headlight.map((c) => [c.name, c]));
              const tlMap = new Map(profile.taillight.map((c) => [c.name, c]));
              const lensMap = new Map(profile.clearLens.map((c) => [c.name, c]));
              const clonedMats = new Map();
              const hlEntries = [];
              const tlEntries = [];

              clone.traverse((obj) => {
                if (!obj.isMesh || !obj.material) return;
                const isArr = Array.isArray(obj.material);
                const mats = isArr ? obj.material : [obj.material];
                let changed = false;
                const nextMats = mats.map((m) => {
                  if (!m) return m;
                  const hlCfg = hlMap.get(m.name);
                  const tlCfg = tlMap.get(m.name);
                  const lensCfg = lensMap.get(m.name);
                  if (!hlCfg && !tlCfg && !lensCfg) return m;
                  changed = true;
                  if (!clonedMats.has(m)) {
                    const cm = m.clone();
                    if (lensCfg) {
                      cm.map = null;
                      cm.normalMap = null;
                      cm.roughnessMap = null;
                      cm.transparent = true;
                      cm.opacity = lensCfg.opacity;
                      cm.depthWrite = false;
                      cm.roughness = 0.07;
                      cm.metalness = 0.08;
                      if (cm.color) cm.color.setHex(lensCfg.color);
                    } else {
                      const cfg = hlCfg || tlCfg;
                      if (cfg.clearMap) {
                        cm.map = null;
                        cm.normalMap = null;
                        cm.roughnessMap = null;
                      }
                      cm.emissiveMap = null;
                      if (cfg.color !== undefined && cm.color) cm.color.setHex(cfg.color);
                      if (cm.emissive) cm.emissive.setHex(cfg.emissive);
                      cm.emissiveIntensity = hlCfg ? 0.45 * cfg.scale : 0.55 * cfg.scale;
                      cm.roughness = 0.14;
                      if (hlCfg) hlEntries.push({ mat: cm, scale: cfg.scale });
                      else tlEntries.push({ mat: cm, scale: cfg.scale });
                    }
                    cm.needsUpdate = true;
                    clonedMats.set(m, cm);
                  }
                  return clonedMats.get(m);
                });
                if (changed) {
                  obj.material = isArr ? nextMats : nextMats[0];
                }
              });

              if (profile.flushTailStrip) {
                const fs = profile.flushTailStrip;
                const stripMat = taillightMat.clone();
                const stripGeo = new THREE.BoxGeometry(fs.w, fs.h, fs.d);
                for (const sx of [-1, 1]) {
                  const strip = new THREE.Mesh(stripGeo, stripMat);
                  strip.position.set(sx * fs.x, fs.y, fs.z);
                  strip.rotation.y = sx * fs.rotY;
                  strip.castShadow = false;
                  g.add(strip);
                }
                tlEntries.push({ mat: stripMat, scale: 1.0 });
              }

              shadowEntry.hlMats = hlEntries;
              shadowEntry.tlMats = tlEntries;
              shadowEntry.hlMat = hlEntries[0]?.mat || null;
              shadowEntry.tlMat = tlEntries[0]?.mat || null;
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
  // 1. PARKED 2026 BREMEN CAR FLEET (ATLANTIC Hotel West & South Lots + East Apron!)
  // =========================================================================
  const modernFleetPool = [
    'eqs',    // Mercedes-Benz EQS (Electric flagship, 18k tris)
    'tesla',  // Pearl White Tesla Model X (16k tris)
    'q3',     // Metallic Blue Audi RS Q3 Sportback (16k tris)
    'etron',  // Obsidian Black Audi e-tron GT quattro (18k tris)
    'eqs',
    'q3',
    'tesla',
    'etron',
    'q3',
    'tesla',
    'eqs',
    'etron',
    'm4',     // Matte Anthracite BMW M4 Competition (kept selective for tri budget)
    'tesla',
    'q3',
    'eqs',
  ];

  const parkedSpecs = [];
  // ATLANTIC Hotel West Car Park — East Column (exact view from west hotel edge, perpendicular E-W bays!)
  for (const [k, slot] of [0, 1, 3, 5, 7, 9, 12, 15].entries()) {
    const wz = 29.975 + slot * 2.95;
    parkedSpecs.push({
      wx: -305.4,
      wz,
      yaw: k % 2 === 0 ? -Math.PI * 0.5 : Math.PI * 0.5,
      idx: k,
      yOff: 0.125,
    });
  }
  // ATLANTIC Hotel West Car Park — West Column (north of LoD2 carport/shed)
  for (const [k, slot] of [0, 2, 4, 6, 8, 10].entries()) {
    const wz = 29.975 + slot * 2.95;
    parkedSpecs.push({
      wx: -317.8,
      wz,
      yaw: k % 2 === 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
      idx: k + 8,
      yOff: 0.125,
    });
  }
  // ATLANTIC Hotel South Car Park — Row 1 (including 4 EV Hypercharger bays at slots 0..3!)
  for (const [k, slot] of [0, 1, 2, 3, 5, 7, 9].entries()) {
    const [wx, wz] = towerToWorld(-114.925 + slot * 3.15, 36.5);
    parkedSpecs.push({
      wx,
      wz,
      yaw: TOWER_ROTATION + (slot < 4 ? Math.PI : 0),
      idx: k + 14,
      yOff: 0.125,
    });
  }
  // ATLANTIC Hotel South Car Park — Row 2
  for (const [k, slot] of [1, 3, 6, 8].entries()) {
    const [wx, wz] = towerToWorld(-114.925 + slot * 3.15, 50.5);
    parkedSpecs.push({
      wx,
      wz,
      yaw: TOWER_ROTATION + (k % 2 === 0 ? 0 : Math.PI),
      idx: k + 21,
      yOff: 0.125,
    });
  }
  // ATLANTIC Hotel South Car Park — Row 3
  for (const [k, slot] of [0, 2, 5, 8].entries()) {
    const [wx, wz] = towerToWorld(-114.925 + slot * 3.15, 64.5);
    parkedSpecs.push({
      wx,
      wz,
      yaw: TOWER_ROTATION + (k % 2 === 0 ? Math.PI : 0),
      idx: k + 25,
      yOff: 0.125,
    });
  }
  // ATLANTIC Hotel Arrival Drop-off (2 flagship EVs parallel to the hotel south entrance, clear of forecourt oak!)
  {
    const [wx1, wz1] = towerToWorld(-44, 20.5);
    const [wx2, wz2] = towerToWorld(-53, 20.5);
    parkedSpecs.push({ wx: wx1, wz: wz1, yaw: TOWER_ROTATION + Math.PI * 0.5, idx: 3, yOff: 0.125 }); // Audi e-tron GT
    parkedSpecs.push({ wx: wx2, wz: wz2, yaw: TOWER_ROTATION + Math.PI * 0.5, idx: 0, yOff: 0.125 }); // Mercedes-Benz EQS
  }
  // East Eventzelt Apron lot (south edge of real east apron, clear of trees & Tote!)
  for (const [k, slot] of [0, 1, 3].entries()) {
    const [wx, wz] = towerToWorld(102 + slot * 3.3, 12.2);
    parkedSpecs.push({ wx, wz, yaw: TOWER_ROTATION + Math.PI, idx: k + 29, yOff: 0.125 });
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
    const yBase = wy + (p.yOff ?? 0.125);
    const carYaw = p.yaw + (seededRandom(idx + 7, 3) - 0.5) * 0.04;
    staticColliders.push({
      x: p.wx,
      y: yBase + 0.76,
      z: p.wz,
      sx: 2.02,
      sy: 1.56,
      sz: 4.58,
      yaw: p.yaw,
    });
    const modelKey = modernFleetPool[p.idx % modernFleetPool.length];
    const placement = { x: p.wx, y: yBase, z: p.wz, yaw: carYaw, idx };
    if (!parkedByModel.has(modelKey)) parkedByModel.set(modelKey, []);
    parkedByModel.get(modelKey).push(placement);
    parkedEntries.push({
      x: p.wx,
      y: yBase,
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
            groundFlush: true,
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
              instShadowDummy.position.set(pl.x, pl.y + 0.015, pl.z);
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
    const [bx, bz] = towerToWorld(-114.925 + i * 3.15, 36.5);
    const by = sampleH(bx, bz);
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(2.65, 4.9), evBayPaintMat);
    bay.rotation.x = -Math.PI / 2;
    bay.rotation.z = -TOWER_ROTATION;
    bay.position.set(bx, by + 0.136, bz);
    bay.receiveShadow = true;
    root.add(bay);
  }

  // 2 Real 3D EV Hypercharger pedestals between bays (0-1 and 2-3) + protective steel bollards
  for (const offsetIdx of [0.5, 2.5]) {
    const [cx, cz] = towerToWorld(-114.925 + offsetIdx * 3.15, 33.4);
    const cy = sampleH(cx, cz);
    const cg = createRealPropSlot('ev_charger', { shadowW: 1.0, shadowL: 0.85, batch: 1, groundFlush: true, castShadow: true });
    cg.name = 'swb / EnBW 300kW EV Hypercharger';
    cg.position.set(cx, cy + 0.122, cz);
    cg.rotation.y = TOWER_ROTATION;
    // Subtle glowing green charging status LED strip & protective steel bollards
    const statusLed = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.06), chargerAccentMat);
    statusLed.position.set(0, 2.12, 0.28);
    cg.add(statusLed);
    for (const sx of [-0.62, 0.62]) {
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 8), alloyMat);
      bollard.position.set(sx, 0.39, 0.56);
      bollard.castShadow = false;
      cg.add(bollard);
    }
    root.add(cg);
    staticColliders.push({ x: cx, y: cy + 1.05, z: cz, sx: 1.5, sy: 2.1, sz: 1.15, yaw: TOWER_ROTATION });
  }

  // =========================================================================
  // 3. REAL BREMEN BIKES, E-BIKES, LASTENRÄDER (CARGO BIKES) & SCOOTERS!
  //    (Live BSAG DFI transit boards & bidirectional Bus 25 live in bsagBusSystem.js)
  // =========================================================================

  // Place real 3D Bremen bicycles, e-bikes, wooden-bed cargo bikes & motor scooters at racks!
  const bikeClusters = [
    { lx: -3.5, lz: 23.5, yaw: TOWER_ROTATION, bikes: 4, cargo: true, scooters: 2, label: 'ATLANTIC Hotel Forecourt Bike Rack' },
    { lx: 22, lz: 16, yaw: TOWER_ROTATION + 0.1, bikes: 4, cargo: true, scooters: 1, label: 'Sattelplatz Bike Rack' },
    { wx: -110.2, wz: 194.5, yaw: 0.142, bikes: 3, cargo: false, scooters: 1, label: 'Rennplatz Bus 25 Stop Bike Rack' },
  ];
  const bikeRackPositions = [];
  const rackPropsByModel = new Map();
  const rackShadowPlacements = [];
  const hoopGeo = new THREE.TorusGeometry(0.38, 0.025, 6, 12, Math.PI);

  bikeClusters.forEach((cl, ci) => {
    const [cx, cz] = cl.wx !== undefined ? [cl.wx, cl.wz] : towerToWorld(cl.lx, cl.lz);
    bikeRackPositions.push({ x: cx, z: cz, yaw: cl.yaw, label: cl.label });
    const cyBase = sampleVisualH(cx, cz);
    const cosY = Math.cos(cl.yaw);
    const sinY = Math.sin(cl.yaw);
    const toW = (lx, lz) => [cx + lx * cosY + lz * sinY, cz - lx * sinY + lz * cosY];

    const hoopInst = new THREE.InstancedMesh(hoopGeo, alloyMat, cl.bikes);
    for (let i = 0; i < cl.bikes; i++) {
      const [hx, hz] = toW(i * 1.18, 0);
      const hy = sampleVisualH(hx, hz);
      instShadowDummy.position.set(hx, hy + 0.42, hz);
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
      const by = sampleVisualH(bx, bz);
      const bYaw = cl.yaw + 0.08 * ((i % 2) ? 1 : -1);
      if (!rackPropsByModel.has(bikeKey)) rackPropsByModel.set(bikeKey, []);
      rackPropsByModel.get(bikeKey).push({ x: bx, y: by, z: bz, yaw: bYaw });
      rackShadowPlacements.push({ x: bx, y: by + 0.014, z: bz, yaw: bYaw, w: 0.72, l: bikeKey === 'bike_cargo' ? 2.25 : 1.75 });
    }
    hoopInst.instanceMatrix.needsUpdate = true;
    root.add(hoopInst);

    for (let s = 0; s < cl.scooters; s++) {
      const [sx, sz] = toW(cl.bikes * 1.18 + 0.85 + s * 1.15, 0.18);
      const sy = sampleVisualH(sx, sz);
      const sYaw = cl.yaw + 0.28 + s * 0.35;
      if (!rackPropsByModel.has('escooter')) rackPropsByModel.set('escooter', []);
      rackPropsByModel.get('escooter').push({ x: sx, y: sy, z: sz, yaw: sYaw });
      rackShadowPlacements.push({ x: sx, y: sy + 0.014, z: sz, yaw: sYaw, w: 0.85, l: 1.75 });
    }

    const rackSpan = cl.bikes * 1.18 + cl.scooters * 1.15 + 0.6;
    const midOff = rackSpan * 0.5 - 0.3;
    staticColliders.push({
      x: cx + midOff * Math.cos(cl.yaw),
      y: cyBase + 0.65,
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
            groundFlush: true,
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

  // (Rooftop Solar PV arrays on district buildings are now rendered natively by architecture.js TSL roof shaders)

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

  // Authentic Interactive Bidirectional Bremen BSAG Line 25 Bus System + Live DFI Boards!
  const busSystem = createBsagBusSystem({
    root,
    terrainSystem,
    natureData,
    enqueueAssetLoad,
    attachShadowMeshes,
    syncEntryCastShadow,
    sharedMaterials: { headlightMat, taillightMat, shadowMat, chargerBodyMat },
    qualityTiers: QUALITY_TIERS,
    getQualityTier: () => qualityTier,
    staticColliders,
  });

  // Precompute exact sampler arc-lengths for both Ludwig-Roselius-Allee Ampel stop lines!
  const findNearestSamplerDist = (sampler, tx, tz) => {
    let bestS = 0;
    let bestD2 = Infinity;
    for (let s = 0; s < sampler.totalLen; s += 2) {
      const p = sampler.sample(s);
      const d2 = (p.x - tx) ** 2 + (p.z - tz) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestS = s;
      }
    }
    return bestS;
  };
  const eastSignalStopDist = findNearestSamplerDist(eastSampler, LRA_INTERSECTION.eastStopX, LRA_INTERSECTION.zSouth);
  const westSignalStopDist = findNearestSamplerDist(westSampler, LRA_INTERSECTION.westStopX, LRA_INTERSECTION.zNorth);

  // Spawn 10 live cruising real-GLB 2026 Bremen traffic cars across both two-lane carriageways!
  // German StVO §7 Abs. 3 innerorts: right lane (+1.75 m) & left passing lane (-1.55 m).
  const trafficAgents = [];
  const trafficDefs = [
    { sampler: eastSampler, laneId: 0, signalStopDist: eastSignalStopDist, dist: 80, speed: 12.6, model: 'eqs', laneOff: RIGHT_LANE_OFF, preferredLaneOff: RIGHT_LANE_OFF },
    { sampler: eastSampler, laneId: 0, signalStopDist: eastSignalStopDist, dist: 215, speed: 14.2, model: 'q3', laneOff: LEFT_LANE_OFF, preferredLaneOff: LEFT_LANE_OFF },
    { sampler: eastSampler, laneId: 0, signalStopDist: eastSignalStopDist, dist: 410, speed: 11.8, model: 'tesla', laneOff: RIGHT_LANE_OFF, preferredLaneOff: RIGHT_LANE_OFF },
    { sampler: eastSampler, laneId: 0, signalStopDist: eastSignalStopDist, dist: 585, speed: 14.8, model: 'm4', laneOff: LEFT_LANE_OFF, preferredLaneOff: LEFT_LANE_OFF },
    { sampler: eastSampler, laneId: 0, signalStopDist: eastSignalStopDist, dist: 790, speed: 13.6, model: 'etron', laneOff: RIGHT_LANE_OFF, preferredLaneOff: RIGHT_LANE_OFF },
    { sampler: westSampler, laneId: 1, signalStopDist: westSignalStopDist, dist: 115, speed: 12.4, model: 'tesla', laneOff: RIGHT_LANE_OFF, preferredLaneOff: RIGHT_LANE_OFF },
    { sampler: westSampler, laneId: 1, signalStopDist: westSignalStopDist, dist: 270, speed: 14.0, model: 'eqs', laneOff: LEFT_LANE_OFF, preferredLaneOff: LEFT_LANE_OFF },
    { sampler: westSampler, laneId: 1, signalStopDist: westSignalStopDist, dist: 480, speed: 11.6, model: 'q3', laneOff: RIGHT_LANE_OFF, preferredLaneOff: RIGHT_LANE_OFF },
    { sampler: westSampler, laneId: 1, signalStopDist: westSignalStopDist, dist: 655, speed: 14.6, model: 'etron', laneOff: LEFT_LANE_OFF, preferredLaneOff: LEFT_LANE_OFF },
    { sampler: westSampler, laneId: 1, signalStopDist: westSignalStopDist, dist: 865, speed: 13.4, model: 'm4', laneOff: RIGHT_LANE_OFF, preferredLaneOff: RIGHT_LANE_OFF },
  ];

  trafficDefs.forEach((td, i) => {
    const initDist = td.dist % td.sampler.totalLen;
    const p = td.sampler.sample(initDist);
    const wx = p.x - Math.cos(p.yaw) * td.laneOff;
    const wz = p.z + Math.sin(p.yaw) * td.laneOff;
    const wy = sampleVisualH(wx, wz);

    let rngStep = 0;
    const rng = () => seededRandom(920 + i * 17, rngStep++);
    const modelAMax =
      td.model === 'm4' ? 2.85 :
      td.model === 'eqs' || td.model === 'etron' || td.model === 'tesla' ? 2.68 : 2.38;
    const hFront0 = sampleVisualH(wx + Math.sin(p.yaw) * 1.9, wz + Math.cos(p.yaw) * 1.9);
    const hRear0 = sampleVisualH(wx - Math.sin(p.yaw) * 1.9, wz - Math.cos(p.yaw) * 1.9);
    const initRoadPitch = THREE.MathUtils.clamp(-Math.atan2(hFront0 - hRear0, 3.8), -0.14, 0.14);

    const agent = {
      id: `car_${i}_${td.model}`,
      model: td.model,
      mesh: null,
      sampler: td.sampler,
      laneId: td.laneId,
      signalStopDist: td.signalStopDist,
      dist: initDist,
      baseSpeed: td.speed,
      speed: td.speed,
      curSpeed: td.speed,
      laneOff: td.laneOff,
      preferredLaneOff: td.preferredLaneOff,
      targetLaneOff: td.laneOff,
      smoothLaneOff: td.laneOff,
      laneChangeCooldown: 0.8 + (i % 3) * 0.4,
      passHoldTimer: td.laneOff < 0 ? 3.5 : 0,
      laneChangeYaw: 0,
      roadYaw: p.yaw,
      x: wx,
      y: wy,
      z: wz,
      vx: Math.sin(p.yaw) * td.speed,
      vz: Math.cos(p.yaw) * td.speed,
      yaw: p.yaw,
      prevYaw: p.yaw,
      brakeLevel: 0,
      pitchDive: 0,
      roadPitch: initRoadPitch,
      rollAngle: 0,
      aMax: modelAMax + (rng() - 0.5) * 0.24,
      bComf: 3.05 + rng() * 0.35,
      headwayT: 1.24 + rng() * 0.32,
      s0: 2.75 + rng() * 0.65,
      baseReaction: 0.22 + rng() * 0.34,
      launchDelay: 0,
      yieldState: 'cruise',
      blockedTimer: 0,
      hornCooldown: 0,
      hornStage: 0,
      headlightFlashTimer: 0,
      hissCooldown: 0,
      hlMat: null,
      tlMat: null,
      hlMats: null,
      tlMats: null,
      culled: false,
      cullRecheckTimer: 0,
      heightTick: i % 3,
      castingShadow: QUALITY_TIERS[qualityTier].shadowDist > 0,
      shadowMeshes: null,
    };
    const mesh = createRealCarSlot(td.model, i + 2, true, agent);
    mesh.position.set(wx, wy, wz);
    mesh.rotation.set(initRoadPitch, p.yaw, 0, 'YXZ');
    agent.mesh = mesh;
    root.add(mesh);
    trafficAgents.push(agent);
  });

  lodStats.visibleVehicles = parkedEntries.length + trafficAgents.length + busSystem.busCount;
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
      busSystem.syncQualityShadows(false);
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
      let bestMovingAgent = null;
      let bestMovingDistSq = Infinity;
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
        if (a.speed > 0.35 && d2 < bestMovingDistSq) {
          bestMovingDistSq = d2;
          bestMovingAgent = a;
        }
      }
      // Prefer moving vehicle so a car stopped at a red signal does not mute passing Doppler traffic
      const chosenAgent = bestMovingAgent || bestAgent;
      const chosenDistSq = bestMovingAgent ? bestMovingDistSq : bestDistSq;
      if (chosenAgent) {
        nearestCar = {
          x: chosenAgent.x,
          y: chosenAgent.y,
          z: chosenAgent.z,
          vx: chosenAgent.vx,
          vz: chosenAgent.vz,
          speed: chosenAgent.speed,
          dist: Math.sqrt(chosenDistSq),
        };
      }
    }

    const bus = busSystem.getAudioSnapshot(listenerPos);

    return { lraPoint, nearestCar, bus };
  }

  let elapsedSimSec = 0;

  // Hoisted zero-allocation scratch structs for the per-frame traffic AI loop
  const _carSample = { x: 0, z: 0, yaw: 0 };
  const _pedCorridorOpts = {
    excludeRef: null,
    ownHalfL: 2.45,
    ownLaneId: 0,
    sameLaneOnly: true,
    checkVehicles: false,
    checkPedestrians: true,
    checkCyclists: true,
    checkPlayer: true,
    predictSec: 0.95,
  };
  const _vehCorridorOpts = {
    excludeRef: null,
    ownHalfL: 2.45,
    ownLaneId: 0,
    sameLaneOnly: true,
    checkVehicles: true,
    checkPedestrians: false,
    checkCyclists: false,
    checkPlayer: false,
    predictSec: 0.95,
  };
  const _lanePedCorridorOpts = {
    excludeRef: null,
    ownHalfL: 2.45,
    ownLaneId: 0,
    sameLaneOnly: true,
    checkVehicles: false,
    checkPedestrians: true,
    checkCyclists: true,
    checkPlayer: true,
    predictSec: 0.9,
  };

  /**
   * Zero-GC StVO lane-change safety check: verifies both forward & rearward vehicle clearance
   * (including relative approach speed of fast overtaking cars + BSAG Bus 25) and living actors
   * along the target lane before initiating a merge.
   */
  function isTargetLaneClear(ecosystem, agent, roadCenter, targetLaneOff, fwdClearM, rearClearM, closingTtcSec) {
    if (!ecosystem) return false;
    const roadYaw = roadCenter.yaw;
    const fwdX = Math.sin(roadYaw);
    const fwdZ = Math.cos(roadYaw);
    const rightX = -Math.cos(roadYaw);
    const rightZ = Math.sin(roadYaw);
    const targetX = roadCenter.x + rightX * targetLaneOff;
    const targetZ = roadCenter.z + rightZ * targetLaneOff;

    const vehView = ecosystem.getVehicles();
    const list = vehView.list;
    const count = vehView.count;
    for (let j = 0; j < count; j++) {
      const v = list[j];
      if (v.ref === agent || v.laneId !== agent.laneId) continue;
      const align = Math.sin(v.yaw) * fwdX + Math.cos(v.yaw) * fwdZ;
      if (align < 0.55) continue;
      const dx = v.x - targetX;
      const dz = v.z - targetZ;
      const lat = dx * rightX + dz * rightZ;
      if (Math.abs(lat) > 1.45 + v.halfW) continue;
      const ahead = dx * fwdX + dz * fwdZ;
      const sumHalfL = 2.45 + v.halfL;
      const closingRear = Math.max(0, v.speed - agent.curSpeed) * closingTtcSec;
      const reqRear = sumHalfL + rearClearM + closingRear;
      const closingFwd = Math.max(0, agent.curSpeed - v.speed) * 1.45;
      const reqFwd = sumHalfL + Math.max(fwdClearM, 9.0 + closingFwd);
      if (ahead > -reqRear && ahead < reqFwd) {
        return false;
      }
    }

    // Also ensure no pedestrian, cyclist, dog, or player occupies the target lane ahead
    _lanePedCorridorOpts.excludeRef = agent;
    _lanePedCorridorOpts.ownLaneId = agent.laneId;
    const pedCheck = ecosystem.queryForwardCorridor(targetX, targetZ, roadYaw, 18.0, 1.85, _lanePedCorridorOpts);
    if (pedCheck.blocked && pedCheck.minGap < 15.0) {
      return false;
    }
    return true;
  }

  function update(delta, weatherState = null, cameraPos = null, ecosystem = null, audioHooks = null, playerPos = null) {
    const dt = Math.min(0.08, Math.max(0.001, delta));
    elapsedSimSec += dt;
    const dusk = 1 - THREE.MathUtils.smoothstep(weatherState?.daylight ?? 0.8, 0.08, 0.55);
    const rain = weatherState?.rainStrength ?? 0;
    const snow = weatherState?.snowCover ?? 0;
    const mist = weatherState?.mistStrength ?? 0;
    const weatherSpeedMul = THREE.MathUtils.clamp(1.0 - rain * 0.22 - snow * 0.26 - mist * 0.16, 0.56, 1.0);
    // Wet / snowy asphalt friction factor (lengthens stopping distances & widens IDM headway T)
    const gripScale = THREE.MathUtils.clamp(1.0 - rain * 0.25 - snow * 0.40 - mist * 0.06, 0.48, 1.0);
    const lraPhase = ecosystem?.signalState?.lraPhase ?? 'green';
    const signalShouldStop = Boolean(ecosystem?.signalState?.lraShouldStop);

    // German StVO §17: turn headlights & taillights on in rain/fog/snow as well as dusk
    const lampFactor = Math.min(1.0, dusk + rain * 0.55 + mist * 0.4 + snow * 0.35);
    const hlIntensity = 0.45 + lampFactor * 2.2;
    const tlIntensity = 0.55 + lampFactor * 1.9;
    const cabinIntensity = 0.06 + dusk * 0.82;
    headlightMat.emissiveIntensity = hlIntensity;
    taillightMat.emissiveIntensity = tlIntensity;
    amberLedMat.emissiveIntensity = 0.85 + dusk * 0.9;

    // Publish all current vehicle positions to the shared ecosystem blackboard BEFORE querying corridors
    if (ecosystem) {
      ecosystem.clearVehicles();
      for (let i = 0; i < trafficAgents.length; i++) {
        const a = trafficAgents[i];
        ecosystem.registerVehicle(a, a.x, a.z, a.yaw, a.curSpeed, 1.08, 2.45, a.laneId, a.brakeLevel > 0.25);
      }
      busSystem.registerVehiclesInEcosystem(ecosystem);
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

    // ---------------------------------------------------------------------
    // Continuous Treiber IDM + Two-Lane German StVO Overtaking + Ampel & Drivers
    // ---------------------------------------------------------------------
    for (let i = 0; i < trafficAgents.length; i++) {
      const a = trafficAgents[i];
      const freeSpeed = a.baseSpeed * weatherSpeedMul;
      const effAMax = a.aMax * Math.min(1.0, 0.45 + 0.55 * gripScale);
      const effBComf = a.bComf * gripScale;
      const effMaxBrake = 9.4 * gripScale;
      const effT = a.headwayT * (1.0 + rain * 0.22 + snow * 0.38);

      // Start with unconstrained IDM free-road cruise acceleration
      let idmAcc = computeIdmAccel(a.curSpeed, freeSpeed, Infinity, 0, effAMax, effBComf, effT, a.s0, effMaxBrake);
      let nextState = 'cruise';
      let emergencyBrake = false;
      let personBlocking = false;
      let holdRequired = false;
      let minObstacleGap = Infinity;

      if (a.hornCooldown > 0) a.hornCooldown = Math.max(0, a.hornCooldown - dt);
      if (a.headlightFlashTimer > 0) a.headlightFlashTimer = Math.max(0, a.headlightFlashTimer - dt);
      if (a.hissCooldown > 0) a.hissCooldown = Math.max(0, a.hissCooldown - dt);
      if (a.laneChangeCooldown > 0) a.laneChangeCooldown = Math.max(0, a.laneChangeCooldown - dt);
      if (a.passHoldTimer > 0) a.passHoldTimer = Math.max(0, a.passHoldTimer - dt);

      const pCur = a.sampler.sample(a.dist, _carSample);
      const curRoadYaw = pCur.yaw;
      const distToStop = (a.signalStopDist - a.dist + a.sampler.totalLen) % a.sampler.totalLen;
      const nearRedSignal = signalShouldStop && distToStop <= 45.0;

      // 1. Live StVO Traffic Signal virtual stop wall (amber, red, and red_amber hold behind line)
      if (signalShouldStop) {
        const signalHorizon = Math.min(58.0, Math.max(36.0, (a.curSpeed * a.curSpeed) / (4.4 * gripScale) + 8.0));
        // Amber dilemma zone uses gentler braking limit; red/red_amber holds whenever stoppable
        const commitDivisor = lraPhase === 'amber' ? 9.0 : 15.0;
        const minCommitDist = a.curSpeed > 4.5 ? Math.max(2.2, (a.curSpeed * a.curSpeed) / (commitDivisor * gripScale)) : 0.0;
        if (distToStop <= signalHorizon && (distToStop >= minCommitDist || a.curSpeed < 3.5)) {
          const stopGap = Math.max(0.05, distToStop - 2.4);
          let sigAcc = computeIdmAccel(
            a.curSpeed,
            freeSpeed,
            stopGap,
            0,
            effAMax,
            effBComf * 1.08,
            1.15,
            1.2,
            Math.max(5.5, 9.0 * gripScale)
          );
          if (distToStop <= 4.8 && a.curSpeed < 0.35) sigAcc = Math.min(sigAcc, 0);
          if (sigAcc < idmAcc) {
            idmAcc = sigAcc;
            nextState = 'traffic_light';
          }
          if (distToStop <= 6.5) holdRequired = true;
        }
      }

      // 2. Split forward-corridor perception: generous 1.85 m safety margin for living actors,
      //    single-lane 1.25 m corridor along road tangent for cars & BSAG Bus 25!
      let vehBlocked = false;
      let vehGap = Infinity;
      let vehSpeed = freeSpeed;
      let vehKind = null;
      let vehBraking = false;

      if (ecosystem) {
        const lookAhead = Math.max(24.0, a.curSpeed * (2.6 + rain * 0.5 + snow * 0.7) + 12.0);

        // 2a. Living actors (player on foot/bike, pedestrians, named NPCs, dogs, cyclists)
        _pedCorridorOpts.excludeRef = a;
        _pedCorridorOpts.ownLaneId = a.laneId;
        const pedHit = ecosystem.queryForwardCorridor(a.x, a.z, curRoadYaw, lookAhead, 1.85, _pedCorridorOpts);
        if (pedHit.blocked) {
          minObstacleGap = pedHit.minGap;
          personBlocking = pedHit.minGap < 14.0;
          const livingGap = Math.max(0.05, pedHit.minGap - 0.15);
          const pedMaxBrake = Math.max(6.8, 12.8 * Math.max(0.62, gripScale));
          let pedAcc = computeIdmAccel(
            a.curSpeed,
            freeSpeed,
            livingGap,
            0,
            effAMax,
            4.6 * Math.max(0.65, gripScale),
            1.35,
            2.55,
            pedMaxBrake
          );
          // Respectful hold at rest: never creep forward into a standing pedestrian's knees
          if (pedHit.minGap <= 4.2 && a.curSpeed < 0.35) pedAcc = Math.min(pedAcc, 0);
          if (pedHit.minGap <= 2.65) {
            pedAcc = -pedMaxBrake;
            holdRequired = true;
          }
          if ((pedHit.minGap < 9.0 && a.curSpeed > 4.8) || (pedHit.minGap < 3.2 && a.curSpeed > 2.8)) {
            emergencyBrake = true;
          }
          if (pedAcc <= idmAcc || personBlocking) {
            idmAcc = Math.min(idmAcc, pedAcc);
            nextState = emergencyBrake ? 'emergency_stop' : 'yielding_pedestrian';
          }
          if (pedHit.minGap < 10.0) holdRequired = true;
        }

        // 2b. Same-lane vehicles (cars & Bus 25) — copy scalars before any secondary query
        _vehCorridorOpts.excludeRef = a;
        _vehCorridorOpts.ownLaneId = a.laneId;
        const vehHit = ecosystem.queryForwardCorridor(a.x, a.z, curRoadYaw, Math.max(lookAhead, 40.0), 1.25, _vehCorridorOpts);
        if (vehHit.blocked) {
          vehBlocked = true;
          vehGap = vehHit.minGap;
          vehSpeed = vehHit.obstacleSpeed;
          vehKind = vehHit.obstacleKind;
          vehBraking = vehHit.obstacleBraking;
        }

        // 2c. German StVO two-lane overtaking & Rechtsfahrgebot return
        //     Strictly disabled near red Ampel, during pedestrian/player yield, or near loop wraparound!
        const awayFromLoopSeam = a.dist > 28.0 && a.dist < a.sampler.totalLen - 28.0;
        if (!personBlocking && !nearRedSignal && awayFromLoopSeam && a.laneChangeCooldown <= 0) {
          if (a.targetLaneOff > 0) {
            // Right lane -> Left passing lane when blocked by stopped/slow Bus 25 or slower car
            const busBlocking = vehBlocked && vehKind === 'bus' && vehGap < 38.0 && vehSpeed < freeSpeed - 1.2;
            const carBlocking = vehBlocked && vehKind === 'vehicle' && vehGap < 26.0 && vehSpeed < freeSpeed - 1.15;
            if ((busBlocking || carBlocking) && vehGap >= 2.6) {
              if (isTargetLaneClear(ecosystem, a, pCur, LEFT_LANE_OFF, 14.0, 9.0, 2.4)) {
                a.targetLaneOff = LEFT_LANE_OFF;
                a.laneChangeCooldown = 3.2;
                a.passHoldTimer = 3.8;
              }
            }
          } else if (a.preferredLaneOff > 0 && a.passHoldTimer <= 0) {
            // Left passing lane -> Return right once safely past (Rechtsfahrgebot)
            if (isTargetLaneClear(ecosystem, a, pCur, RIGHT_LANE_OFF, 34.0, 11.5, 1.6)) {
              a.targetLaneOff = RIGHT_LANE_OFF;
              a.laneChangeCooldown = 3.6;
            }
          }
        }

        // 2d. Apply vehicle IDM car-following (current lane + protective target-lane guard while merging)
        const pullingAroundBus =
          a.targetLaneOff === LEFT_LANE_OFF &&
          a.smoothLaneOff > -0.35 &&
          vehBlocked &&
          vehKind === 'bus' &&
          vehGap >= 2.6 &&
          !personBlocking &&
          !nearRedSignal;

        if (vehBlocked) {
          const carT = vehBraking ? effT + 0.35 : effT;
          const carB = vehBraking ? effBComf * 1.15 : effBComf;
          let vehAcc = computeIdmAccel(
            a.curSpeed,
            freeSpeed,
            Math.max(0.05, vehGap),
            vehSpeed,
            effAMax,
            carB,
            carT,
            a.s0,
            effMaxBrake
          );
          // When cleanly pulling out around a docked Bus 25 from near-rest, allow gentle steer-out creep
          if (pullingAroundBus && a.curSpeed < 2.6) {
            const creepAcc = computeIdmAccel(
              a.curSpeed,
              2.8,
              Math.max(0.2, vehGap - 1.4),
              0,
              effAMax * 0.7,
              effBComf,
              1.0,
              1.2,
              effMaxBrake
            );
            vehAcc = Math.max(vehAcc, creepAcc);
          } else if (vehGap <= a.s0 + 0.6 && vehSpeed < 0.25 && a.curSpeed < 0.35) {
            vehAcc = Math.min(vehAcc, 0);
            holdRequired = true;
          }
          if (vehAcc < idmAcc) {
            idmAcc = vehAcc;
            if (vehAcc < -0.25 || vehGap < 14.0 || vehSpeed < freeSpeed - 0.8) {
              nextState = 'follow';
            }
          }
        }

        // Protective target-lane check while actively merging so we never rear-end a braking car in the target lane
        if (Math.abs(a.targetLaneOff - a.smoothLaneOff) > 0.35) {
          const tgtX = pCur.x - Math.cos(curRoadYaw) * a.targetLaneOff;
          const tgtZ = pCur.z + Math.sin(curRoadYaw) * a.targetLaneOff;
          const mergeHit = ecosystem.queryForwardCorridor(tgtX, tgtZ, curRoadYaw, lookAhead, 1.25, _vehCorridorOpts);
          if (mergeHit.blocked) {
            const mCarT = mergeHit.obstacleBraking ? effT + 0.35 : effT;
            const mCarB = mergeHit.obstacleBraking ? effBComf * 1.15 : effBComf;
            const mergeAcc = computeIdmAccel(
              a.curSpeed,
              freeSpeed,
              Math.max(0.05, mergeHit.minGap),
              mergeHit.obstacleSpeed,
              effAMax,
              mCarB,
              mCarT,
              a.s0,
              effMaxBrake
            );
            if (mergeAcc < idmAcc) {
              idmAcc = mergeAcc;
              if (nextState === 'cruise') nextState = 'follow';
            }
          }
        }
      }

      if (nextState === 'cruise' && Math.abs(a.targetLaneOff - a.smoothLaneOff) > 0.22) {
        nextState = 'passing';
      }

      // 3. Staggered human standstill release + continuous integration + hard bumper safety clamp
      if (holdRequired && a.curSpeed < 0.15) {
        a.launchDelay = a.baseReaction;
      } else if (a.curSpeed < 0.15 && idmAcc > 0.2 && a.launchDelay > 0) {
        a.launchDelay = Math.max(0, a.launchDelay - dt);
        idmAcc = 0;
      }

      const prevSpeed = a.curSpeed;
      a.curSpeed = THREE.MathUtils.clamp(a.curSpeed + idmAcc * dt, 0, Math.max(freeSpeed * 1.08, a.curSpeed));
      // Automatic EV/modern brake-hold deadband: eliminate asymptotic 0.01 m/s red-light creep
      if (a.curSpeed < 0.06 && (holdRequired || idmAcc <= 0)) {
        a.curSpeed = 0;
      }
      if (personBlocking && minObstacleGap <= 2.35) {
        a.curSpeed = 0;
      }

      const dv = (a.curSpeed - prevSpeed) / dt;
      const isBraking =
        dv < -0.55 ||
        idmAcc < -0.85 ||
        (a.curSpeed < 0.8 && nextState !== 'cruise' && nextState !== 'passing') ||
        (a.curSpeed < 0.15 && a.launchDelay > 0);
      const targetBrake = isBraking
        ? THREE.MathUtils.clamp((-Math.min(dv, idmAcc)) / 6.5 + (a.curSpeed < 0.8 ? 0.85 : 0.25), 0.4, 1.0)
        : 0;
      a.brakeLevel += (targetBrake - a.brakeLevel) * (1 - Math.exp(-dt * 12.0));

      // Physical suspension pitch-dive on braking & rear squat on acceleration
      const targetPitch = THREE.MathUtils.clamp(-dv * 0.0062, -0.024, 0.044);
      a.pitchDive += (targetPitch - a.pitchDive) * (1 - Math.exp(-dt * 9.5));

      // 4. Expressive driver reactions (brake hiss, Lichthupe headlight flash, polite -> double European horn!)
      if (emergencyBrake && prevSpeed > 6.0 && a.hissCooldown <= 0) {
        a.hissCooldown = 3.2;
        audioHooks?.playBrakeHiss?.({ x: a.x, y: a.y, z: a.z }, false);
        ecosystem?.emitStimulus('emergency_brake', a.x, a.z, 26.0, 0.95, 2.2);
      }

      if (personBlocking && a.curSpeed < 1.5) {
        if (a.yieldState === 'cruise' || a.yieldState === 'follow' || a.yieldState === 'passing') {
          if (ecosystem) ecosystem.stats.totalVehicleYields++;
        }
        a.blockedTimer += dt;
        // Polite tap horn + headlight flash after 0.85 s; impatient double-honk if still standing at 4.0 s
        if (a.blockedTimer > 0.85 && a.hornStage === 0 && a.hornCooldown <= 0) {
          a.hornStage = 1;
          a.hornCooldown = 3.2;
          a.headlightFlashTimer = 0.55;
          audioHooks?.playCarHorn?.({ x: a.x, y: a.y, z: a.z }, 'polite');
          ecosystem?.emitStimulus('car_horn', a.x, a.z, 34.0, 1.0, 2.8);
          if (ecosystem) ecosystem.stats.totalHorns++;
        } else if (a.blockedTimer > 4.0 && a.hornCooldown <= 0) {
          a.hornStage = 2;
          a.hornCooldown = 4.6;
          a.headlightFlashTimer = 0.72;
          audioHooks?.playCarHorn?.({ x: a.x, y: a.y, z: a.z }, 'double');
          ecosystem?.emitStimulus('car_horn', a.x, a.z, 38.0, 1.15, 3.2);
          if (ecosystem) ecosystem.stats.totalHorns++;
        }
      } else {
        a.blockedTimer = Math.max(0, a.blockedTimer - dt * 1.5);
        if (a.blockedTimer <= 0.05) a.hornStage = 0;
      }

      a.yieldState = nextState;
      a.speed = a.curSpeed;
      const prevDist = a.dist;
      a.dist = (a.dist + a.curSpeed * dt) % a.sampler.totalLen;
      const wrappedLoop = a.dist < prevDist;

      // Smooth damped lateral lane transition (only shifts laterally while rolling; zero crab-sliding at red light!)
      const prevLaneOff = a.smoothLaneOff;
      const laneDiff = a.targetLaneOff - a.smoothLaneOff;
      if (Math.abs(laneDiff) > 0.004 && a.curSpeed > 0.15 && !personBlocking) {
        const maxLatSpeed = THREE.MathUtils.clamp(a.curSpeed * 0.24, 0.55, 1.75);
        const desiredStep = laneDiff * (1 - Math.exp(-dt * 2.4));
        const maxStep = maxLatSpeed * dt;
        a.smoothLaneOff += THREE.MathUtils.clamp(desiredStep, -maxStep, maxStep);
      } else if (Math.abs(laneDiff) <= 0.004) {
        a.smoothLaneOff = a.targetLaneOff;
      }

      // Off-screen loop-entry guard: if the carriageway entry is occupied by a U-turning Bus 25,
      // enter seamlessly in the alternate lane instead of overlapping at the far polyline seam.
      if (wrappedLoop && ecosystem) {
        const pWrap = a.sampler.sample(a.dist, _carSample);
        if (!isTargetLaneClear(ecosystem, a, pWrap, a.targetLaneOff, 14.0, 14.0, 1.0)) {
          const altLane = a.targetLaneOff > 0 ? LEFT_LANE_OFF : RIGHT_LANE_OFF;
          a.targetLaneOff = altLane;
          a.smoothLaneOff = altLane;
          a.laneChangeYaw = 0;
          a.passHoldTimer = altLane < 0 ? 4.0 : 0;
        }
      }

      a.laneOff = a.smoothLaneOff;
      const latVel = wrappedLoop ? 0 : (a.smoothLaneOff - prevLaneOff) / dt;
      const targetLaneYaw = a.curSpeed > 0.35
        ? THREE.MathUtils.clamp(-Math.atan2(latVel, Math.max(2.5, a.curSpeed)), -0.22, 0.22)
        : 0;
      a.laneChangeYaw += (targetLaneYaw - a.laneChangeYaw) * (1 - Math.exp(-dt * 7.5));

      if (ecosystem) {
        if (a.curSpeed < 0.35) ecosystem.stats.stoppedVehicles++;
        if (a.yieldState !== 'cruise' && a.yieldState !== 'passing') ecosystem.stats.yieldingVehicles++;
      }

      // Per-vehicle native GLB taillight crimson brake flare & headlight Lichthupe flash!
      const carTlIntensity = tlIntensity + a.brakeLevel * 3.4;
      if (a.tlMats) {
        for (let k = 0; k < a.tlMats.length; k++) {
          const entry = a.tlMats[k];
          entry.mat.emissiveIntensity = carTlIntensity * entry.scale;
        }
      } else if (a.tlMat) {
        a.tlMat.emissiveIntensity = carTlIntensity;
      }
      const flashOn = a.headlightFlashTimer > 0 && Math.sin(a.headlightFlashTimer * 28.0) > -0.15;
      const carHlIntensity = hlIntensity + (flashOn ? 4.0 : 0);
      if (a.hlMats) {
        for (let k = 0; k < a.hlMats.length; k++) {
          const entry = a.hlMats[k];
          entry.mat.emissiveIntensity = carHlIntensity * entry.scale;
        }
      } else if (a.hlMat) {
        a.hlMat.emissiveIntensity = carHlIntensity;
      }

      // Throttle culled car re-checks to ~5 Hz while keeping distance advancing (always re-sync on loop wrap)
      if (hasCam && a.culled && !wrappedLoop) {
        a.cullRecheckTimer += dt;
        if (a.cullRecheckTimer < 0.2) {
          a.x += Math.sin(a.yaw) * a.curSpeed * dt;
          a.z += Math.cos(a.yaw) * a.curSpeed * dt;
          culledDynamic++;
          continue;
        }
        a.cullRecheckTimer = 0;
      }

      const p = a.sampler.sample(a.dist, _carSample);
      const rx = -Math.cos(p.yaw) * a.smoothLaneOff;
      const rz = Math.sin(p.yaw) * a.smoothLaneOff;
      const wx = p.x + rx;
      const wz = p.z + rz;
      const carYaw = p.yaw + a.laneChangeYaw;
      a.x = wx;
      a.z = wz;
      a.roadYaw = p.yaw;
      a.yaw = carYaw;
      a.vx = Math.sin(carYaw) * a.curSpeed;
      a.vz = Math.cos(carYaw) * a.curSpeed;

      let vis = true;
      let d2 = 0;
      if (hasCam) {
        const dx = wx - camX;
        const dy = hasCamY ? a.y - camY : 0;
        const dz = wz - camZ;
        d2 = dx * dx + dy * dy + dz * dz;
        vis = d2 <= cullDistSq;
      }

      const justBecameVisible = a.culled && vis;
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

      // Compute yaw rate for physical lateral cornering body roll (guarded against polyline wraparound jumps)
      let dYaw = carYaw - a.prevYaw;
      if (dYaw > Math.PI) dYaw -= Math.PI * 2;
      else if (dYaw < -Math.PI) dYaw += Math.PI * 2;
      a.prevYaw = carYaw;
      const targetRoll = Math.abs(dYaw) > 0.65
        ? 0
        : THREE.MathUtils.clamp(THREE.MathUtils.clamp(dYaw / dt, -0.75, 0.75) * a.curSpeed * 0.0065, -0.046, 0.046);
      a.rollAngle += (targetRoll - a.rollAngle) * (1 - Math.exp(-dt * 6.5));

      // Ground moving cars flush on rendered pavement height (sampleVisualH, 0.00 m offset) + road grade pitch
      a.heightTick = (a.heightTick + 1) % 3;
      if (justBecameVisible || !hasCam || d2 <= farThrottleDistSq || a.heightTick === 0) {
        a.y = sampleVisualH(wx, wz);
        const fSin = Math.sin(carYaw);
        const fCos = Math.cos(carYaw);
        const hFront = sampleVisualH(wx + fSin * 1.9, wz + fCos * 1.9);
        const hRear = sampleVisualH(wx - fSin * 1.9, wz - fCos * 1.9);
        const targetRoadPitch = THREE.MathUtils.clamp(-Math.atan2(hFront - hRear, 3.8), -0.14, 0.14);
        a.roadPitch += (targetRoadPitch - a.roadPitch) * (1 - Math.exp(-dt * 8.0));
      }
      a.mesh.position.set(wx, a.y, wz);
      a.mesh.rotation.set(a.roadPitch + a.pitchDive, carYaw, a.rollAngle, 'YXZ');
    }

    // ---------------------------------------------------------------------
    // BSAG Line 25 Bidirectional eCitaro G Fleet (bsagBusSystem.js)
    // ---------------------------------------------------------------------
    const busRes = busSystem.update(dt, elapsedSimSec, {
      weatherState,
      cameraPos,
      playerPos,
      ecosystem,
      audioHooks,
      hlIntensity,
      tlIntensity,
      cabinIntensity,
      weatherSpeedMul,
      signalShouldStop,
    });
    visibleDynamic += busRes.visibleCount;
    culledDynamic += busRes.culledCount;

    lodStats.visibleVehicles = visibleParkedCount + visibleDynamic;
    lodStats.culledVehicles = culledParkedCount + culledDynamic;
  }

  function getTrafficStates() {
    const out = trafficAgents.map((a) => ({
      id: a.id,
      model: a.model,
      x: Math.round(a.x * 10) / 10,
      z: Math.round(a.z * 10) / 10,
      yaw: Math.round(a.yaw * 100) / 100,
      laneOff: Math.round(a.smoothLaneOff * 100) / 100,
      targetLaneOff: Math.round(a.targetLaneOff * 100) / 100,
      speed: Math.round(a.curSpeed * 100) / 100,
      brakeLevel: Math.round(a.brakeLevel * 100) / 100,
      yieldState: a.yieldState,
      blockedTimer: Math.round(a.blockedTimer * 10) / 10,
    }));
    const busStates = busSystem.getBusStates();
    for (let i = 0; i < busStates.length; i++) {
      out.push(busStates[i]);
    }
    return out;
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
    busSystem.appendDynamicObstacles(dynamicObstacles);
    return dynamicObstacles;
  }

  return {
    root,
    parkedCarCount: parkedSpecs.length,
    trafficCount: trafficAgents.length + busSystem.busCount,
    busRoot: busSystem.busRoot,
    busSystem,
    bikeRackPositions,
    getColliders: () => staticColliders,
    getDynamicObstacles,
    getTrafficStates,
    update,
    getAudioSnapshot,
    hydrateAssets,
    isHydrated: () => hydrated,
    setQualityTier,
    getLodStats,
  };
}
