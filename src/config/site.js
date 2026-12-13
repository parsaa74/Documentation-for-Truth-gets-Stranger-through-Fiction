import * as THREE from 'three/webgpu';

// Exact bounds matching official Bremen 2025 DOP10 orthophoto & DGM1 LiDAR raster
export const SITE_BOUNDS = {
  west: 8.885,
  east: 8.902,
  south: 53.069,
  north: 53.078,
};

export const DETAIL_BOUNDS = {
  west: 8.8883,
  east: 8.893,
  south: 53.0712,
  north: 53.074,
};

export const LAT0 = (SITE_BOUNDS.south + SITE_BOUNDS.north) / 2;
export const LON0 = (SITE_BOUNDS.west + SITE_BOUNDS.east) / 2;
export const METRES_LAT = 111320;
export const METRES_LON = 111320 * Math.cos(THREE.MathUtils.degToRad(LAT0));

export const GROUND_WIDTH = (SITE_BOUNDS.east - SITE_BOUNDS.west) * METRES_LON;
export const GROUND_DEPTH = (SITE_BOUNDS.north - SITE_BOUNDS.south) * METRES_LAT;

export const DETAIL_WIDTH = (DETAIL_BOUNDS.east - DETAIL_BOUNDS.west) * METRES_LON;
export const DETAIL_DEPTH = (DETAIL_BOUNDS.north - DETAIL_BOUNDS.south) * METRES_LAT;

export const UP_AXIS = new THREE.Vector3(0, 1, 0);

export function geoToWorld(lon, lat) {
  return new THREE.Vector3((lon - LON0) * METRES_LON, 0, (LAT0 - lat) * METRES_LAT);
}

export function worldToGeo(x, z) {
  return {
    lon: LON0 + x / METRES_LON,
    lat: LAT0 - z / METRES_LAT,
  };
}

// Official Bremen March 2026 LoD2 tower origin (DEHB01ALp0000SXw)
export const IMAGERY_TOWER_POS = geoToWorld(8.89055, 53.07258);
export const TOWER_POSITION = IMAGERY_TOWER_POS.clone().add(new THREE.Vector3(9.328, 0, 10.138));
export const TOWER_ROTATION = THREE.MathUtils.degToRad(-21.95);
export const TOWER_UTM_ORIGIN = new THREE.Vector3(492676.423, 4.947, 5880339.965);
export const CONTEXT_UTM_ORIGIN = new THREE.Vector3(492645.793, 2.88, 5880324.5875);
export const OFFICIAL_CONTEXT_RADIUS = 250;
export const TOWER_LAT = 53.07249;
export const TOWER_LON = 8.89069;

export const DETAIL_CENTER = geoToWorld(
  (DETAIL_BOUNDS.west + DETAIL_BOUNDS.east) / 2,
  (DETAIL_BOUNDS.south + DETAIL_BOUNDS.north) / 2
);

// Racecourse straight & full 1.8 km stadium oval aligned to official 2025 Bremen DOP10
export const TRACK_ROTATION = THREE.MathUtils.degToRad(-10.3);
export const TRACK_NEAR_Z = -24;
export const TRACK_FAR_Z = -48;
export const TRACK_CENTER_Z = (TRACK_NEAR_Z + TRACK_FAR_Z) * 0.5;
export const TRACK_WIDTH = TRACK_NEAR_Z - TRACK_FAR_Z;

// Surveyed stadium-oval parameters in trackLocal frame (origin = TOWER_POSITION, rot = -10.3°)
// Verified directly against Bremen DOP10 2025 orthophoto:
//   south outer rail = cz + rOuter = -24.0 m (TRACK_NEAR_Z)
//   south inner rail = cz + rInner = -48.0 m (TRACK_FAR_Z)
export const OVAL_SPEC = {
  cx: 292,
  cz: -172,
  straightHalf: 250,
  rOuter: 148,
  rInner: 124,
  rSandOuter: 155,
};

/** Exact radial distance from the stadium oval's spine segment in trackLocal coordinates. */
export function ovalRadialDistance(trackX, trackZ) {
  const dx = Math.max(0, Math.abs(trackX - OVAL_SPEC.cx) - OVAL_SPEC.straightHalf);
  const dz = trackZ - OVAL_SPEC.cz;
  return Math.hypot(dx, dz);
}

/** Generate evenly spaced [trackX, trackZ] points around a stadium loop of radius R. */
export function sampleOvalLoop(radius, stepM = 5.0) {
  const { cx, cz, straightHalf } = OVAL_SPEC;
  const pts = [];
  const straightLen = straightHalf * 2;
  const straightSteps = Math.max(8, Math.round(straightLen / stepM));
  const arcLen = Math.PI * radius;
  const arcSteps = Math.max(16, Math.round(arcLen / stepM));

  // South straight (west -> east)
  for (let i = 0; i < straightSteps; i++) {
    pts.push([cx - straightHalf + (straightLen * i) / straightSteps, cz + radius]);
  }
  // East bend (south -> north)
  for (let i = 0; i < arcSteps; i++) {
    const a = Math.PI * 0.5 - (Math.PI * i) / arcSteps;
    pts.push([cx + straightHalf + Math.cos(a) * radius, cz + Math.sin(a) * radius]);
  }
  // North backstretch (east -> west)
  for (let i = 0; i < straightSteps; i++) {
    pts.push([cx + straightHalf - (straightLen * i) / straightSteps, cz - radius]);
  }
  // West bend (north -> south)
  for (let i = 0; i < arcSteps; i++) {
    const a = -Math.PI * 0.5 - (Math.PI * i) / arcSteps;
    pts.push([cx - straightHalf + Math.cos(a) * radius, cz + Math.sin(a) * radius]);
  }
  return pts;
}

// Tower geometry & floor calibration
export const TOWER_WIDTH = 6.5;
export const TOWER_DEPTH = 4.6;
export const TOWER_HEIGHT = 13.127;
export const WINDOW_ROWS = [5.8, 8.65, 11.65];
export const TOWER_STORY_FLOORS = [4.34, 7.22, 10.16];
export const TOWER_STORY_CEILINGS = [7.05, 9.99, 12.69];

// Stair geometry constants (matches photo-aligned side stair + rear spiral circulation)
export const REAR_STAIR_CENTER = new THREE.Vector2(1.82, 3.48);
export const REAR_STAIR_LEVELS = [0.18, 4.27, 7.14, 10.08, 12.72];
export const REAR_STAIR_INNER_RADIUS = 0.14;
export const REAR_STAIR_OUTER_RADIUS = 1.18;
export const REAR_STAIR_START_ANGLE = -Math.PI * 0.5;

export const PHOTO_STAIR_CENTER_X = 4.0;
export const PHOTO_STAIR_LOWER_Z = -3.05;
export const PHOTO_STAIR_UPPER_Z = 2.07;
export const PHOTO_STAIR_RISE = 4.02;
export const PHOTO_STAIR_STEP_COUNT = 24;
export const PHOTO_STAIR_WIDTH = 0.92;
export const PHOTO_STAIR_LANDING_Y = 4.23;

// Exhibition schedule (Fri 18 Sep 2026 00:00 -> Thu 24 Sep 2026 23:59 CEST)
export const EXHIBITION_START_LOCAL_MS = Date.UTC(2026, 8, 18, 0, 0);
export const EXHIBITION_END_MINUTE = 7 * 24 * 60 - 1;
export const CEST_OFFSET_MS = 2 * 60 * 60 * 1000;
export const DEFAULT_EXHIBITION_MINUTE = 1200; // Fri 18 Sep 20:00 CEST

// Provisional HfK Bremen loan projector optical profile (Acer H6517ST)
export const PROJECTOR_PROFILE = {
  model: 'Acer H6517ST (provisional HfK loan profile)',
  ansiLumens: 3000,
  nativeAspect: 16 / 9,
  throwRatio: 0.5,
  contrast: 10000,
  agedLampFactor: 0.78,
  illuminationUniformity: 0.85,
  filmEfficiency: 0.42,
  filmReflectance: 0.18,
  glassTransmission: 0.82,
  screenGain: 0.9,
};

function calibratedFloorSpec(spec) {
  const fullFrameHeight = spec.width / PROJECTOR_PROFILE.nativeAspect;
  const fullFrameArea = spec.width * fullFrameHeight;
  const deliveredLumens =
    PROJECTOR_PROFILE.ansiLumens *
    PROJECTOR_PROFILE.agedLampFactor *
    PROJECTOR_PROFILE.illuminationUniformity *
    PROJECTOR_PROFILE.filmEfficiency *
    PROJECTOR_PROFILE.glassTransmission;
  return {
    ...spec,
    fullFrameHeight,
    throwDistance: spec.width * PROJECTOR_PROFILE.throwRatio,
    screenLuminance: (deliveredLumens * PROJECTOR_PROFILE.screenGain) / (Math.PI * fullFrameArea),
  };
}

export const FLOOR_SPECS = [
  { width: 5.97, height: 1.14, x: 0, y: WINDOW_ROWS[0] },
  { width: 5.97, height: 1.18, x: 0, y: WINDOW_ROWS[1] },
  { width: 2.63, height: 1.4, x: -1.4, y: WINDOW_ROWS[2] },
].map(calibratedFloorSpec);

export function seededRandom(index, offset = 0) {
  return (((Math.sin(index * 127.1 + offset * 311.7) * 43758.5453) % 1) + 1) % 1;
}

export function towerLocalToWorld(localX, localY, localZ, target = new THREE.Vector3()) {
  return target
    .set(localX, localY, localZ)
    .applyAxisAngle(UP_AXIS, TOWER_ROTATION)
    .add(TOWER_POSITION);
}

export function worldToTowerLocal(worldPos, target = new THREE.Vector3()) {
  return target.copy(worldPos).sub(TOWER_POSITION).applyAxisAngle(UP_AXIS, -TOWER_ROTATION);
}

export function trackLocalToWorld(localX, localY, localZ, target = new THREE.Vector3()) {
  return target
    .set(localX, localY, localZ)
    .applyAxisAngle(UP_AXIS, TRACK_ROTATION)
    .add(TOWER_POSITION);
}

export function towerLocalToTrackLocal(localX, localZ) {
  return new THREE.Vector3(localX, 0, localZ).applyAxisAngle(
    UP_AXIS,
    TOWER_ROTATION - TRACK_ROTATION
  );
}

export function buildCameraPresets(sampleTerrainHeight) {
  const povTrackWorld = trackLocalToWorld(12, 0, TRACK_CENTER_Z);
  povTrackWorld.y = sampleTerrainHeight(povTrackWorld.x, povTrackWorld.z) + 1.72;

  return {
    audience: {
      position: towerLocalToWorld(26, 9.2, -45),
      target: TOWER_POSITION.clone().setY(6.0),
    },
    projector: {
      position: towerLocalToWorld(27, 8.4, 0.5),
      target: towerLocalToWorld(0, WINDOW_ROWS[0] + 0.5, -0.3),
    },
    aerial: {
      position: TOWER_POSITION.clone().add(new THREE.Vector3(155, 118, -155)),
      target: TOWER_POSITION.clone().add(new THREE.Vector3(-12, 4, 0)),
    },
    pov: {
      position: povTrackWorld,
      target: towerLocalToWorld(0, 5.4, -2),
    },
  };
}
