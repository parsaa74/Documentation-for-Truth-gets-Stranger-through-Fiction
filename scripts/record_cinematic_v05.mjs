#!/usr/bin/env node
/**
 * Deterministic 1080p @ 25fps WebGPU Cinema Recorder (v05) for CLOSEUP Bremen 2026 Galopprennbahn Teaser.
 * Zero AI video, zero golf, zero stiff chase-cam — 8 atmospheric overcast/dusk cinema shots:
 *   1. CINE_01_C0058_match_ostsee_1080p25.mov     (9.0s — Pixel-matched Ostsee optical match-dissolve + pond glide)
 *   2. CINE_02_rising_crane_oval_1080p25.mov      (9.0s — Slow rising crane: eye-level rails -> 38m 30ha oval reveal)
 *   3. CINE_03_telephoto_cycling_1080p25.mov      (8.5s — 75mm telephoto lateral parallax cycling past 1907 Grandstand)
 *   4. CINE_04_tower_archive_1080p25.mov          (8.0s — Twilight Commentator Tower backlit brass placard + Muybridge window)
 *   5. CINE_05_telephoto_living_site_1080p25.mov  (8.5s — 70mm telephoto parallax across white track horses & living site)
 *   6. CINE_06_bsag_bus25_dusk_rain_1080p25.mov   (9.0s — Blue-hour drizzle BSAG Line 25 wet-brick Rennplatz arrival)
 *   7. CINE_07_dusk_horse_tower_1080p25.mov       (9.0s — Twilight Sleeping Horse + glowing 3-floor Muybridge tower)
 *   8. CINE_08_C0068_match_grandstand_1080p25.mov (10.0s — Pixel-matched C0068 Flatterweg curve optical match-dissolve + push-in)
 */
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';

const OUT_DIR = '/home/parsa/Videos/Galopprennbahn shoot/Real_WebGPU_Cinema_v05_MOV';
const TMP_ROOT = '/home/parsa/.gemini/antigravity-cli/brain/a80c8375-04e1-4b68-86f7-24620128d839/scratch/cinema_v05_frames';
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(TMP_ROOT, { recursive: true });

const PORT = 9379;
const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/chromium';
const FPS = 25;
const DT_MS = 1000 / FPS; // exact 40.0ms deterministic frame step

const VIRTUAL_CLOCK_SHIM = `(() => {
  const realPerfNow = performance.now.bind(performance);
  const realDateNow = Date.now.bind(Date);
  const realRAF = window.requestAnimationFrame.bind(window);
  const realCAF = window.cancelAnimationFrame.bind(window);
  let stepping = false, vPerf = 0, vDate = 0, nextId = 1;
  const queue = new Map();
  performance.now = () => (stepping ? vPerf : realPerfNow());
  Date.now = () => (stepping ? vDate : realDateNow());
  window.requestAnimationFrame = (cb) => {
    if (!stepping) return realRAF(cb);
    const id = nextId++; queue.set(id, cb); return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (queue.has(id)) queue.delete(id); else realCAF(id);
  };
  window.__setStepping = (on) => {
    if (on && !stepping) { vPerf = realPerfNow(); vDate = realDateNow(); stepping = true; }
    else if (!on && stepping) {
      stepping = false;
      const pending = [...queue.values()]; queue.clear();
      for (const cb of pending) realRAF(cb);
    }
  };
  window.__stepFrame = (dtMs = 40) => new Promise((resolve) => {
    vPerf += dtMs; vDate += dtMs;
    const batch = [...queue.values()]; queue.clear();
    for (const cb of batch) { try { cb(vPerf); } catch (e) { console.error(e); } }
    realRAF(() => realRAF(() => resolve(vPerf)));
  });
})();`;

const HIDE_ALL_HUD_JS = `(() => {
  let st = document.getElementById('__recHideHud');
  if (!st) {
    st = document.createElement('style');
    st.id = '__recHideHud';
    st.textContent = \`
      main.viewport > *:not(#scene) { display: none !important; opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; }
      main.viewport, #scene { display: block !important; opacity: 1 !important; visibility: visible !important; }
    \`;
    document.head.appendChild(st);
  }
})()`;

function smoothstep(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}
function lerp(a, b, t) {
  return a + (b - a) * t;
}

async function ensureServer() {
  try { const r = await fetch('http://127.0.0.1:4173/'); if (r.ok) return null; } catch {}
  const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], {
    cwd: '/home/parsa/projects/galopprennbahn-website',
    stdio: 'ignore',
  });
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch('http://127.0.0.1:4173/'); if (r.ok) return srv; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Vite server failed');
}

async function waitForWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('CDP failed');
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 1; const map = new Map();
    ws.addEventListener('open', () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => { const i = id++; map.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
      },
      close: () => ws.close(),
    }));
    ws.addEventListener('error', reject);
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && map.has(m.id)) { const { res, rej } = map.get(m.id); map.delete(m.id); if (m.error) rej(new Error(m.error.message)); else res(m.result); }
    });
  });
}

async function evalJs(cdp, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  return r.result?.value;
}

async function encodeClip(framesDir, outMov) {
  execFileSync(
    'ffmpeg',
    [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      '-framerate', String(FPS),
      '-i', `${framesDir}/f_%04d.jpg`,
      '-vf', 'scale=1920:1080,format=yuv422p',
      '-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-an',
      outMov,
    ],
    { stdio: 'inherit' }
  );
  console.log('[ENCODED]', outMov);
}

async function recordSequence(cdp, clipName, frameCount, perFrameHook) {
  const fDir = `${TMP_ROOT}/${clipName}`;
  rmSync(fDir, { recursive: true, force: true });
  mkdirSync(fDir, { recursive: true });

  await evalJs(cdp, `window.__setStepping(true)`);
  // Warm up 8 frames so WebGPU RT temporal history & grass anchor settle cleanly
  for (let w = 0; w < 8; w++) {
    if (perFrameHook) await perFrameHook(0, true);
    await evalJs(cdp, `window.__stepFrame(${DT_MS})`);
  }

  for (let i = 0; i < frameCount; i++) {
    if (perFrameHook) await perFrameHook(i, false);
    await evalJs(cdp, `window.__stepFrame(${DT_MS})`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 93 });
    const buf = Buffer.from(data, 'base64');
    if (i === 0 && buf.length < 25000) throw new Error(`Blank frame captured for ${clipName} (${buf.length} bytes)!`);
    writeFileSync(`${fDir}/f_${String(i).padStart(4, '0')}.jpg`, buf);
    if ((i + 1) % 50 === 0 || i + 1 === frameCount) {
      console.log(`  [${clipName}] ${i + 1}/${frameCount} frames`);
    }
  }

  await evalJs(cdp, `window.__setStepping(false)`);
  const outMov = `${OUT_DIR}/${clipName}_1080p25.mov`;
  await encodeClip(fDir, outMov);
  return outMov;
}

const ONLY_ARG = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1].split(',')
  : ['1', '2', '3', '4', '5', '6', '7', '8'];
const WANT = new Set(ONLY_ARG);

const server = await ensureServer();
const chrome = spawn(
  CHROME_BIN,
  [
    '--headless=new', `--remote-debugging-port=${PORT}`,
    '--no-sandbox', '--disable-gpu-sandbox',
    '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan',
    '--enable-unsafe-webgpu', '--ignore-gpu-blocklist',
    '--window-size=1920,1080', 'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
);

try {
  const cdp = await connectCdp(await waitForWs());
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: VIRTUAL_CLOCK_SHIM });

  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:4173/?view=pov&tier=ultra&rt=high' });
  for (let i = 0; i < 100; i++) {
    const ok = await evalJs(
      cdp,
      `Boolean(window.__galoppWorld && window.__galoppWorld.getTelemetry().characterLoaded && window.__galoppWorld.getTelemetry().lazyModules?.hydrated?.bremen2026 && window.__galoppWorld.getTelemetry().lazyModules?.hydrated?.bicycle && window.__galoppWorld.getTelemetry().lazyModules?.hydrated?.npcs)`
    );
    if (ok) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  await evalJs(cdp, `window.__galoppWorld.start(true); window.__galoppWorld.setNpcsVisible(false);`);
  await evalJs(cdp, HIDE_ALL_HUD_JS);
  await new Promise((r) => setTimeout(r, 800));

  // -------------------------------------------------------------------------
  // SHOT 1: C0058 Optical Match-Dissolve (Ostsee Pond -> Gentle Over-Water Glide)
  // -------------------------------------------------------------------------
  if (WANT.has('1')) {
    console.log('[REC 1/8] C0058 Ostsee Match-Dissolve + Over-Water Glide (9.0s)...');
    await evalJs(cdp, `(() => {
      const w = window.__galoppWorld;
      w.setNpcsVisible(false);
      w.setSeason('auto'); w.setWeatherPreset('bremen_overcast'); w.setExhibitionMinute(14*60+20);
      w.setClimateOverride({ snowCover:0, frostAmount:0, iceStrength:0, foliageBare:0.62, foliageAutumn:0.25, wetness:0.14 });
      const gy = w.sampleGroundY(421.5, 60.0), ly = w.sampleTerrainY(426.0, 180.0);
      window.__s1Base = { gy, ly };
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    const N = 225; // 9.0s
    await recordSequence(cdp, 'CINE_01_C0058_match_ostsee', N, async (i) => {
      const uAll = i / (N - 1);
      const uGlide = smoothstep(Math.max(0, (i - 55) / (N - 56)));
      const px = lerp(421.5, 424.2, uGlide);
      const pz = lerp(60.0, 74.5, uAll * 0.25 + uGlide * 0.75);
      const pyOff = lerp(1.65, 3.15, uGlide);
      const lx = lerp(426.0, 434.0, uGlide);
      const lyOff = lerp(-5.2, -1.6, uGlide);
      const fov = lerp(25.0, 27.5, uGlide);
      await evalJs(cdp, `(() => {
        const w = window.__galoppWorld, b = window.__s1Base;
        w.setCinemaCamera({ pos: [${px.toFixed(3)}, b.gy + ${pyOff.toFixed(3)}, ${pz.toFixed(3)}], lookAt: [${lx.toFixed(3)}, b.ly + ${lyOff.toFixed(3)}, 180.0], fov: ${fov.toFixed(3)}, hideCharacter: true, grassLead: 12 });
      })()`);
    });
  }

  // -------------------------------------------------------------------------
  // SHOT 2: Low-to-Mid Atmospheric Steadicam Jib over Lush Grass, Horses & 1907 Grandstand
  //         (Stays strictly below treeline: 1.7m -> 10.5m, never exposing blocky distant OSM roofs!)
  // -------------------------------------------------------------------------
  if (WANT.has('2')) {
    console.log('[REC 2/8] Atmospheric Low-to-Mid Jib over Grandstand & Horses (9.0s)...');
    await evalJs(cdp, `(() => {
      const w = window.__galoppWorld;
      w.setNpcsVisible(false);
      w.setSeason('auto'); w.setWeatherPreset('bremen_overcast'); w.setExhibitionMinute(17*60+45);
      w.setClimateOverride({ snowCover:0, frostAmount:0, iceStrength:0, foliageBare:0.42, foliageAutumn:0.42, wetness:0.26 });
      w.setProjectorState({ f1: true, f2: true, f3: true, mode: 'synced', speed: 1.0 });
      const gy0 = w.sampleGroundY(-112, 72), ly0 = w.sampleTerrainY(-142, 120);
      window.__s2Base = { gy0, ly0 };
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    const N = 225; // 9.0s
    await recordSequence(cdp, 'CINE_02_rising_crane_oval', N, async (i) => {
      const u = smoothstep(i / (N - 1));
      const px = lerp(-110.0, -92.0, u);
      const pz = lerp(74.0, 56.0, u);
      const py = lerp(1.65, 9.4, Math.pow(u, 1.08));
      const lx = lerp(-144.0, -146.0, u);
      const lz = lerp(120.0, 118.0, u);
      const ly = lerp(3.4, 5.0, u);
      const fov = lerp(25.0, 27.0, u);
      await evalJs(cdp, `(() => {
        const w = window.__galoppWorld, b = window.__s2Base;
        w.setCinemaCamera({ pos: [${px.toFixed(3)}, b.gy0 + ${py.toFixed(3)}, ${pz.toFixed(3)}], lookAt: [${lx.toFixed(3)}, b.ly0 + ${ly.toFixed(3)}, ${lz.toFixed(3)}], fov: ${fov.toFixed(3)}, hideCharacter: true, grassLead: 16 });
      })()`);
    });
  }

  // -------------------------------------------------------------------------
  // SHOT 3: 75mm Telephoto Lateral Parallax — Rigged Cyclist Gliding Past Lit 1907 Arches
  //         (Late-afternoon warm colonnade glow, zero stiff NPCs, stays strictly across Victorian arches!)
  // -------------------------------------------------------------------------
  if (WANT.has('3')) {
    console.log('[REC 3/8] 75mm Telephoto Cycling Parallax past Lit 1907 Grandstand (8.5s)...');
    await evalJs(cdp, `(() => {
      const w = window.__galoppWorld;
      w.setNpcsVisible(false);
      w.setSeason('auto'); w.setWeatherPreset('bremen_overcast'); w.setExhibitionMinute(18*60+12);
      w.setClimateOverride({ snowCover:0, frostAmount:0, iceStrength:0, foliageBare:0.40, foliageAutumn:0.44, wetness:0.28 });
      w.mountBike(0);
    })()`);
    await new Promise((r) => setTimeout(r, 800));
    const N = 212; // 8.48s
    await recordSequence(cdp, 'CINE_03_telephoto_cycling', N, async (i, isWarmup) => {
      // Hold KeyW for first 65% then coast gracefully so cyclist stays framed right across the ornate 1907 arches (never exposing bare gable end!)
      if (!isWarmup && i === 0) {
        await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }))`);
      } else if (!isWarmup && i === 128) {
        await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }))`);
      }
      const u = i / (N - 1);
      const latLead = lerp(16.0, 21.0, u);
      const zOff = lerp(-24.5, -22.0, u);
      await evalJs(cdp, `(() => {
        const w = window.__galoppWorld;
        const p = w.getTelemetry().playerPosition;
        const cx = p[0] + ${latLead.toFixed(3)};
        const cz = p[2] + ${zOff.toFixed(3)};
        const gy = w.sampleGroundY(cx, cz);
        w.setCinemaCamera({ pos: [cx, gy + 1.44, cz], lookAt: [p[0], p[1] + 1.15, p[2]], fov: 19.5, hideCharacter: false, grassLead: 14 });
      })()`);
    });
    await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true })); window.__galoppWorld.dismountBike(true);`);
  }

  // -------------------------------------------------------------------------
  // SHOT 4: Twilight Tower Interior — Backlit Brass Placard + Sleek Dark Monitors + Live Muybridge Window
  // -------------------------------------------------------------------------
  if (WANT.has('4')) {
    console.log('[REC 4/8] Twilight Tower Archive Placard + Muybridge Projection (8.0s)...');
    await evalJs(cdp, `(() => {
      const w = window.__galoppWorld;
      w.setNpcsVisible(false);
      w.setSeason('auto'); w.setWeatherPreset('bremen_overcast'); w.setExhibitionMinute(19*60+28);
      w.setClimateOverride({ snowCover:0, frostAmount:0, iceStrength:0, foliageBare:0.65, foliageAutumn:0.36, wetness:0.28 });
      w.setProjectorState({ f1: true, f2: true, f3: true, mode: 'synced', speed: 1.0 });
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    const N = 200; // 8.0s
    await recordSequence(cdp, 'CINE_04_tower_archive', N, async (i) => {
      const u = smoothstep(i / (N - 1));
      const px = lerp(-187.95, -187.25, u);
      const py = lerp(5.90, 5.96, u);
      const pz = lerp(112.65, 113.25, u);
      const lx = lerp(-190.15, -189.65, u);
      const ly = lerp(5.82, 5.88, u);
      const lz = lerp(111.65, 110.35, u);
      const fov = lerp(42.0, 48.0, u);
      await evalJs(cdp, `window.__galoppWorld.setCinemaCamera({ pos:[${px.toFixed(3)},${py.toFixed(3)},${pz.toFixed(3)}], lookAt:[${lx.toFixed(3)},${ly.toFixed(3)},${lz.toFixed(3)}], fov:${fov.toFixed(3)}, hideCharacter:true, grassLead: 10 });`);
    });
  }

  // -------------------------------------------------------------------------
  // SHOT 5: Misty Dusk Telephoto Glide — Illuminated 1907 Grandstand, Tote Octagon & Grazing White Horses
  //         (Zero flat beige hotel slab! Frames ornate warm-lit timber arches, lush 3D grass & damp white rails)
  // -------------------------------------------------------------------------
  if (WANT.has('5')) {
    console.log('[REC 5/8] Misty Dusk Telephoto Glide — Lit 1907 Grandstand & Grazing Horses (8.5s)...');
    await evalJs(cdp, `(() => {
      const w = window.__galoppWorld;
      w.setNpcsVisible(false);
      w.setSeason('auto'); w.setWeatherPreset('drizzle'); w.setExhibitionMinute(18*60+52);
      w.setClimateOverride({ snowCover:0, frostAmount:0, iceStrength:0, foliageBare:0.40, foliageAutumn:0.42, wetness:0.62 });
      w.setProjectorState({ f1: true, f2: true, f3: true, mode: 'synced', speed: 1.0 });
    })()`);
    await new Promise((r) => setTimeout(r, 700));
    const N = 212; // 8.48s
    await recordSequence(cdp, 'CINE_05_telephoto_living_site', N, async (i) => {
      const u = i / (N - 1);
      // Low intimate telephoto lateral dolly across lush swaying 3D grass & white rails toward the glowing 1907 Grandstand & Tote Pavilion (east of tower — zero hotel slab!)
      const px = lerp(-86.0, -104.0, u);
      const pz = lerp(66.0, 74.0, u);
      const lx = lerp(-132.0, -148.0, u);
      const lz = lerp(122.0, 120.0, u);
      await evalJs(cdp, `(() => {
        const w = window.__galoppWorld;
        const gy = w.sampleGroundY(${px.toFixed(3)}, ${pz.toFixed(3)});
        const ly = w.sampleTerrainY(${lx.toFixed(3)}, ${lz.toFixed(3)});
        w.setCinemaCamera({ pos:[${px.toFixed(3)}, gy + 1.38, ${pz.toFixed(3)}], lookAt:[${lx.toFixed(3)}, ly + 3.2, ${lz.toFixed(3)}], fov: 22.0, hideCharacter: true, grassLead: 15 });
      })()`);
    });
  }

  // -------------------------------------------------------------------------
  // SHOT 6: Blue-Hour Coastal Drizzle — BSAG Line 25 Articulated Bus at Wet Rennplatz (Zero stiff shelter mannequin!)
  // -------------------------------------------------------------------------
  if (WANT.has('6')) {
    console.log('[REC 6/8] Blue-Hour Drizzle BSAG Bus 25 at Wet Rennplatz (9.0s)...');
    await evalJs(cdp, `(() => {
      const w = window.__galoppWorld;
      w.setNpcsVisible(false);
      w.setSeason('auto'); w.setWeatherPreset('drizzle'); w.setExhibitionMinute(19*60+18);
      w.setClimateOverride({ snowCover:0, frostAmount:0, iceStrength:0, foliageBare:0.60, foliageAutumn:0.38, wetness:0.90 });
      w.summonBusToStop('rennplatz_w', 0);
    })()`);
    await new Promise((r) => setTimeout(r, 900));
    const N = 225; // 9.0s
    await recordSequence(cdp, 'CINE_06_bsag_bus25_dusk_rain', N, async (i) => {
      const u = smoothstep(i / (N - 1));
      const px = lerp(-118.2, -121.8, u);
      const pz = lerp(196.1, 195.5, u);
      const pyOff = lerp(1.22, 1.52, u);
      const lx = lerp(-102.5, -104.5, u);
      const lz = lerp(202.2, 201.4, u);
      const fov = lerp(25.0, 27.5, u);
      await evalJs(cdp, `(() => {
        const w = window.__galoppWorld;
        const gy = w.sampleGroundY(${px.toFixed(3)}, ${pz.toFixed(3)});
        const ly = w.sampleTerrainY(${lx.toFixed(3)}, ${lz.toFixed(3)});
        w.setCinemaCamera({ pos:[${px.toFixed(3)}, gy + ${pyOff.toFixed(3)}, ${pz.toFixed(3)}], lookAt:[${lx.toFixed(3)}, ly + 1.85, ${lz.toFixed(3)}], fov: ${fov.toFixed(3)}, hideCharacter: true, grassLead: 10 });
      })()`);
    });
  }

  // -------------------------------------------------------------------------
  // SHOT 7: Twilight Hero Tableau — Sleeping Horse + Glowing 3-Floor Muybridge Tower
  // -------------------------------------------------------------------------
  if (WANT.has('7')) {
    console.log('[REC 7/8] Twilight Sleeping Horse + Glowing Muybridge Tower (9.0s)...');
    await evalJs(cdp, `(() => {
      const w = window.__galoppWorld;
      w.setNpcsVisible(false);
      w.setSeason('auto'); w.setWeatherPreset('bremen_overcast'); w.setExhibitionMinute(19*60+46);
      w.setClimateOverride({ snowCover:0, frostAmount:0, iceStrength:0, foliageBare:0.65, foliageAutumn:0.35, wetness:0.24 });
      w.setProjectorState({ f1: true, f2: true, f3: true, mode: 'synced', speed: 1.0 });
    })()`);
    await new Promise((r) => setTimeout(r, 800));
    const N = 225; // 9.0s
    await recordSequence(cdp, 'CINE_07_dusk_horse_tower', N, async (i) => {
      const u = smoothstep(i / (N - 1));
      const px = lerp(-124.2, -126.8, u);
      const pz = lerp(49.6, 51.8, u);
      const pyOff = lerp(1.06, 1.38, u);
      const lx = lerp(-166.0, -172.0, u);
      const lz = lerp(94.0, 100.0, u);
      const lyOff = lerp(4.8, 5.6, u);
      const fov = lerp(31.0, 27.0, u);
      await evalJs(cdp, `(() => {
        const w = window.__galoppWorld;
        const gy = w.sampleGroundY(${px.toFixed(3)}, ${pz.toFixed(3)});
        const ly = w.sampleTerrainY(${lx.toFixed(3)}, ${lz.toFixed(3)});
        w.setCinemaCamera({ pos:[${px.toFixed(3)}, gy + ${pyOff.toFixed(3)}, ${pz.toFixed(3)}], lookAt:[${lx.toFixed(3)}, ly + ${lyOff.toFixed(3)}, ${lz.toFixed(3)}], fov: ${fov.toFixed(3)}, hideCharacter: true, grassLead: 14 });
      })()`);
    });
  }

  // -------------------------------------------------------------------------
  // SHOT 8: C0068 Optical Match-Dissolve Finale (Curved Flatterweg -> Living Grandstand Push-In)
  //         Now with lush 22,500 swaying 3D grass blades around Scots Pine & bin, smooth non-blocky trees, zero runner!
  // -------------------------------------------------------------------------
  if (WANT.has('8')) {
    console.log('[REC 8/8] C0068 Flatterweg Grandstand Match-Dissolve + Push-In Finale (10.0s)...');
    await evalJs(cdp, `(() => {
      const w = window.__galoppWorld;
      w.setNpcsVisible(false);
      w.setSeason('auto'); w.setWeatherPreset('bremen_overcast'); w.setExhibitionMinute(14*60+20);
      w.setClimateOverride({ snowCover:0, frostAmount:0, iceStrength:0, foliageBare:0.58, foliageAutumn:0.25, wetness:0.14 });
      const gy0 = w.sampleGroundY(44.5, 22.8), ly0 = w.sampleTerrainY(-130.0, 134.0);
      window.__s8Base = { gy0, ly0 };
    })()`);
    await new Promise((r) => setTimeout(r, 800));
    const N = 250; // 10.0s
    await recordSequence(cdp, 'CINE_08_C0068_match_grandstand', N, async (i) => {
      const uAll = i / (N - 1);
      const uPush = smoothstep(Math.max(0, (i - 45) / (N - 46)));
      const px = lerp(44.5, 22.0, uAll * 0.14 + uPush * 0.86);
      const pz = lerp(22.8, 32.5, uAll * 0.14 + uPush * 0.86);
      const pyOff = lerp(1.54, 4.10, uPush);
      const lx = lerp(-130.0, -148.0, uPush);
      const lz = lerp(134.0, 124.0, uPush);
      const lyOff = lerp(2.2, 3.6, uPush);
      const fov = lerp(15.6, 20.5, uPush);
      await evalJs(cdp, `(() => {
        const w = window.__galoppWorld, b = window.__s8Base;
        w.setCinemaCamera({ pos:[${px.toFixed(3)}, b.gy0 + ${pyOff.toFixed(3)}, ${pz.toFixed(3)}], lookAt:[${lx.toFixed(3)}, b.ly0 + ${lyOff.toFixed(3)}, ${lz.toFixed(3)}], fov:${fov.toFixed(3)}, hideCharacter:true, grassLead: 18 });
      })()`);
    });
  }

  cdp.close();
  console.log('ALL 8 CINEMATIC WEBGPU CLIPS (v05) RECORDED SUCCESSFULLY!');
} finally {
  chrome.kill('SIGKILL');
  if (server) server.kill('SIGKILL');
}
