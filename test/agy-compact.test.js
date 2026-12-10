import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { compactAtOf } from '../public/model/agy-compact.js';
import { createAgyCompactFile } from '../server/agy-compact.js';

// A threshold to compact an agy session at, as agy takes it — a count of tokens, K or M of them, a share of the model's
// window up to the whole — read as typed, the spaces around it dropped, K and M in either case; anything else — it is
// typed into a shell — is none
test('compactAtOf_Should_TakeTokensKOrMOrShare_AndNothingElse', () => {
  assert.deepEqual(
    ['700000', ' 800k ', '0.5M', '80%', '100%', '', '0', '0%', '120%', '80 %', '800K; rm -rf ~', '$(whoami)', '1e6', 7, undefined].map(compactAtOf),
    ['700000', '800K', '0.5M', '80%', '100%', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined],
  );
});

// Each agy session's threshold is kept over a restart of the viewer, in a file of their own; set to none, it is gone; a
// file holding anything else — what is no threshold is never typed into a shell — or no file keeps none
test('agyCompactFile_Should_KeepEachSessionsThreshold_OverARestart', async () => {
  const folder = tempDir('ccw-agy-compact-');
  const file = join(folder, 'agy-compact.json');
  const kept = createAgyCompactFile(file);
  await kept.set('2f0c6a14-6d1e-4b8a-9c3f-1a2b3c4d5e6f', '800K');
  await kept.set('7a9e3b55-0c42-4f11-8d6e-6f5e4d3c2b1a', '80%');
  await kept.set('7a9e3b55-0c42-4f11-8d6e-6f5e4d3c2b1a', undefined);
  const spoiled = join(folder, 'spoiled.json');
  await writeFile(spoiled, JSON.stringify({ '2f0c6a14-6d1e-4b8a-9c3f-1a2b3c4d5e6f': '800K; rm -rf ~' }));

  const again = createAgyCompactFile(file);

  assert.deepEqual(
    [
      await again.get('2f0c6a14-6d1e-4b8a-9c3f-1a2b3c4d5e6f'),
      await again.get('7a9e3b55-0c42-4f11-8d6e-6f5e4d3c2b1a'),
      await createAgyCompactFile(spoiled).get('2f0c6a14-6d1e-4b8a-9c3f-1a2b3c4d5e6f'),
      await createAgyCompactFile(join(folder, 'none.json')).get('2f0c6a14-6d1e-4b8a-9c3f-1a2b3c4d5e6f'),
    ],
    ['800K', undefined, undefined, undefined],
  );
});
