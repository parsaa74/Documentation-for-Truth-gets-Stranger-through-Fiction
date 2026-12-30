const STORAGE_KEY = 'galopprennbahn_touch_mode';
const VALID_MODES = new Set(['auto', 'on', 'off']);
const DEADZONE = 0.14;
const SPRINT_THRESHOLD = 0.82;
const BASE_STYLE_ID = 'touch-controls-base-styles';

function detectTouchHardware() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      return true;
    }
  } catch {
    // ignore matchMedia errors
  }
  return typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0;
}

function readStoredMode() {
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (raw && VALID_MODES.has(raw)) return raw;
  } catch {
    // ignore storage restrictions
  }
  return 'auto';
}

function writeStoredMode(mode) {
  try {
    window.localStorage?.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore storage restrictions
  }
}

function ensureBaseStyles() {
  if (typeof document === 'undefined' || document.getElementById(BASE_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = BASE_STYLE_ID;
  style.textContent = `
:where(.touch-controls-root) {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 42;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
:where(.touch-controls-root.is-hidden),
:where(.touch-controls-root .is-hidden) {
  display: none !important;
}
:where(.touch-pause-btn) {
  position: fixed;
  top: max(14px, env(safe-area-inset-top, 14px));
  left: max(14px, env(safe-area-inset-left, 14px));
  width: 44px;
  height: 44px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  background: rgba(12, 18, 15, 0.58);
  color: #f3f6f1;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: 600 15px/1 system-ui, -apple-system, sans-serif;
  pointer-events: auto;
  touch-action: none;
  cursor: pointer;
}
:where(.touch-stick-zone) {
  position: fixed;
  left: max(20px, env(safe-area-inset-left, 20px));
  bottom: max(22px, env(safe-area-inset-bottom, 22px));
  width: 124px;
  height: 124px;
  border-radius: 999px;
  border: 1.5px solid rgba(255, 255, 255, 0.22);
  background: radial-gradient(circle, rgba(255, 255, 255, 0.08) 0%, rgba(10, 16, 13, 0.44) 72%, rgba(255, 255, 255, 0.14) 100%);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  touch-action: none;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
:where(.touch-stick-zone.is-sprinting) {
  border-color: rgba(246, 200, 108, 0.85);
  box-shadow: 0 0 18px rgba(246, 200, 108, 0.35);
}
:where(.touch-stick-knob) {
  width: 52px;
  height: 52px;
  border-radius: 999px;
  border: 1.5px solid rgba(255, 255, 255, 0.45);
  background: rgba(244, 248, 242, 0.28);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
  pointer-events: none;
  will-change: transform;
}
:where(.touch-actions) {
  position: fixed;
  right: max(18px, env(safe-area-inset-right, 18px));
  bottom: max(20px, env(safe-area-inset-bottom, 20px));
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  pointer-events: none;
}
:where(.touch-actions-pills),
:where(.touch-actions-primary) {
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}
:where(.touch-pill-btn),
:where(.touch-action-btn) {
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  background: rgba(12, 18, 15, 0.58);
  color: #f3f6f1;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  font: 600 12px/1.05 system-ui, -apple-system, sans-serif;
  letter-spacing: 0.02em;
  pointer-events: auto;
  touch-action: none;
  cursor: pointer;
  transition: transform 100ms ease, background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
}
:where(.touch-pill-btn) {
  width: 44px;
  height: 44px;
}
:where(.touch-jump-btn) {
  width: 52px;
  height: 52px;
}
:where(.touch-interact-btn) {
  width: 58px;
  height: 58px;
  font-size: 13px;
}
:where(.touch-interact-btn.is-available) {
  border-color: rgba(154, 232, 178, 0.9);
  background: rgba(34, 92, 58, 0.78);
  box-shadow: 0 0 18px rgba(126, 224, 158, 0.42);
}
:where(.touch-pill-btn.is-active) {
  border-color: rgba(246, 200, 108, 0.88);
  background: rgba(140, 102, 34, 0.72);
  color: #fff8e6;
}
:where(.touch-pill-btn.is-pressed),
:where(.touch-action-btn.is-pressed),
:where(.touch-pause-btn.is-pressed) {
  transform: scale(0.93);
}
`;
  if (document.head.firstChild) {
    document.head.insertBefore(style, document.head.firstChild);
  } else {
    document.head.appendChild(style);
  }
}

export function createTouchControls({
  container,
  canvas,
  onLookDelta,
  onGolfAimDelta,
  onInteract,
  onPhoto,
  onJournal,
  onBike,
  onJump,
  onPause,
  onFlashlight,
} = {}) {
  ensureBaseStyles();

  const mountTarget = container || document.body;
  let touchDetected = detectTouchHardware();
  let mode = readStoredMode();
  let destroyed = false;

  const context = {
    appState: 'title',
    view: 'pov',
    overlayOpen: false,
    interactContext: null,
    bikeActive: false,
    busActive: false,
    flashlightOn: false,
  };

  const moveState = {
    x: 0,
    y: 0,
    forward: 0,
    right: 0,
    magnitude: 0,
    sprint: false,
    active: false,
  };

  let stickPointerId = null;
  let lookPointerId = null;
  let lookLastX = 0;
  let lookLastY = 0;

  // Build DOM hierarchy
  const root = document.createElement('div');
  root.className = 'touch-controls-root is-hidden';
  root.dataset.touchControls = 'root';

  const pauseBtn = document.createElement('button');
  pauseBtn.type = 'button';
  pauseBtn.className = 'touch-pause-btn is-hidden';
  pauseBtn.dataset.action = 'pause';
  pauseBtn.setAttribute('aria-label', 'Pause');
  pauseBtn.textContent = '❚❚';

  const stickZone = document.createElement('div');
  stickZone.className = 'touch-stick-zone is-hidden';
  stickZone.setAttribute('role', 'group');
  stickZone.setAttribute('aria-label', 'Movement thumbstick');

  const stickKnob = document.createElement('div');
  stickKnob.className = 'touch-stick-knob';
  stickZone.appendChild(stickKnob);

  const actionsEl = document.createElement('div');
  actionsEl.className = 'touch-actions is-hidden';

  const pillsRow = document.createElement('div');
  pillsRow.className = 'touch-actions-pills';

  const primaryRow = document.createElement('div');
  primaryRow.className = 'touch-actions-primary';

  function makeBtn(className, action, keyLabel, ariaLabel) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.dataset.action = action;
    btn.setAttribute('aria-label', ariaLabel);
    btn.innerHTML = `<span class="touch-btn-key">${keyLabel}</span>`;
    return btn;
  }

  const photoBtn = makeBtn('touch-pill-btn touch-photo-btn', 'photo', 'C', 'Photo mode');
  const journalBtn = makeBtn('touch-pill-btn touch-journal-btn', 'journal', 'J', 'Journal');
  const bikeBtn = makeBtn('touch-pill-btn touch-bike-btn', 'bike', 'B', 'Toggle bike');
  const flashlightBtn = makeBtn('touch-pill-btn touch-flashlight-btn', 'flashlight', 'F', 'Toggle flashlight');

  const jumpBtn = makeBtn('touch-action-btn touch-jump-btn', 'jump', '↑', 'Jump');
  const interactBtn = makeBtn('touch-action-btn touch-interact-btn', 'interact', 'E', 'Interact');

  pillsRow.append(photoBtn, journalBtn, bikeBtn, flashlightBtn);
  primaryRow.append(jumpBtn, interactBtn);
  actionsEl.append(pillsRow, primaryRow);
  root.append(pauseBtn, stickZone, actionsEl);
  mountTarget.appendChild(root);

  const cleanups = [];

  function bindButton(el, handler) {
    let handledOnPointerDown = false;
    const onPointerDown = (e) => {
      e.stopPropagation();
      if (e.pointerType === 'touch' || mode === 'on') {
        e.preventDefault();
        handledOnPointerDown = true;
        el.classList.add('is-pressed');
        handler?.(e);
      }
    };
    const onPointerRelease = () => {
      el.classList.remove('is-pressed');
    };
    const onClick = (e) => {
      e.stopPropagation();
      if (handledOnPointerDown) {
        handledOnPointerDown = false;
        return;
      }
      handler?.(e);
    };
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointerup', onPointerRelease);
    el.addEventListener('pointercancel', onPointerRelease);
    el.addEventListener('pointerleave', onPointerRelease);
    el.addEventListener('click', onClick);
    cleanups.push(() => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointerup', onPointerRelease);
      el.removeEventListener('pointercancel', onPointerRelease);
      el.removeEventListener('pointerleave', onPointerRelease);
      el.removeEventListener('click', onClick);
    });
  }

  bindButton(pauseBtn, () => onPause?.());
  bindButton(interactBtn, () => onInteract?.());
  bindButton(jumpBtn, () => onJump?.());
  bindButton(photoBtn, () => onPhoto?.());
  bindButton(journalBtn, () => onJournal?.());
  bindButton(bikeBtn, () => onBike?.());
  bindButton(flashlightBtn, () => onFlashlight?.());

  function isEffectiveEnabled() {
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    return touchDetected;
  }

  function isPauseVisible() {
    return isEffectiveEnabled() && context.appState === 'playing';
  }

  function isPovControlsVisible() {
    return (
      isEffectiveEnabled() &&
      context.appState === 'playing' &&
      context.view === 'pov' &&
      !context.overlayOpen
    );
  }

  function isLookDragAllowed() {
    return (
      isEffectiveEnabled() &&
      context.appState === 'playing' &&
      !context.overlayOpen &&
      (context.view === 'pov' || context.view === 'golf')
    );
  }

  function resetStick() {
    stickPointerId = null;
    moveState.x = 0;
    moveState.y = 0;
    moveState.forward = 0;
    moveState.right = 0;
    moveState.magnitude = 0;
    moveState.sprint = false;
    moveState.active = false;
    stickZone.classList.remove('is-sprinting', 'is-active');
    stickKnob.style.transform = 'translate3d(0px, 0px, 0px)';
  }

  function resetLook() {
    lookPointerId = null;
  }

  function updateStickFromClient(clientX, clientY) {
    const rect = stickZone.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const knobWidth = stickKnob.offsetWidth || 52;
    const maxRadius = Math.max(20, (rect.width - knobWidth) * 0.5);

    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, maxRadius);
    const angle = dist > 0.0001 ? Math.atan2(dy, dx) : 0;

    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;
    stickKnob.style.transform = `translate3d(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px, 0px)`;

    const rawMag = maxRadius > 0 ? Math.min(1, dist / maxRadius) : 0;
    if (rawMag < DEADZONE) {
      moveState.x = 0;
      moveState.y = 0;
      moveState.forward = 0;
      moveState.right = 0;
      moveState.magnitude = 0;
      moveState.sprint = false;
    } else {
      const scaled = Math.min(1, (rawMag - DEADZONE) / (1 - DEADZONE));
      const nx = (dx / dist) * scaled;
      const ny = (dy / dist) * scaled;
      moveState.x = nx;
      moveState.y = -ny;
      moveState.right = nx;
      moveState.forward = -ny;
      moveState.magnitude = scaled;
      moveState.sprint = rawMag >= SPRINT_THRESHOLD;
    }
    moveState.active = true;
    stickZone.classList.add('is-active');
    stickZone.classList.toggle('is-sprinting', moveState.sprint);
  }

  function onStickPointerDown(e) {
    if (!isPovControlsVisible()) return;
    if (stickPointerId !== null) return;
    if (e.pointerType !== 'touch' && mode !== 'on') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.stopPropagation();
    e.preventDefault();
    stickPointerId = e.pointerId;
    try {
      stickZone.setPointerCapture?.(e.pointerId);
    } catch {
      // ignore pointer capture failures
    }
    updateStickFromClient(e.clientX, e.clientY);
  }

  function onStickPointerMove(e) {
    if (e.pointerId !== stickPointerId) return;
    e.stopPropagation();
    e.preventDefault();
    updateStickFromClient(e.clientX, e.clientY);
  }

  function onStickPointerEnd(e) {
    if (e.pointerId !== stickPointerId) return;
    e.stopPropagation();
    try {
      if (stickZone.hasPointerCapture?.(e.pointerId)) {
        stickZone.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    resetStick();
  }

  function onStickLostCapture() {
    if (stickPointerId !== null) resetStick();
  }

  stickZone.addEventListener('pointerdown', onStickPointerDown);
  stickZone.addEventListener('pointermove', onStickPointerMove);
  stickZone.addEventListener('pointerup', onStickPointerEnd);
  stickZone.addEventListener('pointercancel', onStickPointerEnd);
  stickZone.addEventListener('lostpointercapture', onStickLostCapture);
  cleanups.push(() => {
    stickZone.removeEventListener('pointerdown', onStickPointerDown);
    stickZone.removeEventListener('pointermove', onStickPointerMove);
    stickZone.removeEventListener('pointerup', onStickPointerEnd);
    stickZone.removeEventListener('pointercancel', onStickPointerEnd);
    stickZone.removeEventListener('lostpointercapture', onStickLostCapture);
  });

  // Right-side drag-to-look bound to canvas (never interferes with desktop mouse)
  function onCanvasPointerDown(e) {
    if (!isLookDragAllowed()) return;
    if (lookPointerId !== null || e.pointerId === stickPointerId) return;

    const isTouchPointer = e.pointerType === 'touch';
    const isForcedOnDrag = mode === 'on' && (e.pointerType !== 'mouse' || e.button === 0);
    if (!isTouchPointer && !isForcedOnDrag) return;

    if (context.view === 'pov' && canvas) {
      const rect = canvas.getBoundingClientRect();
      // Reserve left-side thumbstick zone so left thumb never hijacks look camera
      if (e.clientX < rect.left + rect.width * 0.38) return;
    }

    lookPointerId = e.pointerId;
    lookLastX = e.clientX;
    lookLastY = e.clientY;
    if (isTouchPointer) {
      e.preventDefault();
    }
  }

  function onWindowPointerMove(e) {
    if (e.pointerId !== lookPointerId) return;
    if (!isLookDragAllowed()) {
      resetLook();
      return;
    }
    const dx = e.clientX - lookLastX;
    const dy = e.clientY - lookLastY;
    lookLastX = e.clientX;
    lookLastY = e.clientY;
    if (dx === 0 && dy === 0) return;

    if (context.view === 'pov') {
      onLookDelta?.(dx, dy);
    } else if (context.view === 'golf') {
      onGolfAimDelta?.(dx, dy);
    }
  }

  function onWindowPointerEnd(e) {
    if (e.pointerId === lookPointerId) {
      resetLook();
    }
    if (e.pointerId === stickPointerId) {
      resetStick();
    }
  }

  function onWindowBlur() {
    resetStick();
    resetLook();
  }

  if (canvas) {
    canvas.addEventListener('pointerdown', onCanvasPointerDown);
    cleanups.push(() => canvas.removeEventListener('pointerdown', onCanvasPointerDown));
  }
  window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
  window.addEventListener('pointerup', onWindowPointerEnd, { passive: true });
  window.addEventListener('pointercancel', onWindowPointerEnd, { passive: true });
  window.addEventListener('blur', onWindowBlur);
  cleanups.push(() => {
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerEnd);
    window.removeEventListener('pointercancel', onWindowPointerEnd);
    window.removeEventListener('blur', onWindowBlur);
  });

  // Listen once on touchstart in 'auto' mode for hybrid devices
  let touchStartListening = false;
  function handleFirstTouch() {
    touchDetected = true;
    detachFirstTouchListener();
    syncUI();
  }
  function attachFirstTouchListener() {
    if (touchStartListening || touchDetected || destroyed) return;
    window.addEventListener('touchstart', handleFirstTouch, { passive: true });
    touchStartListening = true;
  }
  function detachFirstTouchListener() {
    if (!touchStartListening) return;
    window.removeEventListener('touchstart', handleFirstTouch);
    touchStartListening = false;
  }
  cleanups.push(detachFirstTouchListener);

  if (mode === 'auto' && !touchDetected) {
    attachFirstTouchListener();
  }

  function syncUI() {
    if (destroyed) return;
    const effective = isEffectiveEnabled();
    const showPause = isPauseVisible();
    const showPov = isPovControlsVisible();

    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('touch-controls-active', effective);
    }

    root.classList.toggle('is-hidden', !effective || (!showPause && !showPov));
    root.setAttribute('aria-hidden', String(!effective || (!showPause && !showPov)));
    pauseBtn.classList.toggle('is-hidden', !showPause);
    stickZone.classList.toggle('is-hidden', !showPov || context.busActive);
    actionsEl.classList.toggle('is-hidden', !showPov || context.busActive);

    const hasInteract = Boolean(context.interactContext);
    interactBtn.classList.toggle('is-available', hasInteract);
    interactBtn.setAttribute('aria-disabled', String(!hasInteract));
    bikeBtn.classList.toggle('is-active', Boolean(context.bikeActive));
    bikeBtn.setAttribute('aria-pressed', String(Boolean(context.bikeActive)));
    flashlightBtn.classList.toggle('is-active', Boolean(context.flashlightOn));
    flashlightBtn.setAttribute('aria-pressed', String(Boolean(context.flashlightOn)));

    if (!showPov && (stickPointerId !== null || moveState.active)) {
      resetStick();
    }
    if (!isLookDragAllowed() && lookPointerId !== null) {
      resetLook();
    }
  }

  function setMode(nextMode) {
    const normalized = String(nextMode || 'auto').toLowerCase();
    if (!VALID_MODES.has(normalized)) return mode;
    mode = normalized;
    writeStoredMode(mode);
    if (mode === 'auto' && !touchDetected) {
      attachFirstTouchListener();
    } else {
      detachFirstTouchListener();
    }
    syncUI();
    return mode;
  }

  function getMode() {
    return mode;
  }

  function setEnabled(bool) {
    return setMode(bool ? 'on' : 'off');
  }

  function setContext(ctx = {}) {
    if (!ctx || typeof ctx !== 'object') return;
    if ('appState' in ctx) context.appState = ctx.appState;
    if ('view' in ctx) context.view = ctx.view;
    if ('overlayOpen' in ctx) context.overlayOpen = Boolean(ctx.overlayOpen);
    if ('interactContext' in ctx) context.interactContext = ctx.interactContext;
    if ('bikeActive' in ctx) context.bikeActive = Boolean(ctx.bikeActive);
    if ('busActive' in ctx) context.busActive = Boolean(ctx.busActive);
    if ('flashlightOn' in ctx) context.flashlightOn = Boolean(ctx.flashlightOn);
    syncUI();
  }

  function getMoveInput() {
    return {
      x: moveState.x,
      y: moveState.y,
      forward: moveState.forward,
      right: moveState.right,
      magnitude: moveState.magnitude,
      sprint: moveState.sprint,
      active: moveState.active,
    };
  }

  function getState() {
    return {
      mode,
      touchDetected,
      enabled: isEffectiveEnabled(),
      pauseVisible: isPauseVisible(),
      povControlsVisible: isPovControlsVisible(),
      context: { ...context },
      move: getMoveInput(),
    };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    resetStick();
    resetLook();
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // ignore cleanup errors
      }
    }
    cleanups.length = 0;
    if (root.parentNode) {
      root.parentNode.removeChild(root);
    }
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('touch-controls-active');
    }
  }

  syncUI();

  return {
    getMoveInput,
    setEnabled,
    setMode,
    getMode,
    setContext,
    getState,
    destroy,
  };
}
