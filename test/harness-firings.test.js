// When the rules, the skills, the MCP servers and the hooks of a session were used (server/harness-firings.js), by its transcript.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { createContextReading } from '../server/context-reading.js';
import { firingsOf } from '../server/harness-firings.js';

/** The firings that the records of a Claude Code transcript tell of, in short. @param {...Record<string, unknown>} records */
async function firingsIn(...records) {
  const path = join(tempDir('firings-'), 's1.jsonl');
  const chained = records.map((record, at) => ({ uuid: `e${at}`, parentUuid: at === 0 ? null : `e${at - 1}`, timestamp: new Date(at * 1000).toISOString(), ...record }));
  await writeFile(path, chained.map((record) => `${JSON.stringify(record)}\n`).join(''));
  const reading = createContextReading({ find: async () => ({ agent: 'claude', parts: [{ path, end: undefined }] }), rewoundFrom: async () => undefined, codexHome: '/codex' });
  const read = await reading.of('s1');
  return read === undefined ? [] : firingsOf(read);
}
/** @param {readonly unknown[]} content @param {number} input */
const answer = (content, input) => ({ type: 'assistant', message: { id: `msg-${input}`, model: 'claude-opus-5-6', content, usage: { input_tokens: input, output_tokens: 10 } } });
/** @param {string} id @param {string} name @param {Record<string, unknown>} input */
const call = (id, name, input) => ({ type: 'tool_use', id, name, input });
/** @param {string} id @param {string} content @param {boolean} [isError] */
const result = (id, content, isError = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
/** @param {Record<string, unknown>} attachment @param {string} [rendered] */
const attached = (attachment, rendered) => ({ type: 'attachment', attachment, ...(rendered === undefined ? {} : { rendered: [{ content: rendered }] }) });
const prompt = { type: 'user', message: { role: 'user', content: 'Fix it' } };

test('The rules that came with the start, those of a folder as a file in it was read, and those read again since are told with what brought them', async () => {
  const firings = await firingsIn(
    prompt,
    attached({ type: 'instructions', files: [{ path: '/shop/CLAUDE.md', type: 'Project', content: 'Use tabs.' }] }, 'Shown below.\n\nUse tabs.'),
    answer([call('t1', 'Read', { file_path: '/shop/api/a.js' })], 100),
    result('t1', 'let a;'),
    attached({ type: 'nested_memory', path: '/shop/api/CLAUDE.md', content: { content: 'Api rules.' } }, 'Contents of /shop/api/CLAUDE.md:\n\nApi rules.'),
    answer([{ type: 'text', text: 'Done' }], 200),
    { type: 'system', subtype: 'compact_boundary', compactMetadata: {} },
    attached({ type: 'instructions', files: [{ path: '/shop/CLAUDE.md', type: 'Project', content: 'Use tabs.' }] }, 'Use tabs.'),
    answer([], 50),
    attached({ type: 'instructions', changed: true, reason: 'session_start', files: [{ path: '/shop/CLAUDE.md', type: 'Project', content: 'Use spaces.' }] }, 'Use spaces.'),
    attached({ type: 'instructions', changed: true, reason: 'hooks_invalidate', files: [{ path: '/shop/CLAUDE.md', type: 'Project', content: 'Use both.' }] }, 'Use both.'),
    answer([], 90),
  );

  assert.deepEqual(firings.map(({ of, key, why, at, place }) => [of, key, why, at, place]), [
    ['rules', 'rules:/shop/CLAUDE.md', 'start', 1000, undefined],
    ['rules', 'rules:/shop/api/CLAUDE.md', '/shop/api/a.js', 4000, 'call:t1'],
    ['rules', 'rules:/shop/CLAUDE.md', 'compaction', 7000, undefined],
    ['rules', 'rules:/shop/CLAUDE.md', 'resume', 9000, undefined],
    ['rules', 'rules:/shop/CLAUDE.md', 'change', 10_000, undefined],
  ]);
});

test('A skill opened is told once, by the agent or by its user, and again as its text outlives a compaction; the list of skills is no use of them', async () => {
  const firings = await firingsIn(
    prompt,
    attached({ type: 'skill_listing', names: ['tidy'], content: '- tidy: Cleans.' }, '- tidy: Cleans.'),
    answer([call('t1', 'Skill', { skill: 'tidy' })], 100),
    result('t1', 'Launching skill: tidy'),
    { type: 'user', isMeta: true, sourceToolUseID: 't1', message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /s/tidy\n\nTidy.' }] } },
    { type: 'user', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /s/ship\n\nShip.' }] } },
    answer([], 300),
    { type: 'system', subtype: 'compact_boundary', compactMetadata: {} },
    attached({ type: 'invoked_skills', skills: [{ name: 'tidy', path: 'userSettings:tidy', content: 'Tidy.' }] }, 'Opened before: Tidy.'),
    answer([], 50),
  );

  assert.deepEqual(firings.map(({ of, key, why, place }) => [of, key, why, place]), [['skill', 'skill:tidy', 'agent', 'call:t1'], ['skill', 'skill:ship', 'user', 'entry:e5'], ['skill', 'skill:tidy', 'compaction', undefined]]);
  assert.ok((firings[0]?.tokens ?? 0) > 0);
});

test('A call to an MCP server is told with its tool, how long it took and whether it failed', async () => {
  const firings = await firingsIn(prompt, answer([call('t1', 'mcp__docs__find', { query: 'tabs' }), call('t2', 'mcp__docs__open', {})], 100), result('t1', 'Found.'), result('t2', 'No such page', true), answer([], 200));

  assert.deepEqual(firings.map(({ of, key, name, why, place, ms, isFailed }) => [of, key, name, why, place, ms, isFailed]), [
    ['server', 'server:docs', 'find', 'tabs', 'call:t1', 1000, false],
    ['server', 'server:docs', 'open', '', 'call:t2', 2000, true],
  ]);
});

test('A hook is told each time it ran and had something to say, with how long that took; one that ran and failed is told too', async () => {
  const ran = { type: 'hook_success', hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: 't1', command: 'node lint.cjs', exitCode: 0, durationMs: 120, stdout: 'x' };
  const firings = await firingsIn(
    prompt,
    answer([call('t1', 'Bash', { command: 'ls' })], 100),
    result('t1', 'a.js'),
    attached(ran),
    attached({ type: 'hook_additional_context', hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: 't1', content: ['Two warnings.'] }, 'Two warnings.'),
    attached({ ...ran, type: 'hook_non_blocking_error', command: 'node other.cjs', exitCode: 1, durationMs: 40 }),
    attached({ type: 'hook_additional_context', hookName: 'UserPromptSubmit', hookEvent: 'UserPromptSubmit', toolUseID: 'hook-1', content: ['Hi.'] }, 'Hi.'),
    { type: 'system', subtype: 'stop_hook_summary', hookInfos: [{ command: 'node done.cjs', durationMs: 15 }], hookErrors: [] },
    answer([], 200),
  );

  assert.deepEqual(firings.map(({ of, key, why, place, ms, isFailed, tokens }) => [of, key, why, place, ms, isFailed, tokens === undefined ? 'nothing' : 'said']), [
    ['hook', 'hook:PostToolUse:node lint.cjs', 'Bash', 'call:t1', 120, false, 'said'],
    ['hook', 'hook:PostToolUse:node other.cjs', 'Bash', 'call:t1', 40, true, 'nothing'],
    ['hook', 'hook:UserPromptSubmit:', '', 'entry:e6', undefined, false, 'said'],
    ['hook', 'hook:Stop:node done.cjs', '', 'entry:e7', 15, false, 'nothing'],
  ]);
});
