import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createTurnsByPlace } from '../server/turns.js';

test('Work at a place waits for all that was asked for there before it, and for nothing elsewhere', async () => {
  const turns = createTurnsByPlace();
  /** @type {string[]} */
  const done = [];
  /** @param {string} what */
  const piece = (what) => async () => void done.push(what);
  /** @type {() => void} */
  let finishSecond = () => undefined;
  const heldUp = new Promise((resolve) => (finishSecond = () => resolve(undefined)));

  const first = turns.take('bed', piece('first'));
  const second = turns.take('bed', () => heldUp.then(piece('second')));
  await first;
  const third = turns.take('bed', piece('third'));
  await turns.take('shed', piece('in the shed'));
  finishSecond();
  await Promise.all([second, third]);

  assert.deepEqual(done, ['first', 'in the shed', 'second', 'third']);
});

test('Work that fails tells whoever asked for it, and the next goes on', async () => {
  const turns = createTurnsByPlace();

  const failing = turns.take('bed', async () => {
    throw new Error('no water');
  });
  const next = turns.take('bed', async () => 'watered');

  await assert.rejects(failing, /no water/);
  assert.equal(await next, 'watered');
});

// Something goes on and on at the place, and more waits behind it: work that has patience for so long alone does not begin beside it
test('Work with patience for so long has all that is ahead of it give up then, and begins once that is over', async () => {
  const turns = createTurnsByPlace();
  /** @type {string[]} */
  const done = [];
  /** @param {string} what @returns {(signal: AbortSignal) => Promise<void>} */
  const untilToldToGiveUp = (what) => async (signal) => {
    while (!signal.aborted) await delay(1);
    done.push(what);
  };

  const all = [
    turns.take('bed', untilToldToGiveUp('first')),
    turns.take('bed', untilToldToGiveUp('second')),
    turns.take('bed', async () => void done.push('impatient'), 5),
    turns.take('bed', async (signal) => void done.push(signal.aborted ? 'given up' : 'later')),
  ];
  await Promise.all(all);

  assert.deepEqual(done, ['first', 'second', 'impatient', 'later']);
});

// Whoever looks at a place while work goes on there may see it half done
test('A watch tells whether any work was under way at its place since, over by now or not', async () => {
  const turns = createTurnsByPlace();
  await turns.take('bed', async () => undefined);

  const atRest = turns.watch('bed');
  const before = atRest();
  const work = turns.take('bed', async () => undefined);
  const during = turns.watch('bed');
  await work;

  assert.deepEqual({ before, since: atRest(), during: during(), after: turns.watch('bed')(), elsewhere: turns.watch('shed')() }, { before: false, since: true, during: true, after: false, elsewhere: false });
});
