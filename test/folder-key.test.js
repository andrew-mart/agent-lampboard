import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { folderKey, withOlderKeysOf } from '../server/folders.js';

test("A folder of the viewer's computer is known in any case on a Mac, and on Linux in its own", (t) => {
  const { platform } = process;
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }));
  const keys = ['linux', 'darwin', 'win32'].map((value) => {
    Object.defineProperty(process, 'platform', { value });
    return [folderKey('/Users/ann/App/'), folderKey('D:\\dev\\App')];
  });

  assert.deepEqual(keys, [['/Users/ann/App', 'd:/dev/app'], ['/users/ann/app', 'd:/dev/app'], ['/Users/ann/App', 'd:/dev/app']]);
});

// A disk of Windows' mounted on Linux takes both names for one. A link does so here.
test('What an older version kept for a folder is found though its path in one case leads there too', async (t) => {
  const root = tempDir('paths-');
  const [folder, older] = [join(root, 'App'), folderKey(join(root, 'App')).toLowerCase()];
  await mkdir(folder);
  await mkdir(join(older, '..'), { recursive: true });
  if (await symlink(folder, older, 'junction').then(() => false, () => true)) return t.skip('this system makes no links here, or takes both for one');

  assert.deepEqual(await withOlderKeysOf({ [older]: 'kept' }, [folder]), { [folderKey(folder)]: 'kept' });
});
