import { addWallBay, plaster, addCornice, addGlazing, addLaylightSurround, batchArchitecture, addRectangularFloor, getHiddenHitboxMaterial } from './architecture.js';
import * as THREE from 'three';
import { getSharedMaterials } from './materials.js';
import { buildRecessedPortal, batchDoorLeaves } from './doorAssets.js';

const DOOR_W = 1.85;
const DOOR_H = 2.7;
const RECESS_DEPTH = 1.2;

const WAINSCOT_H = 1.08;

const PLASTER_TILE_W = 1.6;
const PARQUET_TILE = 1.6;

export const DOOR_WIDTH = DOOR_W;
export const DOOR_HEIGHT = DOOR_H;

export function buildRoomShell(group, opts) {
  const {
    width,
    depth,
    height,
    walls,
    materials = getSharedMaterials(),
    skylightCeiling = true,
  } = opts;
  const mats = materials;

  const staticArch = new THREE.Group();
  staticArch.name = 'static-arch';
  group.add(staticArch);

  const tile = mats.categoryPalette?.useStoneAuthorFloor ? 2.4 : PARQUET_TILE;
  const floor = addRectangularFloor(group, mats, width, depth, tile);

  if (skylightCeiling) {
    addSkylightCeiling(group, staticArch, width, depth, height, mats);
  } else {
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      mats.ceilMat,
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = height;
    staticArch.add(ceiling);
  }

  const segments = [];
  const triggers = [];
  const doorInteractables = [];
  const doorControllers = [];

  for (const wallSpec of walls) {
    buildWall(
      group,
      staticArch,
      wallSpec,
      { width, depth, height },
      mats,
      segments,
      triggers,
      doorInteractables,
      doorControllers,
    );
  }

  batchArchitecture(group);
  batchDoorLeaves(group, doorControllers);
  return { floorMesh: floor, segments, triggers, doorInteractables, doorControllers };
}

function buildWall(
  group,
  staticArch,
  wallSpec,
  dims,
  mats,
  segments,
  triggers,
  doorInteractables,
  doorControllers,
) {
  const { side, doors = [] } = wallSpec;
  const { width, depth, height } = dims;
  const cfg = wallGeometry(side, width, depth);
  const { axis, fixed, length, rotY, normalIn } = cfg;

  const sortedDoors = [...doors].sort((a, b) => a.position - b.position);

  let cursor = -length / 2;
  const spans = [];
  for (const d of sortedDoors) {
    const dl = d.position - DOOR_W / 2;
    const dr = d.position + DOOR_W / 2;
    if (dl > cursor + 0.01) spans.push({ from: cursor, to: dl });
    cursor = dr;
  }
  if (cursor < length / 2 - 0.01) spans.push({ from: cursor, to: length / 2 });

  for (const span of spans) {
    const panelW = span.to - span.from;
    const centerAlong = (span.to + span.from) / 2;
    const reversed = side === 'S' || side === 'W';
    const offsetU = (length / 2 + (reversed ? -span.to : span.from)) / PLASTER_TILE_W;
    addWallBay(group, mats, placeAlong(axis, fixed, centerAlong, 0),
      rotY, panelW, height, WAINSCOT_H, offsetU, doors.length ? .32 : .1);
    addCollisionSegment(segments, axis, fixed, span.from, span.to);
  }

  for (const d of sortedDoors) {
    const isReturn = d.destination?.kind === 'hub' || d.destination?.kind === 'category' || d.signShape === 'return';
    addLintel(staticArch, mats, d, axis, fixed, height, rotY, length);

    const doorCenter = placeAlong(axis, fixed, d.position, 0);
    const portal = buildRecessedPortal(group, {
      position: doorCenter,
      rotationY: rotY,
      width: DOOR_W,
      height: DOOR_H,
      recessDepth: RECESS_DEPTH,
      lintelH: height - DOOR_H,
      arched: false,
      isReturn,
      label: d.label,
      subtitle: d.subtitle || '',
      arrow: d.arrow,
      signShape: d.signShape || (isReturn ? 'return' : 'standard'),
      textColor: d.textColor || '#f5eedc',
      borderColor: d.borderColor || '#c9a66b',
      materials: mats,
    });
    if (doorControllers && portal?.userData?.doorController) {
      doorControllers.push(portal.userData.doorController);
    }

    addVestibuleColliders(segments, axis, fixed, d.position, normalIn);
    triggers.push(makeTrigger(d, axis, fixed, normalIn));

    if (d.doorInfo && doorInteractables) {
      const center = placeAlong(axis, fixed, d.position, DOOR_H / 2);
      const hitbox = new THREE.Mesh(
        new THREE.PlaneGeometry(DOOR_W, DOOR_H),
        getHiddenHitboxMaterial(),
      );
      hitbox.position.copy(center);
      hitbox.position.add(normalIn.clone().multiplyScalar(0.18));
      hitbox.rotation.y = rotY;
      hitbox.userData.door = d.doorInfo;
      hitbox.userData.destination = d.destination;
      group.add(hitbox);
      doorInteractables.push(hitbox);
    }
  }

  addCornice(group, mats, placeAlong(axis, fixed, 0, 0), rotY, length, height);
}

function addLintel(group, mats, door, axis, fixed, height, rotY, length) {
  const lintelH = height - DOOR_H;
  const reversed = rotY === Math.PI || rotY === Math.PI / 2;
  const offsetU = ((reversed ? -door.position : door.position) - DOOR_W / 2 + length / 2) / PLASTER_TILE_W;
  const geo = plaster(DOOR_W, DOOR_H, height, WAINSCOT_H, offsetU);
  const lintel = new THREE.Mesh(geo, mats.plasterMat || mats.wallMat);
  lintel.position.copy(placeAlong(axis, fixed, door.position, DOOR_H + lintelH / 2));
  lintel.rotation.y = rotY;
  lintel.receiveShadow = true;
  group.add(lintel);
}

/**
 * Fully enclosed coffered ceiling with a recessed central laylight skylight well.
 * Zero open void gaps around corners or edges.
 */
function addSkylightCeiling(group, staticArch, width, depth, height, mats) {
  const ceilMat = mats.ceilMat;
  const stoneMat = mats.limestoneMat;
  const glassMat = mats.skylightGlassMat;

  const wellW = Math.max(2.2, Math.min(width - 2.6, width * 0.56));
  const wellD = Math.max(2.2, Math.min(depth - 2.6, depth * 0.56));
  const marginX = (width - wellW) / 2;
  const marginZ = (depth - wellD) / 2;
  const wellH = 0.58;

  // 4 solid ceiling panels closing the entire perimeter cleanly around the skylight
  const northCeil = new THREE.Mesh(new THREE.PlaneGeometry(width, marginZ), ceilMat);
  northCeil.rotation.x = Math.PI / 2;
  northCeil.position.set(0, height, -(wellD + marginZ) / 2);
  staticArch.add(northCeil);

  const southCeil = new THREE.Mesh(new THREE.PlaneGeometry(width, marginZ), ceilMat);
  southCeil.rotation.x = Math.PI / 2;
  southCeil.position.set(0, height, (wellD + marginZ) / 2);
  staticArch.add(southCeil);

  const westCeil = new THREE.Mesh(new THREE.PlaneGeometry(marginX, wellD), ceilMat);
  westCeil.rotation.x = Math.PI / 2;
  westCeil.position.set(-(wellW + marginX) / 2, height, 0);
  staticArch.add(westCeil);

  const eastCeil = new THREE.Mesh(new THREE.PlaneGeometry(marginX, wellD), ceilMat);
  eastCeil.rotation.x = Math.PI / 2;
  eastCeil.position.set((wellW + marginX) / 2, height, 0);
  staticArch.add(eastCeil);

  // Recessed light-well coffer walls rising upward (+wellH)
  const wellNorth = new THREE.Mesh(new THREE.PlaneGeometry(wellW, wellH), stoneMat);
  wellNorth.position.set(0, height + wellH / 2, -wellD / 2);
  staticArch.add(wellNorth);

  const wellSouth = new THREE.Mesh(new THREE.PlaneGeometry(wellW, wellH), stoneMat);
  wellSouth.rotation.y = Math.PI;
  wellSouth.position.set(0, height + wellH / 2, wellD / 2);
  staticArch.add(wellSouth);

  const wellWest = new THREE.Mesh(new THREE.PlaneGeometry(wellD, wellH), stoneMat);
  wellWest.rotation.y = Math.PI / 2;
  wellWest.position.set(-wellW / 2, height + wellH / 2, 0);
  staticArch.add(wellWest);

  const wellEast = new THREE.Mesh(new THREE.PlaneGeometry(wellD, wellH), stoneMat);
  wellEast.rotation.y = -Math.PI / 2;
  wellEast.position.set(wellW / 2, height + wellH / 2, 0);
  staticArch.add(wellEast);

  addLaylightSurround(group, mats, width, depth, wellW, wellD, height);

  // Luminous opal laylight glass topping the recessed well
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(wellW, wellD), glassMat);
  glass.rotation.x = Math.PI / 2;
  glass.position.y = height + wellH;
  staticArch.add(glass);

  addGlazing(group, mats, wellW, wellD, height + wellH,
    Math.max(2, Math.round(wellW / 1.8)), Math.max(2, Math.round(wellD / 1.8)));
}

function wallGeometry(side, width, depth) {
  switch (side) {
    case 'N':
      return {
        axis: 'x',
        fixed: -depth / 2,
        length: width,
        rotY: 0,
        normalIn: new THREE.Vector3(0, 0, 1),
      };
    case 'S':
      return {
        axis: 'x',
        fixed: depth / 2,
        length: width,
        rotY: Math.PI,
        normalIn: new THREE.Vector3(0, 0, -1),
      };
    case 'E':
      return {
        axis: 'z',
        fixed: width / 2,
        length: depth,
        rotY: -Math.PI / 2,
        normalIn: new THREE.Vector3(-1, 0, 0),
      };
    case 'W':
      return {
        axis: 'z',
        fixed: -width / 2,
        length: depth,
        rotY: Math.PI / 2,
        normalIn: new THREE.Vector3(1, 0, 0),
      };
    default:
      throw new Error(`Unknown wall side: ${side}`);
  }
}

function placeAlong(axis, fixed, along, y) {
  if (axis === 'x') return new THREE.Vector3(along, y, fixed);
  return new THREE.Vector3(fixed, y, along);
}

function addCollisionSegment(segments, axis, fixed, from, to) {
  if (axis === 'x') {
    segments.push({ ax: from, az: fixed, bx: to, bz: fixed });
  } else {
    segments.push({ ax: fixed, az: from, bx: fixed, bz: to });
  }
}

function addVestibuleColliders(segments, axis, fixed, doorPos, normalIn) {
  for (const dir of [-1, 1]) {
    const sidePos = doorPos + dir * (DOOR_W / 2);
    if (axis === 'x') {
      segments.push({
        ax: sidePos,
        az: fixed,
        bx: sidePos,
        bz: fixed - normalIn.z * RECESS_DEPTH,
      });
    } else {
      segments.push({
        ax: fixed,
        az: sidePos,
        bx: fixed - normalIn.x * RECESS_DEPTH,
        bz: sidePos,
      });
    }
  }
}

function makeTrigger(door, axis, fixed, normalIn) {
  const inward = 0.25;
  const outward = -RECESS_DEPTH + 0.05;
  if (axis === 'x') {
    const z1 = fixed + normalIn.z * inward;
    const z2 = fixed + normalIn.z * outward;
    return {
      minX: door.position - DOOR_W / 2 - 0.05,
      maxX: door.position + DOOR_W / 2 + 0.05,
      minZ: Math.min(z1, z2),
      maxZ: Math.max(z1, z2),
      destination: door.destination,
    };
  }
  const x1 = fixed + normalIn.x * inward;
  const x2 = fixed + normalIn.x * outward;
  return {
    minX: Math.min(x1, x2),
    maxX: Math.max(x1, x2),
    minZ: door.position - DOOR_W / 2 - 0.05,
    maxZ: door.position + DOOR_W / 2 + 0.05,
    destination: door.destination,
  };
}
