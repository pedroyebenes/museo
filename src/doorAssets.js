import * as THREE from 'three';

const DEFAULT_SIGN_WIDTH = 1.85;

let portalBackdropMat = null;
let returnBackdropMat = null;
const signCache = new Map();

export function getPortalGlowMaterial() {
  if (portalBackdropMat) return portalBackdropMat;
  portalBackdropMat = makeBackdropMaterial('#fffbf2', '#eadfcf', '#cfc0a8');
  return portalBackdropMat;
}

export function getReturnPortalGlowMaterial() {
  if (returnBackdropMat) return returnBackdropMat;
  returnBackdropMat = makeBackdropMaterial('#fff9ec', '#e5d8c2', '#c5b49b');
  return returnBackdropMat;
}

function makeBackdropMaterial(topColor, midColor, bottomColor) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0.0, topColor);
  g.addColorStop(0.55, midColor);
  g.addColorStop(1.0, bottomColor);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle sunlit radial bloom in upper gallery distance
  const rad = ctx.createRadialGradient(128, 170, 12, 128, 170, 150);
  rad.addColorStop(0, 'rgba(255, 252, 240, 0.72)');
  rad.addColorStop(0.6, 'rgba(255, 246, 224, 0.18)');
  rad.addColorStop(1, 'rgba(255, 246, 224, 0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, c.width, c.height);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  const mat = new THREE.MeshBasicMaterial({ map: tex });
  mat.userData.shared = true;
  return mat;
}

export function createDoorSignMesh({
  label,
  subtitle = '',
  arrow = '',
  lintelH = 2.4,
  width = DEFAULT_SIGN_WIDTH,
  textColor = '#f5eedc',
  borderColor = '#c9a66b',
  shape = 'standard',
}) {
  const key = [
    arrow,
    label,
    subtitle,
    lintelH.toFixed(2),
    width.toFixed(2),
    textColor,
    borderColor,
    shape,
  ].join('|');

  if (signCache.has(key)) {
    return signCache.get(key).clone();
  }

  const W = 1024;
  const H = subtitle ? 300 : 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  drawPlaqueShape(ctx, W, H, { shape, borderColor });

  const titleText = arrow ? `${arrow}  ${label}` : label;
  const maxTextW = W - 96;
  const baseFont = subtitle ? 58 : 64;
  const fontSize = fitSignFont(ctx, titleText, maxTextW, baseFont, 30);

  ctx.fillStyle = textColor;
  ctx.font = `600 ${fontSize}px Georgia, "Times New Roman", serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const titleCenterY = subtitle ? H * 0.41 : H * 0.5;
  drawWrappedCenteredText(ctx, titleText, W / 2, titleCenterY, maxTextW, fontSize * 1.15, 2);

  if (subtitle) {
    ctx.fillStyle = '#c8bca4';
    ctx.font = '400 30px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(ellipsize(ctx, subtitle, maxTextW), W / 2, H * 0.77);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.shared = true;

  const w = width;
  const h = Math.min(w * (H / W), Math.max(0.32, lintelH - 0.24));
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true }),
  );
  mesh.geometry.userData.shared = true;
  mesh.material.userData.shared = true;
  signCache.set(key, mesh);
  return mesh.clone();
}

function drawPlaqueShape(ctx, w, h, { shape, borderColor }) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = shape === 'return' ? '#231d17' : '#1c1814';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 7;

  if (shape === 'return') {
    drawReturnPlaquePath(ctx, w, h, 24);
    ctx.fill();
    ctx.stroke();

    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(245, 238, 220, 0.34)';
    drawReturnPlaquePath(ctx, w, h, 40);
    ctx.stroke();
    return;
  }

  ctx.fillRect(4, 4, w - 8, h - 8);
  ctx.strokeRect(10, 10, w - 20, h - 20);

  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(245, 238, 220, 0.24)';
  ctx.strokeRect(22, 22, w - 44, h - 44);
}

function drawReturnPlaquePath(ctx, w, h, inset) {
  const x0 = inset;
  const x1 = w - inset;
  const y0 = inset * 0.55;
  const y1 = h - inset * 0.55;
  const notch = h * 0.24;
  ctx.beginPath();
  ctx.moveTo(x0 + notch, y0);
  ctx.lineTo(x1 - notch, y0);
  ctx.quadraticCurveTo(x1, y0, x1, y0 + notch);
  ctx.lineTo(x1, y1 - notch);
  ctx.quadraticCurveTo(x1, y1, x1 - notch, y1);
  ctx.lineTo(x0 + notch, y1);
  ctx.lineTo(x0, h / 2);
  ctx.closePath();
}

function fitSignFont(ctx, text, maxWidth, startSize, minSize) {
  for (let size = startSize; size >= minSize; size -= 2) {
    ctx.font = `600 ${size}px Georgia, "Times New Roman", serif`;
    if (ctx.measureText(text).width <= maxWidth) return size;
  }
  return minSize;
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

function drawWrappedCenteredText(ctx, text, cx, cy, maxWidth, lineHeight, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);

  let display = lines;
  if (lines.length > maxLines) {
    display = lines.slice(0, maxLines);
    display[maxLines - 1] = ellipsize(ctx, display[maxLines - 1], maxWidth);
  }
  const blockH = (display.length - 1) * lineHeight;
  let y = cy - blockH / 2;
  for (const row of display) {
    ctx.fillText(row, cx, y);
    y += lineHeight;
  }
}

/**
 * Builds a recessed architectural portal whose vestibule extends OUTWARD (-Z local)
 * so the doorway has real depth without protruding into the gallery.
 */
export function buildRecessedPortal(parent, opts) {
  const {
    position,
    rotationY = 0,
    width = 1.9,
    height = 2.8,
    recessDepth = 1.28,
    lintelH = 2.4,
    arched = true,
    isReturn = false,
    label = '',
    subtitle = '',
    arrow = '',
    signShape = isReturn ? 'return' : 'standard',
    textColor = isReturn ? '#f5eedc' : '#f5eedc',
    borderColor = isReturn ? '#d8ba7e' : '#c9a66b',
    materials,
    signYOffset = 0,
  } = opts;

  const stoneMat = materials.limestoneMat;
  const trimMat = materials.brassMat || materials.trimMat;
  const bronzeMat = materials.darkBronzeMat;
  const leafMat = materials.walnutMat;

  const portal = new THREE.Group();
  portal.position.copy(position);
  portal.rotation.y = rotationY;

  const pilasterW = 0.24;
  const pilasterD = 0.16;

  // Flanking classical limestone pilasters with base plinth, capital & brass inlay
  for (const dir of [-1, 1]) {
    const px = dir * (width / 2 + pilasterW / 2);

    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(pilasterW + 0.06, 0.22, pilasterD + 0.06),
      stoneMat,
    );
    plinth.position.set(px, 0.11, 0.04);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    portal.add(plinth);

    const shaft = new THREE.Mesh(
      new THREE.BoxGeometry(pilasterW, height - 0.38, pilasterD),
      stoneMat,
    );
    shaft.position.set(px, 0.22 + (height - 0.38) / 2, 0.03);
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    portal.add(shaft);

    const capital = new THREE.Mesh(
      new THREE.BoxGeometry(pilasterW + 0.08, 0.16, pilasterD + 0.07),
      stoneMat,
    );
    capital.position.set(px, height - 0.08, 0.04);
    capital.castShadow = true;
    capital.receiveShadow = true;
    portal.add(capital);

    // Inner brass fillet along jamb
    const fillet = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, height - 0.1, 0.04),
      trimMat,
    );
    fillet.position.set(dir * (width / 2 - 0.015), height / 2, 0.04);
    portal.add(fillet);
  }

  // Lower entablature / architrave beam above opening
  const entablature = new THREE.Mesh(
    new THREE.BoxGeometry(width + pilasterW * 2 + 0.16, 0.16, pilasterD + 0.08),
    stoneMat,
  );
  entablature.position.set(0, height + 0.08, 0.045);
  entablature.castShadow = true;
  entablature.receiveShadow = true;
  portal.add(entablature);

  const brassReveal = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.04, 0.035, 0.05),
    trimMat,
  );
  brassReveal.position.set(0, height - 0.018, 0.05);
  portal.add(brassReveal);

  // Classical vertical stack above entablature: frieze plaque -> upper cornice -> optional arched pediment
  let signTop = height + 0.16;
  if (label) {
    const sign = createDoorSignMesh({
      label,
      subtitle,
      arrow,
      lintelH: Math.max(0.6, lintelH - 0.35),
      width: Math.min(DEFAULT_SIGN_WIDTH, width + 0.1),
      textColor,
      borderColor,
      shape: signShape,
    });
    const signH = sign.geometry.parameters?.height ?? 0.48;
    const signY = height + 0.22 + signH / 2 + signYOffset;
    sign.position.set(0, signY, 0.08);
    portal.add(sign);
    signTop = signY + signH / 2;
  }

  const wantsArch = Boolean(arched && lintelH > (label ? 1.55 : 1.35));
  if (wantsArch) {
    if (label) {
      const upperCornice = new THREE.Mesh(
        new THREE.BoxGeometry(width + pilasterW * 2 + 0.22, 0.12, pilasterD + 0.12),
        stoneMat,
      );
      upperCornice.position.set(0, signTop + 0.09, 0.05);
      upperCornice.castShadow = true;
      upperCornice.receiveShadow = true;
      portal.add(upperCornice);
    }

    const archY = label ? signTop + 0.15 : height + 0.16;
    const maxArchR = Math.max(0.28, height + lintelH - archY - 0.34);
    const archR = label
      ? Math.min(width * 0.34, maxArchR)
      : Math.min(width * 0.38, lintelH - 0.5);

    if (archR >= 0.32) {
      const tympanum = new THREE.Mesh(
        new THREE.CircleGeometry(Math.max(0.1, archR - 0.06), 24, 0, Math.PI),
        stoneMat,
      );
      tympanum.position.set(0, archY, 0.015);
      portal.add(tympanum);

      const archRing = new THREE.Mesh(
        new THREE.TorusGeometry(archR, 0.06, 10, 28, Math.PI),
        stoneMat,
      );
      archRing.position.set(0, archY, 0.035);
      archRing.castShadow = true;
      portal.add(archRing);

      const archTrim = new THREE.Mesh(
        new THREE.TorusGeometry(Math.max(0.1, archR - 0.06), 0.018, 8, 28, Math.PI),
        trimMat,
      );
      archTrim.position.set(0, archY, 0.04);
      portal.add(archTrim);

      const keystone = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.18, 0.11),
        stoneMat,
      );
      keystone.position.set(0, archY + archR, 0.045);
      portal.add(keystone);
    }
  }

  // Recessed vestibule extending OUTWARD (-Z local)
  const sideWallGeo = new THREE.BoxGeometry(0.08, height, recessDepth);
  for (const dir of [-1, 1]) {
    const side = new THREE.Mesh(sideWallGeo, stoneMat);
    side.position.set(dir * (width / 2 + 0.04), height / 2, -recessDepth / 2);
    side.receiveShadow = true;
    portal.add(side);
  }

  // Vestibule ceiling (soffit)
  const soffit = new THREE.Mesh(
    new THREE.PlaneGeometry(width + 0.08, recessDepth),
    stoneMat,
  );
  soffit.rotation.x = Math.PI / 2;
  soffit.position.set(0, height, -recessDepth / 2);
  portal.add(soffit);

  // Vestibule floor & marble/brass threshold
  const vestibuleFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(width + 0.04, recessDepth),
    materials.travertineFloorMat || materials.floorMat,
  );
  vestibuleFloor.rotation.x = -Math.PI / 2;
  vestibuleFloor.position.set(0, 0.005, -recessDepth / 2);
  vestibuleFloor.receiveShadow = true;
  portal.add(vestibuleFloor);

  const threshold = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.12, 0.016, 0.24),
    trimMat,
  );
  threshold.position.set(0, 0.008, 0.02);
  portal.add(threshold);

  // Sunlit gallery backdrop at the far end of the vestibule (-recessDepth)
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    isReturn ? getReturnPortalGlowMaterial() : getPortalGlowMaterial(),
  );
  backdrop.position.set(0, height / 2, -recessDepth + 0.02);
  portal.add(backdrop);

  // Half-open walnut & bronze doors recessed neatly inside the vestibule
  const leafW = width * 0.42;
  const leafH = height - 0.14;
  const leafD = 0.06;
  const openAngle = 0.88; // wide welcoming opening into the vestibule
  for (const dir of [-1, 1]) {
    const hinge = new THREE.Group();
    hinge.position.set(dir * (width / 2 - 0.03), leafH / 2 + 0.02, -0.22);
    hinge.rotation.y = dir * (Math.PI / 2 - openAngle);

    const leaf = new THREE.Mesh(
      new THREE.BoxGeometry(leafW, leafH, leafD),
      leafMat,
    );
    leaf.position.x = -dir * (leafW / 2);
    leaf.castShadow = true;
    hinge.add(leaf);

    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.28, 10),
      trimMat,
    );
    handle.position.set(-dir * (leafW - 0.14), -0.1, leafD / 2 + 0.03);
    hinge.add(handle);

    const kickPlate = new THREE.Mesh(
      new THREE.BoxGeometry(leafW * 0.88, 0.16, leafD + 0.008),
      bronzeMat,
    );
    kickPlate.position.set(-dir * (leafW / 2), -leafH / 2 + 0.09, 0);
    hinge.add(kickPlate);

    portal.add(hinge);
  }

  parent.add(portal);
  return portal;
}
