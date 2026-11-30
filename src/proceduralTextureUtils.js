import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';

export function hashString(value) {
  value = String(value);
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

let materialRenderer = null;

export function initMaterialRenderer(renderer) {
  materialRenderer = renderer;
}

export function getMaterialRenderer() {
  return materialRenderer;
}

export function createSeededRandom(seed) {
  let state = typeof seed === 'string' ? hashString(seed) : seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createTileableNoise2D(periodX, periodY, seed) {
  const rand = createSeededRandom(seed);
  const grid = new Float32Array(periodX * periodY);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();

  const pow2X = periodX > 0 && (periodX & (periodX - 1)) === 0;
  const pow2Y = periodY > 0 && (periodY & (periodY - 1)) === 0;
  const maskX = periodX - 1;
  const maskY = periodY - 1;

  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;

    const gx0 = pow2X ? ix & maskX : ((ix % periodX) + periodX) % periodX;
    const gx1 = pow2X ? (ix + 1) & maskX : (((ix + 1) % periodX) + periodX) % periodX;
    const gy0 = pow2Y ? iy & maskY : ((iy % periodY) + periodY) % periodY;
    const gy1 = pow2Y ? (iy + 1) & maskY : (((iy + 1) % periodY) + periodY) % periodY;

    const row0 = gy0 * periodX;
    const row1 = gy1 * periodX;
    const v00 = grid[row0 + gx0];
    const v10 = grid[row0 + gx1];
    const v01 = grid[row1 + gx0];
    const v11 = grid[row1 + gx1];

    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const top = v00 + (v10 - v00) * sx;
    const bottom = v01 + (v11 - v01) * sx;
    return top + (bottom - top) * sy;
  };
}

export function fbmNoise2D(noise, x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
  let value = 0;
  let amplitude = 1;
  let frequency = 1;
  let total = 0;
  for (let i = 0; i < octaves; i++) {
    value += noise(x * frequency, y * frequency) * amplitude;
    total += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return value / total;
}

export function configureCanvasTexture(texture, renderer = materialRenderer, options = {}) {
  const quality = getQualityProfile();
  const {
    wrapS = THREE.RepeatWrapping,
    wrapT = THREE.RepeatWrapping,
    repeat = null,
    generateMipmaps = true,
    colorSpace = THREE.SRGBColorSpace,
  } = options;

  texture.wrapS = wrapS;
  texture.wrapT = wrapT;
  if (repeat) texture.repeat.set(repeat[0], repeat[1]);
  texture.colorSpace = colorSpace;
  texture.generateMipmaps = generateMipmaps;
  texture.minFilter = generateMipmaps
    ? THREE.LinearMipmapLinearFilter
    : THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? quality.anisotropy;
  texture.anisotropy = Math.min(quality.anisotropy, maxAniso);
  texture.userData.shared = true;
  return texture;
}

export function createHeightBuffer(width, height, fill = 0.5) {
  return new Float32Array(width * height).fill(fill);
}

export function sampleHeight(heightBuf, width, height, x, y, wrapX, wrapY) {
  let px = Math.round(x);
  let py = Math.round(y);
  if (wrapX) px = ((px % width) + width) % width;
  else px = Math.max(0, Math.min(width - 1, px));
  if (wrapY) py = ((py % height) + height) % height;
  else py = Math.max(0, Math.min(height - 1, py));
  return heightBuf[py * width + px];
}

export function heightBufferToNormalTexture(
  heightBuf,
  width,
  height,
  { strength = 2, wrapX = true, wrapY = true } = {},
) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const d = img.data;

  // Interior pixels fast path (no boundary checks/wrapping)
  for (let y = 1; y < height - 1; y++) {
    const rowOffset = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOffset + x;
      const nx = (heightBuf[idx - 1] - heightBuf[idx + 1]) * strength;
      const ny = (heightBuf[idx - width] - heightBuf[idx + width]) * strength;
      const invLen = 1 / (Math.hypot(nx, ny, 1) || 1);
      const p = idx * 4;
      d[p] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      d[p + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      d[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      d[p + 3] = 255;
    }
  }

  // Border pixels
  const writeBorder = (x, y) => {
    const hL = sampleHeight(heightBuf, width, height, x - 1, y, wrapX, wrapY);
    const hR = sampleHeight(heightBuf, width, height, x + 1, y, wrapX, wrapY);
    const hD = sampleHeight(heightBuf, width, height, x, y - 1, wrapX, wrapY);
    const hU = sampleHeight(heightBuf, width, height, x, y + 1, wrapX, wrapY);
    const nx = (hL - hR) * strength;
    const ny = (hD - hU) * strength;
    const invLen = 1 / (Math.hypot(nx, ny, 1) || 1);
    const p = (y * width + x) * 4;
    d[p] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
    d[p + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
    d[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
    d[p + 3] = 255;
  };

  for (let x = 0; x < width; x++) {
    writeBorder(x, 0);
    if (height > 1) writeBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    writeBorder(0, y);
    if (width > 1) writeBorder(width - 1, y);
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  configureCanvasTexture(tex, materialRenderer, {
    generateMipmaps: true,
    wrapS: wrapX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    wrapT: wrapY ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    colorSpace: THREE.NoColorSpace,
  });
  return tex;
}

export function valueBufferToRoughnessTexture(
  roughBuf,
  width,
  height,
  { wrapX = true, wrapY = true } = {},
) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const d = img.data;

  for (let i = 0; i < width * height; i++) {
    const v = Math.max(0, Math.min(255, Math.round(roughBuf[i] * 255)));
    const p = i * 4;
    d[p] = v;
    d[p + 1] = v;
    d[p + 2] = v;
    d[p + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  configureCanvasTexture(tex, materialRenderer, {
    generateMipmaps: true,
    wrapS: wrapX ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    wrapT: wrapY ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    colorSpace: THREE.NoColorSpace,
  });
  return tex;
}
