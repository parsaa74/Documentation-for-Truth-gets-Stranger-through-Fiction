import * as THREE from 'three/webgpu';

const STORAGE_KEY = 'galopprennbahn_audio_v1';
const DEFAULT_VOLUMES = { master: 0.75, ambience: 0.85, sfx: 0.90, voices: 0.95 };
const FOLEY_MANIFEST_URL = './assets/audio/foley/manifest.json';
const VOICE_MANIFEST_URLS = {
  en: './assets/audio/voices/manifest.json',
  de: './assets/audio/voices/de/manifest.json',
};

export function normalizeVoiceKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[“”„"‘’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeAssetUrl(path) {
  if (!path || typeof path !== 'string') return '';
  if (/^(https?:)?\/\//i.test(path) || path.startsWith('./') || path.startsWith('/')) {
    return path;
  }
  return `./${path}`;
}

function loadStoredVolumes() {
  const out = { ...DEFAULT_VOLUMES };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return out;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (Number.isFinite(parsed.master)) out.master = THREE.MathUtils.clamp(parsed.master, 0, 1);
      if (Number.isFinite(parsed.ambience)) out.ambience = THREE.MathUtils.clamp(parsed.ambience, 0, 1);
      if (Number.isFinite(parsed.sfx)) out.sfx = THREE.MathUtils.clamp(parsed.sfx, 0, 1);
      if (Number.isFinite(parsed.voices)) out.voices = THREE.MathUtils.clamp(parsed.voices, 0, 1);
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return out;
}

function persistVolumes(vols) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(vols));
  } catch {
    // Ignore storage write errors in restricted contexts
  }
}

function extractPoint(obj) {
  if (!obj) return null;
  if (Number.isFinite(obj.x) && Number.isFinite(obj.z)) {
    return { x: obj.x, y: Number.isFinite(obj.y) ? obj.y : 0, z: obj.z };
  }
  const p = obj.pos || obj.position;
  if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
    return { x: p.x, y: Number.isFinite(p.y) ? p.y : 0, z: p.z };
  }
  return null;
}

/**
 * Hybrid procedural + field-recorded foley & 3D spatialized bilingual WebAudio soundscape.
 * Combines Wikimedia Commons Opus foley beds/one-shots with seamless procedural fallbacks,
 * weather-coupled wind & rain, interior acoustic muffling, HRTF spatial traffic, BSAG Line 25
 * electric bus + announcements, resting horse breathing, pond laps, woodland songbirds,
 * walker/cyclist beds + ambient greetings, Muybridge tower projectors, 3D bilingual NPC voices,
 * player bicycle hum, and surface-aware / interactive SFX.
 */
export function createSoundscape() {
  let ctx = null;
  let enabled = false;
  const volumes = loadStoredVolumes();

  // Bus graph nodes
  let masterGain = null;
  let ambienceBus = null;
  let sfxBus = null;
  let voiceBus = null;
  let interiorFilter = null;
  let noiseBuffer = null;
  let ambienceDuckFactor = 1.0;

  // Weather bed nodes (procedural + real foley layers)
  let windGain = null;
  let windFilter = null;
  let windRealGain = null;
  let rainGain = null;
  let rainFilter = null;
  let rainRealGain = null;

  // Spatial HRTF panners & continuous beds
  let trafficAmbiencePanner = null;
  let trafficGain = null;
  let trafficFilter = null;
  let trafficRealGain = null;

  let passCarPanner = null;
  let passCarGain = null;
  let passCarFilter = null;

  let busPanner = null;
  let busVoicePanner = null;
  let busMotorGain = null;
  let busMotorFilter = null;
  let busOsc1 = null;
  let busOsc2 = null;

  let pondPanner = null;
  let pondGain = null;
  let pondRealGain = null;

  let birdsPanner = null;
  let birdsRealGain = null;

  let canopyPanner = null;
  let canopyWindFilter = null;
  let canopyWindGain = null;
  let canopyRealWindFilter = null;
  let canopyRealWindGain = null;
  let canopyRainFilter = null;
  let canopyRainGain = null;
  let canopyRealRainFilter = null;
  let canopyRealRainGain = null;
  let canopyWindRealActive = false;
  let canopyRainRealActive = false;

  let horsePanner = null;
  let horseBreathGain = null;

  let npcPanner = null;
  let npcVoicePanner = null;
  let voicePanner = null;

  let cyclistPanner = null;
  let cyclistGain = null;
  let cyclistFilter = null;
  let cyclistFreehubSrc = null;
  let cyclistFreehubFilter = null;
  let cyclistFreehubGain = null;
  let cyclistEbikeOsc1 = null;
  let cyclistEbikeOsc2 = null;
  let cyclistEbikeFilter = null;
  let cyclistEbikeGain = null;
  let cyclistCargoFilter = null;
  let cyclistCargoLfo = null;
  let cyclistCargoGain = null;
  let _prevBusX = NaN;
  let _prevBusZ = NaN;
  let _prevBusT = 0;
  let _prevCycId = null;
  let _prevCycX = NaN;
  let _prevCycZ = NaN;
  let _prevCycT = 0;

  let towerProjectorPanner = null;
  let projFanGain = null;
  let projRealGain = null;
  let projRealSrc = null;

  // Player bicycle hum & surface-adaptive rear-wheel drift skid (routed to sfxBus)
  let bikeTireGain = null;
  let bikeTireFilter = null;
  let bikeHubGain = null;
  let bikeHubOsc = null;
  let bikeSkidFilter = null;
  let bikeSkidGain = null;

  // Player footstep anti-repetition state (left/right shoe parity + non-colliding noise cursor)
  let footStepParity = 1;
  let stepNoiseCursor = 0.23;

  // Real foley loading state & decoded one-shot buffers
  let foleyLoadStarted = false;
  const foleyLoaded = {
    meadow_wind: false,
    bremen_rain: false,
    horse_breathing: false,
    bremen_birds: false,
    pond_water: false,
    tower_projector: false,
    bremen_traffic: false,
    bus_airbrake: false,
  };
  const foleyBuffers = {
    bus_airbrake: null,
  };

  // Bilingual NPC & world voice manifests, buffer cache, and active playback state
  const voiceManifestPromises = {};
  const voiceManifestCache = {};
  const voiceBufferCache = new Map();
  const voiceBufferInFlight = new Map();
  let activeVoice = null;
  let voicePlayToken = 0;
  let isNpcSpeaking = false;
  let bsagArriveTimer = null;
  let bsagDepartTimer = null;

  // Reusable math objects for zero-GC listener sync
  const _camPos = new THREE.Vector3();
  const _camFwd = new THREE.Vector3(0, 0, -1);
  const _camUp = new THREE.Vector3(0, 1, 0);
  const _camQuat = new THREE.Quaternion();

  // Event scheduler timers
  let nextBirdSec = 0;
  let nextCricketSec = 0;
  let nextNpcStepSec = 0;
  let lastCyclistBellSec = -100;
  let nextShutterClickSec = 0;
  let lastAmbientMoinSec = -100;
  let nextMoinRollSec = 0;
  const thunderTimers = new Set();

  function createSpatialPanner(refDistance = 8, maxDistance = 180, rolloffFactor = 1.35) {
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.maxDistance = maxDistance;
    panner.rolloffFactor = rolloffFactor;
    panner.coneInnerAngle = 360;
    panner.coneOuterAngle = 360;
    panner.coneOuterGain = 1;
    return panner;
  }

  function setPannerPosition(panner, x, y, z, t, tau = 0.06) {
    if (!panner || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    if (panner.positionX) {
      if (tau <= 0) {
        panner.positionX.setValueAtTime(x, t);
        panner.positionY.setValueAtTime(y, t);
        panner.positionZ.setValueAtTime(z, t);
      } else {
        panner.positionX.setTargetAtTime(x, t, tau);
        panner.positionY.setTargetAtTime(y, t, tau);
        panner.positionZ.setTargetAtTime(z, t, tau);
      }
    } else if (typeof panner.setPosition === 'function') {
      panner.setPosition(x, y, z);
    }
  }

  function syncListenerFromCamera(camera, listenerPos, t) {
    const listener = ctx?.listener;
    if (!listener) return false;

    let hasPos = false;
    let hasOrient = false;

    if (camera && typeof camera.getWorldPosition === 'function') {
      camera.getWorldPosition(_camPos);
      hasPos = Number.isFinite(_camPos.x) && Number.isFinite(_camPos.y) && Number.isFinite(_camPos.z);
      if (typeof camera.getWorldQuaternion === 'function') {
        camera.getWorldQuaternion(_camQuat);
        _camFwd.set(0, 0, -1).applyQuaternion(_camQuat).normalize();
        _camUp.set(0, 1, 0).applyQuaternion(_camQuat).normalize();
        hasOrient = true;
      }
    } else if (listenerPos && Number.isFinite(listenerPos.x) && Number.isFinite(listenerPos.z)) {
      _camPos.set(listenerPos.x, Number.isFinite(listenerPos.y) ? listenerPos.y : 1.7, listenerPos.z);
      hasPos = true;
    }

    if (hasPos) {
      if (listener.positionX) {
        listener.positionX.setTargetAtTime(_camPos.x, t, 0.03);
        listener.positionY.setTargetAtTime(_camPos.y, t, 0.03);
        listener.positionZ.setTargetAtTime(_camPos.z, t, 0.03);
      } else if (typeof listener.setPosition === 'function') {
        listener.setPosition(_camPos.x, _camPos.y, _camPos.z);
      }
    }

    if (hasOrient) {
      if (listener.forwardX && listener.upX) {
        listener.forwardX.setTargetAtTime(_camFwd.x, t, 0.03);
        listener.forwardY.setTargetAtTime(_camFwd.y, t, 0.03);
        listener.forwardZ.setTargetAtTime(_camFwd.z, t, 0.03);
        listener.upX.setTargetAtTime(_camUp.x, t, 0.03);
        listener.upY.setTargetAtTime(_camUp.y, t, 0.03);
        listener.upZ.setTargetAtTime(_camUp.z, t, 0.03);
      } else if (typeof listener.setOrientation === 'function') {
        listener.setOrientation(_camFwd.x, _camFwd.y, _camFwd.z, _camUp.x, _camUp.y, _camUp.z);
      }
    }

    return hasPos;
  }

  function applyBusVolumes(tau = 0.08) {
    if (!ctx) return;
    const t = ctx.currentTime;
    if (masterGain) {
      const targetMaster = enabled ? Math.max(0.0001, volumes.master * 0.72) : 0.0001;
      masterGain.gain.setTargetAtTime(targetMaster, t, tau);
    }
    if (ambienceBus) {
      ambienceBus.gain.setTargetAtTime(Math.max(0.0001, volumes.ambience * ambienceDuckFactor), t, tau);
    }
    if (sfxBus) {
      sfxBus.gain.setTargetAtTime(Math.max(0.0001, volumes.sfx), t, tau);
    }
    if (voiceBus) {
      voiceBus.gain.setTargetAtTime(Math.max(0.0001, volumes.voices), t, tau);
    }
  }

  function setAmbienceDuck(ducked) {
    ambienceDuckFactor = ducked ? 0.65 : 1.0;
    if (!ctx || !ambienceBus) return;
    ambienceBus.gain.setTargetAtTime(
      Math.max(0.0001, volumes.ambience * ambienceDuckFactor),
      ctx.currentTime,
      ducked ? 0.08 : 0.22
    );
  }

  function initAudio() {
    if (ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();

    // Generate 3-second pink-ish noise buffer
    const len = ctx.sampleRate * 3;
    noiseBuffer = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const out = noiseBuffer.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
        b6 = white * 0.115926;
      }
    }

    // Core bus graph:
    // masterGain <- ambienceBus <- interiorFilter (outdoor beds) + towerProjectorPanner (direct)
    // masterGain <- sfxBus <- footsteps, golf, flashlight, bell, shutter, discovery, bike hum
    // masterGain <- voiceBus <- voicePanner (NPCs) + busVoicePanner / npcVoicePanner (Bremen world voices)
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0001;
    masterGain.connect(ctx.destination);

    ambienceBus = ctx.createGain();
    ambienceBus.gain.value = Math.max(0.0001, volumes.ambience * ambienceDuckFactor);
    ambienceBus.connect(masterGain);

    sfxBus = ctx.createGain();
    sfxBus.gain.value = Math.max(0.0001, volumes.sfx);
    sfxBus.connect(masterGain);

    voiceBus = ctx.createGain();
    voiceBus.gain.value = Math.max(0.0001, volumes.voices);
    voiceBus.connect(masterGain);

    interiorFilter = ctx.createBiquadFilter();
    interiorFilter.type = 'lowpass';
    interiorFilter.frequency.value = 16000;
    interiorFilter.connect(ambienceBus);

    // 1. Wind bed (procedural + real meadow_wind.ogg layer)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuffer;
    windSrc.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.4;
    windGain = ctx.createGain();
    windGain.gain.value = 0.0;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(interiorFilter);
    windSrc.start();

    windRealGain = ctx.createGain();
    windRealGain.gain.value = 0.0;
    windRealGain.connect(interiorFilter);

    // 2. Rain bed (procedural + real bremen_rain.ogg layer)
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = noiseBuffer;
    rainSrc.loop = true;
    rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'highpass';
    rainFilter.frequency.value = 1100;
    rainGain = ctx.createGain();
    rainGain.gain.value = 0.0;
    rainSrc.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(interiorFilter);
    rainSrc.start();

    rainRealGain = ctx.createGain();
    rainRealGain.gain.value = 0.0;
    rainRealGain.connect(interiorFilter);

    // 3. Spatial Ludwig-Roselius-Allee traffic ambience rumble (+ real bremen_traffic.ogg)
    trafficAmbiencePanner = createSpatialPanner(18, 340, 1.1);
    trafficAmbiencePanner.connect(interiorFilter);
    const trafficSrc = ctx.createBufferSource();
    trafficSrc.buffer = noiseBuffer;
    trafficSrc.loop = true;
    trafficFilter = ctx.createBiquadFilter();
    trafficFilter.type = 'lowpass';
    trafficFilter.frequency.value = 320;
    trafficFilter.Q.value = 0.7;
    trafficGain = ctx.createGain();
    trafficGain.gain.value = 0.0;
    trafficSrc.connect(trafficFilter);
    trafficFilter.connect(trafficGain);
    trafficGain.connect(trafficAmbiencePanner);
    trafficSrc.start(0, 0.35);

    trafficRealGain = ctx.createGain();
    trafficRealGain.gain.value = 0.0;
    trafficRealGain.connect(trafficAmbiencePanner);

    // 4. Spatial passing car tire whoosh (Doppler-shifted bandpass)
    passCarPanner = createSpatialPanner(7, 140, 1.45);
    passCarPanner.connect(interiorFilter);
    const passCarSrc = ctx.createBufferSource();
    passCarSrc.buffer = noiseBuffer;
    passCarSrc.loop = true;
    passCarFilter = ctx.createBiquadFilter();
    passCarFilter.type = 'bandpass';
    passCarFilter.frequency.value = 640;
    passCarFilter.Q.value = 1.1;
    passCarGain = ctx.createGain();
    passCarGain.gain.value = 0.0;
    passCarSrc.connect(passCarFilter);
    passCarFilter.connect(passCarGain);
    passCarGain.connect(passCarPanner);
    passCarSrc.start(0, 0.9);

    // 5. Spatial BSAG electric bus (detuned traction motor whine + real/synth airbrake + departure chime + BSAG voice panner)
    busPanner = createSpatialPanner(9, 180, 1.35);
    busPanner.connect(interiorFilter);
    busVoicePanner = createSpatialPanner(9, 180, 1.35);
    busVoicePanner.connect(voiceBus);
    busOsc1 = ctx.createOscillator();
    busOsc1.type = 'sine';
    busOsc1.frequency.value = 120;
    busOsc2 = ctx.createOscillator();
    busOsc2.type = 'triangle';
    busOsc2.frequency.value = 121.6;
    busMotorFilter = ctx.createBiquadFilter();
    busMotorFilter.type = 'lowpass';
    busMotorFilter.frequency.value = 520;
    busMotorGain = ctx.createGain();
    busMotorGain.gain.value = 0.0;
    busOsc1.connect(busMotorFilter);
    busOsc2.connect(busMotorFilter);
    busMotorFilter.connect(busMotorGain);
    busMotorGain.connect(busPanner);
    busOsc1.start();
    busOsc2.start();

    // 6. Spatial pond water lap (LFO-modulated filtered pink noise)
    pondPanner = createSpatialPanner(5, 85, 1.45);
    pondPanner.connect(interiorFilter);
    const pondSrc = ctx.createBufferSource();
    pondSrc.buffer = noiseBuffer;
    pondSrc.loop = true;
    const pondFilter = ctx.createBiquadFilter();
    pondFilter.type = 'bandpass';
    pondFilter.frequency.value = 580;
    pondFilter.Q.value = 1.5;
    const pondLfoMod = ctx.createGain();
    pondLfoMod.gain.value = 0.65;
    const pondLfo = ctx.createOscillator();
    pondLfo.type = 'sine';
    pondLfo.frequency.value = 0.27;
    const pondLfoDepth = ctx.createGain();
    pondLfoDepth.gain.value = 0.35;
    pondLfo.connect(pondLfoDepth);
    pondLfoDepth.connect(pondLfoMod.gain);
    pondGain = ctx.createGain();
    pondGain.gain.value = 0.0;
    pondSrc.connect(pondFilter);
    pondFilter.connect(pondLfoMod);
    pondLfoMod.connect(pondGain);
    pondGain.connect(pondPanner);
    pondSrc.start(0, 1.4);
    pondLfo.start();

    pondRealGain = ctx.createGain();
    pondRealGain.gain.value = 0.0;
    pondRealGain.connect(pondPanner);

    // 7. Spatial woodland birds panner (+ real bremen_birds.ogg bed)
    birdsPanner = createSpatialPanner(10, 130, 1.25);
    birdsPanner.connect(interiorFilter);
    birdsRealGain = ctx.createGain();
    birdsRealGain.gain.value = 0.0;
    birdsRealGain.connect(birdsPanner);

    // 7a. Spatial overhead woodland canopy bed (seasonal foliage rustle / bare-branch winter whistle + canopy rain patter)
    canopyPanner = createSpatialPanner(7.5, 92, 1.35);
    canopyPanner.connect(interiorFilter);

    const canopyWindSrc = ctx.createBufferSource();
    canopyWindSrc.buffer = noiseBuffer;
    canopyWindSrc.loop = true;
    canopyWindFilter = ctx.createBiquadFilter();
    canopyWindFilter.type = 'bandpass';
    canopyWindFilter.frequency.value = 1150;
    canopyWindFilter.Q.value = 1.0;
    canopyWindGain = ctx.createGain();
    canopyWindGain.gain.value = 0.0;
    canopyWindSrc.connect(canopyWindFilter);
    canopyWindFilter.connect(canopyWindGain);
    canopyWindGain.connect(canopyPanner);
    canopyWindSrc.start(0, 0.73);

    canopyRealWindFilter = ctx.createBiquadFilter();
    canopyRealWindFilter.type = 'bandpass';
    canopyRealWindFilter.frequency.value = 1350;
    canopyRealWindFilter.Q.value = 0.75;
    canopyRealWindGain = ctx.createGain();
    canopyRealWindGain.gain.value = 0.0;
    canopyRealWindFilter.connect(canopyRealWindGain);
    canopyRealWindGain.connect(canopyPanner);

    const canopyRainSrc = ctx.createBufferSource();
    canopyRainSrc.buffer = noiseBuffer;
    canopyRainSrc.loop = true;
    canopyRainFilter = ctx.createBiquadFilter();
    canopyRainFilter.type = 'bandpass';
    canopyRainFilter.frequency.value = 2350;
    canopyRainFilter.Q.value = 1.05;
    canopyRainGain = ctx.createGain();
    canopyRainGain.gain.value = 0.0;
    canopyRainSrc.connect(canopyRainFilter);
    canopyRainFilter.connect(canopyRainGain);
    canopyRainGain.connect(canopyPanner);
    canopyRainSrc.start(0, 1.85);

    canopyRealRainFilter = ctx.createBiquadFilter();
    canopyRealRainFilter.type = 'highpass';
    canopyRealRainFilter.frequency.value = 1480;
    canopyRealRainFilter.Q.value = 0.7;
    canopyRealRainGain = ctx.createGain();
    canopyRealRainGain.gain.value = 0.0;
    canopyRealRainFilter.connect(canopyRealRainGain);
    canopyRealRainGain.connect(canopyPanner);

    // 7b. Spatial sleeping thoroughbred breathing panner (real horse_breathing.ogg)
    horsePanner = createSpatialPanner(3.5, 32, 1.7);
    horsePanner.connect(interiorFilter);
    horseBreathGain = ctx.createGain();
    horseBreathGain.gain.value = 0.0;
    horseBreathGain.connect(horsePanner);

    // 8. Spatial NPC walker footsteps panner + voice panners
    npcPanner = createSpatialPanner(3.5, 32, 1.65);
    npcPanner.connect(interiorFilter);
    npcVoicePanner = createSpatialPanner(3.5, 32, 1.65);
    npcVoicePanner.connect(voiceBus);

    // Dedicated 3D HRTF NPC dialogue panner
    voicePanner = createSpatialPanner(4.5, 40, 1.0);
    voicePanner.connect(voiceBus);

    // 9. Spatial cyclist wheel whirr, freehub ratchet, Bosch/Shimano e-bike whir,
    //    Lastenrad wooden-box Klinker rumble & close-pass bell panner
    cyclistPanner = createSpatialPanner(4.5, 42, 1.55);
    cyclistPanner.connect(interiorFilter);

    // 9a. Base tire-on-Klinker rolling whirr
    const cycSrc = ctx.createBufferSource();
    cycSrc.buffer = noiseBuffer;
    cycSrc.loop = true;
    cyclistFilter = ctx.createBiquadFilter();
    cyclistFilter.type = 'bandpass';
    cyclistFilter.frequency.value = 1080;
    cyclistFilter.Q.value = 1.8;
    cyclistGain = ctx.createGain();
    cyclistGain.gain.value = 0.0;
    cycSrc.connect(cyclistFilter);
    cyclistFilter.connect(cyclistGain);
    cyclistGain.connect(cyclistPanner);
    cycSrc.start(0, 1.9);

    // 9b. City / e-bike coasting freehub ratchet pawl clicking bed (24-tooth procedural impulse loop)
    const sr = ctx.sampleRate || 48000;
    const freehubLen = Math.max(2048, Math.round(sr));
    const freehubBuffer = ctx.createBuffer(1, freehubLen, sr);
    const fhData = freehubBuffer.getChannelData(0);
    const fhTeeth = 24;
    const fhStep = freehubLen / fhTeeth;
    const fhClickSamples = Math.max(8, Math.min(Math.floor(sr * 0.0016), Math.floor(fhStep * 0.38)));
    const f1 = Math.min(3400, sr * 0.32);
    const f2 = Math.min(5900, sr * 0.38);
    const f3 = Math.min(8800, sr * 0.43);
    let fhSeed = 1337;
    for (let tooth = 0; tooth < fhTeeth; tooth++) {
      // Deterministic pawl micro-variation so ratchet sounds organic rather than mechanical
      fhSeed = (fhSeed * 1664525 + 1013904223) >>> 0;
      const ampVar = 0.88 + ((fhSeed & 0xff) / 255) * 0.24;
      const pitchVar = 0.96 + (((fhSeed >>> 8) & 0xff) / 255) * 0.08;
      const jitter = Math.floor((((fhSeed >>> 16) & 0xff) / 255 - 0.5) * Math.min(18, fhStep * 0.04));
      const startIdx = Math.max(0, Math.min(freehubLen - fhClickSamples - 1, Math.floor(tooth * fhStep) + jitter));
      for (let i = 0; i < fhClickSamples; i++) {
        const u = i / sr;
        const attack = i < 4 ? i / 4 : 1.0;
        const tailFade = i > fhClickSamples - 10 ? (fhClickSamples - i) / 10 : 1.0;
        const env = attack * tailFade * Math.exp(-u / 0.00032);
        fhSeed = (fhSeed * 1664525 + 1013904223) >>> 0;
        const microNoise = ((fhSeed & 0xffff) / 32768 - 1.0) * 0.36;
        const ping =
          0.42 * Math.sin(2 * Math.PI * f1 * pitchVar * u) +
          0.28 * Math.sin(2 * Math.PI * f2 * pitchVar * u) +
          0.16 * Math.sin(2 * Math.PI * f3 * pitchVar * u);
        fhData[startIdx + i] += (ping + microNoise) * env * 0.38 * ampVar;
      }
    }
    cyclistFreehubSrc = ctx.createBufferSource();
    cyclistFreehubSrc.buffer = freehubBuffer;
    cyclistFreehubSrc.loop = true;
    cyclistFreehubFilter = ctx.createBiquadFilter();
    cyclistFreehubFilter.type = 'bandpass';
    cyclistFreehubFilter.frequency.value = 3400;
    cyclistFreehubFilter.Q.value = 1.05;
    cyclistFreehubGain = ctx.createGain();
    cyclistFreehubGain.gain.value = 0.0;
    cyclistFreehubSrc.connect(cyclistFreehubFilter);
    cyclistFreehubFilter.connect(cyclistFreehubGain);
    cyclistFreehubGain.connect(cyclistPanner);
    cyclistFreehubSrc.start();

    // 9c. E-bike pedaling Bosch/Shimano electric planetary-gear hub-motor whir
    cyclistEbikeOsc1 = ctx.createOscillator();
    cyclistEbikeOsc1.type = 'sine';
    cyclistEbikeOsc1.frequency.value = 340;
    cyclistEbikeOsc2 = ctx.createOscillator();
    cyclistEbikeOsc2.type = 'sine';
    cyclistEbikeOsc2.frequency.value = 843;
    const cyclistEbikeHarmGain = ctx.createGain();
    cyclistEbikeHarmGain.gain.value = 0.28;
    cyclistEbikeFilter = ctx.createBiquadFilter();
    cyclistEbikeFilter.type = 'bandpass';
    cyclistEbikeFilter.frequency.value = 720;
    cyclistEbikeFilter.Q.value = 0.85;
    cyclistEbikeGain = ctx.createGain();
    cyclistEbikeGain.gain.value = 0.0;
    cyclistEbikeOsc1.connect(cyclistEbikeFilter);
    cyclistEbikeOsc2.connect(cyclistEbikeHarmGain);
    cyclistEbikeHarmGain.connect(cyclistEbikeFilter);
    cyclistEbikeFilter.connect(cyclistEbikeGain);
    cyclistEbikeGain.connect(cyclistPanner);
    cyclistEbikeOsc1.start();
    cyclistEbikeOsc2.start();

    // 9d. Lastenrad (cargo) warm hollow wooden-box rolling rumble on Klinker bricks
    const cycCargoSrc = ctx.createBufferSource();
    cycCargoSrc.buffer = noiseBuffer;
    cycCargoSrc.loop = true;
    cyclistCargoFilter = ctx.createBiquadFilter();
    cyclistCargoFilter.type = 'bandpass';
    cyclistCargoFilter.frequency.value = 165;
    cyclistCargoFilter.Q.value = 1.65;
    const cycCargoMod = ctx.createGain();
    cycCargoMod.gain.value = 0.78;
    cyclistCargoLfo = ctx.createOscillator();
    cyclistCargoLfo.type = 'sine';
    cyclistCargoLfo.frequency.value = 16;
    const cycCargoLfoDepth = ctx.createGain();
    cycCargoLfoDepth.gain.value = 0.22;
    cyclistCargoLfo.connect(cycCargoLfoDepth);
    cycCargoLfoDepth.connect(cycCargoMod.gain);
    cyclistCargoGain = ctx.createGain();
    cyclistCargoGain.gain.value = 0.0;
    cycCargoSrc.connect(cyclistCargoFilter);
    cyclistCargoFilter.connect(cycCargoMod);
    cycCargoMod.connect(cyclistCargoGain);
    cyclistCargoGain.connect(cyclistPanner);
    cycCargoSrc.start(0, 0.42);
    cyclistCargoLfo.start();

    // 10. Tower Muybridge projector panner (DIRECT to ambienceBus, bypasses interiorFilter)
    towerProjectorPanner = createSpatialPanner(4.5, 65, 1.45);
    towerProjectorPanner.connect(ambienceBus);
    projFanGain = ctx.createGain();
    projFanGain.gain.value = 0.0;
    projFanGain.connect(towerProjectorPanner);

    projRealGain = ctx.createGain();
    projRealGain.gain.value = 0.0;
    projRealGain.connect(towerProjectorPanner);

    const fanNoiseSrc = ctx.createBufferSource();
    fanNoiseSrc.buffer = noiseBuffer;
    fanNoiseSrc.loop = true;
    const fanNoiseFilter = ctx.createBiquadFilter();
    fanNoiseFilter.type = 'bandpass';
    fanNoiseFilter.frequency.value = 240;
    fanNoiseFilter.Q.value = 2.1;
    const fanNoiseSub = ctx.createGain();
    fanNoiseSub.gain.value = 0.72;
    fanNoiseSrc.connect(fanNoiseFilter);
    fanNoiseFilter.connect(fanNoiseSub);
    fanNoiseSub.connect(projFanGain);
    fanNoiseSrc.start(0, 0.6);

    const fanHumOsc = ctx.createOscillator();
    fanHumOsc.type = 'sine';
    fanHumOsc.frequency.value = 100;
    const fanHumSub = ctx.createGain();
    fanHumSub.gain.value = 0.22;
    fanHumOsc.connect(fanHumSub);
    fanHumSub.connect(projFanGain);
    fanHumOsc.start();

    // 11. Subtle player bicycle tire & freewheel hum
    const bikeSrc = ctx.createBufferSource();
    bikeSrc.buffer = noiseBuffer;
    bikeSrc.loop = true;
    bikeTireFilter = ctx.createBiquadFilter();
    bikeTireFilter.type = 'bandpass';
    bikeTireFilter.frequency.value = 540;
    bikeTireFilter.Q.value = 1.2;
    bikeTireGain = ctx.createGain();
    bikeTireGain.gain.value = 0.0;
    bikeSrc.connect(bikeTireFilter);
    bikeTireFilter.connect(bikeTireGain);
    bikeTireGain.connect(sfxBus);
    bikeSrc.start(0, 2.2);

    bikeHubOsc = ctx.createOscillator();
    bikeHubOsc.type = 'triangle';
    bikeHubOsc.frequency.value = 160;
    const bikeHubFilter = ctx.createBiquadFilter();
    bikeHubFilter.type = 'lowpass';
    bikeHubFilter.frequency.value = 460;
    bikeHubGain = ctx.createGain();
    bikeHubGain.gain.value = 0.0;
    bikeHubOsc.connect(bikeHubFilter);
    bikeHubFilter.connect(bikeHubGain);
    bikeHubGain.connect(sfxBus);
    bikeHubOsc.start();

    const bikeSkidSrc = ctx.createBufferSource();
    bikeSkidSrc.buffer = noiseBuffer;
    bikeSkidSrc.loop = true;
    bikeSkidFilter = ctx.createBiquadFilter();
    bikeSkidFilter.type = 'bandpass';
    bikeSkidFilter.frequency.value = 1800;
    bikeSkidFilter.Q.value = 2.4;
    bikeSkidGain = ctx.createGain();
    bikeSkidGain.gain.value = 0.0;
    bikeSkidSrc.connect(bikeSkidFilter);
    bikeSkidFilter.connect(bikeSkidGain);
    bikeSkidGain.connect(sfxBus);
    bikeSkidSrc.start(0, 1.1);
  }

  // --- Real field-recorded foley loader (graceful procedural fallback) ---

  async function fetchAndDecodeAudio(url) {
    if (!ctx || !url || typeof fetch !== 'function') return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      if (!ctx) return null;
      return await ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  function startFoleyLoop(buffer, destNode, onSource = null, offsetShift = 0) {
    if (!ctx || !buffer || !destNode) return false;
    try {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(destNode);
      const rawOffset =
        buffer.duration > 1
          ? offsetShift + Math.random() * Math.min(2.0, buffer.duration * 0.25)
          : 0;
      const offset = buffer.duration > 0 ? rawOffset % buffer.duration : 0;
      src.start(0, offset);
      if (typeof onSource === 'function') onSource(src);
      return true;
    } catch {
      return false;
    }
  }

  async function loadFoleyAssets() {
    if (foleyLoadStarted || !ctx || typeof fetch !== 'function') return;
    foleyLoadStarted = true;
    let manifest = null;
    try {
      const res = await fetch(FOLEY_MANIFEST_URL);
      if (!res.ok) return;
      manifest = await res.json();
    } catch {
      return;
    }
    const assets = Array.isArray(manifest?.assets) ? manifest.assets : [];
    if (!assets.length) return;

    const handlers = {
      'meadow_wind.ogg': (buf) => {
        if (startFoleyLoop(buf, windRealGain)) foleyLoaded.meadow_wind = true;
        if (startFoleyLoop(buf, canopyRealWindFilter, null, 6.2)) canopyWindRealActive = true;
      },
      'bremen_rain.ogg': (buf) => {
        if (startFoleyLoop(buf, rainRealGain)) foleyLoaded.bremen_rain = true;
        if (startFoleyLoop(buf, canopyRealRainFilter, null, 6.8)) canopyRainRealActive = true;
      },
      'horse_breathing.ogg': (buf) => {
        if (startFoleyLoop(buf, horseBreathGain)) foleyLoaded.horse_breathing = true;
      },
      'bremen_birds.ogg': (buf) => {
        if (startFoleyLoop(buf, birdsRealGain)) foleyLoaded.bremen_birds = true;
      },
      'pond_water.ogg': (buf) => {
        if (startFoleyLoop(buf, pondRealGain)) foleyLoaded.pond_water = true;
      },
      'tower_projector.ogg': (buf) => {
        if (startFoleyLoop(buf, projRealGain, (src) => {
          projRealSrc = src;
        })) {
          foleyLoaded.tower_projector = true;
        }
      },
      'bremen_traffic.ogg': (buf) => {
        if (startFoleyLoop(buf, trafficRealGain)) foleyLoaded.bremen_traffic = true;
      },
      'bus_airbrake.ogg': (buf) => {
        foleyBuffers.bus_airbrake = buf;
        foleyLoaded.bus_airbrake = true;
      },
    };

    await Promise.allSettled(
      assets.map(async (asset) => {
        const fname = asset?.filename;
        const handler = handlers[fname];
        if (!handler) return;
        const url = normalizeAssetUrl(asset.path || `./assets/audio/foley/${fname}`);
        const buffer = await fetchAndDecodeAudio(url);
        if (buffer && ctx) handler(buffer);
      })
    );
  }

  // --- Spatial 3D bilingual NPC & Bremen world voice system ---

  function indexVoiceManifest(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const byText = new Map();
    if (raw.byText && typeof raw.byText === 'object') {
      for (const [k, v] of Object.entries(raw.byText)) {
        const nk = normalizeVoiceKey(k);
        if (nk && v?.file) {
          byText.set(nk, { ...v, file: normalizeAssetUrl(v.file) });
        }
      }
    }
    const byPrefix = [];
    if (Array.isArray(raw.byPrefix)) {
      for (const entry of raw.byPrefix) {
        const np = normalizeVoiceKey(entry?.prefix);
        if (np && entry?.file) {
          byPrefix.push({ ...entry, file: normalizeAssetUrl(entry.file), normPrefix: np });
        }
      }
      byPrefix.sort((a, b) => b.normPrefix.length - a.normPrefix.length);
    }
    let world = null;
    if (raw.world && typeof raw.world === 'object') {
      world = {
        bsagArrive: raw.world.bsagArrive?.file
          ? { ...raw.world.bsagArrive, file: normalizeAssetUrl(raw.world.bsagArrive.file) }
          : null,
        bsagDepart: raw.world.bsagDepart?.file
          ? { ...raw.world.bsagDepart, file: normalizeAssetUrl(raw.world.bsagDepart.file) }
          : null,
        ambientMoin: Array.isArray(raw.world.ambientMoin)
          ? raw.world.ambientMoin
              .filter((m) => m?.file)
              .map((m) => ({ ...m, file: normalizeAssetUrl(m.file) }))
          : [],
      };
    }
    return { byText, byPrefix, world };
  }

  function loadVoiceManifest(lang = 'en') {
    const key = lang === 'de' ? 'de' : 'en';
    if (Object.prototype.hasOwnProperty.call(voiceManifestCache, key)) {
      return Promise.resolve(voiceManifestCache[key]);
    }
    if (voiceManifestPromises[key]) return voiceManifestPromises[key];

    const url = VOICE_MANIFEST_URLS[key];
    voiceManifestPromises[key] = (async () => {
      if (typeof fetch !== 'function') {
        voiceManifestCache[key] = null;
        return null;
      }
      try {
        const res = await fetch(url);
        if (!res.ok) {
          voiceManifestCache[key] = null;
          return null;
        }
        const raw = await res.json();
        const indexed = indexVoiceManifest(raw);
        voiceManifestCache[key] = indexed;
        return indexed;
      } catch {
        voiceManifestCache[key] = null;
        return null;
      }
    })();
    return voiceManifestPromises[key];
  }

  async function loadVoiceBuffer(url) {
    if (!ctx || !url) return null;
    if (voiceBufferCache.has(url)) return voiceBufferCache.get(url);
    if (voiceBufferInFlight.has(url)) return voiceBufferInFlight.get(url);
    const p = fetchAndDecodeAudio(url).then((buf) => {
      voiceBufferInFlight.delete(url);
      if (buf) voiceBufferCache.set(url, buf);
      return buf;
    });
    voiceBufferInFlight.set(url, p);
    return p;
  }

  function resolveVoiceEntry(manifest, npcId, normText) {
    if (!manifest || !normText) return null;
    const exact = manifest.byText.get(normText);
    if (exact && (!npcId || !exact.npc || exact.npc === npcId)) {
      return exact;
    }
    if (exact) return exact;
    for (let i = 0; i < manifest.byPrefix.length; i++) {
      const entry = manifest.byPrefix[i];
      if ((!npcId || entry.npc === npcId) && normText.startsWith(entry.normPrefix)) {
        return entry;
      }
    }
    return null;
  }

  function stopNpcVoice() {
    voicePlayToken++;
    if (activeVoice && ctx) {
      const { src, gain } = activeVoice;
      activeVoice = null;
      try {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.025);
        src.onended = null;
        src.stop(now + 0.03);
        setTimeout(() => {
          try {
            gain.disconnect();
          } catch {
            // ignore
          }
        }, 60);
      } catch {
        // already stopped
      }
    } else {
      activeVoice = null;
    }
    isNpcSpeaking = false;
    setAmbienceDuck(false);
  }

  async function playNpcVoice(npcId, lineText, worldPos = null, lang = 'en') {
    if (!enabled) return false;
    initAudio();
    if (!ctx || !voiceBus) return false;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }

    // Stop any currently speaking NPC clip immediately (25 ms fade-out)
    stopNpcVoice();
    const token = ++voicePlayToken;

    const normText = normalizeVoiceKey(lineText);
    if (!normText) return false;

    const reqLang = lang === 'de' ? 'de' : 'en';
    let entry = null;
    const primaryManifest = await loadVoiceManifest(reqLang);
    if (token !== voicePlayToken || !enabled) return false;
    entry = resolveVoiceEntry(primaryManifest, npcId, normText);

    if (!entry && reqLang !== 'en') {
      const fallbackManifest = await loadVoiceManifest('en');
      if (token !== voicePlayToken || !enabled) return false;
      entry = resolveVoiceEntry(fallbackManifest, npcId, normText);
    }

    if (!entry?.file) return false;
    const buffer = await loadVoiceBuffer(entry.file);
    if (!buffer || !enabled || !ctx || token !== voicePlayToken) return false;

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    if (!enabled || token !== voicePlayToken) return false;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const clipGain = ctx.createGain();
    clipGain.gain.setValueAtTime(0.0001, now);
    clipGain.gain.linearRampToValueAtTime(1.0, now + 0.012);

    const pt = extractPoint(worldPos);
    if (pt && voicePanner) {
      setPannerPosition(voicePanner, pt.x, pt.y + 1.55, pt.z, now, 0);
      src.connect(clipGain);
      clipGain.connect(voicePanner);
    } else {
      src.connect(clipGain);
      clipGain.connect(voiceBus);
    }

    activeVoice = { src, gain: clipGain };
    isNpcSpeaking = true;
    setAmbienceDuck(true);

    src.onended = () => {
      if (activeVoice?.src === src) {
        activeVoice = null;
        isNpcSpeaking = false;
        setAmbienceDuck(false);
      }
      try {
        clipGain.disconnect();
      } catch {
        // ignore
      }
    };

    try {
      src.start(now);
      return true;
    } catch {
      if (activeVoice?.src === src) {
        activeVoice = null;
        isNpcSpeaking = false;
        setAmbienceDuck(false);
      }
      return false;
    }
  }

  async function playWorldVoice(fileUrl, destNode, gainLevel = 0.9) {
    if (!enabled || !ctx || !fileUrl || !destNode) return false;
    const buffer = await loadVoiceBuffer(fileUrl);
    if (!buffer || !enabled || !ctx) return false;
    try {
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gainLevel, now);
      src.connect(g);
      g.connect(destNode);
      src.onended = () => {
        try {
          g.disconnect();
        } catch {
          // ignore
        }
      };
      src.start(now);
      return true;
    } catch {
      return false;
    }
  }

  function clearBusVoiceTimers() {
    if (bsagArriveTimer !== null) {
      clearTimeout(bsagArriveTimer);
      bsagArriveTimer = null;
    }
    if (bsagDepartTimer !== null) {
      clearTimeout(bsagDepartTimer);
      bsagDepartTimer = null;
    }
  }

  // --- Synthesized / real spatial one-shots ---

  function triggerBusBrakeHiss(t) {
    if (!ctx || !busPanner) return;
    if (foleyBuffers.bus_airbrake) {
      try {
        const src = ctx.createBufferSource();
        src.buffer = foleyBuffers.bus_airbrake;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.62, t);
        src.connect(g);
        g.connect(busPanner);
        src.onended = () => {
          try {
            g.disconnect();
          } catch {
            // ignore
          }
        };
        src.start(t);
        return;
      } catch {
        // fall through to procedural airbrake synth
      }
    }
    if (!noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(2800, t);
    flt.frequency.exponentialRampToValueAtTime(1150, t + 0.44);
    flt.Q.value = 1.6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.exponentialRampToValueAtTime(0.32, t + 0.035);
    env.gain.exponentialRampToValueAtTime(0.0005, t + 0.48);
    src.connect(flt);
    flt.connect(env);
    env.connect(busPanner);
    src.start(t, Math.random() * 2.0, 0.52);
  }

  function triggerBusDepartureChime(t) {
    if (!ctx || !busPanner) return;
    // Iconic BSAG 2-tone descending warning chime: 880 Hz -> 660 Hz
    const notes = [
      { freq: 880, start: 0, dur: 0.24 },
      { freq: 660, start: 0.19, dur: 0.34 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t + n.start);
      g.gain.setValueAtTime(0.0008, t + n.start);
      g.gain.exponentialRampToValueAtTime(0.18, t + n.start + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0005, t + n.start + n.dur);
      osc.connect(g);
      g.connect(busPanner);
      osc.start(t + n.start);
      osc.stop(t + n.start + n.dur + 0.03);
    }
  }

  function triggerSongbirdPhrase(t, gainScale = 1.0) {
    if (!ctx || !birdsPanner) return;
    const notes = 2 + Math.floor(Math.random() * 4);
    const baseFreq = 2500 + Math.random() * 1700;
    let offset = 0;
    for (let i = 0; i < notes; i++) {
      const dur = 0.075 + Math.random() * 0.095;
      const start = t + offset;
      const carrier = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const env = ctx.createGain();

      const f0 = baseFreq * (0.86 + Math.random() * 0.34);
      const f1 = f0 * (Math.random() > 0.45 ? 1.18 : 0.82);
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(f0, start);
      carrier.frequency.exponentialRampToValueAtTime(f1, start + dur);

      mod.type = 'sine';
      mod.frequency.setValueAtTime(24 + Math.random() * 44, start);
      modGain.gain.setValueAtTime(90 + Math.random() * 190, start);

      env.gain.setValueAtTime(0.0006, start);
      env.gain.exponentialRampToValueAtTime(
        Math.max(0.001, (0.085 + Math.random() * 0.04) * gainScale),
        start + 0.012
      );
      env.gain.exponentialRampToValueAtTime(0.0005, start + dur);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(env);
      env.connect(birdsPanner);

      carrier.start(start);
      mod.start(start);
      carrier.stop(start + dur + 0.02);
      mod.stop(start + dur + 0.02);
      offset += dur + 0.045 + Math.random() * 0.07;
    }
  }

  function triggerSummerCricket(t, level = 0.045) {
    if (!ctx || !interiorFilter) return;
    const pulses = 3 + Math.floor(Math.random() * 3);
    const freq = 4150 + Math.random() * 480;
    for (let i = 0; i < pulses; i++) {
      const start = t + i * 0.055;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.0004, start);
      g.gain.exponentialRampToValueAtTime(level, start + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0004, start + 0.036);
      osc.connect(g);
      g.connect(interiorFilter);
      osc.start(start);
      osc.stop(start + 0.042);
    }
  }

  function synthThunderNow(intensity = 0.85, distM = 700) {
    if (!enabled || !ctx || !noiseBuffer || !interiorFilter) return;
    const t = ctx.currentTime;
    const prox = THREE.MathUtils.clamp(1.25 - distM / 1250, 0.35, 1.0);
    const gainBase = THREE.MathUtils.clamp(intensity * prox, 0.25, 1.0);

    // 1. Sharp mid-low crack for closer strikes (< 980 m)
    if (distM < 980) {
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = noiseBuffer;
      const crackFlt = ctx.createBiquadFilter();
      crackFlt.type = 'bandpass';
      crackFlt.frequency.setValueAtTime(380 + prox * 360, t);
      crackFlt.frequency.exponentialRampToValueAtTime(95, t + 0.72);
      crackFlt.Q.value = 0.75;
      const crackEnv = ctx.createGain();
      crackEnv.gain.setValueAtTime(0.001, t);
      crackEnv.gain.exponentialRampToValueAtTime(0.54 * gainBase, t + 0.032);
      crackEnv.gain.exponentialRampToValueAtTime(0.0008, t + 0.78);
      crackSrc.connect(crackFlt);
      crackFlt.connect(crackEnv);
      crackEnv.connect(interiorFilter);
      crackSrc.start(t, Math.random() * 1.4, 0.85);
    }

    // 2. Deep rolling North-Sea thunder rumble (layered multi-swell sub-bass noise, peak <= 0.85)
    const dur = 2.8 + (1 - prox) * 1.8 + Math.random() * 0.9;
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = noiseBuffer;
    rumbleSrc.loop = true;
    const rumbleFlt = ctx.createBiquadFilter();
    rumbleFlt.type = 'lowpass';
    rumbleFlt.frequency.setValueAtTime(140 + prox * 110, t);
    rumbleFlt.frequency.exponentialRampToValueAtTime(52, t + dur);
    rumbleFlt.Q.value = 1.2;
    const rumbleEnv = ctx.createGain();
    rumbleEnv.gain.setValueAtTime(0.001, t);
    rumbleEnv.gain.linearRampToValueAtTime(0.68 * gainBase, t + 0.22);
    rumbleEnv.gain.linearRampToValueAtTime(0.36 * gainBase, t + dur * 0.36);
    rumbleEnv.gain.linearRampToValueAtTime(0.56 * gainBase, t + dur * 0.56);
    rumbleEnv.gain.linearRampToValueAtTime(0.28 * gainBase, t + dur * 0.74);
    rumbleEnv.gain.exponentialRampToValueAtTime(0.0006, t + dur);
    rumbleSrc.connect(rumbleFlt);
    rumbleFlt.connect(rumbleEnv);
    rumbleEnv.connect(interiorFilter);
    rumbleSrc.start(t, Math.random() * 2.0);
    rumbleSrc.stop(t + dur + 0.05);
  }

  function triggerThunder(intensity = 0.85, distM = 700, delaySec = 1.2) {
    if (!enabled || !ctx) return;
    const delayMs = Math.max(0, Math.round(delaySec * 1000));
    if (delayMs < 30) {
      synthThunderNow(intensity, distM);
      return;
    }
    const timer = setTimeout(() => {
      thunderTimers.delete(timer);
      synthThunderNow(intensity, distM);
    }, delayMs);
    thunderTimers.add(timer);
  }

  function triggerNpcStep(t, level = 0.14) {
    if (!ctx || !noiseBuffer || !npcPanner) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = 720 + Math.random() * 280;
    flt.Q.value = 1.2;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0008, t);
    env.gain.exponentialRampToValueAtTime(Math.max(0.01, level), t + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0005, t + 0.095);
    src.connect(flt);
    flt.connect(env);
    env.connect(npcPanner);
    src.start(t, Math.random() * 2.2, 0.12);
  }

  function triggerProjectorShutterClick(t, amp = 0.14) {
    if (!ctx || !noiseBuffer || !towerProjectorPanner) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = 1800 + (Math.random() - 0.5) * 160;
    flt.Q.value = 2.8;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0008, t);
    env.gain.exponentialRampToValueAtTime(Math.max(0.001, amp), t + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0005, t + 0.026);
    src.connect(flt);
    flt.connect(env);
    env.connect(towerProjectorPanner);
    src.start(t, Math.random() * 2.4, 0.032);
  }

  function resolveBellPitchMul(pitchMul) {
    if (typeof pitchMul === 'number' && Number.isFinite(pitchMul)) {
      return THREE.MathUtils.clamp(pitchMul, 0.55, 1.65);
    }
    if (typeof pitchMul === 'string') {
      if (pitchMul === 'cargo' || pitchMul === 'lastenrad_hauler') return 0.78;
      if (pitchMul === 'ebike' || pitchMul === 'sporty_ebike') return 1.18;
      if (pitchMul === 'grinder_trekking') return 1.08;
      if (pitchMul === 'relaxed_cruiser') return 0.94;
      return 1.0;
    }
    return 1.0;
  }

  function resolveCyclistBellPitch(cyclist) {
    if (!cyclist) return 1.0;
    if (Number.isFinite(cyclist.bellPitchMul)) {
      return THREE.MathUtils.clamp(cyclist.bellPitchMul, 0.55, 1.65);
    }
    const bikeKey = cyclist.bikeKey;
    let base = bikeKey === 'cargo' ? 0.78 : bikeKey === 'ebike' ? 1.17 : 1.0;
    // Deterministic subtle per-cyclist pitch individuality when cyclist.id is provided
    if (typeof cyclist.id === 'string' && cyclist.id.length > 0) {
      let h = 0;
      for (let i = 0; i < cyclist.id.length; i++) {
        h = (h * 31 + cyclist.id.charCodeAt(i)) & 0xffff;
      }
      base += ((h % 13) / 12 - 0.5) * 0.09;
    }
    return THREE.MathUtils.clamp(base, 0.55, 1.65);
  }

  function synthBellPartial(destNode, startTime, freq, amp, decay) {
    if (!ctx || !destNode || amp <= 0.0005) return 0;
    const nyquistSafe = Math.min(freq, (ctx.sampleRate || 48000) * 0.45);
    if (nyquistSafe < 120) return 0;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(nyquistSafe, startTime);
    g.gain.setValueAtTime(0.0006, startTime);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, amp), startTime + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0004, startTime + decay);
    osc.connect(g);
    g.connect(destNode);
    osc.onended = () => {
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // ignore
      }
    };
    const endDur = decay + 0.03;
    osc.start(startTime);
    osc.stop(startTime + endDur);
    return endDur;
  }

  function synthBikeBellInto(destNode, t, gainScale = 1.0, pitchMul = 1.0) {
    if (!ctx || !destNode) return 0.7;
    const mul = resolveBellPitchMul(pitchMul);

    // Authentic German brass bell dome morphing by pitchMul:
    //  - mul >= 1.12: sporty commuter crisp high alloy ping (tight strike, nimble decay)
    //  - mul ~= 1.00: classic Bremen mid-tone brass city bell ("tring-tring")
    //  - mul <= 0.88: heavy Lastenrad deeper classic double-ring (wider cadence, warm shell sustain)
    const decayScale = THREE.MathUtils.clamp(1 / Math.pow(mul, 0.55), 0.78, 1.32);
    const highPingMix = THREE.MathUtils.smoothstep(mul, 1.06, 1.24);
    const deepCargoMix = THREE.MathUtils.smoothstep(0.95, 0.76, mul);

    const strikeGap = THREE.MathUtils.clamp(0.105 + deepCargoMix * 0.032 - highPingMix * 0.022, 0.078, 0.145);
    const strike1Gain = gainScale * (0.94 + highPingMix * 0.08);
    const strike2Gain = gainScale * THREE.MathUtils.lerp(1.0, 0.44, highPingMix);
    const upperBright = THREE.MathUtils.lerp(1.0, 0.84, highPingMix);

    let maxEndOffset = 0;

    for (let s = 0; s < 2; s++) {
      const offset = s === 0 ? 0 : strikeGap;
      const st = t + offset;
      const sGain = s === 0 ? strike1Gain : strike2Gain;
      const strikePitch = mul * (s === 1 ? 1.0 - deepCargoMix * 0.035 : 1.0);
      const j0 = 1 + (Math.random() - 0.5) * 0.006;
      const j1 = 1 + (Math.random() - 0.5) * 0.006;
      const j2 = 1 + (Math.random() - 0.5) * 0.006;

      // Core brass dome partials (exact 2320 / 4650 / 6180 Hz baseline when mul === 1.0)
      const d0 = synthBellPartial(destNode, st, 2320 * strikePitch * j0, 0.22 * sGain, 0.48 * decayScale);
      const d1 = synthBellPartial(destNode, st, 4650 * strikePitch * j1, 0.11 * upperBright * sGain, 0.34 * decayScale);
      const d2 = synthBellPartial(destNode, st, 6180 * strikePitch * j2, 0.055 * upperBright * sGain, 0.20 * decayScale);
      let localMax = Math.max(d0, d1, d2);

      // Warm lower shell resonance for larger/deeper brass domes (Lastenrad)
      if (deepCargoMix > 0.02) {
        const dLow = synthBellPartial(
          destNode,
          st,
          1165 * strikePitch * (1 + (Math.random() - 0.5) * 0.004),
          0.072 * deepCargoMix * sGain,
          0.56 * decayScale
        );
        if (dLow > localMax) localMax = dLow;
      }

      // Crisp metallic striker ping shimmer for compact sporty alloy commuter bells
      if (highPingMix > 0.05 && s === 0) {
        const dPing = synthBellPartial(destNode, st, 3490 * strikePitch, 0.052 * highPingMix * sGain, 0.065);
        if (dPing > localMax) localMax = dPing;
      }

      if (offset + localMax > maxEndOffset) {
        maxEndOffset = offset + localMax;
      }
    }

    return maxEndOffset;
  }

  function muteCyclistPassBy(t, tau = 0.14) {
    if (cyclistGain) cyclistGain.gain.setTargetAtTime(0.0, t, tau);
    if (cyclistFreehubGain) cyclistFreehubGain.gain.setTargetAtTime(0.0, t, 0.07);
    if (cyclistEbikeGain) cyclistEbikeGain.gain.setTargetAtTime(0.0, t, 0.08);
    if (cyclistCargoGain) cyclistCargoGain.gain.setTargetAtTime(0.0, t, tau);
  }

  // --- Public API ---

  function getVolumes() {
    return { ...volumes };
  }

  function setVolumes(patch = {}) {
    if (patch && typeof patch === 'object') {
      if (Number.isFinite(patch.master)) volumes.master = THREE.MathUtils.clamp(patch.master, 0, 1);
      if (Number.isFinite(patch.ambience)) volumes.ambience = THREE.MathUtils.clamp(patch.ambience, 0, 1);
      if (Number.isFinite(patch.sfx)) volumes.sfx = THREE.MathUtils.clamp(patch.sfx, 0, 1);
      if (Number.isFinite(patch.voices)) volumes.voices = THREE.MathUtils.clamp(patch.voices, 0, 1);
    }
    persistVolumes(volumes);
    applyBusVolumes(0.08);
    return getVolumes();
  }

  async function setEnabled(next) {
    enabled = Boolean(next);
    if (enabled) {
      initAudio();
      if (ctx?.state === 'suspended') await ctx.resume();
      loadFoleyAssets();
      loadVoiceManifest('en');
    } else {
      clearBusVoiceTimers();
      for (const timer of thunderTimers) clearTimeout(timer);
      thunderTimers.clear();
      stopNpcVoice();
    }
    applyBusVolumes(0.18);
    return enabled;
  }

  function update(nowSec, weatherState, surfaceType = 'turf', spatialCtx = null) {
    if (!enabled || !ctx || !windGain || !rainGain) return;
    const t = ctx.currentTime;
    const windStr = weatherState?.windStrength ?? 0.35;
    const rainStr = weatherState?.rainStrength ?? 0;
    const snowStr = weatherState?.snowStrength ?? 0;
    const stormStr = weatherState?.stormStrength ?? 0;
    const iceStr = weatherState?.iceStrength ?? 0;
    const birdAct = weatherState?.birdActivity ?? 1.0;
    const pollenStr = weatherState?.pollenStrength ?? 0;
    const wetness = weatherState?.wetness ?? 0;
    const daylight = weatherState?.daylight ?? 0.6;
    const foliageBare = THREE.MathUtils.clamp(weatherState?.foliageBare ?? 0, 0, 1);
    const foliageAutumn = THREE.MathUtils.clamp(weatherState?.foliageAutumn ?? 0, 0, 1);

    // 1. Weather beds & interior lowpass (real meadow_wind.ogg & bremen_rain.ogg crossfade smoothly over synth)
    const gust = 0.72 + 0.28 * Math.sin(nowSec * 0.42) + 0.15 * Math.sin(nowSec * 1.13);
    const stormWindBoost = 1 + stormStr * 0.42 + snowStr * 0.22;
    const windAmt = THREE.MathUtils.clamp(windStr * 0.28 * gust * stormWindBoost, 0.02, 0.62);
    const windSynthScale = foleyLoaded.meadow_wind ? 0.18 : 1.0;
    windGain.gain.setTargetAtTime(windAmt * windSynthScale, t, 0.25);
    windFilter.frequency.setTargetAtTime(220 + windStr * 290 * gust + stormStr * 140, t, 0.25);
    if (windRealGain) {
      const windRealAmt = foleyLoaded.meadow_wind
        ? THREE.MathUtils.clamp(windStr * 0.36 * gust * stormWindBoost, 0.025, 0.64)
        : 0.0;
      windRealGain.gain.setTargetAtTime(windRealAmt, t, 0.25);
    }

    const rainAmt = THREE.MathUtils.clamp(rainStr * (0.48 + stormStr * 0.16), 0, 0.62);
    const rainActive = rainStr > 0.02;
    const rainSynthScale = foleyLoaded.bremen_rain && rainActive ? 0.15 : 1.0;
    rainGain.gain.setTargetAtTime(rainActive ? rainAmt * rainSynthScale : 0.0, t, 0.25);
    rainFilter.frequency.setTargetAtTime(1400 - rainStr * 520, t, 0.25);
    if (rainRealGain) {
      const rainRealAmt = foleyLoaded.bremen_rain && rainActive
        ? THREE.MathUtils.clamp(rainStr * (0.52 + stormStr * 0.16), 0, 0.64)
        : 0.0;
      rainRealGain.gain.setTargetAtTime(rainRealAmt, t, 0.25);
    }

    // Gentle summer dusk/night meadow crickets
    if (pollenStr > 0.25 && daylight < 0.34 && rainStr < 0.2 && snowStr < 0.05 && nowSec >= nextCricketSec) {
      triggerSummerCricket(t, 0.032 + Math.random() * 0.022);
      nextCricketSec = nowSec + 1.4 + Math.random() * 3.1;
    }

    const inside = surfaceType === 'concrete_interior';
    interiorFilter.frequency.setTargetAtTime(inside ? 780 : 16000, t, 0.22);

    // 2. Listener sync (safe when spatialCtx is null/partial)
    const hasListener = spatialCtx
      ? syncListenerFromCamera(spatialCtx.camera, spatialCtx.listenerPos, t)
      : false;

    const bremenSnap = spatialCtx?.bremen2026Snap || null;
    const natureSnap = spatialCtx?.natureSnap || null;
    const npcSnap = spatialCtx?.npcSnap || null;
    const projState = spatialCtx?.projectionState || null;
    const enWorldVoices = voiceManifestCache.en?.world || null;

    // 3. Ludwig-Roselius-Allee traffic ambience rumble (+ real bremen_traffic.ogg)
    const lraPt = extractPoint(bremenSnap?.lraPoint);
    if (lraPt && trafficAmbiencePanner) {
      setPannerPosition(trafficAmbiencePanner, lraPt.x, lraPt.y, lraPt.z, t, 0.12);
      const wetBoost = 1 + wetness * 0.55;
      trafficFilter.frequency.setTargetAtTime(280 + wetness * 260, t, 0.25);
      const trafficSynthScale = foleyLoaded.bremen_traffic ? 0.18 : 1.0;
      trafficGain.gain.setTargetAtTime(0.18 * wetBoost * trafficSynthScale, t, 0.25);
      if (trafficRealGain) {
        trafficRealGain.gain.setTargetAtTime(foleyLoaded.bremen_traffic ? 0.34 * wetBoost : 0.0, t, 0.25);
      }
    } else {
      if (trafficGain) trafficGain.gain.setTargetAtTime(0.0, t, 0.25);
      if (trafficRealGain) trafficRealGain.gain.setTargetAtTime(0.0, t, 0.25);
    }

    // 4. Passing car tire whoosh + Doppler bandpass shift from radial velocity
    const car = bremenSnap?.nearestCar;
    const carPt = extractPoint(car);
    if (carPt && passCarPanner && (car.speed ?? 0) > 0.3) {
      const dx = carPt.x - _camPos.x;
      const dy = carPt.y - _camPos.y;
      const dz = carPt.z - _camPos.z;
      const dist = Number.isFinite(car.dist) ? car.dist : hasListener ? Math.hypot(dx, dy, dz) : 999;
      if (dist < 110) {
        setPannerPosition(passCarPanner, carPt.x, carPt.y, carPt.z, t, 0.05);
        const speedNorm = THREE.MathUtils.clamp((car.speed ?? 0) / 14, 0, 1.3);
        let dopplerMul = 1.0;
        if (hasListener && dist > 0.5 && Number.isFinite(car.vx) && Number.isFinite(car.vz)) {
          const vRad = (car.vx * dx + car.vz * dz) / dist; // negative = approaching, positive = receding
          dopplerMul = THREE.MathUtils.clamp(343 / (343 + vRad * 2.4), 0.72, 1.38);
        }
        const baseFreq = (480 + speedNorm * 420 + wetness * 280) * dopplerMul;
        passCarFilter.frequency.setTargetAtTime(THREE.MathUtils.clamp(baseFreq, 240, 2600), t, 0.08);
        const distFade = 1 - THREE.MathUtils.smoothstep(dist, 35, 105);
        const level = speedNorm * (0.28 + wetness * 0.14) * distFade;
        passCarGain.gain.setTargetAtTime(level, t, 0.08);
      } else {
        passCarGain.gain.setTargetAtTime(0.0, t, 0.15);
      }
    } else if (passCarGain) {
      passCarGain.gain.setTargetAtTime(0.0, t, 0.15);
    }

    // 5. BSAG electric bus traction whine + real/synth airbrake + departure chime + Line 25 announcements
    const bus = bremenSnap?.bus;
    const busPt = extractPoint(bus);
    if (busPt && busPanner) {
      setPannerPosition(busPanner, busPt.x, busPt.y + 1.4, busPt.z, t, 0.08);
      if (busVoicePanner) {
        setPannerPosition(busVoicePanner, busPt.x, busPt.y + 1.8, busPt.z, t, 0.08);
      }
      const busSpeed = Math.max(0, bus.speed ?? 0);
      const dx = busPt.x - _camPos.x;
      const dy = busPt.y - _camPos.y;
      const dz = busPt.z - _camPos.z;
      const dist = hasListener ? Math.hypot(dx, dy, dz) : 999;
      const inRange = dist < 145;
      let busDopplerMul = 1.0;
      if (hasListener && !bus.onboard && inRange && dist > 1.0 && busSpeed > 0.4) {
        let bvx = bus.vx;
        let bvz = bus.vz;
        if (!Number.isFinite(bvx) || !Number.isFinite(bvz)) {
          const dtBus = nowSec - _prevBusT;
          if (Number.isFinite(_prevBusX) && dtBus > 0.005 && dtBus < 0.25) {
            const stepX = busPt.x - _prevBusX;
            const stepZ = busPt.z - _prevBusZ;
            if (stepX * stepX + stepZ * stepZ < 36) {
              bvx = stepX / dtBus;
              bvz = stepZ / dtBus;
            }
          }
        }
        if (Number.isFinite(bvx) && Number.isFinite(bvz)) {
          const vRad = (bvx * dx + bvz * dz) / dist;
          busDopplerMul = THREE.MathUtils.clamp(343 / (343 + vRad * 1.9), 0.82, 1.22);
        }
      }
      _prevBusX = busPt.x;
      _prevBusZ = busPt.z;
      _prevBusT = nowSec;
      const motorPitch = (108 + busSpeed * 28) * busDopplerMul;
      busOsc1.frequency.setTargetAtTime(motorPitch, t, 0.12);
      busOsc2.frequency.setTargetAtTime(motorPitch * 1.013, t, 0.12);
      busMotorFilter.frequency.setTargetAtTime(THREE.MathUtils.clamp((260 + busSpeed * 75) * busDopplerMul, 180, 1800), t, 0.12);
      const speedMix = THREE.MathUtils.clamp(busSpeed / 11, 0, 1);
      const idleHum = bus.stopped ? 0.015 : 0.025;
      const distFade = bus.onboard ? 0.85 : inRange ? 1 - THREE.MathUtils.smoothstep(dist, 50, 140) : 0;
      busMotorGain.gain.setTargetAtTime((idleHum + speedMix * 0.13) * distFade, t, 0.15);

      if ((inRange || bus.onboard) && bus.justStopped) {
        triggerBusBrakeHiss(t);
        const atRennplatz = !bus.arrivedStopId || String(bus.arrivedStopId).startsWith('rennplatz');
        if (atRennplatz && (bus.onboard || dist < 65) && enWorldVoices?.bsagArrive?.file && busVoicePanner) {
          if (bsagArriveTimer !== null) clearTimeout(bsagArriveTimer);
          const arriveFile = enWorldVoices.bsagArrive.file;
          bsagArriveTimer = setTimeout(() => {
            bsagArriveTimer = null;
            if (enabled && ctx && busVoicePanner) {
              playWorldVoice(arriveFile, busVoicePanner, bus.onboard ? 1.0 : 0.92);
            }
          }, 550);
        } else if (bus.onboard) {
          playBusTransitChime();
        }
      }
      if ((inRange || bus.onboard) && bus.justDeparted) {
        triggerBusDepartureChime(t);
        const leftRennplatzWest =
          (!bus.departedStopId || bus.departedStopId === 'rennplatz_w') && bus.direction !== 'east';
        if (leftRennplatzWest && (bus.onboard || dist < 55) && enWorldVoices?.bsagDepart?.file && busVoicePanner) {
          if (bsagDepartTimer !== null) clearTimeout(bsagDepartTimer);
          const departFile = enWorldVoices.bsagDepart.file;
          bsagDepartTimer = setTimeout(() => {
            bsagDepartTimer = null;
            if (enabled && ctx && busVoicePanner) {
              playWorldVoice(departFile, busVoicePanner, bus.onboard ? 1.0 : 0.90);
            }
          }, 300);
        }
      }
    } else if (busMotorGain) {
      _prevBusX = NaN;
      busMotorGain.gain.setTargetAtTime(0.0, t, 0.2);
    }

    // 6. Pond water lap (+ real pond_water.ogg; hushes cleanly when Bremen ponds freeze over in Winter!)
    const pondPt = extractPoint(natureSnap?.nearestPond);
    const openWaterFactor = Math.max(0, 1 - iceStr * 0.92);
    if (pondPt && pondPanner && openWaterFactor > 0.05) {
      const dist = Number.isFinite(natureSnap.nearestPond.dist)
        ? natureSnap.nearestPond.dist
        : hasListener
          ? Math.hypot(pondPt.x - _camPos.x, pondPt.y - _camPos.y, pondPt.z - _camPos.z)
          : 999;
      if (dist < 75) {
        setPannerPosition(pondPanner, pondPt.x, pondPt.y, pondPt.z, t, 0.15);
        const fade = (1 - THREE.MathUtils.smoothstep(dist, 12, 72)) * openWaterFactor;
        const amp = (0.10 + windStr * 0.09) * fade;
        pondGain.gain.setTargetAtTime(foleyLoaded.pond_water ? amp * 0.16 : amp, t, 0.25);
        if (pondRealGain) {
          pondRealGain.gain.setTargetAtTime(
            foleyLoaded.pond_water ? (0.28 + windStr * 0.16) * fade : 0.0,
            t,
            0.25
          );
        }
      } else {
        pondGain.gain.setTargetAtTime(0.0, t, 0.25);
        if (pondRealGain) pondRealGain.gain.setTargetAtTime(0.0, t, 0.25);
      }
    } else {
      if (pondGain) pondGain.gain.setTargetAtTime(0.0, t, 0.25);
      if (pondRealGain) pondRealGain.gain.setTargetAtTime(0.0, t, 0.25);
    }

    // 7. Daytime woodland songbirds (scaled by season — lush in Spring, quiet in Winter & storms)
    const woodPt = extractPoint(natureSnap?.nearestWoodland);
    const woodDist = woodPt
      ? Number.isFinite(natureSnap.nearestWoodland.dist)
        ? natureSnap.nearestWoodland.dist
        : hasListener
          ? Math.hypot(woodPt.x - _camPos.x, woodPt.y - _camPos.y, woodPt.z - _camPos.z)
          : 999
      : 999;
    if (woodPt && birdsPanner && daylight > 0.2 && rainStr < 0.55 && stormStr < 0.3 && snowStr < 0.45 && birdAct > 0.1) {
      if (woodDist < 105) {
        setPannerPosition(birdsPanner, woodPt.x, woodPt.y, woodPt.z, t, 0.2);
        if (birdsRealGain) {
          if (foleyLoaded.bremen_birds) {
            const fade = 1 - THREE.MathUtils.smoothstep(woodDist, 18, 102);
            const dayFactor = THREE.MathUtils.smoothstep(daylight, 0.2, 0.45);
            const rainFactor = 1 - THREE.MathUtils.smoothstep(rainStr, 0.25, 0.55);
            birdsRealGain.gain.setTargetAtTime(0.46 * fade * dayFactor * rainFactor * birdAct, t, 0.35);
          } else {
            birdsRealGain.gain.setTargetAtTime(0.0, t, 0.3);
          }
        }
        if (nowSec >= nextBirdSec) {
          const paceMul = 1 / Math.max(0.35, birdAct);
          if (foleyLoaded.bremen_birds) {
            triggerSongbirdPhrase(t, 0.35 * birdAct);
            nextBirdSec = nowSec + (7.5 + Math.random() * 11.0) * paceMul;
          } else {
            triggerSongbirdPhrase(t, Math.min(1.25, birdAct));
            nextBirdSec = nowSec + (1.9 + Math.random() * 4.2) * paceMul;
          }
        }
      } else if (birdsRealGain) {
        birdsRealGain.gain.setTargetAtTime(0.0, t, 0.3);
      }
    } else if (birdsRealGain) {
      birdsRealGain.gain.setTargetAtTime(0.0, t, 0.3);
    }

    // 7a. 3D HRTF overhead woodland canopy bed (seasonal leaf rustle / winter bare-branch whistle + rain patter & post-rain drip)
    if (woodPt && canopyPanner && woodDist < 88) {
      setPannerPosition(canopyPanner, woodPt.x, woodPt.y, woodPt.z, t, 0.16);
      const canopyFade = 1 - THREE.MathUtils.smoothstep(woodDist, 10, 86);
      const canopyGust = Math.max(
        0.18,
        0.68 + 0.30 * Math.sin(nowSec * 0.35 + 1.2) + 0.16 * Math.sin(nowSec * 0.91 + 2.35)
      );
      const leafCoverage = THREE.MathUtils.clamp(1 - foliageBare * 0.85, 0.15, 1.0);
      const dryLeafFactor = THREE.MathUtils.clamp(foliageAutumn * (1 - foliageBare * 0.75), 0, 1);
      const bareBranchFactor = THREE.MathUtils.smoothstep(foliageBare, 0.25, 0.78);

      // Morph bandpass from warm spring/summer foliage -> crisp dry autumn leaves -> resonant bare winter branches
      const leafFreq = 920 + windStr * 460 * canopyGust + dryLeafFactor * 640 + stormStr * 240;
      const branchFreq = 460 + windStr * 360 * canopyGust + stormStr * 180 + snowStr * 110;
      const targetCanopyFreq = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(leafFreq, branchFreq, bareBranchFactor),
        320,
        3200
      );
      const targetCanopyQ = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(0.95 + dryLeafFactor * 0.32, 3.1 + windStr * 0.55, bareBranchFactor),
        0.7,
        4.0
      );
      canopyWindFilter.frequency.setTargetAtTime(targetCanopyFreq, t, 0.24);
      canopyWindFilter.Q.setTargetAtTime(targetCanopyQ, t, 0.28);

      const leafEnergy = THREE.MathUtils.clamp(
        windStr * (0.28 + dryLeafFactor * 0.08) * canopyGust * stormWindBoost * leafCoverage,
        0,
        0.42
      );
      const bareEnergy =
        bareBranchFactor *
        THREE.MathUtils.clamp(Math.max(0, windStr - 0.18) * 0.24 * canopyGust * stormWindBoost, 0, 0.22);
      const leafSynthScale = canopyWindRealActive ? 0.20 : 1.0;
      canopyWindGain.gain.setTargetAtTime((leafEnergy * leafSynthScale + bareEnergy) * canopyFade, t, 0.25);

      if (canopyRealWindFilter && canopyRealWindGain) {
        const realWindFreq = THREE.MathUtils.clamp(
          1120 + dryLeafFactor * 620 + windStr * 320 * canopyGust,
          850,
          2600
        );
        canopyRealWindFilter.frequency.setTargetAtTime(realWindFreq, t, 0.24);
        const realLeafAmt = canopyWindRealActive
          ? THREE.MathUtils.clamp(
              windStr *
                (0.34 + dryLeafFactor * 0.10) *
                canopyGust *
                stormWindBoost *
                leafCoverage *
                (1 - bareBranchFactor * 0.82),
              0,
              0.48
            ) * canopyFade
          : 0.0;
        canopyRealWindGain.gain.setTargetAtTime(realLeafAmt, t, 0.25);
      }

      // Overhead broadleaf rain patter + gentle post-rain wet-canopy drip shaken by gusts
      const canopyRainCoverage = THREE.MathUtils.clamp(1 - foliageBare * 0.68, 0.28, 1.0);
      const wetDripAmt =
        wetness > 0.32 && snowStr < 0.15
          ? THREE.MathUtils.smoothstep(wetness, 0.32, 0.95) *
            (0.045 + windStr * 0.075 * canopyGust) *
            leafCoverage
          : 0.0;
      const canopyRainDrive = rainActive
        ? THREE.MathUtils.clamp(rainStr * (0.38 + stormStr * 0.14) * canopyRainCoverage, 0, 0.48)
        : wetDripAmt;
      const canopyRainActive = canopyRainDrive > 0.005;
      canopyRainFilter.frequency.setTargetAtTime(
        THREE.MathUtils.clamp(rainActive ? 2250 - rainStr * 380 : 2750, 1400, 2900),
        t,
        0.25
      );
      const canopyRainSynthScale = canopyRainRealActive && canopyRainActive ? 0.18 : 1.0;
      canopyRainGain.gain.setTargetAtTime(
        canopyRainActive ? canopyRainDrive * canopyRainSynthScale * canopyFade : 0.0,
        t,
        0.25
      );
      if (canopyRealRainGain) {
        const canopyRealRainAmt =
          canopyRainRealActive && canopyRainActive ? canopyRainDrive * 1.12 * canopyFade : 0.0;
        canopyRealRainGain.gain.setTargetAtTime(canopyRealRainAmt, t, 0.25);
      }
    } else {
      if (canopyWindGain) canopyWindGain.gain.setTargetAtTime(0.0, t, 0.25);
      if (canopyRealWindGain) canopyRealWindGain.gain.setTargetAtTime(0.0, t, 0.25);
      if (canopyRainGain) canopyRainGain.gain.setTargetAtTime(0.0, t, 0.25);
      if (canopyRealRainGain) canopyRealRainGain.gain.setTargetAtTime(0.0, t, 0.25);
    }

    // 7b. Spatial calm resting thoroughbred breathing (Running Thunder in the meadow)
    const horsePt = extractPoint(spatialCtx?.sleepingHorsePos);
    if (horsePt && horsePanner && horseBreathGain && foleyLoaded.horse_breathing) {
      const dist = hasListener
        ? Math.hypot(horsePt.x - _camPos.x, horsePt.y + 0.55 - _camPos.y, horsePt.z - _camPos.z)
        : 999;
      if (dist < 30) {
        setPannerPosition(horsePanner, horsePt.x, horsePt.y + 0.55, horsePt.z, t, 0.12);
        const fade = 1 - THREE.MathUtils.smoothstep(dist, 4.5, 28);
        horseBreathGain.gain.setTargetAtTime(0.48 * fade, t, 0.22);
      } else {
        horseBreathGain.gain.setTargetAtTime(0.0, t, 0.25);
      }
    } else if (horseBreathGain) {
      horseBreathGain.gain.setTargetAtTime(0.0, t, 0.25);
    }

    // 8. Nearest NPC walker rhythmic footsteps (< 22 m) + occasional close-pass "Moin!" (< 3.8 m, 45 s cooldown)
    const walker = npcSnap?.nearestWalker;
    const walkerPt = extractPoint(walker);
    if (walkerPt && npcPanner) {
      const dist = Number.isFinite(walker.dist)
        ? walker.dist
        : hasListener
          ? Math.hypot(walkerPt.x - _camPos.x, walkerPt.y - _camPos.y, walkerPt.z - _camPos.z)
          : 999;
      const wSpeed = walker.speed ?? 1.25;
      if (dist < 22) {
        setPannerPosition(npcPanner, walkerPt.x, walkerPt.y, walkerPt.z, t, 0.06);
        if (npcVoicePanner) {
          setPannerPosition(npcVoicePanner, walkerPt.x, walkerPt.y + 1.55, walkerPt.z, t, 0.06);
        }
        if (wSpeed > 0.15 && nowSec >= nextNpcStepSec) {
          const prox = 1 - THREE.MathUtils.smoothstep(dist, 4, 22);
          triggerNpcStep(t, 0.16 * prox);
          const cadence = THREE.MathUtils.clamp(0.72 / Math.max(0.6, wSpeed), 0.36, 0.68);
          nextNpcStepSec = nowSec + cadence;
        }
        if (
          dist < 3.8 &&
          !isNpcSpeaking &&
          nowSec - lastAmbientMoinSec >= 45 &&
          nowSec >= nextMoinRollSec &&
          enWorldVoices?.ambientMoin?.length &&
          npcVoicePanner
        ) {
          nextMoinRollSec = nowSec + 1.0;
          if (Math.random() < 0.65) {
            lastAmbientMoinSec = nowSec;
            const clips = enWorldVoices.ambientMoin;
            const pick = clips[Math.floor(Math.random() * clips.length)];
            if (pick?.file) playWorldVoice(pick.file, npcVoicePanner, 0.88);
          }
        }
      }
    }

    // 9. Nearest cyclist pass-by acoustics (< 28 m): radial Doppler tire whirr,
    //    city/e-bike coasting freehub clicks, Bosch/Shimano e-bike pedaling motor whir,
    //    Lastenrad Klinker wooden-box rumble, and individualized close-pass brass bell
    const cyclist = npcSnap?.nearestCyclist;
    const cycSrcPt =
      cyclist && Number.isFinite(cyclist.x) && Number.isFinite(cyclist.z)
        ? cyclist
        : cyclist?.pos || cyclist?.position || null;
    const hasCycPt = Boolean(cycSrcPt && Number.isFinite(cycSrcPt.x) && Number.isFinite(cycSrcPt.z));

    if (hasCycPt && cyclistPanner) {
      const cycX = cycSrcPt.x;
      const cycY = Number.isFinite(cycSrcPt.y) ? cycSrcPt.y : 0;
      const cycZ = cycSrcPt.z;
      const cdx = cycX - _camPos.x;
      const cdy = cycY - _camPos.y;
      const cdz = cycZ - _camPos.z;
      const dist = Number.isFinite(cyclist.dist)
        ? cyclist.dist
        : hasListener
          ? Math.hypot(cdx, cdy, cdz)
          : 999;
      const cSpeed = Number.isFinite(cyclist.speed) ? Math.max(0, cyclist.speed) : 4.8;
      if (dist < 28 && cSpeed > 0.3) {
        setPannerPosition(cyclistPanner, cycX, cycY + 0.6, cycZ, t, 0.05);
        const cycId = cyclist.id ?? null;
        let cycDopplerMul = 1.0;
        if (hasListener && dist > 0.6) {
          let cvx = cyclist.vx;
          let cvz = cyclist.vz;
          if (!Number.isFinite(cvx) || !Number.isFinite(cvz)) {
            const dtCyc = nowSec - _prevCycT;
            if (cycId === _prevCycId && Number.isFinite(_prevCycX) && dtCyc > 0.005 && dtCyc < 0.25) {
              const stepX = cycX - _prevCycX;
              const stepZ = cycZ - _prevCycZ;
              if (stepX * stepX + stepZ * stepZ < 9) {
                cvx = stepX / dtCyc;
                cvz = stepZ / dtCyc;
              }
            }
          }
          if (Number.isFinite(cvx) && Number.isFinite(cvz)) {
            const vRad = (cvx * cdx + cvz * cdz) / dist;
            cycDopplerMul = THREE.MathUtils.clamp(343 / (343 + vRad * 2.2), 0.86, 1.16);
          }
        }
        _prevCycId = cycId;
        _prevCycX = cycX;
        _prevCycZ = cycZ;
        _prevCycT = nowSec;

        const bikeKey = typeof cyclist.bikeKey === 'string' ? cyclist.bikeKey : 'city';
        const isCoasting = cyclist.isPedaling === false;
        const isPedaling = cyclist.isPedaling !== undefined ? Boolean(cyclist.isPedaling) : true;
        const fade = 1 - THREE.MathUtils.smoothstep(dist, 6, 28);
        const spdNorm = THREE.MathUtils.clamp(cSpeed / 7, 0.2, 1.2);

        // 9a. Base tire-on-Klinker rolling whirr (subtly lower & fuller on wide Lastenrad tires)
        const tirePitchScale = bikeKey === 'cargo' ? 0.84 : bikeKey === 'ebike' ? 1.05 : 1.0;
        const tireGainScale = bikeKey === 'cargo' ? 1.12 : 1.0;
        const cycFreq = THREE.MathUtils.clamp(
          (860 + spdNorm * 520 + wetness * 320) * tirePitchScale * cycDopplerMul,
          440,
          2300
        );
        cyclistFilter.frequency.setTargetAtTime(cycFreq, t, 0.1);
        cyclistGain.gain.setTargetAtTime(0.14 * spdNorm * tireGainScale * (1 + wetness * 0.35) * fade, t, 0.1);

        // 9b. City / e-bike coasting freehub ratchet clicking bed (isPedaling === false && speed > 1.5)
        if (cyclistFreehubGain && cyclistFreehubFilter && cyclistFreehubSrc) {
          if ((bikeKey === 'city' || bikeKey === 'ebike') && isCoasting && cSpeed > 1.5 && dist < 24) {
            const coastFade = 1 - THREE.MathUtils.smoothstep(dist, 3.5, 23);
            if (cyclistFreehubSrc.playbackRate) {
              const hubRate = THREE.MathUtils.clamp(
                (cSpeed / 5.0) * (bikeKey === 'ebike' ? 1.15 : 1.0) * cycDopplerMul,
                0.32,
                2.1
              );
              cyclistFreehubSrc.playbackRate.setTargetAtTime(hubRate, t, 0.06);
            }
            const fhFreq = THREE.MathUtils.clamp(
              (2550 + spdNorm * 1350 + (bikeKey === 'ebike' ? 350 : 0)) * cycDopplerMul,
              1900,
              5200
            );
            cyclistFreehubFilter.frequency.setTargetAtTime(fhFreq, t, 0.08);
            const coastSpdMix = THREE.MathUtils.clamp((cSpeed - 1.5) / 4.5, 0.25, 1.15);
            cyclistFreehubGain.gain.setTargetAtTime(0.22 * coastSpdMix * coastFade, t, 0.06);
          } else {
            cyclistFreehubGain.gain.setTargetAtTime(0.0, t, 0.06);
          }
        }

        // 9c. E-bike pedaling Bosch/Shimano electric hub-motor whir scaled by speed
        if (cyclistEbikeGain && cyclistEbikeOsc1 && cyclistEbikeOsc2 && cyclistEbikeFilter) {
          if (bikeKey === 'ebike' && isPedaling && cSpeed > 0.35 && dist < 26) {
            const ebikeFade = 1 - THREE.MathUtils.smoothstep(dist, 4.5, 25);
            const ebikeNorm = THREE.MathUtils.clamp(cSpeed / 7.6, 0.08, 1.15);
            const motorHz = THREE.MathUtils.clamp((210 + ebikeNorm * 410) * cycDopplerMul, 160, 820);
            cyclistEbikeOsc1.frequency.setTargetAtTime(motorHz, t, 0.08);
            cyclistEbikeOsc2.frequency.setTargetAtTime(THREE.MathUtils.clamp(motorHz * 2.48, 380, 2100), t, 0.08);
            cyclistEbikeFilter.frequency.setTargetAtTime(THREE.MathUtils.clamp(motorHz * 1.9, 320, 1900), t, 0.09);
            cyclistEbikeGain.gain.setTargetAtTime(0.026 * (0.30 + ebikeNorm * 0.70) * ebikeFade, t, 0.08);
          } else {
            cyclistEbikeGain.gain.setTargetAtTime(0.0, t, 0.07);
          }
        }

        // 9d. Cargo (Lastenrad) warm low wooden-box rolling rumble on Klinker bricks
        if (cyclistCargoGain && cyclistCargoFilter && cyclistCargoLfo) {
          if (bikeKey === 'cargo' && cSpeed > 0.35 && dist < 28) {
            const cargoFade = 1 - THREE.MathUtils.smoothstep(dist, 5, 27);
            const cargoNorm = THREE.MathUtils.clamp(cSpeed / 4.5, 0.12, 1.25);
            const boxHz = THREE.MathUtils.clamp((132 + cargoNorm * 58) * cycDopplerMul, 95, 290);
            cyclistCargoFilter.frequency.setTargetAtTime(boxHz, t, 0.1);
            const brickHz = THREE.MathUtils.clamp((cSpeed / 0.21) * cycDopplerMul, 6, 32);
            cyclistCargoLfo.frequency.setTargetAtTime(brickHz, t, 0.1);
            cyclistCargoGain.gain.setTargetAtTime(0.20 * cargoNorm * cargoFade, t, 0.1);
          } else {
            cyclistCargoGain.gain.setTargetAtTime(0.0, t, 0.1);
          }
        }

        if (dist < 13 && nowSec - lastCyclistBellSec >= 18) {
          lastCyclistBellSec = nowSec;
          synthBikeBellInto(cyclistPanner, t, 0.9, resolveCyclistBellPitch(cyclist));
        }
      } else {
        _prevCycId = null;
        _prevCycX = NaN;
        muteCyclistPassBy(t, 0.15);
      }
    } else if (cyclistGain) {
      _prevCycId = null;
      _prevCycX = NaN;
      muteCyclistPassBy(t, 0.15);
    }

    // 10. Tower Muybridge projector (real tower_projector.ogg + cooling fan & optical shutter clicks, direct to ambienceBus)
    const projPositions = projState?.projectorWorldPositions;
    if (projPositions?.length && towerProjectorPanner) {
      let bestP = null;
      let bestDistSq = Infinity;
      for (let i = 0; i < projPositions.length; i++) {
        const p = projPositions[i];
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
        const dx = p.x - _camPos.x;
        const dy = (p.y ?? 0) - _camPos.y;
        const dz = p.z - _camPos.z;
        const d2 = hasListener ? dx * dx + dy * dy + dz * dz : i === 0 ? 0 : Infinity;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestP = p;
        }
      }
      const dist = Math.sqrt(bestDistSq);
      const projVis = projState.visibility ?? (projState.active ? 1 : 0);
      const energy = THREE.MathUtils.clamp(projState.energy ?? 0, 0, 1);
      const running = Boolean(projState.active) || projVis > 0.02 || energy > 0.02;

      if (bestP && running && dist < 60) {
        setPannerPosition(towerProjectorPanner, bestP.x, bestP.y ?? 5, bestP.z, t, 0.08);
        const fade = 1 - THREE.MathUtils.smoothstep(dist, 12, 58);
        const fanLvl = (0.14 + projVis * 0.08 + energy * 0.06) * fade;
        projFanGain.gain.setTargetAtTime(foleyLoaded.tower_projector ? fanLvl * 0.18 : fanLvl, t, 0.18);

        if (projRealGain) {
          const realLvl = foleyLoaded.tower_projector
            ? (0.26 + projVis * 0.22 + energy * 0.14) * fade
            : 0.0;
          projRealGain.gain.setTargetAtTime(realLvl, t, 0.18);
        }
        if (projRealSrc?.playbackRate) {
          projRealSrc.playbackRate.setTargetAtTime(0.85 + energy * 0.45, t, 0.15);
        }

        if (projState.jumped) {
          triggerProjectorShutterClick(t, 0.22 * fade);
          triggerProjectorShutterClick(t + 0.042, 0.19 * fade);
          nextShutterClickSec = nowSec + 0.095;
        } else if (nowSec >= nextShutterClickSec) {
          const rateHz = 6 + energy * 12; // 6–18 Hz driven by motion energy
          const clickScale = foleyLoaded.tower_projector ? 0.25 : 1.0;
          triggerProjectorShutterClick(t, (0.09 + energy * 0.10) * fade * clickScale);
          nextShutterClickSec = nowSec + 1 / rateHz;
        }
      } else {
        projFanGain.gain.setTargetAtTime(0.0, t, 0.2);
        if (projRealGain) projRealGain.gain.setTargetAtTime(0.0, t, 0.2);
      }
    } else {
      if (projFanGain) projFanGain.gain.setTargetAtTime(0.0, t, 0.2);
      if (projRealGain) projRealGain.gain.setTargetAtTime(0.0, t, 0.2);
    }

    // 11. Subtle player bicycle tire, freewheel hum & rear-wheel drift skid
    const bikeSpeed = spatialCtx?.playerBikeSpeed ?? 0;
    const bikeDrift = spatialCtx?.playerBikeDrift ?? 0;
    if (bikeTireGain && bikeHubGain) {
      if (bikeSpeed > 0.3) {
        const sNorm = THREE.MathUtils.clamp((bikeSpeed - 0.3) / 9.5, 0, 1.2);
        bikeTireFilter.frequency.setTargetAtTime(420 + sNorm * 580 + wetness * 220, t, 0.1);
        bikeTireGain.gain.setTargetAtTime(0.035 + sNorm * (0.095 + wetness * 0.04), t, 0.12);
        bikeHubOsc.frequency.setTargetAtTime(110 + sNorm * 190, t, 0.1);
        bikeHubGain.gain.setTargetAtTime(0.01 + sNorm * 0.022, t, 0.12);
      } else {
        bikeTireGain.gain.setTargetAtTime(0.0, t, 0.14);
        bikeHubGain.gain.setTargetAtTime(0.0, t, 0.14);
      }
    }
    if (bikeSkidGain && bikeSkidFilter) {
      if (bikeDrift > 0.08 && bikeSpeed > 1.8) {
        const sNorm = THREE.MathUtils.clamp(bikeSpeed / 9.5, 0.2, 1.15);
        const isLoose = surfaceType === 'gravel' || surfaceType === 'sand';
        const isSoft = surfaceType === 'turf' || surfaceType === 'wet_turf' || surfaceType === 'snow';
        const skidFreq = isLoose
          ? 1650 + sNorm * 950
          : isSoft
            ? 820 + sNorm * 580
            : 1950 + sNorm * 850 - wetness * 420;
        const skidQ = isLoose ? 1.15 : isSoft ? 0.85 : Math.max(1.2, 3.6 - wetness * 1.8);
        const skidVol = (isSoft ? 0.16 : isLoose ? 0.22 : 0.18) * bikeDrift * sNorm;
        bikeSkidFilter.frequency.setTargetAtTime(skidFreq, t, 0.06);
        bikeSkidFilter.Q.setTargetAtTime(skidQ, t, 0.08);
        bikeSkidGain.gain.setTargetAtTime(skidVol, t, 0.05);
      } else {
        bikeSkidGain.gain.setTargetAtTime(0.0, t, 0.08);
      }
    }
  }

  function nextStepNoiseOffset() {
    stepNoiseCursor = (stepNoiseCursor + 0.37 + Math.random() * 0.85) % 2.12;
    return stepNoiseCursor;
  }

  function playFootstepNoise(t, filterType, freq, q, peak, attack, decay, delay = 0) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.value = THREE.MathUtils.clamp(freq, 80, 11000);
    if (q != null) flt.Q.value = q;
    const env = ctx.createGain();
    const s = t + delay;
    const atk = Math.max(0.003, attack);
    const dec = Math.max(atk + 0.008, decay);
    env.gain.setValueAtTime(0.0006, s);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0015, peak), s + atk);
    env.gain.exponentialRampToValueAtTime(0.0004, s + dec);
    src.connect(flt);
    flt.connect(env);
    env.connect(sfxBus);
    src.start(s, nextStepNoiseOffset(), dec + 0.025);
  }

  function playFootstepTone(t, oscType, freqStart, freqEnd, peak, attack, decay, delay = 0) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const s = t + delay;
    const atk = Math.max(0.003, attack);
    const dec = Math.max(atk + 0.008, decay);
    osc.type = oscType;
    osc.frequency.setValueAtTime(Math.max(28, freqStart), s);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, freqEnd), s + dec);
    g.gain.setValueAtTime(0.0006, s);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0015, peak), s + atk);
    g.gain.exponentialRampToValueAtTime(0.0004, s + dec);
    osc.connect(g);
    g.connect(sfxBus);
    osc.start(s);
    osc.stop(s + dec + 0.015);
  }

  function triggerFootstep(surfaceType = 'turf', runMix = 0) {
    if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
    const t = ctx.currentTime;
    const r = THREE.MathUtils.clamp(Number.isFinite(runMix) ? runMix : 0, 0, 1);

    // Alternating left/right shoe asymmetry + ±10% organic strike variance (zero machine-gunning)
    footStepParity = -footStepParity;
    const timbreVar = (1 + footStepParity * 0.035) * (0.9 + Math.random() * 0.2);
    const bright = 1 + r * 0.14;
    const heelToeDelay = THREE.MathUtils.lerp(0.046, 0.018, r) * (0.88 + Math.random() * 0.24);

    if (surfaceType === 'metal_stair') {
      // Commentator Tower galvanized steel grate bite + hollow plate modal ring
      playFootstepNoise(t, 'bandpass', 1020 * timbreVar * bright, 3.8, 0.19 + r * 0.13, 0.005, 0.12);
      const ringBase = (415 + Math.random() * 48) * (1 + footStepParity * 0.025);
      playFootstepTone(t, 'triangle', ringBase, ringBase * 0.82, 0.024 + r * 0.02, 0.004, 0.11);
      playFootstepTone(t, 'sine', ringBase * 2.38, ringBase * 2.26, 0.008 + r * 0.009, 0.003, 0.068);
    } else if (surfaceType === 'wood') {
      // 1907 Alte Tribüne hollow timber plank cavity resonance + weathered board knock & toe scuff
      const thumpF = (164 + Math.random() * 24) * (1 + footStepParity * 0.03);
      playFootstepTone(t, 'sine', thumpF, thumpF * 0.46, 0.042 + r * 0.036, 0.006, 0.082);
      playFootstepNoise(t, 'bandpass', 650 * timbreVar * bright, 1.65, 0.14 + r * 0.09, 0.007, 0.078);
      playFootstepNoise(t, 'bandpass', 1280 * timbreVar, 2.0, 0.048 + r * 0.042, 0.006, 0.052, heelToeDelay);
    } else if (surfaceType === 'gravel') {
      // Führring parade ring: staggered 3-grain angular mineral displacement
      const g2 = THREE.MathUtils.lerp(0.03, 0.018, r) * (0.88 + Math.random() * 0.24);
      const g3 = g2 + THREE.MathUtils.lerp(0.028, 0.016, r) * (0.88 + Math.random() * 0.24);
      playFootstepNoise(t, 'bandpass', 2250 * timbreVar * bright, 1.35, 0.14 + r * 0.09, 0.007, 0.074, 0.0);
      playFootstepNoise(t, 'bandpass', 3100 * timbreVar * bright, 1.75, 0.105 + r * 0.068, 0.005, 0.062, g2);
      playFootstepNoise(t, 'highpass', 1850 * timbreVar, 0.85, 0.072 + r * 0.052, 0.009, 0.078, g3);
    } else if (surfaceType === 'asphalt') {
      // Ludwig-Roselius-Allee & paved plazas: dense rubber heel slap + tarmac grit toe-off
      playFootstepNoise(t, 'bandpass', 820 * timbreVar * bright, 1.9, 0.17 + r * 0.11, 0.005, 0.058, 0.0);
      playFootstepTone(t, 'sine', 126 * timbreVar, 62, 0.022 + r * 0.024, 0.004, 0.044, 0.0);
      playFootstepNoise(t, 'highpass', 1780 * timbreVar * bright, 0.85, 0.062 + r * 0.05, 0.004, 0.044, heelToeDelay);
    } else if (surfaceType === 'sand') {
      // Sandbahn, dressage arena & golf bunkers: soft yielding granular shear + dry quartz brush
      playFootstepNoise(t, 'bandpass', 1520 * timbreVar * bright, 0.78, 0.13 + r * 0.085, 0.02, 0.132, 0.0);
      playFootstepNoise(t, 'highpass', 2650 * timbreVar, 0.7, 0.052 + r * 0.04, 0.016, 0.1, heelToeDelay + 0.01);
    } else if (surfaceType === 'concrete_interior') {
      // Commentator Tower interior concrete slab strike + ~32 ms enclosed room reflection slap
      playFootstepNoise(t, 'bandpass', 500 * timbreVar * bright, 1.7, 0.16 + r * 0.1, 0.006, 0.078, 0.0);
      playFootstepTone(t, 'sine', 140 * timbreVar, 68, 0.026 + r * 0.026, 0.005, 0.052, 0.0);
      playFootstepNoise(t, 'bandpass', 700 * timbreVar, 1.3, 0.068 + r * 0.048, 0.008, 0.092, 0.03 + Math.random() * 0.008);
    } else if (surfaceType === 'snow') {
      // Crisp Bremen winter snowpack compression crunch + cold crystal micro-squeak
      playFootstepNoise(t, 'bandpass', 2180 * timbreVar * bright, 1.15, 0.18 + r * 0.11, 0.02, 0.138, 0.0);
      playFootstepNoise(t, 'bandpass', 3420 * timbreVar, 2.4, 0.068 + r * 0.048, 0.014, 0.094, 0.024 + Math.random() * 0.01);
    } else if (surfaceType === 'wet_turf') {
      // Rain-soaked meadow heel cushion + saturated squelch-splash toe release
      playFootstepNoise(t, 'lowpass', 630 * timbreVar, null, 0.13 + r * 0.085, 0.014, 0.095, 0.0);
      playFootstepNoise(t, 'bandpass', 1480 * timbreVar * bright, 1.05, 0.145 + r * 0.095, 0.012, 0.108, Math.min(0.032, heelToeDelay * 0.72));
    } else {
      // Dry/damp meadow turf: warm cushioned earth footfall + soft grass blade brush
      playFootstepNoise(t, 'lowpass', 640 * timbreVar * bright, null, 0.14 + r * 0.1, 0.016, 0.092, 0.0);
      playFootstepNoise(t, 'bandpass', 1750 * timbreVar, 0.85, 0.045 + r * 0.042, 0.012, 0.07, heelToeDelay);
    }
  }

  function playGolfStrike(club, lie = 'fairway', power = 0.9) {
    if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
    const t = ctx.currentTime;
    const amp = THREE.MathUtils.clamp(0.18 + power * 0.28, 0.12, 0.52);

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    if (club?.putter) {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(290, t);
      osc.frequency.exponentialRampToValueAtTime(145, t + 0.045);
      oscGain.gain.setValueAtTime(amp * 0.45, t);
      oscGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.055);
    } else if (club?.id === 'DR' || club?.id === '3W') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1680, t);
      osc.frequency.exponentialRampToValueAtTime(720, t + 0.085);
      oscGain.gain.setValueAtTime(amp * 0.72, t);
      oscGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.11);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1180, t);
      osc.frequency.exponentialRampToValueAtTime(360, t + 0.055);
      oscGain.gain.setValueAtTime(amp * 0.62, t);
      oscGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.075);
    }
    osc.connect(oscGain);
    oscGain.connect(sfxBus);
    osc.start(t);
    osc.stop(t + 0.13);

    if (!club?.putter) {
      const isBunker = lie === 'bunker';
      const isRough = lie === 'rough';
      const divotDur = isBunker ? 0.24 : isRough ? 0.19 : 0.13;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const flt = ctx.createBiquadFilter();
      const env = ctx.createGain();
      flt.type = 'bandpass';
      flt.frequency.value = isBunker ? 1950 : isRough ? 420 : 540;
      flt.Q.value = isBunker ? 0.75 : isRough ? 0.85 : 1.1;
      env.gain.setValueAtTime(0.001, t);
      env.gain.exponentialRampToValueAtTime(
        Math.max(0.001, amp * (isBunker ? 0.95 : isRough ? 0.78 : 0.65)),
        t + 0.012
      );
      env.gain.exponentialRampToValueAtTime(0.0005, t + divotDur);
      src.connect(flt);
      flt.connect(env);
      env.connect(sfxBus);
      src.start(t, Math.random() * 2.0, divotDur + 0.04);
    }
  }

  function playGolfBounce(lie = 'fairway', impactSpeed = 6) {
    if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
    const t = ctx.currentTime;
    const amp = THREE.MathUtils.clamp((impactSpeed / 18) * 0.26, 0.03, 0.28);
    const isBunker = lie === 'bunker';
    const isFirm = lie === 'green' || lie === 'tee';

    // Turf/sand impact thud
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = isBunker ? 'bandpass' : 'lowpass';
    flt.frequency.value = isBunker ? 1150 : isFirm ? 620 : lie === 'rough' ? 310 : 440;
    if (isBunker) flt.Q.value = 0.85;
    const env = ctx.createGain();
    env.gain.setValueAtTime(amp, t);
    env.gain.exponentialRampToValueAtTime(0.0005, t + (isBunker ? 0.11 : 0.08));
    src.connect(flt);
    flt.connect(env);
    env.connect(sfxBus);
    src.start(t, Math.random() * 2.0, 0.13);

    // Dimpled elastomer-cover "tock" on firm turf/green bounces
    if (!isBunker && impactSpeed > 2.2) {
      const tock = ctx.createOscillator();
      const tg = ctx.createGain();
      tock.type = 'triangle';
      tock.frequency.setValueAtTime(isFirm ? 1050 : 780, t);
      tock.frequency.exponentialRampToValueAtTime(isFirm ? 390 : 280, t + 0.028);
      tg.gain.setValueAtTime(Math.max(0.001, amp * (isFirm ? 0.55 : 0.35)), t);
      tg.gain.exponentialRampToValueAtTime(0.0005, t + 0.034);
      tock.connect(tg);
      tg.connect(sfxBus);
      tock.start(t);
      tock.stop(t + 0.04);
    }
  }

  function playGolfWaterSplash() {
    if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(1400, t);
    flt.frequency.exponentialRampToValueAtTime(520, t + 0.42);
    flt.Q.value = 0.8;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.002, t);
    env.gain.exponentialRampToValueAtTime(0.42, t + 0.025);
    env.gain.exponentialRampToValueAtTime(0.0005, t + 0.48);
    src.connect(flt);
    flt.connect(env);
    env.connect(sfxBus);
    src.start(t, Math.random() * 1.8, 0.52);
  }

  function playGolfCupDrop() {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    [0, 0.075].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i === 0 ? 640 : 880, t + offset);
      osc.frequency.exponentialRampToValueAtTime(i === 0 ? 320 : 480, t + offset + 0.07);
      g.gain.setValueAtTime(0.28, t + offset);
      g.gain.exponentialRampToValueAtTime(0.0005, t + offset + 0.09);
      osc.connect(g);
      g.connect(sfxBus);
      osc.start(t + offset);
      osc.stop(t + offset + 0.1);
    });
  }

  function playFlashlightClick(turningOn = true) {
    if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(turningOn ? 3200 : 2500, t);
    flt.Q.value = 3.2;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.exponentialRampToValueAtTime(0.32, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0005, t + 0.028);
    src.connect(flt);
    flt.connect(env);
    env.connect(sfxBus);
    src.start(t, Math.random() * 1.2, 0.035);

    const spring = ctx.createOscillator();
    const sg = ctx.createGain();
    spring.type = 'triangle';
    spring.frequency.setValueAtTime(turningOn ? 1480 : 1120, t + 0.003);
    spring.frequency.exponentialRampToValueAtTime(turningOn ? 820 : 620, t + 0.024);
    sg.gain.setValueAtTime(0.14, t + 0.003);
    sg.gain.exponentialRampToValueAtTime(0.0005, t + 0.028);
    spring.connect(sg);
    sg.connect(sfxBus);
    spring.start(t + 0.003);
    spring.stop(t + 0.032);
  }

  function playBell(worldPos = null, pitchMul = 1.0) {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    const pt = extractPoint(worldPos);
    if (pt) {
      const panner = createSpatialPanner(5, 65, 1.5);
      setPannerPosition(panner, pt.x, pt.y, pt.z, t, 0);
      panner.connect(sfxBus);
      const durSec = synthBikeBellInto(panner, t, 0.95, pitchMul);
      const cleanupMs = Math.max(800, Math.ceil((durSec + 0.18) * 1000));
      setTimeout(() => {
        try {
          panner.disconnect();
        } catch {
          // ignore
        }
      }, cleanupMs);
    } else {
      synthBikeBellInto(sfxBus, t, 0.85, pitchMul);
    }
  }

  function playShutter() {
    if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
    const t = ctx.currentTime;
    // Two-stage mechanical SLR shutter: curtain release + return slap
    const stages = [
      { offset: 0.0, freq: 2900, q: 1.9, amp: 0.34, dur: 0.032 },
      { offset: 0.048, freq: 1850, q: 1.6, amp: 0.24, dur: 0.042 },
    ];
    for (const s of stages) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(s.freq, t + s.offset);
      flt.Q.value = s.q;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, t + s.offset);
      env.gain.exponentialRampToValueAtTime(s.amp, t + s.offset + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0005, t + s.offset + s.dur);
      src.connect(flt);
      flt.connect(env);
      env.connect(sfxBus);
      src.start(t + s.offset, Math.random() * 1.8, s.dur + 0.015);
    }

    const thud = ctx.createOscillator();
    const tg = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(240, t);
    thud.frequency.exponentialRampToValueAtTime(95, t + 0.04);
    tg.gain.setValueAtTime(0.18, t);
    tg.gain.exponentialRampToValueAtTime(0.0005, t + 0.05);
    thud.connect(tg);
    tg.connect(sfxBus);
    thud.start(t);
    thud.stop(t + 0.055);
  }

  function playDiscovery(kind = 'landmark') {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    const chords = {
      landmark: [587.33, 739.99, 880.0], // D5 - F#5 - A5
      secret: [523.25, 659.25, 783.99, 1046.5], // C5 - E5 - G5 - C6
      photo: [659.25, 987.77], // E5 - B5
    };
    const notes = chords[kind] || chords.landmark;
    notes.forEach((freq, i) => {
      const start = t + i * 0.085;
      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const g = ctx.createGain();
      const og = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(freq * 2, start);

      g.gain.setValueAtTime(0.0008, start);
      g.gain.exponentialRampToValueAtTime(0.15, start + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0004, start + 0.56);

      og.gain.setValueAtTime(0.0004, start);
      og.gain.exponentialRampToValueAtTime(0.035, start + 0.012);
      og.gain.exponentialRampToValueAtTime(0.0004, start + 0.28);

      osc.connect(g);
      overtone.connect(og);
      g.connect(sfxBus);
      og.connect(sfxBus);
      osc.start(start);
      overtone.start(start);
      osc.stop(start + 0.6);
      overtone.stop(start + 0.32);
    });
  }

  function playCarHorn(worldPos = null, kind = 'polite') {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    const pt = extractPoint(worldPos);
    const outNode = pt ? createSpatialPanner(8, 120, 1.35) : sfxBus;
    if (pt) {
      setPannerPosition(outNode, pt.x, pt.y + 0.9, pt.z, t, 0);
      outNode.connect(sfxBus);
    }

    const isBus = kind === 'bus';
    const pulses = kind === 'double'
      ? [{ off: 0.0, dur: 0.16 }, { off: 0.24, dur: 0.22 }]
      : isBus
        ? [{ off: 0.0, dur: 0.34 }]
        : [{ off: 0.0, dur: 0.20 }];
    // Authentic European dual-tone major-third automotive horn (415+510 Hz car, 255+322 Hz bus)
    const freqs = isBus ? [255, 322] : [415, 512];
    const amp = isBus ? 0.14 : 0.11;

    for (const p of pulses) {
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(isBus ? 620 : 1080, t + p.off);
      flt.Q.value = 1.1;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0005, t + p.off);
      env.gain.exponentialRampToValueAtTime(amp, t + p.off + 0.018);
      env.gain.setValueAtTime(amp * 0.92, t + p.off + p.dur - 0.03);
      env.gain.exponentialRampToValueAtTime(0.0005, t + p.off + p.dur + 0.025);
      flt.connect(env);
      env.connect(outNode);

      for (const f of freqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f * (0.985 + Math.random() * 0.03), t + p.off);
        osc.connect(flt);
        osc.start(t + p.off);
        osc.stop(t + p.off + p.dur + 0.04);
      }
    }

    if (pt) {
      setTimeout(() => {
        try {
          outNode.disconnect();
        } catch {
          // ignore
        }
      }, 900);
    }
  }

  function playBrakeHiss(worldPos = null, isBus = false) {
    if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
    const t = ctx.currentTime;
    const pt = extractPoint(worldPos);
    const outNode = pt ? createSpatialPanner(6, 75, 1.45) : sfxBus;
    if (pt) {
      setPannerPosition(outNode, pt.x, pt.y + 0.4, pt.z, t, 0);
      outNode.connect(sfxBus);
    }

    const dur = isBus ? 0.46 : 0.24;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(isBus ? 2450 : 1850, t);
    flt.frequency.exponentialRampToValueAtTime(isBus ? 1150 : 880, t + dur);
    flt.Q.value = isBus ? 1.8 : 2.6;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, t);
    env.gain.exponentialRampToValueAtTime(isBus ? 0.14 : 0.085, t + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(flt);
    flt.connect(env);
    env.connect(outNode);
    src.start(t, Math.random() * 1.8, dur + 0.04);

    if (pt) {
      setTimeout(() => {
        try {
          outNode.disconnect();
        } catch {
          // ignore
        }
      }, 850);
    }
  }

  function playDogWoof(worldPos = null) {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    const pt = extractPoint(worldPos);
    const outNode = pt ? createSpatialPanner(4, 55, 1.5) : sfxBus;
    if (pt) {
      setPannerPosition(outNode, pt.x, pt.y + 0.65, pt.z, t, 0);
      outNode.connect(sfxBus);
    }

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(195, t);
    osc.frequency.exponentialRampToValueAtTime(325, t + 0.045);
    osc.frequency.exponentialRampToValueAtTime(135, t + 0.16);
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(640, t);
    flt.Q.value = 1.9;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.exponentialRampToValueAtTime(0.16, t + 0.022);
    env.gain.exponentialRampToValueAtTime(0.0005, t + 0.18);
    osc.connect(flt);
    flt.connect(env);
    env.connect(outNode);
    osc.start(t);
    osc.stop(t + 0.20);

    if (pt) {
      setTimeout(() => {
        try {
          outNode.disconnect();
        } catch {
          // ignore
        }
      }, 450);
    }
  }

  function playBirdFlush(worldPos = null) {
    if (!enabled || !ctx || !noiseBuffer || !sfxBus) return;
    const t = ctx.currentTime;
    const pt = extractPoint(worldPos);
    const outNode = pt ? createSpatialPanner(5, 65, 1.4) : sfxBus;
    if (pt) {
      setPannerPosition(outNode, pt.x, pt.y + 2.5, pt.z, t, 0);
      outNode.connect(sfxBus);
    }
    for (let i = 0; i < 4; i++) {
      const off = i * 0.075;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(780 + i * 90, t + off);
      flt.Q.value = 1.5;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0005, t + off);
      env.gain.exponentialRampToValueAtTime(0.065 * (1 - i * 0.16), t + off + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0005, t + off + 0.065);
      src.connect(flt);
      flt.connect(env);
      env.connect(outNode);
      src.start(t + off, Math.random() * 1.5, 0.08);
    }
    if (pt) {
      setTimeout(() => {
        try {
          outNode.disconnect();
        } catch {
          // ignore
        }
      }, 650);
    }
  }

  /** Authentic German BSAG red STOP / Haltewunsch two-tone chime inside the cabin. */
  function playBusHaltewunsch() {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    const notes = [
      { freq: 1174.66, off: 0.0, dur: 0.22 }, // D6
      { freq: 880.0, off: 0.14, dur: 0.34 },  // A5
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t + n.off);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0005, t + n.off);
      env.gain.exponentialRampToValueAtTime(0.14, t + n.off + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0004, t + n.off + n.dur);
      osc.connect(env);
      env.connect(sfxBus);
      osc.start(t + n.off);
      osc.stop(t + n.off + n.dur + 0.02);
    }
  }

  /** Authentic Bremen VBN Ticket Entwerter mechanical stamp or BOB contactless double-beep. */
  function playBusEntwerter(kind = 'stamp') {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    if (kind === 'bob') {
      // Crisp contactless BOB e-ticket confirmation double-beep
      for (const off of [0.0, 0.11]) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(off === 0 ? 1568 : 2093, t + off);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0005, t + off);
        env.gain.exponentialRampToValueAtTime(0.11, t + off + 0.01);
        env.gain.exponentialRampToValueAtTime(0.0004, t + off + 0.09);
        osc.connect(env);
        env.connect(sfxBus);
        osc.start(t + off);
        osc.stop(t + off + 0.10);
      }
      return;
    }
    // Mechanical VBN paper ticket Entwerter punch ("ka-chunk!") + subtle confirmation ping
    if (noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.setValueAtTime(1450, t);
      flt.Q.value = 2.2;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, t);
      env.gain.exponentialRampToValueAtTime(0.18, t + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0005, t + 0.085);
      src.connect(flt);
      flt.connect(env);
      env.connect(sfxBus);
      src.start(t, 0.1, 0.1);
    }
    const thump = ctx.createOscillator();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(240, t + 0.02);
    thump.frequency.exponentialRampToValueAtTime(92, t + 0.09);
    const tEnv = ctx.createGain();
    tEnv.gain.setValueAtTime(0.001, t + 0.02);
    tEnv.gain.exponentialRampToValueAtTime(0.14, t + 0.032);
    tEnv.gain.exponentialRampToValueAtTime(0.0005, t + 0.11);
    thump.connect(tEnv);
    tEnv.connect(sfxBus);
    thump.start(t + 0.02);
    thump.stop(t + 0.12);
  }

  /** Authentic BSAG eCitaro 3-pulse warning beep ("Piep-piep-piep") before doors close. */
  function playBusDoorBeep(worldPos = null, isOnboard = false) {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    const pt = !isOnboard ? extractPoint(worldPos) : null;
    const outNode = pt ? createSpatialPanner(6, 55, 1.45) : sfxBus;
    if (pt) {
      setPannerPosition(outNode, pt.x, pt.y + 1.4, pt.z, t, 0);
      outNode.connect(sfxBus);
    }
    for (let i = 0; i < 3; i++) {
      const off = i * 0.24;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2350, t + off);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0004, t + off);
      env.gain.exponentialRampToValueAtTime(isOnboard ? 0.065 : 0.08, t + off + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0004, t + off + 0.12);
      osc.connect(env);
      env.connect(outNode);
      osc.start(t + off);
      osc.stop(t + off + 0.13);
    }
    if (pt) {
      setTimeout(() => {
        try {
          outNode.disconnect();
        } catch {
          // ignore
        }
      }, 950);
    }
  }

  /** Gentle 3-note BSAG Bremen PA pre-announcement chime for stops along Line 25. */
  function playBusTransitChime() {
    if (!enabled || !ctx || !sfxBus) return;
    const t = ctx.currentTime;
    const notes = [739.99, 587.33, 440.0]; // F#5 - D5 - A4
    notes.forEach((freq, i) => {
      const off = i * 0.15;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + off);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0004, t + off);
      env.gain.exponentialRampToValueAtTime(0.085, t + off + 0.018);
      env.gain.exponentialRampToValueAtTime(0.0004, t + off + 0.36);
      osc.connect(env);
      env.connect(sfxBus);
      osc.start(t + off);
      osc.stop(t + off + 0.38);
    });
  }

  return {
    get enabled() {
      return enabled;
    },
    setEnabled,
    getVolumes,
    setVolumes,
    update,
    triggerFootstep,
    triggerThunder,
    playGolfStrike,
    playGolfBounce,
    playGolfWaterSplash,
    playGolfCupDrop,
    playFlashlightClick,
    playBell,
    playBikeBell: playBell,
    playCarHorn,
    playBrakeHiss,
    playBusHaltewunsch,
    playBusEntwerter,
    playBusDoorBeep,
    playBusTransitChime,
    playDogWoof,
    playBirdFlush,
    playShutter,
    playCameraShutter: playShutter,
    playDiscovery,
    playNpcVoice,
    stopNpcVoice,
    normalizeVoiceKey,
  };
}
