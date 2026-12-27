/**
 * Rolling frame-time / FPS monitor, optional `?perf=1` overlay badge, and
 * gentle automatic quality-tier safeguard when a device sustains very low FPS.
 */

export function createFrameStats(engine, options = {}) {
  const {
    windowSize = 30,
    showOverlay = false,
    onAutoDowngrade = null,
    allowAutoDowngrade = false,
  } = options;

  const frameTimesMs = new Float32Array(windowSize);
  const scratchSort = new Float32Array(windowSize);
  let cursor = 0;
  let samples = 0;
  let slowAccumSec = 0;
  let autoDowngraded = false;
  let overlayEl = null;
  let overlayAccumSec = 0;
  let prevTotalCalls = 0;
  let lastFrameCalls = 0;
  let lastFrameTris = 0;

  if (showOverlay && typeof document !== 'undefined') {
    overlayEl = document.createElement('div');
    overlayEl.id = 'perfOverlay';
    overlayEl.style.cssText =
      'position:fixed;top:10px;right:10px;z-index:9999;padding:6px 10px;' +
      'background:rgba(10,14,12,0.78);color:#d9f2e4;font:12px/1.35 ui-monospace,monospace;' +
      'border:1px solid rgba(216,185,111,0.35);border-radius:6px;pointer-events:none;white-space:pre;';
    document.body.appendChild(overlayEl);
  }

  function recordFrame(rawMs) {
    // Clamp extreme tab-switch / shader-compile stalls so rolling FPS recovers immediately
    const clampedMs = Math.min(200, Math.max(0.5, rawMs));
    frameTimesMs[cursor] = clampedMs;
    cursor = (cursor + 1) % windowSize;
    if (samples < windowSize) samples++;

    const renderInfo = engine.renderer.info?.render;
    if (renderInfo) {
      const curCalls = renderInfo.frameCalls ?? renderInfo.calls ?? 0;
      lastFrameCalls = curCalls >= prevTotalCalls ? curCalls - prevTotalCalls : curCalls;
      prevTotalCalls = curCalls;
      lastFrameTris = renderInfo.triangles ?? 0;
    }

    const dtSec = Math.min(0.25, rawMs * 0.001);

    if (overlayEl) {
      overlayAccumSec += dtSec;
      if (overlayAccumSec >= 0.35) {
        overlayAccumSec = 0;
        const s = getStats();
        overlayEl.textContent =
          `${s.fps.toFixed(1)} FPS (${s.frameTimeMs.toFixed(1)} ms)\n` +
          `${engine.tier} · ${engine.backendLabel}`;
      }
    }

    // Optional automatic tier step-down if sustained < 22 FPS for 4+ seconds on high/ultra
    if (allowAutoDowngrade && !autoDowngraded && samples >= windowSize && typeof onAutoDowngrade === 'function') {
      const s = getStats();
      if (s.fps < 22 && engine.tier !== 'balanced') {
        slowAccumSec += dtSec;
        if (slowAccumSec >= 4.0) {
          autoDowngraded = true;
          slowAccumSec = 0;
          onAutoDowngrade('balanced', s);
        }
      } else {
        slowAccumSec = Math.max(0, slowAccumSec - dtSec * 0.5);
      }
    }
  }

  function getStats() {
    if (samples === 0) {
      return { fps: 60, frameTimeMs: 16.67, drawCalls: lastFrameCalls, triangles: lastFrameTris };
    }
    for (let i = 0; i < samples; i++) scratchSort[i] = frameTimesMs[i];
    const slice = scratchSort.subarray(0, samples);
    slice.sort();
    const medMs = slice[samples >> 1];
    const fps = medMs > 0.001 ? 1000 / medMs : 60;
    return {
      fps: Math.round(fps * 10) / 10,
      frameTimeMs: Math.round(medMs * 100) / 100,
      drawCalls: lastFrameCalls,
      triangles: lastFrameTris,
    };
  }

  return {
    recordFrame,
    getStats,
  };
}
