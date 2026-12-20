import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChanges } from '../server/changes.js';

test('changes_Should_ReadOneFreshSessionListForAllTopicsInEachLook', async () => {
  let reads = 0;
  const changes = createChanges({
    snapshot: async () => ++reads,
    topics: {
      herdr: async (read) => read(),
      workspaces: async (read) => read(),
      sessions: async (read) => read(),
    },
    tell: () => {},
  });

  await changes.look();
  assert.equal(reads, 1);
  await changes.look();
  assert.equal(reads, 2);
});

// What the pages asked about every few seconds the viewer looks at itself, once for all of them: a look tells which
// changed since the one before — the first only notes what each is — and one it cannot read now is taken for unchanged
test('changes_Should_TellWhatChangedSinceTheLookBefore', async () => {
  /** @type {Record<string, number>} */
  let seen = { 'w1:p1': 2 };
  let herdr = { tabs: ['shop'] };
  let herdrGone = false;
  /** @type {string[][]} */
  const told = [];
  const changes = createChanges({
    snapshot: async () => seen,
    topics: {
      seen: (read) => read(),
      herdr: async () => {
        if (herdrGone) throw new Error('herdr is not running');
        return herdr;
      },
    },
    tell: (topics) => void told.push([...topics]),
  });

  await changes.look();
  seen = { 'w1:p1': 3 };
  await changes.look();
  herdr = { tabs: ['shop', 'billing'] };
  herdrGone = true;
  await changes.look();
  herdrGone = false;
  await changes.look();
  await changes.look();

  assert.deepEqual(told, [['seen'], ['herdr']]);
});
