import * as THREE from 'three';
import { getRoomYaw, roomToWorld } from './continuous.js';

const FIGURE_HEIGHT_M = 1.75;
const FIGURE_WIDTH_M = 0.64;

/**
 * Optional 1.75 m human silhouette reference placed beside the focused painting
 * so visitors can appreciate real-world scale inside the 3D room.
 */
export function createScaleGuide(scene) {
  let enabled = false;
  let mesh = null;
  let texture = null;
  let geometry = null;
  let material = null;

  function ensureMesh() {
    if (mesh) return mesh;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 700;
    const ctx = c.getContext('2d');

    ctx.clearRect(0, 0, c.width, c.height);
    // Subtle vertical ruler & label
    ctx.strokeStyle = 'rgba(215, 178, 108, 0.72)';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(222, 16);
    ctx.lineTo(222, 690);
    ctx.stroke();
    ctx.setLineDash([]);

    // Silhouette body (1.75 m proportion)
    ctx.fillStyle = 'rgba(205, 168, 100, 0.24)';
    ctx.strokeStyle = 'rgba(235, 204, 142, 0.88)';
    ctx.lineWidth = 5;

    ctx.beginPath();
    ctx.arc(118, 72, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(72, 134);
    ctx.quadraticCurveTo(118, 114, 164, 134);
    ctx.lineTo(180, 326);
    ctx.quadraticCurveTo(176, 344, 160, 344);
    ctx.lineTo(154, 210);
    ctx.lineTo(148, 360);
    ctx.lineTo(158, 686);
    ctx.lineTo(126, 686);
    ctx.lineTo(118, 420);
    ctx.lineTo(110, 686);
    ctx.lineTo(78, 686);
    ctx.lineTo(88, 360);
    ctx.lineTo(82, 210);
    ctx.lineTo(76, 344);
    ctx.quadraticCurveTo(60, 344, 56, 326);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Label badge
    ctx.fillStyle = 'rgba(18, 14, 10, 0.86)';
    ctx.fillRect(46, 346, 144, 42);
    ctx.strokeStyle = 'rgba(215, 178, 108, 0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(46, 346, 144, 42);
    ctx.fillStyle = '#f5eedc';
    ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('1,75 m', 118, 367);

    texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    geometry = new THREE.PlaneGeometry(FIGURE_WIDTH_M, FIGURE_HEIGHT_M);
    geometry.translate(0, FIGURE_HEIGHT_M / 2, 0);
    material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'museum:scale-guide';
    mesh.visible = false;
    mesh.renderOrder = 3;
    scene.add(mesh);
    return mesh;
  }

  function updateForPainting(painting, room) {
    if (!enabled || !painting || !room || room.kind !== 'author') {
      if (mesh) mesh.visible = false;
      return;
    }
    const idx = (room.paintings || []).findIndex((p) => p.id === painting.id);
    const slot = idx >= 0 ? room.slots?.[idx] : null;
    if (!slot) {
      if (mesh) mesh.visible = false;
      return;
    }

    const m = ensureMesh();
    const wCm = painting.dimensions?.width || 120;
    const halfCanvasM = (wCm * 0.01) / 2;
    const sideOffset = halfCanvasM + 0.52;
    const normal = slot.normal.clone().normalize();
    const tangent = new THREE.Vector3(normal.z, 0, -normal.x);
    const maxX = (room.dimensions?.width || 7) / 2 - 0.55;
    const maxZ = (room.dimensions?.depth || 7) / 2 - 0.55;

    let pos = slot.position
      .clone()
      .addScaledVector(normal, 0.28)
      .addScaledVector(tangent, sideOffset);
    pos.y = 0;

    if (Math.abs(pos.x) > maxX || Math.abs(pos.z) > maxZ) {
      pos = slot.position
        .clone()
        .addScaledVector(normal, 0.28)
        .addScaledVector(tangent, -sideOffset);
      pos.y = 0;
    }

    pos.x = Math.max(-maxX, Math.min(maxX, pos.x));
    pos.z = Math.max(-maxZ, Math.min(maxZ, pos.z));

    const world = roomToWorld(room, pos.x, pos.z);
    m.position.set(world.x, pos.y, world.z);
    m.rotation.set(0, slot.rotationY + getRoomYaw(room), 0);
    m.visible = true;
  }

  function setEnabled(next, painting = null, room = null) {
    enabled = Boolean(next);
    if (!enabled) {
      if (mesh) mesh.visible = false;
      return false;
    }
    updateForPainting(painting, room);
    return true;
  }

  function toggle(painting = null, room = null) {
    return setEnabled(!enabled, painting, room);
  }

  function isEnabled() {
    return enabled;
  }

  function dispose() {
    if (mesh) {
      scene.remove(mesh);
      mesh = null;
    }
    geometry?.dispose();
    material?.dispose();
    texture?.dispose();
    geometry = null;
    material = null;
    texture = null;
  }

  return {
    isEnabled,
    setEnabled,
    toggle,
    updateForPainting,
    dispose,
  };
}
