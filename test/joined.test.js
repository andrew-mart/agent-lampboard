import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { tempDir } from '../test-support/temp-dir.js';
import { openJoined, whileUnchanged } from '../server/joined.js';

// Files read as one: a part that ends early is read up to its end, the next one right after — a read across the seam
// gets both sides of it
test('openJoined_Should_ReadPartsAsOneFile_EachUpToItsEnd', async () => {
  const dir = tempDir('ccw-joined-');
  await writeFile(join(dir, 'first.jsonl'), 'a1\na2\nleft\n');
  await writeFile(join(dir, 'second.jsonl'), 'b1\n');
  const joined = await openJoined([
    { path: join(dir, 'first.jsonl'), end: 6 },
    { path: join(dir, 'second.jsonl'), end: undefined },
  ]);
  try {
    const whole = Buffer.alloc(joined.size);
    const across = Buffer.alloc(4);
    const wholeRead = await joined.read(whole, 0);
    const acrossRead = await joined.read(across, 3);

    assert.deepEqual(
      { size: joined.size, whole: whole.subarray(0, wholeRead).toString(), across: across.subarray(0, acrossRead).toString() },
      { size: 9, whole: 'a1\na2\nb1\n', across: 'a2\nb' },
    );
  } finally {
    await joined.close();
  }
});

// Some questions are asked of every open session every few seconds. The answer is worked out once while the transcript stands
// as it is, and anew when the last of its files has grown. A transcript that is gone gives no answer
test('whileUnchanged_Should_TellAsBefore_UntilTheTranscriptGrowsOrIsGone', async () => {
  const dir = tempDir('ccw-joined-');
  const [first, last] = [join(dir, 'first.jsonl'), join(dir, 'last.jsonl')];
  await writeFile(first, 'a1\n');
  await writeFile(last, 'b1\n');
  let asked = 0;
  const timesAsked = whileUnchanged(async () => ++asked);
  /** @type {import('../server/joined.js').TranscriptFile} */
  const file = { agent: 'codex', parts: [{ path: first, end: 3 }, { path: last, end: undefined }] };

  const standing = [await timesAsked(file), await timesAsked(file)];
  await appendFile(last, 'b2\n');
  const grown = await timesAsked(file);
  await unlink(last);

  assert.deepEqual({ standing, grown, gone: await timesAsked(file) }, { standing: [1, 1], grown: 2, gone: undefined });
});

/** A transcript of one file. @returns {Promise<import('../server/joined.js').TranscriptFile>} */
async function oneFile() {
  const path = join(tempDir('ccw-joined-'), 'first.jsonl');
  await writeFile(path, 'a1\n');
  return { agent: 'claude', parts: [{ path, end: undefined }] };
}

// Right after a start every page asks, and the viewer by itself does too: each had twenty long transcripts read for it alone
test('What is asked again while the answer is worked out is worked out once', async () => {
  const file = await oneFile();
  let asked = 0;
  const timesAsked = whileUnchanged(async () => {
    asked += 1;
    await delay(50);
    return asked;
  });

  assert.deepEqual(await Promise.all([timesAsked(file), timesAsked(file)]), [1, 1]);
});

test('What could not be answered is worked out anew, though the transcript stands as it was', async () => {
  const file = await oneFile();
  let asked = 0;
  const timesAsked = whileUnchanged(async () => {
    asked += 1;
    if (asked === 1) throw new Error('held by another program');
    return asked;
  });

  await assert.rejects(timesAsked(file), /held by another program/);

  assert.equal(await timesAsked(file), 2);
});
