// @ts-check
// Reading a JSONL file that an agent keeps appending lines to: one of its lines again, its end.
import { openJoined } from './joined.js';

/** One reading of a line takes this much. A line is mostly short. */
const lineBytes = 1024 * 1024;
/** The end of a transcript is looked through from this much of it up to this much. A single line may hold a picture. */
const firstTailBytes = 64 * 1024;
const lastTailBytes = 4 * 1024 * 1024;
/** The stream never sends an entry whose line is longer than this. */
const maxLineBytes = 64 * 1024 * 1024;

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
 * Splits only on the line-feed byte: it never occurs inside multi-byte UTF-8 characters,
 * so a character cut by a read boundary goes into carry whole.
 * Each line comes with the byte it starts at, counted from the start of carry.
 * @param {Buffer} carry — the unfinished line from the previous read
 * @param {Buffer} chunk — the new piece of the file
 * @returns {{ lines: { text: string, start: number }[], carry: Buffer }}
 */
export function splitLines(carry, chunk) {
  const bytes = carry.length === 0 ? chunk : Buffer.concat([carry, chunk]);
  /** @type {{ text: string, start: number }[]} */
  const lines = [];
  let start = 0;
  for (let end = bytes.indexOf(0x0a); end >= 0; end = bytes.indexOf(0x0a, start)) {
    const text = bytes.subarray(start, end).toString('utf8').replace(/\r$/, '');
    if (text !== '') lines.push({ text, start });
    start = end + 1;
  }
  return { lines, carry: Buffer.from(bytes.subarray(start)) };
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
