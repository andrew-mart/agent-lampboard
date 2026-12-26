import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from '../public/view/read-file.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

/** What is read of a file the viewer answers so. @param {unknown} answer @param {number} [status] */
async function readOf(answer, status) {
  const viewer = createViewerByHand();
  const reading = readFile('/home/ann/shop/limits.ts');
  await viewer.next('GET /api/file').answer(answer, status);
  return reading;
}

test('A file is read with the version it had, to be saved over', async () => {
  const read = await readOf({ ok: true, path: '/home/ann/shop/limits.ts', content: 'export const perHour = 900;\n', version: 'v1' });

  assert.deepEqual(read, { ok: true, text: 'export const perHour = 900;\n', version: 'v1' });
});

test('A file that was not read says why, and that a folder is there in its place', async () => {
  const reasons = ['not-found', 'too-large', 'binary', 'not-a-file', 'not-absolute', 'a reason of a later viewer'];

  const reads = await Promise.all(reasons.map((error) => readOf({ ok: false, error, content: 'not to be taken', version: 'v1' }, 400)));

  assert.deepEqual(reads.map((read) => (read.ok ? 'read' : read.message)), [
    'File not found: it was deleted, renamed, or the path is not exact.',
    'The file is larger than 20 MB and is not shown.',
    'This is not a text file.',
    'This is a folder, not a file.',
    'The path is not absolute — it is unclear which folder it is relative to.',
    'Could not get the file from the viewer.',
  ]);
  assert.deepEqual(reads.map((read) => !read.ok && read.isFolder), [false, false, false, true, false, false]);
});

test('A file the viewer did not answer about is not taken for an empty one', async () => {
  const viewer = createViewerByHand();
  const reading = readFile('/home/ann/shop/limits.ts');

  await viewer.next('GET /api/file').fail();

  assert.deepEqual(await reading, { ok: false, message: 'Could not get the file from the viewer.', isFolder: false });
});
