import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReportContext, canOpenReport } from '../src/report.js';

const catalogData = {
  authorsById: { monet: { id: 'monet', name: 'Claude Monet' } },
};

test('canOpenReport requires playing state, closed catalog, and painting or author room', () => {
  const noPainting = { getCurrentPainting: () => null };
  const withPainting = {
    getCurrentPainting: () => ({ title: 'Nenúfares', author: 'Claude Monet', year: 1919 }),
  };
  const hubRoom = { getRoomState: () => ({ kind: 'hub', authorId: null }) };
  const authorRoom = { getRoomState: () => ({ kind: 'author', authorId: 'monet' }) };

  assert.equal(canOpenReport({ playing: false, catalogOpen: false, overlay: withPainting, roomManager: authorRoom }), false);
  assert.equal(canOpenReport({ playing: true, catalogOpen: true, overlay: withPainting, roomManager: authorRoom }), false);
  assert.equal(canOpenReport({ playing: true, catalogOpen: false, overlay: noPainting, roomManager: hubRoom }), false);
  assert.equal(canOpenReport({ playing: true, catalogOpen: false, overlay: noPainting, roomManager: authorRoom }), true);
  assert.equal(canOpenReport({ playing: true, catalogOpen: false, overlay: withPainting, roomManager: hubRoom }), true);
});

test('buildReportContext builds painting and author-room contexts', () => {
  const pCtx = buildReportContext({
    overlay: { getCurrentPainting: () => ({ title: 'Nenúfares', author: 'Claude Monet', year: 1919 }) },
    roomManager: { getRoomState: () => ({ kind: 'author', authorId: 'monet' }) },
    catalogData,
  });
  assert.match(pCtx.issueTitle, /Nenúfares/);
  assert.match(pCtx.issueBody, /1919/);

  const rCtx = buildReportContext({
    overlay: { getCurrentPainting: () => null },
    roomManager: { getRoomState: () => ({ kind: 'author', authorId: 'monet' }) },
    catalogData,
  });
  assert.equal(rCtx.issueTitle, 'Error en sala de Claude Monet');
});
