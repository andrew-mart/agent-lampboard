import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBranchChanges, parseFileVersions } from '../public/model/branch-changes.js';

const [first, second, third] = ['1', '2', '3'].map((digit) => digit.repeat(40));
const reply = {
  ok: true,
  root: 'D:/dev/shop',
  branch: 'feat',
  isCheckedOut: true,
  mode: 'own',
  starts: [
    { branch: 'feat', parent: 'main', sha: first, how: 'made-from' },
    { branch: 'odd', parent: 'main', sha: first, how: 'dreamt of' },
  ],
  since: 'feat',
  base: { name: 'main', sha: first, how: 'made-from' },
  commits: [{ sha: second, day: '2026-02-28', subject: 'feat: limits' }],
  files: [
    { path: 'src/limits.ts', status: 'modified', added: 12, removed: 3, mark: 'm1', edits: [{ commit: second, path: 'src/limits.ts', oldPath: 'src/limits.ts', from: first, to: second, isSubmodule: false }, { path: 'src/limits.ts' }] },
    { path: 'src/rate.ts', oldPath: 'src/old-rate.ts', status: 'renamed', added: 1, removed: 1, mark: 'm2', edits: [{ path: 'src/rate.ts', oldPath: 'src/old-rate.ts', from: second, to: third, isSubmodule: false }] },
    { path: 'odd.txt', status: 'exploded', mark: 'm3', edits: [] },
  ],
  branches: ['main', 'feat', 7],
  viewed: ['m2', 5],
};

test('The changes are read as the viewer tells them, without what cannot be read', () => {
  assert.deepEqual(parseBranchChanges(JSON.parse(JSON.stringify(reply))), {
    ok: true,
    root: 'D:/dev/shop',
    branch: 'feat',
    isCheckedOut: true,
    mode: 'own',
    starts: [{ branch: 'feat', parent: 'main', sha: first, how: 'made-from' }],
    since: 'feat',
    after: undefined,
    base: { name: 'main', sha: first, how: 'made-from' },
    commits: [{ sha: second, day: '2026-02-28', subject: 'feat: limits' }],
    files: [
      { path: 'src/limits.ts', oldPath: undefined, status: 'modified', added: 12, removed: 3, mark: 'm1', edits: [{ commit: second, path: 'src/limits.ts', oldPath: 'src/limits.ts', from: first, to: second, isSubmodule: false }] },
      { path: 'src/rate.ts', oldPath: 'src/old-rate.ts', status: 'renamed', added: 1, removed: 1, mark: 'm2', edits: [{ commit: undefined, path: 'src/rate.ts', oldPath: 'src/old-rate.ts', from: second, to: third, isSubmodule: false }] },
    ],
    branches: ['main', 'feat'],
    viewed: ['m2'],
  });
});

test('A refusal to tell the changes is read as it is, and an answer of another shape, as of an older viewer, is none', () => {
  const { mode: _mode, starts: _starts, ...older } = reply;

  assert.deepEqual(
    [{ ok: false, error: 'not-a-repository' }, { ok: false, error: 'no-branch' }, { ok: false, error: 'on strike' }, { ok: true, root: 'D:/x' }, '<html>', older].map(parseBranchChanges),
    [{ ok: false, error: 'not-a-repository' }, { ok: false, error: 'no-branch' }, undefined, undefined, undefined, undefined],
  );
});

test('Both versions of a file are read as the viewer tells them, or why there are none', () => {
  assert.deepEqual(
    [{ ok: true, before: 'a\n', after: '', isNow: true }, { ok: false, error: 'binary' }, { ok: true, before: 'a\n' }, undefined].map(parseFileVersions),
    [{ ok: true, before: 'a\n', after: '', isNow: true }, { ok: false, error: 'binary' }, undefined, undefined],
  );
});
