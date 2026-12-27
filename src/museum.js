import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';
import { CPU_CANVAS } from './textureUtils.js';
import { buildRoomShell } from './wallBuilder.js';
import { freezeStaticRoom } from './architecture.js';
import { getAuthorRoomMaterials } from './materials.js';
import {
  createMuseumBench,
  createRoomTrackLighting,
  addConsole,
  addSconce,
  addDisplayCases,
  getBenchModelKey,
  getSconceModelKey,
} from './museumProps.js';
import {
  getPaintingLayoutExtents,
  computePaintingCenterY,
  PAINTING_LAYOUT,
} from './paintings.js';
import { createDustMotes } from './atmosphere.js';
import { createFloorReflection } from './floorReflection.js';

const MIN_HEIGHT = 4.4;
const MIN_SIDE = 6.8;
const DEFAULT_PAINTING_Y = 1.6;

// Room above the cornice taken by the ceiling and the skylight.
export const AUTHOR_ROOF_HEIGHT = 0.6;

export function computeAuthorRoomSize(paintings, walls = partitionPaintings(paintings)) {
  return {
    width: Math.max(MIN_SIDE, wallSpanNeeded(walls.N, { axialNorth: true })),
    depth: Math.max(MIN_SIDE, wallSpanNeeded(walls.W), wallSpanNeeded(walls.E)),
    height: Math.max(MIN_HEIGHT, roomHeightNeeded(paintings)),
  };
}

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

  const { width, depth, height } = computeAuthorRoomSize(paintings, walls);

  const group = new THREE.Group();
  group.name = `room:author:${authorId}`;
  const exitDestination = categoryId
    ? { kind: 'category', categoryId }
    : { kind: 'hub' };

  const materials = getAuthorRoomMaterials(author, categoryId);

  const { floorMesh, segments, doorInteractables } = buildRoomShell(group, {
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
  const trackWalls = [];

  if (walls.N.length > 0) {
    layoutSlots(slots, slotsBySide.N, {
      side: 'N',
      paintings: walls.N,
      fixedAxis: 'z',
      fixedValue: -depth / 2 + 0.06,
      normal: new THREE.Vector3(0, 0, 1),
      rotY: 0,
    });
    trackWalls.push({
      axis: 'x',
      fixed: -depth / 2,
      normalIn: new THREE.Vector3(0, 0, 1),
      length: width,
      height,
      slots: slotsBySide.N,
    });
  }

  if (walls.E.length > 0) {
    layoutSlots(slots, slotsBySide.E, {
      side: 'E',
      paintings: walls.E,
      fixedAxis: 'x',
      fixedValue: width / 2 - 0.06,
      normal: new THREE.Vector3(-1, 0, 0),
      rotY: -Math.PI / 2,
    });
    trackWalls.push({
      axis: 'z',
      fixed: width / 2,
      normalIn: new THREE.Vector3(-1, 0, 0),
      length: depth,
      height,
      slots: slotsBySide.E,
    });
  }

  if (walls.W.length > 0) {
    layoutSlots(slots, slotsBySide.W, {
      side: 'W',
      paintings: walls.W,
      fixedAxis: 'x',
      fixedValue: -width / 2 + 0.06,
      normal: new THREE.Vector3(1, 0, 0),
      rotY: Math.PI / 2,
    });
    trackWalls.push({
      axis: 'z',
      fixed: -width / 2,
      normalIn: new THREE.Vector3(1, 0, 0),
      length: depth,
      height,
      slots: slotsBySide.W,
    });
  }

  if (trackWalls.length > 0) {
    createRoomTrackLighting(group, trackWalls, materials);
  }

  if (bio) {
    addAuthorBioPlaque(group, author, bio, width, depth, materials);
  }

  const consoleX = Math.min(2.8, (width / 2 + 1.35) / 2);
  addConsole(group, consoleX, depth / 2, {
    ornamentKey: categoryId === 'arte-japones' ? 'bonsai_japan' : 'urn_marble',
  });
  addSconce(group, consoleX, 2.08, depth / 2 - .003, Math.PI, 1, {
    modelKey: getSconceModelKey(categoryId),
  });

  const hasVitrine = width >= 9.6 && depth >= 9.6;
  const hasBench = width >= 7.2 && depth >= 7.2;
  if (hasVitrine) {
    addDisplayCases(group, [{ x: 0, z: -1.65, yaw: 0 }]);
  }
  if (hasBench) {
    const bench = createMuseumBench({
      length: 2.2,
      depth: 0.72,
      materials,
      x: 0,
      z: hasVitrine ? 1.15 : 0,
      rotationY: 0,
      modelKey: getBenchModelKey(categoryId),
    });
    group.add(bench.group);
  }

  const quality = getQualityProfile();
  let floorReflection = null;
  if (quality.enableFloorReflections) {
    const refl = createFloorReflection(
      new THREE.PlaneGeometry(width - 0.16, depth - 0.16),
      {
        surface: materials.categoryPalette?.useStoneAuthorFloor ? 'marble' : 'parquet',
        quality,
      },
    );
    if (refl) group.add(refl);
    floorReflection = refl;
  }
  if (quality.enableDustMotes) {
    group.add(
      createDustMotes({
        kind: 'box',
        width: width * 0.55,
        depth: depth * 0.55,
        minY: 2.1,
        maxY: height - 0.3,
        count: 45,
      }),
    );
  }

  freezeStaticRoom(group);
  scene.add(group);

  const spawnZ = depth / 2 - Math.min(2.8, depth * 0.24);
  const defaultSpawn = {
    position: new THREE.Vector3(0, DEFAULT_PAINTING_Y, spawnZ),
    yaw: 0,
  };

  const dimensions = { width, depth, height: height + AUTHOR_ROOF_HEIGHT, ceilingHeight: height };

  return {
    group,
    floorMesh,
    floorReflection,
    paintings,
    slots,
    segments,
    doorInteractables,
    dimensions,
    author,
    authorId,
    categoryId,
    kind: 'author',
    spawn: {
      fromCategory: defaultSpawn,
      fromHub: defaultSpawn,
      initial: defaultSpawn,
      ...buildPaintingSpawns(slots, paintings, dimensions),
    },
  };
}

export function computePaintingViewPose(slot, painting, roomDimensions = {}, aspect = 1.45) {
  const roomWidth = roomDimensions.width ?? MIN_SIDE;
  const roomDepth = roomDimensions.depth ?? MIN_SIDE;
  const ceilingHeight = roomDimensions.ceilingHeight ?? roomDimensions.height ?? MIN_HEIGHT;
  const maxX = roomWidth / 2 - 0.85;
  const maxZ = roomDepth / 2 - 0.85;
  const tanHalfV = Math.tan((68 * Math.PI) / 360);
  const effectiveAspect = Math.max(
    0.42,
    Math.min(2.2, Number.isFinite(aspect) && aspect > 0 ? aspect : 1.45),
  );
  const tanHalfH = tanHalfV * effectiveAspect;

  const dims = painting?.dimensions;
  const w = dims?.width > 0 ? dims.width * 0.01 : 2.0;
  const h = dims?.height > 0 ? dims.height * 0.01 : 2.0;
  const idealDist = Math.max(
    (h * 0.5) / (tanHalfV * 0.72),
    (w * 0.5) / (tanHalfH * 0.82),
  );
  const viewDist = Math.max(0.95, Math.min(12.5, idealDist));

  const pos = slot.position
    .clone()
    .add(slot.normal.clone().multiplyScalar(viewDist));
  pos.x = Math.max(-maxX, Math.min(maxX, pos.x));
  pos.z = Math.max(-maxZ, Math.min(maxZ, pos.z));
  pos.y =
    slot.position.y > 2.35
      ? Math.max(DEFAULT_PAINTING_Y, Math.min(ceilingHeight - 0.55, slot.position.y - 0.65))
      : DEFAULT_PAINTING_Y;

  const actualDist = Math.hypot(pos.x - slot.position.x, pos.z - slot.position.z);
  const dy = slot.position.y - pos.y;
  const pitch =
    Math.abs(dy) > 0.35
      ? Math.max(-0.35, Math.min(Math.PI / 4, Math.atan2(dy, Math.max(0.8, actualDist))))
      : 0;

  const yaw = Math.atan2(slot.normal.x, slot.normal.z);
  return { position: pos, yaw, pitch };
}

export function getOrderedPaintingEntries(slots = [], paintings = []) {
  const entries = [];
  for (let i = 0; i < paintings.length; i++) {
    const slot = slots[i];
    const painting = paintings[i];
    if (!slot || !painting) continue;
    entries.push({ painting, slot, index: i });
  }
  const sideOrder = { W: 0, N: 1, E: 2 };
  entries.sort((a, b) => {
    const sa = sideOrder[a.slot.side] ?? 3;
    const sb = sideOrder[b.slot.side] ?? 3;
    if (sa !== sb) return sa - sb;
    if (a.slot.side === 'W') return b.slot.position.z - a.slot.position.z;
    if (a.slot.side === 'N') return a.slot.position.x - b.slot.position.x;
    if (a.slot.side === 'E') return a.slot.position.z - b.slot.position.z;
    return a.index - b.index;
  });
  return entries;
}

function buildPaintingSpawns(slots, paintings, roomDimensions) {
  const spawns = {};
  for (let i = 0; i < paintings.length; i++) {
    const slot = slots[i];
    if (!slot) continue;
    spawns[`atPainting:${paintings[i].id}`] = computePaintingViewPose(
      slot,
      paintings[i],
      roomDimensions,
      1.45,
    );
  }
  return spawns;
}

function partitionPaintings(paintings) {
  const walls = { N: [], E: [], W: [] };
  const spans = { N: 0, E: 0, W: 0 };
  const counts = { N: 0, E: 0, W: 0 };
  const sides = ['N', 'E', 'W'];

  // Curatorial axial sightline: reserve paintings[0] (signature work) for the North wall
  const allEntries = paintings.map((painting, index) => ({
    painting,
    index,
    width: getPaintingLayoutExtents(painting).width,
  }));

  let restEntries = allEntries;
  if (allEntries.length > 0) {
    const hero = allEntries[0];
    walls.N.push({ painting: hero.painting, index: hero.index });
    spans.N = spanAfterAdding(spans.N, counts.N, hero.width);
    counts.N = 1;
    restEntries = allEntries
      .slice(1)
      .sort((a, b) => b.width - a.width || a.index - b.index);
  }

  for (const entry of restEntries) {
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

  // Place the signature work (index 0) squarely in the center of the North wall
  if (walls.N.length > 1) {
    const heroPos = walls.N.findIndex((e) => e.index === 0);
    if (heroPos !== -1) {
      const [hero] = walls.N.splice(heroPos, 1);
      walls.N.unshift(hero);
    }
  }

  return walls;
}

/**
 * Pure layout helper for the North wall that anchors the signature painting (index 0)
 * at exactly x = 0 and balances remaining paintings to its left and right.
 */
export function computeNorthWallLayout(
  paintingsOnNorth = [],
  paintingGap = PAINTING_LAYOUT.paintingGap,
) {
  if (!Array.isArray(paintingsOnNorth) || paintingsOnNorth.length === 0) {
    return { placements: [], requiredContentSpan: 0 };
  }

  const measured = paintingsOnNorth.map((entry) => {
    const { width, canvasH, framePad, labelScale } = getPaintingLayoutExtents(entry.painting);
    return { entry, w: width, h: canvasH, framePad, labelScale };
  });

  const heroIdx = measured.findIndex((m) => m.entry.index === 0);
  if (heroIdx === -1) {
    const totalWidth =
      measured.reduce((sum, m) => sum + m.w, 0) +
      Math.max(0, measured.length - 1) * paintingGap;
    let along = -totalWidth / 2;
    const placements = measured.map((m) => {
      along += m.w / 2;
      const x = along;
      along += m.w / 2 + paintingGap;
      return { ...m, x };
    });
    return { placements, requiredContentSpan: totalWidth };
  }

  const [hero] = measured.splice(heroIdx, 1);
  const left = [];
  const right = [];
  let leftExtent = hero.w / 2;
  let rightExtent = hero.w / 2;

  for (const item of measured) {
    const nextLeft = leftExtent + paintingGap + item.w;
    const nextRight = rightExtent + paintingGap + item.w;
    if (nextLeft <= nextRight) {
      left.push(item);
      leftExtent = nextLeft;
    } else {
      right.push(item);
      rightExtent = nextRight;
    }
  }

  const placements = [{ ...hero, x: 0 }];
  let cursorLeft = -hero.w / 2 - paintingGap;
  for (const item of left) {
    const x = cursorLeft - item.w / 2;
    placements.push({ ...item, x });
    cursorLeft -= item.w + paintingGap;
  }

  let cursorRight = hero.w / 2 + paintingGap;
  for (const item of right) {
    const x = cursorRight + item.w / 2;
    placements.push({ ...item, x });
    cursorRight += item.w + paintingGap;
  }

  placements.sort((a, b) => a.x - b.x);
  return {
    placements,
    requiredContentSpan: 2 * Math.max(leftExtent, rightExtent),
  };
}

function spanAfterAdding(currentSpan, count, width) {
  return currentSpan + (count > 0 ? PAINTING_LAYOUT.paintingGap : 0) + width;
}

function wallContentSpan(paintingsOnWall, { axialNorth = false } = {}) {
  if (paintingsOnWall.length === 0) return 0;

  if (axialNorth) {
    return computeNorthWallLayout(paintingsOnWall).requiredContentSpan;
  }

  const { paintingGap } = PAINTING_LAYOUT;
  const widths = paintingsOnWall.map(
    (entry) => getPaintingLayoutExtents(entry.painting).width,
  );
  const sum = widths.reduce((total, w) => total + w, 0);
  const gaps = Math.max(0, paintingsOnWall.length - 1) * paintingGap;
  return sum + gaps;
}

function wallSpanNeeded(paintingsOnWall, opts = {}) {
  if (paintingsOnWall.length === 0) return 0;

  return wallContentSpan(paintingsOnWall, opts) + PAINTING_LAYOUT.wallPadding * 2;
}

function roomHeightNeeded(paintings) {
  const { ceilingClearance } = PAINTING_LAYOUT;
  let maxTop = MIN_HEIGHT;

  for (const painting of paintings) {
    const { canvasH, framePad, labelScale } = getPaintingLayoutExtents(painting);
    const y = computePaintingCenterY(canvasH, framePad, labelScale);
    const top = y + canvasH / 2 + framePad + ceilingClearance;
    maxTop = Math.max(maxTop, top);
  }

  return maxTop;
}

function layoutSlots(slots, sideList, opts) {
  const { side, paintings, fixedAxis, fixedValue, normal, rotY } = opts;
  const { paintingGap } = PAINTING_LAYOUT;

  if (side === 'N') {
    const { placements } = computeNorthWallLayout(paintings, paintingGap);
    for (const p of placements) {
      const y = computePaintingCenterY(p.h, p.framePad, p.labelScale);
      const slot = {
        side,
        position: new THREE.Vector3(p.x, y, fixedValue),
        normal: normal.clone(),
        rotationY: rotY,
      };
      slots[p.entry.index] = slot;
      sideList.push(slot);
    }
    return;
  }

  const sizes = paintings.map((entry) => {
    const { width, canvasH, framePad, labelScale } = getPaintingLayoutExtents(entry.painting);
    return { w: width, h: canvasH, framePad, labelScale, index: entry.index };
  });

  const totalWidth =
    sizes.reduce((sum, size) => sum + size.w, 0) +
    Math.max(0, paintings.length - 1) * paintingGap;
  let along = -totalWidth / 2;

  for (let i = 0; i < paintings.length; i++) {
    const { w, h, framePad, labelScale, index } = sizes[i];
    along += w / 2;
    const y = computePaintingCenterY(h, framePad, labelScale);
    const position =
      fixedAxis === 'x'
        ? new THREE.Vector3(fixedValue, y, along)
        : new THREE.Vector3(along, y, fixedValue);
    const slot = { side, position, normal: normal.clone(), rotationY: rotY };
    slots[index] = slot;
    sideList.push(slot);
    along += w / 2 + paintingGap;
  }
}

function addAuthorBioPlaque(group, author, bio, roomWidth, depth, materials) {
  const { plaqueScale, anisotropy } = getQualityProfile();
  const LW = 900;
  const LH = 680;
  const scale = plaqueScale;
  const c = document.createElement('canvas');
  c.width = Math.round(LW * scale);
  c.height = Math.round(LH * scale);
  const ctx = c.getContext('2d', CPU_CANVAS);
  ctx.scale(scale, scale);

  const bg = ctx.createLinearGradient(0, 0, 0, LH);
  bg.addColorStop(0, '#211c18');
  bg.addColorStop(1, '#161310');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, LW, LH);

  ctx.strokeStyle = '#c9a66b';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, LW - 24, LH - 24);
  ctx.strokeStyle = 'rgba(245, 238, 220, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, LW - 56, LH - 56);

  let y = 66;
  ctx.fillStyle = '#f7f1e3';
  ctx.font = 'italic 600 48px Georgia, "Times New Roman", serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  const title = bio.fullName || author;
  y = drawWrappedText(ctx, title, LW / 2, y, LW - 120, 56);

  ctx.fillStyle = '#d8b980';
  ctx.font = '600 30px Georgia, serif';
  y += 14;
  ctx.fillText(bio.years || '', LW / 2, y);
  y += 42;

  if (bio.origin) {
    ctx.fillStyle = '#c8baa2';
    ctx.font = 'italic 25px Georgia, serif';
    y = drawWrappedText(ctx, bio.origin, LW / 2, y, LW - 140, 34);
    y += 10;
  }

  ctx.strokeStyle = 'rgba(201, 166, 107, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(180, y + 12);
  ctx.lineTo(LW - 180, y + 12);
  ctx.stroke();
  y += 38;

  if (bio.bio) {
    const bioMaxW = LW - 152;
    const availH = Math.max(60, LH - 44 - y);
    const presets = [
      { size: 27, lineHeight: 38 },
      { size: 25, lineHeight: 34 },
      { size: 23, lineHeight: 31 },
      { size: 21, lineHeight: 28 },
    ];
    let chosen = presets[presets.length - 1];
    let lines = [];
    for (const preset of presets) {
      ctx.font = `400 ${preset.size}px Georgia, serif`;
      lines = wrapLines(ctx, bio.bio, bioMaxW);
      if (lines.length * preset.lineHeight <= availH) {
        chosen = preset;
        break;
      }
    }
    ctx.fillStyle = '#e6dfd0';
    ctx.font = `400 ${chosen.size}px Georgia, serif`;
    ctx.textAlign = 'left';
    const maxLines = Math.max(1, Math.floor(availH / chosen.lineHeight));
    const displayLines = lines.slice(0, maxLines);
    if (lines.length > maxLines) {
      displayLines[maxLines - 1] = ellipsizeText(
        ctx,
        `${displayLines[maxLines - 1]} ${lines.slice(maxLines).join(' ')}`,
        bioMaxW,
      );
    }
    for (const line of displayLines) {
      ctx.fillText(line, 76, y);
      y += chosen.lineHeight;
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;

  const w = 1.32;
  const h = w * (LH / LW);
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

function wrapLines(ctx, text, maxWidth) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function ellipsizeText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ell = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + ell).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + ell;
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight) {
  let curY = y;
  for (const line of wrapLines(ctx, text, maxWidth)) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}
