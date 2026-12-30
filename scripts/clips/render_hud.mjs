#!/usr/bin/env node
/**
 * Headless Chromium CDP renderer for 1920x1080 transparent-alpha 2027 HUD overlays.
 *
 * Usage:
 *   node scripts/clips/render_hud.mjs --mode static --out <dir> --time 4.5
 *   node scripts/clips/render_hud.mjs --mode sequence --clip clip04_ea_sports_golf --fps 25 --duration 10 --out <dir>
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const HUD_HTML = path.join(__dirname, 'hud_overlays.html');
const ORTHO_PATH = path.join(REPO_ROOT, 'assets', 'reference', 'site-orthophoto-2025.jpg');
const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/chromium';

const ALL_CLIPS = [
  'clip01_bus_rennplatz',
  'clip02_bird_watching',
  'clip03_useful_plants',
  'clip04_ea_sports_golf',
  'clip05_npc_dialogue',
];

function parseArgs(argv) {
  const args = { mode: 'static', time: 4.5, fps: 25, duration: 10, out: '', clip: '' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--mode') args.mode = argv[++i];
    else if (k === '--out') args.out = argv[++i];
    else if (k === '--time') args.time = parseFloat(argv[++i]);
    else if (k === '--clip') args.clip = argv[++i];
    else if (k === '--fps') args.fps = parseFloat(argv[++i]);
    else if (k === '--duration') args.duration = parseFloat(argv[++i]);
  }
  if (!args.out) throw new Error('--out <dir> is required');
  if (args.mode === 'sequence' && !ALL_CLIPS.includes(args.clip)) {
    throw new Error(`--clip must be one of: ${ALL_CLIPS.join(', ')}`);
  }
  if (!['static', 'sequence'].includes(args.mode)) {
    throw new Error('--mode must be "static" or "sequence"');
  }
  return args;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForWs(port) {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // Chromium still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Chromium DevTools did not start on port ${port}`);
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const errors = [];

    ws.addEventListener('open', () =>
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const id = nextId++;
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        errors,
        close() {
          ws.close();
        },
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
      } else if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(
          `${msg.params.exceptionDetails?.text || 'Exception'} ${msg.params.exceptionDetails?.exception?.description || ''}`.trim()
        );
      }
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await fs.mkdir(args.out, { recursive: true });

  const orthoBuf = await fs.readFile(ORTHO_PATH);
  const orthoDataUri = `data:image/jpeg;base64,${orthoBuf.toString('base64')}`;

  const port = await getFreePort();
  const chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--allow-file-access-from-files',
      '--hide-scrollbars',
      '--window-size=1920,1080',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let cdp;
  try {
    const wsUrl = await waitForWs(port);
    cdp = await connectCdp(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });

    const hudUrl = pathToFileURL(HUD_HTML).href;
    await cdp.send('Page.navigate', { url: hudUrl });

    // Wait for page load + inject base64 orthophoto cleanly
    for (let i = 0; i < 40; i++) {
      const r = await cdp.send('Runtime.evaluate', {
        expression: 'document.readyState === "complete" && typeof window.setHudState === "function"',
        returnByValue: true,
      });
      if (r.result?.value) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      expression: `window.setOrthophotoUri(${JSON.stringify(orthoDataUri)})`,
    });

    const captureFrame = async (clipId, tSec, durationSec, outPath) => {
      await cdp.send('Runtime.evaluate', {
        expression: `window.setHudState(${JSON.stringify(clipId)}, ${tSec}, ${durationSec}); void document.body.offsetHeight;`,
      });
      // Allow two animation frames for backdrop-filter/canvas flush
      await cdp.send('Runtime.evaluate', {
        awaitPromise: true,
        expression: 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))',
      });
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
      });
      await fs.writeFile(outPath, Buffer.from(data, 'base64'));
    };

    if (args.mode === 'static') {
      for (const clipId of ALL_CLIPS) {
        const outPath = path.join(args.out, `hud_${clipId}.png`);
        await captureFrame(clipId, args.time, args.duration, outPath);
        console.log(`Rendered ${outPath} (t=${args.time}s)`);
      }
    } else {
      const totalFrames = Math.round(args.fps * args.duration);
      for (let f = 0; f < totalFrames; f++) {
        const tSec = f / args.fps;
        const fname = `frame_${String(f).padStart(4, '0')}.png`;
        await captureFrame(args.clip, tSec, args.duration, path.join(args.out, fname));
        if (f % 25 === 0 || f === totalFrames - 1) {
          console.log(`[${args.clip}] ${f + 1}/${totalFrames} (t=${tSec.toFixed(2)}s)`);
        }
      }
    }

    if (cdp.errors.length > 0) {
      throw new Error(`Page exceptions: ${cdp.errors.join('; ')}`);
    }
  } finally {
    cdp?.close();
    chrome.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
