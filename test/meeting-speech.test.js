// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meetingSpeech } from '../server/meeting-speech.js';

test('Voice publishes partials and starts work within a long unbroken turn; late confirmation is not another question', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lines = /** @type {string[]} */ ([]);
  const draft = /** @type {string[]} */ ([]);
  const speech = meetingSpeech((text, final) => (final ? lines : draft).push(text));
  for (let n = 0; n < 20; n++) {
    speech.add(' word' + n);
    t.mock.timers.tick(400);
  }
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? '', /word0 word1/);
  assert.match(draft[1] ?? '', /word0 word1/);
  speech.add(' Next');
  speech.add(' question');
  speech.add(' ?');
  t.mock.timers.tick(1050);
  assert.equal(lines[1], 'Next question?');
  speech.finish(Array.from({ length: 20 }, (_, i) => 'word' + i).join(' ') + ' Next question?');
  assert.equal(lines.length, 2);
  speech.add(' Late');
  speech.stop();
  t.mock.timers.tick(9000);
  assert.equal(lines.length, 2);
});

test('Delayed punctuation does not leak into the next topic', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lines = /** @type {string[]} */ ([]);
  const speech = meetingSpeech((text, final) => {
    if (final) lines.push(text);
  });
  speech.add('How long');
  t.mock.timers.tick(1001);
  speech.add(' ?');
  speech.add(' Allow thirty');
  speech.finish('How long? Allow thirty.');
  assert.deepEqual(lines, ['How long', 'Allow thirty.']);
});
