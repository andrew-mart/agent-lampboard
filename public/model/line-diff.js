// @ts-check
// The lines that differ between two texts, block by block. What is alike is found by the lines that are in each text once: they are
// what a reader goes by, too, and not the braces and blank lines that are in it a hundred times. Between two such lines the same is
// done again; where there is none, the longest row of lines in both is kept.

/**
 * Lines of the text before, and those that stand in their place after: none in one of the two for lines only put in, or taken out.
 * @typedef {{ before: LineRange, after: LineRange }} LineBlock
 * @typedef {{ from: number, to: number }} LineRange — from the line of this index, from 0, to the one before that
 */
/** @typedef {{ before: LineRange, after: LineRange }} Span — a part of both texts to be compared */

/** Two parts with no line to go by are compared line by line up to so many pairs, and beyond are told as changed as a whole. */
const maxPairs = 4_000_000;

/**
 * @param {readonly string[]} before
 * @param {readonly string[]} after
 * @param {{ ignoresBlanks?: boolean }} [how] - ignoresBlanks: lines that differ in blanks alone are alike
 * @returns {LineBlock[]} — in order
 */
export function changedLines(before, after, { ignoresBlanks = false } = {}) {
  /** Alike lines have one number: those are compared at once. @type {Map<string, number>} */
  const known = new Map();
  /** @param {string} line */
  const numberOf = (line) => {
    const key = ignoresBlanks ? line.replace(/\s+/g, ' ').trim() : line;
    const number = known.get(key) ?? known.size;
    known.set(key, number);
    return number;
  };
  const [a, b] = [Int32Array.from(before, numberOf), Int32Array.from(after, numberOf)];
  /** @type {LineBlock[]} */
  const blocks = [];
  /** Yet to be compared, the next one last. @type {Span[]} */
  const left = [{ before: { from: 0, to: a.length }, after: { from: 0, to: b.length } }];
  for (let span = left.pop(); span !== undefined; span = left.pop()) {
    const differing = withoutAlikeEnds(a, b, span);
    const [taken, put] = [differing.before.to - differing.before.from, differing.after.to - differing.after.from];
    if (taken === 0 && put === 0) continue;
    if (taken === 0 || put === 0) {
      blocks.push(differing);
      continue;
    }
    const alike = linesInBothOnce(a, b, differing);
    const pairs = alike.length > 0 || taken * put > maxPairs ? alike : longestRow(a, b, differing);
    if (pairs.length === 0) blocks.push(differing);
    else left.push(...between(differing, pairs).toReversed());
  }
  return blocks;
}

/** @param {Int32Array} a @param {Int32Array} b @param {Span} span @returns {Span} */
function withoutAlikeEnds(a, b, { before, after }) {
  let [aFrom, aTo, bFrom, bTo] = [before.from, before.to, after.from, after.to];
  while (aFrom < aTo && bFrom < bTo && a[aFrom] === b[bFrom]) {
    aFrom++;
    bFrom++;
  }
  while (aFrom < aTo && bFrom < bTo && a[aTo - 1] === b[bTo - 1]) {
    aTo--;
    bTo--;
  }
  return { before: { from: aFrom, to: aTo }, after: { from: bFrom, to: bTo } };
}

/** What stands between the lines alike, the last of them and the end included. @param {Span} span @param {readonly Pair[]} pairs @returns {Span[]} */
function between({ before, after }, pairs) {
  let [aFrom, bFrom] = [before.from, after.from];
  /** @type {Span[]} */
  const spans = [];
  for (const [inBefore, inAfter] of [...pairs, /** @type {Pair} */ ([before.to, after.to])]) {
    if (inBefore > aFrom || inAfter > bFrom) spans.push({ before: { from: aFrom, to: inBefore }, after: { from: bFrom, to: inAfter } });
    [aFrom, bFrom] = [inBefore + 1, inAfter + 1];
  }
  return spans;
}

/** @typedef {readonly [inBefore: number, inAfter: number]} Pair — one line, by its place in both texts */

/**
 * The lines that each of the two has once, as many of them as stand in one order in both.
 * @param {Int32Array} a
 * @param {Int32Array} b
 * @param {Span} span
 * @returns {readonly Pair[]}
 */
function linesInBothOnce(a, b, { before, after }) {
  const [inBefore, inAfter] = [placesOfSingles(a, before), placesOfSingles(b, after)];
  /** @type {Pair[]} */
  const pairs = [];
  for (const [line, place] of inBefore) {
    const other = inAfter.get(line);
    if (place !== undefined && other !== undefined) pairs.push([place, other]);
  }
  return longestRising(pairs);
}

/** Where each line is, by its number; undefined for one there several times. @param {Int32Array} lines @param {LineRange} range @returns {Map<number, number | undefined>} */
function placesOfSingles(lines, { from, to }) {
  /** @type {Map<number, number | undefined>} */
  const places = new Map();
  for (let at = from; at < to; at++) {
    const line = lines[at] ?? -1;
    places.set(line, places.has(line) ? undefined : at);
  }
  return places;
}

/**
 * The longest row of pairs in which the places in both texts rise.
 * @param {readonly Pair[]} pairs — by their places in the text before
 * @returns {readonly Pair[]}
 */
function longestRising(pairs) {
  /** The last pair of the best row of each length. @type {{ pair: Pair, previous: number }[]} */
  const links = [];
  /** @type {number[]} */
  const ends = [];
  for (const pair of pairs) {
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((links[ends[middle] ?? 0]?.pair[1] ?? 0) < pair[1]) low = middle + 1;
      else high = middle;
    }
    ends[low] = links.push({ pair, previous: ends[low - 1] ?? -1 }) - 1;
  }
  /** @type {Pair[]} */
  const row = [];
  for (let link = links[ends.at(-1) ?? -1]; link !== undefined; link = links[link.previous]) row.push(link.pair);
  return row.toReversed();
}

/**
 * The longest row of lines that is in both, in one order.
 * @param {Int32Array} a
 * @param {Int32Array} b
 * @param {Span} span
 * @returns {readonly Pair[]}
 */
function longestRow(a, b, { before, after }) {
  const [rows, columns] = [before.to - before.from, after.to - after.from];
  const width = columns + 1;
  /** How long the row is from a line of each to the end. */
  const lengths = new Uint32Array((rows + 1) * width);
  /** @param {number} row @param {number} column */
  const isAlike = (row, column) => a[before.from + row] === b[after.from + column];
  /** @param {number} row @param {number} column */
  const length = (row, column) => lengths[row * width + column] ?? 0;
  for (let row = rows - 1; row >= 0; row--) {
    for (let column = columns - 1; column >= 0; column--) {
      lengths[row * width + column] = isAlike(row, column) ? length(row + 1, column + 1) + 1 : Math.max(length(row + 1, column), length(row, column + 1));
    }
  }
  /** @type {Pair[]} */
  const pairs = [];
  let [row, column] = [0, 0];
  while (row < rows && column < columns) {
    if (isAlike(row, column)) pairs.push([before.from + row++, after.from + column++]);
    else if (length(row + 1, column) >= length(row, column + 1)) row++;
    else column++;
  }
  return pairs;
}

/**
 * Where a line of the text before is in the text after.
 * @param {readonly LineBlock[]} blocks — how the two differ
 * @param {number} line — from 1
 * @returns {number | undefined} — none: it was changed, or taken out
 */
export function lineAfter(blocks, line) {
  const passed = blocks.findLast(({ before }) => before.from < line);
  if (passed === undefined) return line;
  return line <= passed.before.to ? undefined : line - passed.before.to + passed.after.to;
}
