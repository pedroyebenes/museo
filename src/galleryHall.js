import * as THREE from 'three';
import { getCategoryRoomMaterials, getReadableHashTextColor } from './materials.js';
import { buildRecessedPortal } from './doorAssets.js';
import { createMuseumBench } from './museumProps.js';

const GALLERY_WIDTH = 11.2;
const WALL_H = 5.6;
const VAULT_RISE = 2.6;
const BAY_SPACING = 4.8;
const HEADER_MARGIN = 4.2;
const DOOR_W = 2.0;
const DOOR_H = 2.9;
const RETURN_DOOR_W = 2.2;
const RETURN_DOOR_H = 3.0;
const RECESS_DEPTH = 1.3;
const PLAYER_Y = 1.6;

const BASEBOARD_H = 0.16;
const BASEBOARD_PROUD = 0.045;
const WAINSCOT_H = 1.12;
const CHAIR_RAIL_H = 0.06;
const CHAIR_RAIL_PROUD = 0.048;
const CROWN_H = 0.15;
const CROWN_PROUD = 0.06;

const PLASTER_TILE = 1.6;
const WAINSCOT_TILE_W = 1.6;
const TRAVERTINE_TILE = 2.4;

/**
 * Builds a longitudinal Louvre/Prado-style Category Gallery nave with pairs of
 * author portals along the West and East walls, a skylit barrel vault, a return
 * portal on the South wall, and a monumental lunette termination on the North wall.
 */
export function buildCategoryGallery(scene, config) {
  const { category, authors = [], paintCountsByAuthor = {} } = config;
  const materials = getCategoryRoomMaterials(category.id);

  const bayCount = Math.max(1, Math.ceil(authors.length / 2));
  const depth = bayCount * BAY_SPACING + HEADER_MARGIN * 2;
  const width = GALLERY_WIDTH;

  const group = new THREE.Group();
  group.name = `room:category:${category.id}`;

  const segments = [];
  const triggers = [];
  const doorInteractables = [];
  const doorControllers = [];

  addGalleryFloor(group, width, depth, materials);
  addVaultAndSkylight(group, width, depth, bayCount, materials);

  // Pair authors along W and E walls from South to North
  const westDoors = [];
  const eastDoors = [];
  const emptyEastBays = [];
  const authorSpawns = {};

  for (let b = 0; b < bayCount; b++) {
    const bayZ = depth / 2 - HEADER_MARGIN - (b + 0.5) * BAY_SPACING;

    const leftAuthor = authors[b * 2];
    if (leftAuthor) {
      const doorSpec = makeAuthorDoorSpec(leftAuthor, bayZ, paintCountsByAuthor[leftAuthor.id] || 0);
      westDoors.push(doorSpec);
      authorSpawns[`from:${leftAuthor.id}`] = {
        position: new THREE.Vector3(-width / 2 + 2.6, PLAYER_Y, bayZ),
        yaw: -Math.PI / 2,
      };
    }

    const rightAuthor = authors[b * 2 + 1];
    if (rightAuthor) {
      const doorSpec = makeAuthorDoorSpec(rightAuthor, bayZ, paintCountsByAuthor[rightAuthor.id] || 0);
      eastDoors.push(doorSpec);
      authorSpawns[`from:${rightAuthor.id}`] = {
        position: new THREE.Vector3(width / 2 - 2.6, PLAYER_Y, bayZ),
        yaw: Math.PI / 2,
      };
    } else {
      emptyEastBays.push(bayZ);
    }
  }

  // Build West & East longitudinal walls with bay pilasters
  buildLongWall(group, {
    side: 'W',
    width,
    depth,
    doors: westDoors,
    bayCount,
    materials,
    segments,
    triggers,
    doorInteractables,
    doorControllers,
  });

  buildLongWall(group, {
    side: 'E',
    width,
    depth,
    doors: eastDoors,
    bayCount,
    materials,
    segments,
    triggers,
    doorInteractables,
    doorControllers,
  });

  for (const nicheZ of emptyEastBays) {
    addBlindNiche(group, width / 2, nicheZ, -Math.PI / 2, new THREE.Vector3(-1, 0, 0), materials);
  }

  // South wall: Return portal to Gran Atrio + Category title/era plaque
  buildSouthWall(group, {
    width,
    depth,
    category,
    authorCount: authors.length,
    materials,
    segments,
    triggers,
    doorInteractables,
    doorControllers,
  });

  // North wall: Focal architectural niche, pedestal, and lunette skylight
  buildNorthFocalWall(group, {
    width,
    depth,
    materials,
    segments,
  });

  // Central benches spaced gracefully down long galleries
  if (depth >= 16) {
    const startZ = depth / 2 - 7.8;
    const endZ = -depth / 2 + 7.2;
    const span = startZ - endZ;
    const benchCount = Math.max(1, Math.floor(span / 13) + 1);
    for (let i = 0; i < benchCount; i++) {
      const bz = benchCount === 1 ? 0 : startZ - (i / (benchCount - 1)) * span;
      const bench = createMuseumBench({
        length: 2.4,
        depth: 0.74,
        materials,
        x: 0,
        z: bz,
        rotationY: 0,
      });
      group.add(bench.group);
      segments.push(...bench.colliderSegments);
    }
  }

  scene.add(group);

  const initialSpawn = {
    position: new THREE.Vector3(0, PLAYER_Y, depth / 2 - 2.9),
    yaw: 0,
  };

  return {
    group,
    slots: [],
    segments,
    triggers,
    doorInteractables,
    doorControllers,
    dimensions: { width, depth, height: WALL_H + VAULT_RISE, ceilingHeight: WALL_H },
    author: null,
    kind: 'category',
    spawn: {
      initial: initialSpawn,
      'from:hub': initialSpawn,
      ...authorSpawns,
    },
  };
}

function makeAuthorDoorSpec(author, zPos, paintingCount) {
  const subtitleParts = [];
  if (author.years) subtitleParts.push(author.years);
  subtitleParts.push(`${paintingCount} ${paintingCount === 1 ? 'obra' : 'obras'}`);
  const accentHex = getReadableHashTextColor(author.name);
  return {
    position: zPos,
    label: author.name,
    subtitle: subtitleParts.join(' · '),
    textColor: '#f5eedc',
    borderColor: accentHex,
    destination: { kind: 'author', authorId: author.id },
    doorInfo: {
      id: `door:author:${author.id}`,
      title: author.name,
      subtitle: [author.years, author.origin].filter(Boolean).join(' · '),
      description: author.bio ?? null,
      items: (author.paintings || []).map((p) => p.title),
    },
  };
}

function addGalleryFloor(group, width, depth, materials) {
  const floorGeo = new THREE.PlaneGeometry(width, depth);
  applyWorldUVs(floorGeo, width, depth, TRAVERTINE_TILE, TRAVERTINE_TILE);
  const floor = new THREE.Mesh(floorGeo, materials.floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  // Brass inlay borders running down the gallery aisle
  const brassMat = materials.brassMat || materials.trimMat;
  for (const bx of [-width * 0.36, width * 0.36]) {
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(0.06, depth - 1.4),
      brassMat,
    );
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(bx, 0.004, 0);
    group.add(strip);
  }
}

function addVaultAndSkylight(group, width, depth, bayCount, materials) {
  const stoneMat = materials.limestoneMat;
  const glassMat = materials.skylightGlassMat;
  const bronzeMat = materials.darkBronzeMat;

  const halfW = width / 2;
  const skylightHalfW = 2.05;
  const endAngle = Math.acos(skylightHalfW / halfW);
  const glassY = WALL_H + Math.sin(endAngle) * VAULT_RISE;

  // Vault side haunches: curved stone plaster curves from walls up to skylight edge
  const haunchGeo = buildVaultHaunchGeometry(halfW, skylightHalfW, VAULT_RISE, depth, 14);
  const haunchMatDouble = stoneMat.clone();
  haunchMatDouble.side = THREE.DoubleSide;
  haunchMatDouble.userData = { shared: false };

  for (const dir of [-1, 1]) {
    const mesh = new THREE.Mesh(haunchGeo, haunchMatDouble);
    mesh.position.y = WALL_H;
    if (dir === 1) mesh.scale.x = -1;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Continuous luminous central skylight sealed to the exact haunch edge
  const skylight = new THREE.Mesh(
    new THREE.PlaneGeometry(skylightHalfW * 2 + 0.16, depth),
    glassMat,
  );
  skylight.rotation.x = Math.PI / 2;
  skylight.position.y = glassY;
  group.add(skylight);

  // Dark bronze longitudinal mullions framing the skylight
  for (const mx of [-skylightHalfW, 0, skylightHalfW]) {
    const mul = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, 0.08, depth),
      bronzeMat,
    );
    mul.position.set(mx, glassY - 0.03, 0);
    group.add(mul);
  }

  // Transverse bronze mullions every 2.4 m
  const crossGeo = new THREE.BoxGeometry(skylightHalfW * 2, 0.055, 0.055);
  for (let z = -depth / 2 + 1.2; z <= depth / 2 - 1.2; z += 2.4) {
    const cross = new THREE.Mesh(crossGeo, bronzeMat);
    cross.position.set(0, glassY - 0.03, z);
    group.add(cross);
  }

  // Symmetric vault half-ribs from bay pilasters to skylight edge + flat transverse tie-beam
  const halfRibGeos = [-1, 1].map((dir) => {
    const pts = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const angle = t * endAngle;
      const rX = halfW - 0.06 * (1 - t);
      const yOffset = Math.sin(angle) * VAULT_RISE - 0.04 * t;
      pts.push(new THREE.Vector3(dir * Math.cos(angle) * rX, yOffset, 0));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.095, 8, false);
  });
  const tieBeamGeo = new THREE.BoxGeometry(skylightHalfW * 2 + 0.16, 0.12, 0.16);

  for (let b = 0; b <= bayCount; b++) {
    const z = depth / 2 - HEADER_MARGIN - b * BAY_SPACING;
    for (const halfRibGeo of halfRibGeos) {
      const rib = new THREE.Mesh(halfRibGeo, stoneMat);
      rib.position.set(0, WALL_H, z);
      rib.castShadow = true;
      group.add(rib);
    }
    const tieBeam = new THREE.Mesh(tieBeamGeo, stoneMat);
    tieBeam.position.set(0, glassY - 0.04, z);
    tieBeam.castShadow = true;
    group.add(tieBeam);
  }
}

function buildVaultHaunchGeometry(halfW, skylightHalfW, vaultRise, depth, steps) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const z0 = -depth / 2;
  const z1 = depth / 2;
  const startAngle = Math.PI;
  const endAngle = Math.PI - Math.acos(skylightHalfW / halfW);

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = startAngle + (endAngle - startAngle) * t;
    const x = Math.cos(a) * halfW;
    const y = Math.sin(a) * vaultRise;
    positions.push(x, y, z0, x, y, z1);
    uvs.push(t, 0, t, depth / 4);
  }

  for (let i = 0; i < steps; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildLongWall(
  group,
  {
    side,
    width,
    depth,
    doors,
    bayCount,
    materials,
    segments,
    triggers,
    doorInteractables,
    doorControllers,
  },
) {
  const isWest = side === 'W';
  const fixedX = isWest ? -width / 2 : width / 2;
  const rotY = isWest ? Math.PI / 2 : -Math.PI / 2;
  const normalIn = new THREE.Vector3(isWest ? 1 : -1, 0, 0);

  const sortedDoors = [...doors].sort((a, b) => a.position - b.position);
  let cursor = -depth / 2;
  const spans = [];

  for (const d of sortedDoors) {
    const dl = d.position - DOOR_W / 2;
    const dr = d.position + DOOR_W / 2;
    if (dl > cursor + 0.01) spans.push({ from: cursor, to: dl });
    cursor = dr;
  }
  if (cursor < depth / 2 - 0.01) spans.push({ from: cursor, to: depth / 2 });

  for (const span of spans) {
    const panelW = span.to - span.from;
    const centerZ = (span.to + span.from) / 2;
    const offsetU = (span.from + depth / 2) / PLASTER_TILE;
    addWallPanel(group, materials, 'z', fixedX, centerZ, panelW, WALL_H, rotY, normalIn, offsetU);
    segments.push({ ax: fixedX, az: span.from, bx: fixedX, bz: span.to });
  }

  // Pilasters dividing each bay cleanly along the wall
  for (let b = 0; b <= bayCount; b++) {
    const pz = depth / 2 - HEADER_MARGIN - b * BAY_SPACING;
    const pilaster = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, WALL_H, 0.42),
      materials.limestoneMat,
    );
    pilaster.position.set(fixedX + normalIn.x * 0.1, WALL_H / 2, pz);
    pilaster.castShadow = true;
    pilaster.receiveShadow = true;
    group.add(pilaster);
  }

  // Continuous crown cornice along wall top
  addProudBar(
    group,
    materials.limestoneMat,
    'z',
    fixedX,
    0,
    depth,
    CROWN_H,
    CROWN_PROUD,
    WALL_H - CROWN_H / 2,
    normalIn,
  );

  for (const d of sortedDoors) {
    const lintelH = WALL_H - DOOR_H;
    const lintelGeo = new THREE.PlaneGeometry(DOOR_W, lintelH);
    const offsetU = (d.position - DOOR_W / 2 + depth / 2) / PLASTER_TILE;
    applyWorldUVs(lintelGeo, DOOR_W, lintelH, PLASTER_TILE, PLASTER_TILE, offsetU, 0);
    const lintel = new THREE.Mesh(lintelGeo, materials.wallMat);
    lintel.position.set(fixedX, DOOR_H + lintelH / 2, d.position);
    lintel.rotation.y = rotY;
    lintel.receiveShadow = true;
    group.add(lintel);

    const portal = buildRecessedPortal(group, {
      position: new THREE.Vector3(fixedX, 0, d.position),
      rotationY: rotY,
      width: DOOR_W,
      height: DOOR_H,
      recessDepth: RECESS_DEPTH,
      lintelH,
      arched: true,
      isReturn: false,
      label: d.label,
      subtitle: d.subtitle,
      textColor: d.textColor,
      borderColor: d.borderColor,
      materials,
    });
    if (doorControllers && portal?.userData?.doorController) {
      doorControllers.push(portal.userData.doorController);
    }

    // Side collision segments inside the recessed vestibule
    for (const dir of [-1, 1]) {
      const zSide = d.position + dir * (DOOR_W / 2);
      segments.push({
        ax: fixedX,
        az: zSide,
        bx: fixedX - normalIn.x * RECESS_DEPTH,
        bz: zSide,
      });
    }

    // Trigger inside vestibule & threshold
    const xNear = fixedX + normalIn.x * 0.25;
    const xFar = fixedX - normalIn.x * (RECESS_DEPTH - 0.05);
    triggers.push({
      minX: Math.min(xNear, xFar),
      maxX: Math.max(xNear, xFar),
      minZ: d.position - DOOR_W / 2 - 0.05,
      maxZ: d.position + DOOR_W / 2 + 0.05,
      destination: d.destination,
    });

    if (d.doorInfo) {
      const hitbox = new THREE.Mesh(
        new THREE.PlaneGeometry(DOOR_W, DOOR_H),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitbox.position.set(fixedX + normalIn.x * 0.18, DOOR_H / 2, d.position);
      hitbox.rotation.y = rotY;
      hitbox.userData.door = d.doorInfo;
      hitbox.userData.destination = d.destination;
      group.add(hitbox);
      doorInteractables.push(hitbox);
    }
  }
}

function buildSouthWall(
  group,
  {
    width,
    depth,
    category,
    authorCount,
    materials,
    segments,
    triggers,
    doorInteractables,
    doorControllers,
  },
) {
  const fixedZ = depth / 2;
  const rotY = Math.PI;
  const normalIn = new THREE.Vector3(0, 0, -1);

  const halfDoor = RETURN_DOOR_W / 2;
  const spans = [
    { from: -width / 2, to: -halfDoor },
    { from: halfDoor, to: width / 2 },
  ];

  for (const span of spans) {
    const panelW = span.to - span.from;
    const centerX = (span.to + span.from) / 2;
    const offsetU = (span.from + width / 2) / PLASTER_TILE;
    addWallPanel(group, materials, 'x', fixedZ, centerX, panelW, WALL_H, rotY, normalIn, offsetU);
    segments.push({ ax: span.from, az: fixedZ, bx: span.to, bz: fixedZ });
  }

  addProudBar(
    group,
    materials.limestoneMat,
    'x',
    fixedZ,
    0,
    width,
    CROWN_H,
    CROWN_PROUD,
    WALL_H - CROWN_H / 2,
    normalIn,
  );

  // Lintel above return portal
  const lintelH = WALL_H - RETURN_DOOR_H;
  const lintelGeo = new THREE.PlaneGeometry(RETURN_DOOR_W, lintelH);
  const offsetU = (-RETURN_DOOR_W / 2 + width / 2) / PLASTER_TILE;
  applyWorldUVs(lintelGeo, RETURN_DOOR_W, lintelH, PLASTER_TILE, PLASTER_TILE, offsetU, 0);
  const lintel = new THREE.Mesh(lintelGeo, materials.wallMat);
  lintel.position.set(0, RETURN_DOOR_H + lintelH / 2, fixedZ);
  lintel.rotation.y = rotY;
  group.add(lintel);

  const portal = buildRecessedPortal(group, {
    position: new THREE.Vector3(0, 0, fixedZ),
    rotationY: rotY,
    width: RETURN_DOOR_W,
    height: RETURN_DOOR_H,
    recessDepth: RECESS_DEPTH,
    lintelH,
    arched: true,
    isReturn: true,
    label: 'Gran Atrio',
    arrow: '←',
    signShape: 'return',
    materials,
  });
  if (doorControllers && portal?.userData?.doorController) {
    doorControllers.push(portal.userData.doorController);
  }

  // Vestibule side colliders & trigger
  for (const dir of [-1, 1]) {
    const xSide = dir * halfDoor;
    segments.push({ ax: xSide, az: fixedZ, bx: xSide, bz: fixedZ + RECESS_DEPTH });
  }
  triggers.push({
    minX: -halfDoor - 0.05,
    maxX: halfDoor + 0.05,
    minZ: fixedZ - 0.25,
    maxZ: fixedZ + RECESS_DEPTH - 0.05,
    destination: { kind: 'hub' },
  });

  if (doorInteractables) {
    const hitbox = new THREE.Mesh(
      new THREE.PlaneGeometry(RETURN_DOOR_W, RETURN_DOOR_H),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitbox.position.set(0, RETURN_DOOR_H / 2, fixedZ - 0.18);
    hitbox.rotation.y = rotY;
    hitbox.userData.door = {
      id: 'door:hub',
      title: 'Gran Atrio',
      subtitle: 'Hall principal',
      description: 'Regresa a la rotonda central para elegir otra ala.',
    };
    hitbox.userData.destination = { kind: 'hub' };
    group.add(hitbox);
    doorInteractables.push(hitbox);
  }

  // South wall lunette filler above WALL_H
  addEndLunette(group, width, fixedZ, rotY, materials, false);

  // Category period plaque flanking the South exit on the left side when entering (x = 3.4)
  addCategoryIntroPlaque(group, {
    category,
    authorCount,
    x: 3.35,
    z: fixedZ - 0.06,
    rotationY: rotY,
    materials,
  });
}

function buildNorthFocalWall(group, { width, depth, materials, segments }) {
  const fixedZ = -depth / 2;
  const rotY = 0;
  const normalIn = new THREE.Vector3(0, 0, 1);

  addWallPanel(group, materials, 'x', fixedZ, 0, width, WALL_H, rotY, normalIn, 0);
  addProudBar(
    group,
    materials.limestoneMat,
    'x',
    fixedZ,
    0,
    width,
    CROWN_H,
    CROWN_PROUD,
    WALL_H - CROWN_H / 2,
    normalIn,
  );
  segments.push({ ax: -width / 2, az: fixedZ, bx: width / 2, bz: fixedZ });

  // Grand focal blind arch + stepped marble pedestal & classical bronze urn at North termination
  addBlindNiche(group, fixedZ, 0, rotY, normalIn, materials, true);

  const pedZ = fixedZ + 0.72;
  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.56, 0.62, 0.16, 28),
    materials.columnMat,
  );
  plinth.position.set(0, 0.08, pedZ);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.42, 0.86, 28),
    materials.columnMat,
  );
  shaft.position.set(0, 0.59, pedZ);
  shaft.castShadow = true;
  shaft.receiveShadow = true;
  group.add(shaft);

  const brassCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.41, 0.41, 0.04, 28),
    materials.brassMat || materials.trimMat,
  );
  brassCollar.position.set(0, 1.03, pedZ);
  group.add(brassCollar);

  const abacus = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.12, 0.92),
    materials.columnMat,
  );
  abacus.position.set(0, 1.08, pedZ);
  abacus.castShadow = true;
  abacus.receiveShadow = true;
  group.add(abacus);

  const urnProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.22, 0.0),
    new THREE.Vector2(0.18, 0.06),
    new THREE.Vector2(0.11, 0.15),
    new THREE.Vector2(0.28, 0.36),
    new THREE.Vector2(0.26, 0.52),
    new THREE.Vector2(0.14, 0.64),
    new THREE.Vector2(0.21, 0.72),
    new THREE.Vector2(0.16, 0.75),
    new THREE.Vector2(0.0, 0.82),
  ];
  const urn = new THREE.Mesh(
    new THREE.LatheGeometry(urnProfile, 28),
    materials.brassMat || materials.trimMat,
  );
  urn.position.set(0, 1.14, pedZ);
  urn.castShadow = true;
  group.add(urn);

  segments.push(
    { ax: -0.62, az: fixedZ + 0.1, bx: 0.62, bz: fixedZ + 0.1 },
    { ax: 0.62, az: fixedZ + 0.1, bx: 0.62, bz: fixedZ + 1.32 },
    { ax: 0.62, az: fixedZ + 1.32, bx: -0.62, bz: fixedZ + 1.32 },
    { ax: -0.62, az: fixedZ + 1.32, bx: -0.62, bz: fixedZ + 0.1 },
  );

  // Luminous glazed North lunette window above WALL_H
  addEndLunette(group, width, fixedZ, rotY, materials, true);
}

function addEndLunette(group, width, zPos, rotY, materials, glazed) {
  const halfW = width / 2;
  const scaleY = VAULT_RISE / halfW;

  const lunetteMat = glazed ? materials.skylightGlassMat : materials.wallMat;
  const semi = new THREE.Mesh(
    new THREE.CircleGeometry(halfW, 32, 0, Math.PI),
    lunetteMat,
  );
  semi.scale.set(1, scaleY, 1);
  semi.position.set(0, WALL_H, zPos);
  semi.rotation.y = rotY;
  group.add(semi);

  if (glazed) {
    // Horizontal bronze sill at vault springing line + radial mullions clipped to ellipse perimeter
    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(width - 0.1, 0.06, 0.06),
      materials.darkBronzeMat,
    );
    sill.position.set(0, WALL_H + 0.03, zPos + 0.03);
    group.add(sill);

    for (let i = 1; i < 4; i++) {
      const a = (i / 4) * Math.PI;
      const ex = Math.cos(a) * (halfW - 0.08);
      const ey = Math.sin(a) * (VAULT_RISE - 0.08);
      const barLen = Math.hypot(ex, ey);
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, barLen, 0.05),
        materials.darkBronzeMat,
      );
      bar.position.set(
        ex * 0.5,
        WALL_H + ey * 0.5,
        zPos + 0.03,
      );
      bar.rotation.z = Math.atan2(ey, ex) - Math.PI / 2;
      group.add(bar);
    }
  }
}

function addBlindNiche(group, fixedCoord, alongCoord, rotY, normalIn, materials, isZWall = false) {
  const nicheGroup = new THREE.Group();
  if (isZWall) {
    nicheGroup.position.set(alongCoord, 0, fixedCoord);
  } else {
    nicheGroup.position.set(fixedCoord, 0, alongCoord);
  }
  nicheGroup.rotation.y = rotY;

  const w = isZWall ? 2.6 : 1.7;
  const baseY = WAINSCOT_H + CHAIR_RAIL_H + 0.16;
  const h = isZWall ? 3.2 : 2.55;

  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.28, h + 0.2, 0.12),
    materials.limestoneMat,
  );
  frame.position.set(0, baseY + h / 2, 0.04);
  frame.castShadow = true;
  frame.receiveShadow = true;
  nicheGroup.add(frame);

  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(w - 0.12, h - 0.16),
    materials.wallMat,
  );
  panel.position.set(0, baseY + h / 2, 0.11);
  nicheGroup.add(panel);

  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(w, 0.04, 0.15),
    materials.brassMat || materials.trimMat,
  );
  trim.position.set(0, baseY + h + 0.08, 0.05);
  nicheGroup.add(trim);

  group.add(nicheGroup);
}

function addCategoryIntroPlaque(group, { category, authorCount, x, z, rotationY, materials }) {
  const W = 768;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#211c18');
  bg.addColorStop(1, '#161310');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#c9a66b';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, W - 24, H - 24);
  ctx.strokeStyle = 'rgba(245, 238, 220, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, W - 56, H - 56);

  ctx.fillStyle = '#d8b980';
  ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`ALA DE EXHIBICIÓN · ${authorCount} AUTORES`, W / 2, 56);

  ctx.fillStyle = '#f7f1e3';
  ctx.font = '600 44px Georgia, "Times New Roman", serif';
  let y = drawWrappedText(ctx, category.label, W / 2, 108, W - 110, 52);

  ctx.strokeStyle = 'rgba(201, 166, 107, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W * 0.34, y + 14);
  ctx.lineTo(W * 0.66, y + 14);
  ctx.stroke();
  y += 42;

  if (category.description) {
    ctx.fillStyle = '#e6dfd0';
    ctx.font = '400 26px Georgia, serif';
    drawWrappedText(ctx, category.description, W / 2, y, W - 120, 38);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  const plaqueW = 2.0;
  const plaqueH = plaqueW * (H / W);
  const plaque = new THREE.Mesh(
    new THREE.PlaneGeometry(plaqueW, plaqueH),
    new THREE.MeshBasicMaterial({ map: tex }),
  );
  plaque.position.set(x, 1.95, z);
  plaque.rotation.y = rotationY;
  group.add(plaque);

  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(plaqueW + 0.08, plaqueH + 0.08, 0.04),
    materials.darkBronzeMat,
  );
  frame.position.set(x, 1.95, z + 0.022);
  frame.rotation.y = rotationY;
  group.add(frame);
}

function drawWrappedText(ctx, text, cx, startY, maxWidth, lineHeight) {
  const words = String(text).split(/\s+/);
  let line = '';
  let y = startY;
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, cx, y);
      line = w;
      y += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, cx, y);
    y += lineHeight;
  }
  return y;
}

function addWallPanel(group, mats, axis, fixed, centerAlong, panelW, height, rotY, normalIn, offsetU) {
  const wainscotGeo = new THREE.PlaneGeometry(panelW, WAINSCOT_H);
  applyWorldUVs(wainscotGeo, panelW, WAINSCOT_H, WAINSCOT_TILE_W, WAINSCOT_H, offsetU, 0);
  const wainscot = new THREE.Mesh(wainscotGeo, mats.wainscotMat);
  wainscot.position.copy(placeAlong(axis, fixed, centerAlong, WAINSCOT_H / 2));
  wainscot.rotation.y = rotY;
  wainscot.receiveShadow = true;
  group.add(wainscot);

  const upperH = height - WAINSCOT_H;
  const upperGeo = new THREE.PlaneGeometry(panelW, upperH);
  applyWorldUVs(upperGeo, panelW, upperH, PLASTER_TILE, PLASTER_TILE, offsetU, 0);
  const upper = new THREE.Mesh(upperGeo, mats.wallMat);
  upper.position.copy(placeAlong(axis, fixed, centerAlong, WAINSCOT_H + upperH / 2));
  upper.rotation.y = rotY;
  upper.receiveShadow = true;
  group.add(upper);

  addProudBar(group, mats.baseboardMat, axis, fixed, centerAlong, panelW, BASEBOARD_H, BASEBOARD_PROUD, BASEBOARD_H / 2, normalIn);
  addProudBar(group, mats.trimMat, axis, fixed, centerAlong, panelW, CHAIR_RAIL_H, CHAIR_RAIL_PROUD, WAINSCOT_H + CHAIR_RAIL_H / 2, normalIn);
}

function addProudBar(group, material, axis, fixed, centerAlong, length, barH, proud, yCenter, normalIn) {
  const geo =
    axis === 'x'
      ? new THREE.BoxGeometry(length, barH, proud)
      : new THREE.BoxGeometry(proud, barH, length);
  const mesh = new THREE.Mesh(geo, material);
  if (axis === 'x') {
    mesh.position.set(centerAlong, yCenter, fixed + normalIn.z * (proud / 2));
  } else {
    mesh.position.set(fixed + normalIn.x * (proud / 2), yCenter, centerAlong);
  }
  mesh.receiveShadow = true;
  group.add(mesh);
}

function placeAlong(axis, fixed, along, y) {
  return axis === 'x' ? new THREE.Vector3(along, y, fixed) : new THREE.Vector3(fixed, y, along);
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
