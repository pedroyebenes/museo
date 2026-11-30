import {
  buildAuthorRoom,
  computePaintingViewPose,
  getOrderedPaintingEntries,
} from './museum.js';
import { buildHub } from './hub.js';
import { buildCategoryGallery } from './galleryHall.js';
import { placePaintingsProgressive } from './paintings.js';
import { updateDoorControllers } from './doorAssets.js';
import {
  retainTextures,
  releaseTextures,
  loadPaintingTexture,
  getCachedTexture,
} from './textureUtils.js';

// Author rooms hold many painting meshes, so the cache that makes revisits instant is
// bounded; least-recently-used rooms beyond this are disposed. Hub/category rooms are
// few and cheap, so they stay cached for the whole session.
const MAX_AUTHOR_ROOMS = 6;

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
  let triggerCooldown = 0;

  const hubCache = { room: null, interactables: [] };
  const categoryCache = new Map();
  const authorCache = new Map();
  const prefetchedAuthors = new Set();

  async function loadHub(spawnKey = 'initial') {
    if (transitioning) return;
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
    }
  }

  async function loadCategory(categoryId, spawnKey = 'initial') {
    if (transitioning) return;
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
    }
  }

  function resolveAuthorSpawnKey(options) {
    if (typeof options === 'string') return options;
    if (options?.paintingId) return `atPainting:${options.paintingId}`;
    return 'fromCategory';
  }

  async function loadAuthor(authorId, options = {}) {
    if (transitioning) return;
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
    controls.setSegments(room.segments);
    onRoomBounds?.(room.dimensions);
    triggerCooldown = 0.5;
    onRoomSwapped?.(room);
  }

  function enforceAuthorCacheLimit() {
    if (authorCache.size <= MAX_AUTHOR_ROOMS) return;
    for (const id of [...authorCache.keys()]) {
      if (authorCache.size <= MAX_AUTHOR_ROOMS) break;
      if (id === currentAuthorId) continue;
      const cached = authorCache.get(id);
      authorCache.delete(id);
      disposeRoom(cached);
    }
  }

  function disposeRoom(cached) {
    if (!cached) return;
    cached.disposed = true;
    cached.streamer?.dispose();
    if (cached.urls) releaseTextures(cached.urls);
    cached.room?.group?.traverse((obj) => {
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

  function update(dt) {
    currentCachedAuthor?.streamer?.updateFadeIns(dt);
    if (currentRoom?.doorControllers?.length) {
      updateDoorControllers(currentRoom.doorControllers, camera, dt);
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
  };
}
