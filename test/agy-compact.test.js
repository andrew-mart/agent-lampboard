import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { compactAtOf } from '../public/model/agy-compact.js';
import { openViewerState } from '../server/viewer-state.js';

// A threshold to compact an agy session at, as agy takes it — a count of tokens, K or M of them, a share of the model's
// window up to the whole — read as typed, the spaces around it dropped, K and M in either case; anything else — it is
// typed into a shell — is none
test('compactAtOf_Should_TakeTokensKOrMOrShare_AndNothingElse', () => {
  assert.deepEqual(
    ['700000', ' 800k ', '0.5M', '80%', '100%', '', '0', '0%', '120%', '80 %', '800K; rm -rf ~', '$(whoami)', '1e6', 7, undefined].map(compactAtOf),
    ['700000', '800K', '0.5M', '80%', '100%', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined],
  );
});

// The threshold is typed into a shell, so nothing else in the file is ever told.
test('Each agy session keeps the threshold set for it, over a restart too, until it is taken back', async () => {
  const folder = tempDir('ccw-agy-compact-');
  const [filters, search, spoiled] = ['2f0c6a14-6d1e-4b8a-9c3f-1a2b3c4d5e6f', '7a9e3b55-0c42-4f11-8d6e-6f5e4d3c2b1a', '9342f993-b892-4839-845d-ce2d261b092e'];
  await writeFile(join(folder, 'agy-compact.json'), JSON.stringify({ [spoiled]: '800K; rm -rf ~' }));
  const { agyCompact } = openViewerState(folder);
  await agyCompact.set(filters, '800K');
  await agyCompact.set(search, '80%');
  await agyCompact.set(search, undefined);

  const again = openViewerState(folder).agyCompact;

  assert.deepEqual([await again.get(filters), await again.get(search), await again.get(spoiled)], ['800K', undefined, undefined]);
});
