import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';

// Context options for canvases that are drawn once and uploaded. By default the browser may
// keep them on the GPU, and WebGL then waits ~5 ms per label to read them back.
export const CPU_CANVAS = { willReadFrequently: true };

const loader = new THREE.TextureLoader();
loader.crossOrigin = 'anonymous';

// Painting textures are cached so revisiting a room is instant, but the cache is
// bounded so GPU memory doesn't grow without limit across a long session. Eviction
// is LRU among *unpinned* textures: a texture is pinned (refs > 0) while any cached
// room holds it (rooms retain on build, release on disposal — see roomManager.js).
// Map iteration order is insertion order; we re-insert on hit to keep LRU ordering.
const cache = new Map(); // url -> THREE.Texture (front = least-recently-used)
const pending = new Map();
const refs = new Map(); // url -> number of cached rooms referencing this texture
const shown = new Map(); // THREE.Texture -> number of canvases showing it

const RETRY_DELAYS_MS = [1200, 3000];
const MAX_RETRY_AFTER_MS = 10000;

let bitmapFlipSupport = null;

// Uploading an <img> decodes it on the main thread (~17 ms per painting). An ImageBitmap
// is decoded in the background, but WebGL ignores flipY for it, so the browser has to
// honour imageOrientation. Some older ones accept the option and do nothing.
function supportsFlippedBitmaps() {
  bitmapFlipSupport ??= (async () => {
    if (typeof createImageBitmap !== 'function' || typeof fetch !== 'function') return false;
    try {
      const probe = new ImageData(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]), 1, 2);
      const bitmap = await createImageBitmap(probe, { imageOrientation: 'flipY' });
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 2;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return ctx.getImageData(0, 0, 1, 1).data[2] > 128;
    } catch {
      return false;
    }
  })();
  return bitmapFlipSupport;
}

async function loadImageTexture(url, maxSize) {
  if (await supportsFlippedBitmaps()) {
    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    try {
      const options = {
        imageOrientation: 'flipY',
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
      };
      let bitmap = await createImageBitmap(blob, options);
      const { width, height } = bitmap;
      const naturalLongSide = Math.max(width, height);
      if (naturalLongSide > maxSize) {
        // Shrink in the background as well: uploading a canvas stalls the frame.
        const scale = maxSize / naturalLongSide;
        bitmap.close();
        bitmap = await createImageBitmap(blob, {
          ...options,
          resizeWidth: Math.round(width * scale),
          resizeHeight: Math.round(height * scale),
          resizeQuality: 'high',
        });
      }
      const texture = new THREE.Texture(bitmap);
      texture.flipY = false;
      texture.userData.naturalLongSide = naturalLongSide;
      texture.needsUpdate = true;
      return texture;
    } catch {
      // Not decodable as a bitmap (SVG, for instance): let <img> try.
    }
  }
  return loader.loadAsync(url);
}

function disposeTexture(texture) {
  texture.dispose();
  texture.image?.close?.();
}

/** Counts the canvases showing a texture, which `refs` cannot tell from its URL alone. */
export function showTexture(texture) {
  shown.set(texture, (shown.get(texture) || 0) + 1);
}

/** Frees the lower resolution version of a painting once nothing shows it any more. */
export function hideTexture(texture) {
  const n = (shown.get(texture) || 0) - 1;
  if (n > 0) {
    shown.set(texture, n);
    return;
  }
  shown.delete(texture);
  for (const cached of cache.values()) if (cached === texture) return;
  disposeTexture(texture);
}

function touch(url) {
  if (!cache.has(url)) return;
  const tex = cache.get(url);
  cache.delete(url);
  cache.set(url, tex);
}

function evictIfNeeded(maxTextures = getQualityProfile().maxPaintingTextures) {
  if (cache.size <= maxTextures) return;
  for (const [url, tex] of cache) {
    if (cache.size <= maxTextures) break;
    if ((refs.get(url) || 0) > 0) continue; // pinned by a live room
    disposeTexture(tex);
    cache.delete(url);
  }
}

export function needsResolutionUpgrade(
  tex,
  requiredMaxSize = getQualityProfile().maxTextureSize,
) {
  if (!tex?.userData) return false;
  const loadedMax = tex.userData.maxTextureSize ?? Infinity;
  const naturalLong = tex.userData.naturalLongSide ?? 0;
  return naturalLong > loadedMax && loadedMax < requiredMaxSize;
}

export function applyQualityToPaintingTextures(
  quality = getQualityProfile(),
  renderer = null,
) {
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? quality.anisotropy;
  const targetAniso = Math.max(1, Math.min(quality.anisotropy, maxAniso));
  for (const tex of cache.values()) {
    if (tex.anisotropy !== targetAniso) {
      tex.anisotropy = targetAniso;
      tex.needsUpdate = true;
    }
  }
  evictIfNeeded(quality.maxPaintingTextures);
}

// Pin / unpin a room's textures. Called by roomManager when an author room is cached
// (retain) and when it is evicted (release). Released textures stay in the LRU cache
// for reuse but become eligible for eviction once over the cap.
export function retainTextures(urls) {
  for (const url of urls) refs.set(url, (refs.get(url) || 0) + 1);
}

export function releaseTextures(urls) {
  for (const url of urls) {
    const n = (refs.get(url) || 0) - 1;
    if (n <= 0) refs.delete(url);
    else refs.set(url, n);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(MAX_RETRY_AFTER_MS, delta);
  }
  return null;
}

// Load with exponential backoff (up to 3 total attempts). Respects Retry-After on
// Wikimedia 429s when CORS exposes it, and probes HTTP status only on final failure.
async function loadWithRetry(url, maxSize) {
  let lastErr = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await loadImageTexture(url, maxSize);
    } catch (err) {
      lastErr = err;
      if (attempt >= RETRY_DELAYS_MS.length) break;
      let delayMs = RETRY_DELAYS_MS[attempt];
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (online && attempt === 0) {
        const probe = await probeHttpStatus(url);
        if (probe?.code === 429 && probe.retryAfterMs) {
          delayMs = probe.retryAfterMs;
        } else if (probe && probe.code >= 400 && probe.code < 500 && probe.code !== 429 && probe.code !== 408) {
          throw createEnrichedError(err, url, probe);
        }
      }
      await sleep(delayMs);
    }
  }
  throw await enrichImageLoadError(lastErr, url);
}

function createEnrichedError(err, url, status) {
  const message = `No pude cargar la imagen (${status.code} ${status.text})`;
  const enriched = new Error(message, { cause: err });
  enriched.imageUrl = url;
  enriched.imageHttpStatus = status.code;
  enriched.imageHttpStatusText = status.text;
  return enriched;
}

async function enrichImageLoadError(err, url) {
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!online) return err;
  const status = await probeHttpStatus(url);
  if (!status) return err;
  return createEnrichedError(err, url, status);
}

async function probeHttpStatus(url) {
  if (typeof fetch !== 'function') return null;
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      mode: 'cors',
      cache: 'no-store',
    });
    if (response.ok || response.status === 0) return null;
    return {
      code: response.status,
      text: response.statusText || 'HTTP error',
      retryAfterMs: parseRetryAfterMs(response.headers?.get?.('retry-after')),
    };
  } catch {
    return null;
  }
}

function resizeImage(image, maxSize) {
  const { width, height } = image;
  const longSide = Math.max(width, height);
  if (longSide <= maxSize) return image;

  const scale = maxSize / longSide;
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);
  return canvas;
}

function configureTexture(texture, renderer, { maxTextureSize, naturalLongSide } = {}) {
  const quality = getQualityProfile();
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  if (renderer) {
    texture.anisotropy = Math.min(
      quality.anisotropy,
      renderer.capabilities.getMaxAnisotropy(),
    );
  } else {
    texture.anisotropy = quality.anisotropy;
  }
  texture.userData.shared = true;
  if (Number.isFinite(maxTextureSize)) texture.userData.maxTextureSize = maxTextureSize;
  if (Number.isFinite(naturalLongSide)) texture.userData.naturalLongSide = naturalLongSide;
  return texture;
}

export async function loadPaintingTexture(url, renderer = null) {
  const { maxTextureSize } = getQualityProfile();
  const cachedTex = cache.get(url);
  if (cachedTex && !needsResolutionUpgrade(cachedTex, maxTextureSize)) {
    touch(url);
    return cachedTex;
  }

  const pendingKey = `${url}|${maxTextureSize}`;
  if (pending.has(pendingKey)) return pending.get(pendingKey);

  const promise = (async () => {
    const raw = await loadWithRetry(url, maxTextureSize);
    const source = raw.image;
    const naturalLongSide =
      raw.userData.naturalLongSide ?? Math.max(source?.width || 0, source?.height || 0);
    const resized = resizeImage(source, maxTextureSize);

    let texture;
    if (resized === source) {
      texture = raw;
    } else {
      texture = new THREE.CanvasTexture(resized);
      texture.flipY = raw.flipY;
      disposeTexture(raw);
    }

    configureTexture(texture, renderer, { maxTextureSize, naturalLongSide });
    // Upload on arrival, one at a time, not all together when the room is first drawn.
    renderer?.initTexture?.(texture);
    const prev = cache.get(url);
    // Rooms still showing the previous one free it when they replace it.
    if (prev && prev !== texture && !shown.has(prev)) disposeTexture(prev);
    cache.set(url, texture);
    pending.delete(pendingKey);
    evictIfNeeded();
    return texture;
  })().catch((err) => {
    pending.delete(pendingKey);
    throw err;
  });

  pending.set(pendingKey, promise);
  return promise;
}

export function getCachedTexture(url, requiredMaxSize = getQualityProfile().maxTextureSize) {
  const tex = cache.get(url);
  if (!tex) return null;
  if (needsResolutionUpgrade(tex, requiredMaxSize)) return null;
  return tex;
}
