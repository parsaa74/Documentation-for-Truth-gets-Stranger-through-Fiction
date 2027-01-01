#!/usr/bin/env node
/**
 * Deterministic 1080p @ 25fps real-time gameplay video recorder for Galopprennbahn Bremen (WebGPU).
 * Captures 4 genuine, 100% in-engine gameplay clips (zero AI generation, zero stutter):
 *   1. REALGAME_01_walking_field_1080p25.mov  (8.0s — walking across sunlit meadow toward 1907 Grandstand)
 *   2. REALGAME_02_ostsee_nature_1080p25.mov  (8.0s — strolling to Ostsee reeds & jetty + LookAround)
 *   3. REALGAME_03_playing_golf_1080p25.mov   (8.0s — Hole 8 3-click golf swing + TrackMan flight follow cam)
 *   4. REALGAME_04_cycling_track_1080p25.mov  (8.0s — cycling smoothly past 1907 Grandstand & white rails)
 */
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';

const OUT_DIR = '/home/parsa/Videos/Galopprennbahn shoot/Real_WebGPU_Gameplay_MOV';
const TMP_ROOT = '/home/parsa/.gemini/antigravity-cli/brain/63ddaa11-6548-401a-adb2-1577e4ae14a6/scratch/real_gameplay_frames';
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(TMP_ROOT, { recursive: true });

const PORT = 9362;
const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/chromium';
const FPS = 25;
const DT_MS = 1000 / FPS; // 40.0 ms exact deterministic step
const FRAMES_PER_CLIP = 200; // 8.00 seconds @ 25fps

const VIRTUAL_CLOCK_SHIM = `(() => {
  const realPerfNow = performance.now.bind(performance);
  const realDateNow = Date.now.bind(Date);
  const realRAF = window.requestAnimationFrame.bind(window);
  const realCAF = window.cancelAnimationFrame.bind(window);

  let stepping = false;
  let vPerf = 0;
  let vDate = 0;
  let nextId = 1;
  const queue = new Map();

  performance.now = () => (stepping ? vPerf : realPerfNow());
  Date.now = () => (stepping ? vDate : realDateNow());

  window.requestAnimationFrame = (cb) => {
    if (!stepping) return realRAF(cb);
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (queue.has(id)) queue.delete(id);
    else realCAF(id);
  };

  window.__setStepping = (on) => {
    if (on && !stepping) {
      vPerf = realPerfNow();
      vDate = realDateNow();
      stepping = true;
    } else if (!on && stepping) {
      stepping = false;
      const pending = [...queue.values()];
      queue.clear();
      for (const cb of pending) realRAF(cb);
    }
  };

  window.__stepFrame = (dtMs = 40) => new Promise((resolve) => {
    vPerf += dtMs;
    vDate += dtMs;
    const batch = [...queue.values()];
    queue.clear();
    for (const cb of batch) {
      try { cb(vPerf); } catch (e) { console.error(e); }
    }
    // Let Chromium present the freshly submitted WebGPU swapchain frame before screenshot!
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

async function ensureServer() {
  try {
    const r = await fetch('http://127.0.0.1:4173/');
    if (r.ok) return null;
  } catch {}
  const srv = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], {
    cwd: '/home/parsa/projects/galopprennbahn-website',
    stdio: 'ignore',
  });
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch('http://127.0.0.1:4173/');
      if (r.ok) return srv;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Vite preview failed to start');
}

async function waitForWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Chromium DevTools did not start');
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    ws.addEventListener('open', () =>
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const id = nextId++;
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close: () => ws.close(),
      })
    );
    ws.addEventListener('error', reject);
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  });
}

async function evalJs(cdp, expr) {
  const res = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  return res.result?.value;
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

async function recordSequence(cdp, clipName, frameCount, perFrameHook = null) {
  const fDir = `${TMP_ROOT}/${clipName}`;
  rmSync(fDir, { recursive: true, force: true });
  mkdirSync(fDir, { recursive: true });

  await evalJs(cdp, `window.__setStepping(true)`);
  // Warm up 6 stepped frames so camera settle & WebGPU temporal history are clean
  for (let w = 0; w < 6; w++) {
    await evalJs(cdp, `window.__stepFrame(${DT_MS})`);
  }

  for (let i = 0; i < frameCount; i++) {
    if (perFrameHook) await perFrameHook(i);
    await evalJs(cdp, `window.__stepFrame(${DT_MS})`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    const buf = Buffer.from(data, 'base64');
    if (i === 0 && buf.length < 30000) throw new Error(`Blank frame captured for ${clipName} (${buf.length} bytes)!`);
    writeFileSync(`${fDir}/f_${String(i).padStart(4, '0')}.jpg`, buf);
    if ((i + 1) % 50 === 0) console.log(`  [${clipName}] ${i + 1}/${frameCount} frames`);
  }

  await evalJs(cdp, `window.__setStepping(false)`);
  const outMov = `${OUT_DIR}/${clipName}_1080p25.mov`;
  await encodeClip(fDir, outMov);
  return outMov;
}

const ONLY_ARG = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : ['1', '2', '3', '4'];
const WANT = new Set(ONLY_ARG);

const server = await ensureServer();
const chrome = spawn(
  CHROME_BIN,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--use-gl=angle',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--enable-unsafe-webgpu',
    '--ignore-gpu-blocklist',
    '--window-size=1920,1080',
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
);

try {
  const wsUrl = await waitForWs();
  const cdp = await connectCdp(wsUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: VIRTUAL_CLOCK_SHIM });

  // =========================================================================
  // SESSION A: POV Walking Field + Ostsee Nature + Grandstand Cycling
  // =========================================================================
  if (WANT.has('1') || WANT.has('2') || WANT.has('4')) {
  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:4173/?view=pov&tier=ultra&rt=high' });
  for (let i = 0; i < 90; i++) {
    const ok = await evalJs(
      cdp,
      `Boolean(window.__galoppWorld && window.__galoppWorld.getTelemetry().characterLoaded && window.__galoppWorld.getTelemetry().lazyModules?.hydrated?.bremen2026 && window.__galoppWorld.getTelemetry().lazyModules?.hydrated?.bicycle)`
    );
    if (ok) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  await evalJs(cdp, `(() => {
    const w = window.__galoppWorld;
    w.start(true);
    w.setSeason('summer');
    w.setWeatherPreset('clear');
    w.setExhibitionMinute(10 * 60 + 40); // Bright SE morning sun directly illuminating 1907 Grandstand & Tower!
    w.setCameraMode('third');
  })()`);
  await evalJs(cdp, HIDE_ALL_HUD_JS);
  await new Promise((r) => setTimeout(r, 800));

  // CLIP 1: Unobstructed sunlit walk across open emerald meadow alongside the white rails toward the 1907 Grandstand!
  if (WANT.has('1')) {
  console.log('[REC 1/4] Walking in the field...');
  await evalJs(cdp, `(() => {
    const w = window.__galoppWorld;
    w.setExhibitionMinute(10 * 60 + 40);
    // Open meadow inside the inner rail with ~90m unobstructed grass heading SW-W toward the 1907 Grandstand & Tower!
    w.teleportPlayer(-115.0, 20.0, 0.72);
    w.setCameraMode('third');
  })()`);
  await new Promise((r) => setTimeout(r, 700));
  await recordSequence(cdp, 'REALGAME_01_walking_field', FRAMES_PER_CLIP, async (i) => {
    if (i === 0) {
      await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }))`);
    } else if (i === 199) {
      await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }))`);
    }
  });
  await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }));`);
  }

  // CLIP 2: Strolling up to Ostsee pond reeds & wooden jetty + observational LookAround nature gesture
  if (WANT.has('2')) {
  console.log('[REC 2/4] Ostsee pond & shoreline nature...');
  await evalJs(cdp, `(() => {
    const w = window.__galoppWorld;
    w.setExhibitionMinute(16 * 60 + 25); // Warm cross-light over Ostsee pond & golden reeds
    w.teleportPlayer(488.0, 83.2, 1.54);
    w.setCameraMode('third');
  })()`);
  await new Promise((r) => setTimeout(r, 700));
  await recordSequence(cdp, 'REALGAME_02_ostsee_nature', FRAMES_PER_CLIP, async (i) => {
    if (i === 0) {
      await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { code: 'AltLeft', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));`);
    } else if (i === 85) {
      await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'AltLeft', bubbles: true })); window.__galoppWorld.triggerGesture('LookAround');`);
    } else if (i === 105) {
      await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }));`);
    } else if (i === 155) {
      await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight', bubbles: true }));`);
    }
  });
  await evalJs(cdp, `for (const c of ['KeyW','AltLeft','ArrowRight']) window.dispatchEvent(new KeyboardEvent('keyup', { code: c, bubbles: true }));`);
  }

  // CLIP 4: Cycling smoothly along the sunlit Grandstand Promenade & white horse-track rails
  if (WANT.has('4')) {
  console.log('[REC 3/4] Cycling past 1907 Grandstand...');
  await evalJs(cdp, `(() => {
    const w = window.__galoppWorld;
    w.setExhibitionMinute(10 * 60 + 45); // Direct golden sun across 1907 Grandstand arches & white rails!
    w.mountBike(0);
    w.setCameraMode('third');
  })()`);
  await new Promise((r) => setTimeout(r, 900));
  await recordSequence(cdp, 'REALGAME_04_cycling_track', FRAMES_PER_CLIP, async (i) => {
    if (i === 0) {
      await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }))`);
    } else if (i === 199) {
      await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }))`);
    }
  });
  await evalJs(cdp, `window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }))`);
  }
  }

  // =========================================================================
  // SESSION B: Real 9-Hole Golf Mode (Hole 8 facing 1907 Grandstand + 3-Click Swing + Ball Flight!)
  // =========================================================================
  if (WANT.has('3')) {
  console.log('[REC 4/4] Playing Golf (Hole 8 real TrackMan swing + ball flight)...');
  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:4173/?view=golf&tier=ultra&rt=high' });
  for (let i = 0; i < 90; i++) {
    const ok = await evalJs(
      cdp,
      `Boolean(window.__galoppWorld && window.__galoppWorld.golf && window.__galoppWorld.getTelemetry().characterLoaded)`
    );
    if (ok) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  await evalJs(cdp, `(() => {
    const w = window.__galoppWorld;
    w.start(true);
    w.setSeason('summer');
    w.setWeatherPreset('clear');
    w.setExhibitionMinute(10 * 60 + 50);
    w.setView('golf', true);
    w.golf.selectHole(7); // Hole 8: Driving Range Alley aiming toward the 1907 Grandstand & Tower!
    w.golf.selectClub(5, true); // 7-iron for high scenic arching flight!
  })()`);
  await evalJs(cdp, HIDE_ALL_HUD_JS);
  await new Promise((r) => setTimeout(r, 900));

  let swingStage = 0;
  await recordSequence(cdp, 'REALGAME_03_playing_golf', FRAMES_PER_CLIP, async (i) => {
    if (swingStage === 0 && i === 6) {
      await evalJs(cdp, `window.__galoppWorld.golf.triggerSwingAction()`);
      swingStage = 1;
    } else if (swingStage === 1) {
      const snap = await evalJs(cdp, `window.__galoppWorld.golf.getSnapshot()`);
      if (snap && snap.phase === 'power' && snap.swingCursor >= 0.88) {
        await evalJs(cdp, `window.__galoppWorld.golf.triggerSwingAction()`);
        swingStage = 2;
      }
    } else if (swingStage === 2) {
      const snap = await evalJs(cdp, `window.__galoppWorld.golf.getSnapshot()`);
      if (snap && snap.phase === 'accuracy' && snap.swingCursor <= 0.04) {
        await evalJs(cdp, `window.__galoppWorld.golf.triggerSwingAction()`);
        swingStage = 3;
      }
    }
  });
  }

  cdp.close();
  console.log('ALL 4 REAL-ENGINE WEBGPU GAMEPLAY CLIPS RECORDED!');
} finally {
  chrome.kill('SIGKILL');
  if (server) server.kill('SIGKILL');
}
