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
import { computeProAnklingPitch } from './cyclingBiomechanics.js';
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
};

const NATURAL_WALK_SPEED = 1.45;
const NATURAL_RUN_SPEED = 4.65;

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

// Reusable scratch math objects for zero-GC world-space skeletal pose layering
const _worldUp = new THREE.Vector3(0, 1, 0);
const _tmpRight = new THREE.Vector3();
const _tmpBikeFwd = new THREE.Vector3();
const _tmpParentQ = new THREE.Quaternion();
const _tmpParentInvQ = new THREE.Quaternion();
const _tmpLocalAxis = new THREE.Vector3();
const _tmpDeltaQ = new THREE.Quaternion();

function addWorldBoneRotation(bone, worldAxis, angle) {
  if (!bone || !bone.parent || Math.abs(angle) < 1e-4) return;
  bone.parent.getWorldQuaternion(_tmpParentQ);
  _tmpParentInvQ.copy(_tmpParentQ).invert();
  _tmpLocalAxis.copy(worldAxis).applyQuaternion(_tmpParentInvQ).normalize();
  _tmpDeltaQ.setFromAxisAngle(_tmpLocalAxis, angle);
  bone.quaternion.premultiply(_tmpDeltaQ);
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
function createSkinnedNpcAgent(modelId, { initialPhase = 0, withShadow = true, statureScale = 1.0 } = {}) {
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

/** Drive Idle / Walk / Run / LookAround clip weights smoothly from real world speed + living posture layering. */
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
    weatherState = null,
    nowSec = 0,
    enableHeadTrack = true,
  } = {}
) {
  if (!agent.ready || !agent.mixer) return;
  agent.smoothSpeed += (speed - agent.smoothSpeed) * (1 - Math.exp(-dt * 8.0));
  const sp = agent.smoothSpeed;

  const wMove = THREE.MathUtils.smoothstep(sp, 0.06, 1.05);
  const wRun = THREE.MathUtils.smoothstep(sp, 1.85, 3.6);
  const wWalk = wMove * (1.0 - wRun);
  const wIdle = 1.0 - wMove;

  const idleAct = agent.actions.Idle;
  const walkAct = agent.actions.Walk;
  const runAct = agent.actions.Run;
  const lookAct = agent.actions.LookAround;

  // Occasional subtle LookAround gesture when standing idle & not talking
  const lookCycle = (!isTalking && wIdle > 0.85)
    ? THREE.MathUtils.smoothstep(Math.sin(nowSec * 0.24 + agent.phase), 0.72, 0.96) * 0.65
    : 0;

  if (idleAct) {
    idleAct.setEffectiveWeight(wIdle * (1 - lookCycle * 0.7));
    idleAct.setEffectiveTimeScale(1.0);
  }
  if (lookAct) {
    lookAct.setEffectiveWeight(lookCycle);
    lookAct.setEffectiveTimeScale(0.85);
  }
  if (walkAct) {
    walkAct.setEffectiveWeight(wWalk);
    walkAct.setEffectiveTimeScale(THREE.MathUtils.clamp(sp / NATURAL_WALK_SPEED, 0.55, 1.5));
  }
  if (runAct) {
    runAct.setEffectiveWeight(wRun);
    runAct.setEffectiveTimeScale(THREE.MathUtils.clamp(sp / NATURAL_RUN_SPEED, 0.55, 1.35));
  }

  agent.mixer.update(dt);

  // Subtle weather-coupled damp sheen on jackets & coats strictly during rain/mist (never dry skin!)
  if (weatherState && agent.clothingMats.length) {
    const wet = THREE.MathUtils.smoothstep(weatherState.wetness ?? 0.15, 0.30, 0.90);
    for (let i = 0; i < agent.clothingMats.length; i++) {
      const m = agent.clothingMats[i];
      const mn = (m.name || '').toLowerCase();
      if (mn.includes('body') || mn.includes('skin') || mn.includes('hair') || mn.includes('eye')) continue;
      const baseR = m.userData._baseRoughness ?? 0.90;
      m.roughness = THREE.MathUtils.lerp(baseR, Math.max(0.46, baseR * 0.62), wet * 0.70);
    }
  }

  applyLivingNpcPosture(agent, dt, nowSec, {
    yaw,
    speed: sp,
    yawRate,
    slopePitch,
    lookYawTarget,
    isTalking,
    playerDist,
    weatherState,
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
    model: null,
    shadowsEnabled: true,
    loadAsset() {
      if (loadPromise) return loadPromise;
      loadPromise = loadCachedGltf(DOG_URL)
        .then((gltf) => {
          const clone = cloneStaticGltf(gltf);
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

/** Real textured Bremen bicycle (`bike_city` or `bike_ebike`) + photorealistic seated rider! */
function createRealRidingCyclist(bikeKey, riderModelId, initialPhase = 0) {
  const root = new THREE.Group();
  root.name = `Bremen Cyclist (${riderModelId} on ${bikeKey})`;

  const bikeFrontLed = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    emissive: 0xfff5dc,
    emissiveIntensity: 0.6,
  });
  const bikeRearLed = new THREE.MeshStandardNodeMaterial({
    color: 0xcc1818,
    emissive: 0xff2218,
    emissiveIntensity: 0.7,
  });

  // Subtle StVZO German front white & rear red bike safety LEDs
  const fLed = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), bikeFrontLed);
  fLed.position.set(0, 0.86, 0.52);
  const rLed = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), bikeRearLed);
  rLed.position.set(0, 0.74, -0.68);
  root.add(fLed, rLed);

  // Photorealistic rigged rider seated smoothly above the saddle
  const rider = createSkinnedNpcAgent(riderModelId, { initialPhase, withShadow: false });
  rider.root.position.set(0, 0.14, -0.22);
  root.add(rider.root);

  let bikeLoadPromise = null;
  const bikeState = {
    root,
    rider,
    bikeModel: null,
    shadowsEnabled: true,
    bikeFrontLed,
    bikeRearLed,
    loadAsset() {
      if (!bikeLoadPromise) {
        bikeLoadPromise = Promise.all([
          loadCachedGltf(BIKE_URLS[bikeKey] || BIKE_URLS.city)
            .then((gltf) => {
              const clone = cloneStaticGltf(gltf);
              applyMeshShadows(clone, bikeState.shadowsEnabled);
              bikeState.bikeModel = clone;
              root.add(clone);
            })
            .catch(() => {}),
          rider.loadAsset(),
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

  const sampleH = (x, z) => terrainSystem.sampleTerrainHeight(x, z);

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
      anchor: [-104.8, 198.8],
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

  const namedNpcs = namedDefs.map((def, idx) => {
    const agent = createSkinnedNpcAgent(def.modelId, { initialPhase: idx * 1.37 });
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
    };
  });

  // =========================================================================
  // 2. AMBIENT LIVING BREMEN CROWD (Photorealistic Joggers, Dog-Walker + Real Shepherd, Stroller!)
  // =========================================================================
  const ambientWalkers = [];

  function addAmbientPatrol(waypoints, speed, modelId, opts = {}) {
    const statureScale = opts.statureScale ?? (0.96 + ((ambientWalkers.length * 0.031) % 0.09));
    const agent = createSkinnedNpcAgent(modelId, { initialPhase: opts.phase ?? 0, statureScale });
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
      phase: opts.phase ?? 0,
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
  addAmbientPatrol(jogLoop, 3.25, 'svenja', { isJogger: true, startDist: 40, phase: 0.5 });
  addAmbientPatrol(jogLoop, 2.95, 'tarek', { isJogger: true, startDist: 230, phase: 2.1 });

  // Dog-Walker + real textured German Shepherd strolling around the Sattelplatz & Führring!
  const dogLoop = [
    towerToWorld(14, 24),
    towerToWorld(54, 26),
    towerToWorld(74, 48),
    towerToWorld(46, 62),
    towerToWorld(18, 48),
    towerToWorld(14, 24),
  ];
  addAmbientPatrol(dogLoop, 1.30, 'hannes', { withDog: true, startDist: 25, phase: 1.2 });

  // Park Visitor strolling calmly from ATLANTIC Hotel terrace across the promenade
  const strollLoop = [
    towerToWorld(-22, 16),
    towerToWorld(28, 12),
    towerToWorld(96, 8),
    towerToWorld(82, -10),
    towerToWorld(-14, -8),
    towerToWorld(-22, 16),
  ];
  addAmbientPatrol(strollLoop, 1.22, 'maren', { startDist: 90, phase: 3.4 });

  // =========================================================================
  // 3. BREMEN CYCLISTS ON REAL TEXTURED BIKES ALONG SURVEYED CYCLEWAYS!
  // =========================================================================
  const longPaths = (natureData?.paths || []).filter((p) => {
    const pts = p.points;
    if (!pts || pts.length < 10) return false;
    const nearAllee = pts.some((pt) => pt[1] >= 195 && pt[1] <= 235);
    const span = Math.max(...pts.map((pt) => pt[0])) - Math.min(...pts.map((pt) => pt[0]));
    return nearAllee && span > 180;
  });
  const northCyclePts =
    longPaths.find((p) => p.points.some((pt) => pt[1] < 214))?.points || [
      [420, 203], [120, 205], [-104, 206], [-300, 209],
    ];
  const southCyclePts =
    longPaths.find((p) => p.points.some((pt) => pt[1] > 222))?.points || [
      [-420, 230], [-120, 230], [180, 230], [450, 229],
    ];

  const northCycleSampler = buildPolylineSampler(northCyclePts);
  const southCycleSampler = buildPolylineSampler(southCyclePts);

  const cyclists = [
    { id: 'cyclist-0', sampler: northCycleSampler, dist: 140, speed: 5.8, yaw: 0, bike: createRealRidingCyclist('ebike', 'lina', 0.4) },
    { id: 'cyclist-1', sampler: northCycleSampler, dist: 480, speed: 6.4, yaw: 0, bike: createRealRidingCyclist('city', 'svenja', 1.9) },
    { id: 'cyclist-2', sampler: southCycleSampler, dist: 220, speed: 5.4, yaw: 0, bike: createRealRidingCyclist('ebike', 'tarek', 3.1) },
  ];
  cyclists.forEach((c) => {
    const p0 = c.sampler.sample(c.dist);
    c.yaw = p0.yaw;
    c.bike.root.position.set(p0.x, sampleH(p0.x, p0.z) + 0.04, p0.z);
    c.bike.root.rotation.y = p0.yaw;
    ambientLoadTasks.push(() => c.bike.loadAsset());
    root.add(c.bike.root);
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

  function poseCyclistRider(c, p, stepDt) {
    const rider = c.bike.rider;
    if (!rider.ready || !rider.mixer) return;
    if (rider.actions.Idle) rider.actions.Idle.setEffectiveWeight(1.0);
    if (rider.actions.Walk) rider.actions.Walk.setEffectiveWeight(0.0);
    if (rider.actions.Run) rider.actions.Run.setEffectiveWeight(0.0);
    if (rider.actions.LookAround) rider.actions.LookAround.setEffectiveWeight(0.0);
    rider.mixer.update(stepDt);

    c.bike.root.updateMatrixWorld(true);
    // Character's local left axis (+X) pitches torso forward; forward axis (+Z) rolls laterally
    _tmpRight.set(-Math.cos(p.yaw), 0, Math.sin(p.yaw)).normalize();
    const fwdX = Math.sin(p.yaw);
    const fwdZ = Math.cos(p.yaw);
    const pedal = (c.dist / 0.35) * 1.18;
    const powerSin = Math.sin(pedal);

    // Subtle cadence bike sway & competitive road posture
    const swayAxis = _tmpBikeFwd.set(fwdX, 0, fwdZ).normalize();
    c.bike.root.rotation.z = -powerSin * 0.022;
    addWorldBoneRotation(rider.bones.pelvis, _tmpRight, 0.12);
    addWorldBoneRotation(rider.bones.pelvis, swayAxis, powerSin * 0.032);
    addWorldBoneRotation(rider.bones.spine_01, _tmpRight, 0.18);
    addWorldBoneRotation(rider.bones.spine_02, _tmpRight, 0.16);
    addWorldBoneRotation(rider.bones.spine_02, _worldUp, -powerSin * 0.045);
    addWorldBoneRotation(rider.bones.head, _tmpRight, -0.34);

    // Athletic shock-absorbing reach onto handlebars
    addWorldBoneRotation(rider.bones.upperarm_l, _tmpRight, -0.84 + powerSin * 0.03);
    addWorldBoneRotation(rider.bones.upperarm_r, _tmpRight, -0.84 - powerSin * 0.03);
    addWorldBoneRotation(rider.bones.lowerarm_l, _tmpRight, -0.28);
    addWorldBoneRotation(rider.bones.lowerarm_r, _tmpRight, -0.28);

    // Phase-accurate circular crank-stroke kinematics (thigh + 90°-lagged calf + 16°-20° pro ankling!)
    const lPhase = pedal + Math.PI;
    const rPhase = pedal;
    const lThigh = -0.68 - Math.cos(lPhase - 0.25) * 0.36;
    const lCalf = 0.86 + Math.sin(lPhase + 0.55) * 0.42;
    const rThigh = -0.68 - Math.cos(rPhase - 0.25) * 0.36;
    const rCalf = 0.86 + Math.sin(rPhase + 0.55) * 0.42;

    addWorldBoneRotation(rider.bones.thigh_l, _tmpRight, lThigh);
    addWorldBoneRotation(rider.bones.calf_l, _tmpRight, lCalf);
    addWorldBoneRotation(rider.bones.thigh_r, _tmpRight, rThigh);
    addWorldBoneRotation(rider.bones.calf_r, _tmpRight, rCalf);

    // Natural competitive ankling (16°-20° ROM)
    if (rider.bones.foot_l) {
      addWorldBoneRotation(rider.bones.foot_l, _tmpRight, -0.18 - computeProAnklingPitch(lPhase, 0.35));
    }
    if (rider.bones.foot_r) {
      addWorldBoneRotation(rider.bones.foot_r, _tmpRight, -0.18 - computeProAnklingPitch(rPhase, 0.35));
    }
  }

  // =========================================================================
  // 6. UPDATE LOOP (Distance LOD, real skeletal AnimationMixers, head-tracking, dog trot, pedaling!)
  // =========================================================================
  function update(delta, nowSec, playerPos = null, weatherState = null, cameraPos = null) {
    const dt = Math.min(0.08, Math.max(0.001, delta));
    const dusk = 1 - THREE.MathUtils.smoothstep(weatherState?.daylight ?? 0.8, 0.08, 0.55);
    const lodRef = cameraPos || playerPos;

    let countFull = 0;
    let countThrottled = 0;
    let countPaused = 0;
    let countCulled = 0;

    // 1. Named interactive NPCs
    for (const npc of namedNpcs) {
      const distPlayer = playerPos
        ? Math.hypot(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z)
        : 999;
      const distLod = lodRef
        ? Math.hypot(lodRef.x - npc.worldPos.x, lodRef.z - npc.worldPos.z)
        : 0;

      // Patrol advancement with realistic momentum, acceleration, turn banking & slope posture
      let targetSpeed = 0;
      const prevYaw = npc.agent.root.rotation.y;
      if (npc.patrolEnd && !npc.talking && distPlayer > 4.2) {
        if (npc.pauseTimer > 0) {
          npc.pauseTimer -= dt;
        } else {
          const ax = npc.anchor[0];
          const az = npc.anchor[1];
          const bx = npc.patrolEnd[0];
          const bz = npc.patrolEnd[1];
          const segLen = Math.max(1, Math.hypot(bx - ax, bz - az));
          const rainPace = 1 + (weatherState?.rainStrength ?? 0) * 0.14;
          targetSpeed = npc.speed * rainPace;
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

        // Hall's Proxemics: scenic scan in public zone -> social awareness glance -> full body engagement
        let headLookYaw = Math.sin(nowSec * 0.36 + npc.phase) * 0.20 + Math.sin(nowSec * 0.13 + npc.phase * 2) * 0.12;
        if (playerPos && (npc.talking || distPlayer < 9.5)) {
          const toPlayerYaw = Math.atan2(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z);
          const bodyDiff = shortestAngleDiff(npc.agent.root.rotation.y, toPlayerYaw);
          if (npc.talking || distPlayer < 4.2) {
            npc.agent.root.rotation.y += bodyDiff * (1 - Math.exp(-dt * 5.0));
            headLookYaw = THREE.MathUtils.clamp(bodyDiff * 0.38, -0.38, 0.38);
          } else {
            headLookYaw = THREE.MathUtils.clamp(bodyDiff, -0.76, 0.76);
          }
        }

        updateSkinnedLocomotion(npc.agent, curSpeed, dt, {
          yaw: npc.agent.root.rotation.y,
          yawRate: npc.smoothYawRate,
          slopePitch: npc.smoothSlope,
          lookYawTarget: headLookYaw,
          isTalking: npc.talking,
          playerDist: distPlayer,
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

    // 2. Ambient joggers, dog-walker & strollers (momentum steering, social-force avoidance, slope & proxemics!)
    for (const w of ambientWalkers) {
      const st = stepSteeringWalker(w, dt, nowSec, playerPos, sampleH, weatherState);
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
        const lookYaw = st.speed < 0.15
          ? Math.sin(nowSec * 0.48 + w.phase) * 0.42
          : st.glanceYaw;
        updateSkinnedLocomotion(w.agent, st.speed, dt, {
          yaw: st.yaw,
          yawRate: st.yawRate,
          slopePitch: st.slopePitch,
          lookYawTarget: lookYaw,
          playerDist: st.playerDist,
          weatherState,
          nowSec,
          enableHeadTrack: true,
        });
      } else if (distLod <= LOD_THROTTLE_DIST) {
        countThrottled++;
        w.agent.lodAccum += dt;
        if (w.agent.lodAccum >= 1 / 10) {
          const stepDt = w.agent.lodAccum;
          w.agent.lodAccum = 0;
          updateSkinnedLocomotion(w.agent, st.speed, stepDt, {
            yaw: st.yaw,
            lookYawTarget: 0,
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
        stepCompanionDog(w.dog, st, dt, nowSec, playerPos, sampleH);
      }
    }

    // 3. Bremen cyclists on real textured bikes with seated pedaling skeletons!
    for (const c of cyclists) {
      c.dist = (c.dist + c.speed * dt) % c.sampler.totalLen;
      const p = c.sampler.sample(c.dist);
      c.yaw = p.yaw;
      const distLod = lodRef ? Math.hypot(lodRef.x - p.x, lodRef.z - p.z) : 0;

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
      c.bike.root.position.set(p.x, sampleH(p.x, p.z) + 0.04, p.z);
      c.bike.root.rotation.y = p.yaw;

      const enableShadows = distLod <= LOD_FULL_DIST;
      setAgentShadows(c.bike.rider, enableShadows);
      if (c.bike.shadowsEnabled !== enableShadows) {
        c.bike.shadowsEnabled = enableShadows;
        applyMeshShadows(c.bike.bikeModel, enableShadows);
      }

      if (distLod <= LOD_FULL_DIST) {
        countFull++;
        c.bike.rider.lodAccum = 0;
        poseCyclistRider(c, p, dt);
      } else if (distLod <= LOD_THROTTLE_DIST) {
        countThrottled++;
        c.bike.rider.lodAccum += dt;
        if (c.bike.rider.lodAccum >= 1 / 10) {
          const stepDt = c.bike.rider.lodAccum;
          c.bike.rider.lodAccum = 0;
          poseCyclistRider(c, p, stepDt);
        }
      } else {
        countPaused++;
      }

      c.bike.bikeFrontLed.emissiveIntensity = 0.4 + dusk * 2.4;
      c.bike.bikeRearLed.emissiveIntensity = 0.5 + dusk * 2.0;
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

  return {
    root,
    namedNpcs,
    npcCount: totalAgents,
    findNearestNpc,
    getNpcById,
    getAudioSnapshot,
    getDynamicObstacles,
    hydrateAssets,
    isHydrated: () => hydrated,
    setQualityTier,
    getLodStats,
    update,
  };
}
