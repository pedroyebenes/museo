import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';
import {
  buildRecessedPortal,
} from './doorAssets.js';

const DOOR_W = 2.1;
const DOOR_H = 3.0;
const RECESS_DEPTH = 1.35;
const BASEBOARD_H = 0.16;
const BASEBOARD_PROUD = 0.045;
const WAINSCOT_H = 1.15;
const CHAIR_RAIL_H = 0.065;
const CHAIR_RAIL_PROUD = 0.05;
const CROWN_H = 0.16;
const CROWN_PROUD = 0.065;
const PLASTER_TILE_W = 1.6;
const PLASTER_TILE_H = 1.6;
const WAINSCOT_TILE_W = 1.6;
const TRAVERTINE_TILE = 2.4;
const MAX_WALL_PANEL_ARC = 0.22;

let lightBeamMat = null;

function getLightBeamMaterial() {
  if (lightBeamMat) return lightBeamMat;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0.0, 'rgba(255, 250, 232, 0.95)');
  g.addColorStop(0.45, 'rgba(255, 248, 224, 0.40)');
  g.addColorStop(1.0, 'rgba(255, 246, 220, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  lightBeamMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.055,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  lightBeamMat.userData.shared = true;
  return lightBeamMat;
}

export function buildRotundaShell(group, opts) {
  const { radius, height, doors, materials } = opts;
  const quality = getQualityProfile();
  const mats = materials;
  const segments = [];
  const triggers = [];

  addFloor(group, radius, mats, quality);
  addFloorInlays(group, radius, mats, quality);
  addClerestoryAndDome(group, radius, height, mats, quality);
  addColumns(group, radius, height, doors, mats, quality, segments);
  const doorControllers = [];
  const doorInteractables = buildCurvedWalls(
    group,
    mats,
    radius,
    height,
    doors,
    segments,
    triggers,
    doorControllers,
  );

  return { segments, triggers, doorInteractables, doorControllers };
}

function addFloor(group, radius, mats, quality) {
  const geo = new THREE.CircleGeometry(radius + 0.1, quality.floorSegments);
  // Scale circle UVs (originally [0, 1] across 2*radius) to world-space meters
  const scale = (radius * 2) / TRAVERTINE_TILE;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) - 0.5) * scale, (uv.getY(i) - 0.5) * scale);
  }
  uv.needsUpdate = true;

  const floor = new THREE.Mesh(geo, mats.floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
}

function addFloorInlays(group, radius, mats, quality) {
  const brassMat = mats.brassMat || mats.trimMat;
  const ringSegs = Math.max(48, quality.torusSegments);
  for (const r of [2.1, 4.7, radius - 2.3]) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r - 0.035, r + 0.035, ringSegs),
      brassMat,
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.004;
    ring.receiveShadow = true;
    group.add(ring);
  }
}

function addClerestoryAndDome(group, radius, height, mats, quality) {
  const stoneMat = mats.limestoneMat;
  const columnMat = mats.columnMat;
  const brassMat = mats.brassMat || mats.trimMat;
  const glassMat = mats.skylightGlassMat;

  const drumH = 2.4;
  const drumBaseY = height;
  const drumTopY = drumBaseY + drumH;
  const drumR = radius - 0.06;

  // Main entablature cornice ring at wall top
  const cornice = new THREE.Mesh(
    new THREE.TorusGeometry(radius - 0.12, 0.14, 12, quality.torusSegments),
    stoneMat,
  );
  cornice.rotation.x = Math.PI / 2;
  cornice.position.y = drumBaseY - 0.02;
  cornice.receiveShadow = true;
  group.add(cornice);

  const brassFrieze = new THREE.Mesh(
    new THREE.TorusGeometry(radius - 0.14, 0.032, 8, quality.torusSegments),
    brassMat,
  );
  brassFrieze.rotation.x = Math.PI / 2;
  brassFrieze.position.y = drumBaseY - 0.16;
  group.add(brassFrieze);

  // Outer opaque limestone drum band (sill + upper header)
  const drumShell = new THREE.Mesh(
    new THREE.CylinderGeometry(drumR + 0.05, drumR + 0.05, drumH, quality.domeWidthSegments, 1, true),
    stoneMat,
  );
  drumShell.material = stoneMat.clone();
  drumShell.material.side = THREE.BackSide;
  drumShell.material.userData = { shared: false };
  drumShell.position.y = drumBaseY + drumH / 2;
  group.add(drumShell);

  // 14 luminous clerestory windows + intervening stone piers
  const BAYS = 14;
  const winW = (2 * Math.PI * drumR) / BAYS * 0.56;
  const winH = 1.55;
  const winY = drumBaseY + drumH * 0.52;

  for (let i = 0; i < BAYS; i++) {
    const angle = (i / BAYS) * Math.PI * 2;
    const rotY = facingYaw(angle);
    const pos = wallPoint(angle, drumR - 0.03, winY);

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), glassMat);
    glass.position.copy(pos);
    glass.rotation.y = rotY;
    group.add(glass);

    // Subtle stone frame around each clerestory window
    const pierAngle = ((i + 0.5) / BAYS) * Math.PI * 2;
    const pierPos = wallPoint(pierAngle, drumR - 0.12, drumBaseY + drumH / 2);
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.38, drumH, 0.24), columnMat);
    pier.position.copy(pierPos);
    pier.rotation.y = facingYaw(pierAngle);
    pier.receiveShadow = true;
    group.add(pier);
  }

  // Upper drum cornice ring
  const upperCornice = new THREE.Mesh(
    new THREE.TorusGeometry(drumR - 0.08, 0.13, 12, quality.torusSegments),
    stoneMat,
  );
  upperCornice.rotation.x = Math.PI / 2;
  upperCornice.position.y = drumTopY;
  group.add(upperCornice);

  // Coffered stone dome with open central oculus
  const domeR = radius * 0.98;
  const domeScaleY = 0.58;
  const oculusTheta = 0.24;

  const domeMat = stoneMat.clone();
  domeMat.side = THREE.BackSide;
  domeMat.userData = { shared: false };

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(
      domeR,
      quality.domeWidthSegments,
      quality.domeHeightSegments,
      0,
      Math.PI * 2,
      oculusTheta,
      Math.PI * 0.5 - oculusTheta,
    ),
    domeMat,
  );
  dome.scale.y = domeScaleY;
  dome.position.y = drumTopY;
  dome.receiveShadow = true;
  group.add(dome);

  // 16 real 3D meridional ribs climbing from drum cornice to oculus collar
  const RIBS = 16;
  const ribGeo = new THREE.TorusGeometry(
    domeR - 0.06,
    0.09,
    8,
    24,
    Math.PI * 0.5 - oculusTheta,
  );
  for (let i = 0; i < RIBS; i++) {
    const a = (i / RIBS) * Math.PI * 2;
    const rib = new THREE.Mesh(ribGeo, columnMat);
    rib.position.y = drumTopY;
    rib.rotation.y = a;
    rib.scale.y = domeScaleY;
    group.add(rib);
  }

  // Horizontal coffer rings inside the dome
  for (const phi of [0.55, 0.92, 1.26]) {
    const ringR = (domeR - 0.06) * Math.sin(phi);
    const ringY = drumTopY + (domeR - 0.06) * Math.cos(phi) * domeScaleY;
    const hRing = new THREE.Mesh(
      new THREE.TorusGeometry(ringR, 0.065, 8, quality.torusSegments),
      stoneMat,
    );
    hRing.rotation.x = Math.PI / 2;
    hRing.position.y = ringY;
    group.add(hRing);
  }

  // Oculus collar + luminous sky cap + subtle volumetric daylight cone
  const oculusR = domeR * Math.sin(oculusTheta);
  const oculusY = drumTopY + domeR * Math.cos(oculusTheta) * domeScaleY;

  const oculusRing = new THREE.Mesh(
    new THREE.TorusGeometry(oculusR, 0.12, 12, 48),
    brassMat,
  );
  oculusRing.rotation.x = Math.PI / 2;
  oculusRing.position.y = oculusY;
  group.add(oculusRing);

  const skyCap = new THREE.Mesh(new THREE.CircleGeometry(oculusR + 0.1, 48), glassMat);
  skyCap.rotation.x = Math.PI / 2;
  skyCap.position.y = oculusY + 0.12;
  group.add(skyCap);

  const beamH = 10.5;
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(oculusR * 0.92, oculusR * 2.5, beamH, 32, 1, true),
    getLightBeamMaterial(),
  );
  beam.position.y = oculusY - beamH / 2;
  group.add(beam);
}

function addColumns(group, radius, height, doors, mats, quality, segments) {
  const n = doors.length;
  if (n === 0) return;

  const colR = radius - 0.95;
  const colH = height - 0.42;
  const shaftMat = mats.columnMat;
  const stoneMat = mats.limestoneMat;
  const brassMat = mats.brassMat || mats.trimMat;
  const segs = quality.columnSegments;
  const sorted = [...doors].sort((a, b) => a.angle - b.angle);

  // Place paired classical marble columns centered on every pier between portals
  for (let i = 0; i < n; i++) {
    const a1 = sorted[i].angle;
    const a2 = sorted[(i + 1) % n].angle + (i === n - 1 ? Math.PI * 2 : 0);
    const span = a2 - a1;
    const mid = a1 + span / 2;
    const pairAngles = span > 0.55 ? [mid - 0.11, mid + 0.11] : [mid];

    for (const angle of pairAngles) {
      const pos = wallPoint(angle, colR, 0);

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.22, 0.76), stoneMat);
      plinth.position.set(pos.x, 0.11, pos.z);
      plinth.rotation.y = facingYaw(angle);
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      group.add(plinth);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.37, 0.14, segs), brassMat);
      base.position.set(pos.x, 0.29, pos.z);
      group.add(base);

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.26, 0.31, colH - 0.46, segs),
        shaftMat,
      );
      shaft.position.set(pos.x, 0.36 + (colH - 0.46) / 2, pos.z);
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      const neckRing = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.022, 8, segs), brassMat);
      neckRing.rotation.x = Math.PI / 2;
      neckRing.position.set(pos.x, colH - 0.12, pos.z);
      group.add(neckRing);

      const capital = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 0.27, 0.2, segs),
        stoneMat,
      );
      capital.position.set(pos.x, colH - 0.02, pos.z);
      capital.castShadow = true;
      group.add(capital);

      const abacus = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.1, 0.84), stoneMat);
      abacus.position.set(pos.x, colH + 0.12, pos.z);
      abacus.rotation.y = facingYaw(angle);
      group.add(abacus);

      // Compact square collision around plinth so player walks cleanly around columns
      const rCol = 0.42;
      segments.push(
        { ax: pos.x - rCol, az: pos.z - rCol, bx: pos.x + rCol, bz: pos.z - rCol },
        { ax: pos.x + rCol, az: pos.z - rCol, bx: pos.x + rCol, bz: pos.z + rCol },
        { ax: pos.x + rCol, az: pos.z + rCol, bx: pos.x - rCol, bz: pos.z + rCol },
        { ax: pos.x - rCol, az: pos.z + rCol, bx: pos.x - rCol, bz: pos.z - rCol },
      );
    }
  }
}

function buildCurvedWalls(group, mats, radius, height, doors, segments, triggers, doorControllers) {
  const sorted = [...doors].sort((a, b) => a.angle - b.angle);
  const n = sorted.length;
  const wallR = radius - 0.05;
  const halfDoor = (DOOR_W / 2) / wallR;
  const doorInteractables = [];

  for (let i = 0; i < n; i++) {
    const door = sorted[i];
    const hitbox = addOrientedDoor(
      group,
      mats,
      door,
      wallR,
      height,
      triggers,
      segments,
      doorControllers,
    );
    if (hitbox) doorInteractables.push(hitbox);

    const next = sorted[(i + 1) % n];
    let arcStart = door.angle + halfDoor;
    let arcEnd = next.angle - halfDoor;
    if (i === n - 1) arcEnd += Math.PI * 2;
    const arcSpan = arcEnd - arcStart;
    if (arcSpan < 0.04) continue;

    const panelCount = Math.max(1, Math.ceil(arcSpan / MAX_WALL_PANEL_ARC));
    const panelArc = arcSpan / panelCount;
    for (let j = 0; j < panelCount; j++) {
      const panelStart = arcStart + j * panelArc;
      const panelEnd = panelStart + panelArc;
      const mid = panelStart + panelArc / 2;
      const panelW = wallR * panelArc;
      const offsetU = (panelStart * wallR) / PLASTER_TILE_W;
      buildWallPanel(group, mats, mid, wallR, panelW, height, offsetU);

      const p1 = wallPoint(panelStart, wallR, 0);
      const p2 = wallPoint(panelEnd, wallR, 0);
      segments.push({ ax: p1.x, az: p1.z, bx: p2.x, bz: p2.z });
    }
  }
  return doorInteractables;
}

function buildWallPanel(group, mats, angle, radius, panelW, height, offsetU = 0) {
  const rotY = facingYaw(angle);
  const normalIn = inwardNormal(angle);
  const center = wallPoint(angle, radius, 0);

  const wainscot = new THREE.Mesh(
    new THREE.PlaneGeometry(panelW, WAINSCOT_H),
    mats.wainscotMat,
  );
  applyWorldUVs(wainscot.geometry, panelW, WAINSCOT_H, WAINSCOT_TILE_W, WAINSCOT_H, offsetU, 0);
  wainscot.position.copy(center);
  wainscot.position.y = WAINSCOT_H / 2;
  wainscot.rotation.y = rotY;
  wainscot.receiveShadow = true;
  group.add(wainscot);

  const upperH = height - WAINSCOT_H;
  const upper = new THREE.Mesh(
    new THREE.PlaneGeometry(panelW, upperH),
    mats.wallMat,
  );
  applyWorldUVs(upper.geometry, panelW, upperH, PLASTER_TILE_W, PLASTER_TILE_H, offsetU, 0);
  upper.position.copy(center);
  upper.position.y = WAINSCOT_H + upperH / 2;
  upper.rotation.y = rotY;
  upper.receiveShadow = true;
  group.add(upper);

  addBar(group, mats.baseboardMat, center, panelW, BASEBOARD_H, BASEBOARD_PROUD, BASEBOARD_H / 2, normalIn, rotY);
  addBar(group, mats.trimMat, center, panelW, CHAIR_RAIL_H, CHAIR_RAIL_PROUD, WAINSCOT_H + CHAIR_RAIL_H / 2, normalIn, rotY);
  addBar(group, mats.limestoneMat, center, panelW, CROWN_H, CROWN_PROUD, height - CROWN_H / 2, normalIn, rotY);
}

function addOrientedDoor(group, mats, door, radius, height, triggers, segments, doorControllers) {
  const {
    angle,
    label,
    subtitle = '',
    arrow,
    destination,
    textColor,
    borderColor,
    signShape,
  } = door;
  const isReturn = destination?.kind === 'hub' || signShape === 'return';
  const rotY = facingYaw(angle);
  const normalIn = inwardNormal(angle);
  const tangent = tangentVector(angle);
  const wallCenter = wallPoint(angle, radius, 0);
  const lintelH = height - DOOR_H;

  const lintel = new THREE.Mesh(
    new THREE.PlaneGeometry(DOOR_W, lintelH),
    mats.wallMat,
  );
  const offsetU = (angle * radius - DOOR_W / 2) / PLASTER_TILE_W;
  applyWorldUVs(lintel.geometry, DOOR_W, lintelH, PLASTER_TILE_W, PLASTER_TILE_H, offsetU, 0);
  lintel.position.copy(wallCenter);
  lintel.position.y = DOOR_H + lintelH / 2;
  lintel.rotation.y = rotY;
  lintel.receiveShadow = true;
  group.add(lintel);

  addBar(group, mats.limestoneMat, wallCenter, DOOR_W, CROWN_H, CROWN_PROUD, height - CROWN_H / 2, normalIn, rotY);

  const portal = buildRecessedPortal(group, {
    position: wallCenter,
    rotationY: rotY,
    width: DOOR_W,
    height: DOOR_H,
    recessDepth: RECESS_DEPTH,
    lintelH,
    arched: true,
    isReturn,
    label,
    subtitle,
    arrow,
    signShape,
    textColor: textColor || '#f5eedc',
    borderColor: borderColor || '#c9a66b',
    materials: mats,
  });
  if (doorControllers && portal?.userData?.doorController) {
    doorControllers.push(portal.userData.doorController);
  }

  // Side collision segments inside the recessed vestibule
  for (const dir of [-1, 1]) {
    const pEntrance = wallCenter.clone().add(tangent.clone().multiplyScalar(dir * (DOOR_W / 2)));
    const pBack = pEntrance.clone().add(normalIn.clone().multiplyScalar(-RECESS_DEPTH));
    segments.push({ ax: pEntrance.x, az: pEntrance.z, bx: pBack.x, bz: pBack.z });
  }

  triggers.push(makeRadialTrigger(wallCenter, normalIn, tangent, destination));

  if (door.doorInfo) {
    const hitbox = new THREE.Mesh(
      new THREE.PlaneGeometry(DOOR_W, DOOR_H),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitbox.position.copy(wallCenter);
    hitbox.position.y = DOOR_H / 2;
    hitbox.position.add(normalIn.clone().multiplyScalar(0.18));
    hitbox.rotation.y = rotY;
    hitbox.userData.door = door.doorInfo;
    hitbox.userData.destination = destination;
    group.add(hitbox);
    return hitbox;
  }
  return null;
}

function addBar(group, material, center, length, barH, proud, yCenter, normalIn, rotY) {
  const bar = new THREE.Mesh(new THREE.BoxGeometry(length, barH, proud), material);
  bar.position.copy(center);
  bar.position.y = yCenter;
  bar.position.add(normalIn.clone().multiplyScalar(proud / 2));
  bar.rotation.y = rotY;
  group.add(bar);
}

function makeRadialTrigger(wallCenter, normalIn, tangent, destination) {
  const halfW = DOOR_W / 2 + 0.05;
  const minDepth = -RECESS_DEPTH + 0.05;
  const maxDepth = 0.25;
  return {
    destination,
    contains(x, z) {
      const dx = x - wallCenter.x;
      const dz = z - wallCenter.z;
      const alongN = dx * normalIn.x + dz * normalIn.z;
      if (alongN < minDepth || alongN > maxDepth) return false;
      const alongT = dx * tangent.x + dz * tangent.z;
      return Math.abs(alongT) <= halfW;
    },
  };
}

function wallPoint(angle, radius, y) {
  return new THREE.Vector3(
    radius * Math.sin(angle),
    y,
    -radius * Math.cos(angle),
  );
}

function inwardNormal(angle) {
  return new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle));
}

function tangentVector(angle) {
  return new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
}

function facingYaw(angle) {
  return Math.atan2(-Math.sin(angle), Math.cos(angle));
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
