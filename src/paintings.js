import { createMiteredFrameGeometry, freezeStaticObject } from './architecture.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CPU_CANVAS,
  loadPaintingTexture,
  getCachedTexture,
  showTexture,
  hideTexture,
} from './textureUtils.js';
import { getQualityProfile } from './qualityProfile.js';
import { getUnitPlaneGeometry, getContactShadowMaterial } from './museumProps.js';
import { mountInstancedModels } from './modelLoader.js';
import {
  getCanvasWeaveNormalMap,
  getGalleryWashTexture,
  registerQualityMaterial,
  setQualityMaterialImpastoNormal,
  applyQualityToMaterial,
} from './materials.js';
import { getAtmosphereMode, getAtmosphereVisualParams } from './atmosphere.js';

let sharedWashMatCached = null;
const sharedInnerMatCache = new Map();
const _paintSlotObj = new THREE.Object3D();
const _paintLocalObj = new THREE.Object3D();
const _paintTmpMat = new THREE.Matrix4();

function getSharedWashMaterial() {
  if (!sharedWashMatCached) {
    const p = getAtmosphereVisualParams(getAtmosphereMode());
    sharedWashMatCached = new THREE.MeshBasicMaterial({
      color: p.washColor,
      map: getGalleryWashTexture(),
      transparent: true,
      opacity: p.washOpacity,
      depthWrite: false,
    });
    sharedWashMatCached.userData.shared = true;
  }
  return sharedWashMatCached;
}

export function applyAtmosphereToPaintingSharedMaterials(mode = getAtmosphereMode()) {
  const p = getAtmosphereVisualParams(mode);
  if (sharedWashMatCached) {
    sharedWashMatCached.opacity = p.washOpacity;
    sharedWashMatCached.color.setHex(p.washColor);
  }
}

function getImpastoStrength(categoryId) {
  if (
    categoryId === 'impresionismo-postimpresionismo' ||
    categoryId === 'simbolismo-modernismo-naif' ||
    categoryId === 'barroco'
  ) {
    return 2.2;
  }
  return 1.4;
}

/**
 * Generates a single tangent-space normal map combining high-frequency linen weave
 * derivatives and Sobel impasto brushstroke gradients so Three.js r160 renders both
 * (since USE_NORMALMAP_TANGENTSPACE and USE_BUMPMAP are mutually exclusive).
 */
function createCombinedImpastoNormalTexture(texture, { impastoStrength = 1.4 } = {}) {
  const img = texture?.image;
  if (!img || !img.width || !img.height || typeof document === 'undefined') return null;
  try {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    if (!texture.flipY) {
      // Bitmaps arrive upside down for WebGL.
      ctx.translate(0, size);
      ctx.scale(1, -1);
    }
    ctx.drawImage(img, 0, 0, size, size);
    const src = ctx.getImageData(0, 0, size, size);
    const data = src.data;
    const luma = new Float32Array(size * size);
    for (let i = 0; i < size * size; i++) {
      const k = i * 4;
      luma[i] = (0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2]) / 255;
    }
    const out = ctx.createImageData(size, size);
    const od = out.data;
    const weaveFreq = Math.PI * 2 * (80 / size);
    const weaveAmp = 0.14;
    for (let y = 0; y < size; y++) {
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(size - 1, y + 1);
      const weftSlope = Math.cos(y * weaveFreq) * weaveAmp;
      for (let x = 0; x < size; x++) {
        const x0 = Math.max(0, x - 1);
        const x1 = Math.min(size - 1, x + 1);
        const warpSlope = Math.cos(x * weaveFreq) * weaveAmp;

        const tl = luma[y0 * size + x0];
        const tc = luma[y0 * size + x];
        const tr = luma[y0 * size + x1];
        const ml = luma[y * size + x0];
        const mr = luma[y * size + x1];
        const bl = luma[y1 * size + x0];
        const bc = luma[y1 * size + x];
        const br = luma[y1 * size + x1];

        const gx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * 0.25 * impastoStrength;
        const gy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * 0.25 * impastoStrength;

        let nx = -(gx + warpSlope);
        let ny = -(gy + weftSlope);
        let nz = 1.0;
        const invLen = 1.0 / Math.hypot(nx, ny, nz);
        nx *= invLen;
        ny *= invLen;
        nz *= invLen;

        const k = (y * size + x) * 4;
        od[k] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
        od[k + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
        od[k + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
        od[k + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    const normalTex = new THREE.CanvasTexture(canvas);
    normalTex.colorSpace = THREE.NoColorSpace;
    normalTex.wrapS = THREE.ClampToEdgeWrapping;
    normalTex.wrapT = THREE.ClampToEdgeWrapping;
    normalTex.needsUpdate = true;
    return normalTex;
  } catch {
    return null;
  }
}

export function applyQualityToPaintingSharedMaterials(
  quality = getQualityProfile(),
  renderer = null,
) {
  for (const mat of sharedInnerMatCache.values()) {
    applyQualityToMaterial(mat, quality, renderer, { forceNeedsUpdate: true });
  }
  if (labelBackingMat) {
    applyQualityToMaterial(labelBackingMat, quality, renderer, { forceNeedsUpdate: true });
  }
}

function getSharedInnerFrameMaterial(style) {
  const key = `${style.innerColor}|${style.innerMetal}`;
  if (sharedInnerMatCache.has(key)) return sharedInnerMatCache.get(key);
  const mat = new THREE.MeshStandardMaterial({
    color: style.innerColor,
    roughness: style.innerMetal > 0.3 ? 0.30 : 0.78,
    metalness: style.innerMetal,
    envMapIntensity: style.innerMetal > 0.3 ? 0.88 : 0.45,
  });
  mat.userData.shared = true;
  registerQualityMaterial(mat, {
    fallbackRoughness: style.innerMetal > 0.3 ? 0.34 : 0.78,
  });
  applyQualityToMaterial(mat, getQualityProfile());
  sharedInnerMatCache.set(key, mat);
  return mat;
}

const CM_TO_M = 0.01;
const FRAME_THICKNESS = 0.065;
const FRAME_DEPTH = 0.07;
const LABEL_HEIGHT = 0.24;
const LABEL_WIDTH = 0.54;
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
  const failed = [];
  const fading = new Set();
  let total = 0;
  let loadedCount = 0;
  let paused = true;
  let disposed = false;
  let activeWorkers = 0;

  // Count valid slots up front so wall wash, drop shadows & label backings can be
  // rendered as 4 shared-material InstancedMeshes for the entire room.
  for (let i = 0; i < paintings.length; i++) {
    if (slots[i]) total += 1;
  }

  let washIM = null;
  let frameShadowIM = null;
  let labelShadowIM = null;
  let labelBackingIM = null;
  let cornerGroup = null;
  const cornerMatrices = [];
  const cornerRotations = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const cornerSigns = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ];
  const enableFrameCorners = getQualityProfile().enableSecondaryDecor;
  const useInstancedDecor = total > 0;

  function computeCornerMatrix(slot, spec, cornerIdx, outMat) {
    const { w, h, innerW, outerW, frameDepth } = spec;
    const hx = w / 2 + innerW + outerW * 0.52;
    const hy = h / 2 + innerW + outerW * 0.52;
    const [sx, sy] = cornerSigns[cornerIdx];
    const scale = outerW / 0.066;

    _paintSlotObj.position.copy(slot.position);
    _paintSlotObj.rotation.set(0, slot.rotationY, 0);
    _paintSlotObj.scale.set(1, 1, 1);
    _paintSlotObj.updateMatrix();

    _paintLocalObj.position.set(sx * hx, sy * hy, frameDepth * 0.27);
    _paintLocalObj.rotation.set(0, 0, cornerRotations[cornerIdx]);
    _paintLocalObj.scale.setScalar(scale);
    _paintLocalObj.updateMatrix();
    outMat.multiplyMatrices(_paintSlotObj.matrix, _paintLocalObj.matrix);
    return outMat;
  }

  function updateCornerInstances(baseIdx, slot, ornamentSpec) {
    if (!cornerGroup || baseIdx < 0 || !ornamentSpec?.enabled) return;
    cornerGroup.traverse((obj) => {
      if (!obj.isInstancedMesh) return;
      for (let k = 0; k < 4; k++) {
        computeCornerMatrix(slot, ornamentSpec, k, _paintTmpMat);
        obj.setMatrixAt(baseIdx + k, _paintTmpMat);
      }
      obj.instanceMatrix.needsUpdate = true;
      obj.computeBoundingBox();
      obj.computeBoundingSphere();
    });
  }

  if (useInstancedDecor) {
    const unitPlane = getUnitPlaneGeometry();
    const backingSpec = getLabelBacking();
    washIM = new THREE.InstancedMesh(unitPlane, getSharedWashMaterial(), total);
    washIM.name = 'paintings:wash';
    washIM.userData.qualityFeature = 'wallWash';
    washIM.visible = getQualityProfile().enableWallWash;
    frameShadowIM = new THREE.InstancedMesh(unitPlane, getContactShadowMaterial(0.34), total);
    frameShadowIM.name = 'paintings:frame-shadows';
    labelShadowIM = new THREE.InstancedMesh(unitPlane, getContactShadowMaterial(0.28), total);
    labelShadowIM.name = 'paintings:label-shadows';
    labelBackingIM = new THREE.InstancedMesh(backingSpec.geometry, backingSpec.material, total);
    labelBackingIM.name = 'paintings:label-backings';

    for (const im of [washIM, frameShadowIM, labelShadowIM, labelBackingIM]) {
      im.castShadow = false;
      im.receiveShadow = false;
      container.add(im);
    }
  }

  function setDecorInstancesForSlot(decorIndex, slot, decorSpec, updateBounds = false) {
    if (!useInstancedDecor || !decorSpec) return;
    const { w, h, totalPad, labelScale } = decorSpec;
    const labelW = LABEL_WIDTH * labelScale;
    const labelH = LABEL_HEIGHT * labelScale;
    const labelY = -h / 2 - totalPad - (labelH / 2 + 0.065);

    _paintSlotObj.position.copy(slot.position);
    _paintSlotObj.rotation.set(0, slot.rotationY, 0);
    _paintSlotObj.scale.set(1, 1, 1);
    _paintSlotObj.updateMatrix();
    const slotMat = _paintSlotObj.matrix;

    _paintLocalObj.rotation.set(0, 0, 0);

    _paintLocalObj.position.set(0, h * 0.16, -0.055);
    _paintLocalObj.scale.set(Math.max(w * 1.8, 1.6), Math.max(h * 1.9, 2.2), 1);
    _paintLocalObj.updateMatrix();
    _paintTmpMat.multiplyMatrices(slotMat, _paintLocalObj.matrix);
    washIM.setMatrixAt(decorIndex, _paintTmpMat);

    _paintLocalObj.position.set(0.018, -0.022, -0.052);
    _paintLocalObj.scale.set(w + totalPad * 2 + 0.18, h + totalPad * 2 + 0.18, 1);
    _paintLocalObj.updateMatrix();
    _paintTmpMat.multiplyMatrices(slotMat, _paintLocalObj.matrix);
    frameShadowIM.setMatrixAt(decorIndex, _paintTmpMat);

    _paintLocalObj.position.set(0.006, labelY - 0.006, -0.006);
    _paintLocalObj.scale.set(labelW + 0.04, labelH + 0.04, 1);
    _paintLocalObj.updateMatrix();
    _paintTmpMat.multiplyMatrices(slotMat, _paintLocalObj.matrix);
    labelShadowIM.setMatrixAt(decorIndex, _paintTmpMat);

    _paintLocalObj.position.set(0, labelY, 0.001);
    _paintLocalObj.scale.set(labelScale, labelScale, 1);
    _paintLocalObj.updateMatrix();
    _paintTmpMat.multiplyMatrices(slotMat, _paintLocalObj.matrix);
    labelBackingIM.setMatrixAt(decorIndex, _paintTmpMat);

    if (updateBounds) {
      for (const im of [washIM, frameShadowIM, labelShadowIM, labelBackingIM]) {
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingBox();
        im.computeBoundingSphere();
      }
    }
  }

  const shownTextures = new Map(); // slot -> painting texture on its canvas

  function setShownTexture(slot, texture) {
    const previous = shownTextures.get(slot);
    if (previous === (texture ?? undefined)) return;
    if (texture) {
      showTexture(texture);
      shownTextures.set(slot, texture);
    } else {
      shownTextures.delete(slot);
    }
    if (previous) hideTexture(previous);
  }

  let decorIdx = 0;
  for (let i = 0; i < paintings.length; i++) {
    const slot = slots[i];
    if (!slot) continue;
    const myDecorIdx = decorIdx++;
    const data = paintings[i];
    const cachedTex = getCachedTexture(data.url);
    delete data.imageBroken;
    delete data.imageErrorCode;

    if (cachedTex) {
      const group = buildPaintingMesh(cachedTex, data, { externalDecor: useInstancedDecor });
      setShownTexture(slot, cachedTex);
      group.position.copy(slot.position);
      group.rotation.y = slot.rotationY;
      group.userData.painting = data;
      group.userData.slot = slot;
      container.add(group);
      freezeStaticObject(group);
      setDecorInstancesForSlot(myDecorIdx, slot, group.userData.decorSpec, false);
      let cornerStartIdx = -1;
      if (enableFrameCorners && group.userData.frameOrnamentSpec?.enabled) {
        cornerStartIdx = cornerMatrices.length;
        for (let k = 0; k < 4; k++) {
          cornerMatrices.push(
            computeCornerMatrix(slot, group.userData.frameOrnamentSpec, k, new THREE.Matrix4()),
          );
        }
      }
      group.userData.cornerStartIdx = cornerStartIdx;
      interactables.push(group);
      loadedCount += 1;
    } else {
      const group = buildPaintingMesh(null, data, {
        loading: true,
        externalDecor: useInstancedDecor,
      });
      group.position.copy(slot.position);
      group.rotation.y = slot.rotationY;
      group.userData.painting = data;
      group.userData.slot = slot;
      container.add(group);
      freezeStaticObject(group);
      setDecorInstancesForSlot(myDecorIdx, slot, group.userData.decorSpec, false);
      let cornerStartIdx = -1;
      if (enableFrameCorners && group.userData.frameOrnamentSpec?.enabled) {
        cornerStartIdx = cornerMatrices.length;
        for (let k = 0; k < 4; k++) {
          cornerMatrices.push(
            computeCornerMatrix(slot, group.userData.frameOrnamentSpec, k, new THREE.Matrix4()),
          );
        }
      }
      group.userData.cornerStartIdx = cornerStartIdx;
      interactables.push(group);
      pending.push({
        index: i,
        decorIndex: myDecorIdx,
        cornerStartIdx,
        data,
        slot,
        group,
      });
    }
  }

  if (enableFrameCorners && cornerMatrices.length > 0) {
    cornerGroup = mountInstancedModels(container, 'frame_corner_ornament', cornerMatrices, {
      castShadow: false,
      receiveShadow: false,
      onMount(instGroup) {
        cornerGroup = instGroup;
        instGroup.userData.qualityFeature = 'secondaryDecor';
        instGroup.visible = getQualityProfile().enableSecondaryDecor;
      },
    });
  }

  if (useInstancedDecor) {
    for (const im of [washIM, frameShadowIM, labelShadowIM, labelBackingIM]) {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingBox();
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      im.updateMatrix();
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
    const targetEmissive = getAtmosphereVisualParams(getAtmosphereMode()).paintingEmissive;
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
      mat.emissiveIntensity = 0.06 + (targetEmissive - 0.06) * ease;
      if (p >= 1) {
        mat.color.setHex(0xffffff);
        mat.emissiveIntensity = targetEmissive;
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
        const newGroup = buildPaintingMesh(texture, data, { externalDecor: useInstancedDecor });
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
        freezeStaticObject(newGroup);
        setDecorInstancesForSlot(entry.decorIndex, slot, newGroup.userData.decorSpec, true);
        if (entry.cornerStartIdx >= 0) {
          newGroup.userData.cornerStartIdx = entry.cornerStartIdx;
          updateCornerInstances(entry.cornerStartIdx, slot, newGroup.userData.frameOrnamentSpec);
        }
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
          const catId = data.categoryId ?? data.category;
          if (catId !== 'arte-japones' && getQualityProfile().enableImpastoRelief) {
            const prevImpasto = canvasMesh.material.userData?.impastoNormalMap;
            if (prevImpasto && !prevImpasto.userData?.shared) prevImpasto.dispose();
            const impastoNormal = createCombinedImpastoNormalTexture(texture, {
              impastoStrength: getImpastoStrength(catId),
            });
            setQualityMaterialImpastoNormal(canvasMesh.material, impastoNormal, 0.42);
          }
          canvasMesh.material.needsUpdate = true;
        }
        delete group.userData.imageBroken;
        delete group.userData.imageErrorCode;
        group.userData.loadState = 'loaded';
        startFadeIn(group);
      }
      setShownTexture(slot, texture);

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
      setShownTexture(slot, null);
      group.userData.imageBroken = true;
      group.userData.imageErrorCode = data.imageErrorCode;
      group.userData.loadState = 'error';
      if (!failed.includes(entry)) failed.push(entry);

      loadedCount += 1;
      onProgress?.(loadedCount, total);
      onPaintingError?.(data);
    }
  }

  function resetEntryToLoading(entry) {
    const { data, group } = entry;
    delete data.imageBroken;
    delete data.imageErrorCode;
    delete group.userData.imageBroken;
    delete group.userData.imageErrorCode;
    group.userData.loadState = 'loading';
    const canvasMesh = group.userData.canvasMesh;
    if (canvasMesh?.material) {
      const prevMap = canvasMesh.material.map;
      const loadingTex = getLoadingPlaceholderTexture();
      if (prevMap && !prevMap.userData?.shared && prevMap !== loadingTex) {
        prevMap.dispose();
      }
      canvasMesh.material.map = loadingTex;
      canvasMesh.material.emissiveMap = loadingTex;
      canvasMesh.material.needsUpdate = true;
    }
  }

  function retryFailed() {
    if (disposed || failed.length === 0) return 0;
    const toRetry = failed.splice(0, failed.length);
    for (const entry of toRetry) {
      loadedCount = Math.max(0, loadedCount - 1);
      resetEntryToLoading(entry);
      pending.push(entry);
    }
    paused = false;
    launchWorkers();
    return toRetry.length;
  }

  function retryPainting(paintingId) {
    if (disposed || !paintingId) return false;
    const fIdx = failed.findIndex((entry) => entry.data.id === paintingId);
    if (fIdx === -1) return false;
    const [entry] = failed.splice(fIdx, 1);
    loadedCount = Math.max(0, loadedCount - 1);
    resetEntryToLoading(entry);
    pending.unshift(entry);
    paused = false;
    launchWorkers();
    return true;
  }

  function refreshQualityTextures(requiredMaxSize = getQualityProfile().maxTextureSize) {
    if (disposed) return 0;
    let queued = 0;
    for (const group of interactables) {
      const data = group.userData?.painting;
      const slot = group.userData?.slot;
      if (!data || !slot || group.userData?.loadState !== 'loaded') continue;
      const curTex = group.userData.canvasMesh?.material?.map;
      const loadedMax = curTex?.userData?.maxTextureSize ?? Infinity;
      const natLong = curTex?.userData?.naturalLongSide ?? 0;
      if (!(natLong > loadedMax && loadedMax < requiredMaxSize)) continue;
      if (pending.some((e) => e.data.id === data.id)) continue;
      const idx = paintings.indexOf(data);
      loadedCount = Math.max(0, loadedCount - 1);
      pending.push({
        index: idx >= 0 ? idx : 0,
        decorIndex: idx >= 0 ? idx : 0,
        cornerStartIdx: group.userData.cornerStartIdx ?? -1,
        data,
        slot,
        group,
      });
      queued += 1;
    }
    if (queued > 0) {
      paused = false;
      launchWorkers();
    }
    return queued;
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
    failed.length = 0;
    fading.clear();
    for (const slot of [...shownTextures.keys()]) setShownTexture(slot, null);
  }

  return {
    interactables,
    total,
    getLoadedCount: () => loadedCount,
    start,
    pause,
    resume,
    retryFailed,
    retryPainting,
    refreshQualityTextures,
    updateFadeIns,
    dispose,
  };
}

function getFrameStyle(categoryId) {
  switch (categoryId) {
    case 'arte-moderno-siglo-xx':
      return {
        outerColor: 0x2a2420,
        outerRough: 0.44,
        outerMetal: 0.12,
        innerColor: 0xf2eee5,
        innerMetal: 0.0,
        outerW: 0.042,
        innerW: 0.014,
        depth: 0.058,
        profileType: 'modern-box',
      };
    case 'arte-japones':
      return {
        outerColor: 0x1e1b18,
        outerRough: 0.38,
        outerMetal: 0.12,
        innerColor: 0xf4efe2,
        innerMetal: 0.0,
        outerW: 0.036,
        innerW: 0.048,
        depth: 0.048,
        profileType: 'japanese-chamfer',
      };
    case 'impresionismo-postimpresionismo':
    case 'simbolismo-modernismo-naif':
      return {
        outerColor: 0xcab27e,
        outerRough: 0.34,
        outerMetal: 0.72,
        innerColor: 0xf4efe4,
        innerMetal: 0.02,
        outerW: 0.058,
        innerW: 0.016,
        depth: 0.072,
        profileType: 'belle-epoque-cove',
      };
    default:
      // Renacimiento, Barroco, Neoclasicismo: antique walnut + gilded gold stepped museum molding
      return {
        outerColor: 0x422d1e,
        outerRough: 0.40,
        outerMetal: 0.18,
        innerColor: 0xc9a66b,
        innerMetal: 0.78,
        outerW: 0.066,
        innerW: 0.02,
        depth: 0.078,
        profileType: 'classical-ogee',
      };
  }
}

/**
 * Generates closed 2D molding profile points [uOutward, zDepth] ordered so that
 * extruded mitered quads produce outward-facing normals around all 4 sides.
 */
function buildFrameProfile(profileType, innerU, outerW, depth) {
  const zBack = -depth * 0.74;
  const zFront = depth * 0.26;
  const u0 = innerU;
  const u1 = innerU + outerW;

  if (profileType === 'modern-box') {
    return [
      [u0, zBack],
      [u1, zBack],
      [u1, zFront],
      [u1 - outerW * 0.22, zFront],
      [u1 - outerW * 0.22, zFront - depth * 0.14],
      [u0 + outerW * 0.18, zFront - depth * 0.14],
      [u0, zFront - depth * 0.26],
    ];
  }

  if (profileType === 'japanese-chamfer') {
    return [
      [u0, zBack],
      [u1, zBack],
      [u1, zFront - depth * 0.28],
      [u1 - outerW * 0.28, zFront],
      [u0 + outerW * 0.20, zFront],
      [u0, zFront - depth * 0.22],
    ];
  }

  if (profileType === 'belle-epoque-cove') {
    return [
      [u0, zBack],
      [u1, zBack],
      [u1, zFront - depth * 0.06],
      [u1 - outerW * 0.10, zFront + depth * 0.04],
      [u1 - outerW * 0.22, zFront],
      [u0 + outerW * 0.56, zFront - depth * 0.24],
      [u0 + outerW * 0.34, zFront - depth * 0.30],
      [u0 + outerW * 0.16, zFront - depth * 0.14],
      [u0, zFront - depth * 0.20],
    ];
  }

  // classical-ogee: stately stepped Renaissance/Baroque museum gallery profile
  return [
    [u0, zBack],
    [u1, zBack],
    [u1, zFront - depth * 0.24],
    [u1 - outerW * 0.09, zFront - depth * 0.10],
    [u1 - outerW * 0.19, zFront + depth * 0.04],
    [u1 - outerW * 0.35, zFront + depth * 0.06],
    [u1 - outerW * 0.50, zFront - depth * 0.12],
    [u1 - outerW * 0.68, zFront - depth * 0.24],
    [u0 + outerW * 0.17, zFront - depth * 0.26],
    [u0 + outerW * 0.11, zFront - depth * 0.12],
    [u0, zFront - depth * 0.18],
  ];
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
    return Math.max(0.72, Math.min(1.0, (w + totalPad * 2) / 0.45));
  }
  return 1.0;
}

function buildPaintingMesh(texture, data, { loading = false, externalDecor = false } = {}) {
  const { w, h } = getPaintingSize(data, texture);
  const style = getScaledFrameStyle(data.categoryId ?? data.category, w, h);

  const group = new THREE.Group();

  const innerW = style.innerW;
  const outerW = style.outerW;
  const frameDepth = style.depth;
  const totalPad = style.totalPad;
  const labelScale = getLabelScale(w, totalPad);

  const quality = getQualityProfile();
  if (!externalDecor) {
    // Soft baked wall spotlight wash behind & above painting
    const washPlane = new THREE.Mesh(getUnitPlaneGeometry(), getSharedWashMaterial());
    washPlane.scale.set(Math.max(w * 1.8, 1.6), Math.max(h * 1.9, 2.2), 1);
    washPlane.position.set(0, h * 0.16, -0.055);
    washPlane.userData.qualityFeature = 'wallWash';
    washPlane.visible = quality.enableWallWash;
    group.add(washPlane);

    // Soft baked drop shadow directly behind frame
    const shadowPlane = new THREE.Mesh(getUnitPlaneGeometry(), getContactShadowMaterial(0.34));
    shadowPlane.scale.set(w + totalPad * 2 + 0.18, h + totalPad * 2 + 0.18, 1);
    shadowPlane.position.set(0.018, -0.022, -0.052);
    group.add(shadowPlane);
  }

  // Molded 45°-mitered outer museum frame (per-painting material so focus highlighter animates cleanly)
  const outerMat = new THREE.MeshStandardMaterial({
    color: style.outerColor,
    roughness: style.outerRough,
    metalness: style.outerMetal,
    emissive: 0x3b2d18,
    emissiveIntensity: 0.04,
    envMapIntensity: style.outerMetal > 0.4 ? 0.92 : 0.65,
  });
  registerQualityMaterial(outerMat, {
    fallbackRoughness: style.outerMetal > 0.4 ? 0.34 : style.outerRough,
  });
  applyQualityToMaterial(outerMat, quality);
  group.userData.frameMaterial = outerMat;

  const innerMat = getSharedInnerFrameMaterial(style);

  const outerProfile = buildFrameProfile(style.profileType, innerW, outerW, frameDepth);
  const frameGeo = createMiteredFrameGeometry(w, h, outerProfile);
  const backingGeo = new THREE.PlaneGeometry(w + 0.01, h + 0.01);
  backingGeo.translate(0, 0, -0.016);
  const outerGeo = mergeGeometries([frameGeo, backingGeo], false);
  frameGeo.dispose();
  backingGeo.dispose();

  const outerFrame = new THREE.Mesh(outerGeo, outerMat);
  outerFrame.castShadow = false;
  outerFrame.receiveShadow = false;
  group.add(outerFrame);

  // Inner gilded fillet / passe-partout with exact 45° mitered bevel
  const innerDepth = frameDepth * 0.54;
  const innerProfile = [
    [0, -frameDepth * 0.52],
    [innerW + 0.002, -frameDepth * 0.52],
    [innerW + 0.002, frameDepth * 0.12 - innerDepth * 0.08],
    [innerW * 0.35, frameDepth * 0.12 - innerDepth * 0.10],
    [0, frameDepth * 0.04 - innerDepth * 0.14],
  ];
  const innerGeo = createMiteredFrameGeometry(w, h, innerProfile);
  const innerFrame = new THREE.Mesh(innerGeo, innerMat);
  innerFrame.receiveShadow = false;
  group.add(innerFrame);

  // Painting canvas with linen weave normal, museum varnish / Japanese glass, and combined impasto normal
  const categoryId = data.categoryId ?? data.category;
  const isJapanese = categoryId === 'arte-japones';
  const displayTex =
    texture ??
    (loading ? getLoadingPlaceholderTexture() : buildPlaceholderTexture(data, w, h));
  const canvasMaterial = new THREE.MeshPhysicalMaterial({
    map: displayTex,
    normalMap: quality.enableNormalMaps ? getCanvasWeaveNormalMap() : null,
    normalScale: new THREE.Vector2(isJapanese ? 0.025 : 0.055, isJapanese ? 0.025 : 0.055),
    roughness: isJapanese ? 0.88 : 0.76,
    metalness: 0.0,
    clearcoat: isJapanese ? 0.72 : 0.34,
    clearcoatRoughness: isJapanese ? 0.06 : 0.28,
    reflectivity: isJapanese ? 0.65 : 0.45,
    envMapIntensity: isJapanese ? 0.38 : 0.26,
    emissive: 0xffffff,
    emissiveMap: displayTex,
    emissiveIntensity: getAtmosphereVisualParams(getAtmosphereMode()).paintingEmissive,
  });
  canvasMaterial.userData.isPaintingCanvas = true;
  canvasMaterial.userData.categoryId = categoryId;
  registerQualityMaterial(canvasMaterial, { fallbackRoughness: isJapanese ? 0.88 : 0.82 });
  if (texture && !isJapanese && quality.enableImpastoRelief) {
    const impastoNormal = createCombinedImpastoNormalTexture(texture, {
      impastoStrength: getImpastoStrength(categoryId),
    });
    if (impastoNormal) {
      setQualityMaterialImpastoNormal(canvasMaterial, impastoNormal, 0.42);
    }
  }
  applyQualityToMaterial(canvasMaterial, quality);
  const canvas = new THREE.Mesh(new THREE.PlaneGeometry(w, h), canvasMaterial);
  canvas.position.z = 0.002;
  canvas.userData.painting = data;
  group.add(canvas);

  const label = buildLabel(data, labelScale, externalDecor);
  const scaledLabelH = LABEL_HEIGHT * labelScale;
  label.position.set(0, -h / 2 - totalPad - (scaledLabelH / 2 + 0.065), 0.008);
  group.add(label);

  group.userData.painting = data;
  group.userData.canvasMesh = canvas;
  group.userData.builtSize = { w, h };
  group.userData.decorSpec = { w, h, totalPad, labelScale };
  group.userData.frameOrnamentSpec = {
    w,
    h,
    innerW,
    outerW,
    frameDepth,
    enabled:
      style.profileType === 'classical-ogee' ||
      style.profileType === 'belle-epoque-cove',
  };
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
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'bumpMap']) {
        const tex = mat[key];
        if (tex && !tex.userData?.shared) tex.dispose();
      }
      const impastoTex = mat.userData?.impastoNormalMap;
      if (impastoTex && !impastoTex.userData?.shared) impastoTex.dispose();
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
  const ctx = c.getContext('2d', CPU_CANVAS);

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
    labelBackingGeo = new THREE.BoxGeometry(LABEL_WIDTH + 0.016, LABEL_HEIGHT + 0.016, 0.012);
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
    registerQualityMaterial(labelBackingMat, { fallbackRoughness: 0.45 });
    applyQualityToMaterial(labelBackingMat, getQualityProfile());
  }
  return { geometry: labelBackingGeo, material: labelBackingMat };
}

function buildLabel(data, labelScale = 1, externalDecor = false) {
  const quality = getQualityProfile();
  const W = 900;
  const H = 400;
  const resScale = quality.tier === 'high' ? 1.2 : quality.tier === 'medium' ? 1.0 : 0.75;
  const c = document.createElement('canvas');
  c.width = Math.round(W * resScale);
  c.height = Math.round(H * resScale);
  const ctx = c.getContext('2d', CPU_CANVAS);
  ctx.scale(resScale, resScale);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#faf6ee');
  bg.addColorStop(1, '#efe8da');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(155, 126, 82, 0.28)';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, W - 28, H - 28);

  ctx.fillStyle = '#b08a49';
  ctx.fillRect(28, 28, 5, H - 56);

  const textX = 52;
  const textRight = W - 40;
  const textWidth = textRight - textX;

  // Eyebrow: uppercase author on left, painting year on right
  ctx.textBaseline = 'top';
  const yearText = data.year ? String(data.year) : '';
  let yearReserve = 0;
  if (yearText) {
    ctx.fillStyle = '#7a5b2c';
    ctx.font = '600 23px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'right';
    ctx.fillText(yearText, textRight, 31);
    yearReserve = ctx.measureText(yearText).width + 20;
  }
  if (data.author) {
    ctx.fillStyle = '#7a5b2c';
    ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(
      ellipsize(ctx, String(data.author).toUpperCase(), Math.max(80, textWidth - yearReserve)),
      textX,
      32,
    );
  }

  // Title: 38px if fits in 1 line, else 32px wrapped up to 2 lines
  ctx.textAlign = 'left';
  ctx.fillStyle = '#16120e';
  const rawTitle = String(data.title ?? '');
  ctx.font = '600 38px Georgia, "Times New Roman", serif';
  const fitsSingleLine = ctx.measureText(rawTitle).width <= textWidth;
  let titleEndY;
  let descMaxLines;
  if (fitsSingleLine) {
    ctx.fillText(rawTitle, textX, 66);
    titleEndY = 112;
    descMaxLines = 3;
  } else {
    ctx.font = '600 32px Georgia, "Times New Roman", serif';
    const titleLines = wrapTextLines(ctx, rawTitle, textWidth, 2);
    titleLines.forEach((entry, index) => {
      ctx.fillText(entry, textX, 66 + index * 38);
    });
    titleEndY = 66 + titleLines.length * 38;
    descMaxLines = titleLines.length <= 1 ? 3 : 2;
  }

  // Hairline rule below title
  const ruleY = titleEndY + 14;
  ctx.strokeStyle = 'rgba(176, 138, 73, 0.42)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(textX, ruleY);
  ctx.lineTo(textRight, ruleY);
  ctx.stroke();

  // Curatorial description
  if (data.description) {
    ctx.fillStyle = '#332b23';
    ctx.font = '400 21px Georgia, "Times New Roman", serif';
    const descStartY = ruleY + 14;
    const descLineH = 29;
    const availLines = Math.max(1, Math.min(descMaxLines, Math.floor((352 - descStartY) / descLineH)));
    const descLines = wrapTextLines(ctx, data.description, textWidth, availLines);
    descLines.forEach((entry, index) => {
      ctx.fillText(entry, textX, descStartY + index * descLineH);
    });
  }

  // Technical footer
  const footerParts = [data.medium, formatPaintingDimensions(data), data.collection].filter(Boolean);
  if (footerParts.length > 0) {
    ctx.fillStyle = '#6b5f50';
    ctx.font = '500 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(ellipsize(ctx, footerParts.join('  ·  '), textWidth), textX, 362);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = quality.anisotropy;

  const labelW = LABEL_WIDTH * labelScale;
  const labelH = LABEL_HEIGHT * labelScale;

  const labelMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.14,
    emissive: 0xffffff,
    emissiveMap: tex,
    emissiveIntensity: getAtmosphereVisualParams(getAtmosphereMode()).paintingEmissive * 0.78,
  });
  labelMat.userData.isPlaqueSurface = true;
  registerQualityMaterial(labelMat, { fallbackRoughness: 0.88 });
  applyQualityToMaterial(labelMat, quality);

  const card = new THREE.Mesh(getUnitPlaneGeometry(), labelMat);
  card.scale.set(labelW, labelH, 1);

  if (externalDecor) {
    return card;
  }

  const group = new THREE.Group();
  group.add(card);

  const backingSpec = getLabelBacking();
  const backing = new THREE.Mesh(backingSpec.geometry, backingSpec.material);
  backing.scale.set(labelScale, labelScale, 1);
  backing.position.z = -0.007;
  group.add(backing);

  const shadow = new THREE.Mesh(
    getUnitPlaneGeometry(),
    getContactShadowMaterial(0.28),
  );
  shadow.scale.set(labelW + 0.04, labelH + 0.04, 1);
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
