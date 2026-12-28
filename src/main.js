import {
  createScene,
  applySceneQuality,
  resetSceneEnvironment,
  updateRoomShadowBounds,
  applyRoomLighting,
  applySceneAtmosphere,
  markShadowsDirty,
} from './scene.js';
import {
  ATMOSPHERE_LABELS,
  getAtmosphereMode,
  setAtmosphereMode,
  cycleAtmosphereMode,
  updateAtmosphereTime,
  mixLighting,
} from './atmosphere.js';
import { createPostProcessing } from './postprocessing.js';
import { createPhotoMode } from './photoMode.js';
import {
  getQualityProfile,
  setQualityMode,
  stepDownAutoQuality,
  stepUpAutoQuality,
  getQualityStatusText,
  createAdaptiveQualityMonitor,
} from './qualityProfile.js';
import {
  preloadEssentialModels,
  preloadDecorativeModels,
  applyQualityToModelTemplates,
} from './modelLoader.js';
import { loadCatalogData } from './catalogData.js';
import { initMaterialRenderer } from './proceduralTextureUtils.js';
import {
  getCategoryTheme,
  warmAuthorMaterials,
  applyQualityToAllSharedMaterials,
  needsMaterialRebuild,
} from './materials.js';
import { applyQualityToPaintingTextures } from './textureUtils.js';
import { applyQualityToPaintingSharedMaterials } from './paintings.js';
import { applyQualityToDoorAssets } from './doorAssets.js';
import { isTouchPrimary, prefersReducedMotion } from './deviceUtils.js';
import { createModalManager } from './modalManager.js';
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
import { getRoomYaw, worldToRoom } from './continuous.js';
import { createCatalog } from './catalog.js';
import { createInspectModal } from './inspect.js';
import { createFavoritesStore } from './favorites.js';
import { createTourController } from './tours.js';
import { createMinimap } from './minimap.js';
import { createScaleGuide } from './scaleGuide.js';
import { canOpenReport, buildReportContext } from './report.js';
import {
  buildRoomUrl,
  resolveRoomRoute,
  routeFromRoomInfo,
} from './routes.js';

async function copyTextWithFallback(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback below.
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = Boolean(document.execCommand?.('copy'));
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function updateDocumentTitle(roomInfo) {
  if (!roomInfo || roomInfo.kind === 'hub') {
    document.title = 'Museo Virtual';
    return;
  }
  if (roomInfo.kind === 'category' && roomInfo.category?.label) {
    document.title = `${roomInfo.category.label} — Museo Virtual`;
    return;
  }
  if (roomInfo.kind === 'author' && roomInfo.author?.name) {
    document.title = `${roomInfo.author.name} — Museo Virtual`;
  }
}

function showWebGLFallback(catalogData) {
  const loading = document.getElementById('loading');
  const welcome = document.getElementById('welcome');
  const webglErr = document.getElementById('webgl-error');
  const openCatBtn = document.getElementById('webgl-error-catalog-btn');
  const reloadBtn = document.getElementById('webgl-error-reload-btn');

  loading?.classList.add('hidden');
  welcome?.classList.add('hidden');
  webglErr?.classList.remove('hidden');

  reloadBtn?.addEventListener('click', () => window.location.reload());

  if (!catalogData) {
    if (openCatBtn) openCatBtn.classList.add('hidden');
    return;
  }

  const favorites = createFavoritesStore(window.localStorage, {
    validIds: new Set(Object.keys(catalogData.paintingsById)),
  });
  let inspect = null;
  let catalog = null;
  const modals = createModalManager();

  inspect = createInspectModal({
    catalogData,
    favorites,
    onCopyLink: async (painting) => {
      if (!painting?.id) return false;
      const rel = buildRoomUrl({
        kind: 'author',
        authorId: painting.authorId,
        paintingId: painting.id,
      });
      return copyTextWithFallback(new URL(rel, window.location.origin).href);
    },
    onOpen: () => modals.open('inspect'),
    onClose: () => {
      modals.close('inspect');
      catalog?.open();
    },
  });

  catalog = createCatalog({
    catalog: catalogData,
    favorites,
    onGoToCategory: () => {},
    onGoToRoom: () => {},
    onGoToPainting: (_authorId, paintingId) => {
      const painting = catalogData.paintingsById[paintingId];
      if (painting) inspect.open(painting);
    },
    onStartTour: (tourId) => {
      const firstId = catalogData.toursById?.[tourId]?.stops?.[0]?.paintingId;
      const painting = firstId ? catalogData.paintingsById[firstId] : null;
      if (painting) inspect.open(painting);
    },
    onOpen: () => modals.open('catalog'),
    onClose: () => modals.close('catalog'),
  });

  modals.register('catalog', {
    element: document.getElementById('catalog-panel'),
    isOpen: () => catalog.isOpen(),
    close: (details) => catalog.close(details),
  });
  modals.register('inspect', {
    element: document.getElementById('inspect-modal'),
    isOpen: () => inspect.isOpen(),
    close: (details) => inspect.close(details),
  });

  openCatBtn?.addEventListener('click', () => catalog.open());
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') modals.handleEscape();
  });
}

async function boot() {
  const loading = document.getElementById('loading');
  const welcome = document.getElementById('welcome');

  if (isTouchPrimary()) {
    document.body.classList.add('is-touch');
  }

  let catalogData = null;
  const catalogPromise = loadCatalogData();

  let scene;
  let camera;
  let renderer;
  let postprocessing;
  try {
    ({ scene, camera, renderer } = createScene());
    initMaterialRenderer(renderer);
    applySceneQuality(getQualityProfile());
    postprocessing = createPostProcessing({
      renderer,
      scene,
      camera,
      quality: getQualityProfile(),
      atmosphereMode: getAtmosphereMode(),
    });
  } catch (err) {
    console.error('WebGL no disponible:', err);
    try {
      catalogData = await catalogPromise;
    } catch (catErr) {
      console.error(catErr);
    }
    showWebGLFallback(catalogData);
    return;
  }

  const essentialPromise = preloadEssentialModels((done, total) => {
    if (loading && !loading.classList.contains('hidden')) {
      loading.textContent = `Cargando arquitectura (${done}/${total})…`;
    }
  });

  try {
    catalogData = await catalogPromise;
  } catch (err) {
    if (loading) loading.textContent = 'Error cargando el catálogo';
    console.error(err);
    return;
  }
  await essentialPromise;

  const favorites = createFavoritesStore(window.localStorage, {
    validIds: new Set(Object.keys(catalogData.paintingsById)),
  });

  const scaleGuide = createScaleGuide(scene);
  const hud = createRoomHUD({
    onPrevAuthor: () => navigateWingAuthor(-1),
    onNextAuthor: () => navigateWingAuthor(1),
    onReport: () => requestReport(),
  });
  const streamIndicator = createStreamIndicator();
  const roomFade = createRoomFade();

  const helpModal = document.getElementById('help-modal');
  const helpBtn = document.getElementById('help-btn');
  const mapBtn = document.getElementById('map-btn');
  const fpsBtn = document.getElementById('fps-btn');
  const catalogBtn = document.getElementById('catalog-btn');
  const atmosphereBtn = document.getElementById('atmosphere-btn');
  const atmosphereBtnLabel = document.getElementById('atmosphere-btn-label');
  const photoBtn = document.getElementById('photo-btn');
  const hudToggleBtn = document.getElementById('hud-toggle-btn');
  const hudToggleBtnLabel = document.getElementById('hud-toggle-btn-label');
  let hudHidden = false;

  function setHudHidden(next) {
    hudHidden = Boolean(next);
    document.body.classList.toggle('hud-hidden', hudHidden);
    if (hudHidden) hud.closeBio();
    hudToggleBtn?.setAttribute('aria-pressed', hudHidden ? 'true' : 'false');
    hudToggleBtn?.setAttribute(
      'aria-label',
      hudHidden ? 'Mostrar botones de la interfaz' : 'Ocultar botones de la interfaz',
    );
    hudToggleBtn?.setAttribute(
      'title',
      hudHidden ? 'Mostrar interfaz (U)' : 'Ocultar interfaz (U)',
    );
    if (hudToggleBtnLabel) {
      hudToggleBtnLabel.textContent = hudHidden ? 'Mostrar' : 'Ocultar';
    }
  }

  let catalog = null;
  let inspectModal = null;
  let minimap = null;
  let reportDialog = null;
  let tourController = null;
  let photoMode = null;
  let roomManager;
  let syncRoomUrl = false;
  // Room entered on foot whose URL and title are not set yet, and for how long the visitor
  // has been still since.
  let unannouncedRoom = null;
  let stillTime = 0;
  let lastCameraMatrix = null;
  let hasEntered = false;
  let attractElapsed = 0;
  let attractBasePose = null;
  let attractSavedPose = null;
  let attractMovedCamera = false;
  let photoRestoreFps = false;
  let catalogOpenedFromPlaying = false;
  let restoreFpsAfterModal = false;
  let activeTourPaintingId = null;
  let renderDirty = true;
  let contextLost = false;

  function requestRender() {
    renderDirty = true;
  }

  function renderNow() {
    if (contextLost) return;
    postprocessing.render(0);
    renderDirty = false;
  }

  const overlay = createInfoOverlay({
    favorites,
    onFavoriteChange: (active) =>
      hud.flash(active ? 'Añadido a favoritos' : 'Quitado de favoritos'),
    onReport: () => requestReport(),
    onInspect: (painting) => openInspect(painting),
    onRetry: (painting) => {
      if (roomManager?.retryPainting(painting.id)) {
        hud.flash('Reintentando carga de obra…');
        overlay.refresh();
      }
    },
    onToggleScale: (painting) => {
      const enabled = scaleGuide.toggle(painting, roomManager?.getCurrentRoom());
      requestRender();
      hud.flash(enabled ? 'Referencia humana (1,75 m): visible' : 'Referencia humana: oculta');
    },
    onStepPainting: (delta) => stepTourPainting(delta),
    isScaleEnabled: () => scaleGuide.isEnabled(),
  });

  function isHelpOpen() {
    return Boolean(helpModal && !helpModal.classList.contains('hidden'));
  }

  const modals = createModalManager({
    onBeforeOpen: () => {
      restoreFpsAfterModal = isPointerLocked();
      hud.closeBio();
      overlay.hide();
      suspendControls();
      unlockControls();
    },
    onAfterClose: () => {
      requestRender();
    },
  });

  function anyModalOpen() {
    return modals.anyOpen();
  }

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

  function syncAtmosphereSelectors(mode = getAtmosphereMode()) {
    const label = ATMOSPHERE_LABELS[mode] || 'Día';
    document.querySelectorAll('[data-atmosphere-option]').forEach((btn) => {
      const active = btn.dataset.atmosphereOption === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-atmosphere-status]').forEach((el) => {
      el.textContent = label;
    });
    if (atmosphereBtnLabel) atmosphereBtnLabel.textContent = label;
    photoMode?.syncLightLabel();
  }

  function handleAtmosphereChange(nextMode, { announce = true } = {}) {
    const mode = setAtmosphereMode(nextMode);
    applySceneAtmosphere(mode);
    roomManager?.applyAtmosphere(mode);
    postprocessing.setAtmosphere(mode);
    syncAtmosphereSelectors(mode);
    requestRender();
    if (announce && document.body.classList.contains('playing')) {
      hud.flash(`Ambiente: ${ATMOSPHERE_LABELS[mode] || mode}`, 1800);
    }
    return mode;
  }

  let qualityChanging = false;

  function applyLiveQualityStep(res, direction) {
    const quality = getQualityProfile();
    applySceneQuality(quality);
    applyQualityToPaintingTextures(quality, renderer);
    if (direction === 'up' && res.kind === 'tier' && roomManager && !qualityChanging) {
      qualityChanging = true;
      roomManager
        .rebuildForQuality({ rebuildMaterials: needsMaterialRebuild(quality) })
        .catch((err) => {
          console.warn('Error al reconstruir salas tras recuperar calidad:', err);
        })
        .finally(() => {
          qualityChanging = false;
          postprocessing.applyQuality(getQualityProfile());
          requestRender();
        });
    } else {
      applyQualityToAllSharedMaterials(quality, { forceNeedsUpdate: true });
      applyQualityToPaintingSharedMaterials(quality, renderer);
      applyQualityToDoorAssets(quality, renderer);
      applyQualityToModelTemplates(quality, { forceNeedsUpdate: true });
      roomManager?.applyLiveQuality(quality, {
        forceMaterialUpdate: true,
        dropInactiveRooms: direction === 'down' && res.kind === 'tier',
      });
    }
    postprocessing.applyQuality(quality);
    requestRender();
    syncQualitySelectors(quality);
    if (document.body.classList.contains('playing')) {
      const msg =
        direction === 'up'
          ? res.kind === 'dpr'
            ? 'Resolución 3D restaurada'
            : `Calidad restaurada a ${res.label}`
          : res.kind === 'dpr'
            ? 'Resolución 3D reducida para mantener fluidez'
            : `Calidad ajustada a ${res.label} para mantener fluidez`;
      hud.flash(msg, 2400);
    }
  }

  function performAutoStepDown() {
    const res = stepDownAutoQuality();
    if (!res.stepped) return res;
    applyLiveQualityStep(res, 'down');
    return res;
  }

  function performAutoStepUp() {
    const res = stepUpAutoQuality();
    if (!res.stepped) return res;
    applyLiveQualityStep(res, 'up');
    return res;
  }

  const adaptiveQuality = createAdaptiveQualityMonitor({
    onStepDown: () => performAutoStepDown(),
    onStepUp: () => performAutoStepUp(),
  });

  async function handleManualQualityChange(nextMode) {
    if (qualityChanging) return;
    qualityChanging = true;
    try {
      const { profile: quality, tierChanged } = setQualityMode(nextMode, { persist: true });
      applySceneQuality(quality);
      applyQualityToPaintingTextures(quality, renderer);

      if (tierChanged && roomManager) {
        await roomManager.rebuildForQuality({
          rebuildMaterials: needsMaterialRebuild(quality),
        });
      } else {
        applyQualityToAllSharedMaterials(quality, { forceNeedsUpdate: true });
        applyQualityToPaintingSharedMaterials(quality, renderer);
        applyQualityToDoorAssets(quality, renderer);
        applyQualityToModelTemplates(quality, { forceNeedsUpdate: true });
        roomManager?.applyLiveQuality(quality, { forceMaterialUpdate: true });
      }

      postprocessing.applyQuality(quality);
      adaptiveQuality.reset();
      requestRender();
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
      const route = prefersReducedMotion()
        ? null
        : roomManager.getWalkThrough(picked.destination);
      if (route) {
        const follow = ([pose, ...rest]) =>
          glideToPose({ ...pose, onArrive: rest.length ? () => follow(rest) : null });
        follow(route);
      } else {
        roomManager.enterDestination(picked.destination);
      }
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

  function replaceRoomUrl(route) {
    const url = buildRoomUrl(route);
    const currentUrl =
      window.location.pathname + window.location.search + window.location.hash;
    if (url !== currentUrl) {
      window.history.replaceState(null, '', url);
    }
  }

  function pushRoomUrl(info) {
    if (!syncRoomUrl || info.fromHistory) return;
    const route = routeFromRoomInfo(info);
    const url = buildRoomUrl(route);
    const currentUrl =
      window.location.pathname + window.location.search + window.location.hash;
    if (url !== currentUrl) {
      window.history.pushState(null, '', url);
    }
  }

  function announceRoomToBrowser(info = unannouncedRoom) {
    unannouncedRoom = null;
    if (!info) return;
    updateDocumentTitle(info);
    pushRoomUrl(info);
  }

  /** Changing the URL can hold the next frame for some 80 ms: wait until nothing moves. */
  function announceRoomWhenStill(dt) {
    if (!unannouncedRoom) return;
    camera.updateMatrixWorld();
    lastCameraMatrix ??= camera.matrixWorld.clone();
    stillTime = camera.matrixWorld.equals(lastCameraMatrix) ? stillTime + dt : 0;
    lastCameraMatrix.copy(camera.matrixWorld);
    if (stillTime > 0.25) announceRoomToBrowser();
  }

  async function goToRoute(route, extra = {}) {
    if (route.kind === 'category') {
      await roomManager.loadCategory(route.categoryId, 'initial', extra);
      return;
    }
    if (route.kind === 'author') {
      await roomManager.loadAuthor(
        route.authorId,
        route.paintingId ? { paintingId: route.paintingId } : {},
        extra,
      );
      return;
    }
    await roomManager.loadHub('initial', extra);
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

  function requestReport() {
    if (!document.body.classList.contains('playing')) return;
    if (anyModalOpen()) return;
    const allowed = canOpenReport({
      playing: true,
      catalogOpen: catalog?.isOpen() ?? false,
      overlay,
      roomManager,
    });
    if (!allowed) {
      hud.flash('Enfoca un cuadro o entra en una sala de autor para reportar');
      return;
    }
    const context = buildReportContext({ overlay, roomManager, catalogData });
    if (!context) return;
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
    getFov,
    setFov,
    lockOnClick,
    enterPointerLock,
    exitPointerLock,
    togglePointerLock,
    pause: pauseControls,
    suspend: suspendControls,
    resume: resumeControls,
    unlock: unlockControls,
  } = createControls({
    camera,
    renderer,
    scene,
    onLock: () => {
      if (!hasEntered && attractMovedCamera) {
        if (attractSavedPose) {
          setPose(attractSavedPose);
        } else {
          roomManager?.resetToInitialPose();
        }
        attractSavedPose = null;
        attractBasePose = null;
        attractMovedCamera = false;
      }
      hasEntered = true;
      adaptiveQuality.reset();
      requestRender();
      welcome.classList.add('hidden');
      document.body.classList.add('playing');
      catalogBtn?.classList.remove('hidden');
      atmosphereBtn?.classList.remove('hidden');
      photoBtn?.classList.remove('hidden');
      hudToggleBtn?.classList.remove('hidden');
      mapBtn?.classList.remove('hidden');
      fpsBtn?.classList.remove('hidden');
      helpBtn?.classList.remove('hidden');
      const locked = isPointerLocked();
      fpsBtn?.setAttribute('aria-pressed', locked ? 'true' : 'false');
      fpsBtn?.classList.toggle('active', locked);
    },
    onUnlock: () => {
      if (anyModalOpen()) return;
      photoMode?.close();
      if (hasEntered) {
        const enterBtn = document.getElementById('enter-btn');
        if (enterBtn) enterBtn.textContent = 'Continuar visita';
      }
      welcome.classList.remove('hidden');
      document.body.classList.remove('playing');
      catalogBtn?.classList.add('hidden');
      atmosphereBtn?.classList.add('hidden');
      photoBtn?.classList.add('hidden');
      setHudHidden(false);
      hudToggleBtn?.classList.add('hidden');
      mapBtn?.classList.add('hidden');
      fpsBtn?.classList.add('hidden');
      helpBtn?.classList.add('hidden');
      hud.closeBio();
      overlay.hide();
      requestRender();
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

  syncAtmosphereSelectors();
  document.querySelectorAll('.atmosphere-setting').forEach((group) => {
    group.addEventListener('click', (e) => e.stopPropagation());
  });
  document.querySelectorAll('[data-atmosphere-option]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleAtmosphereChange(btn.dataset.atmosphereOption);
    });
  });

  roomManager = createRoomManager({
    scene,
    camera,
    renderer,
    controls: { setSegments, setPose },
    catalog: catalogData,
    onShadowBounds: (bounds) => updateRoomShadowBounds(bounds),
    onLightingMix: (categoryId, amount) => {
      const from = getCategoryTheme('hub').lighting;
      const to = getCategoryTheme(categoryId).lighting;
      applyRoomLighting(mixLighting(from, to, amount), getAtmosphereMode());
    },
    onCeilingHeight: (height) => setCeilingHeight(height),
    usesHdrPipeline: () => postprocessing.isEnabled(),
    onRoomChanged: (info) => {
      // Walking through an open door must not interrupt the walk itself.
      if (!info.onFoot) cancelAutoMove();
      activeTourPaintingId = info.paintingId ?? null;
      scaleGuide.updateForPainting(null, null);
      setMobileRoomContext({
        kind: info.kind,
        paintingCount: info.paintingCount ?? 0,
        hasExit: info.kind !== 'hub',
      });
      overlay.hide();
      if (!info.onFoot) {
        const themeKey =
          info.kind === 'hub'
            ? 'hub'
            : info.kind === 'category'
              ? info.category.id
              : info.author.category;
        applyRoomLighting(getCategoryTheme(themeKey).lighting, getAtmosphereMode());
      }
      attractSavedPose = null;
      attractBasePose = null;
      attractMovedCamera = false;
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
        const categoryLabel = catalogData.categoriesById[info.author.category]?.label || '';
        hud.setAuthorContext({
          author: info.author,
          prevAuthor,
          nextAuthor,
          categoryLabel,
          paintingCount: info.paintingCount,
        });
      }
      if (info.onFoot) {
        unannouncedRoom = info;
        stillTime = 0;
      } else if (!info.rebuilt) {
        // Rebuilt is the same room as before: its URL is right, or about to be.
        announceRoomToBrowser(info);
      }
      requestRender();
    },
    onRoomSwapped: () => {
      adaptiveQuality.notifyRoomChange();
      roomFade.pulse();
      requestRender();
    },
    onStreamProgress: ({ loaded, total }) => {
      streamIndicator.update(loaded, total);
      requestRender();
    },
    onPaintingStateChange: (painting) => {
      requestRender();
      if (overlay.getCurrentPainting()?.id === painting.id) {
        overlay.refresh();
      }
    },
  });

  const initialRoute = resolveRoomRoute(catalogData);
  await goToRoute(initialRoute);
  replaceRoomUrl(initialRoute);
  syncRoomUrl = true;

  function finishModalResume({ viaEscape = false } = {}) {
    const shouldRestoreFps = restoreFpsAfterModal;
    restoreFpsAfterModal = false;
    resumeControls();
    requestRender();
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

  tourController = createTourController({
    catalogData,
    onGoToStop: async (painting) => {
      if (!document.body.classList.contains('playing')) {
        lockOnClick();
      }
      const state = roomManager.getRoomState();
      if (state.kind === 'author' && state.authorId === painting.authorId) {
        const pose = roomManager.getPaintingViewPose(painting.id);
        if (pose) {
          activeTourPaintingId = painting.id;
          glideToPose(pose);
          return;
        }
      }
      await roomManager.loadAuthor(painting.authorId, { paintingId: painting.id });
    },
    onInspectPainting: (painting) => openInspect(painting),
  });

  reportDialog = createReportDialog({
    onOpen: () => modals.open('report'),
  });

  catalog = createCatalog({
    catalog: catalogData,
    favorites,
    onGoToCategory: (categoryId) => roomManager.loadCategory(categoryId),
    onGoToRoom: (authorId) => roomManager.loadAuthor(authorId),
    onGoToPainting: (authorId, paintingId) =>
      roomManager.loadAuthor(authorId, { paintingId }),
    onStartTour: (tourId) => tourController.start(tourId),
    onOpen: () => modals.open('catalog'),
    onClose: (details) => {
      modals.close('catalog', { skipRestoreFocus: details?.navigated });
      resumeAfterCatalog(details);
    },
  });

  inspectModal = createInspectModal({
    catalogData,
    favorites,
    onFavoriteChange: (active) => {
      hud.flash(active ? 'Añadido a favoritos' : 'Quitado de favoritos');
      overlay.refresh();
    },
    onReport: (painting) => {
      modals.close('inspect', { skipRestoreFocus: true });
      const context = buildReportContext({
        overlay: { getCurrentPainting: () => painting },
        roomManager,
        catalogData,
      });
      if (!context) return;
      hud.flash(context.description, 1800);
      reportDialog.open({
        ...context,
        onClose: (details) => {
          modals.close('report');
          finishModalResume(details);
        },
      });
    },
    onCopyLink: async (painting) => {
      if (!painting?.id) return false;
      const rel = buildRoomUrl({
        kind: 'author',
        authorId: painting.authorId,
        paintingId: painting.id,
      });
      const fullUrl = new URL(rel, window.location.origin).href;
      const ok = await copyTextWithFallback(fullUrl);
      hud.flash(ok ? 'Enlace copiado al portapapeles' : 'No se pudo copiar el enlace');
      return ok;
    },
    onOpen: () => modals.open('inspect'),
    onClose: (details) => {
      modals.close('inspect');
      finishModalResume(details);
    },
  });

  minimap = createMinimap({
    camera,
    roomManager,
    catalogData,
    onWalkToPoint: (pt) => walkToPoint(pt),
    onEnterDestination: (dest) => roomManager.enterDestination(dest),
    onGlideToPainting: (painting) => {
      const pose = roomManager.getPaintingViewPose(painting.id);
      if (pose) {
        activeTourPaintingId = painting.id;
        glideToPose(pose);
      }
    },
    onClose: (details) => {
      modals.close('minimap');
      finishModalResume(details);
    },
  });

  modals.register('catalog', {
    element: document.getElementById('catalog-panel'),
    isOpen: () => catalog.isOpen(),
    close: (details) => catalog.close(details),
  });
  modals.register('inspect', {
    element: document.getElementById('inspect-modal'),
    isOpen: () => inspectModal.isOpen(),
    close: (details) => inspectModal.close(details),
  });
  modals.register('help', {
    element: helpModal,
    isOpen: isHelpOpen,
    close: (details) => closeHelp(details),
  });
  modals.register('report', {
    element: document.getElementById('report-modal'),
    isOpen: () => reportDialog.isOpen(),
    close: (details) => reportDialog.close(details),
  });
  modals.register('minimap', {
    element: document.getElementById('minimap-modal'),
    isOpen: () => minimap.isOpen(),
    close: (details) => minimap.close(details),
  });

  function openInspect(painting = overlay.getCurrentPainting()) {
    if (!document.body.classList.contains('playing')) return;
    if (anyModalOpen() || !painting) return;
    inspectModal.open(painting);
  }

  function openCatalog() {
    if (catalog?.isOpen()) return;
    catalogOpenedFromPlaying = document.body.classList.contains('playing');
    welcome.classList.add('hidden');
    helpModal?.classList.add('hidden');
    catalog.open();
  }

  function resumeAfterCatalog({ navigated = false, viaEscape = false } = {}) {
    if (!navigated && !catalogOpenedFromPlaying) {
      restoreFpsAfterModal = false;
      resumeControls();
      welcome.classList.remove('hidden');
      document.getElementById('enter-btn')?.focus();
      requestRender();
      return;
    }
    finishModalResume({ viaEscape });
  }

  function openReport(context) {
    if (!document.body.classList.contains('playing')) return;
    if (anyModalOpen()) return;
    const reportContext =
      context ?? buildReportContext({ overlay, roomManager, catalogData });
    if (!reportContext) return;
    hud.flash(reportContext.description, 1800);
    reportDialog.open({
      ...reportContext,
      onClose: (details) => {
        modals.close('report');
        finishModalResume(details);
      },
    });
  }

  function openHelp() {
    if (!document.body.classList.contains('playing')) return;
    if (anyModalOpen()) return;
    helpModal?.classList.remove('hidden');
    modals.open('help');
    document.getElementById('help-close')?.focus();
  }

  function closeHelp({ viaEscape = false } = {}) {
    if (!isHelpOpen()) return;
    helpModal.classList.add('hidden');
    modals.close('help');
    finishModalResume({ viaEscape });
  }

  function openMinimap() {
    if (!document.body.classList.contains('playing')) return;
    if (anyModalOpen()) return;
    modals.open('minimap');
    minimap.open();
  }

  photoMode = createPhotoMode({
    camera,
    renderer,
    roomManager,
    overlay,
    getFov,
    setFov,
    getAtmosphereMode,
    onCycleAtmosphere: () => handleAtmosphereChange(cycleAtmosphereMode()),
    onRenderNow: renderNow,
    onOpen: () => {
      hud.closeBio();
      if (!isTouchDevice && isPointerLocked()) {
        photoRestoreFps = true;
        exitPointerLock({ preserveMode: true });
      }
      requestRender();
    },
    onClose: ({ fromUser = false } = {}) => {
      const shouldRestore = photoRestoreFps;
      photoRestoreFps = false;
      requestRender();
      if (
        shouldRestore &&
        fromUser &&
        !isTouchDevice &&
        getControlMode() === 'fps' &&
        !isPointerLocked() &&
        !anyModalOpen() &&
        document.body.classList.contains('playing')
      ) {
        enterPointerLock();
      }
    },
    onFlash: (msg) => hud.flash(msg, 2000),
  });

  catalogBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openCatalog();
  });
  atmosphereBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  atmosphereBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    handleAtmosphereChange(cycleAtmosphereMode());
  });
  photoBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  photoBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!document.body.classList.contains('playing') || anyModalOpen()) return;
    photoMode.toggle();
  });
  hudToggleBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
  hudToggleBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!document.body.classList.contains('playing') || anyModalOpen()) return;
    setHudHidden(!hudHidden);
  });
  mapBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (minimap.isOpen()) minimap.close();
    else openMinimap();
  });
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

  // WebGL context loss/restore recovery
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    hud.flash('Contexto 3D perdido — intentando recuperar…', 5000);
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    resetSceneEnvironment();
    applySceneQuality(getQualityProfile());
    applyQualityToAllSharedMaterials(getQualityProfile(), { forceNeedsUpdate: true });
    applyQualityToPaintingSharedMaterials(getQualityProfile(), renderer);
    applyQualityToDoorAssets(getQualityProfile(), renderer);
    applyQualityToModelTemplates(getQualityProfile(), { forceNeedsUpdate: true });
    postprocessing.dispose();
    postprocessing.applyQuality(getQualityProfile());
    postprocessing.setAtmosphere(getAtmosphereMode());
    roomManager.handleContextRestored();
    markShadowsDirty();
    requestRender();
    hud.flash('Contexto 3D recuperado', 2000);
  });

  loading.classList.add('hidden');
  requestRender();
  welcome.addEventListener('click', (e) => {
    if (e.target.closest('button, a, input, select, textarea, summary, details, label')) {
      return;
    }
    lockOnClick();
  });
  document.querySelectorAll('.welcome-controls-details').forEach((el) => {
    el.addEventListener('click', (e) => e.stopPropagation());
  });
  document.getElementById('enter-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    lockOnClick();
  });
  document.getElementById('welcome-catalog-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openCatalog();
  });

  window.addEventListener('resize', () => {
    const dpr = getQualityProfile().effectivePixelRatio;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    postprocessing.resize(window.innerWidth, window.innerHeight, dpr);
    requestRender();
  });

  window.addEventListener('popstate', () => {
    unannouncedRoom = null;
    goToRoute(resolveRoomRoute(catalogData), { fromHistory: true });
  });

  const NON_TEXT_INPUT_TYPES = new Set([
    'range',
    'checkbox',
    'radio',
    'button',
    'submit',
    'reset',
    'color',
  ]);

  function isTypingTarget(el) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA' || el.isContentEditable) return true;
    if (el.tagName === 'INPUT') {
      const type = String(el.type || 'text').toLowerCase();
      return !NON_TEXT_INPUT_TYPES.has(type);
    }
    return false;
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (photoMode?.isOpen()) {
        photoMode.close();
        return;
      }
      if (modals.handleEscape()) return;
      if (
        document.body.classList.contains('playing') &&
        !anyModalOpen() &&
        !isPointerLocked()
      ) {
        pauseControls();
      }
      return;
    }

    // Never hijack browser shortcuts (Ctrl+F, Ctrl+R, Ctrl+W, Ctrl+P, Cmd+..., Alt+...)
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.code === 'KeyM' && !anyModalOpen() && !isTypingTarget(e.target)) {
      e.preventDefault();
      openCatalog();
      return;
    }
    if (e.code === 'KeyE' && inspectModal.isOpen() && !isTypingTarget(e.target)) {
      e.preventDefault();
      inspectModal.close();
      return;
    }
    if (
      e.code === 'Tab' &&
      document.body.classList.contains('playing') &&
      !isTypingTarget(e.target) &&
      (!anyModalOpen() || minimap.isOpen())
    ) {
      e.preventDefault();
      if (minimap.isOpen()) minimap.close();
      else openMinimap();
      return;
    }
    if (
      e.key === '?' &&
      document.body.classList.contains('playing') &&
      !isTypingTarget(e.target) &&
      (!anyModalOpen() || isHelpOpen())
    ) {
      e.preventDefault();
      if (isHelpOpen()) closeHelp();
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
    } else if (e.code === 'KeyT') {
      e.preventDefault();
      handleAtmosphereChange(cycleAtmosphereMode());
    } else if (e.code === 'KeyO') {
      e.preventDefault();
      photoMode?.toggle();
    } else if (e.code === 'KeyU') {
      e.preventDefault();
      if (!e.repeat) setHudHidden(!hudHidden);
    } else if (e.code === 'KeyH') {
      const suppressed = overlay.toggleSuppressed();
      hud.flash(
        suppressed ? 'Información del cuadro: oculta' : 'Información del cuadro: visible',
      );
    } else if (e.code === 'KeyE') {
      const painting = overlay.getCurrentPainting();
      if (painting) openInspect(painting);
    } else if (e.code === 'KeyZ') {
      const zoomed = toggleZoom();
      hud.flash(zoomed ? 'Zoom activado' : 'Zoom normal');
    } else if (e.code === 'BracketLeft') {
      stepTourPainting(-1);
    } else if (e.code === 'BracketRight') {
      stepTourPainting(1);
    } else if (e.code === 'KeyG') {
      const painting = overlay.getCurrentPainting();
      const enabled = scaleGuide.toggle(painting, roomManager.getCurrentRoom());
      overlay.refresh();
      requestRender();
      hud.flash(enabled ? 'Referencia humana (1,75 m): visible' : 'Referencia humana: oculta');
    } else if (e.code === 'KeyP') {
      navigateWingAuthor(-1);
    } else if (e.code === 'KeyN') {
      navigateWingAuthor(1);
    } else if (e.code === 'KeyI') {
      if (roomManager.getRoomState().kind === 'author') hud.toggleBio();
    } else if (e.code === 'KeyR') {
      requestReport();
    } else if (e.code === 'KeyF') {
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
    stepUp: () => performAutoStepUp(),
    capabilities: () => getQualityProfile().capabilities,
  };

  window.__museoAtmosphere = {
    getMode: () => getAtmosphereMode(),
    setMode: (mode) => handleAtmosphereChange(mode),
    cycle: () => handleAtmosphereChange(cycleAtmosphereMode()),
  };

  window.__museoCamera = {
    getPose: () => {
      const room = roomManager.getCurrentRoom();
      const local = worldToRoom(room, camera.position.x, camera.position.z);
      return {
        position: camera.position.toArray(),
        yaw: camera.rotation.y,
        pitch: camera.rotation.x,
        fov: camera.fov,
        // Author rooms are placed behind their door, in the coordinates of the nave.
        room: room?.group.name ?? null,
        roomPosition: [local.x, camera.position.y, local.z],
        roomYaw: camera.rotation.y - getRoomYaw(room),
      };
    },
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

    if (contextLost) return;

    const isActivelyPlaying =
      document.body.classList.contains('playing') && !anyModalOpen();
    const reducedMotion = prefersReducedMotion();

    const isAttractMode =
      !hasEntered &&
      !anyModalOpen() &&
      welcome &&
      !welcome.classList.contains('hidden') &&
      !reducedMotion;

    if (isAttractMode) {
      if (!attractSavedPose) {
        attractSavedPose = {
          position: camera.position.clone(),
          yaw: camera.rotation.y,
          pitch: camera.rotation.x,
        };
      }
      attractElapsed += dt;
      updateAtmosphereTime(dt);
      const room = roomManager.getCurrentRoom();
      if (room?.kind === 'hub') {
        const angle = attractElapsed * 0.085;
        camera.position.set(
          Math.sin(angle) * 9.2,
          2.6 + Math.sin(attractElapsed * 0.14) * 0.45,
          Math.cos(angle) * 9.2,
        );
        camera.lookAt(0, 2.9, 0);
        attractMovedCamera = true;
      } else if (room) {
        if (!attractBasePose) {
          attractBasePose = {
            position: attractSavedPose.position.clone(),
            yaw: attractSavedPose.yaw,
            pitch: attractSavedPose.pitch,
          };
        }
        setPose({
          position: attractBasePose.position,
          yaw: attractBasePose.yaw + Math.sin(attractElapsed * 0.18) * 0.21,
          pitch: attractBasePose.pitch + Math.sin(attractElapsed * 0.11) * 0.03,
        });
        attractMovedCamera = true;
      }
      roomManager.update(dt);
      postprocessing.render(dt);
      renderDirty = false;
      return;
    }

    if (!isActivelyPlaying) {
      announceRoomToBrowser();
      if (renderDirty) {
        postprocessing.render(0);
        renderDirty = false;
      }
      return;
    }

    const quality = getQualityProfile();
    adaptiveQuality.sample(rawDtMs, {
      active: !roomManager.isTransitioning(),
      isAuto: quality.isAuto,
      autoAdjusted: quality.autoAdjusted,
      currentTier: quality.tier,
      now,
    });

    if (!reducedMotion) {
      updateAtmosphereTime(dt);
    }
    updateControls(dt);
    roomManager.update(dt);
    announceRoomWhenStill(dt);
    if (controlsActive()) {
      focus.update(now);
      if (scaleGuide.isEnabled()) {
        scaleGuide.updateForPainting(
          overlay.getCurrentPainting(),
          roomManager.getCurrentRoom(),
        );
      }
    }

    postprocessing.render(dt);
    renderDirty = false;
  }
  rafId = requestAnimationFrame(loop);

  const scheduleWarm = window.requestIdleCallback || ((fn) => setTimeout(fn, 600));
  scheduleWarm(() => {
    warmAuthorMaterials();
    preloadDecorativeModels();
  });
}

boot();
