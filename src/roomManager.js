import * as THREE from 'three';
import {
  buildAuthorRoom,
  computeAuthorRoomSize,
  AUTHOR_ROOF_HEIGHT,
  computePaintingViewPose,
  getOrderedPaintingEntries,
} from './museum.js';
import { buildHub, getWingPortal } from './hub.js';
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
  PASSAGE_LENGTH,
  computePlacement,
  detourAround,
  doorCoordinates,
  doorPoint,
  doorwaySegment,
  moveDoorToWorld,
  passageSegments,
  roomPoseToWorld,
  segmentsToWorld,
} from './continuous.js';
import {
  retainTextures,
  releaseTextures,
  loadPaintingTexture,
  getCachedTexture,
} from './textureUtils.js';

// Author rooms hold many painting meshes, so the cache that makes revisits instant is
// bounded by the active quality profile; least-recently-used rooms beyond this are
// disposed. Hub/category rooms are few and cheap, so they stay cached for the session.

const DOOR_OPEN_DISTANCE = 3.2;
const LINK_CLOSE_RATE = 9;
// Rooms cost a few frames to build: only the door the visitor is facing gets one.
const PREPARE_DISTANCE = 8;
// A little more than the radius of the visitor.
const DOORWAY_MARGIN = 0.35;
const PREFETCH_DISTANCE = 10;
// Time per frame for building a wing or the atrium ahead of the visitor.
const BUILD_BUDGET_MS = 4;
// Closer than this, a door opens even if the room behind it is not completely ready.
const LAST_CALL_DISTANCE = 0.9;
const WARM_TEXTURES_PER_FRAME = 3;
// Controls keep the eyes 0.55 m below the ceiling; the far opening is 2.7 m high.
const PASSAGE_CEILING = 2.9;
const PASSAGE_MAX_EYE_Y = PASSAGE_CEILING - 0.55;

// Around the middle of the passage: all of the atrium, and as far into the wing.
const LOBBY_SHADOW_BOX = { width: 30, depth: 61 };

const _dir = new THREE.Vector3();
const _point = new THREE.Vector3();
const _doorBox = new THREE.Box3();
const _frustum = new THREE.Frustum();
const _matrix = new THREE.Matrix4();
const _viewport = new THREE.Vector4();
const _scissor = new THREE.Vector4();

export function createRoomManager({
  scene,
  camera,
  controls,
  renderer,
  catalog,
  onRoomChanged,
  onShadowBounds,
  onRoomSwapped,
  onCeilingHeight,
  onLightingMix,
  usesHdrPipeline = () => false,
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

  function drainPendingNav() {
    if (transitioning || !pendingNav) return;
    const next = pendingNav;
    pendingNav = null;
    return next();
  }

  let hubEntry = null;
  const categoryCache = new Map();
  const authorCache = new Map();
  const prefetchedAuthors = new Set();

  // `base` is the atrium or the nave the visitor is in or came from, and `link` the only
  // room behind one of its doors ({ entry, door, farDoor }): an author room, or the atrium
  // for a nave and the other way round. Those two swap places halfway through the passage.
  let base = null;
  let link = null;
  let preparedAuthorId = null;
  let prepareCheckIn = 0;
  const warming = [];
  let warmCheckIn = 0;
  const warmCamera = new THREE.PerspectiveCamera(90, 1, 0.05, 100);
  let warmTarget = null;
  // Rooms being built a little per frame: destination key -> generator.
  const builds = new Map();
  let buildingAhead = null;
  let shadowKey = '';
  // 0 in the light of the atrium, 1 in the light of the wing.
  let lightMix = { categoryId: null, value: 0 };
  let segmentsKey = '';
  let ceilingKey = '';

  /** `extra` is added to what `onRoomChanged` receives, also if the jump has to wait. */
  async function loadHub(spawnKey = 'initial', extra = {}) {
    if (transitioning) {
      pendingNav = () => loadHub(spawnKey, extra);
      return;
    }
    transitioning = true;
    try {
      const entry = getEntry({ kind: 'hub' });
      swapRoom(entry, { nextBase: entry });
      placeAtSpawn(spawnKey, entry.room);
      onStreamProgress?.({ loaded: 0, total: 0, authorId: null });
      announce({ kind: 'hub', author: null, ...extra });
    } finally {
      transitioning = false;
      drainPendingNav();
    }
  }

  function* hubSteps() {
    const room = yield* buildHub({
      id: 'hub',
      items: catalog.categories.map((category) => {
        const catAuthors = catalog.authorsByCategory[category.id] || [];
        const subtitle = `${catAuthors.length} ${catAuthors.length === 1 ? 'artista' : 'artistas'}`;
        return {
          id: category.id,
          label: category.label,
          subtitle,
          colorKey: category.id,
          destination: { kind: 'category', categoryId: category.id },
          doorInfo: {
            id: `door:category:${category.id}`,
            title: category.label,
            subtitle,
            description: category.description ?? null,
            items: catAuthors.map((a) => a.name),
          },
        };
      }),
    });
    room.shadowBounds = { x: 0, z: 0, yaw: 0, ...room.dimensions };
    hubEntry = {
      kind: 'hub',
      room,
      interactables: room.doorInteractables || [],
      categoryId: null,
      worldSegments: room.segments,
    };
    return hubEntry;
  }

  function* categorySteps(categoryId) {
    const category = catalog.categoriesById[categoryId];
    const authors = catalog.authorsByCategory[categoryId] || [];
    const paintCountsByAuthor = Object.fromEntries(
      authors.map((a) => [a.id, (catalog.paintingsByAuthor[a.id] || []).length]),
    );
    const room = yield* buildCategoryGallery({ category, authors, paintCountsByAuthor });
    const portal = getWingPortal(catalog.categories.indexOf(category), catalog.categories.length);
    const placement = placeRoom(room, portal);
    // One shadow frustum for the nave and any room behind its doors, so that neither
    // mounting a room nor walking into it moves the shadows.
    let { width, depth, height } = room.dimensions;
    for (const [authorId, door] of room.authorDoors) {
      const size = computeAuthorRoomSize(catalog.paintingsByAuthor[authorId] || []);
      width = Math.max(width, room.dimensions.width + 2 * (PASSAGE_LENGTH + size.depth));
      depth = Math.max(depth, 2 * Math.abs(door.position.z) + size.width);
      height = Math.max(height, size.height + AUTHOR_ROOF_HEIGHT);
    }
    room.shadowBounds = { ...room.dimensions, ...placement, width, depth, height };
    for (const door of room.doorControllers) moveDoorToWorld(door, placement);
    const entry = {
      kind: 'category',
      room,
      interactables: room.doorInteractables || [],
      categoryId,
      worldSegments: segmentsToWorld(placement, room.segments),
    };
    categoryCache.set(categoryId, entry);
    return entry;
  }

  function placeRoom(room, door) {
    const placement = computePlacement(door, room.dimensions.depth);
    room.group.position.set(placement.x, 0, placement.z);
    room.group.rotation.y = placement.yaw;
    room.group.updateMatrixWorld(true);
    return placement;
  }

  function findBuilt(destination) {
    if (destination.kind === 'hub') return hubEntry;
    if (destination.kind === 'category') return categoryCache.get(destination.categoryId) ?? null;
    return authorCache.get(destination.authorId) ?? null;
  }

  /** Works on the atrium or a wing for up to `budgetMs`. Returns its entry once built. */
  function buildRoom(destination, budgetMs = Infinity) {
    const built = findBuilt(destination);
    if (built) return built;
    const key = destination.kind === 'hub' ? 'hub' : destination.categoryId;
    if (!builds.has(key)) {
      builds.set(key, key === 'hub' ? hubSteps() : categorySteps(destination.categoryId));
    }
    const steps = builds.get(key);
    const start = performance.now();
    do {
      const { done, value } = steps.next();
      if (done) {
        builds.delete(key);
        return value;
      }
    } while (performance.now() - start < budgetMs);
    return null;
  }

  /**
   * Half-built rooms are in no cache, so global changes would miss them. Nothing of them has
   * reached the GPU: they are started again when needed.
   */
  function discardBuilds() {
    builds.clear();
    buildingAhead = null;
  }

  function getEntry(destination) {
    if (destination.kind === 'author') {
      return getAuthorEntry(catalog.authorsById[destination.authorId]);
    }
    return buildRoom(destination);
  }

  async function loadCategory(categoryId, spawnKey = 'initial', extra = {}) {
    const category = catalog.categoriesById[categoryId];
    if (!category) return;
    if (transitioning) {
      pendingNav = () => loadCategory(categoryId, spawnKey, extra);
      return;
    }

    transitioning = true;
    try {
      const entry = getEntry({ kind: 'category', categoryId });
      swapRoom(entry, { nextBase: entry });
      placeAtSpawn(spawnKey, entry.room);
      onStreamProgress?.({ loaded: 0, total: 0, authorId: null });
      announceCategory(category, extra);
    } finally {
      transitioning = false;
      drainPendingNav();
    }
  }

  function announceCategory(category, extra = {}) {
    announce({
      kind: 'category',
      category,
      authorCount: (catalog.authorsByCategory[category.id] || []).length,
      ...extra,
    });
  }

  function resolveAuthorSpawnKey(options) {
    if (typeof options === 'string') return options;
    if (options?.paintingId) return `atPainting:${options.paintingId}`;
    return 'fromCategory';
  }

  /** Builds (or reuses) an author room without showing it. */
  function getAuthorEntry(author, priorityPaintingId = null) {
    const cachedEntry = authorCache.get(author.id);
    if (cachedEntry) {
      authorCache.delete(author.id);
      authorCache.set(author.id, cachedEntry);
      return cachedEntry;
    }
    const category = catalog.categoriesById[author.category];
    const paintings = catalog.paintingsByAuthor[author.id] || [];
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
      kind: 'author',
      room,
      authorId: author.id,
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
    const nave = getEntry({ kind: 'category', categoryId: author.category });
    entry.worldSegments = segmentsToWorld(
      placeRoom(room, nave.room.authorDoors.get(author.id)),
      room.segments,
    );
    retainTextures(entry.urls);
    authorCache.set(author.id, entry);
    return entry;
  }

  async function loadAuthor(authorId, options = {}, extra = {}) {
    const author = catalog.authorsById[authorId];
    if (!author) return;
    if (transitioning) {
      pendingNav = () => loadAuthor(authorId, options, extra);
      return;
    }

    transitioning = true;
    const spawnKey = resolveAuthorSpawnKey(options);
    const priorityPaintingId =
      typeof options === 'object' ? options?.paintingId ?? null : null;

    try {
      const entry = getAuthorEntry(author, priorityPaintingId);
      const naveEntry = getEntry({ kind: 'category', categoryId: author.category });
      swapRoom(entry, {
        nextBase: naveEntry,
        nextLink: { entry, door: naveEntry.room.authorDoors.get(author.id), farDoor: null },
      });
      placeAtSpawn(spawnKey, entry.room);
      enforceAuthorCacheLimit();
      startStreaming(entry, priorityPaintingId);
      announceAuthor(author, { paintingId: priorityPaintingId, ...extra });
    } finally {
      transitioning = false;
      drainPendingNav();
    }
  }

  function startStreaming(entry, priorityPaintingId = null) {
    const { streamer, authorId } = entry;
    streamer.retryFailed();
    streamer.refreshQualityTextures?.(getQualityProfile().maxTextureSize);
    if (authorId === currentAuthorId) {
      onStreamProgress?.({ loaded: streamer.getLoadedCount(), total: streamer.total, authorId });
    }
    streamer.resume(priorityPaintingId);
  }

  function announceAuthor(author, extra = {}) {
    announce({
      kind: 'author',
      author,
      paintingCount: (catalog.paintingsByAuthor[author.id] || []).length,
      paintingId: null,
      ...extra,
    });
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

  /** Takes everything off the scene. Rooms stay in their caches. */
  function clearStage() {
    unmountLink();
    if (base) scene.remove(base.room.group);
    base = null;
    currentRoom = null;
    currentCachedAuthor = null;
    dropPreparedAuthor();
    buildingAhead = null;
  }

  /** Stops loading the paintings of the room that was being made ready. */
  function dropPreparedAuthor() {
    if (preparedAuthorId && preparedAuthorId !== link?.entry.authorId) {
      authorCache.get(preparedAuthorId)?.streamer.pause();
    }
    preparedAuthorId = null;
  }

  /** Replaces everything on the scene: for jumps, not for walking through a door. */
  function swapRoom(entry, { nextBase, nextLink = null }) {
    clearStage();
    const { room } = entry;
    base = nextBase;
    currentRoom = room;
    currentCachedAuthor = entry.kind === 'author' ? entry : null;
    currentKind = entry.kind;
    currentCategoryId = nextBase.categoryId;
    currentAuthorId = entry.authorId ?? null;
    interactables = entry.interactables;
    for (const c of base.room.doorControllers) c.reset();
    scene.add(base.room.group);
    base.room.group.visible = true;
    if (nextLink) {
      link = nextLink;
      link.door.snapOpen();
      scene.add(room.group);
      room.group.visible = true;
    }
    if (renderer && !room._shadersCompiled) {
      withPipelineTarget(() => renderer.compile(scene, camera));
      room._shadersCompiled = true;
    }
    segmentsKey = '';
    ceilingKey = '';
    shadowKey = '';
    lightMix = { categoryId: base.categoryId, value: base.kind === 'hub' ? 0 : 1 };
    updateShadowBounds();
    markShadowsDirty();
    // The controls move before the next update, and the old walls may cross this room.
    updateCollisions(false);
    onRoomSwapped?.(room);
  }

  // --- Walking through doors --------------------------------------------------------

  function mountLink(door) {
    const entry = getEntry(door.destination);
    link = { entry, door, farDoor: null };
    dropPreparedAuthor();
    door.closeRate = LINK_CLOSE_RATE;
    if (entry.kind === 'author') {
      startStreaming(entry);
      enforceAuthorCacheLimit();
    } else {
      // The leaves of the other end are out of sight until this door opens.
      for (const c of entry.room.doorControllers) c.reset();
      link.farDoor =
        entry.kind === 'hub'
          ? entry.room.doorControllers.find((c) => c.destination.categoryId === base.categoryId)
          : entry.room.returnDoor;
      link.farDoor.snapOpen();
      link.farDoor.closeRate = LINK_CLOSE_RATE;
    }
    scene.add(entry.room.group);
    markShadowsDirty();
  }

  function unmountLink() {
    if (!link) return;
    link.entry.streamer?.pause();
    scene.remove(link.entry.room.group);
    link.door.reset();
    link.farDoor?.reset();
    link = null;
  }

  // Shader variants depend on the target, so compile against what the app draws to.
  function withPipelineTarget(fn) {
    if (!usesHdrPipeline()) return fn();
    warmTarget ??= new THREE.WebGLRenderTarget(64, 64, { type: THREE.HalfFloatType });
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(warmTarget);
    try {
      return fn();
    } finally {
      renderer.setRenderTarget(previous);
    }
  }

  function countObjects(room) {
    let count = 0;
    room.group.traverse(() => { count++; });
    return count;
  }

  function isWarm(entry) {
    return (
      entry.room._warmedSize !== undefined && !warming.some((job) => job.entry === entry)
    );
  }

  /**
   * Queues a room to be made ready for drawing, a little in every frame. Models that load
   * late add objects to the room, which then needs another pass.
   */
  function warmRoom(entry) {
    const { room } = entry;
    const size = countObjects(room);
    if (!renderer || room._warmedSize === size || warming.some((job) => job.entry === entry)) return;
    room._warmedSize = size;
    room._shadersCompiled = true;
    warming.push({ entry, materials: null, textures: null, views: [0, Math.PI] });
  }

  /** Everything the GPU held is gone: rooms already made ready are not any more. */
  function handleContextRestored() {
    warming.length = 0;
    for (const entry of [hubEntry, ...categoryCache.values(), ...authorCache.values()]) {
      if (!entry) continue;
      entry.room._warmedSize = undefined;
      entry.room._shadersCompiled = false;
    }
  }

  /** One slice of work per frame: shaders, then textures, then drawing it out of sight. */
  function warmNextSlice() {
    const job = warming[0];
    const { entry } = job;
    if (entry.disposed) {
      warming.shift();
      return;
    }
    if (!job.materials) {
      // Compiled in the background by the driver.
      job.materials = [
        ...withPipelineTarget(() => renderer.compile(entry.room.group, camera, scene)),
      ];
      return;
    }
    // Polled here rather than with compileAsync, which throws if a room is disposed midway.
    const compiling = (mat) =>
      renderer.properties.get(mat).currentProgram?.isReady() === false;
    if (job.materials.some(compiling)) return;

    job.textures ??= collectPendingTextures(job.materials);
    if (job.textures.length) {
      for (const texture of job.textures.splice(0, WARM_TEXTURES_PER_FRAME)) {
        renderer.initTexture(texture);
      }
      return;
    }

    // A model that arrived meanwhile would have its shaders compiled by the draw, in one go.
    const size = countObjects(entry.room);
    if (size !== entry.room._warmedSize) {
      entry.room._warmedSize = size;
      job.materials = null;
      job.textures = null;
      return;
    }

    // The mirrored floor draws the room a second time: once is enough.
    const yaw = job.views.shift();
    const last = job.views.length === 0;
    if (last) warming.shift();
    drawOutOfSight(entry.room, yaw, last);
  }

  function collectPendingTextures(materials) {
    const textures = new Set();
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value?.isTexture && value.image && !value.isRenderTargetTexture) textures.add(value);
      }
    }
    return [...textures].filter((t) => renderer.properties.get(t).__version !== t.version);
  }

  /**
   * Creates buffers and driver-side shader variants now, instead of in the frame in which
   * the door opens. It runs before the frame is drawn, so nothing of it is ever shown.
   */
  function drawOutOfSight(room, yaw, withReflection) {
    // A small area is enough. Without the HDR pipeline this is the canvas itself, because a
    // render target would need other shaders; the frame that follows clears it.
    renderer.getViewport(_viewport);
    renderer.getScissor(_scissor);
    const scissorTest = renderer.getScissorTest();
    const { group, floorReflection } = room;
    const others = [base.room.group, link?.entry.room.group].filter((g) => g && g !== group);
    const shown = others.map((g) => g.visible);
    const wasVisible = group.visible;
    const wasReflecting = floorReflection?.visible;
    const mounted = group.parent === scene;
    const shadowsPending = renderer.shadowMap.needsUpdate;
    const { width, depth } = room.dimensions;
    warmCamera.position.set(0, 1.6, (depth / 2) * Math.cos(yaw));
    group.localToWorld(warmCamera.position);
    warmCamera.rotation.set(0, group.rotation.y + yaw, 0);
    warmCamera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan2(width / 2, depth / 4));
    warmCamera.updateProjectionMatrix();
    if (!mounted) scene.add(group);
    group.visible = true;
    for (const g of others) g.visible = false;
    if (floorReflection) {
      floorReflection.visible = withReflection && getQualityProfile().enableFloorReflections;
    }
    renderer.shadowMap.needsUpdate = false;
    try {
      renderer.setViewport(0, 0, 64, 64);
      renderer.setScissor(0, 0, 64, 64);
      renderer.setScissorTest(true);
      withPipelineTarget(() => renderer.render(scene, warmCamera));
    } finally {
      renderer.setViewport(_viewport);
      renderer.setScissor(_scissor);
      renderer.setScissorTest(scissorTest);
      renderer.shadowMap.needsUpdate = shadowsPending;
      others.forEach((g, i) => { g.visible = shown[i]; });
      group.visible = wasVisible;
      if (floorReflection) floorReflection.visible = wasReflecting;
      if (!mounted) scene.remove(group);
    }
  }

  /** Changes which room is current without touching the scene or the camera. */
  function crossOnFoot(entry) {
    currentRoom = entry.room;
    interactables = entry.interactables;
    currentKind = entry.kind;
    currentAuthorId = entry.authorId ?? null;
    currentCachedAuthor = entry.kind === 'author' ? entry : null;
    if (entry.kind !== 'author') currentCategoryId = entry.categoryId;
    onStreamProgress?.({
      loaded: entry.streamer?.getLoadedCount() ?? 0,
      total: entry.streamer?.total ?? 0,
      authorId: currentAuthorId,
    });
    if (entry.kind === 'author') {
      announceAuthor(catalog.authorsById[entry.authorId], { onFoot: true });
    } else if (entry.kind === 'category') {
      announceCategory(catalog.categoriesById[entry.categoryId], { onFoot: true });
    } else {
      announce({ kind: 'hub', author: null, onFoot: true });
    }
  }

  function findApproachedDoor() {
    const { position } = camera;
    if (position.y > PASSAGE_MAX_EYE_Y) return null;
    camera.getWorldDirection(_dir);
    for (const door of base.room.doorControllers) {
      const { n, t } = doorCoordinates(door, position);
      if (n < -door.passageLength || n > DOOR_OPEN_DISTANCE || Math.abs(t) > door.width * 0.72) {
        continue;
      }
      const facing = -(_dir.x * door.normalX + _dir.z * door.normalZ);
      if (n <= 1.25 || facing > 0.18) return door;
    }
    return null;
  }

  /** Whether opening this door now would not make the visitor notice the work behind it. */
  function isReadyToOpen(door) {
    if (door.destination.kind === 'author') return true;
    if (doorCoordinates(door, camera.position).n < LAST_CALL_DISTANCE) return true;
    const entry = findBuilt(door.destination);
    return Boolean(entry) && (!renderer || isWarm(entry));
  }

  /** Gets the room behind the door the visitor is heading to ready before it has to open. */
  function prepareNearbyRooms(dt) {
    prepareCheckIn -= dt;
    if (prepareCheckIn > 0 || currentKind === 'author') return;
    prepareCheckIn = 0.15;
    camera.getWorldDirection(_dir);
    let best = null;
    let bestScore = Infinity;
    for (const door of base.room.doorControllers) {
      const { destination } = door;
      const dx = door.position.x - camera.position.x;
      const dz = door.position.z - camera.position.z;
      const dist = Math.hypot(dx, dz) || 1e-3;
      if (destination.kind === 'author' && dist <= PREFETCH_DISTANCE) {
        prefetchAuthor(destination.authorId);
      }
      const facing = (dx * _dir.x + dz * _dir.z) / dist;
      // Wings take longer to build: from the atrium, start as soon as they are looked at.
      if ((base.kind !== 'hub' && dist > PREPARE_DISTANCE) || facing < 0.55) continue;
      const score = dist * (2 - facing);
      if (score < bestScore) {
        best = door;
        bestScore = score;
      }
    }
    // With nothing else to do in a wing, have the way back ready.
    const destination = best?.destination ?? (base.kind === 'category' ? { kind: 'hub' } : null);
    if (!destination) return;
    if (destination.kind !== 'author') {
      buildingAhead = destination;
      return;
    }
    const { authorId } = destination;
    if (authorId === preparedAuthorId || authorId === link?.entry.authorId) return;
    dropPreparedAuthor();
    preparedAuthorId = authorId;
    const entry = getEntry(destination);
    warmRoom(entry);
    startStreaming(entry);
    enforceAuthorCacheLimit();
  }

  function buildAhead() {
    if (!buildingAhead) return;
    const entry = buildRoom(buildingAhead, BUILD_BUDGET_MS);
    if (!entry) return;
    buildingAhead = null;
    warmRoom(entry);
  }

  function updateWalk(dt) {
    let coords = link ? doorCoordinates(link.door, camera.position) : null;
    const inPassage = () =>
      Boolean(link) &&
      coords.n < 0 &&
      coords.n > -link.door.passageLength &&
      Math.abs(coords.t) < link.door.width / 2;

    if (link) {
      const middle = -link.door.passageLength / 2;
      const aligned = Math.abs(coords.t) < link.door.width;
      if (currentKind !== 'author' && aligned && coords.n < middle - 0.2) {
        const { entry, door, farDoor } = link;
        if (farDoor) {
          link = { entry: base, door: farDoor, farDoor: door };
          base = entry;
          coords = doorCoordinates(link.door, camera.position);
        }
        crossOnFoot(entry);
      } else if (currentKind === 'author' && coords.n > middle + 0.2) {
        crossOnFoot(base);
      }
    }

    // Doors: one room at a time, so the previous one shuts before the next one opens.
    const wanted = currentKind === 'author' || inPassage() ? link.door : findApproachedDoor();
    if (link && link.door !== wanted) {
      link.door.open = false;
      if (link.door.openProgress < 0.02) unmountLink();
    }
    if (wanted && !link) {
      if (isReadyToOpen(wanted)) mountLink(wanted);
      else buildingAhead ??= wanted.destination;
    }
    if (link && link.door === wanted) link.door.open = true;
    if (!wanted) prepareNearbyRooms(dt);
    buildAhead();

    coords = link ? doorCoordinates(link.door, camera.position) : null;
    updateDoorControllers(base.room.doorControllers, dt);
    if (link?.farDoor) updateDoorControllers([link.farDoor], dt);
    updateShadowBounds();
    updateCollisions(inPassage());
    updateVisibility(coords);
    updateLightMix(coords, dt);
    warmCheckIn -= dt;
    if (warmCheckIn <= 0) {
      warmCheckIn = 0.5;
      if (link) warmRoom(link.entry);
      warmRoom(base);
    }
    if (warming.length) warmNextSlice();
  }

  /** Around the portal between the atrium and a wing, the shadows have to reach both. */
  function updateShadowBounds() {
    const between = Boolean(link?.farDoor);
    // The same on both sides of the passage: crossing it must not redraw the shadows.
    const key = `${base.categoryId ?? link?.entry.categoryId}|${between ? 'both' : base.kind}`;
    if (key === shadowKey) return;
    shadowKey = key;
    const own = base.room.shadowBounds;
    onShadowBounds?.(
      between
        ? {
            ...LOBBY_SHADOW_BOX,
            ...doorPoint(link.door, -link.door.passageLength / 2),
            yaw: Math.atan2(link.door.normalX, link.door.normalZ),
            height: Math.max(own.height, link.entry.room.shadowBounds.height),
          }
        : own,
    );
  }

  /** The lights belong to the scene, so they change from one room to the other in the passage. */
  function updateLightMix(coords, dt) {
    const between = Boolean(link?.farDoor);
    const behind = between
      ? THREE.MathUtils.smoothstep(-coords.n / link.door.passageLength, 0, 1)
      : 0;
    const target = base.kind === 'hub' ? behind : 1 - behind;
    const categoryId = base.categoryId ?? (between ? link.entry.categoryId : lightMix.categoryId);
    if (target === lightMix.value && categoryId === lightMix.categoryId) return;
    // Leaving the doorway sideways must not switch the light at once.
    let value = lightMix.value + (target - lightMix.value) * (1 - Math.exp(-14 * dt));
    if (Math.abs(target - value) < 0.002) value = target;
    lightMix = { categoryId, value };
    if (categoryId) onLightingMix?.(categoryId, value);
  }

  function updateCollisions(inPassage) {
    const tooHigh = camera.position.y > PASSAGE_MAX_EYE_Y + 0.02;
    const passable = Boolean(link) && (inPassage || (!tooHigh && link.door.openProgress > 0.3));
    const key = `${link?.entry.room.group.name ?? ''}|${passable}|${currentRoom.group.name}`;
    if (key !== segmentsKey) {
      segmentsKey = key;
      const segments = [...base.worldSegments];
      for (const door of base.room.doorControllers) {
        if (door !== link?.door || (!passable && currentKind !== 'author')) {
          segments.push(doorwaySegment(door, 0));
        }
      }
      if (link) {
        segments.push(...passageSegments(link.door), ...link.entry.worldSegments);
        if (!passable && currentKind === 'author') {
          segments.push(doorwaySegment(link.door, -link.door.passageLength));
        }
      }
      controls.setSegments(segments);
    }

    const nextCeilingKey = inPassage ? 'passage' : currentRoom.group.name;
    if (nextCeilingKey !== ceilingKey) {
      ceilingKey = nextCeilingKey;
      onCeilingHeight?.(inPassage ? PASSAGE_CEILING : currentRoom.dimensions.ceilingHeight);
    }
  }

  /** From either side, the other room can only be seen through the doorway. */
  function updateVisibility(coords) {
    const near = base.room;
    const room = link?.entry.room;
    if (!room) {
      near.group.visible = true;
      setReflectionFade(near, 1);
      return;
    }
    const { door } = link;
    const behind = -coords.n / door.passageLength;
    const reflections = getQualityProfile().enableFloorReflections;
    // Floors mirror the doorway, so its reflection counts as seeing it.
    const halfT = door.width / 2 + 0.3;
    _doorBox.makeEmpty();
    for (const n of [0.3, -door.passageLength - 0.3]) {
      for (const t of [-halfT, halfT]) {
        const p = doorPoint(door, n, t);
        _doorBox.expandByPoint(_point.set(p.x, reflections ? -door.height - 0.3 : -0.1, p.z));
        _doorBox.expandByPoint(_point.set(p.x, door.height + 0.3, p.z));
      }
    }
    camera.updateMatrixWorld();
    _frustum.setFromProjectionMatrix(
      _matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    // A shadow map drawn while a room is hidden would lose the shadows of that room.
    const doorwayVisible =
      _frustum.intersectsBox(_doorBox) || Boolean(renderer?.shadowMap?.needsUpdate);
    near.group.visible = behind < 1 || doorwayVisible;
    room.group.visible = behind > 0 || (link.door.openProgress > 0 && doorwayVisible);

    // Each reflective floor renders the scene again: hand over from one to the other
    // halfway through the passage, where neither fills the view.
    setReflectionFade(near, 1 - THREE.MathUtils.smoothstep(behind, 0, 0.5));
    setReflectionFade(room, THREE.MathUtils.smoothstep(behind, 0.5, 1));
  }

  function setReflectionFade(room, fade) {
    const reflection = room.floorReflection;
    if (!reflection) return;
    reflection.material.uniforms.uFade.value = fade;
    reflection.visible = fade > 0.001 && Boolean(getQualityProfile().enableFloorReflections);
  }

  /** Poses to walk to a neighbouring room, or null when it has to be a jump. */
  function getWalkThrough(destination) {
    if (!base || !destination) return null;
    const leaving = currentKind === 'author';
    const door = leaving
      ? destination.categoryId === base.categoryId && link?.door
      : base.room.doorControllers.find(
          ({ destination: d }) =>
            d.kind === destination.kind &&
            d.authorId === destination.authorId &&
            d.categoryId === destination.categoryId,
        );
    if (!door) return null;
    const pose = (n) => {
      const p = doorPoint(door, n);
      const yaw = Math.atan2(door.normalX, door.normalZ) + (leaving ? Math.PI : 0);
      return { position: new THREE.Vector3(p.x, 1.6, p.z), yaw, pitch: 0 };
    };
    const { passageLength } = door;
    const { n, t } = doorCoordinates(door, camera.position);
    const inFront = Math.abs(t) < door.width / 4;
    if (leaving) {
      const out = pose(2.6);
      return inFront && n > -passageLength - 1.5 ? [out] : [pose(-passageLength - 1.5), out];
    }
    if (destination.kind !== 'author' && !findBuilt(destination)) buildingAhead = destination;
    const inside = pose(-passageLength - 1.9);
    // Already closer than the place to line up from: no need to step back.
    if (inFront && n < 1.7) return [inside];
    const route = [pose(1.7), inside];
    const { obstacleRadius } = base.room;
    const via =
      obstacleRadius && detourAround(obstacleRadius, camera.position, route[0].position);
    if (via) {
      route.unshift({ position: new THREE.Vector3(via.x, 1.6, via.z), yaw: route[0].yaw, pitch: 0 });
    }
    return route;
  }

  // ----------------------------------------------------------------------------------

  function enforceAuthorCacheLimit(maxRooms = getQualityProfile().maxAuthorRooms) {
    if (authorCache.size <= maxRooms) return;
    for (const id of [...authorCache.keys()]) {
      if (authorCache.size <= maxRooms) break;
      if (id === currentAuthorId || id === link?.entry.authorId || id === preparedAuthorId) continue;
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
    discardBuilds();
    if (dropInactiveRooms) {
      dropPreparedAuthor();
      if (hubEntry && hubEntry !== base && hubEntry !== link?.entry) {
        disposeRoom(hubEntry);
        hubEntry = null;
      }
      for (const [id, entry] of [...categoryCache.entries()]) {
        if (entry === base || entry === link?.entry) continue;
        categoryCache.delete(id);
        disposeRoom(entry);
      }
      for (const [id, entry] of [...authorCache.entries()]) {
        if (entry === link?.entry) continue;
        authorCache.delete(id);
        disposeRoom(entry);
      }
    }

    applyQualityToRoomGroup(hubEntry?.room.group, quality, forceMaterialUpdate);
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
    // Rooms stay as they are while the models load, and jumps wait for the new ones.
    transitioning = true;
    try {
      await preloadCoreModels();
    } finally {
      transitioning = false;
    }
    const savedKind = currentKind;
    const savedCategoryId = currentCategoryId;
    const savedAuthorId = currentAuthorId;
    const savedPose = {
      position: camera.position.clone(),
      yaw: camera.rotation.y,
      pitch: camera.rotation.x,
    };

    clearStage();
    discardBuilds();
    for (const entry of [hubEntry, ...categoryCache.values(), ...authorCache.values()]) {
      disposeRoom(entry);
    }
    hubEntry = null;
    categoryCache.clear();
    authorCache.clear();
    if (rebuildMaterials) {
      invalidateSharedMaterials();
    }
    applyQualityToModelTemplates(getQualityProfile(), { forceNeedsUpdate: true });

    // Asked to go somewhere else meanwhile: no need to go back first.
    if (pendingNav) {
      await drainPendingNav();
      return;
    }
    const extra = { rebuilt: true };
    if (savedKind === 'category') {
      await loadCategory(savedCategoryId, 'initial', extra);
    } else if (savedKind === 'author') {
      await loadAuthor(savedAuthorId, {}, extra);
    } else {
      await loadHub('initial', extra);
    }
    controls.setPose(savedPose);
    openPassageAround(savedPose.position);
  }

  /** A room is loaded with its doors shut, also for a visitor standing in one of them. */
  function openPassageAround(position) {
    const standsIn = (door, margin) => {
      const { n, t } = doorCoordinates(door, position);
      return n < margin && n > -door.passageLength && Math.abs(t) < door.width / 2;
    };
    if (!link) {
      // Right in front of it, a shut door would push the visitor back.
      const door = base.room.doorControllers.find((d) => standsIn(d, DOORWAY_MARGIN));
      if (!door) return;
      mountLink(door);
      door.snapOpen();
      updateShadowBounds();
    }
    updateCollisions(standsIn(link.door, 0));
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
    return { ...roomPoseToWorld(room, pose), painting };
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
      pose = roomPoseToWorld(room, room.spawn[spawnKey] || room.spawn.initial);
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
    discardBuilds();
    applyAtmosphereToRoomMaterials(hubEntry?.room.group, mode);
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
    if (!base || !currentRoom) return;
    link?.entry.streamer?.updateFadeIns(dt);
    updateWalk(dt);
    if (dt > 0 && !prefersReducedMotion()) {
      for (const room of [base.room, link?.entry.room]) {
        for (const target of room?.animatedTargets ?? []) target.rotation.y += dt * 0.11;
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
    getWalkThrough,
    handleContextRestored,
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
