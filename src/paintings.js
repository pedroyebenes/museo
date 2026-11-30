import * as THREE from 'three';
import { loadPaintingTexture, getCachedTexture } from './textureUtils.js';
import { getQualityProfile } from './qualityProfile.js';
import {
  getCanvasWeaveNormalMap,
  getGalleryWashTexture,
  getSoftShadowTexture,
} from './materials.js';

const CM_TO_M = 0.01;
const FRAME_THICKNESS = 0.065;
const FRAME_DEPTH = 0.07;
const LABEL_HEIGHT = 0.17;
const LABEL_WIDTH = 0.50;
const FALLBACK_LONG_SIDE = 2.0;
const PAINTING_LOAD_CONCURRENCY = 4;

export const PAINTING_LAYOUT = {
  labelHeight: LABEL_HEIGHT,
  labelWidth: LABEL_WIDTH,
  labelGap: 0.08,
  frameThickness: FRAME_THICKNESS,
  floorClearance: 0.2,
  ceilingClearance: 0.48,
  wallPadding: 1.5,
  paintingGap: 0.85,
  eyeHeight: 1.6,
};

function labelBelowExtent(labelScale = 1) {
  const labelH = PAINTING_LAYOUT.labelHeight * labelScale;
  return labelH + PAINTING_LAYOUT.labelGap + labelH / 2;
}

export function computePaintingCenterY(
  canvasHeight,
  framePad = PAINTING_LAYOUT.frameThickness,
  labelScale = 1,
) {
  const { floorClearance, eyeHeight } = PAINTING_LAYOUT;
  const labelBelow = labelBelowExtent(labelScale);
  const bottomIfCentered = eyeHeight - canvasHeight / 2 - labelBelow;
  if (bottomIfCentered >= floorClearance) {
    return eyeHeight;
  }
  return floorClearance + canvasHeight / 2 + framePad + labelBelow;
}

export function getPaintingDimensionsMeters(data) {
  const { width, height } = data.dimensions ?? {};
  if (width > 0 && height > 0) {
    return { w: width * CM_TO_M, h: height * CM_TO_M };
  }
  return null;
}

export function formatPaintingDimensions(data) {
  const { width, height } = data.dimensions ?? {};
  if (width > 0 && height > 0) {
    return `${width} × ${height} cm`;
  }
  return null;
}

export function getPaintingLayoutExtents(data) {
  const dims = getPaintingDimensionsMeters(data) ?? {
    w: FALLBACK_LONG_SIDE,
    h: FALLBACK_LONG_SIDE,
  };
  const categoryId = data.categoryId ?? data.category;
  const style = getScaledFrameStyle(categoryId, dims.w, dims.h);
  const labelScale = getLabelScale(dims.w, style.totalPad);
  const framedWidth = dims.w + style.totalPad * 2;
  const labelWidth = LABEL_WIDTH * labelScale;
  const labelBelow = labelBelowExtent(labelScale);
  return {
    width: Math.max(framedWidth, labelWidth),
    height: dims.h + style.totalPad * 2 + labelBelow,
    canvasH: dims.h,
    framePad: style.totalPad,
    labelScale,
  };
}

export function placePaintingsProgressive(
  container,
  slots,
  paintings,
  {
    renderer,
    priorityPaintingId = null,
    onProgress,
    onPaintingReady,
    onPaintingError,
    onReplaceInteractable,
    concurrency = PAINTING_LOAD_CONCURRENCY,
  } = {},
) {
  const interactables = [];
  const pending = [];
  const fading = new Set();
  let total = 0;
  let loadedCount = 0;
  let paused = true;
  let disposed = false;
  let activeWorkers = 0;

  for (let i = 0; i < paintings.length; i++) {
    const slot = slots[i];
    if (!slot) continue;
    total += 1;
    const data = paintings[i];
    const cachedTex = getCachedTexture(data.url);
    delete data.imageBroken;
    delete data.imageErrorCode;

    if (cachedTex) {
      const group = buildPaintingMesh(cachedTex, data);
      group.position.copy(slot.position);
      group.rotation.y = slot.rotationY;
      group.userData.painting = data;
      group.userData.slot = slot;
      container.add(group);
      interactables.push(group);
      loadedCount += 1;
    } else {
      const group = buildPaintingMesh(null, data, { loading: true });
      group.position.copy(slot.position);
      group.rotation.y = slot.rotationY;
      group.userData.painting = data;
      group.userData.slot = slot;
      container.add(group);
      interactables.push(group);
      pending.push({ index: i, data, slot, group });
    }
  }

  function sortPending(targetId) {
    const sideRank = (side) => (side === 'N' ? 0 : 1);
    pending.sort((a, b) => {
      const ap = targetId && a.data.id === targetId ? 0 : 1;
      const bp = targetId && b.data.id === targetId ? 0 : 1;
      if (ap !== bp) return ap - bp;
      const ar = sideRank(a.slot.side);
      const br = sideRank(b.slot.side);
      if (ar !== br) return ar - br;
      return a.index - b.index;
    });
  }

  sortPending(priorityPaintingId);

  function startFadeIn(group) {
    const mat = group.userData.canvasMesh?.material;
    if (!mat) return;
    group.userData.fadeProgress = 0;
    mat.color.setHex(0x888074);
    mat.emissiveIntensity = 0.06;
    fading.add(group);
  }

  function updateFadeIns(dt) {
    if (fading.size === 0 || disposed) return;
    const step = dt / 0.22;
    for (const group of fading) {
      const mat = group.userData.canvasMesh?.material;
      if (!mat) {
        fading.delete(group);
        continue;
      }
      const p = Math.min(1, (group.userData.fadeProgress ?? 0) + step);
      group.userData.fadeProgress = p;
      const ease = p * (2 - p);
      const c = 0.53 + 0.47 * ease;
      mat.color.setRGB(c, c * 0.99 + 0.01 * ease, c * 0.96 + 0.04 * ease);
      mat.emissiveIntensity = 0.06 + 0.19 * ease;
      if (p >= 1) {
        mat.color.setHex(0xffffff);
        mat.emissiveIntensity = 0.25;
        fading.delete(group);
      }
    }
  }

  async function processEntry(entry) {
    const { data, slot } = entry;
    const group = entry.group;
    try {
      const texture = await loadPaintingTexture(data.url, renderer);
      if (disposed) return;

      delete data.imageBroken;
      delete data.imageErrorCode;

      const builtSize = group.userData.builtSize;
      const nextSize = getPaintingSize(data, texture);
      const aspectMismatch =
        !builtSize ||
        Math.abs(Math.log((nextSize.w / nextSize.h) / (builtSize.w / builtSize.h))) > 0.14;

      if (aspectMismatch) {
        const newGroup = buildPaintingMesh(texture, data);
        newGroup.position.copy(slot.position);
        newGroup.rotation.y = slot.rotationY;
        newGroup.userData.painting = data;
        newGroup.userData.slot = slot;
        if (group.userData.frameMaterial && newGroup.userData.frameMaterial) {
          newGroup.userData.frameMaterial.emissiveIntensity =
            group.userData.frameMaterial.emissiveIntensity;
        }
        container.remove(group);
        disposePaintingGroup(group);
        container.add(newGroup);
        entry.group = newGroup;
        const idx = interactables.indexOf(group);
        if (idx !== -1) interactables[idx] = newGroup;
        onReplaceInteractable?.(group, newGroup);
        startFadeIn(newGroup);
      } else {
        const canvasMesh = group.userData.canvasMesh;
        if (canvasMesh?.material) {
          canvasMesh.material.map = texture;
          canvasMesh.material.emissiveMap = texture;
          canvasMesh.material.needsUpdate = true;
        }
        delete group.userData.imageBroken;
        delete group.userData.imageErrorCode;
        group.userData.loadState = 'loaded';
        startFadeIn(group);
      }

      loadedCount += 1;
      onProgress?.(loadedCount, total);
      onPaintingReady?.(data);
    } catch (err) {
      if (disposed) return;
      console.error(`No pude cargar el cuadro "${data.title}":`, err);
      data.imageErrorCode = imageErrorCode(err);
      data.imageBroken = true;
      const built = group.userData.builtSize ?? { w: FALLBACK_LONG_SIDE, h: FALLBACK_LONG_SIDE };
      const placeholderTex = buildPlaceholderTexture(data, built.w, built.h);
      const canvasMesh = group.userData.canvasMesh;
      if (canvasMesh?.material) {
        canvasMesh.material.map = placeholderTex;
        canvasMesh.material.emissiveMap = placeholderTex;
        canvasMesh.material.needsUpdate = true;
      }
      group.userData.imageBroken = true;
      group.userData.imageErrorCode = data.imageErrorCode;
      group.userData.loadState = 'error';

      loadedCount += 1;
      onProgress?.(loadedCount, total);
      onPaintingError?.(data);
    }
  }

  async function runWorker() {
    while (!paused && !disposed && pending.length > 0) {
      const entry = pending.shift();
      if (!entry) break;
      await processEntry(entry);
    }
  }

  function launchWorkers() {
    if (paused || disposed || pending.length === 0) return;
    const limit = Math.max(1, Math.min(pending.length + activeWorkers, Math.floor(concurrency) || 1));
    while (activeWorkers < limit && pending.length > 0) {
      activeWorkers += 1;
      runWorker().finally(() => {
        activeWorkers -= 1;
        if (!paused && !disposed && pending.length > 0) {
          launchWorkers();
        }
      });
    }
  }

  function start(newPriorityId) {
    resume(newPriorityId);
  }

  function resume(newPriorityId) {
    if (disposed || pending.length === 0) return;
    paused = false;
    if (newPriorityId) sortPending(newPriorityId);
    launchWorkers();
  }

  function pause() {
    paused = true;
  }

  function dispose() {
    disposed = true;
    paused = true;
    pending.length = 0;
    fading.clear();
  }

  return {
    interactables,
    total,
    getLoadedCount: () => loadedCount,
    start,
    pause,
    resume,
    updateFadeIns,
    dispose,
  };
}

export async function placePaintings(
  container,
  slots,
  paintings,
  {
    renderer,
    onProgress,
    concurrency = PAINTING_LOAD_CONCURRENCY,
  } = {},
) {
  const interactables = [];
  let loaded = 0;
  const total = paintings.filter((_, i) => slots[i]).length;

  const report = () => {
    loaded += 1;
    onProgress?.(loaded, total);
  };

  await runLimited(paintings, concurrency, async (data, i) => {
    const slot = slots[i];
    if (!slot) return;
    try {
      const texture = await loadPaintingTexture(data.url, renderer);
      delete data.imageBroken;
      delete data.imageErrorCode;
      const group = buildPaintingMesh(texture, data);
      group.position.copy(slot.position);
      group.rotation.y = slot.rotationY;
      group.userData.painting = data;
      container.add(group);
      interactables.push(group);
    } catch (err) {
      console.error(`No pude cargar el cuadro "${data.title}":`, err);
      data.imageErrorCode = imageErrorCode(err);
      const group = buildPaintingMesh(null, data);
      group.position.copy(slot.position);
      group.rotation.y = slot.rotationY;
      group.userData.painting = data;
      container.add(group);
      interactables.push(group);
    } finally {
      report();
    }
  });

  return interactables;
}

async function runLimited(items, concurrency, worker) {
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency) || 1));
  let next = 0;

  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        await worker(items[index], index);
      }
    }),
  );
}

function getFrameStyle(categoryId) {
  switch (categoryId) {
    case 'arte-moderno-siglo-xx':
      return {
        outerColor: 0x2a2420,
        outerRough: 0.45,
        outerMetal: 0.08,
        innerColor: 0xf2eee5,
        innerMetal: 0.0,
        outerW: 0.042,
        innerW: 0.014,
        depth: 0.055,
      };
    case 'arte-japones':
      return {
        outerColor: 0x1e1b18,
        outerRough: 0.4,
        outerMetal: 0.1,
        innerColor: 0xf4efe2,
        innerMetal: 0.0,
        outerW: 0.036,
        innerW: 0.048,
        depth: 0.045,
      };
    case 'impresionismo-postimpresionismo':
    case 'simbolismo-modernismo-naif':
      return {
        outerColor: 0xcab27e,
        outerRough: 0.36,
        outerMetal: 0.68,
        innerColor: 0xf4efe4,
        innerMetal: 0.02,
        outerW: 0.056,
        innerW: 0.016,
        depth: 0.068,
      };
    default:
      // Renacimiento, Barroco, Neoclasicismo: antique walnut + gilded gold bevel
      return {
        outerColor: 0x422d1e,
        outerRough: 0.42,
        outerMetal: 0.16,
        innerColor: 0xc9a66b,
        innerMetal: 0.72,
        outerW: 0.064,
        innerW: 0.02,
        depth: 0.075,
      };
  }
}

function getFrameScale(w, h) {
  const minSide = Math.min(w, h);
  if (minSide < 0.55) return Math.max(0.32, minSide / 0.55);
  if (minSide > 2.2) return Math.min(1.45, 1 + (minSide - 2.2) * 0.12);
  return 1.0;
}

function getScaledFrameStyle(categoryId, w, h) {
  const base = getFrameStyle(categoryId);
  const scale = getFrameScale(w, h);
  const outerW = base.outerW * scale;
  const innerW = base.innerW * scale;
  const depth = base.depth * scale;
  return {
    ...base,
    outerW,
    innerW,
    depth,
    totalPad: outerW + innerW,
  };
}

function getLabelScale(w, totalPad) {
  if (w < 0.42) {
    return Math.max(0.58, Math.min(1.0, (w + totalPad * 2) / 0.45));
  }
  return 1.0;
}

function buildPaintingMesh(texture, data, { loading = false } = {}) {
  const { w, h } = getPaintingSize(data, texture);
  const style = getScaledFrameStyle(data.categoryId ?? data.category, w, h);

  const group = new THREE.Group();

  const innerW = style.innerW;
  const outerW = style.outerW;
  const frameDepth = style.depth;
  const totalPad = style.totalPad;
  const labelScale = getLabelScale(w, totalPad);

  // Soft baked wall spotlight wash behind & above painting
  const washMat = new THREE.MeshBasicMaterial({
    map: getGalleryWashTexture(),
    transparent: true,
    opacity: 0.15,
    depthWrite: false,
  });
  const washPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.max(w * 1.8, 1.6), Math.max(h * 1.9, 2.2)),
    washMat,
  );
  washPlane.position.set(0, h * 0.16, -0.045);
  group.add(washPlane);

  // Soft baked drop shadow directly behind frame
  const shadowMat = new THREE.MeshBasicMaterial({
    map: getSoftShadowTexture(),
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(w + totalPad * 2 + 0.18, h + totalPad * 2 + 0.18),
    shadowMat,
  );
  shadowPlane.position.set(0.018, -0.022, -0.042);
  group.add(shadowPlane);

  // Molded 4-bar outer frame (per-painting material so focus highlighter animates cleanly)
  const outerMat = new THREE.MeshStandardMaterial({
    color: style.outerColor,
    roughness: style.outerRough,
    metalness: style.outerMetal,
    emissive: 0x3b2d18,
    emissiveIntensity: 0.04,
    envMapIntensity: 0.65,
  });
  group.userData.frameMaterial = outerMat;

  const innerMat = new THREE.MeshStandardMaterial({
    color: style.innerColor,
    roughness: style.innerMetal > 0.3 ? 0.35 : 0.78,
    metalness: style.innerMetal,
    envMapIntensity: 0.55,
  });

  // Outer perimeter bars
  const topBotW = w + totalPad * 2;
  const sideH = h + innerW * 2;
  const outerZ = -frameDepth / 2 + 0.015;

  const topBar = new THREE.Mesh(new THREE.BoxGeometry(topBotW, outerW, frameDepth), outerMat);
  topBar.position.set(0, h / 2 + innerW + outerW / 2, outerZ);
  topBar.castShadow = true;
  group.add(topBar);

  const botBar = new THREE.Mesh(new THREE.BoxGeometry(topBotW, outerW, frameDepth), outerMat);
  botBar.position.set(0, -(h / 2 + innerW + outerW / 2), outerZ);
  botBar.castShadow = true;
  group.add(botBar);

  const leftBar = new THREE.Mesh(new THREE.BoxGeometry(outerW, sideH, frameDepth), outerMat);
  leftBar.position.set(-(w / 2 + innerW + outerW / 2), 0, outerZ);
  leftBar.castShadow = true;
  group.add(leftBar);

  const rightBar = new THREE.Mesh(new THREE.BoxGeometry(outerW, sideH, frameDepth), outerMat);
  rightBar.position.set(w / 2 + innerW + outerW / 2, 0, outerZ);
  rightBar.castShadow = true;
  group.add(rightBar);

  // Inner fillet / passe-partout bars
  const innerDepth = frameDepth * 0.68;
  const innerZ = -innerDepth / 2 + 0.008;
  const iTopBotW = w + innerW * 2;

  const iTop = new THREE.Mesh(new THREE.BoxGeometry(iTopBotW, innerW, innerDepth), innerMat);
  iTop.position.set(0, h / 2 + innerW / 2, innerZ);
  group.add(iTop);

  const iBot = new THREE.Mesh(new THREE.BoxGeometry(iTopBotW, innerW, innerDepth), innerMat);
  iBot.position.set(0, -(h / 2 + innerW / 2), innerZ);
  group.add(iBot);

  const iLeft = new THREE.Mesh(new THREE.BoxGeometry(innerW, h, innerDepth), innerMat);
  iLeft.position.set(-(w / 2 + innerW / 2), 0, innerZ);
  group.add(iLeft);

  const iRight = new THREE.Mesh(new THREE.BoxGeometry(innerW, h, innerDepth), innerMat);
  iRight.position.set(w / 2 + innerW / 2, 0, innerZ);
  group.add(iRight);

  // Backing board behind canvas so nothing is hollow
  const backing = new THREE.Mesh(
    new THREE.PlaneGeometry(w + 0.01, h + 0.01),
    outerMat,
  );
  backing.position.z = -0.012;
  group.add(backing);

  // Painting canvas with subtle linen weave normal & luminous gallery lighting integration
  const displayTex =
    texture ??
    (loading ? getLoadingPlaceholderTexture() : buildPlaceholderTexture(data, w, h));
  const canvasMaterial = new THREE.MeshStandardMaterial({
    map: displayTex,
    normalMap: getCanvasWeaveNormalMap(),
    normalScale: new THREE.Vector2(0.05, 0.05),
    roughness: 0.84,
    metalness: 0.0,
    envMapIntensity: 0.15,
    emissive: 0xffffff,
    emissiveMap: displayTex,
    emissiveIntensity: 0.25,
  });
  const canvas = new THREE.Mesh(new THREE.PlaneGeometry(w, h), canvasMaterial);
  canvas.position.z = 0.002;
  canvas.userData.painting = data;
  group.add(canvas);

  const label = buildLabel(data, labelScale);
  const scaledLabelH = LABEL_HEIGHT * labelScale;
  label.position.set(0, -h / 2 - totalPad - (scaledLabelH / 2 + 0.065), 0.004);
  group.add(label);

  group.userData.painting = data;
  group.userData.canvasMesh = canvas;
  group.userData.builtSize = { w, h };
  group.userData.maxSpanM = Math.max(w, h);
  if (texture) {
    group.userData.loadState = 'loaded';
  } else if (loading) {
    group.userData.loadState = 'loading';
  } else {
    group.userData.loadState = 'error';
    group.userData.imageBroken = true;
    data.imageBroken = true;
    group.userData.imageErrorCode = data.imageErrorCode;
  }
  return group;
}

function disposePaintingGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry && !obj.geometry.userData?.shared) obj.geometry.dispose();
    const materials = Array.isArray(obj.material)
      ? obj.material
      : obj.material
        ? [obj.material]
        : [];
    for (const mat of materials) {
      if (!mat || mat.userData?.shared) continue;
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
        const tex = mat[key];
        if (tex && !tex.userData?.shared) tex.dispose();
      }
      mat.dispose();
    }
  });
}

let loadingPlaceholderTexCached = null;

function getLoadingPlaceholderTexture() {
  if (loadingPlaceholderTexCached) return loadingPlaceholderTexCached;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#ede7dc';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(180, 148, 92, 0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 14, size - 28, size - 28);

  ctx.fillStyle = '#8b775a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'italic 500 24px Georgia, "Times New Roman", serif';
  ctx.fillText('Cargando obra…', size / 2, size / 2);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  loadingPlaceholderTexCached = tex;
  return tex;
}

function imageErrorCode(err) {
  return err?.imageHttpStatus ? `HTTP ${err.imageHttpStatus}` : null;
}

function buildPlaceholderTexture(data, w, h) {
  const longSide = 768;
  const aspect = w / h;
  const c = document.createElement('canvas');
  c.width = aspect >= 1 ? longSide : Math.round(longSide * aspect);
  c.height = aspect >= 1 ? Math.round(longSide / aspect) : longSide;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#f2ede3';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(180, 148, 92, 0.55)';
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, c.width - 24, c.height - 24);

  ctx.fillStyle = '#8b6d3f';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 28px Georgia, "Times New Roman", serif';
  const unavailableText = data.imageErrorCode
    ? `Imagen no disponible (${data.imageErrorCode})`
    : 'Imagen no disponible';
  ctx.fillText(
    ellipsize(ctx, unavailableText, c.width - 48),
    c.width / 2,
    c.height / 2 - 16,
  );

  ctx.fillStyle = '#5c5346';
  ctx.font = '400 22px -apple-system, "Segoe UI", sans-serif';
  ctx.fillText(
    ellipsize(ctx, data.title ?? '', c.width - 48),
    c.width / 2,
    c.height / 2 + 22,
  );

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getPaintingSize(data, texture) {
  const { width, height } = data.dimensions ?? {};
  let w = 0;
  let h = 0;

  if (width > 0 && height > 0) {
    w = width * CM_TO_M;
    h = height * CM_TO_M;
  } else if (texture?.image?.width > 0 && texture?.image?.height > 0) {
    const aspect = texture.image.width / texture.image.height;
    if (aspect >= 1) {
      w = FALLBACK_LONG_SIDE;
      h = FALLBACK_LONG_SIDE / aspect;
    } else {
      w = FALLBACK_LONG_SIDE * aspect;
      h = FALLBACK_LONG_SIDE;
    }
    return { w, h };
  } else {
    return { w: FALLBACK_LONG_SIDE, h: FALLBACK_LONG_SIDE };
  }

  // Runtime aspect-ratio safeguard: never stretch a painting if JSON ratio disagrees > 14%
  if (texture?.image?.width > 0 && texture?.image?.height > 0) {
    const imgAspect = texture.image.width / texture.image.height;
    const dimAspect = w / h;
    if (Math.abs(Math.log(imgAspect / dimAspect)) > 0.14) {
      const area = w * h;
      w = Math.sqrt(area * imgAspect);
      h = Math.sqrt(area / imgAspect);
    }
  }

  return { w, h };
}

let labelBackingGeo = null;
let labelBackingMat = null;

function getLabelBacking() {
  if (!labelBackingGeo) {
    labelBackingGeo = new THREE.BoxGeometry(LABEL_WIDTH + 0.012, LABEL_HEIGHT + 0.012, 0.012);
    labelBackingGeo.userData.shared = true;
  }
  if (!labelBackingMat) {
    labelBackingMat = new THREE.MeshStandardMaterial({
      color: 0x26201a,
      roughness: 0.45,
      metalness: 0.55,
      envMapIntensity: 0.65,
    });
    labelBackingMat.userData.shared = true;
  }
  return { geometry: labelBackingGeo, material: labelBackingMat };
}

function buildLabel(data, labelScale = 1) {
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 256;
  const ctx = c.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, c.height);
  bg.addColorStop(0, '#211c18');
  bg.addColorStop(1, '#161310');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.strokeStyle = '#c9a66b';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, c.width - 8, c.height - 8);

  ctx.strokeStyle = 'rgba(245, 238, 220, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, c.width - 28, c.height - 28);

  const textWidth = c.width - 60;
  const textX = 30;

  ctx.fillStyle = '#f7f1e3';
  ctx.font = '600 38px Georgia, "Times New Roman", serif';
  ctx.textBaseline = 'middle';
  const titleLines = wrapTextLines(ctx, data.title ?? '', textWidth, 2);
  const titleStartY = titleLines.length <= 1 ? 92 : 66;
  titleLines.forEach((entry, index) => {
    ctx.fillText(entry, textX, titleStartY + index * 44);
  });

  ctx.strokeStyle = 'rgba(201, 166, 107, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(textX, 162);
  ctx.lineTo(c.width - textX, 162);
  ctx.stroke();

  ctx.fillStyle = '#d9ccb6';
  ctx.font = '500 25px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const metaParts = [];
  if (data.author && data.year) metaParts.push(`${data.author} · ${data.year}`);
  const size = formatPaintingDimensions(data);
  if (size) metaParts.push(size);
  ctx.fillText(
    ellipsize(ctx, metaParts.join(' · '), textWidth),
    textX,
    204,
  );

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = getQualityProfile().anisotropy;

  const labelW = LABEL_WIDTH * labelScale;
  const labelH = LABEL_HEIGHT * labelScale;

  const group = new THREE.Group();
  const card = new THREE.Mesh(
    new THREE.PlaneGeometry(labelW, labelH),
    new THREE.MeshBasicMaterial({ map: tex }),
  );
  group.add(card);

  const backingSpec = getLabelBacking();
  const backing = new THREE.Mesh(backingSpec.geometry, backingSpec.material);
  backing.scale.set(labelScale, labelScale, 1);
  backing.position.z = -0.007;
  group.add(backing);

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(labelW + 0.04, labelH + 0.04),
    new THREE.MeshBasicMaterial({
      map: getSoftShadowTexture(),
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }),
  );
  shadow.position.set(0.006, -0.006, -0.014);
  group.add(shadow);

  return group;
}

function wrapTextLines(ctx, text, maxWidth, maxLines) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }

    if (line) lines.push(line);
    line = word;

    if (lines.length >= maxLines) {
      const rest = words.slice(i).join(' ');
      const merged = lines[maxLines - 1] ? `${lines[maxLines - 1]} ${rest}` : rest;
      lines[maxLines - 1] = ellipsize(ctx, merged, maxWidth);
      line = '';
      break;
    }
  }

  if (line) {
    if (lines.length < maxLines) lines.push(line);
    else lines[maxLines - 1] = ellipsize(ctx, `${lines[maxLines - 1]} ${line}`, maxWidth);
  }

  return lines.slice(0, maxLines);
}

function ellipsize(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ell = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + ell).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + ell;
}
