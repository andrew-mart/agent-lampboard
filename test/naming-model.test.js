import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createNamingModel } from '../server/naming-model.js';
import { programOf } from '../test-support/program.js';
import { tempDir } from '../test-support/temp-dir.js';

/** A program in Claude Code's place that does this. @param {string} script */
async function inPlaceOfClaude(script) {
  const file = join(tempDir('model-'), 'stand-in.mjs');
  await writeFile(file, script);
  return programOf(file);
}
const open = new AbortController().signal;

// Nothing of the user's goes with the question: no tools, no hooks, no session left behind. The variables of a gateway lead to where
// there is no cheap model, and those of a session that the viewer was started from are that one's
test('The model is asked by Claude Code alone, with the rules and the question', async () => {
  const program = await inPlaceOfClaude(`
    let question = '';
    for await (const chunk of process.stdin) question += chunk;
    console.error('Warning: this sign-in ends soon');
    console.log(JSON.stringify({ args: process.argv.slice(2), question, vars: Object.keys(process.env).filter((name) => /^(ANTHROPIC|CLAUDE|MAX_THINKING)/.test(name)).sort() }));
  `);
  // whoever runs the test may do so from Claude Code
  const around = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:ANTHROPIC|CLAUDE)/.test(name)));
  const env = { ...around, ANTHROPIC_BASE_URL: 'http://127.0.0.1:1', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_MESSAGING_TOKEN: 't', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_EFFORT: 'max', CLAUDE_CODE_OAUTH_TOKEN: 'of the user', CLAUDE_CONFIG_DIR: '/home/ann/claude' };
  const { args, question, vars } = JSON.parse(await createNamingModel({ program, rules: '/etc/rules.txt', env })('Скидка "дважды"\n$HOME', open));

  assert.equal(question, 'Скидка "дважды"\n$HOME');
  assert.deepEqual(vars, ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'MAX_THINKING_TOKENS']);
  for (const [option, value] of [['--model', 'haiku'], ['--system-prompt-file', '/etc/rules.txt'], ['--tools', '']]) assert.equal(args[args.indexOf(option) + 1], value, option);
  for (const flag of ['-p', '--restricted', '--strict-mcp-config', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
});

test('It is told why the model gave no answer', async () => {
  const failing = await inPlaceOfClaude("console.error('no network'); process.exit(1);");
  const silent = await inPlaceOfClaude('setInterval(() => {}, 1000);');
  const closing = new AbortController();

  await assert.rejects(createNamingModel({ program: failing, rules: 'r', env: process.env })('Name it', open), /failed: no network/);
  await assert.rejects(createNamingModel({ program: join(tempDir('model-'), 'none'), rules: 'r', env: process.env })('Name it', open), /none/);
  await assert.rejects(createNamingModel({ program: silent, rules: 'r', env: process.env, withinMs: 200 })('Name it', open), /no answer in 0\.2 s/);
  const asked = createNamingModel({ program: silent, rules: 'r', env: process.env })('Name it', closing.signal);
  closing.abort();
  await assert.rejects(asked, /viewer is closing/);
});
