// What Claude Code is given in a folder by its files and settings (server/claude-harness.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { claudeHarness } from '../server/claude-harness.js';

/** A home and a project with these files; an object is written as JSON. @param {Readonly<Record<string, unknown>>} files */
async function homeWith(files) {
  const dir = tempDir('claude-harness-');
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  const at = (/** @type {string} */ path) => join(dir, ...path.split('/'));
  return { at, where: { config: at('home/.claude'), stateFile: at('home/.claude.json'), cwd: at('shop') } };
}
const skill = (/** @type {string} */ name, more = '') => `---\nname: ${name}\ndescription: About ${name}.\n${more}---\n\nDo it.\n`;
const ran = (/** @type {string} */ command) => ({ type: 'command', command });

test('Each skill is told with its file, how the agent sees it by the settings nearest to the project, and how often it was used', async () => {
  const { at, where } = await homeWith({
    'home/.claude/skills/tidy/SKILL.md': skill('tidy'),
    'home/.claude/skills/ship/SKILL.md': skill('ship', 'disable-model-invocation: true\n'),
    'shop/.claude/skills/stock/SKILL.md': skill('stock'),
    'home/.claude/settings.json': { skillOverrides: { tidy: 'off', stock: 'off' } },
    'shop/.claude/settings.local.json': { skillOverrides: { tidy: 'name-only', stock: 'nonsense' } },
    'home/.claude.json': { skillUsage: { tidy: { usageCount: 3, lastUsedAt: 1000 } } },
  });
  const { skills } = await claudeHarness(where);

  assert.deepEqual(
    Object.fromEntries(skills.map(({ name, ...rest }) => [name, rest])),
    {
      tidy: { key: 'skill:tidy', about: 'About tidy.', source: 'personal', path: at('home/.claude/skills/tidy/SKILL.md'), state: 'name-only', decidedIn: 'project', uses: 3, lastUsedAt: 1000 },
      ship: { key: 'skill:ship', about: 'About ship.', source: 'personal', path: at('home/.claude/skills/ship/SKILL.md'), state: 'user-invocable-only', decidedIn: 'skill' },
      stock: { key: 'skill:stock', about: 'About stock.', source: 'project', path: at('shop/.claude/skills/stock/SKILL.md'), state: 'off', decidedIn: 'user' },
    },
  );
});

test('The skills of the account, and those of Claude Code itself that the settings speak of, are told apart: the session tells whether it has them', async () => {
  const { at, where } = await homeWith({
    'home/.claude/skills/tidy/SKILL.md': skill('tidy'),
    'home/.claude/skills/synced/ann_shop/pdf/SKILL.md': skill('pdf'),
    'home/.claude/skills/synced/.trash/old/SKILL.md': skill('old'),
    'home/.claude/settings.json': { skillOverrides: { tidy: 'off', 'claude-api': 'off', 'anthropic-skills:pdf': 'name-only' } },
    'shop/.claude/settings.local.json': { skillOverrides: { 'claude-api': 'on' } },
  });
  const { skills, otherSkills } = await claudeHarness(where);

  assert.deepEqual([skills.map(({ name }) => name), otherSkills], [
    ['tidy'],
    [
      { key: 'skill:anthropic-skills:pdf', name: 'anthropic-skills:pdf', about: 'About pdf.', source: 'claude.ai', path: at('home/.claude/skills/synced/ann_shop/pdf/SKILL.md'), state: 'name-only', decidedIn: 'user' },
      { key: 'skill:claude-api', name: 'claude-api', about: '', source: 'built-in', state: 'on', decidedIn: 'project' },
    ],
  ]);
});

test('Each hook is told with its event, what it runs for, the script that it runs and the line of the settings that has it; one with words of its own goes by them', async () => {
  const { at, where } = await homeWith({
    'home/.claude/settings.json': { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [ran('node "C:/my hooks/lint.cjs" --fix')] }], Stop: [{ hooks: [ran('echo done'), { type: 'prompt', prompt: 'Is it done?' }] }] } },
    'shop/.claude/settings.json': { hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [ran('sh "$CLAUDE_PROJECT_DIR/check.sh"')] }, { matcher: 'Bash', hooks: [{ ...ran('echo pushed'), if: 'Bash(git push *)', statusMessage: 'Looking at the push' }] }] } },
  });
  const { hooks } = await claudeHarness(where);

  assert.deepEqual(hooks, [
    { key: 'hook:PostToolUse:node "C:/my hooks/lint.cjs" --fix', event: 'PostToolUse', matcher: 'Bash', type: 'command', runs: 'node "C:/my hooks/lint.cjs" --fix', script: 'C:/my hooks/lint.cjs', scope: 'user', from: { path: at('home/.claude/settings.json'), line: 9 } },
    { key: 'hook:Stop:echo done', event: 'Stop', matcher: '', type: 'command', runs: 'echo done', scope: 'user', from: { path: at('home/.claude/settings.json'), line: 19 } },
    { key: 'hook:Stop:Is it done?', event: 'Stop', matcher: '', type: 'prompt', runs: 'Is it done?', scope: 'user', from: { path: at('home/.claude/settings.json'), line: 23 } },
    { key: 'hook:PostToolUse:sh "$CLAUDE_PROJECT_DIR/check.sh"', event: 'PostToolUse', matcher: 'Edit|Write', type: 'command', runs: 'sh "$CLAUDE_PROJECT_DIR/check.sh"', script: `${where.cwd}/check.sh`, scope: 'project', from: { path: at('shop/.claude/settings.json'), line: 9 } },
    { key: 'hook:PostToolUse:Looking at the push', event: 'PostToolUse', matcher: 'Bash', when: 'Bash(git push *)', type: 'command', runs: 'echo pushed', scope: 'project', from: { path: at('shop/.claude/settings.json'), line: 18 } },
  ]);
});

test('The MCP servers are those of the user, of the project, of this folder and of the plugins; secrets in how they start are left out', async () => {
  const { at, where } = await homeWith({
    'home/.claude.json': {
      mcpServers: { docs: { command: 'npx', args: ['docs', '--api-key=abc', '--token', 'abc', '-v'], env: { KEY: 'abc' } } },
      projects: {},
    },
    'shop/.mcp.json': { mcpServers: { stock: { type: 'http', url: 'https://stock.example/mcp?key=abc', headers: { Authorization: 'abc' } } } },
    'home/.claude/settings.json': { enabledPlugins: { 'mail@official': true } },
    'home/.claude/plugins/installed_plugins.json': { plugins: { 'mail@official': [{ scope: 'user', installPath: 'PLUGIN', version: '1.2.0' }] } },
  });
  const plugin = at('plugins/mail');
  await mkdir(plugin, { recursive: true });
  await writeFile(join(plugin, '.mcp.json'), JSON.stringify({ box: { command: 'box' } }));
  await writeFile(at('home/.claude/plugins/installed_plugins.json'), JSON.stringify({ plugins: { 'mail@official': [{ scope: 'user', installPath: plugin, version: '1.2.0' }] } }));
  await writeFile(where.stateFile, JSON.stringify({ mcpServers: { docs: { command: 'npx', args: ['docs', '--api-key=abc', '--token', 'abc', '-v'], env: { KEY: 'abc' } } }, projects: { [where.cwd.replaceAll('\\', '/')]: { mcpServers: { here: { command: 'here' } }, disabledMcpServers: ['plugin:mail:box'] } } }));
  const { servers } = await claudeHarness(where);

  assert.deepEqual(servers, [
    { key: 'server:docs', name: 'docs', scope: 'user', how: 'npx docs --api-key=… --token … -v', isOff: false },
    { key: 'server:here', name: 'here', scope: 'local', how: 'here', isOff: false },
    { key: 'server:stock', name: 'stock', scope: 'project', how: 'https://stock.example/mcp', isOff: false, from: at('shop/.mcp.json') },
    { key: 'server:plugin_mail_box', name: 'plugin:mail:box', scope: 'plugin', how: 'box', isOff: true, from: join(plugin, '.mcp.json'), plugin: 'mail@official' },
  ]);
});

test('A plugin is told with what it brings, whether it is on and where that is set; its skills and hooks are its own', async () => {
  const { at, where } = await homeWith({
    'plugins/kit/.claude-plugin/plugin.json': { name: 'kit' },
    'plugins/kit/skills/plan/SKILL.md': skill('plan'),
    'plugins/kit/agents/critic.md': '---\nname: critic\n---\n',
    'plugins/kit/hooks/hooks.json': { hooks: { Stop: [{ hooks: [ran('bash "${CLAUDE_PLUGIN_ROOT}/hooks/done.sh"')] }] } },
    'home/.claude.json': { pluginUsage: { 'kit@official': { usageCount: 7, lastUsedAt: 2000 } } },
  });
  await mkdir(at('home/.claude/plugins'), { recursive: true });
  await writeFile(at('home/.claude/plugins/installed_plugins.json'), JSON.stringify({ plugins: { 'kit@official': [{ scope: 'user', installPath: at('plugins/kit'), version: '2.0.0' }] } }));
  await writeFile(at('home/.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'kit@official': true, 'old@official': false } }));
  const { plugins, skills, hooks } = await claudeHarness(where);

  assert.deepEqual(plugins, [
    { id: 'kit@official', name: 'kit', marketplace: 'official', version: '2.0.0', isOn: true, folder: at('plugins/kit'), decidedIn: 'user', brings: { skills: 1, servers: 0, hooks: 1, agents: 1 }, uses: 7, lastUsedAt: 2000 },
    { id: 'old@official', name: 'old', marketplace: 'official', isOn: false, decidedIn: 'user', brings: { skills: 0, servers: 0, hooks: 0, agents: 0 } },
  ]);
  assert.deepEqual(skills.map(({ key, source, plugin, state }) => [key, source, plugin, state]), [['skill:kit:plan', 'kit', 'kit@official', 'on']]);
  assert.deepEqual(hooks.map(({ key, scope, plugin, script }) => [key, scope, plugin, script]), [['hook:Stop:bash "${CLAUDE_PLUGIN_ROOT}/hooks/done.sh"', 'plugin', 'kit@official', `${at('plugins/kit')}/hooks/done.sh`]]);
});

test('Nothing is there to tell where Claude Code has no files, and a file that is no JSON has none of its own', async () => {
  const { where } = await homeWith({ 'home/.claude/settings.json': '{ "hooks": ' });

  assert.deepEqual(await claudeHarness({ ...where, cwd: undefined }), { skills: [], otherSkills: [], hooks: [], servers: [], plugins: [] });
});
