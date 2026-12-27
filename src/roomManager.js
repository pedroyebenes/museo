import * as THREE from 'three';
import {
  buildAuthorRoom,
  computeAuthorRoomSize,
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
  PASSAGE_LENGTH,
  computeAuthorPlacement,
  doorCoordinates,
  doorPoint,
  doorwaySegment,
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
const PREFETCH_DISTANCE = 10;
const WARM_TEXTURES_PER_FRAME = 3;
// Controls keep the eyes 0.55 m below the ceiling; the far opening is 2.7 m high.
const PASSAGE_CEILING = 2.9;
const PASSAGE_MAX_EYE_Y = PASSAGE_CEILING - 0.55;

const _dir = new THREE.Vector3();
const _point = new THREE.Vector3();
const _doorBox = new THREE.Box3();
const _frustum = new THREE.Frustum();
const _matrix = new THREE.Matrix4();

export function createRoomManager({
  scene,
  camera,
  controls,
  renderer,
  catalog,
  onRoomChanged,
  onRoomBounds,
  onRoomSwapped,
  onCeilingHeight,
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

  // `wing` is the nave entry that sets the coordinate system, and `link`
  // the only author room hanging behind one of its doors ({ entry, authorId, door }).
  let wing = null;
  let link = null;
  let preparedAuthorId = null;
  let prepareCheckIn = 0;
  const warming = [];
  let warmCheckIn = 0;
  const warmCamera = new THREE.PerspectiveCamera(90, 1, 0.05, 100);
  let warmTarget = null;
  let segmentsKey = '';
  let ceilingKey = '';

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

  function getCategoryEntry(categoryId) {
    const cachedEntry = categoryCache.get(categoryId);
    if (cachedEntry) return cachedEntry;
    const category = catalog.categoriesById[categoryId];
    const authors = catalog.authorsByCategory[categoryId] || [];
    const paintCountsByAuthor = Object.fromEntries(
      authors.map((a) => [a.id, (catalog.paintingsByAuthor[a.id] || []).length]),
    );
    const room = buildCategoryGallery(scene, {
      category,
      authors,
      paintCountsByAuthor,
    });
    scene.remove(room.group);
    // One shadow frustum for the nave and any room behind its doors, so that neither
    // mounting a room nor walking into it moves the shadows.
    const reach = Math.max(
      0,
      ...authors.map(
        (a) => PASSAGE_LENGTH + computeAuthorRoomSize(catalog.paintingsByAuthor[a.id] || []).depth,
      ),
    );
    room.shadowDimensions = { ...room.dimensions, width: room.dimensions.width + reach * 2 };
    const entry = { room, interactables: room.doorInteractables || [], categoryId };
    categoryCache.set(categoryId, entry);
    return entry;
  }

  async function loadCategory(categoryId, spawnKey = 'initial') {
    if (transitioning) {
      pendingNav = () => loadCategory(categoryId, spawnKey);
      return;
    }
    const category = catalog.categoriesById[categoryId];
    if (!category) return;

    transitioning = true;
    try {
      const entry = getCategoryEntry(categoryId);
      swapRoom(entry.room, entry.interactables, null, { nextWing: entry });
      currentKind = 'category';
      currentCategoryId = categoryId;
      currentAuthorId = null;
      placeAtSpawn(spawnKey, entry.room);
      onStreamProgress?.({ loaded: 0, total: 0, authorId: null });
      announceCategory(category);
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
    placeBehindDoor(entry, getCategoryEntry(author.category));
    retainTextures(entry.urls);
    authorCache.set(author.id, entry);
    return entry;
  }

  function placeBehindDoor(entry, naveEntry) {
    const { room } = entry;
    const door = naveEntry.room.authorDoors.get(entry.authorId);
    const placement = computeAuthorPlacement(door, room.dimensions.depth);
    room.group.position.set(placement.x, 0, placement.z);
    room.group.rotation.y = placement.yaw;
    room.group.updateMatrixWorld(true);
    entry.worldSegments = segmentsToWorld(placement, room.segments);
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

    try {
      const entry = getAuthorEntry(author, priorityPaintingId);
      const naveEntry = getCategoryEntry(author.category);
      swapRoom(entry.room, entry.interactables, entry, {
        nextWing: naveEntry,
        nextLink: {
          entry,
          authorId: author.id,
          door: naveEntry.room.authorDoors.get(author.id),
        },
      });
      currentKind = 'author';
      currentCategoryId = author.category;
      currentAuthorId = author.id;
      placeAtSpawn(spawnKey, entry.room);
      enforceAuthorCacheLimit();
      startStreaming(entry, priorityPaintingId);
      announceAuthor(author, { paintingId: priorityPaintingId });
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
    currentCachedAuthor?.streamer?.pause();
    unmountLink();
    if (wing) scene.remove(wing.room.group);
    if (currentRoom?.group) scene.remove(currentRoom.group);
    wing = null;
    currentRoom = null;
    currentCachedAuthor = null;
    preparedAuthorId = null;
  }

  function swapRoom(
    room,
    newInteractables,
    cachedAuthor = null,
    { nextWing = null, nextLink = null } = {},
  ) {
    clearStage();
    currentRoom = room;
    currentCachedAuthor = cachedAuthor;
    interactables = newInteractables;
    for (const c of room.doorControllers || []) c.reset();
    scene.add(room.group);
    room.group.visible = true;
    if (nextWing) {
      wing = nextWing;
      if (nextWing.room !== room) {
        for (const c of nextWing.room.doorControllers || []) c.reset();
        scene.add(nextWing.room.group);
        nextWing.room.group.visible = true;
      }
      if (nextLink) {
        link = nextLink;
        link.door.snapOpen();
      }
    }
    if (renderer && !room._shadersCompiled) {
      withPipelineTarget(() => renderer.compile(scene, camera));
      room._shadersCompiled = true;
    }
    markShadowsDirty();
    segmentsKey = '';
    ceilingKey = '';
    if (!wing) controls.setSegments(room.segments);
    onRoomBounds?.(room.dimensions, wing?.room.shadowDimensions);
    triggerCooldown = 0.5;
    onRoomSwapped?.(room);
  }

  // --- Walking inside a wing --------------------------------------------------------

  function mountLink(door) {
    const author = catalog.authorsById[door.authorId];
    const entry = getAuthorEntry(author);
    link = { entry, authorId: author.id, door };
    door.closeRate = LINK_CLOSE_RATE;
    scene.add(entry.room.group);
    startStreaming(entry);
    enforceAuthorCacheLimit();
    markShadowsDirty();
  }

  function unmountLink() {
    if (!link) return;
    link.entry.streamer.pause();
    scene.remove(link.entry.room.group);
    link.door.reset();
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

  /**
   * Queues a room to be made ready for drawing, a little in every frame. Models that load
   * late add children to the room, which then needs another pass.
   */
  function warmRoom(entry) {
    const { room } = entry;
    const size = room.group.children.length;
    if (!renderer || room._warmedSize === size || warming.some((job) => job.entry === entry)) return;
    room._warmedSize = size;
    room._shadersCompiled = true;
    warming.push({ entry, materials: null, textures: null, views: [0, Math.PI] });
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

    // The mirrored floor draws the room a second time: once is enough.
    drawOutOfSight(entry.room, job.views.shift(), job.views.length === 0);
    if (!job.views.length) warming.shift();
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
    const { group, floorReflection } = room;
    const others = [wing.room.group, link?.entry.room.group].filter((g) => g && g !== group);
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
    withPipelineTarget(() => renderer.render(scene, warmCamera));
    renderer.shadowMap.needsUpdate = shadowsPending;
    others.forEach((g, i) => { g.visible = shown[i]; });
    group.visible = wasVisible;
    if (floorReflection) floorReflection.visible = wasReflecting;
    if (!mounted) scene.remove(group);
  }

  /** Changes which room is current without touching the scene or the camera. */
  function crossOnFoot(kind) {
    const author = catalog.authorsById[link.authorId];
    if (kind === 'author') {
      currentRoom = link.entry.room;
      currentCachedAuthor = link.entry;
      interactables = link.entry.interactables;
      currentKind = 'author';
      currentAuthorId = author.id;
      onStreamProgress?.({
        loaded: link.entry.streamer.getLoadedCount(),
        total: link.entry.streamer.total,
        authorId: author.id,
      });
      announceAuthor(author, { onFoot: true });
    } else {
      currentRoom = wing.room;
      currentCachedAuthor = null;
      interactables = wing.interactables;
      currentKind = 'category';
      currentAuthorId = null;
      onStreamProgress?.({ loaded: 0, total: 0, authorId: null });
      announceCategory(catalog.categoriesById[wing.categoryId], { onFoot: true });
    }
  }

  function findApproachedDoor() {
    const { position } = camera;
    if (position.y > PASSAGE_MAX_EYE_Y) return null;
    camera.getWorldDirection(_dir);
    for (const door of wing.room.authorDoors.values()) {
      const { n, t } = doorCoordinates(door, position);
      if (n < -PASSAGE_LENGTH || n > DOOR_OPEN_DISTANCE || Math.abs(t) > door.width * 0.72) continue;
      const facing = -(_dir.x * door.normalX + _dir.z * door.normalZ);
      if (n <= 1.25 || facing > 0.18) return door;
    }
    return null;
  }

  /** Builds the room behind the door the visitor is heading to before it has to open. */
  function prepareNearbyRooms(dt) {
    prepareCheckIn -= dt;
    if (prepareCheckIn > 0 || currentKind !== 'category') return;
    prepareCheckIn = 0.15;
    camera.getWorldDirection(_dir);
    let best = null;
    let bestScore = Infinity;
    for (const door of wing.room.authorDoors.values()) {
      const dx = door.position.x - camera.position.x;
      const dz = door.position.z - camera.position.z;
      const dist = Math.hypot(dx, dz) || 1e-3;
      if (dist <= PREFETCH_DISTANCE) prefetchAuthor(door.authorId);
      const facing = (dx * _dir.x + dz * _dir.z) / dist;
      if (dist > PREPARE_DISTANCE || facing < 0.55) continue;
      const score = dist * (2 - facing);
      if (score < bestScore) {
        best = door;
        bestScore = score;
      }
    }
    if (!best || best.authorId === preparedAuthorId || best.authorId === link?.authorId) return;
    const previous = authorCache.get(preparedAuthorId);
    if (previous && preparedAuthorId !== link?.authorId) previous.streamer.pause();
    preparedAuthorId = best.authorId;
    const entry = getAuthorEntry(catalog.authorsById[best.authorId]);
    warmRoom(entry);
    startStreaming(entry);
    enforceAuthorCacheLimit();
  }

  function updateContinuousWing(dt) {
    let coords = link ? doorCoordinates(link.door, camera.position) : null;
    const inPassage = () =>
      Boolean(link) && coords.n < 0 && coords.n > -PASSAGE_LENGTH && Math.abs(coords.t) < link.door.width / 2;

    if (link) {
      const middle = -PASSAGE_LENGTH / 2;
      const aligned = Math.abs(coords.t) < link.door.width;
      if (currentKind === 'category' && aligned && coords.n < middle - 0.2) crossOnFoot('author');
      else if (currentKind === 'author' && coords.n > middle + 0.2) crossOnFoot('category');
    }

    // Doors: one room at a time, so the previous one shuts before the next one opens.
    const wanted = currentKind === 'author' || inPassage() ? link.door : findApproachedDoor();
    if (link && link.door !== wanted) {
      link.door.override = false;
      if (link.door.openProgress < 0.02) unmountLink();
    }
    if (wanted && !link) mountLink(wanted);
    if (link && link.door === wanted) link.door.override = true;
    if (!wanted) prepareNearbyRooms(dt);

    coords = link ? doorCoordinates(link.door, camera.position) : null;
    updateDoorControllers(wing.room.doorControllers, camera, dt);
    updateWingCollisions(coords, inPassage());
    updateWingVisibility(coords);
    warmCheckIn -= dt;
    if (warmCheckIn <= 0) {
      warmCheckIn = 0.5;
      if (link) warmRoom(link.entry);
      warmRoom(wing);
    }
    if (warming.length) warmNextSlice();
  }

  function updateWingCollisions(coords, inPassage) {
    const tooHigh = camera.position.y > PASSAGE_MAX_EYE_Y + 0.02;
    const passable = Boolean(link) && (inPassage || (!tooHigh && link.door.openProgress > 0.3));
    const key = `${link?.authorId ?? ''}|${passable}|${currentKind}`;
    if (key !== segmentsKey) {
      segmentsKey = key;
      const segments = [...wing.room.segments];
      for (const door of wing.room.authorDoors.values()) {
        if (door !== link?.door || (!passable && currentKind === 'category')) {
          segments.push(doorwaySegment(door, 0));
        }
      }
      if (link) {
        segments.push(...passageSegments(link.door), ...link.entry.worldSegments);
        if (!passable && currentKind === 'author') {
          segments.push(doorwaySegment(link.door, -PASSAGE_LENGTH));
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
  function updateWingVisibility(coords) {
    const nave = wing.room;
    const room = link?.entry.room;
    if (!room) {
      nave.group.visible = true;
      setReflectionFade(nave, 1);
      return;
    }
    const { door } = link;
    const behind = -coords.n / PASSAGE_LENGTH;
    const reflections = getQualityProfile().enableFloorReflections;
    // Floors mirror the doorway, so its reflection counts as seeing it.
    const halfT = door.width / 2 + 0.3;
    _doorBox.makeEmpty();
    for (const n of [0.3, -PASSAGE_LENGTH - 0.3]) {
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
    nave.group.visible = behind < 1 || doorwayVisible;
    room.group.visible = behind > 0 || (link.door.openProgress > 0 && doorwayVisible);

    // Each reflective floor renders the scene again: hand over from one to the other
    // halfway through the passage, where neither fills the view.
    setReflectionFade(nave, 1 - THREE.MathUtils.smoothstep(behind, 0, 0.5));
    setReflectionFade(room, THREE.MathUtils.smoothstep(behind, 0.5, 1));
  }

  function setReflectionFade(room, fade) {
    const reflection = room.floorReflection;
    if (!reflection) return;
    reflection.material.uniforms.uFade.value = fade;
    reflection.visible = fade > 0.001 && Boolean(getQualityProfile().enableFloorReflections);
  }

  /** Two-leg route through a walkable door, or null when it has to be a teleport. */
  function getWalkThrough(destination) {
    if (!wing || !destination) return null;
    const entering = destination.kind === 'author' && currentKind === 'category';
    const leaving = destination.kind === 'category' && currentKind === 'author';
    if (!entering && !leaving) return null;
    const door = wing.room.authorDoors.get(entering ? destination.authorId : currentAuthorId);
    if (!door) return null;
    const pose = (n) => {
      const p = doorPoint(door, n);
      const yaw = Math.atan2(door.normalX, door.normalZ) + (entering ? 0 : Math.PI);
      return { position: new THREE.Vector3(p.x, 1.6, p.z), yaw, pitch: 0 };
    };
    return entering
      ? { approach: pose(1.7), through: pose(-PASSAGE_LENGTH - 1.9) }
      : { approach: pose(-PASSAGE_LENGTH - 1.5), through: pose(2.6) };
  }

  // ----------------------------------------------------------------------------------

  function enforceAuthorCacheLimit(maxRooms = getQualityProfile().maxAuthorRooms) {
    if (authorCache.size <= maxRooms) return;
    for (const id of [...authorCache.keys()]) {
      if (authorCache.size <= maxRooms) break;
      if (id === currentAuthorId || id === link?.authorId || id === preparedAuthorId) continue;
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
        if (entry.room === currentRoom || entry === wing) continue;
        categoryCache.delete(id);
        disposeRoom(entry);
      }
      for (const [id, entry] of [...authorCache.entries()]) {
        if (entry.room === currentRoom || entry === link?.entry) continue;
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

    clearStage();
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
    const fadingEntry = link?.entry ?? currentCachedAuthor;
    fadingEntry?.streamer?.updateFadeIns(dt);
    if (wing) {
      updateContinuousWing(dt);
    } else if (currentRoom?.doorControllers?.length) {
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
    getWalkThrough,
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
