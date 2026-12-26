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

// Something hangs at the place: work that has patience for so long alone is done all the same, and the next is not held up either
test('Work with patience for so long begins though the work before it goes on, and later work waits for it', async () => {
  const turns = createTurnsByPlace();
  /** @type {string[]} */
  const done = [];
  void turns.take('bed', () => new Promise(() => undefined));

  const impatient = turns.take('bed', async () => {
    await delay(5);
    done.push('impatient');
  }, 5);
  await turns.take('bed', async () => void done.push('later'));
  await impatient;

  assert.deepEqual(done, ['impatient', 'later']);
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
