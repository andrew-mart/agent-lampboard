import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { lockForReading, lockForReplacing } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { parseOutcome } from '../public/model/composer.js';
import { createToldOnce } from '../server/told-once.js';

/** @typedef {import('../public/model/composer.js').SendOutcome} SendOutcome */

/** @type {SendOutcome} */
const ok = { ok: true, pane: 'w1:p1' };
/** @type {SendOutcome} */
const refused = { ok: false, error: 'offline' };

/** The prompts sent, in a file of the test's. Each call of open is a viewer started on it. */
function promptsSent({ limit = 10 } = {}) {
  const file = join(tempDir('told-once-'), 'prompts-sent.json');
  /** What was typed into the terminal. @type {string[]} */
  const typed = [];
  return {
    file,
    typed,
    open: () => createToldOnce(file, { what: 'prompts sent', outcomeOf: parseOutcome, limit, startsOver: true }),
    /** @param {string} text @param {SendOutcome} [outcome] */
    sending: (text, outcome = ok) => async () => {
      typed.push(text);
      await new Promise((done) => setTimeout(done, 5));
      return outcome;
    },
  };
}

// A prompt sent again under the id it went by — its reply lost on the way, or two tabs sending what one waited with —
// is typed once: the reply it had comes back, and one asked for while it is being sent waits for it. One refused goes
// again — nothing was typed; another id, or another session's, is another prompt; the oldest are let go past the limit
test('A prompt is typed once under its id, and again once refused', async () => {
  const { typed, open, sending } = promptsSent({ limit: 2 });
  const sent = open();

  const [first, meanwhile] = await Promise.all([sent.once('s1', 'p1', sending('Go on')), sent.once('s1', 'p1', sending('Go on'))]);
  const again = await sent.once('s1', 'p1', sending('Go on'));
  const notTyped = await sent.once('s1', 'p2', sending('Check it', refused));
  const typedOnceBack = await sent.once('s1', 'p2', sending('Check it'));
  const elsewhere = await sent.once('s2', 'p1', sending('Elsewhere'));
  await sent.once('s1', 'p3', sending('Third'));
  const letGo = await sent.once('s1', 'p1', sending('Go on'));

  assert.deepEqual(
    { replies: [first, meanwhile, again, notTyped, typedOnceBack, elsewhere, letGo], typed },
    {
      replies: [ok, ok, ok, refused, ok, ok, ok],
      typed: ['Go on', 'Check it', 'Check it', 'Elsewhere', 'Third', 'Go on'],
    },
  );
});

test('A prompt typed before the viewer was started anew is not typed again, but one refused then is', async () => {
  const { typed, open, sending } = promptsSent();
  const before = open();
  await before.once('s1', 'p1', sending('Go on'));
  await before.once('s1', 'p2', sending('Check it', refused));

  const after = open();
  const replies = [await after.once('s1', 'p1', sending('Go on')), await after.once('s1', 'p2', sending('Check it'))];

  assert.deepEqual([replies, typed], [[ok, ok], ['Go on', 'Check it', 'Check it']]);
});

// The terminal is slow to take it. Those kept are the ones that were typed
test('A prompt being typed is known by its id however many come after it', async () => {
  const { typed, open, sending } = promptsSent({ limit: 2 });
  const sent = open();
  /** @type {(outcome: SendOutcome) => void} */
  let isTaken = () => undefined;
  const slow = sent.once('s1', 'p1', () => new Promise((done) => (isTaken = done)));
  for (const id of ['p2', 'p3', 'p4']) await sent.once('s1', id, sending(id));

  const again = sent.once('s1', 'p1', sending('Go on'));
  isTaken(ok);

  assert.deepEqual([await slow, await again, typed], [ok, ok, ['p2', 'p3', 'p4']]);
});

// Whether it was typed nobody knows then. Rather twice than never
test('A prompt that the viewer was stopped in the middle of is typed by the next one', async () => {
  const { typed, open, sending } = promptsSent();
  void open().once('s1', 'p1', () => new Promise(() => undefined));

  await open().once('s1', 'p1', sending('Go on'));

  assert.deepEqual(typed, ['Go on']);
});

// Another program may hold the file, as on Windows, or the disk is full
test('A prompt goes though its id cannot be written down, and is typed once as long as the viewer runs', async (t) => {
  const told = t.mock.method(console, 'error', () => undefined);
  for (const lock of [lockForReading, lockForReplacing]) {
    const { file, typed, open, sending } = promptsSent();
    const sent = open();
    lock(t, file);

    const replies = [await sent.once('s1', 'p1', sending('Go on')), await sent.once('s1', 'p1', sending('Go on'))];

    assert.deepEqual([replies, typed], [[ok, ok], ['Go on']]);
  }
  assert.deepEqual(told.mock.calls.map((call) => /Cannot (read|write) the prompts sent/.exec(String(call.arguments[0]))?.[1]), ['read', 'write']);
});

// Its disk was full for a moment: the page tells it again under the same id, and it is made then
test('What fails under an id is let go of, and done when it is told again', async () => {
  const changes = promptsSent().open();
  /** @type {(() => Promise<SendOutcome>)[]} */
  const ways = [
    async () => {
      throw new Error('No space left');
    },
    async () => ok,
  ];
  const tell = () => changes.once('s1', 'c1', () => ways.shift()?.() ?? Promise.reject(new Error('Done twice')));

  await assert.rejects(tell, /No space left/);

  assert.deepEqual([await tell(), await tell()], [ok, ok]);
});
