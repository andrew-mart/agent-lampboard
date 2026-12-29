// What of a changed file there is to show (public/model/change-parts.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choicesOf } from '../public/model/change-parts.js';

/** @param {string} commit @param {string} from @param {string} to */
const edit = (commit, from, to) => ({ commit, path: 'a.js', oldPath: 'a.js', from, to, isSubmodule: false });
/** @param {Parameters<typeof choicesOf>} of */
const seen = (...of) => choicesOf(...of).map(({ kind, first, last, of: all, change: { commit, from, to } }) => `${kind} ${first}–${last}/${all} ${from}→${to} by ${commit}`);

test('Of a file that one commit changed there is that to show; of one that several did, all of it first, then each, the latest first', () => {
  assert.deepEqual(
    [seen([edit('c1', 'A', 'B')], 'own'), seen([edit('c1', 'A', 'B'), edit('c2', 'B', 'C')], 'own')],
    [['edit 1–1/1 A→B by c1'], ['all 1–2/2 A→C by c2', 'edit 2–2/2 B→C by c2', 'edit 1–1/2 A→B by c1']],
  );
});

test('A merge that changed the file parts the edits: those after it come first, and each part is followed by its own', () => {
  assert.deepEqual(seen([edit('c1', 'A', 'B'), edit('c2', 'B', 'C'), edit('c3', 'X', 'Y')], 'own'), [
    'edit 3–3/3 X→Y by c3',
    'part 1–2/3 A→C by c2',
    'edit 2–2/3 B→C by c2',
    'edit 1–1/3 A→B by c1',
  ]);
});

test('One edit that changed no text is there to show — the mode of the file is another — and several that undid each other are not', () => {
  assert.deepEqual([seen([edit('c1', 'A', 'A')], 'net'), seen([edit('c1', 'A', 'B'), edit('c2', 'B', 'A')], 'own')], [['edit 1–1/1 A→A by c1'], []]);
});

test('What was edited by hand in merges is told merge by merge: one does not go on from where the other left', () => {
  assert.deepEqual(seen([edit('m1', 'A', 'B'), edit('m2', 'B', 'C')], 'merges'), ['edit 2–2/2 B→C by m2', 'edit 1–1/2 A→B by m1']);
});
