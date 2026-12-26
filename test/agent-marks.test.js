import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { agentMark } from '../public/view/agent-marks.js';

// Opened over plain http from another device, a page has no crypto.randomUUID: a list with this mark in it was not drawn
test('The mark of Claude running GPT is drawn over plain http too, the middle cut out of each by a mask of its own', (t) => {
  const { document } = new JSDOM('').window;
  Object.assign(globalThis, { document });
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined });
  t.after(() => Reflect.deleteProperty(crypto, 'randomUUID'));

  const marks = [agentMark('claude-gpt'), agentMark('claude-gpt')];

  const masks = marks.map((mark) => mark.querySelector('mask')?.id);
  assert.equal(new Set(masks).size, 2);
  assert.deepEqual(marks.map((mark) => mark.querySelector('[mask]')?.getAttribute('mask')), masks.map((id) => `url(#${id})`));
});
