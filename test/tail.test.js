import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { lookBack, splitLines } from '../server/tail.js';

/** @param {readonly { text: string }[]} lines */
const texts = (lines) => lines.map((line) => line.text);

test('splitLines_Should_KeepUnfinishedLineForNextChunk', () => {
  const first = splitLines(Buffer.alloc(0), Buffer.from('{"a":1}\n{"b":'));
  const second = splitLines(first.carry, Buffer.from('2}\r\n\n{"c":3}\n'));

  assert.deepEqual(texts(first.lines), ['{"a":1}']);
  assert.deepEqual(texts(second.lines), ['{"b":2}', '{"c":3}']);
  assert.equal(second.carry.length, 0);
});

test('splitLines_Should_NotBreakLetterSplitBetweenChunks', () => {
  const bytes = Buffer.from('{"a":1}\n{"t":"héllo wörld"}\n');
  const cut = Buffer.from('{"a":1}\n{"t":"h').length + 1; // inside the two-byte "é"

  const first = splitLines(Buffer.alloc(0), bytes.subarray(0, cut));
  const second = splitLines(first.carry, bytes.subarray(cut));

  assert.deepEqual(texts([...first.lines, ...second.lines]), ['{"a":1}', '{"t":"héllo wörld"}']);
});

test('splitLines_Should_TellWhereEachLineStartsInBytesCountingCarry', () => {
  const first = splitLines(Buffer.alloc(0), Buffer.from('{"a":1}\n{"t":"é'));
  const second = splitLines(first.carry, Buffer.from('"}\r\n\n{"c":3}\n'));

  // the carry {"t":"é is 8 bytes ("é" takes two) and starts at byte 8 of the file; the second read begins
  // with the carry, so its offsets count from byte 8: {"t":"é"} is 10 bytes, then \r, \n and an empty line
  assert.deepEqual(first.lines, [{ text: '{"a":1}', start: 0 }]);
  assert.deepEqual(second.lines, [
    { text: '{"t":"é"}', start: 0 },
    { text: '{"c":3}', start: 13 },
  ]);
});

// The last answer may stand far from the end, before a long output: more and more of the end is looked through until the
// lines tell what is looked for. A line cut by the reading is not among them
test('lookBack_Should_LookThroughMoreOfTheEnd_UntilTheLinesTell', async () => {
  const path = join(tempDir('ccw-tail-'), 'session.jsonl');
  await writeFile(path, `"wanted"\n${`"${'x'.repeat(998)}"\n`.repeat(300)}`);
  /** How many lines each look gave, and whether the first was whole. @type {{ lines: number, whole: boolean }[]} */
  const looks = [];

  const told = await lookBack([{ path, end: undefined }], (lines) => {
    looks.push({ lines: lines.length, whole: lines[0]?.startsWith('"') === true });
    return lines.find((line) => line === '"wanted"');
  });

  assert.deepEqual({ told, looks }, { told: '"wanted"', looks: [{ lines: 66, whole: true }, { lines: 262, whole: true }, { lines: 302, whole: true }] });
});
