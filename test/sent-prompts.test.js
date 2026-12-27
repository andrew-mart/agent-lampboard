import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookFor, nothingSent, withoutGivenBack } from '../public/model/sent-prompts.js';

/** The feed: its prompts, by their ids. @param {Record<string, string>} prompts */
const feedOf = (prompts) => Object.entries(prompts).map(([id, text]) => ({ id, text }));
/** What is left of prompts sent after one with this id. @param {[text: string, lastInFeed: string | undefined][]} sent @param {Record<string, string>} feed */
const leftOf = (sent, feed) => {
  const unwritten = sent.map(([text, lastInFeed]) => ({ text, lastInFeed }));
  return lookFor({ ...nothingSent, unwritten }, feedOf(feed)).unwritten.map(({ text }) => text);
};

/** @type {[what: string, sent: [string, string | undefined][], feed: Record<string, string>, left: string[]][]} */
const looks = [
  ['one written down after its place is found', [['Go on', 'u1']], { u1: 'Question', u2: 'Go on' }, []],
  ['the same words before its place are another prompt', [['Go on', 'u1']], { u1: 'Go on' }, ['Go on']],
  ['spaces, line breaks and one after a "!" are as the terminal has them', [['Check the  limits\nagain ', 'u1'], ['!git status', 'u1']], { u1: 'Question', u2: 'Check the limits again', u3: '! git status' }, []],
  ['a \\ in a tag of a pasted text that it speaks of may be gone', [['Why <\\pasted_content>?', 'u1'], ['Then commit', 'u1']], { u1: 'Question', u2: 'Why <pasted_content>?' }, ['Then commit']],
  ['what nobody sees is not written down, and a letter and its accent are one there', [['Wa\u00adter\u200b the cafe\u0301', 'u1'], ['Then commit', 'u1']], { u1: 'Question', u2: 'Water the caf\u00e9' }, ['Then commit']],
  ['of the same words sent twice one is found, the other one waited for', [['Go on', 'u1'], ['Go on', 'u1']], { u1: 'Question', u2: 'Go on' }, ['Go on']],
  ['another prompt written in their place lets all go: edited in the terminal, one does not come as it was sent', [['Check', 'u1'], ['Then commit', 'u1']], { u1: 'Question', u2: 'Check it all' }, []],
  ['but one that was sent too does not', [['Check', 'u1'], ['Then commit', 'u1']], { u1: 'Question', u2: 'Then commit' }, ['Check']],
  ['one sent before anything was written down', [['Go on', undefined], ['Then commit', undefined]], { u1: 'Go on' }, ['Then commit']],
  ['a feed that does not go back to its place comes after it as a whole', [['Go on', 'u1']], { u7: 'Then commit', u8: 'Go on' }, []],
];
for (const [what, sent, feed, left] of looks) {
  test(`A prompt sent, looked for in the feed: ${what}`, () => {
    assert.deepEqual(leftOf(sent, feed), left);
  });
}

test('What was found stays found as the feed is laid out anew: it is neither taken for a later prompt of the same words nor for one in its place', () => {
  const feed = feedOf({ u1: 'Question', u2: 'Go on' });
  const found = lookFor({ ...nothingSent, unwritten: [{ text: 'Go on', lastInFeed: 'u1' }] }, feed);
  const unwritten = [{ text: 'Go on', lastInFeed: 'u1' }, { text: 'Then commit', lastInFeed: 'u1' }];

  assert.deepEqual(lookFor({ ...found, unwritten }, feed).unwritten, unwritten);
});

test('Of the prompts sent those that the agent gave back are waited for no more, several at once from its queue', () => {
  const unwritten = ['Run the tests', 'Then  commit\nit', 'And push', 'Why <\\pasted_content>?'].map((text) => ({ text, lastInFeed: 'u1' }));
  const sent = { ...nothingSent, unwritten };

  const left = ['Then commit it', 'Run the tests\n\nThen commit\n\n  it', 'And push\n\nWhy <pasted_content>?', 'Something else'].map((words) => withoutGivenBack(sent, words).unwritten.map(({ text }) => text));

  const [run, commit, push, why] = unwritten.map(({ text }) => text);
  assert.deepEqual(left, [[run, push, why], [push, why], [run, commit], [run, commit, push, why]]);
});
