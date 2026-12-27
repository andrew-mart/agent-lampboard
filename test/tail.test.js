import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { eachLine, lookBack, placeAt } from '../server/tail.js';

/**
 * Makes a transcript in memory that gives so many bytes at a time.
 * @param {Buffer} bytes @param {number} atATime @returns {import('../server/joined.js').Joined}
 */
const inPieces = (bytes, atATime) => ({
  size: bytes.length,
  read: async (buffer, position) => bytes.copy(buffer, 0, position, position + Math.min(atATime, buffer.length)),
  close: async () => undefined,
});

// Wherever a reading is cut — in a line, in a letter of two bytes, between \r and \n — each line comes whole, with the byte
// it starts at. Empty lines are left out, and a line without its end is left for the next reading
test('eachLine_Should_GiveWholeLines_WhereverAReadingIsCut', async () => {
  const [first, second, third] = ['{"a":1}\n', '{"t":"héllo"}\r\n', '{"c":3}\n'];
  const bytes = Buffer.from(`${first}${second}\n${third}{"unfinished":`);
  const thirdAt = Buffer.byteLength(`${first}${second}\n`);
  const end = thirdAt + third.length;

  for (let atATime = 1; atATime <= bytes.length; atATime++) {
    /** @type {[string, number][]} */
    const lines = [];
    const place = await eachLine(inPieces(bytes, atATime), { from: placeAt(0), to: bytes.length }, (line, at) => lines.push([line, at]));
    assert.deepEqual(lines, [['{"a":1}', 0], ['{"t":"héllo"}', first.length], ['{"c":3}', thirdAt]]);
    assert.deepEqual(place, { offset: end, reached: bytes.length, seen: bytes });
  }
});

// A reading goes on from the place that the one before got to, in the middle of a line or not. The two together give what one
// reading gives
test('eachLine_Should_GoOnFromAnyPlace_AsIfItWereOneReading', async () => {
  const bytes = Buffer.from(['{"a":1}', `{"long":"${'é'.repeat(50)}"}`, '{"b":2}', ''].join('\n'));
  const transcript = inPieces(bytes, bytes.length);

  for (let cut = 0; cut <= bytes.length; cut++) {
    /** @type {string[]} */
    const lines = [];
    const midway = await eachLine(transcript, { from: placeAt(0), to: cut }, (line) => lines.push(line));
    const place = await eachLine(transcript, { from: midway, to: bytes.length }, (line) => lines.push(line));
    assert.deepEqual([lines, place], [bytes.toString('utf8').trim().split('\n'), { offset: bytes.length, reached: bytes.length, seen: bytes.subarray(-64) }], `cut at ${cut}`);
  }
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

// The lamps and the tabs ask about the end of every open session every few seconds, so it is looked through within bounds
test('lookBack_Should_GiveUp_PastTheLastFourMegabytes', async () => {
  const path = join(tempDir('ccw-tail-'), 'session.jsonl');
  await writeFile(path, `"wanted"\n${`"${'x'.repeat(9997)}"\n`.repeat(500)}`);
  let looked = 0;

  const told = await lookBack([{ path, end: undefined }], (lines) => {
    looked = lines.join('\n').length;
    return lines.find((line) => line === '"wanted"');
  });

  assert.equal(told, undefined);
  assert.ok(looked > 4_000_000 && looked <= 4 * 1024 * 1024, `${looked} bytes were looked through`);
});
