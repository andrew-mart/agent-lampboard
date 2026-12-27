import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createBookmarkStore, moveLocalBookmarksToServer } from '../public/view/bookmark-store.js';
import { createViewerByHand, openBarePage } from '../test-support/viewer-by-hand.js';

/** @param {string} id @returns {import('../public/model/bookmarks.js').Bookmark} */
const bookmark = (id) => ({ id, kind: 'answer', label: `Answer ${id}`, at: '2026-10-09T10:00:00.000Z' });

test('A message flagged is one of those of its session until its flag is taken off', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createBookmarkStore(t.name);
  const ids = () => store.list().map(({ id }) => id);
  await viewer.next('GET /api/bookmarks').answer([bookmark('A')]);

  store.toggle(bookmark('B'));
  const flagged = [ids(), store.has('B')];
  store.toggle(bookmark('A'));
  const takenOff = [ids(), store.has('A')];

  const told = await viewer.answersEach('POST /api/bookmarks', [[bookmark('A'), bookmark('B')], [bookmark('B')]]);
  assert.deepEqual([flagged, takenOff], [[['A', 'B'], true], [['B'], false]]);
  assert.deepEqual(told.map(({ change }) => change), [{ action: 'add', bookmark: bookmark('B') }, { action: 'remove', id: 'A' }]);
});

test('The flags of a session are told each time they show anew, and read no more once let go of', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createBookmarkStore(t.name);
  /** @type {number[]} */
  const told = [];
  store.onChange(() => told.push(store.list().length));
  await viewer.next('GET /api/bookmarks').answer([bookmark('A')]);

  store.dispose();
  window.dispatchEvent(new Event('focus'));

  assert.deepEqual([told, viewer.waiting()], [[1], []]);
});

test('The bookmarks a browser kept itself, as it did once, go to the viewer; those it did not take stay with the browser', async () => {
  const { localStorage } = new JSDOM('', { url: 'http://localhost/' }).window;
  Object.assign(globalThis, { localStorage });
  const viewer = createViewerByHand();
  localStorage.setItem('viewer.bookmarks.s1', JSON.stringify([bookmark('A'), bookmark('B')]));
  localStorage.setItem('viewer.bookmarks.s2', JSON.stringify([bookmark('C')]));
  localStorage.setItem('viewer.bookmarks.s3', JSON.stringify([bookmark('D')]));
  localStorage.setItem('viewer.bookmarks.s4', JSON.stringify([bookmark('E')]));

  const moved = moveLocalBookmarksToServer();
  const [a, b] = [viewer.next('POST /api/bookmarks'), viewer.next('POST /api/bookmarks')];
  await a.answer([bookmark('A')]);
  await b.answer([bookmark('A'), bookmark('B')]);
  await viewer.next('POST /api/bookmarks').fail();
  await viewer.next('POST /api/bookmarks').answer({ ok: false, error: 'read-only' }, 403);
  // by a login in its place
  await viewer.next('POST /api/bookmarks').answer({ error: 'login' });
  await moved;

  assert.deepEqual([a.body, b.body], ['A', 'B'].map((id) => ({ session: 's1', change: { action: 'add', bookmark: bookmark(id) } })));
  assert.deepEqual(['s1', 's2', 's3', 's4'].map((id) => localStorage.getItem(`viewer.bookmarks.${id}`) !== null), [false, true, true, true]);
});
