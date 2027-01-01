#!/usr/bin/env node
/**
 * Multi-Condition WebGPU Look-Development Capture & Verification Harness
 * for Galopprennbahn Bremen (zero external dependencies — pure Node + Chromium CDP).
 *
 * Captures 1280x720 WebGPU PNGs + live telemetry JSON across contrasting optical
 * regimes (clear daylight, golden hour, coastal rain/wetness, winter snow/ice,
 * dusk volumetric) at any verified site preset or custom world coordinate.
 *
 * Usage:
 *   node .agents/skills/optical-lookdev/scripts/lookdev_matrix.mjs --preset ostsee --out /tmp/lookdev
 *   node .agents/skills/optical-lookdev/scripts/lookdev_matrix.mjs --preset road --conditions clear_day,rain_wet,dusk_volumetric
 *   node .agents/skills/optical-lookdev/scripts/lookdev_matrix.mjs --pos "14,-36,0" --tier ultra --rt high --out /tmp/lookdev
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/chromium';

const VIEW_PRESETS = {
  ostsee: {
    label: 'Ostsee Pond, Reeds, Reflections & Vahr Houses',
    cinema: { px: 423.8, pyOff: 2.85, pz: 72.5, lx: 433.0, lyOff: -1.8, lz: 180.0, fov: 27, grassLead: 12 },
  },
  grandstand: {
    label: '1907 Heritage Grandstand, Turf SSS, Horses & CSM Shadows',
    cinema: { px: -108.0, pyOff: 2.2, pz: 72.0, lx: -144.0, lyOff: 3.8, lz: 120.0, fov: 27, grassLead: 16 },
  },
  road: {
    label: 'Ludwig-Roselius-Allee Asphalt, Puddles, Cycleway & BSAG Bus 25',
    summonBus: 'rennplatz_w',
    cinema: { px: -119.5, pyOff: 1.38, pz: 195.8, lx: -103.5, lyOff: 1.85, lz: 201.8, fov: 27, grassLead: 10 },
  },
  tower: {
    label: 'Sleeping Horse Meadow & 3-Floor Muybridge Commentator Tower',
    projectorsOn: true,
    cinema: { px: -125.0, pyOff: 1.25, pz: 50.5, lx: -168.0, lyOff: 5.2, lz: 97.0, fov: 30, grassLead: 14 },
  },
  pov: {
    label: 'Default Visitor Third-Person Spawn (Character PBR, Track & Grandstand)',
    useDefaultPov: true,
  },
};

const CONDITIONS = {
  clear_day: {
    season: 'summer',
    weather: 'clear',
    minute: 14 * 60 + 15,
    note: 'High sun — verifies albedo ceiling, Rayleigh balance, high-angle CSM & dry matte roughness',
  },
  golden_hour: {
    season: 'autumn',
    weather: 'golden_haze',
    minute: 17 * 60 + 48,
    note: 'Grazing sun — verifies Whiteout normal relief, foliage/grass forward-scatter SSS & warm/cool split-tone',
  },
  rain_wet: {
    season: 'auto',
    weather: 'rain_shower',
    minute: 15 * 60 + 30,
    note: 'North Sea rain — verifies porous darkening, capillary puddle rims, rain ripples & SSR wet reflections',
  },
  winter_snow: {
    season: 'winter',
    weather: 'snow_flurry',
    minute: 13 * 60 + 30,
    note: 'Winter snow/ice — verifies snow albedo cap, sastrugi/glints, frozen pond parallax ice & organic canopy thinning',
  },
  dusk_volumetric: {
    season: 'auto',
    weather: 'mist',
    minute: 19 * 60 + 48,
    note: 'Twilight mist — verifies Belt of Venus/Chappuis sky, dusk-only halation bloom & volumetric beams',
  },
};

function parseArgs(argv) {
  const args = {
    url: 'http://localhost:4173/?view=pov',
    out: '/tmp/lookdev_matrix',
    preset: 'tower',
    pos: null,
    conditions: Object.keys(CONDITIONS),
    tier: 'ultra',
    rt: 'high',
    port: 9347,
    settleMs: 950,
    hideNpcs: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i];
    if (k === '--help' || k === '-h') args.help = true;
    else if (k === '--url') args.url = next();
    else if (k === '--out') args.out = next();
    else if (k === '--preset') args.preset = next();
    else if (k === '--pos') args.pos = next();
    else if (k === '--conditions') args.conditions = next().split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--tier') args.tier = next();
    else if (k === '--rt') args.rt = next();
    else if (k === '--port') args.port = Number(next()) || 9347;
    else if (k === '--settle-ms') args.settleMs = Number(next()) || 950;
    else if (k === '--hide-npcs') args.hideNpcs = true;
  }
  return args;
}

function printHelp() {
  console.log(`Optical Look-Dev Multi-Condition Capture Harness (Galopprennbahn Bremen)

Options:
  --url <url>          Target dev/preview URL (default: http://localhost:4173/?view=pov)
  --out <dir>          Output directory for PNGs & report.json (default: /tmp/lookdev_matrix)
  --preset <name>      Viewpoint preset: ${Object.keys(VIEW_PRESETS).join(', ')} (default: tower)
  --pos "wx,wz,yaw"    Override preset with player teleport coordinates & yaw (radians)
  --conditions <list>  Comma list from: ${Object.keys(CONDITIONS).join(', ')}
  --tier <tier>        Quality tier: balanced | high | ultra (default: ultra)
  --rt <mode>          Ray tracing: off | low | high (default: high)
  --settle-ms <ms>     Settle wait per condition in ms (default: 950)
  --hide-npcs          Hide ambient NPCs for pure architectural/landscape comparisons
  --port <num>         Chromium CDP port (default: 9347)
  -h, --help           Show this help
`);
}

async function waitForWs(port) {
  for (let i = 0; i < 45; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // Chromium still starting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Chromium DevTools did not start on port ${port}`);
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const errors = [];
    const warnings = [];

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
        warnings,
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
      } else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        if (msg.params.type === 'error') errors.push(text);
        else if (msg.params.type === 'warning') warnings.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(
          `${msg.params.exceptionDetails?.text || 'Exception'} ${msg.params.exceptionDetails?.exception?.description || ''}`.trim()
        );
      }
    });
  });
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error');
  }
  return res.result?.value;
}

async function run() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  if (!args.pos && !VIEW_PRESETS[args.preset]) {
    throw new Error(`Unknown preset "${args.preset}". Valid: ${Object.keys(VIEW_PRESETS).join(', ')}`);
  }
  for (const c of args.conditions) {
    if (!CONDITIONS[c]) {
      throw new Error(`Unknown condition "${c}". Valid: ${Object.keys(CONDITIONS).join(', ')}`);
    }
  }

  await fs.mkdir(args.out, { recursive: true });

  const targetUrl = new URL(args.url);
  targetUrl.searchParams.set('tier', args.tier);
  targetUrl.searchParams.set('rt', args.rt);

  const chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      `--remote-debugging-port=${args.port}`,
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--use-gl=angle',
      '--use-angle=vulkan',
      '--enable-features=Vulkan',
      '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist',
      '--window-size=1280,720',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let failed = false;
  try {
    const wsUrl = await waitForWs(args.port);
    const cdp = await connectCdp(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: targetUrl.toString() });

    // Wait for full deferred hydration
    let hydrated = false;
    for (let i = 0; i < 75; i++) {
      await new Promise((r) => setTimeout(r, 350));
      const ready = await evalJs(
        cdp,
        `(() => {
          const w = window.__galoppWorld;
          if (!w) return false;
          const t = w.getTelemetry();
          const h = t?.lazyModules?.hydrated;
          return Boolean(t && t.rapierReady && t.sleepingHorseLoaded && (!h || (h.character && h.bremen2026 && h.npcs)));
        })()`
      ).catch(() => false);
      if (ready) {
        hydrated = true;
        break;
      }
    }
    if (!hydrated) throw new Error('Timed out waiting for Galopprennbahn WebGPU hydration');

    // Configure viewpoint & quality/RT tier
    const presetCfg = VIEW_PRESETS[args.preset];
    await evalJs(
      cdp,
      `(() => {
        const w = window.__galoppWorld;
        w.applyQualityTier(${JSON.stringify(args.tier)});
        w.setRayTracing(${JSON.stringify(args.rt)});
        w.setDynamicWeather(false);
        ${args.hideNpcs ? 'w.setNpcsVisible(false);' : ''}
        ${
          args.pos
            ? (() => {
                const [wx, wz, yaw = 0] = args.pos.split(',').map(Number);
                return `w.clearCinemaCamera(); w.teleportPlayer(${wx}, ${wz}, ${yaw});`;
              })()
            : presetCfg.useDefaultPov
              ? 'w.clearCinemaCamera();'
              : `
                ${presetCfg.summonBus ? `w.summonBusToStop(${JSON.stringify(presetCfg.summonBus)}, 0);` : ''}
                ${presetCfg.projectorsOn ? `w.setProjectorState({ floorsEnabled: [true, true, true], mode: 'synced', speedScale: 1.0 });` : ''}
                const gy = w.sampleGroundY(${presetCfg.cinema.px}, ${presetCfg.cinema.pz});
                const ly = w.sampleTerrainY(${presetCfg.cinema.lx}, ${presetCfg.cinema.lz});
                w.setCinemaCamera({
                  pos: [${presetCfg.cinema.px}, gy + ${presetCfg.cinema.pyOff}, ${presetCfg.cinema.pz}],
                  lookAt: [${presetCfg.cinema.lx}, ly + ${presetCfg.cinema.lyOff}, ${presetCfg.cinema.lz}],
                  fov: ${presetCfg.cinema.fov},
                  hideCharacter: true,
                  grassLead: ${presetCfg.cinema.grassLead},
                });
              `
        }
      })()`
    );

    const shots = [];
    for (const condKey of args.conditions) {
      const cond = CONDITIONS[condKey];
      await evalJs(
        cdp,
        `(() => {
          const w = window.__galoppWorld;
          w.setClimateOverride(null);
          w.setMode('exhibition');
          w.setSeason(${JSON.stringify(cond.season)});
          w.setWeatherPreset(${JSON.stringify(cond.weather)});
          w.jumpToMinute(${cond.minute});
        })()`
      );
      await new Promise((r) => setTimeout(r, args.settleMs));

      const filename = `${args.pos ? 'custom' : args.preset}_${condKey}.png`;
      const outPath = path.join(args.out, filename);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      await fs.writeFile(outPath, Buffer.from(data, 'base64'));

      const telemetry = await evalJs(cdp, 'window.__galoppWorld.getTelemetry()');
      shots.push({
        condition: condKey,
        file: outPath,
        note: cond.note,
        backend: telemetry?.backend,
        qualityTier: telemetry?.qualityTier,
        rayTracingMode: telemetry?.rayTracingMode,
        season: telemetry?.effectiveSeason,
        weatherPreset: telemetry?.weatherPreset,
        temperatureC: telemetry?.temperatureC,
        rainStrength: telemetry?.rainStrength,
        snowCover: telemetry?.snowCover,
        iceStrength: telemetry?.iceStrength,
        fps: telemetry?.performance?.fps ?? null,
      });
      console.log(`[LOOKDEV] ${condKey.padEnd(16)} -> ${outPath}`);
    }

    const report = {
      url: targetUrl.toString(),
      preset: args.pos ? `custom(${args.pos})` : args.preset,
      tier: args.tier,
      rt: args.rt,
      consoleErrors: cdp.errors,
      consoleWarnings: cdp.warnings,
      shots,
    };
    const reportPath = path.join(args.out, 'report.json');
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
    console.log(`[LOOKDEV] Report saved -> ${reportPath}`);

    if (cdp.errors.length > 0 || cdp.warnings.length > 0) {
      console.error(`[LOOKDEV] FAIL: ${cdp.errors.length} console errors, ${cdp.warnings.length} warnings`);
      failed = true;
    }
    cdp.close();
  } finally {
    chrome.kill('SIGTERM');
  }
  if (failed) process.exit(1);
}

run().catch((err) => {
  console.error('[LOOKDEV] Error:', err.message);
  process.exit(1);
});
