import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeptLamps } from '../public/view/lamp-marks.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

// Every look at herdr asks for the marks: the lists of a thousand sessions are not drawn anew for the same ones
test('The same marks told again are no news, nor is a mark the page made itself', async () => {
  const viewer = createViewerByHand();
  let news = 0;
  const kept = createKeptLamps();
  kept.onChange(() => (news += 1));
  const look = async () => {
    void kept.look();
    await viewer.next('GET /api/kept').answer({ 'w1:p1': 5, 'w1:p2': 3 });
  };

  await look();
  await look();
  const looked = news;
  const making = kept.change({ pane: 'w1:p2', count: undefined });
  const told = viewer.next('POST /api/kept');
  await told.answer({ ok: true });
  await making;

  assert.deepEqual(told.body, { pane: 'w1:p2', count: null });
  assert.deepEqual([looked, news, [...kept.now()]], [1, 2, [['w1:p1', 5]]]);
});
