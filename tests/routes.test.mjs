import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRoomUrl,
  resolveRoomRoute,
  routeFromRoomInfo,
} from '../src/routes.js';

const mockCatalog = {
  categoriesById: { impresionismo: { id: 'impresionismo' } },
  authorsById: { monet: { id: 'monet' } },
  paintingsById: {
    'monet-sol': { id: 'monet-sol', authorId: 'monet' },
  },
};

test('resolveRoomRoute resolves painting, author, category, and fallback hub', () => {
  assert.deepEqual(
    resolveRoomRoute(mockCatalog, new URL('https://museo.test/?cuadro=monet-sol')),
    { kind: 'author', authorId: 'monet', paintingId: 'monet-sol' },
  );
  assert.deepEqual(
    resolveRoomRoute(mockCatalog, new URL('https://museo.test/?sala=monet')),
    { kind: 'author', authorId: 'monet' },
  );
  assert.deepEqual(
    resolveRoomRoute(mockCatalog, new URL('https://museo.test/?categoria=impresionismo')),
    { kind: 'category', categoryId: 'impresionismo' },
  );
  assert.deepEqual(
    resolveRoomRoute(mockCatalog, new URL('https://museo.test/?sala=inexistente')),
    { kind: 'hub' },
  );
});

test('routeFromRoomInfo maps room objects cleanly', () => {
  assert.deepEqual(routeFromRoomInfo({ kind: 'hub' }), { kind: 'hub' });
  assert.deepEqual(
    routeFromRoomInfo({ kind: 'category', category: { id: 'impresionismo' } }),
    { kind: 'category', categoryId: 'impresionismo' },
  );
  assert.deepEqual(
    routeFromRoomInfo({ kind: 'author', author: { id: 'monet' }, paintingId: 'monet-sol' }),
    { kind: 'author', authorId: 'monet', paintingId: 'monet-sol' },
  );
});

test('buildRoomUrl preserves quality parameter and strips stale params', () => {
  const loc = new URL('https://museo.test/museo/?calidad=alta&old=1');
  assert.equal(
    buildRoomUrl({ kind: 'author', authorId: 'monet', paintingId: 'monet-sol' }, loc),
    '/museo/?calidad=alta&sala=monet&cuadro=monet-sol',
  );
  assert.equal(buildRoomUrl({ kind: 'hub' }, loc), '/museo/?calidad=alta');
});
