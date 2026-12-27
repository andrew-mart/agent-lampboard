import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionRelay } from '../public/view/session-relay.js';

// What a session's feed tells goes to what shows it now; what shows it next is told all of it again first — its details,
// its status, its prompts since the feed last started over, those of the earlier entries it opened without — then what
// comes; nothing goes to what showed it before
test('sessionRelay_Should_TellWhatShowsSessionNow_AllOfItAgainFirst', () => {
  const relay = createSessionRelay();
  /** @type {string[]} */
  const heard = [];
  /** @param {string} name */
  const target = (name) => ({
    onMeta: (/** @type {Record<string, unknown>} */ meta) => void heard.push(`${name} meta ${JSON.stringify(meta)}`),
    onStatus: (/** @type {string} */ status) => void heard.push(`${name} status ${status}`),
    onPrompt: (/** @type {{ id: string }} */ prompt) => void heard.push(`${name} prompt ${prompt.id}`),
    onEarlierPrompts: (/** @type {readonly { id: string }[]} */ prompts) => void heard.push(`${name} earlier ${prompts.map((one) => one.id).join(' ')}`),
    onReset: () => void heard.push(`${name} reset`),
  });
  const prompt = (/** @type {string} */ id) => ({ id, kind: /** @type {const} */ ('prompt'), label: id, at: '' });

  relay.attach(target('first'));
  relay.listener.onPrompt(prompt('p1'));
  relay.listener.onReset();
  relay.listener.onPrompt(prompt('p2'));
  relay.listener.onEarlierPrompts([prompt('p0'), prompt('p1')]);
  relay.listener.onMeta({ title: 'Shop' });
  relay.listener.onStatus('idle');
  relay.attach(target('second'));
  relay.listener.onPrompt(prompt('p3'));

  assert.deepEqual(heard, [
    'first reset',
    'first meta {}',
    'first status connecting',
    'first prompt p1',
    'first reset',
    'first prompt p2',
    'first earlier p0 p1',
    'first meta {"title":"Shop"}',
    'first status idle',
    'second reset',
    'second meta {"title":"Shop"}',
    'second status idle',
    'second prompt p2',
    'second earlier p0 p1',
    'second prompt p3',
  ]);
});
