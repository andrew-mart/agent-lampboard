import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAttempts } from '../server/attempts.js';

// A page asks for the same again and again. While it cannot be had, something else is given in its place, and the log tells of
// the trouble once. It tells of it again if the same goes wrong after it went well
test('attempt_Should_GiveSomethingElse_AndTellOfEachTroubleOnce', async (t) => {
  const logged = t.mock.method(console, 'error', () => undefined);
  const attempt = createAttempts();
  const fails = async () => {
    throw new Error('the disk is gone');
  };

  const given = [];
  for (const ask of [fails, fails, async () => 'a title', fails]) given.push(await attempt('No title can be read', ask, 'no title'));
  given.push(await attempt('No folder can be read', fails, 'no folder'));

  assert.deepEqual(given, ['no title', 'no title', 'a title', 'no title', 'no folder']);
  assert.deepEqual(logged.mock.calls.map(({ arguments: [trouble, error] }) => [trouble, String(error)]), [
    ['No title can be read', 'Error: the disk is gone'],
    ['No title can be read', 'Error: the disk is gone'],
    ['No folder can be read', 'Error: the disk is gone'],
  ]);
});
