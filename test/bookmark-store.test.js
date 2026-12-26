import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

const { window } = new JSDOM('', { url: 'http://localhost/' });
Object.assign(globalThis, { window, localStorage: window.localStorage });
const { createBookmarkStore, moveLocalBookmarksToServer } = await import('../public/view/bookmark-store.js');

/** @param {string} id @returns {import('../public/model/bookmarks.js').Bookmark} */
const bookmark = (id) => ({ id, kind: 'answer', label: `Answer ${id}`, at: '2026-10-09T10:00:00.000Z' });

test('A message flagged is one of those of its session until its flag is taken off', async () => {
  const viewer = createViewerByHand();
  const store = createBookmarkStore('s1');
  const ids = () => store.list().map(({ id }) => id);
  await viewer.next('GET /api/bookmarks').answer([bookmark('A')]);

  store.toggle(bookmark('B'));
  const flagged = [ids(), store.has('B')];
  store.toggle(bookmark('A'));

  const told = [viewer.next('POST /api/bookmarks'), viewer.next('POST /api/bookmarks')].map(({ body }) => body.change);
  assert.deepEqual([flagged, [ids(), store.has('A')]], [[['A', 'B'], true], [['B'], false]]);
  assert.deepEqual(told, [{ action: 'add', bookmark: bookmark('B') }, { action: 'remove', id: 'A' }]);
});

test('The flags of a session are told each time they show anew, and read no more once let go of', async () => {
  const viewer = createViewerByHand();
  const store = createBookmarkStore('s1');
  /** @type {number[]} */
  const told = [];
  store.onChange(() => told.push(store.list().length));
  await viewer.next('GET /api/bookmarks').answer([bookmark('A')]);

  store.dispose();
  window.dispatchEvent(new window.Event('focus'));

  assert.deepEqual([told, viewer.waiting()], [[1], []]);
});

test('The bookmarks a browser kept itself, as it did once, go to the viewer; those it did not take stay with the browser', async () => {
  const viewer = createViewerByHand();
  window.localStorage.setItem('viewer.bookmarks.s1', JSON.stringify([bookmark('A'), bookmark('B')]));
  window.localStorage.setItem('viewer.bookmarks.s2', JSON.stringify([bookmark('C')]));
  window.localStorage.setItem('viewer.bookmarks.s3', JSON.stringify([bookmark('D')]));

  const moved = moveLocalBookmarksToServer();
  const [a, b] = [viewer.next('POST /api/bookmarks'), viewer.next('POST /api/bookmarks')];
  await a.answer([bookmark('A')]);
  await b.answer([bookmark('A'), bookmark('B')]);
  await viewer.next('POST /api/bookmarks').fail();
  await viewer.next('POST /api/bookmarks').answer({ ok: false, error: 'read-only' }, 403);
  await moved;

  assert.deepEqual([a.body, b.body], ['A', 'B'].map((id) => ({ session: 's1', change: { action: 'add', bookmark: bookmark(id) } })));
  assert.deepEqual(['s1', 's2', 's3'].map((id) => window.localStorage.getItem(`viewer.bookmarks.${id}`) !== null), [false, true, true]);
});
