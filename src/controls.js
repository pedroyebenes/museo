import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { isTouchPrimary, prefersReducedMotion } from './deviceUtils.js';
import { createTouchControls, preventTouchScroll } from './touchControls.js';

const SPEED = 4.8; // m/s
const RUN_MULT = 1.8;
const EYE_HEIGHT = 1.6;
const FLOAT_SPEED = 2.6; // m/s
const FLOAT_RUN_MULT = 1.45;
const FLOAT_DAMPING = 10;
const TURN_SPEED = 1.6; // rad/s for keyboard J/K camera turn
const CEILING_CLEARANCE = 0.55;
const PLAYER_RADIUS = 0.32;
const DEFAULT_FOV = 68;
const MIN_FOV = 22;
const TOGGLE_ZOOM_FOV = 28;
const FOV_DAMPING = 12;
const DRAG_LOOK_SPEED = 0.0038;
const CLICK_MAX_DRAG_PX = 5;
const CONTROL_MODE_KEY = 'museo:control-mode';
const LEGACY_MOBILE_MODE_KEY = 'museo:mobile-control-mode';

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
  const isTouchDevice = isTouchPrimary();
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const notifyModeChange = onModeChange || onMobileModeChange;

  let segments = [];
  let mobileActive = false;
  let controlMode = readStoredControlMode();
  let autoMove = null;
  let freeLookActive = false;
  let preserveModeOnNextUnlock = false;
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
  let mobileRun = false;
  let mobileUp = false;
  let mobileDown = false;
  let suspended = false;
  let currentEyeY = EYE_HEIGHT;
  let verticalVel = 0;
  let maxEyeY = 6.0;
  let targetFov = DEFAULT_FOV;
  const keys = {
    forward: false,
    back: false,
    left: false,
    right: false,
    run: false,
    up: false,
    down: false,
    turnLeft: false,
    turnRight: false,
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
    keys.turnLeft = false;
    keys.turnRight = false;
    verticalVel = 0;
  }

  const onKeyDown = (e) => {
    if (!isActive()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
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
      case 'KeyJ':
        keys.turnLeft = true;
        break;
      case 'KeyK':
        keys.turnRight = true;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.run = true;
        break;
      case 'Space':
      case 'PageUp':
        e.preventDefault();
        keys.up = true;
        break;
      case 'KeyC':
      case 'KeyX':
      case 'PageDown':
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
      case 'KeyJ':
        keys.turnLeft = false;
        break;
      case 'KeyK':
        keys.turnRight = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.run = false;
        break;
      case 'Space':
      case 'PageUp':
        keys.up = false;
        break;
      case 'KeyC':
      case 'KeyX':
      case 'PageDown':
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
    if (prefersReducedMotion()) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
      controls.pointerSpeed = camera.fov / DEFAULT_FOV;
    }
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

  const onTouchMoveGlobal = (e) => preventTouchScroll(e, () => mobileActive);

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
    const preserveMode = preserveModeOnNextUnlock;
    preserveModeOnNextUnlock = false;
    if (!preserveMode && !suspended && freeLookActive) {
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
    if (prefersReducedMotion()) {
      camera.position.x = clamped.x;
      camera.position.z = clamped.z;
      cancelAutoMove();
      return;
    }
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

    if (prefersReducedMotion()) {
      cancelAutoMove();
      camera.position.set(clamped.x, targetY, clamped.z);
      currentEyeY = targetY;
      if (hasYaw) {
        touchYaw = yaw;
        touchPitch = safePitch;
        freeYaw = yaw;
        freePitch = safePitch;
        camera.rotation.set(safePitch, yaw, 0, 'YXZ');
      }
      onArrive?.();
      return;
    }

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

  const touchUi = createTouchControls({
    defaultFov: DEFAULT_FOV,
    minFov: MIN_FOV,
    isMobileActive: () => mobileActive,
    getControlMode: () => controlMode,
    getCameraFov: () => camera.fov,
    getTargetFov: () => targetFov,
    setTargetFov: (fov) => {
      targetFov = fov;
    },
    onSyncAngles: syncTouchAnglesFromCamera,
    onLookDelta: (dYaw, dPitch) => {
      if (autoMove) autoMove.lockRotation = false;
      touchYaw += dYaw;
      touchPitch = Math.max(
        -Math.PI / 2 + 0.02,
        Math.min(Math.PI / 2 - 0.02, touchPitch + dPitch),
      );
      freeYaw = touchYaw;
      freePitch = touchPitch;
      camera.rotation.set(touchPitch, touchYaw, 0, 'YXZ');
    },
    onUnlockAutoMoveY: () => {
      if (autoMove) autoMove.targetY = null;
    },
    onMoveInput: (x, z) => {
      mobileMoveX = x;
      mobileMoveZ = z;
    },
    onRunChange: (val) => {
      mobileRun = val;
    },
    onFloatUpChange: (val) => {
      mobileUp = val;
    },
    onFloatDownChange: (val) => {
      mobileDown = val;
    },
    onToggleMode: () => toggleControlMode(),
    onToggleInfo: () => onToggleInfo?.(),
    onTouchTap: (pt) => onTouchTap?.(pt),
    onDockBack: () => onDockBack?.(),
    onDockPrevPainting: () => onDockPrevPainting?.(),
    onDockNextPainting: () => onDockNextPainting?.(),
    onOpenCatalog: () => onOpenCatalog?.(),
    onPreventTouchMove: onTouchMoveGlobal,
  });

  function update(dt) {
    if (suspended || !isActive()) return;

    const turnDir = (keys.turnLeft ? 1 : 0) - (keys.turnRight ? 1 : 0);
    if (turnDir !== 0) {
      if (autoMove) autoMove.lockRotation = false;
      syncTouchAnglesFromCamera();
      const mult = keys.run ? 1.45 : 1;
      touchYaw += turnDir * TURN_SPEED * mult * dt;
      freeYaw = touchYaw;
      freePitch = touchPitch;
      camera.rotation.set(touchPitch, touchYaw, 0, 'YXZ');
    }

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

      const speed = SPEED * (keys.run || mobileRun ? RUN_MULT : 1) * dt;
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
        if (
          Math.hypot(autoMove.targetX - camera.position.x, autoMove.targetZ - camera.position.z) <=
          0.06
        ) {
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
    currentEyeY = Math.max(EYE_HEIGHT, Math.min(maxEyeY, currentEyeY + verticalVel * dt));
    camera.position.y = currentEyeY;

    if (Math.abs(camera.fov - targetFov) > 0.02) {
      const fovBlend = prefersReducedMotion() ? 1 : 1 - Math.exp(-FOV_DAMPING * dt);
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
    if (prefersReducedMotion()) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
      controls.pointerSpeed = camera.fov / DEFAULT_FOV;
    }
    return zoomingIn;
  }

  function getFov() {
    return targetFov;
  }

  function setFov(nextFov, { immediate = true } = {}) {
    const clamped = Math.max(MIN_FOV, Math.min(80, Number(nextFov) || DEFAULT_FOV));
    targetFov = clamped;
    if (immediate || prefersReducedMotion()) {
      camera.fov = clamped;
      camera.updateProjectionMatrix();
      controls.pointerSpeed = camera.fov / DEFAULT_FOV;
    }
    return clamped;
  }

  function resetZoom(immediate = false) {
    targetFov = DEFAULT_FOV;
    if ((immediate || prefersReducedMotion()) && Math.abs(camera.fov - DEFAULT_FOV) > 0.01) {
      camera.fov = DEFAULT_FOV;
      camera.updateProjectionMatrix();
      controls.pointerSpeed = 1;
    }
  }

  function setPose({ position, yaw, pitch = 0 }) {
    cancelAutoMove();
    currentEyeY = Math.max(EYE_HEIGHT, Math.min(maxEyeY, position.y ?? EYE_HEIGHT));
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

  function exitPointerLock({ preserveMode = false } = {}) {
    if (controls.isLocked) {
      preserveModeOnNextUnlock = Boolean(preserveMode);
      controls.unlock();
    }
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
      document.removeEventListener('touchmove', onTouchMoveGlobal);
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
    document.addEventListener('touchmove', onTouchMoveGlobal, { passive: false });
    onLock && onLock();
  }

  function resetTouchState() {
    cancelAutoMove();
    mobileMoveX = 0;
    mobileMoveZ = 0;
    mobileUp = false;
    mobileDown = false;
    touchUi.resetPointers();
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
    document.removeEventListener('touchmove', onTouchMoveGlobal);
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
    getFov,
    setFov,
    resetZoom,
    lockOnClick,
    enterPointerLock,
    exitPointerLock,
    togglePointerLock,
    pause,
    suspend,
    resume,
    unlock,
    dispose,
    PLAYER_RADIUS,
  };
}
