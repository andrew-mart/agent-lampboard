import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCheckStore } from '../public/view/check-store.js';
import { createViewerByHand, openBarePage } from '../test-support/viewer-by-hand.js';

test('A message is checked, and unchecked by another press', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createCheckStore(t.name);
  await viewer.next('GET /api/checks').answer(['A']);

  store.toggle('B');
  const checked = ['A', 'B'].map(store.has);
  store.toggle('A');
  const unchecked = ['A', 'B'].map(store.has);

  const told = await viewer.answersEach('POST /api/checks', [['A', 'B'], ['B']]);
  assert.deepEqual([checked, unchecked], [[true, true], [false, true]]);
  assert.deepEqual(told, [{ session: t.name, change: { action: 'check', id: 'B' } }, { session: t.name, change: { action: 'uncheck', id: 'A' } }]);
});

test('The checks of a session are told each time they show anew, and read no more once let go of', async (t) => {
  openBarePage(t);
  const viewer = createViewerByHand();
  const store = createCheckStore(t.name);
  /** @type {boolean[]} */
  const told = [];
  store.onChange(() => told.push(store.has('A')));
  await viewer.next('GET /api/checks').answer(['A']);

  store.dispose();
  window.dispatchEvent(new Event('focus'));

  assert.deepEqual([told, viewer.waiting()], [[true], []]);
});
