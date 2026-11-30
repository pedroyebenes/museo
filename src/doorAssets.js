import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const DEFAULT_SIGN_WIDTH = 1.85;
const _doorCamDir = new THREE.Vector3();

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
  const leafDarkMat = materials.walnutDarkMat || leafMat;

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

  // Recessed vestibule extending OUTWARD (-Z local) with soft architectural penumbra
  const vestibuleStoneMat = stoneMat.clone();
  vestibuleStoneMat.color = vestibuleStoneMat.color.clone().multiplyScalar(0.66);
  vestibuleStoneMat.envMapIntensity = 0.25;
  vestibuleStoneMat.userData = { shared: false };

  const sideWallGeo = new THREE.BoxGeometry(0.08, height, recessDepth);
  for (const dir of [-1, 1]) {
    const side = new THREE.Mesh(sideWallGeo, vestibuleStoneMat);
    side.position.set(dir * (width / 2 + 0.04), height / 2, -recessDepth / 2);
    side.receiveShadow = true;
    portal.add(side);
  }

  // Vestibule ceiling (soffit)
  const soffit = new THREE.Mesh(
    new THREE.PlaneGeometry(width + 0.08, recessDepth),
    vestibuleStoneMat,
  );
  soffit.rotation.x = Math.PI / 2;
  soffit.position.set(0, height, -recessDepth / 2);
  portal.add(soffit);

  // Vestibule floor, shadow fade & marble/brass threshold
  const vestibuleFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(width + 0.04, recessDepth),
    materials.travertineFloorMat || materials.floorMat,
  );
  vestibuleFloor.rotation.x = -Math.PI / 2;
  vestibuleFloor.position.set(0, 0.005, -recessDepth / 2);
  vestibuleFloor.receiveShadow = true;
  portal.add(vestibuleFloor);

  const vestibuleFloorShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(width + 0.04, recessDepth),
    getVestibuleFloorShadowMaterial(),
  );
  vestibuleFloorShadow.rotation.x = -Math.PI / 2;
  vestibuleFloorShadow.position.set(0, 0.0085, -recessDepth / 2);
  portal.add(vestibuleFloorShadow);

  const threshold = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.12, 0.016, 0.24),
    trimMat,
  );
  threshold.position.set(0, 0.008, 0.02);
  portal.add(threshold);

  // Soft architectural penumbra backdrop at the far end of the vestibule (-recessDepth)
  const baseBackdropMat = isReturn ? getReturnPortalGlowMaterial() : getPortalGlowMaterial();
  const backdropMat = baseBackdropMat.clone();
  backdropMat.color.copy(stoneMat.color).lerp(new THREE.Color('#d8cfc2'), 0.35);
  backdropMat.emissive.copy(stoneMat.color).multiplyScalar(0.24);
  backdropMat.emissiveIntensity = 0.26;
  backdropMat.userData = { shared: false };

  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    backdropMat,
  );
  backdrop.position.set(0, height / 2, -recessDepth + 0.02);
  portal.add(backdrop);

  // Inner rabbeted walnut door casing sealing the reveal
  const doorZ = -0.14;
  const frameW = 0.045;
  const frameD = 0.13;
  const headerH = 0.056;
  const jambH = height - headerH;
  const jambGeo = makeWoodBoxGeo(frameW, jambH, frameD, 0, 0, 0);
  jambGeo.userData.shared = false;
  for (const dir of [-1, 1]) {
    const jamb = new THREE.Mesh(jambGeo, leafDarkMat);
    jamb.position.set(dir * (width / 2 - frameW / 2), jambH / 2, doorZ);
    jamb.receiveShadow = true;
    portal.add(jamb);
  }
  const headerGeo = makeWoodBoxGeo(width, headerH, frameD, 0, 0, 0, { rotateGrain: true });
  headerGeo.userData.shared = false;
  const innerHeader = new THREE.Mesh(headerGeo, leafDarkMat);
  innerHeader.position.set(0, height - headerH / 2, doorZ);
  innerHeader.receiveShadow = true;
  portal.add(innerHeader);

  // Stately closed double walnut doors with 3D coffered panels, astragal & brass pulls
  const innerW = width - frameW * 2;
  const leafW = innerW / 2 - 0.003;
  const leafH = height - 0.06;
  const leafD = 0.064;
  const leafBaseY = 0.012;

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
    );

    const leafMesh = new THREE.Mesh(walnutGeo, leafMat);
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    hinge.add(leafMesh);

    const recessMesh = new THREE.Mesh(walnutDarkGeo, leafDarkMat);
    recessMesh.receiveShadow = true;
    hinge.add(recessMesh);

    const brassMesh = new THREE.Mesh(brassGeo, trimMat);
    brassMesh.castShadow = true;
    hinge.add(brassMesh);

    const bronzeMesh = new THREE.Mesh(bronzeGeo, bronzeMat);
    bronzeMesh.receiveShadow = true;
    hinge.add(bronzeMesh);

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
    leftHinge: hinges.left,
    rightHinge: hinges.right,
    openProgress: 0,
    maxAngle: 1.15,
    reset() {
      this.openProgress = 0;
      this.leftHinge.rotation.y = 0;
      this.rightHinge.rotation.y = 0;
    },
  };

  parent.add(portal);
  return portal;
}

export function updateDoorControllers(controllers, camera, dt) {
  if (!controllers || controllers.length === 0) return;
  camera.getWorldDirection(_doorCamDir);

  for (const c of controllers) {
    const dx = camera.position.x - c.position.x;
    const dz = camera.position.z - c.position.z;
    const alongN = dx * c.normalX + dz * c.normalZ;
    const alongT = dx * c.tangentX + dz * c.tangentZ;
    const facingDoor = -(_doorCamDir.x * c.normalX + _doorCamDir.z * c.normalZ);

    const shouldOpen =
      camera.position.y <= c.height + 0.5 &&
      Math.abs(alongT) <= c.width * 0.72 &&
      alongN >= -0.6 &&
      (alongN <= 1.25 || (alongN <= 2.45 && facingDoor > 0.18));

    const target = shouldOpen ? 1 : 0;
    const rate = shouldOpen ? 7.0 : 4.2;
    c.openProgress += (target - c.openProgress) * (1 - Math.exp(-rate * dt));
    if (!shouldOpen && c.openProgress < 0.002) c.openProgress = 0;
    if (shouldOpen && c.openProgress > 0.998) c.openProgress = 1;

    const leftProgress = Math.min(1, c.openProgress * 1.1);
    const rightProgress = Math.max(0, Math.min(1, (c.openProgress - 0.06) / 0.94));
    c.leftHinge.rotation.y = leftProgress * c.maxAngle;
    c.rightHinge.rotation.y = -rightProgress * c.maxAngle;
  }
}

function getDoorLeafGeometries(leafW, leafH, leafD, dir) {
  const key = `${leafW.toFixed(3)}|${leafH.toFixed(3)}|${leafD.toFixed(3)}|${dir}`;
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

  for (const { y0, y1 } of panels) {
    const panelH = Math.max(0.24, y1 - y0);
    const py = (y0 + y1) / 2;
    const border = 0.028;

    // Outer raised bolection molding frame
    walnutParts.push(
      makeWoodBoxGeo(panelW, border, 0.016, cx, py + panelH / 2 - border / 2, leafD + 0.008, {
        rotateGrain: true,
      }),
      makeWoodBoxGeo(panelW, border, 0.016, cx, py - panelH / 2 + border / 2, leafD + 0.008, {
        rotateGrain: true,
      }),
      makeWoodBoxGeo(
        border,
        panelH - border * 2,
        0.016,
        cx - panelW / 2 + border / 2,
        py,
        leafD + 0.008,
      ),
      makeWoodBoxGeo(
        border,
        panelH - border * 2,
        0.016,
        cx + panelW / 2 - border / 2,
        py,
        leafD + 0.008,
      ),
    );

    // Recessed shadow bevel groove behind the raised center field
    walnutDarkParts.push(
      makeWoodBoxGeo(panelW - 0.054, panelH - 0.054, 0.005, cx, py, leafD + 0.0025),
    );

    // Inner raised fielded panel
    walnutParts.push(
      makeWoodBoxGeo(panelW - 0.105, panelH - 0.105, 0.011, cx, py, leafD + 0.0075),
    );
  }

  // Central astragal (batiente) on the right leaf sealing the meeting seam
  if (dir === 1) {
    walnutParts.push(
      makeWoodBoxGeo(0.036, leafH, 0.016, -leafW + 0.005, 0, leafD + 0.008),
    );
  }

  const hx = -dir * (leafW - 0.078);
  const hy = lockCenterY;

  const escutcheon = new THREE.BoxGeometry(0.05, 0.34, 0.008);
  escutcheon.translate(hx, hy, leafD + 0.004);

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

  const brassParts = [
    escutcheon,
    standoffTop,
    standoffBot,
    pullBar,
    finialTop,
    finialBot,
  ];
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

function mergePartGeos(geos) {
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge door leaf geometries');
  }
  merged.userData.shared = true;
  return merged;
}
