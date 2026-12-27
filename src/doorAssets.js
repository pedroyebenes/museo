import { moulding, TrimBatch } from './architecture.js';
import { getQualityProfile } from './qualityProfile.js';
import { CPU_CANVAS } from './textureUtils.js';
import { getTemplateMeshParts } from './modelLoader.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const DEFAULT_SIGN_WIDTH = 1.85;
const _doorCamDir = new THREE.Vector3();
const _doorLeafMat = new THREE.Matrix4();

let portalBackdropMat = null;
let returnBackdropMat = null;
let vestibuleFloorShadowMat = null;
const signCache = new Map();
const leafGeoCache = new Map();

export function getPortalGlowMaterial() {
  if (portalBackdropMat) return portalBackdropMat;
  portalBackdropMat = makeBackdropMaterial('#847a6e', '#a69c8e', '#746b60');
  return portalBackdropMat;
}

export function getReturnPortalGlowMaterial() {
  if (returnBackdropMat) return returnBackdropMat;
  returnBackdropMat = makeBackdropMaterial('#80766a', '#a19789', '#70675c');
  return returnBackdropMat;
}

function makeBackdropMaterial(topColor, midColor, bottomColor) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  const W = c.width;
  const H = c.height;
  const dadoY = Math.round(H * 0.62);

  // Upper plaster wall field in soft architectural penumbra
  const upperGrad = ctx.createLinearGradient(0, 0, 0, dadoY);
  upperGrad.addColorStop(0.0, topColor);
  upperGrad.addColorStop(0.45, midColor);
  upperGrad.addColorStop(1.0, '#968c7e');
  ctx.fillStyle = upperGrad;
  ctx.fillRect(0, 0, W, dadoY);

  // Lower receding wainscot/dado field
  const dadoGrad = ctx.createLinearGradient(0, dadoY, 0, H);
  dadoGrad.addColorStop(0.0, '#877d70');
  dadoGrad.addColorStop(1.0, bottomColor);
  ctx.fillStyle = dadoGrad;
  ctx.fillRect(0, dadoY, W, H - dadoY);

  // Faint horizontal chair-rail horizon band at dadoY
  ctx.fillStyle = 'rgba(42, 34, 26, 0.16)';
  ctx.fillRect(0, dadoY - 3, W, 6);

  // Soft ambient-occlusion vignettes around side, top, and floor edges
  const sideVig = ctx.createLinearGradient(0, 0, W, 0);
  sideVig.addColorStop(0.0, 'rgba(26, 20, 15, 0.38)');
  sideVig.addColorStop(0.22, 'rgba(26, 20, 15, 0)');
  sideVig.addColorStop(0.78, 'rgba(26, 20, 15, 0)');
  sideVig.addColorStop(1.0, 'rgba(26, 20, 15, 0.38)');
  ctx.fillStyle = sideVig;
  ctx.fillRect(0, 0, W, H);

  const topVig = ctx.createLinearGradient(0, 0, 0, H * 0.2);
  topVig.addColorStop(0.0, 'rgba(26, 20, 15, 0.34)');
  topVig.addColorStop(1.0, 'rgba(26, 20, 15, 0)');
  ctx.fillStyle = topVig;
  ctx.fillRect(0, 0, W, H * 0.2);

  const botVig = ctx.createLinearGradient(0, H * 0.88, 0, H);
  botVig.addColorStop(0.0, 'rgba(24, 19, 14, 0)');
  botVig.addColorStop(1.0, 'rgba(24, 19, 14, 0.24)');
  ctx.fillStyle = botVig;
  ctx.fillRect(0, H * 0.88, W, H * 0.12);

  // Very gentle matte depth lift in upper-middle passage without glowing
  const rad = ctx.createRadialGradient(128, 175, 16, 128, 175, 148);
  rad.addColorStop(0, 'rgba(225, 214, 198, 0.16)');
  rad.addColorStop(1, 'rgba(225, 214, 198, 0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.25,
    emissive: new THREE.Color(0x3a332a),
    emissiveIntensity: 0.22,
  });
  mat.userData.shared = true;
  return mat;
}

function getVestibuleFloorShadowMaterial() {
  if (vestibuleFloorShadowMat) return vestibuleFloorShadowMat;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0.0, 'rgba(34, 28, 22, 0.48)');
  g.addColorStop(0.55, 'rgba(34, 28, 22, 0.20)');
  g.addColorStop(1.0, 'rgba(34, 28, 22, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  vestibuleFloorShadowMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  vestibuleFloorShadowMat.userData.shared = true;
  return vestibuleFloorShadowMat;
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
  const ctx = c.getContext('2d', CPU_CANVAS);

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
  tex.anisotropy = getQualityProfile().anisotropy;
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
    leaves = true,
    passageLength = null,
    farOpeningHeight = height,
  } = opts;

  const stoneMat = materials.limestoneMat;
  const trimMat = materials.brassMat || materials.trimMat;
  const bronzeMat = materials.darkBronzeMat;
  const leafMat = materials.walnutMat;
  const leafDarkMat = materials.walnutDarkMat || leafMat;

  const portal = new THREE.Group();
  portal.position.copy(position);
  portal.rotation.y = rotationY;

  const joinery = materials.categoryPalette?.joinery;
  const surround = new TrimBatch();
  for (const dir of [-1, 1]) {
    const x = dir * (width / 2 + .12);
    surround.box(stoneMat, .24, height - .44, .145, x, height / 2 + .02, .04);
    surround.frame(materials.columnMat, .116, height - .71, .03, .025,
      x, height / 2 + .02, .111, true);
    for (const [w, h, d, y] of [
      [.32, .19, .23, .095], [.285, .07, .2, .225], [.265, .038, .18, .279],
      [.276, .067, .191, height - .176], [.315, .064, .22, height - .111],
      [.36, .08, .257, height - .04],
    ]) surround.box(stoneMat, w, h, d, x, y, .039);
    for (const y of [.262, height - .144]) {
      surround.box(trimMat, .299, .015, .212, x, y, .04);
    }
    surround.box(trimMat, .025, height - .12, .048, dir * (width / 2 - .012), height / 2, .04);
  }

  surround.box(stoneMat, width + .64, .16, .24, 0, height + .08, .045);
  surround.box(trimMat, width + .56, .023, .033, 0, height + .106, .167);
  surround.box(bronzeMat, width + .02, .032, .09, 0, height - .017, .014);

  let signTop = height + .16;
  if (label) {
    const sign = createDoorSignMesh({
      label, subtitle, arrow, lintelH: Math.max(.6, lintelH - .35),
      width: Math.min(width + .05, 2.15), textColor, borderColor, shape: signShape,
    });
    const signH = sign.geometry.parameters.height;
    const signY = height + .22 + signH / 2 + signYOffset;
    sign.position.set(0, signY, .131);
    portal.add(sign);
    signTop = signY + signH / 2;
    surround.box(materials.columnMat, width + .46, signH + .12, .15, 0, signY, .04);
    for (const dir of [-1, 1]) {
      surround.box(trimMat, .083, .083, .018, dir * (width / 2 + .122), signY, .119, Math.PI / 4);
    }
  }

  const capY = signTop + .21;
  surround.box(stoneMat, width + .56, .074, .26, 0, signTop + .095, .04);
  surround.box(stoneMat, width + .74, .079, .323, 0, capY - .039, .04);
  surround.box(trimMat, width + .65, .015, .28, 0, capY - .079, .04);

  if (arched && lintelH > 2.05) {
    const r = width * .48;
    if (joinery) {
      // Square transom, with timber lattice or slim metal glazing bars.
      const transomH = .52;
      const y = capY + transomH / 2;
      const bars = joinery === 'lattice' ? leafDarkMat : bronzeMat;
      surround.box(materials.skylightGlassMat, 2 * r, transomH, .05, 0, y, .046);
      surround.frame(bars, 2 * r, transomH, .048, .09, 0, y, .02, true);
      const n = joinery === 'lattice' ? 8 : 3;
      for (let i = 1; i < n; i++) {
        surround.box(bars, .027, transomH, .039, (2 * i / n - 1) * r, y, .083);
      }
      if (joinery === 'lattice') surround.box(bars, 2 * r, .023, .05, 0, y, .084);
    } else {
      const rise = r * .74;
      const fan = new THREE.CircleGeometry(r, 36, 0, Math.PI).scale(1, .74, 1);
      surround.add(materials.skylightGlassMat, fan, 0, capY, .049);
      const arc = (radius, tube) => new THREE.TorusGeometry(radius, tube, 8, 36, Math.PI).scale(1, .74, 1);
      surround.add(stoneMat, arc(r + .04, .087), 0, capY, .064);
      surround.add(trimMat, arc(r - .052, .022), 0, capY, .086);
      surround.add(bronzeMat, arc(r * .38, .017), 0, capY, .084);
      for (let i = 1; i < 10; i++) {
        const angle = Math.PI * i / 10;
        const x = r * Math.cos(angle), y = rise * Math.sin(angle);
        surround.box(bronzeMat, Math.hypot(x, y) * .93, .024, .027,
          x * .49, capY + y * .49, .077, Math.atan2(y, x));
      }
      surround.add(trimMat, new THREE.CircleGeometry(.15, 20, 0, Math.PI), 0, capY, .108);
      surround.box(materials.columnMat, .15, .195, .185, 0, capY + rise + .021, .083);
    }
  }
  // The reveal stays visible with the doors shut. The deeper passage
  // is only drawn when its moving leaves can expose it.
  const doorZ = -.14;
  const frameW = .045;
  const frameD = .13;
  const headerH = .056;
  const jambH = height - headerH;
  for (const dir of [-1, 1]) {
    const x = dir * (width - frameW) / 2;
    if (leaves) {
      surround.add(leafDarkMat, makeWoodBoxGeo(frameW, jambH, frameD, x, jambH / 2, doorZ));
    }
    surround.box(stoneMat, .08, height, .16, dir * (width / 2 + .04), height / 2, -.08);
  }
  if (leaves) {
    surround.add(leafDarkMat, makeWoodBoxGeo(width, headerH, frameD, 0,
      height - headerH / 2, doorZ, { rotateGrain: true }));
  }
  surround.box(stoneMat, width, .06, .16, 0, height + .03, -.08);
  surround.box(trimMat, width + .12, .016, .32, 0, .008, -.02);
  surround.finish(portal, 'portal-surround');

  // Far end of a walkable passage: the leaves and the passage belong to the nave portal.
  if (!leaves) {
    parent.add(portal);
    return portal;
  }

  const passage = new TrimBatch();
  const walkable = passageLength !== null;
  const depth = walkable ? passageLength : recessDepth + 2.4;
  const stone = stoneMat.clone();
  stone.color.multiplyScalar(.71);
  stone.envMapIntensity = .25;
  stone.userData = { shared: false };
  for (const dir of [-1, 1]) {
    passage.box(stone, .08, height, depth - .16, dir * (width / 2 + .04),
      height / 2, -(depth + .16) / 2);
    passage.box(materials.wainscotMat, .05, 1.07, depth - .28,
      dir * width / 2, .535, -(depth + .28) / 2);
    passage.box(trimMat, .064, .027, depth - .28, dir * width / 2, 1.07, -(depth + .28) / 2);
  }
  passage.box(stone, width, .06, depth - .16, 0, height + .03, -(depth + .16) / 2);
  passage.add(materials.travertineFloorMat || materials.floorMat,
    new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2), 0, .005, -depth / 2);
  passage.add(getVestibuleFloorShadowMaterial(),
    new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2), 0, .0085, -depth / 2);
  passage.box(materials.skylightGlassMat, width * .7, .036, 1.6, 0, height, -depth * .6);
  if (walkable) {
    // Close the step between this ceiling and the lower opening of the author room.
    const headerY = farOpeningHeight + .05;
    passage.box(stone, width + .16, height + .05 - headerY, .1, 0,
      (height + .05 + headerY) / 2, -depth + .06);
  } else {
    const backdrop = (isReturn ? getReturnPortalGlowMaterial() : getPortalGlowMaterial()).clone();
    backdrop.color.copy(stoneMat.color).lerp(new THREE.Color('#d8cfc2'), .35);
    backdrop.emissive.copy(stoneMat.color).multiplyScalar(.24);
    backdrop.emissiveIntensity = .26;
    backdrop.userData = { shared: false };
    passage.add(backdrop, new THREE.PlaneGeometry(width, height), 0, height / 2, -depth + .02);
    passage.frame(stoneMat, width - .24, height - .21, .14, .09, 0, height / 2 - .09, -depth + .31);
  }
  const interior = passage.finish(portal, 'passage');
  interior.visible = false;

  // Stately closed double walnut doors with 3D coffered panels, astragal & brass pulls
  const innerW = width - frameW * 2;
  const leafW = innerW / 2 - 0.003;
  const leafH = height - headerH - .012;
  const leafD = 0.064;
  const leafBaseY = 0.012;

  const ornateHandleParts = getQualityProfile().enableSecondaryDecor
    ? getTemplateMeshParts('door_handle_ornate')
    : null;
  const lockCenterY = 1.12 - (leafBaseY + leafH / 2);

  const hinges = {};
  for (const dir of [-1, 1]) {
    const hinge = new THREE.Group();
    hinge.position.set(dir * (innerW / 2), leafBaseY + leafH / 2, doorZ - leafD / 2);
    hinge.rotation.y = 0;

    const { walnutGeo, walnutDarkGeo, brassGeo, bronzeGeo } = getDoorLeafGeometries(
      leafW,
      leafH,
      leafD,
      dir,
      joinery,
      !ornateHandleParts,
    );

    const leafMesh = new THREE.Mesh(walnutGeo, leafMat);
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    leafMesh.userData.isDoorLeafPart = true;
    hinge.add(leafMesh);

    const recessMesh = new THREE.Mesh(walnutDarkGeo, leafDarkMat);
    recessMesh.castShadow = false;
    recessMesh.receiveShadow = true;
    recessMesh.userData.isDoorLeafPart = true;
    hinge.add(recessMesh);

    const brassMesh = new THREE.Mesh(brassGeo, trimMat);
    brassMesh.castShadow = false;
    brassMesh.receiveShadow = false;
    brassMesh.userData.isDoorLeafPart = true;
    hinge.add(brassMesh);

    const bronzeMesh = new THREE.Mesh(bronzeGeo, bronzeMat);
    bronzeMesh.castShadow = false;
    bronzeMesh.receiveShadow = true;
    bronzeMesh.userData.isDoorLeafPart = true;
    hinge.add(bronzeMesh);

    if (ornateHandleParts) {
      const hx = -dir * (leafW - 0.078);
      const hy = lockCenterY;
      for (const part of ornateHandleParts) {
        const localMat = new THREE.Matrix4()
          .makeTranslation(hx, hy, leafD + 0.008)
          .multiply(part.localMatrix);
        const hMesh = new THREE.Mesh(part.geometry, part.material);
        hMesh.applyMatrix4(localMat);
        hMesh.castShadow = false;
        hMesh.receiveShadow = false;
        hMesh.userData.isDoorLeafPart = true;
        hMesh.userData.leafLocalMatrix = localMat;
        hinge.add(hMesh);
      }
    }

    portal.add(hinge);
    if (dir === -1) hinges.left = hinge;
    else hinges.right = hinge;
  }

  portal.userData.doorController = {
    position: position.clone(),
    normalX: Math.sin(rotationY),
    normalZ: Math.cos(rotationY),
    tangentX: Math.cos(rotationY),
    tangentZ: -Math.sin(rotationY),
    width,
    height,
    portal,
    leftHinge: hinges.left,
    rightHinge: hinges.right,
    interior,
    leafBindings: null,
    openProgress: 0,
    maxAngle: walkable ? 1.52 : 1.15,
    walkable,
    // Set by the room manager on walkable doors; null keeps the proximity behaviour.
    override: null,
    closeRate: 4.2,
    syncLeaves() {
      if (!this.leafBindings) return;
      this.leftHinge.updateMatrix();
      this.rightHinge.updateMatrix();
      for (let i = 0; i < this.leafBindings.length; i++) {
        const b = this.leafBindings[i];
        _doorLeafMat.multiplyMatrices(b.portalRootMatrix, b.hinge.matrix);
        if (b.localMatrix) _doorLeafMat.multiply(b.localMatrix);
        b.im.setMatrixAt(b.idx, _doorLeafMat);
        b.im.instanceMatrix.needsUpdate = true;
      }
    },
    snapOpen() {
      this.override = true;
      this.openProgress = 1;
      this.interior.visible = true;
      this.leftHinge.rotation.y = this.maxAngle;
      this.rightHinge.rotation.y = -this.maxAngle;
      this.syncLeaves();
    },
    reset() {
      this.override = null;
      this.closeRate = 4.2;
      const wasDirty =
        this.openProgress !== 0 ||
        this.leftHinge.rotation.y !== 0 ||
        this.rightHinge.rotation.y !== 0 ||
        this.interior.visible;
      this.openProgress = 0;
      this.interior.visible = false;
      this.leftHinge.rotation.y = 0;
      this.rightHinge.rotation.y = 0;
      if (wasDirty) this.syncLeaves();
    },
  };

  parent.add(portal);
  return portal;
}

/**
 * Converts repeated double-door leaf parts across a room into THREE.InstancedMesh
 * batches while preserving exact hinge transforms and proximity swing animations.
 */
export function batchDoorLeaves(root, doorControllers, getClusterKey = null) {
  if (!root || !doorControllers || doorControllers.length < 2) return;

  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const buckets = [];
  const bucketLookup = new Map();

  for (const controller of doorControllers) {
    if (!controller?.portal) continue;
    const clusterKey = getClusterKey ? getClusterKey(controller) : 'all';
    const portalRootMatrix = rootInv.clone().multiply(controller.portal.matrixWorld);
    for (const hinge of [controller.leftHinge, controller.rightHinge]) {
      if (!hinge) continue;
      for (const child of hinge.children) {
        if (!child.isMesh || !child.userData?.isDoorLeafPart) continue;
        let byCluster = bucketLookup.get(clusterKey);
        if (!byCluster) {
          byCluster = new Map();
          bucketLookup.set(clusterKey, byCluster);
        }
        let byMat = byCluster.get(child.geometry);
        if (!byMat) {
          byMat = new Map();
          byCluster.set(child.geometry, byMat);
        }
        let byFlags = byMat.get(child.material);
        if (!byFlags) {
          byFlags = new Map();
          byMat.set(child.material, byFlags);
        }
        const flagKey = (child.castShadow ? 2 : 0) | (child.receiveShadow ? 1 : 0);
        let bucket = byFlags.get(flagKey);
        if (!bucket) {
          bucket = {
            geometry: child.geometry,
            material: child.material,
            castShadow: child.castShadow,
            receiveShadow: child.receiveShadow,
            entries: [],
          };
          byFlags.set(flagKey, bucket);
          buckets.push(bucket);
        }
        bucket.entries.push({ controller, hinge, mesh: child, portalRootMatrix });
      }
    }
  }

  for (const bucket of buckets) {
    const count = bucket.entries.length;
    if (count < 2) continue;

    const im = new THREE.InstancedMesh(bucket.geometry, bucket.material, count);
    im.name = 'batched-door-leaves';
    im.castShadow = bucket.castShadow;
    im.receiveShadow = bucket.receiveShadow;

    for (let idx = 0; idx < count; idx++) {
      const { controller, hinge, mesh, portalRootMatrix } = bucket.entries[idx];
      const localMatrix = mesh.userData.leafLocalMatrix || null;
      hinge.updateMatrix();
      _doorLeafMat.multiplyMatrices(portalRootMatrix, hinge.matrix);
      if (localMatrix) _doorLeafMat.multiply(localMatrix);
      im.setMatrixAt(idx, _doorLeafMat);
      hinge.remove(mesh);
      if (!controller.leafBindings) controller.leafBindings = [];
      controller.leafBindings.push({ im, idx, hinge, portalRootMatrix, localMatrix });
    }

    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingBox();
    im.computeBoundingSphere();
    // Pad bounds so swinging leaves never get clipped by frustum culling
    if (im.boundingBox) {
      im.boundingBox.min.x -= 1.5;
      im.boundingBox.min.z -= 1.5;
      im.boundingBox.max.x += 1.5;
      im.boundingBox.max.z += 1.5;
    }
    if (im.boundingSphere) {
      im.boundingSphere.radius += 1.6;
    }
    im.matrixAutoUpdate = false;
    im.updateMatrix();
    root.add(im);
  }
}

export function updateDoorControllers(controllers, camera, dt) {
  if (!controllers || controllers.length === 0) return false;
  camera.getWorldDirection(_doorCamDir);
  let changed = false;

  for (const c of controllers) {
    let shouldOpen = c.override;
    if (shouldOpen === null) {
      if (c.walkable) {
        shouldOpen = false;
      } else {
        const dx = camera.position.x - c.position.x;
        const dz = camera.position.z - c.position.z;
        const alongN = dx * c.normalX + dz * c.normalZ;
        const alongT = dx * c.tangentX + dz * c.tangentZ;
        const facingDoor = -(_doorCamDir.x * c.normalX + _doorCamDir.z * c.normalZ);
        shouldOpen =
          camera.position.y <= c.height + 0.5 &&
          Math.abs(alongT) <= c.width * 0.72 &&
          alongN >= -0.6 &&
          (alongN <= 1.25 || (alongN <= 2.45 && facingDoor > 0.18));
      }
    }

    const prevProgress = c.openProgress;
    if (!shouldOpen && prevProgress === 0) continue;
    if (shouldOpen && prevProgress === 1) continue;

    const target = shouldOpen ? 1 : 0;
    const rate = shouldOpen ? 7.0 : c.closeRate;
    let next = prevProgress + (target - prevProgress) * (1 - Math.exp(-rate * dt));
    if (!shouldOpen && next < 0.002) next = 0;
    if (shouldOpen && next > 0.998) next = 1;
    if (next === prevProgress) continue;

    c.openProgress = next;
    changed = true;
    c.interior.visible = next > 0;
    const leftProgress = Math.min(1, next * 1.1);
    const rightProgress = Math.max(0, Math.min(1, (next - 0.06) / 0.94));
    c.leftHinge.rotation.y = leftProgress * c.maxAngle;
    c.rightHinge.rotation.y = -rightProgress * c.maxAngle;
    c.syncLeaves?.();
  }

  return changed;
}

function getDoorLeafGeometries(leafW, leafH, leafD, dir, joinery, includeFallbackHandle = true) {
  const key = `${leafW.toFixed(3)}|${leafH.toFixed(3)}|${leafD.toFixed(3)}|${dir}|${joinery}|${includeFallbackHandle ? 1 : 0}`;
  if (leafGeoCache.has(key)) return leafGeoCache.get(key);

  const cx = -dir * (leafW / 2);
  const leafBaseY = 0.012;
  const lockCenterY = 1.12 - (leafBaseY + leafH / 2);
  const stile = Math.max(0.115, leafW * 0.145);
  const panelW = Math.max(0.24, leafW - stile * 2);

  const panels = [
    { y0: -leafH / 2 + 0.23, y1: lockCenterY - 0.14 },
    { y0: lockCenterY + 0.14, y1: leafH / 2 - 0.13 },
  ];

  const walnutParts = [makeWoodBoxGeo(leafW, leafH, leafD, cx, 0, leafD / 2)];
  const walnutDarkParts = [];

  const inlays = [];
  for (const { y0, y1 } of panels) {
    const panelH = y1 - y0;
    const py = (y0 + y1) / 2;
    const w = panelW - .105;
    const h = panelH - .105;
    walnutDarkParts.push(makeWoodBoxGeo(panelW, panelH, .008, cx, py, leafD + .004));
    walnutParts.push(
      moulding(w, h, .052, .041, joinery).translate(cx, py, leafD + .006),
      makeWoodBoxGeo(w - .048, h - .048, .016, cx, py, leafD + .014),
    );
    inlays.push(moulding(w + .114, h + .114, .009, .008, true).translate(cx, py, leafD - .001));
    if (joinery === 'lattice') {
      for (let j = -1; j <= 1; j++) {
        walnutDarkParts.push(makeWoodBoxGeo(.018, h, .021, cx + j * w / 4, py, leafD + .026));
      }
      const rows = Math.round(h / .24);
      for (let j = 1; j < rows; j++) {
        walnutDarkParts.push(makeWoodBoxGeo(w, .018, .017, cx, py + h * (j / rows - .5),
          leafD + .026, { rotateGrain: true }));
      }
    } else if (!joinery) {
      const radius = Math.min(w, h) * .22;
      inlays.push(moulding(radius, radius, .012, .008, true)
        .rotateZ(Math.PI / 4).translate(cx, py, leafD + .021));
      inlays.push(new THREE.SphereGeometry(.032, 12, 8)
        .scale(1, 1, .44).translate(cx, py, leafD + .022));
    }
  }
  // Cross-grain middle rail with two gilt stringers.
  walnutParts.push(makeWoodBoxGeo(leafW - .046, .181, .014, cx, lockCenterY, leafD + .004,
    { rotateGrain: true }));
  for (const side of [-1, 1]) {
    inlays.push(new THREE.BoxGeometry(leafW - .09, .008, .009)
      .translate(cx, lockCenterY + side * .074, leafD + .013));
  }

  // Central astragal (batiente) on the right leaf sealing the meeting seam
  if (dir === 1) {
    walnutParts.push(
      makeWoodBoxGeo(0.036, leafH, 0.016, -leafW + 0.005, 0, leafD + 0.008),
    );
  }

  const hx = -dir * (leafW - 0.078);
  const hy = lockCenterY;

  const brassParts = [
    ...inlays,
    ...[-1, 1].map(side => new THREE.CylinderGeometry(.036, .036, .018, 16)
      .rotateX(Math.PI / 2).translate(hx, hy + side * .161, leafD + .014)),
    new THREE.BoxGeometry(leafW - .036, .014, .012)
      .translate(cx, -leafH / 2 + .148, leafD + .003),
  ];
  if (includeFallbackHandle) {
    const escutcheon = new THREE.BoxGeometry(0.052, 0.34, 0.013);
    escutcheon.translate(hx, hy, leafD + 0.015);

    const standoffTop = new THREE.CylinderGeometry(0.009, 0.009, 0.036, 8);
    standoffTop.rotateX(Math.PI / 2);
    standoffTop.translate(hx, hy + 0.095, leafD + 0.022);

    const standoffBot = new THREE.CylinderGeometry(0.009, 0.009, 0.036, 8);
    standoffBot.rotateX(Math.PI / 2);
    standoffBot.translate(hx, hy - 0.095, leafD + 0.022);

    const pullBar = new THREE.CylinderGeometry(0.013, 0.013, 0.27, 10);
    pullBar.translate(hx, hy, leafD + 0.042);

    const finialTop = new THREE.SphereGeometry(0.016, 10, 8);
    finialTop.translate(hx, hy + 0.135, leafD + 0.042);

    const finialBot = new THREE.SphereGeometry(0.016, 10, 8);
    finialBot.translate(hx, hy - 0.135, leafD + 0.042);

    brassParts.push(
      escutcheon,
      standoffTop,
      standoffBot,
      pullBar,
      finialTop,
      finialBot,
    );
  }
  if (dir === 1) {
    const astragalFillet = new THREE.BoxGeometry(0.008, leafH - 0.24, 0.004);
    astragalFillet.translate(-leafW + 0.005, 0.075, leafD + 0.018);
    brassParts.push(astragalFillet);
  }

  const kickPlate = new THREE.BoxGeometry(leafW - 0.024, 0.15, leafD + 0.006);
  kickPlate.translate(cx, -leafH / 2 + 0.075, leafD / 2);

  const entry = {
    walnutGeo: mergePartGeos(walnutParts),
    walnutDarkGeo: mergePartGeos(walnutDarkParts),
    brassGeo: mergePartGeos(brassParts),
    bronzeGeo: mergePartGeos([kickPlate]),
  };
  leafGeoCache.set(key, entry);
  return entry;
}

function makeWoodBoxGeo(w, h, d, tx, ty, tz, { tile = 0.72, rotateGrain = false } = {}) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  const faceDims = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [fw, fh] = faceDims[f];
    const base = f * 4;
    for (let k = 0; k < 4; k++) {
      const i = base + k;
      const u = (uv.getX(i) * fw) / tile;
      const v = (uv.getY(i) * fh) / tile;
      if (rotateGrain && (f === 4 || f === 5)) {
        uv.setXY(i, v, u);
      } else {
        uv.setXY(i, u, v);
      }
    }
  }
  uv.needsUpdate = true;
  geo.translate(tx, ty, tz);
  return geo;
}

export function applyQualityToDoorAssets(
  quality = getQualityProfile(),
  renderer = null,
) {
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? quality.anisotropy;
  const targetAniso = Math.max(1, Math.min(quality.anisotropy, maxAniso));
  for (const mesh of signCache.values()) {
    const tex = mesh.material?.map;
    if (tex && tex.anisotropy !== targetAniso) {
      tex.anisotropy = targetAniso;
      tex.needsUpdate = true;
    }
  }
  for (const mat of [portalBackdropMat, returnBackdropMat]) {
    if (!mat?.map) continue;
    if (mat.map.anisotropy !== targetAniso) {
      mat.map.anisotropy = targetAniso;
      mat.map.needsUpdate = true;
    }
  }
}

function mergePartGeos(geos) {
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge door leaf geometries');
  }
  merged.userData.shared = true;
  return merged;
}
