const TOUCH_LOOK_SPEED = 0.0045;
const TOUCH_STICK_RADIUS = 68;
const TOUCH_DEAD_ZONE = 0.14;
const STICK_VISUAL_SIZE = 148;
const TAP_LOOK_SPEED = 0.0042;
const TAP_MAX_MOVE_PX = 10;
const TAP_MAX_DURATION_MS = 400;

const ICON_RUN =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm-3.5 3.8 2.4 2.4V19h2v-7.2l-2.4-2.4 1.4-1.4L16 12l-4.6 4.6-1.4-1.4 2.4-2.4H5v-2h7z"/></svg>';
const ICON_INFO =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zm-1.25 4h2.5v7.5h-2.5V11z"/></svg>';
const ICON_FLOAT_UP =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="m12 6-6 6h4v6h4v-6h4l-6-6z"/></svg>';
const ICON_FLOAT_DOWN =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="m12 18 6-6h-4V6h-4v6H6l6 6z"/></svg>';
const ICON_FPS =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M11 2v2.07A8.001 8.001 0 0 0 4.07 11H2v2h2.07A8.001 8.001 0 0 0 11 19.93V22h2v-2.07A8.001 8.001 0 0 0 19.93 13H22v-2h-2.07A8.001 8.001 0 0 0 13 4.07V2h-2zm1 4a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm0 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>';
const ICON_ONE_HAND =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 4a8 8 0 1 0 8 8h-2a6 6 0 1 1-6-6V4zm0 4a4 4 0 1 0 4 4h-2a2 2 0 1 1-2-2V8zm0 3a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>';
const ICON_DOCK_BACK =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/></svg>';
const ICON_DOCK_PREV =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>';
const ICON_DOCK_NEXT =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>';
const ICON_DOCK_CATALOG =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 6h16v2H4V6zm0 5h16v2H4v-2zm0 5h16v2H4v-2z"/></svg>';
const ICON_DOCK_HEIGHT =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 3 7 8h3v8H7l5 5 5-5h-3V8h3l-5-5z"/></svg>';

function applyStickDeadZone(value) {
  const abs = Math.abs(value);
  if (abs <= TOUCH_DEAD_ZONE) return 0;
  return Math.sign(value) * ((abs - TOUCH_DEAD_ZONE) / (1 - TOUCH_DEAD_ZONE));
}

export function preventTouchScroll(e, isMobileActive) {
  if (!isMobileActive()) return;
  if (
    e.target?.closest?.(
      '#info-panel, #author-bio-card, .catalog-card, .help-card, .welcome-card, .inspect-description, .minimap-card, .tour-bar',
    )
  ) {
    return;
  }
  e.preventDefault();
}

export function createTouchControls({
  defaultFov,
  minFov,
  isMobileActive,
  getControlMode,
  getCameraFov,
  getTargetFov,
  setTargetFov,
  onSyncAngles,
  onLookDelta,
  onUnlockAutoMoveY,
  onMoveInput,
  onRunChange,
  onFloatUpChange,
  onFloatDownChange,
  onToggleMode,
  onToggleInfo,
  onTouchTap,
  onDockBack,
  onDockPrevPainting,
  onDockNextPainting,
  onOpenCatalog,
  onPreventTouchMove,
}) {
  const root = document.createElement('div');
  root.id = 'touch-controls';
  root.className = 'hidden';
  root.innerHTML = `
    <div id="touch-tap-zone" aria-label="Zona táctil de museo"></div>
    <div id="touch-move-zone" aria-label="Zona de movimiento"></div>
    <div id="touch-look-zone" aria-label="Zona de cámara"></div>
    <div id="touch-stick" aria-hidden="true">
      <div id="touch-stick-knob"></div>
    </div>
    <button type="button" id="touch-mode-btn" class="touch-mode-btn" aria-label="Cambiar a modo FPS" aria-pressed="false">${ICON_FPS}<span>FPS</span></button>
    <button type="button" id="touch-float-up" class="touch-action-btn" aria-label="Subir">${ICON_FLOAT_UP}</button>
    <button type="button" id="touch-float-down" class="touch-action-btn" aria-label="Bajar">${ICON_FLOAT_DOWN}</button>
    <button type="button" id="touch-run" class="touch-action-btn" aria-label="Correr">${ICON_RUN}</button>
    <button type="button" id="touch-info" class="touch-action-btn" aria-label="Mostrar u ocultar ficha">${ICON_INFO}</button>
    <div id="touch-dock" class="touch-dock" role="toolbar" aria-label="Navegación rápida">
      <div id="touch-dock-float-tray" class="touch-dock-float-tray hidden">
        <button type="button" id="touch-dock-up" class="touch-dock-tray-btn" aria-label="Subir">${ICON_FLOAT_UP}</button>
        <button type="button" id="touch-dock-down" class="touch-dock-tray-btn" aria-label="Bajar">${ICON_FLOAT_DOWN}</button>
      </div>
      <button type="button" id="touch-dock-back" class="touch-dock-btn hidden" aria-label="Volver a la sala anterior">${ICON_DOCK_BACK}<span>Salir</span></button>
      <button type="button" id="touch-dock-prev" class="touch-dock-btn hidden" aria-label="Obra anterior">${ICON_DOCK_PREV}</button>
      <button type="button" id="touch-dock-catalog" class="touch-dock-btn touch-dock-btn-primary" aria-label="Abrir catálogo">${ICON_DOCK_CATALOG}<span>Catálogo</span></button>
      <button type="button" id="touch-dock-next" class="touch-dock-btn hidden" aria-label="Obra siguiente">${ICON_DOCK_NEXT}</button>
      <button type="button" id="touch-dock-float" class="touch-dock-btn" aria-expanded="false" aria-label="Ajustar altura">${ICON_DOCK_HEIGHT}</button>
    </div>
  `;
  document.body.appendChild(root);

  const tapZone = root.querySelector('#touch-tap-zone');
  const moveZone = root.querySelector('#touch-move-zone');
  const lookZone = root.querySelector('#touch-look-zone');
  const stick = root.querySelector('#touch-stick');
  const knob = root.querySelector('#touch-stick-knob');
  const modeBtn = root.querySelector('#touch-mode-btn');
  const upBtn = root.querySelector('#touch-float-up');
  const downBtn = root.querySelector('#touch-float-down');
  const runBtn = root.querySelector('#touch-run');
  const infoBtn = root.querySelector('#touch-info');
  const dockBackBtn = root.querySelector('#touch-dock-back');
  const dockPrevBtn = root.querySelector('#touch-dock-prev');
  const dockCatalogBtn = root.querySelector('#touch-dock-catalog');
  const dockNextBtn = root.querySelector('#touch-dock-next');
  const dockFloatBtn = root.querySelector('#touch-dock-float');
  const floatTray = root.querySelector('#touch-dock-float-tray');
  const dockUpBtn = root.querySelector('#touch-dock-up');
  const dockDownBtn = root.querySelector('#touch-dock-down');

  const activePointers = new Map();
  let tapCandidate = null;
  let pinchStartDist = 0;
  let pinchStartFov = defaultFov;
  let floatTrayOpen = false;
  let stickPointerId = null;
  let lookPointerId = null;
  let stickBaseX = 0;
  let stickBaseY = 0;
  let lastLookX = 0;
  let lastLookY = 0;
  let runActive = false;

  function clearTapPointers() {
    activePointers.clear();
    tapCandidate = null;
    pinchStartDist = 0;
  }

  function resetPointers() {
    stickPointerId = null;
    lookPointerId = null;
    clearTapPointers();
  }

  function updateModeButton() {
    if (!modeBtn) return;
    if (getControlMode() === 'fps') {
      modeBtn.setAttribute('aria-pressed', 'true');
      modeBtn.setAttribute('aria-label', 'Cambiar a modo Libre');
      modeBtn.innerHTML = `${ICON_ONE_HAND}<span>Libre</span>`;
    } else {
      modeBtn.setAttribute('aria-pressed', 'false');
      modeBtn.setAttribute('aria-label', 'Cambiar a modo FPS');
      modeBtn.innerHTML = `${ICON_FPS}<span>FPS</span>`;
    }
  }

  function setFloatTrayOpen(open) {
    floatTrayOpen = Boolean(open);
    floatTray.classList.toggle('hidden', !floatTrayOpen);
    dockFloatBtn.classList.toggle('active', floatTrayOpen);
    dockFloatBtn.setAttribute('aria-expanded', floatTrayOpen ? 'true' : 'false');
    if (!floatTrayOpen) {
      onFloatUpChange?.(false);
      onFloatDownChange?.(false);
      dockUpBtn.classList.remove('active');
      dockDownBtn.classList.remove('active');
    }
  }

  function setMobileRoomContext({ kind, paintingCount = 0, hasExit = false } = {}) {
    dockBackBtn.classList.toggle('hidden', !hasExit);
    const showTour = kind === 'author' && paintingCount > 0;
    dockPrevBtn.classList.toggle('hidden', !showTour);
    dockNextBtn.classList.toggle('hidden', !showTour);
    setFloatTrayOpen(false);
  }

  function showStickAt(x, y) {
    stick.style.left = `${x}px`;
    stick.style.top = `${y}px`;
    stick.classList.add('visible');
  }

  function hideStick() {
    stick.classList.remove('visible');
    knob.style.transform = 'translate(-50%, -50%)';
  }

  function setRunActive(active) {
    runActive = Boolean(active);
    onRunChange?.(runActive);
    runBtn.classList.toggle('active', runActive);
  }

  function positionStickBase(clientX, clientY) {
    const half = STICK_VISUAL_SIZE / 2;
    const x = Math.min(window.innerWidth * 0.48 - half, Math.max(half + 8, clientX));
    const y = Math.min(window.innerHeight - half - 8, Math.max(half + 8, clientY));
    stickBaseX = x;
    stickBaseY = y;
    showStickAt(x, y);
  }

  function updateStickFromPointer(e) {
    const rawX = e.clientX - stickBaseX;
    const rawY = e.clientY - stickBaseY;
    const distance = Math.min(TOUCH_STICK_RADIUS, Math.hypot(rawX, rawY));
    const angle = Math.atan2(rawY, rawX);
    const x = Math.cos(angle) * distance;
    const y = Math.sin(angle) * distance;
    onMoveInput?.(
      applyStickDeadZone(x / TOUCH_STICK_RADIUS),
      applyStickDeadZone(-y / TOUCH_STICK_RADIUS),
    );
    knob.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`;
  }

  const onTapPointerDown = (e) => {
    if (!isMobileActive() || getControlMode() !== 'free') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    activePointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
    });
    try {
      tapZone.setPointerCapture(e.pointerId);
    } catch {}

    if (activePointers.size === 1) {
      tapCandidate = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTime: performance.now(),
        moved: false,
        hadMultiTouch: false,
      };
      onSyncAngles?.();
    } else {
      if (tapCandidate) tapCandidate.hadMultiTouch = true;
      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchStartFov = getTargetFov();
      }
    }
  };

  const onTapPointerMove = (e) => {
    if (!isMobileActive() || getControlMode() !== 'free') return;
    const prev = activePointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;

    if (activePointers.size >= 2) {
      const pts = [...activePointers.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchStartDist > 12) {
        const ratio = pinchStartDist / Math.max(12, dist);
        setTargetFov(Math.max(minFov, Math.min(defaultFov, pinchStartFov * ratio)));
      }
      return;
    }

    if (tapCandidate && tapCandidate.pointerId === e.pointerId) {
      const totalDist = Math.hypot(
        e.clientX - tapCandidate.startX,
        e.clientY - tapCandidate.startY,
      );
      if (totalDist > TAP_MAX_MOVE_PX) tapCandidate.moved = true;
      if (totalDist <= 5 && !tapCandidate.moved) return;
    }

    const zoomScale = getCameraFov() / defaultFov;
    onLookDelta?.(dx * TAP_LOOK_SPEED * zoomScale, dy * TAP_LOOK_SPEED * zoomScale);
  };

  const onTapPointerEnd = (e) => {
    const tracked = activePointers.has(e.pointerId);
    activePointers.delete(e.pointerId);
    try {
      if (tapZone.hasPointerCapture?.(e.pointerId)) {
        tapZone.releasePointerCapture(e.pointerId);
      }
    } catch {}

    if (activePointers.size < 2) pinchStartDist = 0;

    if (
      tracked &&
      e.type === 'pointerup' &&
      tapCandidate &&
      tapCandidate.pointerId === e.pointerId
    ) {
      const elapsed = performance.now() - tapCandidate.startTime;
      const movedDist = Math.hypot(
        e.clientX - tapCandidate.startX,
        e.clientY - tapCandidate.startY,
      );
      const isTap =
        !tapCandidate.moved &&
        !tapCandidate.hadMultiTouch &&
        movedDist <= TAP_MAX_MOVE_PX &&
        elapsed < TAP_MAX_DURATION_MS;
      if (activePointers.size === 0) tapCandidate = null;
      if (isTap && isMobileActive() && getControlMode() === 'free') {
        if (floatTrayOpen) setFloatTrayOpen(false);
        onTouchTap?.({ clientX: e.clientX, clientY: e.clientY });
      }
      return;
    }

    if (activePointers.size === 0) tapCandidate = null;
  };

  const onMovePointerDown = (e) => {
    if (!isMobileActive() || getControlMode() !== 'fps' || stickPointerId !== null) return;
    e.preventDefault();
    stickPointerId = e.pointerId;
    positionStickBase(e.clientX, e.clientY);
    moveZone.setPointerCapture(e.pointerId);
    updateStickFromPointer(e);
  };
  const onMovePointerMove = (e) => {
    if (e.pointerId !== stickPointerId) return;
    updateStickFromPointer(e);
  };
  const onMovePointerEnd = (e) => {
    if (e.pointerId !== stickPointerId) return;
    stickPointerId = null;
    onMoveInput?.(0, 0);
    hideStick();
  };

  const onLookPointerDown = (e) => {
    if (!isMobileActive() || getControlMode() !== 'fps' || lookPointerId !== null) return;
    lookPointerId = e.pointerId;
    lastLookX = e.clientX;
    lastLookY = e.clientY;
    lookZone.setPointerCapture(e.pointerId);
  };
  const onLookPointerMove = (e) => {
    if (e.pointerId !== lookPointerId) return;
    const dx = e.clientX - lastLookX;
    const dy = e.clientY - lastLookY;
    lastLookX = e.clientX;
    lastLookY = e.clientY;
    const zoomScale = getCameraFov() / defaultFov;
    onLookDelta?.(-dx * TOUCH_LOOK_SPEED * zoomScale, -dy * TOUCH_LOOK_SPEED * zoomScale);
  };
  const onLookPointerEnd = (e) => {
    if (e.pointerId === lookPointerId) lookPointerId = null;
  };

  function clearFloatButtons() {
    upBtn.classList.remove('active');
    downBtn.classList.remove('active');
    dockUpBtn.classList.remove('active');
    dockDownBtn.classList.remove('active');
  }

  function bindHoldButton(btn, setter) {
    const onDown = (e) => {
      if (!isMobileActive()) return;
      e.stopPropagation();
      e.preventDefault();
      onUnlockAutoMoveY?.();
      setter(true);
      btn.classList.add('active');
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {}
    };
    const onUp = (e) => {
      e.stopPropagation();
      setter(false);
      btn.classList.remove('active');
    };
    btn.addEventListener('pointerdown', onDown);
    btn.addEventListener('pointerup', onUp);
    btn.addEventListener('pointercancel', onUp);
    btn.addEventListener('lostpointercapture', onUp);
  }

  bindHoldButton(upBtn, (val) => onFloatUpChange?.(val));
  bindHoldButton(downBtn, (val) => onFloatDownChange?.(val));
  bindHoldButton(dockUpBtn, (val) => onFloatUpChange?.(val));
  bindHoldButton(dockDownBtn, (val) => onFloatDownChange?.(val));

  function bindTapButton(btn, handler) {
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handler?.();
    });
  }

  bindTapButton(modeBtn, () => onToggleMode?.());
  bindTapButton(runBtn, () => setRunActive(!runActive));
  bindTapButton(infoBtn, () => onToggleInfo?.());
  bindTapButton(dockBackBtn, () => {
    setFloatTrayOpen(false);
    onDockBack?.();
  });
  bindTapButton(dockPrevBtn, () => {
    setFloatTrayOpen(false);
    onDockPrevPainting?.();
  });
  bindTapButton(dockCatalogBtn, () => {
    setFloatTrayOpen(false);
    onOpenCatalog?.();
  });
  bindTapButton(dockNextBtn, () => {
    setFloatTrayOpen(false);
    onDockNextPainting?.();
  });
  bindTapButton(dockFloatBtn, () => setFloatTrayOpen(!floatTrayOpen));

  tapZone.addEventListener('pointerdown', onTapPointerDown);
  tapZone.addEventListener('pointermove', onTapPointerMove);
  tapZone.addEventListener('pointerup', onTapPointerEnd);
  tapZone.addEventListener('pointercancel', onTapPointerEnd);
  tapZone.addEventListener('lostpointercapture', onTapPointerEnd);
  moveZone.addEventListener('pointerdown', onMovePointerDown);
  moveZone.addEventListener('pointermove', onMovePointerMove);
  moveZone.addEventListener('pointerup', onMovePointerEnd);
  moveZone.addEventListener('pointercancel', onMovePointerEnd);
  lookZone.addEventListener('pointerdown', onLookPointerDown);
  lookZone.addEventListener('pointermove', onLookPointerMove);
  lookZone.addEventListener('pointerup', onLookPointerEnd);
  lookZone.addEventListener('pointercancel', onLookPointerEnd);

  updateModeButton();

  function dispose() {
    if (onPreventTouchMove) {
      document.removeEventListener('touchmove', onPreventTouchMove);
    }
    tapZone.removeEventListener('pointerdown', onTapPointerDown);
    tapZone.removeEventListener('pointermove', onTapPointerMove);
    tapZone.removeEventListener('pointerup', onTapPointerEnd);
    tapZone.removeEventListener('pointercancel', onTapPointerEnd);
    tapZone.removeEventListener('lostpointercapture', onTapPointerEnd);
    moveZone.removeEventListener('pointerdown', onMovePointerDown);
    moveZone.removeEventListener('pointermove', onMovePointerMove);
    moveZone.removeEventListener('pointerup', onMovePointerEnd);
    moveZone.removeEventListener('pointercancel', onMovePointerEnd);
    lookZone.removeEventListener('pointerdown', onLookPointerDown);
    lookZone.removeEventListener('pointermove', onLookPointerMove);
    lookZone.removeEventListener('pointerup', onLookPointerEnd);
    lookZone.removeEventListener('pointercancel', onLookPointerEnd);
    root.remove();
  }

  return {
    root,
    clearTapPointers,
    resetPointers,
    updateModeButton,
    setFloatTrayOpen,
    setMobileRoomContext,
    hideStick,
    setRunActive,
    clearFloatButtons,
    dispose,
  };
}
