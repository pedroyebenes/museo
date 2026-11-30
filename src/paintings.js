import * as THREE from 'three';
import { loadPaintingTexture } from './textureUtils.js';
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

function labelBelowExtent() {
  return (
    PAINTING_LAYOUT.labelHeight +
    PAINTING_LAYOUT.labelGap +
    PAINTING_LAYOUT.labelHeight / 2
  );
}

export function computePaintingCenterY(canvasHeight) {
  const { frameThickness, floorClearance, eyeHeight } = PAINTING_LAYOUT;
  const labelBelow = labelBelowExtent();
  const bottomIfCentered = eyeHeight - canvasHeight / 2 - labelBelow;
  if (bottomIfCentered >= floorClearance) {
    return eyeHeight;
  }
  return floorClearance + canvasHeight / 2 + frameThickness + labelBelow;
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
  const framedWidth = dims.w + FRAME_THICKNESS * 2;
  const labelBelow = labelBelowExtent();
  return {
    width: Math.max(framedWidth, LABEL_WIDTH),
    height: dims.h + FRAME_THICKNESS * 2 + labelBelow,
    canvasH: dims.h,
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

function buildPaintingMesh(texture, data) {
  const { w, h } = getPaintingSize(data, texture);
  const style = getFrameStyle(data.categoryId);

  const group = new THREE.Group();

  const innerW = style.innerW;
  const outerW = style.outerW;
  const frameDepth = style.depth;
  const totalPad = innerW + outerW;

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
  const displayTex = texture ?? buildPlaceholderTexture(data, w, h);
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

  const label = buildLabel(data);
  label.position.set(0, -h / 2 - totalPad - (LABEL_HEIGHT / 2 + 0.065), 0.004);
  group.add(label);

  group.userData.painting = data;
  if (!texture) {
    group.userData.imageBroken = true;
    data.imageBroken = true;
    group.userData.imageErrorCode = data.imageErrorCode;
  }
  return group;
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

function buildLabel(data) {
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

  const group = new THREE.Group();
  const card = new THREE.Mesh(
    new THREE.PlaneGeometry(LABEL_WIDTH, LABEL_HEIGHT),
    new THREE.MeshBasicMaterial({ map: tex }),
  );
  group.add(card);

  const backingSpec = getLabelBacking();
  const backing = new THREE.Mesh(backingSpec.geometry, backingSpec.material);
  backing.position.z = -0.007;
  group.add(backing);

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(LABEL_WIDTH + 0.04, LABEL_HEIGHT + 0.04),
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
