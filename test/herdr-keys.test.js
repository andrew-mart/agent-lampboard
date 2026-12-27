import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasKey, withKeysOfHerdr } from '../test-support/herdr-keys.js';

// Each as herdr 0.9.1 and 0.9.3 answered it
test('What stands in herdr\'s place in a test has the keys that herdr has', () => {
  const taken = ['enter', 'esc', 'tab', 'space', 'backspace', 'up', 'f12', '1', 's', '?', '+', 'ctrl+c', 'ctrl+/', 'ctrl+]', 'shift+left', 'alt+m'];
  const refused = ['delete', 'insert', 'home', 'end', 'pageup', 'pagedown', 'pgup', 'del', 'ctrl+delete', 'shift+home', 'ctrl-c', '^c', ' ', 'ab', ''];

  assert.deepEqual([taken.filter((key) => !hasKey(key)), refused.filter(hasKey)], [[], []]);
});

test('A key that herdr has not is refused in a test with all that goes with it', async () => {
  /** @type {string[]} */
  const came = [];
  const run = withKeysOfHerdr(async (args) => {
    came.push(args.join(' '));
    return { ok: true, json: undefined, text: '' };
  });

  const replies = [await run(['pane', 'send-keys', 'w1:p1', 'up', 'delete', 'up']), await run(['pane', 'send-keys', 'w1:p1', 'up']), await run(['pane', 'send-text', 'w1:p1', 'delete'])];

  assert.deepEqual([replies.map(({ ok }) => ok), came], [[false, true, true], ['pane send-keys w1:p1 up', 'pane send-text w1:p1 delete']]);
});
