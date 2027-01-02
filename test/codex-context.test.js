// What the records of a Codex transcript put into the context, and from where (server/codex-context.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCodexContext } from '../server/codex-context.js';

const home = '/home/ann/.codex';
/** @param {string} type @param {Record<string, unknown>} payload */
const record = (type, payload) => ({ timestamp: '2026-03-01T10:00:00.000Z', ordinal: 5, type, payload });
/** A message as Codex writes it, each part with what it is. @param {string} role @param {...(readonly [string, string])} parts */
const message = (role, ...parts) =>
  record('response_item', { type: 'message', role, content: parts.map(([, text]) => ({ type: role === 'assistant' ? 'output_text' : 'input_text', text })), internal_chat_message_metadata_passthrough: { content_item_kinds: parts.map(([kind]) => kind) } });
/** @param {number} input @param {number} output */
const usage = (input, output) => record('token_usage_record', { response_id: `r${input}`, model: 'gpt-6.3-astra', usage: { input_tokens: input, cached_input_tokens: 400, output_tokens: output, reasoning_output_tokens: 20 } });

/** @param {...unknown} records */
const eventsOf = (...records) => {
  const reading = createCodexContext({ home, computer: { platform: 'linux', home: '/home/ann' } });
  return records.flatMap((one) => reading.read(one));
};
/** What the records put there, piece by piece. @param {...unknown} records */
const piecesOf = (...records) => eventsOf(...records).flatMap((event) => ('pieces' in event ? event.pieces : [])).map(({ kind, name, owner, text }) => [kind, name, owner, text].filter((part) => part !== undefined).join(' | '));

test("Codex's own prompt, its memory and the rules are told apart by what Codex calls them, the user's own rules from the project's", () => {
  const rules = '# AGENTS.md instructions for /shop\n\n<INSTRUCTIONS>\nBe brief.\n\n--- project-doc ---\n\nUse tabs.\n</INSTRUCTIONS>';

  assert.deepEqual(piecesOf(message('developer', ['model.base_instructions', 'You are Codex.']), message('developer', ['memories.instructions', 'Remember.'], ['permissions.instructions', 'All allowed.']), message('user', ['agents_md.instructions', rules], ['environments.environment_context', '<cwd>/shop</cwd>']), message('user', ['user.text', 'Fix the cart'])), [
    'system | System prompt | You are Codex.',
    'rules | Memory | memory | Remember.',
    'notes | permissions | All allowed.',
    'rules | /home/ann/.codex/AGENTS.md | rules:/home/ann/.codex/AGENTS.md | Be brief.',
    'rules | /shop/AGENTS.md | rules:/shop/AGENTS.md | Use tabs.',
    'rules | Words around the rules | # AGENTS.md instructions for /shop\n\n<INSTRUCTIONS>\n\n\n--- project-doc ---\n\n\n</INSTRUCTIONS>',
    'notes | environments | <cwd>/shop</cwd>',
    'prompts | Fix the cart | Fix the cart',
  ]);
});

test('The rules are told with what brought them: the start of the session, a change of them since, a compaction', () => {
  const rules = (/** @type {string} */ words) => message('user', ['agents_md.instructions', `# AGENTS.md instructions for /shop\n\n<INSTRUCTIONS>\n${words}\n</INSTRUCTIONS>`]);
  const events = eventsOf(rules('Use tabs.'), usage(100, 10), rules('Use spaces.'), usage(200, 10), record('compacted', { replacement_history: [rules('Use spaces.').payload] }), usage(50, 5));
  const files = events.flatMap((event) => ('pieces' in event ? event.pieces : [])).filter(({ path }) => path !== undefined);

  assert.deepEqual(files.map(({ text, why }) => [text, why]), [['Use tabs.', 'start'], ['Use spaces.', 'change'], ['Use spaces.', 'compaction']]);
});

test('Each skill of the list has its line and its file, each server of MCP its own, and a hook what it had to say', () => {
  const skills = '## Skills\n### Skill roots\n- `r0` = `/home/ann/.agents/skills`\n### Available skills\n- tidy: (file: r0/tidy/SKILL.md)\n- docs:write: Writes. (file: /opt/docs/SKILL.md)\n</skills>';
  const servers = '<tools>\nDeferred tool namespaces:\n- mcp__docs: Finds docs.\n- mcp__apps__mail\n- message_user: Asks.\n</tools>';
  const opened = '<skill>\n<name>tidy</name>\n<path>/home/ann/.agents/skills/tidy/SKILL.md</path>\nTidy up.\n</skill>';
  const pieces = eventsOf(message('developer', ['host_skills.instructions', skills])).flatMap((event) => ('pieces' in event ? event.pieces : []));

  assert.deepEqual(pieces.map(({ name, path }) => [name, path]), [['tidy', '/home/ann/.agents/skills/tidy/SKILL.md'], ['docs:write', '/opt/docs/SKILL.md'], ['Words around the list', undefined]]);
  assert.deepEqual(piecesOf(message('developer', ['tools.deferred_namespaces', servers]), message('user', ['skills.selected_skill_instructions', opened]), message('developer', ['hooks.additional_context', 'Two warnings.']), message('developer', ['multi_agent.role_instructions', 'You are the root.'])), [
    'mcp | docs | server:docs | - mcp__docs: Finds docs.\n',
    'mcp | mail | server:apps | - mcp__apps__mail\n',
    'tools | message_user | - message_user: Asks.\n',
    'tools | Words around the names | <tools>\nDeferred tool namespaces:\n</tools>',
    `skills | tidy | skill:tidy | ${opened}`,
    'hooks | Hook | hook:: | Two warnings.',
    'agents | multi agent | You are the root.',
  ]);
});

test('What the model wrote goes with the answer that its usage is told of, and what the tools gave comes after it', () => {
  const events = eventsOf(
    record('response_item', { type: 'additional_tools', tools: [{ type: 'namespace', name: 'functions', tools: [{ name: 'exec' }] }, { type: 'namespace', name: 'mcp__docs', tools: [] }] }),
    message('user', ['user.text', 'Fix it']),
    record('response_item', { type: 'reasoning', encrypted_content: 'AAAA' }),
    record('response_item', { type: 'custom_tool_call', call_id: 'c1', name: 'exec', input: 'tools.exec_command({ cmd: "ls /shop" })' }),
    usage(1000, 60),
    record('response_item', { type: 'custom_tool_call_output', call_id: 'c1', output: [{ type: 'input_text', text: 'a.js' }] }),
    message('assistant', ['unknown', 'Fixed.']),
    usage(1100, 30),
  );
  const short = events.map((event) => ({ ...event, ...('pieces' in event ? { pieces: event.pieces.map(({ kind, name, text, tool }) => [kind, name, tool, text].filter((part) => part !== undefined).join(' | ')) } : {}) }));

  assert.deepEqual(short, [
    { type: 'added', pieces: ['tools | functions | {"type":"namespace","name":"functions","tools":[{"name":"exec"}]}', 'mcp | docs | {"type":"namespace","name":"mcp__docs","tools":[]}'] },
    { type: 'added', pieces: ['prompts | Fix it | Fix it'] },
    { type: 'touched', paths: ['/shop'] },
    { type: 'answer', id: 'r1000', model: 'gpt-6.3-astra', input: 1000, output: 60, thinking: 20, cached: 400, pieces: ['thinking | Thinking | ', 'calls | ls /shop | Bash | tools.exec_command({ cmd: "ls /shop" })'] },
    { type: 'added', pieces: ['output | ls /shop | Bash | a.js'] },
    { type: 'answer', id: 'r1100', model: 'gpt-6.3-astra', input: 1100, output: 30, thinking: 20, cached: 400, pieces: ['answers | Fixed. | Fixed.'] },
  ]);
});

test('A compaction puts the history that Codex made of the conversation in its place, the summary sealed', () => {
  const kept = message('user', ['user.text', 'Fix it']).payload;

  assert.deepEqual(eventsOf(record('compacted', { replacement_history: [kept, { type: 'compaction', encrypted_content: 'AAAA' }] })), [
    { type: 'compacted', keeps: new Set() },
    { type: 'added', pieces: [{ kind: 'prompts', name: 'Fix it', text: 'Fix it' }, { kind: 'summary', name: 'Summary of what was before', text: '', isSealed: true }] },
  ]);
});
