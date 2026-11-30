import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';

const SPEED = 4.8; // m/s
const RUN_MULT = 1.8;
const EYE_HEIGHT = 1.6;
const FLOAT_SPEED = 2.6; // m/s
const FLOAT_RUN_MULT = 1.45;
const FLOAT_DAMPING = 10;
const CEILING_CLEARANCE = 0.55;
const PLAYER_RADIUS = 0.32;
const TOUCH_LOOK_SPEED = 0.0045;
const TOUCH_STICK_RADIUS = 68;
const TOUCH_DEAD_ZONE = 0.14;
const STICK_VISUAL_SIZE = 148;
const DEFAULT_FOV = 68;
const MIN_FOV = 22;
const TOGGLE_ZOOM_FOV = 28;
const FOV_DAMPING = 12;
const DRAG_LOOK_SPEED = 0.0038;
const CLICK_MAX_DRAG_PX = 5;

const ICON_RUN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm-3.5 3.8 2.4 2.4V19h2v-7.2l-2.4-2.4 1.4-1.4L16 12l-4.6 4.6-1.4-1.4 2.4-2.4H5v-2h7z"/></svg>';
const ICON_INFO = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zm-1.25 4h2.5v7.5h-2.5V11z"/></svg>';
const ICON_REPORT = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2 1 21h22L12 2zm0 4.2 7.53 13.3H4.47L12 6.2zM11 10v4h2v-4h-2zm0 6v2h2v-2h-2z"/></svg>';
const ICON_FLOAT_UP = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="m12 6-6 6h4v6h4v-6h4l-6-6z"/></svg>';
const ICON_FLOAT_DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="m12 18 6-6h-4V6h-4v6H6l6 6z"/></svg>';

export function createControls({
  camera,
  renderer,
  onLock,
  onUnlock,
  onPointerLockChange,
  onCanvasClick,
  onToggleInfo,
  onReport,
}) {
  const controls = new PointerLockControls(camera, renderer.domElement);
  if (typeof controls._onPointerlockError === 'function') {
    document.removeEventListener('pointerlockerror', controls._onPointerlockError);
  }
  const isTouchDevice =
    window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

  let segments = [];
  let mobileActive = false;
  let freeLookActive = false;
  let freeYaw = camera.rotation.y;
  let freePitch = camera.rotation.x;
  let dragPointerId = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let lastDragX = 0;
  let lastDragY = 0;
  let dragMoved = false;
  let suppressNextContextMenu = false;
  let mobileMoveX = 0;
  let mobileMoveZ = 0;
  let touchYaw = camera.rotation.y;
  let touchPitch = camera.rotation.x;
  let stickBaseX = 0;
  let stickBaseY = 0;
  let mobileRun = false;
  let mobileUp = false;
  let mobileDown = false;
  let suspended = false;
  let currentEyeY = EYE_HEIGHT;
  let verticalVel = 0;
  let maxEyeY = 6.0;
  let targetFov = DEFAULT_FOV;
  let stickPointerId = null;
  let lookPointerId = null;
  let lastLookX = 0;
  let lastLookY = 0;
  const keys = {
    forward: false,
    back: false,
    left: false,
    right: false,
    run: false,
    up: false,
    down: false,
  };

  function syncFreeAnglesFromCamera() {
    _euler.setFromQuaternion(camera.quaternion, 'YXZ');
    freeYaw = _euler.y;
    freePitch = _euler.x;
  }

  function resetDragState() {
    dragPointerId = null;
    dragMoved = false;
    document.body.classList.remove('is-dragging-view');
  }

  function clearKeys() {
    keys.forward = false;
    keys.back = false;
    keys.left = false;
    keys.right = false;
    keys.run = false;
    keys.up = false;
    keys.down = false;
    verticalVel = 0;
  }

  const onKeyDown = (e) => {
    if (!isActive()) return;
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.forward = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        keys.back = true;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        keys.left = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        keys.right = true;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.run = true;
        break;
      case 'Space':
        e.preventDefault();
        keys.up = true;
        break;
      case 'KeyC':
      case 'ControlLeft':
      case 'ControlRight':
        keys.down = true;
        break;
    }
  };
  const onKeyUp = (e) => {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        keys.back = false;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        keys.left = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        keys.right = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.run = false;
        break;
      case 'Space':
        keys.up = false;
        break;
      case 'KeyC':
      case 'ControlLeft':
      case 'ControlRight':
        keys.down = false;
        break;
    }
  };

  const onWheel = (e) => {
    if (!isActive() || mobileActive) return;
    e.preventDefault();
    targetFov = Math.max(
      MIN_FOV,
      Math.min(DEFAULT_FOV, targetFov + Math.sign(e.deltaY) * 6),
    );
  };

  const onWindowBlur = () => {
    clearKeys();
    resetDragState();
  };

  const canvas = renderer.domElement;

  const onCanvasPointerDown = (e) => {
    if (suspended || !freeLookActive || controls.isLocked || mobileActive) return;
    if (e.pointerType === 'touch') return;
    if (e.button !== 0 && e.button !== 2) return;
    if (dragPointerId !== null) return;
    dragPointerId = e.pointerId;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    dragMoved = false;
    syncFreeAnglesFromCamera();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
  };

  const onCanvasPointerMove = (e) => {
    if (e.pointerId !== dragPointerId) return;
    if (suspended || !freeLookActive || controls.isLocked || mobileActive) {
      resetDragState();
      return;
    }
    const dx = e.clientX - lastDragX;
    const dy = e.clientY - lastDragY;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    if (!dragMoved) {
      if (Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) <= CLICK_MAX_DRAG_PX) {
        return;
      }
      dragMoved = true;
      document.body.classList.add('is-dragging-view');
      if (e.buttons & 2) suppressNextContextMenu = true;
    }
    const zoomScale = camera.fov / DEFAULT_FOV;
    freeYaw += dx * DRAG_LOOK_SPEED * zoomScale;
    freePitch += dy * DRAG_LOOK_SPEED * zoomScale;
    freePitch = Math.max(-Math.PI / 2 + 0.02, Math.min(Math.PI / 2 - 0.02, freePitch));
    camera.rotation.set(freePitch, freeYaw, 0, 'YXZ');
  };

  const onCanvasPointerEnd = (e) => {
    if (e.pointerId !== dragPointerId) return;
    const wasClick =
      e.type === 'pointerup' &&
      !dragMoved &&
      e.button === 0 &&
      !suspended &&
      freeLookActive &&
      !controls.isLocked &&
      !mobileActive;
    try {
      if (canvas.hasPointerCapture?.(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {}
    resetDragState();
    if (wasClick) {
      onCanvasClick?.({ clientX: e.clientX, clientY: e.clientY });
    }
  };

  const onCanvasMouseDown = (e) => {
    if (controls.isLocked && !suspended && e.button === 0) {
      onCanvasClick?.({ locked: true });
    }
  };

  const onCanvasContextMenu = (e) => {
    if (suppressNextContextMenu || (freeLookActive && dragMoved)) {
      suppressNextContextMenu = false;
      e.preventDefault();
    }
  };

  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('pointerdown', onCanvasPointerDown);
  canvas.addEventListener('pointermove', onCanvasPointerMove);
  canvas.addEventListener('pointerup', onCanvasPointerEnd);
  canvas.addEventListener('pointercancel', onCanvasPointerEnd);
  canvas.addEventListener('mousedown', onCanvasMouseDown);
  canvas.addEventListener('contextmenu', onCanvasContextMenu);

  controls.addEventListener('lock', () => {
    const wasFree = freeLookActive;
    freeLookActive = true;
    resetDragState();
    document.body.classList.add('pointer-locked');
    onPointerLockChange?.(true, { interactive: !suspended && freeLookActive });
    if (!wasFree) onLock?.();
  });
  controls.addEventListener('unlock', () => {
    clearKeys();
    document.body.classList.remove('pointer-locked');
    syncFreeAnglesFromCamera();
    onPointerLockChange?.(false, { interactive: !suspended && freeLookActive });
  });

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const move = new THREE.Vector3();
  const touchUi = createTouchUi();

  function update(dt) {
    if (suspended || !isActive()) return;

    let dx = mobileActive ? mobileMoveX : 0;
    let dz = mobileActive ? mobileMoveZ : 0;
    if (keys.forward) dz += 1;
    if (keys.back) dz -= 1;
    if (keys.right) dx += 1;
    if (keys.left) dx -= 1;
    if (dx !== 0 || dz !== 0) {
      const len = Math.hypot(dx, dz);
      dx /= len;
      dz /= len;

      camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      right.copy(forward).cross(camera.up).normalize();

      const speed = SPEED * ((keys.run || mobileRun) ? RUN_MULT : 1) * dt;
      move.set(0, 0, 0);
      move.addScaledVector(forward, dz * speed);
      move.addScaledVector(right, dx * speed);

      camera.position.x += move.x;
      resolveCollisions(camera.position);
      camera.position.z += move.z;
      resolveCollisions(camera.position);
    }

    const targetVertDir = (keys.up || mobileUp ? 1 : 0) - (keys.down || mobileDown ? 1 : 0);
    const floatMult = keys.run || mobileRun ? FLOAT_RUN_MULT : 1;
    const targetVy = targetVertDir * FLOAT_SPEED * floatMult;
    const blend = 1 - Math.exp(-FLOAT_DAMPING * dt);
    verticalVel += (targetVy - verticalVel) * blend;
    if (targetVertDir === 0 && Math.abs(verticalVel) < 0.002) {
      verticalVel = 0;
    }
    currentEyeY = Math.max(
      EYE_HEIGHT,
      Math.min(maxEyeY, currentEyeY + verticalVel * dt),
    );
    camera.position.y = currentEyeY;

    if (Math.abs(camera.fov - targetFov) > 0.02) {
      const fovBlend = 1 - Math.exp(-FOV_DAMPING * dt);
      camera.fov += (targetFov - camera.fov) * fovBlend;
      if (Math.abs(camera.fov - targetFov) <= 0.02) {
        camera.fov = targetFov;
      }
      camera.updateProjectionMatrix();
      controls.pointerSpeed = camera.fov / DEFAULT_FOV;
    }
  }

  function resolveCollisions(pos) {
    for (let pass = 0; pass < 2; pass++) {
      let moved = false;
      for (const s of segments) {
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-8) continue;
        let t = ((pos.x - s.ax) * dx + (pos.z - s.az) * dz) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const cx = s.ax + t * dx;
        const cz = s.az + t * dz;
        const ddx = pos.x - cx;
        const ddz = pos.z - cz;
        const dist = Math.hypot(ddx, ddz);
        if (dist < PLAYER_RADIUS && dist > 1e-6) {
          const push = (PLAYER_RADIUS - dist) / dist;
          pos.x += ddx * push;
          pos.z += ddz * push;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  function setSegments(newSegments) {
    segments = newSegments;
  }

  function toggleZoom() {
    const zoomingIn = targetFov > TOGGLE_ZOOM_FOV + 4;
    targetFov = zoomingIn ? TOGGLE_ZOOM_FOV : DEFAULT_FOV;
    return zoomingIn;
  }

  function resetZoom(immediate = false) {
    targetFov = DEFAULT_FOV;
    if (immediate && Math.abs(camera.fov - DEFAULT_FOV) > 0.01) {
      camera.fov = DEFAULT_FOV;
      camera.updateProjectionMatrix();
      controls.pointerSpeed = 1;
    }
  }

  function setPose({ position, yaw, pitch = 0 }) {
    currentEyeY = Math.max(
      EYE_HEIGHT,
      Math.min(maxEyeY, position.y ?? EYE_HEIGHT),
    );
    verticalVel = 0;
    camera.position.copy(position);
    camera.position.y = currentEyeY;
    resetZoom(true);
    if (typeof yaw === 'number') {
      const safePitch = Math.max(
        -Math.PI / 2 + 0.05,
        Math.min(Math.PI / 2 - 0.05, Number.isFinite(pitch) ? pitch : 0),
      );
      camera.rotation.set(safePitch, yaw, 0, 'YXZ');
      freeYaw = yaw;
      freePitch = safePitch;
      touchYaw = yaw;
      touchPitch = safePitch;
    }
  }

  function setCeilingHeight(ceilingY) {
    const numericCeiling = Number.isFinite(ceilingY) ? ceilingY : 6.0;
    maxEyeY = Math.max(EYE_HEIGHT, numericCeiling - CEILING_CLEARANCE);
    if (currentEyeY > maxEyeY) {
      currentEyeY = maxEyeY;
      camera.position.y = currentEyeY;
    }
  }

  function startFreeLookControls() {
    if (freeLookActive) return;
    freeLookActive = true;
    syncFreeAnglesFromCamera();
    onLock?.();
  }

  function lockOnClick() {
    if (suspended) return;
    if (isTouchDevice) {
      startMobileControls();
      return;
    }
    enterPointerLock();
  }

  function requestLockSafely() {
    if (typeof canvas.requestPointerLock !== 'function') return;
    try {
      const result = canvas.requestPointerLock();
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {}
  }

  function enterPointerLock() {
    if (suspended || isTouchDevice) return;
    if (!freeLookActive) startFreeLookControls();
    resetDragState();
    if (!controls.isLocked) {
      requestLockSafely();
    }
  }

  function exitPointerLock() {
    if (controls.isLocked) controls.unlock();
  }

  function togglePointerLock() {
    if (controls.isLocked) exitPointerLock();
    else enterPointerLock();
  }

  function pause() {
    clearKeys();
    resetDragState();
    freeLookActive = false;
    document.body.classList.remove('pointer-locked');
    if (controls.isLocked) controls.unlock();
    onPointerLockChange?.(false, { interactive: false });
    onUnlock?.();
  }

  function suspend() {
    suspended = true;
    clearKeys();
    resetDragState();
    if (controls.isLocked) controls.unlock();
    if (mobileActive) {
      resetTouchState();
      mobileActive = false;
      touchUi.root.classList.add('hidden');
      document.removeEventListener('touchmove', preventTouchScroll);
    }
  }

  function resume() {
    suspended = false;
  }

  function unlock() {
    clearKeys();
    resetDragState();
    if (controls.isLocked) controls.unlock();
    if (mobileActive) suspend();
  }

  function isActive() {
    return !suspended && (controls.isLocked || freeLookActive || mobileActive);
  }

  function isPointerLocked() {
    return controls.isLocked;
  }

  function startMobileControls() {
    if (mobileActive) return;
    mobileActive = true;
    document.body.classList.add('is-touch');
    touchYaw = camera.rotation.y;
    touchPitch = camera.rotation.x;
    touchUi.root.classList.remove('hidden');
    document.addEventListener('touchmove', preventTouchScroll, { passive: false });
    onLock && onLock();
  }

  function preventTouchScroll(e) {
    if (mobileActive) e.preventDefault();
  }

  function resetTouchState() {
    mobileMoveX = 0;
    mobileMoveZ = 0;
    mobileUp = false;
    mobileDown = false;
    stickPointerId = null;
    lookPointerId = null;
    touchUi.hideStick();
    touchUi.setRunActive(false);
    touchUi.clearFloatButtons();
  }

  function applyStickDeadZone(value) {
    const abs = Math.abs(value);
    if (abs <= TOUCH_DEAD_ZONE) return 0;
    return Math.sign(value) * ((abs - TOUCH_DEAD_ZONE) / (1 - TOUCH_DEAD_ZONE));
  }

  function createTouchUi() {
    const root = document.createElement('div');
    root.id = 'touch-controls';
    root.className = 'hidden';
    root.innerHTML = `
      <div id="touch-move-zone" aria-label="Zona de movimiento"></div>
      <div id="touch-look-zone" aria-label="Zona de cámara"></div>
      <div id="touch-stick" aria-hidden="true">
        <div id="touch-stick-knob"></div>
      </div>
      <button type="button" id="touch-report" class="touch-action-btn inactive" aria-label="Reportar error" aria-disabled="true">${ICON_REPORT}</button>
      <button type="button" id="touch-float-up" class="touch-action-btn" aria-label="Subir">${ICON_FLOAT_UP}</button>
      <button type="button" id="touch-float-down" class="touch-action-btn" aria-label="Bajar">${ICON_FLOAT_DOWN}</button>
      <button type="button" id="touch-run" class="touch-action-btn" aria-label="Correr">${ICON_RUN}</button>
      <button type="button" id="touch-info" class="touch-action-btn" aria-label="Mostrar u ocultar ficha">${ICON_INFO}</button>
    `;
    document.body.appendChild(root);

    const moveZone = root.querySelector('#touch-move-zone');
    const lookZone = root.querySelector('#touch-look-zone');
    const stick = root.querySelector('#touch-stick');
    const knob = root.querySelector('#touch-stick-knob');
    const reportBtn = root.querySelector('#touch-report');
    const upBtn = root.querySelector('#touch-float-up');
    const downBtn = root.querySelector('#touch-float-down');
    const runBtn = root.querySelector('#touch-run');
    const infoBtn = root.querySelector('#touch-info');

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
      mobileRun = active;
      runBtn.classList.toggle('active', active);
    }

    function positionStickBase(clientX, clientY) {
      const half = STICK_VISUAL_SIZE / 2;
      const x = Math.min(
        window.innerWidth * 0.48 - half,
        Math.max(half + 8, clientX),
      );
      const y = Math.min(
        window.innerHeight - half - 8,
        Math.max(half + 8, clientY),
      );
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
      mobileMoveX = applyStickDeadZone(x / TOUCH_STICK_RADIUS);
      mobileMoveZ = applyStickDeadZone(-y / TOUCH_STICK_RADIUS);
      knob.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`;
    }

    const onMovePointerDown = (e) => {
      if (!mobileActive || stickPointerId !== null) return;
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
      mobileMoveX = 0;
      mobileMoveZ = 0;
      hideStick();
    };

    const onLookPointerDown = (e) => {
      if (!mobileActive || lookPointerId !== null) return;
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
      const zoomScale = camera.fov / DEFAULT_FOV;
      touchYaw -= dx * TOUCH_LOOK_SPEED * zoomScale;
      touchPitch -= dy * TOUCH_LOOK_SPEED * zoomScale;
      touchPitch = Math.max(-Math.PI / 2 + 0.02, Math.min(Math.PI / 2 - 0.02, touchPitch));
      camera.rotation.set(touchPitch, touchYaw, 0, 'YXZ');
    };
    const onLookPointerEnd = (e) => {
      if (e.pointerId === lookPointerId) lookPointerId = null;
    };

    function setReportAvailable(available) {
      reportBtn.setAttribute('aria-disabled', available ? 'false' : 'true');
      reportBtn.classList.toggle('inactive', !available);
    }

    function clearFloatButtons() {
      upBtn.classList.remove('active');
      downBtn.classList.remove('active');
    }

    function bindHoldButton(btn, setter) {
      const onDown = (e) => {
        if (!mobileActive) return;
        e.stopPropagation();
        e.preventDefault();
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

    bindHoldButton(upBtn, (val) => {
      mobileUp = val;
    });
    bindHoldButton(downBtn, (val) => {
      mobileDown = val;
    });

    reportBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onReport && onReport();
    });
    runBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setRunActive(!mobileRun);
    });
    infoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onToggleInfo && onToggleInfo();
    });
    reportBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    runBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    infoBtn.addEventListener('pointerdown', (e) => e.stopPropagation());

    moveZone.addEventListener('pointerdown', onMovePointerDown);
    moveZone.addEventListener('pointermove', onMovePointerMove);
    moveZone.addEventListener('pointerup', onMovePointerEnd);
    moveZone.addEventListener('pointercancel', onMovePointerEnd);
    lookZone.addEventListener('pointerdown', onLookPointerDown);
    lookZone.addEventListener('pointermove', onLookPointerMove);
    lookZone.addEventListener('pointerup', onLookPointerEnd);
    lookZone.addEventListener('pointercancel', onLookPointerEnd);

    function dispose() {
      document.removeEventListener('touchmove', preventTouchScroll);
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
      hideStick,
      setRunActive,
      setReportAvailable,
      clearFloatButtons,
      dispose,
    };
  }

  function dispose() {
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('pointerdown', onCanvasPointerDown);
    canvas.removeEventListener('pointermove', onCanvasPointerMove);
    canvas.removeEventListener('pointerup', onCanvasPointerEnd);
    canvas.removeEventListener('pointercancel', onCanvasPointerEnd);
    canvas.removeEventListener('mousedown', onCanvasMouseDown);
    canvas.removeEventListener('contextmenu', onCanvasContextMenu);
    document.removeEventListener('touchmove', preventTouchScroll);
    clearKeys();
    resetDragState();
    resetTouchState();
    freeLookActive = false;
    mobileActive = false;
    document.body.classList.remove('is-touch', 'pointer-locked', 'is-dragging-view');
    touchUi.dispose();
    controls.dispose();
  }

  function setReportAvailable(available) {
    touchUi.setReportAvailable(available);
  }

  return {
    controls,
    update,
    isActive,
    isPointerLocked,
    setSegments,
    setPose,
    setCeilingHeight,
    toggleZoom,
    resetZoom,
    lockOnClick,
    enterPointerLock,
    exitPointerLock,
    togglePointerLock,
    pause,
    suspend,
    resume,
    unlock,
    setReportAvailable,
    dispose,
    PLAYER_RADIUS,
  };
}
