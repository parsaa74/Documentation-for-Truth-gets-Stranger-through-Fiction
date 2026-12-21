import * as THREE from 'three/webgpu';
import { classifyGolfSurface } from './courseData.js';

// Regulation USGA / R&A golf ball physical constants (SI units)
const BALL_MASS = 0.04593; // kg
const BALL_RADIUS = 0.02135; // m (42.7 mm diameter)
const BALL_AREA = Math.PI * BALL_RADIUS * BALL_RADIUS; // m^2
const AIR_DENSITY = 1.225; // kg/m^3 (sea-level Bremen)
const GRAVITY = 9.80665; // m/s^2
const CUP_RADIUS = 0.054; // m (108 mm regulation golf hole)

// Surface lie & impact parameters (calibrated to Haake/Penner real turf physics & TrackMan rollout!)
export const LIE_PARAMS = {
  tee: { label: 'Tee', powerMul: 1.0, spinMul: 1.0, bounce: 0.30, rollDecel: 2.35, checkMul: 0.9 },
  fairway: { label: 'Fairway', powerMul: 0.99, spinMul: 0.98, bounce: 0.29, rollDecel: 2.30, checkMul: 0.95 },
  green: { label: 'Green', powerMul: 1.0, spinMul: 1.0, bounce: 0.25, rollDecel: 0.82, checkMul: 1.25 },
  fringe: { label: 'Fringe', powerMul: 0.97, spinMul: 0.92, bounce: 0.24, rollDecel: 1.85, checkMul: 0.85 },
  rough: { label: 'Rough', powerMul: 0.82, spinMul: 0.56, bounce: 0.14, rollDecel: 5.4, checkMul: 0.40 },
  bunker: { label: 'Sand Bunker', powerMul: 0.70, spinMul: 0.88, bounce: 0.04, rollDecel: 12.0, checkMul: 0.30 },
};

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
  // Logarithmic atmospheric boundary-layer wind shear (calmer near turf, full gusts at apex!)
  const hClamped = Math.max(0.3, heightAboveGround);
  const windShear = 0.42 + 0.58 * Math.pow(Math.min(3.0, hClamped / 10.0), 0.22);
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

  // Dimpled golf ball drag & Magnus lift coefficients (Bearman & Harvey / Quintavalla fit)
  const cd = 0.21 + 0.23 * Math.min(0.45, spinRatio) + (speed < 28 ? 0.055 * (1 - speed / 28) : 0);
  const cl = 0.295 * (1 - Math.exp(-4.6 * spinRatio));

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
    this.restTimer = 0;
    this._sprayTimer = 0;
    this._rollAxis = new THREE.Vector3();
    this._dq = new THREE.Quaternion();

    // Shot telemetry (TrackMan-style live readout)
    this.shotStart = new THREE.Vector3();
    this.firstBouncePos = null;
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
    this.restTimer = 0;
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
    // Right-hand perpendicular vector in XZ plane
    const rightX = -dirZ;
    const rightZ = dirX;

    this.shotStart.copy(this.pos);
    this.firstBouncePos = null;
    this.carryDist = 0;
    this.totalDist = 0;
    this.apexHeight = 0;
    this.bounceCount = 0;
    this.flightTime = 0;
    this.holed = false;
    this.inWater = false;
    this.restTimer = 0;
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

    // 3D spin vector: backspin spins around right-hand horizontal axis (+rightX, 0, +rightZ) -> omega x v points UP!
    // Check sign: right = (-dirZ, 0, dirX); right x dir = (0, dirZ*dirZ + dirX*dirX, 0) = (0, +1, 0) UP!
    const backspinRpm = club.backspinRpm * Math.max(0.35, power) * lieInfo.spinMul * (1 + loftBias * 0.18);
    // Positive sidespin (slice/fade -> curves right) spins around -Y axis: (0,-1,0) x (dirX,0,dirZ) = (-dirZ, 0, dirX) = +right!
    const sidespinRpm = (shotShape * 1150 + accuracyOffset * 1850) * Math.max(0.35, power) * (club.loftDeg < 28 ? 1.15 : 0.72);

    const backRadS = (backspinRpm * Math.PI * 2) / 60;
    const sideRadS = (sidespinRpm * Math.PI * 2) / 60;
    this.omega.set(rightX * backRadS, -sideRadS, rightZ * backRadS);

    this.isRolling = false;
    this.active = true;
    this.launchSpeedMs = speed;
    this.launchSpinRpm = Math.round(backspinRpm);
  }

  /**
   * Advance ball physics using high-precision 240 Hz sub-stepping with full aerodynamics,
   * real Bremen wind, DGM1 slope breaks, tree/building collisions, ponds, and cup capture.
   */
  step(delta, weatherState, activeHole, pinXZ, callbacks = {}) {
    if (!this.active) return;

    const windVec = weatherState.windVector;
    const windMs = (weatherState.weather.wind_speed_10m || 8) / 3.6;
    const wetness = weatherState.wetness || 0;
    const snowCover = weatherState.snowCover || 0;
    const tempC = weatherState.weather?.temperature_2m ?? 15;
    // Ideal-gas seasonal air density (cold freezing winter air is ~6-8% denser than warm summer air!)
    const airDensity = AIR_DENSITY * (288.15 / Math.max(250, 273.15 + tempC));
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
        this.omega.multiplyScalar(Math.exp(-0.08 * dt));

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
        // True DGM1 Slope-Break + Grass-Blade Resistance Rolling Physics!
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

        // Wet Bremen grass or winter snow cover slows rollout + quadratic blade drag!
        const wetFactor = 1.0 + wetness * (surf.lie === 'green' ? 0.34 : 0.45) + snowCover * (surf.lie === 'green' ? 0.45 : 0.72);
        const hSpeed = Math.hypot(this.vel.x, this.vel.z);
        const bladeQuadDrag =
          surf.lie === 'rough' ? 0.14 : surf.lie === 'fairway' ? 0.035 : surf.lie === 'bunker' ? 0.42 : 0.008;
        const decel = (lieP.rollDecel + bladeQuadDrag * hSpeed * hSpeed) * wetFactor;
        if (hSpeed > 0.001) {
          const drop = Math.min(hSpeed, decel * dt);
          const scale = (hSpeed - drop) / hSpeed;
          this.vel.x *= scale;
          this.vel.z *= scale;
        }
        // Subtle live crosswind influence on slick putting greens in strong gusts
        if (surf.lie === 'green' && windMs > 5.5 && hSpeed > 0.15) {
          this.vel.x += windVec.x * (windMs - 5.0) * 0.015 * dt;
          this.vel.z += windVec.y * (windMs - 5.0) * 0.015 * dt;
        }

        this.pos.x += this.vel.x * dt;
        this.pos.z += this.vel.z * dt;
        const nextGround = this.terrain.sampleTerrainHeight(this.pos.x, this.pos.z);

        // Authentic turf nestling depth + tiny fast-roll grass chatter in thick rough/fairway
        const nestleScale =
          surf.lie === 'bunker' ? 0.56 : surf.lie === 'rough' ? 0.68 : surf.lie === 'fairway' ? 0.92 : 1.0;
        const chatterAmp = surf.lie === 'rough' ? 0.009 : surf.lie === 'fairway' ? 0.003 : 0;
        const chatter = chatterAmp * Math.min(1, hSpeed / 6) * Math.abs(Math.sin(this.flightTime * 42));
        this.pos.y = nextGround + BALL_RADIUS * nestleScale + chatter;
        this.vel.y = 0;

        // True no-slip rolling rotation: omega_roll = (n x v) / R -> ball physically tumbles across blades!
        if (hSpeed > 0.015) {
          this._rollAxis.set(
            this._nrm.y * this.vel.z - this._nrm.z * 0,
            this._nrm.z * this.vel.x - this._nrm.x * this.vel.z,
            this._nrm.x * 0 - this._nrm.y * this.vel.x
          );
          const axLen = this._rollAxis.length();
          if (axLen > 1e-4) {
            this._rollAxis.divideScalar(axLen);
            const angle = (hSpeed * dt) / BALL_RADIUS;
            this._dq.setFromAxisAngle(this._rollAxis, angle);
            this.quat.premultiply(this._dq).normalize();
          }
        }

        // Kick up fine grass flecks & morning dew spray when rolling briskly through turf!
        this._sprayTimer += dt;
        if (hSpeed > 2.4 && surf.lie !== 'green' && this._sprayTimer > 0.045) {
          this._sprayTimer = 0;
          callbacks.onGrassRoll?.(this.pos.clone(), this.vel.clone(), surf.lie, hSpeed);
        }
      }

      // Check real carved OSM water pond hazards!
      if (this.terrain.isInPond(this.pos.x, this.pos.z, -0.3)) {
        const gNow = this.terrain.sampleTerrainHeight(this.pos.x, this.pos.z);
        if (this.pos.y <= gNow + 0.38) {
          this.inWater = true;
          this.active = false;
          this.totalDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
          callbacks.onWaterHazard?.(this.pos.clone());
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
          this.firstBouncePos = this.pos.clone();
          this.carryDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
        }
        this.bounceCount++;

        sampleTerrainNormal(this.terrain.sampleTerrainHeight, this.pos.x, this.pos.z, 0.35, this._nrm);
        const vn = this.vel.dot(this._nrm);
        if (vn < 0) {
          const impactVn = Math.abs(vn);
          const wetSoft = 1 - wetness * 0.28;
          // Turf yields plastically at high impact speed (Penner/Haake model: never bounces higher than impact!)
          const e = (lieP.bounce * wetSoft) / (1 + 0.022 * impactVn);

          // Tangential component (vn * n already removed!)
          const tx = this.vel.x - vn * this._nrm.x;
          const ty = this.vel.y - vn * this._nrm.y;
          const tz = this.vel.z - vn * this._nrm.z;
          const tSpeed = Math.hypot(tx, tz);

          // Bottom-of-ball slip velocity from spin = omega x (-R * n); friction OPPOSES slip (-v_spin)!
          const slipX = (this.omega.y * -this._nrm.z - this.omega.z * -this._nrm.y) * BALL_RADIUS;
          const slipZ = (this.omega.x * -this._nrm.y - this.omega.y * -this._nrm.x) * BALL_RADIUS;
          const tangRetain =
            surf.lie === 'bunker' ? 0.16 : surf.lie === 'rough' ? 0.42 : surf.lie === 'green' ? 0.54 : 0.64;

          // Correct post-bounce velocity = tangential_after + (-e * vn) * normal (strictly dissipative!)
          const reboundN = -e * vn; // positive scalar since vn < 0
          const checkK = 0.36 * lieP.checkMul;
          this.vel.x = tx * tangRetain - slipX * checkK + reboundN * this._nrm.x;
          this.vel.y = Math.max(0, ty * tangRetain + reboundN * this._nrm.y);
          this.vel.z = tz * tangRetain - slipZ * checkK + reboundN * this._nrm.z;

          // Damp spin significantly on each turf impact (transferring spin into check/roll)
          this.omega.multiplyScalar(surf.lie === 'green' ? 0.35 : 0.24);

          if (impactVn > 2.2) {
            callbacks.onBounce?.(this.pos.clone(), surf.lie, impactVn);
          }

          // Transition cleanly into smooth rolling once vertical rebound is small (or plugged in sand/rough)
          if (
            this.vel.y < 0.72 ||
            (surf.lie === 'bunker' && this.vel.y < 1.6) ||
            (surf.lie === 'rough' && this.vel.y < 1.15) ||
            (tSpeed < 1.0 && this.vel.y < 0.95)
          ) {
            this.isRolling = true;
            this.vel.y = 0;
          }
        }
      }

      // Regulation Cup Capture & Lip-Out Check!
      if (pinXZ && !this.holed) {
        const dxPin = this.pos.x - pinXZ[0];
        const dzPin = this.pos.z - pinXZ[1];
        const distPin = Math.hypot(dxPin, dzPin);
        const hSpd = Math.hypot(this.vel.x, this.vel.z);
        const nearGround = this.pos.y - curGround < 0.14;

        if (nearGround && distPin < CUP_RADIUS * 1.15) {
          // Generous realistic center-cup capture up to ~2.2 m/s; lip-out deflection if screaming too fast!
          const maxCaptureSpeed = 2.35 * (1 - (distPin / (CUP_RADIUS * 1.3)) * 0.42);
          if (hSpd <= maxCaptureSpeed) {
            this.holed = true;
            this.active = false;
            this.pos.set(pinXZ[0], curGround - 0.04, pinXZ[1]);
            this.vel.set(0, 0, 0);
            this.totalDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
            callbacks.onCupDrop?.(this.pos.clone());
            return;
          } else if (distPin < CUP_RADIUS * 0.95 && hSpd < 4.5) {
            // Dramatic lip-out deflection!
            const perpX = -dzPin / Math.max(0.005, distPin);
            const perpZ = dxPin / Math.max(0.005, distPin);
            this.vel.x = this.vel.x * 0.62 + perpX * 0.45;
            this.vel.z = this.vel.z * 0.62 + perpZ * 0.45;
            callbacks.onLipOut?.(this.pos.clone());
          }
        }
      }

      // Check ball come to rest
      if (this.isRolling) {
        const hSpd = Math.hypot(this.vel.x, this.vel.z);
        if (hSpd < 0.075) {
          this.restTimer += dt;
          if (this.restTimer > 0.24) {
            this.vel.set(0, 0, 0);
            this.active = false;
            this._treeBrushed = false;
            this.totalDist = Math.hypot(this.pos.x - this.shotStart.x, this.pos.z - this.shotStart.z);
            callbacks.onRest?.(this.pos.clone());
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
    const pos = startPos.clone();
    const lieInfo = LIE_PARAMS[lie] || LIE_PARAMS.fairway;

    if (club.putter) {
      // Short putting aim line along the real green slope (first ~14 m)
      const speed = Math.pow(Math.max(0.1, power), 1.32) * club.launchSpeed;
      const vel = new THREE.Vector3(aimDirX * speed, 0, aimDirZ * speed);
      const nrm = new THREE.Vector3();
      const dt = 0.04;
      for (let i = 0; i < 42; i++) {
        pts.push(pos.clone().setY(this.terrain.sampleTerrainHeight(pos.x, pos.z) + 0.06));
        sampleTerrainNormal(this.terrain.sampleTerrainHeight, pos.x, pos.z, 0.35, nrm);
        vel.x += GRAVITY * nrm.y * nrm.x * 1.55 * dt;
        vel.z += GRAVITY * nrm.y * nrm.z * 1.55 * dt;
        const hSpd = Math.hypot(vel.x, vel.z);
        const wetF = 1 + (weatherState?.wetness || 0) * 0.34;
        if (hSpd < 0.18) break;
        const sc = Math.max(0, (hSpd - LIE_PARAMS.green.rollDecel * wetF * dt) / hSpd);
        vel.multiplyScalar(sc);
        pos.x += vel.x * dt;
        pos.z += vel.z * dt;
      }
      return { points: pts, landing: pts[pts.length - 1] || startPos.clone() };
    }

    const speed = club.launchSpeed * Math.max(0.15, power) * lieInfo.powerMul;
    const loftDeg = THREE.MathUtils.clamp(club.loftDeg + loftBias * 4.5 + (lie === 'bunker' ? 5.5 : 0), 6.5, 64);
    const loftRad = THREE.MathUtils.degToRad(loftDeg);
    const rightX = -aimDirZ;
    const rightZ = aimDirX;

    const vel = new THREE.Vector3(
      aimDirX * speed * Math.cos(loftRad),
      speed * Math.sin(loftRad),
      aimDirZ * speed * Math.cos(loftRad)
    );
    const backRadS = ((club.backspinRpm * Math.max(0.35, power) * lieInfo.spinMul * (1 + loftBias * 0.18)) * Math.PI * 2) / 60;
    const sideRadS = ((shotShape * 1150 * Math.max(0.35, power) * (club.loftDeg < 28 ? 1.15 : 0.72)) * Math.PI * 2) / 60;
    const omega = new THREE.Vector3(rightX * backRadS, -sideRadS, rightZ * backRadS);

    // Show calm-air baseline arc (+30% subtle wind hint so reading live Bremen wind stays rewarding!)
    const windVec = weatherState?.windVector || new THREE.Vector2(1, 0);
    const hintWindMs = ((weatherState?.weather?.wind_speed_10m || 8) / 3.6) * 0.3;
    const acc = new THREE.Vector3();
    const dt = 0.045;

    for (let i = 0; i < 160; i++) {
      pts.push(pos.clone());
      const gy = this.terrain.sampleTerrainHeight(pos.x, pos.z);
      if (i > 2 && pos.y <= gy + 0.04) {
        pos.y = gy + 0.05;
        pts[pts.length - 1].copy(pos);
        break;
      }
      computeAirAcceleration(vel, omega, Math.max(0.2, pos.y - gy), windVec, hintWindMs, acc);
      vel.addScaledVector(acc, dt);
      pos.addScaledVector(vel, dt);
      omega.multiplyScalar(Math.exp(-0.08 * dt));
    }
    return { points: pts, landing: pts[pts.length - 1] || startPos.clone() };
  }
}
