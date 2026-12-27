import { getQualityProfile } from './qualityProfile.js';
import { addWallBay, plaster, TrimBatch, addCornice, addGlazing, cofferedSurface, batchArchitecture, addRectangularFloor, getHiddenHitboxMaterial, freezeStaticRoom } from './architecture.js';
import * as THREE from 'three';
import {
  getCategoryRoomMaterials,
  getReadableHashTextColor,
} from './materials.js';
import { buildRecessedPortal, batchDoorLeaves } from './doorAssets.js';
import {
  addMuseumBenches,
  addSconces,
  addConsoles,
  addVelvetBarrier,
  addGalleryChandeliers,
  addPlanters,
  addLecterns,
  addNichePedestalOrnaments,
  addDisplayCases,
  getBenchModelKey,
  getSconceModelKey,
  getContactShadowMaterial,
  getUnitPlaneGeometry,
} from './museumProps.js';
import { mountAsyncModel } from './modelLoader.js';
import { createDustMotes } from './atmosphere.js';
import { createFloorReflection } from './floorReflection.js';

const SIDE_ORNAMENT_MAP = {
  'renacimiento-manierismo': 'obelisk_classical',
  barroco: 'obelisk_classical',
  'neoclasicismo-romanticismo': 'obelisk_classical',
  'impresionismo-postimpresionismo': 'vase_porcelain',
  'simbolismo-modernismo-naif': 'vase_porcelain',
  'arte-moderno-siglo-xx': 'sculpture_side_modern',
  'arte-japones': 'vase_japan',
};

const WING_SCULPTURE_MAP = {
  'renacimiento-manierismo': 'sculpture_renacimiento',
  barroco: 'sculpture_barroco',
  'neoclasicismo-romanticismo': 'sculpture_neoclasicismo',
  'impresionismo-postimpresionismo': 'sculpture_impresionismo',
  'simbolismo-modernismo-naif': 'sculpture_simbolismo',
  'arte-moderno-siglo-xx': 'sculpture_moderno',
  'arte-japones': 'sculpture_japones',
};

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

const WAINSCOT_H = 1.12;
const CHAIR_RAIL_H = 0.06;

const PLASTER_TILE = 1.6;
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
  const sconceSpecs = [];

  const staticArch = new THREE.Group();
  staticArch.name = 'static-arch';
  group.add(staticArch);

  const quality = getQualityProfile();
  const floorMesh = addRectangularFloor(group, materials, width, depth, TRAVERTINE_TILE, true);
  if (quality.enableFloorReflections) {
    const refl = createFloorReflection(
      new THREE.PlaneGeometry(width - 0.16, depth - 0.16),
      { surface: 'marble', quality },
    );
    if (refl) group.add(refl);
  }
  if (quality.enableDustMotes) {
    group.add(
      createDustMotes({
        kind: 'box',
        width: width * 0.58,
        depth: depth * 0.8,
        minY: 2.0,
        maxY: WALL_H + VAULT_RISE * 0.65,
        count: 140,
      }),
    );
  }
  const { glassY } = addVaultAndSkylight(group, staticArch, width, depth, bayCount, materials);

  const chandelierKey =
    category.id === 'arte-moderno-siglo-xx'
      ? 'chandelier_modern'
      : category.id === 'arte-japones'
        ? 'lantern_japan'
        : 'chandelier_classic';
  const beamIndices = [];
  if (bayCount === 1) {
    beamIndices.push(0, 1);
  } else if (bayCount === 2) {
    beamIndices.push(1);
  } else {
    for (let b = 1; b <= bayCount - 1; b += 2) beamIndices.push(b);
  }
  const beamBottomY = glassY - 0.10;
  addGalleryChandeliers(
    group,
    chandelierKey,
    beamIndices.map((b) => ({
      x: 0,
      y: beamBottomY,
      z: depth / 2 - HEADER_MARGIN - b * BAY_SPACING,
    })),
  );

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
    staticArch,
    sconceSpecs,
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
    staticArch,
    sconceSpecs,
  });

  for (const nicheZ of emptyEastBays) {
    addNiche(group, new THREE.Vector3(width / 2, 0, nicheZ), -Math.PI / 2, materials);
  }
  if (emptyEastBays.length > 0) {
    const ornamentKey = category.id === 'arte-japones' ? 'bonsai_japan' : 'urn_marble';
    addNichePedestalOrnaments(
      group,
      emptyEastBays.map((nicheZ) => ({
        x: width / 2 - 0.68,
        z: nicheZ,
        yaw: -Math.PI / 2,
      })),
      { ornamentKey, pedestalScale: 0.82 },
    );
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
    staticArch,
    sconceSpecs,
  });

  // North wall: Focal architectural niche, pedestal, and lunette skylight
  buildNorthFocalWall(group, {
    width,
    depth,
    categoryId: category.id,
    materials,
    segments,
    staticArch,
    sconceSpecs,
  });

  // North header side alcove niches with era-specific pedestals & ornaments
  const northSideZ = -depth / 2 + HEADER_MARGIN / 2;
  addNiche(group, new THREE.Vector3(-width / 2, 0, northSideZ), Math.PI / 2, materials);
  addNiche(group, new THREE.Vector3(width / 2, 0, northSideZ), -Math.PI / 2, materials);
  addNichePedestalOrnaments(
    group,
    [
      { x: -width / 2 + 0.68, z: northSideZ, yaw: Math.PI / 2 },
      { x: width / 2 - 0.68, z: northSideZ, yaw: -Math.PI / 2 },
    ],
    {
      ornamentKey: SIDE_ORNAMENT_MAP[category.id] || 'urn_marble',
      pedestalScale: 0.82,
    },
  );

  addSconces(group, sconceSpecs, { modelKey: getSconceModelKey(category.id) });

  // Welcome directory lectern & museum glass vitrine inside the South gallery entrance
  addLecterns(group, [{ x: 2.05, z: depth / 2 - 2.35, yaw: -0.35 }]);
  addDisplayCases(group, [{ x: -2.15, z: depth / 2 - 2.35, yaw: 0.25 }]);

  // Central benches spaced gracefully down long galleries
  if (depth >= 16) {
    const startZ = depth / 2 - 7.8;
    const endZ = -depth / 2 + 7.2;
    const span = startZ - endZ;
    const benchCount = Math.max(1, Math.floor(span / 13) + 1);
    const benchSpecs = [];
    for (let i = 0; i < benchCount; i++) {
      const bz = benchCount === 1 ? 0 : startZ - (i / (benchCount - 1)) * span;
      benchSpecs.push({
        length: 2.4,
        depth: 0.74,
        x: 0,
        z: bz,
        rotationY: 0,
      });
    }
    addMuseumBenches(group, benchSpecs, materials, {
      modelKey: getBenchModelKey(category.id),
    });
  }

  batchArchitecture(group);
  batchDoorLeaves(group, doorControllers);
  freezeStaticRoom(group, doorControllers);
  scene.add(group);

  const initialSpawn = {
    position: new THREE.Vector3(0, PLAYER_Y, depth / 2 - 2.9),
    yaw: 0,
  };

  return {
    group,
    floorMesh,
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

function addVaultAndSkylight(group, staticArch, width, depth, bayCount, materials) {
  const stoneMat = materials.limestoneMat;
  const glassMat = materials.skylightGlassMat;

  const halfW = width / 2;
  const skylightHalfW = 2.05;
  const endAngle = Math.acos(skylightHalfW / halfW);
  const glassY = WALL_H + Math.sin(endAngle) * VAULT_RISE;

  // Vault side haunches: curved stone plaster curves from walls up to skylight edge
  const bays = [-depth / 2];
  for (let i = 0; i <= bayCount; i++) bays.push(-depth / 2 + HEADER_MARGIN + i * BAY_SPACING);
  bays.push(depth / 2);
  const compact = getQualityProfile().compactCoffers;
  const haunchGeo = cofferedSurface([0, endAngle * .56, endAngle], bays,
    (a, z, recess) => [-(halfW + recess) * Math.cos(a),
      (VAULT_RISE + recess) * Math.sin(a), z], compact);
  const vaultMat = materials.ceilMat.clone();
  vaultMat.vertexColors = true;
  vaultMat.userData = { shared: false };

  for (const dir of [-1, 1]) {
    const mesh = new THREE.Mesh(haunchGeo, vaultMat);
    mesh.position.y = WALL_H;
    if (dir === 1) mesh.scale.x = -1;
    mesh.receiveShadow = false;
    group.add(mesh);
  }

  // Continuous luminous central skylight sealed to the exact haunch edge
  const skylight = new THREE.Mesh(
    new THREE.PlaneGeometry(skylightHalfW * 2 + 0.16, depth),
    glassMat,
  );
  skylight.rotation.x = Math.PI / 2;
  skylight.position.y = glassY;
  staticArch.add(skylight);

  addGlazing(group, materials, skylightHalfW * 2, depth, glassY, 2, Math.round(depth / 2.4));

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
    return new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(pts),
      compact ? 10 : 14,
      0.095,
      compact ? 6 : 8,
      false,
    );
  });
  const tieBeamGeo = new THREE.BoxGeometry(skylightHalfW * 2 + 0.16, 0.12, 0.16);

  for (let b = 0; b <= bayCount; b++) {
    const z = depth / 2 - HEADER_MARGIN - b * BAY_SPACING;
    for (const halfRibGeo of halfRibGeos) {
      const rib = new THREE.Mesh(halfRibGeo, stoneMat);
      rib.position.set(0, WALL_H, z);
      rib.castShadow = false;
      staticArch.add(rib);
    }
    const tieBeam = new THREE.Mesh(tieBeamGeo, stoneMat);
    tieBeam.position.set(0, glassY - 0.04, z);
    tieBeam.castShadow = false;
    staticArch.add(tieBeam);
  }

  return { glassY };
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
    staticArch,
    sconceSpecs,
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

  const piers = Array.from({ length: bayCount + 1 },
    (_, i) => -depth / 2 + HEADER_MARGIN + i * BAY_SPACING);
  for (const { from, to } of spans) {
    // Split at piers so no relief panel disappears behind a pilaster.
    const cuts = [from, ...piers.filter(z => z > from && z < to), to];
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1], b = cuts[i];
      const offsetU = (depth / 2 + (isWest ? -b : a)) / PLASTER_TILE;
      addWallBay(group, materials, new THREE.Vector3(fixedX, 0, (a + b) / 2),
        rotY, b - a, WALL_H, WAINSCOT_H, offsetU, .31);
    }
    segments.push({ ax: fixedX, az: from, bx: fixedX, bz: to });
  }

  // Pilasters dividing each bay cleanly along the wall with plinth base & capital
  for (let b = 0; b <= bayCount; b++) {
    const pz = depth / 2 - HEADER_MARGIN - b * BAY_SPACING;
    const pier = new TrimBatch();
    const stone = materials.limestoneMat;
    pier.box(stone, .42, WALL_H - .53, .2, 0, WALL_H / 2 - .025, .1);
    for (const [w, h, d, y] of [[.56, .17, .27, .085], [.51, .08, .245, .21],
      [.46, .06, .23, .28], [.48, .09, .24, WALL_H - .28],
      [.54, .09, .28, WALL_H - .19], [.61, .15, .32, WALL_H - .075]]) {
      pier.box(stone, w, h, d, 0, y, d / 2);
    }
    for (const y of [.29, WALL_H - .32]) {
      pier.box(materials.trimMat, .495, .022, .25, 0, y, .125);
    }
    pier.frame(materials.columnMat, .235, WALL_H - 1, .034, .024, 0, WALL_H / 2, .199, true);
    pier.finish(group, 'pilaster', new THREE.Vector3(fixedX, 0, pz), rotY);
    sconceSpecs.push({ x: fixedX + normalIn.x * 0.205, y: 2.51, z: pz, yaw: rotY, scale: 1 });
  }
  addCornice(group, materials, new THREE.Vector3(fixedX, 0, 0), rotY, depth, WALL_H);

  for (const d of sortedDoors) {
    const lintelH = WALL_H - DOOR_H;
    const offsetU = ((isWest ? -d.position : d.position) - DOOR_W / 2 + depth / 2) / PLASTER_TILE;
    const lintelGeo = plaster(DOOR_W, DOOR_H, WALL_H, WAINSCOT_H, offsetU);
    const lintel = new THREE.Mesh(lintelGeo, materials.plasterMat);
    lintel.position.set(fixedX, DOOR_H + lintelH / 2, d.position);
    lintel.rotation.y = rotY;
    lintel.receiveShadow = true;
    staticArch.add(lintel);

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
        getHiddenHitboxMaterial(),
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
    staticArch,
    sconceSpecs,
  },
) {
  const fixedZ = depth / 2;
  const rotY = Math.PI;

  const halfDoor = RETURN_DOOR_W / 2;
  const spans = [
    { from: -width / 2, to: -halfDoor },
    { from: halfDoor, to: width / 2 },
  ];

  for (const span of spans) {
    const panelW = span.to - span.from;
    const centerX = (span.to + span.from) / 2;
    const offsetU = (width / 2 - span.to) / PLASTER_TILE;
    addWallBay(group, materials, new THREE.Vector3(centerX, 0, fixedZ),
      rotY, panelW, WALL_H, WAINSCOT_H, offsetU, .32);
    segments.push({ ax: span.from, az: fixedZ, bx: span.to, bz: fixedZ });
  }

  addCornice(group, materials, new THREE.Vector3(0, 0, fixedZ), rotY, width, WALL_H);

  // Lintel above return portal
  const lintelH = WALL_H - RETURN_DOOR_H;
  const offsetU = (width - RETURN_DOOR_W) / (2 * PLASTER_TILE);
  const lintelGeo = plaster(RETURN_DOOR_W, RETURN_DOOR_H, WALL_H, WAINSCOT_H, offsetU);
  const lintel = new THREE.Mesh(lintelGeo, materials.plasterMat);
  lintel.position.set(0, RETURN_DOOR_H + lintelH / 2, fixedZ);
  lintel.rotation.y = rotY;
  staticArch.add(lintel);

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
      getHiddenHitboxMaterial(),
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
  addEndLunette(group, staticArch, width, fixedZ, rotY, materials, false);

  // Category period plaque flanking the South exit on the left side when entering (x = 3.4)
  const consoleOrnament = category.id === 'arte-japones' ? 'bonsai_japan' : 'urn_marble';
  addConsoles(
    group,
    [
      { x: 3.35, wallZ: fixedZ },
      { x: -3.35, wallZ: fixedZ },
    ],
    { ornamentKey: consoleOrnament },
  );
  sconceSpecs.push({ x: -3.35, y: 2.23, z: fixedZ - 0.003, yaw: Math.PI, scale: 1.18 });
  addCategoryIntroPlaque(group, {
    category,
    authorCount,
    x: 3.35,
    z: fixedZ - 0.06,
    rotationY: rotY,
    materials,
  });
}

function buildNorthFocalWall(group, { width, depth, categoryId, materials, segments, staticArch, sconceSpecs }) {
  const fixedZ = -depth / 2;
  const rotY = 0;

  const origin = new THREE.Vector3(0, 0, fixedZ);
  addWallBay(group, materials, origin, rotY, width, WALL_H, WAINSCOT_H, 0);
  addCornice(group, materials, origin, rotY, width, WALL_H);
  segments.push({ ax: -width / 2, az: fixedZ, bx: width / 2, bz: fixedZ });

  // Grand focal blind arch + classical pedestal & curated wing sculpture at North termination
  addNiche(group, origin, rotY, materials, true);

  const pedZ = fixedZ + 0.92;
  addVelvetBarrier(group, [[-1.08, pedZ], [-.81, pedZ + .97],
    [.81, pedZ + .97], [1.08, pedZ]], materials);
  for (const x of [-3.61, 3.61]) {
    sconceSpecs.push({ x, y: 2.46, z: fixedZ + 0.003, yaw: 0, scale: 1.18 });
  }
  if (categoryId === 'arte-japones') {
    addNichePedestalOrnaments(
      group,
      [
        { x: -3.61, z: fixedZ + 0.72, yaw: 0.14 },
        { x: 3.61, z: fixedZ + 0.72, yaw: -0.14 },
      ],
      { ornamentKey: 'bonsai_japan', pedestalScale: 0.78 },
    );
  } else {
    addPlanters(group, [
      { x: -3.61, z: fixedZ + 0.72, yaw: 0.18 },
      { x: 3.61, z: fixedZ + 0.72, yaw: -0.18 },
    ]);
  }
  const pedContainer = new THREE.Group();
  pedContainer.position.set(0, 0, pedZ);
  group.add(pedContainer);

  const pedShadow = new THREE.Mesh(getUnitPlaneGeometry(), getContactShadowMaterial(0.36));
  pedShadow.scale.set(1.9, 1.9, 1);
  pedShadow.rotation.x = -Math.PI / 2;
  pedShadow.position.y = 0.006;
  pedContainer.add(pedShadow);

  mountAsyncModel(pedContainer, 'pedestal', {
    fallbackBuilder: () => {
      const fb = new THREE.Group();
      const plinth = new THREE.Mesh(
        new THREE.CylinderGeometry(0.56, 0.62, 0.16, 28),
        materials.columnMat,
      );
      plinth.position.y = 0.08;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      fb.add(plinth);

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.36, 0.42, 0.86, 28),
        materials.columnMat,
      );
      shaft.position.y = 0.59;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      fb.add(shaft);

      const brassCollar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.41, 0.41, 0.04, 28),
        materials.brassMat || materials.trimMat,
      );
      brassCollar.position.y = 1.03;
      fb.add(brassCollar);

      const abacus = new THREE.Mesh(
        new THREE.BoxGeometry(0.92, 0.12, 0.92),
        materials.columnMat,
      );
      abacus.position.y = 1.08;
      abacus.castShadow = true;
      abacus.receiveShadow = true;
      fb.add(abacus);
      return fb;
    },
  });

  const sculptureKey = WING_SCULPTURE_MAP[categoryId] || null;
  const sculptureAnchor = new THREE.Group();
  sculptureAnchor.position.set(0, 1.16, pedZ);
  group.add(sculptureAnchor);

  const buildFallbackUrn = () => {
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
    urn.castShadow = true;
    return urn;
  };

  if (sculptureKey) {
    mountAsyncModel(sculptureAnchor, sculptureKey, {
      fallbackBuilder: buildFallbackUrn,
    });
  } else {
    sculptureAnchor.add(buildFallbackUrn());
  }

  // Luminous glazed North lunette window above WALL_H
  addEndLunette(group, staticArch, width, fixedZ, rotY, materials, true);
}

function addEndLunette(group, staticArch, width, zPos, rotY, materials, glazed) {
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
  staticArch.add(semi);

  const frame = new TrimBatch();
  const metal = materials.darkBronzeMat;
  const arc = (r, tube) => new THREE.TorusGeometry(r, tube, 8, 56, Math.PI).scale(1, scaleY, 1);
  frame.add(materials.columnMat, arc(halfW - .08, .116), 0, 0, .068);
  frame.add(materials.trimMat, arc(halfW - .24, .038), 0, 0, .059);
  if (glazed) {
    frame.box(metal, width, .085, .092, 0, .041, .048);
    for (const r of [.32, .77]) frame.add(metal, arc(halfW * r, .038), 0, 0, .049);
    for (let i = 1; i < 12; i++) {
      const a = i * Math.PI / 12;
      const ex = Math.cos(a) * (halfW - .19);
      const ey = Math.sin(a) * (VAULT_RISE - .095);
      frame.box(metal, Math.hypot(ex, ey), .04, .052,
        ex / 2, ey / 2, .037, Math.atan2(ey, ex));
    }
    frame.add(materials.trimMat, new THREE.CircleGeometry(.33, 24, 0, Math.PI), 0, 0, .098);
  }
  frame.finish(group, 'lunette', new THREE.Vector3(0, WALL_H, zPos), rotY);
}

function addNiche(group, origin, yaw, mats, focal = false) {
  const b = new TrimBatch();
  const w = focal ? 2.55 : 1.78;
  const bottom = WAINSCOT_H + CHAIR_RAIL_H + .16;
  const h = focal ? 3.32 : 2.58;
  const center = bottom + h / 2;
  const linear = mats.categoryPalette.joinery;
  const field = mats.wallMat.clone();
  field.userData = { shared: false };
  field.color.lerp(mats.accentColor, .68).multiplyScalar(.64);
  if (linear) {
    b.add(field, new THREE.PlaneGeometry(w, h), 0, center, .018);
    b.frame(mats.columnMat, w, h, .132, .119, 0, center, 0, true);
    b.frame(mats.trimMat, w - .12, h - .12, .021, .04, 0, center, .017, true);
    if (linear === 'lattice') {
      for (let i = -3; i <= 3; i++) {
        b.box(mats.walnutDarkMat, .016, h - .14, .022, w * i / 8, center, .036);
      }
    }
  } else {
    const r = w / 2;
    const spring = bottom + h - r;
    b.add(field, new THREE.PlaneGeometry(w, h - r), 0, bottom + (h - r) / 2, .018);
    b.add(field, new THREE.CircleGeometry(r, 48, 0, Math.PI), 0, spring, .018);
    for (const [radius, tube, material] of [
      [r + .076, .105, mats.limestoneMat], [r - .031, .024, mats.trimMat],
      [r + .19, .035, mats.columnMat],
    ]) {
      b.add(material, new THREE.TorusGeometry(radius, tube, 10, 48, Math.PI), 0, spring, .067);
      for (const sign of [-1, 1]) {
        b.add(material, new THREE.CylinderGeometry(tube, tube, h - r, 10),
          sign * radius, (bottom + spring) / 2, .067);
      }
    }
    for (const sign of [-1, 1]) {
      b.box(mats.columnMat, .32, .089, .23, sign * (r + .079), spring, .072);
    }
    b.box(mats.columnMat, .19, .34, .24, 0, bottom + h + .09, .069);
  }
  b.box(mats.columnMat, w + .54, .112, .256, 0, bottom - .052, .08);
  b.box(mats.trimMat, w + .51, .021, .267, 0, bottom - .092, .08);
  if (focal) {
    for (const sign of [-1, 1]) {
      b.frame(mats.limestoneMat, 2.66, 3.23, .08, .052, sign * 3.61, 3.22, 0, linear);
    }
  }
  b.finish(group, 'niche', origin, yaw);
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
  tex.anisotropy = getQualityProfile().anisotropy;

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
