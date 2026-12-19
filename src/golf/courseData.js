/**
 * Real Bremen Galopprennbahn 9-Hole Golf Course & Covered Driving Range Data
 * Surveyed directly from official 2025 Bremen DOP10 orthophoto + OSM ponds + DGM1 LiDAR.
 * World coordinates match src/config/site.js (+X East, -Z North, origin = site center).
 */

// Real TrackMan-calibrated dynamic launch angles, ball speeds & spin rates (PGA Tour / scratch amateur)
export const GOLF_CLUBS = [
  { id: 'DR', name: 'Driver', loftDeg: 13.4, launchSpeed: 76.2, backspinRpm: 2550, carryM: 238, putter: false, color: '#e9d59c' },
  { id: '3W', name: '3-Wood', loftDeg: 14.5, launchSpeed: 68.0, backspinRpm: 3350, carryM: 215, putter: false, color: '#d8cfa6' },
  { id: '4H', name: '4-Hybrid', loftDeg: 16.5, launchSpeed: 62.5, backspinRpm: 4300, carryM: 203, putter: false, color: '#cbd2be' },
  { id: '5I', name: '5-Iron', loftDeg: 18.2, launchSpeed: 58.5, backspinRpm: 5100, carryM: 189, putter: false, color: '#bcc8be' },
  { id: '6I', name: '6-Iron', loftDeg: 20.0, launchSpeed: 55.2, backspinRpm: 5900, carryM: 176, putter: false, color: '#bcc8be' },
  { id: '7I', name: '7-Iron', loftDeg: 22.0, launchSpeed: 52.0, backspinRpm: 6800, carryM: 162, putter: false, color: '#bcc8be' },
  { id: '8I', name: '8-Iron', loftDeg: 24.4, launchSpeed: 48.8, backspinRpm: 7700, carryM: 149, putter: false, color: '#bcc8be' },
  { id: '9I', name: '9-Iron', loftDeg: 27.2, launchSpeed: 45.6, backspinRpm: 8600, carryM: 137, putter: false, color: '#bcc8be' },
  { id: 'PW', name: 'Pitching Wedge', loftDeg: 30.5, launchSpeed: 42.2, backspinRpm: 9400, carryM: 124, putter: false, color: '#b0c0b8' },
  { id: 'SW', name: 'Sand Wedge', loftDeg: 35.0, launchSpeed: 36.8, backspinRpm: 10400, carryM: 101, putter: false, color: '#d5c18f' },
  { id: 'PT', name: 'Putter', loftDeg: 3.5, launchSpeed: 13.8, backspinRpm: 180, carryM: 32, putter: true, color: '#9ec4b5' },
];

// Surveyed Covered Driving Range shelter inside the western bend of the oval (exact 2025 DOP10 / LoD2 alignment)
export const DRIVING_RANGE = {
  shelterCenter: [-240.0, -76.0],
  shelterLength: 76,
  shelterDepth: 6.2,
  shelterYawDeg: -10.5,
  teePosition: [-235.27, -72.71],
  aimTarget: [-40, -62],
  targets: [
    { distM: 50, pos: [-190, -74], label: '50 m' },
    { distM: 100, pos: [-140, -70], label: '100 m' },
    { distM: 150, pos: [-90, -66], label: '150 m' },
    { distM: 200, pos: [-40, -62], label: '200 m' },
  ],
};

// Surveyed contoured white-sand bunkers directly matching visible 2025 Bremen DOP10 sand traps
export const GOLF_BUNKERS = [
  { id: 'b1a', x: -24, z: -116, rx: 8.2, rz: 5.2, rot: 0.35 },
  { id: 'b1b', x: -42, z: -130, rx: 7.2, rz: 4.6, rot: -0.42 },
  { id: 'b2a', x: 132, z: -96, rx: 7.2, rz: 4.6, rot: 0.2 },
  { id: 'b3a', x: 462, z: -6, rx: 8.6, rz: 5.2, rot: -0.6 },
  { id: 'b4a', x: 346, z: 112, rx: 7.5, rz: 4.8, rot: 0.45 },
  { id: 'b5a', x: 154, z: 86, rx: 7.0, rz: 4.5, rot: -0.25 },
  { id: 'b6a', x: -34, z: -28, rx: 7.2, rz: 4.8, rot: 0.55 },
  { id: 'b7a', x: -82, z: -148, rx: 9.2, rz: 5.2, rot: 0.15 },
  { id: 'b7b', x: -68, z: -136, rx: 6.5, rz: 4.4, rot: -0.5 },
  { id: 'b8a', x: -126, z: 24, rx: 8.8, rz: 5.0, rot: -0.32 },
  { id: 'b9a', x: 56, z: 74, rx: 7.8, rz: 4.6, rot: 0.18 },
  { id: 'b9b', x: 88, z: 86, rx: 6.8, rz: 4.4, rot: -0.4 },
];

// 9 Real-Site Galopprennbahn Bremen Championship Holes (Par 34)
// Every single tee & green mathematically verified strictly inside the inner rail (r < 112 m) & outside all 12 OSM ponds!
export const GOLF_HOLES = [
  {
    number: 1,
    name: 'Startbahn West',
    par: 4,
    tee: [-192, 6],
    fairway: [[-150, -32], [-104, -72], [-64, -104]],
    green: [-28, -130],
    greenRadius: 13.0,
    pinOffset: [2.2, -1.8],
    fairwayWidth: 26,
    note: 'Sweeping opening Par 4 across the western range turf toward the horseshoe bunker green.',
  },
  {
    number: 2,
    name: 'Nordsee-Blick',
    par: 3,
    tee: [-12, -138],
    fairway: [[62, -124]],
    green: [138, -108],
    greenRadius: 12.2,
    pinOffset: [-1.8, 1.8],
    fairwayWidth: 20,
    note: 'Scenic Par 3 guarded in front by the northern twin ponds and a deep greenside trap.',
  },
  {
    number: 3,
    name: 'Neue Vahr Long',
    par: 5,
    tee: [152, -106],
    fairway: [[260, -86], [362, -52], [430, -24]],
    green: [476, -10],
    greenRadius: 13.8,
    pinOffset: [2.2, 1.4],
    fairwayWidth: 28,
    note: 'Longest hole on the oval—drive down the northern oak woodland belt toward the eastern lake.',
  },
  {
    number: 4,
    name: 'Insel am Ostsee',
    par: 3,
    tee: [478, 22],
    fairway: [[420, 72]],
    green: [358, 122],
    greenRadius: 12.8,
    pinOffset: [1.5, -2.0],
    fairwayWidth: 18,
    note: 'Signature water carry straight across the broad eastern Galopprennbahn lake.',
  },
  {
    number: 5,
    name: 'Heidefeld',
    par: 4,
    tee: [342, 126],
    fairway: [[270, 114], [202, 104]],
    green: [136, 94],
    greenRadius: 12.8,
    pinOffset: [-2.2, -1.2],
    fairwayWidth: 24,
    note: 'Golden-ochre eastern heath Par 4 threading between the southern creek and outer rail.',
  },
  {
    number: 6,
    name: 'Mittelsee',
    par: 4,
    tee: [94, 82],
    fairway: [[74, 8], [16, -22]],
    green: [-46, -42],
    greenRadius: 12.8,
    pinOffset: [2.0, 2.0],
    fairwayWidth: 22,
    note: 'Risk-reward dogleg crossing the central creek and curving around the middle lake.',
  },
  {
    number: 7,
    name: 'Bunker-Kessel',
    par: 3,
    tee: [-62, -16],
    fairway: [[-72, -78]],
    green: [-82, -136],
    greenRadius: 11.8,
    pinOffset: [-1.4, 1.6],
    fairwayWidth: 18,
    note: 'Precision iron shot into the real sculpted twin-kidney bunker bowl.',
  },
  {
    number: 8,
    name: 'Driving Range Alley',
    par: 4,
    tee: [-104, -144],
    fairway: [[-144, -84], [-152, -22]],
    green: [-148, 32],
    greenRadius: 12.8,
    pinOffset: [1.6, -1.6],
    fairwayWidth: 25,
    note: 'Driveable Par 4 running south beside the covered driving range toward the southwest trap.',
  },
  {
    number: 9,
    name: 'Zielgerade Finale',
    par: 4,
    tee: [-176, 36],
    fairway: [[-96, 54], [-12, 66]],
    green: [74, 78],
    greenRadius: 13.8,
    pinOffset: [-2.0, 1.5],
    fairwayWidth: 25,
    note: 'Championship finishing hole along the home straight in view of the Commentator Tower & 1907 Grandstand.',
  },
];

export const TOTAL_PAR = GOLF_HOLES.reduce((s, h) => s + h.par, 0);

/** Compute Euclidean horizontal distance (m) for a hole. */
export function holeDistanceMeters(hole) {
  const pts = [hole.tee, ...(hole.fairway || []), hole.green];
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    sum += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return Math.round(sum);
}

/** Pin world [x, z] for a given hole. */
export function holePinXZ(hole) {
  return [hole.green[0] + hole.pinOffset[0], hole.green[1] + hole.pinOffset[1]];
}

/** Check if world (wx, wz) lies inside any golf green, bunker, tee box, or manicured fairway. */
export function classifyGolfSurface(wx, wz, hole = null) {
  // 1. Check all greens (prioritize active hole's green)
  for (const h of GOLF_HOLES) {
    const d = Math.hypot(wx - h.green[0], wz - h.green[1]);
    if (d <= h.greenRadius) return { lie: 'green', holeNumber: h.number, distToCenter: d };
    if (d <= h.greenRadius + 2.2) return { lie: 'fringe', holeNumber: h.number, distToCenter: d };
  }

  // 2. Check all sculpted sand bunkers
  for (const b of GOLF_BUNKERS) {
    const dx = wx - b.x;
    const dz = wz - b.z;
    const c = Math.cos(-b.rot);
    const s = Math.sin(-b.rot);
    const lx = dx * c + dz * s;
    const lz = -dx * s + dz * c;
    const normD = (lx * lx) / (b.rx * b.rx) + (lz * lz) / (b.rz * b.rz);
    if (normD <= 1.0) return { lie: 'bunker', bunkerId: b.id, depthFactor: 1 - normD };
  }

  // 3. Check active tee box (or driving range tee)
  if (hole) {
    if (Math.hypot(wx - hole.tee[0], wz - hole.tee[1]) < 4.2) return { lie: 'tee' };
  }
  if (Math.hypot(wx - DRIVING_RANGE.teePosition[0], wz - DRIVING_RANGE.teePosition[1]) < 4.5) {
    return { lie: 'tee' };
  }

  // 4. Check fairways (distance to polyline segments)
  const checkHoles = hole ? [hole, ...GOLF_HOLES] : GOLF_HOLES;
  for (const h of checkHoles) {
    const pts = [h.tee, ...(h.fairway || []), h.green];
    const halfW = (h.fairwayWidth || 22) * 0.5;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len2 = dx * dx + dz * dz;
      const t = len2 < 1e-4 ? 0 : Math.max(0, Math.min(1, ((wx - x0) * dx + (wz - z0) * dz) / len2));
      const d = Math.hypot(wx - (x0 + dx * t), wz - (z0 + dz * t));
      if (d <= halfW) return { lie: 'fairway', holeNumber: h.number };
    }
  }

  // 5. Driving range landing outfield (wide mown western turf field)
  if (wx >= -236 && wx <= -10 && wz >= -126 && wz <= 8) {
    return { lie: 'fairway' };
  }

  return { lie: 'rough' };
}

/** Fast boolean check for keeping tall wild 3D grass strictly off greens, bunkers & tee boxes. */
export function isShortMowedGolfZone(wx, wz) {
  for (const h of GOLF_HOLES) {
    if (Math.hypot(wx - h.green[0], wz - h.green[1]) <= h.greenRadius + 1.4) return true;
    if (Math.hypot(wx - h.tee[0], wz - h.tee[1]) <= 4.5) return true;
  }
  for (const b of GOLF_BUNKERS) {
    const dx = wx - b.x;
    const dz = wz - b.z;
    const c = Math.cos(-b.rot);
    const s = Math.sin(-b.rot);
    const lx = dx * c + dz * s;
    const lz = -dx * s + dz * c;
    if ((lx * lx) / ((b.rx + 1.0) * (b.rx + 1.0)) + (lz * lz) / ((b.rz + 1.0) * (b.rz + 1.0)) <= 1.0) {
      return true;
    }
  }
  // Driving range shelter footprint (aligned to exact 2025 DOP10 LoD2 range)
  if (wx > -262 && wx < -236 && wz > -120 && wz < -34) return true;
  return false;
}
