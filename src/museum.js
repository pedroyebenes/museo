import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';
import { buildRoomShell } from './wallBuilder.js';
import { getAuthorRoomMaterials } from './materials.js';
import { createMuseumBench, createWallTrackLighting } from './museumProps.js';
import {
  getPaintingLayoutExtents,
  computePaintingCenterY,
  PAINTING_LAYOUT,
} from './paintings.js';

const MIN_HEIGHT = 4.4;
const MIN_SIDE = 6.8;
const DEFAULT_PAINTING_Y = 1.6;

export function buildAuthorRoom(scene, config) {
  const {
    author,
    authorId = author,
    categoryId = null,
    categoryLabel = 'Categoría',
    paintings = [],
    bio = null,
    exitDoorInfo = null,
  } = config;

  const walls = partitionPaintings(paintings);

  const width = Math.max(MIN_SIDE, wallSpanNeeded(walls.N));
  const depth = Math.max(
    MIN_SIDE,
    wallSpanNeeded(walls.W),
    wallSpanNeeded(walls.E),
  );
  const height = Math.max(MIN_HEIGHT, roomHeightNeeded(paintings));

  const group = new THREE.Group();
  group.name = `room:author:${authorId}`;
  const exitDestination = categoryId
    ? { kind: 'category', categoryId }
    : { kind: 'hub' };

  const materials = getAuthorRoomMaterials(author, categoryId);

  const { segments, triggers, doorInteractables } = buildRoomShell(group, {
    width,
    depth,
    height,
    materials,
    skylightCeiling: true,
    walls: [
      { side: 'N', doors: [] },
      { side: 'E', doors: [] },
      { side: 'W', doors: [] },
      {
        side: 'S',
        doors: [
          {
            position: 0,
            label: categoryId ? categoryLabel : 'Gran Atrio',
            arrow: '←',
            signShape: 'return',
            destination: exitDestination,
            doorInfo: exitDoorInfo,
          },
        ],
      },
    ],
  });

  const slots = [];
  const slotsBySide = { N: [], E: [], W: [] };

  if (walls.N.length > 0) {
    layoutSlots(slots, slotsBySide.N, {
      paintings: walls.N,
      fixedAxis: 'z',
      fixedValue: -depth / 2 + 0.06,
      normal: new THREE.Vector3(0, 0, 1),
      rotY: 0,
    });
    createWallTrackLighting(group, {
      axis: 'x',
      fixed: -depth / 2,
      normalIn: new THREE.Vector3(0, 0, 1),
      length: width,
      height,
      slots: slotsBySide.N,
      materials,
    });
  }

  if (walls.E.length > 0) {
    layoutSlots(slots, slotsBySide.E, {
      paintings: walls.E,
      fixedAxis: 'x',
      fixedValue: width / 2 - 0.06,
      normal: new THREE.Vector3(-1, 0, 0),
      rotY: -Math.PI / 2,
    });
    createWallTrackLighting(group, {
      axis: 'z',
      fixed: width / 2,
      normalIn: new THREE.Vector3(-1, 0, 0),
      length: depth,
      height,
      slots: slotsBySide.E,
      materials,
    });
  }

  if (walls.W.length > 0) {
    layoutSlots(slots, slotsBySide.W, {
      paintings: walls.W,
      fixedAxis: 'x',
      fixedValue: -width / 2 + 0.06,
      normal: new THREE.Vector3(1, 0, 0),
      rotY: Math.PI / 2,
    });
    createWallTrackLighting(group, {
      axis: 'z',
      fixed: -width / 2,
      normalIn: new THREE.Vector3(1, 0, 0),
      length: depth,
      height,
      slots: slotsBySide.W,
      materials,
    });
  }

  if (bio) {
    addAuthorBioPlaque(group, author, bio, width, depth, materials);
  }

  const hasBench = width >= 7.2 && depth >= 7.2;
  if (hasBench) {
    const bench = createMuseumBench({
      length: 2.2,
      depth: 0.72,
      materials,
      x: 0,
      z: 0,
      rotationY: 0,
    });
    group.add(bench.group);
    segments.push(...bench.colliderSegments);
  }

  scene.add(group);

  const spawnZ = depth / 2 - Math.min(2.8, depth * 0.24);
  const defaultSpawn = {
    position: new THREE.Vector3(0, DEFAULT_PAINTING_Y, spawnZ),
    yaw: 0,
  };

  return {
    group,
    slots,
    segments,
    triggers,
    doorInteractables,
    dimensions: { width, depth, height: height + 0.6, ceilingHeight: height },
    author,
    authorId,
    categoryId,
    kind: 'author',
    spawn: {
      fromCategory: defaultSpawn,
      fromHub: defaultSpawn,
      initial: defaultSpawn,
      ...buildPaintingSpawns(slots, paintings, width, depth, hasBench),
    },
  };
}

function buildPaintingSpawns(slots, paintings, roomWidth, roomDepth, hasBench) {
  const spawns = {};
  const maxX = roomWidth / 2 - 0.85;
  const maxZ = roomDepth / 2 - 0.85;

  for (let i = 0; i < paintings.length; i++) {
    const slot = slots[i];
    if (!slot) continue;
    const dims = paintings[i].dimensions;
    const maxSpanM = dims ? Math.max(dims.width, dims.height) * 0.01 : 2.0;
    const viewDist = Math.max(2.0, Math.min(6.0, maxSpanM * 1.15));

    const pos = slot.position
      .clone()
      .add(slot.normal.clone().multiplyScalar(viewDist));
    pos.y = DEFAULT_PAINTING_Y;
    pos.x = Math.max(-maxX, Math.min(maxX, pos.x));
    pos.z = Math.max(-maxZ, Math.min(maxZ, pos.z));

    // Keep spawn out of central bench footprint if present
    if (hasBench && Math.abs(pos.x) < 1.5 && Math.abs(pos.z) < 0.82) {
      if (Math.abs(slot.normal.z) > 0.5) {
        pos.z = -0.92;
      } else {
        pos.x = Math.sign(pos.x || -slot.normal.x) * 1.56;
      }
    }

    const yaw = Math.atan2(slot.normal.x, slot.normal.z);
    spawns[`atPainting:${paintings[i].id}`] = { position: pos, yaw };
  }
  return spawns;
}

function partitionPaintings(paintings) {
  const walls = { N: [], E: [], W: [] };
  const spans = { N: 0, E: 0, W: 0 };
  const counts = { N: 0, E: 0, W: 0 };
  const sides = ['N', 'E', 'W'];
  const entries = paintings
    .map((painting, index) => ({
      painting,
      index,
      width: getPaintingLayoutExtents(painting).width,
    }))
    .sort((a, b) => b.width - a.width || a.index - b.index);

  for (const entry of entries) {
    const side = sides.reduce((best, candidate) => {
      if (counts[candidate] === 0 && counts[best] > 0) return candidate;
      if (counts[candidate] > 0 && counts[best] === 0) return best;

      const candidateSpan = spanAfterAdding(
        spans[candidate],
        counts[candidate],
        entry.width,
      );
      const bestSpan = spanAfterAdding(spans[best], counts[best], entry.width);
      if (candidateSpan !== bestSpan) {
        return candidateSpan < bestSpan ? candidate : best;
      }
      return counts[candidate] < counts[best] ? candidate : best;
    });
    spans[side] = spanAfterAdding(spans[side], counts[side], entry.width);
    counts[side] += 1;
    walls[side].push({ painting: entry.painting, index: entry.index });
  }

  for (const side of sides) {
    walls[side].sort((a, b) => a.index - b.index);
  }

  return walls;
}

function spanAfterAdding(currentSpan, count, width) {
  return currentSpan + (count > 0 ? PAINTING_LAYOUT.paintingGap : 0) + width;
}

function wallContentSpan(paintingsOnWall) {
  if (paintingsOnWall.length === 0) return 0;

  const { paintingGap } = PAINTING_LAYOUT;
  const widths = paintingsOnWall.map(
    (entry) => getPaintingLayoutExtents(entry.painting).width,
  );
  const sum = widths.reduce((total, w) => total + w, 0);
  const gaps = Math.max(0, paintingsOnWall.length - 1) * paintingGap;
  return sum + gaps;
}

function wallSpanNeeded(paintingsOnWall) {
  if (paintingsOnWall.length === 0) return 0;

  return wallContentSpan(paintingsOnWall) + PAINTING_LAYOUT.wallPadding * 2;
}

function roomHeightNeeded(paintings) {
  const { ceilingClearance } = PAINTING_LAYOUT;
  let maxTop = MIN_HEIGHT;

  for (const painting of paintings) {
    const { canvasH } = getPaintingLayoutExtents(painting);
    const y = computePaintingCenterY(canvasH);
    const top =
      y + canvasH / 2 + PAINTING_LAYOUT.frameThickness + ceilingClearance;
    maxTop = Math.max(maxTop, top);
  }

  return maxTop;
}

function layoutSlots(slots, sideList, opts) {
  const { paintings, fixedAxis, fixedValue, normal, rotY } = opts;
  const { paintingGap } = PAINTING_LAYOUT;

  const sizes = paintings.map((entry) => {
    const { width, canvasH } = getPaintingLayoutExtents(entry.painting);
    return { w: width, h: canvasH, index: entry.index };
  });

  const totalWidth =
    sizes.reduce((sum, size) => sum + size.w, 0) +
    Math.max(0, paintings.length - 1) * paintingGap;
  let along = -totalWidth / 2;

  for (let i = 0; i < paintings.length; i++) {
    const { w, h, index } = sizes[i];
    along += w / 2;
    const y = computePaintingCenterY(h);
    const position =
      fixedAxis === 'x'
        ? new THREE.Vector3(fixedValue, y, along)
        : new THREE.Vector3(along, y, fixedValue);
    const slot = { position, normal: normal.clone(), rotationY: rotY };
    slots[index] = slot;
    sideList.push(slot);
    along += w / 2 + paintingGap;
  }
}

function addAuthorBioPlaque(group, author, bio, roomWidth, depth, materials) {
  const { isMobile } = getQualityProfile();
  const W_PX = isMobile ? 640 : 900;
  const H_PX = isMobile ? 480 : 680;
  const c = document.createElement('canvas');
  c.width = W_PX;
  c.height = H_PX;
  const ctx = c.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, H_PX);
  bg.addColorStop(0, '#211c18');
  bg.addColorStop(1, '#161310');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W_PX, H_PX);

  ctx.strokeStyle = '#c9a66b';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, W_PX - 24, H_PX - 24);
  ctx.strokeStyle = 'rgba(245, 238, 220, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, W_PX - 56, H_PX - 56);

  let y = 66;
  ctx.fillStyle = '#f7f1e3';
  ctx.font = 'italic 600 48px Georgia, "Times New Roman", serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  const title = bio.fullName || author;
  y = drawWrappedText(ctx, title, W_PX / 2, y, W_PX - 120, 56);

  ctx.fillStyle = '#d8b980';
  ctx.font = '600 30px Georgia, serif';
  y += 14;
  ctx.fillText(bio.years || '', W_PX / 2, y);
  y += 42;

  if (bio.origin) {
    ctx.fillStyle = '#c8baa2';
    ctx.font = 'italic 25px Georgia, serif';
    y = drawWrappedText(ctx, bio.origin, W_PX / 2, y, W_PX - 140, 34);
    y += 10;
  }

  ctx.strokeStyle = 'rgba(201, 166, 107, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(180, y + 12);
  ctx.lineTo(W_PX - 180, y + 12);
  ctx.stroke();
  y += 38;

  if (bio.bio) {
    ctx.fillStyle = '#e6dfd0';
    ctx.font = '400 27px Georgia, serif';
    ctx.textAlign = 'left';
    drawWrappedText(ctx, bio.bio, 76, y, W_PX - 152, 38);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const w = 1.32;
  const h = w * (H_PX / W_PX);
  const plaqueY = 1.88;

  // Position cleanly between the South return doorway pilaster (-1.25) and the SW corner (-roomWidth/2)
  const leftBound = -roomWidth / 2 + 0.35 + w / 2;
  const rightBound = -1.35 - w / 2;
  const plaqueX = Math.max(-2.4, Math.min(rightBound, (leftBound + rightBound) / 2));

  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: false });
  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  plaque.position.set(plaqueX, plaqueY, depth / 2 - 0.065);
  plaque.rotation.y = Math.PI;
  group.add(plaque);

  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.07, h + 0.07, 0.03),
    materials.darkBronzeMat,
  );
  frame.position.set(plaqueX, plaqueY, depth / 2 - 0.045);
  group.add(frame);
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text).split(/\s+/);
  let line = '';
  let curY = y;
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, curY);
      line = word;
      curY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}
