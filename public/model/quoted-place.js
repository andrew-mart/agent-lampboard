// @ts-check
// Where a fragment that an answer quotes from a file, each line with its number (code-gutter.js), is in the file as it is now.
// The agent may have read another version of the file than the one on the disk, and the file may have changed since.

/**
 * @typedef {import('./code-gutter.js').QuotedLine} QuotedLine
 * @typedef {{ line: number, lines: readonly QuotedLine[] }} Quoted — line: the one that the link over the fragment names
 * @typedef {{ kind: 'there' } | { kind: 'moved', line: number } | { kind: 'missing' }} QuotedPlace — where that line is: at
 *   its number; at another; or not known, for the file has no such code, or has it in several places alike
 */

/**
 * A fragment that stands at its numbers is there, though up to half of it was changed. Otherwise the line linked is looked
 * for: by itself if the file has it once, else by the lines quoted with it, where at least half of them stand together as
 * they are numbered.
 * @param {Quoted} quoted
 * @param {string} text — the file's
 * @returns {QuotedPlace}
 */
export function placeOfQuoted({ line, lines }, text) {
  const telling = lines.map(({ number, code }) => ({ number, code: plain(code) })).filter(({ code }) => /[\p{L}\p{N}]/u.test(code));
  const where = whereIn(text, telling.map(({ code }) => code));
  const found = telling.map(({ number, code }) => ({ number, at: where.get(code) ?? [] }));
  const shifts = mostCommon(found.flatMap(({ number, at }) => at.map((one) => one - number)), found.length / 2);
  // brackets alone tell of no place: there is nothing to say against theirs
  if (found.length === 0 || shifts.includes(0)) return { kind: 'there' };
  const own = found.find(({ number }) => number === line)?.at ?? [];
  const shift = onlyOf(shifts);
  const place = onlyOf(own) ?? (shift === undefined ? undefined : line + shift);
  if (place === undefined) return { kind: own.includes(line) ? 'there' : 'missing' };
  return place === line ? { kind: 'there' } : { kind: 'moved', line: place };
}

/** A line as it is compared: a fragment is quoted without the indent that all of it has. @param {string} code */
function plain(code) {
  return code.replace(/\s+/g, ' ').trim();
}

/**
 * The numbers of the lines that a text has some code at: found in one pass, for the text may be long.
 * @param {string} text
 * @param {readonly string[]} codes — as they are compared
 * @returns {ReadonlyMap<string, readonly number[]>}
 */
function whereIn(text, codes) {
  /** @type {Map<string, number[]>} */
  const where = new Map(codes.map((code) => [code, []]));
  text.split('\n').forEach((line, at) => where.get(plain(line))?.push(at + 1));
  return where;
}

/**
 * The numbers that come most often of all, if they come often enough.
 * @param {readonly number[]} numbers
 * @param {number} atLeast — times
 * @returns {readonly number[]}
 */
function mostCommon(numbers, atLeast) {
  /** @type {Map<number, number>} */
  const times = new Map();
  for (const number of numbers) times.set(number, (times.get(number) ?? 0) + 1);
  const most = [...times.values()].reduce((one, other) => Math.max(one, other), 0);
  return most < atLeast ? [] : [...times].flatMap(([number, count]) => (count === most ? [number] : []));
}

/** @param {readonly number[]} numbers */
function onlyOf(numbers) {
  return numbers.length === 1 ? numbers[0] : undefined;
}
