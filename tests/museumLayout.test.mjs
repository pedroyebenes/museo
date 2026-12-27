import assert from 'node:assert/strict';
import test from 'node:test';
import { computeNorthWallLayout } from '../src/museum.js';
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
