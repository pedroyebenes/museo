import * as THREE from 'three';
import { buildRotundaShell } from './rotunda.js';
import { freezeStaticRoom } from './architecture.js';
import { getHubMaterials, getReadableHashTextColor } from './materials.js';
import { createArmillaryCenterpiece, addLecterns } from './museumProps.js';

const HEIGHT = 6.8;
const RADIUS = 13.5;
const PLAYER_Y = 1.6;
const SPAWN_OFFSET = 3.2;

export function buildHub(scene, config) {
  const { id, items } = normalizeConfig(config);
  const group = new THREE.Group();
  group.name = `room:${id}`;

  const layout = computeDoorLayout(items.length);
  const doors = layout.map((slot, i) => ({
    angle: slot.angle,
    label: items[i].label,
    subtitle: items[i].subtitle || '',
    arrow: items[i].arrow,
    signShape: items[i].signShape,
    textColor:
      items[i].textColor ||
      (items[i].colorKey ? getReadableHashTextColor(items[i].colorKey) : '#f5eedc'),
    borderColor:
      items[i].borderColor ||
      (items[i].colorKey ? getReadableHashTextColor(items[i].colorKey) : '#c9a66b'),
    destination: items[i].destination,
    doorInfo: items[i].doorInfo ?? null,
  }));

  const materials = getHubMaterials();

  const { floorMesh, segments, triggers, doorInteractables, doorControllers } = buildRotundaShell(group, {
    radius: RADIUS,
    height: HEIGHT,
    doors,
    materials,
  });

  const centerpiece = createArmillaryCenterpiece({ materials });
  group.add(centerpiece.group);

  addLecterns(group, [{ x: 1.55, z: 7.6, yaw: -0.22 }]);

  freezeStaticRoom(group, doorControllers);
  scene.add(group);

  const spawnFromItem = {};
  layout.forEach((slot, i) => {
    spawnFromItem[items[i].id] = computeDoorSpawn(slot);
  });

  return {
    group,
    floorMesh,
    slots: [],
    segments,
    triggers,
    doorInteractables,
    doorControllers,
    animatedTargets: centerpiece.animatedTargets,
    dimensions: { width: RADIUS * 2, depth: RADIUS * 2, height: HEIGHT + 6.5, ceilingHeight: HEIGHT + 1.8 },
    author: null,
    kind: 'hub',
    spawn: {
      initial: {
        position: new THREE.Vector3(0, PLAYER_Y, RADIUS - 3.6),
        yaw: 0,
      },
      ...Object.fromEntries(
        Object.entries(spawnFromItem).map(([itemId, s]) => [`from:${itemId}`, s]),
      ),
    },
  };
}

function normalizeConfig(config) {
  return {
    id: config.id || 'hub',
    items: config.items || [],
  };
}

function computeDoorLayout(n) {
  const layout = [];
  for (let i = 0; i < n; i++) {
    layout.push({ angle: (i / n) * Math.PI * 2 });
  }
  return layout;
}

function computeDoorSpawn(slot) {
  const { angle } = slot;
  const normalIn = new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle));
  const wallPos = new THREE.Vector3(
    RADIUS * Math.sin(angle),
    PLAYER_Y,
    -RADIUS * Math.cos(angle),
  );
  return {
    position: wallPos.clone().add(normalIn.multiplyScalar(SPAWN_OFFSET)),
    yaw: Math.atan2(-normalIn.x, -normalIn.z),
  };
}
