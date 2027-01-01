import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
} from '../config/site.js';
import {
  loadCachedGltf,
  cloneStaticGltf,
  cloneSkinnedGltf,
} from './gltfAssets.js';
import { getNpcQuestDialogue } from '../game/questData.js';
import { BIKE_PROFILES } from './cyclingBiomechanics.js';
import {
  setupEbikeDrivetrain,
  setupCityBikeDrivetrain,
  setupCargoBikeDrivetrain,
} from './bicycle.js';
import { buildLraRedCycleways } from './roadsAndPlaces.js';
import { LRA_INTERSECTION } from './ecosystemBrain.js';
import {
  createCyclistState,
  findNearestArcDist,
  stepGermanCyclist,
  poseGermanCyclist,
  calibrateNpcCyclistRig,
} from './npcCyclistBrain.js';
import {
  applyNpcWardrobe,
  updateNpcWardrobeWeather,
} from './npcWardrobe.js';
import {
  createScheduleResult,
  evaluateNpcSchedule,
  getScheduleTelemetry,
} from './npcSchedule.js';
import {
  computeGaitMixerParams,
  syncGaitClipPhase,
  applyRealisticNpcGait,
} from './npcGait.js';
import {
  shortestAngleDiff,
  alignContactShadow,
  sampleSlopePitch,
  stepSteeringWalker,
  applyLivingNpcPosture,
  stepCompanionDog,
} from './npcBehavior.js';
import {
  getLang,
  NPC_ROLES_DE,
  getNpcBaseDialogueDe,
  getNpcQuestDialogueDe,
} from '../game/i18n.js';

/**
 * Living 2026 Bremen NPCs, joggers, dog-walker with German Shepherd, and cyclists:
 *  - 5 Named interactive locals (Maren, Hannes, Lina, Dr. Tarek, Svenja) backed by
 *    photorealistic, rigged MakeHuman/MPFB2 Draco GLBs (`assets/models/npcs/npc_*.glb`)
 *    with real skeletal `Idle` / `Walk` / `Run` / `LookAround` animation blending,
 *    smooth player head-tracking, and quest-stage-aware dialogue.
 *  - Ambient Bremen joggers, park stroller, and dog-walker with a real textured
 *    German Shepherd (`assets/models/bremen2026/dog_shepherd.glb`).
 *  - 3 Bremen commuters riding real textured bicycles (`bike_city.glb`, `bike_ebike.glb`)
 *    along the surveyed Ludwig-Roselius-Allee red-brick cycleways.
 *  - Supports deferred GLB hydration (`deferAssets` / `hydrateAssets()`) and distance LOD
 *    tiers (`low` / `medium` / `high`).
 */

const NPC_URLS = {
  maren: './assets/models/npcs/npc_maren.glb',
  hannes: './assets/models/npcs/npc_hannes.glb',
  lina: './assets/models/npcs/npc_lina.glb',
  tarek: './assets/models/npcs/npc_tarek.glb',
  svenja: './assets/models/npcs/npc_svenja.glb',
};

const DOG_URL = './assets/models/bremen2026/dog_shepherd.glb';
const BIKE_URLS = {
  city: './assets/models/bremen2026/bike_city.glb',
  ebike: './assets/models/bremen2026/bike_ebike.glb',
  cargo: './assets/models/bremen2026/bike_cargo.glb',
};

const _gaitParams = {};
const _schedResult = createScheduleResult();
const _schedMeta = { isTalking: false, playerDist: 999 };

const LOD_FULL_DIST = 42;
const LOD_THROTTLE_DIST = 95;
const CULL_DIST_BY_TIER = {
  low: 125,
  balanced: 125,
  medium: 185,
  high: 185,
  ultra: 240,
};

const cosTw = Math.cos(TOWER_ROTATION);
const sinTw = Math.sin(TOWER_ROTATION);
function towerToWorld(lx, lz) {
  return [
    TOWER_POSITION.x + lx * cosTw + lz * sinTw,
    TOWER_POSITION.z - lx * sinTw + lz * cosTw,
  ];
}

function resolveCullDist(tier) {
  return CULL_DIST_BY_TIER[tier] ?? CULL_DIST_BY_TIER.high;
}

function buildPolylineSampler(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const totalLen = cum[cum.length - 1] || 1;
  return {
    totalLen,
    sample(dist) {
      const d = ((dist % totalLen) + totalLen) % totalLen;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= d) lo = mid;
        else hi = mid;
      }
      const segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
      const t = (d - cum[lo]) / segLen;
      const p0 = points[lo];
      const p1 = points[lo + 1];
      return {
        x: p0[0] + (p1[0] - p0[0]) * t,
        z: p0[1] + (p1[1] - p0[1]) * t,
        yaw: Math.atan2(p1[0] - p0[0], p1[1] - p0[1]),
      };
    },
  };
}

function applyMeshShadows(object3D, enabled) {
  if (!object3D) return;
  object3D.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = enabled;
    }
  });
}

function setAgentShadows(agent, enabled) {
  if (!agent || agent.shadowsEnabled === enabled) return;
  agent.shadowsEnabled = enabled;
  if (agent.model) {
    applyMeshShadows(agent.model, enabled);
  }
}

/**
 * Create an async-hydrated photorealistic rigged NPC controller backed by `npc_*.glb`.
 * Exposes `root` immediately on frame 0 so positions, dialogue, and minimap pins never wait.
 * Returns `{ ...state, loadAsset }` so callers can load immediately or defer hydration.
 */
function createSkinnedNpcAgent(modelId, { initialPhase = 0, withShadow = true, statureScale = 1.0, wardrobeId = null } = {}) {
  const root = new THREE.Group();
  root.name = `NPC_${modelId}`;

  let contactShadow = null;
  if (withShadow) {
    contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 16),
      new THREE.MeshBasicMaterial({
        color: 0x050806,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.025;
    root.add(contactShadow);
  }

  let loadPromise = null;
  const state = {
    root,
    contactShadow,
    ready: false,
    model: null,
    mixer: null,
    actions: {},
    bones: {},
    clothingMats: [],
    smoothSpeed: 0,
    lookYaw: 0,
    greetNodTimer: 0,
    greetedRecently: false,
    intimateBack: 0,
    statureScale,
    phase: initialPhase,
    shadowsEnabled: true,
    lodAccum: 0,
    loadAsset() {
      if (loadPromise) return loadPromise;
      loadPromise = loadCachedGltf(NPC_URLS[modelId] || NPC_URLS.maren, { isCharacter: true })
        .then((gltf) => {
          const clone = cloneSkinnedGltf(gltf);
          if (Math.abs(statureScale - 1.0) > 0.005) {
            clone.scale.setScalar(statureScale);
          }
          state.wardrobe = applyNpcWardrobe(clone, wardrobeId || modelId, { agent: state });
          clone.traverse((obj) => {
            if (obj.isBone) {
              state.bones[obj.name] = obj;
            }
            if (obj.isMesh) {
              obj.castShadow = state.shadowsEnabled;
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const m of mats) {
                if (m && typeof m.roughness === 'number' && !state.clothingMats.includes(m)) {
                  if (m.userData._baseRoughness === undefined) {
                    m.userData._baseRoughness = m.roughness;
                  }
                  state.clothingMats.push(m);
                }
              }
            }
          });
          root.add(clone);

          const mixer = new THREE.AnimationMixer(clone);
          const actions = {};
          for (const clip of gltf.animations || []) {
            const act = mixer.clipAction(clip);
            act.enabled = true;
            act.setEffectiveWeight(clip.name === 'Idle' ? 1 : 0);
            act.play();
            // Offset starting clip phase per NPC so crowds never step in robotic lockstep
            act.time = (initialPhase * 0.37) % Math.max(0.2, clip.duration || 1);
            actions[clip.name] = act;
          }

          state.model = clone;
          state.mixer = mixer;
          state.actions = actions;
          state.ready = true;
        })
        .catch(() => {});
      return loadPromise;
    },
  };

  return state;
}

/** Drive Idle / Walk / Run / LookAround clip weights via zero-skate biomechanical gait + living posture + seasonal wardrobe. */
function updateSkinnedLocomotion(
  agent,
  speed,
  dt,
  {
    yaw = 0,
    yawRate = 0,
    slopePitch = 0,
    lookYawTarget = 0,
    isTalking = false,
    playerDist = 999,
    startled = 0,
    gaitStyle = 'brisk_purposeful',
    weatherState = null,
    nowSec = 0,
    enableHeadTrack = true,
  } = {}
) {
  if (!agent.ready || !agent.mixer) return;
  const gp = computeGaitMixerParams(agent, speed, dt, gaitStyle, _gaitParams);
  agent.smoothSpeed = gp.smoothSpeed;
  const sp = gp.smoothSpeed;

  const idleAct = agent.actions.Idle;
  const walkAct = agent.actions.Walk;
  const runAct = agent.actions.Run;
  const lookAct = agent.actions.LookAround;

  // Occasional subtle LookAround gesture when standing idle & not talking
  const lookCycle = (!isTalking && gp.wIdle > 0.85)
    ? THREE.MathUtils.smoothstep(Math.sin(nowSec * 0.24 + agent.phase), 0.72, 0.96) * 0.65
    : 0;

  if (idleAct) {
    idleAct.setEffectiveWeight(gp.wIdle * (1 - lookCycle * 0.7));
    idleAct.setEffectiveTimeScale(gp.idleTimeScale);
  }
  if (lookAct) {
    lookAct.setEffectiveWeight(lookCycle);
    lookAct.setEffectiveTimeScale(0.85);
  }
  if (walkAct) {
    walkAct.setEffectiveWeight(gp.wWalk);
    walkAct.setEffectiveTimeScale(gp.walkTimeScale);
  }
  if (runAct) {
    runAct.setEffectiveWeight(gp.wRun);
    runAct.setEffectiveTimeScale(gp.runTimeScale);
  }

  syncGaitClipPhase(agent, gp);
  agent.mixer.update(dt);

  if (weatherState) {
    updateNpcWardrobeWeather(agent, weatherState);
  }

  applyLivingNpcPosture(agent, dt, nowSec, {
    yaw,
    speed: sp,
    yawRate,
    slopePitch,
    lookYawTarget,
    isTalking,
    playerDist,
    startled,
    weatherState,
    enableDetail: enableHeadTrack,
  });

  applyRealisticNpcGait(agent, dt, nowSec, {
    yaw,
    speed: sp,
    yawRate,
    slopePitch,
    isTalking,
    styleId: gaitStyle,
    enableDetail: enableHeadTrack,
  });
}

/** Real textured German Shepherd companion mounted asynchronously (`dog_shepherd.glb`). */
function createRealShepherdDog() {
  const root = new THREE.Group();
  root.name = 'Bremen Park German Shepherd';
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.45, 14),
    new THREE.MeshBasicMaterial({
      color: 0x050806,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.025;
  root.add(shadow);

  let loadPromise = null;
  const state = {
    root,
    bodyPivot,
    contactShadow: shadow,
    model: null,
    shadowsEnabled: true,
    loadAsset() {
      if (loadPromise) return loadPromise;
      loadPromise = loadCachedGltf(DOG_URL)
        .then((gltf) => {
          const clone = cloneStaticGltf(gltf);
          const box = gltf.userData?.bbox;
          if (box && Number.isFinite(box.min.y) && Math.abs(box.min.y) > 0.005) {
            clone.position.y -= box.min.y;
          }
          applyMeshShadows(clone, state.shadowsEnabled);
          state.model = clone;
          bodyPivot.add(clone);
        })
        .catch(() => {});
      return loadPromise;
    },
  };

  return state;
}

/**
 * Real textured Bremen bicycle (`bike_city`, `bike_ebike`, or `bike_cargo` Lastenrad)
 * with articulated wheels/cranks/pedals + photorealistic Two-Bone IK rigged rider!
 */
function createRealRidingCyclist(bikeKey, riderModelId, initialPhase = 0, frameTintHex = null, wardrobeId = null) {
  const geom = BIKE_PROFILES[bikeKey] || BIKE_PROFILES.city;
  const root = new THREE.Group();
  root.name = `Bremen Cyclist (${riderModelId} on ${bikeKey})`;

  // Tilt group carries the bicycle frame + StVZO LEDs so corner lean, brake dive & Wiegetritt
  // sway cleanly underneath the rider whose hands/feet solve exact Two-Bone IK against tiltGroup!
  const tiltGroup = new THREE.Group();
  tiltGroup.name = 'CyclistBikeTiltGroup';
  root.add(tiltGroup);

  const bikeFrontLed = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    emissive: 0xfff5dc,
    emissiveIntensity: 0.45,
  });
  const bikeRearLed = new THREE.MeshStandardNodeMaterial({
    color: 0xcc1818,
    emissive: 0xff2218,
    emissiveIntensity: 0.55,
  });

  // Model-calibrated StVZO German front white & rear red bike safety LEDs (tucked flush on frame, zero floating!)
  const fLed = new THREE.Mesh(new THREE.SphereGeometry(0.017, 6, 6), bikeFrontLed);
  fLed.position.set(0, geom.frontLed.y, geom.frontLed.z);
  const rLed = new THREE.Mesh(new THREE.SphereGeometry(0.015, 6, 6), bikeRearLed);
  rLed.position.set(0, geom.rearLed.y, geom.rearLed.z);
  tiltGroup.add(fLed, rLed);

  // Photorealistic rigged rider anchored under `root` (IK solved against live `tiltGroup.matrixWorld`)
  const rider = createSkinnedNpcAgent(riderModelId, {
    initialPhase,
    withShadow: false,
    wardrobeId: wardrobeId || riderModelId,
  });
  rider.root.position.set(0, 0.08, geom.saddle.z);
  root.add(rider.root);

  let bikeLoadPromise = null;
  const bikeState = {
    root,
    tiltGroup,
    rider,
    bikeModel: null,
    drivetrain: null,
    shadowsEnabled: true,
    bikeFrontLed,
    bikeRearLed,
    loadAsset() {
      if (!bikeLoadPromise) {
        bikeLoadPromise = Promise.all([
          loadCachedGltf(BIKE_URLS[bikeKey] || BIKE_URLS.city)
            .then((gltf) => {
              const clone = cloneStaticGltf(gltf);
              if (bikeKey === 'ebike') {
                bikeState.drivetrain = setupEbikeDrivetrain(clone);
              } else if (bikeKey === 'cargo') {
                bikeState.drivetrain = setupCargoBikeDrivetrain(clone);
              } else {
                bikeState.drivetrain = setupCityBikeDrivetrain(clone, frameTintHex);
              }
              applyMeshShadows(clone, bikeState.shadowsEnabled);
              bikeState.bikeModel = clone;
              tiltGroup.add(clone);
            })
            .catch(() => {}),
          rider.loadAsset().then(() => {
            if (rider.ready) calibrateNpcCyclistRig(rider);
          }),
        ]);
      }
      return bikeLoadPromise;
    },
  };

  return bikeState;
}

export function createNpcSystem(scene, terrainSystem, natureData = null, options = {}) {
  const deferAssets = Boolean(options?.deferAssets);
  let qualityTier = options?.qualityTier || 'high';
  let cullDist = resolveCullDist(qualityTier);

  const root = new THREE.Group();
  root.name = 'Living 2026 Bremen NPCs, joggers, dog walker & cyclists';
  scene.add(root);

  const sampleH = (x, z) =>
    terrainSystem.sampleVisualGroundHeight
      ? terrainSystem.sampleVisualGroundHeight(x, z)
      : terrainSystem.sampleTerrainHeight(x, z);

  // Queues for deferred GLB hydration (named NPCs first, ambient crowd/cyclists +250 ms)
  const namedLoadTasks = [];
  const ambientLoadTasks = [];
  let hydrated = false;
  let hydrationPromise = null;

  // Subtle brass interaction halo ring (only fades in softly when player is within 10 m)
  const haloGeo = new THREE.RingGeometry(0.46, 0.54, 24);
  haloGeo.rotateX(-Math.PI / 2);

  // =========================================================================
  // 1. FIVE NAMED INTERACTIVE 2026 BREMEN LOCALS (Photorealistic Rigged GLBs!)
  // =========================================================================
  const namedDefs = [
    {
      id: 'maren',
      modelId: 'maren',
      name: 'Maren',
      role: 'HfK Bremen Exhibition Curator',
      anchor: towerToWorld(6.5, -13.5),
      facingYaw: TOWER_ROTATION + Math.PI,
      getDialogue: (ctx = {}) => {
        const lang = ctx.lang || getLang();
        if (lang === 'de') {
          const questLinesDe = getNpcQuestDialogueDe('maren', ctx);
          if (questLinesDe && questLinesDe.length > 0) return questLinesDe;
          const baseDe = getNpcBaseDialogueDe('maren', ctx);
          if (baseDe && baseDe.length > 0) return baseDe;
        }
        const questLines = getNpcQuestDialogue('maren', ctx);
        if (questLines && questLines.length > 0) return questLines;
        return [
          ctx.isNight
            ? 'Moin! Evening is the real hour for the tower — once the sky drops past dusk, all three Muybridge floors read right across the Zielgerade.'
            : 'Moin! Welcome to "Truth Gets Stranger Through Fiction" at the former Galopprennbahn.',
          'Those three rear-projection windows run Eadweard Muybridge’s 1887 gallop plates. Stand still and the horses freeze; walk or sprint along the straightaway and the floors fall out of sync.',
          'Climb the rear steel spiral stair and press E at the upper doors if you want to step inside the projector rooms — or press C anytime to capture field photographs for your notebook (J).',
        ];
      },
    },
    {
      id: 'hannes',
      modelId: 'hannes',
      name: 'Hannes',
      role: 'Former Track Groundskeeper · SV Werder Member',
      anchor: towerToWorld(34.0, -11.5),
      patrolEnd: towerToWorld(48.0, -11.5),
      speed: 1.12,
      getDialogue: (ctx = {}) => {
        const lang = ctx.lang || getLang();
        if (lang === 'de') {
          const questLinesDe = getNpcQuestDialogueDe('hannes', ctx);
          if (questLinesDe && questLinesDe.length > 0) return questLinesDe;
          const baseDe = getNpcBaseDialogueDe('hannes', ctx);
          if (baseDe && baseDe.length > 0) return baseDe;
        }
        const questLines = getNpcQuestDialogue('hannes', ctx);
        if (questLines && questLines.length > 0) return questLines;
        return [
          'Moin! Good to see someone out here wearing proper green-and-white Werder colors — Lebenslang Grün-Weiß, even on the old turf!',
          'I mowed this home straight for twenty-two seasons before racing ended in 2018. That arched timber grandstand dates back to 1907 — still smells like cedar and Weser rain.',
          ctx.isWet
            ? 'Classic Bremen Schietwetter today, eh? Take a walk behind the stand to the oval Führring parade ring — the clipped hedges are still right where we left them.'
            : 'Walk behind the grandstand to inspect the oval Führring parade ring, or cut south to the hotel lot — half the EVs parked there rolled off the Mercedes-Benz Bremen line two kilometers down the road.',
        ];
      },
    },
    {
      id: 'lina',
      modelId: 'lina',
      name: 'Lina',
      role: 'Vahr Neighbor & Bremen Cyclist',
      anchor: [-104.8, 195.6],
      facingYaw: 0.142,
      getDialogue: (ctx = {}) => {
        const lang = ctx.lang || getLang();
        if (lang === 'de') {
          const questLinesDe = getNpcQuestDialogueDe('lina', ctx);
          if (questLinesDe && questLinesDe.length > 0) return questLinesDe;
          const baseDe = getNpcBaseDialogueDe('lina', ctx);
          if (baseDe && baseDe.length > 0) return baseDe;
        }
        const questLines = getNpcQuestDialogue('lina', ctx);
        if (questLines && questLines.length > 0) return questLines;
        return [
          'Moin! Taking a quick breather off the Ludwig-Roselius-Allee red-brick bike lane. Half of Bremen Vahr commutes past here on e-bikes and Lastenräder.',
          'In 2026 you barely hear the boulevard anymore — silent BSAG eCitaro Line 25 electric buses, electric Mercedes & Audi sedans, and swb hyperchargers behind the ATLANTIC Hotel.',
          ctx.isNight
            ? 'Good thing you’ve got a flashlight (F) for the meadow paths — the streetlamps stop right at the entrance plaza.'
            : 'Everyone in Neue Vahr still argues about whether the Rennbahn should stay wild park or get housing. Walk the infield and decide for yourself!',
        ];
      },
    },
    {
      id: 'tarek',
      modelId: 'tarek',
      name: 'Dr. Tarek',
      role: 'Bioacoustics & Urban Meadow Researcher',
      anchor: towerToWorld(23.5, -62.5),
      facingYaw: TOWER_ROTATION + 2.4,
      getDialogue: (ctx = {}) => {
        const lang = ctx.lang || getLang();
        if (lang === 'de') {
          const questLinesDe = getNpcQuestDialogueDe('tarek', ctx);
          if (questLinesDe && questLinesDe.length > 0) return questLinesDe;
          const baseDe = getNpcBaseDialogueDe('tarek', ctx);
          if (baseDe && baseDe.length > 0) return baseDe;
        }
        const questLines = getNpcQuestDialogue('tarek', ctx);
        if (questLines && questLines.length > 0) return questLines;
        return [
          'Quietly now — look across the grass just past the inner rail. That black thoroughbred has been resting in lateral recumbency all afternoon.',
          'It reminds me of Steve McQueen’s 2007 film "Running Thunder" — a single calm breath held inside a huge, quiet field while the city hums beyond the trees.',
          'Since the races stopped, twelve rain-fed ponds, silver birches, and meadow birds reclaimed these thirty hectares. Try approaching the meadow edge quietly and logging a field note (E or C).',
        ];
      },
    },
    {
      id: 'svenja',
      modelId: 'svenja',
      name: 'Svenja',
      role: 'Bremen Infield Golf Coach',
      anchor: towerToWorld(75.5, -16.5),
      facingYaw: TOWER_ROTATION + 2.9,
      getDialogue: (ctx = {}) => {
        const lang = ctx.lang || getLang();
        if (lang === 'de') {
          const questLinesDe = getNpcQuestDialogueDe('svenja', ctx);
          if (questLinesDe && questLinesDe.length > 0) return questLinesDe;
          const baseDe = getNpcBaseDialogueDe('svenja', ctx);
          if (baseDe && baseDe.length > 0) return baseDe;
        }
        const questLines = getNpcQuestDialogue('svenja', ctx);
        if (questLines && questLines.length > 0) return questLines;
        return [
          'Moin! Looking to test your swing in real Bremen wind? The 9-hole Par 34 course winds right through the racecourse infield.',
          ctx.isWet
            ? 'The greens are damp today — ball roll is slower on the Stimpmeter, so add a touch more club on approach shots.'
            : 'Firm fairways today! Press G anytime to switch straight into 9-hole golf or the covered driving range, and Tab for the overhead scout view.',
          'Watch the crosswind off the Weser flats — Q and E switch clubs, Z and X shape draws and fades.',
        ];
      },
    },
  ];

  const namedGaitById = {
    maren: 'unhurried_stroll',
    hannes: 'measured_elder',
    lina: 'brisk_purposeful',
    tarek: 'brisk_purposeful',
    svenja: 'brisk_purposeful',
  };

  const namedNpcs = namedDefs.map((def, idx) => {
    const agent = createSkinnedNpcAgent(def.modelId, { initialPhase: idx * 1.37, wardrobeId: def.id });
    namedLoadTasks.push(() => agent.loadAsset());

    const [wx, wz] = def.anchor;
    const wy = sampleH(wx, wz);
    agent.root.position.set(wx, wy, wz);
    agent.root.rotation.y = def.facingYaw ?? 0;

    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xd9be78,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.y = 0.05;
    agent.root.add(halo);
    root.add(agent.root);

    return {
      ...def,
      gaitStyle: namedGaitById[def.id] || 'brisk_purposeful',
      getRole: (lang = getLang()) =>
        lang === 'de' && NPC_ROLES_DE[def.id] ? NPC_ROLES_DE[def.id] : def.role,
      agent,
      halo,
      haloMat,
      worldPos: agent.root.position,
      phase: idx * 1.37,
      patrolT: 0,
      patrolDir: 1,
      pauseTimer: 0,
      curSpeed: 0,
      smoothYawRate: 0,
      smoothSlope: 0,
      talking: false,
      met: false,
      schedulePresent: true,
      scheduleMode: 'active',
      scheduleSheltered: false,
      scheduleReason: 'Active on site',
    };
  });

  // =========================================================================
  // 2. AMBIENT LIVING BREMEN CROWD (Photorealistic Joggers, Dog-Walker + Real Shepherd, Stroller!)
  // =========================================================================
  const ambientWalkers = [];

  function addAmbientPatrol(waypoints, speed, modelId, opts = {}) {
    const statureScale = opts.statureScale ?? (0.96 + ((ambientWalkers.length * 0.031) % 0.09));
    const agent = createSkinnedNpcAgent(modelId, {
      initialPhase: opts.phase ?? 0,
      statureScale,
      wardrobeId: opts.wardrobeId || modelId,
    });
    ambientLoadTasks.push(() => agent.loadAsset());
    const sampler = buildPolylineSampler(waypoints);
    const startDist = opts.startDist ?? 0;
    const p0 = sampler.sample(startDist);
    agent.root.position.set(p0.x, sampleH(p0.x, p0.z), p0.z);
    agent.root.rotation.y = p0.yaw;
    root.add(agent.root);

    let dog = null;
    if (opts.withDog) {
      dog = createRealShepherdDog();
      ambientLoadTasks.push(() => dog.loadAsset());
      const dp0 = sampler.sample(startDist + 1.55);
      const dx0 = dp0.x - Math.cos(dp0.yaw) * 0.72;
      const dz0 = dp0.z + Math.sin(dp0.yaw) * 0.72;
      dog.root.position.set(dx0, sampleH(dx0, dz0), dz0);
      dog.root.rotation.y = dp0.yaw;
      root.add(dog.root);
    }

    ambientWalkers.push({
      id: opts.scheduleId || `ambient-${ambientWalkers.length}`,
      gaitStyle: opts.gaitStyle || (opts.isJogger ? 'athletic_jogger' : opts.withDog ? 'dog_walker' : 'unhurried_stroll'),
      agent,
      dog,
      sampler,
      dist: startDist,
      x: p0.x,
      z: p0.z,
      yaw: p0.yaw,
      baseSpeed: speed,
      speed,
      curSpeed: speed,
      smoothAvoidLat: 0,
      smoothYawRate: 0,
      smoothSlope: 0,
      scenicPause: 0,
      scenicCooldown: 14.0 + ambientWalkers.length * 6.5,
      withDog: Boolean(opts.withDog),
      isJogger: Boolean(opts.isJogger),
      intervalRunner: Boolean(opts.intervalRunner),
      phase: opts.phase ?? 0,
      schedulePresent: true,
      scheduleMode: 'active',
      scheduleReason: 'Active on site',
    });
  }

  const jogLoop = [
    towerToWorld(-12, -26),
    towerToWorld(82, -26),
    towerToWorld(108, -56),
    towerToWorld(92, -108),
    towerToWorld(-6, -98),
    towerToWorld(-24, -56),
    towerToWorld(-12, -26),
  ];
  addAmbientPatrol(jogLoop, 3.25, 'svenja', {
    scheduleId: 'jogger_interval',
    wardrobeId: 'jogger_interval',
    gaitStyle: 'athletic_jogger',
    isJogger: true,
    intervalRunner: true,
    startDist: 40,
    phase: 0.5,
  });
  addAmbientPatrol(jogLoop, 2.95, 'tarek', {
    scheduleId: 'jogger_tempo',
    wardrobeId: 'jogger_tempo',
    gaitStyle: 'athletic_jogger',
    isJogger: true,
    startDist: 230,
    phase: 2.1,
  });

  // Dog-Walker + real textured German Shepherd strolling around the Sattelplatz & Führring!
  const dogLoop = [
    towerToWorld(14, 24),
    towerToWorld(54, 26),
    towerToWorld(74, 48),
    towerToWorld(46, 62),
    towerToWorld(18, 48),
    towerToWorld(14, 24),
  ];
  addAmbientPatrol(dogLoop, 1.30, 'hannes', {
    scheduleId: 'dog_walker',
    wardrobeId: 'dog_walker',
    gaitStyle: 'dog_walker',
    withDog: true,
    startDist: 25,
    phase: 1.2,
  });

  // Park Visitor strolling calmly from ATLANTIC Hotel terrace across the promenade
  const strollLoop = [
    towerToWorld(-22, 16),
    towerToWorld(28, 12),
    towerToWorld(96, 8),
    towerToWorld(82, -10),
    towerToWorld(-14, -8),
    towerToWorld(-22, 16),
  ];
  addAmbientPatrol(strollLoop, 1.22, 'maren', {
    scheduleId: 'park_stroller',
    wardrobeId: 'park_stroller',
    gaitStyle: 'unhurried_stroll',
    startDist: 90,
    phase: 3.4,
  });

  // =========================================================================
  // 3. LAW-ABIDING GERMAN BREMEN CYCLISTS ON THE EXACT RED-BRICK CYCLEWAYS!
  //    Single-source-of-truth splines from `roadsAndPlaces.getLraCycleways()`:
  //      - North Red Radweg: Westbound (East -> West, Rechtsfahrgebot)
  //      - South Red Radweg: Eastbound (West -> East, Rechtsfahrgebot)
  //    Five distinct riders with individualized speeds, cadences, postures,
  //    coasting rhythms, Wiegetritt launches, StVO Ampel stops & left overtaking.
  // =========================================================================
  const lraCycleways = options?.lraCycleways || buildLraRedCycleways(natureData?.roads);
  const northCyclePts = lraCycleways.north?.length >= 2
    ? lraCycleways.north
    : [[552.2, 204.5], [131.4, 192.5], [-44.0, 189.0], [-136.4, 202.2], [-399.3, 214.0]];
  const southCyclePts = lraCycleways.south?.length >= 2
    ? lraCycleways.south
    : [[-472.4, 223.7], [-142.2, 226.0], [-8.5, 225.9], [368.0, 227.4], [552.4, 227.8]];

  const northCycleSampler = buildPolylineSampler(northCyclePts);
  const southCycleSampler = buildPolylineSampler(southCyclePts);

  // Exact StVO Ampel stop-line arc distances on both red-brick cycleways (before main crosswalk x=-136)
  const northSignalStopDist = findNearestArcDist(northCycleSampler, LRA_INTERSECTION.westStopX - 1.5, 201.0);
  const southSignalStopDist = findNearestArcDist(southCycleSampler, LRA_INTERSECTION.eastStopX + 1.0, 226.2);

  // Anchor initial positions cleanly near Rennplatz & Main Entrance so overtaking & Ampel stops play out live!
  const northRennplatzDist = findNearestArcDist(northCycleSampler, -104.0, 197.6);
  const southRennplatzDist = findNearestArcDist(southCycleSampler, -104.0, 226.1);

  const cyclistDefs = [
    // North Red Radweg (Westbound, East -> West): fast aero commuter catching brisk commuter catching steady Lastenrad!
    {
      id: 'cyclist-0',
      laneId: 'north_westbound',
      sampler: northCycleSampler,
      signalStopDist: northSignalStopDist,
      dist: northRennplatzDist - 125,
      bikeKey: 'city',
      riderId: 'svenja',
      wardrobeId: 'commuter_sporty',
      archetype: 'sporty_ebike',
      frameTint: 0x262c32, // Sleek matte-graphite speed-commuter frame (frees 58.5k tris for pro road peloton!)
      phase: 0.4,
    },
    {
      id: 'cyclist-1',
      laneId: 'north_westbound',
      sampler: northCycleSampler,
      signalStopDist: northSignalStopDist,
      dist: northRennplatzDist - 70,
      bikeKey: 'city',
      riderId: 'lina',
      wardrobeId: 'commuter_city',
      archetype: 'brisk_commuter',
      frameTint: 0x244c36, // Bremen forest green frame
      phase: 1.7,
    },
    {
      id: 'cyclist-2',
      laneId: 'north_westbound',
      sampler: northCycleSampler,
      signalStopDist: northSignalStopDist,
      dist: northRennplatzDist - 26,
      bikeKey: 'cargo',
      riderId: 'hannes',
      wardrobeId: 'commuter_cargo',
      archetype: 'lastenrad_hauler',
      frameTint: null,
      phase: 2.9,
    },
    // South Red Radweg (Eastbound, West -> East): strong fitness grinder catching leisurely upright cruiser!
    {
      id: 'cyclist-3',
      laneId: 'south_eastbound',
      sampler: southCycleSampler,
      signalStopDist: southSignalStopDist,
      dist: southRennplatzDist - 120,
      bikeKey: 'city',
      riderId: 'tarek',
      wardrobeId: 'commuter_grinder',
      archetype: 'grinder_trekking',
      frameTint: 0x7a3426, // Terracotta-rust fitness frame
      phase: 4.1,
    },
    {
      id: 'cyclist-4',
      laneId: 'south_eastbound',
      sampler: southCycleSampler,
      signalStopDist: southSignalStopDist,
      dist: southRennplatzDist - 78,
      bikeKey: 'city',
      riderId: 'maren',
      wardrobeId: 'commuter_cruiser',
      archetype: 'relaxed_cruiser',
      frameTint: 0x223850, // Hansecity navy frame
      phase: 5.3,
    },
  ];

  const cyclists = cyclistDefs.map((def) => {
    const bike = createRealRidingCyclist(def.bikeKey, def.riderId, def.phase, def.frameTint, def.wardrobeId);
    ambientLoadTasks.push(() => bike.loadAsset());
    root.add(bike.root);
    const st = createCyclistState(def, def.sampler, def.signalStopDist, bike, sampleH);
    st.schedulePresent = true;
    st.scheduleMode = 'active';
    st.scheduleReason = 'Active on site';
    return st;
  });

  // =========================================================================
  // 4. IDEMPOTENT ASSET HYDRATION (Named NPCs first, ambient +250 ms when deferred)
  // =========================================================================
  function hydrateAssets() {
    if (hydrationPromise) return hydrationPromise;

    const namedPromise = Promise.all(namedLoadTasks.map((fn) => fn()));
    const ambientPromise = deferAssets
      ? new Promise((resolve) => {
          setTimeout(() => {
            Promise.all(ambientLoadTasks.map((fn) => fn())).then(resolve, resolve);
          }, 250);
        })
      : Promise.all(ambientLoadTasks.map((fn) => fn()));

    hydrationPromise = Promise.all([namedPromise, ambientPromise]).then(() => {
      hydrated = true;
    });
    return hydrationPromise;
  }

  if (!deferAssets) {
    hydrateAssets();
  }

  // =========================================================================
  // 5. DISTANCE LOD & QUALITY TIERS
  // =========================================================================
  const totalAgents = namedNpcs.length + ambientWalkers.length + cyclists.length;
  const lodStats = {
    tier: qualityTier,
    cullDist,
    full: totalAgents,
    throttled: 0,
    paused: 0,
    culled: 0,
    total: totalAgents,
  };

  function setQualityTier(tier) {
    const normalized = tier === 'low' || tier === 'medium' ? tier : 'high';
    qualityTier = normalized;
    cullDist = resolveCullDist(normalized);
    lodStats.tier = qualityTier;
    lodStats.cullDist = cullDist;
  }

  function getLodStats() {
    return { ...lodStats };
  }

  // =========================================================================
  // 6. UPDATE LOOP (Distance LOD, real skeletal AnimationMixers, ecosystem perception, dog trot, smart cyclists!)
  // =========================================================================
  function update(delta, nowSec, playerPos = null, weatherState = null, cameraPos = null, ecosystem = null, audioHooks = null, sleepingHorsePos = null) {
    const dt = Math.min(0.08, Math.max(0.001, delta));
    const dusk = 1 - THREE.MathUtils.smoothstep(weatherState?.daylight ?? 0.8, 0.08, 0.55);
    const rain = weatherState?.rainStrength ?? 0;
    const snow = weatherState?.snowCover ?? 0;
    const lodRef = cameraPos || playerPos;

    // Publish active scheduled pedestrian, dog & cyclist positions to the shared ecosystem blackboard BEFORE stepping!
    if (ecosystem) {
      ecosystem.clearPedestrians();
      for (const npc of namedNpcs) {
        if (!npc.schedulePresent) continue;
        const p = npc.agent.root.position;
        ecosystem.registerPedestrian(
          npc,
          p.x,
          p.z,
          Math.sin(npc.agent.root.rotation.y) * npc.curSpeed,
          Math.cos(npc.agent.root.rotation.y) * npc.curSpeed,
          npc.agent.root.rotation.y,
          0.46,
          'named_npc'
        );
      }
      for (const w of ambientWalkers) {
        if (!w.schedulePresent) continue;
        ecosystem.registerPedestrian(
          w,
          w.x,
          w.z,
          Math.sin(w.yaw) * w.curSpeed,
          Math.cos(w.yaw) * w.curSpeed,
          w.yaw,
          0.44,
          'walker'
        );
        if (w.dog?.init) {
          ecosystem.registerPedestrian(
            w.dog,
            w.dog.x,
            w.dog.z,
            Math.sin(w.dog.yaw) * w.dog.curSpeed,
            Math.cos(w.dog.yaw) * w.dog.curSpeed,
            w.dog.yaw,
            0.38,
            'dog'
          );
        }
      }
      for (const c of cyclists) {
        if (!c.schedulePresent) continue;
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

    // 1. Named interactive NPCs (Bremen temporal schedule, rain sheltering & zero-skate biomechanical gait!)
    for (const npc of namedNpcs) {
      const distPlayer = playerPos
        ? Math.hypot(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z)
        : 999;

      _schedMeta.isTalking = npc.talking;
      _schedMeta.playerDist = distPlayer;
      const sched = evaluateNpcSchedule(npc.id, _schedMeta, weatherState, _schedResult);
      npc.schedulePresent = sched.present;
      npc.scheduleMode = sched.mode;
      npc.scheduleSheltered = sched.sheltered;
      npc.scheduleReason = sched.reason;

      if (!sched.present) {
        npc.agent.root.visible = false;
        setAgentShadows(npc.agent, false);
        npc.haloMat.opacity = 0;
        npc.curSpeed = 0;
        countCulled++;
        continue;
      }

      const distLod = lodRef
        ? Math.hypot(lodRef.x - npc.worldPos.x, lodRef.z - npc.worldPos.z)
        : 0;

      // Shelter-seeking walk OR regular patrol advancement with realistic momentum & slope posture
      let targetSpeed = 0;
      const prevYaw = npc.agent.root.rotation.y;
      if (sched.sheltered && sched.anchorX !== null && sched.anchorZ !== null && !npc.talking) {
        const dxS = sched.anchorX - npc.worldPos.x;
        const dzS = sched.anchorZ - npc.worldPos.z;
        const dS = Math.hypot(dxS, dzS);
        if (dS > 0.32) {
          targetSpeed = 1.48 * (sched.speedMul || 1.0);
          npc.curSpeed += (targetSpeed - npc.curSpeed) * (1 - Math.exp(-dt * 4.5));
          const stepM = Math.min(dS, npc.curSpeed * dt);
          const nx = npc.worldPos.x + (dxS / dS) * stepM;
          const nz = npc.worldPos.z + (dzS / dS) * stepM;
          npc.agent.root.position.set(nx, sampleH(nx, nz), nz);
          const toYaw = Math.atan2(dxS, dzS);
          npc.agent.root.rotation.y += shortestAngleDiff(npc.agent.root.rotation.y, toYaw) * (1 - Math.exp(-dt * 5.5));
        } else if (sched.facingYaw !== null && distPlayer >= 4.2) {
          npc.agent.root.rotation.y += shortestAngleDiff(npc.agent.root.rotation.y, sched.facingYaw) * (1 - Math.exp(-dt * 3.8));
        }
      } else if (!npc.patrolEnd && !npc.talking) {
        // Return smoothly from shelter to dry-weather anchor when rain/storm clears
        const dxA = npc.anchor[0] - npc.worldPos.x;
        const dzA = npc.anchor[1] - npc.worldPos.z;
        const dA = Math.hypot(dxA, dzA);
        if (dA > 0.35) {
          targetSpeed = 1.24 * (sched.speedMul || 1.0);
          npc.curSpeed += (targetSpeed - npc.curSpeed) * (1 - Math.exp(-dt * 4.2));
          const stepM = Math.min(dA, npc.curSpeed * dt);
          const nx = npc.worldPos.x + (dxA / dA) * stepM;
          const nz = npc.worldPos.z + (dzA / dA) * stepM;
          npc.agent.root.position.set(nx, sampleH(nx, nz), nz);
          const toYaw = Math.atan2(dxA, dzA);
          npc.agent.root.rotation.y += shortestAngleDiff(npc.agent.root.rotation.y, toYaw) * (1 - Math.exp(-dt * 5.0));
        } else if (npc.facingYaw !== undefined && distPlayer >= 4.2) {
          npc.agent.root.rotation.y += shortestAngleDiff(npc.agent.root.rotation.y, npc.facingYaw) * (1 - Math.exp(-dt * 3.5));
        }
      } else if (npc.patrolEnd && !npc.talking && distPlayer > 4.2) {
        if (npc.pauseTimer > 0) {
          npc.pauseTimer -= dt;
        } else {
          const ax = npc.anchor[0];
          const az = npc.anchor[1];
          const bx = npc.patrolEnd[0];
          const bz = npc.patrolEnd[1];
          const segLen = Math.max(1, Math.hypot(bx - ax, bz - az));
          const rainPace = 1 + (weatherState?.rainStrength ?? 0) * 0.14;
          targetSpeed = npc.speed * rainPace * (sched.speedMul || 1.0);
          npc.curSpeed += (targetSpeed - npc.curSpeed) * (1 - Math.exp(-dt * 3.8));
          npc.patrolT += (npc.patrolDir * npc.curSpeed * dt) / segLen;
          if (npc.patrolT >= 1) {
            npc.patrolT = 1;
            npc.patrolDir = -1;
            npc.pauseTimer = 3.6;
          } else if (npc.patrolT <= 0) {
            npc.patrolT = 0;
            npc.patrolDir = 1;
            npc.pauseTimer = 3.6;
          }
          const nx = ax + (bx - ax) * npc.patrolT;
          const nz = az + (bz - az) * npc.patrolT;
          const ny = sampleH(nx, nz);
          npc.agent.root.position.set(nx, ny, nz);
          const targetYaw = Math.atan2((bx - ax) * npc.patrolDir, (bz - az) * npc.patrolDir);
          const diff = shortestAngleDiff(npc.agent.root.rotation.y, targetYaw);
          npc.agent.root.rotation.y += diff * (1 - Math.exp(-dt * 4.8));
        }
      }
      if (targetSpeed === 0) {
        npc.curSpeed += (0 - npc.curSpeed) * (1 - Math.exp(-dt * 5.2));
      }
      const curSpeed = npc.curSpeed;
      const yawRateNow = shortestAngleDiff(prevYaw, npc.agent.root.rotation.y) / Math.max(0.008, dt);
      npc.smoothYawRate += (THREE.MathUtils.clamp(yawRateNow, -3, 3) - npc.smoothYawRate) * (1 - Math.exp(-dt * 7));

      // Smooth horizon culling (no harsh pop-in!)
      if (distLod > cullDist && !npc.talking) {
        npc.agent.root.visible = false;
        setAgentShadows(npc.agent, false);
        countCulled++;
        continue;
      }
      npc.agent.root.visible = true;
      const fadeOutSc = npc.talking ? 1.0 : THREE.MathUtils.smoothstep(cullDist, cullDist - 16, distLod);
      npc.agent.root.scale.setScalar(0.01 + 0.99 * fadeOutSc);

      if (distLod <= LOD_FULL_DIST || npc.talking) {
        countFull++;
        setAgentShadows(npc.agent, true);
        npc.agent.lodAccum = 0;

        const rawSlope = sampleSlopePitch(npc.worldPos.x, npc.worldPos.z, npc.agent.root.rotation.y, sampleH);
        npc.smoothSlope += (rawSlope - npc.smoothSlope) * (1 - Math.exp(-dt * 6));
        alignContactShadow(npc.agent.contactShadow, npc.worldPos.x, npc.worldPos.z, npc.agent.root.rotation.y, sampleH);

        // Hall's Proxemics + Ecosystem Stimulus Awareness + Individual Named-NPC Focus!
        let headLookYaw = Math.sin(nowSec * (0.28 + (npc.phase % 0.16)) + npc.phase) * 0.24
          + Math.sin(nowSec * 0.11 + npc.phase * 2.1) * 0.14;
        if (npc.id === 'lina' && cyclists.length > 0 && !npc.talking && distPlayer >= 8.0) {
          // Lina watches passing commuters on the red-brick Radweg right in front of her!
          let nearCyc = null;
          let nearD = 22.0;
          for (let ci = 0; ci < cyclists.length; ci++) {
            const cyc = cyclists[ci];
            const dC = Math.hypot(cyc.x - npc.worldPos.x, cyc.z - npc.worldPos.z);
            if (dC < nearD) {
              nearD = dC;
              nearCyc = cyc;
            }
          }
          if (nearCyc) {
            const toC = Math.atan2(nearCyc.x - npc.worldPos.x, nearCyc.z - npc.worldPos.z);
            headLookYaw = THREE.MathUtils.clamp(shortestAngleDiff(npc.agent.root.rotation.y, toC), -0.82, 0.82);
          }
        } else if (npc.id === 'tarek' && sleepingHorsePos && !npc.talking && distPlayer >= 9.0) {
          // Dr. Tarek periodically turns his gaze gently toward the resting thoroughbred in the meadow
          const toH = Math.atan2(sleepingHorsePos.x - npc.worldPos.x, sleepingHorsePos.z - npc.worldPos.z);
          const horseBias = Math.sin(nowSec * 0.22) * 0.5 + 0.5;
          headLookYaw = THREE.MathUtils.lerp(
            headLookYaw,
            THREE.MathUtils.clamp(shortestAngleDiff(npc.agent.root.rotation.y, toH), -0.75, 0.75),
            horseBias * 0.8
          );
        }
        if (playerPos && (npc.talking || distPlayer < 9.5)) {
          const toPlayerYaw = Math.atan2(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z);
          const bodyDiff = shortestAngleDiff(npc.agent.root.rotation.y, toPlayerYaw);
          if (npc.talking || distPlayer < 4.2) {
            npc.agent.root.rotation.y += bodyDiff * (1 - Math.exp(-dt * 5.0));
            headLookYaw = THREE.MathUtils.clamp(bodyDiff * 0.38, -0.38, 0.38);
          } else {
            headLookYaw = THREE.MathUtils.clamp(bodyDiff, -0.76, 0.76);
          }
        } else if (ecosystem) {
          const stim = ecosystem.getStrongestStimulus(npc.worldPos.x, npc.worldPos.z, 34.0);
          if (stim && stim.score > 0.18) {
            const toStim = Math.atan2(stim.stimulus.x - npc.worldPos.x, stim.stimulus.z - npc.worldPos.z);
            headLookYaw = THREE.MathUtils.clamp(shortestAngleDiff(npc.agent.root.rotation.y, toStim), -0.92, 0.92);
          } else if (ecosystem.isInPlayerFlashlight(npc.worldPos.x, npc.worldPos.z, 13.0)) {
            const toP = Math.atan2(ecosystem.player.x - npc.worldPos.x, ecosystem.player.z - npc.worldPos.z);
            headLookYaw = THREE.MathUtils.clamp(shortestAngleDiff(npc.agent.root.rotation.y, toP), -0.88, 0.88);
          }
        }

        updateSkinnedLocomotion(npc.agent, curSpeed, dt, {
          yaw: npc.agent.root.rotation.y,
          yawRate: npc.smoothYawRate,
          slopePitch: npc.smoothSlope,
          lookYawTarget: headLookYaw,
          isTalking: npc.talking,
          playerDist: distPlayer,
          gaitStyle: npc.gaitStyle,
          weatherState,
          nowSec,
          enableHeadTrack: true,
        });
      } else if (distLod <= LOD_THROTTLE_DIST) {
        countThrottled++;
        setAgentShadows(npc.agent, false);
        npc.agent.lodAccum += dt;
        if (npc.agent.lodAccum >= 1 / 15) {
          const stepDt = npc.agent.lodAccum;
          npc.agent.lodAccum = 0;
          updateSkinnedLocomotion(npc.agent, curSpeed, stepDt, {
            yaw: npc.agent.root.rotation.y,
            lookYawTarget: 0,
            isTalking: false,
            gaitStyle: npc.gaitStyle,
            weatherState,
            nowSec,
            enableHeadTrack: false,
          });
        }
      } else {
        // 95m .. cullDist: visible mesh, paused AnimationMixer
        countPaused++;
        setAgentShadows(npc.agent, false);
      }

      // Soft brass proximity ring fades gently in under 10.5 m
      const targetHalo = distPlayer < 10.5 ? (1 - distPlayer / 10.5) * (npc.met ? 0.28 : 0.62) : 0;
      npc.haloMat.opacity += (targetHalo - npc.haloMat.opacity) * (1 - Math.exp(-dt * 7));
      if (npc.haloMat.opacity > 0.005) {
        npc.halo.scale.setScalar(1.0 + Math.sin(nowSec * 2.4 + npc.phase) * 0.04);
      }
    }

    // 2. Ambient joggers, dog-walker & strollers (Bremen schedule, momentum steering, gait biomechanics & proxemics!)
    for (const w of ambientWalkers) {
      const wSched = evaluateNpcSchedule(w.id, null, weatherState, _schedResult);
      w.schedulePresent = wSched.present;
      w.scheduleMode = wSched.mode;
      w.scheduleReason = wSched.reason;

      if (!wSched.present) {
        w.agent.root.visible = false;
        setAgentShadows(w.agent, false);
        if (w.dog) {
          w.dog.root.visible = false;
          if (w.dog.shadowsEnabled) {
            w.dog.shadowsEnabled = false;
            applyMeshShadows(w.dog.model, false);
          }
        }
        countCulled++;
        continue;
      }

      const st = stepSteeringWalker(w, dt, nowSec, playerPos, sampleH, weatherState, ecosystem, sleepingHorsePos);
      w.speed = st.speed;
      const distLod = lodRef ? Math.hypot(lodRef.x - st.x, lodRef.z - st.z) : 0;

      if (distLod > cullDist) {
        w.agent.root.visible = false;
        setAgentShadows(w.agent, false);
        if (w.dog) {
          w.dog.root.visible = false;
          if (w.dog.shadowsEnabled) {
            w.dog.shadowsEnabled = false;
            applyMeshShadows(w.dog.model, false);
          }
        }
        countCulled++;
        continue;
      }

      w.agent.root.visible = true;
      const wFadeSc = THREE.MathUtils.smoothstep(cullDist, cullDist - 16, distLod);
      w.agent.root.scale.setScalar(0.01 + 0.99 * wFadeSc);
      w.agent.root.position.set(st.x, st.y, st.z);
      w.agent.root.rotation.y = st.yaw;

      const enableShadows = distLod <= LOD_FULL_DIST;
      setAgentShadows(w.agent, enableShadows);

      if (distLod <= LOD_FULL_DIST) {
        countFull++;
        w.agent.lodAccum = 0;
        alignContactShadow(w.agent.contactShadow, st.x, st.z, st.yaw, sampleH);
        const lookYaw = st.glanceYaw !== 0
          ? st.glanceYaw
          : (st.speed < 0.15 ? Math.sin(nowSec * 0.48 + w.phase) * 0.42 : 0);
        updateSkinnedLocomotion(w.agent, st.speed, dt, {
          yaw: st.yaw,
          yawRate: st.yawRate,
          slopePitch: st.slopePitch,
          lookYawTarget: lookYaw,
          playerDist: st.playerDist,
          startled: st.startled,
          gaitStyle: w.gaitStyle,
          weatherState,
          nowSec,
          enableHeadTrack: true,
        });
      } else if (distLod <= LOD_THROTTLE_DIST) {
        countThrottled++;
        w.agent.lodAccum += dt;
        if (w.agent.lodAccum >= 1 / 24) {
          const stepDt = w.agent.lodAccum;
          w.agent.lodAccum = 0;
          updateSkinnedLocomotion(w.agent, st.speed, stepDt, {
            yaw: st.yaw,
            lookYawTarget: 0,
            gaitStyle: w.gaitStyle,
            weatherState,
            nowSec,
            enableHeadTrack: false,
          });
        }
      } else if (st.speed > 0.15) {
        // Keep distant moving joggers/walkers striding smoothly so they never ice-skate frozen!
        countThrottled++;
        w.agent.lodAccum += dt;
        if (w.agent.lodAccum >= 1 / 15) {
          const stepDt = w.agent.lodAccum;
          w.agent.lodAccum = 0;
          updateSkinnedLocomotion(w.agent, st.speed, stepDt, {
            yaw: st.yaw,
            lookYawTarget: 0,
            gaitStyle: w.gaitStyle,
            weatherState,
            nowSec,
            enableHeadTrack: false,
          });
        }
      } else {
        countPaused++;
      }

      if (w.dog) {
        w.dog.root.visible = true;
        w.dog.root.scale.setScalar(0.01 + 0.99 * wFadeSc);
        if (w.dog.shadowsEnabled !== enableShadows) {
          w.dog.shadowsEnabled = enableShadows;
          applyMeshShadows(w.dog.model, enableShadows);
        }
        stepCompanionDog(w.dog, st, dt, nowSec, playerPos, sampleH, ecosystem, audioHooks, weatherState);
      }
    }

    // 3. Law-Abiding German Bremen Cyclists (Red-Brick Radweg, StVO Ampel, Individual Styles, Wardrobe & Exact Two-Bone IK!)
    for (const c of cyclists) {
      const cSched = evaluateNpcSchedule(c.id, null, weatherState, _schedResult);
      c.schedulePresent = cSched.present;
      c.scheduleMode = cSched.mode;
      c.scheduleReason = cSched.reason;

      if (!cSched.present) {
        c.bike.root.visible = false;
        setAgentShadows(c.bike.rider, false);
        if (c.bike.shadowsEnabled) {
          c.bike.shadowsEnabled = false;
          applyMeshShadows(c.bike.bikeModel, false);
        }
        countCulled++;
        continue;
      }

      stepGermanCyclist(c, cyclists, dt, nowSec, sampleH, weatherState, ecosystem, audioHooks, playerPos);

      const distLod = lodRef ? Math.hypot(lodRef.x - c.x, lodRef.z - c.z) : 0;

      if (distLod > cullDist) {
        c.bike.root.visible = false;
        setAgentShadows(c.bike.rider, false);
        if (c.bike.shadowsEnabled) {
          c.bike.shadowsEnabled = false;
          applyMeshShadows(c.bike.bikeModel, false);
        }
        countCulled++;
        continue;
      }

      c.bike.root.visible = true;
      c.bike.root.position.set(c.x, sampleH(c.x, c.z), c.z);
      c.bike.root.rotation.set(0, c.yaw, 0);

      const enableShadows = distLod <= LOD_FULL_DIST;
      setAgentShadows(c.bike.rider, enableShadows);
      if (c.bike.shadowsEnabled !== enableShadows) {
        c.bike.shadowsEnabled = enableShadows;
        applyMeshShadows(c.bike.bikeModel, enableShadows);
      }

      if (weatherState && c.bike.rider.ready) {
        updateNpcWardrobeWeather(c.bike.rider, weatherState);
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

      const cycBraking = c.isBraking || c.yieldState === 'stopped' || c.yieldState === 'traffic_light';
      c.bike.bikeFrontLed.emissiveIntensity = 0.35 + dusk * 2.4 + rain * 0.8;
      c.bike.bikeRearLed.emissiveIntensity = 0.45 + dusk * 2.0 + (cycBraking ? 2.6 : 0);
    }

    lodStats.tier = qualityTier;
    lodStats.cullDist = cullDist;
    lodStats.full = countFull;
    lodStats.throttled = countThrottled;
    lodStats.paused = countPaused;
    lodStats.culled = countCulled;
    lodStats.total = totalAgents;
  }

  function findNearestNpc(playerPos, maxDist = 4.2) {
    if (!playerPos) return null;
    let best = null;
    let bestD = maxDist;
    for (const npc of namedNpcs) {
      if (!npc.schedulePresent || !npc.agent.root.visible) continue;
      const d = Math.hypot(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z);
      if (d < bestD) {
        bestD = d;
        best = npc;
      }
    }
    return best;
  }

  function getNpcById(id) {
    if (!id) return null;
    return namedNpcs.find((n) => n.id === id) || null;
  }

  /**
   * Spatial audio telemetry snapshot for nearby ambient/patrolling walkers and cyclists.
   */
  function getAudioSnapshot(listenerPos) {
    if (!listenerPos) {
      return { nearestWalker: null, nearestCyclist: null };
    }
    const lx = listenerPos.x;
    const ly = listenerPos.y ?? 0;
    const lz = listenerPos.z;

    let nearestWalker = null;
    let bestWalkerDist = Infinity;

    for (const w of ambientWalkers) {
      if (!w.agent.root.visible) continue;
      const pos = w.agent.root.position;
      const dist = Math.hypot(pos.x - lx, pos.y - ly, pos.z - lz);
      if (dist < bestWalkerDist) {
        bestWalkerDist = dist;
        nearestWalker = {
          x: pos.x,
          y: pos.y,
          z: pos.z,
          speed: w.speed,
          isJogger: w.isJogger,
          dist,
        };
      }
    }

    for (const npc of namedNpcs) {
      if (!npc.agent.root.visible || npc.curSpeed <= 0.1) continue;
      const pos = npc.worldPos;
      const dist = Math.hypot(pos.x - lx, pos.y - ly, pos.z - lz);
      if (dist < bestWalkerDist) {
        bestWalkerDist = dist;
        nearestWalker = {
          x: pos.x,
          y: pos.y,
          z: pos.z,
          speed: npc.curSpeed,
          isJogger: false,
          dist,
        };
      }
    }

    let nearestCyclist = null;
    let bestCyclistDist = Infinity;

    for (const c of cyclists) {
      if (!c.bike.root.visible) continue;
      const pos = c.bike.root.position;
      const dist = Math.hypot(pos.x - lx, pos.y - ly, pos.z - lz);
      if (dist < bestCyclistDist) {
        bestCyclistDist = dist;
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

    return { nearestWalker, nearestCyclist };
  }

  const dynamicObstacles = [];
  function getDynamicObstacles() {
    dynamicObstacles.length = 0;
    for (let i = 0; i < namedNpcs.length; i++) {
      const n = namedNpcs[i];
      if (!n.schedulePresent || !n.agent.root.visible) continue;
      const pos = n.agent.root.position;
      dynamicObstacles.push({ x: pos.x, z: pos.z, r: 0.30, yMin: pos.y - 0.2, yMax: pos.y + 1.85 });
    }
    for (let i = 0; i < ambientWalkers.length; i++) {
      const w = ambientWalkers[i];
      if (!w.agent.root.visible) continue;
      const pos = w.agent.root.position;
      dynamicObstacles.push({ x: pos.x, z: pos.z, r: 0.30, yMin: pos.y - 0.2, yMax: pos.y + 1.85 });
      if (w.dog?.root?.visible) {
        const dp = w.dog.root.position;
        dynamicObstacles.push({ x: dp.x, z: dp.z, r: 0.36, yMin: dp.y - 0.2, yMax: dp.y + 1.0 });
      }
    }
    for (let i = 0; i < cyclists.length; i++) {
      const c = cyclists[i];
      if (!c.bike.root.visible) continue;
      const pos = c.bike.root.position;
      dynamicObstacles.push({ x: pos.x, z: pos.z, r: 0.56, yMin: pos.y - 0.2, yMax: pos.y + 1.85 });
    }
    return dynamicObstacles;
  }

  function getCyclistStates() {
    return cyclists.map((c) => {
      const center = c.sampler.sample(c.dist);
      return {
        id: c.id,
        laneId: c.laneId,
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
        stopMix: Math.round(c.stopMix * 100) / 100,
        handSignalLeft: Math.round(c.handSignalLeft * 100) / 100,
        yieldState: c.yieldState,
        latRight: Math.round(c.smoothLatRight * 100) / 100,
        offsetFromRedCenterM: Math.round(Math.hypot(c.x - center.x, c.z - center.z) * 100) / 100,
        redHalfWidthM: lraCycleways.halfWidth ?? 0.95,
      };
    });
  }

  function getScheduleSnapshot(weatherState, proCyclistsList = null) {
    return getScheduleTelemetry(weatherState, {
      namedNpcs,
      ambientWalkers,
      cyclists,
      proCyclists: proCyclistsList,
    });
  }

  return {
    root,
    namedNpcs,
    ambientWalkers,
    cyclists,
    npcCount: totalAgents,
    findNearestNpc,
    getNpcById,
    getAudioSnapshot,
    getDynamicObstacles,
    getCyclistStates,
    getScheduleSnapshot,
    getRedCycleways: () => lraCycleways,
    hydrateAssets,
    isHydrated: () => hydrated,
    setQualityTier,
    setVisible: (visible) => {
      root.visible = Boolean(visible);
    },
    getLodStats,
    update,
  };
}
