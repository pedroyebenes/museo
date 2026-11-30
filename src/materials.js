import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';
import {
  configureCanvasTexture,
  createHeightBuffer,
  createTileableNoise2D,
  fbmNoise2D,
  hashString,
  heightBufferToNormalTexture,
  valueBufferToRoughnessTexture,
} from './proceduralTextureUtils.js';

export { hashString };

const CATEGORY_PALETTES = {
  'renacimiento-manierismo': {
    wall: '#f3ede0',
    wainscot: '#e5dccb',
    accent: '#b89352',
    trim: '#c9a66b',
  },
  barroco: {
    wall: '#efe8da',
    wainscot: '#ddd2be',
    accent: '#a67c46',
    trim: '#be9558',
  },
  'neoclasicismo-romanticismo': {
    wall: '#f2f0e8',
    wainscot: '#e2dfd4',
    accent: '#b89b64',
    trim: '#c9aa70',
  },
  'impresionismo-postimpresionismo': {
    wall: '#eef1ee',
    wainscot: '#dde2dd',
    accent: '#b9a374',
    trim: '#c8b382',
  },
  'simbolismo-modernismo-naif': {
    wall: '#f1edea',
    wainscot: '#e1dad5',
    accent: '#bfa065',
    trim: '#cbb079',
  },
  'arte-moderno-siglo-xx': {
    wall: '#f5f4f0',
    wainscot: '#e6e4de',
    accent: '#5a534a',
    trim: '#877d70',
  },
  'arte-japones': {
    wall: '#f4efe2',
    wainscot: '#e3d9c5',
    accent: '#6e5a44',
    trim: '#8d7558',
  },
};

let cached = null;
let hubCached = null;
let canvasWeaveNormalCached = null;
let softShadowTexCached = null;
let galleryWashTexCached = null;

export function getCategoryPalette(categoryId) {
  return (
    CATEGORY_PALETTES[categoryId] || {
      wall: '#f3efe6',
      wainscot: '#e4ddd0',
      accent: '#b89860',
      trim: '#c9a66b',
    }
  );
}

export function getSharedMaterials() {
  if (cached) return cached;
  cached = build();
  return cached;
}

export function getHubMaterials() {
  if (hubCached) return hubCached;
  const base = getSharedMaterials();

  const wallMat = base.wallMat.clone();
  wallMat.color = new THREE.Color('#f5f0e6');
  wallMat.userData = { shared: true };

  const wainscotMat = base.wainscotMat.clone();
  wainscotMat.color = new THREE.Color('#e6dfd2');
  wainscotMat.userData = { shared: true };

  hubCached = {
    ...base,
    floorMat: base.travertineFloorMat,
    wallMat,
    wainscotMat,
  };
  return hubCached;
}

export function getCategoryRoomMaterials(categoryId) {
  const base = getSharedMaterials();
  const palette = getCategoryPalette(categoryId);

  const wallMat = base.wallMat.clone();
  wallMat.color = new THREE.Color(palette.wall);
  wallMat.userData = { shared: false };

  const wainscotMat = base.wainscotMat.clone();
  wainscotMat.color = new THREE.Color(palette.wainscot);
  wainscotMat.userData = { shared: false };

  const trimMat = base.trimMat.clone();
  trimMat.color = new THREE.Color(palette.trim);
  trimMat.userData = { shared: false };

  return {
    ...base,
    floorMat: base.travertineFloorMat,
    wallMat,
    wainscotMat,
    trimMat,
    accentColor: new THREE.Color(palette.accent),
    titleColor: new THREE.Color(palette.accent),
    categoryPalette: palette,
  };
}

export function getAuthorRoomMaterials(author, categoryId = null) {
  const base = getSharedMaterials();
  const palette = categoryId ? getCategoryPalette(categoryId) : null;
  const hue = hashHue(author);

  const wallMat = base.wallMat.clone();
  if (palette) {
    // Subtle curator tint around the category's gallery tone
    const c = new THREE.Color(palette.wall);
    const hsl = {};
    c.getHSL(hsl);
    const shift = ((hue % 24) - 12) / 360;
    wallMat.color = new THREE.Color().setHSL(
      (hsl.h + shift + 1) % 1,
      Math.min(0.1, hsl.s + 0.015),
      hsl.l,
    );
  } else {
    wallMat.color = new THREE.Color().setHSL(hue / 360, 0.05, 0.95);
  }
  wallMat.userData = { shared: false };

  const wainscotMat = base.wainscotMat.clone();
  wainscotMat.color = new THREE.Color(palette?.wainscot || '#e5ded0');
  wainscotMat.userData = { shared: false };

  const trimMat = base.trimMat.clone();
  trimMat.color = new THREE.Color(palette?.trim || '#c9a66b');
  trimMat.userData = { shared: false };

  return {
    ...base,
    wallMat,
    wainscotMat,
    trimMat,
    accentColor: new THREE.Color(palette?.accent || '#c9a66b'),
    authorHue: hue,
  };
}

export function getReadableHashTextColor(value, background = '#1c1814') {
  const hue = hashHue(value);
  let color = new THREE.Color().setHSL(hue / 360, 0.42, 0.74);
  while (contrastRatio(color, new THREE.Color(background)) < 4.5) {
    const hsl = {};
    color.getHSL(hsl);
    if (hsl.l >= 0.92) break;
    color = new THREE.Color().setHSL(hsl.h, hsl.s, hsl.l + 0.04);
  }
  return `#${color.getHexString()}`;
}

function hashHue(value) {
  return hashString(value) % 360;
}

function contrastRatio(a, b) {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const light = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (light + 0.05) / (dark + 0.05);
}

function relativeLuminance(color) {
  const channels = [color.r, color.g, color.b].map((value) => {
    if (value <= 0.03928) return value / 12.92;
    return ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function build() {
  const quality = getQualityProfile();

  const {
    colorTex: parquetTex,
    normalTex: parquetNormal,
    roughTex: parquetRough,
  } = makeHerringboneParquetTextures(quality);
  const floorMat = new THREE.MeshStandardMaterial({
    map: parquetTex,
    normalMap: parquetNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: parquetRough,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.45,
  });
  floorMat.userData = { shared: true };

  const {
    colorTex: travTex,
    normalTex: travNormal,
    roughTex: travRough,
  } = makeTravertineFloorTextures(quality);
  const travertineFloorMat = new THREE.MeshStandardMaterial({
    map: travTex,
    normalMap: travNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: travRough,
    roughness: 1.0,
    metalness: 0.05,
    envMapIntensity: 0.65,
  });
  travertineFloorMat.userData = { shared: true };

  const { colorTex: wallTex, normalTex: wallNormal } = makePlasterWallTextures(quality);
  const wallMat = new THREE.MeshStandardMaterial({
    map: wallTex,
    normalMap: wallNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.32,
  });
  wallMat.userData = { shared: true };

  const {
    colorTex: wainscotTex,
    normalTex: wainscotNormal,
    roughTex: wainscotRough,
  } = makeWainscotTextures(quality);
  const wainscotMat = new THREE.MeshStandardMaterial({
    map: wainscotTex,
    normalMap: wainscotNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: wainscotRough,
    roughness: 1.0,
    metalness: 0.03,
    envMapIntensity: 0.38,
  });
  wainscotMat.userData = { shared: true };

  const ceilMat = new THREE.MeshStandardMaterial({
    color: 0xf2eee5,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });
  ceilMat.userData = { shared: true };

  const limestoneMat = new THREE.MeshStandardMaterial({
    color: 0xeae2d4,
    roughness: 0.68,
    metalness: 0.02,
    envMapIntensity: 0.45,
  });
  limestoneMat.userData = { shared: true };

  const columnMat = new THREE.MeshStandardMaterial({
    color: 0xf2ece0,
    roughness: 0.42,
    metalness: 0.04,
    envMapIntensity: 0.6,
  });
  columnMat.userData = { shared: true };

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc9a66b,
    roughness: 0.32,
    metalness: 0.78,
    envMapIntensity: 0.9,
  });
  brassMat.userData = { shared: true };

  const trimMat = brassMat.clone();
  trimMat.userData = { shared: true };

  const baseboardMat = new THREE.MeshStandardMaterial({
    color: 0x5a5046,
    roughness: 0.62,
    metalness: 0.05,
    envMapIntensity: 0.35,
  });
  baseboardMat.userData = { shared: true };

  const darkBronzeMat = new THREE.MeshStandardMaterial({
    color: 0x2a2520,
    roughness: 0.42,
    metalness: 0.65,
    envMapIntensity: 0.75,
  });
  darkBronzeMat.userData = { shared: true };

  const walnutMat = new THREE.MeshStandardMaterial({
    color: 0x4a3222,
    roughness: 0.48,
    metalness: 0.05,
    envMapIntensity: 0.45,
  });
  walnutMat.userData = { shared: true };

  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x3b251b,
    roughness: 0.62,
    metalness: 0.04,
    envMapIntensity: 0.35,
  });
  leatherMat.userData = { shared: true };

  const skylightGlassMat = new THREE.MeshStandardMaterial({
    color: 0xfffcf5,
    emissive: 0xfff6e4,
    emissiveIntensity: 0.85,
    roughness: 0.25,
    metalness: 0.02,
    envMapIntensity: 0.4,
    side: THREE.DoubleSide,
  });
  skylightGlassMat.userData = { shared: true };

  const frameMat = darkBronzeMat.clone();
  frameMat.userData = { shared: true };

  return {
    floorMat,
    travertineFloorMat,
    wallMat,
    wainscotMat,
    ceilMat,
    limestoneMat,
    columnMat,
    brassMat,
    trimMat,
    baseboardMat,
    darkBronzeMat,
    walnutMat,
    leatherMat,
    skylightGlassMat,
    frameMat,
  };
}

function makeHerringboneParquetTextures(quality = getQualityProfile()) {
  const size = quality.architectureTextureSize.floor;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const heightBuf = createHeightBuffer(size, size, 0.52);
  const roughBuf = new Float32Array(size * size).fill(0.46);
  const grainNoise = createTileableNoise2D(16, 16, 'oak-grain');

  const N = 16; // 4x1 herringbone tiles perfectly on any N multiple of 8
  const K = 4;
  const unitPx = size / N;
  const palette = [
    [156, 114, 72],
    [168, 126, 82],
    [142, 102, 63],
    [150, 108, 68],
    [176, 134, 89],
    [136, 97, 58],
  ];

  for (let py = 0; py < size; py++) {
    const gy = Math.floor(py / unitPx);
    const ly = (py - gy * unitPx) / unitPx;

    for (let px = 0; px < size; px++) {
      const gx = Math.floor(px / unitPx);
      const lx = (px - gx * unitPx) / unitPx;

      const diff = ((gx - gy) % 8 + 8) % 8;
      let sx;
      let sy;
      let u;
      let v;
      if (diff < K) {
        sx = ((gx - diff) % N + N) % N;
        sy = gy;
        u = (diff + lx) / K;
        v = ly;
      } else {
        const step = 7 - diff;
        sx = gx;
        sy = ((gy - step) % N + N) % N;
        u = (step + ly) / K;
        v = lx;
      }

      const plankHash = ((sx * 73856093) ^ (sy * 19349663)) >>> 0;
      const base = palette[plankHash % palette.length];
      const toneShift = ((plankHash >> 4) % 13) - 6;

      // Edge distances in pixels inside the plank
      const edgeU = Math.min(u, 1 - u) * K * unitPx;
      const edgeV = Math.min(v, 1 - v) * unitPx;
      const edgePx = Math.min(edgeU, edgeV);

      const seedOffset = (plankHash % 100) * 0.13;
      const g1 = fbmNoise2D(
        grainNoise,
        (u * 2.0 + seedOffset) % 16,
        (v * 14.0 + seedOffset) % 16,
        3,
        2,
        0.5,
      );
      const streak = Math.sin((v * 24 + g1 * 6 + seedOffset) * Math.PI) * 0.5 + 0.5;
      const woodVar = (g1 - 0.5) * 14 + (streak - 0.5) * 9 + toneShift;

      let bevelDark = 0;
      let h = 0.52 + (g1 - 0.5) * 0.04;
      let rough = 0.42 + (1 - streak) * 0.1 + ((plankHash >> 8) % 5) * 0.015;

      if (edgePx < 2.2) {
        const t = edgePx / 2.2;
        bevelDark = (1 - t) * 42;
        h = 0.25 + t * 0.27;
        rough = 0.86 - t * 0.4;
      }

      const idx = py * size + px;
      const i = idx * 4;
      d[i] = Math.max(0, Math.min(255, base[0] + woodVar - bevelDark));
      d[i + 1] = Math.max(0, Math.min(255, base[1] + woodVar * 0.85 - bevelDark * 0.9));
      d[i + 2] = Math.max(0, Math.min(255, base[2] + woodVar * 0.65 - bevelDark * 0.8));
      d[i + 3] = 255;

      heightBuf[idx] = h;
      roughBuf[idx] = rough;
    }
  }

  ctx.putImageData(img, 0, 0);
  const colorTex = configureCanvasTexture(new THREE.CanvasTexture(c));
  const normalTex = heightBufferToNormalTexture(heightBuf, size, size, {
    strength: 3.2,
    wrapX: true,
    wrapY: true,
  });
  const roughTex = valueBufferToRoughnessTexture(roughBuf, size, size, {
    wrapX: true,
    wrapY: true,
  });
  return { colorTex, normalTex, roughTex };
}

function makeTravertineFloorTextures(quality = getQualityProfile()) {
  const size = quality.architectureTextureSize.marble;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const heightBuf = createHeightBuffer(size, size, 0.5);
  const roughBuf = new Float32Array(size * size).fill(0.36);

  const P = 8;
  const stoneNoise = createTileableNoise2D(P, P, 'travertine-base');
  const veinNoise = createTileableNoise2D(P * 2, P * 2, 'travertine-vein');

  const slabs = 2; // 2x2 slabs per tile (1.2m slabs at 2.4m world UV tile)
  const slabPx = size / slabs;
  const slabShifts = [-4, 3, 2, -2];

  for (let py = 0; py < size; py++) {
    const sy = Math.floor(py / slabPx);
    const edgeY = Math.min(py - sy * slabPx, (sy + 1) * slabPx - py);

    for (let px = 0; px < size; px++) {
      const sx = Math.floor(px / slabPx);
      const edgeX = Math.min(px - sx * slabPx, (sx + 1) * slabPx - px);
      const edgeDist = Math.min(edgeX, edgeY);

      const u = (px / size) * P;
      const v = (py / size) * P;
      const n = fbmNoise2D(stoneNoise, u, v, 3, 2, 0.5);
      const turb = fbmNoise2D(veinNoise, (px / size) * P * 2, (py / size) * P * 2, 3, 2, 0.55);

      const slabIdx = sy * slabs + sx;
      const veinArg = ((px / size) * 2 + (py / size) + turb * 1.8 + slabIdx * 0.37) * Math.PI * 2;
      const vein = Math.pow(Math.sin(veinArg) * 0.5 + 0.5, 0.55);

      const baseShift = slabShifts[slabIdx % slabShifts.length];
      const tone = (n - 0.5) * 14 - (1 - vein) * 18 + baseShift;

      let groutDark = 0;
      let h = 0.5 + (n - 0.5) * 0.04 - (1 - vein) * 0.025;
      let rough = 0.32 + (1 - vein) * 0.1 + (n - 0.5) * 0.06;

      if (edgeDist < 2.2) {
        const t = edgeDist / 2.2;
        groutDark = (1 - t) * 34;
        h = 0.28 + t * 0.22;
        rough = 0.84 - t * 0.48;
      }

      const idx = py * size + px;
      const i = idx * 4;
      d[i] = Math.max(0, Math.min(255, 236 + tone - groutDark));
      d[i + 1] = Math.max(0, Math.min(255, 227 + tone * 0.94 - groutDark));
      d[i + 2] = Math.max(0, Math.min(255, 210 + tone * 0.82 - groutDark * 0.92));
      d[i + 3] = 255;

      heightBuf[idx] = h;
      roughBuf[idx] = rough;
    }
  }

  ctx.putImageData(img, 0, 0);
  const colorTex = configureCanvasTexture(new THREE.CanvasTexture(c));
  const normalTex = heightBufferToNormalTexture(heightBuf, size, size, {
    strength: 2.2,
    wrapX: true,
    wrapY: true,
  });
  const roughTex = valueBufferToRoughnessTexture(roughBuf, size, size, {
    wrapX: true,
    wrapY: true,
  });
  return { colorTex, normalTex, roughTex };
}

function makePlasterWallTextures(quality = getQualityProfile()) {
  const size = quality.architectureTextureSize.wall;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const P1 = 12;
  const P2 = 36;
  const coarse = createTileableNoise2D(P1, P1, 'plaster-coarse');
  const fine = createTileableNoise2D(P2, P2, 'plaster-fine');
  const heightBuf = createHeightBuffer(size, size, 0.5);

  for (let py = 0; py < size; py++) {
    const vNorm = py / size; // 0 = top, 1 = bottom in canvas imageData
    // Subtle baked architectural AO near cornice (top) and chair rail (bottom)
    const topAo = vNorm < 0.14 ? (1 - vNorm / 0.14) * 9 : 0;
    const botAo = vNorm > 0.86 ? ((vNorm - 0.86) / 0.14) * 11 : 0;
    const ao = topAo + botAo;

    for (let px = 0; px < size; px++) {
      const n1 = fbmNoise2D(coarse, (px / size) * P1, (py / size) * P1, 3, 2, 0.5);
      const n2 = fbmNoise2D(fine, (px / size) * P2, (py / size) * P2, 2, 2, 0.45);
      const varTint = (n1 - 0.5) * 8 + (n2 - 0.5) * 4 - ao;

      const idx = py * size + px;
      const i = idx * 4;
      d[i] = Math.max(0, Math.min(255, 245 + varTint));
      d[i + 1] = Math.max(0, Math.min(255, 242 + varTint));
      d[i + 2] = Math.max(0, Math.min(255, 235 + varTint * 0.94));
      d[i + 3] = 255;

      heightBuf[idx] = 0.5 + (n1 - 0.5) * 0.05 + (n2 - 0.5) * 0.03;
    }
  }

  ctx.putImageData(img, 0, 0);
  const colorTex = configureCanvasTexture(new THREE.CanvasTexture(c));
  const normalTex = heightBufferToNormalTexture(heightBuf, size, size, {
    strength: 1.8,
    wrapX: true,
    wrapY: true,
  });
  return { colorTex, normalTex };
}

function makeWainscotTextures(quality = getQualityProfile()) {
  const width = quality.architectureTextureSize.wainscotW;
  const height = quality.architectureTextureSize.wainscotH;
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(width, height);
  const d = img.data;

  const P = 8;
  const stone = createTileableNoise2D(P, P, 'wainscot-grain');
  const heightBuf = createHeightBuffer(width, height, 0.5);
  const roughBuf = new Float32Array(width * height).fill(0.54);

  const panels = 2; // 2 classical recessed panels per tile
  const panelW = width / panels;

  for (let py = 0; py < height; py++) {
    const vNorm = py / height;
    const baseGrad = (1 - vNorm) * 6 - (vNorm > 0.88 ? ((vNorm - 0.88) / 0.12) * 14 : 0);

    for (let px = 0; px < width; px++) {
      const localX = (px % panelW) / panelW;
      const localY = vNorm;

      // Recessed classical frame bounds inside each panel
      const marginX = 0.12;
      const marginY = 0.16;
      const dx = Math.min(localX - marginX, 1 - marginX - localX);
      const dy = Math.min(localY - marginY, 1 - marginY - localY);
      const insideDist = Math.min(dx, dy);

      const n = fbmNoise2D(stone, (px / width) * P, (py / height) * P, 2, 2, 0.5);
      let shade = baseGrad + (n - 0.5) * 6;
      let h = 0.55 + (n - 0.5) * 0.02;
      let rough = 0.50;

      if (insideDist > 0) {
        if (insideDist < 0.035) {
          // Bevel edge around the recessed field
          const dir = localY < 0.5 ? -1 : 1;
          shade += dir * 10 - 6;
          h = 0.42;
          rough = 0.62;
        } else {
          shade -= 6;
          h = 0.36;
          rough = 0.66;
        }
      }

      const idx = py * width + px;
      const i = idx * 4;
      d[i] = Math.max(0, Math.min(255, 232 + shade));
      d[i + 1] = Math.max(0, Math.min(255, 226 + shade));
      d[i + 2] = Math.max(0, Math.min(255, 214 + shade * 0.94));
      d[i + 3] = 255;

      heightBuf[idx] = h;
      roughBuf[idx] = rough;
    }
  }

  ctx.putImageData(img, 0, 0);
  const colorTex = configureCanvasTexture(new THREE.CanvasTexture(c), null, {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  const normalTex = heightBufferToNormalTexture(heightBuf, width, height, {
    strength: 2.8,
    wrapX: true,
    wrapY: false,
  });
  const roughTex = valueBufferToRoughnessTexture(roughBuf, width, height, {
    wrapX: true,
    wrapY: false,
  });
  return { colorTex, normalTex, roughTex };
}

export function getCanvasWeaveNormalMap() {
  if (canvasWeaveNormalCached) return canvasWeaveNormalCached;
  const size = 128;
  const heightBuf = createHeightBuffer(size, size, 0.5);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const warp = Math.sin((x / 4) * Math.PI * 2);
      const weft = Math.sin((y / 4) * Math.PI * 2);
      heightBuf[y * size + x] = 0.5 + (warp + weft) * 0.08;
    }
  }
  canvasWeaveNormalCached = heightBufferToNormalTexture(heightBuf, size, size, {
    strength: 1.5,
    wrapX: true,
    wrapY: true,
  });
  canvasWeaveNormalCached.repeat.set(10, 10);
  return canvasWeaveNormalCached;
}

export function getSoftShadowTexture() {
  if (softShadowTexCached) return softShadowTexCached;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.14,
    size / 2,
    size / 2,
    size * 0.5,
  );
  g.addColorStop(0.0, 'rgba(20, 15, 10, 0.88)');
  g.addColorStop(0.45, 'rgba(20, 15, 10, 0.45)');
  g.addColorStop(0.8, 'rgba(20, 15, 10, 0.10)');
  g.addColorStop(1.0, 'rgba(20, 15, 10, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  softShadowTexCached = tex;
  return tex;
}

export function getGalleryWashTexture() {
  if (galleryWashTexCached) return galleryWashTexCached;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(
    size / 2,
    size * 0.36,
    size * 0.04,
    size / 2,
    size * 0.48,
    size * 0.5,
  );
  g.addColorStop(0.0, 'rgba(255, 249, 234, 0.95)');
  g.addColorStop(0.45, 'rgba(255, 246, 224, 0.50)');
  g.addColorStop(0.82, 'rgba(255, 242, 214, 0.12)');
  g.addColorStop(1.0, 'rgba(255, 240, 210, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  galleryWashTexCached = tex;
  return tex;
}
