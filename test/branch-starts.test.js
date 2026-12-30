import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gitRepo } from '../test-support/git-repo.js';
import { readBranches, startsOf } from '../server/branch-starts.js';

/** @typedef {Awaited<ReturnType<typeof gitRepo>>} Repo */

/** Where a branch starts, and each branch it goes back to. @param {Repo} repo @param {string} branch @param {ReadonlyMap<string, string>} [chosen] */
async function startsIn({ dir }, branch, chosen) {
  const starts = await startsOf(dir, await readBranches(dir), branch, chosen);
  return starts.map(({ parent, sha, how }) => ({ parent, sha, how }));
}

test('A branch starts where it left the one it was made from, and so does that one, as far as the main branch', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  const feat = await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');
  await repo.git('checkout', '-q', '-b', 'feat-more');
  await repo.commit({ 'c.txt': 'c\n' }, 'more: c');

  assert.deepEqual(await startsIn(repo, 'feat-more'), [
    { parent: 'feat', sha: feat, how: 'made-from' },
    { parent: 'main', sha: first, how: 'made-from' },
  ]);
});

test('A branch starts where it did though its parent was merged into it, and it into its parent', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');
  await repo.git('checkout', '-q', 'main');
  await repo.commit({ 'm.txt': 'm\n' }, 'main moves on');
  await repo.git('checkout', '-q', 'feat');
  await repo.git('merge', '-q', '--no-edit', 'main');
  await repo.commit({ 'c.txt': 'c\n' }, 'feat: c');
  await repo.git('checkout', '-q', 'main');
  await repo.git('merge', '-q', '--no-ff', '--no-edit', 'feat');

  assert.deepEqual(await startsIn(repo, 'feat'), [{ parent: 'main', sha: first, how: 'made-from' }]);
});

test('A branch starts from the parent as it was fetched, when the one here was left behind', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'fetched');
  const fetched = await repo.commit({ 'm.txt': 'm\n' }, 'main moves on, elsewhere');
  await repo.git('update-ref', 'refs/remotes/origin/main', fetched);
  await repo.git('checkout', '-q', 'main');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.git('reset', '-q', '--hard', 'origin/main');
  await repo.git('branch', '-q', '-D', 'fetched');
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');

  assert.deepEqual(await startsIn(repo, 'feat'), [{ parent: 'origin/main', sha: fetched, how: 'made-from' }]);
});

test('A branch starts where it did though a commit was made on it after the history was read, and before the branches were', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  const { history } = await readBranches(repo.dir);
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');

  const [start] = await startsOf(repo.dir, await readBranches(repo.dir, history), 'feat');

  assert.deepEqual(start, { branch: 'feat', parent: 'main', sha: first, how: 'made-from' });
});

/** What git wrote down as it made the branches is gone, as after a clone. @param {Repo} repo */
const forgetMaking = ({ git }) => git('reflog', 'expire', '--expire=now', '--all');

test('A branch that git did not write down the making of starts where it left the main one', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');
  await forgetMaking(repo);

  assert.deepEqual(await startsIn(repo, 'feat'), [{ parent: 'main', sha: first, how: 'guessed' }]);
});

test('A branch that git did not write down the making of starts where it left the branch that it was merged into', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'epic');
  const epic = await repo.commit({ 'e.txt': 'e\n' }, 'epic: e');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');
  await repo.git('checkout', '-q', 'epic');
  await repo.git('merge', '-q', '--no-ff', '--no-edit', 'feat');
  await forgetMaking(repo);

  assert.deepEqual(await startsIn(repo, 'feat'), [
    { parent: 'epic', sha: epic, how: 'guessed' },
    { parent: 'main', sha: first, how: 'guessed' },
  ]);
});

test('A branch taken from a remote starts where it left the main one, not where it was pushed or another was made from it', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('config', 'remote.origin.url', 'https://git.example.com/shop.git');
  await repo.git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  await repo.git('checkout', '-q', '-b', 'elsewhere');
  await repo.git('update-ref', 'refs/remotes/origin/feat', await repo.commit({ 'b.txt': 'b\n' }, 'feat: b'));
  await repo.git('update-ref', 'refs/remotes/origin/feat-more', await repo.commit({ 'more.txt': 'm\n' }, 'more: m'));
  await repo.git('checkout', '-q', 'main');
  await repo.git('branch', '-q', '-D', 'elsewhere');
  // by its name alone, and by the name that it has on the remote
  const starts = [];
  for (const taking of [['feat'], ['-b', 'feat', 'origin/feat']]) {
    await repo.git('checkout', '-q', ...taking);
    starts.push(await startsIn(repo, 'feat'));
    await repo.commit({ 'c.txt': 'c\n' }, 'feat: c');
    starts.push(await startsIn(repo, 'feat'));
    await repo.git('checkout', '-q', 'main');
    await repo.git('branch', '-q', '-D', 'feat');
  }

  assert.deepEqual(starts, Array(4).fill([{ parent: 'main', sha: first, how: 'guessed' }]));
});

test('The main branch starts where it was pushed last, and at its last commit when it was not', async () => {
  const repo = await gitRepo();
  const pushed = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  const alone = await startsIn(repo, 'main');
  await repo.git('update-ref', 'refs/remotes/backup/main', pushed);
  await repo.git('update-ref', 'refs/remotes/origin/main', pushed);
  await repo.commit({ 'b.txt': 'b\n' }, 'not pushed yet');

  assert.deepEqual({ alone, afterPush: await startsIn(repo, 'main') }, { alone: [{ parent: undefined, sha: pushed, how: 'head' }], afterPush: [{ parent: 'origin/main', sha: pushed, how: 'upstream' }] });
});

test('A branch starts where it left the parent chosen for it', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'epic');
  await repo.commit({ 'e.txt': 'e\n' }, 'epic: e');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');

  assert.deepEqual(await startsIn(repo, 'feat', new Map([['feat', 'main']])), [{ parent: 'main', sha: first, how: 'chosen' }]);
});

test('A commit checked out by itself starts where it left the main branch', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '--detach');
  await repo.commit({ 'b.txt': 'b\n' }, 'on no branch');

  assert.deepEqual(await startsIn(repo, 'HEAD'), [{ parent: 'main', sha: first, how: 'guessed' }]);
});

test('Branches made from each other in turn are each told once', async () => {
  const repo = await gitRepo();
  const first = await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'one');
  await repo.git('checkout', '-q', '-b', 'other');
  await repo.git('branch', '-q', '-D', 'one');
  await repo.git('checkout', '-q', '-b', 'one', 'other');

  assert.deepEqual(await startsIn(repo, 'one'), [
    { parent: 'other', sha: first, how: 'made-from' },
    { parent: 'main', sha: first, how: 'guessed' },
  ]);
});
