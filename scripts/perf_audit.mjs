#!/usr/bin/env node
/**
 * Automated Chromium WebGPU/WebGL2 performance & scene-health audit for
 * Galopprennbahn Bremen.
 *
 * Connects to a running local server (default http://localhost:4173) via
 * headless Chromium DevTools Protocol, waits for full deferred hydration,
 * measures steady-state median FPS, mesh/shadow/triangle budgets, memory,
 * and console errors/warnings across quality tiers.
 *
 * Usage:
 *   npm run audit:perf
 *   node scripts/perf_audit.mjs http://localhost:4173/?view=pov
 */

import { spawn } from 'node:child_process';

const TARGET_URL = process.argv[2] || 'http://localhost:4173/?view=pov';
const PORT = 9341;
const CHROME_BIN = process.env.CHROME_BIN || '/usr/bin/chromium';

// Maintainability / performance regression budgets
const BUDGETS = {
  maxSceneMeshes: 1800,
  maxShadowCasters: 400,
  maxSceneTris: 4_500_000,
  maxConsoleErrors: 0,
  maxConsoleWarnings: 0,
};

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
    '--window-size=1280,720',
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
);

async function waitForWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      // Chromium still starting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Chromium DevTools did not start on port ${PORT}`);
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

async function run() {
  let failed = false;
  try {
    const wsUrl = await waitForWs();
    const cdp = await connectCdp(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: TARGET_URL });

    // Wait for full deferred hydration
    let hydrated = false;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const r = await cdp.send('Runtime.evaluate', {
        expression: `Boolean(window.__galoppWorld && window.__galoppWorld.getTelemetry().lazyModules.hydrated.bremen2026 && window.__galoppWorld.getTelemetry().lazyModules.hydrated.npcs)`,
        returnByValue: true,
      });
      if (r.result?.value) {
        hydrated = true;
        break;
      }
    }
    if (!hydrated) throw new Error('Timed out waiting for world hydration');

    const res = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const w = window.__galoppWorld;
        const scene = w.realSiteElements?.root?.parent;

        const measureTier = async (tier) => {
          w.applyQualityTier(tier);
          const times = [];
          let prev = performance.now();
          await new Promise((done) => {
            let n = 0;
            function step(now) {
              const dt = now - prev;
              prev = now;
              if (n >= 18) times.push(dt);
              if (++n >= 48) done();
              else requestAnimationFrame(step);
            }
            requestAnimationFrame(step);
          });
          times.sort((a, b) => a - b);
          const med = times[Math.floor(times.length / 2)];
          const p95 = times[Math.floor(times.length * 0.95)];
          const avg = times.reduce((a, b) => a + b, 0) / times.length;
          return {
            tier,
            medianMs: Math.round(med * 10) / 10,
            avgMs: Math.round(avg * 10) / 10,
            p95Ms: Math.round(p95 * 10) / 10,
            medianFps: Math.round((1000 / med) * 10) / 10,
            avgFps: Math.round((1000 / avg) * 10) / 10,
            lod: w.getTelemetry().lod,
          };
        };

        const tiers = [];
        tiers.push(await measureTier('balanced'));
        tiers.push(await measureTier('high'));
        tiers.push(await measureTier('ultra'));
        w.applyQualityTier('high');

        let meshes = 0;
        let visibleMeshes = 0;
        let instancedMeshes = 0;
        let castShadowMeshes = 0;
        let totalTris = 0;
        const byGroup = {};

        if (scene) {
          for (const child of scene.children) {
            const gName = child.name || child.type;
            let gm = 0, gv = 0, gs = 0, gt = 0;
            child.traverse((o) => {
              if (!o.isMesh) return;
              meshes++;
              gm++;
              if (o.isInstancedMesh) instancedMeshes++;
              if (o.castShadow) { castShadowMeshes++; gs++; }
              let vis = true;
              for (let p = o; p; p = p.parent) {
                if (!p.visible) { vis = false; break; }
              }
              if (vis) { visibleMeshes++; gv++; }
              if (o.geometry) {
                const idx = o.geometry.index;
                const pos = o.geometry.attributes?.position;
                const baseTris = idx ? idx.count / 3 : (pos ? pos.count / 3 : 0);
                const t = baseTris * (o.isInstancedMesh ? o.count : 1);
                totalTris += t;
                gt += t;
              }
            });
            if (gm > 0) byGroup[gName] = { meshes: gm, visible: gv, shadow: gs, tris: Math.round(gt) };
          }
        }

        const tel = w.getTelemetry();
        return {
          backend: tel.backend,
          loadMs: tel.loadMs,
          rapierReady: tel.rapierReady,
          dgmLoaded: tel.dgmLoaded,
          tiers,
          scene: {
            meshes,
            visibleMeshes,
            instancedMeshes,
            castShadowMeshes,
            totalTris: Math.round(totalTris),
          },
          topGroups: Object.entries(byGroup)
            .sort((a, b) => b[1].meshes - a[1].meshes)
            .slice(0, 10),
          memoryMB: performance.memory
            ? Math.round(performance.memory.usedJSHeapSize / 1048576)
            : null,
        };
      })()`,
    });

    const report = res.result?.value;
    if (!report) throw new Error('Audit script returned empty report');

    console.log('\n=== Galopprennbahn Bremen Performance Audit ===');
    console.log(`URL:      ${TARGET_URL}`);
    console.log(`Backend:  ${report.backend} | Boot: ${report.loadMs} ms | Heap: ${report.memoryMB ?? '?'} MB`);
    console.log(
      `Scene:    ${report.scene.meshes} meshes (${report.scene.visibleMeshes} visible, ${report.scene.instancedMeshes} instanced) | ` +
        `${report.scene.castShadowMeshes} shadow casters | ${(report.scene.totalTris / 1e6).toFixed(2)}M tris`
    );
    console.log('\nQuality Tiers (steady-state):');
    for (const t of report.tiers) {
      console.log(
        `  ${t.tier.padEnd(9)} median=${String(t.medianFps).padStart(5)} FPS (${t.medianMs} ms) | ` +
          `avg=${String(t.avgFps).padStart(5)} FPS (${t.avgMs} ms) | p95=${t.p95Ms} ms | ` +
          `NPCs full=${t.lod.npcs.full} culled=${t.lod.npcs.culled}`
      );
    }
    console.log('\nTop Scene Groups by Mesh Count:');
    for (const [name, g] of report.topGroups) {
      console.log(`  ${String(g.meshes).padStart(4)} meshes (${String(g.shadow).padStart(3)} shadow, ${(g.tris / 1000).toFixed(0).padStart(4)}k tris) — ${name}`);
    }

    const checks = [
      ['Scene meshes', report.scene.meshes <= BUDGETS.maxSceneMeshes, `${report.scene.meshes} <= ${BUDGETS.maxSceneMeshes}`],
      ['Shadow casters', report.scene.castShadowMeshes <= BUDGETS.maxShadowCasters, `${report.scene.castShadowMeshes} <= ${BUDGETS.maxShadowCasters}`],
      ['Scene triangles', report.scene.totalTris <= BUDGETS.maxSceneTris, `${report.scene.totalTris} <= ${BUDGETS.maxSceneTris}`],
      ['Console errors', cdp.errors.length <= BUDGETS.maxConsoleErrors, `${cdp.errors.length} <= ${BUDGETS.maxConsoleErrors}`],
      ['Console warnings', cdp.warnings.length <= BUDGETS.maxConsoleWarnings, `${cdp.warnings.length} <= ${BUDGETS.maxConsoleWarnings}`],
    ];

    console.log('\nBudget Checks:');
    for (const [label, ok, detail] of checks) {
      console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label.padEnd(18)} (${detail})`);
      if (!ok) failed = true;
    }
    if (cdp.errors.length) console.log('\nConsole Errors:\n ', cdp.errors.join('\n  '));
    if (cdp.warnings.length) console.log('\nConsole Warnings:\n ', cdp.warnings.slice(0, 10).join('\n  '));

    cdp.close();
  } finally {
    chrome.kill('SIGKILL');
  }

  if (failed) process.exit(1);
}

run().catch((err) => {
  console.error('Audit failed:', err);
  chrome.kill('SIGKILL');
  process.exit(1);
});
