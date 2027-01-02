// What the records of a Claude Code transcript put into the context, and from where (server/claude-context.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeContext } from '../server/claude-context.js';

/** An attachment as Claude Code writes it: what it is of, and the text the model got. @param {Record<string, unknown>} attachment @param {string} [rendered] */
const attached = (attachment, rendered) => ({ type: 'attachment', uuid: 'e1', timestamp: '2026-03-01T10:00:00.000Z', attachment, ...(rendered === undefined ? {} : { rendered: [{ content: rendered }] }) });
/** @param {unknown} content @param {Record<string, unknown>} [more] */
const fromUser = (content, more = {}) => ({ type: 'user', uuid: 'u1', timestamp: '2026-03-01T10:00:00.000Z', message: { role: 'user', content }, ...more });
/** @param {readonly unknown[]} content @param {Record<string, unknown>} [usage] */
const fromAssistant = (content, usage = { input_tokens: 2, cache_read_input_tokens: 900, cache_creation_input_tokens: 98, output_tokens: 50, output_tokens_details: { thinking_tokens: 30 } }) => ({
  type: 'assistant',
  uuid: 'a1',
  timestamp: '2026-03-01T10:00:05.000Z',
  message: { id: 'msg_1', role: 'assistant', model: 'claude-opus-5-6', content, usage },
});

/** What the records put there, piece by piece: what each is, its name, whose it is, its text. @param {...unknown} records */
function piecesOf(...records) {
  const reading = createClaudeContext();
  return records.flatMap((record) => reading.read(record)).flatMap((event) => ('pieces' in event ? event.pieces : [])).map(({ kind, name, owner, text }) => [kind, name, owner, text].filter((part) => part !== undefined).join(' | '));
}

test('The rules come file by file, each by its path, with the words around them apart', () => {
  const rules = attached(
    { type: 'instructions', files: [{ path: '/home/ann/.claude/CLAUDE.md', type: 'User', content: 'Be brief.' }, { path: '/shop/CLAUDE.md', type: 'Project', content: 'Use tabs.' }] },
    'Shown below.\n\nContents of /home/ann/.claude/CLAUDE.md:\n\nBe brief.\n\nContents of /shop/CLAUDE.md:\n\nUse tabs.',
  );

  assert.deepEqual(piecesOf(rules), [
    'rules | /home/ann/.claude/CLAUDE.md | rules:/home/ann/.claude/CLAUDE.md | Be brief.',
    'rules | /shop/CLAUDE.md | rules:/shop/CLAUDE.md | Use tabs.',
    'rules | Words around the rules | Shown below.\n\nContents of /home/ann/.claude/CLAUDE.md:\n\n\n\nContents of /shop/CLAUDE.md:\n\n',
  ]);
});

test('What the model is given otherwise than the file has it is counted once: the memory quoted line by line, and a text that is there in other words', () => {
  const rules = attached(
    { type: 'instructions', files: [{ path: '/memory/MEMORY.md', type: 'AutoMem', content: '# Notes\n\n- Ann ships on Fridays' }, { path: '/shop/CLAUDE.md', type: 'Project', content: 'Use tabs.' }] },
    'Each line begins with "> ".\n\n> # Notes\n> \n> - Ann ships on Fridays\n\nuse TABS!',
  );

  assert.deepEqual(piecesOf(rules), [
    'rules | /memory/MEMORY.md | rules:/memory/MEMORY.md | # Notes\n\n- Ann ships on Fridays',
    'rules | /shop/CLAUDE.md | rules:/shop/CLAUDE.md | Use tabs.',
    'rules | Words around the rules | Each line begins with "> ".\n\n\n\n',
  ]);
});

test('The rules that a folder has of its own come as a file in it is read: a CLAUDE.md by itself, an AGENTS.md brought by a hook', () => {
  const nested = attached({ type: 'nested_memory', path: '/shop/api/CLAUDE.md', content: { path: '/shop/api/CLAUDE.md', type: 'Project', content: 'Api rules.' } }, 'Contents of /shop/api/CLAUDE.md:\n\nApi rules.');
  const brought = attached({ type: 'hook_additional_context', hookName: 'tool.call', hookEvent: 'PostToolUse', toolUseID: 't1-context', content: ['Contents of /shop/web/AGENTS.md:\n\nWeb rules.'] }, 'Contents of /shop/web/AGENTS.md:\n\nWeb rules.');

  assert.deepEqual(piecesOf(nested, brought), [
    'rules | /shop/api/CLAUDE.md | rules:/shop/api/CLAUDE.md | Contents of /shop/api/CLAUDE.md:\n\nApi rules.',
    'rules | /shop/web/AGENTS.md | rules:/shop/web/AGENTS.md | Contents of /shop/web/AGENTS.md:\n\nWeb rules.',
  ]);
});

test('Of the list of skills each has its own line, however many lines it takes, and a skill opened has its text', () => {
  const list = attached({ type: 'skill_listing', names: ['tidy', 'shop:deploy'], content: '- tidy: Cleans up.\nSee also lint.\n- shop:deploy: Ships it.' }, 'Skills you may use:\n\n- tidy: Cleans up.\nSee also lint.\n- shop:deploy: Ships it.');
  const opened = [fromAssistant([{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'tidy' } }]), fromUser([{ type: 'tool_result', tool_use_id: 't1', content: 'Launching skill: tidy' }]), fromUser([{ type: 'text', text: 'Base directory for this skill: /home/ann/.claude/skills/tidy\n\nTidy up.' }], { isMeta: true, sourceToolUseID: 't1' })];
  const typed = fromUser([{ type: 'text', text: 'Base directory for this skill: /shop/.claude/skills/deploy\n\nShip it.' }], { isMeta: true });
  const again = attached({ type: 'invoked_skills', skills: [{ name: 'tidy', path: 'userSettings:tidy', content: 'Tidy up.' }] }, 'Opened before: Tidy up.');

  assert.deepEqual(piecesOf(list, ...opened, typed, again), [
    'skills | tidy | skill:tidy | - tidy: Cleans up.\nSee also lint.\n',
    'skills | shop:deploy | skill:shop:deploy | - shop:deploy: Ships it.',
    'skills | Words around the list | Skills you may use:\n\n',
    'calls | tidy | skill:tidy | {"skill":"tidy"}',
    'skills | tidy | skill:tidy | Launching skill: tidy',
    'skills | tidy | skill:tidy | Base directory for this skill: /home/ann/.claude/skills/tidy\n\nTidy up.',
    'skills | deploy | skill:deploy | Base directory for this skill: /shop/.claude/skills/deploy\n\nShip it.',
    'skills | tidy | skill:tidy | Tidy up.',
    'skills | Words around the list | Opened before: ',
  ]);
});

test('What a server of MCP says of itself, the names of its tools and their definitions are its own, as is what its tools gave', () => {
  const said = attached({ type: 'mcp_instructions_delta', addedNames: ['plugin:docs:docs'], addedBlocks: ['## plugin:docs:docs\nAsk me.'], removedNames: [] }, '# Servers\n\n## plugin:docs:docs\nAsk me.');
  const names = attached({ type: 'deferred_tools_delta', addedNames: ['CronList', 'mcp__plugin_docs_docs__find'], addedLines: ['CronList', 'mcp__plugin_docs_docs__find'], removedNames: [] }, 'Loaded on demand:\nCronList\nmcp__plugin_docs_docs__find');
  const loaded = attached({ type: 'deferred_tools_record', entries: [{ name: 'mcp__plugin_docs_docs__find', description: 'Finds.', input_schema: { type: 'object' }, defer_loading: true }] });
  const called = [fromAssistant([{ type: 'tool_use', id: 't1', name: 'mcp__plugin_docs_docs__find', input: { query: 'tabs' } }]), fromUser([{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'Found.' }] }])];

  assert.deepEqual(piecesOf(said, names, loaded, ...called), [
    'mcp | plugin:docs:docs | server:plugin_docs_docs | ## plugin:docs:docs\nAsk me.',
    'mcp | Words around the servers | # Servers\n\n',
    'tools | CronList | CronList',
    'mcp | find | server:plugin_docs_docs | mcp__plugin_docs_docs__find',
    'tools | Words around the names | Loaded on demand:\n\n',
    'mcp | find | server:plugin_docs_docs | {"name":"mcp__plugin_docs_docs__find","description":"Finds.","input_schema":{"type":"object"}}',
    'calls | tabs | server:plugin_docs_docs | {"query":"tabs"}',
    'output | tabs | server:plugin_docs_docs | Found.',
  ]);
});

test('What a hook had to say is of its command, and what the program says by itself is a note', () => {
  const hook = [
    attached({ type: 'hook_success', hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: 't1', command: 'node lint.cjs', stdout: '{"hookSpecificOutput":{"additionalContext":"Two warnings."}}', exitCode: 0, durationMs: 120 }),
    attached({ type: 'hook_additional_context', hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: 't1', content: ['Two warnings.'] }, 'PostToolUse:Bash hook: Two warnings.'),
  ];
  const ofNoCommand = attached({ type: 'hook_additional_context', hookName: 'UserPromptSubmit', hookEvent: 'UserPromptSubmit', toolUseID: 'hook-1', content: ['Hi.'] }, 'Hi.');

  assert.deepEqual(piecesOf(...hook, ofNoCommand, attached({ type: 'date', date: '2026-03-01' }, 'Today is 2026-03-01.'), attached({ type: 'agent_listing_delta', addedTypes: ['Plan'], addedLines: ['- Plan: plans.'] }, 'Agents:\n- Plan: plans.'), attached({ type: 'something_new' }, 'New.')), [
    'hooks | PostToolUse:Bash | hook:PostToolUse:node lint.cjs | PostToolUse:Bash hook: Two warnings.',
    'hooks | UserPromptSubmit | hook:UserPromptSubmit: | Hi.',
    'notes | Date | Today is 2026-03-01.',
    'agents | Plan | agent:Plan | - Plan: plans.',
    'agents | Words around the list | Agents:\n',
    'notes | something new | New.',
  ]);
});

test('A prompt, what a tool gave and a summary are told from what Claude Code writes as a user', () => {
  const read = [fromAssistant([{ type: 'text', text: 'I look.' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/shop/a.js' } }]), fromUser([{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '1\tlet a;' }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }] }])];

  assert.deepEqual(
    piecesOf(
      fromUser('**Fix** the cart\nplease'),
      ...read,
      fromUser('So far: a cart.', { isCompactSummary: true }),
      fromUser('<local-command-stdout>Set model</local-command-stdout>'),
      fromUser('<task-notification><summary>done</summary></task-notification>'),
      fromUser([{ type: 'text', text: 'Continue.' }], { isMeta: true }),
      attached({ type: 'queued_command', commandMode: 'prompt', origin: { kind: 'human' }, prompt: 'And the tests' }, 'The user sent: And the tests'),
    ),
    [
      'prompts | Fix the cart | **Fix** the cart\nplease',
      'answers | I look. | I look.',
      'calls | /shop/a.js | {"file_path":"/shop/a.js"}',
      'output | /shop/a.js | 1\tlet a;',
      'summary | Summary of what was before | So far: a cart.',
      'notes | Commands typed in the terminal | <local-command-stdout>Set model</local-command-stdout>',
      'notes | Background tasks | <task-notification><summary>done</summary></task-notification>',
      'notes | Service messages | Continue.',
      'prompts | And the tests | The user sent: And the tests',
    ],
  );
});

test('A request tells the system prompt and the tools it was made with, once for as long as they stay the same', () => {
  const reading = createClaudeContext();
  const shape = (/** @type {string} */ hash, /** @type {string} */ tool) => ({ type: 'api-request-shape', shapeHash: hash, shape: { system: [{ type: 'text', text: 'You are an agent.' }], tools: [{ name: tool, description: 'Runs.', input_schema: {} }, { name: 'mcp__docs__find', description: 'Finds.', input_schema: {} }] } });
  const request = (/** @type {string} */ shapeHash) => ({ type: 'api-request', shapeHash });
  const starts = [shape('s1', 'Bash'), request('s1'), request('s1'), shape('s2', 'Read'), request('s2'), request('s1')].map((record) => reading.read(record).flatMap((event) => (event.type === 'start' ? event.pieces.map(({ kind, name, owner = '' }) => `${kind} ${name} ${owner}`.trim()) : [])));

  assert.deepEqual(starts, [[], ['system System prompt', 'tools Bash', 'mcp find server:docs'], [], [], ['system System prompt', 'tools Read', 'mcp find server:docs'], ['system System prompt', 'tools Bash', 'mcp find server:docs']]);
});

test('An answer tells how many tokens its request had and how many it has itself, and a compaction which records it kept', () => {
  const reading = createClaudeContext();
  const [answer] = reading.read(fromAssistant([{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Done.' }]));
  const [compacted] = reading.read({ type: 'system', subtype: 'compact_boundary', uuid: 'c1', compactMetadata: { preservedMessages: { allUuids: ['u7', 'a8'], uuids: ['u7'] } } });
  const failed = reading.read({ ...fromAssistant([{ type: 'text', text: 'API error' }]), message: { id: 'x', model: '<synthetic>', content: [], usage: { input_tokens: 0 } } });

  assert.deepEqual(
    { answer, compacted, failed },
    {
      answer: { type: 'answer', id: 'msg_1', model: 'claude-opus-5-6', input: 1000, output: 50, thinking: 30, cached: 900, pieces: [{ kind: 'thinking', name: 'Thinking', text: '' }, { kind: 'answers', name: 'Done.', text: 'Done.' }] },
      compacted: { type: 'compacted', keeps: new Set(['u7', 'a8']) },
      failed: [],
    },
  );
});
