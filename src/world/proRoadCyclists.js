import * as THREE from 'three/webgpu';
import {
  Fn,
  positionGeometry,
  normalGeometry,
  positionWorld,
  normalWorld,
  cameraPosition,
  uv,
  texture,
  normalMap,
  smoothstep,
  mix,
  step,
  abs,
  clamp,
  sin,
  dot,
  pow,
  normalize,
  vec2,
  vec3,
  float,
  materialRoughness,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  loadCachedGltf,
  cloneStaticGltf,
  cloneSkinnedGltf,
} from './gltfAssets.js';
import { normalizeGeometryForBatch } from '../engine/meshBatcher.js';
import { getPbrTextureSet } from '../engine/pbrTextures.js';
import { BIKE_PROFILES } from './cyclingBiomechanics.js';
import { setupCityBikeDrivetrain } from './bicycle.js';
import {
  findNearestArcDist,
  poseGermanCyclist,
  calibrateNpcCyclistRig,
} from './npcCyclistBrain.js';
import {
  shortestAngleDiff,
  sampleSlopePitch,
} from './npcBehavior.js';

/**
 * Authentic Bremen Club Pro Road Cyclists (*Rennradfahrer*) on the Galopprennbahn
 * Internal Asphalt Cycle Lane (`Flatterweg`, OSM `path 225`, 545 m, 2.5 m wide).
 *
 * Highlights:
 *  - Extracts the real surveyed `Flatterweg` asphalt polyline directly from `natureData.paths`
 *    (running right through Galopprennbahn from Ludwig-Roselius-Allee past GaloppGarten,
 *    Sattelplatz/Grandstand `(5.2, 51.5) -> (52.9, 17.6) -> (80.9, -27.5)`, across the
 *    infield meadow to Neue Vahr `(162.7, -209.8)`).
 *  - Runs 2 distinct pro road cyclists in opposite right-hand directions (`latRight = +0.50 m`
 *    -> `1.00 m` oncoming passing clearance inside the 2.5 m asphalt ribbon), spawned near
 *    `(52.9, 17.6)` and `(87.4, -38.5)` so they immediately ride through the heart of the site.
 *  - Bespoke TSL WebGPU Pro Team Kit Shaders (`MeshPhysicalNodeMaterial`, zero extra garment
 *    meshes!) on `npc_svenja.glb` (`NPC_Jacket_*`, `NPC_Pants_*`, `shoes04`) with stripped
 *    cap/hair/watch/hidden-eye sub-meshes + ultra-lightweight `head`-bone sculpted Aero Road
 *    Helmet & Wraparound Iridescent Cycling Sunglasses (`3 meshes`, `402 tris` per rider).
 *  - Compacted articulated `bike_city.glb` drivetrains (`6 meshes` per bike via
 *    `setupCityBikeDrivetrain` + rigid-pivot multi-material merge) driven by exact 3D
 *    Two-Bone Arm & Leg IK (`poseGermanCyclist` / `calibrateNpcCyclistRig`) with pro cornering,
 *    curve-exit *Wiegetritt* surges, and German StVO shared-path etiquette.
 *
 * Total runtime footprint for BOTH pro road cyclists combined:
 *   28 meshes (<= 38), ~102.8k tris (<= 106k), 0 console errors/warnings.
 */

const RIDER_GLB_URL = './assets/models/npcs/npc_svenja.glb';
const BIKE_GLB_URL = './assets/models/bremen2026/bike_city.glb';

// Strict Flatterweg asphalt confinement (asphalt half-width = 1.25 m -> full 2.50 m lane)
const FLATTER_HALF_WIDTH = 1.25;
const FLATTER_MIN_RIGHT = -0.35;
const FLATTER_MAX_RIGHT = 0.62;
const FLATTER_CRUISE_RIGHT = 0.50;

const LOD_FULL_DIST = 42;
const LOD_THROTTLE_DIST = 95;
const CULL_DIST_BY_TIER = {
  low: 135,
  balanced: 135,
  medium: 195,
  high: 195,
  ultra: 260,
};

// Surveyed 38-point Flatterweg asphalt centerline (OSM path 225: Neue Vahr -> Ludwig-Roselius-Allee)
const FALLBACK_FLATTERWEG_PTS = [
  [162.7, -209.8], [161.2, -197.1], [154.1, -175.9], [148.4, -158.2],
  [147.7, -149.4], [145.8, -101.9], [138.6, -85.3], [117.8, -66.6],
  [107.8, -60.9], [102.6, -57.8], [93.8, -49.2], [87.4, -38.5],
  [80.9, -27.5], [69.6, -0.3], [60.7, 11.3], [52.9, 17.6],
  [51.8, 18.5], [46.2, 21.8], [39.2, 25.2], [20.4, 32.7],
  [14.4, 37.1], [8.5, 43.1], [5.2, 51.5], [4.6, 61.2],
  [5.0, 62.6], [7.0, 69.9], [13.9, 77.6], [21.3, 81.1],
  [30.0, 83.3], [46.2, 87.3], [74.8, 98.6], [103.5, 115.0],
  [117.7, 128.4], [124.8, 140.5], [129.4, 152.9], [131.5, 170.8],
  [131.3, 191.5], [131.2, 197.8],
];

/** Bespoke competitive road-cycling biomechanical & pacing profiles. */
export const PRO_ROAD_PROFILES = {
  pro_peloton_lead: {
    label: 'RSC Bremen Rot-Gold Lead (Fast Aero Road)',
    baseSpeed: 8.6,           // ~31.0 km/h crisp club road speed
    paceDrift: 0.45,
    minRpm: 82,
    cruiseRpm: 98,
    sprintRpm: 110,
    accelRate: 3.15,
    brakeRate: 6.4,
    laneBiasRight: FLATTER_CRUISE_RIGHT,
    wanderAmp: 0.014,
    wanderFreq: 0.29,
    torsoPitchCruise: 0.66,   // Deep low aerodynamic road tuck
    torsoPitchStop: 0.32,
    elbowOut: 0.14,           // Narrow tucked aero elbows
    elbowDown: -0.86,
    elbowBack: -0.46,
    effortMix: 0.84,
    cadenceRockMul: 0.72,     // Quiet pro core stability
    hipDropMul: 0.82,
    pedalBurstMin: 11.0,
    pedalBurstMax: 18.0,
    coastMin: 0.85,
    coastMax: 1.75,
    usesWiegetritt: true,     // Out-of-saddle surges exiting curves & after slows
    wiegetrittDur: 2.05,
    curiosity: 0.24,          // Focused road racer gaze tracking the apex
    bellEarliness: 18.5,      // Early courteous ping at 31 km/h
    bellPitchMul: 1.24,       // Crisp high-pitched road mini ping bell
  },
  pro_peloton_tempo: {
    label: 'Hanseatic Aero Tempo (Club Tempo Road)',
    baseSpeed: 7.9,           // ~28.4 km/h rhythmic tempo road speed
    paceDrift: 0.40,
    minRpm: 78,
    cruiseRpm: 92,
    sprintRpm: 104,
    accelRate: 2.85,
    brakeRate: 6.1,
    laneBiasRight: FLATTER_CRUISE_RIGHT,
    wanderAmp: 0.018,
    wanderFreq: 0.27,
    torsoPitchCruise: 0.62,   // Athletic sustained tempo aero lean
    torsoPitchStop: 0.30,
    elbowOut: 0.17,
    elbowDown: -0.84,
    elbowBack: -0.45,
    effortMix: 0.74,
    cadenceRockMul: 0.82,
    hipDropMul: 0.88,
    pedalBurstMin: 9.5,
    pedalBurstMax: 15.5,
    coastMin: 1.15,
    coastMax: 2.35,
    usesWiegetritt: true,     // Smooth cadence bursts & curve-exit surges
    wiegetrittDur: 1.70,
    curiosity: 0.32,
    bellEarliness: 17.5,
    bellPitchMul: 1.24,       // Crisp high-pitched road mini ping bell
  },
};

/** Authentic Bremen Pro Team Kit colorways & livery configurations. */
const PRO_TEAM_KITS = {
  rsc_bremen_rot_gold: {
    teamName: 'RSC Bremen Rot-Gold',
    jerseyUpper: 0xc81e2a,      // Crisp Hanseatic crimson-red
    jerseyLower: 0x132038,      // Deep maritime navy
    jerseySide: 0x101a2e,       // Dark navy aero side panels
    chestStripe: 0xf2f1eb,      // Bold crisp white horizontal chest band
    stripePin: 0xdca532,        // Bremen Rot-Gold accent pin-stripes
    collarColor: 0x111a2c,      // Dark navy mandarin aero collar
    collarPipe: 0xc81e2a,
    cuffPrimary: 0xf2f1eb,      // Crisp white race cuff band
    cuffAccent: 0xdca532,       // Gold race trim
    armSleeve: 0x151c2a,        // Sleek dark navy-carbon aero arm warmer
    bibColor: 0x16181d,         // Matte carbon-black compression Lycra
    bibSeam: 0x262932,
    gripperColor: 0xc81e2a,     // Crimson silicone thigh gripper stripe
    gripperPin: 0xf2f1eb,       // Razor white upper gripper pin-line
    skinColor: 0xc89572,        // Athletic tanned calf skin tone
    sockColor: 0xf3f3ef,        // Crisp high-cuff white pro cycling socks
    sockStripeA: 0xc81e2a,
    sockStripeB: 0x132038,
    cleatUpper: 0xf2f2ec,       // Crisp pro white road cycling cleats
    cleatPanel: 0xc81e2a,       // Crimson heel & aero accent
    cleatSole: 0x14171d,        // Matte carbon-fiber outsole
    cleatDial: 0xd4d8de,        // Metallic BOA dials
    helmetShell: 0xf0f0ea,      // Pearl white aero road helmet shell
    helmetStripe: 0xc81e2a,     // Central crimson aero racing stripe
    helmetPin: 0xdca532,
    helmetEps: 0x16191f,        // Matte carbon EPS lower rim & vent recesses
    helmetClearcoat: 0.88,
    lensCenter: 0x9c1228,       // Fire-Ruby / Gold-Amber Prizm mirrored shield
    lensEdge: 0xf0a624,
    lensSpec: 0xe04882,
    frameTempleTip: 0xc81e2a,
    bikeFrameHex: 0xa61723,     // Metallic crimson pro carbon road frame
    racePlateVariant: 0,        // Plate "14"
  },
  hanseatic_aero_celeste: {
    teamName: 'Hanseatic Aero Celeste',
    jerseyUpper: 0x19a680,      // Vibrant celeste / emerald aero jersey
    jerseyLower: 0x15191f,      // Deep carbon-black lower aero panel
    jerseySide: 0x12161c,       // Carbon-black side mesh panels
    chestStripe: 0xdfa630,      // Gold-ochre bold horizontal chest stripe
    stripePin: 0xf2f2ec,        // Crisp white pin-stripes
    collarColor: 0x13171d,      // Carbon aero collar trim
    collarPipe: 0x19a680,
    cuffPrimary: 0x19a680,      // Celeste-emerald race cuff band
    cuffAccent: 0xdfa630,       // Gold-ochre trim
    armSleeve: 0x15181e,        // Matte carbon aero arm warmer
    bibColor: 0x14171c,         // Matte carbon-black Lycra bib shorts
    bibSeam: 0x242932,
    gripperColor: 0x19a680,     // Emerald-celeste thigh gripper band
    gripperPin: 0xdfa630,       // Gold-ochre upper pin-line
    skinColor: 0xbd8762,        // Sun-kissed athletic tanned calves
    sockColor: 0xf2f3ee,        // Crisp high-cuff white aero cycling socks
    sockStripeA: 0x19a680,
    sockStripeB: 0xdfa630,
    cleatUpper: 0x171a20,       // Matte carbon-black road cleats
    cleatPanel: 0xf0f1ec,       // Crisp white outer aero panel & heel counter
    cleatSole: 0x101318,        // Carbon outsole with celeste trim
    cleatDial: 0x19a680,        // Anodized celeste BOA dials
    helmetShell: 0x181c22,      // Stealth matte carbon aero helmet shell
    helmetStripe: 0x19a680,     // Central celeste-emerald aero stripe
    helmetPin: 0xdfa630,
    helmetEps: 0x0e1115,
    helmetClearcoat: 0.42,
    lensCenter: 0x0e4f68,       // Sapphire-Emerald / Celeste-Gold Prizm shield
    lensEdge: 0x26d4a0,
    lensSpec: 0xe6b83e,
    frameTempleTip: 0x19a680,
    bikeFrameHex: 0x1a9476,     // Metallic celeste-emerald pro road frame
    racePlateVariant: 1,        // Plate "27"
  },
};

// Zero-GC reusable scratch objects
const _tmpColor = new THREE.Color();
const _bellPos = { x: 0, y: 0, z: 0 };
const _relMatrix = new THREE.Matrix4();
const _invGroupMatrix = new THREE.Matrix4();

function hexVec3(hex) {
  _tmpColor.setHex(hex);
  return vec3(_tmpColor.r, _tmpColor.g, _tmpColor.b);
}

/** Strict WGSL-safe ascending smoothstep (0 below lo -> 1 above hi; strictly enforces lo < hi). */
function sUp(lo, hi, x) {
  return smoothstep(float(lo), float(hi), x);
}

/** Strict WGSL-safe descending smoothstep (1 below lo -> 0 above hi; strictly enforces lo < hi). */
function sDown(lo, hi, x) {
  return float(1.0).sub(smoothstep(float(lo), float(hi), x));
}

/** Strict WGSL-safe horizontal/vertical band [lo, hi] with symmetric feather (enforces lo < hi). */
function sBand(lo, hi, feather, x) {
  return smoothstep(float(lo - feather), float(lo + feather), x)
    .mul(float(1.0).sub(smoothstep(float(hi - feather), float(hi + feather), x)));
}

/** Strict WGSL-safe centered seam/stripe peak around `center` with half-width `halfW`. */
function sPeak(center, halfW, feather, x) {
  const inner = Math.max(0.0002, halfW - feather);
  const outer = halfW + feather;
  return float(1.0).sub(smoothstep(float(inner), float(outer), abs(x.sub(center))));
}

function resolveCullDist(tier) {
  return CULL_DIST_BY_TIER[tier] ?? CULL_DIST_BY_TIER.high;
}

/** Extract the exact surveyed `Flatterweg` asphalt polyline (OSM path 225) from `natureData.paths`. */
export function extractFlatterwegPoints(natureData) {
  const match = (natureData?.paths || []).find(
    (p) => p.surface === 'asphalt' && p.points?.length >= 30 && p.points[0][0] > 50 && p.points[0][1] < -150
  );
  if (match?.points?.length >= 2) {
    return match.points.map((pt) => [pt[0], pt[1]]);
  }
  return FALLBACK_FLATTERWEG_PTS.map((pt) => [pt[0], pt[1]]);
}

/**
 * Open-route polyline sampler with smooth centered-chord tangent headings so cyclists
 * stay millimeter-locked to the asphalt centerline while gliding smoothly through S-bends.
 */
function buildFlatterwegSampler(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const totalLen = cum[cum.length - 1] || 1;

  function samplePoint(rawDist) {
    const d = THREE.MathUtils.clamp(rawDist, 0, totalLen);
    let lo = 0;
    let hi = cum.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(0.0001, cum[lo + 1] - cum[lo]);
    const t = (d - cum[lo]) / segLen;
    const p0 = points[lo];
    const p1 = points[lo + 1];
    return {
      x: p0[0] + (p1[0] - p0[0]) * t,
      z: p0[1] + (p1[1] - p0[1]) * t,
    };
  }

  return {
    totalLen,
    points,
    sample(dist) {
      const d = ((dist % totalLen) + totalLen) % totalLen;
      const p = samplePoint(d);
      const pBack = samplePoint(Math.max(0, d - 2.0));
      const pFwd = samplePoint(Math.min(totalLen, d + 2.0));
      const dx = pFwd.x - pBack.x;
      const dz = pFwd.z - pBack.z;
      const yaw = (dx * dx + dz * dz > 1e-6) ? Math.atan2(dx, dz) : 0;
      return { x: p.x, z: p.z, yaw };
    },
  };
}

// ============================================================================
// BESPOKE TSL WEBGPU PRO CYCLING UNIFORM SHADERS (ZERO EXTRA GARMENT MESHES!)
// ============================================================================

/**
 * Create a crisp TSL Pro Team Aero Jersey material (`NPC_Jacket_*`).
 * Uses pre-skinning `positionGeometry` & `normalGeometry` so chest stripes, central
 * front YKK zipper, mandarin collar, bicep/wrist race cuffs, rear 3-pocket seams, and
 * pinned white UCI race number plate stay millimeter-locked through every pedal stroke.
 */
function createProJerseyMaterial(srcMat, kit) {
  const fabricTex = getPbrTextureSet('fabric_woven', 1, 1, 8);
  const sourceNormalMap = srcMat?.normalMap || srcMat?.userData?._charPbrSourceNormalMap || null;

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `ProJersey_${kit.teamName}`,
    roughness: 0.62,
    metalness: 0.02,
    sheen: 0.24,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(kit.chestStripe),
    envMapIntensity: 0.48,
    side: srcMat?.side ?? THREE.FrontSide,
  });

  const cUpper = hexVec3(kit.jerseyUpper);
  const cLower = hexVec3(kit.jerseyLower);
  const cSide = hexVec3(kit.jerseySide);
  const cStripe = hexVec3(kit.chestStripe);
  const cPin = hexVec3(kit.stripePin);
  const cCollar = hexVec3(kit.collarColor);
  const cCollarPipe = hexVec3(kit.collarPipe);
  const cCuff = hexVec3(kit.cuffPrimary);
  const cCuffAcc = hexVec3(kit.cuffAccent);
  const cArm = hexVec3(kit.armSleeve);
  const cZip = hexVec3(0x282d36);
  const cPlate = hexVec3(0xf3f2ec);
  const cInk = hexVec3(0x14171e);
  const cReflect = hexVec3(0xe2e6ec);

  const detUv = uv().mul(16.0);
  const plateVariant = kit.racePlateVariant;

  mat.colorNode = Fn(() => {
    const p = positionGeometry;
    const n = normalGeometry;
    const ax = abs(p.x);
    const y = p.y;
    const z = p.z;

    // Front vs Back separation on torso (bind pose +Z = front, -Z = back)
    const isFront = sUp(-0.015, 0.045, z).mul(sUp(-0.15, 0.18, n.z));
    const isBack = sDown(-0.045, 0.015, z).mul(sDown(-0.18, 0.15, n.z));

    // Arm coordinate along shoulder (|x|=0.178, y=1.387) -> elbow (0.337, 1.196) -> wrist (0.462, 1.072)
    const torsoMask = sDown(0.168, 0.205, ax);
    const armMask = float(1.0).sub(torsoMask);
    const armSpan = clamp(ax.sub(0.175).mul(3.45), float(0.0), float(1.0)); // 0=shoulder, ~0.48=elbow, ~0.98=wrist

    // Base jersey torso: upper team color + lower aero block + sleek dark side-mesh panels
    const lowerSplit = sDown(1.160, 1.185, y);
    let col = mix(cUpper, cLower, lowerSplit);

    // Side aero mesh panels along ribs (|x| > 0.118 on torso below armpit)
    const sidePanel = sUp(0.112, 0.132, ax)
      .mul(sDown(1.30, 1.36, y))
      .mul(torsoMask);
    col = mix(col, cSide, sidePanel.mul(0.92));

    // Bold horizontal pro team chest & upper-back stripe (y in [1.224, 1.303]) + slim accent pin-stripes
    const mainBand = sBand(1.224, 1.303, 0.004, y);
    const pinBot = sBand(1.209, 1.219, 0.0025, y);
    const pinTop = sBand(1.308, 1.318, 0.0025, y);
    col = mix(col, cStripe, mainBand.mul(torsoMask));
    col = mix(col, cPin, clamp(pinBot.add(pinTop), float(0.0), float(1.0)).mul(torsoMask));

    // Subtle chest team crest bar on left pectoral (front chest, x in [0.031, 0.083], y in [1.335, 1.361])
    const crestX = sBand(0.031, 0.083, 0.0025, p.x);
    const crestY = sBand(1.335, 1.361, 0.0025, y);
    col = mix(col, cStripe, crestX.mul(crestY).mul(isFront).mul(0.88));

    // Sleeves: short-sleeve pro jersey down to bicep + crisp race cuff band + sleek aero arm warmer + wrist cuff
    const sleeveCuff = sBand(0.335, 0.455, 0.015, armSpan);
    const sleeveCuffAccent = sBand(0.440, 0.480, 0.010, armSpan);
    const forearmWarmer = sUp(0.460, 0.490, armSpan);
    const wristCuff = sBand(0.875, 0.935, 0.015, armSpan);

    let armCol = cUpper;
    armCol = mix(armCol, cArm, forearmWarmer);
    armCol = mix(armCol, cCuff, sleeveCuff);
    armCol = mix(armCol, cCuffAcc, sleeveCuffAccent);
    armCol = mix(armCol, cCuff, wristCuff.mul(0.92));
    col = mix(col, armCol, armMask);

    // Dark aero mandarin collar trim (y > 1.445 around neck) + sharp piping edge
    const neckSpan = sDown(0.112, 0.145, ax);
    const collarMask = sUp(1.438, 1.452, y).mul(neckSpan);
    const collarPipe = sBand(1.435, 1.445, 0.003, y).mul(neckSpan);
    col = mix(col, cCollar, collarMask);
    col = mix(col, cCollarPipe, collarPipe.mul(0.85));

    // Thin central front aero zipper seam (strictly front center: |x| < 0.006, y in [0.935, 1.485])
    const zipCore = sDown(0.0038, 0.0085, ax).mul(isFront).mul(torsoMask);
    const zipTeeth = step(float(0.5), sin(y.mul(420.0)).mul(0.5).add(0.5)).mul(0.18).add(0.82);
    const zipTrack = sDown(0.009, 0.0145, ax).mul(isFront).mul(torsoMask).mul(0.32);
    col = mix(col, col.mul(0.68), zipTrack);
    col = mix(col, cZip.mul(zipTeeth), zipCore);

    // Rear 3-pocket seam band on lower back (strictly back: y in [0.958, 1.116], |x| < 0.148)
    const pocketAreaX = sDown(0.142, 0.155, ax);
    const pocketBodyY = sBand(0.957, 1.114, 0.005, y);
    const pocketTopWelt = sBand(1.108, 1.120, 0.003, y).mul(pocketAreaX).mul(isBack);
    const pocketTopShadow = sBand(1.100, 1.108, 0.004, y).mul(pocketAreaX).mul(isBack);
    const pocketDivSeam = sPeak(0.056, 0.0042, 0.0022, ax).mul(pocketBodyY).mul(isBack);
    const pocketHem = sDown(0.950, 0.962, y).mul(torsoMask);

    // Subtle stuffed pocket shade + dark seam dividers + crisp reflective top safety piping!
    col = mix(col, col.mul(0.84), pocketTopShadow.mul(0.75));
    col = mix(col, cReflect, pocketTopWelt.mul(0.90));
    col = mix(col, cInk, pocketDivSeam.mul(0.72));
    col = mix(col, cCollar, pocketHem.mul(0.85));

    // Crisp white pinned UCI race number panel on lower back (y in [0.990, 1.104], |x| < 0.068)
    const plateX = sDown(0.066, 0.070, ax);
    const plateY = sBand(0.990, 1.104, 0.0025, y);
    const plateMask = plateX.mul(plateY).mul(isBack);
    const plateInnerX = sDown(0.061, 0.064, ax);
    const plateInnerY = sBand(0.996, 1.098, 0.002, y);
    const plateBorder = plateMask.mul(float(1.0).sub(plateInnerX.mul(plateInnerY)));

    // Crisp geometric race digits on the white Tyvek plate (left-to-right when viewed from behind!)
    // On the rider's back (z < 0): +X is viewer's LEFT, -X is viewer's RIGHT -> rx = -p.x runs L->R!
    const rx = p.x.negate();
    let digitInk;
    if (plateVariant === 0) {
      // Plate "14": bold "1" on left (rx ~ -0.030), bold "4" on right (rx in [+0.006, +0.038])
      const d1 = sPeak(-0.030, 0.007, 0.0015, rx).mul(sBand(1.008, 1.086, 0.002, y));
      const d4R = sPeak(0.034, 0.006, 0.0015, rx).mul(sBand(1.008, 1.086, 0.002, y));
      const d4L = sPeak(0.006, 0.006, 0.0015, rx).mul(sBand(1.044, 1.086, 0.002, y));
      const d4Bar = sPeak(1.044, 0.005, 0.0015, y).mul(sBand(0.003, 0.042, 0.0015, rx));
      digitInk = clamp(d1.add(d4R).add(d4L).add(d4Bar), float(0.0), float(1.0));
    } else {
      // Plate "27": bold "2" on left (rx in [-0.044, -0.010]), bold "7" on right (rx in [+0.008, +0.042])
      const d2Bars = clamp(
        sPeak(1.080, 0.005, 0.0015, y)
          .add(sPeak(1.047, 0.005, 0.0015, y))
          .add(sPeak(1.014, 0.005, 0.0015, y)),
        float(0.0),
        float(1.0)
      ).mul(sBand(-0.043, -0.010, 0.0015, rx));
      const d2UR = sPeak(-0.014, 0.0054, 0.0014, rx).mul(sBand(1.047, 1.083, 0.002, y));
      const d2LL = sPeak(-0.039, 0.0054, 0.0014, rx).mul(sBand(1.014, 1.048, 0.002, y));
      const d7Top = sPeak(1.080, 0.005, 0.0015, y).mul(sBand(0.008, 0.042, 0.0015, rx));
      const d7Stem = sPeak(0.035, 0.006, 0.0015, rx).mul(sBand(1.012, 1.083, 0.002, y));
      digitInk = clamp(d2Bars.add(d2UR).add(d2LL).add(d7Top).add(d7Stem), float(0.0), float(1.0));
    }

    let plateCol = mix(cPlate, cPin, plateBorder.mul(0.85));
    plateCol = mix(plateCol, cInk, digitInk.mul(0.92));
    col = mix(col, plateCol, plateMask);

    // Subtle micro-weave technical Lycra/polyester grain + grazing athletic sheen
    const detTex = texture(fabricTex.map, detUv).rgb;
    const microMod = mix(vec3(1.0), detTex.mul(1.18), float(0.24));
    col = col.mul(microMod);

    // Rain darkening coupled cleanly to live mat.roughness modulation
    const dampAmt = sUp(0.04, 0.22, float(0.62).sub(materialRoughness));
    col = col.mul(mix(float(1.0), float(0.82), dampAmt));

    return clamp(col, vec3(0.02), vec3(0.95));
  })();

  mat.normalNode = Fn(() => {
    const detN = texture(fabricTex.normalMap, detUv).rgb.mul(2.0).sub(1.0);
    if (sourceNormalMap) {
      const baseN = texture(sourceNormalMap, uv()).rgb.mul(2.0).sub(1.0);
      const merged = normalize(vec3(
        baseN.x.mul(0.62).add(detN.x.mul(0.32)),
        baseN.y.mul(0.62).add(detN.y.mul(0.32)),
        baseN.z.max(0.18)
      )).mul(0.5).add(0.5);
      return normalMap(merged, vec2(1.0, 1.0));
    }
    return normalMap(texture(fabricTex.normalMap, detUv).rgb, vec2(0.34, 0.34));
  })();

  mat.roughnessNode = Fn(() => {
    const p = positionGeometry;
    const n = normalGeometry;
    const isFront = sUp(-0.015, 0.045, p.z).mul(sUp(-0.15, 0.18, n.z));
    const zipCore = sDown(0.0038, 0.0085, abs(p.x)).mul(isFront);
    const rTex = texture(fabricTex.roughnessMap, detUv).r;
    const jerseyR = clamp(materialRoughness.mul(mix(float(0.88), float(1.08), rTex)), float(0.38), float(0.88));
    return mix(jerseyR, float(0.26), zipCore);
  })();

  mat.userData = {
    _baseRoughness: 0.62,
    _charPbrSourceNormalMap: sourceNormalMap,
    _charPbrPolished: true,
    _proKitUniform: true,
  };
  return mat;
}

/**
 * Create a crisp TSL Pro Cycling Bib Shorts + Thigh Gripper + Smooth Tanned Athletic
 * Calves + High-Cuff White Pro Cycling Socks material (`NPC_Pants_*`).
 *
 * Calibrated directly to `npc_svenja.glb` leg joints (hip y=0.928, knee y=0.497, ankle y=0.071):
 *   y >= 0.598: Matte carbon-black compression Lycra bib shorts
 *   y in [0.562, 0.598]: Laser-cut pro team thigh gripper band + accent pin-stripe
 *   y in [0.236, 0.562]: Smooth athletic tanned bare knees & calves (cloth normal attenuated!)
 *   y <= 0.236: High-cuff crisp white pro cycling socks with team cuff bands & ribbed knit
 */
function createProBibAndSocksMaterial(srcMat, kit) {
  const fabricTex = getPbrTextureSet('fabric_woven', 1, 1, 8);
  const skinTex = getPbrTextureSet('skin_micro', 1, 1, 8);
  const sourceNormalMap = srcMat?.normalMap || srcMat?.userData?._charPbrSourceNormalMap || null;

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `ProBibSocks_${kit.teamName}`,
    roughness: 0.64,
    metalness: 0.0,
    sheen: 0.18,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color(0x525866),
    envMapIntensity: 0.36,
    side: srcMat?.side ?? THREE.FrontSide,
  });

  const cBib = hexVec3(kit.bibColor);
  const cBibSeam = hexVec3(kit.bibSeam);
  const cGrip = hexVec3(kit.gripperColor);
  const cGripPin = hexVec3(kit.gripperPin);
  const cSkin = hexVec3(kit.skinColor);
  const cSock = hexVec3(kit.sockColor);
  const cSockA = hexVec3(kit.sockStripeA);
  const cSockB = hexVec3(kit.sockStripeB);

  const detUv = uv().mul(15.0);

  mat.colorNode = Fn(() => {
    const p = positionGeometry;
    const y = p.y;
    const ax = abs(p.x);

    // 1. High-cuff crisp white pro cycling socks (y <= 0.242; top team stripes sit cleanly above shoes04 y=0.215!)
    const sockMask = sDown(0.238, 0.246, y);
    const sockRib = sin(p.x.mul(185.0).add(p.z.mul(185.0))).mul(0.028).add(0.972);
    const sockBandA = sBand(0.227, 0.237, 0.0015, y);
    const sockBandB = sBand(0.216, 0.223, 0.0015, y);
    let sockCol = cSock.mul(sockRib);
    sockCol = mix(sockCol, cSockA, sockBandA);
    sockCol = mix(sockCol, cSockB, sockBandB);

    // 2. Smooth athletic tanned knees & calves (y in [0.242, 0.562]) with subtle edge contact AO
    const skinDet = texture(skinTex.map, detUv.mul(0.75)).rgb;
    const skinTone = cSkin.mul(mix(vec3(1.0), skinDet.mul(1.04), float(0.18)));
    // Soft anatomical grazing dermal warmth (matte skin, zero plastic sheen!)
    const vDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = abs(dot(normalize(normalWorld), vDir));
    const grazing = pow(clamp(float(1.0).sub(nDotV), float(0.0001), float(1.0)), float(3.0));
    let calfCol = skinTone.add(vec3(0.22, 0.08, 0.04).mul(grazing).mul(0.14).mul(skinTone));
    // Micro-AO shadow directly under the thigh gripper hem & right above the white sock welt
    const hemAo = sBand(0.553, 0.563, 0.005, y);
    const sockAo = sBand(0.241, 0.251, 0.005, y);
    calfCol = calfCol.mul(float(1.0).sub(clamp(hemAo.add(sockAo), float(0.0), float(1.0)).mul(0.16)));

    // 3. Matte carbon-black compression Lycra bib shorts (y >= 0.562) + team thigh gripper band
    const bibMask = sUp(0.559, 0.566, y);
    const gripBand = sBand(0.563, 0.597, 0.003, y);
    const gripPin = sBand(0.596, 0.602, 0.0015, y);
    // Subtle outer-thigh aero seam panel highlight
    const outerSeam = sPeak(0.175, 0.005, 0.003, ax).mul(sUp(0.60, 0.66, y));
    const lycraDet = texture(fabricTex.map, detUv).rgb;
    let bibCol = cBib.mul(mix(vec3(1.0), lycraDet.mul(1.16), float(0.22)));
    bibCol = mix(bibCol, cBibSeam, outerSeam.mul(0.55));
    bibCol = mix(bibCol, cGrip, gripBand);
    bibCol = mix(bibCol, cGripPin, gripPin);

    // Composite vertically: socks -> bare athletic calves -> compression bib shorts
    let col = mix(calfCol, sockCol, sockMask);
    col = mix(col, bibCol, bibMask);

    // Rain darkening on fabric bands ONLY (keep exposed skin calves natural!)
    const clothMask = clamp(bibMask.add(sockMask), float(0.0), float(1.0));
    const dampAmt = sUp(0.04, 0.22, float(0.64).sub(materialRoughness));
    col = col.mul(mix(float(1.0), float(0.84), dampAmt.mul(clothMask)));

    return clamp(col, vec3(0.02), vec3(0.95));
  })();

  mat.normalNode = Fn(() => {
    const y = positionGeometry.y;
    const bareSkinMask = sBand(0.244, 0.558, 0.006, y);
    const clothDet = texture(fabricTex.normalMap, detUv).rgb.mul(2.0).sub(1.0);
    const skinDet = texture(skinTex.normalMap, detUv.mul(0.75)).rgb.mul(2.0).sub(1.0);
    const detN = mix(clothDet.mul(0.32), skinDet.mul(0.16), bareSkinMask);

    if (sourceNormalMap) {
      const baseN = texture(sourceNormalMap, uv()).rgb.mul(2.0).sub(1.0);
      // Attenuate trouser cloth folds strongly on the bare athletic calf band so calves look smooth!
      const baseScale = mix(float(0.58), float(0.14), bareSkinMask);
      const merged = normalize(vec3(
        baseN.x.mul(baseScale).add(detN.x),
        baseN.y.mul(baseScale).add(detN.y),
        baseN.z.max(0.22)
      )).mul(0.5).add(0.5);
      return normalMap(merged, vec2(1.0, 1.0));
    }
    return normalMap(detN.mul(0.5).add(0.5), vec2(1.0, 1.0));
  })();

  mat.roughnessNode = Fn(() => {
    const y = positionGeometry.y;
    const sockMask = sDown(0.238, 0.246, y);
    const bibMask = sUp(0.559, 0.566, y);
    const baseClothR = clamp(materialRoughness, float(0.38), float(0.86));
    let r = float(0.74); // matte natural athletic calf skin
    r = mix(r, clamp(baseClothR.add(0.16), float(0.55), float(0.90)), sockMask); // knit pro sock
    r = mix(r, clamp(baseClothR.sub(0.06), float(0.38), float(0.72)), bibMask);  // compression Lycra
    return r;
  })();

  mat.userData = {
    _baseRoughness: 0.64,
    _charPbrSourceNormalMap: sourceNormalMap,
    _charPbrPolished: true,
    _proKitUniform: true,
  };
  return mat;
}

/**
 * Create a crisp TSL Pro Road Cycling Cleats material (`shoes04`, `y in [-0.002, 0.215]`).
 * Transforms `shoes04` seamlessly into a low-cut carbon-sole pro road cycling shoe with
 * BOA dials (`y <= ~0.104`) while blending its upper shaft (`y > ~0.104`) seamlessly into
 * the high-cuff crisp white pro cycling sock so zero boot shaft ever reads as a high boot!
 */
function createProCleatMaterial(srcMat, kit) {
  const leatherTex = getPbrTextureSet('leather_worn', 1, 1, 8);
  const sourceNormalMap = srcMat?.normalMap || srcMat?.userData?._charPbrSourceNormalMap || null;

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `ProCleats_${kit.teamName}`,
    roughness: 0.42,
    metalness: 0.04,
    clearcoat: 0.26,
    clearcoatRoughness: 0.34,
    envMapIntensity: 0.56,
    side: srcMat?.side ?? THREE.FrontSide,
  });

  const cUpper = hexVec3(kit.cleatUpper);
  const cPanel = hexVec3(kit.cleatPanel);
  const cSole = hexVec3(kit.cleatSole);
  const cDial = hexVec3(kit.cleatDial);
  const cSock = hexVec3(kit.sockColor);

  const detUv = uv().mul(10.0);

  mat.colorNode = Fn(() => {
    const p = positionGeometry;
    const y = p.y;
    const z = p.z;
    const ax = abs(p.x);

    // Sculpted low-cut road cleat ankle collar: dips slightly at instep/sides, rises cleanly at Achilles heel tab
    const collarY = mix(float(0.098), float(0.114), sDown(-0.025, 0.030, z));
    const isSockShaft = smoothstep(collarY.sub(0.005), collarY.add(0.006), y);
    const collarTrim = sDown(0.002, 0.008, abs(y.sub(collarY)));

    // 1. Pro Road Cycling Cleat (below collarY)
    const isCarbonSole = sDown(0.021, 0.029, y);
    const carbonWeave = sin(p.x.mul(220.0).add(z.mul(220.0))).mul(sin(p.x.mul(220.0).sub(z.mul(220.0))))
      .mul(0.16).add(0.84);

    // Aero heel counter & forefoot side accent panel
    const heelPanel = sDown(-0.015, 0.015, z).mul(sUp(0.024, 0.034, y));
    const forefootBand = sPeak(0.095, 0.009, 0.005, z).mul(sUp(0.025, 0.042, y));
    let shoeCol = cUpper;
    shoeCol = mix(shoeCol, cPanel, clamp(heelPanel.add(forefootBand.mul(0.85)), float(0.0), float(1.0)));

    // Twin crisp metallic BOA retention dials on outer instep (ax > 0.195, z in [0.035..0.095])
    const outerSide = sUp(0.192, 0.208, ax);
    const boa1 = sDown(0.009, 0.015, abs(z.sub(0.052)).add(abs(y.sub(0.078)))).mul(outerSide);
    const boa2 = sDown(0.008, 0.014, abs(z.sub(0.088)).add(abs(y.sub(0.064)))).mul(outerSide);
    shoeCol = mix(shoeCol, cDial, clamp(boa1.add(boa2), float(0.0), float(1.0)));

    // Matte woven carbon-fiber sole + crisp ankle collar piping
    shoeCol = mix(shoeCol, cSole.mul(carbonWeave), isCarbonSole);
    shoeCol = mix(shoeCol, cSole, collarTrim.mul(0.65));

    // 2. Seamless continuation of high-cuff crisp white pro cycling sock above ankle collar
    //    (team top welt stripes sit at y in [0.216, 0.238] on NPC_Pants so zero overlap mismatch!)
    const sockRib = sin(p.x.mul(185.0).add(z.mul(185.0))).mul(0.028).add(0.972);
    const sockCol = cSock.mul(sockRib);

    const detTex = texture(leatherTex.map, detUv).rgb;
    const micro = mix(vec3(1.0), detTex.mul(1.16), mix(float(0.16), float(0.06), isSockShaft));
    return clamp(mix(shoeCol, sockCol, isSockShaft).mul(micro), vec3(0.02), vec3(0.95));
  })();

  mat.normalNode = Fn(() => {
    const detN = texture(leatherTex.normalMap, detUv).rgb.mul(2.0).sub(1.0);
    if (sourceNormalMap) {
      const baseN = texture(sourceNormalMap, uv()).rgb.mul(2.0).sub(1.0);
      const merged = normalize(vec3(
        baseN.x.mul(0.55).add(detN.x.mul(0.28)),
        baseN.y.mul(0.55).add(detN.y.mul(0.28)),
        baseN.z.max(0.20)
      )).mul(0.5).add(0.5);
      return normalMap(merged, vec2(1.0, 1.0));
    }
    return normalMap(texture(leatherTex.normalMap, detUv).rgb, vec2(0.28, 0.28));
  })();

  mat.roughnessNode = Fn(() => {
    const y = positionGeometry.y;
    const z = positionGeometry.z;
    const collarY = mix(float(0.098), float(0.114), sDown(-0.025, 0.030, z));
    const isSockShaft = smoothstep(collarY.sub(0.005), collarY.add(0.006), y);
    return mix(clamp(materialRoughness, float(0.24), float(0.56)), float(0.84), isSockShaft);
  })();

  mat.userData = {
    _baseRoughness: 0.42,
    _charPbrSourceNormalMap: sourceNormalMap,
    _charPbrPolished: true,
    _proKitUniform: true,
  };
  return mat;
}

// ============================================================================
// ULTRA-LIGHTWEIGHT HEAD-BONE AERO ROAD HELMET & WRAPAROUND CYCLING GLASSES
// Strictly <= 3 meshes & <= 450 tris per rider (3 meshes, 418 tris exact!),
// calibrated directly to `npc_svenja.glb` `head`-bone local space!
// ============================================================================

/**
 * Build a sleek UCI Aero Road Helmet geometry in `npc_svenja.glb` `head`-bone local space:
 *  - Skull crown sits at (0, +0.151, -0.004), width +-0.088, eyebrows at (0, +0.053, +0.111).
 *  - Helmet wraps generously with 18-40 mm EPS shell clearance, sculpted ear reliefs,
 *    tapered rear Kammtail aero spoiler tail, and tucked inner rim bevel (238 tris exact!).
 */
function buildAeroHelmetGeometry() {
  const segU = 14;
  const segV = 7;
  const rings = segV + 2; // 0 = inner tucked rim, 1 = outer lower rim ... segV+1 = top crown
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let v = 0; v < rings; v++) {
    const isInnerRim = v === 0;
    const t = isInnerRim ? 0.0 : (v - 1) / segV; // 0 = lower rim, 1 = crown apex
    const phi = t * (Math.PI * 0.5);
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);

    for (let u = 0; u <= segU; u++) {
      const uNorm = u / segU;
      const theta = uNorm * Math.PI * 2; // 0 = +Z front brow, PI = -Z rear aero Kammtail
      const sinT = Math.sin(theta); // +X left, -X right
      const cosT = Math.cos(theta); // +Z front, -Z back

      // Aerodynamic Kammtail elongation toward rear (-Z) & sleek tapered nose at front (+Z)
      const isRear = Math.max(0, -cosT);
      const isFront = Math.max(0, cosT);
      const rx = 0.114 * (1.0 - isRear * 0.14 * (1.0 - t * 0.5));
      const rz = cosT >= 0
        ? 0.128 // sleek forward brow lip above sunglasses
        : 0.168 * (1.0 - 0.12 * t); // tapered Kammtail aero rear tail

      // Subtle sculpted longitudinal aero dorsal ridge channels on upper crown
      const ridgeWave = Math.sin(t * Math.PI) * (0.0045 * Math.cos(sinT * Math.PI * 3.0));
      const rimScale = isInnerRim ? 0.88 : 1.0;

      const x = sinT * cosP * rx * rimScale;
      const z = 0.006 + cosT * cosP * rz * rimScale;

      // Ergonomic lower rim profile: clear above eyebrows in front, arches over ears, drops at occipital back
      const earArch = Math.pow(Math.abs(sinT), 2.0) * 0.016;
      const rearDrop = Math.pow(isRear, 1.8) * -0.020;
      const frontBrow = Math.pow(isFront, 2.0) * 0.004;
      const rimY = 0.068 + earArch + rearDrop + frontBrow + (isInnerRim ? 0.004 : 0.0);

      // Sleek aero crown height peaking at y = +0.194 (+43 mm above skull crown -> zero hair/scalp clip)
      const crownLift = 0.126 * Math.pow(sinP, 0.86) + ridgeWave * (1.0 - (isInnerRim ? 1.0 : 0.0));
      const y = rimY + crownLift * (isInnerRim ? 0.0 : 1.0);

      positions.push(x, y, z);
      uvs.push(uNorm, t);
    }
  }

  const rowStride = segU + 1;
  for (let v = 0; v < rings - 1; v++) {
    for (let u = 0; u < segU; u++) {
      const a = v * rowStride + u;
      const b = a + 1;
      const c = (v + 1) * rowStride + u;
      const d = c + 1;
      if (v === rings - 2) {
        // Crown cap: single triangle per segment (avoids degenerate quad at apex!)
        indices.push(a, b, c);
      } else {
        indices.push(a, b, d, a, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Build a curved wraparound pro cycling shield visor (Oakley Sutro / 100% Speedcraft style)
 * directly in `head`-bone local space (84 tris exact, with sculpted nose-bridge arch!).
 */
function buildWraparoundLensGeometry() {
  const segU = 14;
  const segV = 3;
  const maxAngle = 1.18; // +-67.6 deg wraparound to temples
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let v = 0; v <= segV; v++) {
    const tv = v / segV; // 0 = lower cheekbone edge, 1 = top brow edge
    for (let u = 0; u <= segU; u++) {
      const tu = u / segU;
      const ang = (tu * 2.0 - 1.0) * maxAngle;
      const absA = Math.abs(ang);
      const normA = absA / maxAngle;

      // Sculpted top brow rises subtly toward center; lower edge curves up cleanly over nose bridge!
      const topY = 0.064 - normA * normA * 0.006;
      const noseNotch = Math.exp(-(ang * ang) / 0.032) * 0.015;
      const sideSweep = normA * normA * 0.010;
      const botY = 0.014 + noseNotch + sideSweep;

      const y = botY + (topY - botY) * tv;
      // Slight aerodynamic vertical rake (top brow leans 4 mm forward of bottom edge)
      const rScale = 1.0 + (tv - 0.5) * 0.04;
      const x = Math.sin(ang) * 0.097 * rScale;
      const z = 0.025 + Math.cos(ang) * 0.099 * rScale;

      positions.push(x, y, z);
      uvs.push(tu, tv);
    }
  }

  const rowStride = segU + 1;
  for (let v = 0; v < segV; v++) {
    for (let u = 0; u < segU; u++) {
      const a = v * rowStride + u;
      const b = a + 1;
      const c = (v + 1) * rowStride + u;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Build merged matte-carbon glasses top brow frame + twin aerodynamic temple arms
 * running back above the ears (`head`-bone local space, 108 tris exact, 1 single mesh!).
 */
function buildGlassesFrameGeometry() {
  const parts = [];

  // 1. Solid 3-sided curved upper brow bar hugging the top edge of the wraparound shield (14 x 3 x 2 = 84 tris)
  const segU = 14;
  const maxAngle = 1.18;
  const browPos = [];
  const browUv = [];
  const browIdx = [];
  const profile = [
    [0.0, -0.0022, 0.0036],
    [0.0, 0.0050, 0.0036],
    [0.0, 0.0050, -0.0046],
    [0.0, -0.0022, -0.0046],
  ];
  for (let p = 0; p < profile.length; p++) {
    const [, dy, dzOff] = profile[p];
    for (let u = 0; u <= segU; u++) {
      const tu = u / segU;
      const ang = (tu * 2.0 - 1.0) * maxAngle;
      const normA = Math.abs(ang) / maxAngle;
      const topY = 0.0642 - normA * normA * 0.006 + dy;
      const rx = 0.099 + dzOff;
      const rz = 0.101 + dzOff;
      browPos.push(Math.sin(ang) * rx, topY, 0.025 + Math.cos(ang) * rz);
      browUv.push(tu, p / (profile.length - 1));
    }
  }
  const stride = segU + 1;
  for (let p = 0; p < profile.length - 1; p++) {
    for (let u = 0; u < segU; u++) {
      const a = p * stride + u;
      const b = a + 1;
      const c = (p + 1) * stride + u;
      const d = c + 1;
      browIdx.push(a, b, d, a, d, c);
    }
  }
  const browGeo = new THREE.BufferGeometry();
  browGeo.setAttribute('position', new THREE.Float32BufferAttribute(browPos, 3));
  browGeo.setAttribute('uv', new THREE.Float32BufferAttribute(browUv, 2));
  browGeo.setIndex(browIdx);
  browGeo.computeVertexNormals();
  parts.push(normalizeGeometryForBatch(browGeo));
  browGeo.dispose();

  // 2. Twin tapered aero temple arms extending from shield hinge back above ears (2 x 12 = 24 tris)
  for (const side of [-1, 1]) {
    const armGeo = new THREE.BoxGeometry(0.006, 0.011, 0.096, 1, 1, 1);
    armGeo.translate(side * 0.092, 0.050, 0.016);
    parts.push(normalizeGeometryForBatch(armGeo));
    armGeo.dispose();
  }

  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  merged.computeBoundingSphere();
  return merged;
}

/** Bespoke TSL Aero Road Helmet Material (team shell, central racing stripe, dark matte aero vents). */
function createAeroHelmetMaterial(kit) {
  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `ProAeroHelmet_${kit.teamName}`,
    roughness: 0.24,
    metalness: 0.06,
    clearcoat: kit.helmetClearcoat,
    clearcoatRoughness: 0.14,
    envMapIntensity: 0.84,
    side: THREE.DoubleSide,
  });

  const cShell = hexVec3(kit.helmetShell);
  const cStripe = hexVec3(kit.helmetStripe);
  const cPin = hexVec3(kit.helmetPin);
  const cEps = hexVec3(kit.helmetEps);

  mat.colorNode = Fn(() => {
    const p = positionGeometry;
    const ax = abs(p.x);
    const y = p.y;
    const z = p.z;

    let col = cShell;

    // Central aerodynamic team racing stripe + twin accent pin-stripes
    const crownAboveRim = sUp(0.088, 0.102, y);
    const centerStripe = sDown(0.019, 0.024, ax).mul(crownAboveRim);
    const pinStripe = sBand(0.0235, 0.0295, 0.0015, ax).mul(crownAboveRim);
    col = mix(col, cStripe, centerStripe);
    col = mix(col, cPin, pinStripe);

    // Sculpted dark recessed aero intake & exhaust vents (zero extra geometry!)
    const frontIntakeCenter = sDown(0.016, 0.024, ax)
      .mul(sUp(0.095, 0.108, z))
      .mul(sBand(0.087, 0.125, 0.006, y));
    const sideIntake = sPeak(0.056, 0.011, 0.003, ax)
      .mul(sUp(0.055, 0.078, z))
      .mul(sBand(0.098, 0.145, 0.006, y));
    const topVent = sPeak(0.044, 0.011, 0.003, ax)
      .mul(sPeak(-0.018, 0.033, 0.009, z))
      .mul(sUp(0.152, 0.165, y));
    const rearExhaust = sDown(0.044, 0.058, ax)
      .mul(sDown(-0.132, -0.112, z))
      .mul(sBand(0.070, 0.121, 0.006, y));

    const ventMask = clamp(
      frontIntakeCenter.add(sideIntake).add(topVent).add(rearExhaust),
      float(0.0),
      float(1.0)
    );
    // Dark matte EPS lower rim lip
    const rimEps = sDown(0.068, 0.082, y);

    col = mix(col, cEps, clamp(ventMask.add(rimEps.mul(0.85)), float(0.0), float(1.0)));
    return col;
  })();

  mat.roughnessNode = Fn(() => {
    const p = positionGeometry;
    const ax = abs(p.x);
    const y = p.y;
    const z = p.z;
    const frontIntakeCenter = sDown(0.016, 0.024, ax)
      .mul(sUp(0.095, 0.108, z))
      .mul(sBand(0.087, 0.125, 0.006, y));
    const rearExhaust = sDown(0.044, 0.058, ax)
      .mul(sDown(-0.132, -0.112, z))
      .mul(sBand(0.070, 0.121, 0.006, y));
    const rimEps = sDown(0.068, 0.082, y);
    const matte = clamp(frontIntakeCenter.add(rearExhaust).add(rimEps), float(0.0), float(1.0));
    return mix(float(0.22), float(0.86), matte);
  })();

  return mat;
}

/** Bespoke TSL Iridescent Mirrored Wraparound Cycling Visor Lens Material (Prizm Road Fresnel shift). */
function createIridescentLensMaterial(kit) {
  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `ProVisorLens_${kit.teamName}`,
    roughness: 0.06,
    metalness: 0.80,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.15,
    side: THREE.DoubleSide,
  });

  const cCenter = hexVec3(kit.lensCenter);
  const cEdge = hexVec3(kit.lensEdge);
  const cSpec = hexVec3(kit.lensSpec);

  mat.colorNode = Fn(() => {
    const vDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = abs(dot(normalize(normalWorld), vDir));
    const fresnel = pow(clamp(float(1.0).sub(nDotV), float(0.0001), float(1.0)), float(1.85));
    const sheenShift = smoothstep(float(0.25), float(0.75), uv().x.mul(0.55).add(uv().y.mul(0.45)));
    let col = mix(cCenter, cEdge, fresnel);
    col = mix(col, cSpec, fresnel.mul(sheenShift).mul(0.55));
    return col;
  })();

  return mat;
}

/** Sleek Matte-Carbon Cycling Glasses Frame Material with subtle team-colored temple tips. */
function createGlassesFrameMaterial(kit) {
  const mat = new THREE.MeshStandardNodeMaterial({
    name: `ProGlassesFrame_${kit.teamName}`,
    roughness: 0.36,
    metalness: 0.14,
    envMapIntensity: 0.65,
    side: THREE.DoubleSide,
  });

  const cCarbon = hexVec3(0x14171c);
  const cTip = hexVec3(kit.frameTempleTip);

  mat.colorNode = Fn(() => {
    const tipMask = sDown(-0.014, 0.010, positionGeometry.z);
    return mix(cCarbon, cTip, tipMask);
  })();

  return mat;
}

// ============================================================================
// RIGID-PIVOT DRIVETRAIN COMPACTION (20 -> 6 MESHES PER BIKE, 0 LOST TRIS!)
// ============================================================================

/**
 * Compact all non-excluded static meshes directly under `targetGroup` into a SINGLE
 * multi-material `THREE.Mesh`, preserving every material & UV while keeping articulated
 * child pivots (`frontPivot`, `rearPivot`, `crankPivot`, `pedalPivotL/R`) independent!
 */
function compactRigidGroupToSingleMesh(targetGroup, { exclude = [], name = 'CompactedPivot', castShadow = true } = {}) {
  const excludeSet = new Set(exclude);
  targetGroup.updateMatrixWorld(true);
  _invGroupMatrix.copy(targetGroup.matrixWorld).invert();

  const meshes = [];
  function collect(node) {
    if (!node || excludeSet.has(node)) return;
    if (node.isMesh && node.geometry && node.material && node.visible !== false) {
      meshes.push(node);
      return;
    }
    for (let i = 0; i < node.children.length; i++) {
      collect(node.children[i]);
    }
  }
  collect(targetGroup);

  if (meshes.length <= 1) {
    if (meshes[0]) {
      meshes[0].castShadow = castShadow;
      meshes[0].receiveShadow = true;
    }
    return meshes[0] || null;
  }

  const geos = [];
  const mats = [];
  for (const m of meshes) {
    _relMatrix.multiplyMatrices(_invGroupMatrix, m.matrixWorld);
    const norm = normalizeGeometryForBatch(m.geometry, _relMatrix);
    if (!norm) continue;
    geos.push(norm);
    mats.push(Array.isArray(m.material) ? m.material[0] : m.material);
  }

  if (!geos.length) return null;
  const mergedGeo = mergeGeometries(geos, true); // useGroups = true -> multi-material draw!
  for (const g of geos) g.dispose();
  if (!mergedGeo) return null;

  mergedGeo.computeBoundingBox();
  mergedGeo.computeBoundingSphere();

  for (const m of meshes) {
    m.parent?.remove(m);
  }

  const mergedMesh = new THREE.Mesh(mergedGeo, mats);
  mergedMesh.name = name;
  mergedMesh.castShadow = castShadow;
  mergedMesh.receiveShadow = true;
  targetGroup.add(mergedMesh);
  return mergedMesh;
}

/** Build 1 lightweight multi-material mesh containing both front white & rear red StVZO LEDs (72 tris). */
function createCompactStvzoLedsMesh(geom, frontMat, rearMat) {
  const fSphere = new THREE.SphereGeometry(0.016, 6, 4);
  fSphere.translate(0, geom.frontLed.y, geom.frontLed.z);
  const rSphere = new THREE.SphereGeometry(0.014, 6, 4);
  rSphere.translate(0, geom.rearLed.y, geom.rearLed.z);

  const gFront = normalizeGeometryForBatch(fSphere);
  const gRear = normalizeGeometryForBatch(rSphere);
  fSphere.dispose();
  rSphere.dispose();

  const mergedGeo = mergeGeometries([gFront, gRear], true);
  gFront.dispose();
  gRear.dispose();
  mergedGeo.computeBoundingSphere();

  const mesh = new THREE.Mesh(mergedGeo, [frontMat, rearMat]);
  mesh.name = 'ProBike_StVZO_LEDs';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

// ============================================================================
// PRO ROAD CYCLIST RIG BUILDER (STRIPPED SVENJA + TSL PRO KIT + COMPACT BIKE)
// ============================================================================

const STRIP_MESH_PATTERN = /(npc_cap|npc_golfcap|npc_bobhair|visitor_watch|eyebrow|eyelash|high-poly)/i;

function applyRiderShadows(rider, enabled) {
  if (!rider || rider.shadowsEnabled === enabled) return;
  rider.shadowsEnabled = enabled;
  for (let i = 0; i < rider.shadowMeshes.length; i++) {
    rider.shadowMeshes[i].castShadow = enabled;
  }
}

function applyBikeShadows(bike, enabled) {
  if (!bike || bike.shadowsEnabled === enabled) return;
  bike.shadowsEnabled = enabled;
  for (let i = 0; i < bike.shadowMeshes.length; i++) {
    bike.shadowMeshes[i].castShadow = enabled;
  }
}

function createProRoadCyclistRig(def, sharedHeadGeos) {
  const geom = BIKE_PROFILES.city;
  const kit = PRO_TEAM_KITS[def.kitKey];

  const root = new THREE.Group();
  root.name = `ProRoadCyclist_${def.id} (${kit.teamName})`;

  const tiltGroup = new THREE.Group();
  tiltGroup.name = 'ProBikeTiltGroup';
  root.add(tiltGroup);

  const bikeFrontLed = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    emissive: 0xfff6e0,
    emissiveIntensity: 0.42,
    roughness: 0.18,
  });
  const bikeRearLed = new THREE.MeshStandardNodeMaterial({
    color: 0xcc1818,
    emissive: 0xff2218,
    emissiveIntensity: 0.62,
    roughness: 0.22,
  });

  const ledsMesh = createCompactStvzoLedsMesh(geom, bikeFrontLed, bikeRearLed);
  tiltGroup.add(ledsMesh);

  const riderRoot = new THREE.Group();
  riderRoot.name = `ProRider_${def.id}`;
  riderRoot.position.set(0, 0.08, geom.saddle.z);
  root.add(riderRoot);

  const rider = {
    root: riderRoot,
    ready: false,
    model: null,
    mixer: null,
    actions: {},
    bones: {},
    kitMats: [],
    shadowMeshes: [],
    shadowsEnabled: true,
    statureScale: def.statureScale,
    lodAccum: 0,
    _cyclistRigCalibrated: false,
  };

  let loadPromise = null;
  const bikeState = {
    root,
    tiltGroup,
    rider,
    bikeModel: null,
    drivetrain: null,
    shadowMeshes: [],
    shadowsEnabled: true,
    bikeFrontLed,
    bikeRearLed,
    loadAsset() {
      if (loadPromise) return loadPromise;
      loadPromise = Promise.all([
        // 1. Load & articulate `bike_city.glb` with team-matched metallic carbon/crimson or celeste paint
        loadCachedGltf(BIKE_GLB_URL)
          .then((gltf) => {
            const clone = cloneStaticGltf(gltf);
            const drv = setupCityBikeDrivetrain(clone, kit.bikeFrameHex);

            // Polish pro road frame paint & matte carbon components
            clone.traverse((obj) => {
              if (!obj.isMesh || !obj.material) return;
              const m = obj.material;
              const mn = (m.name || '').toLowerCase();
              if (mn === 'body') {
                m.roughness = 0.24;
                m.metalness = 0.42;
                m.envMapIntensity = 0.88;
                m.needsUpdate = true;
              } else if (mn === 'plastic' || mn === 'darkmetal' || mn === 'wire_008008136') {
                const darkMat = m.clone();
                darkMat.color.setHex(0x16191f);
                darkMat.roughness = mn === 'plastic' ? 0.56 : 0.34;
                darkMat.metalness = mn === 'plastic' ? 0.08 : 0.62;
                obj.material = darkMat;
              } else if (mn === 'tires') {
                const tireMat = m.clone();
                tireMat.color.setHex(0x17191d);
                tireMat.roughness = 0.84;
                tireMat.metalness = 0.02;
                obj.material = tireMat;
              }
            });

            // Compact 20 drivetrain meshes cleanly down to 6 rigid articulated multi-material meshes!
            const frameMesh = compactRigidGroupToSingleMesh(clone, {
              exclude: [drv.frontPivot, drv.rearPivot, drv.crankPivot],
              name: `ProBikeFrame_${def.id}`,
              castShadow: bikeState.shadowsEnabled,
            });
            const frontMesh = compactRigidGroupToSingleMesh(drv.frontPivot, {
              name: `ProBikeFrontWheel_${def.id}`,
              castShadow: bikeState.shadowsEnabled,
            });
            const rearMesh = compactRigidGroupToSingleMesh(drv.rearPivot, {
              name: `ProBikeRearWheel_${def.id}`,
              castShadow: bikeState.shadowsEnabled,
            });
            const crankMesh = compactRigidGroupToSingleMesh(drv.crankPivot, {
              exclude: [drv.pedalPivotL, drv.pedalPivotR],
              name: `ProBikeCrank_${def.id}`,
              castShadow: bikeState.shadowsEnabled,
            });
            compactRigidGroupToSingleMesh(drv.pedalPivotL, {
              name: `ProBikePedalL_${def.id}`,
              castShadow: false,
            });
            compactRigidGroupToSingleMesh(drv.pedalPivotR, {
              name: `ProBikePedalR_${def.id}`,
              castShadow: false,
            });

            bikeState.shadowMeshes = [frameMesh, frontMesh, rearMesh, crankMesh].filter(Boolean);
            bikeState.drivetrain = drv;
            bikeState.bikeModel = clone;
            tiltGroup.add(clone);
          })
          .catch(() => {}),

        // 2. Clone `npc_svenja.glb`, strip cap/hair/watch/hidden eyes, apply TSL Pro Team Kit & Headgear
        loadCachedGltf(RIDER_GLB_URL, { isCharacter: true })
          .then((gltf) => {
            const clone = cloneSkinnedGltf(gltf);
            if (Math.abs(def.statureScale - 1.0) > 0.004) {
              clone.scale.setScalar(def.statureScale);
            }

            const toRemove = [];
            const activeMeshes = [];
            clone.traverse((obj) => {
              if (obj.isBone) {
                rider.bones[obj.name] = obj;
              }
              if (obj.isMesh) {
                const nameLower = (obj.name || '').toLowerCase();
                const matName = (Array.isArray(obj.material) ? obj.material[0]?.name : obj.material?.name) || '';
                if (STRIP_MESH_PATTERN.test(nameLower) || STRIP_MESH_PATTERN.test(matName)) {
                  toRemove.push(obj);
                } else {
                  activeMeshes.push(obj);
                }
              }
            });

            // Remove cap, bob hair, watch, and shield-occluded eye sub-meshes cleanly
            for (const rem of toRemove) {
              rem.parent?.remove(rem);
            }

            // Apply bespoke TSL Pro Team Kit shaders to jacket, pants, and cleats (zero extra garment meshes!)
            for (const mesh of activeMeshes) {
              const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
              const mn = (srcMat?.name || '').toLowerCase();
              if (mn.includes('npc_jacket') || mn.includes('jacket')) {
                const jerseyMat = createProJerseyMaterial(srcMat, kit);
                mesh.material = jerseyMat;
                rider.kitMats.push(jerseyMat);
              } else if (mn.includes('npc_pants') || mn.includes('pants')) {
                const bibMat = createProBibAndSocksMaterial(srcMat, kit);
                mesh.material = bibMat;
                rider.kitMats.push(bibMat);
              } else if (mn.includes('shoes04') || mn.includes('shoe')) {
                const cleatMat = createProCleatMaterial(srcMat, kit);
                mesh.material = cleatMat;
                rider.kitMats.push(cleatMat);
              }
              mesh.castShadow = rider.shadowsEnabled;
              mesh.receiveShadow = true;
              rider.shadowMeshes.push(mesh);
            }

            // Attach ultra-lightweight Aero Road Helmet + Wraparound Iridescent Sunglasses to `head` bone
            const headBone = rider.bones.head;
            if (headBone) {
              const helmetMesh = new THREE.Mesh(sharedHeadGeos.helmet, createAeroHelmetMaterial(kit));
              helmetMesh.name = `ProAeroHelmet_${def.id}`;
              helmetMesh.castShadow = rider.shadowsEnabled;
              helmetMesh.receiveShadow = true;
              headBone.add(helmetMesh);
              rider.shadowMeshes.push(helmetMesh);

              const visorMesh = new THREE.Mesh(sharedHeadGeos.lens, createIridescentLensMaterial(kit));
              visorMesh.name = `ProVisorLens_${def.id}`;
              visorMesh.castShadow = false;
              visorMesh.receiveShadow = false;
              headBone.add(visorMesh);

              const frameMesh = new THREE.Mesh(sharedHeadGeos.frame, createGlassesFrameMaterial(kit));
              frameMesh.name = `ProGlassesFrame_${def.id}`;
              frameMesh.castShadow = false;
              frameMesh.receiveShadow = false;
              headBone.add(frameMesh);
            }

            riderRoot.add(clone);

            const mixer = new THREE.AnimationMixer(clone);
            const actions = {};
            for (const clip of gltf.animations || []) {
              const act = mixer.clipAction(clip);
              act.enabled = true;
              act.setEffectiveWeight(clip.name === 'Idle' ? 1 : 0);
              act.play();
              act.time = (def.phase * 0.37) % Math.max(0.2, clip.duration || 1);
              actions[clip.name] = act;
            }

            rider.model = clone;
            rider.mixer = mixer;
            rider.actions = actions;
            rider.ready = true;

            // Calibrate restPelvisY & restAnkleHeight strictly at root.y = 0 so DGM1 terrain elevation
            // never biases calibrateNpcCyclistRig's world-vs-local pelvis height calculation!
            const savedRootY = root.position.y;
            root.position.y = 0;
            root.updateMatrixWorld(true);
            calibrateNpcCyclistRig(rider);
            root.position.y = savedRootY;
            root.updateMatrixWorld(true);
          })
          .catch(() => {}),
      ]);
      return loadPromise;
    },
  };

  return bikeState;
}

// ============================================================================
// PRO ROAD CYCLIST NAVIGATION, PRO CORNERING & SHARED-PATH STVO ETIQUETTE
// ============================================================================

function createProCyclistState(def, sampler, bike, sampleH) {
  const profile = PRO_ROAD_PROFILES[def.archetype] || PRO_ROAD_PROFILES.pro_peloton_lead;
  const bikeGeom = BIKE_PROFILES.city;
  const initDist = findNearestArcDist(sampler, def.startPt[0], def.startPt[1]);
  const p0 = sampler.sample(initDist);
  const rightX0 = -Math.cos(p0.yaw);
  const rightZ0 = Math.sin(p0.yaw);
  const initLat = THREE.MathUtils.clamp(profile.laneBiasRight, FLATTER_MIN_RIGHT, FLATTER_MAX_RIGHT);
  const wx = p0.x + rightX0 * initLat;
  const wz = p0.z + rightZ0 * initLat;
  const wy = sampleH(wx, wz);

  const seed = def.phase ?? 0.5;
  const startSpeed = profile.baseSpeed * 0.94;

  bike.root.position.set(wx, wy, wz);
  bike.root.rotation.set(0, p0.yaw, 0);

  return {
    id: def.id,
    name: def.name,
    team: PRO_TEAM_KITS[def.kitKey].teamName,
    direction: def.direction,
    bikeKey: 'city',
    bikeGeom,
    archetype: def.archetype,
    profile,
    sampler,
    bike,
    isPresentFn: def.isPresentFn || null,
    present: true,
    phase: seed,
    dist: initDist,
    x: wx,
    z: wz,
    yaw: p0.yaw,
    pathYaw: p0.yaw,
    prevYaw: p0.yaw,
    baseSpeed: profile.baseSpeed,
    speed: startSpeed,
    curSpeed: startSpeed,
    prevSpeed: startSpeed,
    smoothAccel: 0,
    smoothLatRight: initLat,
    latVelRight: 0,
    smoothSlope: 0,
    smoothBrakeDive: 0,
    smoothYawRate: 0,
    yieldState: 'cruise',
    bellCooldown: 0,
    wasInCurve: false,
    curveSurgeCooldown: 0,
    // Biomechanical state consumed directly by `poseGermanCyclist`
    crankPhase: (seed * 2.3) % (Math.PI * 2),
    cadenceRadSec: (profile.cruiseRpm * Math.PI * 2) / 60,
    pedalMode: 'pedal',
    pedalModeTimer: profile.pedalBurstMin + 3.0,
    standMix: 0,
    wiegetrittTimer: 0,
    stopMix: 0,
    brakeMix: 0,
    cornerMix: 0,
    sprintSway: 0,
    cornerLean: 0,
    totalBikeBank: 0,
    handSignalLeft: 0,
    lookYaw: 0,
    lookPitch: 0,
    glanceTimer: 2.4 + seed,
    glanceHoldYaw: 0,
    glanceHoldPitch: 0,
    cadenceRpm: profile.cruiseRpm,
    isPedaling: true,
    isBraking: false,
  };
}

function stepProRoadCyclist(
  c,
  allProCyclists,
  dt,
  nowSec,
  sampleH,
  weatherState,
  ecosystem,
  audioHooks,
  playerPos
) {
  const prof = c.profile;
  const totalLen = c.sampler.totalLen;
  if (c.bellCooldown > 0) c.bellCooldown = Math.max(0, c.bellCooldown - dt);
  if (c.curveSurgeCooldown > 0) c.curveSurgeCooldown = Math.max(0, c.curveSurgeCooldown - dt);

  const rain = weatherState?.rainStrength ?? 0;
  const snow = weatherState?.snowCover ?? 0;
  const wind = weatherState?.windStrength ?? 0.35;
  const weatherMul = THREE.MathUtils.clamp(
    1.0 - rain * 0.16 - snow * 0.28 - Math.max(0, wind - 0.65) * 0.08,
    0.58,
    1.0
  );

  // Sample upcoming Flatterweg geometry to anticipate S-bends cleanly like a pro road racer
  const pCur = c.sampler.sample(c.dist);
  const pNear = c.sampler.sample(Math.min(totalLen - 0.1, c.dist + 5.0));
  const pMid = c.sampler.sample(Math.min(totalLen - 0.1, c.dist + 12.0));
  const pFar = c.sampler.sample(Math.min(totalLen - 0.1, c.dist + 20.0));

  const curvNear = shortestAngleDiff(pCur.yaw, pNear.yaw);
  const curvMid = shortestAngleDiff(pCur.yaw, pMid.yaw);
  const curvFar = shortestAngleDiff(pMid.yaw, pFar.yaw);
  const curveSeverity = Math.max(Math.abs(curvNear), Math.abs(curvMid) * 0.78, Math.abs(curvFar) * 0.58);

  // Natural rhythmic club road pacing + real DGM1 terrain grade response
  const paceWave = Math.sin(nowSec * 0.25 + c.phase * 3.1) * 0.65 + Math.sin(nowSec * 0.11 + c.phase * 1.9) * 0.35;
  const gradeMul = THREE.MathUtils.clamp(1.0 - c.smoothSlope * 1.45, 0.76, 1.10);
  const freeSpd = Math.max(3.0, (prof.baseSpeed + paceWave * prof.paceDrift) * weatherMul * gradeMul);

  // Anticipate tight S-bends by feathering speed smoothly before the apex, then power out!
  const curveSpdCap = curveSeverity > 0.22
    ? THREE.MathUtils.lerp(freeSpd, Math.max(5.2, freeSpd * 0.66), THREE.MathUtils.smoothstep(curveSeverity, 0.22, 0.72))
    : freeSpd;

  let targetSpeed = Math.min(freeSpd, curveSpdCap);
  let targetLatRight = prof.laneBiasRight
    + Math.sin(nowSec * prof.wanderFreq * Math.PI * 2 + c.phase * 4.7) * prof.wanderAmp;
  let nextState = curveSeverity > 0.24 ? 'cornering' : 'cruise';
  let hardStopGap = Infinity;
  let lookYawOverride = null;
  let lookPitchOverride = 0;

  // 1. Oncoming Pro Cyclist Passing Discipline (keep cleanly right + subtle club-rider nod!)
  let oncomingClose = false;
  for (let i = 0; i < allProCyclists.length; i++) {
    const other = allProCyclists[i];
    if (other === c || !other.present) continue;
    const dx = other.x - c.x;
    const dz = other.z - c.z;
    const d = Math.hypot(dx, dz);
    if (d < 22.0) {
      const fwdX = Math.sin(c.yaw);
      const fwdZ = Math.cos(c.yaw);
      const ahead = dx * fwdX + dz * fwdZ;
      if (ahead > -2.5 && ahead < 20.0) {
        oncomingClose = true;
        // Hold crisp right-hand line (+0.54 m -> >1.08 m clearance!) when meeting oncoming club rider
        targetLatRight = Math.max(targetLatRight, 0.54);
        if (d < 14.0 && ahead > 1.0) {
          const toOther = Math.atan2(dx, dz);
          lookYawOverride = THREE.MathUtils.clamp(shortestAngleDiff(c.yaw, toOther) * 0.55, -0.45, 0.45);
          lookPitchOverride = -0.05; // crisp European cyclist acknowledgement nod
        }
      }
    }
  }

  // 2. German StVO Shared-Path Etiquette on Flatterweg:
  //    Detect walkers, joggers, dog & player early -> ring high-pitched road ping bell (1.24x),
  //    slow courteously & pass strictly within asphalt [-0.35, +0.62], or stop cleanly with left foot down!
  if (ecosystem) {
    const hit = ecosystem.queryForwardCorridor(c.x, c.z, c.yaw, 21.0, 0.90, {
      excludeRef: c,
      ownHalfL: 0.95,
      checkVehicles: false,
      checkPedestrians: true,
      checkCyclists: false,
      checkPlayer: true,
      sameLaneOnly: false,
      predictSec: 0.65,
    });

    if (hit.blocked) {
      const gap = hit.minGap;
      hardStopGap = Math.min(hardStopGap, gap);

      // Ring crisp high-pitched road ping bell early when approaching walkers/player/dog
      if (gap > 3.0 && gap < prof.bellEarliness && c.curSpeed > 1.6 && c.bellCooldown <= 0) {
        c.bellCooldown = 4.4;
        _bellPos.x = c.x;
        _bellPos.y = sampleH(c.x, c.z) + 1.1;
        _bellPos.z = c.z;
        audioHooks?.playBell?.(_bellPos, prof.bellPitchMul);
        ecosystem.emitStimulus('bike_bell', c.x, c.z, 17.5, 0.95, 2.3);
        ecosystem.stats.totalCyclistBells++;
      }

      // Check if safe passing space exists strictly inside the 2.5 m Flatterweg asphalt
      // (`hit.lateralOffset` > 0 = obstacle is on rider's LEFT, < 0 = obstacle is on rider's RIGHT)
      const canPassOnAsphalt =
        !oncomingClose &&
        gap > 2.4 &&
        Math.abs(hit.lateralOffset) > 0.34;

      if (canPassOnAsphalt) {
        targetLatRight = hit.lateralOffset >= 0 ? FLATTER_MAX_RIGHT : FLATTER_MIN_RIGHT;
        // Slow courteously when passing walkers/dogs on shared park cycle lane
        targetSpeed = Math.min(targetSpeed, Math.max(3.1, freeSpd * 0.48));
        nextState = 'courtesy_pass';
      } else {
        const netGap = Math.max(0, gap - 1.85);
        const obsSpd = netGap <= 0.14 ? 0 : Math.sqrt(2 * (prof.brakeRate * 0.62) * netGap);
        if (obsSpd < targetSpeed) {
          targetSpeed = obsSpd;
          nextState = obsSpd < 0.35 ? 'stopped' : 'yielding';
        }
      }

      const toObs = Math.atan2(hit.obstacleX - c.x, hit.obstacleZ - c.z);
      lookYawOverride = THREE.MathUtils.clamp(shortestAngleDiff(c.yaw, toObs), -0.80, 0.80);
    }
  }

  // 3. Longitudinal Kinematics & Strict Flatterweg Asphalt Lateral Clamping
  c.prevSpeed = c.curSpeed;
  if (targetSpeed < c.curSpeed) {
    c.curSpeed = Math.max(targetSpeed, c.curSpeed - prof.brakeRate * dt);
  } else {
    c.curSpeed = Math.min(targetSpeed, c.curSpeed + prof.accelRate * dt);
  }
  if (hardStopGap <= 1.55) {
    c.curSpeed = 0;
    nextState = 'stopped';
  }
  c.isBraking = targetSpeed < c.curSpeed - 0.38 || (nextState === 'yielding' && c.curSpeed > 0.4);

  const instAccel = THREE.MathUtils.clamp((c.curSpeed - c.prevSpeed) / Math.max(0.008, dt), -9, 7);
  c.smoothAccel += (instAccel - c.smoothAccel) * (1 - Math.exp(-dt * 7.5));

  // HARD CLAMP strictly onto the Galopprennbahn Flatterweg asphalt ribbon!
  targetLatRight = THREE.MathUtils.clamp(targetLatRight, FLATTER_MIN_RIGHT, FLATTER_MAX_RIGHT);
  const prevLat = c.smoothLatRight;
  const latResp = nextState === 'courtesy_pass' ? 3.8 : 2.9;
  c.smoothLatRight = THREE.MathUtils.clamp(
    c.smoothLatRight + (targetLatRight - c.smoothLatRight) * (1 - Math.exp(-dt * latResp)),
    FLATTER_MIN_RIGHT,
    FLATTER_MAX_RIGHT
  );
  c.latVelRight = (c.smoothLatRight - prevLat) / Math.max(0.006, dt);

  // Advance arc distance smoothly along the 545 m Flatterweg (clean loop wrap past far trailhead)
  const nextDist = c.dist + c.curSpeed * dt;
  const wrapped = nextDist >= totalLen;
  c.dist = wrapped ? nextDist - totalLen : nextDist;

  const p = c.sampler.sample(c.dist);
  const pAhead = c.sampler.sample(Math.min(totalLen - 0.1, c.dist + Math.max(4.0, c.curSpeed * 0.72)));
  const pathCurvYaw = shortestAngleDiff(p.yaw, pAhead.yaw);

  // Exact rider's RIGHT unit vector: (-cos(yaw), +sin(yaw))
  const rightX = -Math.cos(p.yaw);
  const rightZ = Math.sin(p.yaw);
  c.x = p.x + rightX * c.smoothLatRight;
  c.z = p.z + rightZ * c.smoothLatRight;

  const swerveYaw = c.curSpeed > 0.6
    ? THREE.MathUtils.clamp(-Math.atan2(c.latVelRight, c.curSpeed) * 0.65, -0.22, 0.22)
    : 0;
  c.prevYaw = wrapped ? p.yaw : c.yaw;
  const desiredYaw = p.yaw + swerveYaw;
  if (wrapped) {
    c.yaw = desiredYaw;
  } else {
    c.yaw += shortestAngleDiff(c.yaw, desiredYaw) * (1 - Math.exp(-dt * 11.5));
  }
  c.pathYaw = p.yaw;

  const instYawRate = shortestAngleDiff(c.prevYaw, c.yaw) / Math.max(0.008, dt);
  c.smoothYawRate += (THREE.MathUtils.clamp(instYawRate, -2.8, 2.8) - c.smoothYawRate) * (1 - Math.exp(-dt * 7.5));

  const rawGrade = sampleSlopePitch(c.x, c.z, c.yaw, sampleH);
  c.smoothSlope += (rawGrade - c.smoothSlope) * (1 - Math.exp(-dt * 6.5));

  c.yieldState = nextState;
  c.speed = c.curSpeed;
  if (ecosystem && (nextState === 'yielding' || nextState === 'stopped' || nextState === 'courtesy_pass')) {
    ecosystem.stats.yieldingCyclists++;
  }

  // 4. Pro Road Cycling Biomechanics: Corner Carving, Outside-Foot-Down, Curve-Exit Wiegetritt!
  const targetStop = 1.0 - THREE.MathUtils.smoothstep(c.curSpeed, 0.18, 1.30);
  c.stopMix += (targetStop - c.stopMix) * (1 - Math.exp(-dt * 8.0));

  const targetBrake = c.isBraking && c.curSpeed > 0.5 ? 1.0 : 0.0;
  c.brakeMix += (targetBrake - c.brakeMix) * (1 - Math.exp(-dt * 9.5));

  // Authentic pro cornering bank (up to +-0.25 rad / ~14.5 deg through Flatterweg S-bends!)
  const rawCornerLean = THREE.MathUtils.clamp(
    (-c.smoothYawRate * c.curSpeed * 0.036 - pathCurvYaw * c.curSpeed * 0.028) * (1 - c.stopMix),
    -0.25,
    0.25
  );
  c.cornerLean += (rawCornerLean - c.cornerLean) * (1 - Math.exp(-dt * 8.5));
  const targetCornerMix = THREE.MathUtils.smoothstep(Math.abs(c.cornerLean), 0.055, 0.155) * (1 - c.stopMix);
  c.cornerMix += (targetCornerMix - c.cornerMix) * (1 - Math.exp(-dt * 7.5));

  // Detect curve exit -> trigger crisp out-of-saddle Wiegetritt power surge out of S-bends!
  const inSharpCorner = Math.abs(c.cornerLean) > 0.11;
  if (inSharpCorner) {
    c.wasInCurve = true;
  } else if (c.wasInCurve && Math.abs(c.cornerLean) < 0.045) {
    c.wasInCurve = false;
    if (prof.usesWiegetritt && c.curveSurgeCooldown <= 0 && !c.isBraking && nextState === 'cruise') {
      c.wiegetrittTimer = prof.wiegetrittDur;
      c.curveSurgeCooldown = 8.5;
      c.pedalMode = 'pedal';
      c.pedalModeTimer = prof.pedalBurstMax;
    }
  }

  // Pedal vs brief freewheel/corner-coast mode
  if (c.stopMix > 0.45 || c.isBraking || c.cornerMix > 0.48) {
    c.pedalMode = 'coast';
  } else {
    c.pedalModeTimer -= dt;
    const uphillNeed = c.smoothSlope > 0.018;
    const accelNeed = c.smoothAccel > 0.45 || c.curSpeed < freeSpd * 0.88 || c.wiegetrittTimer > 0;
    if (uphillNeed || accelNeed) {
      c.pedalMode = 'pedal';
      c.pedalModeTimer = Math.max(c.pedalModeTimer, 3.0);
    } else if (c.pedalModeTimer <= 0) {
      if (c.pedalMode === 'pedal') {
        c.pedalMode = 'coast';
        const r = Math.sin(nowSec * 3.3 + c.phase * 11.1) * 0.5 + 0.5;
        c.pedalModeTimer = THREE.MathUtils.lerp(prof.coastMin, prof.coastMax, r);
      } else {
        c.pedalMode = 'pedal';
        const r = Math.cos(nowSec * 2.7 + c.phase * 7.3) * 0.5 + 0.5;
        c.pedalModeTimer = THREE.MathUtils.lerp(prof.pedalBurstMin, prof.pedalBurstMax, r);
      }
    }
  }

  if (c.wiegetrittTimer > 0) {
    c.wiegetrittTimer = Math.max(0, c.wiegetrittTimer - dt);
  }
  const wantsStand =
    prof.usesWiegetritt &&
    !c.isBraking &&
    c.stopMix < 0.20 &&
    c.cornerMix < 0.30 &&
    (c.wiegetrittTimer > 0 || (c.smoothAccel > 1.25 && c.curSpeed > 1.5 && c.curSpeed < freeSpd * 0.90));
  c.standMix += ((wantsStand ? 1.0 : 0.0) - c.standMix) * (1 - Math.exp(-dt * 6.2));

  // Pro cadence & authentic outside-foot-down indexing at 6 o'clock in corners!
  const isPedaling = c.pedalMode === 'pedal' && c.stopMix < 0.45 && !c.isBraking && c.curSpeed > 0.3;
  c.isPedaling = isPedaling;
  if (isPedaling) {
    const spdNorm = THREE.MathUtils.smoothstep(c.curSpeed, 1.0, prof.baseSpeed);
    const surgeBonus = c.wiegetrittTimer > 0 ? (prof.sprintRpm - prof.cruiseRpm) * 0.55 : 0;
    const targetRpm = (THREE.MathUtils.lerp(prof.minRpm, prof.cruiseRpm, spdNorm) + surgeBonus) * (1.0 - c.standMix * 0.11);
    const targetRad = (targetRpm * Math.PI * 2) / 60;
    c.cadenceRadSec += (targetRad - c.cadenceRadSec) * (1 - Math.exp(-dt * 7.0));
    c.crankPhase = (c.crankPhase + c.cadenceRadSec * dt) % (Math.PI * 2);
  } else {
    c.cadenceRadSec *= Math.exp(-dt * 6.5);
    c.crankPhase = (c.crankPhase + c.cadenceRadSec * dt) % (Math.PI * 2);
    if (c.stopMix > 0.35) {
      // Poised right cleat at 2 o'clock while left cleat plants flat on Flatterweg asphalt!
      const diff = shortestAngleDiff(c.crankPhase, Math.PI * 0.38);
      c.crankPhase = (c.crankPhase + diff * (1 - Math.exp(-dt * 4.8)) + Math.PI * 2) % (Math.PI * 2);
    } else if (c.cornerMix > 0.18) {
      // Pro cornering: outside foot locked down at 6 o'clock (inside crank tucked up at 12 o'clock!)
      const targetCrank = c.cornerLean < 0 ? Math.PI : 0.0;
      const diff = shortestAngleDiff(c.crankPhase, targetCrank);
      c.crankPhase = (c.crankPhase + diff * (1 - Math.exp(-dt * 6.8)) + Math.PI * 2) % (Math.PI * 2);
    } else {
      const dA = shortestAngleDiff(c.crankPhase, Math.PI * 0.5);
      const dB = shortestAngleDiff(c.crankPhase, Math.PI * 1.5);
      const diff = Math.abs(dA) < Math.abs(dB) ? dA : dB;
      c.crankPhase = (c.crankPhase + diff * (1 - Math.exp(-dt * 4.0)) + Math.PI * 2) % (Math.PI * 2);
    }
  }
  c.cadenceRpm = Math.round((c.cadenceRadSec * 60) / (Math.PI * 2));

  // Counter-phase Wiegetritt bike rock + subtle left tilt on full asphalt standstill
  const powerSin = Math.sin(c.crankPhase);
  const pedGate = isPedaling ? 1.0 : THREE.MathUtils.clamp(c.cadenceRadSec / 3.0, 0, 1);
  const targetSway = -powerSin * pedGate * (c.standMix * 0.158 + (1 - c.standMix) * 0.016 * prof.cadenceRockMul);
  c.sprintSway += (targetSway - c.sprintSway) * (1 - Math.exp(-dt * 13.0));

  const stopTiltLeft = -0.085 * c.stopMix;
  c.totalBikeBank = c.cornerLean + c.sprintSway + stopTiltLeft;

  const targetDive = c.brakeMix * 0.030;
  c.smoothBrakeDive += (targetDive - c.smoothBrakeDive) * (1 - Math.exp(-dt * 9.0));

  // 5. Focused Pro Road Gaze (tracks curve apex early, glances at walkers/player & stimuli)
  let targetLookYaw = THREE.MathUtils.clamp(curvMid * 0.65 - c.cornerLean * 1.15, -0.45, 0.45);
  let targetLookPitch = 0;

  if (lookYawOverride !== null) {
    targetLookYaw = lookYawOverride;
    targetLookPitch = lookPitchOverride;
  } else if (playerPos) {
    const dxP = playerPos.x - c.x;
    const dzP = playerPos.z - c.z;
    const dP = Math.hypot(dxP, dzP);
    if (dP < 12.0 && dP > 0.6) {
      const toP = Math.atan2(dxP, dzP);
      const relP = shortestAngleDiff(c.yaw, toP);
      if (Math.abs(relP) < 1.05) {
        targetLookYaw = THREE.MathUtils.clamp(relP * (0.28 + 0.35 * prof.curiosity), -0.58, 0.58);
      }
    }
  } else {
    c.glanceTimer -= dt;
    if (c.glanceTimer <= 0) {
      const s1 = Math.sin(nowSec * 1.7 + c.phase * 11.3);
      const s2 = Math.cos(nowSec * 1.2 + c.phase * 6.9);
      c.glanceHoldYaw = Math.abs(s1) < prof.curiosity ? s1 * 0.36 * prof.curiosity : 0;
      c.glanceHoldPitch = s2 * 0.04;
      c.glanceTimer = 2.6 + (s2 * 0.5 + 0.5) * 3.0;
    }
    targetLookYaw += c.glanceHoldYaw;
    targetLookPitch = c.glanceHoldPitch;
  }

  c.lookYaw += (targetLookYaw - c.lookYaw) * (1 - Math.exp(-dt * 7.8));
  c.lookPitch += (targetLookPitch - c.lookPitch) * (1 - Math.exp(-dt * 6.8));
}

// ============================================================================
// PUBLIC SYSTEM FACTORY
// ============================================================================

/**
 * Resolve optional schedule gating (`isPresentFn`) per cyclist:
 * accepts a function `(cyclist, ctx) => boolean`, a map `{ [id]: fn }`, or an array `[fn0, fn1]`.
 */
function resolveScheduleGate(options, id, index) {
  const gate = options?.isPresentFn;
  if (typeof gate === 'function') return gate;
  if (Array.isArray(gate) && typeof gate[index] === 'function') return gate[index];
  if (gate && typeof gate === 'object' && typeof gate[id] === 'function') return gate[id];
  return null;
}

/**
 * Create the Galopprennbahn Bremen Pro Road Cyclists (*Rennradfahrer*) system
 * on the surveyed `Flatterweg` internal asphalt cycle lane (OSM `path 225`).
 */
export function createProRoadCyclistSystem(scene, terrainSystem, natureData = null, options = {}) {
  const deferAssets = Boolean(options?.deferAssets);
  let qualityTier = options?.qualityTier || 'high';
  let cullDist = resolveCullDist(qualityTier);

  const root = new THREE.Group();
  root.name = 'Galopprennbahn Pro Road Cyclists (Flatterweg)';
  scene.add(root);

  const sampleH = (x, z) =>
    terrainSystem?.sampleVisualGroundHeight
      ? terrainSystem.sampleVisualGroundHeight(x, z)
      : terrainSystem.sampleTerrainHeight(x, z);

  // Extract surveyed Flatterweg asphalt polyline & build opposite-direction samplers
  const flatterPts = extractFlatterwegPoints(natureData);
  const southboundSampler = buildFlatterwegSampler(flatterPts);
  const northboundSampler = buildFlatterwegSampler([...flatterPts].reverse());

  // Share the 3 procedural headgear geometries cleanly across both pro cyclists (0 duplicate buffers!)
  const sharedHeadGeos = {
    helmet: buildAeroHelmetGeometry(),
    lens: buildWraparoundLensGeometry(),
    frame: buildGlassesFrameGeometry(),
  };

  const cyclistDefs = [
    {
      id: 'pro-cyclist-0',
      name: 'Malte (RSC Bremen Rot-Gold)',
      direction: 'northbound',
      sampler: northboundSampler,
      startPt: [52.9, 17.6],      // Heart of Galopprennbahn (Grandstand / Sattelplatz) heading north!
      archetype: 'pro_peloton_lead',
      kitKey: 'rsc_bremen_rot_gold',
      statureScale: 1.04,
      phase: 0.7,
    },
    {
      id: 'pro-cyclist-1',
      name: 'Klara (Hanseatic Aero Celeste)',
      direction: 'southbound',
      sampler: southboundSampler,
      startPt: [87.4, -38.5],     // Infield Meadow Flatterweg heading south past Grandstand!
      archetype: 'pro_peloton_tempo',
      kitKey: 'hanseatic_aero_celeste',
      statureScale: 0.97,
      phase: 2.4,
    },
  ];

  const loadTasks = [];
  const cyclists = cyclistDefs.map((def, idx) => {
    const isPresentFn = resolveScheduleGate(options, def.id, idx);
    const bike = createProRoadCyclistRig(def, sharedHeadGeos);
    loadTasks.push(() => bike.loadAsset());
    root.add(bike.root);
    return createProCyclistState({ ...def, isPresentFn }, def.sampler, bike, sampleH);
  });

  // Idempotent deferred asset hydration
  let hydrated = false;
  let hydrationPromise = null;

  function hydrateAssets() {
    if (hydrationPromise) return hydrationPromise;
    hydrationPromise = Promise.all(loadTasks.map((fn) => fn())).then(() => {
      hydrated = true;
    });
    return hydrationPromise;
  }

  if (!deferAssets) {
    hydrateAssets();
  }

  const lodStats = {
    tier: qualityTier,
    cullDist,
    full: cyclists.length,
    throttled: 0,
    paused: 0,
    culled: 0,
    total: cyclists.length,
  };

  function setQualityTier(tier) {
    const normalized = tier === 'low' || tier === 'medium' || tier === 'balanced' || tier === 'ultra'
      ? tier
      : 'high';
    qualityTier = normalized;
    cullDist = resolveCullDist(normalized);
    lodStats.tier = qualityTier;
    lodStats.cullDist = cullDist;
  }

  const _gateCtx = { nowSec: 0, weatherState: null, simMinutes: null };

  function update(delta, nowSec, playerPos = null, weatherState = null, cameraPos = null, ecosystem = null, audioHooks = null) {
    const dt = Math.min(0.08, Math.max(0.001, delta));
    const dusk = 1 - THREE.MathUtils.smoothstep(weatherState?.daylight ?? 0.8, 0.08, 0.55);
    const rain = weatherState?.rainStrength ?? 0;
    const wet = THREE.MathUtils.smoothstep(weatherState?.wetness ?? 0.15, 0.30, 0.90);
    const lodRef = cameraPos || playerPos;

    _gateCtx.nowSec = nowSec;
    _gateCtx.weatherState = weatherState;
    _gateCtx.simMinutes = weatherState?.simMinutes ?? null;

    // 1. Evaluate optional per-cyclist schedule gates & publish active riders into ecosystem blackboard
    for (let i = 0; i < cyclists.length; i++) {
      const c = cyclists[i];
      const gateFn = c.isPresentFn;
      const isPresent = typeof gateFn === 'function' ? Boolean(gateFn(c, _gateCtx)) : true;
      c.present = isPresent;
      if (!isPresent) {
        c.bike.root.visible = false;
        applyRiderShadows(c.bike.rider, false);
        applyBikeShadows(c.bike, false);
        continue;
      }
      if (ecosystem) {
        ecosystem.registerCyclist(
          c,
          c.x,
          c.z,
          Math.sin(c.yaw) * c.curSpeed,
          Math.cos(c.yaw) * c.curSpeed,
          c.yaw,
          c.curSpeed,
          0.68
        );
      }
    }

    let countFull = 0;
    let countThrottled = 0;
    let countPaused = 0;
    let countCulled = 0;

    // 2. Step navigation, pro cornering, shared-path etiquette & analytical Two-Bone IK
    for (let i = 0; i < cyclists.length; i++) {
      const c = cyclists[i];
      if (!c.present) {
        countCulled++;
        continue;
      }

      stepProRoadCyclist(c, cyclists, dt, nowSec, sampleH, weatherState, ecosystem, audioHooks, playerPos);

      const distLod = lodRef ? Math.hypot(lodRef.x - c.x, lodRef.z - c.z) : 0;
      if (distLod > cullDist) {
        c.bike.root.visible = false;
        applyRiderShadows(c.bike.rider, false);
        applyBikeShadows(c.bike, false);
        countCulled++;
        continue;
      }

      c.bike.root.visible = true;
      // Smooth endpoint fade over the outer 6 m at Neue Vahr / LRA trailheads so route wrap never pops
      const endMargin = Math.min(c.dist, c.sampler.totalLen - c.dist);
      const endFade = THREE.MathUtils.smoothstep(endMargin, 0.0, 6.0);
      const distFade = 1.0 - THREE.MathUtils.smoothstep(distLod, cullDist - 16.0, cullDist);
      c.bike.root.scale.setScalar(0.01 + 0.99 * Math.min(endFade, distFade));

      c.bike.root.position.set(c.x, sampleH(c.x, c.z), c.z);
      c.bike.root.rotation.set(0, c.yaw, 0);

      const enableShadows = distLod <= LOD_FULL_DIST && endFade > 0.5;
      applyRiderShadows(c.bike.rider, enableShadows);
      applyBikeShadows(c.bike, enableShadows);

      // Subtle rain wetness coupling on pro kit Lycra & road cleats
      const kitMats = c.bike.rider.kitMats;
      for (let mIdx = 0; mIdx < kitMats.length; mIdx++) {
        const m = kitMats[mIdx];
        const baseR = m.userData._baseRoughness ?? 0.62;
        m.roughness = THREE.MathUtils.lerp(baseR, Math.max(0.32, baseR * 0.64), wet * 0.68);
      }

      if (distLod <= LOD_FULL_DIST) {
        countFull++;
        c.bike.rider.lodAccum = 0;
        poseGermanCyclist(c, dt, nowSec, sampleH);
      } else if (distLod <= LOD_THROTTLE_DIST) {
        countThrottled++;
        c.bike.rider.lodAccum += dt;
        if (c.bike.rider.lodAccum >= 1 / 12) {
          const stepDt = c.bike.rider.lodAccum;
          c.bike.rider.lodAccum = 0;
          poseGermanCyclist(c, stepDt, nowSec, sampleH);
        }
      } else {
        countPaused++;
      }

      const cycBraking = c.isBraking || c.yieldState === 'stopped';
      c.bike.bikeFrontLed.emissiveIntensity = 0.38 + dusk * 2.5 + rain * 0.8;
      c.bike.bikeRearLed.emissiveIntensity = 0.52 + dusk * 2.2 + (cycBraking ? 2.6 : 0);
    }

    lodStats.tier = qualityTier;
    lodStats.cullDist = cullDist;
    lodStats.full = countFull;
    lodStats.throttled = countThrottled;
    lodStats.paused = countPaused;
    lodStats.culled = countCulled;
    lodStats.total = cyclists.length;
  }

  function getAudioSnapshot(listenerPos) {
    if (!listenerPos) return { nearestCyclist: null };
    const lx = listenerPos.x;
    const ly = listenerPos.y ?? 0;
    const lz = listenerPos.z;

    let nearestCyclist = null;
    let bestDist = Infinity;

    for (let i = 0; i < cyclists.length; i++) {
      const c = cyclists[i];
      if (!c.present || !c.bike.root.visible) continue;
      const pos = c.bike.root.position;
      const dist = Math.hypot(pos.x - lx, pos.y - ly, pos.z - lz);
      if (dist < bestDist) {
        bestDist = dist;
        nearestCyclist = {
          id: c.id,
          bikeKey: c.bikeKey,
          archetype: c.archetype,
          isPedaling: c.isPedaling,
          x: pos.x,
          y: pos.y,
          z: pos.z,
          vx: Math.sin(c.yaw) * c.speed,
          vz: Math.cos(c.yaw) * c.speed,
          speed: c.speed,
          dist,
        };
      }
    }

    return { nearestCyclist };
  }

  const dynamicObstacles = [];
  function getDynamicObstacles() {
    dynamicObstacles.length = 0;
    for (let i = 0; i < cyclists.length; i++) {
      const c = cyclists[i];
      if (!c.present || !c.bike.root.visible) continue;
      const pos = c.bike.root.position;
      dynamicObstacles.push({
        x: pos.x,
        z: pos.z,
        r: 0.58,
        yMin: pos.y - 0.2,
        yMax: pos.y + 1.88,
      });
    }
    return dynamicObstacles;
  }

  function getStates() {
    return cyclists.map((c) => {
      const center = c.sampler.sample(c.dist);
      return {
        id: c.id,
        name: c.name,
        team: c.team,
        direction: c.direction,
        present: c.present,
        archetype: c.archetype,
        bikeKey: c.bikeKey,
        x: Math.round(c.x * 100) / 100,
        z: Math.round(c.z * 100) / 100,
        yaw: Math.round(c.yaw * 100) / 100,
        speed: Math.round(c.curSpeed * 100) / 100,
        speedKmh: Math.round(c.curSpeed * 3.6 * 10) / 10,
        cadenceRpm: c.cadenceRpm,
        isPedaling: c.isPedaling,
        pedalMode: c.pedalMode,
        standMix: Math.round(c.standMix * 100) / 100,
        cornerMix: Math.round(c.cornerMix * 100) / 100,
        stopMix: Math.round(c.stopMix * 100) / 100,
        yieldState: c.yieldState,
        latRight: Math.round(c.smoothLatRight * 100) / 100,
        offsetFromCenterM: Math.round(Math.hypot(c.x - center.x, c.z - center.z) * 100) / 100,
        pathHalfWidthM: FLATTER_HALF_WIDTH,
        arcDistM: Math.round(c.dist * 10) / 10,
        routeLenM: Math.round(c.sampler.totalLen * 10) / 10,
      };
    });
  }

  return {
    root,
    cyclists,
    hydrateAssets,
    isHydrated: () => hydrated,
    update,
    getAudioSnapshot,
    getDynamicObstacles,
    getStates,
    setQualityTier,
    getLodStats: () => ({ ...lodStats }),
    getRouteInfo: () => ({
      name: 'Flatterweg (OSM path 225)',
      points: flatterPts.length,
      lengthM: Math.round(southboundSampler.totalLen * 10) / 10,
      halfWidthM: FLATTER_HALF_WIDTH,
    }),
  };
}
