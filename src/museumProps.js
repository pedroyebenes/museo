import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getSoftShadowTexture, getGalleryWashTexture } from './materials.js';
import { getAtmosphereMode, getAtmosphereVisualParams } from './atmosphere.js';
import { mountAsyncModel, mountInstancedModels } from './modelLoader.js';
import { TrimBatch } from './architecture.js';
import { getQualityProfile } from './qualityProfile.js';

let unitPlaneGeoCached = null;
let sconceGlowMatCached = null;
const contactShadowMatCache = new Map();
const _propObj = new THREE.Object3D();
const _localObj = new THREE.Object3D();
const _tmpMat = new THREE.Matrix4();

export function getUnitPlaneGeometry() {
  if (!unitPlaneGeoCached) {
    unitPlaneGeoCached = new THREE.PlaneGeometry(1, 1);
    unitPlaneGeoCached.userData.shared = true;
  }
  return unitPlaneGeoCached;
}

export function getContactShadowMaterial(opacity = 0.34) {
  const key = opacity.toFixed(2);
  if (contactShadowMatCache.has(key)) return contactShadowMatCache.get(key);
  const mat = new THREE.MeshBasicMaterial({
    map: getSoftShadowTexture(),
    transparent: true,
    opacity,
    depthWrite: false,
  });
  mat.userData.shared = true;
  contactShadowMatCache.set(key, mat);
  return mat;
}

function getSconceGlowMaterial() {
  if (!sconceGlowMatCached) {
    const p = getAtmosphereVisualParams(getAtmosphereMode());
    sconceGlowMatCached = new THREE.MeshBasicMaterial({
      color: p.sconceColor,
      map: getGalleryWashTexture(),
      transparent: true,
      opacity: p.sconceOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    sconceGlowMatCached.userData.shared = true;
  }
  return sconceGlowMatCached;
}

export function applyAtmosphereToProps(mode = getAtmosphereMode()) {
  const p = getAtmosphereVisualParams(mode);
  if (sconceGlowMatCached) {
    sconceGlowMatCached.opacity = p.sconceOpacity;
    sconceGlowMatCached.color.setHex(p.sconceColor);
  }
}

function buildPlaneInstances(name, matrices, material) {
  const im = new THREE.InstancedMesh(getUnitPlaneGeometry(), material, matrices.length);
  im.name = name;
  im.castShadow = false;
  im.receiveShadow = false;
  for (let i = 0; i < matrices.length; i++) {
    im.setMatrixAt(i, matrices[i]);
  }
  im.instanceMatrix.needsUpdate = true;
  im.computeBoundingBox();
  im.computeBoundingSphere();
  im.matrixAutoUpdate = false;
  im.updateMatrix();
  return im;
}

export function getBenchModelKey(categoryId) {
  if (categoryId === 'arte-moderno-siglo-xx') return 'bench_modern';
  if (categoryId === 'arte-japones') return 'bench_japan';
  if (categoryId === 'renacimiento-manierismo' || categoryId === 'barroco') {
    return 'bench_baroque';
  }
  return 'bench';
}

export function getSconceModelKey(categoryId) {
  if (categoryId === 'arte-moderno-siglo-xx') return 'sconce_modern';
  if (categoryId === 'arte-japones') return 'sconce_japan';
  if (categoryId === 'renacimiento-manierismo' || categoryId === 'barroco') {
    return 'sconce_baroque';
  }
  return 'sconce';
}

/**
 * Mounts multiple museum benches as instanced GLBs + a single batched shadow plane mesh.
 */
export function addMuseumBenches(
  parent,
  specs,
  materials,
  { clusterKeyFn = null, modelKey = 'bench' } = {},
) {
  if (!specs || specs.length === 0) return null;
  if (specs.length === 1) {
    const bench = createMuseumBench({ ...specs[0], materials, modelKey });
    parent.add(bench.group);
    return bench.group;
  }

  const group = new THREE.Group();
  group.name = 'props:benches';
  const benchMatrices = [];
  const benchClusters = clusterKeyFn ? [] : null;
  const shadowMatrices = [];

  for (const s of specs) {
    const length = s.length ?? 2.3;
    const depth = s.depth ?? 0.72;
    const height = s.height ?? 0.46;
    const x = s.x ?? 0;
    const z = s.z ?? 0;
    const rotationY = s.rotationY ?? 0;

    _propObj.position.set(x, 0, z);
    _propObj.rotation.set(0, rotationY, 0);
    _propObj.scale.set(length / 2.2, height / 0.46, depth / 0.72);
    _propObj.updateMatrix();
    benchMatrices.push(_propObj.matrix.clone());
    if (benchClusters) benchClusters.push(clusterKeyFn(s));

    _propObj.position.set(x, 0.006, z);
    _propObj.rotation.set(-Math.PI / 2, 0, 0);
    _propObj.rotation.order = 'YXZ';
    _propObj.rotation.set(-Math.PI / 2, rotationY, 0);
    _propObj.scale.set(length + 0.55, depth + 0.5, 1);
    _propObj.updateMatrix();
    shadowMatrices.push(_propObj.matrix.clone());
    _propObj.rotation.order = 'XYZ';
  }

  mountInstancedModels(group, modelKey, benchMatrices, {
    clusterKeys: benchClusters,
    fallbackBuilder: () => {
      const fb = new THREE.Group();
      for (const s of specs) {
        const b = buildLegacyBenchMesh({
          length: s.length ?? 2.3,
          depth: s.depth ?? 0.72,
          height: s.height ?? 0.46,
          materials,
        });
        b.position.set(s.x ?? 0, 0, s.z ?? 0);
        b.rotation.y = s.rotationY ?? 0;
        fb.add(b);
      }
      return fb;
    },
  });

  group.add(buildPlaneInstances('bench-shadows', shadowMatrices, getContactShadowMaterial(0.34)));
  group.matrixAutoUpdate = false;
  group.updateMatrix();
  parent.add(group);
  return group;
}

/**
 * Classic museum gallery bench (walnut frame, tufted cognac leather seat, baked contact shadow).
 * Returns { group, colliderSegments }.
 */
export function createMuseumBench({
  length = 2.3,
  depth = 0.72,
  height = 0.46,
  materials,
  x = 0,
  z = 0,
  rotationY = 0,
  modelKey = 'bench',
} = {}) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotationY;

  mountAsyncModel(group, modelKey, {
    scale: [length / 2.2, height / 0.46, depth / 0.72],
    fallbackBuilder: () => buildLegacyBenchMesh({ length, depth, height, materials }),
  });

  // Soft baked floor contact shadow
  const shadow = new THREE.Mesh(
    getUnitPlaneGeometry(),
    getContactShadowMaterial(0.34),
  );
  shadow.scale.set(length + 0.55, depth + 0.5, 1);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.006;
  group.add(shadow);

  return { group, colliderSegments: [] };
}

function buildLegacyBenchMesh({ length, depth, height, materials }) {
  const group = new THREE.Group();
  const walnutMat = materials.walnutMat;
  const leatherMat = materials.leatherMat;
  const brassMat = materials.brassMat || materials.trimMat;

  const legH = height - 0.11;
  const legW = 0.065;
  const legGeo = new THREE.BoxGeometry(legW, legH, legW);
  const footGeo = new THREE.BoxGeometry(legW + 0.012, 0.04, legW + 0.012);

  const legX = length / 2 - 0.16;
  const legZ = depth / 2 - 0.1;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, walnutMat);
      leg.position.set(sx * legX, legH / 2, sz * legZ);
      leg.castShadow = true;
      leg.receiveShadow = true;
      group.add(leg);

      const foot = new THREE.Mesh(footGeo, brassMat);
      foot.position.set(sx * legX, 0.02, sz * legZ);
      group.add(foot);
    }
  }

  const longRailGeo = new THREE.BoxGeometry(length - 0.24, 0.06, 0.045);
  for (const sz of [-1, 1]) {
    const rail = new THREE.Mesh(longRailGeo, walnutMat);
    rail.position.set(0, legH - 0.03, sz * legZ);
    rail.castShadow = true;
    group.add(rail);
  }
  const shortRailGeo = new THREE.BoxGeometry(0.045, 0.06, depth - 0.16);
  for (const sx of [-1, 1]) {
    const sRail = new THREE.Mesh(shortRailGeo, walnutMat);
    sRail.position.set(sx * legX, legH - 0.03, 0);
    sRail.castShadow = true;
    group.add(sRail);
  }

  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(length, 0.04, depth),
    walnutMat,
  );
  plinth.position.y = legH + 0.02;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  const pads = 3;
  const padGap = 0.018;
  const padW = (length - 0.04 - padGap * (pads - 1)) / pads;
  const padGeo = new THREE.BoxGeometry(padW, 0.075, depth - 0.04);
  for (let i = 0; i < pads; i++) {
    const px = -length / 2 + 0.02 + padW / 2 + i * (padW + padGap);
    const pad = new THREE.Mesh(padGeo, leatherMat);
    pad.position.set(px, legH + 0.075, 0);
    pad.castShadow = true;
    pad.receiveShadow = true;
    group.add(pad);
  }

  return group;
}

/**
 * Monumental travertine plinth + brushed brass armillary sphere + 4 perimeter benches
 * for the Gran Atrio centerpiece.
 */
export function createArmillaryCenterpiece({ materials }) {
  const group = new THREE.Group();
  group.name = 'hall:armillary-centerpiece';
  const animatedTargets = [];

  mountAsyncModel(group, 'armillary', {
    fallbackBuilder: () => {
      const fb = buildLegacyArmillaryMesh({ materials });
      animatedTargets.length = 0;
      fb.traverse((obj) => {
        if (obj.userData?.dynamicAnim === 'armillarySpin') {
          animatedTargets.push(obj);
        }
      });
      return fb;
    },
    onMount: (inst) => {
      animatedTargets.length = 0;
      inst.traverse((obj) => {
        if (
          obj.isMesh &&
          (obj.name === 'Arm_SphereBrass' || obj.name === 'Arm_SphereBronze')
        ) {
          obj.userData.dynamicAnim = 'armillarySpin';
          obj.matrixAutoUpdate = true;
          animatedTargets.push(obj);
        }
      });
    },
  });

  // Soft floor contact shadow under central pedestal
  const baseShadow = new THREE.Mesh(getUnitPlaneGeometry(), getContactShadowMaterial(0.36));
  baseShadow.scale.set(4.4, 4.4, 1);
  baseShadow.rotation.x = -Math.PI / 2;
  baseShadow.position.y = 0.006;
  group.add(baseShadow);

  // 4 benches arranged diagonally around the centerpiece so pathways to portals remain wide open
  const benchRadius = 3.25;
  const benchSpecs = [];
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4;
    benchSpecs.push({
      length: 1.9,
      depth: 0.66,
      x: Math.sin(angle) * benchRadius,
      z: -Math.cos(angle) * benchRadius,
      rotationY: -angle,
    });
  }
  addMuseumBenches(group, benchSpecs, materials);

  return { group, animatedTargets, colliderSegments: [] };
}

function buildLegacyArmillaryMesh({ materials }) {
  const group = new THREE.Group();
  const travMat = materials.limestoneMat;
  const columnMat = materials.columnMat;
  const brassMat = materials.brassMat || materials.trimMat;
  const bronzeMat = materials.darkBronzeMat;

  const step1 = new THREE.Mesh(new THREE.CylinderGeometry(1.58, 1.66, 0.14, 48), travMat);
  step1.position.y = 0.07;
  step1.receiveShadow = true;
  step1.castShadow = true;
  group.add(step1);

  const step2 = new THREE.Mesh(new THREE.CylinderGeometry(1.16, 1.24, 0.16, 48), columnMat);
  step2.position.y = 0.22;
  step2.receiveShadow = true;
  step2.castShadow = true;
  group.add(step2);

  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.66, 0.82, 40), columnMat);
  drum.position.y = 0.71;
  drum.castShadow = true;
  drum.receiveShadow = true;
  group.add(drum);

  const capRing = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.62, 0.12, 40), travMat);
  capRing.position.y = 1.18;
  capRing.castShadow = true;
  group.add(capRing);

  const brassCollar = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.022, 10, 48), brassMat);
  brassCollar.rotation.x = Math.PI / 2;
  brassCollar.position.y = 1.24;
  group.add(brassCollar);

  const sphereGroup = new THREE.Group();
  sphereGroup.position.set(0, 2.26, 0);

  const cradle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 0.34, 16), bronzeMat);
  cradle.position.y = -0.9;
  sphereGroup.add(cradle);

  const outerMeridian = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.026, 12, 72), brassMat);
  outerMeridian.castShadow = true;
  sphereGroup.add(outerMeridian);

  const horizon = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.022, 10, 72), bronzeMat);
  horizon.rotation.x = Math.PI / 2;
  horizon.castShadow = true;
  sphereGroup.add(horizon);

  const tilted = new THREE.Group();
  tilted.rotation.z = -0.41;
  tilted.userData.dynamicAnim = 'armillarySpin';

  const equator = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.016, 10, 64), brassMat);
  equator.rotation.x = Math.PI / 2;
  tilted.add(equator);

  const colure = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.015, 10, 64), brassMat);
  colure.rotation.y = Math.PI / 2;
  tilted.add(colure);

  for (const yOff of [-0.39, 0.39]) {
    const r = Math.sqrt(0.78 * 0.78 - yOff * yOff);
    const tropic = new THREE.Mesh(new THREE.TorusGeometry(r, 0.012, 8, 56), brassMat);
    tropic.rotation.x = Math.PI / 2;
    tropic.position.y = yOff;
    tilted.add(tropic);
  }

  const ecliptic = new THREE.Mesh(new THREE.CylinderGeometry(0.79, 0.79, 0.09, 56, 1, true), brassMat);
  ecliptic.rotation.x = 0.41;
  tilted.add(ecliptic);

  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.76, 12), bronzeMat);
  tilted.add(spindle);

  const sunOrb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 18), brassMat);
  sunOrb.castShadow = true;
  tilted.add(sunOrb);

  sphereGroup.add(tilted);
  group.add(sphereGroup);
  return group;
}

/**
 * Suspended dark bronze track lighting rails across one or more walls, batched into
 * a single rail/stem mesh and instanced articulated spotlights aimed at each painting slot.
 */
export function createRoomTrackLighting(group, wallConfigs, materials) {
  if (!wallConfigs || wallConfigs.length === 0) return;
  const bronzeMat = materials.darkBronzeMat;
  const brassMat = materials.brassMat || materials.trimMat;

  const railOffset = 1.15;
  const railBatch = new TrimBatch();
  const fixtureMatrices = [];
  const fallbackTargets = [];

  for (const cfg of wallConfigs) {
    const { axis, fixed, normalIn, length, height, slots } = cfg;
    if (!slots || slots.length === 0) continue;

    const railY = height - 0.38;
    const railLen = Math.max(1.2, length - 1.4);

    if (axis === 'x') {
      railBatch.box(bronzeMat, railLen, 0.045, 0.045, 0, railY, fixed + normalIn.z * railOffset);
    } else {
      railBatch.box(bronzeMat, 0.045, 0.045, railLen, fixed + normalIn.x * railOffset, railY, 0);
    }

    const stemCount = railLen > 6 ? 3 : 2;
    for (let i = 0; i < stemCount; i++) {
      const t =
        stemCount === 1 ? 0 : -railLen * 0.42 + (i / (stemCount - 1)) * (railLen * 0.84);
      const sx = axis === 'x' ? t : fixed + normalIn.x * railOffset;
      const sz = axis === 'x' ? fixed + normalIn.z * railOffset : t;
      railBatch.add(bronzeMat, new THREE.CylinderGeometry(0.012, 0.012, 0.38, 8), sx, railY + 0.19, sz);
    }

    for (const slot of slots) {
      const along = axis === 'x' ? slot.position.x : slot.position.z;
      const fx = axis === 'x' ? along : fixed + normalIn.x * railOffset;
      const fz = axis === 'x' ? fixed + normalIn.z * railOffset : along;

      _propObj.position.set(fx, railY - 0.06, fz);
      _propObj.scale.set(1, 1, 1);
      _propObj.lookAt(slot.position);
      _propObj.updateMatrix();
      fixtureMatrices.push(_propObj.matrix.clone());
      fallbackTargets.push({ x: fx, y: railY - 0.06, z: fz, target: slot.position });
    }
  }

  if (fixtureMatrices.length === 0) return;

  const rails = railBatch.finish(group, 'track-rails');
  rails.traverse((o) => {
    if (o.isMesh) o.receiveShadow = false;
  });
  rails.matrixAutoUpdate = false;
  rails.updateMatrix();

  if (!getQualityProfile().enableSecondaryDecor) return;

  mountInstancedModels(group, 'track_light', fixtureMatrices, {
    castShadow: false,
    receiveShadow: false,
    onMount(instGroup) {
      instGroup.userData.qualityFeature = 'secondaryDecor';
      instGroup.visible = getQualityProfile().enableSecondaryDecor;
    },
    fallbackBuilder: () => {
      const fb = new THREE.Group();
      const bodyGeo = new THREE.CylinderGeometry(0.048, 0.055, 0.18, 12);
      bodyGeo.userData.shared = true;
      const lensGeo = new THREE.CircleGeometry(0.042, 12);
      lensGeo.userData.shared = true;
      const ringGeo = new THREE.TorusGeometry(0.052, 0.006, 6, 14);
      ringGeo.userData.shared = true;
      const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff4d6 });
      lensMat.userData.shared = false;

      for (const ft of fallbackTargets) {
        const fixture = new THREE.Group();
        fixture.position.set(ft.x, ft.y, ft.z);
        fixture.lookAt(ft.target);
        const can = new THREE.Mesh(bodyGeo, bronzeMat);
        can.rotation.x = Math.PI / 2;
        fixture.add(can);
        const ring = new THREE.Mesh(ringGeo, brassMat);
        ring.position.z = 0.088;
        fixture.add(ring);
        const lens = new THREE.Mesh(lensGeo, lensMat);
        lens.position.z = 0.091;
        fixture.add(lens);
        fb.add(fixture);
      }
      return fb;
    },
  });
}

export function createWallTrackLighting(
  group,
  { axis, fixed, normalIn, length, height, slots, materials },
) {
  createRoomTrackLighting(group, [{ axis, fixed, normalIn, length, height, slots }], materials);
}

// Both decorative lamps are emissive meshes. A soft patch on the wall
// suggests reflected light without introducing any per-fixture lights.
export function addSconces(
  parent,
  specs,
  { clusterKeyFn = null, modelKey = 'sconce' } = {},
) {
  if (!specs || specs.length === 0) return null;
  const quality = getQualityProfile();
  if (!quality.enableSecondaryDecor) return null;
  const sconceMatrices = [];
  const sconceClusters = clusterKeyFn ? [] : null;
  const glowMatrices = [];

  for (const s of specs) {
    const scale = s.scale ?? 1;
    _propObj.position.set(s.x, s.y, s.z);
    _propObj.rotation.set(0, s.yaw ?? 0, 0);
    _propObj.scale.setScalar(scale);
    _propObj.updateMatrix();
    const baseMat = _propObj.matrix.clone();
    sconceMatrices.push(baseMat);
    if (sconceClusters) sconceClusters.push(clusterKeyFn(s));

    _localObj.position.set(0, 0.24, 0.025);
    _localObj.rotation.set(0, 0, 0);
    _localObj.scale.set(1.48, 1.95, 1);
    _localObj.updateMatrix();
    _tmpMat.multiplyMatrices(baseMat, _localObj.matrix);
    glowMatrices.push(_tmpMat.clone());
  }

  const container = new THREE.Group();
  container.name = 'props:sconces';
  container.userData.qualityFeature = 'secondaryDecor';
  parent.add(container);

  mountInstancedModels(container, modelKey, sconceMatrices, {
    castShadow: false,
    receiveShadow: false,
    clusterKeys: sconceClusters,
    onMount() {
      const showWash = getQualityProfile().enableWallWash;
      if (glowMatrices.length === 1) {
        const glow = new THREE.Mesh(getUnitPlaneGeometry(), getSconceGlowMaterial());
        glow.userData.qualityFeature = 'wallWash';
        glow.visible = showWash;
        glow.applyMatrix4(glowMatrices[0]);
        glow.matrixAutoUpdate = false;
        glow.updateMatrix();
        container.add(glow);
      } else {
        const glows = buildPlaneInstances('sconce-glows', glowMatrices, getSconceGlowMaterial());
        glows.userData.qualityFeature = 'wallWash';
        glows.visible = showWash;
        container.add(glows);
      }
    },
  });

  container.matrixAutoUpdate = false;
  container.updateMatrix();
  return container;
}

export function addSconce(parent, x, y, z, yaw, scale = 1, opts = {}) {
  addSconces(parent, [{ x, y, z, yaw, scale }], opts);
}

// On the south wall, leaving the central doorway and the routes to paintings clear.
export function addConsoles(parent, specs, { ornamentKey = 'urn_marble' } = {}) {
  if (!specs || specs.length === 0) return null;
  if (!getQualityProfile().enableSecondaryDecor) return null;
  const consoleMatrices = [];
  const shadowMatrices = [];
  const ornamentMatrices = [];
  const ornamentScale = ornamentKey === 'bonsai_japan' ? 0.78 : 0.48;

  for (const s of specs) {
    _propObj.position.set(s.x, 0, s.wallZ - 0.33);
    _propObj.rotation.set(0, Math.PI, 0);
    _propObj.scale.set(1, 1, 1);
    _propObj.updateMatrix();
    const baseMat = _propObj.matrix.clone();
    consoleMatrices.push(baseMat);

    _localObj.position.set(0, 0.008, 0);
    _localObj.rotation.set(-Math.PI / 2, 0, 0);
    _localObj.scale.set(2.15, 1.06, 1);
    _localObj.updateMatrix();
    _tmpMat.multiplyMatrices(baseMat, _localObj.matrix);
    shadowMatrices.push(_tmpMat.clone());

    if (ornamentKey) {
      _localObj.position.set(0.34, 0.915, 0);
      _localObj.rotation.set(0, 0, 0);
      _localObj.scale.setScalar(ornamentScale);
      _localObj.updateMatrix();
      _tmpMat.multiplyMatrices(baseMat, _localObj.matrix);
      ornamentMatrices.push(_tmpMat.clone());
    }
  }

  const container = new THREE.Group();
  container.name = 'props:consoles';
  container.userData.qualityFeature = 'secondaryDecor';
  parent.add(container);

  mountInstancedModels(container, 'console', consoleMatrices, {
    onMount() {
      if (shadowMatrices.length === 1) {
        const shadow = new THREE.Mesh(getUnitPlaneGeometry(), getContactShadowMaterial(0.42));
        shadow.applyMatrix4(shadowMatrices[0]);
        shadow.matrixAutoUpdate = false;
        shadow.updateMatrix();
        container.add(shadow);
      } else {
        container.add(
          buildPlaneInstances('console-shadows', shadowMatrices, getContactShadowMaterial(0.42)),
        );
      }
    },
  });

  if (ornamentKey && ornamentMatrices.length > 0) {
    mountInstancedModels(container, ornamentKey, ornamentMatrices, {
      castShadow: true,
      receiveShadow: true,
    });
  }

  container.matrixAutoUpdate = false;
  container.updateMatrix();
  return container;
}

export function addConsole(parent, x, wallZ, opts = {}) {
  addConsoles(parent, [{ x, wallZ }], opts);
}

/**
 * Suspended gallery chandeliers/lanterns anchored to vault tie-beams.
 * Emissive only (zero dynamic lights) and tagged as secondaryDecor.
 */
export function addGalleryChandeliers(parent, modelKey, specs) {
  if (!modelKey || !specs || specs.length === 0) return null;
  if (!getQualityProfile().enableSecondaryDecor) return null;

  const matrices = [];
  for (const s of specs) {
    _propObj.position.set(s.x ?? 0, s.y, s.z ?? 0);
    _propObj.rotation.set(0, s.yaw ?? 0, 0);
    _propObj.scale.setScalar(s.scale ?? 1);
    _propObj.updateMatrix();
    matrices.push(_propObj.matrix.clone());
  }

  const container = new THREE.Group();
  container.name = 'props:chandeliers';
  container.userData.qualityFeature = 'secondaryDecor';
  parent.add(container);

  mountInstancedModels(container, modelKey, matrices, {
    castShadow: false,
    receiveShadow: false,
  });

  container.matrixAutoUpdate = false;
  container.updateMatrix();
  return container;
}

/**
 * Neoclassical laurel urn planters with baked soft floor contact shadows.
 */
export function addPlanters(parent, specs, { modelKey = 'planter_laurel' } = {}) {
  if (!specs || specs.length === 0) return null;
  if (!getQualityProfile().enableSecondaryDecor) return null;

  const matrices = [];
  const shadowMatrices = [];
  for (const s of specs) {
    const scale = s.scale ?? 1;
    _propObj.position.set(s.x ?? 0, s.y ?? 0, s.z ?? 0);
    _propObj.rotation.set(0, s.yaw ?? 0, 0);
    _propObj.scale.setScalar(scale);
    _propObj.updateMatrix();
    const baseMat = _propObj.matrix.clone();
    matrices.push(baseMat);

    _localObj.position.set(0, 0.006, 0);
    _localObj.rotation.set(-Math.PI / 2, 0, 0);
    _localObj.scale.set(1.05, 1.05, 1);
    _localObj.updateMatrix();
    _tmpMat.multiplyMatrices(baseMat, _localObj.matrix);
    shadowMatrices.push(_tmpMat.clone());
  }

  const container = new THREE.Group();
  container.name = 'props:planters';
  container.userData.qualityFeature = 'secondaryDecor';
  parent.add(container);

  mountInstancedModels(container, modelKey, matrices, {
    castShadow: true,
    receiveShadow: true,
  });

  container.add(
    buildPlaneInstances('planter-shadows', shadowMatrices, getContactShadowMaterial(0.38)),
  );
  container.matrixAutoUpdate = false;
  container.updateMatrix();
  return container;
}

/**
 * Walnut & brass gallery lecterns with open museum folio and floor contact shadows.
 */
export function addLecterns(parent, specs) {
  if (!specs || specs.length === 0) return null;
  if (!getQualityProfile().enableSecondaryDecor) return null;

  const matrices = [];
  const shadowMatrices = [];
  for (const s of specs) {
    const scale = s.scale ?? 1;
    _propObj.position.set(s.x ?? 0, s.y ?? 0, s.z ?? 0);
    _propObj.rotation.set(0, s.yaw ?? 0, 0);
    _propObj.scale.setScalar(scale);
    _propObj.updateMatrix();
    const baseMat = _propObj.matrix.clone();
    matrices.push(baseMat);

    _localObj.position.set(0, 0.006, 0);
    _localObj.rotation.set(-Math.PI / 2, 0, 0);
    _localObj.scale.set(0.95, 0.85, 1);
    _localObj.updateMatrix();
    _tmpMat.multiplyMatrices(baseMat, _localObj.matrix);
    shadowMatrices.push(_tmpMat.clone());
  }

  const container = new THREE.Group();
  container.name = 'props:lecterns';
  container.userData.qualityFeature = 'secondaryDecor';
  parent.add(container);

  mountInstancedModels(container, 'lectern_info', matrices, {
    castShadow: true,
    receiveShadow: true,
  });

  container.add(
    buildPlaneInstances('lectern-shadows', shadowMatrices, getContactShadowMaterial(0.36)),
  );
  container.matrixAutoUpdate = false;
  container.updateMatrix();
  return container;
}

/**
 * Pedestal + marble urn (or Japanese bonsai) ensembles for side niches & focal corners.
 */
export function addNichePedestalOrnaments(
  parent,
  specs,
  { ornamentKey = 'urn_marble', pedestalScale = 0.82 } = {},
) {
  if (!specs || specs.length === 0) return null;
  if (!getQualityProfile().enableSecondaryDecor) return null;

  const pedTopY = 1.16 * pedestalScale;
  const pedMatrices = [];
  const ornMatrices = [];
  const shadowMatrices = [];

  for (const s of specs) {
    _propObj.position.set(s.x ?? 0, 0, s.z ?? 0);
    _propObj.rotation.set(0, s.yaw ?? 0, 0);
    _propObj.scale.setScalar(pedestalScale);
    _propObj.updateMatrix();
    pedMatrices.push(_propObj.matrix.clone());

    _propObj.position.set(s.x ?? 0, pedTopY, s.z ?? 0);
    _propObj.rotation.set(0, s.yaw ?? 0, 0);
    _propObj.scale.setScalar(s.ornamentScale ?? 1.0);
    _propObj.updateMatrix();
    ornMatrices.push(_propObj.matrix.clone());

    _propObj.position.set(s.x ?? 0, 0.006, s.z ?? 0);
    _propObj.rotation.set(-Math.PI / 2, 0, 0);
    _propObj.scale.set(1.45, 1.45, 1);
    _propObj.updateMatrix();
    shadowMatrices.push(_propObj.matrix.clone());
  }

  const container = new THREE.Group();
  container.name = 'props:niche-ornaments';
  container.userData.qualityFeature = 'secondaryDecor';
  parent.add(container);

  mountInstancedModels(container, 'pedestal', pedMatrices, {
    castShadow: true,
    receiveShadow: true,
  });
  mountInstancedModels(container, ornamentKey, ornMatrices, {
    castShadow: true,
    receiveShadow: true,
  });
  container.add(
    buildPlaneInstances('niche-ornament-shadows', shadowMatrices, getContactShadowMaterial(0.36)),
  );

  container.matrixAutoUpdate = false;
  container.updateMatrix();
  return container;
}

/**
 * Museum glass vitrine display cases with palette, sketchbook & study figurine.
 */
export function addDisplayCases(parent, specs) {
  if (!specs || specs.length === 0) return null;
  if (!getQualityProfile().enableSecondaryDecor) return null;

  const matrices = [];
  const shadowMatrices = [];
  for (const s of specs) {
    _propObj.position.set(s.x ?? 0, s.y ?? 0, s.z ?? 0);
    _propObj.rotation.set(0, s.yaw ?? 0, 0);
    _propObj.scale.setScalar(s.scale ?? 1);
    _propObj.updateMatrix();
    const baseMat = _propObj.matrix.clone();
    matrices.push(baseMat);

    _localObj.position.set(0, 0.006, 0);
    _localObj.rotation.set(-Math.PI / 2, 0, 0);
    _localObj.scale.set(1.48, 1.08, 1);
    _localObj.updateMatrix();
    _tmpMat.multiplyMatrices(baseMat, _localObj.matrix);
    shadowMatrices.push(_tmpMat.clone());
  }

  const container = new THREE.Group();
  container.name = 'props:display-cases';
  container.userData.qualityFeature = 'secondaryDecor';
  parent.add(container);

  mountInstancedModels(container, 'display_case', matrices, {
    castShadow: true,
    receiveShadow: true,
  });
  container.add(
    buildPlaneInstances('display-case-shadows', shadowMatrices, getContactShadowMaterial(0.40)),
  );

  container.matrixAutoUpdate = false;
  container.updateMatrix();
  return container;
}

export function addVelvetBarrier(parent, points, mats, closed = false) {
  if (!points || points.length === 0) return;
  const quality = getQualityProfile();
  const ropeMat = new THREE.MeshStandardMaterial({
    color: mats.categoryPalette?.joinery ? 0x273238 : 0x75192b,
    roughness: 0.92,
    envMapIntensity: 0.28,
  });
  ropeMat.userData = { shared: false };

  const postMatrices = [];
  const shadowMatrices = [];
  const cordGeos = [];
  const tubeSegs = quality.enableSecondaryDecor ? 18 : 10;
  const radialSegs = quality.enableSecondaryDecor ? 8 : 6;

  for (const [i, [x, z]] of points.entries()) {
    _propObj.position.set(x, 0, z);
    _propObj.rotation.set(0, 0, 0);
    _propObj.scale.set(1, 1, 1);
    _propObj.updateMatrix();
    postMatrices.push(_propObj.matrix.clone());

    _propObj.position.set(x, 0.008, z);
    _propObj.rotation.set(-Math.PI / 2, 0, 0);
    _propObj.scale.set(0.62, 0.62, 1);
    _propObj.updateMatrix();
    shadowMatrices.push(_propObj.matrix.clone());

    if (!closed && i === points.length - 1) continue;
    const [ex, ez] = points[(i + 1) % points.length];
    const start = new THREE.Vector3(x, 0.798, z);
    const end = new THREE.Vector3(ex, 0.798, ez);
    const middle = start.clone().lerp(end, 0.5);
    middle.y -= start.distanceTo(end) * 0.32;
    const curve = new THREE.QuadraticBezierCurve3(start, middle, end);
    cordGeos.push(new THREE.TubeGeometry(curve, tubeSegs, 0.023, radialSegs));
  }

  mountInstancedModels(parent, 'stanchion', postMatrices, {
    preferFallback: !quality.enableSecondaryDecor,
    fallbackBuilder: () => {
      const fb = new THREE.Group();
      const finish = mats.brassMat.clone();
      finish.userData = { shared: false };
      const parts = [];
      for (const [x, z] of points) {
        parts.push(new THREE.CylinderGeometry(0.026, 0.048, 0.86, 12).translate(x, 0.43, z));
      }
      const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
      if (parts.length > 1) for (const g of parts) g.dispose();
      if (merged) fb.add(new THREE.Mesh(merged, finish));
      return fb;
    },
  });

  parent.add(
    buildPlaneInstances('stanchion-shadows', shadowMatrices, getContactShadowMaterial(0.5)),
  );

  if (cordGeos.length > 0) {
    const mergedCordGeo = cordGeos.length === 1 ? cordGeos[0] : mergeGeometries(cordGeos, false);
    if (cordGeos.length > 1) for (const g of cordGeos) g.dispose();
    if (mergedCordGeo) {
      const cordMesh = new THREE.Mesh(mergedCordGeo, ropeMat);
      cordMesh.name = 'velvet-barrier-cords';
      cordMesh.castShadow = true;
      cordMesh.matrixAutoUpdate = false;
      cordMesh.updateMatrix();
      parent.add(cordMesh);
    }
  }
}
