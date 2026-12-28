import assert from 'node:assert/strict';
import test from 'node:test';
import { computeNorthWallLayout, computeAuthorRoomFurnishings } from '../src/museum.js';
import { getPaintingLayoutExtents, PAINTING_LAYOUT } from '../src/paintings.js';

function makePainting(id, widthCm, heightCm = 100) {
  return {
    index: id,
    painting: {
      id: `p-${id}`,
      category: 'barroco',
      dimensions: { width: widthCm, height: heightCm },
    },
  };
}

test('computeNorthWallLayout keeps hero painting (index 0) centered at x=0 for 1, 2, 3, and 4 paintings', () => {
  const cases = [
    [makePainting(0, 120)],
    [makePainting(0, 120), makePainting(1, 300)],
    [makePainting(0, 90), makePainting(1, 240), makePainting(2, 60)],
    [makePainting(0, 100), makePainting(1, 280), makePainting(2, 80), makePainting(3, 190)],
  ];

  for (const entries of cases) {
    const { placements, requiredContentSpan } = computeNorthWallLayout(entries);
    assert.equal(placements.length, entries.length);

    const hero = placements.find((p) => p.entry.index === 0);
    assert.ok(hero, 'hero must exist');
    assert.equal(hero.x, 0, `expected hero x=0 for ${entries.length} paintings`);

    // Ensure no overlaps and minimum gap on the North wall
    for (let i = 1; i < placements.length; i++) {
      const prev = placements[i - 1];
      const cur = placements[i];
      const gap = cur.x - cur.w / 2 - (prev.x + prev.w / 2);
      assert.ok(
        gap >= PAINTING_LAYOUT.paintingGap - 1e-6,
        `expected gap >= ${PAINTING_LAYOUT.paintingGap}, got ${gap}`,
      );
    }

    // Ensure all paintings fit inside [-requiredContentSpan/2, +requiredContentSpan/2]
    const halfSpan = requiredContentSpan / 2;
    for (const p of placements) {
      const w = getPaintingLayoutExtents(p.entry.painting).width;
      assert.ok(p.x - w / 2 >= -halfSpan - 1e-6);
      assert.ok(p.x + w / 2 <= halfSpan + 1e-6);
    }
  }
});

test('computeAuthorRoomFurnishings keeps vitrine clear of center, walls, plaque, and paintings', () => {
  const sizes = [
    { width: 6.8, depth: 6.8, expectVitrine: false, expectBench: false },
    { width: 9.8, depth: 9.8, expectVitrine: false, expectBench: true },
    { width: 10.6, depth: 9.6, expectVitrine: true, expectBench: true },
    { width: 14.7, depth: 13.2, expectVitrine: true, expectBench: true },
    { width: 18, depth: 16, expectVitrine: true, expectBench: true },
  ];

  const vitrineHalfW = 1.1 / 2;
  const vitrineHalfD = 0.68 / 2;

  for (const { width, depth, expectVitrine, expectBench } of sizes) {
    const f = computeAuthorRoomFurnishings({ width, depth, hasBio: true });

    assert.ok(f.plaque, `expected plaque for ${width}x${depth}`);
    const plaqueLeft = f.plaque.x - f.plaque.w / 2 - f.plaque.framePad;
    const plaqueRight = f.plaque.x + f.plaque.w / 2 + f.plaque.framePad;
    const plaqueBottom = f.plaque.y - f.plaque.h / 2 - f.plaque.framePad;
    assert.ok(plaqueLeft >= -width / 2 + 0.25, `plaque left clips West wall in ${width}x${depth}`);
    assert.ok(plaqueRight <= -1.25, `plaque right clips South pilaster in ${width}x${depth}: ${plaqueRight}`);
    assert.ok(plaqueBottom > 1.13, `plaque bottom clips chair rail in ${width}x${depth}: ${plaqueBottom}`);

    if (expectBench) {
      assert.ok(f.bench, `expected bench for ${width}x${depth}`);
      assert.equal(f.bench.x, 0);
      assert.equal(f.bench.z, 0);
    } else {
      assert.equal(f.bench, null);
    }

    if (expectVitrine) {
      assert.ok(f.vitrine, `expected vitrine for ${width}x${depth}`);
      assert.notEqual(f.vitrine.x, 0);
      assert.ok(Math.abs(f.vitrine.x) >= 1.5, `vitrine too close to center in ${width}x${depth}`);
      assert.ok(
        f.vitrine.x - vitrineHalfW - (-width / 2) >= 0.35,
        `vitrine too close to West wall in ${width}x${depth}`,
      );
      assert.ok(
        depth / 2 - (f.vitrine.z + vitrineHalfD) >= 0.12,
        `vitrine too close to South wall in ${width}x${depth}`,
      );
      assert.ok(
        plaqueLeft - (f.vitrine.x + vitrineHalfW) >= 0.4,
        `vitrine too close to bio plaque in ${width}x${depth}`,
      );
      assert.ok(
        f.vitrine.z - vitrineHalfD > depth / 2 - PAINTING_LAYOUT.wallPadding,
        `vitrine overlaps West wall painting zone in ${width}x${depth}`,
      );
    } else {
      assert.equal(f.vitrine, null, `expected no vitrine for ${width}x${depth}`);
    }
  }
});
