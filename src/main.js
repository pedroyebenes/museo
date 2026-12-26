import {
  createScene,
  applySceneQuality,
  updateRoomShadowBounds,
  applyRoomLighting,
} from './scene.js';
import {
  getQualityProfile,
  setQualityMode,
  stepDownAutoQuality,
  getQualityStatusText,
  createAdaptiveQualityMonitor,
} from './qualityProfile.js';
import { preloadCoreModels, applyQualityToModelTemplates } from './modelLoader.js';
import { loadCatalogData } from './catalogData.js';
import { initMaterialRenderer } from './proceduralTextureUtils.js';
import {
  getCategoryTheme,
  warmAuthorMaterials,
  applyQualityToAllSharedMaterials,
  needsMaterialRebuild,
} from './materials.js';
import { applyQualityToPaintingTextures } from './textureUtils.js';
import { createControls } from './controls.js';
import {
  createInfoOverlay,
  createFocusTracker,
  createRoomHUD,
  createStreamIndicator,
  createRoomFade,
  createReportDialog,
} from './ui.js';
import { createRoomManager } from './roomManager.js';
import { createCatalog } from './catalog.js';
import { createInspectModal } from './inspect.js';
import { createFavoritesStore } from './favorites.js';
import { canOpenReport, buildReportContext } from './report.js';
import {
  buildRoomUrl,
  resolveRoomRoute,
  routeFromRoomInfo,
} from './routes.js';

async function boot() {
  const loading = document.getElementById('loading');
  const welcome = document.getElementById('welcome');

  const { scene, camera, renderer } = createScene();
  initMaterialRenderer(renderer);
  applySceneQuality(getQualityProfile());

  if (
    window.matchMedia('(pointer: coarse)').matches ||
    navigator.maxTouchPoints > 0
  ) {
    document.body.classList.add('is-touch');
  }

  let catalogData = null;
  const modelsReadyPromise = preloadCoreModels();
  try {
    catalogData = await loadCatalogData();
  } catch (err) {
    loading.textContent = 'Error cargando el catálogo';
    console.error(err);
    return;
  }
  await modelsReadyPromise;

  const favorites = createFavoritesStore(window.localStorage, {
    validIds: new Set(Object.keys(catalogData.paintingsById)),
  });
  const overlay = createInfoOverlay({
    favorites,
    onFavoriteChange: (active) =>
      hud.flash(active ? 'Añadido a favoritos' : 'Quitado de favoritos'),
    onReport: () => requestReport(),
    onInspect: (painting) => openInspect(painting),
  });
  const hud = createRoomHUD({
    onPrevAuthor: () => navigateWingAuthor(-1),
    onNextAuthor: () => navigateWingAuthor(1),
    onReport: () => requestReport(),
  });
  const streamIndicator = createStreamIndicator();
  const roomFade = createRoomFade();
  const reportDialog = createReportDialog();

  const reportModal = document.getElementById('report-modal');
  const helpModal = document.getElementById('help-modal');
  const helpBtn = document.getElementById('help-btn');
  const fpsBtn = document.getElementById('fps-btn');

  let catalog = null;
  let inspectModal = null;
  let roomManager;
  let syncRoomUrl = false;
  let suppressNextRoomUrlSync = false;
  let hasEntered = false;
  let catalogOpenedFromPlaying = false;
  let restoreFpsAfterModal = false;
  let activeTourPaintingId = null;

  function syncControlModeSelectors(mode) {
    document.querySelectorAll('[data-control-mode-option]').forEach((btn) => {
      const active = btn.dataset.controlModeOption === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncQualitySelectors(profile = getQualityProfile()) {
    const statusText = getQualityStatusText(profile);
    document.querySelectorAll('[data-quality-option]').forEach((btn) => {
      const active = btn.dataset.qualityOption === profile.mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-quality-status]').forEach((el) => {
      el.textContent = statusText;
    });
  }

  let qualityChanging = false;

  function performAutoStepDown() {
    const res = stepDownAutoQuality();
    if (!res.stepped) return res;
    const quality = getQualityProfile();
    applySceneQuality(quality);
    applyQualityToPaintingTextures(quality, renderer);
    applyQualityToAllSharedMaterials(quality, { forceNeedsUpdate: true });
    applyQualityToModelTemplates(quality, { forceNeedsUpdate: true });
    roomManager?.applyLiveQuality(quality, {
      forceMaterialUpdate: true,
      dropInactiveRooms: res.kind === 'tier',
    });
    syncQualitySelectors(quality);
    if (document.body.classList.contains('playing')) {
      const msg =
        res.kind === 'dpr'
          ? 'Resolución 3D reducida para mantener fluidez'
          : `Calidad ajustada a ${res.label} para mantener fluidez`;
      hud.flash(msg, 2400);
    }
    return res;
  }

  const adaptiveQuality = createAdaptiveQualityMonitor({
    onStepDown: () => performAutoStepDown(),
  });

  async function handleManualQualityChange(nextMode) {
    if (qualityChanging) return;
    qualityChanging = true;
    try {
      const { profile: quality, tierChanged } = setQualityMode(nextMode, { persist: true });
      applySceneQuality(quality);
      applyQualityToPaintingTextures(quality, renderer);

      if (tierChanged && roomManager) {
        suppressNextRoomUrlSync = true;
        try {
          await roomManager.rebuildForQuality({
            rebuildMaterials: needsMaterialRebuild(quality),
          });
        } finally {
          suppressNextRoomUrlSync = false;
        }
      } else {
        applyQualityToAllSharedMaterials(quality, { forceNeedsUpdate: true });
        applyQualityToModelTemplates(quality, { forceNeedsUpdate: true });
        roomManager?.applyLiveQuality(quality, { forceMaterialUpdate: true });
      }

      adaptiveQuality.reset();
      syncQualitySelectors(quality);
      if (document.body.classList.contains('playing')) {
        hud.flash(`Calidad gráfica: ${getQualityStatusText(quality)}`, 1800);
      }
      return quality;
    } finally {
      qualityChanging = false;
    }
  }

  function handleScenePointAction(clientX, clientY) {
    if (anyModalOpen() || !document.body.classList.contains('playing')) return;
    hud.closeBio();

    const picked = focus.pickAtClientPoint(clientX, clientY, { maxDistance: 60 });
    if (picked?.kind === 'door' && picked.destination) {
      cancelAutoMove();
      roomManager.enterDestination(picked.destination);
      return;
    }
    if (picked?.kind === 'painting') {
      const pose = roomManager.getPaintingViewPose(picked.data.id);
      if (!pose) {
        openInspect(picked.data);
        return;
      }
      const focused = overlay.getCurrentPainting()?.id === picked.data.id;
      const dist = Math.hypot(
        camera.position.x - pose.position.x,
        camera.position.z - pose.position.z,
      );
      if (focused && dist <= 1.35) {
        openInspect(picked.data);
        return;
      }
      activeTourPaintingId = picked.data.id;
      glideToPose(pose);
      return;
    }

    const floorPoint = focus.pickFloorAtClientPoint(
      clientX,
      clientY,
      roomManager.getFloorMesh(),
    );
    if (floorPoint) {
      walkToPoint({ x: floorPoint.x, z: floorPoint.z });
    }
  }

  function stepTourPainting(delta) {
    const ordered = roomManager.getOrderedPaintings();
    if (!ordered.length) return;
    const refId = overlay.getCurrentPainting()?.id || activeTourPaintingId;
    const curIdx = refId ? ordered.findIndex((entry) => entry.painting.id === refId) : -1;
    const nextIdx =
      curIdx === -1
        ? delta >= 0
          ? 0
          : ordered.length - 1
        : (curIdx + delta + ordered.length) % ordered.length;
    const target = ordered[nextIdx];
    if (!target) return;
    const pose = roomManager.getPaintingViewPose(target.painting.id);
    if (!pose) return;
    activeTourPaintingId = target.painting.id;
    glideToPose(pose);
  }

  function isReportOpen() {
    return Boolean(reportModal && !reportModal.classList.contains('hidden'));
  }

  function helpOpen() {
    return Boolean(helpModal && !helpModal.classList.contains('hidden'));
  }

  function isInspectOpen() {
    return inspectModal?.isOpen?.() ?? false;
  }

  function anyModalOpen() {
    return Boolean(catalog?.isOpen() || isReportOpen() || helpOpen() || isInspectOpen());
  }

  function replaceRoomUrl(route) {
    const url = buildRoomUrl(route);
    const currentUrl =
      window.location.pathname + window.location.search + window.location.hash;
    if (url !== currentUrl) {
      window.history.replaceState(null, '', url);
    }
  }

  function pushRoomUrl(info) {
    if (!syncRoomUrl || suppressNextRoomUrlSync) return;

    const route = routeFromRoomInfo(info);
    const url = buildRoomUrl(route);
    const currentUrl =
      window.location.pathname + window.location.search + window.location.hash;
    if (url !== currentUrl) {
      window.history.pushState(null, '', url);
    }
  }

  async function goToRoute(route) {
    if (route.kind === 'category') {
      await roomManager.loadCategory(route.categoryId);
      return;
    }
    if (route.kind === 'author') {
      await roomManager.loadAuthor(
        route.authorId,
        route.paintingId ? { paintingId: route.paintingId } : {},
      );
      return;
    }
    await roomManager.loadHub('initial');
  }

  function getAuthorNeighbors(authorId) {
    const author = catalogData.authorsById[authorId];
    if (!author) return { prevAuthor: null, nextAuthor: null };
    const list = catalogData.authorsByCategory[author.category] || [];
    if (list.length <= 1) return { prevAuthor: null, nextAuthor: null };
    const idx = list.findIndex((a) => a.id === authorId);
    if (idx === -1) return { prevAuthor: null, nextAuthor: null };
    return {
      prevAuthor: list[(idx - 1 + list.length) % list.length],
      nextAuthor: list[(idx + 1) % list.length],
    };
  }

  function navigateWingAuthor(delta) {
    const { kind, authorId } = roomManager.getRoomState();
    if (kind !== 'author' || !authorId) return;
    const { prevAuthor, nextAuthor } = getAuthorNeighbors(authorId);
    const target = delta < 0 ? prevAuthor : nextAuthor;
    if (!target || target.id === authorId) return;
    roomManager.loadAuthor(target.id);
  }

  function reportAvailable() {
    return canOpenReport({
      playing: document.body.classList.contains('playing'),
      catalogOpen: catalog?.isOpen() ?? false,
      overlay,
      roomManager,
    });
  }

  function requestReport() {
    if (!document.body.classList.contains('playing')) return;
    if (catalog?.isOpen()) return;

    const context = buildReportContext({
      overlay,
      roomManager,
      catalogData,
    });

    if (!context) {
      hud.flash('Enfoca un cuadro o entra en una sala de autor para reportar');
      return;
    }

    openReport(context);
  }

  const {
    update: updateControls,
    isActive: controlsActive,
    isPointerLocked,
    isTouchDevice,
    getControlMode,
    setControlMode,
    setMobileRoomContext,
    walkToPoint,
    glideToPose,
    cancelAutoMove,
    setSegments,
    setPose,
    setCeilingHeight,
    toggleZoom,
    lockOnClick,
    enterPointerLock,
    togglePointerLock,
    pause: pauseControls,
    suspend: suspendControls,
    resume: resumeControls,
    unlock: unlockControls,
    setReportAvailable,
  } = createControls({
    camera,
    renderer,
    scene,
    onLock: () => {
      hasEntered = true;
      adaptiveQuality.reset();
      welcome.classList.add('hidden');
      document.body.classList.add('playing');
      document.getElementById('catalog-btn')?.classList.remove('hidden');
      fpsBtn?.classList.remove('hidden');
      document.getElementById('help-btn')?.classList.remove('hidden');
      const locked = isPointerLocked();
      fpsBtn?.setAttribute('aria-pressed', locked ? 'true' : 'false');
      fpsBtn?.classList.toggle('active', locked);
    },
    onUnlock: () => {
      if (anyModalOpen()) return;
      if (hasEntered) {
        const enterBtn = document.getElementById('enter-btn');
        if (enterBtn) enterBtn.textContent = 'Continuar visita';
      }
      welcome.classList.remove('hidden');
      document.body.classList.remove('playing');
      document.getElementById('catalog-btn')?.classList.add('hidden');
      fpsBtn?.classList.add('hidden');
      document.getElementById('help-btn')?.classList.add('hidden');
      hud.closeBio();
      overlay.hide();
    },
    onPointerLockChange: (locked, { interactive = false } = {}) => {
      fpsBtn?.setAttribute('aria-pressed', locked ? 'true' : 'false');
      fpsBtn?.classList.toggle('active', locked);
      fpsBtn?.setAttribute(
        'title',
        locked ? 'Salir a Modo Libre (Esc o L)' : 'Activar Modo FPS (L)',
      );
      if (locked) {
        hud.flash('Modo FPS · Esc para Modo Libre', 1800);
      } else if (interactive && !anyModalOpen()) {
        hud.flash('Modo Libre · Clic en suelo o cuadro · L para FPS', 1800);
      }
    },
    onCanvasClick: (info) => {
      if (anyModalOpen() || !document.body.classList.contains('playing')) return;
      if (info?.locked) {
        const painting = overlay.getCurrentPainting();
        if (painting) openInspect(painting);
        return;
      }
      handleScenePointAction(info.clientX, info.clientY);
    },
    onToggleInfo: () => {
      const suppressed = overlay.toggleSuppressed();
      hud.flash(
        suppressed ? 'Información del cuadro: oculta' : 'Información del cuadro: visible',
      );
    },
    onTouchTap: ({ clientX, clientY }) => handleScenePointAction(clientX, clientY),
    onModeChange: (mode, { announce = true } = {}) => {
      syncControlModeSelectors(mode);
      if (!isTouchDevice) {
        const fpsActive = mode === 'fps' && isPointerLocked();
        fpsBtn?.setAttribute('aria-pressed', fpsActive ? 'true' : 'false');
        fpsBtn?.classList.toggle('active', fpsActive);
      }
      if (isTouchDevice && announce && document.body.classList.contains('playing')) {
        hud.flash(
          mode === 'free'
            ? 'Modo Libre (1 mano) · Toca el suelo o un cuadro'
            : 'Modo FPS (2 manos) · Stick izquierdo y cámara derecha',
          2000,
        );
      }
    },
    onDockBack: () => {
      const dest = roomManager.getExitDestination();
      if (dest) {
        cancelAutoMove();
        roomManager.enterDestination(dest);
      }
    },
    onDockPrevPainting: () => stepTourPainting(-1),
    onDockNextPainting: () => stepTourPainting(1),
    onOpenCatalog: () => openCatalog(),
  });

  syncControlModeSelectors(getControlMode());
  document.querySelectorAll('.control-mode-switcher').forEach((group) => {
    group.addEventListener('click', (e) => e.stopPropagation());
  });
  document.querySelectorAll('[data-control-mode-option]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setControlMode(btn.dataset.controlModeOption);
    });
  });

  syncQualitySelectors();
  document.querySelectorAll('.quality-setting').forEach((group) => {
    group.addEventListener('click', (e) => e.stopPropagation());
  });
  document.querySelectorAll('[data-quality-option]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleManualQualityChange(btn.dataset.qualityOption);
    });
  });

  roomManager = createRoomManager({
    scene,
    camera,
    renderer,
    controls: { setSegments, setPose },
    catalog: catalogData,
    onRoomBounds: (dims) => {
      updateRoomShadowBounds(dims);
      setCeilingHeight(dims?.ceilingHeight ?? dims?.height);
    },
    onRoomChanged: (info) => {
      cancelAutoMove();
      activeTourPaintingId = info.paintingId ?? null;
      setMobileRoomContext({
        kind: info.kind,
        paintingCount: info.paintingCount ?? 0,
        hasExit: info.kind !== 'hub',
      });
      overlay.hide();
      const themeKey =
        info.kind === 'hub'
          ? 'hub'
          : info.kind === 'category'
            ? info.category.id
            : info.author.category;
      applyRoomLighting(getCategoryTheme(themeKey).lighting);
      if (info.kind === 'hub') {
        hud.set(`Gran Atrio — ${info.total} categorías`);
        hud.setAuthorContext();
        streamIndicator.hide();
      } else if (info.kind === 'category') {
        hud.set(`${info.category.label} — ${info.authorCount} autores`);
        hud.setAuthorContext();
        streamIndicator.hide();
      } else {
        hud.set(`${info.author.name} (${info.paintingCount} obras)`);
        const { prevAuthor, nextAuthor } = getAuthorNeighbors(info.author.id);
        hud.setAuthorContext({ author: info.author, prevAuthor, nextAuthor });
      }
      pushRoomUrl(info);
    },
    onRoomSwapped: () => {
      adaptiveQuality.notifyRoomChange();
      roomFade.pulse();
    },
    onStreamProgress: ({ loaded, total }) => streamIndicator.update(loaded, total),
    onPaintingStateChange: (painting) => {
      if (overlay.getCurrentPainting()?.id === painting.id) {
        overlay.refresh();
      }
    },
  });

  const initialRoute = resolveRoomRoute(catalogData);
  await goToRoute(initialRoute);
  replaceRoomUrl(initialRoute);
  syncRoomUrl = true;

  catalog = createCatalog({
    catalog: catalogData,
    favorites,
    onGoToCategory: (categoryId) => roomManager.loadCategory(categoryId),
    onGoToRoom: (authorId) => roomManager.loadAuthor(authorId),
    onGoToPainting: (authorId, paintingId) =>
      roomManager.loadAuthor(authorId, { paintingId }),
    onClose: (details) => resumeAfterCatalog(details),
  });

  inspectModal = createInspectModal({
    favorites,
    onFavoriteChange: (active) => {
      hud.flash(active ? 'Añadido a favoritos' : 'Quitado de favoritos');
      overlay.refresh();
    },
    onReport: (painting) => {
      const context = buildReportContext({
        overlay: { getCurrentPainting: () => painting },
        roomManager,
        catalogData,
      });
      if (!context) return;
      hud.flash(context.description, 1800);
      reportDialog.open({ ...context, onClose: resumeAfterReport });
    },
    onCopyLink: async (painting) => {
      if (!painting?.id) return;
      const rel = buildRoomUrl({
        kind: 'author',
        authorId: painting.authorId,
        paintingId: painting.id,
      });
      const fullUrl = new URL(rel, window.location.origin).href;
      try {
        await navigator.clipboard?.writeText(fullUrl);
        hud.flash('Enlace copiado al portapapeles');
      } catch {
        hud.flash('No se pudo copiar el enlace');
      }
    },
    onClose: (details) => finishModalResume(details),
  });

  function finishModalResume({ viaEscape = false } = {}) {
    const shouldRestoreFps = restoreFpsAfterModal;
    restoreFpsAfterModal = false;
    resumeControls();
    if (!controlsActive()) {
      lockOnClick();
      return;
    }
    if (!isTouchDevice) {
      if (viaEscape) {
        if (shouldRestoreFps || isPointerLocked()) {
          setControlMode('free', { announce: false, applyLock: false });
        }
        return;
      }
      if (getControlMode() === 'fps' && !isPointerLocked()) {
        enterPointerLock();
      }
    }
  }

  function openInspect(painting = overlay.getCurrentPainting()) {
    if (!document.body.classList.contains('playing')) return;
    if (anyModalOpen() || !painting) return;
    restoreFpsAfterModal = isPointerLocked();
    overlay.hide();
    hud.closeBio();
    suspendControls();
    unlockControls();
    inspectModal.open(painting);
  }

  const catalogBtn = document.getElementById('catalog-btn');

  function isTypingTarget(el) {
    return Boolean(
      el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.isContentEditable),
    );
  }

  function openCatalog() {
    if (catalog?.isOpen()) return;
    catalogOpenedFromPlaying = document.body.classList.contains('playing');
    restoreFpsAfterModal = isPointerLocked();
    welcome.classList.add('hidden');
    helpModal?.classList.add('hidden');
    hud.closeBio();
    overlay.hide();
    suspendControls();
    unlockControls();
    catalog.open();
  }

  function resumeAfterCatalog({ navigated = false, viaEscape = false } = {}) {
    if (!navigated && !catalogOpenedFromPlaying) {
      restoreFpsAfterModal = false;
      resumeControls();
      welcome.classList.remove('hidden');
      document.getElementById('enter-btn')?.focus();
      return;
    }
    finishModalResume({ viaEscape });
  }

  function resumeAfterReport(details) {
    finishModalResume(details);
  }

  function openReport(context) {
    if (!document.body.classList.contains('playing')) return;
    if (anyModalOpen()) return;

    const reportContext =
      context ??
      buildReportContext({
        overlay,
        roomManager,
        catalogData,
      });

    if (!reportContext) return;

    restoreFpsAfterModal = isPointerLocked();
    hud.flash(reportContext.description, 1800);
    hud.closeBio();
    overlay.hide();
    suspendControls();
    unlockControls();
    reportDialog.open({ ...reportContext, onClose: resumeAfterReport });
  }

  catalogBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openCatalog();
  });

  function openHelp() {
    if (!document.body.classList.contains('playing')) return;
    if (anyModalOpen()) return;
    restoreFpsAfterModal = isPointerLocked();
    hud.closeBio();
    overlay.hide();
    suspendControls();
    unlockControls();
    helpModal?.classList.remove('hidden');
    document.getElementById('help-close')?.focus();
  }

  function closeHelp({ viaEscape = false } = {}) {
    if (!helpOpen()) return;
    helpModal.classList.add('hidden');
    finishModalResume({ viaEscape });
  }

  fpsBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  fpsBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePointerLock();
  });

  helpBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openHelp();
  });
  document.getElementById('help-close')?.addEventListener('click', () => closeHelp());
  helpModal?.addEventListener('click', (e) => {
    if (e.target === helpModal) closeHelp();
  });

  const focus = createFocusTracker({
    camera,
    overlay,
    getInteractables: () => roomManager.getInteractables(),
    onDoorHover: (authorId) => roomManager.prefetchAuthor(authorId),
  });

  loading.classList.add('hidden');
  welcome.addEventListener('click', lockOnClick);
  document.getElementById('enter-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    lockOnClick();
  });
  document.getElementById('welcome-catalog-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openCatalog();
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(getQualityProfile().effectivePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  window.addEventListener('popstate', async () => {
    const route = resolveRoomRoute(catalogData);
    suppressNextRoomUrlSync = true;
    try {
      await goToRoute(route);
    } finally {
      suppressNextRoomUrlSync = false;
    }
  });

  window.addEventListener('keydown', (e) => {
    if (
      e.code === 'KeyM' &&
      !catalog?.isOpen() &&
      !isReportOpen() &&
      !isInspectOpen() &&
      !isTypingTarget(e.target)
    ) {
      e.preventDefault();
      openCatalog();
      return;
    }
    if (e.code === 'Escape' && isInspectOpen()) {
      inspectModal.close({ viaEscape: true });
      return;
    }
    if (e.code === 'KeyE' && isInspectOpen() && !isTypingTarget(e.target)) {
      e.preventDefault();
      inspectModal.close();
      return;
    }
    if (e.code === 'Escape' && helpOpen()) {
      closeHelp({ viaEscape: true });
      return;
    }
    if (e.code === 'Escape' && catalog?.isOpen()) {
      catalog.close({ viaEscape: true });
      return;
    }
    if (
      e.code === 'Escape' &&
      document.body.classList.contains('playing') &&
      !anyModalOpen() &&
      !isPointerLocked()
    ) {
      pauseControls();
      return;
    }
    if (
      e.key === '?' &&
      document.body.classList.contains('playing') &&
      !isTypingTarget(e.target) &&
      !isReportOpen() &&
      !isInspectOpen() &&
      !catalog?.isOpen()
    ) {
      e.preventDefault();
      if (helpOpen()) closeHelp();
      else openHelp();
      return;
    }
    if (
      !document.body.classList.contains('playing') ||
      anyModalOpen() ||
      isTypingTarget(e.target)
    ) {
      return;
    }
    if (e.code === 'KeyL') {
      e.preventDefault();
      togglePointerLock();
    }
    if (e.code === 'KeyH') {
      const suppressed = overlay.toggleSuppressed();
      hud.flash(
        suppressed ? 'Información del cuadro: oculta' : 'Información del cuadro: visible',
      );
    }
    if (e.code === 'KeyE') {
      const painting = overlay.getCurrentPainting();
      if (painting) openInspect(painting);
    }
    if (e.code === 'KeyZ') {
      const zoomed = toggleZoom();
      hud.flash(zoomed ? 'Zoom activado' : 'Zoom normal');
    }
    if (e.code === 'KeyP') {
      navigateWingAuthor(-1);
    }
    if (e.code === 'KeyN') {
      navigateWingAuthor(1);
    }
    if (e.code === 'KeyI') {
      if (roomManager.getRoomState().kind === 'author') hud.toggleBio();
    }
    if (e.code === 'KeyR') {
      requestReport();
    }
    if (e.code === 'KeyF') {
      const painting = overlay.getCurrentPainting();
      if (!painting?.id) return;
      const active = favorites.toggle(painting.id);
      hud.flash(active ? 'Añadido a favoritos' : 'Quitado de favoritos');
      overlay.refresh();
    }
  });

  let last = performance.now();
  let rafId = null;
  let visible = document.visibilityState !== 'hidden';

  document.addEventListener('visibilitychange', () => {
    visible = document.visibilityState !== 'hidden';
    if (visible) {
      adaptiveQuality.reset();
      if (rafId === null) {
        last = performance.now();
        rafId = requestAnimationFrame(loop);
      }
    }
  });

  window.__museoQuality = {
    getProfile: () => getQualityProfile(),
    setMode: (mode) => handleManualQualityChange(mode),
    stepDown: () => performAutoStepDown(),
    capabilities: () => getQualityProfile().capabilities,
  };

  function loop(now) {
    if (!visible) {
      rafId = null;
      return;
    }
    rafId = requestAnimationFrame(loop);

    const rawDtMs = now - last;
    const dt = Math.min(0.05, rawDtMs / 1000);
    last = now;

    const quality = getQualityProfile();
    adaptiveQuality.sample(rawDtMs, {
      active:
        document.body.classList.contains('playing') &&
        !anyModalOpen() &&
        !roomManager.isTransitioning(),
      isAuto: quality.isAuto,
      currentTier: quality.tier,
      now,
    });

    updateControls(dt);
    roomManager.update(dt);
    if (controlsActive()) {
      focus.update(now);
      setReportAvailable(reportAvailable());
    }

    renderer.render(scene, camera);
  }
  rafId = requestAnimationFrame(loop);

  const scheduleWarm = window.requestIdleCallback || ((fn) => setTimeout(fn, 1200));
  scheduleWarm(() => warmAuthorMaterials());
}

boot();
