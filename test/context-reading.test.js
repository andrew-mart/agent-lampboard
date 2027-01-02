// What the context of a session consists of, read from its transcript (server/context-reading.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { createContextReading } from '../server/context-reading.js';

const at = (/** @type {number} */ second) => `2026-03-01T10:00:${String(second).padStart(2, '0')}.000Z`;
/** @param {string} uuid @param {string | null} parentUuid @param {number} second @param {string} content */
const prompt = (uuid, parentUuid, second, content) => ({ type: 'user', uuid, parentUuid, timestamp: at(second), message: { role: 'user', content } });
/** @param {string} uuid @param {string} parentUuid @param {number} second @param {number} input @param {readonly unknown[]} content */
const answer = (uuid, parentUuid, second, input, content) => ({ type: 'assistant', uuid, parentUuid, timestamp: at(second), message: { id: `msg-${uuid}`, model: 'claude-opus-5-6', content, usage: { input_tokens: input, output_tokens: 10 } } });
/** @param {readonly unknown[]} records */
const lines = (records) => records.map((record) => `${JSON.stringify(record)}\n`).join('');

/** A session with this transcript, and its reading. @param {readonly unknown[]} records @param {{ rewoundFrom?: string, agent?: 'claude' | 'codex' }} [how] */
async function readingOf(records, { rewoundFrom, agent = 'claude' } = {}) {
  const path = join(tempDir('context-'), 's1.jsonl');
  await writeFile(path, lines(records));
  const reading = createContextReading({ find: async (session) => (session === 's1' ? { agent, parts: [{ path, end: undefined }] } : undefined), rewoundFrom: async () => rewoundFrom, codexHome: '/codex' });
  const held = async () => (await reading.of('s1'))?.pieces.map(({ name, tokens }) => `${name} ${tokens}`);
  /** The text of each piece, as it is read for somebody who unfolds it. */
  const texts = async () => Promise.all(((await reading.of('s1'))?.pieces ?? []).map(({ source }) => source && reading.textAt('s1', source)));
  return { path, reading, held, texts };
}

const readsFile = [
  prompt('p1', null, 1, 'Fix the cart'),
  answer('a1', 'p1', 2, 100, [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/shop/a.js' } }]),
  { type: 'user', uuid: 'r1', parentUuid: 'a1', timestamp: at(3), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'let cart;' }] } },
  answer('a2', 'r1', 4, 310, [{ type: 'text', text: 'Fixed.' }]),
];

test("A session's context is read from its transcript, and on from where the last look got to", async () => {
  const { path, held } = await readingOf(readsFile);
  const before = await held();
  await appendFile(path, lines([prompt('p2', 'a2', 5, 'Thanks'), answer('a3', 'p2', 6, 330, [{ type: 'text', text: 'Any time.' }])]));

  assert.deepEqual([before, await held()], [['Fix the cart 100', '/shop/a.js 10', '/shop/a.js 200'], ['Fix the cart 100', '/shop/a.js 10', '/shop/a.js 200', 'Fixed. 10', 'Thanks 10']]);
});

test('What was rewound counts no more: by the prompt sent from beside it, or as the page tells of a rewind that the transcript does not yet', async () => {
  const further = [...readsFile, prompt('p2', 'a2', 5, 'And that'), answer('a3', 'p2', 6, 400, [{ type: 'text', text: 'That too.' }])];
  const again = [...further, prompt('p3', 'a2', 7, 'Leave it'), answer('a4', 'p3', 8, 340, [{ type: 'text', text: 'Left.' }])];

  assert.deepEqual([await (await readingOf(again)).held(), await (await readingOf(further, { rewoundFrom: 'p2' })).held()], [['Fix the cart 100', '/shop/a.js 10', '/shop/a.js 200', 'Fixed. 10', 'Leave it 20'], ['Fix the cart 100', '/shop/a.js 10', '/shop/a.js 200']]);
});

test('What goes with a later record has its text all the same: the system prompt and the tools of Claude Code, what Codex wrote and called', async () => {
  const shape = { type: 'api-request-shape', shapeHash: 'h1', shape: { system: [{ type: 'text', text: 'You are an agent.' }], tools: [{ name: 'Bash', description: 'Runs.', input_schema: {} }] } };
  const ofClaude = await readingOf([shape, prompt('p1', null, 1, 'Fix the cart'), { type: 'api-request', shapeHash: 'h1' }, answer('a1', 'p1', 2, 100, [{ type: 'text', text: 'Fixed.' }])]);
  /** @param {string} type @param {Record<string, unknown>} payload */
  const record = (type, payload) => ({ timestamp: at(1), type, payload });
  const usage = (/** @type {number} */ input) => record('token_usage_record', { response_id: `r${input}`, model: 'gpt-6.3-astra', usage: { input_tokens: input, output_tokens: 40 } });
  const ofCodex = await readingOf(
    [
      record('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Fix it' }] }),
      record('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'I look.' }] }),
      record('response_item', { type: 'custom_tool_call', call_id: 'c1', name: 'exec', input: 'tools.exec_command({ cmd: "ls" })' }),
      usage(100),
      record('response_item', { type: 'custom_tool_call_output', call_id: 'c1', output: 'a.js' }),
      usage(200),
    ],
    { agent: 'codex' },
  );

  assert.deepEqual(await ofClaude.texts(), ['You are an agent.', '{"name":"Bash","description":"Runs.","input_schema":{}}', 'Fix the cart']);
  assert.deepEqual(await ofCodex.texts(), ['Fix it', 'I look.', 'tools.exec_command({ cmd: "ls" })', 'a.js']);
});

test('Each piece tells when it came and where it is in the feed, and its text is there to be read as the model got it', async () => {
  const { reading } = await readingOf(readsFile);
  const read = (await reading.of('s1'))?.pieces.at(-1);
  const text = read?.source === undefined ? undefined : await reading.textAt('s1', read.source);

  assert.deepEqual({ name: read?.name, at: read?.at, place: read?.place, text, ofNoSession: await reading.of('s2'), ofNoPiece: await reading.textAt('s1', { line: 7, part: 0 }) }, { name: '/shop/a.js', at: Date.parse(at(3)), place: 'call:t1', text: 'let cart;', ofNoSession: undefined, ofNoPiece: undefined });
});
