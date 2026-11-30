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
const TAP_LOOK_SPEED = 0.0042;
const TAP_MAX_MOVE_PX = 10;
const TAP_MAX_DURATION_MS = 400;
const CONTROL_MODE_KEY = 'museo:control-mode';
const LEGACY_MOBILE_MODE_KEY = 'museo:mobile-control-mode';

const ICON_RUN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm-3.5 3.8 2.4 2.4V19h2v-7.2l-2.4-2.4 1.4-1.4L16 12l-4.6 4.6-1.4-1.4 2.4-2.4H5v-2h7z"/></svg>';
const ICON_INFO = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zm-1.25 4h2.5v7.5h-2.5V11z"/></svg>';
const ICON_FLOAT_UP = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="m12 6-6 6h4v6h4v-6h4l-6-6z"/></svg>';
const ICON_FLOAT_DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="m12 18 6-6h-4V6h-4v6H6l6 6z"/></svg>';
const ICON_FPS = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M11 2v2.07A8.001 8.001 0 0 0 4.07 11H2v2h2.07A8.001 8.001 0 0 0 11 19.93V22h2v-2.07A8.001 8.001 0 0 0 19.93 13H22v-2h-2.07A8.001 8.001 0 0 0 13 4.07V2h-2zm1 4a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm0 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>';
const ICON_ONE_HAND = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 4a8 8 0 1 0 8 8h-2a6 6 0 1 1-6-6V4zm0 4a4 4 0 1 0 4 4h-2a2 2 0 1 1-2-2V8zm0 3a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>';
const ICON_DOCK_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/></svg>';
const ICON_DOCK_PREV = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>';
const ICON_DOCK_NEXT = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>';
const ICON_DOCK_CATALOG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 6h16v2H4V6zm0 5h16v2H4v-2zm0 5h16v2H4v-2z"/></svg>';
const ICON_DOCK_HEIGHT = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 3 7 8h3v8H7l5 5 5-5h-3V8h3l-5-5z"/></svg>';

function readStoredControlMode() {
  try {
    const stored = window.localStorage?.getItem(CONTROL_MODE_KEY);
    if (stored === 'fps' || stored === 'free') return stored;
    const legacy = window.localStorage?.getItem(LEGACY_MOBILE_MODE_KEY);
    if (legacy === 'fps') return 'fps';
    if (legacy === 'tap') return 'free';
  } catch {}
  return 'free';
}

function saveControlMode(mode) {
  try {
    window.localStorage?.setItem(CONTROL_MODE_KEY, mode);
  } catch {}
}

function shortestAngleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function createControls({
  camera,
  renderer,
  scene = null,
  onLock,
  onUnlock,
  onPointerLockChange,
  onCanvasClick,
  onToggleInfo,
  onTouchTap,
  onModeChange,
  onMobileModeChange,
  onDockBack,
  onDockPrevPainting,
  onDockNextPainting,
  onOpenCatalog,
}) {
  const controls = new PointerLockControls(camera, renderer.domElement);
  if (typeof controls._onPointerlockError === 'function') {
    document.removeEventListener('pointerlockerror', controls._onPointerlockError);
  }
  const isTouchDevice =
    window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const notifyModeChange = onModeChange || onMobileModeChange;

  let segments = [];
  let mobileActive = false;
  let controlMode = readStoredControlMode();
  let autoMove = null;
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
    touchYaw = freeYaw;
    touchPitch = freePitch;
    if (autoMove) autoMove.lockRotation = false;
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
    controlMode = 'fps';
    saveControlMode(controlMode);
    syncControlModeClasses();
    document.body.classList.add('pointer-locked');
    notifyModeChange?.('fps', { announce: false });
    onPointerLockChange?.(true, { interactive: !suspended && freeLookActive });
    if (!wasFree) onLock?.();
  });
  controls.addEventListener('unlock', () => {
    clearKeys();
    document.body.classList.remove('pointer-locked');
    syncFreeAnglesFromCamera();
    if (!suspended && freeLookActive) {
      controlMode = 'free';
      saveControlMode(controlMode);
      syncControlModeClasses();
      notifyModeChange?.('free', { announce: false });
    }
    onPointerLockChange?.(false, { interactive: !suspended && freeLookActive });
  });

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const move = new THREE.Vector3();

  let walkMarker = null;
  let walkMarkerRingGeo = null;
  let walkMarkerDotGeo = null;
  let walkMarkerMat = null;
  if (scene) {
    walkMarker = new THREE.Group();
    walkMarker.name = 'controls:walk-marker';
    walkMarker.rotation.x = -Math.PI / 2;
    walkMarker.visible = false;
    walkMarkerRingGeo = new THREE.RingGeometry(0.18, 0.25, 32);
    walkMarkerDotGeo = new THREE.CircleGeometry(0.06, 20);
    walkMarkerMat = new THREE.MeshBasicMaterial({
      color: 0xd8b472,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    walkMarker.add(new THREE.Mesh(walkMarkerRingGeo, walkMarkerMat));
    walkMarker.add(new THREE.Mesh(walkMarkerDotGeo, walkMarkerMat));
    scene.add(walkMarker);
  }

  function syncControlModeClasses() {
    document.body.classList.toggle('mode-free', controlMode === 'free');
    document.body.classList.toggle('mode-fps', controlMode === 'fps');
    if (!isTouchDevice) return;
    document.body.classList.add('is-touch');
    document.body.classList.toggle('mobile-mode-tap', controlMode === 'free');
    document.body.classList.toggle('mobile-mode-fps', controlMode === 'fps');
  }

  function syncTouchAnglesFromCamera() {
    _euler.setFromQuaternion(camera.quaternion, 'YXZ');
    touchYaw = _euler.y;
    touchPitch = _euler.x;
    freeYaw = _euler.y;
    freePitch = _euler.x;
  }

  function clampTargetPosition(x, z) {
    const clamped = new THREE.Vector3(x, currentEyeY, z);
    resolveCollisions(clamped);
    return clamped;
  }

  function cancelAutoMove() {
    autoMove = null;
    if (walkMarker) walkMarker.visible = false;
  }

  function walkToPoint({ x, z }) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const clamped = clampTargetPosition(x, z);
    autoMove = {
      targetX: clamped.x,
      targetZ: clamped.z,
      targetY: null,
      targetYaw: null,
      targetPitch: null,
      lockRotation: false,
      speed: SPEED * 1.15,
      stuckTime: 0,
      onArrive: null,
    };
    if (walkMarker) {
      walkMarker.position.set(clamped.x, 0.02, clamped.z);
      walkMarker.scale.set(1, 1, 1);
      walkMarker.visible = true;
    }
  }

  function glideToPose({ position, yaw, pitch = 0, onArrive = null } = {}) {
    if (!position) return;
    const clamped = clampTargetPosition(position.x, position.z);
    syncTouchAnglesFromCamera();
    const hasYaw = typeof yaw === 'number' && Number.isFinite(yaw);
    const safePitch = Math.max(
      -Math.PI / 2 + 0.05,
      Math.min(Math.PI / 2 - 0.05, Number.isFinite(pitch) ? pitch : 0),
    );
    const targetY = Math.max(EYE_HEIGHT, Math.min(maxEyeY, position.y ?? EYE_HEIGHT));
    autoMove = {
      targetX: clamped.x,
      targetZ: clamped.z,
      targetY,
      targetYaw: hasYaw ? yaw : null,
      targetPitch: hasYaw ? safePitch : null,
      lockRotation: hasYaw,
      speed: SPEED * 1.35,
      stuckTime: 0,
      onArrive,
    };
    if (walkMarker) walkMarker.visible = false;
  }

  syncControlModeClasses();
  const touchUi = createTouchUi();

  function update(dt) {
    if (suspended || !isActive()) return;

    let dx = mobileActive ? mobileMoveX : 0;
    let dz = mobileActive ? mobileMoveZ : 0;
    if (keys.forward) dz += 1;
    if (keys.back) dz -= 1;
    if (keys.right) dx += 1;
    if (keys.left) dx -= 1;

    const manualVertHeld = keys.up || mobileUp || keys.down || mobileDown;
    if (manualVertHeld && autoMove) {
      autoMove.targetY = null;
    }

    if (dx !== 0 || dz !== 0) {
      cancelAutoMove();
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
    } else if (autoMove) {
      const toX = autoMove.targetX - camera.position.x;
      const toZ = autoMove.targetZ - camera.position.z;
      const dist = Math.hypot(toX, toZ);
      let posDone = dist <= 0.06;

      if (!posDone) {
        const stepSpeed = Math.min(autoMove.speed, Math.max(1.2, dist * 4.5));
        const step = Math.min(dist, stepSpeed * dt);
        const prevX = camera.position.x;
        const prevZ = camera.position.z;
        camera.position.x += (toX / dist) * step;
        resolveCollisions(camera.position);
        camera.position.z += (toZ / dist) * step;
        resolveCollisions(camera.position);

        const moved = Math.hypot(camera.position.x - prevX, camera.position.z - prevZ);
        if (moved < 0.004) {
          autoMove.stuckTime += dt;
          if (autoMove.stuckTime > 0.25) {
            autoMove.targetX = camera.position.x;
            autoMove.targetZ = camera.position.z;
            posDone = true;
          }
        } else {
          autoMove.stuckTime = 0;
        }
        if (Math.hypot(autoMove.targetX - camera.position.x, autoMove.targetZ - camera.position.z) <= 0.06) {
          posDone = true;
        }
      }

      let yDone = true;
      if (autoMove.targetY !== null && !manualVertHeld) {
        const desiredY = Math.max(EYE_HEIGHT, Math.min(maxEyeY, autoMove.targetY));
        const yBlend = 1 - Math.exp(-8 * dt);
        currentEyeY += (desiredY - currentEyeY) * yBlend;
        if (Math.abs(desiredY - currentEyeY) <= 0.01) {
          currentEyeY = desiredY;
          yDone = true;
        } else {
          yDone = false;
        }
      }

      let rotDone = true;
      if (autoMove.lockRotation && autoMove.targetYaw !== null) {
        const rotBlend = 1 - Math.exp(-9 * dt);
        const dYaw = shortestAngleDelta(touchYaw, autoMove.targetYaw);
        const dPitch = (autoMove.targetPitch ?? 0) - touchPitch;
        touchYaw += dYaw * rotBlend;
        touchPitch += dPitch * rotBlend;
        if (Math.abs(dYaw) <= 0.008 && Math.abs(dPitch) <= 0.008) {
          touchYaw = autoMove.targetYaw;
          touchPitch = autoMove.targetPitch ?? 0;
          rotDone = true;
        } else {
          rotDone = false;
        }
        freeYaw = touchYaw;
        freePitch = touchPitch;
        camera.rotation.set(touchPitch, touchYaw, 0, 'YXZ');
      }

      if (walkMarker && walkMarker.visible) {
        const pulse = 1 + Math.sin(performance.now() * 0.008) * 0.08;
        walkMarker.scale.set(pulse, pulse, 1);
      }

      if (posDone && rotDone && yDone) {
        const arrivedCb = autoMove.onArrive;
        cancelAutoMove();
        arrivedCb?.();
      }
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
    cancelAutoMove();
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
    if (controlMode === 'fps') {
      enterPointerLock();
    } else {
      startFreeLookControls();
    }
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
    return setControlMode(controls.isLocked ? 'free' : 'fps', { announce: false });
  }

  function pause() {
    clearKeys();
    cancelAutoMove();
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
    cancelAutoMove();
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
    syncControlModeClasses();
    syncTouchAnglesFromCamera();
    touchUi.updateModeButton();
    touchUi.root.classList.remove('hidden');
    document.addEventListener('touchmove', preventTouchScroll, { passive: false });
    onLock && onLock();
  }

  function preventTouchScroll(e) {
    if (!mobileActive) return;
    if (
      e.target?.closest?.(
        '#info-panel, #author-bio-card, .catalog-card, .help-card, .welcome-card, .inspect-description',
      )
    ) {
      return;
    }
    e.preventDefault();
  }

  function resetTouchState() {
    cancelAutoMove();
    mobileMoveX = 0;
    mobileMoveZ = 0;
    mobileUp = false;
    mobileDown = false;
    stickPointerId = null;
    lookPointerId = null;
    touchUi.clearTapPointers();
    touchUi.hideStick();
    touchUi.setRunActive(false);
    touchUi.clearFloatButtons();
    touchUi.setFloatTrayOpen(false);
  }

  function setControlMode(mode, { announce = true, applyLock = true } = {}) {
    const normalized = mode === 'fps' ? 'fps' : 'free';
    const changed = normalized !== controlMode;
    controlMode = normalized;
    saveControlMode(controlMode);
    syncControlModeClasses();
    touchUi.updateModeButton();
    if (changed) {
      if (isTouchDevice) {
        resetTouchState();
      } else {
        cancelAutoMove();
        if (applyLock && freeLookActive && !suspended) {
          if (controlMode === 'fps') enterPointerLock();
          else exitPointerLock();
        }
      }
    } else if (!isTouchDevice && applyLock && freeLookActive && !suspended) {
      if (controlMode === 'fps' && !controls.isLocked) enterPointerLock();
      else if (controlMode === 'free' && controls.isLocked) exitPointerLock();
    }
    notifyModeChange?.(controlMode, { announce });
    return controlMode;
  }

  function toggleControlMode() {
    return setControlMode(controlMode === 'free' ? 'fps' : 'free');
  }

  function getControlMode() {
    return controlMode;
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
    let pinchStartFov = DEFAULT_FOV;
    let floatTrayOpen = false;

    function clearTapPointers() {
      activePointers.clear();
      tapCandidate = null;
      pinchStartDist = 0;
    }

    function updateModeButton() {
      if (!modeBtn) return;
      if (controlMode === 'fps') {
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
        mobileUp = false;
        mobileDown = false;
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

    const onTapPointerDown = (e) => {
      if (!mobileActive || controlMode !== 'free') return;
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
        syncTouchAnglesFromCamera();
      } else {
        if (tapCandidate) tapCandidate.hadMultiTouch = true;
        if (activePointers.size === 2) {
          const pts = [...activePointers.values()];
          pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          pinchStartFov = targetFov;
        }
      }
    };

    const onTapPointerMove = (e) => {
      if (!mobileActive || controlMode !== 'free') return;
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
          targetFov = Math.max(MIN_FOV, Math.min(DEFAULT_FOV, pinchStartFov * ratio));
        }
        return;
      }

      if (tapCandidate && tapCandidate.pointerId === e.pointerId) {
        const totalDist = Math.hypot(
          e.clientX - tapCandidate.startX,
          e.clientY - tapCandidate.startY,
        );
        if (totalDist > TAP_MAX_MOVE_PX) {
          tapCandidate.moved = true;
        }
        if (totalDist <= 5 && !tapCandidate.moved) {
          return;
        }
      }

      if (autoMove) autoMove.lockRotation = false;
      const zoomScale = camera.fov / DEFAULT_FOV;
      touchYaw += dx * TAP_LOOK_SPEED * zoomScale;
      touchPitch += dy * TAP_LOOK_SPEED * zoomScale;
      touchPitch = Math.max(-Math.PI / 2 + 0.02, Math.min(Math.PI / 2 - 0.02, touchPitch));
      freeYaw = touchYaw;
      freePitch = touchPitch;
      camera.rotation.set(touchPitch, touchYaw, 0, 'YXZ');
    };

    const onTapPointerEnd = (e) => {
      const tracked = activePointers.has(e.pointerId);
      activePointers.delete(e.pointerId);
      try {
        if (tapZone.hasPointerCapture?.(e.pointerId)) {
          tapZone.releasePointerCapture(e.pointerId);
        }
      } catch {}

      if (activePointers.size < 2) {
        pinchStartDist = 0;
      }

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
        if (isTap && mobileActive && controlMode === 'free') {
          if (floatTrayOpen) setFloatTrayOpen(false);
          onTouchTap?.({ clientX: e.clientX, clientY: e.clientY });
        }
        return;
      }

      if (activePointers.size === 0) {
        tapCandidate = null;
      }
    };

    const onMovePointerDown = (e) => {
      if (!mobileActive || controlMode !== 'fps' || stickPointerId !== null) return;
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
      if (!mobileActive || controlMode !== 'fps' || lookPointerId !== null) return;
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

    function clearFloatButtons() {
      upBtn.classList.remove('active');
      downBtn.classList.remove('active');
      dockUpBtn.classList.remove('active');
      dockDownBtn.classList.remove('active');
    }

    function bindHoldButton(btn, setter) {
      const onDown = (e) => {
        if (!mobileActive) return;
        e.stopPropagation();
        e.preventDefault();
        if (autoMove) autoMove.targetY = null;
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
    bindHoldButton(dockUpBtn, (val) => {
      mobileUp = val;
    });
    bindHoldButton(dockDownBtn, (val) => {
      mobileDown = val;
    });

    function bindTapButton(btn, handler) {
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        handler?.();
      });
    }

    bindTapButton(modeBtn, () => toggleControlMode());
    bindTapButton(runBtn, () => setRunActive(!mobileRun));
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
      document.removeEventListener('touchmove', preventTouchScroll);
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
      updateModeButton,
      setFloatTrayOpen,
      setMobileRoomContext,
      hideStick,
      setRunActive,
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
    cancelAutoMove();
    resetDragState();
    resetTouchState();
    freeLookActive = false;
    mobileActive = false;
    document.body.classList.remove(
      'is-touch',
      'mode-free',
      'mode-fps',
      'mobile-mode-tap',
      'mobile-mode-fps',
      'pointer-locked',
      'is-dragging-view',
    );
    if (walkMarker) {
      walkMarker.parent?.remove(walkMarker);
      walkMarkerRingGeo?.dispose();
      walkMarkerDotGeo?.dispose();
      walkMarkerMat?.dispose();
    }
    touchUi.dispose();
    controls.dispose();
  }

  function setReportAvailable() {}

  return {
    controls,
    update,
    isActive,
    isPointerLocked,
    isTouchDevice,
    getControlMode,
    setControlMode,
    toggleControlMode,
    setMobileRoomContext: touchUi.setMobileRoomContext,
    walkToPoint,
    glideToPose,
    cancelAutoMove,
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
