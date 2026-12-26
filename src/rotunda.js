import { addWallBay, plaster, TrimBatch, cofferedSurface, batchArchitecture, getHiddenHitboxMaterial } from './architecture.js';
import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';
import {
  buildRecessedPortal,
  batchDoorLeaves,
} from './doorAssets.js';
import { addSconces, addVelvetBarrier, addPlanters } from './museumProps.js';
import { mountInstancedModels } from './modelLoader.js';

const DOOR_W = 2.1;
const DOOR_H = 3.0;
const RECESS_DEPTH = 1.35;
const WAINSCOT_H = 1.15;
const PLASTER_TILE_W = 1.6;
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

  const floorMesh = addFloor(group, radius, mats, quality);
  addFloorInlays(group, radius, mats, quality);
  const staticArch = new THREE.Group();
  staticArch.name = 'static-arch';
  group.add(staticArch);

  const posts = Array.from({ length: 10 }, (_, i) => {
    const a = i * Math.PI / 5;
    return [1.93 * Math.cos(a), 1.93 * Math.sin(a)];
  });
  addVelvetBarrier(group, posts, mats, true);
  addClerestoryAndDome(group, staticArch, radius, height, mats, quality);
  addColumns(group, radius, height, doors, mats, quality);
  addRotundaPlanters(group, radius, doors);
  const doorControllers = [];
  const sconceSpecs = [];
  const doorInteractables = buildCurvedWalls(
    group,
    staticArch,
    mats,
    radius,
    height,
    doors,
    segments,
    triggers,
    doorControllers,
    sconceSpecs,
  );
  addSconces(group, sconceSpecs);

  batchArchitecture(group);
  batchDoorLeaves(group, doorControllers);
  return { floorMesh, segments, triggers, doorInteractables, doorControllers };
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
  return floor;
}

function addFloorInlays(group, radius, mats, quality) {
  const ringSegs = Math.max(36, quality.torusSegments);
  const border = new TrimBatch();
  const metal = mats.brassMat;
  const stone = mats.columnMat.clone();
  stone.userData = { shared: false };
  stone.color.lerp(mats.baseboardMat.color, .85);
  border.add(metal, new THREE.RingGeometry(2.1, 2.145, ringSegs));
  for (const radiusOfBand of [4.76, radius - 2.39]) {
    const r = radiusOfBand;
    border.add(stone, new THREE.RingGeometry(r - .128, r + .128, ringSegs));
    for (const side of [-1, 1]) {
      const edge = r + .145 * side;
      border.add(metal, new THREE.RingGeometry(edge - .017, edge + .017, ringSegs));
    }
    const count = r < 5 ? 24 : 48;
    for (let i = 0; i < count; i++) {
      const a = i * Math.PI * 2 / count;
      border.box(metal, .128, .128, .003, r * Math.cos(a), r * Math.sin(a), .001, a + Math.PI / 4);
    }
  }
  const inlays = border.finish(group, 'marble-inlays');
  inlays.rotation.x = -Math.PI / 2;
  inlays.position.y = .004;
}

function addClerestoryAndDome(group, staticArch, radius, height, mats, quality) {
  const stoneMat = mats.limestoneMat;
  const columnMat = mats.columnMat;
  const brassMat = mats.brassMat || mats.trimMat;
  const glassMat = mats.skylightGlassMat;

  const drumH = 2.4;
  const drumBaseY = height;
  const drumTopY = drumBaseY + drumH;
  const drumR = radius - 0.06;

  // Annular entablature seated on the abaci, spanning all the way to the wall.
  const beamTrim = new TrimBatch();
  for (const [r, h, y, mat] of [
    [radius - 1.41, .072, -.204, stoneMat], [radius - 1.37, .112, -.112, columnMat],
    [radius - 1.408, .029, -.069, brassMat], [radius - 1.46, .092, -.009, stoneMat],
    [radius - 1.53, .048, .06, columnMat],
  ]) {
    const section = [[r, y - h / 2], [radius + .08, y - h / 2],
      [radius + .08, y + h / 2], [r, y + h / 2], [r, y - h / 2]];
    beamTrim.add(mat, new THREE.LatheGeometry(section.map(([x, y]) => new THREE.Vector2(x, y)),
      quality.torusSegments));
  }
  beamTrim.finish(group, 'entablature', new THREE.Vector3(0, height, 0));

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
    const pos = wallPoint(angle, drumR - .21, winY);
    const window = new TrimBatch();
    window.add(glassMat, new THREE.PlaneGeometry(winW, winH));
    window.frame(columnMat, winW, winH, .131, .13, 0, 0, -.014);
    window.frame(brassMat, winW - .13, winH - .13, .033, .04, 0, 0, -.003, true);
    for (const x of [-.25, 0, .25]) {
      window.box(mats.darkBronzeMat, .035, winH, .055, winW * x, 0, .023);
    }
    window.box(mats.darkBronzeMat, winW, .036, .043, 0, winH * .15, .024);
    window.box(stoneMat, winW + .42, .11, .37, 0, -winH / 2 - .135, -.02);
    window.finish(group, 'clerestory', pos, rotY);

    const pierAngle = ((i + 0.5) / BAYS) * Math.PI * 2;
    const pierPos = wallPoint(pierAngle, drumR - 0.12, drumBaseY + drumH / 2);
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.38, drumH, 0.24), columnMat);
    pier.position.copy(pierPos);
    pier.rotation.y = facingYaw(pierAngle);
    pier.receiveShadow = true;
    staticArch.add(pier);
  }

  // Upper drum cornice ring
  const upperCornice = new THREE.Mesh(
    new THREE.TorusGeometry(drumR - 0.08, 0.13, 12, quality.torusSegments),
    stoneMat,
  );
  upperCornice.rotation.x = Math.PI / 2;
  upperCornice.position.y = drumTopY;
  staticArch.add(upperCornice);

  // Coffered stone dome with open central oculus
  const domeR = radius * 0.98;
  const domeScaleY = 0.58;
  const oculusTheta = 0.24;

  const domeMat = mats.ceilMat.clone();
  domeMat.userData = { shared: false };
  domeMat.vertexColors = true;
  const RIBS = 16;
  const meridians = Array.from({ length: RIBS + 1 }, (_, i) => i * Math.PI * 2 / RIBS);
  const parallels = [oculusTheta, .55, .92, 1.26, Math.PI / 2];
  const shell = cofferedSurface(meridians, parallels, (a, phi, recess) => {
    const r = (domeR + recess) * Math.sin(phi);
    return [r * Math.cos(a), (domeR * domeScaleY + recess) * Math.cos(phi), -r * Math.sin(a)];
  }, quality.compactCoffers);
  const dome = new THREE.Mesh(shell, domeMat);
  dome.position.y = drumTopY;
  dome.receiveShadow = false;
  group.add(dome);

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
    staticArch.add(rib);
  }

  // Horizontal coffer rings inside the dome
  for (const phi of parallels.slice(1, -1)) {
    const ringR = (domeR - 0.06) * Math.sin(phi);
    const ringY = drumTopY + (domeR - 0.06) * Math.cos(phi) * domeScaleY;
    const hRing = new THREE.Mesh(
      new THREE.TorusGeometry(ringR, 0.065, 8, quality.torusSegments),
      stoneMat,
    );
    hRing.rotation.x = Math.PI / 2;
    hRing.position.y = ringY;
    staticArch.add(hRing);
  }

  // Oculus collar + luminous sky cap + subtle volumetric daylight cone
  const oculusR = domeR * Math.sin(oculusTheta);
  const oculusY = drumTopY + domeR * Math.cos(oculusTheta) * domeScaleY;

  const oculusSegs = Math.max(24, Math.round(quality.torusSegments * 0.5));

  const oculusRing = new THREE.Mesh(
    new THREE.TorusGeometry(oculusR, 0.12, 12, oculusSegs),
    brassMat,
  );
  oculusRing.rotation.x = Math.PI / 2;
  oculusRing.position.y = oculusY;
  staticArch.add(oculusRing);

  const skyCap = new THREE.Mesh(new THREE.CircleGeometry(oculusR + 0.1, oculusSegs), glassMat);
  skyCap.rotation.x = Math.PI / 2;
  skyCap.position.y = oculusY + 0.12;
  staticArch.add(skyCap);

  const rose = new TrimBatch();
  for (const factor of [.29, .81, .97]) {
    rose.add(mats.darkBronzeMat, new THREE.TorusGeometry(oculusR * factor, .045, 6, quality.torusSegments));
  }
  for (let i = 0; i < RIBS; i++) {
    const a = i * 2 * Math.PI / RIBS;
    rose.box(mats.darkBronzeMat, oculusR * .7, .049, .055,
      Math.cos(a) * oculusR * .64, Math.sin(a) * oculusR * .64, 0, a);
    rose.box(brassMat, .16, .16, .083, Math.cos(a) * oculusR * .81,
      Math.sin(a) * oculusR * .81, .017, a + Math.PI / 4);
  }
  rose.finish(group, 'oculus', new THREE.Vector3(0, oculusY + .046, 0)).rotation.x = Math.PI / 2;

  const beamH = 10.5;
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(oculusR * 0.92, oculusR * 2.5, beamH, Math.max(16, Math.round(oculusSegs * 0.67)), 1, true),
    getLightBeamMaterial(),
  );
  beam.position.y = oculusY - beamH / 2;
  beam.userData.qualityFeature = 'volumetricBeam';
  beam.visible = quality.enableVolumetricBeam;
  group.add(beam);
}

function addColumns(group, radius, height, doors, mats, quality) {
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
  const colPlacements = [];
  const colMatrices = [];
  const tmpObj = new THREE.Object3D();
  const scaleY = (height - 0.24) / 6.56;

  for (let i = 0; i < n; i++) {
    const a1 = sorted[i].angle;
    const a2 = sorted[(i + 1) % n].angle + (i === n - 1 ? Math.PI * 2 : 0);
    const span = a2 - a1;
    const mid = a1 + span / 2;
    const pairAngles = span > 0.55 ? [mid - 0.11, mid + 0.11] : [mid];

    for (const angle of pairAngles) {
      const pos = wallPoint(angle, colR, 0);
      const yaw = facingYaw(angle);
      tmpObj.position.set(pos.x, 0, pos.z);
      tmpObj.rotation.set(0, yaw, 0);
      tmpObj.scale.set(1, scaleY, 1);
      tmpObj.updateMatrix();
      colMatrices.push(tmpObj.matrix.clone());
      colPlacements.push({ pos, yaw });
    }
  }

  mountInstancedModels(group, 'column_rotonda', colMatrices, {
    preferFallback: !quality.enableSecondaryDecor,
    fallbackBuilder: () => {
      const fbAll = new THREE.Group();
      for (const { pos, yaw } of colPlacements) {
        const fb = new THREE.Group();
        fb.position.set(pos.x, 0, pos.z);
        fb.rotation.y = yaw;
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.22, 0.76), stoneMat);
        plinth.position.set(0, 0.11, 0);
        plinth.castShadow = true;
        plinth.receiveShadow = true;
        fb.add(plinth);

        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.37, 0.14, segs), brassMat);
        base.position.set(0, 0.29, 0);
        fb.add(base);

        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.26, 0.31, colH - 0.46, segs),
          shaftMat,
        );
        shaft.position.set(0, 0.36 + (colH - 0.46) / 2, 0);
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        fb.add(shaft);

        const neckRing = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.022, 8, segs), brassMat);
        neckRing.rotation.x = Math.PI / 2;
        neckRing.position.set(0, colH - 0.12, 0);
        fb.add(neckRing);

        const capital = new THREE.Mesh(
          new THREE.CylinderGeometry(0.4, 0.27, 0.2, segs),
          stoneMat,
        );
        capital.position.set(0, colH - 0.02, 0);
        capital.castShadow = true;
        fb.add(capital);

        const abacus = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.1, 0.84), stoneMat);
        abacus.position.set(0, colH + 0.12, 0);
        fb.add(abacus);
        fbAll.add(fb);
      }
      return fbAll;
    },
  });
}

function addRotundaPlanters(group, radius, doors) {
  const n = doors.length;
  if (n === 0) return;
  const sorted = [...doors].sort((a, b) => a.angle - b.angle);
  const planterSpecs = [];
  for (let i = 0; i < n; i++) {
    const a1 = sorted[i].angle;
    const a2 = sorted[(i + 1) % n].angle + (i === n - 1 ? Math.PI * 2 : 0);
    const mid = a1 + (a2 - a1) / 2;
    const pos = wallPoint(mid, radius - 0.90, 0);
    planterSpecs.push({ x: pos.x, z: pos.z, yaw: facingYaw(mid) });
  }
  addPlanters(group, planterSpecs);
}

function buildCurvedWalls(group, staticArch, mats, radius, height, doors, segments, triggers, doorControllers, sconceSpecs) {
  const sorted = [...doors].sort((a, b) => a.angle - b.angle);
  const n = sorted.length;
  const wallR = radius - 0.05;
  // Adjacent facets share endpoints with the tangent plane of each doorway.
  const halfDoor = Math.atan2(DOOR_W / 2, wallR);
  const vertexR = Math.hypot(wallR, DOOR_W / 2);
  const doorInteractables = [];

  for (let i = 0; i < n; i++) {
    const door = sorted[i];
    const hitbox = addOrientedDoor(
      group,
      staticArch,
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
      const panelW = 2 * vertexR * Math.sin(panelArc / 2);
      const centerR = vertexR * Math.cos(panelArc / 2);
      const offsetU = (panelStart * wallR) / PLASTER_TILE_W;
      const bayYaw = facingYaw(mid);
      const bay = addWallBay(group, mats, wallPoint(mid, centerR, 0), bayYaw,
        panelW, height, WAINSCOT_H, offsetU, .12);
      if (j === 0 || j === panelCount - 1) {
        const panel = new TrimBatch();
        panel.frame(mats.limestoneMat, panelW - .52, height - 2.45, .076, .045,
          0, height / 2 + .44, -.001);
        panel.frame(mats.trimMat, panelW - .64, height - 2.57, .013, .013,
          0, height / 2 + .44, -.001, true);
        panel.finish(bay, 'wall-relief');
        const sp = wallPoint(mid, centerR - 0.002, 2.78);
        sconceSpecs.push({ x: sp.x, y: sp.y, z: sp.z, yaw: bayYaw, scale: 1.35 });
      }
      const p1 = wallPoint(panelStart, vertexR, 0);
      const p2 = wallPoint(panelEnd, vertexR, 0);
      segments.push({ ax: p1.x, az: p1.z, bx: p2.x, bz: p2.z });
    }
  }
  return doorInteractables;
}

function addOrientedDoor(group, staticArch, mats, door, radius, height, triggers, segments, doorControllers) {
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

  const offsetU = (angle * radius - DOOR_W / 2) / PLASTER_TILE_W;
  const lintel = new THREE.Mesh(plaster(DOOR_W, DOOR_H, height, WAINSCOT_H, offsetU), mats.plasterMat);
  lintel.position.copy(wallCenter);
  lintel.position.y = DOOR_H + lintelH / 2;
  lintel.rotation.y = rotY;
  lintel.receiveShadow = true;
  staticArch.add(lintel);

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
      getHiddenHitboxMaterial(),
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
