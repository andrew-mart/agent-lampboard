// The lines that differ between two texts (public/model/line-diff.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedLines, lineAfter } from '../public/model/line-diff.js';

/**
 * What was taken out and what came in its place, block by block.
 * @param {string} before
 * @param {string} after
 * @param {Parameters<typeof changedLines>[2]} [how]
 */
function blocks(before, after, how) {
  const [old, now] = [before.split('\n'), after.split('\n')];
  return changedLines(old, now, how).map((block) => [old.slice(block.before.from, block.before.to), now.slice(block.after.from, block.after.to)]);
}

test('The lines taken out, put in and changed are told block by block, those alike left out', () => {
  assert.deepEqual(blocks('one\ntwo\nthree\nfour\nfive\nsix', 'one\nTWO\nthree\nfour\nfour and a half\nfive'), [
    [['two'], ['TWO']],
    [[], ['four and a half']],
    [['six'], []],
  ]);
  assert.deepEqual([blocks('same\ntext', 'same\ntext'), blocks('', 'a')], [[], [[[''], ['a']]]]);
});

test('A function put in between two others is told as itself, not as the ends of its neighbours', () => {
  const add = ['function add(a, b) {', '  return a + b;', '}', ''];
  const half = ['function half(a) {', '  if (a === 0) {', '    return 0;', '  }', '  return a / 2;', '}', ''];
  const sum = ['function sum(all) {', '  return all.reduce(add);', '}'];

  assert.deepEqual(blocks([...add, ...sum].join('\n'), [...add, ...half, ...sum].join('\n')), [[[], half]]);
});

test('Lines with nothing of their own to go by are matched as far as they are alike', () => {
  const [before, after] = [[...'xyxyx'], [...'xyyxy']];
  const found = changedLines(before, after);

  /** The new text, put together out of the old one and the blocks. @type {string[]} */
  const made = [];
  let at = 0;
  for (const block of found) {
    made.push(...before.slice(at, block.before.from), ...after.slice(block.after.from, block.after.to));
    at = block.before.to;
  }
  made.push(...before.slice(at));

  const taken = found.reduce((sum, { before: { from, to } }) => sum + to - from, 0);
  const put = found.reduce((sum, { after: { from, to } }) => sum + to - from, 0);
  // x, y, y, x are in both in this order: one line goes, one comes
  assert.deepEqual({ made: made.join(''), taken, put }, { made: 'xyyxy', taken: 1, put: 1 });
});

test('Lines that differ in blanks alone are alike when these are left out of account', () => {
  const [before, after] = ['if (a) {\n  b();\n}', 'if (a)  {\n    b();\n}\n'];

  assert.deepEqual([blocks(before, after).length, blocks(before, after, { ignoresBlanks: true })], [2, [[[], ['']]]]);
});

test('A line alike in both texts is found in the later one, and one that was changed or taken out is in it no more', () => {
  const [before, after] = [['a', 'b', 'c', 'd', 'e'], ['new', 'a', 'B', 'c', 'e']];
  const found = changedLines(before, after);

  assert.deepEqual([1, 2, 3, 4, 5].map((line) => lineAfter(found, line)), [2, undefined, 4, undefined, 5]);
});
