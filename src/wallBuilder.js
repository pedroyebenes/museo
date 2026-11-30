import * as THREE from 'three';
import { getSharedMaterials } from './materials.js';
import { buildRecessedPortal } from './doorAssets.js';

const DOOR_W = 1.85;
const DOOR_H = 2.7;
const RECESS_DEPTH = 1.2;

const BASEBOARD_H = 0.15;
const BASEBOARD_PROUD = 0.04;
const WAINSCOT_H = 1.08;
const CHAIR_RAIL_H = 0.06;
const CHAIR_RAIL_PROUD = 0.045;
const CROWN_H = 0.15;
const CROWN_PROUD = 0.06;

const PLASTER_TILE_W = 1.6;
const PLASTER_TILE_H = 1.6;
const WAINSCOT_TILE_W = 1.6;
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

  // Herringbone oak parquet floor mapped in true world meters
  const floorGeo = new THREE.PlaneGeometry(width, depth);
  applyWorldUVs(floorGeo, width, depth, PARQUET_TILE, PARQUET_TILE);
  const floor = new THREE.Mesh(floorGeo, mats.floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  if (skylightCeiling) {
    addSkylightCeiling(group, width, depth, height, mats);
  } else {
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      mats.ceilMat,
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = height;
    group.add(ceiling);
  }

  const segments = [];
  const triggers = [];
  const doorInteractables = [];
  const doorControllers = [];

  for (const wallSpec of walls) {
    buildWall(
      group,
      wallSpec,
      { width, depth, height },
      mats,
      segments,
      triggers,
      doorInteractables,
      doorControllers,
    );
  }

  return { floorMesh: floor, segments, triggers, doorInteractables, doorControllers };
}

function buildWall(
  group,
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
    const offsetU = (span.from + length / 2) / PLASTER_TILE_W;
    buildPanel(
      group,
      mats,
      axis,
      fixed,
      centerAlong,
      panelW,
      height,
      rotY,
      normalIn,
      offsetU,
    );
    addCollisionSegment(segments, axis, fixed, span.from, span.to);
  }

  for (const d of sortedDoors) {
    const isReturn = d.destination?.kind === 'hub' || d.destination?.kind === 'category' || d.signShape === 'return';
    addLintel(group, mats, d, axis, fixed, height, rotY, length);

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
        new THREE.MeshBasicMaterial({ visible: false }),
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

  addCrownMoulding(group, mats, axis, fixed, length, height, normalIn);
}

function buildPanel(
  group,
  mats,
  axis,
  fixed,
  centerAlong,
  panelW,
  height,
  rotY,
  normalIn,
  offsetU = 0,
) {
  const wainscotGeo = new THREE.PlaneGeometry(panelW, WAINSCOT_H);
  applyWorldUVs(wainscotGeo, panelW, WAINSCOT_H, WAINSCOT_TILE_W, WAINSCOT_H, offsetU, 0);
  const wainscot = new THREE.Mesh(wainscotGeo, mats.wainscotMat);
  wainscot.position.copy(placeAlong(axis, fixed, centerAlong, WAINSCOT_H / 2));
  wainscot.rotation.y = rotY;
  wainscot.receiveShadow = true;
  group.add(wainscot);

  const upperH = height - WAINSCOT_H;
  const upperGeo = new THREE.PlaneGeometry(panelW, upperH);
  applyWorldUVs(upperGeo, panelW, upperH, PLASTER_TILE_W, PLASTER_TILE_H, offsetU, 0);
  const upper = new THREE.Mesh(upperGeo, mats.wallMat);
  upper.position.copy(placeAlong(axis, fixed, centerAlong, WAINSCOT_H + upperH / 2));
  upper.rotation.y = rotY;
  upper.receiveShadow = true;
  group.add(upper);

  addProudBar(
    group,
    mats.baseboardMat,
    axis,
    fixed,
    centerAlong,
    panelW,
    BASEBOARD_H,
    BASEBOARD_PROUD,
    BASEBOARD_H / 2,
    normalIn,
  );

  addProudBar(
    group,
    mats.trimMat,
    axis,
    fixed,
    centerAlong,
    panelW,
    CHAIR_RAIL_H,
    CHAIR_RAIL_PROUD,
    WAINSCOT_H + CHAIR_RAIL_H / 2,
    normalIn,
  );
}

function addLintel(group, mats, door, axis, fixed, height, rotY, length) {
  const lintelH = height - DOOR_H;
  const geo = new THREE.PlaneGeometry(DOOR_W, lintelH);
  const offsetU = (door.position - DOOR_W / 2 + length / 2) / PLASTER_TILE_W;
  applyWorldUVs(geo, DOOR_W, lintelH, PLASTER_TILE_W, PLASTER_TILE_H, offsetU, 0);
  const lintel = new THREE.Mesh(geo, mats.wallMat);
  lintel.position.copy(placeAlong(axis, fixed, door.position, DOOR_H + lintelH / 2));
  lintel.rotation.y = rotY;
  lintel.receiveShadow = true;
  group.add(lintel);
}

/**
 * Fully enclosed coffered ceiling with a recessed central laylight skylight well.
 * Zero open void gaps around corners or edges.
 */
function addSkylightCeiling(group, width, depth, height, mats) {
  const ceilMat = mats.ceilMat;
  const stoneMat = mats.limestoneMat;
  const bronzeMat = mats.darkBronzeMat;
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
  group.add(northCeil);

  const southCeil = new THREE.Mesh(new THREE.PlaneGeometry(width, marginZ), ceilMat);
  southCeil.rotation.x = Math.PI / 2;
  southCeil.position.set(0, height, (wellD + marginZ) / 2);
  group.add(southCeil);

  const westCeil = new THREE.Mesh(new THREE.PlaneGeometry(marginX, wellD), ceilMat);
  westCeil.rotation.x = Math.PI / 2;
  westCeil.position.set(-(wellW + marginX) / 2, height, 0);
  group.add(westCeil);

  const eastCeil = new THREE.Mesh(new THREE.PlaneGeometry(marginX, wellD), ceilMat);
  eastCeil.rotation.x = Math.PI / 2;
  eastCeil.position.set((wellW + marginX) / 2, height, 0);
  group.add(eastCeil);

  // Recessed light-well coffer walls rising upward (+wellH)
  const wellNorth = new THREE.Mesh(new THREE.PlaneGeometry(wellW, wellH), stoneMat);
  wellNorth.position.set(0, height + wellH / 2, -wellD / 2);
  group.add(wellNorth);

  const wellSouth = new THREE.Mesh(new THREE.PlaneGeometry(wellW, wellH), stoneMat);
  wellSouth.rotation.y = Math.PI;
  wellSouth.position.set(0, height + wellH / 2, wellD / 2);
  group.add(wellSouth);

  const wellWest = new THREE.Mesh(new THREE.PlaneGeometry(wellD, wellH), stoneMat);
  wellWest.rotation.y = Math.PI / 2;
  wellWest.position.set(-wellW / 2, height + wellH / 2, 0);
  group.add(wellWest);

  const wellEast = new THREE.Mesh(new THREE.PlaneGeometry(wellD, wellH), stoneMat);
  wellEast.rotation.y = -Math.PI / 2;
  wellEast.position.set(wellW / 2, height + wellH / 2, 0);
  group.add(wellEast);

  // Molded perimeter collar framing the skylight opening
  const frameThick = 0.14;
  const frameH = 0.09;
  for (const sz of [-1, 1]) {
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(wellW + frameThick * 2, frameH, frameThick),
      stoneMat,
    );
    bar.position.set(0, height - frameH / 2, sz * (wellD / 2 + frameThick / 2));
    group.add(bar);
  }
  for (const sx of [-1, 1]) {
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(frameThick, frameH, wellD),
      stoneMat,
    );
    bar.position.set(sx * (wellW / 2 + frameThick / 2), height - frameH / 2, 0);
    group.add(bar);
  }

  // Luminous opal laylight glass topping the recessed well
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(wellW, wellD), glassMat);
  glass.rotation.x = Math.PI / 2;
  glass.position.y = height + wellH;
  group.add(glass);

  // Dark bronze skylight grid mullions
  const nx = Math.max(2, Math.round(wellW / 1.8));
  const nz = Math.max(2, Math.round(wellD / 1.8));
  for (let i = 1; i < nx; i++) {
    const mx = -wellW / 2 + (i / nx) * wellW;
    const mul = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, wellD), bronzeMat);
    mul.position.set(mx, height + wellH - 0.02, 0);
    group.add(mul);
  }
  for (let j = 1; j < nz; j++) {
    const mz = -wellD / 2 + (j / nz) * wellD;
    const mul = new THREE.Mesh(new THREE.BoxGeometry(wellW, 0.05, 0.04), bronzeMat);
    mul.position.set(0, height + wellH - 0.02, mz);
    group.add(mul);
  }
}

function addCrownMoulding(group, mats, axis, fixed, length, height, normalIn) {
  addProudBar(
    group,
    mats.limestoneMat,
    axis,
    fixed,
    0,
    length,
    CROWN_H,
    CROWN_PROUD,
    height - CROWN_H / 2,
    normalIn,
  );
  addProudBar(
    group,
    mats.trimMat,
    axis,
    fixed,
    0,
    length,
    0.032,
    CROWN_PROUD + 0.01,
    height - CROWN_H - 0.016,
    normalIn,
  );
}

function addProudBar(
  group,
  material,
  axis,
  fixed,
  centerAlong,
  length,
  barH,
  proud,
  yCenter,
  normalIn,
) {
  let geo;
  let mesh;
  if (axis === 'x') {
    geo = new THREE.BoxGeometry(length, barH, proud);
    mesh = new THREE.Mesh(geo, material);
    mesh.position.set(centerAlong, yCenter, fixed + (normalIn.z * proud) / 2);
  } else {
    geo = new THREE.BoxGeometry(proud, barH, length);
    mesh = new THREE.Mesh(geo, material);
    mesh.position.set(fixed + (normalIn.x * proud) / 2, yCenter, centerAlong);
  }
  mesh.receiveShadow = true;
  group.add(mesh);
}

function applyWorldUVs(geo, worldW, worldH, tileW, tileH, offsetU = 0, offsetV = 0) {
  const sX = worldW / tileW;
  const sY = worldH / tileH;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * sX + offsetU, uv.getY(i) * sY + offsetV);
  }
  uv.needsUpdate = true;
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
