import { isTouchPrimary } from './deviceUtils.js';

export const QUALITY_MODES = ['auto', 'high', 'medium', 'low'];
export const QUALITY_TIERS = ['high', 'medium', 'low'];
export const TIER_LABELS = {
  high: 'Alta',
  medium: 'Media',
  low: 'Baja',
};

const STORAGE_KEY = 'museo:quality-mode';

const SOFTWARE_RENDERER_RE =
  /swiftshader|llvmpipe|softpipe|software|microsoft basic render|lavapipe|mesa offscreen|angle.*warp|d3d11.*warp/i;

const WEAK_GPU_RE =
  /intel.*(hd graphics [2345]\d{2}|gma|uhd graphics 60[05])|mali-[4t]|mali-g3[12]|mali-g5[12]|adreno.*(3\d\d|4\d\d|50\d|51\d|61[02])|powervr|vivante|tegra [234]|geforce (gt |g |mx1|6\d\d|7\d\d|8\d\d|9[1234]\d)|radeon r[2345]\b|radeon hd [4567]\d{3}/i;

const INTEGRATED_GPU_RE =
  /intel.*(iris|uhd|hd graphics 6\d\d)|amd radeon(\(tm\))?\s+graphics|radeon.*(vega [3-9]|vega 1[01]|610m|660m|680m|740m|760m|780m|880m|890m)|apple m[1-4]\b(?!\s*(pro|max|ultra))|apple gpu/i;

const HIGH_GPU_RE =
  /nvidia.*(rtx|gtx (1[06]\d\d|9[78]\d)|quadro|titan|l4|a[1-9]\d{2,3})|geforce (rtx|gtx 1[06]\d\d)|radeon (rx [56789]\d{3}|pro w|vii|vega 56|vega 64)|arc a[57]\d\d|arc b\d{3}|apple m[234]\s*(pro|max|ultra)/i;

const TIER_CONFIGS = {
  high: {
    antialias: true,
    shadows: true,
    shadowMapSize: 4096,
    maxPixelRatio: 2,
    enableEnvironmentMap: true,
    envMapIntensityScale: 1.0,
    enableNormalMaps: true,
    enableRoughnessMaps: true,
    enableVolumetricBeam: true,
    enableWallWash: true,
    enableSecondaryDecor: true,
    enablePostProcessing: true,
    enableGTAO: true,
    gtaoSamples: 16,
    enableBloom: true,
    enableFloorReflections: true,
    floorReflectionSize: 1024,
    enableClearcoat: true,
    enableImpastoRelief: true,
    enableDustMotes: true,
    enableCinematicGrade: true,
    msaaSamples: 4,
    compactCoffers: false,
    maxTextureSize: 4096,
    anisotropy: 16,
    plaqueScale: 1.0,
    maxAuthorRooms: 6,
    maxPaintingTextures: 80,
    floorSegments: 84,
    domeWidthSegments: 72,
    domeHeightSegments: 40,
    torusSegments: 96,
    columnSegments: 20,
    architectureTextureSize: {
      wall: 512,
      wainscotW: 512,
      wainscotH: 256,
      floor: 1024,
      marble: 1024,
      ceiling: 512,
      walnut: 512,
    },
  },
  medium: {
    shadows: true,
    shadowMapSize: 2048,
    enableEnvironmentMap: true,
    envMapIntensityScale: 0.88,
    enableNormalMaps: true,
    enableRoughnessMaps: true,
    enableVolumetricBeam: true,
    enableWallWash: true,
    enableSecondaryDecor: true,
    enablePostProcessing: true,
    enableGTAO: false,
    gtaoSamples: 0,
    enableBloom: true,
    enableFloorReflections: false,
    floorReflectionSize: 0,
    enableClearcoat: true,
    enableImpastoRelief: false,
    enableDustMotes: true,
    enableCinematicGrade: true,
    msaaSamples: 2,
    compactCoffers: true,
    maxTextureSize: 1536,
    anisotropy: 4,
    plaqueScale: 0.8,
    maxAuthorRooms: 4,
    maxPaintingTextures: 56,
    floorSegments: 64,
    domeWidthSegments: 56,
    domeHeightSegments: 30,
    torusSegments: 64,
    columnSegments: 16,
    architectureTextureSize: {
      wall: 512,
      wainscotW: 512,
      wainscotH: 256,
      floor: 512,
      marble: 512,
      ceiling: 512,
      walnut: 256,
    },
  },
  low: {
    antialias: false,
    shadows: false,
    shadowMapSize: 0,
    maxPixelRatio: 1,
    enableEnvironmentMap: false,
    envMapIntensityScale: 0,
    enableNormalMaps: false,
    enableRoughnessMaps: false,
    enableVolumetricBeam: false,
    enableWallWash: false,
    enableSecondaryDecor: false,
    enablePostProcessing: false,
    enableGTAO: false,
    gtaoSamples: 0,
    enableBloom: false,
    enableFloorReflections: false,
    floorReflectionSize: 0,
    enableClearcoat: false,
    enableImpastoRelief: false,
    enableDustMotes: false,
    enableCinematicGrade: false,
    msaaSamples: 0,
    compactCoffers: true,
    maxTextureSize: 1024,
    anisotropy: 1,
    plaqueScale: 0.6,
    maxAuthorRooms: 2,
    maxPaintingTextures: 32,
    floorSegments: 40,
    domeWidthSegments: 32,
    domeHeightSegments: 18,
    torusSegments: 36,
    columnSegments: 12,
    architectureTextureSize: {
      wall: 256,
      wainscotW: 256,
      wainscotH: 128,
      floor: 256,
      marble: 256,
      ceiling: 256,
      walnut: 256,
    },
  },
};

let cachedCapabilities = null;
let initialized = false;
let currentMode = 'auto';
let currentTier = 'medium';
let autoAdjusted = false;
let dprScale = 1.0;

export function normalizeQualityMode(raw) {
  if (!raw) return null;
  const val = String(raw).trim().toLowerCase();
  if (val === 'auto') return 'auto';
  if (val === 'high' || val === 'alta') return 'high';
  if (val === 'medium' || val === 'media') return 'medium';
  if (val === 'low' || val === 'baja') return 'low';
  return null;
}

function isTouchDevice() {
  return isTouchPrimary();
}

function classifyTier(caps) {
  if (!caps.hasWebGL || !caps.isWebGL2) return 'low';
  const renderer = caps.renderer || '';
  if (SOFTWARE_RENDERER_RE.test(renderer)) return 'low';
  if (caps.maxTextureSize > 0 && caps.maxTextureSize < 4096) return 'low';
  if (!caps.isTouch && caps.deviceMemory !== null && caps.deviceMemory <= 2) return 'low';
  if (
    caps.isTouch &&
    ((caps.deviceMemory !== null && caps.deviceMemory <= 3) ||
      (caps.cores !== null && caps.cores <= 4) ||
      caps.saveData)
  ) {
    return 'low';
  }
  if (WEAK_GPU_RE.test(renderer)) return 'low';

  if (caps.isTouch) return 'medium';
  if (INTEGRATED_GPU_RE.test(renderer)) return 'medium';
  if (caps.deviceMemory !== null && caps.deviceMemory <= 4) return 'medium';

  if (HIGH_GPU_RE.test(renderer) && caps.maxTextureSize >= 8192) return 'high';

  const maskedOrGeneric = !renderer || /^(unknown|webgl|angle|opengl)/i.test(renderer.trim()) &&
    !/nvidia|geforce|radeon|intel|apple|adreno|mali|powervr/i.test(renderer);
  if (
    !caps.isTouch &&
    maskedOrGeneric &&
    caps.maxTextureSize >= 16384 &&
    (caps.cores === null || caps.cores >= 8) &&
    (caps.deviceMemory === null || caps.deviceMemory >= 8)
  ) {
    return 'high';
  }

  return 'medium';
}

export function detectHardwareCapabilities() {
  if (cachedCapabilities) return cachedCapabilities;

  const isTouch = isTouchDevice();
  const deviceMemory =
    typeof navigator !== 'undefined' && Number.isFinite(navigator.deviceMemory)
      ? navigator.deviceMemory
      : null;
  const cores =
    typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
      ? navigator.hardwareConcurrency
      : null;
  const saveData = Boolean(
    typeof navigator !== 'undefined' && navigator.connection?.saveData,
  );
  const devicePixelRatio =
    typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
      ? window.devicePixelRatio
      : 1;

  let hasWebGL = false;
  let isWebGL2 = false;
  let renderer = '';
  let vendor = '';
  let maxTextureSize = 0;
  let maxSamples = 0;
  let maxAnisotropy = 1;

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        failIfMajorPerformanceCaveat: false,
        powerPreference: 'high-performance',
      });
      if (gl) {
        isWebGL2 = true;
        hasWebGL = true;
      } else {
        gl =
          canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
          canvas.getContext('experimental-webgl', { failIfMajorPerformanceCaveat: false });
        if (gl) hasWebGL = true;
      }

      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        renderer = String(
          dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        );
        vendor = String(
          dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        );
        maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
        if (isWebGL2 && typeof gl.MAX_SAMPLES === 'number') {
          maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES)) || 0;
        }
        const anisoExt =
          gl.getExtension('EXT_texture_filter_anisotropic') ||
          gl.getExtension('MOZ_EXT_texture_filter_anisotropic') ||
          gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
        if (anisoExt) {
          maxAnisotropy = Number(gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || 1;
        }
      }
    } catch {
      // Treat probe failure as unavailable WebGL.
    } finally {
      try {
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  const caps = {
    hasWebGL,
    isWebGL2,
    renderer,
    vendor,
    maxTextureSize,
    maxSamples,
    maxAnisotropy,
    isTouch,
    deviceMemory,
    cores,
    saveData,
    devicePixelRatio,
    recommendedTier: 'medium',
  };
  caps.recommendedTier = classifyTier(caps);
  cachedCapabilities = caps;
  return caps;
}

function readInitialMode() {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const fromUrl =
      normalizeQualityMode(params.get('calidad')) ||
      normalizeQualityMode(params.get('quality'));
    if (fromUrl) return fromUrl;

    try {
      const fromStorage = normalizeQualityMode(window.localStorage?.getItem(STORAGE_KEY));
      if (fromStorage) return fromStorage;
    } catch {
      // Ignore storage access errors.
    }
  }
  return 'auto';
}

function ensureInitialized() {
  if (initialized) return;
  initialized = true;
  const caps = detectHardwareCapabilities();
  currentMode = readInitialMode();
  currentTier = currentMode === 'auto' ? caps.recommendedTier : currentMode;
  autoAdjusted = false;
  dprScale = 1.0;
}

export function getQualityProfile() {
  ensureInitialized();
  const caps = detectHardwareCapabilities();
  const base = TIER_CONFIGS[currentTier] || TIER_CONFIGS.medium;
  const maxPixelRatio =
    currentTier === 'medium'
      ? caps.isTouch
        ? 1.25
        : 1.5
      : base.maxPixelRatio;
  const antialias =
    currentTier === 'medium' ? !caps.isTouch : base.antialias;
  const msaaSamples =
    currentTier === 'medium' && caps.isTouch ? 0 : base.msaaSamples;
  const deviceDpr =
    typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
      ? window.devicePixelRatio
      : 1;
  const effectivePixelRatio = Number(
    Math.max(0.75, Math.min(deviceDpr, maxPixelRatio) * dprScale).toFixed(3),
  );

  return {
    ...base,
    antialias,
    msaaSamples,
    maxPixelRatio,
    effectivePixelRatio,
    isMobile: caps.isTouch,
    mode: currentMode,
    tier: currentTier,
    tierLabel: TIER_LABELS[currentTier] || currentTier,
    isAuto: currentMode === 'auto',
    autoAdjusted,
    dprScale,
    capabilities: caps,
  };
}

export function setQualityMode(mode, { persist = true } = {}) {
  ensureInitialized();
  const normalized = normalizeQualityMode(mode) || 'auto';
  const prevTier = currentTier;
  const prevMode = currentMode;
  const prevDprScale = dprScale;

  currentMode = normalized;
  currentTier =
    normalized === 'auto'
      ? detectHardwareCapabilities().recommendedTier
      : normalized;
  autoAdjusted = false;
  dprScale = 1.0;

  if (persist && typeof window !== 'undefined') {
    try {
      if (normalized === 'auto') window.localStorage?.removeItem(STORAGE_KEY);
      else window.localStorage?.setItem(STORAGE_KEY, normalized);
    } catch {
      // Ignore storage access errors.
    }
  }

  return {
    profile: getQualityProfile(),
    prevMode,
    prevTier,
    tierChanged: prevTier !== currentTier,
    dprScaleChanged: prevDprScale !== dprScale,
  };
}

export function stepDownAutoQuality() {
  ensureInitialized();
  if (currentMode !== 'auto') {
    return {
      stepped: false,
      kind: null,
      tier: currentTier,
      label: TIER_LABELS[currentTier],
      dprScale,
    };
  }

  if (currentTier === 'high') {
    currentTier = 'medium';
    autoAdjusted = true;
    return {
      stepped: true,
      kind: 'tier',
      tier: currentTier,
      label: TIER_LABELS[currentTier],
      dprScale,
    };
  }

  if (currentTier === 'medium') {
    currentTier = 'low';
    autoAdjusted = true;
    return {
      stepped: true,
      kind: 'tier',
      tier: currentTier,
      label: TIER_LABELS[currentTier],
      dprScale,
    };
  }

  if (currentTier === 'low' && dprScale > 0.78) {
    dprScale = 0.75;
    autoAdjusted = true;
    return {
      stepped: true,
      kind: 'dpr',
      tier: currentTier,
      label: TIER_LABELS[currentTier],
      dprScale,
    };
  }

  return {
    stepped: false,
    kind: null,
    tier: currentTier,
    label: TIER_LABELS[currentTier],
    dprScale,
  };
}

export function stepUpAutoQuality() {
  ensureInitialized();
  if (currentMode !== 'auto' || !autoAdjusted) {
    return {
      stepped: false,
      kind: null,
      tier: currentTier,
      label: TIER_LABELS[currentTier],
      dprScale,
    };
  }

  const ceilingTier = detectHardwareCapabilities().recommendedTier;
  const rank = { low: 0, medium: 1, high: 2 };

  if (dprScale < 0.99) {
    dprScale = 1.0;
    if (currentTier === ceilingTier) autoAdjusted = false;
    return {
      stepped: true,
      kind: 'dpr',
      tier: currentTier,
      label: TIER_LABELS[currentTier],
      dprScale,
    };
  }

  if (rank[currentTier] < rank[ceilingTier]) {
    if (currentTier === 'low') currentTier = 'medium';
    else if (currentTier === 'medium') currentTier = 'high';
    if (currentTier === ceilingTier) autoAdjusted = false;
    return {
      stepped: true,
      kind: 'tier',
      tier: currentTier,
      label: TIER_LABELS[currentTier],
      dprScale,
    };
  }

  autoAdjusted = false;
  return {
    stepped: false,
    kind: null,
    tier: currentTier,
    label: TIER_LABELS[currentTier],
    dprScale,
  };
}

export function getQualityStatusText(profile = getQualityProfile()) {
  if (profile.isAuto) {
    if (profile.autoAdjusted) {
      return `Auto · ${profile.tierLabel} (ajustada)`;
    }
    return `Auto · ${profile.tierLabel}`;
  }
  return profile.tierLabel;
}

export function createAdaptiveQualityMonitor({
  onStepDown,
  onStepUp,
  lowFpsThreshold = 36,
  severeFpsThreshold = 22,
  lowTierDprThreshold = 28,
  highFpsThreshold = 55,
  windowMs = 1500,
  minFramesPerWindow = 10,
  consecutiveWindows = 2,
  consecutiveHighWindows = 6,
  bootGraceMs = 3500,
  roomGraceMs = 2000,
  stepCooldownMs = 4500,
  stepUpCooldownMs = 15000,
} = {}) {
  const nowFn = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  let suppressUntil = nowFn() + bootGraceMs;
  let windowElapsed = 0;
  let windowFrames = 0;
  let slowStreak = 0;
  let fastStreak = 0;

  function clearWindow() {
    windowElapsed = 0;
    windowFrames = 0;
  }

  function reset(graceMs = roomGraceMs, now = nowFn()) {
    clearWindow();
    slowStreak = 0;
    fastStreak = 0;
    suppressUntil = Math.max(suppressUntil, now + graceMs);
  }

  function notifyRoomChange(now = nowFn()) {
    clearWindow();
    slowStreak = 0;
    fastStreak = 0;
    suppressUntil = Math.max(suppressUntil, now + roomGraceMs);
  }

  function sample(
    rawDtMs,
    {
      active = true,
      isAuto = true,
      autoAdjusted: isAdjusted = false,
      currentTier: tier = 'high',
      now = nowFn(),
    } = {},
  ) {
    if (!active || !isAuto || !Number.isFinite(rawDtMs) || rawDtMs <= 0 || rawDtMs > 3000) {
      return null;
    }
    if (now < suppressUntil) {
      clearWindow();
      return null;
    }

    const clampedDtMs = Math.min(rawDtMs, 1000);
    windowElapsed += clampedDtMs;
    windowFrames += 1;

    const minFrames = clampedDtMs > 250 ? 3 : minFramesPerWindow;
    if (windowElapsed < windowMs || windowFrames < minFrames) {
      return null;
    }

    const avgFps = (windowFrames * 1000) / windowElapsed;
    clearWindow();

    const threshold = tier === 'low' ? lowTierDprThreshold : lowFpsThreshold;

    if (avgFps < severeFpsThreshold) {
      slowStreak = 0;
      fastStreak = 0;
      suppressUntil = now + stepCooldownMs;
      onStepDown?.({ avgFps, severe: true });
      return { triggered: true, direction: 'down', avgFps, severe: true };
    }

    if (avgFps < threshold) {
      fastStreak = 0;
      slowStreak += 1;
      if (slowStreak >= consecutiveWindows) {
        slowStreak = 0;
        suppressUntil = now + stepCooldownMs;
        onStepDown?.({ avgFps, severe: false });
        return { triggered: true, direction: 'down', avgFps, severe: false };
      }
    } else {
      if (avgFps >= threshold + 3) {
        slowStreak = 0;
      }
      if (isAdjusted && onStepUp && avgFps >= highFpsThreshold) {
        fastStreak += 1;
        if (fastStreak >= consecutiveHighWindows) {
          fastStreak = 0;
          suppressUntil = now + stepUpCooldownMs;
          onStepUp?.({ avgFps });
          return { triggered: true, direction: 'up', avgFps };
        }
      } else {
        fastStreak = 0;
      }
    }

    return { triggered: false, avgFps, slowStreak, fastStreak };
  }

  return {
    sample,
    notifyRoomChange,
    reset,
  };
}
