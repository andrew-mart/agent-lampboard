// @ts-check
// What differs between two texts: the lines first (line-diff.js), as git compares them, and then the words in those that do.
import { Change, presentableDiff } from '@codemirror/merge';
import { changedLines } from '../model/line-diff.js';

/** @typedef {import('../model/line-diff.js').LineRange} LineRange */

/**
 * Lines that differ, one after another. Between two such there is a line at least that is alike.
 * @typedef {object} Difference
 * @property {LineRange} before
 * @property {LineRange} after
 * @property {readonly Change[]} parts — what in them differs, by the places of the characters in the whole texts: words, or the lines
 *   as they are where one of the texts has none
 */

/** What is taken for one part of a line that differs: no letters of a word that happen to be in both. */
const inLines = { scanLimit: 500, timeout: 60 };

/**
 * @param {string} before
 * @param {string} after
 * @param {{ ignoresBlanks: boolean }} how — ignoresBlanks: lines that differ in blanks alone are alike
 * @returns {readonly Difference[]} — in order
 */
export function differencesBetween(before, after, how) {
  const [old, now] = [linesOf(before, after), linesOf(after, before)];
  const [oldStarts, nowStarts] = [startsOf(old), startsOf(now)];
  return changedLines(old, now, how).map((block) => {
    const isPure = block.before.from === block.before.to || block.after.from === block.after.to;
    const isLast = block.before.to === old.length;
    // lines put in or taken out at the very end come with the break before them: there is none after
    const back = isPure && isLast && block.before.from > 0 && block.after.from > 0 ? 1 : 0;
    const [fromA, toA] = [placeOf(oldStarts, block.before.from) - back, Math.min(before.length, placeOf(oldStarts, block.before.to))];
    const [fromB, toB] = [placeOf(nowStarts, block.after.from) - back, Math.min(after.length, placeOf(nowStarts, block.after.to))];
    if (isPure) return { ...block, parts: [new Change(fromA, toA, fromB, toB)] };
    const words = wholeWords(before.slice(fromA, toA), after.slice(fromB, toB)).map((part) => new Change(part.fromA + fromA, part.toA + fromA, part.fromB + fromB, part.toB + fromB));
    const telling = how.ignoresBlanks ? words.filter((part) => /\S/.test(before.slice(part.fromA, part.toA) + after.slice(part.fromB, part.toB))) : words;
    // blanks alone may make the difference still: of "a b" and "ab"
    return { ...block, parts: telling.length > 0 ? telling : words };
  });
}

/**
 * What differs in lines that do, by whole words: of 60 and 3600 not the 6 alone.
 * @param {string} before
 * @param {string} after
 * @returns {readonly Change[]}
 */
function wholeWords(before, after) {
  /** @type {Change[]} */
  const words = [];
  for (const { fromA, toA, fromB, toB } of presentableDiff(before, after, inLines)) {
    const [old, now] = [before.slice(fromA, toA), after.slice(fromB, toB)];
    // the word goes on in what is alike around the part, so as far in one text as in the other
    const head = startsWithLetter(old) || startsWithLetter(now) ? lettersAtEnd(before.slice(0, fromA)) : 0;
    const tail = endsWithLetter(old) || endsWithLetter(now) ? lettersAtStart(before.slice(toA)) : 0;
    const last = words.at(-1);
    // two parts of one word are one: it ends where the second does, though the first was taken for longer
    const isWithLast = last !== undefined && fromA - head <= last.toA;
    if (isWithLast) words.pop();
    words.push(new Change(isWithLast ? last.fromA : fromA - head, toA + tail, isWithLast ? last.fromB : fromB - head, toB + tail));
  }
  return words;
}

/** A word is looked through no further. */
const longestWord = 100;
/** @param {string} text */
function lettersAtEnd(text) {
  return /[\p{L}\p{N}_$]*$/u.exec(text.slice(-longestWord))?.[0].length ?? 0;
}
/** @param {string} text */
function lettersAtStart(text) {
  return /^[\p{L}\p{N}_$]*/u.exec(text.slice(0, longestWord))?.[0].length ?? 0;
}
/** @param {string} text */
function startsWithLetter(text) {
  return /^[\p{L}\p{N}_$]/u.test(text);
}
/** @param {string} text */
function endsWithLetter(text) {
  return /[\p{L}\p{N}_$]$/u.test(text);
}

/**
 * The lines of a text. One that ends with a break has an empty one after it, and so has an empty text, that of no file: but for its
 * sake alone, when the other has none, it would be a line that differs.
 * @param {string} text
 * @param {string} other
 */
function linesOf(text, other) {
  return text === '' && !other.endsWith('\n') ? [] : text.split('\n');
}

/** Where each line starts in the text, and where one after the last would. @param {readonly string[]} lines */
function startsOf(lines) {
  const starts = [0];
  let at = 0;
  for (const line of lines) starts.push((at += line.length + 1));
  return starts;
}

/** @param {readonly number[]} starts @param {number} line */
function placeOf(starts, line) {
  return starts[line] ?? 0;
}
