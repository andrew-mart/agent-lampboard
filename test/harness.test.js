// A session's harness as the page is told of it, by the viewer's addresses (server/harness.js, server/api/harness.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { askedBy, put, startViewerIn } from '../test-support/real-viewer.js';

const id = '5f0c2a10-1111-4222-8333-000000000001';
const at = (/** @type {number} */ second) => `2026-03-01T10:00:${String(second).padStart(2, '0')}.000Z`;
/** @param {Record<string, unknown>} attachment @param {string} [rendered] */
const attached = (attachment, rendered) => ({ type: 'attachment', attachment, ...(rendered === undefined ? {} : { rendered: [{ content: rendered }] }) });
/** @param {number} input @param {readonly unknown[]} content */
const answer = (input, content) => ({ type: 'assistant', message: { id: `msg-${input}`, model: 'claude-opus-5-6', content, usage: { input_tokens: input, output_tokens: 10 } } });
/** @param {string} call @param {string} content */
const result = (call, content) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content }] } });

/** A viewer over a home where a session of the shop has gone on for a while. @param {import('node:test').TestContext} t @param {readonly Record<string, unknown>[]} [more] - what it went on with */
async function shopViewer(t, more = []) {
  const home = tempDir('harness-');
  const shop = join(home, 'shop');
  const lint = { type: 'command', command: 'node lint.cjs' };
  await put(join(home, 'claude', 'settings.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Bash|Read', hooks: [lint] }] }, skillOverrides: { loop: 'name-only', 'claude-api': 'off', init: 'on' } }, null, 2));
  await put(join(shop, '.claude', 'settings.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [lint] }, { matcher: 'Bash', hooks: [{ type: 'command', command: 'node push.cjs', if: 'Bash(git push *)' }] }] } }, null, 2));
  await put(join(home, 'claude', 'skills', 'tidy', 'SKILL.md'), '---\nname: tidy\ndescription: Cleans up.\n---\nTidy.');
  await put(join(home, '.claude.json'), JSON.stringify({ mcpServers: { docs: { command: 'docs' } } }));
  await put(join(shop, 'CLAUDE.md'), 'Use tabs, always.');
  await put(join(shop, 'api', 'CLAUDE.md'), 'Api rules.');
  const records = [
    { type: 'user', message: { role: 'user', content: 'Fix the cart' } },
    attached({ type: 'instructions', files: [{ path: join(shop, 'CLAUDE.md'), type: 'Project', content: 'Use tabs.' }] }, 'Use tabs.'),
    attached({ type: 'skill_listing', names: ['tidy', 'loop', 'kit:plan', 'taken-away'], content: '- tidy: Cleans up.\n- loop\n- kit:plan: Plans.\n- taken-away: Was there.' }, '- tidy: Cleans up.\n- loop\n- kit:plan: Plans.\n- taken-away: Was there.'),
    attached({ type: 'deferred_tools_delta', addedNames: ['mcp__docs__find', 'mcp__claude_ai_Photo_Album__find'], addedLines: ['mcp__docs__find', 'mcp__claude_ai_Photo_Album__find'], removedNames: [], failedMcpServers: [{ name: 'claude.ai Mail', error: 'sign in' }], pendingMcpServers: [] }, 'mcp__docs__find\nmcp__claude_ai_Photo_Album__find'),
    answer(1000, [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'cat api/a.js' } }, { type: 'tool_use', id: 't2', name: 'mcp__docs__find', input: { query: 'tabs' } }]),
    result('t1', 'let a;'),
    attached({ type: 'hook_success', hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: 't1', command: 'node lint.cjs', exitCode: 0, durationMs: 50, stdout: 'x' }),
    attached({ type: 'hook_additional_context', hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: 't1', content: ['Two warnings.'] }, 'Two warnings.'),
    result('t2', 'Found.'),
    answer(1100, [{ type: 'text', text: 'Fixed.' }]),
    ...more,
  ];
  const lines = records.map((record, index) => JSON.stringify({ sessionId: id, uuid: `e${index}`, parentUuid: index === 0 ? null : `e${index - 1}`, timestamp: at(index), cwd: shop, entrypoint: 'cli', ...record }));
  await put(join(home, 'claude', 'projects', 'shop', `${id}.jsonl`), `${lines.join('\n')}\n`);
  const origin = await startViewerIn(t, home, { herdr: { run: async () => ({ ok: false, error: 'no-herdr', missing: true }), isQuick: true } });
  const ask = askedBy((address, init) => fetch(`${origin}${address}`, { ...init, headers: { ...init.headers, Origin: origin } }));
  /** @param {string} request @param {Readonly<Record<string, unknown>>} [told] */
  const json = async (request, told = {}) => JSON.parse((await ask(request, { session: id, ...told })).text);
  return { shop, json, ask };
}

test('The page is told what a session works with, what each of that takes of its context, and when it came into use', async (t) => {
  const { shop, json } = await shopViewer(t);
  const harness = await json('GET /api/harness');

  assert.deepEqual(
    {
      agent: harness.agent,
      tokens: harness.context.tokens,
      rules: harness.rules.map((/** @type {any} */ { path, state, why, times }) => [path.slice(shop.length + 1).replaceAll('\\', '/'), state, why, times]),
      skills: harness.skills.map((/** @type {any} */ { name, source, plugin, state, listed }) => [name, source, plugin, state, listed > 0]),
      servers: harness.servers.map((/** @type {any} */ { name, scope, status, error, tools, times }) => [name, scope, status, error, tools, times]),
      hooks: harness.hooks.map((/** @type {any} */ { runs, matched, times, ms, gave, places }) => [runs, matched, times, ms, gave > 0, ...places.map((/** @type {any} */ { runsFor, path, line }) => `${runsFor} ${path.slice(shop.length - 'shop'.length).replaceAll('\\', '/')}:${line}`)]),
      firings: harness.firings.map((/** @type {any} */ { of, name, place }) => [of, name.replace(/^.*[\\/]/, ''), place]),
    },
    {
      agent: 'claude',
      tokens: 1100,
      rules: [['CLAUDE.md', 'changed', undefined, 1], ['api/CLAUDE.md', 'unread', 'by-command', 0]],
      skills: [['tidy', 'personal', undefined, 'on', true], ['loop', 'built-in', undefined, 'name-only', true], ['kit:plan', 'kit', 'kit', 'on', true], ['taken-away', 'no file', undefined, 'on', true], ['claude-api', 'built-in', undefined, 'off', false]],
      servers: [['docs', 'user', 'connected', undefined, 1, 1], ['claude.ai Mail', 'session', 'failed', 'sign in', 0, 0], ['claude.ai Photo Album', 'session', 'connected', undefined, 1, 0]],
      hooks: [['node lint.cjs', 1, 1, 50, true, 'Bash|Read claude/settings.json:9', 'Edit shop/.claude/settings.json:9'], ['node push.cjs', undefined, 0, 0, false, 'Bash(git push *) shop/.claude/settings.json:18']],
      firings: [['rules', 'CLAUDE.md', undefined], ['server', 'find', 'call:t2'], ['hook', 'PostToolUse:Bash', 'call:t1']],
    },
  );
});

test('Of what came into use the latest of each kind are told one by one: a hook that runs all the time leaves the others in their places', async (t) => {
  const runs = Array.from({ length: 250 }, () => ({ command: 'node done.cjs', durationMs: 1 }));
  const { json } = await shopViewer(t, [{ type: 'system', subtype: 'stop_hook_summary', hookInfos: runs }]);
  const { firings, hooks } = await json('GET /api/harness');
  const told = (/** @type {string} */ kind) => firings.filter((/** @type {any} */ { of }) => of === kind).length;

  assert.deepEqual([told('rules'), told('server'), told('hook'), hooks.find((/** @type {any} */ { runs: command }) => command === 'node done.cjs').times], [1, 1, 200, 250]);
});

test('The text of a piece is given as the model got it, such as the line of a skill, and a hook is turned off and on by its key', async (t) => {
  const { json, ask } = await shopViewer(t);
  const { context, skills } = await json('GET /api/harness');
  const said = context.shares.find((/** @type {any} */ { kind }) => kind === 'hooks').sources[0].pieces[0];
  const key = 'hook:PostToolUse:node lint.cjs';
  const off = await json('POST /api/harness/switch', { of: 'hook', key, isOn: false });
  const after = (await json('GET /api/harness')).hooks.map((/** @type {any} */ { key: one, isOff }) => [one, isOff]).slice(0, 1);

  assert.deepEqual(
    { text: await json('GET /api/harness/text', said.source), line: await json('GET /api/harness/text', skills.find((/** @type {any} */ { name }) => name === 'kit:plan').line), off, after, strange: [(await ask('POST /api/harness/switch', { session: id, of: 'hook', key: 'hook:Stop:rm -rf', isOn: false })).status, (await ask('GET /api/harness/text', { session: id, line: 'x', part: 0 })).status] },
    { text: { ok: true, text: 'Two warnings.' }, line: { ok: true, text: '- kit:plan: Plans.\n' }, off: { ok: true }, after: [[key, true]], strange: [400, 400] },
  );
});
