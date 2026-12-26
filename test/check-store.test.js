import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCheckStore } from '../public/view/check-store.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

test('A message is checked, and unchecked by another press', async () => {
  // of a page the store needs no more than the window's focus
  Object.assign(globalThis, { window: new EventTarget() });
  const viewer = createViewerByHand();
  const store = createCheckStore('s1');
  await viewer.next('GET /api/checks').answer(['A']);

  store.toggle('B');
  const checked = ['A', 'B'].map(store.has);
  store.toggle('A');

  const told = [viewer.next('POST /api/checks'), viewer.next('POST /api/checks')].map(({ body }) => body);
  assert.deepEqual([checked, ['A', 'B'].map(store.has)], [[true, true], [false, true]]);
  assert.deepEqual(told, [{ session: 's1', change: { action: 'check', id: 'B' } }, { session: 's1', change: { action: 'uncheck', id: 'A' } }]);
});

test('The checks of a session are told each time they show anew, and read no more once let go of', async () => {
  Object.assign(globalThis, { window: new EventTarget() });
  const viewer = createViewerByHand();
  const store = createCheckStore('s1');
  /** @type {boolean[]} */
  const told = [];
  store.onChange(() => told.push(store.has('A')));
  await viewer.next('GET /api/checks').answer(['A']);

  store.dispose();
  window.dispatchEvent(new Event('focus'));

  assert.deepEqual([told, viewer.waiting()], [[true], []]);
});
