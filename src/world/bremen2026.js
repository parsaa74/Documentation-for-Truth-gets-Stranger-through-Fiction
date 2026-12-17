import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
  seededRandom,
} from '../config/site.js';
import { loadCachedGltf, cloneStaticGltf } from './gltfAssets.js';

/**
 * Modern 2026 Bremen vehicles, live Ludwig-Roselius-Allee traffic, animated
 * BSAG Mercedes-Benz eCitaro G (Line 25), EV hyperchargers, bicycles, e-bikes,
 * Lastenräder (cargo bikes), scooters, BSAG digital transit display, DHL Packstation,
 * and rooftop PV arrays.
 *
 * Uses real, textured, Draco-compressed GLB 3D models (`assets/models/bremen2026/*.glb`)
 * for every car, EV charger, bicycle, e-bike, cargo bike, and scooter — paired with
 * authentic Bremen EU license plates (`HB · ...E`) and dusk-reactive LED lights.
 */

const MODEL_URLS = {
  eqs: './assets/models/bremen2026/car_mercedes_eqs.glb',
  etron: './assets/models/bremen2026/car_audi_etron_gt.glb',
  q3: './assets/models/bremen2026/car_audi_q3.glb',
  m4: './assets/models/bremen2026/car_bmw_m4.glb',
  tesla: './assets/models/bremen2026/car_tesla_x.glb',
  ev_charger: './assets/models/bremen2026/ev_charger.glb',
  bike_city: './assets/models/bremen2026/bike_city.glb',
  bike_ebike: './assets/models/bremen2026/bike_ebike.glb',
  bike_cargo: './assets/models/bremen2026/bike_cargo.glb',
  escooter: './assets/models/bremen2026/escooter.glb',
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

export function createBremen2026System(scene, terrainSystem, natureData = null) {
  const root = new THREE.Group();
  root.name = 'Modern 2026 Bremen vehicles, traffic & streetscape';
  scene.add(root);

  const sampleH = (x, z) => terrainSystem.sampleTerrainHeight(x, z);

  // Shared PBR materials for signage, bus, contact shadows & dusk-reactive LED strips
  const tireMat = new THREE.MeshStandardNodeMaterial({ color: 0x16181a, roughness: 0.90, metalness: 0.02 });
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
  function createRealCarSlot(modelKey, plateIdx = 0, isMoving = false) {
    const g = new THREE.Group();
    g.name = VEHICLE_LABELS[modelKey] || '2026 Bremen Vehicle';

    loadCachedGltf(MODEL_URLS[modelKey] || MODEL_URLS.eqs)
      .then((gltf) => {
        const clone = cloneStaticGltf(gltf);
        g.add(clone);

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
      .catch(() => {});

    return g;
  }

  /** Helper to mount a real static GLB prop into a positioned anchor group. */
  function createRealPropSlot(urlKey, { shadowW = 0, shadowL = 0 } = {}) {
    const g = new THREE.Group();
    loadCachedGltf(MODEL_URLS[urlKey])
      .then((gltf) => {
        const clone = cloneStaticGltf(gltf);
        g.add(clone);
        if (shadowW > 0 && shadowL > 0) {
          const shadow = new THREE.Mesh(new THREE.PlaneGeometry(shadowW, shadowL), shadowMat);
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.y = 0.025;
          g.add(shadow);
        }
      })
      .catch(() => {});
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

  parkedSpecs.forEach((p, idx) => {
    const modelKey = modernFleetPool[p.idx % modernFleetPool.length];
    const car = createRealCarSlot(modelKey, idx, false);
    const y = sampleH(p.wx, p.wz);
    car.position.set(p.wx, y + 0.08, p.wz);
    car.rotation.y = p.yaw + (seededRandom(idx + 7, 3) - 0.5) * 0.05;
    root.add(car);
  });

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
  const chargerScreenMat = new THREE.MeshStandardNodeMaterial({
    color: 0x18658c,
    emissive: 0x24a2db,
    emissiveIntensity: 0.85,
    roughness: 0.16,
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
    const cg = createRealPropSlot('ev_charger', { shadowW: 1.0, shadowL: 0.85 });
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
  }

  // =========================================================================
  // 3. 2026 BSAG DIGITAL TRANSIT DISPLAY (DFI) + REAL BREMEN BIKES, E-BIKES,
  //    LASTENRÄDER (CARGO BIKES) & SCOOTERS!
  // =========================================================================
  {
    const dfiX = -100.2;
    const dfiZ = 197.8;
    const dfiG = new THREE.Group();
    dfiG.position.set(dfiX, sampleH(dfiX, dfiZ) + 0.10, dfiZ);
    dfiG.rotation.y = 0.142;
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
    { lx: -3.5, lz: 23.5, yaw: TOWER_ROTATION, bikes: 4, cargo: true, scooters: 2 },   // ATLANTIC Hotel open forecourt
    { lx: 22, lz: 16, yaw: TOWER_ROTATION + 0.1, bikes: 4, cargo: true, scooters: 1 }, // Sattelplatz behind Grandstand
    { wx: -109.5, wz: 196.2, yaw: 0.142, bikes: 3, cargo: false, scooters: 1 },   // Rennplatz Bus 25 stop
  ];
  bikeClusters.forEach((cl, ci) => {
    const [cx, cz] = cl.wx !== undefined ? [cl.wx, cl.wz] : towerToWorld(cl.lx, cl.lz);
    const cy = sampleH(cx, cz);
    const cg = new THREE.Group();
    cg.position.set(cx, cy + 0.08, cz);
    cg.rotation.y = cl.yaw;
    for (let i = 0; i < cl.bikes; i++) {
      // Steel Bremen Anlehnbügel U-bar rack
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.025, 6, 12, Math.PI), alloyMat);
      hoop.position.set(i * 1.18, 0.42, 0);
      hoop.rotation.y = Math.PI / 2;
      cg.add(hoop);

      const bikeKey = cl.cargo && i === 0
        ? 'bike_cargo'
        : (ci + i) % 2 === 0
          ? 'bike_ebike'
          : 'bike_city';
      const bike = createRealPropSlot(bikeKey, { shadowW: 0.72, shadowL: bikeKey === 'bike_cargo' ? 2.25 : 1.75 });
      bike.position.set(i * 1.18 + 0.24, 0, 0.05);
      bike.rotation.y = 0.08 * ((i % 2) ? 1 : -1);
      cg.add(bike);
    }
    for (let s = 0; s < cl.scooters; s++) {
      const sc = createRealPropSlot('escooter', { shadowW: 0.85, shadowL: 1.75 });
      sc.position.set(cl.bikes * 1.18 + 0.85 + s * 1.15, 0, 0.18);
      sc.rotation.y = 0.28 + s * 0.35;
      cg.add(sc);
    }
    root.add(cg);
  });

  // DHL Packstation (2026 bright yellow & red German parcel locker near entrance/Tankstelle!)
  {
    const px = -12.5;
    const pz = 238.0;
    const pg = new THREE.Group();
    pg.position.set(px, sampleH(px, pz) + 0.06, pz);
    pg.rotation.y = 0.12;
    const dhlYellow = new THREE.MeshStandardNodeMaterial({ color: 0xf2c400, roughness: 0.38, metalness: 0.12 });
    const dhlRed = new THREE.MeshStandardNodeMaterial({ color: 0xcc1820, roughness: 0.40, metalness: 0.12 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.25, 0.78), dhlYellow);
    body.position.y = 1.12;
    body.castShadow = true;
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.78, 0.14, 1.15), dhlRed);
    canopy.position.set(0, 2.28, 0.16);
    const term = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, 0.05), chargerScreenMat);
    term.position.set(0, 1.32, 0.40);
    pg.add(body, canopy, term);
    root.add(pg);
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

  const eastSampler = buildPolylineSampler(eastboundPts);
  const westSampler = buildPolylineSampler(westboundPts);

  // Authentic 2026 BSAG Mercedes-Benz eCitaro G Articulated Electric Bus (BSAG Crimson Red & White!)
  const busRoot = new THREE.Group();
  busRoot.name = 'BSAG Line 25 Mercedes-Benz eCitaro G (2026 Electric)';
  const bsagWhite = new THREE.MeshStandardNodeMaterial({ color: 0xf0f2ee, roughness: 0.28, metalness: 0.14 });
  const bsagRed = new THREE.MeshStandardNodeMaterial({ color: 0xc4162a, roughness: 0.32, metalness: 0.18 });
  const bsagDark = new THREE.MeshStandardNodeMaterial({ color: 0x23282c, roughness: 0.45, metalness: 0.4 });
  const busCabinWarm = new THREE.MeshStandardNodeMaterial({
    color: 0x162228,
    emissive: 0xffd288,
    emissiveIntensity: 0.12,
    roughness: 0.10,
    metalness: 0.26,
  });

  const busAdd = (size, pos, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    m.position.set(...pos);
    m.castShadow = true;
    m.receiveShadow = true;
    busRoot.add(m);
    return m;
  };
  busAdd([2.55, 2.52, 8.8], [0, 1.66, 4.6], bsagWhite);
  busAdd([2.58, 0.72, 8.84], [0, 0.76, 4.6], bsagRed);
  busAdd([2.59, 0.22, 8.84], [0, 2.82, 4.6], bsagRed);
  busAdd([2.60, 1.24, 8.35], [0, 1.94, 4.65], busCabinWarm);
  busAdd([2.44, 2.42, 1.45], [0, 1.62, -0.55], bsagDark);
  busAdd([2.55, 2.52, 7.6], [0, 1.66, -5.05], bsagWhite);
  busAdd([2.58, 0.72, 7.64], [0, 0.76, -5.05], bsagRed);
  busAdd([2.59, 0.22, 7.64], [0, 2.82, -5.05], bsagRed);
  busAdd([2.60, 1.24, 7.10], [0, 1.94, -5.05], busCabinWarm);
  busAdd([1.72, 0.34, 4.8], [0, 3.08, 4.5], bsagWhite);
  busAdd([1.72, 0.34, 3.6], [0, 3.08, -4.8], bsagWhite);
  const busLedTex = createLedDisplayTexture(['25 WEIDEDAMM-SÜD'], 512, 96);
  const busLedMat = new THREE.MeshStandardNodeMaterial({
    map: busLedTex,
    emissiveMap: busLedTex,
    emissive: 0xffffff,
    emissiveIntensity: 1.25,
    roughness: 0.22,
  });
  const frontLed = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 0.32), busLedMat);
  frontLed.position.set(0, 2.54, 9.02);
  busRoot.add(frontLed);
  const sideLed = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 0.26), busLedMat);
  sideLed.rotation.y = Math.PI / 2;
  sideLed.position.set(1.305, 2.44, 6.2);
  busRoot.add(sideLed);
  busAdd([2.15, 0.14, 0.08], [0, 0.86, 9.02], headlightMat);
  busAdd([2.18, 0.16, 0.08], [0, 0.94, -8.87], taillightMat);
  const busWheels = [];
  for (const wz of [6.8, 1.2, -5.8]) {
    for (const wx of [-1.22, 1.22]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.50, 0.50, 0.32, 14), tireMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(wx, 0.50, wz);
      busRoot.add(w);
      busWheels.push(w);
    }
  }
  root.add(busRoot);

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
    const mesh = createRealCarSlot(td.model, i + 2, true);
    root.add(mesh);
    trafficAgents.push({
      mesh,
      sampler: td.sampler,
      dist: td.dist % td.sampler.totalLen,
      speed: td.speed,
      laneOff: td.laneOff,
    });
  });

  let busDist = (busStopDist - 32 + westSampler.totalLen) % westSampler.totalLen;
  let busStopTimer = 0;
  let busWasAtStop = false;

  function update(delta, weatherState = null) {
    const dt = Math.min(0.08, Math.max(0.001, delta));
    const dusk = 1 - THREE.MathUtils.smoothstep(weatherState?.daylight ?? 0.8, 0.08, 0.55);

    headlightMat.emissiveIntensity = 0.45 + dusk * 2.2;
    taillightMat.emissiveIntensity = 0.55 + dusk * 1.9;
    busCabinWarm.emissiveIntensity = 0.06 + dusk * 0.82;
    amberLedMat.emissiveIntensity = 0.85 + dusk * 0.9;

    for (const a of trafficAgents) {
      a.dist = (a.dist + a.speed * dt) % a.sampler.totalLen;
      const p = a.sampler.sample(a.dist);
      const rx = -Math.cos(p.yaw) * a.laneOff;
      const rz = Math.sin(p.yaw) * a.laneOff;
      const wx = p.x + rx;
      const wz = p.z + rz;
      const wy = sampleH(wx, wz);
      a.mesh.position.set(wx, wy + 0.07, wz);
      a.mesh.rotation.set(0, p.yaw, 0);
    }

    const distToStop = ((busStopDist - busDist) + westSampler.totalLen) % westSampler.totalLen;
    let busSpeed = 10.6;
    if (busStopTimer > 0) {
      busStopTimer -= dt;
      busSpeed = 0;
    } else if (distToStop < 2.2 && !busWasAtStop) {
      busStopTimer = 7.0;
      busWasAtStop = true;
      busSpeed = 0;
    } else if (distToStop < 28 && !busWasAtStop) {
      busSpeed = THREE.MathUtils.lerp(2.2, 10.6, distToStop / 28);
    } else if (distToStop > 45) {
      busWasAtStop = false;
    }

    busDist = (busDist + busSpeed * dt) % westSampler.totalLen;
    const bp = westSampler.sample(busDist);
    const curbPull = busStopTimer > 0 || (distToStop < 28 && !busWasAtStop) ? 2.1 : 1.45;
    const bwx = bp.x - Math.cos(bp.yaw) * curbPull;
    const bwz = bp.z + Math.sin(bp.yaw) * curbPull;
    const bwy = sampleH(bwx, bwz);
    busRoot.position.set(bwx, bwy + 0.08, bwz);
    busRoot.rotation.set(0, bp.yaw, 0);
    for (const w of busWheels) {
      w.rotation.x += (busSpeed * dt) / 0.50;
    }
  }

  return {
    root,
    parkedCarCount: parkedSpecs.length,
    trafficCount: trafficAgents.length + 1,
    busRoot,
    update,
  };
}
