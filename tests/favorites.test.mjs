import assert from 'node:assert/strict';
import test from 'node:test';
import { createFavoritesStore } from '../src/favorites.js';

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    dump: () => Object.fromEntries(map),
  };
}

test('favorites store persists valid ids, ignores door/unknown ids, and notifies subscribers', () => {
  const storage = makeMemoryStorage({
    'museo:favorites:v1': JSON.stringify(['p1', 'door:hub', 'stale-id', 'p1']),
  });
  const store = createFavoritesStore(storage, { validIds: new Set(['p1', 'p2']) });

  assert.equal(store.has('p1'), true);
  assert.equal(store.has('door:hub'), false);
  assert.equal(store.has('stale-id'), false);
  assert.deepEqual([...store.all()], ['p1']);

  const events = [];
  const unsub = store.subscribe((snap) => events.push([...snap]));

  assert.equal(store.toggle('door:cat'), false);
  assert.equal(store.toggle('unknown'), false);
  assert.equal(store.toggle('p2'), true);
  assert.equal(store.has('p2'), true);
  assert.equal(store.toggle('p1'), false);
  assert.deepEqual(events, [['p1', 'p2'], ['p2']]);

  unsub();
  store.toggle('p1');
  assert.equal(events.length, 2);
});
