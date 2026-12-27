import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eachInItsOwnBrowser } from '../test-support/prompt-box.js';
import { createLeaving } from '../public/view/leaving.js';

eachInItsOwnBrowser();

test('Words that another tab took while this one asked for them are left to it', async () => {
  /** @type {import('../public/view/outbox.js').Locks} */
  const free = { inTurn: (_name, work) => work(), ifFree: (_name, work) => work() };
  /** @type {string[]} */
  const there = [];
  /** @type {string[]} */
  const here = [];
  void createLeaving('s1', free).during({ id: 'p1', text: 'Then commit' }, new Promise(() => undefined));
  const other = createLeaving('s1', free);
  const late = createLeaving('s1', {
    ...free,
    async ifFree(_name, work) {
      await other.takeLeft((words) => there.push(words));
      return work();
    },
  });

  await late.takeLeft((words) => here.push(words));

  assert.deepEqual([there, here], [['Then commit'], []]);
});
