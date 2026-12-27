// @ts-check
// Reading a JSONL file that an agent keeps appending lines to: its lines from a place on, one of them again, its end.
import { openJoined } from './joined.js';

/**
 * How far a transcript was read. A reading goes on from here.
 * @typedef {object} Place
 * @property {number} offset The byte after the last whole line that was read.
 * @property {number} reached The byte the reading got to. A line without its end yet may lie between the two.
 * @property {Buffer} seen The last bytes before that one, as they were read.
 */

/** One reading takes this much: a line asked for alone is mostly short, a whole transcript is long. */
const lineBytes = 1024 * 1024;
const chunkBytes = 4 * 1024 * 1024;
/** The end of a transcript is looked through from this much of it up to this much. A single line may hold a picture. */
const firstTailBytes = 64 * 1024;
const lastTailBytes = 4 * 1024 * 1024;
/** The stream never sends an entry whose line is longer than this. */
const maxLineBytes = 64 * 1024 * 1024;
/** This many of the bytes read last tell whether a transcript still holds what was read of it. */
const seenBytes = 64;

/**
 * Parses a line of a transcript.
 * @param {string} line
 * @returns {unknown} Nothing for a line that is not JSON: it is cut, still being written, or corrupt. The rest of the
 *   transcript matters more than one such line.
 */
export function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/**
 * Gives the place to begin a reading at, when nothing before it was read.
 * @param {number} byte
 * @returns {Place}
 */
export function placeAt(byte) {
  return { offset: byte, reached: byte, seen: Buffer.alloc(0) };
}

/**
 * Tells whether a transcript still holds what was read of it. One that was rewritten since does not.
 * @param {import('./joined.js').Joined} joined
 * @param {Place} place
 * @returns {Promise<boolean>}
 */
export async function stillHolds(joined, { reached, seen }) {
  const bytes = Buffer.alloc(seen.length);
  const bytesRead = await joined.read(bytes, reached - seen.length);
  return bytesRead === seen.length && bytes.equals(seen);
}

/**
 * Gives the whole lines of a transcript from a place on, one by one. A line that is still being written is left for the
 * next reading.
 * @param {import('./joined.js').Joined} joined
 * @param {{ from: Place, to: number }} range The reading stops at the byte `to`.
 * @param {(line: string, at: number) => void} take It gets a line and the byte the line starts at.
 * @returns {Promise<Place>} The place the reading got to. It is made of what was read, not of the file as it is by then: a
 *   file rewritten once its lines were read is found out at the next reading. One rewritten in the middle of a reading may
 *   leave old lines among the new, and nothing tells of that.
 */
export async function eachLine(joined, { from, to }, take) {
  let { offset } = from;
  // a line that had no end yet is read again from its start, so its bytes are not seen yet
  let reached = offset;
  let seen = from.seen.subarray(0, Math.max(0, from.seen.length - (from.reached - offset)));
  /** The start of a line whose end is in the next chunk. @type {Buffer} */
  let carry = Buffer.alloc(0);
  while (reached < to) {
    const chunk = Buffer.alloc(Math.min(chunkBytes, to - reached));
    const bytes = chunk.subarray(0, await joined.read(chunk, reached));
    if (bytes.length === 0) break;
    const { lines, length, rest } = splitLines(carry, bytes);
    for (const { text, start } of lines) take(text, offset + start);
    seen = Buffer.concat([seen, bytes.subarray(-seenBytes)]).subarray(-seenBytes);
    offset += length;
    reached += bytes.length;
    carry = rest;
  }
  return { offset, reached, seen };
}

/**
 * Splits bytes into lines. Only the line-feed byte ends a line: it never occurs inside a UTF-8 character of several bytes,
 * so a character that is cut by the end of a chunk goes into the rest whole.
 * @param {Buffer} carry The start of a line, left from the chunk before.
 * @param {Buffer} chunk
 * @returns {{ lines: { text: string, start: number }[], length: number, rest: Buffer }} The lines, empty ones left out,
 *   each with the byte it starts at counted from the carry's start; how many bytes there are up to the end of the last line;
 *   the bytes after it.
 */
function splitLines(carry, chunk) {
  const bytes = carry.length === 0 ? chunk : Buffer.concat([carry, chunk]);
  /** @type {{ text: string, start: number }[]} */
  const lines = [];
  let start = 0;
  for (let end = bytes.indexOf(0x0a); end >= 0; end = bytes.indexOf(0x0a, start)) {
    const text = bytes.subarray(start, end).toString('utf8').replace(/\r$/, '');
    if (text !== '') lines.push({ text, start });
    start = end + 1;
  }
  return { lines, length: start, rest: Buffer.from(bytes.subarray(start)) };
}

/**
 * Reads the line that starts at a byte.
 * @param {readonly import('./joined.js').Part[]} parts The transcript's files, read as one: bytes are counted across them.
 * @param {number} lineStart
 * @returns {Promise<string | undefined>} Nothing if no line starts there, or if the line has no end yet.
 */
export async function readLineAt(parts, lineStart) {
  const joined = await openJoined(parts);
  try {
    if (lineStart > 0) {
      const before = Buffer.alloc(1);
      await joined.read(before, lineStart - 1);
      if (before[0] !== 0x0a) return undefined;
    }
    /** @type {Buffer[]} */
    const pieces = [];
    for (let position = lineStart, length = 0; length < maxLineBytes; ) {
      const chunk = Buffer.alloc(lineBytes);
      const bytesRead = await joined.read(chunk, position);
      if (bytesRead === 0) return undefined; // the stream has not sent a line that is not finished
      const end = chunk.subarray(0, bytesRead).indexOf(0x0a);
      pieces.push(chunk.subarray(0, end < 0 ? bytesRead : end));
      if (end >= 0) return Buffer.concat(pieces).toString('utf8');
      position += bytesRead;
      length += bytesRead;
    }
    return undefined;
  } finally {
    await joined.close();
  }
}

/**
 * Looks for something at a transcript's end, further and further back until the lines tell it.
 * @template T
 * @param {readonly import('./joined.js').Part[]} parts
 * @param {(lines: readonly string[]) => T | undefined} tell It gets the lines of the end, and gives nothing if they do not
 *   tell what is looked for.
 * @returns {Promise<T | undefined>} Nothing if no line tells it in all that is looked through.
 */
export async function lookBack(parts, tell) {
  const joined = await openJoined(parts);
  try {
    for await (const lines of tailsOf(joined, 0)) {
      const told = tell(lines);
      if (told !== undefined) return told;
    }
    return undefined;
  } finally {
    await joined.close();
  }
}

/**
 * Reads a transcript's end as lines, each time more of it. The first line is almost always cut, so it is left out unless
 * it is the transcript's first.
 * @param {import('./joined.js').Joined} joined
 * @param {number} from Nothing before this byte is read.
 * @returns {AsyncGenerator<readonly string[], void, void>}
 */
export async function* tailsOf(joined, from) {
  for (let window = firstTailBytes; ; window *= 4) {
    const tail = Buffer.alloc(Math.min(joined.size - from, window));
    await joined.read(tail, joined.size - tail.length);
    const lines = tail.toString('utf8').split('\n');
    yield tail.length === joined.size ? lines : lines.slice(1);
    if (tail.length === joined.size - from || window >= lastTailBytes) return;
  }
}
