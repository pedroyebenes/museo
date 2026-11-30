import { formatPaintingDimensions } from './paintings.js';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.4;

export function createInspectModal({
  favorites,
  onFavoriteChange,
  onReport,
  onCopyLink,
  onClose,
} = {}) {
  const modal = document.getElementById('inspect-modal');
  const titleEl = document.getElementById('inspect-title');
  const metaEl = document.getElementById('inspect-meta');
  const descEl = document.getElementById('inspect-description');
  const stageEl = document.getElementById('inspect-stage');
  const imgEl = document.getElementById('inspect-img');
  const errorEl = document.getElementById('inspect-error');
  const zoomInBtn = document.getElementById('inspect-zoom-in');
  const zoomOutBtn = document.getElementById('inspect-zoom-out');
  const zoomResetBtn = document.getElementById('inspect-zoom-reset');
  const closeBtn = document.getElementById('inspect-close');
  const favoriteBtn = document.getElementById('inspect-favorite');
  const copyLinkBtn = document.getElementById('inspect-copy-link');
  const reportBtn = document.getElementById('inspect-report');

  let open = false;
  let current = null;
  let zoom = 1;
  let tx = 0;
  let ty = 0;
  let dragPointerId = null;
  let lastX = 0;
  let lastY = 0;
  let copyTimer = null;
  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let lastDoubleTapAt = 0;

  function trapFocus(e) {
    if (e.key !== 'Tab' || !modal) return;
    const focusables = [
      ...modal.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((el) => !el.disabled && el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function clampPan() {
    if (!stageEl || zoom <= 1.01) {
      tx = 0;
      ty = 0;
      return;
    }
    const maxPanX = Math.max(120, (stageEl.clientWidth * zoom) / 2);
    const maxPanY = Math.max(120, (stageEl.clientHeight * zoom) / 2);
    tx = Math.max(-maxPanX, Math.min(maxPanX, tx));
    ty = Math.max(-maxPanY, Math.min(maxPanY, ty));
  }

  function applyTransform() {
    clampPan();
    if (imgEl) {
      imgEl.style.transform = `translate(${tx}px, ${ty}px) scale(${zoom})`;
    }
    if (zoomResetBtn) {
      zoomResetBtn.textContent = `${Math.round(zoom * 100)}%`;
    }
    stageEl?.classList.toggle('is-zoomed', zoom > 1.01);
  }

  function setZoom(nextZoom) {
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    if (zoom <= 1.02) {
      zoom = 1;
      tx = 0;
      ty = 0;
    }
    applyTransform();
  }

  function updateFavoriteButton() {
    if (!favoriteBtn || !current?.id) return;
    const active = favorites?.has(current.id) ?? false;
    favoriteBtn.classList.toggle('active', active);
    favoriteBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    favoriteBtn.setAttribute(
      'aria-label',
      active ? 'Quitar de favoritos' : 'Añadir a favoritos',
    );
  }

  function resetCopyButtonLabel() {
    if (copyTimer) {
      clearTimeout(copyTimer);
      copyTimer = null;
    }
    const span = copyLinkBtn?.querySelector('span');
    if (span) span.textContent = 'Copiar enlace';
  }

  function openModal(painting) {
    if (!modal || !painting) return;
    current = painting;
    open = true;
    zoom = 1;
    tx = 0;
    ty = 0;
    dragPointerId = null;
    activePointers.clear();
    pinchStartDist = 0;
    lastTapTime = 0;

    titleEl.textContent = painting.title ?? '';
    const size = formatPaintingDimensions(painting);
    const parts = [
      painting.author && painting.year ? `${painting.author} · ${painting.year}` : painting.author,
      size,
    ].filter(Boolean);
    metaEl.textContent = parts.join(' · ');
    descEl.textContent = painting.description ?? '';

    errorEl?.classList.add('hidden');
    if (imgEl) {
      imgEl.classList.remove('hidden');
      imgEl.alt = painting.title ?? '';
      imgEl.src = painting.url;
    }

    resetCopyButtonLabel();
    updateFavoriteButton();
    applyTransform();

    document.body.classList.add('inspect-open');
    modal.classList.remove('hidden');
    modal.addEventListener('keydown', trapFocus);
    closeBtn?.focus();
  }

  function close({ skipCallback = false, viaEscape = false } = {}) {
    if (!open || !modal) return;
    open = false;
    dragPointerId = null;
    activePointers.clear();
    pinchStartDist = 0;
    lastTapTime = 0;
    resetCopyButtonLabel();
    modal.classList.add('hidden');
    modal.removeEventListener('keydown', trapFocus);
    document.body.classList.remove('inspect-open');
    current = null;
    if (!skipCallback) onClose?.({ viaEscape });
  }

  function isOpen() {
    return open;
  }

  imgEl?.addEventListener('load', () => {
    errorEl?.classList.add('hidden');
    imgEl.classList.remove('hidden');
  });

  imgEl?.addEventListener('error', () => {
    imgEl.classList.add('hidden');
    errorEl?.classList.remove('hidden');
  });

  stageEl?.addEventListener(
    'wheel',
    (e) => {
      if (!open) return;
      e.preventDefault();
      setZoom(zoom + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
    },
    { passive: false },
  );

  stageEl?.addEventListener('dblclick', (e) => {
    if (!open) return;
    e.preventDefault();
    if (performance.now() - lastDoubleTapAt < 450) return;
    setZoom(zoom > 1.2 ? 1 : 2.5);
  });

  stageEl?.addEventListener('pointerdown', (e) => {
    if (!open) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      stageEl.setPointerCapture(e.pointerId);
    } catch {}

    if (activePointers.size >= 2) {
      dragPointerId = null;
      stageEl.classList.remove('is-dragging');
      lastTapTime = 0;
      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchStartZoom = zoom;
      }
      return;
    }

    if (e.pointerType !== 'mouse') {
      const now = performance.now();
      if (
        now - lastTapTime <= 300 &&
        Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) <= 24
      ) {
        lastTapTime = 0;
        lastDoubleTapAt = now;
        setZoom(zoom > 1.2 ? 1 : 2.5);
        return;
      }
      lastTapTime = now;
      lastTapX = e.clientX;
      lastTapY = e.clientY;
    }

    if (zoom <= 1.01 || dragPointerId !== null) return;
    dragPointerId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    stageEl.classList.add('is-dragging');
  });

  stageEl?.addEventListener('pointermove', (e) => {
    if (!open) return;
    const pt = activePointers.get(e.pointerId);
    if (pt) {
      pt.x = e.clientX;
      pt.y = e.clientY;
    }
    if (activePointers.size >= 2) {
      const pts = [...activePointers.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchStartDist > 10) {
        setZoom(pinchStartZoom * (dist / pinchStartDist));
      }
      return;
    }
    if (e.pointerId !== dragPointerId) return;
    tx += e.clientX - lastX;
    ty += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    applyTransform();
  });

  const endDrag = (e) => {
    activePointers.delete(e.pointerId);
    try {
      if (stageEl?.hasPointerCapture?.(e.pointerId)) {
        stageEl.releasePointerCapture(e.pointerId);
      }
    } catch {}
    if (activePointers.size < 2) {
      pinchStartDist = 0;
    }
    if (e.pointerId === dragPointerId) {
      dragPointerId = null;
      stageEl?.classList.remove('is-dragging');
    }
    if (activePointers.size === 1 && zoom > 1.01 && dragPointerId === null) {
      const [remId, remPt] = [...activePointers.entries()][0];
      dragPointerId = remId;
      lastX = remPt.x;
      lastY = remPt.y;
      stageEl?.classList.add('is-dragging');
    }
  };
  stageEl?.addEventListener('pointerup', endDrag);
  stageEl?.addEventListener('pointercancel', endDrag);
  stageEl?.addEventListener('lostpointercapture', endDrag);

  zoomInBtn?.addEventListener('click', () => setZoom(zoom + ZOOM_STEP));
  zoomOutBtn?.addEventListener('click', () => setZoom(zoom - ZOOM_STEP));
  zoomResetBtn?.addEventListener('click', () => setZoom(1));
  closeBtn?.addEventListener('click', () => close());

  modal?.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  favoriteBtn?.addEventListener('click', () => {
    if (!current?.id) return;
    const active = favorites?.toggle(current.id) ?? false;
    updateFavoriteButton();
    onFavoriteChange?.(active, current);
  });

  copyLinkBtn?.addEventListener('click', async () => {
    if (!current) return;
    await onCopyLink?.(current);
    const span = copyLinkBtn.querySelector('span');
    if (span) {
      span.textContent = '¡Copiado!';
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyTimer = null;
        span.textContent = 'Copiar enlace';
      }, 1600);
    }
  });

  reportBtn?.addEventListener('click', () => {
    const painting = current;
    if (!painting) return;
    close({ skipCallback: true });
    onReport?.(painting);
  });

  return { open: openModal, close, isOpen };
}
