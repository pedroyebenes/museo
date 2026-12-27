import * as THREE from 'three';
import { WALL_INSET, buildRotundaShell } from './rotunda.js';
import { LOBBY_LENGTH } from './continuous.js';
import { freezeStaticRoom } from './architecture.js';
import { getHubMaterials, getReadableHashTextColor } from './materials.js';
import { createArmillaryCenterpiece, addLecterns } from './museumProps.js';

const HEIGHT = 6.8;
const RADIUS = 13.5;
const WALL_RADIUS = RADIUS - WALL_INSET;
const PLAYER_Y = 1.6;
const SPAWN_OFFSET = 3.2;

/** A generator, so that it can be built over several frames while the visitor walks. */
export function* buildHub(config) {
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

  const {
    floorMesh,
    floorReflection,
    segments,
    doorInteractables,
    doorControllers,
  } = yield* buildRotundaShell(group, {
    radius: RADIUS,
    height: HEIGHT,
    doors,
    materials,
  });

  const centerpiece = createArmillaryCenterpiece({ materials });
  group.add(centerpiece.group);

  addLecterns(group, [{ x: 1.55, z: 7.6, yaw: -0.22 }]);

  yield;
  freezeStaticRoom(group, doorControllers);

  const spawnFromItem = {};
  layout.forEach((slot, i) => {
    spawnFromItem[items[i].id] = computeDoorSpawn(slot);
  });

  return {
    group,
    floorMesh,
    floorReflection,
    // The barrier around the armillary sphere, which walks on their own go round.
    obstacleRadius: 2.4,
    slots: [],
    segments,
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

/** Where the portal of a wing is, whether or not the atrium has been built. */
export function getWingPortal(index, count) {
  const { angle } = computeDoorLayout(count)[index];
  return {
    position: { x: WALL_RADIUS * Math.sin(angle), z: -WALL_RADIUS * Math.cos(angle) },
    normalX: -Math.sin(angle),
    normalZ: Math.cos(angle),
    passageLength: LOBBY_LENGTH,
  };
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
