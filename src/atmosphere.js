import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';

export const ATMOSPHERE_MODES = ['day', 'sunset', 'night'];
export const ATMOSPHERE_LABELS = {
  day: 'Día',
  sunset: 'Atardecer',
  night: 'Noche',
};

const STORAGE_KEY = 'museo:atmosphere-mode';

const VISUAL_PARAMS = {
  day: {
    keyPos: [10, 22, 12],
    envIntensityScale: 1.0,
    skylightBoost: 1.45,
    skylightOverride: null,
    skylightTint: null,
    skylightTintMix: 0,
    washOpacity: 0.17,
    washColor: 0xfff8eb,
    sconceOpacity: 0.22,
    sconceColor: 0xfff3dc,
    paintingEmissive: 0.25,
    bloomThreshold: 1.06,
    bloomStrength: 0.26,
    bloomRadius: 0.52,
    vignetteStrength: 0.18,
    warmth: 0.02,
    contrast: 1.03,
    grainAmount: 0.0055,
    shadowTint: [0.98, 0.99, 1.02],
    highlightTint: [1.02, 1.0, 0.97],
    beamColor: 0xfff6e0,
    beamOpacity: 0.11,
    dustColor: 0xfff4d6,
    dustOpacity: 0.28,
    reflectionBoost: 1.0,
  },
  sunset: {
    keyPos: [22, 11.5, 16],
    envIntensityScale: 0.96,
    skylightBoost: 1.58,
    skylightOverride: null,
    skylightTint: 0xffcf94,
    skylightTintMix: 0.55,
    washOpacity: 0.24,
    washColor: 0xffe4bd,
    sconceOpacity: 0.36,
    sconceColor: 0xffd292,
    paintingEmissive: 0.31,
    bloomThreshold: 0.96,
    bloomStrength: 0.36,
    bloomRadius: 0.58,
    vignetteStrength: 0.24,
    warmth: 0.09,
    contrast: 1.05,
    grainAmount: 0.0065,
    shadowTint: [0.92, 0.94, 1.06],
    highlightTint: [1.08, 0.99, 0.88],
    beamColor: 0xffd494,
    beamOpacity: 0.16,
    dustColor: 0xffdfa0,
    dustOpacity: 0.38,
    reflectionBoost: 1.15,
  },
  night: {
    keyPos: [4, 24, 6],
    envIntensityScale: 0.62,
    skylightBoost: 0.92,
    skylightOverride: {
      color: '#17233d',
      emissive: '#263e6e',
      intensity: 0.95,
    },
    skylightTint: null,
    skylightTintMix: 0,
    washOpacity: 0.38,
    washColor: 0xffe8c2,
    sconceOpacity: 0.54,
    sconceColor: 0xffcf82,
    paintingEmissive: 0.48,
    bloomThreshold: 0.82,
    bloomStrength: 0.46,
    bloomRadius: 0.62,
    vignetteStrength: 0.34,
    warmth: -0.02,
    contrast: 1.08,
    grainAmount: 0.0075,
    shadowTint: [0.86, 0.92, 1.08],
    highlightTint: [1.07, 0.98, 0.88],
    beamColor: 0x8fb2e8,
    beamOpacity: 0.09,
    dustColor: 0xc9dcff,
    dustOpacity: 0.24,
    reflectionBoost: 1.25,
  },
};

export function normalizeAtmosphereMode(raw) {
  if (!raw) return null;
  const val = String(raw)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
  if (val === 'day' || val === 'dia') return 'day';
  if (val === 'sunset' || val === 'dusk' || val === 'atardecer') return 'sunset';
  if (val === 'night' || val === 'noche') return 'night';
  return null;
}

function readInitialMode() {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const fromUrl =
      normalizeAtmosphereMode(params.get('luz')) ||
      normalizeAtmosphereMode(params.get('light'));
    if (fromUrl) return fromUrl;
    try {
      const fromStorage = normalizeAtmosphereMode(
        window.localStorage?.getItem(STORAGE_KEY),
      );
      if (fromStorage) return fromStorage;
    } catch {
      // Ignore storage access errors.
    }
  }
  return 'day';
}

let initialized = false;
let currentMode = 'day';

export const sharedAtmosphereUniforms = {
  uTime: { value: 0 },
  uBeamColor: { value: new THREE.Color(VISUAL_PARAMS.day.beamColor) },
  uBeamOpacity: { value: VISUAL_PARAMS.day.beamOpacity },
  uDustColor: { value: new THREE.Color(VISUAL_PARAMS.day.dustColor) },
  uDustOpacity: { value: VISUAL_PARAMS.day.dustOpacity },
  uReflectionBoost: { value: VISUAL_PARAMS.day.reflectionBoost },
};

function ensureInitialized() {
  if (initialized) return;
  initialized = true;
  currentMode = readInitialMode();
  syncAtmosphereUniforms(currentMode);
}

export function getAtmosphereMode() {
  ensureInitialized();
  return currentMode;
}

export function getAtmosphereVisualParams(mode = getAtmosphereMode()) {
  const key = normalizeAtmosphereMode(mode) || 'day';
  return VISUAL_PARAMS[key];
}

export function syncAtmosphereUniforms(mode = getAtmosphereMode()) {
  const p = getAtmosphereVisualParams(mode);
  sharedAtmosphereUniforms.uBeamColor.value.setHex(p.beamColor);
  sharedAtmosphereUniforms.uBeamOpacity.value = p.beamOpacity;
  sharedAtmosphereUniforms.uDustColor.value.setHex(p.dustColor);
  sharedAtmosphereUniforms.uDustOpacity.value = p.dustOpacity;
  sharedAtmosphereUniforms.uReflectionBoost.value = p.reflectionBoost;
}

export function setAtmosphereMode(mode, { persist = true } = {}) {
  ensureInitialized();
  const normalized = normalizeAtmosphereMode(mode);
  if (!normalized) return currentMode;
  currentMode = normalized;
  syncAtmosphereUniforms(currentMode);
  if (persist && typeof window !== 'undefined') {
    try {
      if (normalized === 'day') window.localStorage?.removeItem(STORAGE_KEY);
      else window.localStorage?.setItem(STORAGE_KEY, normalized);
    } catch {
      // Ignore storage access errors.
    }
  }
  return currentMode;
}

export function cycleAtmosphereMode() {
  ensureInitialized();
  const idx = ATMOSPHERE_MODES.indexOf(currentMode);
  const next = ATMOSPHERE_MODES[(idx + 1) % ATMOSPHERE_MODES.length];
  return setAtmosphereMode(next);
}

export function updateAtmosphereTime(dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  sharedAtmosphereUniforms.uTime.value =
    (sharedAtmosphereUniforms.uTime.value + Math.min(dt, 0.1)) % 3600;
}

function mixHexColor(baseHex, targetHex, amount) {
  const base = new THREE.Color(baseHex || '#ffffff');
  const target = new THREE.Color(targetHex);
  return `#${base.lerp(target, amount).getHexString()}`;
}

/** Lighting between that of two rooms: 0 is `from` and 1 is `to`. */
export function mixLighting(from, to, amount) {
  if (amount <= 0) return from;
  if (amount >= 1) return to;
  const mixed = {};
  for (const [key, value] of Object.entries(from)) {
    mixed[key] =
      typeof value === 'number'
        ? THREE.MathUtils.lerp(value, to[key], amount)
        : mixHexColor(value, to[key], amount);
  }
  return mixed;
}

/**
 * Pure function mapping a category theme's base lighting object to an atmosphere preset.
 * Safe to call in Node tests without DOM/WebGL.
 */
export function computeAtmosphereLighting(baseLighting = {}, mode = 'day') {
  const key = normalizeAtmosphereMode(mode) || 'day';
  const base = {
    bg: baseLighting.bg ?? '#ece6da',
    fog: baseLighting.fog ?? '#ece6da',
    fogDensity: baseLighting.fogDensity ?? 0.0072,
    hemiSky: baseLighting.hemiSky ?? '#fffbf4',
    hemiGround: baseLighting.hemiGround ?? '#b8a690',
    hemiIntensity: baseLighting.hemiIntensity ?? 0.92,
    keyColor: baseLighting.keyColor ?? '#fff6e6',
    keyIntensity: baseLighting.keyIntensity ?? 0.85,
    fillColor: baseLighting.fillColor ?? '#eef3fa',
    fillIntensity: baseLighting.fillIntensity ?? 0.25,
    exposure: baseLighting.exposure ?? 1.06,
  };

  if (key === 'sunset') {
    return {
      bg: mixHexColor(base.bg, '#6c4936', 0.44),
      fog: mixHexColor(base.fog, '#7b4f36', 0.46),
      fogDensity: Number((base.fogDensity * 1.18).toFixed(5)),
      hemiSky: mixHexColor(base.hemiSky, '#ffbc7a', 0.62),
      hemiGround: mixHexColor(base.hemiGround, '#5d3f32', 0.55),
      hemiIntensity: Number((base.hemiIntensity * 0.72).toFixed(3)),
      keyColor: mixHexColor(base.keyColor, '#ffae5c', 0.78),
      keyIntensity: Number((base.keyIntensity * 1.48).toFixed(3)),
      keyPos: [...VISUAL_PARAMS.sunset.keyPos],
      fillColor: mixHexColor(base.fillColor, '#6e84ba', 0.68),
      fillIntensity: Number((base.fillIntensity * 1.25).toFixed(3)),
      exposure: Number((base.exposure * 1.02).toFixed(3)),
    };
  }

  if (key === 'night') {
    return {
      bg: mixHexColor(base.bg, '#0f1728', 0.88),
      fog: mixHexColor(base.fog, '#10192b', 0.88),
      fogDensity: Number((base.fogDensity * 1.42).toFixed(5)),
      hemiSky: '#3b537e',
      hemiGround: '#241c17',
      hemiIntensity: Number((base.hemiIntensity * 0.34).toFixed(3)),
      keyColor: '#9fb8e8',
      keyIntensity: Number((base.keyIntensity * 0.38).toFixed(3)),
      keyPos: [...VISUAL_PARAMS.night.keyPos],
      fillColor: '#8d9fc2',
      fillIntensity: Number((base.fillIntensity * 0.78).toFixed(3)),
      exposure: Number((base.exposure * 1.08).toFixed(3)),
    };
  }

  return {
    ...base,
    keyPos: [...VISUAL_PARAMS.day.keyPos],
  };
}

let beamMatCached = null;

export function createVolumetricBeamMaterial() {
  ensureInitialized();
  if (beamMatCached) return beamMatCached;
  beamMatCached = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedAtmosphereUniforms.uTime,
      uColor: sharedAtmosphereUniforms.uBeamColor,
      uOpacity: sharedAtmosphereUniforms.uBeamOpacity,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDirW = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;

      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDirW;

      void main() {
        float fresnel = pow(abs(dot(normalize(vNormalW), normalize(vViewDirW))), 1.65);
        float verticalTop = smoothstep(1.0, 0.78, vUv.y);
        float verticalBot = smoothstep(0.0, 0.62, vUv.y);
        float vertical = verticalTop * verticalBot;
        float shaftA = 0.72 + 0.28 * sin(vUv.x * 37.6991 + uTime * 0.22);
        float shaftB = 0.8 + 0.2 * sin(vUv.x * 62.8318 - uTime * 0.16 + vUv.y * 2.5);
        float alpha = uOpacity * fresnel * vertical * shaftA * shaftB;
        gl_FragColor = vec4(uColor * (0.95 + 0.2 * shaftA), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  beamMatCached.userData = { shared: true };
  return beamMatCached;
}

let dustMatCached = null;

function getDustMotesMaterial() {
  ensureInitialized();
  if (dustMatCached) return dustMatCached;
  dustMatCached = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedAtmosphereUniforms.uTime,
      uColor: sharedAtmosphereUniforms.uDustColor,
      uOpacity: sharedAtmosphereUniforms.uDustOpacity,
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSize;
      attribute float aSpeed;

      uniform float uTime;
      varying float vTwinkle;

      void main() {
        vec3 p = position;
        float t = uTime * aSpeed + aPhase;
        p.x += sin(t * 0.65) * 0.26 + cos(t * 0.31) * 0.12;
        p.y += sin(t * 0.42 + 1.3) * 0.22;
        p.z += cos(t * 0.58 + 0.7) * 0.26 + sin(t * 0.27) * 0.12;

        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        float dist = max(1.2, -mvPosition.z);
        gl_PointSize = clamp(aSize * (150.0 / dist), 1.0, 4.5);
        gl_Position = projectionMatrix * mvPosition;
        vTwinkle = 0.45 + 0.55 * sin(t * 1.4 + aPhase * 3.1);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vTwinkle;

      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;
        float bokeh = pow(max(0.0, 1.0 - r2 * 4.0), 1.8);
        gl_FragColor = vec4(uColor, uOpacity * vTwinkle * bokeh);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  dustMatCached.userData = { shared: true };
  return dustMatCached;
}

// Deterministic seeded PRNG so dust layouts remain stable across rebuilds.
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createDustMotes({
  kind = 'box',
  radius = 6,
  width = 8,
  depth = 8,
  minY = 1.0,
  maxY = 5.0,
  count = 200,
} = {}) {
  const safeCount = Math.max(1, Math.floor(count));
  const positions = new Float32Array(safeCount * 3);
  const phases = new Float32Array(safeCount);
  const sizes = new Float32Array(safeCount);
  const speeds = new Float32Array(safeCount);
  const rng = mulberry32(safeCount * 977 + (kind === 'rotunda' ? 131 : 73));
  const ySpan = Math.max(0.2, maxY - minY);

  for (let i = 0; i < safeCount; i++) {
    let x = 0;
    let y = minY + rng() * ySpan;
    let z = 0;

    if (kind === 'rotunda') {
      const inOculusCone = i < Math.floor(safeCount * 0.65);
      const angle = rng() * Math.PI * 2;
      const heightT = (y - minY) / ySpan;
      if (inOculusCone) {
        const coneR = THREE.MathUtils.lerp(radius * 0.42, radius * 0.16, heightT);
        const r = Math.sqrt(rng()) * coneR;
        x = Math.cos(angle) * r;
        z = Math.sin(angle) * r;
      } else {
        const r = Math.sqrt(rng()) * radius;
        x = Math.cos(angle) * r;
        z = Math.sin(angle) * r;
      }
    } else {
      x = (rng() - 0.5) * width;
      z = (rng() - 0.5) * depth;
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    phases[i] = rng() * Math.PI * 2;
    sizes[i] = 0.045 + rng() * 0.095;
    speeds[i] = 0.25 + rng() * 0.65;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

  const points = new THREE.Points(geo, getDustMotesMaterial());
  points.name = 'atmosphere:dust-motes';
  points.userData.qualityFeature = 'dustMotes';
  points.userData.skipAO = true;
  points.frustumCulled = false;
  points.raycast = () => {};
  points.visible = Boolean(getQualityProfile().enableDustMotes);
  return points;
}
