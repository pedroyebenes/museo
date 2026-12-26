import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';

let activeScene = null;
let activeRenderer = null;
let activeHemi = null;
let activeKeyLight = null;
let activeFillLight = null;
let activeEnvTexture = null;
let lastRoomDims = { width: 27, depth: 27, height: 12 };
let lastLighting = null;

export function createScene() {
  const quality = getQualityProfile();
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
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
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
  const initShadowSize = quality.shadowMapSize || 1024;
  keyLight.shadow.mapSize.set(initShadowSize, initShadowSize);
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.03;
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
  activeEnvTexture = null;
  lastRoomDims = { width: 27, depth: 27, height: 12 };
  lastLighting = null;

  updateRoomShadowBounds(lastRoomDims);

  return {
    scene,
    camera,
    renderer,
    quality,
    updateRoomShadowBounds,
    applyRoomLighting,
    markShadowsDirty,
  };
}

export function resetSceneEnvironment() {
  if (activeEnvTexture) {
    activeEnvTexture.dispose();
    activeEnvTexture = null;
  }
  if (activeScene) {
    activeScene.environment = null;
  }
}

export function ensureMuseumEnvironment(renderer = activeRenderer) {
  if (activeEnvTexture) return activeEnvTexture;
  if (!renderer) return null;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = createMuseumEnvironment();
  activeEnvTexture = pmrem.fromScene(envScene, 0.039).texture;
  envScene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  });
  pmrem.dispose();
  return activeEnvTexture;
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
      ? ensureMuseumEnvironment(activeRenderer)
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
    const nextSize = quality.shadowMapSize || prevSize || 1024;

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

  if (lastLighting) {
    applyRoomLighting(lastLighting);
  }

  return { shadowsChanged, envChanged };
}

export function markShadowsDirty() {
  if (activeRenderer?.shadowMap?.enabled) {
    activeRenderer.shadowMap.needsUpdate = true;
  }
}

export function applyRoomLighting(lighting) {
  if (!lighting || !activeScene) return;
  lastLighting = lighting;
  if (lighting.bg) activeScene.background.set(lighting.bg);
  if (activeScene.fog) {
    if (lighting.fog) activeScene.fog.color.set(lighting.fog);
    if (typeof lighting.fogDensity === 'number') activeScene.fog.density = lighting.fogDensity;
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
    if (typeof lighting.keyIntensity === 'number') activeKeyLight.intensity = lighting.keyIntensity;
  }
  if (activeFillLight) {
    if (lighting.fillColor) activeFillLight.color.set(lighting.fillColor);
    if (typeof lighting.fillIntensity === 'number') activeFillLight.intensity = lighting.fillIntensity;
  }
  if (activeRenderer && typeof lighting.exposure === 'number') {
    activeRenderer.toneMappingExposure = lighting.exposure;
  }
}

export function createMuseumEnvironment() {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0xdbd2c2);

  const wallMat = new THREE.MeshBasicMaterial({ color: 0xe6ddd0, side: THREE.BackSide });
  const shell = new THREE.Mesh(new THREE.BoxGeometry(28, 14, 28), wallMat);
  shell.position.set(0, 7, 0);
  env.add(shell);

  // Warm travertine/oak bounce floor for rich metallic & marble lower reflections
  const floorMat = new THREE.MeshBasicMaterial({ color: 0x9b866d });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(28, 28), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.02;
  env.add(floor);

  // Warm dark bronze wainscoting reflection band around lower perimeter
  const dadoMat = new THREE.MeshBasicMaterial({ color: 0x5c4f41, side: THREE.BackSide });
  const dado = new THREE.Mesh(new THREE.CylinderGeometry(13.6, 13.6, 2.8, 32, 1, true), dadoMat);
  dado.position.y = 1.4;
  env.add(dado);

  // Primary warm diffused overhead museum skylight laylight strips
  const skyWarm = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.28, 2.05) });
  const skyCool = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.55, 1.65, 1.82) });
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

  // Soft gallery track accent reflections on opposing walls for crisp brass/bronze speculars
  const accentMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.78, 1.56) });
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

export function updateRoomShadowBounds(dimensions = {}) {
  lastRoomDims = {
    width: dimensions.width || lastRoomDims.width || 24,
    depth: dimensions.depth || lastRoomDims.depth || 24,
    height: dimensions.height || lastRoomDims.height || 10,
  };
  if (!activeKeyLight || !activeKeyLight.castShadow) return;
  const { width, depth, height } = lastRoomDims;
  const span = Math.min(38, Math.max(12, Math.hypot(width, depth) * 0.45));
  const cam = activeKeyLight.shadow.camera;
  cam.left = -span;
  cam.right = span;
  cam.top = span;
  cam.bottom = -span;
  cam.far = Math.max(80, height + Math.max(width, depth) + 25);
  cam.updateProjectionMatrix();
  markShadowsDirty();
}
