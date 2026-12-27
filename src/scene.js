import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';
import {
  computeAtmosphereLighting,
  getAtmosphereMode,
  normalizeAtmosphereMode,
} from './atmosphere.js';

let activeScene = null;
let activeRenderer = null;
let activeHemi = null;
let activeKeyLight = null;
let activeFillLight = null;
let activeAtmosphereMode = 'day';
const envTargetCache = new Map();
let lastRoomDims = { width: 27, depth: 27, height: 12 };
let lastBaseLighting = null;
// From the centre of the lit area towards the sun.
const keyOffset = new THREE.Vector3(10, 22, 12);

export function createScene() {
  const quality = getQualityProfile();
  activeAtmosphereMode = getAtmosphereMode();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xece6da);
  scene.fog = new THREE.FogExp2(0xece6da, 0.0075);

  const camera = new THREE.PerspectiveCamera(
    68,
    window.innerWidth / window.innerHeight,
    0.05,
    220,
  );
  camera.position.set(0, 1.6, 0);

  const renderer = new THREE.WebGLRenderer({
    antialias: quality.antialias,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(quality.effectivePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = quality.shadows;
  document.body.appendChild(renderer.domElement);

  const hemi = new THREE.HemisphereLight(0xfffbf4, 0xb8a690, 0.92);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff6e6, 0.85);
  keyLight.position.set(10, 22, 12);
  keyLight.castShadow = quality.shadows;
  const maxTex = renderer.capabilities?.maxTextureSize || 4096;
  const initShadowSize = Math.min(quality.shadowMapSize || 1024, maxTex);
  keyLight.shadow.mapSize.set(initShadowSize, initShadowSize);
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.025;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 90;
  scene.add(keyLight);
  scene.add(keyLight.target);

  const fillLight = new THREE.DirectionalLight(0xeef3fa, 0.25);
  fillLight.position.set(-10, 12, -12);
  fillLight.castShadow = false;
  scene.add(fillLight);

  activeScene = scene;
  activeRenderer = renderer;
  activeHemi = hemi;
  activeKeyLight = keyLight;
  activeFillLight = fillLight;
  envTargetCache.clear();
  lastRoomDims = { width: 27, depth: 27, height: 12 };
  lastBaseLighting = null;

  updateRoomShadowBounds(lastRoomDims);

  return {
    scene,
    camera,
    renderer,
    quality,
    updateRoomShadowBounds,
    applyRoomLighting,
    applySceneAtmosphere,
    markShadowsDirty,
  };
}

export function resetSceneEnvironment() {
  for (const target of envTargetCache.values()) {
    target?.dispose?.();
  }
  envTargetCache.clear();
  if (activeScene) {
    activeScene.environment = null;
  }
}

export function ensureMuseumEnvironment(
  renderer = activeRenderer,
  atmosphereMode = activeAtmosphereMode,
) {
  const mode = normalizeAtmosphereMode(atmosphereMode) || 'day';
  if (envTargetCache.has(mode)) return envTargetCache.get(mode).texture;
  if (!renderer) return null;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = createMuseumEnvironment(mode);
  const target = pmrem.fromScene(envScene, 0.036);
  envScene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  });
  pmrem.dispose();
  envTargetCache.set(mode, target);
  return target.texture;
}

export function applySceneQuality(quality = getQualityProfile()) {
  let shadowsChanged = false;
  let envChanged = false;

  if (activeRenderer) {
    activeRenderer.setPixelRatio(quality.effectivePixelRatio);
    activeRenderer.setSize(window.innerWidth, window.innerHeight);
  }

  if (activeScene) {
    const nextEnv = quality.enableEnvironmentMap
      ? ensureMuseumEnvironment(activeRenderer, activeAtmosphereMode)
      : null;
    if (activeScene.environment !== nextEnv) {
      activeScene.environment = nextEnv;
      envChanged = true;
    }
  }

  if (activeRenderer && activeKeyLight) {
    const prevEnabled = activeRenderer.shadowMap.enabled;
    const prevSize = activeKeyLight.shadow.mapSize.x;
    const nextEnabled = Boolean(quality.shadows);
    const maxTex = activeRenderer.capabilities?.maxTextureSize || 4096;
    const nextSize = Math.min(quality.shadowMapSize || prevSize || 1024, maxTex);

    if (prevEnabled !== nextEnabled || (nextEnabled && prevSize !== nextSize)) {
      shadowsChanged = true;
      activeRenderer.shadowMap.enabled = nextEnabled;
      activeKeyLight.castShadow = nextEnabled;

      if (!nextEnabled || prevSize !== nextSize) {
        if (activeKeyLight.shadow.map) {
          activeKeyLight.shadow.map.dispose();
          activeKeyLight.shadow.map = null;
        }
      }

      if (nextEnabled) {
        activeKeyLight.shadow.mapSize.set(nextSize, nextSize);
        updateRoomShadowBounds(lastRoomDims);
      } else {
        activeRenderer.shadowMap.needsUpdate = false;
      }
    }
  }

  if (lastBaseLighting) {
    applyRoomLighting(lastBaseLighting, activeAtmosphereMode);
  }

  return { shadowsChanged, envChanged };
}

export function markShadowsDirty() {
  if (activeRenderer?.shadowMap?.enabled) {
    activeRenderer.shadowMap.needsUpdate = true;
  }
}

export function applyRoomLighting(
  baseLighting,
  atmosphereMode = activeAtmosphereMode,
) {
  if (!baseLighting || !activeScene) return;
  const nextMode = normalizeAtmosphereMode(atmosphereMode) || 'day';
  const modeChanged = nextMode !== activeAtmosphereMode;
  activeAtmosphereMode = nextMode;
  lastBaseLighting = baseLighting;

  const lighting = computeAtmosphereLighting(baseLighting, nextMode);
  if (lighting.bg) activeScene.background.set(lighting.bg);
  if (activeScene.fog) {
    if (lighting.fog) activeScene.fog.color.set(lighting.fog);
    if (typeof lighting.fogDensity === 'number') {
      activeScene.fog.density = lighting.fogDensity;
    }
  }
  if (activeHemi) {
    if (lighting.hemiSky) activeHemi.color.set(lighting.hemiSky);
    if (lighting.hemiGround) activeHemi.groundColor.set(lighting.hemiGround);
    if (typeof lighting.hemiIntensity === 'number') {
      const envCompensation = getQualityProfile().enableEnvironmentMap ? 1.0 : 1.08;
      activeHemi.intensity = lighting.hemiIntensity * envCompensation;
    }
  }
  if (activeKeyLight) {
    if (lighting.keyColor) activeKeyLight.color.set(lighting.keyColor);
    if (typeof lighting.keyIntensity === 'number') {
      activeKeyLight.intensity = lighting.keyIntensity;
    }
    if (Array.isArray(lighting.keyPos) && lighting.keyPos.length === 3) {
      const [kx, ky, kz] = lighting.keyPos;
      if (keyOffset.x !== kx || keyOffset.y !== ky || keyOffset.z !== kz) {
        keyOffset.set(kx, ky, kz);
        updateRoomShadowBounds();
      }
    }
  }
  if (activeFillLight) {
    if (lighting.fillColor) activeFillLight.color.set(lighting.fillColor);
    if (typeof lighting.fillIntensity === 'number') {
      activeFillLight.intensity = lighting.fillIntensity;
    }
  }
  if (activeRenderer && typeof lighting.exposure === 'number') {
    activeRenderer.toneMappingExposure = lighting.exposure;
  }

  if (modeChanged && getQualityProfile().enableEnvironmentMap) {
    activeScene.environment = ensureMuseumEnvironment(activeRenderer, nextMode);
  }
}

export function applySceneAtmosphere(atmosphereMode) {
  const mode = normalizeAtmosphereMode(atmosphereMode) || 'day';
  activeAtmosphereMode = mode;
  if (activeScene && getQualityProfile().enableEnvironmentMap) {
    activeScene.environment = ensureMuseumEnvironment(activeRenderer, mode);
  }
  if (lastBaseLighting) {
    applyRoomLighting(lastBaseLighting, mode);
  }
  markShadowsDirty();
}

export function createMuseumEnvironment(atmosphereMode = 'day') {
  const mode = normalizeAtmosphereMode(atmosphereMode) || 'day';
  const env = new THREE.Scene();

  if (mode === 'night') {
    env.background = new THREE.Color(0x161d2c);

    const wallMat = new THREE.MeshBasicMaterial({ color: 0x26211c, side: THREE.BackSide });
    const shell = new THREE.Mesh(new THREE.BoxGeometry(28, 14, 28), wallMat);
    shell.position.set(0, 7, 0);
    env.add(shell);

    const floorMat = new THREE.MeshBasicMaterial({ color: 0x352a20 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(28, 28), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.02;
    env.add(floor);

    const ceilingMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.28, 0.36, 0.55) });
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), ceilingMat);
    sky.rotation.x = Math.PI / 2;
    sky.position.set(0, 13.85, 0);
    env.add(sky);

    // Warm tungsten sconces & track accent pools for rich brass/marble night speculars
    const tungstenMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 2.55, 1.5) });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 8), tungstenMat);
      orb.position.set(Math.cos(a) * 10.5, 4.4, Math.sin(a) * 10.5);
      env.add(orb);
    }
    return env;
  }

  if (mode === 'sunset') {
    env.background = new THREE.Color(0x9b7458);

    const wallMat = new THREE.MeshBasicMaterial({ color: 0xc29e7e, side: THREE.BackSide });
    const shell = new THREE.Mesh(new THREE.BoxGeometry(28, 14, 28), wallMat);
    shell.position.set(0, 7, 0);
    env.add(shell);

    const floorMat = new THREE.MeshBasicMaterial({ color: 0x62452f });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(28, 28), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.02;
    env.add(floor);

    const dadoMat = new THREE.MeshBasicMaterial({ color: 0x453126, side: THREE.BackSide });
    const dado = new THREE.Mesh(new THREE.CylinderGeometry(13.6, 13.6, 2.8, 32, 1, true), dadoMat);
    dado.position.y = 1.4;
    env.add(dado);

    const skyGold = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 2.45, 1.55) });
    const mainSky = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), skyGold);
    mainSky.rotation.x = Math.PI / 2;
    mainSky.position.set(0, 13.9, 0);
    env.add(mainSky);

    // Low raking golden-hour key side reflection
    const rakingAmber = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 2.6, 1.35) });
    const lowSun = new THREE.Mesh(new THREE.PlaneGeometry(10, 5.2), rakingAmber);
    lowSun.position.set(13.8, 7.2, 4.0);
    lowSun.rotation.y = -Math.PI / 2;
    env.add(lowSun);

    // Cool twilight sky bounce from opposite clerestory
    const skyDusk = new THREE.Mesh(new THREE.PlaneGeometry(8, 4.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.05, 1.2, 1.65) }));
    skyDusk.position.set(-13.8, 10.6, 0);
    skyDusk.rotation.y = Math.PI / 2;
    env.add(skyDusk);

    const accentMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.9, 1.25) });
    for (const pos of [
      [7.5, 5.2, 8.0],
      [-7.5, 5.2, 8.0],
      [7.5, 5.2, -8.0],
      [-7.5, 5.2, -8.0],
    ]) {
      const panel = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 8), accentMat);
      panel.position.set(pos[0], pos[1], pos[2]);
      env.add(panel);
    }
    return env;
  }

  // Day museum environment with HDR skylight energy for crisp specular highlights
  env.background = new THREE.Color(0xdbd2c2);

  const wallMat = new THREE.MeshBasicMaterial({ color: 0xe6ddd0, side: THREE.BackSide });
  const shell = new THREE.Mesh(new THREE.BoxGeometry(28, 14, 28), wallMat);
  shell.position.set(0, 7, 0);
  env.add(shell);

  const floorMat = new THREE.MeshBasicMaterial({ color: 0x9b866d });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(28, 28), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.02;
  env.add(floor);

  const dadoMat = new THREE.MeshBasicMaterial({ color: 0x5c4f41, side: THREE.BackSide });
  const dado = new THREE.Mesh(new THREE.CylinderGeometry(13.6, 13.6, 2.8, 32, 1, true), dadoMat);
  dado.position.y = 1.4;
  env.add(dado);

  const skyWarm = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.04, 2.74) });
  const skyCool = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.62, 1.72, 1.92) });
  const mainSky = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), skyWarm);
  mainSky.rotation.x = Math.PI / 2;
  mainSky.position.set(0, 13.9, 0);
  env.add(mainSky);

  for (const sx of [-9.5, 9.5]) {
    const clerestory = new THREE.Mesh(new THREE.PlaneGeometry(6, 4.2), skyCool);
    clerestory.position.set(sx > 0 ? 13.8 : -13.8, 10.6, 0);
    clerestory.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
    env.add(clerestory);
  }

  for (const sz of [-13.8, 13.8]) {
    const galleryGlow = new THREE.Mesh(new THREE.PlaneGeometry(8, 3.6), skyWarm);
    galleryGlow.position.set(0, 10.2, sz);
    galleryGlow.rotation.y = sz > 0 ? Math.PI : 0;
    env.add(galleryGlow);
  }

  const accentMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.24, 1.96) });
  for (const pos of [
    [7.5, 5.2, 8.0],
    [-7.5, 5.2, 8.0],
    [7.5, 5.2, -8.0],
    [-7.5, 5.2, -8.0],
  ]) {
    const panel = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 8), accentMat);
    panel.position.set(pos[0], pos[1], pos[2]);
    env.add(panel);
  }

  return env;
}

/** Limits of a shadow camera at `offset` from the centre of the floor of a turned box. */
export function computeShadowBox(offset, { width, depth, height, yaw = 0 }) {
  const distance = offset.length();
  const toLight = offset.clone().divideScalar(distance);
  const right = new THREE.Vector3(0, 1, 0).cross(toLight).normalize();
  const up = toLight.clone().cross(right);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const extent = (axis) =>
    (Math.abs(axis.x * c - axis.z * s) * width + Math.abs(axis.x * s + axis.z * c) * depth) / 2;
  const across = extent(right);
  const along = extent(up);
  const reach = extent(toLight);
  return {
    left: -across,
    right: across,
    top: along + up.y * height,
    bottom: -along,
    // Low sun and long wings: some casters lie behind the light, so it may be negative.
    near: Math.min(1, distance - reach - toLight.y * height),
    far: distance + reach + 1,
  };
}

/** Centres the key light on a room, or on several, and fits its shadow map to them. */
export function updateRoomShadowBounds(dimensions = {}) {
  lastRoomDims = {
    x: dimensions.x ?? lastRoomDims.x ?? 0,
    z: dimensions.z ?? lastRoomDims.z ?? 0,
    width: dimensions.width || lastRoomDims.width || 24,
    depth: dimensions.depth || lastRoomDims.depth || 24,
    height: dimensions.height || lastRoomDims.height || 10,
    yaw: dimensions.yaw ?? lastRoomDims.yaw ?? 0,
  };
  if (!activeKeyLight) return;
  activeKeyLight.target.position.set(lastRoomDims.x, 0, lastRoomDims.z);
  activeKeyLight.position.copy(activeKeyLight.target.position).add(keyOffset);
  if (!activeKeyLight.castShadow) return;
  const cam = activeKeyLight.shadow.camera;
  Object.assign(cam, computeShadowBox(keyOffset, lastRoomDims));
  cam.updateProjectionMatrix();
  markShadowsDirty();
}
