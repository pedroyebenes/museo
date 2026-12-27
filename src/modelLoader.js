import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { getQualityProfile } from './qualityProfile.js';
import { markShadowsDirty } from './scene.js';
import { applyQualityToMaterial, registerQualityMaterial } from './materials.js';
import { getMaterialRenderer } from './proceduralTextureUtils.js';

export const MODEL_PATHS = {
  console: './models/console.glb',
  sconce: './models/sconce.glb',
  sconce_modern: './models/sconce_modern.glb',
  sconce_japan: './models/sconce_japan.glb',
  sconce_baroque: './models/sconce_baroque.glb',
  stanchion: './models/stanchion.glb',
  bench: './models/bench.glb',
  bench_modern: './models/bench_modern.glb',
  bench_japan: './models/bench_japan.glb',
  bench_baroque: './models/bench_baroque.glb',
  armillary: './models/armillary.glb',
  column_rotonda: './models/column_rotonda.glb',
  track_light: './models/track_light.glb',
  pedestal: './models/pedestal.glb',
  chandelier_classic: './models/chandelier_classic.glb',
  chandelier_modern: './models/chandelier_modern.glb',
  lantern_japan: './models/lantern_japan.glb',
  planter_laurel: './models/planter_laurel.glb',
  bonsai_japan: './models/bonsai_japan.glb',
  urn_marble: './models/urn_marble.glb',
  lectern_info: './models/lectern_info.glb',
  obelisk_classical: './models/obelisk_classical.glb',
  vase_porcelain: './models/vase_porcelain.glb',
  sculpture_side_modern: './models/sculpture_side_modern.glb',
  vase_japan: './models/vase_japan.glb',
  display_case: './models/display_case.glb',
  frame_corner_ornament: './models/frame_corner_ornament.glb',
  door_handle_ornate: './models/door_handle_ornate.glb',
  sculpture_renacimiento: './models/sculpture_renacimiento.glb',
  sculpture_barroco: './models/sculpture_barroco.glb',
  sculpture_neoclasicismo: './models/sculpture_neoclasicismo.glb',
  sculpture_impresionismo: './models/sculpture_impresionismo.glb',
  sculpture_simbolismo: './models/sculpture_simbolismo.glb',
  sculpture_moderno: './models/sculpture_moderno.glb',
  sculpture_japones: './models/sculpture_japones.glb',
};

const ESSENTIAL_MODEL_KEYS = ['bench', 'armillary', 'pedestal'];
const DECORATIVE_MODEL_KEYS = [
  'column_rotonda',
  'track_light',
  'console',
  'sconce',
  'stanchion',
  'planter_laurel',
  'urn_marble',
  'lectern_info',
  'door_handle_ornate',
  'frame_corner_ornament',
];

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'alphaMap',
];

let gltfLoaderInstance = null;
const templateCache = new Map();
const templateMeshesCache = new Map();
const promiseCache = new Map();
const _instTmpMatrix = new THREE.Matrix4();

function getLoader() {
  if (gltfLoaderInstance) return gltfLoaderInstance;
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('./draco/');
  dracoLoader.preload();

  const loader = new GLTFLoader();
  loader.setDRACOLoader(dracoLoader);
  gltfLoaderInstance = loader;
  return loader;
}

function tuneTemplate(scene) {
  const quality = getQualityProfile();
  const renderer = getMaterialRenderer();

  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    if (obj.geometry) {
      obj.geometry.userData = { ...(obj.geometry.userData || {}), shared: true };
    }

    let isGlassMesh = false;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      mat.userData = { ...(mat.userData || {}), shared: true };

      // Drawing each side on its own rebuilds the material twice in every frame.
      if (mat.transparent) mat.forceSinglePass = true;
      if (mat.transparent && mat.opacity < 0.6) {
        mat.depthWrite = false;
        isGlassMesh = true;
      }

      if (mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial) {
        if (mat.metalness >= 0.55) {
          mat.envMapIntensity = 0.95;
        } else if (mat.roughness <= 0.45) {
          mat.envMapIntensity = 0.72;
        } else {
          mat.envMapIntensity = 0.48;
        }
        registerQualityMaterial(mat, {
          fallbackRoughness: mat.metalness >= 0.55 ? 0.34 : 0.62,
        });
        applyQualityToMaterial(mat, quality, renderer);
      }

      for (const slot of TEXTURE_SLOTS) {
        const tex = mat[slot];
        if (!tex) continue;
        tex.userData = { ...(tex.userData || {}), shared: true };
        tex.anisotropy = Math.min(quality.anisotropy || 1, tex.anisotropy || quality.anisotropy || 1);
      }
    }
    if (isGlassMesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
    }
  });

  return scene;
}

export function applyQualityToModelTemplates(
  quality = getQualityProfile(),
  { forceNeedsUpdate = false } = {},
) {
  const renderer = getMaterialRenderer();
  const seen = new Set();
  for (const scene of templateCache.values()) {
    scene.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || seen.has(mat)) continue;
        seen.add(mat);
        applyQualityToMaterial(mat, quality, renderer, { forceNeedsUpdate });
      }
    });
  }
}

function extractTemplateParts(scene) {
  scene.updateMatrixWorld(true);
  const rootInv = scene.matrixWorld.clone().invert();
  const parts = [];
  scene.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    parts.push({
      geometry: obj.geometry,
      material: obj.material,
      localMatrix: rootInv.clone().multiply(obj.matrixWorld),
    });
  });
  return parts;
}

export function loadModelTemplate(key) {
  if (templateCache.has(key)) {
    return Promise.resolve(templateCache.get(key));
  }
  if (promiseCache.has(key)) {
    return promiseCache.get(key);
  }
  const url = MODEL_PATHS[key];
  if (!url) {
    return Promise.reject(new Error(`Unknown model key: ${key}`));
  }

  const p = new Promise((resolve, reject) => {
    getLoader().load(
      url,
      (gltf) => {
        const tuned = tuneTemplate(gltf.scene);
        templateCache.set(key, tuned);
        templateMeshesCache.set(key, extractTemplateParts(tuned));
        promiseCache.delete(key);
        resolve(tuned);
      },
      undefined,
      (err) => {
        promiseCache.delete(key);
        reject(err);
      },
    );
  });

  promiseCache.set(key, p);
  return p;
}

export function hasModelTemplate(key) {
  return templateCache.has(key);
}

export function getTemplateMeshParts(key) {
  return templateMeshesCache.get(key) || null;
}

export async function preloadCoreModels() {
  const quality = getQualityProfile();
  const keys = quality.enableSecondaryDecor
    ? [...ESSENTIAL_MODEL_KEYS, ...DECORATIVE_MODEL_KEYS]
    : [...ESSENTIAL_MODEL_KEYS];
  const results = await Promise.allSettled(
    keys.map((key) => loadModelTemplate(key)),
  );
  for (let i = 0; i < results.length; i++) {
    if (results[i].status === 'rejected') {
      console.warn(`No se pudo precargar el modelo "${keys[i]}":`, results[i].reason);
    }
  }
}

export async function preloadEssentialModels(onProgress) {
  const total = ESSENTIAL_MODEL_KEYS.length;
  let done = 0;
  onProgress?.(0, total);
  const results = await Promise.allSettled(
    ESSENTIAL_MODEL_KEYS.map((key) =>
      loadModelTemplate(key).finally(() => {
        done += 1;
        onProgress?.(done, total);
      }),
    ),
  );
  for (let i = 0; i < results.length; i++) {
    if (results[i].status === 'rejected') {
      console.warn(`No se pudo precargar el modelo esencial "${ESSENTIAL_MODEL_KEYS[i]}":`, results[i].reason);
    }
  }
}

export function preloadDecorativeModels() {
  if (!getQualityProfile().enableSecondaryDecor) return Promise.resolve();
  return Promise.allSettled(
    DECORATIVE_MODEL_KEYS.map((key) => loadModelTemplate(key)),
  ).then((results) => {
    for (let i = 0; i < results.length; i++) {
      if (results[i].status === 'rejected') {
        console.warn(`No se pudo precargar el modelo decorativo "${DECORATIVE_MODEL_KEYS[i]}":`, results[i].reason);
      }
    }
  });
}

export function instantiateModel(
  key,
  {
    scale = null,
    position = null,
    rotation = null,
    tintColor = null,
    tintNames = null,
    castShadow = null,
    receiveShadow = null,
  } = {},
) {
  const template = templateCache.get(key);
  if (!template) return null;

  const instance = template.clone(true);
  const quality = getQualityProfile();

  if (scale !== null) {
    if (typeof scale === 'number') instance.scale.setScalar(scale);
    else instance.scale.set(scale[0], scale[1], scale[2]);
  }
  if (position) instance.position.set(position[0], position[1], position[2]);
  if (rotation) instance.rotation.set(rotation[0], rotation[1], rotation[2]);

  const shouldTint = Boolean(tintColor);
  const nameFilter = Array.isArray(tintNames) ? tintNames.map((n) => n.toLowerCase()) : null;

  instance.traverse((obj) => {
    if (!obj.isMesh) return;
    const isGlass = Boolean(
      !Array.isArray(obj.material) &&
        obj.material?.transparent &&
        obj.material?.opacity < 0.6,
    );
    obj.castShadow = isGlass ? false : castShadow !== null ? castShadow : true;
    obj.receiveShadow = isGlass ? false : receiveShadow !== null ? receiveShadow : true;

    if (!shouldTint) return;
    const objName = (obj.name || '').toLowerCase();
    const matchName = !nameFilter || nameFilter.some((f) => objName.includes(f));
    if (!matchName) return;

    const applyTint = (mat) => {
      if (!mat || (!mat.color && !mat.isMeshStandardMaterial)) return mat;
      const matName = (mat.name || '').toLowerCase();
      if (nameFilter && !nameFilter.some((f) => matName.includes(f) || objName.includes(f))) {
        return mat;
      }
      const cloned = mat.clone();
      cloned.color.multiply(new THREE.Color(tintColor));
      cloned.userData = { ...(cloned.userData || {}), shared: false };
      return cloned;
    };

    obj.material = Array.isArray(obj.material)
      ? obj.material.map(applyTint)
      : applyTint(obj.material);
  });

  return instance;
}

function disposeLocalSubtree(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.isInstancedMesh) obj.dispose();
    if (obj.geometry && !obj.geometry.userData?.shared) {
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material)
      ? obj.material
      : obj.material
        ? [obj.material]
        : [];
    for (const mat of mats) {
      if (!mat || mat.userData?.shared) continue;
      for (const slot of TEXTURE_SLOTS) {
        const tex = mat[slot];
        if (tex && !tex.userData?.shared) tex.dispose();
      }
      mat.dispose();
    }
  });
}

function isDisposedInHierarchy(node) {
  let cur = node;
  while (cur) {
    if (cur.userData?.disposed) return true;
    cur = cur.parent;
  }
  return false;
}

export function mountAsyncModel(
  container,
  key,
  {
    fallbackBuilder = null,
    onMount = null,
    scale = null,
    position = null,
    rotation = null,
    tintColor = null,
    tintNames = null,
    castShadow = null,
    receiveShadow = null,
  } = {},
) {
  const opts = { scale, position, rotation, tintColor, tintNames, castShadow, receiveShadow };

  if (templateCache.has(key)) {
    const inst = instantiateModel(key, opts);
    if (inst) {
      container.add(inst);
      onMount?.(inst);
      return inst;
    }
  }

  let fallback = null;
  if (fallbackBuilder) {
    fallback = fallbackBuilder();
    if (fallback) container.add(fallback);
  }

  loadModelTemplate(key)
    .then(() => {
      if (isDisposedInHierarchy(container)) return;
      const inst = instantiateModel(key, opts);
      if (!inst) return;
      if (fallback && fallback.parent === container) {
        container.remove(fallback);
        disposeLocalSubtree(fallback);
        fallback = null;
      }
      container.add(inst);
      inst.updateMatrixWorld(true);
      if (castShadow !== false) markShadowsDirty();
      onMount?.(inst);
    })
    .catch((err) => {
      console.warn(`Error cargando modelo "${key}", manteniendo respaldo procedural:`, err);
    });

  return fallback;
}

function buildInstancedGroup(
  key,
  matrices,
  { castShadow = null, receiveShadow = null, clusterKeys = null } = {},
) {
  const parts = templateMeshesCache.get(key);
  if (!parts || parts.length === 0 || !matrices || matrices.length === 0) return null;

  const useCast = castShadow !== null ? castShadow : true;
  const useReceive = receiveShadow !== null ? receiveShadow : true;

  // Optionally partition instances by spatial cluster key so frustum culling
  // drops off-screen quadrants, gallery zones, or walls without losing instancing.
  const clusters = new Map();
  if (Array.isArray(clusterKeys) && clusterKeys.length === matrices.length) {
    for (let i = 0; i < matrices.length; i++) {
      const ck = clusterKeys[i] ?? 'default';
      if (!clusters.has(ck)) clusters.set(ck, []);
      clusters.get(ck).push(matrices[i]);
    }
  } else {
    clusters.set('all', matrices);
  }

  const group = new THREE.Group();
  group.name = `instanced:${key}`;

  for (const [ck, clusterMats] of clusters) {
    for (let p = 0; p < parts.length; p++) {
      const part = parts[p];
      const partGlass = Boolean(
        !Array.isArray(part.material) &&
          part.material?.transparent &&
          part.material?.opacity < 0.6,
      );
      const im = new THREE.InstancedMesh(part.geometry, part.material, clusterMats.length);
      im.name = `instanced:${key}:${ck}:${p}`;
      im.castShadow = partGlass ? false : useCast;
      im.receiveShadow = partGlass ? false : useReceive;
      for (let i = 0; i < clusterMats.length; i++) {
        _instTmpMatrix.multiplyMatrices(clusterMats[i], part.localMatrix);
        im.setMatrixAt(i, _instTmpMatrix);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingBox();
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      im.updateMatrix();
      group.add(im);
    }
  }

  group.matrixAutoUpdate = false;
  group.updateMatrix();
  return group;
}

/**
 * Mounts multiple instances of a cached GLB template as one THREE.InstancedMesh per
 * sub-mesh material (optionally partitioned by clusterKeys for frustum culling),
 * keeping shared template geometry/material intact for safe LRU disposal.
 */
export function mountInstancedModels(
  container,
  key,
  matrices,
  {
    fallbackBuilder = null,
    onMount = null,
    castShadow = null,
    receiveShadow = null,
    clusterKeys = null,
    preferFallback = false,
  } = {},
) {
  if (!matrices || matrices.length === 0) return null;
  if (preferFallback && fallbackBuilder) {
    const fallback = fallbackBuilder(matrices);
    if (fallback) {
      container.add(fallback);
      onMount?.(fallback);
    }
    return fallback;
  }
  const opts = { castShadow, receiveShadow, clusterKeys };

  if (templateMeshesCache.has(key)) {
    const instGroup = buildInstancedGroup(key, matrices, opts);
    if (instGroup) {
      container.add(instGroup);
      onMount?.(instGroup);
      return instGroup;
    }
  }

  let fallback = null;
  if (fallbackBuilder) {
    fallback = fallbackBuilder(matrices);
    if (fallback) container.add(fallback);
  }

  loadModelTemplate(key)
    .then(() => {
      if (isDisposedInHierarchy(container)) return;
      const instGroup = buildInstancedGroup(key, matrices, opts);
      if (!instGroup) return;
      if (fallback && fallback.parent === container) {
        container.remove(fallback);
        disposeLocalSubtree(fallback);
        fallback = null;
      }
      container.add(instGroup);
      if (castShadow !== false) markShadowsDirty();
      onMount?.(instGroup);
    })
    .catch((err) => {
      console.warn(`Error cargando modelo instanciado "${key}", manteniendo respaldo:`, err);
    });

  return fallback;
}
