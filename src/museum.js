import * as THREE from 'three';
import { getQualityProfile } from './qualityProfile.js';
import { CPU_CANVAS } from './textureUtils.js';
import { buildRoomShell } from './wallBuilder.js';
import { freezeStaticRoom } from './architecture.js';
import {
  getAuthorRoomMaterials,
  registerQualityMaterial,
  applyQualityToMaterial,
} from './materials.js';
import {
  createMuseumBench,
  createRoomTrackLighting,
  addConsole,
  addSconce,
  addDisplayCases,
  getBenchModelKey,
  getSconceModelKey,
  getUnitPlaneGeometry,
  getContactShadowMaterial,
} from './museumProps.js';
import {
  getPaintingLayoutExtents,
  computePaintingCenterY,
  PAINTING_LAYOUT,
} from './paintings.js';
import {
  createDustMotes,
  getAtmosphereMode,
  getAtmosphereVisualParams,
} from './atmosphere.js';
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

export function computeAuthorRoomFurnishings({ width, depth, hasBio = true }) {
  const consoleSpec = {
    x: Math.min(2.8, (width / 2 + 1.35) / 2),
    wallZ: depth / 2,
  };

  let plaque = null;
  if (hasBio) {
    const w = 1.44;
    const h = 1.08;
    const framePad = 0.044;
    const leftBound = -width / 2 + 0.30 + w / 2;
    const rightBound = -1.35 - w / 2;
    const plaqueX = Math.max(-2.45, Math.min(rightBound, (leftBound + rightBound) / 2));
    plaque = {
      x: plaqueX,
      y: 1.76,
      z: depth / 2 - 0.052,
      w,
      h,
      framePad,
    };
  }

  const vitrine =
    width >= 10.6 && depth >= 9.6
      ? { x: -width / 2 + 0.95, z: depth / 2 - 0.50, yaw: Math.PI }
      : null;

  const bench =
    width >= 7.2 && depth >= 7.2
      ? { length: 2.2, depth: 0.72, x: 0, z: 0, rotationY: 0 }
      : null;

  return { console: consoleSpec, plaque, vitrine, bench };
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

  const furnishings = computeAuthorRoomFurnishings({
    width,
    depth,
    hasBio: Boolean(bio),
  });

  if (bio && furnishings.plaque) {
    addAuthorBioPlaque(group, {
      author,
      bio,
      categoryLabel,
      paintingCount: paintings.length,
      placement: furnishings.plaque,
      depth,
      materials,
    });
  }

  const consoleX = furnishings.console.x;
  addConsole(group, consoleX, furnishings.console.wallZ, {
    ornamentKey: categoryId === 'arte-japones' ? 'bonsai_japan' : 'urn_marble',
  });
  addSconce(group, consoleX, 2.08, depth / 2 - .003, Math.PI, 1, {
    modelKey: getSconceModelKey(categoryId),
  });

  if (furnishings.vitrine) {
    addDisplayCases(group, [furnishings.vitrine]);
  }
  if (furnishings.bench) {
    const bench = createMuseumBench({
      ...furnishings.bench,
      materials,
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

function addAuthorBioPlaque(
  group,
  { author, bio, categoryLabel = '', paintingCount = 0, placement, depth, materials },
) {
  const quality = getQualityProfile();
  const LW = 1200;
  const LH = 900;
  const scale = quality.tier === 'high' ? 1.2 : quality.tier === 'medium' ? 1.0 : 0.75;
  const c = document.createElement('canvas');
  c.width = Math.round(LW * scale);
  c.height = Math.round(LH * scale);
  const ctx = c.getContext('2d', CPU_CANVAS);
  ctx.scale(scale, scale);

  const bg = ctx.createLinearGradient(0, 0, 0, LH);
  bg.addColorStop(0, '#faf6ee');
  bg.addColorStop(1, '#ede5d5');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, LW, LH);

  ctx.strokeStyle = 'rgba(155, 126, 82, 0.36)';
  ctx.lineWidth = 3;
  ctx.strokeRect(22, 22, LW - 44, LH - 44);
  ctx.strokeStyle = 'rgba(155, 126, 82, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(34, 34, LW - 68, LH - 68);

  const eyebrowParts = [];
  if (categoryLabel) eyebrowParts.push(categoryLabel);
  if (paintingCount > 0) {
    eyebrowParts.push(`${paintingCount} ${paintingCount === 1 ? 'obra en sala' : 'obras en sala'}`);
  }
  let y = 62;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  if (eyebrowParts.length > 0) {
    ctx.fillStyle = '#866530';
    ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(ellipsizeText(ctx, eyebrowParts.join('  ·  ').toUpperCase(), LW - 160), LW / 2, y);
    y = 104;
  } else {
    y = 88;
  }

  const title = bio.fullName || author;
  const titleMaxW = LW - 160;
  let titleSize = 54;
  let titleLines = [];
  for (const size of [54, 46, 40]) {
    titleSize = size;
    ctx.font = `600 ${size}px Georgia, "Times New Roman", serif`;
    titleLines = wrapLines(ctx, title, titleMaxW);
    if (titleLines.length <= 2) break;
  }
  if (titleLines.length > 2) {
    titleLines = titleLines.slice(0, 2);
    titleLines[1] = ellipsizeText(ctx, titleLines[1], titleMaxW);
  }
  const titleLineH = Math.round(titleSize * 1.18);
  ctx.fillStyle = '#16120e';
  ctx.font = `600 ${titleSize}px Georgia, "Times New Roman", serif`;
  for (const line of titleLines) {
    ctx.fillText(line, LW / 2, y);
    y += titleLineH;
  }

  const metaText = [bio.years, bio.origin].filter(Boolean).join('  ·  ');
  if (metaText) {
    y += 10;
    ctx.fillStyle = '#69502b';
    ctx.font = 'italic 500 28px Georgia, "Times New Roman", serif';
    y = drawWrappedText(ctx, metaText, LW / 2, y, LW - 180, 36);
  }

  const dividerY = y + 26;
  ctx.strokeStyle = 'rgba(176, 138, 73, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(180, dividerY);
  ctx.lineTo(LW / 2 - 22, dividerY);
  ctx.moveTo(LW / 2 + 22, dividerY);
  ctx.lineTo(LW - 180, dividerY);
  ctx.stroke();

  ctx.save();
  ctx.translate(LW / 2, dividerY);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = '#b08a49';
  ctx.fillRect(-5.5, -5.5, 11, 11);
  ctx.restore();

  y = dividerY + 38;

  if (bio.bio) {
    const bioMaxW = LW - 184;
    const availH = Math.max(80, LH - 92 - y);
    const presets = [
      { size: 33, lineHeight: 47 },
      { size: 30, lineHeight: 43 },
      { size: 27, lineHeight: 39 },
      { size: 24, lineHeight: 34 },
    ];
    let chosen = presets[presets.length - 1];
    let lines = [];
    for (const preset of presets) {
      ctx.font = `400 ${preset.size}px Georgia, "Times New Roman", serif`;
      lines = wrapLines(ctx, bio.bio, bioMaxW);
      if (lines.length * preset.lineHeight <= availH) {
        chosen = preset;
        break;
      }
    }
    const maxLines = Math.max(1, Math.floor(availH / chosen.lineHeight));
    const displayLines = lines.slice(0, maxLines);
    if (lines.length > maxLines) {
      displayLines[maxLines - 1] = ellipsizeText(
        ctx,
        `${displayLines[maxLines - 1]} ${lines.slice(maxLines).join(' ')}`,
        bioMaxW,
      );
    }
    const blockH = displayLines.length * chosen.lineHeight;
    let bodyY = y + Math.max(0, Math.round((availH - blockH) * 0.36));

    ctx.fillStyle = '#2a231c';
    ctx.font = `400 ${chosen.size}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'left';
    for (const line of displayLines) {
      ctx.fillText(line, 92, bodyY);
      bodyY += chosen.lineHeight;
    }
  }

  ctx.fillStyle = '#8c7d6a';
  ctx.font = '500 17px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Museo Virtual  ·  Biografía del artista', LW / 2, LH - 52);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = quality.anisotropy;

  const { x: plaqueX, y: plaqueY, z: plaqueZ, w, h, framePad } = placement;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.14,
    emissive: 0xffffff,
    emissiveMap: tex,
    emissiveIntensity: getAtmosphereVisualParams(getAtmosphereMode()).paintingEmissive * 0.78,
  });
  mat.userData.isPlaqueSurface = true;
  registerQualityMaterial(mat, { fallbackRoughness: 0.88 });
  applyQualityToMaterial(mat, quality);

  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  plaque.position.set(plaqueX, plaqueY, plaqueZ);
  plaque.rotation.y = Math.PI;
  group.add(plaque);

  const fillet = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.024, h + 0.024, 0.028),
    materials.brassMat || materials.trimMat,
  );
  fillet.position.set(plaqueX, plaqueY, depth / 2 - 0.036);
  group.add(fillet);

  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(w + framePad * 2, h + framePad * 2, 0.032),
    materials.darkBronzeMat,
  );
  frame.position.set(plaqueX, plaqueY, depth / 2 - 0.026);
  group.add(frame);

  const shadow = new THREE.Mesh(getUnitPlaneGeometry(), getContactShadowMaterial(0.32));
  shadow.scale.set(w + 0.24, h + 0.24, 1);
  shadow.position.set(plaqueX - 0.015, plaqueY - 0.02, depth / 2 - 0.008);
  shadow.rotation.y = Math.PI;
  group.add(shadow);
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
