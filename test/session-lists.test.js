import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { changeChecks, parseChecks } from '../public/model/checks.js';
import { createSessionLists } from '../server/session-lists.js';

/**
 * The green checks on messages.
 * @param {string} file
 */
const checksIn = (file) => createSessionLists(file, { what: 'checks', parse: parseChecks, apply: changeChecks, prefix: 'session:', startsOver: false });

test('Each session has a list of its own, and leaves nothing in the file once that is empty', async () => {
  const file = join(tempDir('session-lists-'), 'checks.json');
  const checks = checksIn(file);

  const changed = [await checks.change('s1', { action: 'check', id: 'a1' }), await checks.change('s1', { action: 'check', id: 'u2' }), await checks.change('s2', { action: 'check', id: 'a7' }), await checks.change('s2', { action: 'uncheck', id: 'a7' })];

  assert.deepEqual(
    { changed, listed: [await checksIn(file).list('s1'), await checksIn(file).list('s2')], file: JSON.parse(await readFile(file, 'utf8')) },
    { changed: [['a1'], ['a1', 'u2'], ['a7'], []], listed: [['a1', 'u2'], []], file: { 'session:s1': ['a1', 'u2'] } },
  );
});

// If the page were told an empty list, it would show nothing marked, and its user might think it lost. Refused, the page
// keeps what it has.
test('No list is told from a broken file', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const file = join(tempDir('session-lists-'), 'checks.json');
  await writeFile(file, '{"session:s1":["a1"');

  await assert.rejects(checksIn(file).list('s1'), /checks\.json/);
});
