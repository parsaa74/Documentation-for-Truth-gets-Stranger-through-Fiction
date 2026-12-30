import * as THREE from 'three/webgpu';

/**
 * Biomechanical Human Walking & Jogging Kinematics for Galopprennbahn Bremen NPCs.
 *
 * Calibrated directly against the MakeHuman / MPFB2 skinned rigs (`assets/models/npcs/npc_*.glb`):
 *  - Right-handed Y-up MakeHuman skeleton (`+Z` forward at yaw=0, `+Y` up, `+X` character-left)
 *  - Exact empirically measured clip cycles:
 *      Walk clip = 1.200 s (~1.02 m/s nominal stance speed at statureScale = 1.0)
 *      Run  clip = 0.733 s (~2.75 m/s nominal stance + flight speed at statureScale = 1.0)
 *      At clip frac = 0.00 (phase = 0):     Left heel strike, left hip forward, right arm forward
 *      At clip frac = 0.25 (phase = PI/2):  Left mid-stance / right mid-swing (right swing hip drops)
 *      At clip frac = 0.50 (phase = PI):    Right heel strike, right hip forward, left arm forward
 *      At clip frac = 0.75 (phase = 3PI/2): Right mid-stance / left mid-swing (left swing hip drops)
 *
 * Strictly zero heap allocations per frame. Layers cleanly AFTER `AnimationMixer.update(dt)`
 * alongside `applyLivingNpcPosture()` from `src/world/npcBehavior.js`.
 */

const TWO_PI = Math.PI * 2.0;

/** Empirically calibrated reference speeds & durations of `npc_*.glb` at statureScale = 1.0. */
export const NPC_GAIT_REF = Object.freeze({
  WALK_CLIP_DURATION: 1.200,
  RUN_CLIP_DURATION: 0.733,
  NATURAL_WALK_SPEED: 1.02, // m/s average foot stance velocity across all 5 NPC GLBs
  NATURAL_RUN_SPEED: 2.75,  // m/s calibrated stance + flight running velocity
});

export const DEFAULT_GAIT_STYLE_ID = 'brisk_purposeful';

/**
 * Five biomechanically individualized walking & jogging profiles.
 * Every angle is in radians; every speed is in m/s.
 */
export const GAIT_STYLES = Object.freeze({
  brisk_purposeful: Object.freeze({
    id: 'brisk_purposeful',
    label: 'Brisk Purposeful Stride',
    cadenceBias: 1.04,         // Crisp energetic step frequency (+4% within zero-skate envelope)
    walkFullSpeed: 0.56,       // Speed at which Walk weight reaches 1.0 (crisp departure)
    runBlendStart: 1.78,       // Walk -> Run crossfade start (m/s)
    runBlendEnd: 3.15,         // Full Run speed (m/s)
    minWalkTimeScale: 0.68,
    maxWalkTimeScale: 1.68,
    minRunTimeScale: 0.72,
    maxRunTimeScale: 1.48,
    idleTimeScale: 0.98,
    startStepBoost: 0.22,      // Crisp first-step launch authority
    stopSettleGain: 1.00,      // Weighted braking lean & recovery
    stopOmega: 6.0,            // Critically-damped stop-settle natural frequency (rad/s)
    pelvisListWalk: 0.022,     // Controlled Trendelenburg hip drop on swing side
    pelvisListRun: 0.032,
    pelvisYawWalk: 0.044,      // Crisp transverse pelvic drive
    pelvisYawRun: 0.068,
    thoraxCounterWalk: 0.062,  // Strong contralateral shoulder-vs-hip counter-rotation
    thoraxCounterRun: 0.095,
    spineListCounter: 0.64,    // Upper spine counter-list keeps shoulders poised
    clavicleDriveWalk: 0.014,
    clavicleDriveRun: 0.022,
    walkForwardLean: 0.052,    // Upright-forward purposeful carriage (~3.0 deg)
    runForwardLean: 0.140,
    slopeLeanUpGain: 0.20,     // Complementary uphill drive (layered with applyLivingNpcPosture)
    slopeLeanDownGain: 0.10,   // Subtle downhill control
    downhillKneeSoft: 0.022,   // Balanced eccentric downhill knee cushioning
    stanceWidthAbduct: 0.000,  // Standard athletic stance width
    armSwingWalk: 0.078,       // Energetic contralateral arm swing (strictly faded to 0 in Run!)
    armAsymmetry: 0.08,        // Subtle natural left/right handedness asymmetry
    elbowFlexWalk: 0.078,      // Crisp athletic elbow carriage while walking
    elbowSwingFlex: 0.065,     // Additional flexion on forward arm swing
    armAdductWalk: 0.016,
    leadArmFactorL: 1.00,
    leadArmFactorR: 1.00,
    leadUpperPitchL: 0.000,
    leadUpperPitchR: 0.000,
    leadElbowFlexL: 0.000,
    leadElbowFlexR: 0.000,
    leadAbductL: 0.000,
    leadAbductR: 0.000,
    vorPitchComp: 0.76,        // Vestibulo-ocular horizon counter-pitch
    vorRollComp: 0.74,         // Interpupillary horizon roll stabilization
    vorYawComp: 0.78,          // Head counter-yaw against thoracic twist
    headBobAmp: 0.010,         // Double-frequency VOR vertical-bob compensation
    headPitchBias: -0.008,     // Alert forward horizon gaze
    headGlanceDownWave: 0.000,
    ankleSlopeGain: 0.78,      // Uphill dorsiflexion / downhill plantarflexion
  }),

  measured_elder: Object.freeze({
    id: 'measured_elder',
    label: 'Measured Grounded Elder (Hannes)',
    cadenceBias: 0.93,         // Unhurried, grounded Bremen groundskeeper cadence
    walkFullSpeed: 0.68,
    runBlendStart: 2.05,
    runBlendEnd: 3.50,
    minWalkTimeScale: 0.58,
    maxWalkTimeScale: 1.48,
    minRunTimeScale: 0.68,
    maxRunTimeScale: 1.35,
    idleTimeScale: 0.88,
    startStepBoost: 0.14,
    stopSettleGain: 1.24,      // Slightly heavier momentum settle when halting
    stopOmega: 4.8,
    pelvisListWalk: 0.036,     // Pronounced heavier lateral hip weight transfer
    pelvisListRun: 0.042,
    pelvisYawWalk: 0.030,      // Calmer transverse hip twist
    pelvisYawRun: 0.048,
    thoraxCounterWalk: 0.042,  // Grounded, restrained upper-back counter-rotation
    thoraxCounterRun: 0.068,
    spineListCounter: 0.48,    // Subtle upper-torso weight-shift sway with each step
    clavicleDriveWalk: 0.008,
    clavicleDriveRun: 0.014,
    walkForwardLean: 0.066,    // Slightly seasoned forward-pitched thoracic posture (~3.8 deg)
    runForwardLean: 0.125,
    slopeLeanUpGain: 0.16,
    slopeLeanDownGain: 0.16,   // Careful braced downhill posture
    downhillKneeSoft: 0.032,
    stanceWidthAbduct: 0.034,  // Wider grounded base of support (~2 deg outward thigh + level sole)
    armSwingWalk: 0.036,       // Calm, understated arm swing
    armAsymmetry: 0.11,
    elbowFlexWalk: 0.056,      // Relaxed slightly heavier elbow hang
    elbowSwingFlex: 0.030,
    armAdductWalk: -0.018,     // Slight outward arm clearance around field jacket
    leadArmFactorL: 1.00,
    leadArmFactorR: 1.00,
    leadUpperPitchL: 0.000,
    leadUpperPitchR: 0.000,
    leadElbowFlexL: 0.000,
    leadElbowFlexR: 0.000,
    leadAbductL: 0.000,
    leadAbductR: 0.000,
    vorPitchComp: 0.78,
    vorRollComp: 0.64,
    vorYawComp: 0.74,
    headBobAmp: 0.012,
    headPitchBias: 0.016,      // Calm grounded look slightly ahead on the turf
    headGlanceDownWave: 0.008,
    ankleSlopeGain: 0.86,      // Full-sole terrain compliance
  }),

  unhurried_stroll: Object.freeze({
    id: 'unhurried_stroll',
    label: 'Unhurried Park Stroll (Maren / Visitor)',
    cadenceBias: 0.95,         // Easygoing gallery / park promenade rhythm
    walkFullSpeed: 0.72,
    runBlendStart: 1.95,
    runBlendEnd: 3.40,
    minWalkTimeScale: 0.60,
    maxWalkTimeScale: 1.54,
    minRunTimeScale: 0.70,
    maxRunTimeScale: 1.40,
    idleTimeScale: 0.92,
    startStepBoost: 0.15,
    stopSettleGain: 0.86,      // Cushioned graceful deceleration
    stopOmega: 5.4,
    pelvisListWalk: 0.032,     // Relaxed fluid hip sway
    pelvisListRun: 0.038,
    pelvisYawWalk: 0.050,      // Easy gliding pelvic stride rotation
    pelvisYawRun: 0.068,
    thoraxCounterWalk: 0.054,  // Smooth poised upper-body counter-twist
    thoraxCounterRun: 0.082,
    spineListCounter: 0.74,    // Poised ribcage counter-balances hip sway gracefully
    clavicleDriveWalk: 0.010,
    clavicleDriveRun: 0.018,
    walkForwardLean: 0.024,    // Tall, open-chest contemplative upright carriage (~1.4 deg)
    runForwardLean: 0.118,
    slopeLeanUpGain: 0.14,
    slopeLeanDownGain: 0.09,
    downhillKneeSoft: 0.020,
    stanceWidthAbduct: -0.008, // Slightly narrower graceful promenade track
    armSwingWalk: 0.048,       // Soft loose pendulum arm swing
    armAsymmetry: 0.13,
    elbowFlexWalk: 0.030,      // Soft relaxed almost-straight elbow hang
    elbowSwingFlex: 0.034,
    armAdductWalk: 0.014,
    leadArmFactorL: 1.00,
    leadArmFactorR: 1.00,
    leadUpperPitchL: 0.000,
    leadUpperPitchR: 0.000,
    leadElbowFlexL: 0.000,
    leadElbowFlexR: 0.000,
    leadAbductL: 0.000,
    leadAbductR: 0.000,
    vorPitchComp: 0.64,
    vorRollComp: 0.78,
    vorYawComp: 0.76,
    headBobAmp: 0.022,         // Gentle contemplative walking head bob
    headPitchBias: -0.014,     // Open horizon / meadow appreciation
    headGlanceDownWave: 0.006,
    ankleSlopeGain: 0.76,
  }),

  dog_walker: Object.freeze({
    id: 'dog_walker',
    label: 'Casual Dog Walker (Left-Side Bei-Fuß Lead)',
    cadenceBias: 0.98,         // Attentive companion-paced cadence
    walkFullSpeed: 0.62,
    runBlendStart: 1.90,
    runBlendEnd: 3.30,
    minWalkTimeScale: 0.62,
    maxWalkTimeScale: 1.58,
    minRunTimeScale: 0.70,
    maxRunTimeScale: 1.42,
    idleTimeScale: 0.94,
    startStepBoost: 0.18,
    stopSettleGain: 1.06,      // Responsive stop when dog pauses to sniff
    stopOmega: 5.8,
    pelvisListWalk: 0.025,
    pelvisListRun: 0.034,
    pelvisYawWalk: 0.038,
    pelvisYawRun: 0.060,
    thoraxCounterWalk: 0.044,  // Slightly quieter upper twist while holding lead
    thoraxCounterRun: 0.078,
    spineListCounter: 0.60,
    clavicleDriveWalk: 0.010,
    clavicleDriveRun: 0.018,
    walkForwardLean: 0.038,
    runForwardLean: 0.128,
    slopeLeanUpGain: 0.17,
    slopeLeanDownGain: 0.13,
    downhillKneeSoft: 0.026,
    stanceWidthAbduct: 0.016,  // Slightly braced walking stance against casual lead tug
    armSwingWalk: 0.060,
    armAsymmetry: 0.09,
    elbowFlexWalk: 0.052,
    elbowSwingFlex: 0.045,
    armAdductWalk: 0.008,
    // German Shepherd walks on handler's left (+X in MakeHuman): left arm steadier on slack lead,
    // right free arm swings naturally for balance! Strictly fades to 0 in Run & yields to talking.
    leadArmFactorL: 0.28,
    leadArmFactorR: 1.14,
    leadUpperPitchL: 0.095,    // Gentle forward reach on left arm holding casual lead
    leadUpperPitchR: 0.000,
    leadElbowFlexL: 0.225,     // Relaxed ~13 deg additional left elbow carriage
    leadElbowFlexR: 0.000,
    leadAbductL: 0.042,        // Slight outward clearance beside left hip
    leadAbductR: 0.000,
    vorPitchComp: 0.72,
    vorRollComp: 0.72,
    vorYawComp: 0.74,
    headBobAmp: 0.013,
    headPitchBias: 0.058,      // Natural attentive glance-down compliance (~3.3 deg)
    headGlanceDownWave: 0.026, // Gentle periodic check-in toward the Shepherd ahead-left
    ankleSlopeGain: 0.80,
  }),

  athletic_jogger: Object.freeze({
    id: 'athletic_jogger',
    label: 'Athletic Track Jogger',
    cadenceBias: 1.06,         // Crisp high-energy recovery & running cadence
    walkFullSpeed: 0.50,       // Immediate athletic transition out of Idle
    runBlendStart: 1.60,       // Smooth early jog entry
    runBlendEnd: 2.85,         // Full athletic Run clip engagement
    minWalkTimeScale: 0.72,
    maxWalkTimeScale: 1.76,
    minRunTimeScale: 0.78,
    maxRunTimeScale: 1.56,
    idleTimeScale: 1.04,       // Slightly livelier active-recovery breathing tempo
    startStepBoost: 0.28,      // Snappy athletic launch impulse
    stopSettleGain: 1.18,      // Crisp braking deceleration follow-through
    stopOmega: 6.6,
    pelvisListWalk: 0.026,
    pelvisListRun: 0.040,      // Springy high-energy pelvic drive
    pelvisYawWalk: 0.048,
    pelvisYawRun: 0.082,       // Pronounced athletic hip drive
    thoraxCounterWalk: 0.070,
    thoraxCounterRun: 0.128,   // Pronounced contralateral thoracic counter-rotation
    spineListCounter: 0.68,
    clavicleDriveWalk: 0.016,
    clavicleDriveRun: 0.028,   // Rhythmic upper-shoulder running drive
    walkForwardLean: 0.060,    // Athletic recovery walk lean
    runForwardLean: 0.165,     // High-energy running forward drive (~9.5 deg)
    slopeLeanUpGain: 0.26,     // Aggressive uphill drive lean
    slopeLeanDownGain: 0.12,
    downhillKneeSoft: 0.028,
    stanceWidthAbduct: 0.000,
    armSwingWalk: 0.086,       // Energetic walk/cooldown arms (strictly 0.0 during Run!)
    armAsymmetry: 0.07,
    elbowFlexWalk: 0.112,      // Athletic bent-elbow walk recovery carriage (0.0 in Run!)
    elbowSwingFlex: 0.078,
    armAdductWalk: 0.020,
    leadArmFactorL: 1.00,
    leadArmFactorR: 1.00,
    leadUpperPitchL: 0.000,
    leadUpperPitchR: 0.000,
    leadElbowFlexL: 0.000,
    leadElbowFlexR: 0.000,
    leadAbductL: 0.000,
    leadAbductR: 0.000,
    vorPitchComp: 0.86,        // High-gain athletic gaze stabilization
    vorRollComp: 0.82,
    vorYawComp: 0.84,
    headBobAmp: 0.008,         // Tightly stabilized head glide over springy stride
    headPitchBias: -0.015,     // Focused forward track gaze
    headGlanceDownWave: 0.000,
    ankleSlopeGain: 0.84,      // Responsive toe-clearance & forefoot slope compliance
  }),
});

// Pre-allocated zero-GC scratch vectors, quaternions & fallback structs
const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3();
const _left = new THREE.Vector3(); // MakeHuman character LEFT (+X at yaw=0): _up x _fwd
const _parentQ = new THREE.Quaternion();
const _parentInvQ = new THREE.Quaternion();
const _localAxis = new THREE.Vector3();
const _deltaQ = new THREE.Quaternion();
const _emptyCtx = Object.freeze({});
const _defaultMixerOut = {
  wIdle: 1,
  wWalk: 0,
  wRun: 0,
  wMove: 0,
  runMix: 0,
  walkTimeScale: 1,
  runTimeScale: 1,
  idleTimeScale: 1,
  stopSettle: 0,
  startBoost: 0,
  smoothSpeed: 0,
  smoothAccel: 0,
  strideLength: 1.224,
  cadenceSpm: 0,
  walkDur: NPC_GAIT_REF.WALK_CLIP_DURATION,
  runDur: NPC_GAIT_REF.RUN_CLIP_DURATION,
  styleId: DEFAULT_GAIT_STYLE_ID,
};

function wrapAngle2Pi(angle) {
  let a = angle % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a;
}

function shortestAngleDiff(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function clampStature(rawStature) {
  if (!Number.isFinite(rawStature) || rawStature <= 0.1) return 1.0;
  return THREE.MathUtils.clamp(rawStature, 0.75, 1.35);
}

/** Resolve any style key safely to a frozen `GAIT_STYLES` profile (zero allocations). */
export function resolveGaitStyle(styleId) {
  if (typeof styleId === 'string' && GAIT_STYLES[styleId]) {
    return GAIT_STYLES[styleId];
  }
  return GAIT_STYLES[DEFAULT_GAIT_STYLE_ID];
}

/**
 * Apply an exact world-space incremental rotation onto a MakeHuman bone with zero heap allocations.
 * Updates only the ancestor world-matrix chain (O(depth), zero child-subtree traversal) and
 * renormalizes the local quaternion to guarantee zero floating-point drift.
 */
function addWorldBoneRot(bone, worldAxis, angle) {
  if (!bone || !bone.parent || !Number.isFinite(angle) || Math.abs(angle) < 1e-4) return;
  bone.parent.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_parentQ);
  _parentInvQ.copy(_parentQ).invert();
  _localAxis.copy(worldAxis).applyQuaternion(_parentInvQ).normalize();
  _deltaQ.setFromAxisAngle(_localAxis, angle);
  bone.quaternion.premultiply(_deltaQ).normalize();
  bone.updateMatrix();
  bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
}

/**
 * Compute leg-length-calibrated (`agent.statureScale`), zero-foot-skating AnimationMixer
 * weights (`wIdle`, `wWalk`, `wRun`), phase-matched playback rates (`walkTimeScale`,
 * `runTimeScale`), crisp start-step acceleration boost, and critically-damped `stopSettle`.
 *
 * Strictly zero-GC when caller supplies a reusable `out` object.
 *
 * @param {object} agent - Skinned NPC agent (`statureScale`, optional `actions.Walk`/`Run`)
 * @param {number} speed - Instantaneous horizontal ground speed (m/s)
 * @param {number} dt - Frame delta time (seconds)
 * @param {string} [styleId] - Key of `GAIT_STYLES`
 * @param {object} [out] - Reusable output struct mutated in-place
 * @returns {object} `out`
 */
export function computeGaitMixerParams(agent, speed, dt, styleId = DEFAULT_GAIT_STYLE_ID, out = _defaultMixerOut) {
  const dst = out || _defaultMixerOut;
  const style = resolveGaitStyle(styleId || agent?._gaitStyleId);
  const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.1);
  const rawSpeed = THREE.MathUtils.clamp(Number.isFinite(speed) ? speed : 0, 0, 12.0);
  const stature = clampStature(agent?.statureScale);

  // Dynamic clip durations from live AnimationActions when present, else empirically measured GLB durations
  const walkClip = agent?.actions?.Walk?.getClip?.();
  const runClip = agent?.actions?.Run?.getClip?.();
  const walkDur = (walkClip && Number.isFinite(walkClip.duration) && walkClip.duration > 0.1)
    ? walkClip.duration
    : NPC_GAIT_REF.WALK_CLIP_DURATION;
  const runDur = (runClip && Number.isFinite(runClip.duration) && runClip.duration > 0.1)
    ? runClip.duration
    : NPC_GAIT_REF.RUN_CLIP_DURATION;

  // Initialize persistent zero-GC scalar kinematics state on agent
  let prevSmoothSpeed = rawSpeed;
  if (agent) {
    if (!Number.isFinite(agent._gaitSmoothSpeed)) {
      agent._gaitSmoothSpeed = Number.isFinite(agent.smoothSpeed) ? agent.smoothSpeed : rawSpeed;
    }
    if (!Number.isFinite(agent._gaitSmoothAccel)) agent._gaitSmoothAccel = 0;
    if (!Number.isFinite(agent._gaitStopSettle)) agent._gaitStopSettle = 0;
    if (!Number.isFinite(agent._gaitStopVel)) agent._gaitStopVel = 0;
    if (!Number.isFinite(agent._gaitStartBoost)) agent._gaitStartBoost = 0;
    prevSmoothSpeed = agent._gaitSmoothSpeed;
  }

  // Asymmetric speed filtering: snappy braking so stops lock crisply, smooth launch acceleration
  const speedRate = rawSpeed < prevSmoothSpeed ? 11.5 : 8.5;
  const smoothSpeed = safeDt > 0
    ? prevSmoothSpeed + (rawSpeed - prevSmoothSpeed) * (1.0 - Math.exp(-safeDt * speedRate))
    : rawSpeed;

  const instAccel = safeDt > 1e-4
    ? THREE.MathUtils.clamp((smoothSpeed - prevSmoothSpeed) / safeDt, -8.0, 8.0)
    : 0;
  const prevAccel = agent ? agent._gaitSmoothAccel : 0;
  const smoothAccel = safeDt > 0
    ? prevAccel + (instAccel - prevAccel) * (1.0 - Math.exp(-safeDt * 7.5))
    : prevAccel;

  // 1. Start-step acceleration boost: briskly engages first step when accelerating from rest
  //    so NPCs lift their foot immediately instead of sliding in 90% Idle!
  const accelPos = Math.max(0, smoothAccel);
  const lowSpeedGate = 1.0 - THREE.MathUtils.smoothstep(smoothSpeed, 0.35, 1.15);
  const rawStartBoost = THREE.MathUtils.clamp(accelPos * 0.55, 0, 1) * lowSpeedGate * THREE.MathUtils.smoothstep(rawSpeed, 0.03, 0.20);
  const prevStartBoost = agent ? agent._gaitStartBoost : 0;
  const startRate = rawStartBoost > prevStartBoost ? 14.0 : 5.5;
  const startBoost = safeDt > 0
    ? prevStartBoost + (rawStartBoost - prevStartBoost) * (1.0 - Math.exp(-safeDt * startRate))
    : rawStartBoost;

  // 2. Critically-damped 2nd-order stop-settle deceleration spring (unconditionally stable for any dt!)
  let stopSettle = agent ? agent._gaitStopSettle : 0;
  let stopVel = agent ? agent._gaitStopVel : 0;
  if (safeDt > 0) {
    // Inject weighted forward deceleration momentum when braking into a halt or slowing sharply
    if (smoothAccel < -0.55 && smoothSpeed < 1.35) {
      const haltFocus = 1.0 - THREE.MathUtils.smoothstep(smoothSpeed, 0.20, 1.35);
      const brakeMag = Math.min(3.2, Math.abs(smoothAccel) * (0.36 + 0.52 * haltFocus));
      stopVel += brakeMag * style.stopSettleGain * safeDt * 7.2;
    }
    const omega = style.stopOmega;
    const decay = Math.exp(-omega * safeDt);
    const c2 = stopVel + omega * stopSettle;
    stopSettle = THREE.MathUtils.clamp((stopSettle + c2 * safeDt) * decay, -0.45, 0.65);
    stopVel = THREE.MathUtils.clamp((stopVel - omega * c2 * safeDt) * decay, -4.5, 4.5);
  }

  // 3. Leg-scaled clip blend weights (wIdle + wWalk + wRun === 1.0)
  //    Taller NPCs enter Run slightly later; shorter NPCs transition slightly earlier.
  const runStart = style.runBlendStart * (0.65 + 0.35 * stature);
  const runEnd = style.runBlendEnd * (0.65 + 0.35 * stature);

  // Subtle standing pivot-step weight when turning briskly in place so feet never rotate like a statue
  const lastYawRate = agent && Number.isFinite(agent._gaitLastYawRate) ? Math.abs(agent._gaitLastYawRate) : 0;
  const pivotStepW = (1.0 - THREE.MathUtils.smoothstep(smoothSpeed, 0.08, 0.38))
    * THREE.MathUtils.smoothstep(lastYawRate, 0.45, 1.65)
    * 0.22;

  const effectiveEntrySpeed = smoothSpeed + startBoost * style.startStepBoost;
  const wMoveBase = THREE.MathUtils.smoothstep(effectiveEntrySpeed, 0.04, style.walkFullSpeed);
  const wMove = Math.max(wMoveBase, pivotStepW);
  const runMix = THREE.MathUtils.smoothstep(smoothSpeed, runStart, runEnd);
  const wRun = wMoveBase * runMix;
  const wWalk = Math.max(0, wMove - wRun);
  const wIdle = Math.max(0, 1.0 - wMove);

  // 4. Leg-length-calibrated zero-foot-skating playback rates & phase-locked Walk <-> Run blend!
  //    Fundamental kinematic lock: v_stance_world = v_clip * stature * timeScale === v_ground.
  //    During Walk <-> Run overlap, both clips share the EXACT SAME cycle frequency:
  //      walkTimeScale / walkDur === runTimeScale / runDur === cyclesPerSec
  //    so left/right heel strikes never drift out of phase!
  const naturalWalkSpeed = (NPC_GAIT_REF.NATURAL_WALK_SPEED * stature) / style.cadenceBias;
  const naturalRunSpeed = (NPC_GAIT_REF.NATURAL_RUN_SPEED * stature) / (0.5 + 0.5 * style.cadenceBias);

  const activeRunShare = wMove > 1e-4 ? THREE.MathUtils.clamp(wRun / wMove, 0, 1) : 0;
  const blendedNaturalSpeed = THREE.MathUtils.lerp(naturalWalkSpeed, naturalRunSpeed, activeRunShare);
  const blendedDur = THREE.MathUtils.lerp(walkDur, runDur, activeRunShare);
  const strideLength = blendedNaturalSpeed * blendedDur;

  let walkTimeScale;
  let runTimeScale;
  let cadenceSpm = 0;

  if (wMoveBase < 0.04 && pivotStepW > 0.01) {
    // Crisp gentle pivot step cadence when turning in place
    walkTimeScale = 0.72;
    runTimeScale = walkTimeScale * (runDur / walkDur);
    cadenceSpm = (walkTimeScale / walkDur) * 120.0;
  } else {
    const startFloorSpeed = startBoost * 0.24;
    const driveSpeed = Math.max(smoothSpeed, startFloorSpeed);
    const rawCyclesPerSec = driveSpeed / Math.max(0.45, strideLength);

    const unclampedWalkTS = rawCyclesPerSec * walkDur;
    const unclampedRunTS = rawCyclesPerSec * runDur;

    if (activeRunShare < 0.5) {
      walkTimeScale = THREE.MathUtils.clamp(unclampedWalkTS, style.minWalkTimeScale, style.maxWalkTimeScale);
      runTimeScale = THREE.MathUtils.clamp(
        walkTimeScale * (runDur / walkDur),
        style.minRunTimeScale,
        style.maxRunTimeScale
      );
      cadenceSpm = wMove > 0.01 ? (walkTimeScale / walkDur) * 120.0 * wMove : 0;
    } else {
      runTimeScale = THREE.MathUtils.clamp(unclampedRunTS, style.minRunTimeScale, style.maxRunTimeScale);
      walkTimeScale = THREE.MathUtils.clamp(
        runTimeScale * (walkDur / runDur),
        style.minWalkTimeScale,
        style.maxWalkTimeScale
      );
      cadenceSpm = wMove > 0.01 ? (runTimeScale / runDur) * 120.0 * wMove : 0;
    }
  }

  // Persist lightweight primitive state on agent for seamless applyRealisticNpcGait synchronization
  if (agent) {
    agent._gaitSmoothSpeed = smoothSpeed;
    agent._gaitSmoothAccel = smoothAccel;
    agent._gaitStopSettle = stopSettle;
    agent._gaitStopVel = stopVel;
    agent._gaitStartBoost = startBoost;
    agent._gaitWIdle = wIdle;
    agent._gaitWWalk = wWalk;
    agent._gaitWRun = wRun;
    agent._gaitWMove = wMove;
    agent._gaitRunMix = activeRunShare;
    agent._gaitStrideLen = strideLength;
    agent._gaitWalkDur = walkDur;
    agent._gaitRunDur = runDur;
    agent._gaitStyleId = style.id;
    agent._gaitMixerStamp = (agent._gaitMixerStamp || 0) + 1;
  }

  dst.wIdle = wIdle;
  dst.wWalk = wWalk;
  dst.wRun = wRun;
  dst.wMove = wMove;
  dst.runMix = activeRunShare;
  dst.walkTimeScale = walkTimeScale;
  dst.runTimeScale = runTimeScale;
  dst.idleTimeScale = style.idleTimeScale;
  dst.stopSettle = stopSettle;
  dst.startBoost = startBoost;
  dst.smoothSpeed = smoothSpeed;
  dst.smoothAccel = smoothAccel;
  dst.strideLength = strideLength;
  dst.cadenceSpm = cadenceSpm;
  dst.walkDur = walkDur;
  dst.runDur = runDur;
  dst.styleId = style.id;
  return dst;
}

/**
 * Optional zero-GC clip phase lock helper: call right before `agent.mixer.update(dt)` when
 * blending Walk and Run so heel strikes stay 100% synchronized across transitions.
 */
export function syncGaitClipPhase(agent, params) {
  if (!agent?.actions || !params) return;
  const walkAct = agent.actions.Walk;
  const runAct = agent.actions.Run;
  if (!walkAct || !runAct) return;
  if (params.wWalk > 0.02 && params.wRun > 0.02) {
    const walkDur = params.walkDur || NPC_GAIT_REF.WALK_CLIP_DURATION;
    const runDur = params.runDur || NPC_GAIT_REF.RUN_CLIP_DURATION;
    if (params.runMix < 0.5) {
      const frac = ((walkAct.time % walkDur) + walkDur) % walkDur / walkDur;
      runAct.time = frac * runDur;
    } else {
      const frac = ((runAct.time % runDur) + runDur) % runDur / runDur;
      walkAct.time = frac * walkDur;
    }
  }
}

/**
 * Layer physically grounded secondary walking & jogging biomechanics onto a MakeHuman NPC
 * skeleton AFTER `agent.mixer.update(dt)`. Cleanly compatible with `applyLivingNpcPosture()`.
 *
 * Strictly zero heap allocations per frame.
 *
 * @param {object} agent - Skinned NPC agent (`ready`, `root`, `bones`, `statureScale`, optional `actions`)
 * @param {number} dt - Frame delta time (seconds)
 * @param {number} nowSec - Monotonic simulation clock (seconds)
 * @param {object} [ctx] - Per-frame locomotion context:
 *   `{ yaw, speed, yawRate, slopePitch, isTalking, styleId, enableDetail }`
 */
export function applyRealisticNpcGait(agent, dt, nowSec, ctx) {
  if (!agent || !agent.ready || !agent.bones || !agent.root) return;

  const c = ctx || _emptyCtx;
  const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.1);
  const safeNow = Number.isFinite(nowSec) ? nowSec : 0;
  const yaw = Number.isFinite(c.yaw) ? c.yaw : (agent.root.rotation?.y || 0);
  const yawRate = Number.isFinite(c.yawRate) ? THREE.MathUtils.clamp(c.yawRate, -4.5, 4.5) : 0;
  const slopePitch = Number.isFinite(c.slopePitch) ? THREE.MathUtils.clamp(c.slopePitch, -0.35, 0.35) : 0;
  const isTalking = Boolean(c.isTalking);
  const enableDetail = c.enableDetail !== false;

  const style = resolveGaitStyle(c.styleId || agent._gaitStyleId);
  const stature = clampStature(agent.statureScale);

  // Use mixer-solved locomotion values when available, or compute seamless fallbacks if called standalone
  const inputSpeed = Number.isFinite(c.speed)
    ? THREE.MathUtils.clamp(c.speed, 0, 12.0)
    : (Number.isFinite(agent._gaitSmoothSpeed) ? agent._gaitSmoothSpeed : (Number.isFinite(agent.smoothSpeed) ? agent.smoothSpeed : 0));

  const hasFreshMixer = agent._gaitMixerStamp !== undefined && agent._gaitMixerStamp !== agent._gaitLastAppliedStamp;
  let sp;
  let wMove;
  let wWalk;
  let wRun;
  let runMix;
  let stopSettle;
  let startBoost;
  let smoothAccel;
  let strideLen;
  let walkDur;
  let runDur;

  if (hasFreshMixer) {
    agent._gaitLastAppliedStamp = agent._gaitMixerStamp;
    sp = agent._gaitSmoothSpeed;
    wMove = agent._gaitWMove;
    wWalk = agent._gaitWWalk;
    wRun = agent._gaitWRun;
    runMix = agent._gaitRunMix;
    stopSettle = agent._gaitStopSettle;
    startBoost = agent._gaitStartBoost;
    smoothAccel = agent._gaitSmoothAccel;
    strideLen = agent._gaitStrideLen;
    walkDur = agent._gaitWalkDur || NPC_GAIT_REF.WALK_CLIP_DURATION;
    runDur = agent._gaitRunDur || NPC_GAIT_REF.RUN_CLIP_DURATION;
  } else {
    sp = inputSpeed;
    walkDur = agent?.actions?.Walk?.getClip?.()?.duration || NPC_GAIT_REF.WALK_CLIP_DURATION;
    runDur = agent?.actions?.Run?.getClip?.()?.duration || NPC_GAIT_REF.RUN_CLIP_DURATION;
    const runStart = style.runBlendStart * (0.65 + 0.35 * stature);
    const runEnd = style.runBlendEnd * (0.65 + 0.35 * stature);
    wMove = THREE.MathUtils.smoothstep(sp, 0.04, style.walkFullSpeed);
    runMix = THREE.MathUtils.smoothstep(sp, runStart, runEnd);
    wRun = wMove * runMix;
    wWalk = Math.max(0, wMove - wRun);
    stopSettle = Number.isFinite(agent._gaitStopSettle) ? agent._gaitStopSettle : 0;
    startBoost = Number.isFinite(agent._gaitStartBoost) ? agent._gaitStartBoost : 0;
    smoothAccel = Number.isFinite(agent._gaitSmoothAccel) ? agent._gaitSmoothAccel : 0;
    const natWalk = (NPC_GAIT_REF.NATURAL_WALK_SPEED * stature) / style.cadenceBias;
    const natRun = (NPC_GAIT_REF.NATURAL_RUN_SPEED * stature) / (0.5 + 0.5 * style.cadenceBias);
    strideLen = THREE.MathUtils.lerp(natWalk, natRun, runMix) * THREE.MathUtils.lerp(walkDur, runDur, runMix);
  }

  agent._gaitLastYawRate = yawRate;
  agent._gaitStyleId = style.id;

  // -------------------------------------------------------------------------
  // 1. Continuous Phase-Locked Stride Oscillator (`agent._gaitPhase`)
  //    Synchronized with actual ground speed, leg-scaled stride length, and
  //    gently phase-servoed to the live Walk/Run AnimationAction clip phase!
  // -------------------------------------------------------------------------
  const basePhase = Number.isFinite(agent.phase) ? agent.phase : 0;
  if (!Number.isFinite(agent._gaitPhase)) {
    const walkAct = agent.actions?.Walk;
    if (walkAct && walkDur > 0.1 && Number.isFinite(walkAct.time)) {
      agent._gaitPhase = wrapAngle2Pi((walkAct.time / walkDur) * TWO_PI);
    } else {
      agent._gaitPhase = wrapAngle2Pi(basePhase * 1.73);
    }
  }

  const cyclesPerSec = sp / Math.max(0.45, strideLen);
  agent._gaitPhase = wrapAngle2Pi(agent._gaitPhase + cyclesPerSec * TWO_PI * safeDt);

  // Soft phase-lock servo against active mocap clip so long-uptime float rounding never drifts
  if (wMove > 0.08 && agent.actions && safeDt > 0) {
    const walkAct = agent.actions.Walk;
    const runAct = agent.actions.Run;
    let clipPhase = -1;
    if (runMix >= 0.5 && runAct && Number.isFinite(runAct.time)) {
      clipPhase = wrapAngle2Pi((runAct.time / runDur) * TWO_PI);
    } else if (walkAct && Number.isFinite(walkAct.time)) {
      clipPhase = wrapAngle2Pi((walkAct.time / walkDur) * TWO_PI);
    }
    if (clipPhase >= 0) {
      const phaseErr = shortestAngleDiff(agent._gaitPhase, clipPhase);
      agent._gaitPhase = wrapAngle2Pi(agent._gaitPhase + phaseErr * (1.0 - Math.exp(-safeDt * 12.0)));
    }
  }

  // Smooth talk-yield blend (synchronizes with applyLivingNpcPosture's agent.talkBlend when present)
  let talkW;
  if (Number.isFinite(agent.talkBlend)) {
    talkW = THREE.MathUtils.clamp(agent.talkBlend, 0, 1);
  } else {
    const prevTalk = Number.isFinite(agent._gaitTalkW) ? agent._gaitTalkW : (isTalking ? 1 : 0);
    const targetTalk = isTalking ? 1.0 : 0.0;
    talkW = safeDt > 0
      ? prevTalk + (targetTalk - prevTalk) * (1.0 - Math.exp(-safeDt * (isTalking ? 5.2 : 4.0)))
      : targetTalk;
    agent._gaitTalkW = talkW;
  }

  if (!enableDetail) return;

  // Deterministic handedness sign (zero allocations, matches npcBehavior.js convention)
  const domSign = Number.isFinite(agent._pDomSign)
    ? agent._pDomSign
    : (Math.cos(basePhase * 19.137 + 0.7854) >= 0 ? 1 : -1);

  const bones = agent.bones;
  agent.root.updateMatrixWorld(true);

  // MakeHuman right-handed world basis at facing `yaw`:
  //   _up   = (0, 1, 0)
  //   _fwd  = (sin(yaw), 0, cos(yaw))  -> +angle around _fwd lifts LEFT (+X -> +Y), drops RIGHT (-X -> -Y)
  //   _left = (cos(yaw), 0, -sin(yaw)) -> +angle around _left pitches torso FORWARD (+Y -> +Z),
  //                                       pitches head/toes DOWN (+Z -> -Y), swings hanging arm BACK (-Y -> -Z)
  _fwd.set(Math.sin(yaw), 0, Math.cos(yaw)).normalize();
  _left.set(Math.cos(yaw), 0, -Math.sin(yaw)).normalize();

  const phi = agent._gaitPhase;
  const cosP = Math.cos(phi);       // +1 left heel strike, -1 right heel strike
  const sinP = Math.sin(phi);       // +1 left mid-stance (right swing drops), -1 right mid-stance (left swing drops)
  const cos2P = Math.cos(phi * 2.0); // +1 double support (lowest CoM), -1 mid-stance (highest CoM)

  // -------------------------------------------------------------------------
  // 2. Trendelenburg Pelvic List & Pelvic Yaw Rotation (`pelvis`)
  // -------------------------------------------------------------------------
  const pelvisListAmp = THREE.MathUtils.lerp(style.pelvisListWalk, style.pelvisListRun, runMix) * wMove;
  const pelvisList = sinP * pelvisListAmp; // >0 at left stance -> lifts left hip, drops right swing hip!

  const pelvisYawAmp = THREE.MathUtils.lerp(style.pelvisYawWalk, style.pelvisYawRun, runMix) * wMove;
  const pelvisYaw = -cosP * pelvisYawAmp;  // <0 at left heel strike -> left hip (+X) swings forward (+Z)!

  // -------------------------------------------------------------------------
  // 3. Contralateral Thoracic Counter-Rotation & Spine Roll Counter-Balance
  // -------------------------------------------------------------------------
  const thoraxCounterAmp = THREE.MathUtils.lerp(style.thoraxCounterWalk, style.thoraxCounterRun, runMix) * wMove;
  const thoraxYaw = cosP * thoraxCounterAmp * (1.0 - talkW * 0.45); // Strictly opposite pelvisYaw!
  const spineCounterList = -pelvisList * style.spineListCounter;

  // -------------------------------------------------------------------------
  // 4. Speed-Coupled, Slope-Coupled Forward Torso Lean & Stop-Settle Inertia
  // -------------------------------------------------------------------------
  const speedLean = wWalk * style.walkForwardLean + wRun * style.runForwardLean;
  const accelLean = THREE.MathUtils.clamp(smoothAccel * 0.018, -0.05, 0.065) * wMove + startBoost * 0.028;
  const slopeLeanDelta = slopePitch >= 0
    ? slopePitch * style.slopeLeanUpGain * wMove
    : slopePitch * style.slopeLeanDownGain * wMove;
  const stopPitch = stopSettle * 0.088 * style.stopSettleGain;

  const totalTorsoPitch = THREE.MathUtils.clamp(
    speedLean + accelLean + slopeLeanDelta + stopPitch,
    -0.14,
    0.24
  );

  if (bones.pelvis) {
    addWorldBoneRot(bones.pelvis, _fwd, pelvisList);
    addWorldBoneRot(bones.pelvis, _up, pelvisYaw);
    addWorldBoneRot(bones.pelvis, _left, totalTorsoPitch * 0.14);
  }

  const hasSpine03 = Boolean(bones.spine_03);
  if (bones.spine_01) {
    addWorldBoneRot(bones.spine_01, _fwd, spineCounterList * 0.45);
    addWorldBoneRot(bones.spine_01, _up, thoraxYaw * (hasSpine03 ? 0.18 : 0.30));
    addWorldBoneRot(bones.spine_01, _left, totalTorsoPitch * (hasSpine03 ? 0.30 : 0.44));
  }
  if (bones.spine_02) {
    addWorldBoneRot(bones.spine_02, _fwd, spineCounterList * (hasSpine03 ? 0.35 : 0.55));
    addWorldBoneRot(bones.spine_02, _up, thoraxYaw * (hasSpine03 ? 0.42 : 0.70));
    addWorldBoneRot(bones.spine_02, _left, totalTorsoPitch * (hasSpine03 ? 0.34 : 0.42));
  }
  if (bones.spine_03) {
    addWorldBoneRot(bones.spine_03, _fwd, spineCounterList * 0.20);
    addWorldBoneRot(bones.spine_03, _up, thoraxYaw * 0.40);
    addWorldBoneRot(bones.spine_03, _left, totalTorsoPitch * 0.22);
  }

  // Subtle rhythmic shoulder-girdle drive on clavicles during locomotion (yields to talking)
  const clavDriveAmp = THREE.MathUtils.lerp(style.clavicleDriveWalk, style.clavicleDriveRun, runMix) * wMove * (1.0 - talkW * 0.85);
  if (clavDriveAmp > 1e-4) {
    if (bones.clavicle_l) {
      addWorldBoneRot(bones.clavicle_l, _fwd, -cosP * clavDriveAmp);
    }
    if (bones.clavicle_r) {
      addWorldBoneRot(bones.clavicle_r, _fwd, -cosP * clavDriveAmp);
    }
  }

  // -------------------------------------------------------------------------
  // 5. Natural Arm-Swing Asymmetry & Style-Specific Elbow Carriage
  //    STRICTLY faded to 0.0 during Run clip so mocap Run elbows are NEVER distorted,
  //    and cleanly yields to `isTalking` gestures!
  // -------------------------------------------------------------------------
  const runArmFadeByMix = 1.0 - THREE.MathUtils.smoothstep(runMix, 0.05, 0.55);
  const runArmFadeBySpd = 1.0 - THREE.MathUtils.smoothstep(sp, 1.55, 2.35);
  const runArmFade = Math.min(runArmFadeByMix, runArmFadeBySpd);
  const talkYield = 1.0 - THREE.MathUtils.clamp(talkW * 1.25, 0, 1);
  const walkArmGate = runArmFade * talkYield;
  const armLayerW = wMove * walkArmGate;
  const hasLeadCarriage = style.leadElbowFlexL > 1e-4 || style.leadElbowFlexR > 1e-4;
  const leadHoldW = hasLeadCarriage ? Math.max(wMove, 0.40) * walkArmGate : 0;

  if (armLayerW > 0.004 || leadHoldW > 0.004 || (Math.abs(stopSettle) > 0.008 && walkArmGate > 0.01)) {
    const asymL = 1.0 - domSign * style.armAsymmetry * 0.5;
    const asymR = 1.0 + domSign * style.armAsymmetry * 0.5;
    const armStopPendulum = -stopSettle * 0.095 * style.stopSettleGain * walkArmGate;

    // Around _left: -angle swings hanging arm FORWARD (+Z), +angle swings BACKWARD (-Z)
    // At phi=0 (cosP=+1, left foot forward): right arm forward (-cosP), left arm back (+cosP)
    if (bones.upperarm_l) {
      const pitchL = (cosP * style.armSwingWalk * asymL * style.leadArmFactorL) * armLayerW
        - style.leadUpperPitchL * leadHoldW
        + armStopPendulum * style.leadArmFactorL;
      const abductL = -style.armAdductWalk * armLayerW + style.leadAbductL * leadHoldW;
      addWorldBoneRot(bones.upperarm_l, _left, pitchL);
      addWorldBoneRot(bones.upperarm_l, _fwd, abductL);
    }
    if (bones.lowerarm_l) {
      const fwdSwingL = Math.max(0, -cosP);
      const elbowL = -(style.elbowFlexWalk + fwdSwingL * style.elbowSwingFlex * style.leadArmFactorL) * armLayerW
        - style.leadElbowFlexL * leadHoldW
        + armStopPendulum * 0.75 * style.leadArmFactorL;
      addWorldBoneRot(bones.lowerarm_l, _left, elbowL);
    }

    if (bones.upperarm_r) {
      const pitchR = (-cosP * style.armSwingWalk * asymR * style.leadArmFactorR) * armLayerW
        - style.leadUpperPitchR * leadHoldW
        + armStopPendulum * style.leadArmFactorR;
      const abductR = style.armAdductWalk * armLayerW - style.leadAbductR * leadHoldW;
      addWorldBoneRot(bones.upperarm_r, _left, pitchR);
      addWorldBoneRot(bones.upperarm_r, _fwd, abductR);
    }
    if (bones.lowerarm_r) {
      const fwdSwingR = Math.max(0, cosP);
      const elbowR = -(style.elbowFlexWalk + fwdSwingR * style.elbowSwingFlex * style.leadArmFactorR) * armLayerW
        - style.leadElbowFlexR * leadHoldW
        + armStopPendulum * 0.75 * style.leadArmFactorR;
      addWorldBoneRot(bones.lowerarm_r, _left, elbowR);
    }
  }

  // -------------------------------------------------------------------------
  // 6. Stance Width (`measured_elder`), Eccentric Downhill Knee Cushion &
  //    Uphill/Downhill Ankle Slope Pitch Compensation (`thigh_l/r`, `calf_l/r`, `foot_l/r`)
  // -------------------------------------------------------------------------
  const stanceWiden = style.stanceWidthAbduct * wMove * (1.0 - runMix * 0.65);

  // Balanced downhill eccentric knee cushioning (thigh -e, calf +2e, foot -e -> <0.5 mm height delta!)
  const downhillFactor = slopePitch < -0.03 ? THREE.MathUtils.smoothstep(-slopePitch, 0.03, 0.24) : 0;
  const kneeEaseBase = downhillFactor * style.downhillKneeSoft * wMove
    + Math.max(0, stopSettle) * 0.018 * style.stopSettleGain * (1.0 - runMix);

  // Stance weights per foot from synchronized gait phase:
  //   Left stance peaks at phi = PI/2 (sinP = +1); Right stance peaks at phi = 3*PI/2 (sinP = -1)
  const leftStancePhase = 0.5 + 0.5 * sinP;
  const rightStancePhase = 0.5 - 0.5 * sinP;
  const swingSlopeFloor = slopePitch >= 0 ? 0.65 : 0.48;
  const footSlopeW_L = THREE.MathUtils.lerp(1.0, THREE.MathUtils.lerp(swingSlopeFloor, 1.0, leftStancePhase), wMove);
  const footSlopeW_R = THREE.MathUtils.lerp(1.0, THREE.MathUtils.lerp(swingSlopeFloor, 1.0, rightStancePhase), wMove);

  const clampedSlope = THREE.MathUtils.clamp(slopePitch, -0.32, 0.32);
  // Around _left: foot points (+Z), so -angle lifts toes UP (+Y = uphill dorsiflexion),
  // and +angle tilts toes DOWN (-Y = downhill plantarflexion)!
  const ankleSlopeL = -clampedSlope * style.ankleSlopeGain * footSlopeW_L;
  const ankleSlopeR = -clampedSlope * style.ankleSlopeGain * footSlopeW_R;

  const kneeEaseL = kneeEaseBase * THREE.MathUtils.lerp(0.55, 1.0, leftStancePhase);
  const kneeEaseR = kneeEaseBase * THREE.MathUtils.lerp(0.55, 1.0, rightStancePhase);

  if (bones.thigh_l) {
    if (Math.abs(stanceWiden) > 1e-4) addWorldBoneRot(bones.thigh_l, _fwd, stanceWiden);
    if (kneeEaseL > 1e-4) addWorldBoneRot(bones.thigh_l, _left, -kneeEaseL);
  }
  if (bones.calf_l && kneeEaseL > 1e-4) {
    addWorldBoneRot(bones.calf_l, _left, kneeEaseL * 2.0);
  }
  if (bones.foot_l) {
    if (Math.abs(stanceWiden) > 1e-4) addWorldBoneRot(bones.foot_l, _fwd, -stanceWiden);
    addWorldBoneRot(bones.foot_l, _left, ankleSlopeL - kneeEaseL);
  }

  if (bones.thigh_r) {
    if (Math.abs(stanceWiden) > 1e-4) addWorldBoneRot(bones.thigh_r, _fwd, -stanceWiden);
    if (kneeEaseR > 1e-4) addWorldBoneRot(bones.thigh_r, _left, -kneeEaseR);
  }
  if (bones.calf_r && kneeEaseR > 1e-4) {
    addWorldBoneRot(bones.calf_r, _left, kneeEaseR * 2.0);
  }
  if (bones.foot_r) {
    if (Math.abs(stanceWiden) > 1e-4) addWorldBoneRot(bones.foot_r, _fwd, stanceWiden);
    addWorldBoneRot(bones.foot_r, _left, ankleSlopeR - kneeEaseR);
  }

  // -------------------------------------------------------------------------
  // 7. Vestibulo-Ocular (VOR) Head Pitch / Roll / Yaw Stabilization (`neck_01`, `head`)
  //    Keeps the NPC's gaze gliding smoothly over walking/jogging hips & torso!
  // -------------------------------------------------------------------------
  const glanceDownMod = style.headGlanceDownWave > 1e-4
    ? (0.5 + 0.5 * Math.sin(safeNow * 0.72 + basePhase * 1.9)) * style.headGlanceDownWave
    : 0;
  const styleHeadPitch = (style.headPitchBias + glanceDownMod) * (1.0 - talkW * 0.85) * Math.max(wMove, style.headPitchBias > 0.03 ? 0.55 : 0.15);

  // Clinical 2x-frequency VOR pitch counter-bob: pitches slightly down (+angle around _left) at mid-stance peak (-cos2P = +1)
  const vorBobPitch = -cos2P * style.headBobAmp * wMove;
  const vorPitch = THREE.MathUtils.clamp(
    -totalTorsoPitch * style.vorPitchComp + vorBobPitch + styleHeadPitch,
    -0.22,
    0.20
  );

  // Counter-roll remaining uncompensated trunk roll so eye-line stays horizontal
  const netSpineRoll = pelvisList + spineCounterList;
  const vorRoll = THREE.MathUtils.clamp(-netSpineRoll * style.vorRollComp, -0.08, 0.08);

  // Counter-yaw net upper-chest stride twist so face stays smoothly aimed along path
  const netChestYaw = pelvisYaw + thoraxYaw;
  const vorYaw = THREE.MathUtils.clamp(-netChestYaw * style.vorYawComp, -0.14, 0.14);

  if (bones.neck_01) {
    addWorldBoneRot(bones.neck_01, _left, vorPitch * 0.38);
    addWorldBoneRot(bones.neck_01, _fwd, vorRoll * 0.42);
    addWorldBoneRot(bones.neck_01, _up, vorYaw * 0.38);
  }
  if (bones.head) {
    addWorldBoneRot(bones.head, _left, vorPitch * 0.62);
    addWorldBoneRot(bones.head, _fwd, vorRoll * 0.58);
    addWorldBoneRot(bones.head, _up, vorYaw * 0.62);
  }
}
