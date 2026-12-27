import { formatPaintingDimensions } from './paintings.js';

const MIN_ZOOM = 1;
const BASE_MAX_ZOOM = 4;
const HIRES_MAX_ZOOM = 6;
const ZOOM_STEP = 0.4;
const HUMAN_CM = 175;

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pickRelatedPaintings(painting, catalogData, limit = 4) {
  if (!painting || !catalogData?.paintingsByAuthor) return [];
  const candidates = [];
  const targetYear = Number(painting.year) || 0;
  for (const list of Object.values(catalogData.paintingsByAuthor)) {
    for (const p of list) {
      if (p.id === painting.id || p.authorId === painting.authorId) continue;
      const sameCat = p.categoryId === painting.categoryId;
      const yearDist = Math.abs((Number(p.year) || 0) - targetYear);
      if (sameCat || yearDist <= 35) {
        candidates.push({ painting: p, score: (sameCat ? 0 : 120) + yearDist });
      }
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  const seenAuthors = new Set();
  const picked = [];
  for (const item of candidates) {
    if (seenAuthors.has(item.painting.authorId)) continue;
    seenAuthors.add(item.painting.authorId);
    picked.push(item.painting);
    if (picked.length >= limit) break;
  }
  return picked;
}

function buildScaleComparisonHtml(painting) {
  const wCm = Number(painting?.dimensions?.width) || 0;
  const hCm = Number(painting?.dimensions?.height) || 0;
  if (wCm <= 0 || hCm <= 0) return '';

  const maxCm = Math.max(hCm, HUMAN_CM, 220);
  const svgH = 48;
  const pxPerCm = (svgH - 8) / maxCm;
  const pH = Math.max(6, Math.round(hCm * pxPerCm));
  const pW = Math.max(4, Math.min(72, Math.round(wCm * pxPerCm)));
  const humH = Math.max(12, Math.round(HUMAN_CM * pxPerCm));
  const baseLine = svgH - 4;
  const svgW = pW + 38;

  return `
    <div class="inspect-scale-ref" title="Comparación aproximada a escala frente a una persona de 1,75 m">
      <svg viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" aria-hidden="true">
        <line x1="2" y1="${baseLine}" x2="${svgW - 2}" y2="${baseLine}" stroke="rgba(199,160,96,0.35)" stroke-width="1"/>
        <circle cx="11" cy="${baseLine - humH + 3}" r="2.6" fill="#c7a060"/>
        <path d="M8 ${baseLine - humH + 7}h6l1 9h-2l-0.5 7h-3l-0.5-7h-2z" fill="rgba(199,160,96,0.75)"/>
        <rect x="26" y="${baseLine - pH}" width="${pW}" height="${pH}" fill="rgba(240,232,214,0.18)" stroke="#c7a060" stroke-width="1.2"/>
      </svg>
      <span>${escapeHtml(`${wCm} × ${hCm} cm`)}<br><small>vs. 1,75 m</small></span>
    </div>
  `;
}

export function createInspectModal({
  catalogData = null,
  favorites,
  onFavoriteChange,
  onReport,
  onCopyLink,
  onOpen,
  onClose,
} = {}) {
  const modal = document.getElementById('inspect-modal');
  const titleEl = document.getElementById('inspect-title');
  const metaEl = document.getElementById('inspect-meta');
  const descEl = document.getElementById('inspect-description');
  const provEl = document.getElementById('inspect-provenance');
  const scaleRefEl = document.getElementById('inspect-scale-ref');
  const relatedEl = document.getElementById('inspect-related');
  const hiresStatusEl = document.getElementById('inspect-hires-status');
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
  let maxZoom = BASE_MAX_ZOOM;
  let tx = 0;
  let ty = 0;
  let dragPointerId = null;
  let lastX = 0;
  let lastY = 0;
  let copyTimer = null;
  let requestId = 0;
  const activePointers = new Map();
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let lastDoubleTapAt = 0;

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
    zoom = Math.max(MIN_ZOOM, Math.min(maxZoom, nextZoom));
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

  function setHiresBadge(text) {
    if (!hiresStatusEl) return;
    if (!text) {
      hiresStatusEl.textContent = '';
      hiresStatusEl.classList.add('hidden');
      return;
    }
    hiresStatusEl.textContent = text;
    hiresStatusEl.classList.remove('hidden');
  }

  function renderProvenance(painting) {
    if (!provEl) return;
    const parts = [];
    if (painting.collection) parts.push(`<span>${escapeHtml(painting.collection)}</span>`);
    if (painting.medium) parts.push(`<span>${escapeHtml(painting.medium)}</span>`);
    if (painting.imageLicense) parts.push(`<span>${escapeHtml(painting.imageLicense)}</span>`);
    if (painting.sourceUrl && /^https:\/\//.test(painting.sourceUrl)) {
      parts.push(
        `<a class="inspect-source-link" href="${escapeHtml(painting.sourceUrl)}" target="_blank" rel="noopener noreferrer">Ver ficha en Wikimedia</a>`,
      );
    }
    if (!parts.length) {
      provEl.innerHTML = '';
      provEl.classList.add('hidden');
      return;
    }
    provEl.innerHTML = parts.join(' <span aria-hidden="true">·</span> ');
    provEl.classList.remove('hidden');
  }

  function renderRelated(painting) {
    if (!relatedEl) return;
    const related = pickRelatedPaintings(painting, catalogData, 4);
    if (!related.length) {
      relatedEl.innerHTML = '';
      relatedEl.classList.add('hidden');
      return;
    }
    relatedEl.innerHTML = `
      <span class="inspect-related-label">Obras relacionadas</span>
      <div class="inspect-related-list">
        ${related
          .map(
            (item) => `
          <button type="button" class="inspect-related-item" data-related-id="${escapeHtml(item.id)}" title="${escapeHtml(`${item.title} — ${item.author} (${item.year})`)}">
            <img src="${escapeHtml(item.url)}" alt="" loading="lazy" decoding="async" crossorigin="anonymous" />
            <span>${escapeHtml(item.title)}</span>
          </button>`,
          )
          .join('')}
      </div>
    `;
    relatedEl.querySelectorAll('[data-related-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextPainting = catalogData?.paintingsById?.[btn.dataset.relatedId];
        if (nextPainting) populate(nextPainting);
      });
    });
    relatedEl.classList.remove('hidden');
  }

  function populate(painting) {
    const myRequest = ++requestId;
    current = painting;
    zoom = 1;
    maxZoom = BASE_MAX_ZOOM;
    tx = 0;
    ty = 0;
    dragPointerId = null;
    activePointers.clear();
    pinchStartDist = 0;
    lastTapTime = 0;

    titleEl.textContent = painting.title ?? '';
    const size = formatPaintingDimensions(painting);
    const parts = [
      painting.author && painting.year
        ? `${painting.author} · ${painting.year}`
        : painting.author,
      size,
    ].filter(Boolean);
    metaEl.textContent = parts.join(' · ');
    descEl.textContent = painting.description ?? '';

    renderProvenance(painting);
    if (scaleRefEl) {
      scaleRefEl.innerHTML = buildScaleComparisonHtml(painting);
      scaleRefEl.classList.toggle('hidden', !scaleRefEl.innerHTML);
    }
    renderRelated(painting);

    errorEl?.classList.add('hidden');
    setHiresBadge('');
    if (imgEl) {
      imgEl.classList.remove('hidden');
      imgEl.crossOrigin = 'anonymous';
      imgEl.alt = painting.title ?? '';
      imgEl.src = painting.url;
    }

    if (painting.inspectUrl && painting.inspectUrl !== painting.url) {
      setHiresBadge('Cargando alta resolución…');
      const hiImg = new Image();
      hiImg.crossOrigin = 'anonymous';
      hiImg.onload = () => {
        if (!open || requestId !== myRequest || !imgEl) return;
        imgEl.src = painting.inspectUrl;
        maxZoom = HIRES_MAX_ZOOM;
        setHiresBadge('Alta resolución');
      };
      hiImg.onerror = () => {
        if (requestId !== myRequest) return;
        setHiresBadge('');
      };
      hiImg.src = painting.inspectUrl;
    }

    resetCopyButtonLabel();
    updateFavoriteButton();
    applyTransform();
  }

  function openModal(painting) {
    if (!modal || !painting) return;
    const wasOpen = open;
    open = true;
    populate(painting);
    if (!wasOpen) {
      document.body.classList.add('inspect-open');
      modal.classList.remove('hidden');
      onOpen?.();
    }
    closeBtn?.focus();
  }

  function close({ skipCallback = false, viaEscape = false } = {}) {
    if (!open || !modal) return;
    open = false;
    requestId += 1;
    dragPointerId = null;
    activePointers.clear();
    pinchStartDist = 0;
    lastTapTime = 0;
    resetCopyButtonLabel();
    setHiresBadge('');
    modal.classList.add('hidden');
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
    const ok = await onCopyLink?.(current);
    const span = copyLinkBtn.querySelector('span');
    if (span && ok === true) {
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
