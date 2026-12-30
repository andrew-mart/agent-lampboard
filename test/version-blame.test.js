// Who last changed each line of a version of a changed file (server/blame.js: versionBlame), and the commit behind one of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gitRepo } from '../test-support/git-repo.js';
import { commitIn, versionBlame } from '../server/blame.js';

/**
 * What a blame says, a line for each run: its lines, and whose commit changed them last.
 * @param {Awaited<ReturnType<typeof versionBlame>>} blame
 */
function told(blame) {
  assert.ok(blame.ok, `no blame: ${blame.ok ? '' : blame.error}`);
  const commits = new Map(blame.commits.map(({ sha, author, subject }) => [sha, `${author}: ${subject}`]));
  return blame.runs.map(({ line, count, commit }) => `${line}+${count} ${commit === undefined ? 'not committed yet' : commits.get(commit)}`);
}

test('Of the file before a commit, and after it, it is told who had changed each line last by then', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'src/cart.js': 'one\ntwo\nthree\n' }, 'Add the cart', { author: 'Ben' });
  const rounded = await repo.commit({ 'src/cart.js': 'one\ntwo, rounded\nthree\n' }, 'Round the total');
  await repo.commit({ 'src/cart.js': 'zero\none\ntwo, rounded\nthree, taxed\n' }, 'Add the tax');
  const version = { path: 'src/cart.js', commit: rounded };

  assert.deepEqual(
    { before: told(await versionBlame(repo.dir, { ...version, isBefore: true })), after: told(await versionBlame(repo.dir, { ...version, isBefore: false })) },
    { before: ['1+3 Ben: Add the cart'], after: ['1+1 Ben: Add the cart', '2+1 Ann: Round the total', '3+1 Ben: Add the cart'] },
  );
});

test('What is not committed yet is of the folder where the branch is checked out, and what was there before it of the last commit of that branch', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\ntwo\n' }, 'Add the cart', { author: 'Ben' });
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'cart.js': 'one\ntwo, rounded\n' }, 'Round the total');
  await repo.git('checkout', '-q', 'main');
  const tree = `${repo.dir}-feat`;
  await repo.git('worktree', 'add', '-q', tree, 'feat');
  await writeFile(join(tree, 'cart.js'), 'zero\none\ntwo, rounded\n');
  const version = { branch: 'feat', path: 'cart.js', commit: undefined };

  assert.deepEqual(
    { before: told(await versionBlame(repo.dir, { ...version, isBefore: true })), after: told(await versionBlame(repo.dir, { ...version, isBefore: false })) },
    { before: ['1+1 Ben: Add the cart', '2+1 Ann: Round the total'], after: ['1+1 not committed yet', '2+1 Ben: Add the cart', '3+1 Ann: Round the total'] },
  );
});

test('Why there is no blame is told apart: git has no history of a file not committed yet, and one gone since is not there, nor is its folder', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\n' }, 'Add the cart');
  await repo.git('branch', 'spare');
  await writeFile(join(repo.dir, 'draft.js'), 'one\n');
  /** @param {string} path @param {{ dir?: string, branch?: string }} [where] */
  const why = async (path, { dir = repo.dir, branch } = {}) => {
    const blame = await versionBlame(dir, { branch, path, commit: undefined, isBefore: false });
    return blame.ok ? 'there is one' : blame.error;
  };

  assert.deepEqual(
    { draft: await why('draft.js'), gone: await why('gone.js'), checkedOutNowhere: await why('cart.js', { branch: 'spare' }), noFolder: await why('cart.js', { dir: `${repo.dir}-gone` }) },
    { draft: 'no-history', gone: 'not-found', checkedOutNowhere: 'not-found', noFolder: 'not-a-repository' },
  );
});

test('The commit behind a line is told, its whole message and what it changed, of a file that the branch has deleted as well', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'old/cart.js': 'one\ntwo\n' }, 'Add the cart\n\nFor the shop.');
  await repo.git('rm', '-q', 'old/cart.js');
  const blame = await versionBlame(repo.dir, { path: 'old/cart.js', commit: undefined, isBefore: true });
  const [behind] = blame.ok ? blame.commits : [];
  assert.ok(behind);

  assert.deepEqual(await commitIn(repo.dir, { commit: behind.sha, path: behind.path, oldPath: behind.oldPath }), {
    ok: true,
    message: 'Add the cart\n\nFor the shop.',
    binary: false,
    rows: [{ kind: 'add', oldNo: undefined, newNo: 1, text: 'one' }, { kind: 'add', oldNo: undefined, newNo: 2, text: 'two' }],
  });
});
