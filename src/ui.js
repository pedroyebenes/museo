import * as THREE from 'three';
import { formatPaintingDimensions } from './paintings.js';
import { prefersReducedMotion } from './deviceUtils.js';

const MAX_VIEW_DISTANCE = 8.5;
const MAX_RAYCAST_DISTANCE = 22;
const FOCUS_INTERVAL_MS = 120;

export function createInfoOverlay({
  favorites,
  onFavoriteChange,
  onReport,
  onInspect,
  onRetry,
  onToggleScale,
  onStepPainting,
  isScaleEnabled,
} = {}) {
  const panel = document.getElementById('info-panel');
  const titleEl = document.getElementById('info-title');
  const authorEl = document.getElementById('info-author');
  const sizeEl = document.getElementById('info-size');
  const provEl = document.getElementById('info-provenance');
  const descEl = document.getElementById('info-description');
  const itemsEl = document.getElementById('info-items');
  const favoriteBtn = document.getElementById('info-favorite');
  const reportBtn = document.getElementById('info-report');
  const inspectBtn = document.getElementById('info-inspect');
  const retryBtn = document.getElementById('info-retry');
  const scaleBtn = document.getElementById('info-scale');
  const prevBtn = document.getElementById('info-prev-painting');
  const nextBtn = document.getElementById('info-next-painting');
  const expandBtn = document.getElementById('info-expand');

  let current = null;
  let currentKind = null;
  let suppressed = false;
  let mobileExpanded = false;

  function applyMobileExpandState() {
    panel.classList.toggle('mobile-expanded', mobileExpanded);
    panel.classList.toggle('mobile-compact', !mobileExpanded);
    if (!mobileExpanded) panel.scrollTop = 0;
    if (expandBtn) {
      expandBtn.setAttribute('aria-expanded', mobileExpanded ? 'true' : 'false');
      expandBtn.textContent = mobileExpanded ? 'Ocultar' : 'Detalles';
    }
  }

  expandBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  expandBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    mobileExpanded = !mobileExpanded;
    applyMobileExpandState();
  });
  panel?.addEventListener('pointerdown', (e) => {
    if (document.body.classList.contains('is-touch')) {
      e.stopPropagation();
    }
  });
  panel?.addEventListener('click', (e) => {
    if (!document.body.classList.contains('is-touch')) return;
    if (e.target.closest('button')) return;
    e.stopPropagation();
    mobileExpanded = !mobileExpanded;
    applyMobileExpandState();
  });

  reportBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    onReport?.();
  });
  reportBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  favoriteBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentKind !== 'painting' || !current?.id) return;
    const active = favorites?.toggle(current.id) ?? false;
    updateFavoriteButton();
    onFavoriteChange?.(active, current);
  });
  favoriteBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  inspectBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentKind !== 'painting' || !current) return;
    onInspect?.(current);
  });
  inspectBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  retryBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentKind !== 'painting' || !current) return;
    onRetry?.(current);
  });
  retryBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  scaleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentKind !== 'painting' || !current) return;
    onToggleScale?.(current);
    updateScaleButton();
  });
  scaleBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  prevBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    onStepPainting?.(-1);
  });
  prevBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  nextBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    onStepPainting?.(1);
  });
  nextBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());

  function updateScaleButton() {
    if (!scaleBtn) return;
    const active = Boolean(isScaleEnabled?.());
    scaleBtn.classList.toggle('active', active);
    scaleBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  function renderCurrent() {
    if (!current) return;
    const data = current;
    const isPainting = currentKind === 'painting';

    titleEl.textContent = data.title;

    const subtitle =
      data.subtitle ?? ([data.author, data.year].filter(Boolean).join(' · ') || null);
    authorEl.textContent = subtitle ?? '';
    authorEl.style.display = subtitle ? '' : 'none';

    const size = formatPaintingDimensions(data);
    const imageStatus = data.imageBroken
      ? `(imagen no disponible${data.imageErrorCode ? `: ${data.imageErrorCode}` : ''})`
      : null;
    const sizeText = [size, imageStatus].filter(Boolean).join('  ');
    sizeEl.textContent = sizeText;
    sizeEl.style.display = sizeText ? '' : 'none';

    if (provEl) {
      const provText = isPainting
        ? [data.collection, data.medium].filter(Boolean).join(' · ')
        : '';
      provEl.textContent = provText;
      provEl.style.display = provText ? '' : 'none';
    }

    descEl.textContent = data.description ?? '';
    descEl.style.display = data.description ? '' : 'none';

    if (itemsEl) {
      if (data.items && data.items.length > 0) {
        itemsEl.innerHTML = '';
        for (const item of data.items) {
          const li = document.createElement('li');
          li.textContent = item;
          itemsEl.appendChild(li);
        }
        itemsEl.classList.remove('hidden');
      } else {
        itemsEl.classList.add('hidden');
      }
    }

    if (isPainting) {
      updateFavoriteButton();
      updateScaleButton();
    }
    favoriteBtn?.classList.toggle('hidden', !isPainting);
    reportBtn?.classList.toggle('hidden', !isPainting);
    inspectBtn?.classList.toggle('hidden', !isPainting);
    retryBtn?.classList.toggle('hidden', !(isPainting && data.imageBroken));
    scaleBtn?.classList.toggle('hidden', !isPainting);
    prevBtn?.classList.toggle('hidden', !isPainting);
    nextBtn?.classList.toggle('hidden', !isPainting);
    expandBtn?.classList.toggle(
      'hidden',
      !isPainting && !data.description && !(data.items && data.items.length > 0),
    );
    applyMobileExpandState();
    panel.classList.remove('hidden');
  }

  function hideDom() {
    mobileExpanded = false;
    applyMobileExpandState();
    authorEl.style.display = '';
    sizeEl.style.display = '';
    if (provEl) provEl.style.display = '';
    descEl.style.display = '';
    if (itemsEl) itemsEl.classList.add('hidden');
    favoriteBtn?.classList.add('hidden');
    reportBtn?.classList.add('hidden');
    inspectBtn?.classList.add('hidden');
    retryBtn?.classList.add('hidden');
    scaleBtn?.classList.add('hidden');
    prevBtn?.classList.add('hidden');
    nextBtn?.classList.add('hidden');
    expandBtn?.classList.add('hidden');
    panel.classList.add('hidden');
  }

  function show(data, { kind } = {}) {
    if (!data) return;
    const resolvedKind =
      kind || (String(data.id || '').startsWith('door:') ? 'door' : 'painting');
    const changed = !current || current.id !== data.id || currentKind !== resolvedKind;
    current = data;
    currentKind = resolvedKind;
    if (changed) {
      mobileExpanded = false;
    }
    if (suppressed || !changed) return;
    renderCurrent();
  }

  function hide() {
    if (!current && panel.classList.contains('hidden')) return;
    current = null;
    currentKind = null;
    hideDom();
  }

  function updateFavoriteButton() {
    if (!favoriteBtn || currentKind !== 'painting' || !current?.id) return;
    const active = favorites?.has(current.id) ?? false;
    favoriteBtn.classList.toggle('active', active);
    favoriteBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    favoriteBtn.setAttribute(
      'aria-label',
      active ? 'Quitar de favoritos' : 'Añadir a favoritos',
    );
  }

  function toggleSuppressed() {
    suppressed = !suppressed;
    if (suppressed) {
      hideDom();
    } else if (current) {
      renderCurrent();
    }
    return suppressed;
  }

  function isSuppressed() {
    return suppressed;
  }

  function getCurrent() {
    return current;
  }

  function getCurrentPainting() {
    return currentKind === 'painting' ? current : null;
  }

  function refresh() {
    if (!current || suppressed) return;
    renderCurrent();
  }

  return {
    show,
    hide,
    toggleSuppressed,
    isSuppressed,
    getCurrent,
    getCurrentPainting,
    refresh,
  };
}

export function createRoomHUD({ onPrevAuthor, onNextAuthor, onReport } = {}) {
  const el = document.getElementById('room-hud');
  const textEl = document.getElementById('room-hud-text');
  const prevBtn = document.getElementById('hud-prev-author');
  const nextBtn = document.getElementById('hud-next-author');
  const bioBtn = document.getElementById('hud-bio-btn');
  const bioCard = document.getElementById('author-bio-card');
  const bioEyebrowEl = document.getElementById('author-bio-eyebrow');
  const bioNameEl = document.getElementById('author-bio-name');
  const bioMetaEl = document.getElementById('author-bio-meta');
  const bioTextEl = document.getElementById('author-bio-text');
  const bioCloseBtn = document.getElementById('author-bio-close');
  const bioReportBtn = document.getElementById('author-bio-report');

  let baseText = '';
  let flashTimer = null;
  let bioAvailable = false;

  function stopEvents(btn, handler) {
    btn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      handler?.();
    });
  }

  stopEvents(prevBtn, onPrevAuthor);
  stopEvents(nextBtn, onNextAuthor);
  stopEvents(bioBtn, () => toggleBio());
  stopEvents(bioCloseBtn, () => closeBio());
  stopEvents(bioReportBtn, () => {
    closeBio();
    onReport?.();
  });
  bioCard?.addEventListener('pointerdown', (e) => {
    if (document.body.classList.contains('is-touch')) {
      e.stopPropagation();
    }
  });

  function setLabel(text) {
    if (textEl) textEl.textContent = text;
    else if (el) el.textContent = text;
  }

  function closeBio() {
    bioCard?.classList.add('hidden');
    bioBtn?.setAttribute('aria-expanded', 'false');
    bioBtn?.classList.remove('active');
  }

  function toggleBio() {
    if (!bioAvailable || !bioCard) return false;
    const willOpen = bioCard.classList.contains('hidden');
    bioCard.classList.toggle('hidden', !willOpen);
    bioBtn?.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    bioBtn?.classList.toggle('active', willOpen);
    return willOpen;
  }

  function setAuthorContext({
    author = null,
    prevAuthor = null,
    nextAuthor = null,
    categoryLabel = '',
    paintingCount = 0,
  } = {}) {
    closeBio();
    const hasNav = Boolean(author && prevAuthor && nextAuthor);
    prevBtn?.classList.toggle('hidden', !hasNav);
    nextBtn?.classList.toggle('hidden', !hasNav);
    if (hasNav) {
      if (prevBtn) {
        prevBtn.title = `Sala anterior: ${prevAuthor.name} (P)`;
        prevBtn.setAttribute('aria-label', `Sala anterior: ${prevAuthor.name}`);
      }
      if (nextBtn) {
        nextBtn.title = `Sala siguiente: ${nextAuthor.name} (N)`;
        nextBtn.setAttribute('aria-label', `Sala siguiente: ${nextAuthor.name}`);
      }
    }

    bioAvailable = Boolean(author?.bio);
    bioBtn?.classList.toggle('hidden', !bioAvailable);
    if (bioBtn) {
      bioBtn.title = author ? `Biografía de ${author.name} (I)` : 'Biografía del autor (I)';
    }
    if (bioAvailable) {
      if (bioEyebrowEl) {
        const eyebrow = [
          categoryLabel,
          paintingCount ? `${paintingCount} ${paintingCount === 1 ? 'obra' : 'obras'}` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        bioEyebrowEl.textContent = eyebrow;
        bioEyebrowEl.style.display = eyebrow ? '' : 'none';
      }
      if (bioNameEl) bioNameEl.textContent = author.fullName || author.name || '';
      if (bioMetaEl) {
        bioMetaEl.textContent = [author.years, author.origin].filter(Boolean).join(' · ');
      }
      if (bioTextEl) bioTextEl.textContent = author.bio || '';
    }
  }

  return {
    set(text) {
      baseText = text;
      if (flashTimer || !el) {
        if (!flashTimer && el) {
          setLabel(text);
          el.classList.remove('hidden');
        }
        return;
      }
      setLabel(text);
      el.classList.remove('hidden');
    },
    flash(text, ms = 1400) {
      if (!el) return;
      if (flashTimer) clearTimeout(flashTimer);
      setLabel(text);
      el.classList.add('toast');
      el.classList.remove('hidden');
      flashTimer = setTimeout(() => {
        flashTimer = null;
        el.classList.remove('toast');
        if (baseText) setLabel(baseText);
      }, ms);
    },
    hide() {
      el?.classList.add('hidden');
      closeBio();
    },
    setAuthorContext,
    toggleBio,
    closeBio,
  };
}

export function createStreamIndicator() {
  const el = document.getElementById('stream-indicator');

  function update(loaded, total) {
    if (!el) return;
    if (!total || loaded >= total) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = `Cargando obras ${loaded}/${total}…`;
    el.classList.remove('hidden');
  }

  function hide() {
    if (!el) return;
    el.classList.add('hidden');
    el.textContent = '';
  }

  return { update, hide };
}

export function createRoomFade() {
  const el = document.getElementById('room-fade');
  let rafId = null;

  function pulse() {
    if (!el || prefersReducedMotion()) return;
    if (rafId !== null) cancelAnimationFrame(rafId);
    el.classList.add('active');
    void el.offsetWidth;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      el.classList.remove('active');
    });
  }

  return { pulse };
}

const FRAME_EMISSIVE_BASE = 0.04;
const FRAME_EMISSIVE_FOCUS = 0.32;
const DOOR_HOVER_PREFETCH_MS = 650;

function maxViewDistanceFor(obj) {
  if (obj?.userData?.painting) {
    const span = obj.userData.maxSpanM ?? 2.0;
    return Math.max(MAX_VIEW_DISTANCE, Math.min(20, span * 1.9 + 2.5));
  }
  return MAX_VIEW_DISTANCE;
}

export function createFocusTracker({ camera, getInteractables, overlay, onDoorHover }) {
  const raycaster = new THREE.Raycaster();
  raycaster.far = MAX_RAYCAST_DISTANCE;
  const center = new THREE.Vector2(0, 0);
  const pointerNdc = new THREE.Vector2();
  let lastCheck = 0;
  let lastCamPos = new THREE.Vector3();
  let lastCamRot = new THREE.Euler();
  let highlighted = null;
  let hoveredAuthorId = null;
  let hoverStartMs = 0;
  let hoverFired = false;

  function pickAtClientPoint(clientX, clientY, { maxDistance = null } = {}) {
    const interactables = getInteractables();
    if (!interactables || interactables.length === 0) return null;
    pointerNdc.set(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1,
    );
    raycaster.setFromCamera(pointerNdc, camera);
    const prevFar = raycaster.far;
    raycaster.far = maxDistance ?? MAX_RAYCAST_DISTANCE;
    try {
      const hits = raycaster.intersectObjects(interactables, true);
      for (const hit of hits) {
        const obj = findInteractable(hit.object);
        const limit = maxDistance ?? maxViewDistanceFor(obj);
        if (!obj || hit.distance > limit) continue;
        const kind = obj.userData.painting ? 'painting' : 'door';
        const data = obj.userData.door ?? obj.userData.painting;
        return {
          kind,
          data,
          destination: obj.userData.destination ?? null,
          object: obj,
        };
      }
      return null;
    } finally {
      raycaster.far = prevFar;
    }
  }

  function pickFloorAtClientPoint(clientX, clientY, floorMesh) {
    if (!floorMesh) return null;
    pointerNdc.set(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1,
    );
    raycaster.setFromCamera(pointerNdc, camera);
    const prevFar = raycaster.far;
    raycaster.far = 80;
    try {
      const hits = raycaster.intersectObject(floorMesh, false);
      return hits[0]?.point ?? null;
    } finally {
      raycaster.far = prevFar;
    }
  }

  function setHighlight(group) {
    if (highlighted === group) return;
    if (highlighted?.parent && highlighted?.userData?.frameMaterial) {
      highlighted.userData.frameMaterial.emissiveIntensity = FRAME_EMISSIVE_BASE;
    }
    highlighted = group;
    if (group?.userData?.frameMaterial) {
      group.userData.frameMaterial.emissiveIntensity = FRAME_EMISSIVE_FOCUS;
    }
  }

  function clearDoorHover() {
    hoveredAuthorId = null;
    hoverStartMs = 0;
    hoverFired = false;
  }

  function shouldUpdate(now) {
    if (now - lastCheck >= FOCUS_INTERVAL_MS) return true;
    const pos = camera.position;
    const rot = camera.rotation;
    return (
      pos.distanceToSquared(lastCamPos) > 0.0025 ||
      Math.abs(rot.y - lastCamRot.y) > 0.008 ||
      Math.abs(rot.x - lastCamRot.x) > 0.008
    );
  }

  function update(now = performance.now()) {
    if (!shouldUpdate(now)) return;
    lastCheck = now;
    lastCamPos.copy(camera.position);
    lastCamRot.copy(camera.rotation);

    const interactables = getInteractables();
    if (!interactables || interactables.length === 0) {
      overlay.hide();
      setHighlight(null);
      clearDoorHover();
      return;
    }
    raycaster.setFromCamera(center, camera);
    const hits = raycaster.intersectObjects(interactables, true);
    for (const hit of hits) {
      const obj = findInteractable(hit.object);
      if (!obj || hit.distance > maxViewDistanceFor(obj)) continue;
      const kind = obj.userData.painting ? 'painting' : 'door';
      const data = obj.userData.door ?? obj.userData.painting;
      overlay.show(data, { kind });
      setHighlight(obj.userData.painting ? obj : null);
      if (kind === 'door' && data?.id?.startsWith('door:author:')) {
        const authorId = data.id.slice('door:author:'.length);
        if (authorId !== hoveredAuthorId) {
          hoveredAuthorId = authorId;
          hoverStartMs = now;
          hoverFired = false;
        } else if (!hoverFired && now - hoverStartMs >= DOOR_HOVER_PREFETCH_MS) {
          hoverFired = true;
          onDoorHover?.(authorId);
        }
      } else {
        clearDoorHover();
      }
      return;
    }
    overlay.hide();
    setHighlight(null);
    clearDoorHover();
  }

  return { update, pickAtClientPoint, pickFloorAtClientPoint };
}

// Returns the topmost ancestor flagged as interactable (the painting/door group),
// not the inner mesh that was hit — so callers get the whole group (and its
// userData.frameMaterial) rather than a leaf canvas/frame mesh.
function findInteractable(node) {
  let n = node;
  let found = null;
  while (n) {
    if (n.userData && (n.userData.painting || n.userData.door)) found = n;
    n = n.parent;
  }
  return found;
}

export function createReportDialog({ onOpen: onOpenHook } = {}) {
  const modal = document.getElementById('report-modal');
  const descEl = document.getElementById('report-description');
  const confirmBtn = document.getElementById('report-confirm');
  const cancelBtn = document.getElementById('report-cancel');

  let pendingUrl = null;
  let onDismiss = null;

  function isOpen() {
    return Boolean(modal && !modal.classList.contains('hidden'));
  }

  function open({ issueTitle, issueBody, description, onClose }) {
    const params = new URLSearchParams({ title: issueTitle, body: issueBody, labels: 'bug' });
    pendingUrl = `https://github.com/pedroyebenes/museo/issues/new?${params}`;
    onDismiss = onClose;
    descEl.textContent = description;
    document.body.classList.add('report-open');
    modal.classList.remove('hidden');
    onOpenHook?.();
    confirmBtn.focus();
  }

  function close({ viaEscape = false } = {}) {
    if (!isOpen()) return;
    modal.classList.add('hidden');
    document.body.classList.remove('report-open');
    pendingUrl = null;
    const cb = onDismiss;
    onDismiss = null;
    cb?.({ viaEscape });
  }

  confirmBtn.addEventListener('click', () => {
    if (pendingUrl) window.open(pendingUrl, '_blank', 'noopener,noreferrer');
    close({ viaEscape: true });
  });

  cancelBtn.addEventListener('click', () => close());

  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  return { open, close, isOpen };
}
