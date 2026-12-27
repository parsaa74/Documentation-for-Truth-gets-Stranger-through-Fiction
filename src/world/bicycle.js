import * as THREE from 'three/webgpu';
import { TOWER_ROTATION, towerLocalToWorld } from '../config/site.js';
import { loadCachedGltf, cloneStaticGltf } from './gltfAssets.js';
import { BIKE_GEOMETRY, createCyclingController } from './cyclingBiomechanics.js';

const BIKE_GLB_URL = './assets/models/bremen2026/bike_ebike.glb';
const WHEEL_RADIUS = BIKE_GEOMETRY.wheelRadius;
const FRONT_HUB_Y = BIKE_GEOMETRY.frontHub.y;
const FRONT_HUB_Z = BIKE_GEOMETRY.frontHub.z;
const REAR_HUB_Y = BIKE_GEOMETRY.rearHub.y;
const REAR_HUB_Z = BIKE_GEOMETRY.rearHub.z;
const PARKED_TILT_RAD = 0.11;
const PICKUP_RING_MAX_DIST = 10.0;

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

function setupWheelPivots(clone) {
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

  const frontChildren = [];
  const rearChildren = [];
  for (const child of host.children) {
    if (FRONT_WHEEL_NAMES.has(child.name)) {
      frontChildren.push(child);
    } else if (REAR_WHEEL_NAMES.has(child.name)) {
      rearChildren.push(child);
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

  host.add(frontPivot);
  host.add(rearPivot);
  return { frontPivot, rearPivot };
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
      pos: new THREE.Vector3(-107.2, 0, 196.8),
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

  const bikes = stationDefs.map((def, index) => {
    const groundY = terrainSystem.sampleTerrainHeight(def.pos.x, def.pos.z);

    const root = new THREE.Group();
    root.name = `Bremen E-Bike #${index} (${def.label})`;
    root.position.set(def.pos.x, groundY, def.pos.z);
    root.rotation.set(0, def.yaw, 0);
    systemRoot.add(root);

    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.y = 0.024;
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
    pickupRing.visible = false;
    root.add(pickupRing);

    const tiltGroup = new THREE.Group();
    tiltGroup.name = 'KickstandAndBankTiltGroup';
    tiltGroup.rotation.z = PARKED_TILT_RAD;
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
      tiltGroup,
      modelHolder,
      pickupRing,
      ringMat,
      frontLedMat,
      rearLedMat,
      frontPivot: null,
      rearPivot: null,
      yaw: def.yaw,
      tiltZ: PARKED_TILT_RAD,
      slopePitch: 0,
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
  };

  function hydrateAssets() {
    if (hydratePromise) return hydratePromise;
    hydratePromise = loadCachedGltf(BIKE_GLB_URL)
      .then((gltf) => {
        for (const bike of bikes) {
          if (bike.hydrated) continue;
          const clone = cloneStaticGltf(gltf);
          const { frontPivot, rearPivot } = setupWheelPivots(clone);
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
      const gy = terrainSystem.sampleTerrainHeight(stationIndexOrPos.x, stationIndexOrPos.z);
      bike.root.position.set(stationIndexOrPos.x, gy, stationIndexOrPos.z);
    }
    if (typeof yaw === 'number' && Number.isFinite(yaw)) {
      bike.yaw = yaw;
      bike.root.rotation.y = yaw;
    }

    riding = true;
    activeBikeIndex = idx;
    cyclingCtrl.reset();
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
      const parkY = terrainSystem.sampleTerrainHeight(parkX, parkZ);
      bike.root.position.set(parkX, parkY, parkZ);
      bike.yaw = parkYaw;
      bike.root.rotation.set(0, parkYaw, 0);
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
    const daylight = weatherState?.daylight ?? 0.5;
    const dusk = 1.0 - THREE.MathUtils.smoothstep(daylight, 0.04, 0.55);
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
          const gy = terrainSystem.sampleTerrainHeight(posSrc.x, posSrc.z);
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

        // Terrain slope alignment along bike heading (+Z local forward -> uphill requires negative rotation.x)
        const fwdX = Math.sin(heading);
        const fwdZ = Math.cos(heading);
        const hAhead = terrainSystem.sampleTerrainHeight(
          bike.root.position.x + fwdX * 0.55,
          bike.root.position.z + fwdZ * 0.55
        );
        const hBehind = terrainSystem.sampleTerrainHeight(
          bike.root.position.x - fwdX * 0.55,
          bike.root.position.z - fwdZ * 0.55
        );
        const targetPitch = THREE.MathUtils.clamp(-Math.atan2(hAhead - hBehind, 1.1), -0.32, 0.32);
        bike.slopePitch += (targetPitch - bike.slopePitch) * tiltBlend;

        // Step competitive cycling biomechanics (corner lean + counter-phase Wiegetritt bike sway!)
        const bio = cyclingCtrl.step(dt, bikeMotionState, bike.slopePitch);

        // Bank frame smoothly with corner lean + rhythmic out-of-saddle sprint rock
        const bankBlend = 1 - Math.exp(-dt * 18);
        bike.tiltZ += (bio.totalBikeBank - bike.tiltZ) * bankBlend;
        bike.tiltGroup.rotation.set(bike.slopePitch, 0, bike.tiltZ);
        bike.root.updateMatrixWorld(true);

        // Publish exact same-frame world matrices for millimeter-locked rider Arm & Leg IK
        activeKinematics.bio = bio;
        activeKinematics.tiltWorldMatrix.copy(bike.tiltGroup.matrixWorld);
        activeKinematics.rootWorldMatrix.copy(bike.root.matrixWorld);
        activeKinematics.position.copy(bike.root.position);
        activeKinematics.yaw = bike.yaw;
        activeKinematics.slopePitch = bike.slopePitch;

        // Spin both wheels around exact concentric hub axle pivots
        const dWheel = (signedSpeed * dt) / WHEEL_RADIUS;
        if (bike.frontPivot) bike.frontPivot.rotation.x += dWheel;
        if (bike.rearPivot) bike.rearPivot.rotation.x += dWheel;

        // Active dusk-reactive StVZO illumination
        bike.frontLedMat.emissiveIntensity = 0.28 + dusk * 4.2;
        bike.rearLedMat.emissiveIntensity = 0.36 + dusk * 2.8;
        bike.pickupRing.visible = false;

        if (dusk > 0.08) {
          headlampActive = true;
          activeHeadlampLight.position.set(
            bike.root.position.x + fwdX * 0.56,
            bike.root.position.y + 0.88,
            bike.root.position.z + fwdZ * 0.56
          );
          activeHeadlampLight.target.position.set(
            bike.root.position.x + fwdX * 16.0,
            bike.root.position.y - 0.35,
            bike.root.position.z + fwdZ * 16.0
          );
          activeHeadlampLight.target.updateMatrixWorld();
          activeHeadlampLight.intensity = dusk * 32.0;
        }
      } else {
        // Parked kickstand tilt (0.11 rad) & flat longitudinal rest
        bike.tiltZ += (PARKED_TILT_RAD - bike.tiltZ) * tiltBlend;
        bike.slopePitch += (0 - bike.slopePitch) * tiltBlend;
        bike.tiltGroup.rotation.set(bike.slopePitch, 0, bike.tiltZ);

        // Subtle dusk standby marker glow
        bike.frontLedMat.emissiveIntensity = 0.08 + dusk * 0.55;
        bike.rearLedMat.emissiveIntensity = 0.14 + dusk * 0.65;

        // Subtle pulsing brass pickup ring when on foot within 10 m
        if (!riding && playerPos) {
          const dx = playerPos.x - bike.root.position.x;
          const dz = playerPos.z - bike.root.position.z;
          const dy = typeof playerPos.y === 'number' ? Math.abs(playerPos.y - bike.root.position.y) : 0;
          const dist = Math.hypot(dx, dz);
          if (dist < PICKUP_RING_MAX_DIST && dy < 3.0) {
            const prox = THREE.MathUtils.smoothstep(dist, PICKUP_RING_MAX_DIST, 2.4);
            const pulse = 0.58 + 0.42 * Math.sin(nowSec * 2.8 + bike.index * 1.4);
            bike.pickupRing.visible = true;
            bike.ringMat.opacity = prox * pulse * 0.55;
            const s = 0.96 + 0.07 * pulse;
            bike.pickupRing.scale.set(s, s, 1);
          } else {
            bike.pickupRing.visible = false;
          }
        } else {
          bike.pickupRing.visible = false;
        }
      }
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
