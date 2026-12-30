import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { gitRepo } from '../test-support/git-repo.js';
import { tempDir } from '../test-support/temp-dir.js';
import { fileBlame, fileCommit } from '../server/blame.js';

const home = homedir();

/**
 * What a blame says, a line for each run: its lines, and whose commit changed them last.
 * @param {Awaited<ReturnType<typeof fileBlame>>} blame
 */
function told(blame) {
  assert.ok(blame.ok, `no blame: ${blame.ok ? '' : blame.error}`);
  const commits = new Map(blame.commits.map((commit) => [commit.sha, `${commit.author}, ${new Date(commit.time).toISOString()}: ${commit.subject}`]));
  return blame.runs.map((run) => `${run.line}+${run.count} ${run.commit === undefined ? 'not committed yet' : commits.get(run.commit)}`);
}

// Every line of a file goes by the commit that changed it last, in the file's order: lines one after another of one
// commit together
test('fileBlame_Should_TellWhichCommitChangedEachLineLast', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\ntwo\nthree\nfour\n' }, 'Add the cart', { author: 'Ann', at: '2026-03-01T10:00:00Z' });
  await repo.commit({ 'cart.js': 'one\ntwo, rounded\nthree\nfour\n' }, 'Round the total', { author: 'Ben', at: '2026-04-02T11:30:00Z' });

  const blame = await fileBlame(join(repo.dir, 'cart.js'), { home });

  assert.deepEqual(told(blame), [
    '1+1 Ann, 2026-03-01T10:00:00.000Z: Add the cart',
    '2+1 Ben, 2026-04-02T11:30:00.000Z: Round the total',
    '3+2 Ann, 2026-03-01T10:00:00.000Z: Add the cart',
  ]);
});

test('Lines of one commit are one run though a line that stood between them was taken out since: git tells them apart', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\ntwo\nthree\nfour\n' }, 'Add the cart', { at: '2026-03-01T10:00:00Z' });
  await repo.commit({ 'cart.js': 'one\nthree\nfour\n' }, 'Drop two');

  assert.deepEqual(told(await fileBlame(join(repo.dir, 'cart.js'), { home })), ['1+3 Ann, 2026-03-01T10:00:00.000Z: Add the cart']);
});

// What was changed since the last commit is nobody's yet: its lines name no commit
test('fileBlame_Should_NameNoCommit_ForLinesNotCommittedYet', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\ntwo\nthree\n' }, 'Add the cart', { at: '2026-03-01T10:00:00Z' });
  await writeFile(join(repo.dir, 'cart.js'), 'one\ntwo, rounded\nthree\nfour\n');

  const blame = await fileBlame(join(repo.dir, 'cart.js'), { home });

  assert.deepEqual(told(blame), [
    '1+1 Ann, 2026-03-01T10:00:00.000Z: Add the cart',
    '2+1 not committed yet',
    '3+1 Ann, 2026-03-01T10:00:00.000Z: Add the cart',
    '4+1 not committed yet',
  ]);
  assert.deepEqual(blame.ok && blame.commits.map((commit) => commit.subject), ['Add the cart']);
});

// A link may name the file in another case, and Windows opens it all the same: git, which knows it by its own name only,
// is asked by that one
test('fileBlame_Should_FindFileNamedInAnotherCase_WhereSystemDoes', { skip: process.platform !== 'win32' }, async () => {
  const repo = await gitRepo();
  await repo.commit({ 'src/Cart.js': 'one\n' }, 'Add the cart', { at: '2026-03-01T10:00:00Z' });

  const blame = await fileBlame(join(repo.dir, 'SRC', 'cart.js'), { home });

  assert.deepEqual(told(blame), ['1+1 Ann, 2026-03-01T10:00:00.000Z: Add the cart']);
});

// Why there is no blame is told apart: a file git does not track yet, one in no repository, one that is not there
test('fileBlame_Should_TellWhyThereIsNone', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\n' }, 'Add the cart');
  await writeFile(join(repo.dir, 'draft.js'), 'one\n');
  const plain = tempDir('ccw-plain-');
  await writeFile(join(plain, 'note.txt'), 'one\n');
  /** @param {string} path */
  const why = async (path) => {
    const blame = await fileBlame(path, { home });
    return blame.ok ? 'there is one' : blame.error;
  };

  assert.deepEqual(
    { untracked: await why(join(repo.dir, 'draft.js')), outside: await why(join(plain, 'note.txt')), gone: await why(join(repo.dir, 'gone.js')), folder: await why(repo.dir), relative: await why('cart.js') },
    { untracked: 'no-history', outside: 'not-a-repository', gone: 'not-found', folder: 'not-a-file', relative: 'not-absolute' },
  );
});

/**
 * The commit behind some line of a file, by its subject, as the page asks for it: by what the blame tells of it.
 * @param {string} file
 * @param {string} subject
 */
async function commitBehind(file, subject) {
  const blame = await fileBlame(file, { home });
  assert.ok(blame.ok);
  const commit = blame.commits.find((one) => one.subject === subject);
  assert.ok(commit, `no line of ${subject}`);
  const shown = await fileCommit(file, { home, commit: commit.sha, path: commit.path, oldPath: commit.oldPath });
  assert.ok(shown.ok);
  return { message: shown.message, rows: shown.rows.map((row) => [row.kind, row.oldNo, row.newNo, row.text]) };
}

// The commit behind a line tells why the line is as it is: its whole message, and what it changed in the file — under
// the name the file had then
test('fileCommit_Should_TellWholeMessage_AndWhatItChangedInFile_UnderItsNameThen', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'src/cart.js': 'one\ntwo\n' }, 'Add the cart');
  await repo.commit({ 'src/cart.js': 'one\ntwo, rounded\n', 'src/other.js': 'x\n' }, 'Round the total\n\nA cent was lost on every line.');
  await repo.git('mv', 'src/cart.js', 'src/basket.js');
  await repo.commit({}, 'Call it a basket');

  assert.deepEqual(await commitBehind(join(repo.dir, 'src', 'basket.js'), 'Round the total'), {
    message: 'Round the total\n\nA cent was lost on every line.',
    rows: [['ctx', 1, 1, 'one'], ['del', 2, undefined, 'two'], ['add', undefined, 2, 'two, rounded']],
  });
});

// A commit that moved the file and changed a line of it is shown by the line, not by the whole file as new
test('fileCommit_Should_ShowLinesChanged_WhenCommitMovedFileToo', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'one\ntwo\nthree\nfour\nfive\nsix\n' }, 'Add the cart');
  await repo.git('mv', 'cart.js', 'basket.js');
  await repo.commit({ 'basket.js': 'one, first\ntwo\nthree\nfour\nfive\nsix\n' }, 'Move and number it');

  assert.deepEqual((await commitBehind(join(repo.dir, 'basket.js'), 'Move and number it')).rows, [
    ['del', 1, undefined, 'one'],
    ['add', undefined, 1, 'one, first'],
    ['ctx', 2, 2, 'two'],
    ['ctx', 3, 3, 'three'],
    ['ctx', 4, 4, 'four'],
  ]);
});

// A line written as a merge's conflict was settled belongs to the merge: it is shown against the branch merged into
test('fileCommit_Should_ShowWhatMergeSettled_AgainstBranchMergedInto', async () => {
  const repo = await gitRepo();
  await repo.commit({ 'cart.js': 'total\n' }, 'Add the cart');
  await repo.git('checkout', '-q', '-b', 'feat');
  await repo.commit({ 'cart.js': 'total, rounded\n' }, 'Round the total');
  await repo.git('checkout', '-q', 'main');
  await repo.commit({ 'cart.js': 'total, with tax\n' }, 'Add the tax');
  await repo.git('merge', '-q', 'feat').catch(() => undefined); // it stops at the conflict
  await repo.commit({ 'cart.js': 'total, with tax, rounded\n' }, 'Merge the rounding');

  assert.deepEqual((await commitBehind(join(repo.dir, 'cart.js'), 'Merge the rounding')).rows, [
    ['del', 1, undefined, 'total, with tax'],
    ['add', undefined, 1, 'total, with tax, rounded'],
  ]);
});
