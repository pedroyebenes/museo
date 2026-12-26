import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { loadCatalogData } from '../src/catalogData.js';

function jsonResponse(data, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => data,
  };
}

test('catalog index, authors, and tours link consistently', () => {
  const index = JSON.parse(readFileSync(join('public', 'catalog', 'index.json'), 'utf8'));
  assert.ok(Array.isArray(index.categories) && index.categories.length > 0);
  const paintings = new Set();
  for (const cat of index.categories) {
    for (const slug of cat.authors) {
      const a = JSON.parse(
        readFileSync(join('public', 'catalog', 'authors', `${slug}.json`), 'utf8'),
      );
      assert.equal(a.id, slug);
      assert.equal(a.category, cat.id);
      assert.ok(a.fullName && a.years && a.origin && a.bio);
      for (const p of a.paintings) {
        assert.equal(paintings.has(p.id), false, `Duplicate painting id: ${p.id}`);
        paintings.add(p.id);
      }
    }
  }
  const tours = JSON.parse(readFileSync(join('public', 'catalog', 'tours.json'), 'utf8'));
  assert.ok(Array.isArray(tours.tours) && tours.tours.length >= 4);
  for (const t of tours.tours) {
    assert.ok(t.stops.length > 0);
    for (const s of t.stops) {
      assert.ok(paintings.has(s.paintingId), `Missing tour stop painting: ${s.paintingId}`);
    }
  }
});

test('loadCatalogData loads bundled catalog including tours', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/bundle.json')) {
      return jsonResponse({
        index: {
          categories: [{ id: 'cat-a', label: 'Cat A', authors: ['aut-a'] }],
        },
        authors: {
          'aut-a': {
            id: 'aut-a',
            name: 'Autor A',
            category: 'cat-a',
            paintings: [{ id: 'aut-a-p1', title: 'Obra 1', year: 1800, url: 'https://upload.wikimedia.org/a.jpg', dimensions: { width: 50, height: 40 } }],
          },
        },
        tours: [{ id: 'tour-1', title: 'Tour 1', stops: [{ paintingId: 'aut-a-p1', note: 'Nota' }] }],
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const data = await loadCatalogData();
    assert.equal(data.authors.length, 1);
    assert.equal(data.paintingsById['aut-a-p1'].author, 'Autor A');
    assert.equal(data.tours.length, 1);
    assert.equal(data.toursById['tour-1'].title, 'Tour 1');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('loadCatalogData falls back to individual JSON files when bundle fails', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/bundle.json')) return jsonResponse({}, false, 404);
    if (u.endsWith('/index.json')) {
      return jsonResponse({ categories: [{ id: 'cat-a', label: 'Cat A', authors: ['aut-a'] }] });
    }
    if (u.endsWith('/authors/aut-a.json')) {
      return jsonResponse({ id: 'aut-a', name: 'Autor A', category: 'cat-a', paintings: [] });
    }
    if (u.endsWith('/tours.json')) return jsonResponse({ tours: [] });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const data = await loadCatalogData();
    assert.equal(data.authorsById['aut-a'].name, 'Autor A');
    assert.deepEqual(data.tours, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('loadCatalogData rejects duplicate authors and mismatched ids', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    jsonResponse({
      index: {
        categories: [
          { id: 'c1', label: 'C1', authors: ['dup'] },
          { id: 'c2', label: 'C2', authors: ['dup'] },
        ],
      },
      authors: {},
    });
  try {
    await assert.rejects(() => loadCatalogData(), /Autor duplicado/);
  } finally {
    globalThis.fetch = origFetch;
  }

  globalThis.fetch = async () =>
    jsonResponse({
      index: { categories: [{ id: 'c1', label: 'C1', authors: ['expected'] }] },
      authors: { expected: { id: 'wrong', name: 'X', category: 'c1', paintings: [] } },
    });
  try {
    await assert.rejects(() => loadCatalogData(), /declara id "wrong"/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
