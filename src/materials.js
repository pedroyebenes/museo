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

const CATEGORY_THEMES = {
  hub: {
    wall: '#f5f0e6',
    wainscot: '#e6dfd2',
    limestone: '#eae2d4',
    column: '#f2ece0',
    floorGallery: '#faf5ec',
    floorAuthor: '#ffffff',
    baseboard: '#5a5046',
    trim: '#c9a66b',
    accent: '#b89860',
    ceil: '#f2eee5',
    skylightColor: '#fffcf5',
    skylightEmissive: '#fff6e4',
    skylightIntensity: 0.85,
    lighting: {
      bg: '#ece6da',
      fog: '#ece6da',
      fogDensity: 0.0072,
      hemiSky: '#fffbf4',
      hemiGround: '#b8a690',
      hemiIntensity: 0.92,
      keyColor: '#fff6e6',
      keyIntensity: 0.85,
      fillColor: '#eef3fa',
      fillIntensity: 0.25,
      exposure: 1.06,
    },
  },
  'renacimiento-manierismo': {
    wall: '#efe2cc',
    wainscot: '#d9c5a7',
    limestone: '#dfd3be',
    column: '#ede3d2',
    floorGallery: '#f4ead8',
    floorAuthor: '#f5e2c4',
    baseboard: '#4e3a28',
    trim: '#cfa352',
    accent: '#b89352',
    ceil: '#efe5d4',
    skylightColor: '#fff8ea',
    skylightEmissive: '#ffefd2',
    skylightIntensity: 0.84,
    lighting: {
      bg: '#eee2ce',
      fog: '#eee2ce',
      fogDensity: 0.0075,
      hemiSky: '#fff2d8',
      hemiGround: '#b89a78',
      hemiIntensity: 0.9,
      keyColor: '#ffe7bf',
      keyIntensity: 0.92,
      fillColor: '#f2e8d8',
      fillIntensity: 0.24,
      exposure: 1.06,
    },
  },
  barroco: {
    wall: '#dcc8c0',
    wainscot: '#a88e7c',
    limestone: '#d8cab8',
    column: '#e3d5c5',
    floorGallery: '#dfd2c2',
    floorAuthor: '#c4a282',
    baseboard: '#34241c',
    trim: '#c89642',
    accent: '#a67c46',
    ceil: '#dfd3c8',
    skylightColor: '#fff4df',
    skylightEmissive: '#ffe6bd',
    skylightIntensity: 0.72,
    lighting: {
      bg: '#dfd2c4',
      fog: '#dfd2c4',
      fogDensity: 0.0085,
      hemiSky: '#ffe8c8',
      hemiGround: '#846a54',
      hemiIntensity: 0.78,
      keyColor: '#ffd9a0',
      keyIntensity: 1.04,
      fillColor: '#c8d2e2',
      fillIntensity: 0.22,
      exposure: 1.01,
    },
  },
  'neoclasicismo-romanticismo': {
    wall: '#dce3da',
    wainscot: '#c3cdc0',
    limestone: '#eaeeec',
    column: '#f1f4f2',
    floorGallery: '#ebeee9',
    floorAuthor: '#eadfce',
    baseboard: '#444d46',
    trim: '#c9b27a',
    accent: '#98a493',
    ceil: '#e8ece6',
    skylightColor: '#f8fbf9',
    skylightEmissive: '#edf4f0',
    skylightIntensity: 0.88,
    lighting: {
      bg: '#e2e6e0',
      fog: '#e2e6e0',
      fogDensity: 0.0072,
      hemiSky: '#f4f9f6',
      hemiGround: '#9aa69a',
      hemiIntensity: 0.88,
      keyColor: '#f8f7ef',
      keyIntensity: 0.88,
      fillColor: '#d9e6ee',
      fillIntensity: 0.3,
      exposure: 1.05,
    },
  },
  'impresionismo-postimpresionismo': {
    wall: '#e2eaf0',
    wainscot: '#cdd8e0',
    limestone: '#eef2f5',
    column: '#f4f7f9',
    floorGallery: '#eff3f6',
    floorAuthor: '#f7ecd8',
    baseboard: '#505a64',
    trim: '#d2be8a',
    accent: '#8ea4b8',
    ceil: '#edf2f6',
    skylightColor: '#f7fbff',
    skylightEmissive: '#edf6ff',
    skylightIntensity: 0.94,
    lighting: {
      bg: '#e4ecf2',
      fog: '#e4ecf2',
      fogDensity: 0.0065,
      hemiSky: '#eef7ff',
      hemiGround: '#b5bfc8',
      hemiIntensity: 0.98,
      keyColor: '#fff9eb',
      keyIntensity: 0.86,
      fillColor: '#cfe4fa',
      fillIntensity: 0.34,
      exposure: 1.09,
    },
  },
  'simbolismo-modernismo-naif': {
    wall: '#e1d9e4',
    wainscot: '#c6bacb',
    limestone: '#eae2ea',
    column: '#f0eaf0',
    floorGallery: '#ebe4ec',
    floorAuthor: '#d7c0b4',
    baseboard: '#3e3242',
    trim: '#d4b05c',
    accent: '#9d82a8',
    ceil: '#e7e0e9',
    skylightColor: '#fbf5ff',
    skylightEmissive: '#f4e6ff',
    skylightIntensity: 0.82,
    lighting: {
      bg: '#e4dce6',
      fog: '#e4dce6',
      fogDensity: 0.0076,
      hemiSky: '#f7ecff',
      hemiGround: '#98869e',
      hemiIntensity: 0.84,
      keyColor: '#ffe7cc',
      keyIntensity: 0.86,
      fillColor: '#d9c8f0',
      fillIntensity: 0.34,
      exposure: 1.04,
    },
  },
  'arte-moderno-siglo-xx': {
    wall: '#f6f7f8',
    wainscot: '#e6e8eb',
    limestone: '#eef0f2',
    column: '#f4f5f7',
    floorGallery: '#e6eaee',
    floorAuthor: '#dee2e6',
    useStoneAuthorFloor: true,
    baseboard: '#2d3035',
    trim: '#5c626a',
    accent: '#4a4f56',
    ceil: '#f4f5f6',
    skylightColor: '#ffffff',
    skylightEmissive: '#f5f8ff',
    skylightIntensity: 0.96,
    lighting: {
      bg: '#eeeff0',
      fog: '#eeeff0',
      fogDensity: 0.006,
      hemiSky: '#ffffff',
      hemiGround: '#b8bcc2',
      hemiIntensity: 0.98,
      keyColor: '#fcfdff',
      keyIntensity: 0.82,
      fillColor: '#e6eef8',
      fillIntensity: 0.32,
      exposure: 1.08,
    },
  },
  'arte-japones': {
    wall: '#ece8da',
    wainscot: '#d7cfb8',
    limestone: '#e8e0ce',
    column: '#efe9da',
    floorGallery: '#eae2cf',
    floorAuthor: '#efdcb8',
    baseboard: '#2c2219',
    trim: '#4a3b2c',
    accent: '#6e5a44',
    ceil: '#ece6d6',
    skylightColor: '#fffbf0',
    skylightEmissive: '#fff4dc',
    skylightIntensity: 0.86,
    lighting: {
      bg: '#ece5d4',
      fog: '#ece5d4',
      fogDensity: 0.0072,
      hemiSky: '#fff7e2',
      hemiGround: '#a89978',
      hemiIntensity: 0.9,
      keyColor: '#ffefd0',
      keyIntensity: 0.84,
      fillColor: '#e5ead8',
      fillIntensity: 0.28,
      exposure: 1.05,
    },
  },
};

let cached = null;
let hubCached = null;
let parquetMatCached = null;
let canvasWeaveNormalCached = null;
let softShadowTexCached = null;
let galleryWashTexCached = null;

export function getCategoryTheme(categoryId) {
  return CATEGORY_THEMES[categoryId] || CATEGORY_THEMES.hub;
}

export function getCategoryPalette(categoryId) {
  return getCategoryTheme(categoryId);
}

export function getSharedMaterials() {
  if (cached) return cached;
  cached = build();
  return cached;
}

function cloneTinted(mat, colorHex, shared = false) {
  const cloned = mat.clone();
  if (colorHex) cloned.color = new THREE.Color(colorHex);
  cloned.userData = { shared };
  return cloned;
}

function getParquetFloorMat() {
  if (parquetMatCached) return parquetMatCached;
  const {
    colorTex: parquetTex,
    normalTex: parquetNormal,
    roughTex: parquetRough,
  } = makeHerringboneParquetTextures(getQualityProfile());
  parquetMatCached = new THREE.MeshStandardMaterial({
    map: parquetTex,
    normalMap: parquetNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: parquetRough,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.45,
  });
  parquetMatCached.userData = { shared: true };
  return parquetMatCached;
}

export function warmAuthorMaterials() {
  getParquetFloorMat();
}

function buildThemedMaterials(
  base,
  theme,
  { wallColor = theme.wall, isGallery = false, shared = false } = {},
) {
  const floorBase =
    isGallery || theme.useStoneAuthorFloor ? base.travertineFloorMat : getParquetFloorMat();
  const floorTint = isGallery ? theme.floorGallery : theme.floorAuthor;

  const skylightGlassMat = base.skylightGlassMat.clone();
  if (theme.skylightColor) skylightGlassMat.color = new THREE.Color(theme.skylightColor);
  if (theme.skylightEmissive) skylightGlassMat.emissive = new THREE.Color(theme.skylightEmissive);
  if (typeof theme.skylightIntensity === 'number') {
    skylightGlassMat.emissiveIntensity = theme.skylightIntensity;
  }
  skylightGlassMat.userData = { shared };

  return {
    ...base,
    floorMat: cloneTinted(floorBase, floorTint, shared),
    travertineFloorMat: cloneTinted(base.travertineFloorMat, theme.floorGallery, shared),
    wallMat: cloneTinted(base.wallMat, wallColor, shared),
    wainscotMat: cloneTinted(base.wainscotMat, theme.wainscot, shared),
    ceilMat: cloneTinted(base.ceilMat, theme.ceil || theme.wall, shared),
    limestoneMat: cloneTinted(base.limestoneMat, theme.limestone, shared),
    columnMat: cloneTinted(base.columnMat, theme.column || theme.limestone, shared),
    brassMat: cloneTinted(base.brassMat, theme.trim, shared),
    trimMat: cloneTinted(base.trimMat, theme.trim, shared),
    baseboardMat: cloneTinted(base.baseboardMat, theme.baseboard, shared),
    skylightGlassMat,
    accentColor: new THREE.Color(theme.accent),
    titleColor: new THREE.Color(theme.accent),
    categoryPalette: theme,
  };
}

export function getHubMaterials() {
  if (hubCached) return hubCached;
  const base = getSharedMaterials();
  hubCached = buildThemedMaterials(base, CATEGORY_THEMES.hub, {
    isGallery: true,
    shared: true,
  });
  return hubCached;
}

export function getCategoryRoomMaterials(categoryId) {
  const base = getSharedMaterials();
  const theme = getCategoryTheme(categoryId);
  return buildThemedMaterials(base, theme, {
    isGallery: true,
    shared: false,
  });
}

export function getAuthorRoomMaterials(author, categoryId = null) {
  const base = getSharedMaterials();
  const theme = getCategoryTheme(categoryId);
  const hue = hashHue(author);

  let wallColor;
  if (categoryId && CATEGORY_THEMES[categoryId]) {
    // Very subtle curator nuance per artist keeping the wing's identity intact
    const c = new THREE.Color(theme.wall);
    const hsl = {};
    c.getHSL(hsl);
    const shift = ((hue % 16) - 8) / 360;
    wallColor = new THREE.Color().setHSL(
      (hsl.h + shift + 1) % 1,
      Math.min(0.16, hsl.s),
      hsl.l,
    );
  } else {
    wallColor = new THREE.Color().setHSL(hue / 360, 0.05, 0.95);
  }

  return {
    ...buildThemedMaterials(base, theme, {
      wallColor,
      isGallery: false,
      shared: false,
    }),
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

  const {
    colorTex: walnutTex,
    normalTex: walnutNormal,
    roughTex: walnutRough,
  } = makeWalnutWoodTextures(quality);
  const walnutMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: walnutTex,
    normalMap: walnutNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: walnutRough,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.48,
  });
  walnutMat.userData = { shared: true };

  const walnutDarkMat = walnutMat.clone();
  walnutDarkMat.color = new THREE.Color(0x78685c);
  walnutDarkMat.envMapIntensity = 0.24;
  walnutDarkMat.userData = { shared: true };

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

  const result = {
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
    walnutDarkMat,
    leatherMat,
    skylightGlassMat,
    frameMat,
  };
  Object.defineProperty(result, 'floorMat', {
    get: getParquetFloorMat,
    enumerable: false,
  });
  return result;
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

  const P1 = 16;
  const P2 = 32;
  const coarse = createTileableNoise2D(P1, P1, 'plaster-coarse');
  const fine = createTileableNoise2D(P2, P2, 'plaster-fine');
  const heightBuf = createHeightBuffer(size, size, 0.5);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const n1 = fbmNoise2D(coarse, (px / size) * P1, (py / size) * P1, 3, 2, 0.5);
      const n2 = fbmNoise2D(fine, (px / size) * P2, (py / size) * P2, 2, 2, 0.45);
      const varTint = (n1 - 0.5) * 8 + (n2 - 0.5) * 4;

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
  const colorTex = configureCanvasTexture(new THREE.CanvasTexture(c), undefined, {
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

function makeWalnutWoodTextures(quality = getQualityProfile()) {
  const size = quality.isMobile ? 256 : 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const heightBuf = createHeightBuffer(size, size, 0.52);
  const roughBuf = new Float32Array(size * size).fill(0.45);
  const grainNoise = createTileableNoise2D(16, 4, 'walnut-grain');
  const poreNoise = createTileableNoise2D(32, 8, 'walnut-pores');

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const n1 = fbmNoise2D(grainNoise, u * 16, v * 4, 3, 2, 0.5);
      const n2 = fbmNoise2D(poreNoise, u * 32, v * 8, 2, 2, 0.5);

      const ringArg = (u * 5 + Math.sin(v * Math.PI * 2) * 0.35 + n1 * 2.2) * Math.PI * 2;
      const ring = Math.pow(Math.sin(ringArg) * 0.5 + 0.5, 0.72);
      const streak = n1 - 0.5;
      const pore = n2 - 0.5;

      const delta = (ring - 0.5) * 32 + streak * 24 + pore * 12;
      const idx = py * size + px;
      const i = idx * 4;
      d[i] = Math.round(Math.max(52, Math.min(108, 82 + delta)));
      d[i + 1] = Math.round(Math.max(33, Math.min(74, 54 + delta * 0.7)));
      d[i + 2] = Math.round(Math.max(20, Math.min(50, 36 + delta * 0.5)));
      d[i + 3] = 255;

      heightBuf[idx] = 0.52 + (ring - 0.5) * 0.05 + pore * 0.08;
      roughBuf[idx] = Math.max(0.38, Math.min(0.56, 0.45 - (ring - 0.5) * 0.08 - pore * 0.1));
    }
  }

  ctx.putImageData(img, 0, 0);
  const colorTex = configureCanvasTexture(new THREE.CanvasTexture(c));
  const normalTex = heightBufferToNormalTexture(heightBuf, size, size, {
    strength: 1.6,
    wrapX: true,
    wrapY: true,
  });
  const roughTex = valueBufferToRoughnessTexture(roughBuf, size, size, {
    wrapX: true,
    wrapY: true,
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
