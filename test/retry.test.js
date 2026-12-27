import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRetry } from '../public/view/retry.js';

/**
 * Something that came to nothing at 0 s, and does so again each time it is tried; when it was tried, s.
 * @param {import('node:test').TestContext} t @param {Parameters<typeof createRetry>[1]} [how]
 */
function failing(t, how) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // of the page it needs whether it is in sight, and whether the network is there; another one for each test
  const sight = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  Object.assign(globalThis, { window: new EventTarget(), document: sight });
  let seconds = 0;
  /** @type {number[]} */
  const triedAt = [];
  const retry = createRetry(() => {
    triedAt.push(seconds);
    retry.later();
  }, how);
  retry.later();
  /** @param {number} time */
  const untilAt = (time) => {
    while (seconds < time) {
      seconds += 1;
      t.mock.timers.tick(1000);
    }
  };
  /** @param {string} visibility */
  const becomes = (visibility) => {
    sight.visibilityState = visibility;
    sight.dispatchEvent(new Event('visibilitychange'));
  };
  return { retry, triedAt, untilAt, becomes };
}

test('What comes to nothing is tried again soon, and then ever more seldom, twice a minute in the end', (t) => {
  const { triedAt, untilAt } = failing(t);

  untilAt(130);

  assert.deepEqual(triedAt, [2, 6, 14, 30, 60, 90, 120]);
});

test('What whoever looks at the page waits for is tried as often as told, and out of sight as seldom as anything', (t) => {
  const { triedAt, untilAt, becomes } = failing(t, { inSightMs: 5000 });

  untilAt(23);
  becomes('hidden');
  untilAt(120);

  assert.deepEqual(triedAt, [2, 6, 11, 16, 21, 26, 56, 86, 116]);
});

/** @type {[string, (page: ReturnType<typeof failing>) => void][]} */
const reasons = [
  ['the page comes into sight', ({ becomes }) => becomes('visible')],
  ['the network is back', () => window.dispatchEvent(new Event('online'))],
  ['there is another reason to', ({ retry }) => retry.now()],
];
for (const [reason, comes] of reasons) {
  test(`It is tried at once when ${reason}, and the waits start over`, (t) => {
    const page = failing(t);
    page.becomes('hidden');
    page.untilAt(70);

    comes(page);
    page.untilAt(76);

    assert.deepEqual(page.triedAt, [2, 6, 14, 30, 60, 70, 72, 76]);
  });
}

test('The page put out of sight is no reason to try', (t) => {
  const { triedAt, untilAt, becomes } = failing(t);
  untilAt(10);

  becomes('hidden');

  assert.deepEqual(triedAt, [2, 6]);
});

test('Once it works, or is not needed, nothing is tried whatever comes; the next time it is tried soon again', (t) => {
  const { retry, triedAt, untilAt, becomes } = failing(t);
  untilAt(10);

  retry.stop();
  becomes('visible');
  window.dispatchEvent(new Event('online'));
  retry.now();
  untilAt(100);
  const stopped = [...triedAt];
  retry.later();
  untilAt(103);

  assert.deepEqual([stopped, triedAt], [[2, 6], [2, 6, 102]]);
});

// Whoever keeps something with the viewer has one, and most of them never wait
test('Of a page it needs nothing as long as nothing waits', () => {
  Reflect.deleteProperty(globalThis, 'document');
  Reflect.deleteProperty(globalThis, 'window');
  let tried = 0;
  const retry = createRetry(() => {
    tried += 1;
  });

  retry.now();
  retry.stop();

  assert.equal(tried, 0);
});

test('Told twice that it came to nothing, it is tried again once', (t) => {
  const { retry, triedAt, untilAt } = failing(t);

  retry.later();
  untilAt(6);

  assert.deepEqual(triedAt, [2, 6]);
});
