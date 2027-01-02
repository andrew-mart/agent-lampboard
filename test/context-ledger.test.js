// What an agent's context consists of, each piece with its tokens (server/context-ledger.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepLedger } from '../server/context-ledger.js';

/** @typedef {import('../server/context-ledger.js').ContextEvent} ContextEvent */

/** @param {import('../server/context-ledger.js').Piece['kind']} kind @param {string} name @param {number} weight */
const piece = (kind, name, weight) => ({ kind, name, weight });
/** An answer of the model's. @param {string} id @param {number} input @param {Partial<Extract<ContextEvent, { type: 'answer' }>>} [more] @returns {ContextEvent} */
const answer = (id, input, more = {}) => ({ type: 'answer', id, model: 'opus', input, output: 0, thinking: 0, cached: 0, pieces: [], ...more });
/** What the context holds: each piece's name with its tokens. @param {readonly ContextEvent[]} events */
const held = (events) => Object.fromEntries(keepLedger(events).pieces.map(({ name, tokens }) => [name, tokens]));

test('The first request is shared out among its pieces by what they weigh, to the very number that the API counted', () => {
  assert.deepEqual(
    held([
      { type: 'start', pieces: [piece('system', 'System prompt', 100), piece('tools', 'Bash', 100)] },
      { type: 'added', pieces: [piece('rules', 'CLAUDE.md', 200)] },
      answer('a1', 800),
    ]),
    { 'System prompt': 200, Bash: 200, 'CLAUDE.md': 400 },
  );
});

test('What came between two answers takes as many tokens as the request grew by, and an answer as many as the API says, its thinking apart', () => {
  assert.deepEqual(
    held([
      { type: 'start', pieces: [piece('system', 'System prompt', 100)] },
      answer('a1', 100, { output: 50, thinking: 30, pieces: [piece('thinking', 'Thinking', 1), piece('answers', 'I look', 10), piece('calls', 'Read', 10)] }),
      { type: 'added', pieces: [piece('output', 'a.js', 100), piece('output', 'b.js', 300)] },
      answer('a2', 950),
    ]),
    { 'System prompt': 100, Thinking: 30, 'I look': 10, Read: 10, 'a.js': 200, 'b.js': 600 },
  );
});

test('An answer written down in several records counts once, though the output of a tool came between them', () => {
  const { pieces } = keepLedger([
    { type: 'start', pieces: [piece('system', 'System prompt', 100)] },
    answer('a1', 100, { output: 8, pieces: [piece('calls', 'Read a.js', 10)] }),
    { type: 'added', pieces: [piece('output', 'a.js', 10)] },
    answer('a1', 100, { output: 40, pieces: [piece('calls', 'Read b.js', 10)] }),
    { type: 'added', pieces: [piece('output', 'b.js', 10)] },
    answer('a2', 340),
  ]);

  assert.deepEqual(pieces.map(({ name, tokens }) => `${name} ${tokens}`), ['System prompt 100', 'Read a.js 20', 'Read b.js 20', 'a.js 100', 'b.js 100']);
});

test('What was compacted is gone from the context, but for the messages kept, and the next request is shared out anew', () => {
  assert.deepEqual(
    held([
      { type: 'start', pieces: [piece('system', 'System prompt', 100)] },
      { type: 'added', pieces: [{ ...piece('prompts', 'Fix it', 100), entry: 'p1' }, { ...piece('output', 'a.js', 700), entry: 'r1' }] },
      answer('a1', 900),
      { type: 'compacted', keeps: new Set(['p1']) },
      { type: 'added', pieces: [piece('summary', 'Summary', 300)] },
      answer('a2', 500),
    ]),
    { 'System prompt': 100, 'Fix it': 100, Summary: 300 },
  );
});

test('When a request grew by less than what came, the thinking before is gone from it first, and then what tools gave, the earliest first', () => {
  const before = /** @type {const} */ ([
    { type: 'start', pieces: [piece('system', 'System prompt', 100)] },
    { type: 'added', pieces: [piece('output', 'a.js', 100), piece('output', 'b.js', 100)] },
    answer('a1', 300, { output: 50, thinking: 40, pieces: [piece('thinking', 'Thinking', 40), piece('answers', 'Done', 10)] }),
    { type: 'added', pieces: [piece('prompts', 'Go on', 20)] },
  ]);

  assert.deepEqual(
    [held([...before, answer('a2', 330)]), held([...before, answer('a2', 210)])],
    [
      { 'System prompt': 100, 'a.js': 100, 'b.js': 100, Done: 10, 'Go on': 20 },
      { 'System prompt': 100, 'b.js': 80, Done: 10, 'Go on': 20 },
    ],
  );
});

test('What the transcript does not tell of is told as such: the request grew, and nothing came, or far less than that', () => {
  const start = /** @type {const} */ ({ type: 'start', pieces: [piece('system', 'System prompt', 1000)] });

  assert.deepEqual(
    [held([start, answer('a1', 1000), answer('a2', 1400)]), held([start, answer('a1', 1000), { type: 'added', pieces: [piece('prompts', 'Go on', 20)] }, answer('a2', 3000)])],
    [
      { 'System prompt': 1000, 'Not written down': 400 },
      { 'System prompt': 1000, 'Go on': 20, 'Not written down': 1980 },
    ],
  );
});

test('Another model counts the same texts by tokens of its own, and so they are shared out anew', () => {
  assert.deepEqual(
    held([
      { type: 'start', pieces: [piece('system', 'System prompt', 100)] },
      { type: 'added', pieces: [piece('output', 'a.js', 300)] },
      answer('a1', 400),
      answer('a2', 200, { model: 'haiku' }),
    ]),
    { 'System prompt': 50, 'a.js': 150 },
  );
});
