// Skills, plugins and hooks turned on and off in the agents' own settings (server/harness-switches.js, server/json-edit.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { claudeHarness } from '../server/claude-harness.js';
import { createHarnessSwitches, hooksOffFile } from '../server/harness-switches.js';
import { withValueAt } from '../server/json-edit.js';

test('A value is put into JSON where it belongs, and every other character of the file stays as its writer left it', () => {
  const written = '{\r\n    "model": "opus",\r\n    "skillOverrides": { "tidy":"off" },\r\n    "list": [1,2]\r\n}\r\n';

  assert.deepEqual(
    [
      withValueAt(written, ['skillOverrides', 'tidy'], 'name-only'),
      withValueAt(written, ['skillOverrides', 'ship'], 'off'),
      withValueAt(written, ['skillOverrides', 'tidy'], undefined),
      withValueAt(written, ['enabledPlugins', 'docs@official'], true),
      withValueAt(written, ['model'], undefined),
      withValueAt('', ['skillOverrides', 'tidy'], 'off'),
      withValueAt('{}', ['a'], { b: [1] }),
    ],
    [
      written.replace('"off"', '"name-only"'),
      written.replace('"tidy":"off" }', '"tidy":"off",\r\n        "ship": "off" }'),
      written.replace('{ "tidy":"off" }', '{}'),
      written.replace('[1,2]', '[1,2],\r\n    "enabledPlugins": {\r\n        "docs@official": true\r\n    }'),
      written.replace('"model": "opus",\r\n    ', ''),
      '{\n  "skillOverrides": {\n    "tidy": "off"\n  }\n}\n',
      '{\n  "a": {\n    "b": [\n      1\n    ]\n  }\n}',
    ],
  );
  for (const broken of ['{ "a": ', '[1]', '"}"']) assert.throws(() => withValueAt(broken, ['a'], 1), /JSON/, broken);
});

/** A home and a project with these files, and the switches over them. @param {Readonly<Record<string, unknown>>} files @param {(method: string, params: unknown) => unknown} [codex] */
async function switchesOver(files, codex = () => ({})) {
  const dir = tempDir('switches-');
  const at = (/** @type {string} */ path) => join(dir, ...path.split('/'));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(at(path)), { recursive: true });
    await writeFile(at(path), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  const hooksOff = hooksOffFile(at('kept/hooks-off.json'));
  /** @type {unknown[]} */
  const asked = [];
  const switches = createHarnessSwitches({
    claudeFolder: at('home/.claude'),
    hooksOff,
    askCodex: async (talk) =>
      talk(async (method, params) => {
        asked.push([method, params]);
        return { ok: true, result: codex(method, params) };
      }),
  });
  const json = async (/** @type {string} */ path) => JSON.parse(await readFile(at(path), 'utf8'));
  const hooks = async () => (await claudeHarness({ config: at('home/.claude'), stateFile: at('home/.claude.json'), cwd: at('shop'), hooksOff: await hooksOff.read() })).hooks.map(({ runs, isOff = false }) => `${runs}${isOff ? ' off' : ''}`);
  return { at, switches, json, hooks, asked, cwd: at('shop') };
}

test("How Claude Code sees a skill is set for all projects, or for this one, where the user's own word gives way to it", async () => {
  const { switches, json, cwd } = await switchesOver({ 'home/.claude/settings.json': { model: 'opus', skillOverrides: { ship: 'off' } } });
  const outcomes = [
    await switches.skill({ agent: 'claude', cwd }, { name: 'tidy', state: 'name-only', scope: 'user' }),
    await switches.skill({ agent: 'claude', cwd }, { name: 'tidy', state: 'off', scope: 'project' }),
    await switches.skill({ agent: 'claude', cwd }, { name: 'ship', state: 'on', scope: 'user' }),
    await switches.skill({ agent: 'claude', cwd: undefined }, { name: 'ship', state: 'on', scope: 'project' }),
  ];

  assert.deepEqual([outcomes, await json('home/.claude/settings.json'), await json('shop/.claude/settings.local.json')], [[{ ok: true }, { ok: true }, { ok: true }, { ok: false, error: 'no-folder' }], { model: 'opus', skillOverrides: { tidy: 'name-only' } }, { skillOverrides: { tidy: 'off' } }]);
});

test('A hook turned off is taken out of all the settings that have it and kept, to be put back in each place where it was', async () => {
  const lint = { type: 'command', command: 'node lint.cjs', timeout: 15 };
  const settings = { model: 'opus', hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo one' }, lint] }, { matcher: 'Edit', hooks: [lint] }], Stop: [{ hooks: [{ type: 'command', command: 'echo done', statusMessage: 'Done?' }] }] } };
  const ofShop = { hooks: { PostToolUse: [{ matcher: 'Write', hooks: [lint] }] } };
  const { switches, json, hooks, cwd } = await switchesOver({ 'home/.claude/settings.json': settings, 'shop/.claude/settings.json': ofShop });
  const files = async () => [await json('home/.claude/settings.json'), await json('shop/.claude/settings.json')];
  /** Two presses, the second before the first is done. @param {boolean} isOn */
  const turnBoth = (isOn) => Promise.all(['hook:PostToolUse:node lint.cjs', 'hook:Stop:Done?'].map((key) => switches.hook({ agent: 'claude', cwd }, { key, isOn })));
  const before = await hooks();
  const off = await turnBoth(false);
  const [without, listed] = [await files(), await hooks()];
  const on = await turnBoth(true);

  assert.deepEqual(
    { off, on, before, without, listed, after: await files(), unknown: await switches.hook({ agent: 'claude', cwd }, { key: 'hook:Stop:echo nothing', isOn: false }) },
    {
      off: [{ ok: true }, { ok: true }],
      on: [{ ok: true }, { ok: true }],
      before: ['echo one', 'node lint.cjs', 'node lint.cjs', 'echo done', 'node lint.cjs'],
      without: [{ model: 'opus', hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo one' }] }] } }, { hooks: {} }],
      listed: ['echo one', 'node lint.cjs off', 'node lint.cjs off', 'echo done off', 'node lint.cjs off'],
      after: [settings, ofShop],
      unknown: { ok: false, error: 'not-found' },
    },
  );
});

test('A hook is put back among those that came meanwhile, in a file with a mark of its encoding too', async () => {
  const lint = { type: 'command', command: 'node lint.cjs' };
  const other = { type: 'command', command: 'echo other' };
  const key = 'hook:PostToolUse:node lint.cjs';
  const { at, switches, hooks, cwd } = await switchesOver({ 'home/.claude/settings.json': { hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [lint] }] } } });
  await switches.hook({ agent: 'claude', cwd }, { key, isOn: false });
  // somebody set up another one, and the same for another tool, in an editor that marks its files
  await writeFile(at('home/.claude/settings.json'), `\uFEFF${JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [other] }, { matcher: 'Write', hooks: [lint] }] } })}`);
  const between = await hooks();
  await switches.hook({ agent: 'claude', cwd }, { key, isOn: false });
  const off = await hooks();
  await switches.hook({ agent: 'claude', cwd }, { key, isOn: true });
  const text = await readFile(at('home/.claude/settings.json'), 'utf8');

  assert.deepEqual([between, off, await hooks()], [['echo other', 'node lint.cjs', 'node lint.cjs off'], ['echo other', 'node lint.cjs off', 'node lint.cjs off'], ['echo other', 'node lint.cjs', 'node lint.cjs']]);
  assert.deepEqual(JSON.parse(text.replace(/^\uFEFF/, '')).hooks.PostToolUse.map((/** @type {any} */ { matcher }) => matcher), ['Bash', 'Edit', 'Write']);
  assert.ok(text.startsWith('\uFEFF'), 'its mark is gone');
});

test('In the home folder the settings of the user are those of the project too, and a hook is there once all the same', async () => {
  const settings = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] } };
  const { at, switches, json } = await switchesOver({ 'home/.claude/settings.json': settings });
  const where = { agent: /** @type {const} */ ('claude'), cwd: at('home') };
  const { hooks } = await claudeHarness({ config: at('home/.claude'), stateFile: at('home/.claude.json'), cwd: at('home') });
  await switches.hook(where, { key: 'hook:Stop:echo done', isOn: false });
  await switches.hook(where, { key: 'hook:Stop:echo done', isOn: true });

  assert.deepEqual([hooks.length, await json('home/.claude/settings.json')], [1, settings]);
});

test('Settings that cannot be read are not written over, and those that a link leads to stay there, as private as they were', { skip: process.platform === 'win32' && 'files have no such modes there' }, async () => {
  const { at, switches, cwd } = await switchesOver({ 'dotfiles/claude.json': { model: 'opus' }, 'shop/.claude/settings.local.json': { model: 'haiku' } });
  await mkdir(at('home/.claude'), { recursive: true });
  await chmod(at('dotfiles/claude.json'), 0o600);
  await symlink(at('dotfiles/claude.json'), at('home/.claude/settings.json'));
  await chmod(at('shop/.claude/settings.local.json'), 0o200);

  await switches.skill({ agent: 'claude', cwd }, { name: 'tidy', state: 'off', scope: 'user' });
  await assert.rejects(switches.skill({ agent: 'claude', cwd }, { name: 'tidy', state: 'off', scope: 'project' }), /EACCES/);
  await chmod(at('shop/.claude/settings.local.json'), 0o600);

  assert.deepEqual([(await lstat(at('home/.claude/settings.json'))).isSymbolicLink(), (await stat(at('dotfiles/claude.json'))).mode & 0o777, await readdir(at('dotfiles'))], [true, 0o600, ['claude.json']]);
  assert.deepEqual([JSON.parse(await readFile(at('dotfiles/claude.json'), 'utf8')), JSON.parse(await readFile(at('shop/.claude/settings.local.json'), 'utf8'))], [{ model: 'opus', skillOverrides: { tidy: 'off' } }, { model: 'haiku' }]);
});

test('A plugin of Claude Code is turned off where its settings have it, and the session is to load its plugins anew', async () => {
  const { switches, json, cwd } = await switchesOver({ 'home/.claude/settings.json': { enabledPlugins: { 'docs@official': true } }, 'shop/.claude/settings.json': { enabledPlugins: { 'kit@official': true } } });
  const outcome = await switches.plugin({ agent: 'claude', cwd }, { id: 'docs@official', isOn: false });
  await switches.plugin({ agent: 'claude', cwd }, { id: 'kit@official', isOn: false });

  assert.deepEqual([outcome, await json('home/.claude/settings.json'), await json('shop/.claude/settings.json')], [{ ok: true, command: '/reload-plugins' }, { enabledPlugins: { 'docs@official': false } }, { enabledPlugins: { 'kit@official': false } }]);
});

test("Codex is asked to change its own config: a skill by its file, a server and a plugin by their keys", async () => {
  const { switches, asked, cwd } = await switchesOver({});
  await switches.skill({ agent: 'codex', cwd }, { name: 'tidy', path: '/s/tidy/SKILL.md', state: 'off', scope: 'user' });
  await switches.server({ agent: 'codex', cwd }, { name: 'docs-site', isOn: false });
  await switches.plugin({ agent: 'codex', cwd }, { id: 'kit@official', isOn: true });

  assert.deepEqual(asked, [
    ['skills/config/write', { path: '/s/tidy/SKILL.md', enabled: false }],
    ['config/value/write', { keyPath: 'mcp_servers.docs-site.enabled', value: false, mergeStrategy: 'upsert' }],
    ['config/mcpServer/reload', {}],
    ['config/value/write', { keyPath: 'plugins."kit@official".enabled', value: true, mergeStrategy: 'upsert' }],
  ]);
});
