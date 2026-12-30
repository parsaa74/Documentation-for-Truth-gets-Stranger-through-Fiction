import * as THREE from 'three/webgpu';
import { TOWER_ROTATION, towerLocalToWorld } from '../config/site.js';
import { loadCachedGltf, cloneStaticGltf } from './gltfAssets.js';
import { BIKE_GEOMETRY, BIKE_PROFILES, createCyclingController } from './cyclingBiomechanics.js';

const BIKE_GLB_URL = './assets/models/bremen2026/bike_ebike.glb';
const WHEEL_RADIUS = BIKE_GEOMETRY.wheelRadius;
const FRONT_HUB_Y = BIKE_GEOMETRY.frontHub.y;
const FRONT_HUB_Z = BIKE_GEOMETRY.frontHub.z;
const REAR_HUB_Y = BIKE_GEOMETRY.rearHub.y;
const REAR_HUB_Z = BIKE_GEOMETRY.rearHub.z;
const BB_Y = BIKE_GEOMETRY.bottomBracket.y;
const BB_Z = BIKE_GEOMETRY.bottomBracket.z;
const PEDAL_R_Y = 0.307;
const PEDAL_R_Z = 0.053;
const PEDAL_L_Y = 0.308;
const PEDAL_L_Z = -0.2785;
const PARKED_TILT_RAD = 0.11;
const PICKUP_RING_MAX_DIST = 10.0;
const WHEEL_OFFSET_MAX_M = 0.014; // stays strictly inside front-fender/fork crown clearance

const DRIVETRAIN_MAT_NAMES = new Set([
  'Material.057',
  'Material.055',
  'Steel',
  'Material.058',
  'Material.056',
]);
const PEDAL_MAT_NAMES = new Set(['Material.055', 'Steel', 'Material.056']);
const _drivetrainSplitCache = new WeakMap();

/** Build a compact, pivot-centered BufferGeometry from a subset of triangle indices. */
function buildPartitionGeometry(srcGeo, triVertIndices, shiftY = 0, shiftZ = 0) {
  if (!triVertIndices.length) return null;
  const remap = new Map();
  const oldIndices = [];
  const newIndices = new Uint32Array(triVertIndices.length);
  for (let i = 0; i < triVertIndices.length; i++) {
    const ov = triVertIndices[i];
    let nv = remap.get(ov);
    if (nv === undefined) {
      nv = oldIndices.length;
      remap.set(ov, nv);
      oldIndices.push(ov);
    }
    newIndices[i] = nv;
  }

  const dst = new THREE.BufferGeometry();
  const vCount = oldIndices.length;
  for (const attrName of Object.keys(srcGeo.attributes)) {
    const srcAttr = srcGeo.attributes[attrName];
    const itemSize = srcAttr.itemSize;
    const TypedArrayCtor = srcAttr.array.constructor;
    const dstArr = new TypedArrayCtor(vCount * itemSize);
    const isPos = attrName === 'position';
    for (let i = 0; i < vCount; i++) {
      const ov = oldIndices[i];
      const baseDst = i * itemSize;
      if (isPos) {
        dstArr[baseDst] = srcAttr.getX(ov);
        dstArr[baseDst + 1] = srcAttr.getY(ov) - shiftY;
        dstArr[baseDst + 2] = srcAttr.getZ(ov) - shiftZ;
      } else {
        const baseSrc = ov * itemSize;
        for (let k = 0; k < itemSize; k++) {
          dstArr[baseDst + k] = srcAttr.array[baseSrc + k];
        }
      }
    }
    dst.setAttribute(attrName, new THREE.BufferAttribute(dstArr, itemSize, srcAttr.normalized));
  }
  const indexArr = vCount <= 65535 ? new Uint16Array(newIndices) : newIndices;
  dst.setIndex(new THREE.BufferAttribute(indexArr, 1));
  dst.computeBoundingBox();
  dst.computeBoundingSphere();
  return dst;
}

/**
 * Surgically partition a `Bike_Frame` sub-mesh into static frame, rotating crankset+chainring,
 * and independent counter-rotating left & right pedal geometries (memoized per shared BufferGeometry).
 */
function partitionDrivetrainGeometry(srcGeo, matName) {
  let cached = _drivetrainSplitCache.get(srcGeo);
  if (cached) return cached;

  const pos = srcGeo.getAttribute('position');
  if (!pos) return null;
  const idx = srcGeo.getIndex();
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  const isPedalMat = PEDAL_MAT_NAMES.has(matName);
  const isCrankMat = matName === 'Material.057';
  const isSpindleMat = isCrankMat || matName === 'Steel';
  const isChainringMat = matName === 'Material.055' || matName === 'Steel' || matName === 'Material.058';

  const frameTris = [];
  const crankTris = [];
  const pedalLTris = [];
  const pedalRTris = [];

  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);

    const mx = (ax + bx + cx) * (1 / 3);
    const my = (ay + by + cy) * (1 / 3);
    const mz = (az + bz + cz) * (1 / 3);
    const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
    const minY = Math.min(ay, by, cy), maxY = Math.max(ay, by, cy);
    const minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);

    let bucket = frameTris;
    if (isPedalMat && mx < -0.070 && my > 0.270 && my < 0.355 && mz > -0.005 && mz < 0.115) {
      bucket = pedalRTris;
    } else if (isPedalMat && mx > 0.056 && my > 0.275 && my < 0.355 && mz > -0.335 && mz < -0.220) {
      bucket = pedalLTris;
    } else if (isCrankMat && maxX < -0.0585 && minY > 0.278 && maxY < 0.342 && minZ > -0.145 && maxZ < 0.095) {
      bucket = crankTris;
    } else if (isCrankMat && minX > 0.048 && minY > 0.278 && maxY < 0.335 && minZ > -0.315 && maxZ < -0.085) {
      bucket = crankTris;
    } else if (isSpindleMat || isChainringMat) {
      const dA = Math.hypot(ay - BB_Y, az - BB_Z);
      const dB = Math.hypot(by - BB_Y, bz - BB_Z);
      const dC = Math.hypot(cy - BB_Y, cz - BB_Z);
      const dMax = Math.max(dA, dB, dC);
      if (isSpindleMat && dMax < 0.018 && minX > -0.075 && maxX < 0.068) {
        bucket = crankTris;
      } else if (
        isChainringMat &&
        minX > -0.070 &&
        maxX < -0.046 &&
        dMax < 0.092 &&
        Math.hypot(my - BB_Y, mz - BB_Z) > 0.005
      ) {
        bucket = crankTris;
      }
    }
    bucket.push(a, b, c);
  }

  if (!crankTris.length && !pedalLTris.length && !pedalRTris.length) {
    cached = { untouched: true };
  } else {
    cached = {
      untouched: false,
      frame: buildPartitionGeometry(srcGeo, frameTris, 0, 0),
      crank: buildPartitionGeometry(srcGeo, crankTris, BB_Y, BB_Z),
      pedalL: buildPartitionGeometry(srcGeo, pedalLTris, PEDAL_L_Y, PEDAL_L_Z),
      pedalR: buildPartitionGeometry(srcGeo, pedalRTris, PEDAL_R_Y, PEDAL_R_Z),
    };
  }
  _drivetrainSplitCache.set(srcGeo, cached);
  return cached;
}

const SURFACE_ROUGHNESS = {
  asphalt: 0.14,
  concrete_interior: 0.10,
  wood: 0.34,
  metal_stair: 0.40,
  turf: 0.58,
  wet_turf: 0.64,
  snow: 0.46,
  sand: 0.72,
  gravel: 0.92,
};

const _lampOrigin = new THREE.Vector3();
const _tailNormalCol = new THREE.Color(0xff2418);
const _tailBrakeCol = new THREE.Color(0xff4412);
const _driftContactWorld = new THREE.Vector3();
const _driftDummyObj = new THREE.Object3D();
const DRIFT_SPRAY_COUNT = 36;
const DRIFT_SURFACE_COLORS = {
  gravel: 0xb9a487,
  sand: 0xcab896,
  turf: 0x5c6844,
  wet_turf: 0x4b5539,
  snow: 0xdde7f3,
  wood: 0x8f7a62,
  asphalt: 0xb5bcc4,
  concrete_interior: 0xb4b8be,
};

// Match both raw glTF names and Three.js sanitized names (dots stripped)
const FRONT_WHEEL_NAMES = new Set([
  'Circle.002', 'Circle002',
  'Circle.003', 'Circle003',
  'Circle.004', 'Circle004',
  'Circle.005', 'Circle005',
  'Plane.004', 'Plane004',
]);

const REAR_WHEEL_NAMES = new Set([
  'Circle.007', 'Circle007',
  'Circle.008', 'Circle008',
  'Circle.009', 'Circle009',
  'Circle.010', 'Circle010',
  'Plane.001', 'Plane001',
]);

export function setupEbikeDrivetrain(clone) {
  let electricBike = null;
  clone.traverse((obj) => {
    if (!electricBike && (obj.name === 'Electric Bicycle' || obj.name === 'Electric_Bicycle' || obj.name === 'ElectricBicycle')) {
      electricBike = obj;
    }
  });

  if (!electricBike) {
    // Fallback: locate the parent of any matched wheel submesh
    clone.traverse((obj) => {
      if (!electricBike && (FRONT_WHEEL_NAMES.has(obj.name) || REAR_WHEEL_NAMES.has(obj.name)) && obj.parent) {
        electricBike = obj.parent;
      }
    });
  }

  const host = electricBike || clone;
  const frontPivot = new THREE.Group();
  frontPivot.name = 'FrontWheelAxlePivot';
  frontPivot.position.set(0, FRONT_HUB_Y, FRONT_HUB_Z);

  const rearPivot = new THREE.Group();
  rearPivot.name = 'RearWheelAxlePivot';
  rearPivot.position.set(0, REAR_HUB_Y, REAR_HUB_Z);

  const crankPivot = new THREE.Group();
  crankPivot.name = 'CranksetAxlePivot';
  crankPivot.position.set(0, BB_Y, BB_Z);

  const pedalPivotR = new THREE.Group();
  pedalPivotR.name = 'RightPedalSpindlePivot';
  pedalPivotR.position.set(0, PEDAL_R_Y - BB_Y, PEDAL_R_Z - BB_Z);
  crankPivot.add(pedalPivotR);

  const pedalPivotL = new THREE.Group();
  pedalPivotL.name = 'LeftPedalSpindlePivot';
  pedalPivotL.position.set(0, PEDAL_L_Y - BB_Y, PEDAL_L_Z - BB_Z);
  crankPivot.add(pedalPivotL);

  const frontChildren = [];
  const rearChildren = [];
  const frameSubtrees = [];
  for (const child of host.children) {
    if (FRONT_WHEEL_NAMES.has(child.name)) {
      frontChildren.push(child);
    } else if (REAR_WHEEL_NAMES.has(child.name)) {
      rearChildren.push(child);
    } else {
      frameSubtrees.push(child);
    }
  }

  for (const child of frontChildren) {
    child.position.y -= FRONT_HUB_Y;
    child.position.z -= FRONT_HUB_Z;
    frontPivot.add(child);
  }
  for (const child of rearChildren) {
    child.position.y -= REAR_HUB_Y;
    child.position.z -= REAR_HUB_Z;
    rearPivot.add(child);
  }

  // Surgically extract crank arms, chainring, BB spindle & left/right pedals from static Bike_Frame
  for (const sub of frameSubtrees) {
    sub.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      const matName = obj.material?.name || '';
      if (!DRIVETRAIN_MAT_NAMES.has(matName)) return;
      const parts = partitionDrivetrainGeometry(obj.geometry, matName);
      if (!parts || parts.untouched) return;
      if (parts.frame) {
        obj.geometry = parts.frame;
      } else {
        obj.visible = false;
      }
      if (parts.crank) {
        const m = new THREE.Mesh(parts.crank, obj.material);
        m.name = `Crank_${matName}`;
        m.receiveShadow = true;
        crankPivot.add(m);
      }
      if (parts.pedalR) {
        const m = new THREE.Mesh(parts.pedalR, obj.material);
        m.name = `PedalR_${matName}`;
        m.receiveShadow = true;
        pedalPivotR.add(m);
      }
      if (parts.pedalL) {
        const m = new THREE.Mesh(parts.pedalL, obj.material);
        m.name = `PedalL_${matName}`;
        m.receiveShadow = true;
        pedalPivotL.add(m);
      }
    });
  }

  host.add(frontPivot);
  host.add(rearPivot);
  host.add(crankPivot);
  return {
    frontPivot,
    rearPivot,
    crankPivot,
    pedalPivotL,
    pedalPivotR,
    frontWheelRadius: BIKE_GEOMETRY.frontWheelRadius,
    rearWheelRadius: BIKE_GEOMETRY.rearWheelRadius,
    crankRestAngleR: BIKE_GEOMETRY.crankRestAngleR,
  };
}

const _citySplitCache = new WeakMap();
const _cargoSplitCache = new WeakMap();

/**
 * Surgically partition a `bike_city.glb` sub-mesh into static frame, spinning front/rear
 * wheels, rotating crankset+chainring, and counter-rotating horizontal pedals (0 extra tris!).
 */
function partitionCityBikeGeometry(srcGeo, matName) {
  let cached = _citySplitCache.get(srcGeo);
  if (cached) return cached;

  const pos = srcGeo.getAttribute('position');
  if (!pos) return null;
  const idx = srcGeo.getIndex();
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  const g = BIKE_PROFILES.city;

  const isWheelMat = matName === 'Tires' || matName === 'DarkMetal' || matName === 'Shine Metal';
  const isPedalOnlyMat = matName === 'Leg_..';
  const isCrankPedalMat = matName === 'wire_008008136';
  const isRingMat = matName === 'wire_225088199';

  if (!isWheelMat && !isPedalOnlyMat && !isCrankPedalMat && !isRingMat) {
    cached = { untouched: true };
    _citySplitCache.set(srcGeo, cached);
    return cached;
  }

  const frameTris = [];
  const frontTris = [];
  const rearTris = [];
  const crankTris = [];
  const pedalLTris = [];
  const pedalRTris = [];

  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const mx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) * (1 / 3);
    const my = (pos.getY(a) + pos.getY(b) + pos.getY(c)) * (1 / 3);
    const mz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) * (1 / 3);

    let bucket = frameTris;
    if (isWheelMat) {
      const dFront = Math.hypot(my - g.frontHub.y, mz - g.frontHub.z);
      const dRear = Math.hypot(my - g.rearHub.y, mz - g.rearHub.z);
      if (mz > 0.16 && dFront < 0.348 && Math.abs(mx) < 0.055) {
        bucket = frontTris;
      } else if (mz < -0.16 && dRear < 0.348 && Math.abs(mx) < 0.055) {
        bucket = rearTris;
      }
    } else if (isPedalOnlyMat) {
      bucket = mx >= 0 ? pedalLTris : pedalRTris;
    } else if (isCrankPedalMat) {
      if (mx > 0.132) bucket = pedalLTris;
      else if (mx < -0.132) bucket = pedalRTris;
      else bucket = crankTris;
    } else if (isRingMat) {
      if (Math.hypot(my - g.bottomBracket.y, mz - g.bottomBracket.z) < 0.105) {
        bucket = crankTris;
      }
    }
    bucket.push(a, b, c);
  }

  if (!frontTris.length && !rearTris.length && !crankTris.length && !pedalLTris.length && !pedalRTris.length) {
    cached = { untouched: true };
  } else {
    cached = {
      untouched: false,
      frame: buildPartitionGeometry(srcGeo, frameTris, 0, 0),
      front: buildPartitionGeometry(srcGeo, frontTris, g.frontHub.y, g.frontHub.z),
      rear: buildPartitionGeometry(srcGeo, rearTris, g.rearHub.y, g.rearHub.z),
      crank: buildPartitionGeometry(srcGeo, crankTris, g.bottomBracket.y, g.bottomBracket.z),
      pedalL: buildPartitionGeometry(srcGeo, pedalLTris, 0.453, -0.157),
      pedalR: buildPartitionGeometry(srcGeo, pedalRTris, 0.151, 0.019),
    };
  }
  _citySplitCache.set(srcGeo, cached);
  return cached;
}

/** Articulate `bike_city.glb` with concentric front/rear wheel hubs, crankset & counter-rotating pedals. */
export function setupCityBikeDrivetrain(clone, frameTintHex = null) {
  const g = BIKE_PROFILES.city;
  const frontPivot = new THREE.Group();
  frontPivot.name = 'CityFrontWheelPivot';
  frontPivot.position.set(0, g.frontHub.y, g.frontHub.z);

  const rearPivot = new THREE.Group();
  rearPivot.name = 'CityRearWheelPivot';
  rearPivot.position.set(0, g.rearHub.y, g.rearHub.z);

  const crankPivot = new THREE.Group();
  crankPivot.name = 'CityCrankPivot';
  crankPivot.position.set(0, g.bottomBracket.y, g.bottomBracket.z);

  const pedalPivotR = new THREE.Group();
  pedalPivotR.name = 'CityPedalRPivot';
  pedalPivotR.position.set(0, 0.151 - g.bottomBracket.y, 0.019 - g.bottomBracket.z);
  crankPivot.add(pedalPivotR);

  const pedalPivotL = new THREE.Group();
  pedalPivotL.name = 'CityPedalLPivot';
  pedalPivotL.position.set(0, 0.453 - g.bottomBracket.y, -0.157 - g.bottomBracket.z);
  crankPivot.add(pedalPivotL);

  const meshes = [];
  clone.traverse((o) => {
    if (o.isMesh && o.geometry) meshes.push(o);
  });

  for (const obj of meshes) {
    const matName = obj.material?.name || '';
    if (frameTintHex != null && matName === 'body' && obj.material?.clone) {
      const tinted = obj.material.clone();
      tinted.color.setHex(frameTintHex);
      obj.material = tinted;
    }
    const parts = partitionCityBikeGeometry(obj.geometry, matName);
    if (!parts || parts.untouched) continue;
    if (parts.frame) {
      obj.geometry = parts.frame;
    } else {
      obj.parent?.remove(obj);
    }
    const addPart = (geo, parent, label) => {
      if (!geo) return;
      const m = new THREE.Mesh(geo, obj.material);
      m.name = `${label}_${matName}`;
      m.receiveShadow = true;
      parent.add(m);
    };
    addPart(parts.front, frontPivot, 'CityFront');
    addPart(parts.rear, rearPivot, 'CityRear');
    addPart(parts.crank, crankPivot, 'CityCrank');
    addPart(parts.pedalL, pedalPivotL, 'CityPedalL');
    addPart(parts.pedalR, pedalPivotR, 'CityPedalR');
  }

  clone.add(frontPivot, rearPivot, crankPivot);
  return {
    frontPivot,
    rearPivot,
    crankPivot,
    pedalPivotL,
    pedalPivotR,
    frontWheelRadius: g.frontWheelRadius,
    rearWheelRadius: g.rearWheelRadius,
    crankRestAngleR: g.crankRestAngleR,
  };
}

/**
 * Surgically partition `bike_cargo.glb` (German Lastenrad) tires, chainring & pedals
 * into concentric rotating hubs & counter-rotating pedal spindles (0 extra tris!).
 */
function partitionCargoBikeGeometry(srcGeo, matName) {
  let cached = _cargoSplitCache.get(srcGeo);
  if (cached) return cached;

  const pos = srcGeo.getAttribute('position');
  if (!pos) return null;
  const idx = srcGeo.getIndex();
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  const g = BIKE_PROFILES.cargo;

  const isWheelMat = matName === 'Tire' || matName === 'tire site wall';
  const isPedalMat = matName === 'pedal';
  const isRingMat = matName === 'kettenrad zähne';

  if (!isWheelMat && !isPedalMat && !isRingMat) {
    cached = { untouched: true };
    _cargoSplitCache.set(srcGeo, cached);
    return cached;
  }

  const frameTris = [];
  const frontTris = [];
  const rearTris = [];
  const crankTris = [];
  const pedalLTris = [];
  const pedalRTris = [];

  for (let t = 0; t < triCount; t++) {
    const a = idx ? idx.getX(t * 3) : t * 3;
    const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const mx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) * (1 / 3);
    const mz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) * (1 / 3);

    let bucket = frameTris;
    if (isWheelMat) {
      bucket = mz > 0.2 ? frontTris : rearTris;
    } else if (isPedalMat) {
      bucket = mx >= 0 ? pedalLTris : pedalRTris;
    } else if (isRingMat) {
      bucket = crankTris;
    }
    bucket.push(a, b, c);
  }

  if (!frontTris.length && !rearTris.length && !crankTris.length && !pedalLTris.length && !pedalRTris.length) {
    cached = { untouched: true };
  } else {
    cached = {
      untouched: false,
      frame: buildPartitionGeometry(srcGeo, frameTris, 0, 0),
      front: buildPartitionGeometry(srcGeo, frontTris, g.frontHub.y, g.frontHub.z),
      rear: buildPartitionGeometry(srcGeo, rearTris, g.rearHub.y, g.rearHub.z),
      crank: buildPartitionGeometry(srcGeo, crankTris, g.bottomBracket.y, g.bottomBracket.z),
      pedalL: buildPartitionGeometry(srcGeo, pedalLTris, 0.302, -0.626),
      pedalR: buildPartitionGeometry(srcGeo, pedalRTris, 0.302, -0.277),
    };
  }
  _cargoSplitCache.set(srcGeo, cached);
  return cached;
}

/** Articulate `bike_cargo.glb` (Lastenrad) with spinning 20"/26" wheels, chainring & pedals. */
export function setupCargoBikeDrivetrain(clone) {
  const g = BIKE_PROFILES.cargo;
  const frontPivot = new THREE.Group();
  frontPivot.name = 'CargoFrontWheelPivot';
  frontPivot.position.set(0, g.frontHub.y, g.frontHub.z);

  const rearPivot = new THREE.Group();
  rearPivot.name = 'CargoRearWheelPivot';
  rearPivot.position.set(0, g.rearHub.y, g.rearHub.z);

  const crankPivot = new THREE.Group();
  crankPivot.name = 'CargoCrankPivot';
  crankPivot.position.set(0, g.bottomBracket.y, g.bottomBracket.z);

  const pedalPivotR = new THREE.Group();
  pedalPivotR.name = 'CargoPedalRPivot';
  pedalPivotR.position.set(0, 0, -0.277 - g.bottomBracket.z);
  crankPivot.add(pedalPivotR);

  const pedalPivotL = new THREE.Group();
  pedalPivotL.name = 'CargoPedalLPivot';
  pedalPivotL.position.set(0, 0, -0.626 - g.bottomBracket.z);
  crankPivot.add(pedalPivotL);

  const meshes = [];
  clone.traverse((o) => {
    if (o.isMesh && o.geometry) meshes.push(o);
  });

  for (const obj of meshes) {
    const matName = obj.material?.name || '';
    const parts = partitionCargoBikeGeometry(obj.geometry, matName);
    if (!parts || parts.untouched) continue;
    if (parts.frame) {
      obj.geometry = parts.frame;
    } else {
      obj.parent?.remove(obj);
    }
    const addPart = (geo, parent, label) => {
      if (!geo) return;
      const m = new THREE.Mesh(geo, obj.material);
      m.name = `${label}_${matName}`;
      m.receiveShadow = true;
      parent.add(m);
    };
    addPart(parts.front, frontPivot, 'CargoFront');
    addPart(parts.rear, rearPivot, 'CargoRear');
    addPart(parts.crank, crankPivot, 'CargoCrank');
    addPart(parts.pedalL, pedalPivotL, 'CargoPedalL');
    addPart(parts.pedalR, pedalPivotR, 'CargoPedalR');
  }

  clone.add(frontPivot, rearPivot, crankPivot);
  return {
    frontPivot,
    rearPivot,
    crankPivot,
    pedalPivotL,
    pedalPivotR,
    frontWheelRadius: g.frontWheelRadius,
    rearWheelRadius: g.rearWheelRadius,
    crankRestAngleR: g.crankRestAngleR,
  };
}

function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 58);
  grad.addColorStop(0, 'rgba(5, 8, 6, 0.52)');
  grad.addColorStop(0.55, 'rgba(5, 8, 6, 0.22)');
  grad.addColorStop(1, 'rgba(5, 8, 6, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

export function createBicycleSystem(scene, terrainSystem, options = {}) {
  const { deferAssets = false } = options;

  const systemRoot = new THREE.Group();
  systemRoot.name = 'Bremen Rideable E-Bicycle System';
  scene.add(systemRoot);

  const stationDefs = [
    {
      id: 'bike-station-grandstand',
      label: 'Grandstand Promenade',
      pos: towerLocalToWorld(19.5, 0, -9.2),
      yaw: TOWER_ROTATION + Math.PI * 0.5,
    },
    {
      id: 'bike-station-hotel',
      label: 'ATLANTIC Hotel Forecourt',
      pos: towerLocalToWorld(-5.8, 0, 21.8),
      yaw: TOWER_ROTATION + 0.35,
    },
    {
      id: 'bike-station-bus25',
      label: 'Rennplatz Bus 25 Cycleway',
      pos: new THREE.Vector3(-107.6, 0, 195.1),
      yaw: 0.142,
    },
  ];

  // Shared geometries & materials for lightweight bike hardware & pickup rings
  const shadowTex = createContactShadowTexture();
  const shadowGeo = new THREE.PlaneGeometry(0.95, 1.95);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });

  const ringGeo = new THREE.RingGeometry(0.64, 0.74, 32);
  ringGeo.rotateX(-Math.PI / 2);

  const housingMat = new THREE.MeshStandardNodeMaterial({
    color: 0x1e2326,
    roughness: 0.42,
    metalness: 0.72,
  });
  const brassMat = new THREE.MeshStandardNodeMaterial({
    color: 0xd9b36c,
    roughness: 0.24,
    metalness: 0.88,
  });

  const frontLensGeo = new THREE.SphereGeometry(0.032, 10, 8);
  const rearLensGeo = new THREE.SphereGeometry(0.026, 8, 8);
  const lampHousingGeo = new THREE.CylinderGeometry(0.035, 0.028, 0.068, 10);
  lampHousingGeo.rotateX(Math.PI / 2);
  const bellDomeGeo = new THREE.SphereGeometry(0.028, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  const bellBaseGeo = new THREE.CylinderGeometry(0.027, 0.024, 0.014, 12);

  // Single dusk-reactive StVZO headlamp SpotLight shared by the actively ridden bike
  const activeHeadlampLight = new THREE.SpotLight(0xfff4dd, 0, 32, 0.54, 0.68, 1.55);
  activeHeadlampLight.castShadow = false;
  scene.add(activeHeadlampLight);
  scene.add(activeHeadlampLight.target);

  const sampleGroundH = (x, z) =>
    terrainSystem.sampleVisualGroundHeight
      ? terrainSystem.sampleVisualGroundHeight(x, z)
      : terrainSystem.sampleTerrainHeight(x, z);

  function sampleTerrainSlopePitch(x, z, yaw) {
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const hAhead = sampleGroundH(x + fwdX * 0.55, z + fwdZ * 0.55);
    const hBehind = sampleGroundH(x - fwdX * 0.55, z - fwdZ * 0.55);
    return THREE.MathUtils.clamp(-Math.atan2(hAhead - hBehind, 1.1), -0.32, 0.32);
  }

  const bikes = stationDefs.map((def, index) => {
    const groundY = sampleGroundH(def.pos.x, def.pos.z);
    const parkedSlopePitch = sampleTerrainSlopePitch(def.pos.x, def.pos.z, def.yaw);

    const root = new THREE.Group();
    root.name = `Bremen E-Bike #${index} (${def.label})`;
    root.position.set(def.pos.x, groundY, def.pos.z);
    root.rotation.set(0, def.yaw, 0);
    systemRoot.add(root);

    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.set(-Math.sin(PARKED_TILT_RAD) * 0.14, 0.014, 0);
    shadow.rotation.x = parkedSlopePitch;
    root.add(shadow);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe6c173,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const pickupRing = new THREE.Mesh(ringGeo, ringMat);
    pickupRing.position.y = 0.036;
    pickupRing.rotation.x = parkedSlopePitch;
    pickupRing.visible = false;
    root.add(pickupRing);

    const tiltGroup = new THREE.Group();
    tiltGroup.name = 'KickstandAndBankTiltGroup';
    tiltGroup.rotation.set(parkedSlopePitch, 0, PARKED_TILT_RAD);
    root.add(tiltGroup);

    const modelHolder = new THREE.Group();
    tiltGroup.add(modelHolder);

    // Dusk-reactive StVZO front headlamp & rear red tail LED
    const frontLedMat = new THREE.MeshStandardNodeMaterial({
      color: 0xfff8e6,
      emissive: 0xfff1cc,
      emissiveIntensity: 0.25,
      roughness: 0.16,
      metalness: 0.05,
    });
    const rearLedMat = new THREE.MeshStandardNodeMaterial({
      color: 0xb81616,
      emissive: 0xff2418,
      emissiveIntensity: 0.3,
      roughness: 0.22,
      metalness: 0.06,
    });

    const frontHousing = new THREE.Mesh(lampHousingGeo, housingMat);
    frontHousing.position.set(0, 0.86, 0.49);
    tiltGroup.add(frontHousing);

    const frontLed = new THREE.Mesh(frontLensGeo, frontLedMat);
    frontLed.position.set(0, 0.86, 0.525);
    tiltGroup.add(frontLed);

    const rearLed = new THREE.Mesh(rearLensGeo, rearLedMat);
    rearLed.position.set(0, 0.74, -0.68);
    tiltGroup.add(rearLed);

    // Brass handlebar bell dome mounted near right handlebar grip
    const bellGroup = new THREE.Group();
    bellGroup.position.set(-0.21, 0.99, 0.34);
    const bellBase = new THREE.Mesh(bellBaseGeo, housingMat);
    const bellDome = new THREE.Mesh(bellDomeGeo, brassMat);
    bellDome.position.y = 0.006;
    bellGroup.add(bellBase, bellDome);
    tiltGroup.add(bellGroup);

    return {
      index,
      id: def.id,
      label: def.label,
      root,
      shadow,
      tiltGroup,
      modelHolder,
      pickupRing,
      ringMat,
      frontLedMat,
      rearLedMat,
      bellDome,
      frontPivot: null,
      rearPivot: null,
      crankPivot: null,
      pedalPivotL: null,
      pedalPivotR: null,
      crankRotX: 0,
      yaw: def.yaw,
      tiltZ: PARKED_TILT_RAD,
      slopePitch: parkedSlopePitch,
      parkedSlopePitch,
      dynPitch: 0,
      dynPitchVel: 0,
      suspY: 0,
      suspYVel: 0,
      prevSignedSpeed: 0,
      smoothAccel: 0,
      rollDist: 0,
      brakeLightMix: 0,
      bellPulse: 0,
      hydrated: false,
      shadowMeshes: [],
      castingShadow: false,
    };
  });

  let assetsReady = false;
  let hydratePromise = null;
  let riding = false;
  let activeBikeIndex = -1;
  const cyclingCtrl = createCyclingController();
  const activeKinematics = {
    bio: cyclingCtrl.getState(),
    tiltWorldMatrix: new THREE.Matrix4(),
    rootWorldMatrix: new THREE.Matrix4(),
    position: new THREE.Vector3(),
    yaw: 0,
    slopePitch: 0,
    dynPitch: 0,
    suspY: 0,
    brakeLightMix: 0,
  };

  // Single pooled InstancedMesh for rear-wheel drift dust / gravel / snow / water-spray plume (+1 mesh, 0 shadow casters)
  const driftSprayGeo = new THREE.DodecahedronGeometry(0.14, 0);
  const driftSprayMat = new THREE.MeshStandardNodeMaterial({
    color: 0xb9a487,
    roughness: 0.94,
    metalness: 0.0,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });
  const driftSprayMesh = new THREE.InstancedMesh(driftSprayGeo, driftSprayMat, DRIFT_SPRAY_COUNT);
  driftSprayMesh.name = 'BikeDriftSprayPool';
  driftSprayMesh.castShadow = false;
  driftSprayMesh.receiveShadow = false;
  driftSprayMesh.frustumCulled = false;
  driftSprayMesh.visible = false;
  const driftParticles = Array.from({ length: DRIFT_SPRAY_COUNT }, () => ({
    life: 0,
    maxLife: 0.5,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    baseScale: 0.4,
    rot: 0,
  }));
  _driftDummyObj.scale.set(0, 0, 0);
  _driftDummyObj.updateMatrix();
  for (let i = 0; i < DRIFT_SPRAY_COUNT; i++) {
    driftSprayMesh.setMatrixAt(i, _driftDummyObj.matrix);
  }
  driftSprayMesh.instanceMatrix.needsUpdate = true;
  systemRoot.add(driftSprayMesh);
  let driftEmitAccum = 0;
  let driftCursor = 0;

  function hydrateAssets() {
    if (hydratePromise) return hydratePromise;
    hydratePromise = loadCachedGltf(BIKE_GLB_URL)
      .then((gltf) => {
        for (const bike of bikes) {
          if (bike.hydrated) continue;
          const clone = cloneStaticGltf(gltf);
          const { frontPivot, rearPivot, crankPivot, pedalPivotL, pedalPivotR } = setupEbikeDrivetrain(clone);
          const sMeshes = [];
          clone.traverse((o) => {
            if (o.isMesh) {
              o.castShadow = false;
              sMeshes.push(o);
            }
          });
          bike.shadowMeshes = sMeshes;
          bike.castingShadow = false;
          bike.modelHolder.add(clone);
          bike.frontPivot = frontPivot;
          bike.rearPivot = rearPivot;
          bike.crankPivot = crankPivot;
          bike.pedalPivotL = pedalPivotL;
          bike.pedalPivotR = pedalPivotR;
          crankPivot.rotation.x = bike.crankRotX;
          pedalPivotL.rotation.x = -bike.crankRotX;
          pedalPivotR.rotation.x = -bike.crankRotX;
          bike.hydrated = true;
        }
        assetsReady = true;
        return true;
      })
      .catch((err) => {
        console.warn('[bicycle] Failed to hydrate e-bike GLB:', err);
        hydratePromise = null;
        return false;
      });
    return hydratePromise;
  }

  if (!deferAssets) {
    hydrateAssets();
  }

  function resolveBikeIndex(stationIndexOrPos) {
    if (typeof stationIndexOrPos === 'number' && Number.isFinite(stationIndexOrPos)) {
      return THREE.MathUtils.clamp(Math.round(stationIndexOrPos), 0, bikes.length - 1);
    }
    if (stationIndexOrPos && typeof stationIndexOrPos.x === 'number' && typeof stationIndexOrPos.z === 'number') {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (const bike of bikes) {
        const d = Math.hypot(stationIndexOrPos.x - bike.root.position.x, stationIndexOrPos.z - bike.root.position.z);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = bike.index;
        }
      }
      return bestIdx;
    }
    return 0;
  }

  function mount(stationIndexOrPos = 0, yaw = null) {
    hydrateAssets();
    const idx = resolveBikeIndex(stationIndexOrPos);
    const bike = bikes[idx];

    if (stationIndexOrPos && typeof stationIndexOrPos === 'object' && typeof stationIndexOrPos.x === 'number') {
      const gy = sampleGroundH(stationIndexOrPos.x, stationIndexOrPos.z);
      bike.root.position.set(stationIndexOrPos.x, gy, stationIndexOrPos.z);
    } else {
      const gy = sampleGroundH(bike.root.position.x, bike.root.position.z);
      bike.root.position.y = gy;
    }
    if (typeof yaw === 'number' && Number.isFinite(yaw)) {
      bike.yaw = yaw;
      bike.root.rotation.y = yaw;
    }

    riding = true;
    activeBikeIndex = idx;
    cyclingCtrl.reset();
    bike.slopePitch = sampleTerrainSlopePitch(bike.root.position.x, bike.root.position.z, bike.yaw);
    bike.tiltZ = 0;
    bike.dynPitch = 0;
    bike.dynPitchVel = 0;
    bike.suspY = 0;
    bike.suspYVel = 0;
    bike.prevSignedSpeed = 0;
    bike.smoothAccel = 0;
    bike.brakeLightMix = 0;
    bike.tiltGroup.position.y = 0;
    bike.tiltGroup.rotation.set(bike.slopePitch, 0, 0);
    bike.shadow.position.x = 0;
    bike.shadow.rotation.x = bike.slopePitch;
    if (bike.frontPivot) bike.frontPivot.position.y = FRONT_HUB_Y;
    if (bike.rearPivot) bike.rearPivot.position.y = REAR_HUB_Y;

    const mountBio = cyclingCtrl.step(0.016, null, bike.slopePitch);
    const mountCrankRotX = mountBio.crankPhase - Math.PI * 0.5;
    bike.crankRotX = mountCrankRotX;
    if (bike.crankPivot) bike.crankPivot.rotation.x = mountCrankRotX;
    if (bike.pedalPivotR) bike.pedalPivotR.rotation.x = -mountCrankRotX - mountBio.solePitchR;
    if (bike.pedalPivotL) {
      bike.pedalPivotL.rotation.x = -mountCrankRotX - mountBio.solePitchL * (1 - mountBio.leftFootOnGround);
    }
    bike.root.updateMatrixWorld(true);
    activeKinematics.bio = mountBio;
    activeKinematics.tiltWorldMatrix.copy(bike.tiltGroup.matrixWorld);
    activeKinematics.rootWorldMatrix.copy(bike.root.matrixWorld);
    activeKinematics.position.copy(bike.root.position);
    activeKinematics.yaw = bike.yaw;
    activeKinematics.slopePitch = bike.slopePitch;
    activeKinematics.dynPitch = 0;
    activeKinematics.suspY = 0;
    activeKinematics.brakeLightMix = 0;

    for (const b of bikes) {
      b.pickupRing.visible = false;
    }

    return {
      index: idx,
      id: bike.id,
      label: bike.label,
      position: bike.root.position.clone(),
      yaw: bike.yaw,
    };
  }

  function dismount(worldPos, headingYaw = null) {
    const bike = activeBikeIndex >= 0 ? bikes[activeBikeIndex] : null;
    const parkYaw = typeof headingYaw === 'number' && Number.isFinite(headingYaw)
      ? headingYaw
      : bike
        ? bike.yaw
        : 0;

    let parkX = bike ? bike.root.position.x : 0;
    let parkZ = bike ? bike.root.position.z : 0;
    if (worldPos && typeof worldPos.x === 'number' && typeof worldPos.z === 'number') {
      parkX = worldPos.x;
      parkZ = worldPos.z;
    }

    if (bike) {
      const parkY = sampleGroundH(parkX, parkZ);
      bike.root.position.set(parkX, parkY, parkZ);
      bike.yaw = parkYaw;
      bike.root.rotation.set(0, parkYaw, 0);
      bike.parkedSlopePitch = sampleTerrainSlopePitch(parkX, parkZ, parkYaw);
      bike.prevSignedSpeed = 0;
      bike.smoothAccel = 0;
      bike.brakeLightMix = 0;
      bike.rearLedMat.emissive.copy(_tailNormalCol);
      if (bike.pedalPivotL) bike.pedalPivotL.rotation.x = -bike.crankRotX;
      if (bike.pedalPivotR) bike.pedalPivotR.rotation.x = -bike.crankRotX;
    }

    riding = false;
    activeBikeIndex = -1;
    activeHeadlampLight.intensity = 0;

    // Step off 0.85 m to the left of bike heading (+local X in +Z-forward frame)
    const leftX = Math.cos(parkYaw);
    const leftZ = -Math.sin(parkYaw);
    const x = parkX + leftX * 0.85;
    const z = parkZ + leftZ * 0.85;
    return { x, z };
  }

  function triggerBellPulse() {
    if (!riding || activeBikeIndex < 0) return;
    bikes[activeBikeIndex].bellPulse = 1.0;
  }

  function getNearestMountableBike(playerPos, maxDist = 3.2) {
    if (riding || !playerPos) return null;
    let best = null;
    let bestDist = maxDist;
    for (const bike of bikes) {
      const dx = playerPos.x - bike.root.position.x;
      const dz = playerPos.z - bike.root.position.z;
      const dy = typeof playerPos.y === 'number' ? Math.abs(playerPos.y - bike.root.position.y) : 0;
      if (dy > 2.6) continue;
      const d = Math.hypot(dx, dz);
      if (d <= bestDist) {
        bestDist = d;
        best = {
          index: bike.index,
          id: bike.id,
          label: bike.label,
          distance: d,
          position: bike.root.position.clone(),
          yaw: bike.yaw,
        };
      }
    }
    return best;
  }

  function getBikeMarkers() {
    return bikes.map((b) => ({
      index: b.index,
      id: b.id,
      label: b.label,
      x: b.root.position.x,
      y: b.root.position.y,
      z: b.root.position.z,
      yaw: b.yaw,
      active: riding && b.index === activeBikeIndex,
    }));
  }

  function getState() {
    return {
      riding,
      activeBikeIndex,
      assetsReady,
      stationCount: bikes.length,
      bikes: getBikeMarkers(),
    };
  }

  function update(delta, nowSec, playerPos, bikeMotionState, weatherState) {
    const dt = Math.min(0.1, Math.max(0, delta || 0));
    const safeDt = Math.max(0.001, dt);
    const daylight = weatherState?.daylight ?? 0.5;
    const dusk = 1.0 - THREE.MathUtils.smoothstep(daylight, 0.04, 0.55);
    const lowVis = Math.max(
      (weatherState?.rainStrength ?? 0) * 0.65,
      (weatherState?.snowStrength ?? 0) * 0.55,
      (weatherState?.mistStrength ?? 0) * 0.55,
      (weatherState?.stormStrength ?? 0) * 0.75
    );
    const lampDrive = Math.max(dusk, lowVis);
    const tiltBlend = 1 - Math.exp(-dt * 10);

    let headlampActive = false;

    for (const bike of bikes) {
      const isActive = riding && bike.index === activeBikeIndex;

      // Distance-gated real-time shadows (contact shadow decal covers far view)
      if (bike.shadowMeshes.length > 0) {
        const distToPlayer = playerPos
          ? Math.hypot(playerPos.x - bike.root.position.x, playerPos.z - bike.root.position.z)
          : 999;
        const shouldCast = isActive || distToPlayer < 42;
        if (bike.castingShadow !== shouldCast) {
          bike.castingShadow = shouldCast;
          for (let i = 0; i < bike.shadowMeshes.length; i++) {
            bike.shadowMeshes[i].castShadow = shouldCast;
          }
        }
      }

      if (isActive) {
        const posSrc = bikeMotionState?.worldPos || playerPos;
        if (posSrc) {
          const gy = sampleGroundH(posSrc.x, posSrc.z);
          bike.root.position.set(posSrc.x, gy, posSrc.z);
        }

        const heading = typeof bikeMotionState?.bikeHeading === 'number'
          ? bikeMotionState.bikeHeading
          : bike.yaw;
        bike.yaw = heading;
        bike.root.rotation.set(0, heading, 0);

        const signedSpeed = typeof bikeMotionState?.bikeSpeed === 'number'
          ? bikeMotionState.bikeSpeed
          : (bikeMotionState?.speed ?? 0);
        const absSpeed = Math.abs(signedSpeed);
        const braking = Boolean(bikeMotionState?.bikeBraking);
        const boosting = Boolean(bikeMotionState?.bikeBoost);
        const reduceMotion = Boolean(bikeMotionState?.reduceMotion);

        // Longitudinal acceleration for fork braking dive, e-bike torque squat & StVZO Bremslicht
        const instAccel = THREE.MathUtils.clamp((signedSpeed - bike.prevSignedSpeed) / safeDt, -14, 10);
        bike.prevSignedSpeed = signedSpeed;
        bike.smoothAccel += (instAccel - bike.smoothAccel) * (1 - Math.exp(-dt * 10));

        // Terrain slope alignment along bike heading (+Z local forward -> uphill requires negative rotation.x)
        const targetPitch = sampleTerrainSlopePitch(bike.root.position.x, bike.root.position.z, heading);
        bike.slopePitch += (targetPitch - bike.slopePitch) * tiltBlend;

        // Step competitive cycling biomechanics with pure terrain slope (unaffected by fork dive!)
        const bio = cyclingCtrl.step(dt, bikeMotionState, bike.slopePitch);

        // Critically-damped front-fork brake dive (+X) & hub-motor launch squat (-X)
        const brakeSpeedGate = THREE.MathUtils.smoothstep(absSpeed, 0.25, 2.6);
        const decelDrive = THREE.MathUtils.clamp((-bike.smoothAccel - 0.6) / 7.5, 0, 1);
        const brakeDive = (braking ? Math.max(0.55, decelDrive) : decelDrive * 0.85) * brakeSpeedGate;
        const accelSquat =
          !braking && signedSpeed > 0.2
            ? THREE.MathUtils.clamp((bike.smoothAccel - 0.7) / 5.5 + (boosting ? 0.22 : 0), 0, 1) *
              THREE.MathUtils.smoothstep(absSpeed, 0.2, 2.2)
            : 0;

        // Surface-coupled micro-suspension chatter keyed to tire rolling distance (freezes cleanly at stop)
        bike.rollDist = (bike.rollDist + absSpeed * dt) % 1000;
        let chatterY = 0;
        let chatterPitch = 0;
        if (!reduceMotion && absSpeed > 0.15) {
          const rough = SURFACE_ROUGHNESS[bikeMotionState?.surfaceType] ?? 0.36;
          const spdMix = THREE.MathUtils.smoothstep(absSpeed, 0.3, 6.5);
          const waveY =
            Math.sin(bike.rollDist * 11.4 + bike.index) * 0.62 +
            Math.sin(bike.rollDist * 19.7 + 0.9) * 0.38;
          chatterY = waveY * rough * spdMix * 0.0042;
          chatterPitch = Math.sin(bike.rollDist * 14.3 + 0.4) * rough * spdMix * 0.0052;
        }

        const motionScale = reduceMotion ? 0.35 : 1.0;
        const targetDynPitch = (brakeDive * 0.024 - accelSquat * 0.015) * motionScale + chatterPitch;
        const targetSuspY = (-brakeDive * 0.0085 + accelSquat * 0.002) * motionScale + chatterY;

        // Unconditionally stable analytical critically-damped springs (zero heap allocations)
        const omegaP = 11.5;
        const xP = bike.dynPitch - targetDynPitch;
        const eP = Math.exp(-omegaP * dt);
        const cP = bike.dynPitchVel + omegaP * xP;
        bike.dynPitch = THREE.MathUtils.clamp(targetDynPitch + (xP + cP * dt) * eP, -0.028, 0.036);
        bike.dynPitchVel = (bike.dynPitchVel - cP * omegaP * dt) * eP;

        const omegaY = 15.0;
        const xY = bike.suspY - targetSuspY;
        const eY = Math.exp(-omegaY * dt);
        const cY = bike.suspYVel + omegaY * xY;
        bike.suspY = THREE.MathUtils.clamp(targetSuspY + (xY + cY * dt) * eY, -0.014, 0.010);
        bike.suspYVel = (bike.suspYVel - cY * omegaY * dt) * eY;

        // Bank frame smoothly with corner lean + rhythmic out-of-saddle sprint rock
        const bankBlend = 1 - Math.exp(-dt * 18);
        bike.tiltZ += (bio.totalBikeBank - bike.tiltZ) * bankBlend;

        const effectivePitch = bike.slopePitch + bike.dynPitch;
        bike.tiltGroup.position.y = bike.suspY;
        bike.tiltGroup.rotation.set(effectivePitch, 0, bike.tiltZ);

        // Counter-offset hub axles inside fender clearance so tires stay tangent to road while fork telescopes!
        const sinDyn = Math.sin(bike.dynPitch);
        const frontWheelOff = THREE.MathUtils.clamp(FRONT_HUB_Z * sinDyn - bike.suspY, -WHEEL_OFFSET_MAX_M, WHEEL_OFFSET_MAX_M);
        const rearWheelOff = THREE.MathUtils.clamp(REAR_HUB_Z * sinDyn - bike.suspY, -WHEEL_OFFSET_MAX_M, WHEEL_OFFSET_MAX_M);
        if (bike.frontPivot) bike.frontPivot.position.y = FRONT_HUB_Y + frontWheelOff;
        if (bike.rearPivot) bike.rearPivot.position.y = REAR_HUB_Y + rearWheelOff;

        // Keep contact shadow flush with terrain slope and bike lean
        bike.shadow.rotation.x = bike.slopePitch;
        bike.shadow.position.x = -Math.sin(bike.tiltZ) * 0.14;

        // Tactile brass bell dome harmonic shimmer when rung (KeyK)
        if (bike.bellPulse > 0.001) {
          bike.bellPulse = Math.max(0, bike.bellPulse - dt * 2.4);
          const env = bike.bellPulse * bike.bellPulse;
          const vib = Math.sin(nowSec * 165.0) * env;
          bike.bellDome.scale.set(1 + vib * 0.055, 1 - vib * 0.04, 1 + vib * 0.055);
          bike.bellDome.rotation.z = vib * 0.12;
        } else if (bike.bellDome.rotation.z !== 0 || bike.bellDome.scale.x !== 1) {
          bike.bellDome.scale.set(1, 1, 1);
          bike.bellDome.rotation.z = 0;
        }

        // Rotate crankset + chainring at exact biomechanical crankPhase, and counter-rotate
        // both pedals so their platforms stay flush beneath the rider's ankles/boot soles!
        const crankRotX = bio.crankPhase - Math.PI * 0.5;
        bike.crankRotX = crankRotX;
        if (bike.crankPivot) bike.crankPivot.rotation.x = crankRotX;
        if (bike.pedalPivotR) bike.pedalPivotR.rotation.x = -crankRotX - bio.solePitchR;
        if (bike.pedalPivotL) {
          bike.pedalPivotL.rotation.x = -crankRotX - bio.solePitchL * (1 - bio.leftFootOnGround);
        }

        // Spin front wheel freely at ground speed; lock/drag rear wheel during active rear-brake drifts!
        const driftMixNow = bio.driftMix || 0;
        const dWheel = (signedSpeed * dt) / WHEEL_RADIUS;
        if (bike.frontPivot) bike.frontPivot.rotation.x += dWheel;
        if (bike.rearPivot) bike.rearPivot.rotation.x += dWheel * (1.0 - driftMixNow * 0.92);

        bike.root.updateMatrixWorld(true);

        // Emit surface-matched rooster-tail spray from locked rear tire contact patch during drifts
        if (!reduceMotion && driftMixNow > 0.14 && absSpeed > 2.2) {
          const surfKey = bikeMotionState?.surfaceType || 'asphalt';
          const wetSpray = (weatherState?.rainStrength ?? 0) > 0.15 || (weatherState?.wetness ?? 0) > 0.25;
          const snowCover = (weatherState?.snowCover ?? 0) > 0.35;
          let sprayHex = DRIFT_SURFACE_COLORS[surfKey] ?? 0xb5bcc4;
          if (snowCover && surfKey !== 'concrete_interior') sprayHex = DRIFT_SURFACE_COLORS.snow;
          else if (wetSpray && surfKey === 'asphalt') sprayHex = 0x9cb1c4;
          driftSprayMat.color.setHex(sprayHex);

          driftEmitAccum += dt * (22 + driftMixNow * 34);
          _driftContactWorld.set(0, 0.05, REAR_HUB_Z).applyMatrix4(bike.tiltGroup.matrixWorld);
          const travelH =
            typeof bikeMotionState?.bikeTravelHeading === 'number'
              ? bikeMotionState.bikeTravelHeading
              : heading;
          const driftSign = (bio.driftAngle || 0) >= 0 ? 1 : -1;
          // Kick spray backward along travel path + outward opposite the turn apex!
          const backX = -Math.sin(travelH);
          const backZ = -Math.cos(travelH);
          const outX = -Math.cos(travelH) * driftSign;
          const outZ = Math.sin(travelH) * driftSign;

          while (driftEmitAccum >= 1.0) {
            driftEmitAccum -= 1.0;
            const p = driftParticles[driftCursor];
            driftCursor = (driftCursor + 1) % DRIFT_SPRAY_COUNT;
            const jitterA = ((driftCursor * 37) % 11) / 11 - 0.5;
            const jitterB = ((driftCursor * 53) % 13) / 13 - 0.5;
            p.maxLife = 0.36 + Math.abs(jitterA) * 0.28;
            p.life = p.maxLife;
            p.x = _driftContactWorld.x + jitterA * 0.12;
            p.y = _driftContactWorld.y + 0.03;
            p.z = _driftContactWorld.z + jitterB * 0.12;
            const kick = 1.6 + absSpeed * 0.22;
            p.vx = backX * kick * 0.55 + outX * kick * (0.65 + jitterA * 0.35);
            p.vy = 0.85 + Math.abs(jitterB) * 1.15;
            p.vz = backZ * kick * 0.55 + outZ * kick * (0.65 + jitterB * 0.35);
            p.baseScale = 0.52 + driftMixNow * 0.62;
            p.rot = jitterA * Math.PI * 2;
          }
        }

        // Publish exact same-frame world matrices for millimeter-locked rider Arm & Leg IK
        activeKinematics.bio = bio;
        activeKinematics.tiltWorldMatrix.copy(bike.tiltGroup.matrixWorld);
        activeKinematics.rootWorldMatrix.copy(bike.root.matrixWorld);
        activeKinematics.position.set(bike.root.position.x, bike.root.position.y + bike.suspY, bike.root.position.z);
        activeKinematics.yaw = bike.yaw;
        activeKinematics.slopePitch = effectivePitch;
        activeKinematics.dynPitch = bike.dynPitch;
        activeKinematics.suspY = bike.suspY;

        // Active StVZO dusk/weather headlamp & daylight-visible Bremslicht (brake light)
        const targetBrakeLed = (braking && absSpeed > 0.15) || bike.smoothAccel < -2.2 ? 1.0 : 0.0;
        bike.brakeLightMix += (targetBrakeLed - bike.brakeLightMix) * (1 - Math.exp(-dt * 18));
        activeKinematics.brakeLightMix = bike.brakeLightMix;

        bike.frontLedMat.emissiveIntensity = 0.28 + lampDrive * 4.2;
        bike.rearLedMat.emissive.copy(_tailNormalCol).lerp(_tailBrakeCol, bike.brakeLightMix);
        bike.rearLedMat.emissiveIntensity = 0.36 + lampDrive * 2.8 + bike.brakeLightMix * 3.4;
        bike.pickupRing.visible = false;

        if (lampDrive > 0.08) {
          headlampActive = true;
          // Emit from live banked/pitched headlamp lens & sweep aim smoothly into steered turns + terrain slope
          _lampOrigin.set(0, 0.86, 0.54).applyMatrix4(bike.tiltGroup.matrixWorld);
          const aimYaw = heading + (bio?.handlebarYaw ?? 0) * 0.85;
          const aimX = bike.root.position.x + Math.sin(aimYaw) * 15.0;
          const aimZ = bike.root.position.z + Math.cos(aimYaw) * 15.0;
          const aimGroundY = sampleGroundH(aimX, aimZ);
          const diveDrop = Math.sin(bike.dynPitch) * 9.0;
          activeHeadlampLight.position.copy(_lampOrigin);
          activeHeadlampLight.target.position.set(aimX, aimGroundY - 0.18 - diveDrop, aimZ);
          activeHeadlampLight.target.updateMatrixWorld();
          activeHeadlampLight.intensity = lampDrive * 32.0;
        }
      } else {
        // Parked kickstand tilt (0.11 rad) & terrain-seated DGM1 longitudinal slope
        bike.tiltZ += (PARKED_TILT_RAD - bike.tiltZ) * tiltBlend;
        bike.slopePitch += (bike.parkedSlopePitch - bike.slopePitch) * tiltBlend;
        bike.dynPitch += (0 - bike.dynPitch) * tiltBlend;
        bike.dynPitchVel *= Math.exp(-dt * 12);
        bike.suspY += (0 - bike.suspY) * tiltBlend;
        bike.suspYVel *= Math.exp(-dt * 12);
        bike.brakeLightMix *= Math.exp(-dt * 12);
        bike.tiltGroup.position.y = bike.suspY;
        bike.tiltGroup.rotation.set(bike.slopePitch + bike.dynPitch, 0, bike.tiltZ);
        if (bike.frontPivot && bike.frontPivot.position.y !== FRONT_HUB_Y) {
          bike.frontPivot.position.y += (FRONT_HUB_Y - bike.frontPivot.position.y) * tiltBlend;
        }
        if (bike.rearPivot && bike.rearPivot.position.y !== REAR_HUB_Y) {
          bike.rearPivot.position.y += (REAR_HUB_Y - bike.rearPivot.position.y) * tiltBlend;
        }
        bike.shadow.rotation.x = bike.slopePitch;
        bike.shadow.position.x = -Math.sin(bike.tiltZ) * 0.14;
        if (bike.bellPulse > 0) {
          bike.bellPulse = 0;
          bike.bellDome.scale.set(1, 1, 1);
          bike.bellDome.rotation.z = 0;
        }

        // Subtle dusk/weather standby marker glow
        bike.frontLedMat.emissiveIntensity = 0.08 + lampDrive * 0.55;
        bike.rearLedMat.emissive.copy(_tailNormalCol);
        bike.rearLedMat.emissiveIntensity = 0.14 + lampDrive * 0.65;

        // Subtle pulsing brass pickup ring when on foot within 10 m (conforms to terrain slope!)
        if (!riding && playerPos) {
          const dx = playerPos.x - bike.root.position.x;
          const dz = playerPos.z - bike.root.position.z;
          const dy = typeof playerPos.y === 'number' ? Math.abs(playerPos.y - bike.root.position.y) : 0;
          const dist = Math.hypot(dx, dz);
          if (dist < PICKUP_RING_MAX_DIST && dy < 3.0) {
            const prox = THREE.MathUtils.smoothstep(dist, PICKUP_RING_MAX_DIST, 2.4);
            const pulse = 0.58 + 0.42 * Math.sin(nowSec * 2.8 + bike.index * 1.4);
            bike.pickupRing.visible = true;
            bike.pickupRing.rotation.x = bike.slopePitch;
            bike.ringMat.opacity = prox * pulse * 0.55;
            const s = 0.96 + 0.07 * pulse;
            bike.pickupRing.scale.set(s, 1, s);
          } else {
            bike.pickupRing.visible = false;
          }
        } else {
          bike.pickupRing.visible = false;
        }
      }
    }

    // Step pooled rear-wheel drift dust/gravel/snow spray particles (0 GPU cost when idle)
    let activeSpray = 0;
    for (let i = 0; i < DRIFT_SPRAY_COUNT; i++) {
      const p = driftParticles[i];
      if (p.life > 0) {
        p.life -= dt;
        if (p.life > 0) {
          activeSpray++;
          const damp = Math.exp(-dt * 3.2);
          p.vx *= damp;
          p.vz *= damp;
          p.vy = (p.vy - 2.4 * dt) * damp;
          p.x += p.vx * dt;
          p.y = Math.max(sampleGroundH(p.x, p.z) + 0.04, p.y + p.vy * dt);
          p.z += p.vz * dt;
          p.rot += dt * 2.8;
          const age = 1.0 - p.life / p.maxLife;
          const sc = p.baseScale * (0.55 + age * 1.45) * (1.0 - age * 0.82);
          _driftDummyObj.position.set(p.x, p.y, p.z);
          _driftDummyObj.rotation.set(p.rot * 0.6, p.rot, p.rot * 0.4);
          _driftDummyObj.scale.set(sc, sc * 0.72, sc);
          _driftDummyObj.updateMatrix();
          driftSprayMesh.setMatrixAt(i, _driftDummyObj.matrix);
        } else {
          _driftDummyObj.scale.set(0, 0, 0);
          _driftDummyObj.updateMatrix();
          driftSprayMesh.setMatrixAt(i, _driftDummyObj.matrix);
        }
      }
    }
    if (activeSpray > 0 || driftSprayMesh.visible) {
      driftSprayMesh.visible = activeSpray > 0;
      driftSprayMesh.instanceMatrix.needsUpdate = true;
    }

    if (!headlampActive) {
      activeHeadlampLight.intensity = 0;
    }
  }

  function getActiveBikeKinematics() {
    return riding && activeBikeIndex >= 0 ? activeKinematics : null;
  }

  return {
    root: systemRoot,
    hydrateAssets,
    mount,
    dismount,
    triggerBellPulse,
    getNearestMountableBike,
    getBikeMarkers,
    getActiveBikeKinematics,
    isRiding: () => riding,
    getActiveBikeIndex: () => activeBikeIndex,
    getStationCount: () => bikes.length,
    getState,
    update,
  };
}
