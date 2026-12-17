import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
  seededRandom,
} from '../config/site.js';

/**
 * Modern 2026 Bremen vehicles, live Ludwig-Roselius-Allee traffic, animated
 * BSAG Mercedes-Benz eCitaro G (Line 25), swb/EnBW EV hyperchargers, Lastenräder,
 * e-scooters, BSAG digital transit display, DHL Packstation, and stable details.
 *
 * Replaces flat orthophoto blobs and legacy 2-box placeholder cars with sculpted
 * multi-part PBR silhouettes grounded in 2026 Bremen (including locally built
 * Mercedes-Benz Werk Bremen EQE/GLC models and HB · ...E license plates).
 */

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

/** Build a smoothly extruded side-profile body mesh centered on X (width W along X, length along Z). */
function makeProfileExtrusion(pointsYZ, widthX, mat) {
  const shape = new THREE.Shape();
  pointsYZ.forEach(([z, y], idx) => {
    if (idx === 0) shape.moveTo(z, y);
    else shape.lineTo(z, y);
  });
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: widthX,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.045,
    bevelSegments: 2,
    curveSegments: 4,
  });
  // ExtrudeGeometry builds in XY and extrudes along +Z -> rotate +90 Y so profile X->-Z, Z->+X
  geom.translate(0, 0, -widthX * 0.5);
  geom.rotateY(-Math.PI / 2);
  geom.computeVertexNormals();
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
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

  // Shared PBR materials
  const glassMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x111920,
    roughness: 0.08,
    metalness: 0.25,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  });
  const trimBlackMat = new THREE.MeshStandardNodeMaterial({ color: 0x1a1e22, roughness: 0.56, metalness: 0.22 });
  const tireMat = new THREE.MeshStandardNodeMaterial({ color: 0x16181a, roughness: 0.90, metalness: 0.02 });
  const alloyMat = new THREE.MeshStandardNodeMaterial({ color: 0xc8cfd4, roughness: 0.24, metalness: 0.84 });
  const chromeMat = new THREE.MeshStandardNodeMaterial({ color: 0xdce2e6, roughness: 0.16, metalness: 0.92 });
  const headlightMat = new THREE.MeshStandardNodeMaterial({
    color: 0xf4f8ff,
    emissive: 0xeaf4ff,
    emissiveIntensity: 0.45,
    roughness: 0.12,
  });
  const headlightParkedMat = new THREE.MeshStandardNodeMaterial({
    color: 0xd8e0e6,
    emissive: 0x9ab4cc,
    emissiveIntensity: 0.08,
    roughness: 0.12,
  });
  const taillightMat = new THREE.MeshStandardNodeMaterial({
    color: 0xb81818,
    emissive: 0xff2218,
    emissiveIntensity: 0.55,
    roughness: 0.18,
  });
  const taillightParkedMat = new THREE.MeshStandardNodeMaterial({
    color: 0x7a1618,
    emissive: 0x450808,
    emissiveIntensity: 0.08,
    roughness: 0.22,
  });
  const amberLedMat = new THREE.MeshStandardNodeMaterial({
    color: 0xffb830,
    emissive: 0xff9a14,
    emissiveIntensity: 0.9,
    roughness: 0.28,
  });

  // Shared wheel geometry (radius 0.34 m)
  const wheelTireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
  wheelTireGeo.rotateZ(Math.PI / 2);
  const wheelRimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.252, 10);
  wheelRimGeo.rotateZ(Math.PI / 2);
  const wheelHubGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.262, 8);
  wheelHubGeo.rotateZ(Math.PI / 2);

  // Shared Bremen EU plate pool
  const plateCodes = [
    'HB · EQ 2026E',
    'HB · MB 418E',
    'HB · VW 704E',
    'HB · BZ 1899E',
    'HB · SV 1907E',
    'HB · VQ 312E',
    'HB · TY 880E',
    'HB · HB 260E',
  ];
  const plateMats = plateCodes.map(
    (code) => new THREE.MeshStandardNodeMaterial({ map: createBremenPlateTexture(code), roughness: 0.36, metalness: 0.08 })
  );

  /**
   * 2026 Bremen Vehicle Specs (locally built Mercedes-Benz EQE / GLC + VW ID.7 / ID.Buzz + Porsche Taycan + eSprinter)
   * Local vehicle coordinates: +Z = front, -Z = rear, +Y = up, X = width.
   */
  const VEHICLE_SPECS = {
    eqe: {
      label: 'Mercedes-Benz EQE (2026, Werk Bremen)',
      width: 1.86,
      wheelBase: 1.48,
      trackX: 0.88,
      wheelR: 0.34,
      bodyPts: [
        [-2.32, 0.34], [-2.36, 0.78], [-2.22, 0.96], [-1.72, 1.04],
        [1.18, 1.00], [2.18, 0.88], [2.36, 0.66], [2.30, 0.32],
      ],
      cabinPts: [
        [-1.66, 0.96], [-1.05, 1.42], [0.45, 1.45], [1.28, 0.95],
      ],
      cabinW: 1.54,
      lightbarZ: 2.38,
      tailbarZ: -2.38,
      lightY: 0.74,
      tailY: 0.84,
      plateFrontZ: 2.40,
      plateRearZ: -2.39,
      plateY: 0.50,
    },
    glc: {
      label: 'Mercedes-Benz GLC / EQA SUV (2026, Werk Bremen)',
      width: 1.90,
      wheelBase: 1.44,
      trackX: 0.90,
      wheelR: 0.37,
      bodyPts: [
        [-2.24, 0.38], [-2.28, 0.96], [-2.12, 1.12], [-1.75, 1.16],
        [1.15, 1.12], [2.14, 1.02], [2.28, 0.78], [2.22, 0.36],
      ],
      cabinPts: [
        [-1.96, 1.08], [-1.62, 1.62], [0.46, 1.64], [1.22, 1.06],
      ],
      cabinW: 1.60,
      lightbarZ: 2.30,
      tailbarZ: -2.30,
      lightY: 0.88,
      tailY: 0.98,
      plateFrontZ: 2.32,
      plateRearZ: -2.31,
      plateY: 0.58,
      roofRails: true,
    },
    id7: {
      label: 'VW ID.7 Tourer (2026)',
      width: 1.85,
      wheelBase: 1.48,
      trackX: 0.88,
      wheelR: 0.34,
      bodyPts: [
        [-2.38, 0.33], [-2.40, 0.82], [-2.20, 1.00], [1.22, 0.98],
        [2.24, 0.86], [2.38, 0.64], [2.32, 0.32],
      ],
      cabinPts: [
        [-2.08, 0.96], [-1.66, 1.46], [0.50, 1.48], [1.30, 0.94],
      ],
      cabinW: 1.54,
      lightbarZ: 2.40,
      tailbarZ: -2.42,
      lightY: 0.74,
      tailY: 0.86,
      plateFrontZ: 2.41,
      plateRearZ: -2.43,
      plateY: 0.48,
    },
    idbuzz: {
      label: 'VW ID. Buzz (2026 Two-Tone EV)',
      width: 1.94,
      wheelBase: 1.49,
      trackX: 0.92,
      wheelR: 0.36,
      twoTone: true,
      bodyPts: [
        [-2.26, 0.36], [-2.28, 1.06], [2.18, 1.04], [2.30, 0.76], [2.24, 0.36],
      ],
      cabinPts: [
        [-2.22, 1.02], [-2.12, 1.88], [1.38, 1.88], [2.14, 1.02],
      ],
      cabinW: 1.84,
      lightbarZ: 2.32,
      tailbarZ: -2.30,
      lightY: 0.90,
      tailY: 1.04,
      plateFrontZ: 2.33,
      plateRearZ: -2.31,
      plateY: 0.56,
    },
    taycan: {
      label: 'Porsche Taycan (2026)',
      width: 1.94,
      wheelBase: 1.46,
      trackX: 0.92,
      wheelR: 0.34,
      bodyPts: [
        [-2.36, 0.28], [-2.40, 0.72], [-2.22, 0.90], [1.10, 0.88],
        [2.24, 0.76], [2.42, 0.54], [2.34, 0.27],
      ],
      cabinPts: [
        [-1.60, 0.84], [-0.95, 1.32], [0.40, 1.34], [1.22, 0.84],
      ],
      cabinW: 1.56,
      lightbarZ: 2.44,
      tailbarZ: -2.42,
      lightY: 0.65,
      tailY: 0.76,
      plateFrontZ: 2.45,
      plateRearZ: -2.43,
      plateY: 0.42,
    },
    esprinter: {
      label: 'Mercedes-Benz eSprinter (2026 Electric Van)',
      width: 1.98,
      wheelBase: 1.72,
      trackX: 0.94,
      wheelR: 0.37,
      bodyPts: [
        [-2.68, 0.38], [-2.70, 1.18], [2.32, 1.12], [2.62, 0.86], [2.56, 0.38],
      ],
      cabinPts: [
        [-2.66, 1.12], [-2.60, 2.36], [1.34, 2.34], [2.24, 1.10],
      ],
      cabinW: 1.92,
      solidCargoBox: true,
      lightbarZ: 2.64,
      tailbarZ: -2.72,
      lightY: 0.88,
      tailY: 0.96,
      plateFrontZ: 2.65,
      plateRearZ: -2.73,
      plateY: 0.54,
    },
  };

  function createModernVehicle(modelKey, paintHex, plateIdx = 0, isMoving = false) {
    const spec = VEHICLE_SPECS[modelKey] || VEHICLE_SPECS.eqe;
    const g = new THREE.Group();
    g.name = spec.label;

    const paintMat = new THREE.MeshPhysicalNodeMaterial({
      color: paintHex,
      roughness: modelKey === 'esprinter' ? 0.34 : 0.20,
      metalness: modelKey === 'esprinter' ? 0.14 : 0.58,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
    });
    const upperMat = spec.twoTone
      ? new THREE.MeshPhysicalNodeMaterial({
          color: 0xf1f3ee,
          roughness: 0.22,
          metalness: 0.18,
          clearcoat: 0.85,
        })
      : spec.solidCargoBox
        ? paintMat
        : glassMat;

    // Sculpted lower body + upper cabin / greenhouse
    g.add(makeProfileExtrusion(spec.bodyPts, spec.width, paintMat));
    const cabinMesh = makeProfileExtrusion(spec.cabinPts, spec.cabinW, upperMat);
    g.add(cabinMesh);

    // For ID. Buzz two-tone or eSprinter cargo van, add sleek inset front & side glass band proud of bevel
    if (spec.twoTone) {
      const buzzSideGlass = new THREE.Mesh(new THREE.BoxGeometry(spec.cabinW + 0.16, 0.56, 3.85), glassMat);
      buzzSideGlass.position.set(0, 1.44, -0.05);
      const buzzWindshield = new THREE.Mesh(new THREE.BoxGeometry(spec.cabinW - 0.04, 0.66, 0.42), glassMat);
      buzzWindshield.position.set(0, 1.44, 1.88);
      buzzWindshield.rotation.x = -0.52;
      g.add(buzzSideGlass, buzzWindshield);
    } else if (spec.solidCargoBox) {
      const windshield = new THREE.Mesh(new THREE.BoxGeometry(spec.cabinW + 0.04, 0.82, 0.46), glassMat);
      windshield.position.set(0, 1.66, 1.88);
      windshield.rotation.x = -0.44;
      const cabSideGlass = new THREE.Mesh(new THREE.BoxGeometry(spec.cabinW + 0.16, 0.66, 1.05), glassMat);
      cabSideGlass.position.set(0, 1.66, 1.25);
      g.add(windshield, cabSideGlass);
      // Modern green "100% ELEKTRISCH · BREMEN" stripe along side
      const evStripe = new THREE.Mesh(
        new THREE.BoxGeometry(spec.width + 0.16, 0.18, 4.2),
        new THREE.MeshStandardNodeMaterial({ color: 0x1d9053, roughness: 0.42 })
      );
      evStripe.position.set(0, 0.92, -0.35);
      g.add(evStripe);
    } else {
      // Painted roof cap over glasshouse for authentic modern German sedan/SUV look
      const roofLen = modelKey === 'glc' || modelKey === 'id7' ? 2.10 : 1.48;
      const roofY = modelKey === 'glc' ? 1.67 : modelKey === 'taycan' ? 1.36 : 1.48;
      const roofCap = new THREE.Mesh(new THREE.BoxGeometry(spec.cabinW - 0.12, 0.055, roofLen), paintMat);
      roofCap.position.set(0, roofY, -0.34);
      g.add(roofCap);
    }

    // Optional roof rails on GLC / SUV
    if (spec.roofRails) {
      for (const rx of [-0.66, 0.66]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.055, 2.05), chromeMat);
        rail.position.set(rx, 1.72, -0.36);
        g.add(rail);
      }
    }

    // Lower dark aero rocker sills & front/rear diffuser valance
    const sill = new THREE.Mesh(new THREE.BoxGeometry(spec.width + 0.04, 0.14, spec.wheelBase * 2.9), trimBlackMat);
    sill.position.set(0, 0.30, 0);
    g.add(sill);

    // Sculpted side wing mirrors
    for (const sx of [-1, 1]) {
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.14), paintMat);
      mirror.position.set(sx * (spec.width * 0.5 + 0.10), spec.lightY + 0.28, 0.85);
      g.add(mirror);
    }

    // 2026 Full-width LED front DRL lightbar + glowing rear LED tailbar!
    const hlMat = isMoving ? headlightMat : headlightParkedMat;
    const tlMat = isMoving ? taillightMat : taillightParkedMat;
    const frontLightBar = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.88, 0.065, 0.06), hlMat);
    frontLightBar.position.set(0, spec.lightY, spec.lightbarZ);
    g.add(frontLightBar);
    // Distinct corner LED headlamp clusters
    for (const lx of [-spec.width * 0.38, spec.width * 0.38]) {
      const cluster = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.12, 0.08), hlMat);
      cluster.position.set(lx, spec.lightY, spec.lightbarZ - 0.02);
      g.add(cluster);
    }
    const rearLightBar = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.90, 0.075, 0.06), tlMat);
    rearLightBar.position.set(0, spec.tailY, spec.tailbarZ);
    g.add(rearLightBar);

    // Front & rear Bremen EU License Plates (`HB · ...E`)
    const pMat = plateMats[plateIdx % plateMats.length];
    const plateGeo = new THREE.PlaneGeometry(0.52, 0.115);
    const pFront = new THREE.Mesh(plateGeo, pMat);
    pFront.position.set(0, spec.plateY, spec.plateFrontZ);
    g.add(pFront);
    const pRear = new THREE.Mesh(plateGeo, pMat);
    pRear.rotation.y = Math.PI;
    pRear.position.set(0, spec.plateY, spec.plateRearZ);
    g.add(pRear);

    // 4 Detailed Alloy Wheels
    const wheels = [];
    const scaleR = spec.wheelR / 0.34;
    for (const wz of [spec.wheelBase, -spec.wheelBase]) {
      for (const wx of [-spec.trackX, spec.trackX]) {
        const wg = new THREE.Group();
        wg.position.set(wx, spec.wheelR, wz);
        wg.scale.set(1, scaleR, scaleR);
        const tire = new THREE.Mesh(wheelTireGeo, tireMat);
        const rim = new THREE.Mesh(wheelRimGeo, alloyMat);
        const hub = new THREE.Mesh(wheelHubGeo, trimBlackMat);
        wg.add(tire, rim, hub);
        g.add(wg);
        wheels.push(wg);
      }
    }

    // Subtle ground contact shadow beneath car
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(spec.width + 0.45, spec.wheelBase * 3.15),
      new THREE.MeshBasicMaterial({
        color: 0x050806,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.04;
    g.add(shadow);

    g.userData.wheels = wheels;
    return g;
  }

  // =========================================================================
  // 1. PARKED 2026 BREMEN CAR FLEET (ATLANTIC Hotel + East Event Plaza!)
  // =========================================================================
  const modernFleetPool = [
    ['eqe', 0x1e2328],     // Obsidian Black Mercedes-Benz EQE (Werk Bremen)
    ['glc', 0xd8ddd9],     // Polar White Mercedes-Benz GLC
    ['id7', 0x2c4a6b],     // Stonewashed Blue VW ID.7 Tourer
    ['idbuzz', 0x1d8a4e],  // Two-tone Bremen Emerald VW ID. Buzz!
    ['taycan', 0x4b535c],  // Volcano Grey Porsche Taycan
    ['eqe', 0x9aa3ab],     // High-Tech Silver Mercedes EQE
    ['glc', 0x1f3c33],     // Emerald Green Metallic Mercedes GLC
    ['id7', 0x8e2424],     // Kings Red VW ID.7
    ['idbuzz', 0x2e648c],  // Two-tone Starlight Blue VW ID. Buzz
    ['esprinter', 0xeceee8], // White Electric Mercedes eSprinter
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
  // ATLANTIC Hotel Arrival Drop-off (2 sleek EVs)
  {
    const [wx1, wz1] = towerToWorld(-24, 24.5);
    const [wx2, wz2] = towerToWorld(-31, 25.0);
    parkedSpecs.push({ wx: wx1, wz: wz1, yaw: TOWER_ROTATION + Math.PI * 0.5, idx: 4 });
    parkedSpecs.push({ wx: wx2, wz: wz2, yaw: TOWER_ROTATION + Math.PI * 0.5, idx: 0 });
  }
  // East Event Plaza lot
  for (let i = 0; i < 6; i++) {
    const [wx, wz] = towerToWorld(117 + i * 3.3, 33.5);
    parkedSpecs.push({ wx, wz, yaw: TOWER_ROTATION + Math.PI * 0.5, idx: i + 16 });
  }

  parkedSpecs.forEach((p, idx) => {
    const [modelKey, paintHex] = modernFleetPool[p.idx % modernFleetPool.length];
    const car = createModernVehicle(modelKey, paintHex, idx, false);
    const y = sampleH(p.wx, p.wz);
    car.position.set(p.wx, y + 0.08, p.wz);
    car.rotation.y = p.yaw + (seededRandom(idx + 7, 3) - 0.5) * 0.05;
    root.add(car);
  });

  // =========================================================================
  // 2. swb / EnBW 2026 EV HYPERCHARGER STATIONS (ATLANTIC Hotel Car Park)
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
    // Green painted EV bay pad
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 4.9), evBayPaintMat);
    bay.rotation.x = -Math.PI / 2;
    bay.rotation.z = -(TOWER_ROTATION + Math.PI * 0.46);
    bay.position.set(bx, by + 0.135, bz);
    bay.receiveShadow = true;
    root.add(bay);
  }
  // 2 Twin-port 300 kW Hypercharger pillars between bays (0-1 and 2-3)
  for (const offsetIdx of [0.5, 2.5]) {
    const [cx, cz] = towerToWorld(-48 + offsetIdx * 3.25, 40.6);
    const cy = sampleH(cx, cz);
    const cg = new THREE.Group();
    cg.position.set(cx, cy + 0.06, cz);
    cg.rotation.y = TOWER_ROTATION;
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.15, 0.42), chargerBodyMat);
    pillar.position.y = 1.08;
    pillar.castShadow = true;
    cg.add(pillar);
    // Glowing green swb-E / EnBW crown status bar
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.12, 0.44), chargerAccentMat);
    crown.position.y = 2.08;
    cg.add(crown);
    // Touch display screen
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.04), chargerScreenMat);
    screen.position.set(0, 1.38, 0.21);
    cg.add(screen);
    // Twin charging cable loops + protective steel bollards
    for (const sx of [-0.36, 0.36]) {
      const cable = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.024, 6, 12, Math.PI * 1.4), trimBlackMat);
      cable.position.set(sx, 0.96, 0.06);
      cg.add(cable);
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 8), alloyMat);
      bollard.position.set(sx * 1.65, 0.39, 0.52);
      bollard.castShadow = true;
      cg.add(bollard);
    }
    root.add(cg);
  }

  // =========================================================================
  // 3. 2026 BSAG DIGITAL TRANSIT DISPLAY (DFI) + BREMEN BIKES, LASTENRÄDER & E-SCOOTERS
  // =========================================================================
  // Digital real-time departure totem right beside the Rennplatz Bus 25 shelter!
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

  // Helper: 3D Bremen City Bicycle & Wooden-Box Cargo E-Bike (Lastenrad!)
  const bikeWheelGeo = new THREE.TorusGeometry(0.33, 0.028, 6, 16);
  const cargoWoodMat = new THREE.MeshStandardNodeMaterial({ color: 0x9c6c3b, roughness: 0.78 });
  const scooterCoralMat = new THREE.MeshStandardNodeMaterial({ color: 0xe85a47, roughness: 0.34, metalness: 0.35 });
  const scooterMintMat = new THREE.MeshStandardNodeMaterial({ color: 0x21c479, roughness: 0.34, metalness: 0.35 });

  function createBicycleMesh(frameHex = 0x1d4d3a, isCargo = false) {
    const bg = new THREE.Group();
    const frameMat = new THREE.MeshStandardNodeMaterial({ color: frameHex, roughness: 0.34, metalness: 0.55 });
    const rearW = new THREE.Mesh(bikeWheelGeo, tireMat);
    rearW.position.set(0, 0.34, -0.56);
    rearW.rotation.y = Math.PI / 2;
    const frontW = new THREE.Mesh(bikeWheelGeo, tireMat);
    frontW.position.set(0, isCargo ? 0.26 : 0.34, isCargo ? 0.95 : 0.56);
    if (isCargo) frontW.scale.setScalar(0.76);
    frontW.rotation.y = Math.PI / 2;
    bg.add(rearW, frontW);

    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, isCargo ? 1.55 : 1.02), frameMat);
    frame.position.set(0, 0.56, isCargo ? 0.15 : 0);
    bg.add(frame);
    const seatPost = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.52, 6), alloyMat);
    seatPost.position.set(0, 0.74, -0.22);
    seatPost.rotation.x = -0.22;
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.24), trimBlackMat);
    saddle.position.set(0, 1.00, -0.28);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.56, 6), alloyMat);
    stem.position.set(0, 0.78, 0.32);
    stem.rotation.x = -0.18;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.58, 6), trimBlackMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 1.04, 0.28);
    bg.add(seatPost, saddle, stem, bar);

    if (isCargo) {
      // Classic Bremen wooden Lastenrad front cargo box (Urban Arrow / Bakfiets style!)
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.46, 0.86), cargoWoodMat);
      box.position.set(0, 0.62, 0.52);
      box.castShadow = true;
      bg.add(box);
    }
    return bg;
  }

  function createEScooterMesh(isMint = false) {
    const sg = new THREE.Group();
    const mat = isMint ? scooterMintMat : scooterCoralMat;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.045, 0.96), mat);
    deck.position.set(0, 0.13, 0);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 1.04, 6), mat);
    stem.position.set(0, 0.64, 0.38);
    stem.rotation.x = -0.14;
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.44, 6), trimBlackMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 1.14, 0.30);
    for (const wz of [-0.42, 0.42]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 10), tireMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(0, 0.11, wz);
      sg.add(w);
    }
    sg.add(deck, stem, bar);
    return sg;
  }

  // Place Bremen bike racks (Anlehnbügel), bicycles, Lastenräder, and shared e-scooters
  const bikeClusters = [
    { lx: -6, lz: 19, yaw: TOWER_ROTATION, bikes: 4, cargo: true, scooters: 2 },   // ATLANTIC Hotel entrance
    { lx: 22, lz: 16, yaw: TOWER_ROTATION + 0.1, bikes: 4, cargo: true, scooters: 2 }, // Sattelplatz behind Grandstand
    { wx: -109.5, wz: 196.2, yaw: 0.142, bikes: 3, cargo: false, scooters: 2 },   // Rennplatz Bus 25 stop
  ];
  const bikePalette = [0x1d9053, 0x22364d, 0x8f2424, 0xd8c84a, 0x2b2e30];
  bikeClusters.forEach((cl, ci) => {
    const [cx, cz] = cl.wx !== undefined ? [cl.wx, cl.wz] : towerToWorld(cl.lx, cl.lz);
    const cy = sampleH(cx, cz);
    const cg = new THREE.Group();
    cg.position.set(cx, cy + 0.08, cz);
    cg.rotation.y = cl.yaw;
    for (let i = 0; i < cl.bikes; i++) {
      // Steel U-bar rack
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.025, 6, 12, Math.PI), alloyMat);
      hoop.position.set(i * 1.05, 0.42, 0);
      hoop.rotation.y = Math.PI / 2;
      cg.add(hoop);
      const bike = createBicycleMesh(bikePalette[(ci * 3 + i) % bikePalette.length], cl.cargo && i === 0);
      bike.position.set(i * 1.05 + 0.20, 0, 0.05);
      bike.rotation.y = 0.08 * ((i % 2) ? 1 : -1);
      cg.add(bike);
    }
    for (let s = 0; s < cl.scooters; s++) {
      const sc = createEScooterMesh((ci + s) % 2 === 0);
      sc.position.set(cl.bikes * 1.05 + 0.55 + s * 0.62, 0, 0.15);
      sc.rotation.y = 0.35 + s * 0.42;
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
  // 4. ANIMATED 2026 BSAG MERCEDES-BENZ eCITARO G (LINE 25) + LIVE TRAFFIC!
  // =========================================================================
  // Extract exact Ludwig-Roselius-Allee OSM carriageways from site-nature.json!
  const lraRoads = (natureData?.roads || []).filter(
    (r) => r.name === 'Ludwig-Roselius-Allee' && r.points?.length >= 8
  );
  // Fallback surveyed spline if natureData lacks named road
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

  // Build authentic 2026 BSAG Mercedes-Benz eCitaro G Articulated Electric Bus (BSAG Crimson Red & White!)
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
  // Local +Z = bus forward direction! Total length 18.1 m
  // Front section (+1.1 .. +9.0), bellows (-0.5 .. +1.1), rear section (-9.0 .. -0.5)
  busAdd([2.55, 2.52, 8.8], [0, 1.66, 4.6], bsagWhite);
  busAdd([2.58, 0.72, 8.84], [0, 0.76, 4.6], bsagRed);
  busAdd([2.59, 0.22, 8.84], [0, 2.82, 4.6], bsagRed);
  busAdd([2.60, 1.24, 8.35], [0, 1.94, 4.65], busCabinWarm);
  // Articulated accordion bellows
  busAdd([2.44, 2.42, 1.45], [0, 1.62, -0.55], bsagDark);
  // Rear section
  busAdd([2.55, 2.52, 7.6], [0, 1.66, -5.05], bsagWhite);
  busAdd([2.58, 0.72, 7.64], [0, 0.76, -5.05], bsagRed);
  busAdd([2.59, 0.22, 7.64], [0, 2.82, -5.05], bsagRed);
  busAdd([2.60, 1.24, 7.10], [0, 1.94, -5.05], busCabinWarm);
  // Modern eCitaro rooftop electric battery pods
  busAdd([1.72, 0.34, 4.8], [0, 3.08, 4.5], bsagWhite);
  busAdd([1.72, 0.34, 3.6], [0, 3.08, -4.8], bsagWhite);
  // Glowing amber LED destination matrix (`25 WEIDEDAMM-SÜD`) on front & side!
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
  // Headlights, taillights & Bremen BSAG plate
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

  // Locate arc-length distance of the Rennplatz Bus 25 Stop along westboundPts so the bus pauses cleanly there!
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

  // Spawn 10 live cruising 2026 Bremen traffic cars along both carriageways of Ludwig-Roselius-Allee!
  const trafficAgents = [];
  const trafficDefs = [
    { sampler: eastSampler, dist: 80, speed: 12.8, model: 'eqe', color: 0x1e2328, laneOff: 1.6 },
    { sampler: eastSampler, dist: 245, speed: 13.6, model: 'id7', color: 0x2c4a6b, laneOff: 1.6 },
    { sampler: eastSampler, dist: 430, speed: 12.2, model: 'glc', color: 0xd8ddd9, laneOff: 1.6 },
    { sampler: eastSampler, dist: 620, speed: 11.4, model: 'idbuzz', color: 0x1d8a4e, laneOff: 1.6 },
    { sampler: eastSampler, dist: 820, speed: 14.1, model: 'taycan', color: 0x4b535c, laneOff: 1.6 },
    { sampler: westSampler, dist: 120, speed: 13.0, model: 'glc', color: 0x1f3c33, laneOff: 1.5 },
    { sampler: westSampler, dist: 310, speed: 12.4, model: 'eqe', color: 0x9aa3ab, laneOff: 1.5 },
    { sampler: westSampler, dist: 510, speed: 11.8, model: 'esprinter', color: 0xf2c400, laneOff: 1.5 }, // DHL electric van!
    { sampler: westSampler, dist: 720, speed: 13.5, model: 'id7', color: 0x8e2424, laneOff: 1.5 },
    { sampler: westSampler, dist: 910, speed: 12.9, model: 'idbuzz', color: 0x2e648c, laneOff: 1.5 },
  ];

  trafficDefs.forEach((td, i) => {
    const mesh = createModernVehicle(td.model, td.color, i + 2, true);
    root.add(mesh);
    trafficAgents.push({
      mesh,
      sampler: td.sampler,
      dist: td.dist % td.sampler.totalLen,
      speed: td.speed,
      laneOff: td.laneOff,
    });
  });

  // Bus state (starts near Rennplatz stop so visitors walking south see Line 25 arrive & depart!)
  let busDist = (busStopDist - 32 + westSampler.totalLen) % westSampler.totalLen;
  let busStopTimer = 0;
  let busWasAtStop = false;

  function update(delta, weatherState = null) {
    const dt = Math.min(0.08, Math.max(0.001, delta));
    const dusk = 1 - THREE.MathUtils.smoothstep(weatherState?.daylight ?? 0.8, 0.08, 0.55);

    // Dynamically boost 2026 LED headlights, taillights, and bus cabin warmth at dusk/night!
    headlightMat.emissiveIntensity = 0.45 + dusk * 2.2;
    taillightMat.emissiveIntensity = 0.55 + dusk * 1.9;
    busCabinWarm.emissiveIntensity = 0.06 + dusk * 0.82;
    amberLedMat.emissiveIntensity = 0.85 + dusk * 0.9;

    // Advance live traffic cars cleanly along surveyed OSM lanes
    for (const a of trafficAgents) {
      a.dist = (a.dist + a.speed * dt) % a.sampler.totalLen;
      const p = a.sampler.sample(a.dist);
      // Right-hand lane lateral offset perpendicular to travel yaw
      const rx = -Math.cos(p.yaw) * a.laneOff;
      const rz = Math.sin(p.yaw) * a.laneOff;
      const wx = p.x + rx;
      const wz = p.z + rz;
      const wy = sampleH(wx, wz);
      a.mesh.position.set(wx, wy + 0.07, wz);
      a.mesh.rotation.set(0, p.yaw, 0);
      for (const w of a.mesh.userData.wheels || []) {
        w.rotation.x += (a.speed * dt) / 0.34;
      }
    }

    // Advance BSAG eCitaro G Bus 25 with realistic gentle stop at Rennplatz Haltestelle!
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
    // Pull right toward the Rennplatz curb when stopping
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
