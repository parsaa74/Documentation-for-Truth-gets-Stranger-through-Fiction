import * as THREE from 'three/webgpu';
import { classifyGolfSurface } from './courseData.js';

// Regulation USGA / R&A golf ball physical constants (SI units)
const BALL_MASS = 0.04593; // kg
const BALL_RADIUS = 0.02135; // m (42.7 mm diameter)
const BALL_AREA = Math.PI * BALL_RADIUS * BALL_RADIUS; // m^2
const AIR_DENSITY = 1.225; // kg/m^3 (ISA 15°C dry sea-level reference)
const GRAVITY = 9.80665; // m/s^2
const CUP_RADIUS = 0.054; // m (108 mm regulation golf hole)
const TURF_ROUGHNESS_M = 0.03; // m (mowed golf turf aerodynamic roughness length z0)
const INV_LOG_10M_Z0 = 1 / Math.log(10.0 / TURF_ROUGHNESS_M);

/**
 * Compute local Bremen moist-air density (kg/m^3) from live temperature & relative humidity.
 * Cold winter air (~-5°C) is ~7.5% denser (shorter carry); humid warm air lowers molar mass slightly.
 */
export function computeAirDensity(weatherState) {
  const tempC = weatherState?.weather?.temperature_2m ?? 15;
  const relHum = THREE.MathUtils.clamp((weatherState?.weather?.relative_humidity_2m ?? 72) / 100, 0.15, 1.0);
  const tempK = Math.max(250, 273.15 + tempC);
  // Magnus-Tetens saturation vapor pressure (Pa) & moist-air molar mass factor at sea-level Bremen (101325 Pa)
  const satVaporPa = 610.78 * Math.exp((17.27 * tempC) / (tempC + 237.3));
  const vaporRatio = (relHum * satVaporPa) / 101325;
  return AIR_DENSITY * (288.15 / tempK) * (1.0 - 0.378 * vaporRatio);
}

/** Prandtl-von Karman logarithmic boundary-layer wind shear normalized to 1.0 at the 10 m WMO anemometer datum. */
function computeBoundaryWindShear(heightAboveGround) {
  const hClamped = THREE.MathUtils.clamp(heightAboveGround, 0.3, 45.0);
  return Math.log(hClamped / TURF_ROUGHNESS_M) * INV_LOG_10M_Z0;
}

/**
 * Construct energy-conserving 3D D-plane launch spin vector strictly perpendicular to launch velocity.
 * Tilting the spin axis around vHat curves the flight while reducing vertical lift by cos(tilt),
 * eliminating the unphysical lift gain of orthogonal backspin + sidespin addition.
 */
function buildLaunchSpinVector(
  club,
  power,
  spinMul,
  shotShape,
  accuracyOffset,
  loftBias,
  dirX,
  dirZ,
  loftRad,
  outOmega
) {
  const rightX = -dirZ;
  const rightZ = dirX;
  const baseBackRpm = club.backspinRpm * Math.max(0.35, power) * spinMul * (1 + loftBias * 0.18);

  // D-plane spin-axis tilt scales inversely with tan(spinLoft): low-loft woods curve far more than high-loft wedges
  const tanRef = Math.tan(THREE.MathUtils.degToRad(18.0));
  const tanClub = Math.tan(THREE.MathUtils.degToRad(THREE.MathUtils.clamp(club.loftDeg + 3.0, 14.0, 52.0)));
  const dPlaneScale = THREE.MathUtils.clamp(tanRef / tanClub, 0.34, 1.18);
  const tiltDeg = THREE.MathUtils.clamp((shotShape * 18.0 + accuracyOffset * 26.0) * dPlaneScale, -42, 42);
  const tiltRad = THREE.MathUtils.degToRad(tiltDeg);

  // Modest glancing-impact / gear-effect spin gain on tilted strikes
  const totalSpinRpm = baseBackRpm * (1.0 + Math.abs(Math.sin(tiltRad)) * 0.12);
  const totalRadS = (totalSpinRpm * Math.PI * 2) / 60;
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);
  const sinL = Math.sin(loftRad);
  const cosL = Math.cos(loftRad);

  // vHat = (dirX*cosL, sinL, dirZ*cosL); liftUp = right x vHat = (-dirX*sinL, cosL, -dirZ*sinL)
  // omegaHat = cosT*right - sinT*liftUp => omegaHat . vHat === 0 and omegaHat x vHat = cosT*liftUp + sinT*right
  outOmega.set(
    (rightX * cosT + dirX * sinL * sinT) * totalRadS,
    -cosL * sinT * totalRadS,
    (rightZ * cosT + dirZ * sinL * sinT) * totalRadS
  );
  return Math.round(totalSpinRpm);
}

/** Apply spin-ratio-coupled viscous aerodynamic torque decay (high-spin wedges & denser winter air decay faster). */
function applyAerodynamicSpinDecay(omega, vel, heightAboveGround, windVec, windSpeedMs, airDensity, dt) {
  const windShear = computeBoundaryWindShear(heightAboveGround);
  const rvx = vel.x - windVec.x * windSpeedMs * windShear;
  const rvz = vel.z - windVec.y * windSpeedMs * windShear;
  const relSpeed = Math.max(1.0, Math.hypot(rvx, vel.y, rvz));
  const spinRatio = (BALL_RADIUS * omega.length()) / relSpeed;
  const decayRate = (0.055 + 0.15 * Math.min(0.45, spinRatio)) * (airDensity / AIR_DENSITY);
  omega.multiplyScalar(Math.exp(-decayRate * dt));
}

// Surface lie & impact parameters (calibrated to Haake/Penner real turf physics & TrackMan rollout!)
export const LIE_PARAMS = {
  tee: { label: 'Tee', powerMul: 1.0, spinMul: 1.0, bounce: 0.30, rollDecel: 2.35, checkMul: 0.9 },
  fairway: { label: 'Fairway', powerMul: 0.99, spinMul: 0.98, bounce: 0.29, rollDecel: 2.30, checkMul: 0.95 },
  green: { label: 'Green', powerMul: 1.0, spinMul: 1.0, bounce: 0.25, rollDecel: 0.82, checkMul: 1.25 },
  fringe: { label: 'Fringe', powerMul: 0.97, spinMul: 0.92, bounce: 0.24, rollDecel: 1.85, checkMul: 0.85 },
  rough: { label: 'Rough', powerMul: 0.82, spinMul: 0.56, bounce: 0.14, rollDecel: 5.4, checkMul: 0.40 },
  bunker: { label: 'Sand Bunker', powerMul: 0.70, spinMul: 0.88, bounce: 0.04, rollDecel: 12.0, checkMul: 0.30 },
};

/** Quadratic grass-blade aerodynamic/tuft drag coefficient by surface lie (shared by step, predictArc & putter power). */
export function computeBladeQuadDrag(lie = 'green') {
  if (lie === 'rough') return 0.14;
  if (lie === 'bunker') return 0.42;
  if (lie === 'fairway' || lie === 'tee' || lie === 'fringe') return 0.035;
  return 0.008;
}

/**
 * Stimpmeter-calibrated rolling friction multiplier for live Bremen moisture, snow cover & winter frost.
 * Shared across step(), predictArc(), and golfGame.computeRecommendedPower() so pace & aim stay in lockstep.
 */
function computeRollWeatherFactor(weatherState, lie = 'green') {
  const wetness = weatherState?.wetness || 0;
  const snowCover = weatherState?.snowCover || 0;
  const tempC = weatherState?.weather?.temperature_2m ?? 15;
  const isGreen = lie === 'green';
  // Crisp sub-zero Bremen frost without deep snow firms turf (~10% faster greens); rain/dew & snow slow rollout
  const frostMul = tempC < 0 && snowCover < 0.08 ? 0.90 : 1.0;
  const wetMul = 1.0 + wetness * (isGreen ? 0.34 : 0.45) + snowCover * (isGreen ? 0.45 : 0.72);
  return wetMul * frostMul;
}

/** Effective linear rolling deceleration (m/s^2) for a given turf lie under live Bremen weather. */
export function computeGreenRollDecel(weatherState, lie = 'green') {
  const lieP = LIE_PARAMS[lie] || LIE_PARAMS.green;
  return lieP.rollDecel * computeRollWeatherFactor(weatherState, lie);
}

/** Compute smooth DGM1 terrain surface normal at (wx, wz). */
export function sampleTerrainNormal(sampleTerrainHeight, wx, wz, eps = 0.35, target = new THREE.Vector3()) {
  const hL = sampleTerrainHeight(wx - eps, wz);
  const hR = sampleTerrainHeight(wx + eps, wz);
  const hD = sampleTerrainHeight(wx, wz - eps);
  const hU = sampleTerrainHeight(wx, wz + eps);
  return target.set(hL - hR, 2 * eps, hD - hU).normalize();
}

/**
 * Evaluate exact aerodynamic + gravitational acceleration of a spinning dimpled golf ball.
 * @param {THREE.Vector3} vel - Ball world velocity (m/s)
 * @param {THREE.Vector3} omega - Ball world angular velocity (rad/s)
 * @param {number} heightAboveGround - Altitude above local turf (m)
 * @param {THREE.Vector2} windVec - Normalized wind direction (x, z)
 * @param {number} windSpeedMs - 10 m meteorological wind speed (m/s)
 * @param {THREE.Vector3} outAcc - Output acceleration vector (m/s^2)
 */
function computeAirAcceleration(vel, omega, heightAboveGround, windVec, windSpeedMs, outAcc, airDensity = AIR_DENSITY) {
  // Logarithmic atmospheric boundary-layer wind shear (sheltered near turf, full gusts at apex!)
  const windShear = computeBoundaryWindShear(heightAboveGround);
  const wx = windVec.x * windSpeedMs * windShear;
  const wz = windVec.y * windSpeedMs * windShear;

  const rvx = vel.x - wx;
  const rvy = vel.y;
  const rvz = vel.z - wz;
  const speed = Math.hypot(rvx, rvy, rvz);

  outAcc.set(0, -GRAVITY, 0);
  if (speed < 0.05) return outAcc;

  const omegaMag = omega.length();
  const spinRatio = (BALL_RADIUS * omegaMag) / speed;

  // Dimpled golf ball drag & Magnus lift coefficients (Bearman-Harvey / Quintavalla fit):
  // Supercritical drag minimum at high Re (>46 m/s) and subcritical drag-crisis rise below ~24 m/s (Re ~ 7e4)
  const highSpeedDip = 0.011 * THREE.MathUtils.smoothstep(speed, 46, 76);
  const lowSpeedRise = speed < 24 ? 0.075 * Math.pow(1 - speed / 24, 1.5) : 0;
  const cd = 0.199 - highSpeedDip + 0.215 * Math.min(0.45, spinRatio) + lowSpeedRise;
  const cl = 0.296 * (1 - Math.exp(-4.6 * spinRatio));

  const qFactor = (0.5 * airDensity * BALL_AREA) / BALL_MASS;
  const dragMag = qFactor * cd * speed;
  outAcc.x -= dragMag * rvx;
  outAcc.y -= dragMag * rvy;
  outAcc.z -= dragMag * rvz;

  if (omegaMag > 0.5) {
    // Magnus force proportional to (omega x v_rel)
    const mx = omega.y * rvz - omega.z * rvy;
    const my = omega.z * rvx - omega.x * rvz;
    const mz = omega.x * rvy - omega.y * rvx;
    const mLen = Math.hypot(mx, my, mz);
    if (mLen > 1e-5) {
      const liftMag = (qFactor * cl * speed * speed) / mLen;
      outAcc.x += liftMag * mx;
      outAcc.y += liftMag * my;
      outAcc.z += liftMag * mz;
    }
  }
  return outAcc;
}

export class GolfBallPhysics {
  constructor(terrainSystem, natureSystem) {
    this.terrain = terrainSystem;
    this.nature = natureSystem;

    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.omega = new THREE.Vector3(); // world-space rad/s
    this.quat = new THREE.Quaternion(); // physical 3D spin & no-slip rolling orientation!
    this.active = false;
    this.isRolling = false;
    this.holed = false;
    this.inWater = false;
    this.pluggedInBunker = false;
    this.restTimer = 0;
    this._rollTime = 0;
    this._lippedThisPass = false;
    this._treeBrushed = false;
    this._sprayTimer = 0;
    this._rollAxis = new THREE.Vector3();
    this._dq = new THREE.Quaternion();

    // Shot telemetry (TrackMan-style live readout)
    this.shotStart = new THREE.Vector3();
    this.firstBouncePos = null;
    this._firstBounceVec = new THREE.Vector3();
    this._cbPos = new THREE.Vector3();
    this._cbVel = new THREE.Vector3();
    this.carryDist = 0;
    this.totalDist = 0;
    this.apexHeight = 0;
    this.launchSpeedMs = 0;
    this.launchSpinRpm = 0;
    this.bounceCount = 0;
    this.flightTime = 0;
    this.trailPoints = [];

    this._nrm = new THREE.Vector3();
    this._acc = new THREE.Vector3();
    this._k1v = new THREE.Vector3();
    this._k2v = new THREE.Vector3();
    this._tmpV = new THREE.Vector3();

    // Preallocated scratch objects for zero-allocation predictArc() integration
    this._predPos = new THREE.Vector3();
    this._predPrevPos = new THREE.Vector3();
    this._predVel = new THREE.Vector3();
    this._predOmega = new THREE.Vector3();
    this._predNrm = new THREE.Vector3();
    this._predK1v = new THREE.Vector3();
    this._predK2v = new THREE.Vector3();
    this._predTmpV = new THREE.Vector3();
    this._defaultWindVec = new THREE.Vector2(1, 0);
  }

  placeAt(wx, wz, yOffset = BALL_RADIUS) {
    const h = this.terrain.sampleTerrainHeight(wx, wz);
    this.pos.set(wx, h + yOffset, wz);
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.quat.identity();
    this.active = false;
    this.isRolling = false;
    this.holed = false;
    this.inWater = false;
    this.pluggedInBunker = false;
    this.restTimer = 0;
    this._rollTime = 0;
    this._lippedThisPass = false;
    this._treeBrushed = false;
    this.trailPoints.length = 0;
  }

  /**
   * Launch golf ball with club, aim yaw (rad, 0 = -Z? No: aimDir unit vec2 [dx, dz]),
   * power (0..1.05), accuracyOffset (-1..+1: neg=early/hook, pos=late/slice),
   * shotShape (-1..+1: neg=draw, pos=fade), loftBias (-1..+1), lie, and weather.
   */
  launch({
    club,
    aimDirX,
    aimDirZ,
    power,
    accuracyOffset = 0,
    shotShape = 0,
    loftBias = 0,
    lie = 'tee',
  }) {
    const lieInfo = LIE_PARAMS[lie] || LIE_PARAMS.fairway;
    // Slight directional push/pull from off-center swing timing
    const missYaw = accuracyOffset * (club.putter ? 0.045 : 0.068);
    const cosM = Math.cos(missYaw);
    const sinM = Math.sin(missYaw);
    const dirX = aimDirX * cosM - aimDirZ * sinM;
    const dirZ = aimDirX * sinM + aimDirZ * cosM;

    this.shotStart.copy(this.pos);
    this.firstBouncePos = null;
    this.carryDist = 0;
    this.totalDist = 0;
    this.apexHeight = 0;
    this.bounceCount = 0;
    this.flightTime = 0;
    this.holed = false;
    this.inWater = false;
    this.pluggedInBunker = false;
    this.restTimer = 0;
    this._rollTime = 0;
    this._lippedThisPass = false;
    this._treeBrushed = false;
    this.trailPoints = [this.pos.clone()];

    if (club.putter) {
      // Pure smooth roll along the green! Power 1.0 -> ~30 m max lag putt; quadratic curve gives ultra-fine short-putt feel!
      const speed = Math.pow(Math.max(0.05, power), 1.32) * club.launchSpeed;
      const launchRad = THREE.MathUtils.degToRad(club.loftDeg);
      this.vel.set(dirX * speed * Math.cos(launchRad), speed * Math.sin(launchRad), dirZ * speed * Math.cos(launchRad));
      this.omega.set(0, 0, 0);
      this.isRolling = true;
      this.active = true;
      this.launchSpeedMs = speed;
      this.launchSpinRpm = club.backspinRpm;
      return;
    }

    // Sweet-spot smash efficiency penalty for off-center strikes + lie modifier
    const strikeEfficiency = 1.0 - Math.min(0.14, Math.abs(accuracyOffset) * 0.13);
    const speed = club.launchSpeed * Math.max(0.12, power) * lieInfo.powerMul * strikeEfficiency;

    // Effective dynamic loft (degree adjustments for high/low punch + bunker escape)
    const bunkerExtraLoft = lie === 'bunker' ? 5.5 : 0;
    const loftDeg = THREE.MathUtils.clamp(club.loftDeg + loftBias * 4.5 + bunkerExtraLoft, 6.5, 64);
    const loftRad = THREE.MathUtils.degToRad(loftDeg);

    this.vel.set(
      dirX * speed * Math.cos(loftRad),
      speed * Math.sin(loftRad),
      dirZ * speed * Math.cos(loftRad)
    );

    // True 3D D-plane spin-axis tilt strictly perpendicular to launch velocity
    const totalSpinRpm = buildLaunchSpinVector(
      club,
      power,
      lieInfo.spinMul,
      shotShape,
      accuracyOffset,
      loftBias,
      dirX,
      dirZ,
      loftRad,
      this.omega
    );

    this.isRolling = false;
    this.active = true;
    this.launchSpeedMs = speed;
    this.launchSpinRpm = totalSpinRpm;
  }

  /**
   * Advance ball physics using high-precision 240 Hz sub-stepping with full aerodynamics,
   * real Bremen wind, DGM1 slope breaks, tree/building collisions, ponds, and cup capture.
   */
  step(delta, weatherState, activeHole, pinXZ, callbacks = {}) {
    if (!this.active) return;

    const windVec = weatherState?.windVector || this._defaultWindVec;
    const windMs = (weatherState?.weather?.wind_speed_10m ?? 8) / 3.6;
    const wetness = weatherState?.wetness || 0;
    const snowCover = weatherState?.snowCover || 0;
    const tempC = weatherState?.weather?.temperature_2m ?? 15;
    const frostFirmMul = tempC < 0 && snowCover < 0.08 ? 1.12 : 1.0;
    // Shared seasonal Bremen moist-air density (identical across step() & predictArc())
    const airDensity = computeAirDensity(weatherState);
    const subSteps = Math.max(4, Math.min(20, Math.ceil(delta * 240)));
    const dt = delta / subSteps;

    for (let s = 0; s < subSteps; s++) {
      if (!this.active) break;
      this.flightTime += dt;

      const groundY = this.terrain.sampleTerrainHeight(this.pos.x, this.pos.z);
      const heightAbove = this.pos.y - BALL_RADIUS - groundY;
      if (heightAbove > this.apexHeight) this.apexHeight = heightAbove;

      if (!this.isRolling) {
        // Midpoint RK2 integration of aerodynamic flight
        computeAirAcceleration(this.vel, this.omega, heightAbove, windVec, windMs, this._k1v, airDensity);
        this._tmpV.copy(this.vel).addScaledVector(this._k1v, dt * 0.5);
        computeAirAcceleration(this._tmpV, this.omega, Math.max(0, heightAbove + this.vel.y * dt * 0.5), windVec, windMs, this._k2v, airDensity);

        this.pos.addScaledVector(this._tmpV, dt);
        this.vel.addScaledVector(this._k2v, dt);
        applyAerodynamicSpinDecay(this.omega, this.vel, Math.max(0, heightAbove), windVec, windMs, airDensity, dt);

        // Visually integrate physical airborne spin onto ball quaternion
        const wMag = this.omega.length();
        if (wMag > 0.2) {
          this._rollAxis.copy(this.omega).divideScalar(wMag);
          this._dq.setFromAxisAngle(this._rollAxis, Math.min(0.45, wMag * dt));
          this.quat.premultiply(this._dq).normalize();
        }

        // Tree trunk & canopy collisions during flight
        if (this.nature?.treeColliders && this.pos.y < groundY + 18) {
          for (let i = 0; i < this.nature.treeColliders.length; i++) {
            const tr = this.nature.treeColliders[i];
            const dx = this.pos.x - tr.x;
            const dz = this.pos.z - tr.z;
            const d2 = dx * dx + dz * dz;
            // Solid trunk hit
            const trunkR = tr.radius + 0.12;
            if (d2 < trunkR * trunkR && this.pos.y < tr.y + tr.height * 1.1) {
              const d = Math.max(0.01, Math.sqrt(d2));
              const nx = dx / d;
              const nz = dz / d;
              const vn = this.vel.x * nx + this.vel.z * nz;
              if (vn < 0) {
                this.vel.x -= 1.55 * vn * nx;
                this.vel.z -= 1.55 * vn * nz;
                this.vel.multiplyScalar(0.58);
                this.pos.x = tr.x + nx * (trunkR + 0.05);
                this.pos.z = tr.z + nz * (trunkR + 0.05);
                callbacks.onTreeHit?.(this.pos, 'trunk');
              }
              break;
            }
            // Leafy canopy brush slowdown
            const crownR = 4.2;
            if (d2 < crownR * crownR && this.pos.y > tr.y + 3.2 && this.pos.y < tr.y + tr.height * 2.1) {
              this.vel.multiplyScalar(Math.exp(-1.9 * dt));
              this.omega.multiplyScalar(Math.exp(-3.0 * dt));
              if (this.flightTime > 0.25 && !this._treeBrushed) {
                this._treeBrushed = true;
                callbacks.onTreeHit?.(this.pos, 'leaves');
              }
            }
          }
        }
      } else {
        // True DGM1 Slope-Break + Stimpmeter Grass-Blade Resistance Rolling Physics!
        this._rollTime += dt;
        sampleTerrainNormal(this.terrain.sampleTerrainHeight, this.pos.x, this.pos.z, 0.32, this._nrm);
        const surf = classifyGolfSurface(this.pos.x, this.pos.z, activeHole);
        const lieP = LIE_PARAMS[surf.lie] || LIE_PARAMS.fairway;

        // Gravity projected onto the real Bremen terrain tangent plane (true green break!)
        const gDotN = -GRAVITY * this._nrm.y;
        const slopeAx = -gDotN * this._nrm.x;
        const slopeAz = -gDotN * this._nrm.z;
        const slopeGain = surf.lie === 'green' ? 1.55 : 1.15;
        this.vel.x += slopeAx * slopeGain * dt;
        this.vel.z += slopeAz * slopeGain * dt;

        // Stimpmeter-calibrated Bremen turf friction (wetness, winter snow & crisp frost) + quadratic blade drag
        const weatherRollFactor = computeRollWeatherFactor(weatherState, surf.lie);
        const hSpeed = Math.hypot(this.vel.x, this.vel.z);
        const bladeQuadDrag = computeBladeQuadDrag(surf.lie);
        const decel = (lieP.rollDecel + bladeQuadDrag * hSpeed * hSpeed) * weatherRollFactor;
        if (hSpeed > 0.001) {
          const drop = Math.min(hSpeed, decel * dt);
          const scale = (hSpeed - drop) / hSpeed;
          this.vel.x *= scale;
          this.vel.z *= scale;
        }

        // Static grass-blade stiction prevents infinite downhill micro-creep on gentle DGM1 undulations
        const postRollSpeed = Math.hypot(this.vel.x, this.vel.z);
        const slopeAcc = Math.hypot(slopeAx, slopeAz) * slopeGain;
        if (postRollSpeed < 0.095 && slopeAcc < decel * 1.12) {
          const stiction = Math.exp(-14.0 * dt);
          this.vel.x *= stiction;
          this.vel.z *= stiction;
        }
        // Deterministic <=10 s convergence damper for extreme runaway/oscillating slopes
        if (this._rollTime > 9.0 && postRollSpeed < 0.65) {
          const settle = Math.exp(-6.5 * dt);
          this.vel.x *= settle;
          this.vel.z *= settle;
        }

        // Subtle live crosswind influence on slick putting greens in strong gusts
        if (surf.lie === 'green' && windMs > 5.5 && hSpeed > 0.15) {
          this.vel.x += windVec.x * (windMs - 5.0) * 0.015 * dt;
          this.vel.z += windVec.y * (windMs - 5.0) * 0.015 * dt;
        }

        this.pos.x += this.vel.x * dt;
        this.pos.z += this.vel.z * dt;
        const nextGround = this.terrain.sampleTerrainHeight(this.pos.x, this.pos.z);

        // Authentic turf nestling depth (deep fried-egg plug in sand) + fast-roll grass chatter
        const nestleScale =
          surf.lie === 'bunker'
            ? this.pluggedInBunker
              ? 0.34
              : 0.56
            : surf.lie === 'rough'
              ? 0.68
              : surf.lie === 'fairway'
                ? 0.92
                : 1.0;
        const chatterAmp = surf.lie === 'rough' ? 0.009 : surf.lie === 'fairway' ? 0.003 : 0;
        const chatter = chatterAmp * Math.min(1, hSpeed / 6) * Math.abs(Math.sin(this.flightTime * 42));
        this.pos.y = nextGround + BALL_RADIUS * nestleScale + chatter;
        this.vel.y = 0;

        // True no-slip rolling rotation: omega_roll = (n x v) / R -> ball physically tumbles across blades!
        if (hSpeed > 0.015) {
          this._rollAxis.set(
            this._nrm.y * this.vel.z,
            this._nrm.z * this.vel.x - this._nrm.x * this.vel.z,
            -this._nrm.y * this.vel.x
          );
          const axLen = this._rollAxis.length();
          if (axLen > 1e-4) {
            this._rollAxis.divideScalar(axLen);
            const angle = (hSpeed * dt) / BALL_RADIUS;
            this._dq.setFromAxisAngle(this._rollAxis, angle);
            this.quat.premultiply(this._dq).normalize();
          }
        }

        // Kick up fine grass flecks & morning dew spray when rolling briskly through turf (zero-alloc scratch)
        this._sprayTimer += dt;
        if (hSpeed > 2.4 && surf.lie !== 'green' && this._sprayTimer > 0.045) {
          this._sprayTimer = 0;
          callbacks.onGrassRoll?.(this._cbPos.copy(this.pos), this._cbVel.copy(this.vel), surf.lie, hSpeed);
        }
      }

      // Check real carved OSM water pond hazards (trigger splash near actual recessed water surface!)
      if (this.terrain.isInPond(this.pos.x, this.pos.z, -0.3)) {
        const gNow = this.terrain.sampleTerrainHeight(this.pos.x, this.pos.z);
        if (this.pos.y <= gNow + 0.50) {
          this.inWater = true;
          this.active = false;
          this.totalDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
          callbacks.onWaterHazard?.(this._cbPos.copy(this.pos));
          return;
        }
      }

      // Check terrain ground impact while airborne
      const curGround = this.terrain.sampleTerrainHeight(this.pos.x, this.pos.z);
      if (!this.isRolling && this.pos.y <= curGround + BALL_RADIUS) {
        this.pos.y = curGround + BALL_RADIUS;
        const surf = classifyGolfSurface(this.pos.x, this.pos.z, activeHole);
        const lieP = LIE_PARAMS[surf.lie] || LIE_PARAMS.fairway;

        if (!this.firstBouncePos) {
          this._firstBounceVec.copy(this.pos);
          this.firstBouncePos = this._firstBounceVec;
          this.carryDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
        }
        this.bounceCount++;

        sampleTerrainNormal(this.terrain.sampleTerrainHeight, this.pos.x, this.pos.z, 0.35, this._nrm);
        const vn = this.vel.dot(this._nrm);
        if (vn < 0) {
          const impactVn = Math.abs(vn);
          const wetSoft = (1 - wetness * 0.28) * frostFirmMul;
          // Turf yields plastically at high impact speed (Penner/Haake model: strictly dissipative COR)
          const e = Math.min(0.36, (lieP.bounce * wetSoft) / (1 + 0.022 * impactVn));

          // Incoming tangential velocity strictly orthogonal to terrain normal (vn * n removed)
          const tx = this.vel.x - vn * this._nrm.x;
          const ty = this.vel.y - vn * this._nrm.y;
          const tz = this.vel.z - vn * this._nrm.z;
          const tSpeed = Math.hypot(tx, ty, tz);

          // 3D bottom-of-ball spin slip velocity = omega x (-R * n); strictly lies in terrain tangent plane!
          const slipX = (this.omega.z * this._nrm.y - this.omega.y * this._nrm.z) * BALL_RADIUS;
          const slipY = (this.omega.x * this._nrm.z - this.omega.z * this._nrm.x) * BALL_RADIUS;
          const slipZ = (this.omega.y * this._nrm.x - this.omega.x * this._nrm.y) * BALL_RADIUS;
          const slipSpeed = Math.hypot(slipX, slipY, slipZ);
          const tangRetain =
            surf.lie === 'bunker' ? 0.14 : surf.lie === 'rough' ? 0.42 : surf.lie === 'green' ? 0.54 : 0.64;

          // Steep high-spin approaches bite harder into damp turf while shallow chips release cleanly
          const steepGrip = THREE.MathUtils.clamp(0.75 + impactVn / 22.0, 0.75, 1.35);
          const checkK = 0.36 * lieP.checkMul * steepGrip * (1.0 + wetness * 0.24);
          let rx = tx * tangRetain - slipX * checkK;
          let ry = ty * tangRetain - slipY * checkK;
          let rz = tz * tangRetain - slipZ * checkK;

          // Strict energy-conservation & bounded backspin-zip guard (never reverses faster than 0.35 * tSpeed)
          if (tSpeed > 0.15) {
            const invT = 1 / tSpeed;
            const tHatX = tx * invT;
            const tHatY = ty * invT;
            const tHatZ = tz * invT;
            let vAlong = rx * tHatX + ry * tHatY + rz * tHatZ;
            const maxRev = Math.min(1.85, tSpeed * 0.35);
            if (vAlong < -maxRev) {
              const deltaAlong = -maxRev - vAlong;
              rx += deltaAlong * tHatX;
              ry += deltaAlong * tHatY;
              rz += deltaAlong * tHatZ;
            }
            const postT = Math.hypot(rx, ry, rz);
            const maxPostT = tSpeed * 0.92;
            if (postT > maxPostT) {
              const s = maxPostT / postT;
              rx *= s;
              ry *= s;
              rz *= s;
            }
          } else {
            const postT = Math.hypot(rx, ry, rz);
            const maxPostT = Math.max(tSpeed * 0.92, Math.min(0.45, slipSpeed * 0.22));
            if (postT > maxPostT && postT > 1e-5) {
              const s = maxPostT / postT;
              rx *= s;
              ry *= s;
              rz *= s;
            }
          }

          // Post-bounce velocity = tangential_after + (-e * vn) * normal (strictly dissipative!)
          const reboundN = -e * vn; // positive scalar since vn < 0
          this.vel.x = rx + reboundN * this._nrm.x;
          this.vel.y = Math.max(0, ry + reboundN * this._nrm.y);
          this.vel.z = rz + reboundN * this._nrm.z;

          // Steep high-energy bunker landings bury as a fried-egg sand plug instead of skipping out
          const pluggedInSand = surf.lie === 'bunker' && impactVn > 9.5;
          if (pluggedInSand) {
            this.pluggedInBunker = true;
            this.vel.multiplyScalar(0.28);
            this.vel.y = 0;
            this.pos.y = curGround + BALL_RADIUS * 0.34;
            this.omega.multiplyScalar(0.1);
            this.isRolling = true;
          } else {
            // Damp spin significantly on each turf impact (transferring spin into check/roll)
            this.omega.multiplyScalar(surf.lie === 'green' ? 0.35 : 0.24);
          }

          if (impactVn > 2.2) {
            callbacks.onBounce?.(this._cbPos.copy(this.pos), surf.lie, impactVn, pluggedInSand);
          }

          // Transition cleanly into smooth rolling once vertical rebound is small (or plugged in sand/rough)
          if (
            !this.isRolling &&
            (this.vel.y < 0.72 ||
              (surf.lie === 'bunker' && this.vel.y < 1.6) ||
              (surf.lie === 'rough' && this.vel.y < 1.15) ||
              (tSpeed < 1.0 && this.vel.y < 0.95))
          ) {
            this.isRolling = true;
            this.vel.y = 0;
          }
        }
      }

      // Regulation 108 mm Cup Capture & True Tangential Horseshoe Lip-Out!
      if (pinXZ && !this.holed) {
        const dxPin = this.pos.x - pinXZ[0];
        const dzPin = this.pos.z - pinXZ[1];
        const distPin = Math.hypot(dxPin, dzPin);
        const hSpd = Math.hypot(this.vel.x, this.vel.z);
        const nearGround = this.pos.y - curGround < 0.14;

        if (nearGround && distPin < CUP_RADIUS * 1.15) {
          const invSpd = hSpd > 1e-4 ? 1 / hSpd : 0;
          const vxHat = invSpd ? this.vel.x * invSpd : 1;
          const vzHat = invSpd ? this.vel.z * invSpd : 0;
          // Signed cross product (r x vHat)_y determines CW/CCW rim spin & exact perpendicular offset b
          const crossY = dxPin * vzHat - dzPin * vxHat;
          const bFrac = Math.min(1.15, Math.abs(crossY) / CUP_RADIUS);
          const alongS = dxPin * vxHat + dzPin * vzHat;

          // Center-line hits capture up to 2.35 m/s; edge grazers require slower dying-weight pace
          const maxCaptureSpeed = 2.35 * THREE.MathUtils.clamp(1.0 - bFrac * 0.55, 0.38, 1.0);
          if (!this._lippedThisPass && distPin < CUP_RADIUS * 1.05 && hSpd <= maxCaptureSpeed) {
            this.holed = true;
            this.active = false;
            this.pos.set(pinXZ[0], curGround - 0.04, pinXZ[1]);
            this.vel.set(0, 0, 0);
            this.totalDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
            callbacks.onCupDrop?.(this._cbPos.copy(this.pos));
            return;
          } else if (
            !this._lippedThisPass &&
            distPin < CUP_RADIUS * 1.06 &&
            bFrac < 0.98 &&
            alongS >= 0 &&
            hSpd > maxCaptureSpeed &&
            hSpd < 4.8
          ) {
            // Single-trigger angular-momentum-preserving rim whip (horseshoe curl vs center lip burn)
            this._lippedThisPass = true;
            const turnSign = crossY >= 0 ? 1 : -1;
            const isHorseshoe = bFrac > 0.28;
            if (isHorseshoe) {
              // Unit vector pointing strictly inward across travel line toward cup center
              const inwardX = -vzHat * turnSign;
              const inwardZ = vxHat * turnSign;
              const speedMargin = THREE.MathUtils.clamp((hSpd - maxCaptureSpeed) / 2.2, 0, 1);
              const whipAngle = THREE.MathUtils.lerp(1.22, 0.58, speedMargin);
              const newSpd = hSpd * THREE.MathUtils.lerp(0.64, 0.78, speedMargin);
              const cosW = Math.cos(whipAngle);
              const sinW = Math.sin(whipAngle);
              this.vel.x = (vxHat * cosW + inwardX * sinW) * newSpd;
              this.vel.z = (vzHat * cosW + inwardZ * sinW) * newSpd;
              // Keep ball outside liner edge so it visibly whips around the white cup rim
              const invD = 1 / Math.max(0.004, distPin);
              this.pos.x = pinXZ[0] + dxPin * invD * (CUP_RADIUS * 1.02);
              this.pos.z = pinXZ[1] + dzPin * invD * (CUP_RADIUS * 1.02);
            } else {
              // Too fast dead-center: hits back cup liner, drops pace and hops slightly off-line
              const kickX = -vzHat * turnSign;
              const kickZ = vxHat * turnSign;
              this.vel.x = this.vel.x * 0.64 + kickX * hSpd * 0.14;
              this.vel.z = this.vel.z * 0.64 + kickZ * hSpd * 0.14;
            }
            callbacks.onLipOut?.(this._cbPos.copy(this.pos), isHorseshoe ? 'horseshoe' : 'burn');
          }
        } else if (distPin > CUP_RADIUS * 2.4) {
          this._lippedThisPass = false;
        }
      }

      // Check ball come to rest (deterministic <=10 s convergence on all DGM1 slopes)
      if (this.isRolling) {
        const hSpd = Math.hypot(this.vel.x, this.vel.z);
        if (hSpd < 0.085 || (this._rollTime > 10.0 && hSpd < 0.85)) {
          this.restTimer += dt;
          if (this.restTimer > 0.24 || this._rollTime > 10.2) {
            this.vel.set(0, 0, 0);
            this.active = false;
            this._treeBrushed = false;
            this.totalDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
            callbacks.onRest?.(this._cbPos.copy(this.pos));
            return;
          }
        } else {
          this.restTimer = 0;
        }
      }
    }

    // Record smooth luminous tracer ribbon points
    const lastPt = this.trailPoints[this.trailPoints.length - 1];
    if (!lastPt || lastPt.distanceToSquared(this.pos) > (this.isRolling ? 0.14 : 0.45)) {
      this.trailPoints.push(this.pos.clone());
      if (this.trailPoints.length > 260) this.trailPoints.shift();
    }
    this.totalDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
  }

  /**
   * Simulate a clean predictive flight arc (with slight natural uncertainty so skill still matters!)
   * for the 3D aim line & ground landing marker.
   */
  predictArc({ startPos, club, aimDirX, aimDirZ, power, shotShape, loftBias, lie, weatherState }) {
    const pts = [];
    const pos = this._predPos.copy(startPos);
    const prevPos = this._predPrevPos;
    const vel = this._predVel;
    const lieInfo = LIE_PARAMS[lie] || LIE_PARAMS.fairway;

    if (club.putter) {
      // Stimpmeter-matched putting aim line along real DGM1 green/fringe contours (parity with step())
      const speed = Math.pow(Math.max(0.05, power), 1.32) * club.launchSpeed;
      const launchCos = Math.cos(THREE.MathUtils.degToRad(club.loftDeg));
      vel.set(aimDirX * speed * launchCos, 0, aimDirZ * speed * launchCos);
      const nrm = this._predNrm;
      const dt = 0.04;
      let rolledM = 0;
      for (let i = 0; i < 88; i++) {
        pts.push(new THREE.Vector3(pos.x, this.terrain.sampleTerrainHeight(pos.x, pos.z) + 0.06, pos.z));
        sampleTerrainNormal(this.terrain.sampleTerrainHeight, pos.x, pos.z, 0.32, nrm);
        const surf = classifyGolfSurface(pos.x, pos.z, null);
        const effLie = surf.lie === 'green' || surf.lie === 'fringe' ? surf.lie : 'green';
        const slopeGain = effLie === 'green' ? 1.55 : 1.15;
        vel.x += GRAVITY * nrm.y * nrm.x * slopeGain * dt;
        vel.z += GRAVITY * nrm.y * nrm.z * slopeGain * dt;
        const hSpd = Math.hypot(vel.x, vel.z);
        if (hSpd < 0.14 || rolledM > 22.0) break;
        const weatherRollFactor = computeRollWeatherFactor(weatherState, effLie);
        const lieP = LIE_PARAMS[effLie] || LIE_PARAMS.green;
        const decel = (lieP.rollDecel + computeBladeQuadDrag(effLie) * hSpd * hSpd) * weatherRollFactor;
        const sc = Math.max(0, (hSpd - decel * dt) / hSpd);
        vel.multiplyScalar(sc);
        pos.x += vel.x * dt;
        pos.z += vel.z * dt;
        rolledM += hSpd * sc * dt;
      }
      return { points: pts, landing: pts[pts.length - 1] || startPos.clone() };
    }

    const speed = club.launchSpeed * Math.max(0.12, power) * lieInfo.powerMul;
    const loftDeg = THREE.MathUtils.clamp(club.loftDeg + loftBias * 4.5 + (lie === 'bunker' ? 5.5 : 0), 6.5, 64);
    const loftRad = THREE.MathUtils.degToRad(loftDeg);

    vel.set(
      aimDirX * speed * Math.cos(loftRad),
      speed * Math.sin(loftRad),
      aimDirZ * speed * Math.cos(loftRad)
    );
    const omega = this._predOmega;
    buildLaunchSpinVector(club, power, lieInfo.spinMul, shotShape, 0, loftBias, aimDirX, aimDirZ, loftRad, omega);

    // Seasonal air-density parity with step() + 30% subtle wind hint so reading live Bremen wind stays rewarding!
    const airDensity = computeAirDensity(weatherState);
    const windVec = weatherState?.windVector || this._defaultWindVec;
    const hintWindMs = ((weatherState?.weather?.wind_speed_10m ?? 8) / 3.6) * 0.3;
    const k1v = this._predK1v;
    const k2v = this._predK2v;
    const tmpV = this._predTmpV;
    const dt = 0.045;

    let gy = this.terrain.sampleTerrainHeight(pos.x, pos.z);
    pts.push(pos.clone());

    for (let i = 0; i < 160; i++) {
      prevPos.copy(pos);
      const prevAbove = pos.y - BALL_RADIUS - gy;
      const heightAbove = Math.max(0, prevAbove);

      // Midpoint RK2 matching step() aerodynamics, air density & viscous spin decay
      computeAirAcceleration(vel, omega, heightAbove, windVec, hintWindMs, k1v, airDensity);
      tmpV.copy(vel).addScaledVector(k1v, dt * 0.5);
      computeAirAcceleration(tmpV, omega, Math.max(0, heightAbove + vel.y * dt * 0.5), windVec, hintWindMs, k2v, airDensity);

      pos.addScaledVector(tmpV, dt);
      vel.addScaledVector(k2v, dt);
      applyAerodynamicSpinDecay(omega, vel, heightAbove, windVec, hintWindMs, airDensity, dt);

      gy = this.terrain.sampleTerrainHeight(pos.x, pos.z);
      const curAbove = pos.y - BALL_RADIUS - gy;
      if (i >= 1 && curAbove <= 0.02) {
        const frac = THREE.MathUtils.clamp(prevAbove / Math.max(1e-5, prevAbove - curAbove), 0, 1);
        pos.lerpVectors(prevPos, pos, frac);
        pos.y = this.terrain.sampleTerrainHeight(pos.x, pos.z) + 0.05;
        pts.push(pos.clone());
        break;
      }
      pts.push(pos.clone());
    }
    return { points: pts, landing: pts[pts.length - 1] || startPos.clone() };
  }
}
