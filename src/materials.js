import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';
import { getAtmosphereMode, getAtmosphereVisualParams } from './atmosphere.js';
import {
  configureCanvasTexture,
  createHeightBuffer,
  createTileableNoise2D,
  fbmNoise2D,
  getMaterialRenderer,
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
    joinery: 'linear',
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
    joinery: 'lattice',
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

const TIER_RANK = { low: 0, medium: 1, high: 2 };
const QUALITY_TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'emissiveMap', 'bumpMap'];
const materialQualityMeta = new WeakMap();

let cached = null;
let hubCached = null;
let parquetMatCached = null;
let builtMaterialTier = null;
let builtParquetTier = null;
let canvasWeaveNormalCached = null;
let softShadowTexCached = null;
let galleryWashTexCached = null;

export function registerQualityMaterial(mat, { fallbackRoughness = null } = {}) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return mat;
  if (!materialQualityMeta.has(mat)) {
    const inferredFallback =
      fallbackRoughness !== null
        ? fallbackRoughness
        : mat.roughnessMap
          ? Math.max(0.32, Math.min(0.88, mat.roughness * 0.65))
          : mat.roughness;
    materialQualityMeta.set(mat, {
      normalMap: mat.normalMap || null,
      baseNormalScale: mat.normalScale ? mat.normalScale.clone() : new THREE.Vector2(1, 1),
      impastoNormalMap: null,
      impastoNormalScale: null,
      roughnessMap: mat.roughnessMap || null,
      roughness: mat.roughness,
      metalness: mat.metalness,
      envMapIntensity: mat.envMapIntensity ?? 1,
      clearcoat: mat.isMeshPhysicalMaterial ? (mat.clearcoat ?? 0) : 0,
      clearcoatRoughness: mat.isMeshPhysicalMaterial ? (mat.clearcoatRoughness ?? 0.2) : 0.2,
      fallbackRoughness: inferredFallback,
    });
  }
  return mat;
}

export function setQualityMaterialImpastoNormal(mat, impastoNormalMap, impastoScale = 0.42) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return;
  registerQualityMaterial(mat);
  const meta = materialQualityMeta.get(mat);
  if (meta) {
    meta.impastoNormalMap = impastoNormalMap || null;
    meta.impastoNormalScale = new THREE.Vector2(impastoScale, impastoScale);
  }
  mat.userData.impastoNormalMap = impastoNormalMap || null;
  applyQualityToMaterial(mat, getQualityProfile());
}

export function applyQualityToMaterial(
  mat,
  quality = getQualityProfile(),
  renderer = getMaterialRenderer(),
  { forceNeedsUpdate = false } = {},
) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return;
  registerQualityMaterial(mat);
  const meta = materialQualityMeta.get(mat);
  if (!meta) return;

  const useImpasto = Boolean(
    quality.enableNormalMaps && quality.enableImpastoRelief && meta.impastoNormalMap,
  );
  const nextNormal = quality.enableNormalMaps
    ? useImpasto
      ? meta.impastoNormalMap
      : meta.normalMap
    : null;
  const nextRoughMap = quality.enableRoughnessMaps ? meta.roughnessMap : null;
  const nextRoughness = quality.enableRoughnessMaps ? meta.roughness : meta.fallbackRoughness;
  const nextMetalness = quality.enableEnvironmentMap
    ? meta.metalness
    : Math.min(meta.metalness, 0.28);
  const envAtmosphereScale = getAtmosphereVisualParams(getAtmosphereMode()).envIntensityScale;
  const nextEnvIntensity = quality.enableEnvironmentMap
    ? meta.envMapIntensity * quality.envMapIntensityScale * envAtmosphereScale
    : 0;

  let needsUpdate = forceNeedsUpdate;
  if (mat.normalMap !== nextNormal) {
    mat.normalMap = nextNormal;
    needsUpdate = true;
  }
  if (mat.normalScale && nextNormal) {
    mat.normalScale.copy(useImpasto ? meta.impastoNormalScale : meta.baseNormalScale);
  }
  if (mat.roughnessMap !== nextRoughMap) {
    mat.roughnessMap = nextRoughMap;
    needsUpdate = true;
  }
  mat.roughness = nextRoughness;
  mat.metalness = nextMetalness;
  mat.envMapIntensity = nextEnvIntensity;

  if (mat.isMeshPhysicalMaterial) {
    mat.clearcoat = quality.enableClearcoat ? meta.clearcoat : 0;
    mat.clearcoatRoughness = meta.clearcoatRoughness;
  }

  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? quality.anisotropy;
  const targetAniso = Math.max(1, Math.min(quality.anisotropy, maxAniso));
  for (const slot of QUALITY_TEX_SLOTS) {
    const tex = mat[slot];
    if (!tex) continue;
    if (tex.anisotropy !== targetAniso) {
      tex.anisotropy = targetAniso;
      tex.needsUpdate = true;
    }
  }

  if (needsUpdate) mat.needsUpdate = true;
}

export function applyAtmosphereToSkylightMaterial(mat, mode = getAtmosphereMode()) {
  if (!mat?.userData?.isSkylightGlass) return;
  const base = mat.userData.baseSkylight;
  if (!base) return;
  const p = getAtmosphereVisualParams(mode);
  if (p.skylightOverride) {
    mat.color.set(p.skylightOverride.color);
    mat.emissive.set(p.skylightOverride.emissive);
    mat.emissiveIntensity = p.skylightOverride.intensity;
    return;
  }
  mat.color.copy(base.color);
  mat.emissive.copy(base.emissive);
  if (p.skylightTint && p.skylightTintMix > 0) {
    const tint = new THREE.Color(p.skylightTint);
    mat.color.lerp(tint, p.skylightTintMix * 0.6);
    mat.emissive.lerp(tint, p.skylightTintMix);
  }
  mat.emissiveIntensity = base.intensity * p.skylightBoost;
}

export function applyAtmosphereToRoomMaterials(group, mode = getAtmosphereMode()) {
  if (!group) return;
  const quality = getQualityProfile();
  const p = getAtmosphereVisualParams(mode);
  const seen = new Set();
  group.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      if (mat.userData?.isSkylightGlass) {
        applyAtmosphereToSkylightMaterial(mat, mode);
      } else if (mat.userData?.isPaintingCanvas) {
        mat.emissiveIntensity = p.paintingEmissive;
      } else if (mat.userData?.isPlaqueSurface) {
        mat.emissiveIntensity = p.paintingEmissive * 0.78;
      }
      if (mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial) {
        const meta = materialQualityMeta.get(mat);
        if (meta) {
          mat.envMapIntensity = quality.enableEnvironmentMap
            ? meta.envMapIntensity * quality.envMapIntensityScale * p.envIntensityScale
            : 0;
        }
      }
    }
  });
}

export function needsMaterialRebuild(quality = getQualityProfile()) {
  const targetRank = TIER_RANK[quality.tier] ?? 0;
  if (cached && targetRank > (TIER_RANK[builtMaterialTier] ?? 0)) return true;
  if (parquetMatCached && targetRank > (TIER_RANK[builtParquetTier] ?? 0)) return true;
  return false;
}

export function applyQualityToAllSharedMaterials(
  quality = getQualityProfile(),
  { forceNeedsUpdate = false } = {},
) {
  const renderer = getMaterialRenderer();
  const seen = new Set();
  const visit = (bucket) => {
    if (!bucket) return;
    for (const val of Object.values(bucket)) {
      if (val?.isMaterial && !seen.has(val)) {
        seen.add(val);
        applyQualityToMaterial(val, quality, renderer, { forceNeedsUpdate });
      }
    }
  };
  visit(cached);
  visit(hubCached);
  if (parquetMatCached && !seen.has(parquetMatCached)) {
    applyQualityToMaterial(parquetMatCached, quality, renderer, { forceNeedsUpdate });
  }
}

export function invalidateSharedMaterials() {
  const mats = new Set();
  const texs = new Set();

  const collectMat = (mat) => {
    if (!mat?.isMaterial || mats.has(mat)) return;
    mats.add(mat);
    const meta = materialQualityMeta.get(mat);
    if (meta) {
      if (meta.normalMap) texs.add(meta.normalMap);
      if (meta.roughnessMap) texs.add(meta.roughnessMap);
    }
    for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
      if (mat[slot]) texs.add(mat[slot]);
    }
  };

  const collectBucket = (bucket) => {
    if (!bucket) return;
    for (const val of Object.values(bucket)) {
      if (val?.isMaterial) collectMat(val);
    }
  };

  collectBucket(cached);
  collectBucket(hubCached);
  collectMat(parquetMatCached);
  if (canvasWeaveNormalCached) texs.add(canvasWeaveNormalCached);

  for (const tex of texs) tex.dispose();
  for (const mat of mats) mat.dispose();

  cached = null;
  hubCached = null;
  parquetMatCached = null;
  builtMaterialTier = null;
  builtParquetTier = null;
  canvasWeaveNormalCached = null;
}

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
  const meta = materialQualityMeta.get(mat);
  if (meta) {
    materialQualityMeta.set(cloned, { ...meta });
  }
  applyQualityToMaterial(cloned, getQualityProfile());
  return cloned;
}

function getParquetFloorMat() {
  if (parquetMatCached) return parquetMatCached;
  const quality = getQualityProfile();
  const {
    colorTex: parquetTex,
    normalTex: parquetNormal,
    roughTex: parquetRough,
  } = makeHerringboneParquetTextures(quality);
  parquetMatCached = new THREE.MeshPhysicalMaterial({
    map: parquetTex,
    normalMap: parquetNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: parquetRough,
    roughness: 1.0,
    metalness: 0.04,
    clearcoat: 0.28,
    clearcoatRoughness: 0.3,
    reflectivity: 0.45,
    envMapIntensity: 0.48,
  });
  parquetMatCached.userData = { shared: true };
  registerQualityMaterial(parquetMatCached, { fallbackRoughness: 0.48 });
  applyQualityToMaterial(parquetMatCached, quality);
  builtParquetTier = quality.tier;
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
  skylightGlassMat.userData = {
    shared,
    isSkylightGlass: true,
    baseSkylight: {
      color: skylightGlassMat.color.clone(),
      emissive: skylightGlassMat.emissive.clone(),
      intensity: skylightGlassMat.emissiveIntensity,
    },
  };
  applyAtmosphereToSkylightMaterial(skylightGlassMat, getAtmosphereMode());

  const plaster = cloneTinted(base.wallMat, wallColor, shared);
  plaster.vertexColors = true;
  return {
    ...base,
    floorMat: cloneTinted(floorBase, floorTint, shared),
    travertineFloorMat: cloneTinted(base.travertineFloorMat, theme.floorGallery, shared),
    plasterMat: plaster,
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

function loadSharedPBRTexture(url, { isColor = false, repeat = [1, 1] } = {}) {
  const quality = getQualityProfile();
  const loader = new THREE.TextureLoader();
  const tex = loader.load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = quality.anisotropy || 4;
  tex.userData = { shared: true };
  return tex;
}

function build() {
  const quality = getQualityProfile();
  const useNormal = quality.enableNormalMaps;
  const useRough = quality.enableRoughnessMaps;

  const limeColor = loadSharedPBRTexture('./textures/limestone_color.webp', { isColor: true, repeat: [1.5, 1.5] });
  const limeNormal = useNormal ? loadSharedPBRTexture('./textures/limestone_normal.webp', { repeat: [1.5, 1.5] }) : null;
  const limeRough = useRough ? loadSharedPBRTexture('./textures/limestone_rough.webp', { repeat: [1.5, 1.5] }) : null;

  const marbleColor = loadSharedPBRTexture('./textures/marble_color.webp', { isColor: true, repeat: [1.2, 1.2] });
  const marbleNormal = useNormal ? loadSharedPBRTexture('./textures/marble_normal.webp', { repeat: [1.2, 1.2] }) : null;
  const marbleRough = useRough ? loadSharedPBRTexture('./textures/marble_rough.webp', { repeat: [1.2, 1.2] }) : null;

  const brassNormal = useNormal ? loadSharedPBRTexture('./textures/brass_normal.webp', { repeat: [2, 2] }) : null;
  const brassRough = useRough ? loadSharedPBRTexture('./textures/brass_rough.webp', { repeat: [2, 2] }) : null;

  const leatherColor = loadSharedPBRTexture('./textures/leather_color.webp', { isColor: true, repeat: [2, 2] });
  const leatherNormal = useNormal ? loadSharedPBRTexture('./textures/leather_normal.webp', { repeat: [2, 2] }) : null;
  const leatherRough = useRough ? loadSharedPBRTexture('./textures/leather_rough.webp', { repeat: [2, 2] }) : null;

  const {
    colorTex: travTex,
    normalTex: travNormal,
    roughTex: travRough,
  } = makeTravertineFloorTextures(quality);
  const travertineFloorMat = new THREE.MeshPhysicalMaterial({
    map: travTex,
    normalMap: travNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: travRough,
    roughness: 1.0,
    metalness: 0.05,
    clearcoat: 0.42,
    clearcoatRoughness: 0.16,
    reflectivity: 0.65,
    envMapIntensity: 0.68,
  });
  travertineFloorMat.userData = { shared: true };
  registerQualityMaterial(travertineFloorMat, { fallbackRoughness: 0.38 });
  applyQualityToMaterial(travertineFloorMat, quality);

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
  registerQualityMaterial(wallMat, { fallbackRoughness: 0.88 });
  applyQualityToMaterial(wallMat, quality);

  // Real mouldings define the panels, so the stone grain can run continuously.
  const wainscotMat = new THREE.MeshStandardMaterial({
    map: limeColor,
    normalMap: limeNormal,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughnessMap: limeRough,
    envMapIntensity: 0.38,
  });
  wainscotMat.userData = { shared: true };
  registerQualityMaterial(wainscotMat, { fallbackRoughness: 0.78 });
  applyQualityToMaterial(wainscotMat, quality);

  const ceilMat = new THREE.MeshStandardMaterial({
    color: 0xf2eee5,
    map: wallTex,
    normalMap: wallNormal,
    normalScale: new THREE.Vector2(0.15, 0.15),
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });
  ceilMat.userData = { shared: true };
  registerQualityMaterial(ceilMat, { fallbackRoughness: 0.92 });
  applyQualityToMaterial(ceilMat, quality);

  const limestoneMat = new THREE.MeshStandardMaterial({
    color: 0xeae2d4,
    map: limeColor,
    normalMap: limeNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: limeRough,
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.45,
  });
  limestoneMat.userData = { shared: true };
  registerQualityMaterial(limestoneMat, { fallbackRoughness: 0.82 });
  applyQualityToMaterial(limestoneMat, quality);

  const columnMat = new THREE.MeshPhysicalMaterial({
    color: 0xf2ece0,
    map: marbleColor,
    normalMap: marbleNormal,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: marbleRough,
    roughness: 1.0,
    metalness: 0.04,
    clearcoat: 0.34,
    clearcoatRoughness: 0.22,
    reflectivity: 0.55,
    envMapIntensity: 0.68,
  });
  columnMat.userData = { shared: true };
  registerQualityMaterial(columnMat, { fallbackRoughness: 0.44 });
  applyQualityToMaterial(columnMat, quality);

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc9a66b,
    normalMap: brassNormal,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughnessMap: brassRough,
    roughness: 1.0,
    metalness: 0.84,
    envMapIntensity: 0.95,
  });
  brassMat.userData = { shared: true };
  registerQualityMaterial(brassMat, { fallbackRoughness: 0.34 });
  applyQualityToMaterial(brassMat, quality);

  const trimMat = cloneTinted(brassMat, null, true);

  const baseboardMat = new THREE.MeshStandardMaterial({
    color: 0x5a5046,
    roughness: 0.62,
    metalness: 0.05,
    envMapIntensity: 0.35,
  });
  baseboardMat.userData = { shared: true };
  registerQualityMaterial(baseboardMat, { fallbackRoughness: 0.62 });
  applyQualityToMaterial(baseboardMat, quality);

  const darkBronzeMat = new THREE.MeshStandardMaterial({
    color: 0x2a2520,
    normalMap: brassNormal,
    normalScale: new THREE.Vector2(0.16, 0.16),
    roughnessMap: brassRough,
    roughness: 1.0,
    metalness: 0.72,
    envMapIntensity: 0.82,
  });
  darkBronzeMat.userData = { shared: true };
  registerQualityMaterial(darkBronzeMat, { fallbackRoughness: 0.4 });
  applyQualityToMaterial(darkBronzeMat, quality);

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
  registerQualityMaterial(walnutMat, { fallbackRoughness: 0.46 });
  applyQualityToMaterial(walnutMat, quality);

  const walnutDarkMat = cloneTinted(walnutMat, 0x78685c, true);
  walnutDarkMat.envMapIntensity = quality.enableEnvironmentMap
    ? 0.24 * quality.envMapIntensityScale
    : 0;
  materialQualityMeta.set(walnutDarkMat, {
    ...materialQualityMeta.get(walnutDarkMat),
    envMapIntensity: 0.24,
  });

  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: leatherColor,
    normalMap: leatherNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: leatherRough,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.42,
  });
  leatherMat.userData = { shared: true };
  registerQualityMaterial(leatherMat, { fallbackRoughness: 0.56 });
  applyQualityToMaterial(leatherMat, quality);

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
  registerQualityMaterial(skylightGlassMat, { fallbackRoughness: 0.25 });
  applyQualityToMaterial(skylightGlassMat, quality);

  const frameMat = cloneTinted(darkBronzeMat, null, true);

  builtMaterialTier = quality.tier;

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
  const normalTex = quality.enableNormalMaps
    ? heightBufferToNormalTexture(heightBuf, size, size, {
        strength: 3.2,
        wrapX: true,
        wrapY: true,
      })
    : null;
  const roughTex = quality.enableRoughnessMaps
    ? valueBufferToRoughnessTexture(roughBuf, size, size, {
        wrapX: true,
        wrapY: true,
      })
    : null;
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
  const normalTex = quality.enableNormalMaps
    ? heightBufferToNormalTexture(heightBuf, size, size, {
        strength: 2.2,
        wrapX: true,
        wrapY: true,
      })
    : null;
  const roughTex = quality.enableRoughnessMaps
    ? valueBufferToRoughnessTexture(roughBuf, size, size, {
        wrapX: true,
        wrapY: true,
      })
    : null;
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
  const normalTex = quality.enableNormalMaps
    ? heightBufferToNormalTexture(heightBuf, size, size, {
        strength: 1.8,
        wrapX: true,
        wrapY: true,
      })
    : null;
  return { colorTex, normalTex };
}

function makeWalnutWoodTextures(quality = getQualityProfile()) {
  const size = quality.architectureTextureSize.walnut ?? (quality.isMobile ? 256 : 512);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const heightBuf = createHeightBuffer(size, size, 0.52);
  const roughBuf = new Float32Array(size * size).fill(0.45);
  const grainNoise = createTileableNoise2D(8, 2, 'walnut-grain');
  const poreNoise = createTileableNoise2D(112, 6, 'walnut-pores');

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const n1 = fbmNoise2D(grainNoise, u * 8, v * 2, 3, 2, 0.5);
      const n2 = fbmNoise2D(poreNoise, u * 112, v * 6, 2, 2, 0.5);

      const ringArg = (u * 14 + Math.sin(v * Math.PI * 2) * 0.25 + n1 * 2.8) * Math.PI * 2;
      const ring = Math.pow(Math.sin(ringArg) * 0.5 + 0.5, 0.72);
      const streak = n1 - 0.5;
      const pore = n2 - 0.5;

      const delta = (ring - 0.5) * 15 + streak * 30 + pore * 28;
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
  const normalTex = quality.enableNormalMaps
    ? heightBufferToNormalTexture(heightBuf, size, size, {
        strength: 1.6,
        wrapX: true,
        wrapY: true,
      })
    : null;
  const roughTex = quality.enableRoughnessMaps
    ? valueBufferToRoughnessTexture(roughBuf, size, size, {
        wrapX: true,
        wrapY: true,
      })
    : null;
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
    size * 0.02,
    size / 2,
    size * 0.48,
    size * 0.49,
  );
  g.addColorStop(0.0, 'rgba(255, 249, 234, 0.92)');
  g.addColorStop(0.26, 'rgba(255, 246, 224, 0.58)');
  g.addColorStop(0.54, 'rgba(255, 243, 216, 0.22)');
  g.addColorStop(0.78, 'rgba(255, 241, 212, 0.05)');
  g.addColorStop(1.0, 'rgba(255, 240, 210, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  galleryWashTexCached = tex;
  return tex;
}
