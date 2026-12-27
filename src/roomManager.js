import {
  buildAuthorRoom,
  computePaintingViewPose,
  getOrderedPaintingEntries,
} from './museum.js';
import { buildHub } from './hub.js';
import { buildCategoryGallery } from './galleryHall.js';
import {
  placePaintingsProgressive,
  applyQualityToPaintingSharedMaterials,
  applyAtmosphereToPaintingSharedMaterials,
} from './paintings.js';
import { updateDoorControllers, applyQualityToDoorAssets } from './doorAssets.js';
import { markShadowsDirty } from './scene.js';
import { getQualityProfile } from './qualityProfile.js';
import {
  applyQualityToMaterial,
  applyAtmosphereToRoomMaterials,
  invalidateSharedMaterials,
} from './materials.js';
import { applyAtmosphereToProps } from './museumProps.js';
import { getAtmosphereMode, syncAtmosphereUniforms } from './atmosphere.js';
import { prefersReducedMotion } from './deviceUtils.js';
import { preloadCoreModels, applyQualityToModelTemplates } from './modelLoader.js';
import {
  retainTextures,
  releaseTextures,
  loadPaintingTexture,
  getCachedTexture,
} from './textureUtils.js';

// Author rooms hold many painting meshes, so the cache that makes revisits instant is
// bounded by the active quality profile; least-recently-used rooms beyond this are
// disposed. Hub/category rooms are few and cheap, so they stay cached for the session.

export function createRoomManager({
  scene,
  camera,
  controls,
  renderer,
  catalog,
  onRoomChanged,
  onRoomBounds,
  onRoomSwapped,
  onStreamProgress,
  onPaintingStateChange,
}) {
  let currentRoom = null;
  let currentCachedAuthor = null;
  let currentKind = null;
  let currentCategoryId = null;
  let currentAuthorId = null;
  let interactables = [];
  let transitioning = false;
  let pendingNav = null;
  let triggerCooldown = 0;

  function drainPendingNav() {
    if (transitioning || !pendingNav) return;
    const next = pendingNav;
    pendingNav = null;
    return next();
  }

  const hubCache = { room: null, interactables: [] };
  const categoryCache = new Map();
  const authorCache = new Map();
  const prefetchedAuthors = new Set();

  async function loadHub(spawnKey = 'initial') {
    if (transitioning) {
      pendingNav = () => loadHub(spawnKey);
      return;
    }
    transitioning = true;
    try {
      if (!hubCache.room) {
        hubCache.room = buildHub(scene, {
          id: 'hub',
          items: catalog.categories.map((category) => {
            const catAuthors = catalog.authorsByCategory[category.id] || [];
            return {
              id: category.id,
              label: category.label,
              subtitle: `${catAuthors.length} ${catAuthors.length === 1 ? 'artista' : 'artistas'}`,
              colorKey: category.id,
              destination: { kind: 'category', categoryId: category.id },
              doorInfo: {
                id: `door:category:${category.id}`,
                title: category.label,
                subtitle: `${catAuthors.length} ${catAuthors.length === 1 ? 'artista' : 'artistas'}`,
                description: category.description ?? null,
                items: catAuthors.map((a) => a.name),
              },
            };
          }),
        });
        scene.remove(hubCache.room.group);
        hubCache.interactables = hubCache.room.doorInteractables || [];
      }
      swapRoom(hubCache.room, hubCache.interactables, null);
      currentKind = 'hub';
      currentCategoryId = null;
      currentAuthorId = null;
      placeAtSpawn(spawnKey, hubCache.room);
      onStreamProgress?.({ loaded: 0, total: 0, authorId: null });
      announce({ kind: 'hub', author: null });
    } finally {
      transitioning = false;
      drainPendingNav();
    }
  }

  async function loadCategory(categoryId, spawnKey = 'initial') {
    if (transitioning) {
      pendingNav = () => loadCategory(categoryId, spawnKey);
      return;
    }
    const category = catalog.categoriesById[categoryId];
    if (!category) return;
    const authors = catalog.authorsByCategory[categoryId] || [];

    transitioning = true;
    try {
      let cached = categoryCache.get(categoryId);
      if (!cached) {
        const paintCountsByAuthor = Object.fromEntries(
          authors.map((a) => [a.id, (catalog.paintingsByAuthor[a.id] || []).length]),
        );
        const room = buildCategoryGallery(scene, {
          category,
          authors,
          paintCountsByAuthor,
        });
        scene.remove(room.group);
        cached = { room, interactables: room.doorInteractables || [] };
        categoryCache.set(categoryId, cached);
      }
      swapRoom(cached.room, cached.interactables, null);
      currentKind = 'category';
      currentCategoryId = categoryId;
      currentAuthorId = null;
      placeAtSpawn(spawnKey, cached.room);
      onStreamProgress?.({ loaded: 0, total: 0, authorId: null });
      announce({
        kind: 'category',
        category,
        authorCount: authors.length,
      });
    } finally {
      transitioning = false;
      drainPendingNav();
    }
  }

  function resolveAuthorSpawnKey(options) {
    if (typeof options === 'string') return options;
    if (options?.paintingId) return `atPainting:${options.paintingId}`;
    return 'fromCategory';
  }

  async function loadAuthor(authorId, options = {}) {
    if (transitioning) {
      pendingNav = () => loadAuthor(authorId, options);
      return;
    }
    const author = catalog.authorsById[authorId];
    if (!author) return;

    transitioning = true;
    const spawnKey = resolveAuthorSpawnKey(options);
    const priorityPaintingId =
      typeof options === 'object' ? options?.paintingId ?? null : null;
    const category = catalog.categoriesById[author.category];
    const paintings = catalog.paintingsByAuthor[author.id] || [];

    try {
      let cached = authorCache.get(author.id);
      if (!cached) {
        const categoryAuthors = catalog.authorsByCategory[author.category] || [];
        const exitDoorInfo = category
          ? {
              id: `door:category:${category.id}`,
              title: category.label,
              subtitle: `${categoryAuthors.length} ${categoryAuthors.length === 1 ? 'artista' : 'artistas'}`,
              description: category.description ?? null,
              items: categoryAuthors.map((a) => a.name),
            }
          : null;

        const room = buildAuthorRoom(scene, {
          author: author.name,
          authorId: author.id,
          categoryId: author.category,
          categoryLabel: category?.label || 'Categoría',
          paintings,
          bio: author,
          exitDoorInfo,
        });
        scene.remove(room.group);

        const entry = {
          room,
          interactables: [],
          urls: paintings.map((p) => p.url),
          streamer: null,
          disposed: false,
        };

        const streamer = placePaintingsProgressive(
          room.group,
          room.slots,
          paintings,
          {
            renderer,
            priorityPaintingId,
            onProgress: (loaded, total) => {
              if (currentAuthorId === author.id && !entry.disposed) {
                onStreamProgress?.({ loaded, total, authorId: author.id });
              }
            },
            onPaintingReady: (p) => {
              if (currentAuthorId === author.id && !entry.disposed) {
                onPaintingStateChange?.(p);
              }
            },
            onPaintingError: (p) => {
              if (currentAuthorId === author.id && !entry.disposed) {
                onPaintingStateChange?.(p);
              }
            },
            onReplaceInteractable: (oldGroup, newGroup) => {
              const idx = entry.interactables.indexOf(oldGroup);
              if (idx !== -1) entry.interactables[idx] = newGroup;
            },
          },
        );

        entry.streamer = streamer;
        entry.interactables = [
          ...streamer.interactables,
          ...(room.doorInteractables || []),
        ];
        retainTextures(entry.urls);
        cached = entry;
        authorCache.set(author.id, cached);
      } else {
        authorCache.delete(author.id);
        authorCache.set(author.id, cached);
      }

      swapRoom(cached.room, cached.interactables, cached);
      currentKind = 'author';
      currentCategoryId = author.category;
      currentAuthorId = author.id;
      placeAtSpawn(spawnKey, cached.room);
      enforceAuthorCacheLimit();

      cached.streamer.retryFailed();
      cached.streamer.refreshQualityTextures?.(getQualityProfile().maxTextureSize);
      const loadedNow = cached.streamer.getLoadedCount();
      const totalNow = cached.streamer.total;
      onStreamProgress?.({ loaded: loadedNow, total: totalNow, authorId: author.id });
      cached.streamer.resume(priorityPaintingId);

      announce({
        kind: 'author',
        author,
        paintingCount: paintings.length,
        paintingId: priorityPaintingId,
      });
    } finally {
      transitioning = false;
      drainPendingNav();
    }
  }

  async function prefetchAuthor(authorId) {
    if (!authorId || authorCache.has(authorId) || prefetchedAuthors.has(authorId)) return;
    const paintings = catalog.paintingsByAuthor[authorId] || [];
    if (paintings.length === 0) return;
    prefetchedAuthors.add(authorId);

    for (const p of paintings.slice(0, 2)) {
      if (getCachedTexture(p.url)) continue;
      try {
        await loadPaintingTexture(p.url, renderer);
      } catch {
        // Ignore prefetch errors; real room entry manages retries and placeholders.
      }
    }
  }

  function swapRoom(room, newInteractables, cachedAuthor = null) {
    if (currentCachedAuthor && currentCachedAuthor !== cachedAuthor) {
      currentCachedAuthor.streamer?.pause();
    }
    if (currentRoom?.group) {
      scene.remove(currentRoom.group);
    }
    currentRoom = room;
    currentCachedAuthor = cachedAuthor;
    interactables = newInteractables;
    for (const c of room.doorControllers || []) c.reset();
    scene.add(room.group);
    if (renderer && !room._shadersCompiled) {
      renderer.compile(scene, camera);
      room._shadersCompiled = true;
    }
    markShadowsDirty();
    controls.setSegments(room.segments);
    onRoomBounds?.(room.dimensions);
    triggerCooldown = 0.5;
    onRoomSwapped?.(room);
  }

  function enforceAuthorCacheLimit(maxRooms = getQualityProfile().maxAuthorRooms) {
    if (authorCache.size <= maxRooms) return;
    for (const id of [...authorCache.keys()]) {
      if (authorCache.size <= maxRooms) break;
      if (id === currentAuthorId) continue;
      const cached = authorCache.get(id);
      authorCache.delete(id);
      disposeRoom(cached);
    }
  }

  function applyQualityToRoomGroup(group, quality, forceMaterialUpdate) {
    if (!group) return;
    const seenMats = new Set();
    group.traverse((obj) => {
      const feature = obj.userData?.qualityFeature;
      if (feature === 'volumetricBeam') {
        obj.visible = Boolean(quality.enableVolumetricBeam);
      } else if (feature === 'wallWash') {
        obj.visible = Boolean(quality.enableWallWash);
      } else if (feature === 'secondaryDecor') {
        obj.visible = Boolean(quality.enableSecondaryDecor);
      } else if (feature === 'floorReflection') {
        obj.visible = Boolean(quality.enableFloorReflections);
      } else if (feature === 'dustMotes') {
        obj.visible = Boolean(quality.enableDustMotes);
      }
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || seenMats.has(mat)) continue;
        seenMats.add(mat);
        applyQualityToMaterial(mat, quality, renderer, {
          forceNeedsUpdate: forceMaterialUpdate,
        });
      }
    });
  }

  function applyLiveQuality(
    quality = getQualityProfile(),
    { forceMaterialUpdate = false, dropInactiveRooms = false } = {},
  ) {
    if (dropInactiveRooms) {
      if (hubCache.room && hubCache.room !== currentRoom) {
        disposeRoom({ room: hubCache.room });
        hubCache.room = null;
        hubCache.interactables = [];
      }
      for (const [id, entry] of [...categoryCache.entries()]) {
        if (entry.room === currentRoom) continue;
        categoryCache.delete(id);
        disposeRoom(entry);
      }
      for (const [id, entry] of [...authorCache.entries()]) {
        if (entry.room === currentRoom) continue;
        authorCache.delete(id);
        disposeRoom(entry);
      }
    }

    if (hubCache.room) {
      applyQualityToRoomGroup(hubCache.room.group, quality, forceMaterialUpdate);
    }
    for (const entry of categoryCache.values()) {
      applyQualityToRoomGroup(entry.room?.group, quality, forceMaterialUpdate);
    }
    for (const entry of authorCache.values()) {
      applyQualityToRoomGroup(entry.room?.group, quality, forceMaterialUpdate);
    }

    applyQualityToPaintingSharedMaterials(quality, renderer);
    applyQualityToDoorAssets(quality, renderer);
    currentCachedAuthor?.streamer?.refreshQualityTextures?.(quality.maxTextureSize);

    enforceAuthorCacheLimit(quality.maxAuthorRooms);
    if (quality.shadows) markShadowsDirty();
  }

  async function rebuildForQuality({ rebuildMaterials = false } = {}) {
    if (transitioning || !currentRoom) return;
    const savedKind = currentKind;
    const savedCategoryId = currentCategoryId;
    const savedAuthorId = currentAuthorId;
    const savedPose = {
      position: camera.position.clone(),
      yaw: camera.rotation.y,
      pitch: camera.rotation.x,
    };

    if (currentCachedAuthor) {
      currentCachedAuthor.streamer?.pause();
    }
    if (currentRoom.group) {
      scene.remove(currentRoom.group);
    }
    if (hubCache.room) {
      disposeRoom({ room: hubCache.room });
      hubCache.room = null;
      hubCache.interactables = [];
    }
    for (const entry of categoryCache.values()) {
      disposeRoom(entry);
    }
    categoryCache.clear();
    for (const entry of authorCache.values()) {
      disposeRoom(entry);
    }
    authorCache.clear();

    currentRoom = null;
    currentCachedAuthor = null;
    interactables = [];

    if (rebuildMaterials) {
      invalidateSharedMaterials();
    }

    await preloadCoreModels();
    applyQualityToModelTemplates(getQualityProfile(), { forceNeedsUpdate: true });

    if (savedKind === 'category' && savedCategoryId) {
      await loadCategory(savedCategoryId);
    } else if (savedKind === 'author' && savedAuthorId) {
      await loadAuthor(savedAuthorId);
    } else {
      await loadHub('initial');
    }
    controls.setPose(savedPose);
    drainPendingNav();
  }

  function disposeRoom(cached) {
    if (!cached) return;
    cached.disposed = true;
    cached.streamer?.dispose();
    if (cached.urls) releaseTextures(cached.urls);
    cached.room?.group?.traverse((obj) => {
      obj.userData = { ...(obj.userData || {}), disposed: true };
      if (obj.isReflector && typeof obj.dispose === 'function') obj.dispose();
      if (obj.isInstancedMesh) obj.dispose();
      if (obj.geometry && !obj.geometry.userData?.shared) obj.geometry.dispose();
      const materials = Array.isArray(obj.material)
        ? obj.material
        : obj.material
          ? [obj.material]
          : [];
      for (const mat of materials) disposeMaterial(mat);
    });
  }

  function disposeMaterial(mat) {
    if (!mat || mat.userData?.shared) return;
    const mapKeys = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'emissiveMap',
      'aoMap',
      'bumpMap',
      'alphaMap',
    ];
    for (const key of mapKeys) {
      const tex = mat[key];
      if (tex && !tex.userData?.shared) tex.dispose();
    }
    mat.dispose();
  }

  function computeRoomPaintingPose(room, paintingId) {
    if (!room || room.kind !== 'author' || !paintingId) return null;
    const idx = (room.paintings || []).findIndex((p) => p.id === paintingId);
    if (idx === -1) return null;
    const slot = room.slots?.[idx];
    const painting = room.paintings[idx];
    if (!slot || !painting) return null;
    const pose = computePaintingViewPose(
      slot,
      painting,
      room.dimensions,
      camera.aspect,
    );
    return { ...pose, painting };
  }

  function placeAtSpawn(spawnKey, room) {
    let pose = null;
    if (
      typeof spawnKey === 'string' &&
      spawnKey.startsWith('atPainting:') &&
      room.kind === 'author'
    ) {
      pose = computeRoomPaintingPose(room, spawnKey.slice('atPainting:'.length));
    }
    if (!pose) {
      pose = room.spawn[spawnKey] || room.spawn.initial;
    }
    controls.setPose(pose);
  }

  function announce(info) {
    if (onRoomChanged) {
      onRoomChanged({ ...info, total: catalog.categories.length });
    }
  }

  function applyAtmosphere(mode = getAtmosphereMode()) {
    syncAtmosphereUniforms(mode);
    applyAtmosphereToPaintingSharedMaterials(mode);
    applyAtmosphereToProps(mode);
    if (hubCache.room?.group) {
      applyAtmosphereToRoomMaterials(hubCache.room.group, mode);
    }
    for (const entry of categoryCache.values()) {
      applyAtmosphereToRoomMaterials(entry.room?.group, mode);
    }
    for (const entry of authorCache.values()) {
      applyAtmosphereToRoomMaterials(entry.room?.group, mode);
    }
  }

  function resetToInitialPose() {
    if (!currentRoom) return;
    placeAtSpawn('initial', currentRoom);
  }

  function update(dt) {
    currentCachedAuthor?.streamer?.updateFadeIns(dt);
    if (currentRoom?.doorControllers?.length) {
      updateDoorControllers(currentRoom.doorControllers, camera, dt);
    }
    const animTargets = currentRoom?.animatedTargets;
    if (animTargets?.length && dt > 0 && !prefersReducedMotion()) {
      for (let i = 0; i < animTargets.length; i++) {
        animTargets[i].rotation.y += dt * 0.11;
      }
    }
    if (triggerCooldown > 0) {
      triggerCooldown -= dt;
      return;
    }
    if (!currentRoom || transitioning) return;
    const pos = camera.position;
    for (const t of currentRoom.triggers) {
      const hit = t.contains
        ? t.contains(pos.x, pos.z)
        : pos.x >= t.minX && pos.x <= t.maxX && pos.z >= t.minZ && pos.z <= t.maxZ;
      if (hit) {
        handleDestination(t.destination);
        return;
      }
    }
  }

  function handleDestination(destination) {
    if (!destination) return;
    if (destination.kind === 'category') {
      const spawnKey =
        currentKind === 'author' && currentAuthorId
          ? `from:${currentAuthorId}`
          : 'from:hub';
      loadCategory(destination.categoryId, spawnKey);
    } else if (destination.kind === 'author') {
      loadAuthor(destination.authorId, 'fromCategory');
    } else if (destination.kind === 'hub') {
      const key = currentCategoryId ? `from:${currentCategoryId}` : 'initial';
      loadHub(key);
    }
  }

  function getInteractables() {
    return interactables;
  }

  function isTransitioning() {
    return transitioning;
  }

  function getRoomState() {
    return { kind: currentKind, authorId: currentAuthorId, categoryId: currentCategoryId };
  }

  function getCurrentRoom() {
    return currentRoom;
  }

  function retryPainting(paintingId) {
    return currentCachedAuthor?.streamer?.retryPainting?.(paintingId) ?? false;
  }

  function getFloorMesh() {
    return currentRoom?.floorMesh ?? null;
  }

  function getOrderedPaintings() {
    if (currentRoom?.kind !== 'author') return [];
    return getOrderedPaintingEntries(currentRoom.slots, currentRoom.paintings);
  }

  function getPaintingViewPose(paintingId) {
    return computeRoomPaintingPose(currentRoom, paintingId);
  }

  function getExitDestination() {
    if (currentKind === 'author' && currentCategoryId) {
      return { kind: 'category', categoryId: currentCategoryId };
    }
    if (currentKind === 'category') {
      return { kind: 'hub' };
    }
    return null;
  }

  return {
    loadHub,
    loadCategory,
    loadAuthor,
    enterDestination: handleDestination,
    prefetchAuthor,
    update,
    getInteractables,
    getFloorMesh,
    getOrderedPaintings,
    getPaintingViewPose,
    getExitDestination,
    isTransitioning,
    getRoomState,
    getCurrentRoom,
    retryPainting,
    applyLiveQuality,
    applyAtmosphere,
    rebuildForQuality,
    resetToInitialPose,
  };
}
