// The changes of a branch by its own commits, and in the other ways of counting (server/branch-changes.js). What an older page
// asks for is in branch-changes.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gitRepo } from '../test-support/git-repo.js';
import { branchChanges } from '../server/branch-changes.js';
import { createCommitChanges } from '../server/commit-changes.js';

/** @typedef {Awaited<ReturnType<typeof gitRepo>>} Repo */
/** @typedef {Extract<Awaited<ReturnType<typeof branchChanges>>, { ok: true }>} Changes */

/** @param {Repo} repo @param {Parameters<typeof branchChanges>[1]} asked @param {Parameters<typeof branchChanges>[2]} [remembered] @returns {Promise<Changes>} */
async function changesIn({ dir }, asked, remembered) {
  const changes = await branchChanges(dir, asked, remembered);
  assert.ok(changes.ok, `refused: ${JSON.stringify(changes)}`);
  return changes;
}

/** Each file with the commits that changed it, by their subjects. @param {Changes} changes */
function editsByFile({ commits, files }) {
  const subjectOf = (/** @type {string | undefined} */ sha) => (sha === undefined ? 'not committed' : (commits.find((commit) => commit.sha === sha)?.subject ?? sha));
  return Object.fromEntries(files.map(({ path, status, edits }) => [path, [status, ...edits.map((edit) => subjectOf(edit.commit))]]));
}

test("A branch's own changes are those of its commits and what is not committed yet, without what was merged into it", async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\n', 'shared.txt': 's\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'a.txt': 'one\ntwo\n' }, 'feat: two');
  await repo.git('checkout', '-q', 'main');
  await repo.commit({ 'shared.txt': 's\nmore\n' }, 'main moves on');
  await repo.git('checkout', '-q', 'feat');
  await repo.git('merge', '-q', '--no-edit', 'main');
  await repo.commit({ 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'b\n' }, 'feat: three');
  await writeFile(join(repo.dir, 'a.txt'), 'one\ntwo\nthree\nfour\n');
  await writeFile(join(repo.dir, 'new.txt'), 'n\n');

  assert.deepEqual(editsByFile(await changesIn(repo, { mode: 'own' })), {
    'a.txt': ['modified', 'feat: two', 'feat: three', 'not committed'],
    'b.txt': ['added', 'feat: three'],
    'new.txt': ['untracked', 'not committed'],
  });
});

test('A file moved by a commit has the edits from before under its new path', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\ntwo\nthree\nfour\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'a.txt': 'one\nTWO\nthree\nfour\n' }, 'feat: two');
  await repo.git('mv', 'a.txt', 'b.txt');
  await repo.commit({}, 'feat: move');

  const { files } = await changesIn(repo, { mode: 'own' });

  assert.deepEqual(
    files.map(({ path, oldPath, status, edits }) => ({ path, oldPath, status, edited: edits.map((edit) => `${edit.oldPath} → ${edit.path}`) })),
    [{ path: 'b.txt', oldPath: 'a.txt', status: 'renamed', edited: ['a.txt → a.txt', 'a.txt → b.txt'] }],
  );
});

test('A file that the commits left as it was before them is no change', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\n', 'kept.txt': 'k\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'a.txt': 'one\ntwo\n', 'tried.txt': 't\n' }, 'feat: try');
  await repo.commit({ 'a.txt': 'one\n', 'kept.txt': 'k\nmore\n' }, 'feat: undo');
  await rm(join(repo.dir, 'tried.txt'));

  assert.deepEqual(editsByFile(await changesIn(repo, { mode: 'own' })), { 'kept.txt': ['modified', 'feat: undo'] });
});

test('A file that several commits changed tells the lines that differ in the end, and none if a merge changed it in between', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\n', 'both.txt': '1\n2\n3\n4\n5\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'a.txt': 'one\ntwo\n', 'both.txt': 'ONE\n2\n3\n4\n5\n' }, 'feat: first');
  await repo.git('checkout', '-q', 'main');
  await repo.commit({ 'both.txt': '1\n2\n3\n4\nFIVE\n' }, 'main moves on');
  await repo.git('checkout', '-q', 'feat');
  await repo.git('merge', '-q', '--no-edit', 'main');
  await repo.commit({ 'a.txt': 'one\nTWO\nthree\n', 'both.txt': 'ONE\nTWO\n3\n4\nFIVE\n' }, 'feat: second');

  const { files } = await changesIn(repo, { mode: 'own' });

  assert.deepEqual(files.map(({ path, added, removed }) => ({ path, added, removed })), [
    { path: 'a.txt', added: 2, removed: 0 },
    { path: 'both.txt', added: undefined, removed: undefined },
  ]);
});

test('What a merge brought is a change of the whole difference, and none counted from the last commit in common with the parent', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');
  await repo.git('checkout', '-q', 'main');
  await repo.commit({ 'main.txt': 'm\n' }, 'main moves on');
  await repo.git('checkout', '-q', 'feat');
  await repo.git('merge', '-q', '--no-edit', 'main');
  await writeFile(join(repo.dir, 'a.txt'), 'one\ntwo\n');

  const paths = async (/** @type {import('../public/model/branch-changes.js').ChangesMode} */ mode) => (await changesIn(repo, { mode })).files.map(({ path }) => path);

  assert.deepEqual({ net: await paths('net'), common: await paths('common') }, { net: ['a.txt', 'b.txt', 'main.txt'], common: ['a.txt', 'b.txt'] });
});

test('What came from the parent is left out though it was merged as it was fetched, and the parent here is behind that', async () => {
  const repo = await gitRepo();
  const start = await repo.commit({ 'a.txt': 'one\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');
  await repo.git('checkout', '-q', '--detach', start);
  await repo.git('update-ref', 'refs/remotes/origin/main', await repo.commit({ 'main.txt': 'm\n' }, 'main moves on, elsewhere'));
  await repo.git('checkout', '-q', 'feat');
  await repo.git('merge', '-q', '--no-edit', 'origin/main');

  assert.deepEqual(Object.keys(editsByFile(await changesIn(repo, { mode: 'common' }))), ['b.txt']);
});

test('With its own copy on a remote chosen as the parent, a branch changed what was not pushed yet', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.git('update-ref', 'refs/remotes/origin/feat', await repo.commit({ 'b.txt': 'b\n' }, 'feat: b'));
  await repo.commit({ 'c.txt': 'c\n' }, 'feat: c');

  const seen = async (/** @type {import('../public/model/branch-changes.js').ChangesMode} */ mode) => (await changesIn(repo, { mode, parents: new Map([['feat', 'origin/feat']]) })).files.map(({ path }) => path);

  assert.deepEqual([await seen('own'), await seen('common')], [['c.txt'], ['c.txt']]);
});

test('A file that only got another mode is a change', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'run.sh': 'ls\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await chmod(join(repo.dir, 'run.sh'), 0o755);
  await repo.git('update-index', '--chmod=+x', 'run.sh');
  await repo.git('commit', '-q', '-m', 'feat: to be run');

  const seen = async (/** @type {import('../public/model/branch-changes.js').ChangesMode} */ mode) => (await changesIn(repo, { mode })).files.map(({ path, added, removed, edits }) => [path, added, removed, edits.length]);

  assert.deepEqual([await seen('own'), await seen('net')], [[['run.sh', 0, 0, 1]], [['run.sh', 0, 0, 1]]]);
});

test('A repository in this one is told by the commit that it is at, though that is not committed here; what is not committed in it is no change', async () => {
  const inner = await gitRepo();
  const first = await inner.commit({ 'in.txt': 'i\n' }, 'inner: start');
  const repo = await gitRepo();
  await repo.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', inner.dir, 'lib');
  await repo.commit({}, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await writeFile(join(repo.dir, 'lib', 'in.txt'), 'changed\n');
  const dirty = (await changesIn(repo, { mode: 'own' })).files;
  await repo.git('-C', 'lib', '-c', 'user.name=Ann', '-c', 'user.email=ann@example.com', 'commit', '-q', '-a', '-m', 'inner: next');
  const next = (await repo.git('-C', 'lib', 'rev-parse', 'HEAD')).trim();

  const moved = (await changesIn(repo, { mode: 'own' })).files.map(({ path, edits }) => [path, ...edits.map(({ from, to, isSubmodule }) => ({ from, to, isSubmodule }))]);

  assert.deepEqual({ dirty, moved }, { dirty: [], moved: [['lib', { from: first, to: next, isSubmodule: true }]] });
});

test('What was changed by hand as merges were made is told merge by merge, without what git merges by itself', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\n', 'other.txt': 'o\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'a.txt': 'feat\n' }, 'feat: a');
  await repo.git('checkout', '-q', 'main');
  await repo.commit({ 'a.txt': 'main\n', 'other.txt': 'o\nmore\n' }, 'main: a');
  await repo.git('checkout', '-q', 'feat');
  await repo.git('merge', '-q', '--no-edit', 'main').catch(() => undefined); // both changed the line
  await repo.commit({ 'a.txt': 'feat and main\n' }, 'Merge main');

  assert.deepEqual(editsByFile(await changesIn(repo, { mode: 'merges' })), { 'a.txt': ['modified', 'Merge main'] });
});

test('The changes are counted from the start of a branch it goes back to, or after a commit, as asked', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'epic');
  await repo.commit({ 'epic.txt': 'e\n' }, 'epic: e');
  await repo.git('checkout', '-q', '-b', 'feat');
  const first = await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');
  await repo.commit({ 'c.txt': 'c\n' }, 'feat: c');

  // what is remembered of the longer way is not all told of the shorter ones
  const remembered = createCommitChanges();
  const seen = async (/** @type {{ since?: string, after?: string }} */ asked) => {
    const { since, after, files } = await changesIn(repo, { mode: 'own', ...asked }, remembered);
    return { since, after, files: files.map(({ path }) => path) };
  };

  assert.deepEqual([await seen({ since: 'epic' }), await seen({}), await seen({ after: first.slice(0, 8) })], [
    { since: 'epic', after: undefined, files: ['b.txt', 'c.txt', 'epic.txt'] },
    { since: 'feat', after: undefined, files: ['b.txt', 'c.txt'] },
    { since: 'feat', after: first, files: ['c.txt'] },
  ]);
});

test('Counted after a commit that was merged into the branch, its commits are those that this one had not', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'b.txt': 'b\n' }, 'feat: b');
  await repo.git('checkout', '-q', 'main');
  const merged = await repo.commit({ 'main.txt': 'm\n' }, 'main moves on');
  await repo.git('checkout', '-q', 'feat');
  await repo.git('merge', '-q', '--no-edit', 'main');
  await repo.commit({ 'c.txt': 'c\n' }, 'feat: c');

  assert.deepEqual(editsByFile(await changesIn(repo, { mode: 'own', after: merged })), { 'b.txt': ['added', 'feat: b'], 'c.txt': ['added', 'feat: c'] });
});

test('Another branch is told by its commits, and by its files as well where it is checked out in a worktree of its own', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'a\n' }, 'start');
  await repo.git('branch', 'plain');
  await repo.git('checkout', '-q', '-b', 'apart');
  await repo.commit({ 'b.txt': 'b\n' }, 'apart: b');
  await repo.git('checkout', '-q', 'main');
  await writeFile(join(repo.dir, 'here.txt'), 'not of that branch\n');
  const inCommits = await changesIn(repo, { mode: 'own', branch: 'apart' });
  const folder = `${repo.dir}-apart`;
  await repo.git('worktree', 'add', '-q', folder, 'apart');
  await writeFile(join(folder, 'new.txt'), 'n\n');
  const inFolder = await changesIn(repo, { mode: 'own', branch: 'apart' });

  assert.deepEqual(
    [inCommits, inFolder].map(({ isCheckedOut, root, files }) => ({ isCheckedOut, apart: root.endsWith('-apart'), files: files.map(({ path }) => path) })),
    [
      { isCheckedOut: false, apart: false, files: ['b.txt'] },
      { isCheckedOut: true, apart: true, files: ['b.txt', 'new.txt'] },
    ],
  );
});

test('What the commits changed is told again though git itself could not tell it any more, by who remembers it', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'a.txt': 'one\ntwo\n' }, 'feat: two');
  await repo.commit({ 'a.txt': 'one\ntwo\nthree\n' }, 'feat: three');
  const remembered = createCommitChanges();
  const first = await branchChanges(repo.dir, { mode: 'own' }, remembered);
  // the file as it was between the two commits: nothing but the commits one by one needs it
  const between = (await repo.git('rev-parse', 'HEAD~1:a.txt')).trim();
  await rm(join(repo.dir, '.git', 'objects', between.slice(0, 2), between.slice(2)));

  assert.deepEqual(await branchChanges(repo.dir, { mode: 'own' }, remembered), first);
  assert.deepEqual(await branchChanges(repo.dir, { mode: 'own' }), { ok: false, error: 'refused' });
});

test('A change has the same mark once it is committed as it was, and another once the file is changed again', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'one\n' }, 'start');
  await repo.git('checkout', '-q', '-b', 'feat');
  await writeFile(join(repo.dir, 'a.txt'), 'one\ntwo\n');
  const markNow = async () => (await changesIn(repo, { mode: 'own' })).files.map(({ mark }) => mark).join();
  const written = await markNow();
  await repo.commit({}, 'feat: two');
  const committed = await markNow();
  await writeFile(join(repo.dir, 'a.txt'), 'one\ntwo\nthree\n');

  assert.deepEqual({ committed: committed === written, changedAgain: (await markNow()) === written }, { committed: true, changedAgain: false });
});

test('A branch or a commit that is not there any more is refused, and so is a name that git would take for an order', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'a.txt': 'a\n' }, 'start');

  const answers = [{ branch: 'gone' }, { branch: '--all' }, { after: 'f'.repeat(40) }, { after: '--all' }].map((asked) => branchChanges(repo.dir, { mode: 'own', ...asked }));

  assert.deepEqual(await Promise.all(answers), [
    { ok: false, error: 'no-branch' },
    { ok: false, error: 'no-branch' },
    { ok: false, error: 'no-commit' },
    { ok: false, error: 'no-commit' },
  ]);
});

test('In a repository with no commit yet all its files are changes', async () => {
  const repo = await gitRepo();
  await writeFile(join(repo.dir, 'staged.txt'), 's\n');
  await repo.git('add', 'staged.txt');
  await writeFile(join(repo.dir, 'new.txt'), 'n\n');

  const { branch, files } = await changesIn(repo, { mode: 'own' });

  assert.deepEqual({ branch, files: files.map(({ path, status }) => [path, status]) }, { branch: 'main', files: [['new.txt', 'untracked'], ['staged.txt', 'added']] });
});
