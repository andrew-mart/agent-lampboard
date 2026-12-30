// What the commits of a branch changed, kept once it was read (server/commit-changes.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gitRepo } from '../test-support/git-repo.js';
import { createCommitChanges } from '../server/commit-changes.js';
import { changesByCommits } from '../server/raw-changes.js';

/** A repository with three commits on it, and the memory over it: which commits git was asked to go through is recorded. */
async function branchOfThree(/** @type {{ most?: number, apiece?: number }} */ how = {}) {
  const repo = await gitRepo();
  const base = await repo.commit({ 'a.txt': 'one\n' }, 'start');
  const first = await repo.commit({ 'a.txt': 'one\ntwo\n' }, 'first');
  const second = await repo.commit({ 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'b\n' }, 'second');
  /** After which commit, each time. @type {string[]} */
  const asked = [];
  const memory = createCommitChanges({
    ...how,
    read(root, range) {
      asked.push(range.base);
      return changesByCommits(root, range);
    },
  });
  /** What these commits changed, in short: the paths, by the commits. @param {readonly string[]} commits */
  const changed = async (commits) => {
    const reply = await memory.of(repo.dir, { base, commits });
    assert.ok(reply.ok);
    return reply.changes.map(({ commit, path, added }) => [commits.indexOf(commit ?? ''), path, added]);
  };
  return { repo, base, first, second, asked, memory, changed };
}

const ofTwo = [[0, 'a.txt', 1], [1, 'a.txt', 1], [1, 'b.txt', 1]];

test('What the commits of a branch changed is read from git once, and once the branch went on, that of the new ones alone', async () => {
  const { repo, base, first, second, asked, changed } = await branchOfThree();
  const [read, again] = [await changed([first, second]), await changed([first, second])];
  const third = await repo.commit({ 'c.txt': 'c\n' }, 'third');
  const later = await changed([first, second, third]);

  assert.deepEqual({ read, again, later, asked }, { read: ofTwo, again: ofTwo, later: [...ofTwo, [2, 'c.txt', 1]], asked: [base, second] });
});

test('A commit made anew is another one: what it changed is read, and that of those before it is known', async () => {
  const { repo, base, first, second, asked, changed } = await branchOfThree();
  await changed([first, second]);
  await repo.git('reset', '-q', '--hard', first);
  const instead = await repo.commit({ 'b.txt': 'b\nmore\n' }, 'second, otherwise');

  assert.deepEqual({ changed: await changed([first, instead]), asked }, { changed: [[0, 'a.txt', 1], [1, 'b.txt', 2]], asked: [base, first] });
});

test('The commits of a long branch are shared out among several gits, not a git for each, and told in their order', async () => {
  const { repo, base, first, second, asked, changed } = await branchOfThree({ apiece: 1 });
  const read = await changed([first, second]);
  const third = await repo.commit({ 'c.txt': 'c\n' }, 'third');
  const fourth = await repo.commit({ 'd.txt': 'd\n' }, 'fourth');
  const fifth = await repo.commit({ 'e.txt': 'e\n' }, 'fifth');
  const sixth = await repo.commit({ 'f.txt': 'f\n' }, 'sixth');
  const seventh = await repo.commit({ 'g.txt': 'g\n' }, 'seventh');
  const later = await changed([first, second, third, fourth, fifth, sixth, seventh]);

  assert.deepEqual({ read, later, asked }, {
    read: ofTwo,
    later: [...ofTwo, [2, 'c.txt', 1], [3, 'd.txt', 1], [4, 'e.txt', 1], [5, 'f.txt', 1], [6, 'g.txt', 1]],
    // one each of two commits; then of five, two and two and one
    asked: [base, first, second, fourth, sixth],
  });
});

test('Changes for which there is no room are read each time, and told whole', async () => {
  const { base, first, second, asked, changed } = await branchOfThree({ most: 2 });
  const [read, again] = [await changed([first, second]), await changed([first, second])];

  assert.deepEqual({ read, again, asked }, { read: ofTwo, again: ofTwo, asked: [base, base] });
});

test('Once there is no room for more, the commits asked about longest ago are the ones forgotten', async () => {
  // room for two of the commits, with their changes
  const { repo, base, first, second, asked, changed } = await branchOfThree({ most: 5 });
  await changed([first, second]);
  await repo.git('checkout', '-q', '-b', 'other', first);
  const other = await repo.commit({ 'c.txt': 'c\n' }, 'other');
  await changed([first, other]);
  await changed([first, other]);
  assert.deepEqual(await changed([first, second]), ofTwo);

  assert.deepEqual(asked, [base, first, first]);
});

test('A commit that changed nothing is not asked about again', async () => {
  const { repo, base, first, second, asked, changed } = await branchOfThree();
  await repo.git('commit', '-q', '--allow-empty', '-m', 'nothing');
  const nothing = (await repo.git('rev-parse', 'HEAD')).trim();
  await changed([first, second, nothing]);

  assert.deepEqual({ again: await changed([first, second, nothing]), asked }, { again: ofTwo, asked: [base] });
});

test('What git refused to tell is asked for again', async () => {
  const { base, first, second, memory, changed } = await branchOfThree();
  const elsewhere = await gitRepo();

  assert.deepEqual(await memory.of(elsewhere.dir, { base, commits: [first, second] }), { ok: false });
  assert.deepEqual(await changed([first, second]), ofTwo);
});
