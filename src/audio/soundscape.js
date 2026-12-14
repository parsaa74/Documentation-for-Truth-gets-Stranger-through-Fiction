import * as THREE from 'three/webgpu';

/**
 * Procedural weather-coupled WebAudio soundscape (zero external audio file bloat).
 * Synthesizes Bremen wind gusts, rain patter on turf/galvanized steel, interior
 * acoustic muffling inside the tower control rooms, and surface-aware footsteps.
 */
export function createSoundscape() {
  let ctx = null;
  let enabled = false;
  let masterGain = null;
  let windGain = null;
  let windFilter = null;
  let rainGain = null;
  let rainFilter = null;
  let interiorFilter = null;
  let noiseBuffer = null;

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

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0001;
    interiorFilter = ctx.createBiquadFilter();
    interiorFilter.type = 'lowpass';
    interiorFilter.frequency.value = 16000;
    interiorFilter.connect(masterGain);
    masterGain.connect(ctx.destination);

    // Wind bed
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

    // Rain bed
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
  }

  async function setEnabled(next) {
    enabled = Boolean(next);
    if (enabled) {
      initAudio();
      if (ctx?.state === 'suspended') await ctx.resume();
    }
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(enabled ? 0.55 : 0.0001, ctx.currentTime, 0.18);
    }
    return enabled;
  }

  function update(nowSec, weatherState, surfaceType = 'turf') {
    if (!enabled || !ctx || !windGain || !rainGain) return;
    const t = ctx.currentTime;
    const gust = 0.72 + 0.28 * Math.sin(nowSec * 0.42) + 0.15 * Math.sin(nowSec * 1.13);
    const windAmt = THREE.MathUtils.clamp(weatherState.windStrength * 0.28 * gust, 0.02, 0.52);
    windGain.gain.setTargetAtTime(windAmt, t, 0.25);
    windFilter.frequency.setTargetAtTime(220 + weatherState.windStrength * 290 * gust, t, 0.25);

    const rainAmt = THREE.MathUtils.clamp(weatherState.rainStrength * 0.48, 0, 0.5);
    rainGain.gain.setTargetAtTime(rainAmt, t, 0.25);
    rainFilter.frequency.setTargetAtTime(1400 - weatherState.rainStrength * 520, t, 0.25);

    // Muffle exterior weather when standing inside one of the commentator rooms
    const inside = surfaceType === 'concrete_interior';
    interiorFilter.frequency.setTargetAtTime(inside ? 780 : 16000, t, 0.22);
  }

  function triggerFootstep(surfaceType = 'turf', runMix = 0) {
    if (!enabled || !ctx || !noiseBuffer) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    if (surfaceType === 'metal_stair') {
      filter.type = 'bandpass';
      filter.frequency.value = 920 + Math.random() * 240;
      filter.Q.value = 3.8;
      env.gain.setValueAtTime(0.001, t);
      env.gain.exponentialRampToValueAtTime(0.2 + runMix * 0.12, t + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0005, t + 0.13);
    } else if (surfaceType === 'concrete_interior') {
      filter.type = 'bandpass';
      filter.frequency.value = 460 + Math.random() * 120;
      filter.Q.value = 1.6;
      env.gain.setValueAtTime(0.001, t);
      env.gain.exponentialRampToValueAtTime(0.16 + runMix * 0.1, t + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
    } else if (surfaceType === 'wet_turf') {
      filter.type = 'bandpass';
      filter.frequency.value = 1350 + Math.random() * 350;
      filter.Q.value = 0.9;
      env.gain.setValueAtTime(0.001, t);
      env.gain.exponentialRampToValueAtTime(0.15 + runMix * 0.1, t + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0005, t + 0.11);
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 620 + Math.random() * 180;
      env.gain.setValueAtTime(0.001, t);
      env.gain.exponentialRampToValueAtTime(0.14 + runMix * 0.1, t + 0.018);
      env.gain.exponentialRampToValueAtTime(0.0005, t + 0.1);
    }

    src.connect(filter);
    filter.connect(env);
    env.connect(masterGain);
    src.start(t, Math.random() * 2.2, 0.16);
  }

  function playGolfStrike(club, lie = 'fairway', power = 0.9) {
    if (!enabled || !ctx || !noiseBuffer) return;
    const t = ctx.currentTime;
    const amp = THREE.MathUtils.clamp(0.18 + power * 0.28, 0.12, 0.52);

    // 1. Clubhead impact transient (titanium ring for woods, crisp steel click for irons, soft tock for putter)
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    if (club?.putter) {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(290, t);
      osc.frequency.exponentialRampToValueAtTime(145, t + 0.045);
      oscGain.gain.setValueAtTime(amp * 0.45, t);
      oscGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.055);
    } else if (club?.id === 'DR' || club?.id === '3W') {
      // Iconic hollow titanium driver "PING-CRACK"
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1680, t);
      osc.frequency.exponentialRampToValueAtTime(720, t + 0.085);
      oscGain.gain.setValueAtTime(amp * 0.72, t);
      oscGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.11);
    } else {
      // Crisp forged iron compression click
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1180, t);
      osc.frequency.exponentialRampToValueAtTime(360, t + 0.055);
      oscGain.gain.setValueAtTime(amp * 0.62, t);
      oscGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.075);
    }
    osc.connect(oscGain);
    oscGain.connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.13);

    // 2. Turf divot thump or bunker sand whoosh
    if (!club?.putter) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const flt = ctx.createBiquadFilter();
      const env = ctx.createGain();
      flt.type = 'bandpass';
      flt.frequency.value = lie === 'bunker' ? 1950 : 540;
      flt.Q.value = lie === 'bunker' ? 0.75 : 1.1;
      env.gain.setValueAtTime(0.001, t);
      env.gain.exponentialRampToValueAtTime(amp * (lie === 'bunker' ? 0.95 : 0.65), t + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0005, t + (lie === 'bunker' ? 0.24 : 0.13));
      src.connect(flt);
      flt.connect(env);
      env.connect(masterGain);
      src.start(t, Math.random() * 2.0, 0.28);
    }
  }

  function playGolfBounce(lie = 'fairway', impactSpeed = 6) {
    if (!enabled || !ctx || !noiseBuffer) return;
    const t = ctx.currentTime;
    const amp = THREE.MathUtils.clamp((impactSpeed / 18) * 0.26, 0.03, 0.28);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = lie === 'bunker' ? 980 : 420;
    const env = ctx.createGain();
    env.gain.setValueAtTime(amp, t);
    env.gain.exponentialRampToValueAtTime(0.0005, t + 0.08);
    src.connect(flt);
    flt.connect(env);
    env.connect(masterGain);
    src.start(t, Math.random() * 2.0, 0.1);
  }

  function playGolfWaterSplash() {
    if (!enabled || !ctx || !noiseBuffer) return;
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
    env.connect(masterGain);
    src.start(t, Math.random() * 1.8, 0.52);
  }

  function playGolfCupDrop() {
    if (!enabled || !ctx) return;
    const t = ctx.currentTime;
    // Two quick hollow plastic cup rattles ("clack-clink!")
    [0, 0.075].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i === 0 ? 640 : 880, t + offset);
      osc.frequency.exponentialRampToValueAtTime(i === 0 ? 320 : 480, t + offset + 0.07);
      g.gain.setValueAtTime(0.28, t + offset);
      g.gain.exponentialRampToValueAtTime(0.0005, t + offset + 0.09);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(t + offset);
      osc.stop(t + offset + 0.1);
    });
  }

  function playFlashlightClick(turningOn = true) {
    if (!enabled || !ctx || !noiseBuffer) return;
    const t = ctx.currentTime;
    // Crisp tactile anodized-aluminum tail-switch click ("tik-clack")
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
    env.connect(masterGain);
    src.start(t, Math.random() * 1.2, 0.035);

    const spring = ctx.createOscillator();
    const sg = ctx.createGain();
    spring.type = 'triangle';
    spring.frequency.setValueAtTime(turningOn ? 1480 : 1120, t + 0.003);
    spring.frequency.exponentialRampToValueAtTime(turningOn ? 820 : 620, t + 0.024);
    sg.gain.setValueAtTime(0.14, t + 0.003);
    sg.gain.exponentialRampToValueAtTime(0.0005, t + 0.028);
    spring.connect(sg);
    sg.connect(masterGain);
    spring.start(t + 0.003);
    spring.stop(t + 0.032);
  }

  return {
    get enabled() {
      return enabled;
    },
    setEnabled,
    update,
    triggerFootstep,
    playGolfStrike,
    playGolfBounce,
    playGolfWaterSplash,
    playGolfCupDrop,
    playFlashlightClick,
  };
}
