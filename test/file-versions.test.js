// A changed file's text before a change and after it (server/file-versions.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gitRepo } from '../test-support/git-repo.js';
import { branchChanges } from '../server/branch-changes.js';
import { fileVersions } from '../server/file-versions.js';

/** @typedef {Awaited<ReturnType<typeof gitRepo>>} Repo */

/**
 * The versions of a file that the branch changed, by one of the edits its changes tell of.
 * @param {Repo} repo
 * @param {string} path
 * @param {{ mode?: import('../public/model/branch-changes.js').ChangesMode, edit?: number }} [which] - edit: its place, the last unless told
 */
async function versionsOf({ dir }, path, { mode = 'own', edit: place = -1 } = {}) {
  const changes = await branchChanges(dir, { mode });
  assert.ok(changes.ok);
  const edit = changes.files.find((file) => file.path === path)?.edits.at(place);
  assert.ok(edit, `${path} is no change`);
  return fileVersions(dir, { mode, ...edit });
}

test("A file's text is told whole, before the change and after it, and whether the file is so now", async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\n', 'b.txt': 'b\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'a.txt': 'one\ntwo\n', 'b.txt': 'B\n' }, 'feat: two');
  await writeFile(join(repo.dir, 'a.txt'), 'one\r\ntwo\r\nthree\r\n');

  assert.deepEqual(
    { committed: await versionsOf(repo, 'a.txt', { edit: 0 }), written: await versionsOf(repo, 'a.txt'), last: await versionsOf(repo, 'b.txt') },
    {
      committed: { ok: true, before: 'one\n', after: 'one\ntwo\n', isNow: false },
      written: { ok: true, before: 'one\ntwo\n', after: 'one\ntwo\nthree\n', isNow: true },
      last: { ok: true, before: 'b\n', after: 'B\n', isNow: true },
    },
  );
});

test('A new file has nothing before the change, and a deleted one nothing after it', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'old.txt': 'old\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.git('rm', '-q', 'old.txt');
  await writeFile(join(repo.dir, 'new.txt'), 'new\n');

  assert.deepEqual([await versionsOf(repo, 'new.txt'), await versionsOf(repo, 'old.txt')], [
    { ok: true, before: '', after: 'new\n', isNow: true },
    { ok: true, before: 'old\n', after: '', isNow: true },
  ]);
});

test('What was changed by hand in a merge is told against what git makes of it by itself, the conflict marked', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\nlast' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'a.txt': 'feat\nlast' }, 'feat: a');
  await repo.git('checkout', '-q', 'main');
  await repo.commit({ 'a.txt': 'main\nlast' }, 'main: a');
  await repo.git('checkout', '-q', 'feat');
  await repo.git('merge', '-q', '--no-edit', 'main').catch(() => undefined); // both changed the line
  await repo.commit({ 'a.txt': 'both\nlast' }, 'Merge main');

  const versions = await versionsOf(repo, 'a.txt', { mode: 'merges' });

  assert.ok(versions.ok);
  const marked = versions.before.split('\n').map((line) => line.replace(/^([<=>]{7}).*/, '$1'));
  assert.deepEqual({ before: marked, after: versions.after, isNow: versions.isNow }, { before: ['<<<<<<<', 'feat', '=======', 'main', '>>>>>>>', 'last'], after: 'both\nlast', isNow: true });
});

test('A file with no text to compare is refused, and so is one that is nowhere any more or outside the repository', async () => {
  const repo = await gitRepo();
  // huge: more than git may say at once
  await repo.commit({ 'logo.bin': 'x\0y', 'long.txt': 'a\n', 'huge.txt': 'a'.repeat(33 * 1024 * 1024) }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'huge.txt': 'a\n' }, 'feat: huge no more');
  await writeFile(join(repo.dir, 'logo.bin'), 'x\0z');
  await writeFile(join(repo.dir, 'long.txt'), 'a'.repeat(5 * 1024 * 1024));
  await writeFile(join(dirname(repo.dir), 'outside.txt'), 'secret\n');
  const none = '0'.repeat(40);
  const notInGit = (/** @type {string} */ path) => fileVersions(repo.dir, { mode: 'own', commit: undefined, path, from: none, to: 'f'.repeat(40) });

  assert.deepEqual([await versionsOf(repo, 'logo.bin'), await versionsOf(repo, 'long.txt'), await versionsOf(repo, 'huge.txt'), await notInGit('gone.txt'), await notInGit('../outside.txt')], [
    { ok: false, error: 'binary' },
    { ok: false, error: 'too-large' },
    { ok: false, error: 'too-large' },
    { ok: false, error: 'gone' },
    { ok: false, error: 'gone' },
  ]);
});
