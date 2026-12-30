import * as THREE from 'three/webgpu';
import { GOLF_BUNKERS } from '../golf/courseData.js';
import {
  GROUND_DEPTH,
  GROUND_WIDTH,
  REAR_STAIR_CENTER,
  TOWER_POSITION,
  TOWER_ROTATION,
  TOWER_STAIR_SPEC,
  TOWER_STORY_FLOORS,
  UP_AXIS,
  towerLocalToWorld,
  worldToTowerLocal,
} from '../config/site.js';

const EYE_HEIGHT = 1.72;
const CAPSULE_RADIUS = 0.34;
const CAPSULE_HALF_HEIGHT = 0.56; // Total height = 2*(0.56 + 0.34) = 1.80 m
const FOOT_OFFSET = CAPSULE_HALF_HEIGHT + CAPSULE_RADIUS; // 0.90 m from capsule center to feet
const SLOW_WALK_SPEED = 0.95;
const WALK_SPEED = 1.52;
const RUN_SPEED = 4.75;
const WALK_ACCEL = 4.8;
const RUN_ACCEL = 6.6;
const STOP_DECEL = 7.4;
const AIR_CONTROL = 0.28;
const COYOTE_TIME = 0.09;
const JUMP_BUFFER_TIME = 0.10;
const LANDING_RECOVERY_TIME = 0.24;
const DOWNHILL_ADHESION = 0.18;
const MAX_DOWNHILL_ADHESION_EXTRA = 0.16;
const MAX_DYNAMIC_SEPARATION = 0.45;
const CONTROLLER_OFFSET = 0.03;
const BIKE_CRUISE_SPEED = 7.4;
const BIKE_BOOST_SPEED = 10.4;
const BIKE_ACCEL = 7.5;
const BIKE_COAST_DECEL = 5.2;
const BIKE_BRAKE_DECEL = 14.5;
const GRAVITY = -9.81;

const SURFACE_TRACTION = {
  asphalt: 1.0,
  concrete_interior: 1.0,
  wood: 0.92,
  metal_stair: 0.92,
  turf: 0.86,
  snow: 0.78,
  sand: 0.74,
  gravel: 0.74,
  wet_turf: 0.68,
};

const BIKE_SURFACE_PROFILE = {
  asphalt: { speedMul: 1.0, brakeMul: 1.0, coastMul: 1.0, leanMul: 1.0, driftSlip: 0.56, driftDrag: 3.7 },
  concrete_interior: { speedMul: 0.95, brakeMul: 0.96, coastMul: 1.0, leanMul: 0.9, driftSlip: 0.50, driftDrag: 4.1 },
  wood: { speedMul: 0.94, brakeMul: 0.86, coastMul: 1.08, leanMul: 0.85, driftSlip: 0.62, driftDrag: 3.3 },
  metal_stair: { speedMul: 0.8, brakeMul: 0.78, coastMul: 1.15, leanMul: 0.75, driftSlip: 0.44, driftDrag: 4.4 },
  turf: { speedMul: 0.88, brakeMul: 0.82, coastMul: 1.32, leanMul: 0.84, driftSlip: 0.68, driftDrag: 3.0 },
  wet_turf: { speedMul: 0.81, brakeMul: 0.66, coastMul: 1.48, leanMul: 0.72, driftSlip: 0.76, driftDrag: 2.5 },
  gravel: { speedMul: 0.82, brakeMul: 0.72, coastMul: 1.42, leanMul: 0.76, driftSlip: 0.78, driftDrag: 2.5 },
  sand: { speedMul: 0.68, brakeMul: 0.76, coastMul: 1.85, leanMul: 0.66, driftSlip: 0.72, driftDrag: 3.4 },
  snow: { speedMul: 0.65, brakeMul: 0.56, coastMul: 1.65, leanMul: 0.62, driftSlip: 0.80, driftDrag: 2.2 },
};

function computeEffectiveTraction(surfaceType, wetness = 0, snowCover = 0, iceStrength = 0) {
  const base = SURFACE_TRACTION[surfaceType] ?? 0.86;
  if (surfaceType === 'concrete_interior') return base;
  const wetDrop = surfaceType === 'asphalt' || surfaceType === 'wood' ? wetness * 0.12 : wetness * 0.08;
  const iceDrop = iceStrength * 0.22 + (surfaceType !== 'snow' ? snowCover * 0.08 : 0);
  return THREE.MathUtils.clamp(base - wetDrop - iceDrop, 0.44, 1.0);
}

// Precomputed zero-allocation sand-zone descriptors (12 golf bunkers + playground sandpit)
const SAND_BUNKERS = GOLF_BUNKERS.map((b) => ({
  x: b.x,
  z: b.z,
  cos: Math.cos(-b.rot),
  sin: Math.sin(-b.rot),
  invRx2: 1 / (b.rx * b.rx),
  invRz2: 1 / (b.rz * b.rz),
}));
const PLAYGROUND_SAND_COS = Math.cos(-0.18);
const PLAYGROUND_SAND_SIN = Math.sin(-0.18);

function isInSandZone(wx, wz) {
  // West-side equestrian sand dressage & show-jumping arena (30 m x 62 m at -376, -180)
  if (Math.abs(wx + 376.0) <= 15.0 && Math.abs(wz + 180.0) <= 31.0) return true;
  // 3 west-side square sand paddocks / lunging rings (18.5 m x 22 m at z = -125)
  if (
    Math.abs(wz + 125.0) <= 11.0 &&
    (Math.abs(wx + 382.0) <= 9.25 || Math.abs(wx + 358.0) <= 9.25 || Math.abs(wx + 335.0) <= 9.25)
  ) {
    return true;
  }
  // ATLANTIC Hotel playground sandpit (10.8 m x 7.2 m at -255, 162, yaw 0.18 rad)
  const pdx = wx + 255.0;
  const pdz = wz - 162.0;
  if (Math.abs(pdx) <= 6.2 && Math.abs(pdz) <= 4.6) {
    const plx = pdx * PLAYGROUND_SAND_COS + pdz * PLAYGROUND_SAND_SIN;
    const plz = -pdx * PLAYGROUND_SAND_SIN + pdz * PLAYGROUND_SAND_COS;
    if (Math.abs(plx) <= 5.4 && Math.abs(plz) <= 3.6) return true;
  }
  // 12 contoured golf course white-sand bunkers
  for (let i = 0; i < SAND_BUNKERS.length; i++) {
    const b = SAND_BUNKERS[i];
    const dx = wx - b.x;
    const dz = wz - b.z;
    if (Math.abs(dx) > 9.5 || Math.abs(dz) > 9.5) continue;
    const lx = dx * b.cos + dz * b.sin;
    const lz = -dx * b.sin + dz * b.cos;
    if (lx * lx * b.invRx2 + lz * lz * b.invRz2 <= 1.0) return true;
  }
  return false;
}

export async function createPhysicsWorld(terrainSystem, natureSystem, rearDoors, options = {}) {
  const { deferRapier = false, extraColliders = [] } = options;

  const sampleGroundH = (wx, wz) =>
    terrainSystem.sampleVisualGroundHeight
      ? terrainSystem.sampleVisualGroundHeight(wx, wz)
      : terrainSystem.sampleTerrainHeight(wx, wz);

  let rapierReady = false;
  let rapierInitPromise = null;
  let RAPIER_REF = null;
  let world = null;
  let controller = null;
  let playerBody = null;
  let playerCollider = null;
  let hasTeleported = false;
  const doorColliders = new Map();
  const pendingStaticColliders = [...extraColliders];
  const pendingTrimeshObjects = [];
  const vaultableFences = [];
  let dynamicObstaclesProvider = null;
  let totalStaticColliders = 0;

  function registerVaultableFence(item, collider = null) {
    if (!item || !item.vaultable || item.type === 'cylinder') return;
    const sx = Math.max(0.04, item.sx || 0.2);
    const sy = Math.max(0.04, item.sy || 0.2);
    const sz = Math.max(0.04, item.sz || 0.2);
    const yaw = item.yaw || 0;
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    vaultableFences.push({
      x: item.x,
      y: item.y,
      z: item.z,
      hx,
      hy,
      hz,
      topY: item.y + hy,
      bottomY: item.y - hy,
      yaw,
      cosY: Math.cos(yaw),
      sinY: Math.sin(yaw),
      thinAxis: hz <= hx ? 'z' : 'x',
      collider,
    });
  }

  function createSingleStaticCollider(item) {
    if (!world || !RAPIER_REF || !item) return;
    const RAPIER = RAPIER_REF;
    if (item.type === 'cylinder') {
      const r = Math.max(0.06, item.r ?? item.radius ?? 0.3);
      const h = Math.max(0.1, item.h ?? item.height ?? 1.8);
      const c = RAPIER.ColliderDesc.cylinder(h * 0.5, r).setTranslation(item.x, item.y, item.z);
      world.createCollider(c);
      totalStaticColliders++;
      return;
    }
    const sx = Math.max(0.04, item.sx || 0.2);
    const sy = Math.max(0.04, item.sy || 0.2);
    const sz = Math.max(0.04, item.sz || 0.2);
    const q = new THREE.Quaternion().setFromAxisAngle(UP_AXIS, item.yaw || 0);
    if (item.pitchX) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), item.pitchX));
    if (item.rollZ) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), item.rollZ));
    const c = RAPIER.ColliderDesc.cuboid(sx * 0.5, sy * 0.5, sz * 0.5)
      .setTranslation(item.x, item.y, item.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    const col = world.createCollider(c);
    totalStaticColliders++;
    if (item.vaultable) registerVaultableFence(item, col);
  }

  function buildStaticTrimeshFromObject(object3D, opts = {}) {
    if (!world || !RAPIER_REF || !object3D) return 0;
    const RAPIER = RAPIER_REF;
    const { excludeTowerBox = true, excludeGroundMat = true } = opts;
    object3D.updateMatrixWorld(true);

    const verts = [];
    const indices = [];
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const locMid = new THREE.Vector3();

    const shouldSkipTri = () => {
      if (!excludeTowerBox) return false;
      mid.addVectors(vA, vB).add(vC).multiplyScalar(1 / 3);
      worldToTowerLocal(mid, locMid);
      return (
        locMid.x > -3.7 &&
        locMid.x < 5.0 &&
        locMid.z > -3.8 &&
        locMid.z < 7.0
      );
    };

    object3D.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
      if (excludeGroundMat) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        if (mats.every((m) => m?.name && (m.name.includes('Ground') || m.name.includes('Base')))) return;
      }
      const pos = obj.geometry.attributes.position;
      const idx = obj.geometry.index;
      const matW = obj.matrixWorld;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        vA.fromBufferAttribute(pos, i0).applyMatrix4(matW);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(matW);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(matW);
        // Skip degenerate slivers
        const abx = vB.x - vA.x, aby = vB.y - vA.y, abz = vB.z - vA.z;
        const acx = vC.x - vA.x, acy = vC.y - vA.y, acz = vC.z - vA.z;
        const cx = aby * acz - abz * acy;
        const cy = abz * acx - abx * acz;
        const cz = abx * acy - aby * acx;
        if (cx * cx + cy * cy + cz * cz < 1e-6) continue;
        if (shouldSkipTri()) continue;
        const base = verts.length / 3;
        verts.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
        // Double-sided winding guarantees reliable collision against single-sided LoD2 wall faces
        indices.push(base, base + 1, base + 2, base, base + 2, base + 1);
      }
    });

    if (indices.length < 3) return 0;
    try {
      const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(verts), new Uint32Array(indices));
      world.createCollider(desc);
      totalStaticColliders++;
      return indices.length / 6;
    } catch (err) {
      console.warn('Failed to create static trimesh collider:', err);
      return 0;
    }
  }

  function addStaticColliders(list) {
    if (!Array.isArray(list) || !list.length) return;
    if (rapierReady && world && RAPIER_REF) {
      for (const item of list) createSingleStaticCollider(item);
    } else {
      for (const item of list) pendingStaticColliders.push(item);
    }
  }

  function addStaticTrimeshFromObject(object3D, opts = {}) {
    if (!object3D) return;
    if (rapierReady && world && RAPIER_REF) {
      buildStaticTrimeshFromObject(object3D, opts);
    } else {
      pendingTrimeshObjects.push({ object3D, opts });
    }
  }

  function setDynamicObstaclesProvider(fn) {
    dynamicObstaclesProvider = typeof fn === 'function' ? fn : null;
  }

  // Player kinematic motion state
  const state = {
    active: false,
    yaw: 0,
    pitch: 0,
    viewYaw: 0,
    viewPitch: 0,
    velocityXZ: new THREE.Vector2(),
    verticalVelocity: 0,
    grounded: true,
    stride: 0,
    bobAmount: 0,
    lastStepHalf: 0,
    worldPos: new THREE.Vector3(0, 5, 0), // capsule center position
    eyePos: new THREE.Vector3(0, 5 + (EYE_HEIGHT - FOOT_OFFSET), 0),
    surfaceType: 'turf',
    speed: 0,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    pendingJustJumped: false,
    airborneTime: 0,
    fallSpeed: 0,
    landingImpact: 0,
    landingRecoveryTimer: 0,
    landingRecoveryIntensity: 0,
    slopeGrade: 0,
    traction: 0.86,
    isSlowWalk: false,
    locomotionMode: 'foot',
    bikeHeading: 0,
    bikeTravelHeading: 0,
    bikeSteer: 0,
    bikeLean: 0,
    bikeSpeed: 0,
    bikeThrottle: 0,
    bikeBraking: false,
    bikeBoost: false,
    bikeDrifting: false,
    bikeDriftDir: 0,
    bikeDriftAngle: 0,
    bikeDriftMix: 0,
    bikeDriftTime: 0,
    bikeDriftBoostTimer: 0,
    // Athletic hand-planted fence-vault state
    vaulting: false,
    vaultProgress: 0,
    vaultDuration: 0.60,
    vaultYaw: 0,
    vaultHeight: 1.1,
    vaultStart: new THREE.Vector3(),
    vaultEnd: new THREE.Vector3(),
    vaultRailPos: new THREE.Vector3(),
    vaultRailRight: new THREE.Vector3(1, 0, 0),
    vaultRailT: 0.48,
    vaultPeakFootY: 0,
    vaultExitSpeed: 1.5,
    vaultCooldown: 0,
  };

  function syncDoorColliders() {
    if (!rapierReady) return;
    rearDoors.forEach((door) => {
      const col = doorColliders.get(door.index);
      if (col) col.setEnabled(!door.open);
    });
  }

  function initRapier() {
    if (rapierReady) return Promise.resolve(true);
    if (rapierInitPromise) return rapierInitPromise;

    rapierInitPromise = (async () => {
      try {
        const mod = await import('@dimforge/rapier3d-compat');
        const RAPIER = mod.default || mod;
        await RAPIER.init();
        RAPIER_REF = RAPIER;
        world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });

        // 1. Surveyed DGM1 heightfield collider (129x129 sampled directly from real Bremen LiDAR!)
        const nrows = 128;
        const ncols = 128;
        const heights = new Float32Array((nrows + 1) * (ncols + 1));
        // Rapier heightfield is column-major: index = col * (nrows + 1) + row
        // where X spans [-scale.x/2 .. +scale.x/2] over nrows, Z spans [-scale.z/2 .. +scale.z/2] over ncols
        for (let col = 0; col <= ncols; col++) {
          const wz = (col / ncols - 0.5) * GROUND_DEPTH;
          for (let row = 0; row <= nrows; row++) {
            const wx = (row / nrows - 0.5) * GROUND_WIDTH;
            heights[col * (nrows + 1) + row] = terrainSystem.sampleTerrainHeight(wx, wz);
          }
        }
        const hfDesc = RAPIER.ColliderDesc.heightfield(
          nrows,
          ncols,
          heights,
          { x: GROUND_WIDTH, y: 1.0, z: GROUND_DEPTH }
        );
        world.createCollider(hfDesc);

        // Helper: place an oriented box collider in tower-local space (supports yaw, X pitch & Z roll for ramps!)
        const towerQuat = new THREE.Quaternion().setFromAxisAngle(UP_AXIS, TOWER_ROTATION);
        const X_AXIS = new THREE.Vector3(1, 0, 0);
        const Z_AXIS = new THREE.Vector3(0, 0, 1);
        const addTowerBoxCollider = (sx, sy, sz, lx, ly, lz, extraYaw = 0, extraPitchX = 0, extraRollZ = 0) => {
          const pos = towerLocalToWorld(lx, ly, lz);
          const q = towerQuat.clone();
          if (extraYaw !== 0) q.multiply(new THREE.Quaternion().setFromAxisAngle(UP_AXIS, extraYaw));
          if (extraPitchX !== 0) q.multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, extraPitchX));
          if (extraRollZ !== 0) q.multiply(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, extraRollZ));
          const desc = RAPIER.ColliderDesc.cuboid(sx * 0.5, sy * 0.5, sz * 0.5)
            .setTranslation(pos.x, pos.y, pos.z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
          return world.createCollider(desc);
        };

        // 2. Tower structural colliders (solid exterior piers/walls, floor slabs, stairs, doors)
        // Ground-level arch piers (center arch remains walkable!)
        addTowerBoxCollider(0.75, 4.25, 4.6, -2.96, 2.12, 0);
        addTowerBoxCollider(0.75, 4.25, 4.6, 2.96, 2.12, 0);
        // Upper exterior envelope walls (front, left, right)
        addTowerBoxCollider(6.6, 8.6, 0.42, 0, 8.5, -2.26);
        addTowerBoxCollider(0.38, 8.6, 4.7, -3.14, 8.5, 0);
        addTowerBoxCollider(0.38, 8.6, 4.7, 3.14, 8.5, 0);
        // Upper interior floor slabs
        for (const fy of [4.27, 7.14, 10.08, 12.78]) {
          addTowerBoxCollider(6.0, 0.16, 4.3, 0, fy, 0);
        }
        // Rear wall left & right of doorway column (leaving rear doorway openable!)
        const doorLeft = REAR_STAIR_CENTER.x - 0.56;
        const doorRight = REAR_STAIR_CENTER.x + 0.56;
        const lw = doorLeft - -3.3;
        const rw = 3.3 - doorRight;
        addTowerBoxCollider(lw, 8.6, 0.32, (-3.3 + doorLeft) * 0.5, 8.5, 2.26);
        addTowerBoxCollider(rw, 8.6, 0.32, (doorRight + 3.3) * 0.5, 8.5, 2.26);

        // Operable rear door colliders (enabled when closed, disabled when open!)
        rearDoors.forEach((door) => {
          const col = addTowerBoxCollider(1.06, 2.0, 0.18, door.centerX, door.level + 1.0, 2.34);
          doorColliders.set(door.index, col);
        });

        // Solid architectural concrete foundation plinth + rear apron access ramp
        const pl = TOWER_STAIR_SPEC.plinth;
        addTowerBoxCollider(
          pl.x1 - pl.x0,
          0.32,
          pl.z1 - pl.z0,
          (pl.x0 + pl.x1) * 0.5,
          pl.topY - 0.16,
          (pl.z0 + pl.z1) * 0.5
        );
        const ra = TOWER_STAIR_SPEC.rearApronRamp;
        {
          const raZ0 = ra.z0 - 0.10;
          const raZ1 = ra.z1 + 0.18;
          const raY0 = ra.y0;
          const raY1 = ra.y1 - 0.06;
          const dz = raZ1 - raZ0;
          const dy = raY1 - raY0; // negative (slopes down toward +Z)
          const len = Math.hypot(dz, dy);
          const pitch = Math.atan2(dy, dz); // negative -> -pitch tilts +Z downward!
          const thick = 0.24;
          const midZ = (raZ0 + raZ1) * 0.5 + Math.sin(pitch) * (thick * 0.5);
          const midY = (raY0 + raY1) * 0.5 - Math.cos(pitch) * (thick * 0.5);
          addTowerBoxCollider(ra.x1 - ra.x0, thick, len, (ra.x0 + ra.x1) * 0.5, midY, midZ, 0, -pitch, 0);
        }

        // All 7 straight steel stair flights: continuous inclined ramp colliders + solid side guardrail barriers!
        for (const fl of TOWER_STAIR_SPEC.flights) {
          const isZ = fl.axis === 'z';
          const runSigned = isZ ? fl.z1 - fl.z0 : fl.x1 - fl.x0;
          const sign = Math.sign(runSigned) || 1;
          const runAbs = Math.abs(runSigned);
          const rise = fl.y1 - fl.y0;
          const pitch = Math.atan2(rise, runAbs);
          const rampThick = 0.18;
          // Extend ONLY downward into the lower landing so the upper edge lands 100% flush with y1 (zero lip!)
          const extBot = 0.22;
          const extTop = 0.0;
          const totalLen = Math.hypot(runAbs, rise) + extBot + extTop;
          const centerShiftAlongRun = (extTop - extBot) * 0.5;
          const midY0 = (fl.y0 + fl.y1) * 0.5 + centerShiftAlongRun * Math.sin(pitch);
          const midY = midY0 - Math.cos(pitch) * (rampThick * 0.5);
          const railOff = fl.width * 0.5 + 0.05;
          const railH = 1.15;

          if (isZ) {
            const midZ0 = (fl.z0 + fl.z1) * 0.5 + sign * centerShiftAlongRun * Math.cos(pitch);
            const midZ = midZ0 + sign * Math.sin(pitch) * (rampThick * 0.5);
            addTowerBoxCollider(fl.width + 0.08, rampThick, totalLen, fl.centerX, midY, midZ, 0, -sign * pitch, 0);
            // Solid side guardrail colliders along inclined flight
            const rLen = Math.hypot(runAbs, rise);
            const rMidZ = (fl.z0 + fl.z1) * 0.5;
            const rMidY = (fl.y0 + fl.y1) * 0.5 + railH * 0.5;
            for (const sOff of [-railOff, railOff]) {
              addTowerBoxCollider(0.08, railH, rLen, fl.centerX + sOff, rMidY, rMidZ, 0, -sign * pitch, 0);
            }
          } else {
            const midX0 = (fl.x0 + fl.x1) * 0.5 + sign * centerShiftAlongRun * Math.cos(pitch);
            const midX = midX0 + sign * Math.sin(pitch) * (rampThick * 0.5);
            addTowerBoxCollider(totalLen, rampThick, fl.width + 0.08, midX, midY, fl.centerZ, 0, 0, sign * pitch);
            // Solid side guardrail colliders along inclined flight
            const rLen = Math.hypot(runAbs, rise);
            const rMidX = (fl.x0 + fl.x1) * 0.5;
            const rMidY = (fl.y0 + fl.y1) * 0.5 + railH * 0.5;
            for (const sOff of [-railOff, railOff]) {
              addTowerBoxCollider(rLen, railH, 0.06, rMidX, rMidY, fl.centerZ + sOff, 0, 0, sign * pitch);
            }
          }
        }

        // Flush balcony & mid-landing slab colliders (top surface exact at ld.y!)
        for (const ld of TOWER_STAIR_SPEC.landings) {
          addTowerBoxCollider(
            ld.x1 - ld.x0,
            0.14,
            ld.z1 - ld.z0,
            (ld.x0 + ld.x1) * 0.5,
            ld.y - 0.07,
            (ld.z0 + ld.z1) * 0.5
          );
        }

        // Solid perimeter waist-high guardrail colliders on every balcony & mid-landing (100% fall-proof!)
        for (const [x0, z0, x1, z1, y] of TOWER_STAIR_SPEC.guardrails) {
          const len = Math.hypot(x1 - x0, z1 - z0);
          if (len < 0.05) continue;
          const yaw = -Math.atan2(z1 - z0, x1 - x0);
          addTowerBoxCollider(len + 0.04, 1.15, 0.08, (x0 + x1) * 0.5, y + 0.58, (z0 + z1) * 0.5, yaw);
        }

        // 2b. Tower glazed under-arch walls, west glass skybridge & neighboring venue colliders
        addTowerBoxCollider(5.32, 2.75, 0.16, 0, 1.92, -1.55); // Front under-arch glazed corridor wall
        addTowerBoxCollider(5.32, 2.75, 0.16, 0, 1.92, 1.55); // Rear under-arch glazed corridor wall
        addTowerBoxCollider(2.40, 2.60, 3.20, -4.32, 2.00, 0.0); // West glass skybridge to ATLANTIC Hotel
        addTowerBoxCollider(58.0, 9.5, 21.0, 33.8, 4.7, 8.6); // Historic Grandstand
        addTowerBoxCollider(27.5, 7.0, 22.0, -19.1, 3.5, 8.8); // ATLANTIC Hotel Restaurant Terrace
        addTowerBoxCollider(64.5, 18.0, 26.0, -65.2, 9.0, 4.0); // ATLANTIC Hotel 4-story wing

        // 3. Nearby tree trunk cylinder colliders
        for (const tree of natureSystem.treeColliders || []) {
          const c = RAPIER.ColliderDesc.cylinder(tree.height * 0.5, tree.radius).setTranslation(
            tree.x,
            tree.y + tree.height * 0.5,
            tree.z
          );
          world.createCollider(c);
          totalStaticColliders++;
        }

        // 3b. All registered world static colliders (fences, rails, horses, venues, vehicles, NPCs, props)
        while (pendingStaticColliders.length > 0) {
          createSingleStaticCollider(pendingStaticColliders.shift());
        }

        // 3c. Any queued architectural LoD2 / OSM building trimesh colliders
        while (pendingTrimeshObjects.length > 0) {
          const entry = pendingTrimeshObjects.shift();
          buildStaticTrimeshFromObject(entry.object3D, entry.opts);
        }

        // 4. Kinematic character controller + player capsule synced to current worldPos
        const initX = hasTeleported ? state.worldPos.x : 0;
        const initY = hasTeleported ? state.worldPos.y : 5;
        const initZ = hasTeleported ? state.worldPos.z : 0;
        playerBody = world.createRigidBody(
          RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(initX, initY, initZ)
        );
        playerCollider = world.createCollider(
          RAPIER.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS),
          playerBody
        );
        controller = world.createCharacterController(CONTROLLER_OFFSET);
        controller.enableAutostep(0.45, 0.08, true);
        controller.enableSnapToGround(0.55);
        controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(58));
        controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(62));
        controller.setApplyImpulsesToDynamicBodies(true);

        rapierReady = true;
        syncDoorColliders();
        return true;
      } catch (err) {
        console.warn('Rapier WASM init failed; falling back to analytical collision:', err);
        rapierReady = false;
        rapierInitPromise = null;
        return false;
      }
    })();

    return rapierInitPromise;
  }

  if (!deferRapier) {
    await initRapier();
  }

  const forward2 = new THREE.Vector2();
  const right2 = new THREE.Vector2();
  const desiredVel = new THREE.Vector2();
  const localTmp = new THREE.Vector3();
  const nextPosTmp = new THREE.Vector3();
  let lastWetness = 0;
  let lastSnowCover = 0;
  let lastIceStrength = 0;

  function teleportEye(worldEyePosition, lookTarget) {
    hasTeleported = true;
    state.eyePos.copy(worldEyePosition);
    state.worldPos.set(worldEyePosition.x, worldEyePosition.y - (EYE_HEIGHT - FOOT_OFFSET), worldEyePosition.z);
    if (rapierReady && playerBody) {
      playerBody.setNextKinematicTranslation({ x: state.worldPos.x, y: state.worldPos.y, z: state.worldPos.z });
      world.step();
    }
    state.surfaceType = detectSurface(state.worldPos, lastWetness, lastSnowCover);
    state.traction = computeEffectiveTraction(state.surfaceType, lastWetness, lastSnowCover, lastIceStrength);
    state.velocityXZ.set(0, 0);
    state.verticalVelocity = 0;
    state.grounded = true;
    state.stride = 0;
    state.bobAmount = 0;
    state.lastStepHalf = 0;
    state.coyoteTimer = 0;
    state.jumpBufferTimer = 0;
    state.pendingJustJumped = false;
    state.airborneTime = 0;
    state.fallSpeed = 0;
    state.landingImpact = 0;
    state.landingRecoveryTimer = 0;
    state.landingRecoveryIntensity = 0;
    state.slopeGrade = 0;
    state.isSlowWalk = false;
    state.bikeSpeed = 0;
    state.bikeSteer = 0;
    state.bikeLean = 0;
    state.bikeThrottle = 0;
    state.bikeBraking = false;
    state.bikeBoost = false;
    state.bikeDrifting = false;
    state.bikeDriftDir = 0;
    state.bikeDriftAngle = 0;
    state.bikeDriftMix = 0;
    state.bikeDriftTime = 0;
    state.bikeDriftBoostTimer = 0;
    state.vaulting = false;
    state.vaultProgress = 0;
    state.vaultCooldown = 0;

    if (lookTarget) {
      const dummyCam = new THREE.PerspectiveCamera();
      dummyCam.rotation.order = 'YXZ';
      dummyCam.position.copy(worldEyePosition);
      dummyCam.lookAt(lookTarget);
      state.pitch = state.viewPitch = dummyCam.rotation.x;
      state.yaw = state.viewYaw = dummyCam.rotation.y;
    }
  }

  const surfLocTmp = new THREE.Vector3();

  /**
   * Exact analytical sampler for Commentator Tower stairs, landings, concrete plinth & interior floors.
   * Returns continuous mean tread-top height (zero capsule-on-ramp hover!) and exact step-flight state.
   */
  function sampleTowerSurface(worldPos = state.worldPos) {
    worldToTowerLocal(worldPos, surfLocTmp);
    const lx = surfLocTmp.x;
    const lz = surfLocTmp.z;
    const footY = worldPos.y - FOOT_OFFSET;

    let best = null;
    let bestErr = Infinity;

    // 1. Check all 7 engineered straight steel flights
    for (let i = 0; i < TOWER_STAIR_SPEC.flights.length; i++) {
      const fl = TOWER_STAIR_SPEC.flights[i];
      const halfW = fl.width * 0.5 + 0.16;
      let tRaw = -99;
      if (fl.axis === 'z') {
        if (Math.abs(lx - fl.centerX) <= halfW) {
          tRaw = (lz - fl.z0) / (fl.z1 - fl.z0);
        }
      } else {
        if (Math.abs(lz - fl.centerZ) <= halfW) {
          tRaw = (lx - fl.x0) / (fl.x1 - fl.x0);
        }
      }
      if (tRaw >= -0.04 && tRaw <= 1.03) {
        const tClamped = THREE.MathUtils.clamp(tRaw, 0, 1);
        const rampTopY = THREE.MathUtils.lerp(fl.y0, fl.y1, tClamped);
        const err = Math.abs(footY - rampTopY);
        if (err < 0.78 && err < bestErr) {
          const stepRise = (fl.y1 - fl.y0) / fl.steps;
          const u = tRaw * fl.steps;
          const continuousY =
            u < 0.5
              ? fl.y0 + stepRise * THREE.MathUtils.smoothstep(u, -0.45, 0.5)
              : fl.y0 + Math.min(fl.steps, u + 0.5) * stepRise;
          bestErr = err;
          best = {
            onTowerSurface: true,
            onFlight: tRaw >= -0.02 && tRaw <= 1.01,
            flight: fl,
            rampTopY,
            continuousY,
          };
        }
      }
    }

    // 2. Check all 9 flush steel balconies & turnaround mid-landings
    for (let i = 0; i < TOWER_STAIR_SPEC.landings.length; i++) {
      const ld = TOWER_STAIR_SPEC.landings[i];
      if (lx >= ld.x0 - 0.08 && lx <= ld.x1 + 0.08 && lz >= ld.z0 - 0.08 && lz <= ld.z1 + 0.08) {
        const err = Math.abs(footY - ld.y);
        // Prefer flight on the tiny overlap strip only when still clearly ascending/descending
        const penalty = best && best.onFlight ? 0.14 : 0;
        if (err < 0.65 && err + penalty < bestErr) {
          bestErr = err;
          best = {
            onTowerSurface: true,
            onFlight: false,
            flight: null,
            rampTopY: ld.y,
            continuousY: ld.y,
          };
        }
      }
    }

    // 3. Interior concrete floor slabs
    if (Math.abs(lx) < 3.05 && lz > -2.18 && lz < 2.22) {
      for (let i = 0; i < TOWER_STORY_FLOORS.length; i++) {
        const fy = TOWER_STORY_FLOORS[i];
        const err = Math.abs(footY - fy);
        if (err < 0.55 && err < bestErr) {
          bestErr = err;
          best = {
            onTowerSurface: true,
            onFlight: false,
            flight: null,
            rampTopY: fy,
            continuousY: fy,
          };
        }
      }
    }

    // 4. Concrete foundation plinth
    const pl = TOWER_STAIR_SPEC.plinth;
    if (lx >= pl.x0 - 0.05 && lx <= pl.x1 + 0.05 && lz >= pl.z0 - 0.05 && lz <= pl.z1 + 0.05) {
      const err = Math.abs(footY - pl.topY);
      const penalty = best && best.onFlight ? 0.20 : 0;
      if (err < 0.45 && err + penalty < bestErr) {
        bestErr = err;
        best = {
          onTowerSurface: true,
          onFlight: false,
          flight: null,
          rampTopY: pl.topY,
          continuousY: pl.topY,
        };
      }
    }

    return best;
  }

  /**
   * Find the closest jumpable/vaultable fence directly ahead of the player along `(dirX, dirZ)`.
   * Tall walls, stair guardrails, horses, cars & buildings are intentionally excluded (`vaultable !== true`).
   */
  function findVaultableFence(pos = state.worldPos, dirX = null, dirZ = null, maxApproachDist = 1.75) {
    if (!vaultableFences.length || state.locomotionMode === 'bike') return null;
    if (isInsideTowerOrStairs(pos)) return null;

    let ax = dirX;
    let az = dirZ;
    if (ax === null || az === null) {
      const spd = state.velocityXZ.length();
      if (spd > 0.25) {
        ax = state.velocityXZ.x / spd;
        az = state.velocityXZ.y / spd;
      } else {
        ax = -Math.sin(state.viewYaw);
        az = -Math.cos(state.viewYaw);
      }
    }
    const aLen = Math.hypot(ax, az);
    if (aLen < 1e-4) return null;
    ax /= aLen;
    az /= aLen;

    const footY = pos.y - FOOT_OFFSET;
    let best = null;
    let bestScore = Infinity;
    let dynListFetched = false;
    let dynList = null;

    for (let i = 0; i < vaultableFences.length; i++) {
      const f = vaultableFences[i];
      const maxSpan = (f.hx > f.hz ? f.hx : f.hz) + maxApproachDist + 0.8;
      const dx = pos.x - f.x;
      const dz = pos.z - f.z;
      if (Math.abs(dx) > maxSpan || Math.abs(dz) > maxSpan) continue;

      const fenceH = f.topY - footY;
      if (fenceH < 0.22 || fenceH > 1.58) continue;

      // World -> fence-local rotation by -yaw
      const lx = dx * f.cosY - dz * f.sinY;
      const lz = dx * f.sinY + dz * f.cosY;
      const ldx = ax * f.cosY - az * f.sinY;
      const ldz = ax * f.sinY + az * f.cosY;

      const thinZ = f.thinAxis === 'z';
      const lc = thinZ ? lz : lx;
      const la = thinZ ? lx : lz;
      const ldc = thinZ ? ldz : ldx;
      const lda = thinZ ? ldx : ldz;
      const hc = thinZ ? f.hz : f.hx;
      const ha = thinZ ? f.hx : f.hz;

      // Must align horizontally along the fence span
      if (Math.abs(la) > ha + 0.26) continue;

      const distToFace = Math.abs(lc) - hc;
      if (distToFace < -0.18 || distToFace > maxApproachDist) continue;

      const sideSign = lc >= 0 ? 1 : -1;
      const approachDot = ldc * -sideSign;
      if (approachDot < 0.26) continue;

      const score = Math.max(0, distToFace) + (1.0 - approachDot) * 0.65;
      if (score >= bestScore) continue;

      // Compute compact, grounded landing position on the far side of the fence
      const endLc = -sideSign * (hc + CAPSULE_RADIUS + 0.44);
      const crossTravel = Math.abs(endLc - lc);
      const alongShift = THREE.MathUtils.clamp(
        (lda / Math.max(0.45, Math.abs(ldc))) * crossTravel,
        -0.75,
        0.75
      );
      const endLa = la + alongShift;
      const endLx = thinZ ? endLa : endLc;
      const endLz = thinZ ? endLc : endLa;

      // Exact 3D point directly on top of the fence top rail along the player's crossing line (for hand-plant IK!)
      const crossFrac = THREE.MathUtils.clamp(Math.abs(lc) / Math.max(0.15, crossTravel), 0.22, 0.72);
      const railLa = THREE.MathUtils.clamp(la + alongShift * crossFrac, -ha + 0.12, ha - 0.12);
      const railLx = thinZ ? railLa : 0;
      const railLz = thinZ ? 0 : railLa;
      const railWorldX = f.x + railLx * f.cosY + railLz * f.sinY;
      const railWorldZ = f.z - railLx * f.sinY + railLz * f.cosY;
      const railWorldY = f.topY;

      // Fence-local -> world rotation by +yaw
      let endX = THREE.MathUtils.clamp(
        f.x + endLx * f.cosY + endLz * f.sinY,
        -GROUND_WIDTH * 0.5 + 4,
        GROUND_WIDTH * 0.5 - 4
      );
      let endZ = THREE.MathUtils.clamp(
        f.z - endLx * f.sinY + endLz * f.cosY,
        -GROUND_DEPTH * 0.5 + 4,
        GROUND_DEPTH * 0.5 - 4
      );
      let peakTopY = f.topY;

      // Double-barrier clearance: if a second parallel vaultable barrier (e.g. sponsor board + inner running rail
      // 0.65 m apart) sits right at the landing zone, extend the vault cleanly past the second barrier too!
      const vDirX = endX - pos.x;
      const vDirZ = endZ - pos.z;
      const vLen = Math.hypot(vDirX, vDirZ) || 1;
      const vnx = vDirX / vLen;
      const vnz = vDirZ / vLen;
      let isDoubleBarrier = false;
      for (let j = 0; j < vaultableFences.length; j++) {
        if (j === i) continue;
        const f2 = vaultableFences[j];
        const dx2 = endX - f2.x;
        const dz2 = endZ - f2.z;
        const maxS2 = (f2.hx > f2.hz ? f2.hx : f2.hz) + 1.2;
        if (Math.abs(dx2) > maxS2 || Math.abs(dz2) > maxS2) continue;
        const lx2 = dx2 * f2.cosY - dz2 * f2.sinY;
        const lz2 = dx2 * f2.sinY + dz2 * f2.cosY;
        const thinZ2 = f2.thinAxis === 'z';
        const lc2 = thinZ2 ? lz2 : lx2;
        const la2 = thinZ2 ? lx2 : lz2;
        const hc2 = thinZ2 ? f2.hz : f2.hx;
        const ha2 = thinZ2 ? f2.hx : f2.hz;
        if (Math.abs(la2) <= ha2 + 0.35 && Math.abs(lc2) <= hc2 + CAPSULE_RADIUS + 0.30) {
          endX = THREE.MathUtils.clamp(endX + vnx * 0.80, -GROUND_WIDTH * 0.5 + 4, GROUND_WIDTH * 0.5 - 4);
          endZ = THREE.MathUtils.clamp(endZ + vnz * 0.80, -GROUND_DEPTH * 0.5 + 4, GROUND_DEPTH * 0.5 - 4);
          peakTopY = Math.max(peakTopY, f2.topY);
          isDoubleBarrier = true;
          break;
        }
      }

      const endGroundY = sampleGroundH(endX, endZ);
      if (Math.abs(endGroundY - footY) > 1.35) continue;
      if (terrainSystem.isInPond?.(endX, endZ, 0.25)) continue;
      if (isInsideTowerOrStairs(nextPosTmp.set(endX, endGroundY + FOOT_OFFSET, endZ))) continue;

      // Reject vault if a live vehicle/bus occupies the far-side landing footprint (exact rotated OBB test)
      if (!dynListFetched) {
        dynListFetched = true;
        dynList = dynamicObstaclesProvider ? dynamicObstaclesProvider() : null;
      }
      let blockedByDynamic = false;
      if (dynList && dynList.length > 0) {
        const vRad = CAPSULE_RADIUS + 0.35;
        const vHeadY = endGroundY + 1.80;
        for (let d = 0; d < dynList.length; d++) {
          const obs = dynList[d];
          if (!obs || !obs.hx || !obs.hz) continue;
          const yMin = obs.yMin ?? -999;
          const yMax = obs.yMax ?? 999;
          if (vHeadY < yMin || endGroundY > yMax) continue;
          const ddx = endX - obs.x;
          const ddz = endZ - obs.z;
          const maxR = obs.hx + obs.hz + vRad;
          if (Math.abs(ddx) > maxR || Math.abs(ddz) > maxR) continue;
          const cy = Math.cos(-(obs.yaw || 0));
          const sy = Math.sin(-(obs.yaw || 0));
          const olx = ddx * cy + ddz * sy;
          const olz = -ddx * sy + ddz * cy;
          const clx = THREE.MathUtils.clamp(olx, -obs.hx, obs.hx);
          const clz = THREE.MathUtils.clamp(olz, -obs.hz, obs.hz);
          const ox = olx - clx;
          const oz = olz - clz;
          if (ox * ox + oz * oz < vRad * vRad) {
            blockedByDynamic = true;
            break;
          }
        }
      }
      if (blockedByDynamic) continue;

      const vaultYaw = Math.atan2(endX - pos.x, endZ - pos.z);
      // Unit vector along the fence top rail aligned with character's right side (-cos(yaw), sin(yaw))
      let railRightX = thinZ ? f.cosY : f.sinY;
      let railRightZ = thinZ ? -f.sinY : f.cosY;
      const charRightX = -Math.cos(vaultYaw);
      const charRightZ = Math.sin(vaultYaw);
      if (railRightX * charRightX + railRightZ * charRightZ < 0) {
        railRightX = -railRightX;
        railRightZ = -railRightZ;
      }

      // Low, realistic hand-planted vault apex: pelvis stands at +0.95 m above rootY, so lifting rootY by
      // ONLY ~0.42 m places pelvis ~0.26 m over a 1.12 m rail while hands press firmly onto the top bar,
      // tucked boots clear cleanly above the bar, and head stays near standing eye height!
      const baseAvgY = (footY + endGroundY) * 0.5;
      const peakFootY = Math.max(baseAvgY + 0.28, peakTopY - 0.69);
      const finalCrossFrac = isDoubleBarrier
        ? THREE.MathUtils.clamp(Math.hypot(railWorldX - pos.x, railWorldZ - pos.z) / Math.max(0.4, Math.hypot(endX - pos.x, endZ - pos.z)), 0.22, 0.58)
        : crossFrac;

      bestScore = score;
      best = {
        fence: f,
        distToFace: Math.max(0, distToFace),
        fenceHeight: fenceH,
        endX,
        endZ,
        endGroundY,
        railWorldX,
        railWorldY,
        railWorldZ,
        railRightX,
        railRightZ,
        railT: finalCrossFrac,
        peakFootY,
        vaultYaw,
      };
    }

    return best;
  }

  function startVault(candidate) {
    if (!candidate) return false;
    const curSpeed = state.velocityXZ.length();
    const sprintMix = THREE.MathUtils.smoothstep(curSpeed, WALK_SPEED, RUN_SPEED);
    state.vaulting = true;
    state.vaultProgress = 0;
    state.vaultDuration = THREE.MathUtils.lerp(0.64, 0.50, sprintMix);
    state.vaultYaw = candidate.vaultYaw;
    state.vaultHeight = candidate.fenceHeight;
    state.vaultStart.set(state.worldPos.x, state.worldPos.y - FOOT_OFFSET, state.worldPos.z);
    state.vaultEnd.set(candidate.endX, candidate.endGroundY, candidate.endZ);
    state.vaultRailPos.set(candidate.railWorldX, candidate.railWorldY, candidate.railWorldZ);
    state.vaultRailRight.set(candidate.railRightX, 0, candidate.railRightZ).normalize();
    state.vaultRailT = candidate.railT ?? 0.48;
    state.vaultPeakFootY = candidate.peakFootY;
    state.vaultExitSpeed = Math.max(WALK_SPEED * 0.85, Math.min(RUN_SPEED, curSpeed * 0.92));
    state.grounded = false;
    state.verticalVelocity = 0;
    state.coyoteTimer = 0;
    state.jumpBufferTimer = 0;
    state.pendingJustJumped = false;
    state.landingRecoveryTimer = 0;
    state.airborneTime = 0;
    state.fallSpeed = 0;
    return true;
  }

  function getNearbyVaultableFence() {
    if (state.vaulting || state.locomotionMode === 'bike' || !state.grounded) return null;
    return findVaultableFence(state.worldPos, null, null, 1.65);
  }

  function isInsideTowerOrStairs(worldPos = state.worldPos) {
    worldToTowerLocal(worldPos, localTmp);
    const inTowerFootprint =
      localTmp.x > -3.55 &&
      localTmp.x < 4.85 &&
      localTmp.z > -3.65 &&
      localTmp.z < 6.85;
    return inTowerFootprint;
  }

  function setLocomotionMode(mode, headingYaw = null) {
    const nextMode = mode === 'bike' ? 'bike' : mode === 'bus' ? 'bus' : 'foot';
    if (nextMode === 'bike') {
      state.locomotionMode = 'bike';
      state.bikeHeading =
        typeof headingYaw === 'number' && Number.isFinite(headingYaw)
          ? headingYaw
          : state.viewYaw + Math.PI;
      state.bikeTravelHeading = state.bikeHeading;
      state.bikeSteer = 0;
      state.bikeLean = 0;
      state.bikeSpeed = 0;
      state.bikeDrifting = false;
      state.bikeDriftDir = 0;
      state.bikeDriftAngle = 0;
      state.bikeDriftMix = 0;
      state.bikeDriftTime = 0;
      state.bikeDriftBoostTimer = 0;
      state.velocityXZ.set(0, 0);
      state.jumpBufferTimer = 0;
      state.coyoteTimer = 0;
      state.pendingJustJumped = false;
      state.landingRecoveryTimer = 0;
      state.landingImpact = 0;
      state.isSlowWalk = false;
    } else if (nextMode === 'bus') {
      state.locomotionMode = 'bus';
      state.vaulting = false;
      state.vaultProgress = 0;
      state.velocityXZ.set(0, 0);
      state.verticalVelocity = 0;
      state.grounded = true;
      state.speed = 0;
      state.bikeSteer = 0;
      state.bikeLean = 0;
      state.bikeSpeed = 0;
      state.bikeDrifting = false;
      state.bikeDriftDir = 0;
      state.bikeDriftAngle = 0;
      state.bikeDriftMix = 0;
      state.bikeDriftTime = 0;
      state.bikeDriftBoostTimer = 0;
      state.jumpBufferTimer = 0;
      state.coyoteTimer = 0;
      state.pendingJustJumped = false;
      state.landingRecoveryTimer = 0;
      state.landingImpact = 0;
      state.isSlowWalk = false;
    } else {
      state.locomotionMode = 'foot';
      state.bikeSteer = 0;
      state.bikeLean = 0;
      state.bikeSpeed = 0;
      state.bikeDrifting = false;
      state.bikeDriftDir = 0;
      state.bikeDriftAngle = 0;
      state.bikeDriftMix = 0;
      state.bikeDriftTime = 0;
      state.bikeDriftBoostTimer = 0;
    }
    return state.locomotionMode;
  }

  function getLocomotionMode() {
    return state.locomotionMode;
  }

  function getState() {
    return {
      active: state.active,
      yaw: state.yaw,
      pitch: state.pitch,
      viewYaw: state.viewYaw,
      viewPitch: state.viewPitch,
      velocityXZ: state.velocityXZ,
      verticalVelocity: state.verticalVelocity,
      grounded: state.grounded,
      worldPos: state.worldPos,
      eyePos: state.eyePos,
      speed: state.speed,
      surfaceType: state.surfaceType,
      landingImpact: state.landingImpact,
      slopeGrade: state.slopeGrade,
      traction: state.traction,
      isSlowWalk: state.isSlowWalk,
      locomotionMode: state.locomotionMode,
      bikeHeading: state.bikeHeading,
      bikeTravelHeading: state.bikeTravelHeading,
      bikeSteer: state.bikeSteer,
      bikeLean: state.bikeLean,
      bikeSpeed: state.bikeSpeed,
      bikeThrottle: state.bikeThrottle,
      bikeBraking: state.bikeBraking,
      bikeBoost: state.bikeBoost,
      bikeDrifting: state.bikeDrifting,
      bikeDriftAngle: state.bikeDriftAngle,
      bikeDriftMix: state.bikeDriftMix,
      bikeDriftBoost: state.bikeDriftBoostTimer > 0.02,
      vaulting: state.vaulting,
      vaultProgress: state.vaultProgress,
      vaultYaw: state.vaultYaw,
      rapierReady,
    };
  }

  function executeJump() {
    const sprintRatio = THREE.MathUtils.smoothstep(state.velocityXZ.length(), WALK_SPEED, RUN_SPEED);
    state.verticalVelocity = THREE.MathUtils.lerp(3.95, 4.35, sprintRatio);
    state.grounded = false;
    state.coyoteTimer = 0;
    state.jumpBufferTimer = 0;
    state.landingRecoveryTimer = 0;
    state.pendingJustJumped = true;
    state.bobAmount *= 0.25;
  }

  function jump() {
    if (state.locomotionMode === 'bike' || state.locomotionMode === 'bus' || state.vaulting) return;
    // Check if facing/approaching any jumpable fence/rail/hurdle -> trigger clean athletic fence vault!
    if (state.vaultCooldown <= 0) {
      const candidate = findVaultableFence(state.worldPos, null, null, 1.75);
      if (candidate && (state.grounded || state.coyoteTimer > 0 || state.airborneTime < 0.28)) {
        startVault(candidate);
        return;
      }
    }
    if (state.grounded || state.coyoteTimer > 0) {
      executeJump();
    } else {
      state.jumpBufferTimer = JUMP_BUFFER_TIME;
    }
  }

  function detectSurface(worldPos, wetness, snowCover = 0) {
    worldToTowerLocal(worldPos, localTmp);
    const footY = worldPos.y - FOOT_OFFSET;
    if (
      Math.abs(localTmp.x) < 3.1 &&
      localTmp.z > -2.2 &&
      localTmp.z < 2.25 &&
      footY > 3.5
    ) {
      return 'concrete_interior';
    }
    const onSideStair =
      localTmp.x >= 3.35 &&
      localTmp.x <= 4.72 &&
      localTmp.z >= -3.2 &&
      localTmp.z <= 3.95 &&
      footY > 0.08;
    const onRearStairTower =
      localTmp.x >= -2.98 &&
      localTmp.x <= 2.95 &&
      localTmp.z >= 2.28 &&
      localTmp.z <= 6.35 &&
      footY > 0.08;
    if (onSideStair || onRearStairTower) return 'metal_stair';

    // 1907 Grandstand timber terrace & steps
    if (localTmp.x >= 6 && localTmp.x <= 66 && localTmp.z >= -5 && localTmp.z <= 16) {
      return 'wood';
    }

    // Führring parade ring: crushed mineral gravel walk (towerLocal ellipse)
    const fhrEllR = Math.hypot((localTmp.x - 48) / 18.5, (localTmp.z - 46) / 11.2);
    if (fhrEllR >= 0.78 && fhrEllR <= 1.22) {
      return snowCover > 0.36 ? 'snow' : 'gravel';
    }

    const terrainKind = terrainSystem.sampleSurfaceKind
      ? terrainSystem.sampleSurfaceKind(worldPos.x, worldPos.z)
      : 'turf';
    if (terrainKind === 'wood' || terrainKind === 'asphalt') {
      return terrainKind;
    }
    if (snowCover > 0.36) return 'snow';
    if (terrainKind === 'sand' || terrainKind === 'gravel') {
      return terrainKind;
    }
    if (isInSandZone(worldPos.x, worldPos.z)) {
      return 'sand';
    }
    if (wetness > 0.55) return 'wet_turf';
    return 'turf';
  }

  function step(delta, keys, camera, weatherState, reduceMotion, onFootstep, analogMove = null, busPose = null) {
    syncDoorColliders();

    // Dedicated BSAG Bus Passenger Mode: zero capsule/gravity interference, crisp free-look & seat sync!
    if (state.locomotionMode === 'bus') {
      const lookBlendB = 1 - Math.exp(-delta * 28);
      state.viewYaw += (state.yaw - state.viewYaw) * lookBlendB;
      state.viewPitch += (state.pitch - state.viewPitch) * lookBlendB;
      state.grounded = true;
      state.verticalVelocity = 0;
      state.velocityXZ.set(0, 0);
      state.landingImpact = 0;
      state.isSlowWalk = false;
      state.surfaceType = 'asphalt';
      const busSpd = busPose?.speedMs ?? 0;
      state.speed = busSpd;

      if (busPose?.seatWorldPos) {
        const seatP = busPose.seatWorldPos;
        state.worldPos.set(seatP.x, seatP.y + 0.34, seatP.z);
        if (rapierReady && playerBody) {
          playerBody.setNextKinematicTranslation({ x: state.worldPos.x, y: state.worldPos.y, z: state.worldPos.z });
          world.step();
        }
      }
      if (busPose?.eyeWorldPos) {
        state.eyePos.copy(busPose.eyeWorldPos);
      } else {
        state.eyePos.set(state.worldPos.x, state.worldPos.y + (EYE_HEIGHT - FOOT_OFFSET), state.worldPos.z);
      }
      camera.position.copy(state.eyePos);
      camera.rotation.set(state.viewPitch, state.viewYaw, 0, 'YXZ');

      return {
        speed: busSpd,
        runMix: 0,
        grounded: true,
        surfaceType: 'asphalt',
        landingImpact: 0,
        slopeGrade: 0,
        traction: 1.0,
        isSlowWalk: false,
        stridePhase: 0,
        reduceMotion: Boolean(reduceMotion),
        locomotionMode: 'bus',
        ridingBus: true,
        bikeHeading: 0,
        bikeSteer: 0,
        bikeLean: 0,
        bikeSpeed: 0,
        bikeThrottle: 0,
        bikeBraking: false,
        bikeBoost: false,
        worldPos: state.worldPos,
        eyePos: state.eyePos,
        vaulting: false,
        vaultProgress: 0,
        vaultYaw: 0,
        vaultHeight: 0,
        exactStairY: null,
        onStairFlight: false,
        onTowerSurface: false,
        movementState: busPose?.stopped ? 'BSAG Bus 25 (Stopped)' : 'BSAG Bus 25',
      };
    }

    const wasdHeld = keys.has('KeyW') || keys.has('KeyS') || keys.has('KeyA') || keys.has('KeyD');
    const kbForward =
      (keys.has('KeyW') || (!wasdHeld && keys.has('ArrowUp')) ? 1 : 0) -
      (keys.has('KeyS') || (!wasdHeld && keys.has('ArrowDown')) ? 1 : 0);
    const kbStrafe =
      (keys.has('KeyD') || (!wasdHeld && keys.has('ArrowRight')) ? 1 : 0) -
      (keys.has('KeyA') || (!wasdHeld && keys.has('ArrowLeft')) ? 1 : 0);

    let forwardInput = kbForward;
    let strafeInput = kbStrafe;
    let analogSprint = false;
    let analogBrake = false;
    if (analogMove) {
      const aFwd = THREE.MathUtils.clamp(Number(analogMove.forward) || 0, -1, 1);
      const aStr = THREE.MathUtils.clamp(Number(analogMove.strafe) || 0, -1, 1);
      forwardInput = THREE.MathUtils.clamp(kbForward + aFwd, -1, 1);
      strafeInput = THREE.MathUtils.clamp(kbStrafe + aStr, -1, 1);
      analogSprint = Boolean(analogMove.sprint);
      analogBrake = Boolean(analogMove.brake);
    }

    const inputMag = Math.hypot(forwardInput, strafeInput);
    const hasInput = inputMag > 0.02;
    const wantsRun = hasInput && (keys.has('ShiftLeft') || keys.has('ShiftRight') || analogSprint);

    const isBike = state.locomotionMode === 'bike';
    const wetness = weatherState?.wetness ?? 0;
    const snowCover = weatherState?.snowCover ?? 0;
    const iceStrength = weatherState?.iceStrength ?? 0;
    lastWetness = wetness;
    lastSnowCover = snowCover;
    lastIceStrength = iceStrength;
    state.surfaceType = detectSurface(state.worldPos, wetness, snowCover);
    state.traction = computeEffectiveTraction(state.surfaceType, lastWetness, lastSnowCover, lastIceStrength);

    let justJumped = state.pendingJustJumped;
    state.pendingJustJumped = false;
    const wasGrounded = state.grounded;
    state.landingImpact = 0;

    if (state.landingRecoveryTimer > 0) {
      state.landingRecoveryTimer = Math.max(0, state.landingRecoveryTimer - delta);
    }
    if (state.vaultCooldown > 0) {
      state.vaultCooldown = Math.max(0, state.vaultCooldown - delta);
    }

    const stepActiveVault = () => {
      const lookBlendV = 1 - Math.exp(-delta * 28);
      state.viewYaw += (state.yaw - state.viewYaw) * lookBlendV;
      state.viewPitch += (state.pitch - state.viewPitch) * lookBlendV;

      state.vaultProgress = Math.min(1.0, state.vaultProgress + delta / Math.max(0.25, state.vaultDuration));
      const p = state.vaultProgress;
      // Smooth athletic horizontal ease (fast takeoff & mid-air carry, crisp cushioned landing)
      const hEase = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) * 0.5;
      const horizT = THREE.MathUtils.lerp(p, hEase, 0.42);
      const nx = THREE.MathUtils.lerp(state.vaultStart.x, state.vaultEnd.x, horizT);
      const nz = THREE.MathUtils.lerp(state.vaultStart.z, state.vaultEnd.z, horizT);

      // Low, smooth hand-planted vault vertical arc peaking right over the fence rail (NOT sky-high!)
      const baseFootY = THREE.MathUtils.lerp(state.vaultStart.y, state.vaultEnd.y, horizT);
      const baseAvgY = (state.vaultStart.y + state.vaultEnd.y) * 0.5;
      const arcBoost = Math.max(0.22, state.vaultPeakFootY - baseAvgY);
      // Skew vertical bell curve smoothly so peak occurs right over vaultRailT (the fence rail!)
      const rt = THREE.MathUtils.clamp(state.vaultRailT, 0.25, 0.75);
      const phaseY = horizT <= rt ? (horizT / rt) * 0.5 : 0.5 + ((horizT - rt) / (1.0 - rt)) * 0.5;
      const arcEnv = Math.sin(THREE.MathUtils.clamp(phaseY, 0, 1) * Math.PI);
      const footYV = baseFootY + arcEnv * arcBoost;
      const ny = footYV + FOOT_OFFSET;

      const distHoriz = Math.hypot(state.vaultEnd.x - state.vaultStart.x, state.vaultEnd.z - state.vaultStart.z);
      const vaultHorizSpeed = distHoriz / Math.max(0.25, state.vaultDuration);
      state.velocityXZ.set(Math.sin(state.vaultYaw) * vaultHorizSpeed, Math.cos(state.vaultYaw) * vaultHorizSpeed);
      state.speed = vaultHorizSpeed;
      state.worldPos.set(nx, ny, nz);
      if (rapierReady && playerBody) {
        playerBody.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
        world.step();
      }

      if (p >= 1.0) {
        state.vaulting = false;
        state.vaultProgress = 0;
        state.vaultCooldown = 0.22;
        state.grounded = true;
        state.verticalVelocity = 0;
        state.landingImpact = 0.36;
        state.landingRecoveryTimer = LANDING_RECOVERY_TIME * 0.55;
        state.landingRecoveryIntensity = 0.35;
        const exitSpd = hasInput ? state.vaultExitSpeed : Math.min(0.9, state.vaultExitSpeed * 0.45);
        state.velocityXZ.set(Math.sin(state.vaultYaw) * exitSpd, Math.cos(state.vaultYaw) * exitSpd);
        state.speed = exitSpd;
        state.surfaceType = detectSurface(state.worldPos, wetness, snowCover);
        state.traction = computeEffectiveTraction(state.surfaceType, lastWetness, lastSnowCover, lastIceStrength);
        state.lastStepHalf = Math.floor(state.stride * 2);
        if (onFootstep) onFootstep(state.surfaceType, 0.72);
      }

      state.eyePos.set(state.worldPos.x, state.worldPos.y + (EYE_HEIGHT - FOOT_OFFSET), state.worldPos.z);
      camera.position.copy(state.eyePos);
      camera.rotation.set(state.viewPitch, state.viewYaw, 0, 'YXZ');

      return {
        speed: state.speed,
        runMix: THREE.MathUtils.smoothstep(state.speed, WALK_SPEED + 0.3, RUN_SPEED),
        grounded: state.grounded,
        surfaceType: state.surfaceType,
        landingImpact: state.landingImpact,
        slopeGrade: 0,
        traction: state.traction,
        isSlowWalk: false,
        stridePhase: state.stride * Math.PI * 2,
        reduceMotion: Boolean(reduceMotion),
        locomotionMode: state.locomotionMode,
        bikeHeading: state.bikeHeading,
        bikeSteer: state.bikeSteer,
        bikeLean: state.bikeLean,
        bikeSpeed: state.bikeSpeed,
        worldPos: state.worldPos,
        eyePos: state.eyePos,
        vaulting: state.vaulting,
        vaultProgress: p,
        vaultHorizT: horizT,
        vaultYaw: state.vaultYaw,
        vaultHeight: state.vaultHeight,
        vaultRailPos: state.vaultRailPos,
        vaultRailRight: state.vaultRailRight,
        vaultRailT: state.vaultRailT,
        exactStairY: null,
        onStairFlight: false,
        onTowerSurface: false,
        movementState: 'Vaulting',
      };
    };

    // Active athletic fence-vault parabolic arc execution (clears fence cleanly & lands grounded on far side!)
    if (state.vaulting) {
      return stepActiveVault();
    }

    if (!isBike) {
      if (!justJumped && state.jumpBufferTimer > 0 && (state.grounded || state.coyoteTimer > 0)) {
        const bufFence = state.vaultCooldown <= 0 ? findVaultableFence(state.worldPos, null, null, 1.75) : null;
        if (bufFence) {
          startVault(bufFence);
          return stepActiveVault();
        }
        executeJump();
        justJumped = true;
        state.pendingJustJumped = false;
      }
      if (state.jumpBufferTimer > 0) {
        state.jumpBufferTimer = Math.max(0, state.jumpBufferTimer - delta);
      }
      if (wasGrounded && !justJumped) {
        state.coyoteTimer = COYOTE_TIME;
      } else {
        state.coyoteTimer = Math.max(0, state.coyoteTimer - delta);
      }
    }

    if (isBike) {
      state.isSlowWalk = false;
      // Multi-surface tire rolling resistance, weather grip & longitudinal DGM1 slope response
      const bikeProf = BIKE_SURFACE_PROFILE[state.surfaceType] ?? BIKE_SURFACE_PROFILE.turf;
      const isIndoorSurface = state.surfaceType === 'concrete_interior';
      const iceSlip = isIndoorSurface
        ? 1.0
        : THREE.MathUtils.clamp(1.0 - iceStrength * 0.35 - wetness * 0.14, 0.55, 1.0);

      let rawBikeSlope = 0;
      if (!isInsideTowerOrStairs(state.worldPos)) {
        const bSin = Math.sin(state.bikeHeading);
        const bCos = Math.cos(state.bikeHeading);
        const bhAhead = sampleGroundH(
          state.worldPos.x + bSin * 0.65,
          state.worldPos.z + bCos * 0.65
        );
        const bhBehind = sampleGroundH(
          state.worldPos.x - bSin * 0.65,
          state.worldPos.z - bCos * 0.65
        );
        rawBikeSlope = THREE.MathUtils.clamp((bhAhead - bhBehind) / 1.3, -0.45, 0.45);
      }
      state.slopeGrade += (rawBikeSlope - state.slopeGrade) * (1 - Math.exp(-delta * 8));

      // Bicycle steering, momentum, coasting, boost, braking & rear-wheel powerslide drift physics
      const targetSteer = THREE.MathUtils.clamp(strafeInput, -1, 1);
      state.bikeSteer += (targetSteer - state.bikeSteer) * (1 - Math.exp(-delta * 10));

      const throttle = Math.max(0, forwardInput);
      const wantsHandbrake = keys.has('Space');
      const wantsReverseBrake = forwardInput < -0.15 || analogBrake;
      const wantsBoost = keys.has('ShiftLeft') || keys.has('ShiftRight') || analogSprint;

      // Drift initiation & sustain: Hold Space + Steer at speed (> 2.8 m/s) to lock the rear wheel into a powerslide!
      const wasDrifting = state.bikeDrifting;
      const canStartDrift = state.bikeSpeed > 2.8 && Math.abs(state.bikeSteer) > 0.22;
      const canHoldDrift =
        state.bikeSpeed > 1.75 &&
        (wasDrifting || Math.abs(state.bikeDriftAngle) > 0.08);
      const isDriftingNow = wantsHandbrake && (canStartDrift || canHoldDrift);

      if (isDriftingNow) {
        if (state.bikeDriftDir === 0) {
          // +1 = left turn (rear swings right, bikeHeading > travelHeading), -1 = right turn
          state.bikeDriftDir = state.bikeSteer < 0 ? 1 : -1;
        }
        state.bikeDriftTime += delta;
      } else {
        if (wasDrifting && state.bikeDriftTime > 0.35 && throttle > 0.15 && state.bikeSpeed > 2.2) {
          // Crisp drift-exit grip snap surge when releasing Space into the corner exit!
          state.bikeDriftBoostTimer = 0.50;
          state.bikeSpeed = Math.min(BIKE_BOOST_SPEED * 1.06, state.bikeSpeed + 1.15);
        }
        state.bikeDriftTime = 0;
        if (Math.abs(state.bikeDriftAngle) < 0.035) {
          state.bikeDriftDir = 0;
        }
      }
      state.bikeDrifting = Boolean(isDriftingNow);
      if (state.bikeDriftBoostTimer > 0) {
        state.bikeDriftBoostTimer = Math.max(0, state.bikeDriftBoostTimer - delta);
      }

      const driftExitActive = state.bikeDriftBoostTimer > 0.02;
      const wantsBrake = (wantsHandbrake && !isDriftingNow) || wantsReverseBrake;
      const maxForwardSpeed =
        (wantsBoost || driftExitActive ? BIKE_BOOST_SPEED * (driftExitActive ? 1.04 : 1.0) : BIKE_CRUISE_SPEED) *
        bikeProf.speedMul *
        THREE.MathUtils.clamp(1.0 - state.slopeGrade * 0.65, 0.72, 1.12);
      const effBrakeDecel = BIKE_BRAKE_DECEL * bikeProf.brakeMul * iceSlip;
      const effCoastDecel = BIKE_COAST_DECEL * bikeProf.coastMul;
      const effAccel = BIKE_ACCEL * Math.max(0.68, state.traction) * (driftExitActive ? 1.32 : 1.0);
      const slopeGravAcc = -state.slopeGrade * 3.2;
      state.bikeThrottle = throttle;
      state.bikeBraking = Boolean(wantsBrake || isDriftingNow);
      state.bikeBoost = Boolean(wantsBoost || driftExitActive);

      if (isDriftingNow) {
        // Controlled sideways tire scrub: holding W/Shift sustains long sweeping drifts; off-throttle skids to a stop!
        const baseDriftDrag = (bikeProf.driftDrag ?? 3.2) * (isIndoorSurface ? 1.0 : THREE.MathUtils.clamp(1.0 - wetness * 0.16 - iceStrength * 0.24, 0.58, 1.0));
        const powerSustain = throttle * (wantsBoost ? 0.58 : 0.42);
        const effDriftDecel = Math.max(0.95, baseDriftDrag * (1.0 - powerSustain) - slopeGravAcc * 0.4);
        state.bikeSpeed = Math.max(0, state.bikeSpeed - effDriftDecel * delta);
      } else if (wantsBrake && state.bikeSpeed > 0.04) {
        state.bikeSpeed = Math.max(0, state.bikeSpeed - effBrakeDecel * delta);
      } else if (throttle > 0.02) {
        const targetBikeSpeed = maxForwardSpeed * Math.min(1, throttle);
        if (state.bikeSpeed < targetBikeSpeed) {
          state.bikeSpeed = Math.min(targetBikeSpeed, state.bikeSpeed + effAccel * delta);
        } else {
          state.bikeSpeed = Math.max(targetBikeSpeed, state.bikeSpeed - effCoastDecel * delta);
        }
      } else if (forwardInput < -0.15 && !wantsHandbrake && !analogBrake && state.bikeSpeed <= 0.04) {
        // Gentle reverse walk-back from standstill so rider never gets wedged against obstacles
        const targetRev = -1.55 * Math.min(1, Math.abs(forwardInput));
        state.bikeSpeed = Math.max(targetRev, state.bikeSpeed - BIKE_ACCEL * 0.55 * delta);
      } else if (state.bikeSpeed > 0) {
        state.bikeSpeed = Math.max(0, state.bikeSpeed - Math.max(1.2, effCoastDecel - slopeGravAcc) * delta);
      } else if (state.bikeSpeed < 0) {
        state.bikeSpeed = Math.min(0, state.bikeSpeed + effCoastDecel * delta);
      }

      const absSpeed = Math.abs(state.bikeSpeed);
      const speedAuthority = THREE.MathUtils.clamp(absSpeed / 1.4, 0, 1);
      const steerAuthority = Math.max(speedAuthority, throttle > 0.1 ? 0.32 : 0);
      const turnGrip = THREE.MathUtils.lerp(0.82, 1.0, bikeProf.leanMul * iceSlip);
      const baseTurnRate =
        THREE.MathUtils.lerp(2.15, 1.28, THREE.MathUtils.smoothstep(absSpeed, 1.0, BIKE_BOOST_SPEED)) * turnGrip;
      const dirSign = state.bikeSpeed >= -0.04 ? 1 : -1;

      const wetIceBonus = isIndoorSurface ? 0 : wetness * 0.12 + iceStrength * 0.16;
      const maxSlip = Math.min(0.82, (bikeProf.driftSlip ?? 0.62) + wetIceBonus);
      const driftSpdGate = THREE.MathUtils.smoothstep(absSpeed, 1.6, 7.6);

      let targetDriftAngle = 0;
      let dTravelHeading = -state.bikeSteer * baseTurnRate * steerAuthority * dirSign * delta;

      if (isDriftingNow && state.bikeDriftDir !== 0) {
        // Steer into drift -> kicks rear wider & carves sharper; counter-steer -> holds clean controlled drift angle!
        const sameSideSteer = THREE.MathUtils.clamp(-state.bikeSteer * state.bikeDriftDir, -0.75, 1.0);
        const angleFactor = THREE.MathUtils.clamp(0.56 + sameSideSteer * 0.44, 0.28, 1.0);
        targetDriftAngle = state.bikeDriftDir * maxSlip * driftSpdGate * angleFactor;

        const carveFactor = THREE.MathUtils.clamp(0.72 + sameSideSteer * 0.52, 0.25, 1.28);
        dTravelHeading = state.bikeDriftDir * baseTurnRate * 1.32 * carveFactor * speedAuthority * delta;
      }

      const slipRate = isDriftingNow ? 6.8 : 9.8;
      state.bikeDriftAngle += (targetDriftAngle - state.bikeDriftAngle) * (1 - Math.exp(-delta * slipRate));
      if (!isDriftingNow && Math.abs(state.bikeDriftAngle) < 0.002) {
        state.bikeDriftAngle = 0;
        state.bikeDriftDir = 0;
      }

      state.bikeTravelHeading += dTravelHeading;
      state.bikeHeading = state.bikeTravelHeading + state.bikeDriftAngle;
      // Carry camera yaw smoothly along travel trajectory so the rear wheel visibly kicks out across frame!
      state.yaw += dTravelHeading;

      const driftMixNow = THREE.MathUtils.smoothstep(Math.abs(state.bikeDriftAngle), 0.06, 0.42) * driftSpdGate;
      state.bikeDriftMix += (driftMixNow - state.bikeDriftMix) * (1 - Math.exp(-delta * 12));

      const leanSpeedMix = THREE.MathUtils.smoothstep(absSpeed, 0.5, BIKE_BOOST_SPEED);
      const normalLean = state.bikeSteer * (0.07 + 0.31 * leanSpeedMix) * bikeProf.leanMul * iceSlip * dirSign;
      const driftLean =
        state.bikeDriftDir !== 0
          ? -state.bikeDriftDir * (0.28 + 0.16 * driftSpdGate) * THREE.MathUtils.clamp(bikeProf.leanMul + 0.12, 0.72, 1.05)
          : normalLean;
      const targetLean = THREE.MathUtils.lerp(normalLean, driftLean, state.bikeDriftMix);
      state.bikeLean += (targetLean - state.bikeLean) * (1 - Math.exp(-delta * 9.5));

      state.velocityXZ.set(
        Math.sin(state.bikeTravelHeading) * state.bikeSpeed,
        Math.cos(state.bikeTravelHeading) * state.bikeSpeed
      );
    }

    const lookBlend = 1 - Math.exp(-delta * 28);
    state.viewYaw += (state.yaw - state.viewYaw) * lookBlend;
    state.viewPitch += (state.pitch - state.viewPitch) * lookBlend;

    forward2.set(-Math.sin(state.viewYaw), -Math.cos(state.viewYaw));
    right2.set(Math.cos(state.viewYaw), -Math.sin(state.viewYaw));

    if (!isBike) {
      // Slow down gracefully on inclined stair flights so sprinting feels physically grounded
      worldToTowerLocal(state.worldPos, localTmp);
      const footYNow = state.worldPos.y - FOOT_OFFSET;
      const onStairs =
        footYNow > 0.08 &&
        ((localTmp.x >= 3.35 && localTmp.x <= 4.72 && localTmp.z >= -3.15 && localTmp.z <= 2.45) ||
          (localTmp.x >= -1.75 && localTmp.x <= 1.25 && localTmp.z >= 3.80 && localTmp.z <= 6.28));
      const inStructure = isInsideTowerOrStairs(state.worldPos);

      const altHeld = keys.has('AltLeft') || keys.has('AltRight');
      const lightStick = Boolean(analogMove) && !wantsRun && hasInput && inputMag <= 0.52;
      state.isSlowWalk = hasInput && !wantsRun && (altHeld || lightStick);

      const analogScale = analogMove ? Math.min(1, inputMag) : 1;
      let targetSpeed = 0;
      if (wantsRun) {
        targetSpeed = RUN_SPEED * analogScale;
      } else if (altHeld && hasInput) {
        targetSpeed = SLOW_WALK_SPEED * analogScale;
      } else if (analogMove && hasInput) {
        targetSpeed =
          inputMag <= 0.52
            ? (inputMag / 0.52) * SLOW_WALK_SPEED
            : THREE.MathUtils.lerp(SLOW_WALK_SPEED, WALK_SPEED, (inputMag - 0.52) / 0.48);
      } else if (hasInput) {
        targetSpeed = WALK_SPEED;
      }

      const curSpeed = state.velocityXZ.length();
      const inputLen = inputMag || 1;
      let dirX = forward2.x;
      let dirZ = forward2.y;
      if (hasInput) {
        dirX = (forward2.x * forwardInput + right2.x * strafeInput) / inputLen;
        dirZ = (forward2.y * forwardInput + right2.y * strafeInput) / inputLen;
      } else if (curSpeed > 0.08) {
        dirX = state.velocityXZ.x / curSpeed;
        dirZ = state.velocityXZ.y / curSpeed;
      }

      // Sample terrain slope gradient over 0.9 m along movement direction
      let rawSlope = 0;
      if (!inStructure && (hasInput || curSpeed > 0.08)) {
        const hAhead = sampleGroundH(state.worldPos.x + dirX * 0.45, state.worldPos.z + dirZ * 0.45);
        const hBehind = sampleGroundH(state.worldPos.x - dirX * 0.45, state.worldPos.z - dirZ * 0.45);
        rawSlope = THREE.MathUtils.clamp((hAhead - hBehind) / 0.9, -0.65, 0.65);
      }
      state.slopeGrade += (rawSlope - state.slopeGrade) * (1 - Math.exp(-delta * 10));

      let slopeSpeedMult = 1.0;
      if (state.slopeGrade > 0) {
        slopeSpeedMult = THREE.MathUtils.clamp(1.0 - state.slopeGrade * 0.9, 0.68, 1.0);
      } else if (state.slopeGrade < 0) {
        const downAbs = -state.slopeGrade;
        const downAssist = THREE.MathUtils.smoothstep(downAbs, 0.02, 0.14) * 0.07;
        const steepBrace = THREE.MathUtils.smoothstep(downAbs, 0.18, 0.45) * 0.21;
        slopeSpeedMult = 1.0 + downAssist - steepBrace;
      }
      targetSpeed *= slopeSpeedMult;

      // Surface biomechanical energy-cost drag on deep sand, winter snow, wet turf & gravel
      if (state.surfaceType === 'sand') {
        targetSpeed *= wantsRun ? 0.90 : 0.95;
      } else if (state.surfaceType === 'snow') {
        targetSpeed *= wantsRun ? 0.87 : 0.93;
      } else if (state.surfaceType === 'wet_turf' && wantsRun) {
        targetSpeed *= 0.95;
      } else if (state.surfaceType === 'gravel' && wantsRun) {
        targetSpeed *= 0.97;
      }

      // Landing knee-absorption recovery (~0.24 s dip down to 0.62x)
      if (state.landingRecoveryTimer > 0) {
        const recT = state.landingRecoveryTimer / LANDING_RECOVERY_TIME;
        const recDip = (1.0 - 0.62) * recT * THREE.MathUtils.lerp(0.55, 1.0, state.landingRecoveryIntensity);
        targetSpeed *= 1.0 - recDip;
      }

      // Mid-air hurdle assist: if player pressed Space slightly early while approaching a jumpable fence,
      // seamlessly convert into a clean vault over the rail instead of bonking the top bar!
      if (
        !state.grounded &&
        !state.vaulting &&
        state.vaultCooldown <= 0 &&
        state.verticalVelocity > -2.4 &&
        state.airborneTime > 0.02 &&
        state.airborneTime < 0.38
      ) {
        const airFence = findVaultableFence(state.worldPos, dirX, dirZ, 1.05);
        if (airFence) {
          startVault(airFence);
          return stepActiveVault();
        }
      }

      if (onStairs) targetSpeed = Math.min(targetSpeed, 2.35);

      const controlScale = state.grounded ? (onStairs ? 0.98 : state.traction) : AIR_CONTROL;
      if (hasInput && targetSpeed > 1e-4) {
        desiredVel.set(dirX * targetSpeed, dirZ * targetSpeed);
        const alignDot =
          curSpeed > 0.35 ? (state.velocityXZ.x * dirX + state.velocityXZ.y * dirZ) / curSpeed : 1.0;

        if (curSpeed > 0.35 && alignDot < 0.35) {
          // Grounded foot-plant pivot inertia when cutting sharply or reversing at speed
          const cutSeverity = THREE.MathUtils.clamp((0.35 - alignDot) / 1.35, 0, 1);
          const pivotRate = THREE.MathUtils.lerp(STOP_DECEL, STOP_DECEL * 1.45, cutSeverity) * controlScale;
          const dvx = desiredVel.x - state.velocityXZ.x;
          const dvz = desiredVel.y - state.velocityXZ.y;
          const dvLen = Math.hypot(dvx, dvz);
          const stepDv = Math.min(dvLen, pivotRate * delta);
          if (dvLen > 1e-5) {
            state.velocityXZ.x += (dvx / dvLen) * stepDv;
            state.velocityXZ.y += (dvz / dvLen) * stepDv;
          }
        } else {
          const speedAccel = targetSpeed > curSpeed ? (wantsRun ? RUN_ACCEL : WALK_ACCEL) : STOP_DECEL;
          const maxSpeedStep = speedAccel * controlScale * delta;
          const nextSpeed = curSpeed + THREE.MathUtils.clamp(targetSpeed - curSpeed, -maxSpeedStep, maxSpeedStep);
          if (curSpeed > 0.08) {
            const steerRate = (wantsRun ? 7.8 : 10.5) * controlScale;
            const steerAlpha = 1 - Math.exp(-delta * steerRate);
            const ndx = state.velocityXZ.x / curSpeed + (dirX - state.velocityXZ.x / curSpeed) * steerAlpha;
            const ndz = state.velocityXZ.y / curSpeed + (dirZ - state.velocityXZ.y / curSpeed) * steerAlpha;
            const nLen = Math.hypot(ndx, ndz);
            if (nLen > 1e-5) {
              state.velocityXZ.set((ndx / nLen) * nextSpeed, (ndz / nLen) * nextSpeed);
            } else {
              state.velocityXZ.set(dirX * nextSpeed, dirZ * nextSpeed);
            }
          } else {
            state.velocityXZ.set(dirX * nextSpeed, dirZ * nextSpeed);
          }
        }
      } else if (curSpeed > 0) {
        const stopRate = STOP_DECEL * (state.grounded ? state.traction : AIR_CONTROL * 0.35);
        const nextSpeed = Math.max(0, curSpeed - stopRate * delta);
        state.velocityXZ.multiplyScalar(nextSpeed / curSpeed);
      }

      state.bikeSteer *= Math.exp(-delta * 10);
      state.bikeLean *= Math.exp(-delta * 10);
      state.bikeSpeed = 0;
      state.bikeDrifting = false;
      state.bikeDriftAngle *= Math.exp(-delta * 10);
      state.bikeDriftMix *= Math.exp(-delta * 10);
    }

    state.verticalVelocity += GRAVITY * delta;
    if (state.grounded && !justJumped && state.verticalVelocity < -1.5) state.verticalVelocity = -1.5;
    const preColVelY = state.verticalVelocity;

    const desiredMove = {
      x: state.velocityXZ.x * delta,
      y: state.verticalVelocity * delta,
      z: state.velocityXZ.y * delta,
    };

    if (rapierReady && controller && playerCollider && playerBody) {
      controller.computeColliderMovement(playerCollider, desiredMove);
      const corrected = controller.computedMovement();
      const curT = playerBody.translation();
      let nx = THREE.MathUtils.clamp(curT.x + corrected.x, -GROUND_WIDTH * 0.5 + 4, GROUND_WIDTH * 0.5 - 4);
      let ny = curT.y + corrected.y;
      let nz = THREE.MathUtils.clamp(curT.z + corrected.z, -GROUND_DEPTH * 0.5 + 4, GROUND_DEPTH * 0.5 - 4);

      // Safety floor against surveyed DGM1 terrain + raised paved roads/plazas + jitter-free stair grounding
      const minCenterY = sampleGroundH(nx, nz) + FOOT_OFFSET;
      const nextInStructure = isInsideTowerOrStairs(nextPosTmp.set(nx, ny, nz));
      const nextTowerSurf = nextInStructure ? sampleTowerSurface(nextPosTmp) : null;
      let effAdhesion = DOWNHILL_ADHESION;
      if (
        wasGrounded &&
        !justJumped &&
        state.verticalVelocity <= 0 &&
        !nextInStructure &&
        ny > minCenterY &&
        ny <= minCenterY + DOWNHILL_ADHESION + MAX_DOWNHILL_ADHESION_EXTRA
      ) {
        const prevGroundY = sampleGroundH(curT.x, curT.z);
        const nextGroundY = minCenterY - FOOT_OFFSET;
        const stepHorizDist = Math.hypot(nx - curT.x, nz - curT.z);
        const stepDownGrade = stepHorizDist > 1e-4 ? (prevGroundY - nextGroundY) / stepHorizDist : 0;
        const effDownGrade = Math.max(
          state.slopeGrade < -0.02 ? -state.slopeGrade : 0,
          stepDownGrade > 0.02 && stepDownGrade < 0.85 ? stepDownGrade : 0
        );
        if (effDownGrade > 0) {
          const horizSpeedNow = state.velocityXZ.length();
          effAdhesion += Math.min(MAX_DOWNHILL_ADHESION_EXTRA, effDownGrade * horizSpeedNow * delta * 1.65);
        }
      }
      if (ny < minCenterY) {
        ny = minCenterY;
        state.verticalVelocity = 0;
        state.grounded = true;
      } else if (
        nextTowerSurf &&
        !justJumped &&
        state.verticalVelocity <= 0.25 &&
        Math.abs(ny - FOOT_OFFSET - nextTowerSurf.rampTopY) < 0.44
      ) {
        // Converge downward stair/landing traversal onto exact non-penetrating capsule tangent height
        let tangentOffset = CONTROLLER_OFFSET;
        if (nextTowerSurf.onFlight && nextTowerSurf.flight) {
          const fl = nextTowerSurf.flight;
          const runAbs = Math.abs(fl.axis === 'z' ? fl.z1 - fl.z0 : fl.x1 - fl.x0);
          const rise = Math.abs(fl.y1 - fl.y0);
          const cosPitch = runAbs / Math.max(1e-4, Math.hypot(runAbs, rise));
          tangentOffset = (CAPSULE_RADIUS + CONTROLLER_OFFSET) / Math.max(0.5, cosPitch) - CAPSULE_RADIUS;
        }
        const targetCenterY = nextTowerSurf.rampTopY + FOOT_OFFSET + tangentOffset;
        const heightAboveSurf = ny - targetCenterY;
        if (wasGrounded && heightAboveSurf > 0.015 && heightAboveSurf < 0.24) {
          ny = THREE.MathUtils.lerp(ny, targetCenterY, 1 - Math.exp(-delta * 26));
        }
        // Keep stairs & flush landings 100% continuously grounded (eliminates Rapier ramp micro-airborne lag!)
        state.grounded = true;
        if (state.verticalVelocity < 0) state.verticalVelocity = 0;
      } else if (
        wasGrounded &&
        !justJumped &&
        state.verticalVelocity <= 0 &&
        !nextInStructure &&
        ny <= minCenterY + effAdhesion
      ) {
        ny = minCenterY;
        state.verticalVelocity = 0;
        state.grounded = true;
      } else if (ny <= minCenterY + 0.045 && state.verticalVelocity <= 0.15) {
        state.verticalVelocity = 0;
        state.grounded = true;
      } else {
        state.grounded = !justJumped && state.verticalVelocity <= 0.15 && controller.computedGrounded();
        if (state.grounded && state.verticalVelocity < 0) state.verticalVelocity = 0;
      }
      // Resolve smooth horizontal separation against live dynamic obstacles (moving vehicles, BSAG bus, joggers, cyclists, dog)
      if (dynamicObstaclesProvider) {
        const dynList = dynamicObstaclesProvider();
        const footYDyn = ny - FOOT_OFFSET;
        const headYDyn = footYDyn + 1.80;
        const pRad = isBike ? 0.48 : CAPSULE_RADIUS;
        if (dynList && dynList.length > 0) {
          const preSepX = nx;
          const preSepZ = nz;
          for (let i = 0; i < dynList.length; i++) {
            const obs = dynList[i];
            if (!obs) continue;
            const yMin = obs.yMin ?? -999;
            const yMax = obs.yMax ?? 999;
            if (headYDyn < yMin || footYDyn > yMax) continue;
            if (obs.hx && obs.hz) {
              // Oriented rectangle (moving car / articulated bus)
              const dx = nx - obs.x;
              const dz = nz - obs.z;
              const maxR = obs.hx + obs.hz + pRad + 0.2;
              if (Math.abs(dx) > maxR || Math.abs(dz) > maxR) continue;
              const cy = Math.cos(-(obs.yaw || 0));
              const sy = Math.sin(-(obs.yaw || 0));
              const lx = dx * cy + dz * sy;
              const lz = -dx * sy + dz * cy;
              const clx = THREE.MathUtils.clamp(lx, -obs.hx, obs.hx);
              const clz = THREE.MathUtils.clamp(lz, -obs.hz, obs.hz);
              let ox = lx - clx;
              let oz = lz - clz;
              const dSq = ox * ox + oz * oz;
              if (dSq < pRad * pRad) {
                let pushLx = 0;
                let pushLz = 0;
                if (dSq > 1e-6) {
                  const d = Math.sqrt(dSq);
                  const pen = pRad - d;
                  pushLx = (ox / d) * pen;
                  pushLz = (oz / d) * pen;
                } else {
                  const px = obs.hx - Math.abs(lx);
                  const pz = obs.hz - Math.abs(lz);
                  if (px < pz) pushLx = (lx >= 0 ? 1 : -1) * (px + pRad);
                  else pushLz = (lz >= 0 ? 1 : -1) * (pz + pRad);
                }
                const fcy = Math.cos(obs.yaw || 0);
                const fsy = Math.sin(obs.yaw || 0);
                nx += pushLx * fcy + pushLz * fsy;
                nz += -pushLx * fsy + pushLz * fcy;
              }
            } else {
              // Circle obstacle (moving NPC, cyclist, dog)
              const dx = nx - obs.x;
              const dz = nz - obs.z;
              const minD = pRad + (obs.r || 0.30);
              const dSq = dx * dx + dz * dz;
              if (dSq < minD * minD) {
                const d = Math.sqrt(dSq);
                if (d > 1e-4) {
                  const pen = minD - d;
                  nx += (dx / d) * pen;
                  nz += (dz / d) * pen;
                } else {
                  nx += minD;
                }
              }
            }
          }
          const sepDx = nx - preSepX;
          const sepDz = nz - preSepZ;
          const sepLen = Math.hypot(sepDx, sepDz);
          if (sepLen > MAX_DYNAMIC_SEPARATION) {
            const s = MAX_DYNAMIC_SEPARATION / sepLen;
            nx = preSepX + sepDx * s;
            nz = preSepZ + sepDz * s;
          }
          if (sepLen > 1e-4) {
            nx = THREE.MathUtils.clamp(nx, -GROUND_WIDTH * 0.5 + 4, GROUND_WIDTH * 0.5 - 4);
            nz = THREE.MathUtils.clamp(nz, -GROUND_DEPTH * 0.5 + 4, GROUND_DEPTH * 0.5 - 4);
            if (!nextInStructure && state.grounded) {
              const postSepMinY = sampleGroundH(nx, nz) + FOOT_OFFSET;
              if (ny < postSepMinY) ny = postSepMinY;
            }
          }
        }
      }

      state.worldPos.set(nx, ny, nz);
      playerBody.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
      world.step();

      // Damp bike speed if colliding squarely into a wall/tree collider
      if (isBike && delta > 1e-4) {
        const movedXZ = Math.hypot(corrected.x, corrected.z);
        const wantedXZ = Math.hypot(desiredMove.x, desiredMove.z);
        if (wantedXZ > 0.02 && movedXZ < wantedXZ * 0.4) {
          state.bikeSpeed *= 0.45;
          state.bikeDriftAngle *= 0.35;
          state.bikeDrifting = false;
          state.bikeHeading = state.bikeTravelHeading + state.bikeDriftAngle;
          state.velocityXZ.set(
            Math.sin(state.bikeTravelHeading) * state.bikeSpeed,
            Math.cos(state.bikeTravelHeading) * state.bikeSpeed
          );
        }
      }
    } else {
      const prevX = state.worldPos.x;
      const prevZ = state.worldPos.z;
      state.worldPos.x = THREE.MathUtils.clamp(
        state.worldPos.x + desiredMove.x,
        -GROUND_WIDTH * 0.5 + 4,
        GROUND_WIDTH * 0.5 - 4
      );
      state.worldPos.z = THREE.MathUtils.clamp(
        state.worldPos.z + desiredMove.z,
        -GROUND_DEPTH * 0.5 + 4,
        GROUND_DEPTH * 0.5 - 4
      );
      const minCenterY = sampleGroundH(state.worldPos.x, state.worldPos.z) + FOOT_OFFSET;
      const nextInStructure = isInsideTowerOrStairs(state.worldPos);
      state.worldPos.y += desiredMove.y;
      let effAdhesion = DOWNHILL_ADHESION;
      if (
        wasGrounded &&
        !justJumped &&
        state.verticalVelocity <= 0 &&
        !nextInStructure &&
        state.worldPos.y > minCenterY &&
        state.worldPos.y <= minCenterY + DOWNHILL_ADHESION + MAX_DOWNHILL_ADHESION_EXTRA
      ) {
        const prevGroundY = sampleGroundH(prevX, prevZ);
        const nextGroundY = minCenterY - FOOT_OFFSET;
        const stepHorizDist = Math.hypot(state.worldPos.x - prevX, state.worldPos.z - prevZ);
        const stepDownGrade = stepHorizDist > 1e-4 ? (prevGroundY - nextGroundY) / stepHorizDist : 0;
        const effDownGrade = Math.max(
          state.slopeGrade < -0.02 ? -state.slopeGrade : 0,
          stepDownGrade > 0.02 && stepDownGrade < 0.85 ? stepDownGrade : 0
        );
        if (effDownGrade > 0) {
          const horizSpeedNow = state.velocityXZ.length();
          effAdhesion += Math.min(MAX_DOWNHILL_ADHESION_EXTRA, effDownGrade * horizSpeedNow * delta * 1.65);
        }
      }
      if (state.worldPos.y <= minCenterY) {
        state.worldPos.y = minCenterY;
        state.verticalVelocity = 0;
        state.grounded = true;
      } else if (
        wasGrounded &&
        !justJumped &&
        state.verticalVelocity <= 0 &&
        !nextInStructure &&
        state.worldPos.y <= minCenterY + effAdhesion
      ) {
        state.worldPos.y = minCenterY;
        state.verticalVelocity = 0;
        state.grounded = true;
      } else {
        state.grounded = false;
      }
    }

    state.surfaceType = detectSurface(state.worldPos, wetness, snowCover);
    state.traction = computeEffectiveTraction(state.surfaceType, lastWetness, lastSnowCover, lastIceStrength);

    // Airborne time, fall-speed tracking & real touchdown landing impact + recovery
    if (!state.grounded) {
      state.airborneTime += delta;
      if (preColVelY < 0) {
        state.fallSpeed = Math.max(state.fallSpeed, -preColVelY);
      }
    } else {
      const peakFall = Math.max(state.fallSpeed, Math.max(0, -preColVelY));
      if (!wasGrounded && !justJumped && !isBike && state.airborneTime > 0.16 && peakFall > 2.2) {
        const impact = THREE.MathUtils.clamp((peakFall - 1.8) / 5.5, 0.15, 1.0);
        state.landingImpact = impact;
        state.landingRecoveryTimer = LANDING_RECOVERY_TIME;
        state.landingRecoveryIntensity = impact;
        state.velocityXZ.multiplyScalar(THREE.MathUtils.lerp(0.92, 0.72, impact));
        if (onFootstep) onFootstep(state.surfaceType, THREE.MathUtils.lerp(0.68, 1.0, impact));
      }
      state.airborneTime = 0;
      state.fallSpeed = 0;
    }

    const actualSpeed = state.velocityXZ.length();
    state.speed = actualSpeed;
    const runMix = isBike
      ? THREE.MathUtils.smoothstep(actualSpeed, 2.0, BIKE_BOOST_SPEED)
      : THREE.MathUtils.smoothstep(actualSpeed, WALK_SPEED + 0.30, RUN_SPEED);
    const targetBob =
      isBike || reduceMotion || !state.grounded
        ? 0
        : THREE.MathUtils.smoothstep(actualSpeed, 0.15, WALK_SPEED * 0.75);
    state.bobAmount += (targetBob - state.bobAmount) * (1 - Math.exp(-delta * 9));

    // Anatomically accurate 2-step cycle length: 1.42 m walk (0.71 m/step) -> 2.75 m run (1.375 m/step)
    const strideExt = THREE.MathUtils.clamp(runMix, 0, 1);
    const stepLen = THREE.MathUtils.lerp(1.42, 2.75, strideExt);
    if (!isBike && actualSpeed > 0.04 && state.grounded) {
      state.stride += (actualSpeed * delta) / stepLen;
    }

    const stepHalf = Math.floor(state.stride * 2);
    if (state.landingImpact > 0) {
      // Sync stride half on touchdown so a crossing on the landing frame never double-fires next frame
      state.lastStepHalf = stepHalf;
    } else if (!isBike && stepHalf !== state.lastStepHalf && state.grounded && actualSpeed > 0.22) {
      state.lastStepHalf = stepHalf;
      if (onFootstep) {
        const walkEnergy = THREE.MathUtils.clamp(actualSpeed / WALK_SPEED, 0, 1) * 0.38;
        const stepIntensity = state.isSlowWalk ? 0 : THREE.MathUtils.lerp(walkEnergy, 1.0, runMix);
        onFootstep(state.surfaceType, stepIntensity);
      }
    }

    const stepPhase = state.stride * Math.PI * 2;
    state.eyePos.set(
      state.worldPos.x,
      state.worldPos.y + (EYE_HEIGHT - FOOT_OFFSET),
      state.worldPos.z
    );
    camera.position.copy(state.eyePos);

    const lateralSpeed = state.velocityXZ.x * right2.x + state.velocityXZ.y * right2.y;
    const gaitPitch = isBike || reduceMotion ? 0 : Math.sin(stepPhase * 2) * 0.002 * state.bobAmount;
    const roll = reduceMotion
      ? 0
      : isBike
        ? -state.bikeLean * 0.24
        : (-lateralSpeed / RUN_SPEED) * 0.008 + Math.sin(stepPhase) * 0.003 * state.bobAmount;
    camera.rotation.set(state.viewPitch + gaitPitch, state.viewYaw, roll, 'YXZ');

    const targetFov = 62 + (reduceMotion ? 0 : runMix * (isBike ? 14 : 10));
    const nextFov = camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-delta * 8));
    if (Math.abs(nextFov - camera.fov) > 0.001) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }

    const finalTowerSurf = isInsideTowerOrStairs(state.worldPos) ? sampleTowerSurface(state.worldPos) : null;

    return {
      speed: actualSpeed,
      runMix,
      grounded: state.grounded,
      surfaceType: state.surfaceType,
      landingImpact: state.landingImpact,
      slopeGrade: state.slopeGrade,
      traction: state.traction,
      isSlowWalk: state.isSlowWalk,
      stridePhase: stepPhase,
      reduceMotion: Boolean(reduceMotion),
      locomotionMode: state.locomotionMode,
      bikeHeading: state.bikeHeading,
      bikeTravelHeading: state.bikeTravelHeading,
      bikeSteer: state.bikeSteer,
      bikeLean: state.bikeLean,
      bikeSpeed: state.bikeSpeed,
      bikeThrottle: state.bikeThrottle,
      bikeBraking: state.bikeBraking,
      bikeBoost: state.bikeBoost,
      bikeDrifting: state.bikeDrifting,
      bikeDriftAngle: state.bikeDriftAngle,
      bikeDriftMix: state.bikeDriftMix,
      bikeDriftBoost: state.bikeDriftBoostTimer > 0.02,
      worldPos: state.worldPos,
      eyePos: state.eyePos,
      vaulting: false,
      vaultProgress: 0,
      vaultYaw: state.vaultYaw,
      vaultHeight: state.vaultHeight,
      exactStairY: finalTowerSurf ? finalTowerSurf.continuousY : null,
      onStairFlight: Boolean(finalTowerSurf?.onFlight),
      onTowerSurface: Boolean(finalTowerSurf?.onTowerSurface),
      movementState: isBike
        ? actualSpeed < 0.12
          ? 'Cycling (Stopped)'
          : state.bikeDriftMix > 0.18
            ? 'Cycling (Drifting)'
            : actualSpeed > 8.2
              ? 'Cycling (Boost)'
              : 'Cycling'
        : !state.grounded
          ? 'Airborne'
          : actualSpeed < 0.06
            ? 'Standing'
            : runMix > 0.45
              ? 'Sprinting'
              : state.isSlowWalk
                ? 'Slow Walk'
                : 'Walking',
    };
  }

  function nearestRearDoor(maxDist = 2.35) {
    worldToTowerLocal(state.worldPos, localTmp);
    const footY = state.worldPos.y - FOOT_OFFSET;
    let best = null;
    let bestDist = maxDist;
    for (const door of rearDoors) {
      const horiz = Math.hypot(localTmp.x - door.centerX, localTmp.z - 2.43);
      const vert = Math.abs(footY - door.level);
      const d = Math.hypot(horiz, vert * 1.35);
      if (d < bestDist) {
        bestDist = d;
        best = door;
      }
    }
    return best;
  }

  return {
    get rapierReady() {
      return rapierReady;
    },
    get staticColliderCount() {
      return totalStaticColliders;
    },
    get vaultableFenceCount() {
      return vaultableFences.length;
    },
    isRapierReady: () => rapierReady,
    initRapier,
    addStaticColliders,
    addStaticTrimeshFromObject,
    setDynamicObstaclesProvider,
    getNearbyVaultableFence,
    state,
    getState,
    setLocomotionMode,
    getLocomotionMode,
    isInsideTowerOrStairs,
    teleportEye,
    jump,
    step,
    nearestRearDoor,
  };
}
