import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';

let activeKeyLight = null;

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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.maxPixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.appendChild(renderer.domElement);

  const hemi = new THREE.HemisphereLight(0xfffbf4, 0xb8a690, 0.92);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff6e6, 0.85);
  keyLight.position.set(10, 22, 12);
  if (quality.shadows) {
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.03;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 90;
  }
  scene.add(keyLight);
  scene.add(keyLight.target);
  activeKeyLight = keyLight;

  const fillLight = new THREE.DirectionalLight(0xeef3fa, 0.25);
  fillLight.position.set(-10, 12, -12);
  fillLight.castShadow = false;
  scene.add(fillLight);

  updateRoomShadowBounds({ width: 27, depth: 27, height: 12 });

  return { scene, camera, renderer, quality, updateRoomShadowBounds };
}

export function updateRoomShadowBounds(dimensions = {}) {
  if (!activeKeyLight || !activeKeyLight.castShadow) return;
  const width = dimensions.width || 24;
  const depth = dimensions.depth || 24;
  const height = dimensions.height || 10;
  const span = Math.min(38, Math.max(12, Math.hypot(width, depth) * 0.45));
  const cam = activeKeyLight.shadow.camera;
  cam.left = -span;
  cam.right = span;
  cam.top = span;
  cam.bottom = -span;
  cam.far = Math.max(80, height + Math.max(width, depth) + 25);
  cam.updateProjectionMatrix();
}
