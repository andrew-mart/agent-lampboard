import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quotedLines, splitLineNumbers } from '../public/model/code-gutter.js';
import { placeOfQuoted } from '../public/model/quoted-place.js';

/** A file of an online shop as it is on the disk. */
const cart = `import { round } from './money.js';

export class Cart {
  constructor(items) {
    this.items = items;
  }

  total() {
    if (this.items.length === 0) {
      return 0;
    }
    return round(this.items.reduce((sum, item) => sum + item.price, 0));
  }

  clear() {
    if (this.items.length === 0) {
      return;
    }
    this.items = [];
  }
}
`;

/**
 * Where the code quoted at a line of the file is in it.
 * @param {number} line — the one the address over the fragment names
 * @param {string} fragment — as an answer has it: each line with its number
 * @param {string} [text] - the file's
 */
function placeOf(line, fragment, text = cart) {
  const numbered = splitLineNumbers(fragment);
  assert.ok(numbered !== undefined, 'the fragment has no numbers');
  return placeOfQuoted({ line, lines: quotedLines(numbered) }, text);
}

test('Code that is at other lines of the file than quoted is found there, whatever its indent and the ends of the lines', () => {
  const quoted = '40  total() {\n41    if (this.items.length === 0) {\n42      return 0;';

  assert.deepEqual([placeOf(40, quoted), placeOf(40, quoted, cart.replaceAll('\n', '\r\n'))], [{ kind: 'moved', line: 8 }, { kind: 'moved', line: 8 }]);
});

test('Code that is not in the file, or only a small part of it, is missing', () => {
  const other = '40  discount(code) {\n41    return this.codes.get(code);\n42  }';
  const rewritten = '40  sum() {\n41    let sum = 0;\n42    for (const item of this.items) sum += item.price;\n43    return;';

  assert.deepEqual([placeOf(40, other), placeOf(40, rewritten)], [{ kind: 'missing' }, { kind: 'missing' }]);
});

test('A line quoted that the file has once is found by itself, whatever became of the lines quoted with it', () => {
  const rewritten = '30  clear() {\n31    this.items.length = 0;\n32    this.changed();\n33    this.save();';

  assert.deepEqual(placeOf(30, rewritten), { kind: 'moved', line: 15 });
});

test('Code of which most lines stand at their numbers is there, though the line of the address was changed or moved', () => {
  const changed = ' 8  total(rate) {\n 9    if (this.items.length === 0) {\n10      return 0;';
  const moved = ' 8  clear() {\n 9    if (this.items.length === 0) {\n10      return 0;\n12    return round(this.items.reduce((sum, item) => sum + item.price, 0));';

  assert.deepEqual([placeOf(8, changed), placeOf(8, moved)], [{ kind: 'there' }, { kind: 'there' }]);
});

test('Lines that the file has in several places alike are looked for nowhere: which of them was quoted is not known', () => {
  assert.deepEqual(placeOf(40, '40  if (this.items.length === 0) {'), { kind: 'missing' });
});

test('A line that stands at its number is there, though the file has more like it and the lines quoted with it were changed', () => {
  assert.deepEqual(placeOf(16, "16  if (this.items.length === 0) {\n17    throw new Error('empty');\n18    log('cart');"), { kind: 'there' });
});

test('Brackets alone tell of no place', () => {
  assert.deepEqual(placeOf(40, '40    }\n41  }'), { kind: 'there' });
});
