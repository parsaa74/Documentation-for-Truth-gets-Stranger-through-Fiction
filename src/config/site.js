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

// Unified Commentator Tower staircase specification (single source of truth for visuals, Rapier physics & Leg IK)
// Combines the photo-aligned straight side stair (front -> Level 1) with an engineered galvanized-steel
// rear switchback staircase tower serving Ground (0.00) <-> F1 (4.34) <-> F2 (7.22) <-> F3 (10.16).
export const REAR_STAIR_CENTER = new THREE.Vector2(1.82, 3.48);
export const REAR_STAIR_LEVELS = [0.0, 4.34, 7.22, 10.16];
export const REAR_STAIR_INNER_RADIUS = 0.14;
export const REAR_STAIR_OUTER_RADIUS = 1.18;
export const REAR_STAIR_START_ANGLE = -Math.PI * 0.5;

export const PHOTO_STAIR_CENTER_X = 4.02;
export const PHOTO_STAIR_LOWER_Z = -3.05;
export const PHOTO_STAIR_UPPER_Z = 2.35;
export const PHOTO_STAIR_RISE = 4.34;
export const PHOTO_STAIR_STEP_COUNT = 24;
export const PHOTO_STAIR_WIDTH = 1.08;
export const PHOTO_STAIR_LANDING_Y = 4.34;

export const TOWER_STAIR_SPEC = {
  plinth: { x0: -3.32, x1: 4.74, z0: -3.55, z1: 6.62, topY: 0.04 },
  rearApronRamp: { x0: -1.65, x1: 2.86, z0: 6.60, z1: 7.80, y0: 0.04, y1: -0.72 },
  flights: [
    // Photo-aligned straight lower side stair (Front promenade -> Level 1 Balcony)
    {
      id: 'side_ground_f1',
      group: 'side',
      axis: 'z',
      centerX: 4.02,
      z0: -3.05,
      z1: 2.35,
      y0: 0.04,
      y1: 4.34,
      width: 1.08,
      steps: 24,
    },
    // Rear switchback stair tower: Ground (0.04) -> Mid 0.5 (2.19) -> F1 (4.34)
    {
      id: 'rear_0a',
      group: 'rear',
      axis: 'x',
      centerZ: 4.44,
      x0: 1.15,
      x1: -1.65,
      y0: 0.04,
      y1: 2.19,
      width: 1.14,
      steps: 12,
    },
    {
      id: 'rear_0b',
      group: 'rear',
      axis: 'x',
      centerZ: 5.64,
      x0: -1.65,
      x1: 1.15,
      y0: 2.19,
      y1: 4.34,
      width: 1.14,
      steps: 12,
    },
    // F1 (4.34) -> Mid 1.5 (5.78) -> F2 (7.22)
    {
      id: 'rear_1a',
      group: 'rear',
      axis: 'x',
      centerZ: 4.44,
      x0: 1.15,
      x1: -1.65,
      y0: 4.34,
      y1: 5.78,
      width: 1.14,
      steps: 9,
    },
    {
      id: 'rear_1b',
      group: 'rear',
      axis: 'x',
      centerZ: 5.64,
      x0: -1.65,
      x1: 1.15,
      y0: 5.78,
      y1: 7.22,
      width: 1.14,
      steps: 9,
    },
    // F2 (7.22) -> Mid 2.5 (8.69) -> F3 (10.16)
    {
      id: 'rear_2a',
      group: 'rear',
      axis: 'x',
      centerZ: 4.44,
      x0: 1.15,
      x1: -1.65,
      y0: 7.22,
      y1: 8.69,
      width: 1.14,
      steps: 9,
    },
    {
      id: 'rear_2b',
      group: 'rear',
      axis: 'x',
      centerZ: 5.64,
      x0: -1.65,
      x1: 1.15,
      y0: 8.69,
      y1: 10.16,
      width: 1.14,
      steps: 9,
    },
  ],
  landings: [
    // Level 1 flush balcony (receives photo side stair + Floor 1 Door + connects cleanly into rear stair tower)
    { id: 'balcony_f1', x0: 1.15, x1: 4.66, z0: 2.18, z1: 3.86, y: 4.34 },
    { id: 'east_turn_f1', x0: 1.15, x1: 2.86, z0: 3.86, z1: 6.24, y: 4.34 },
    // Level 2 flush balcony + East turn landing (straight 1.71 m wide passage, zero corner jog!)
    { id: 'balcony_f2', x0: 1.15, x1: 2.86, z0: 2.18, z1: 3.86, y: 7.22 },
    { id: 'east_turn_f2', x0: 1.15, x1: 2.86, z0: 3.86, z1: 6.24, y: 7.22 },
    // Level 3 flush balcony + East turn landing
    { id: 'balcony_f3', x0: 1.15, x1: 2.86, z0: 2.18, z1: 3.86, y: 10.16 },
    { id: 'east_turn_f3', x0: 1.15, x1: 2.86, z0: 3.86, z1: 6.24, y: 10.16 },
    // West turnaround mid-landings
    { id: 'west_mid_05', x0: -2.88, x1: -1.65, z0: 3.84, z1: 6.24, y: 2.19 },
    { id: 'west_mid_15', x0: -2.88, x1: -1.65, z0: 3.84, z1: 6.24, y: 5.78 },
    { id: 'west_mid_25', x0: -2.88, x1: -1.65, z0: 3.84, z1: 6.24, y: 8.69 },
  ],
  // Perimeter waist-high guardrails [x0, z0, x1, z1, y] leaving exact openings only for doorways & flight junctions
  guardrails: [
    // Level 1 (y = 4.34)
    [4.64, 2.34, 4.64, 3.84, 4.34],
    [2.84, 3.84, 4.64, 3.84, 4.34],
    [2.84, 3.84, 2.84, 6.22, 4.34],
    [1.15, 6.22, 2.84, 6.22, 4.34],
    [1.15, 2.34, 1.15, 3.84, 4.34],
    [3.25, 2.34, 3.48, 2.34, 4.34],
    // Level 2 (y = 7.22)
    [2.84, 2.34, 2.84, 6.22, 7.22],
    [1.15, 6.22, 2.84, 6.22, 7.22],
    [1.15, 2.34, 1.15, 3.84, 7.22],
    // Level 3 (y = 10.16) — inner run west edge closed cleanly because no flight ascends above F3
    [2.84, 2.34, 2.84, 6.22, 10.16],
    [1.15, 6.22, 2.84, 6.22, 10.16],
    [1.15, 2.34, 1.15, 5.04, 10.16],
    // West Mid-Landings (y = 2.19, 5.78, 8.69)
    [-2.86, 3.86, -1.65, 3.86, 2.19],
    [-2.86, 3.86, -2.86, 6.22, 2.19],
    [-2.86, 6.22, -1.65, 6.22, 2.19],
    [-2.86, 3.86, -1.65, 3.86, 5.78],
    [-2.86, 3.86, -2.86, 6.22, 5.78],
    [-2.86, 6.22, -1.65, 6.22, 5.78],
    [-2.86, 3.86, -1.65, 3.86, 8.69],
    [-2.86, 3.86, -2.86, 6.22, 8.69],
    [-2.86, 6.22, -1.65, 6.22, 8.69],
  ],
  columns: [
    { x: -2.84, z: 3.86, topY: 10.16 },
    { x: -2.84, z: 6.20, topY: 10.16 },
    { x: 2.82, z: 3.86, topY: 10.16 },
    { x: 2.82, z: 6.20, topY: 10.16 },
    { x: 2.82, z: 2.38, topY: 10.16 },
    { x: 1.15, z: 2.38, topY: 10.16 },
    { x: 4.62, z: 2.38, topY: 4.34 },
    { x: 4.62, z: 3.82, topY: 4.34 },
  ],
};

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
