import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFileBlame, parseFileCommit } from '../public/model/blame.js';

const sha = 'a'.repeat(40);
const reply = {
  ok: true,
  commits: [{ sha, author: 'Ann', time: 1_772_359_200_000, subject: 'Add the cart', path: 'src/cart.js' }],
  runs: [{ line: 1, count: 2, commit: sha }, { line: 3, count: 1 }],
};

// The blame comes as the server sends it: a run of no commit is of lines not committed yet
test('parseFileBlame_Should_TakeReplyAsServerSendsIt_OrTellRefusal', () => {
  assert.deepEqual(
    [parseFileBlame(JSON.parse(JSON.stringify(reply))), parseFileBlame({ ok: false, error: 'no-history' })],
    [
      { ok: true, commits: [{ sha, author: 'Ann', time: 1_772_359_200_000, subject: 'Add the cart', path: 'src/cart.js', oldPath: undefined }], runs: [{ line: 1, count: 2, commit: sha }, { line: 3, count: 1, commit: undefined }] },
      { ok: false, error: 'no-history' },
    ],
  );
});

// The runs stand beside the lines one under another: one missing or unread would put the rest beside lines of others,
// so such a reply is none at all
test('parseFileBlame_Should_GiveNothing_WhenLinesWouldGoToWrongCommits', () => {
  const others = {
    'a line left out': { ...reply, runs: [{ line: 1, count: 2, commit: sha }, { line: 4, count: 1 }] },
    'a run unread': { ...reply, runs: [{ line: 1, count: 'two', commit: sha }] },
    'a commit not told of': { ...reply, runs: [{ line: 1, count: 2, commit: 'b'.repeat(40) }] },
    'a commit unread': { ...reply, commits: [{ sha, author: 'Ann' }] },
    'another shape': '<html>',
  };

  assert.deepEqual(Object.fromEntries(Object.entries(others).map(([name, json]) => [name, parseFileBlame(json)])), {
    'a line left out': undefined,
    'a run unread': undefined,
    'a commit not told of': undefined,
    'a commit unread': undefined,
    'another shape': undefined,
  });
});

// The commit behind a line: its message and the file's rows; a reply of another shape is none
test('parseFileCommit_Should_TakeMessageAndRows_OrTellRefusal', () => {
  assert.deepEqual(
    [
      parseFileCommit({ ok: true, message: 'Round the total', binary: false, rows: [{ kind: 'del', oldNo: 2, text: 'two' }, { kind: 'moved', text: 'x' }] }),
      parseFileCommit({ ok: false, error: 'too-slow' }),
      parseFileCommit({ ok: true, binary: false, rows: [] }),
    ],
    [{ ok: true, message: 'Round the total', binary: false, rows: [{ kind: 'del', oldNo: 2, newNo: undefined, text: 'two' }] }, { ok: false, error: 'too-slow' }, undefined],
  );
});
