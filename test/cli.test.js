import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCommand } from '../cli/args.js';
import { main, viewerPidFromHealth } from '../cli/main.js';
import { chooseStateDir } from '../cli/serve.js';
import { isTemporaryInstall } from '../cli/shortcut.js';
import { agyHome } from '../test-support/agy-home.js';
import { listeningHerdr } from '../test-support/listening-herdr.js';
import { tempDir } from '../test-support/temp-dir.js';

test('isTemporaryInstall_Should_RecognizeNpxCacheOnEverySystem', () => {
  assert.equal(isTemporaryInstall('C:\\Users\\a\\AppData\\Local\\npm-cache\\_npx\\1f2e\\node_modules\\agent-lampboard\\bin\\agent-lampboard.js'), true);
  assert.equal(isTemporaryInstall('/home/a/.npm/_npx/1f2e/node_modules/agent-lampboard/bin/agent-lampboard.js'), true);
  assert.equal(isTemporaryInstall('C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\agent-lampboard\\bin\\agent-lampboard.js'), false);
  assert.equal(isTemporaryInstall('D:\\dev\\agent-lampboard\\bin\\agent-lampboard.js'), false);
});

test('chooseStateDir_Should_UseAgentLampboardByDefault_AndFallBackToExistingLegacyFolder', () => {
  const home = '/home/ann';
  const fresh = join(home, '.agent-lampboard');
  const legacy = join(home, '.claude-code-webview');

  assert.equal(chooseStateDir(home, () => false), fresh);
  assert.equal(chooseStateDir(home, (path) => path === legacy), legacy);
  assert.equal(chooseStateDir(home, (path) => path === fresh || path === legacy), fresh);
});

test('viewerPidFromHealth_Should_AcceptAgentLampboardAndLegacyName_AndRejectOtherPrograms', () => {
  assert.equal(viewerPidFromHealth({ name: 'agent-lampboard', version: '0.1.0', pid: 4120 }), 4120);
  assert.equal(viewerPidFromHealth({ name: 'claude-code-webview', version: '0.1.0', pid: 3180 }), 3180);
  assert.equal(viewerPidFromHealth({ name: 'other-server', pid: 4120 }), undefined);
  assert.equal(viewerPidFromHealth(undefined), undefined);
});

test('parseCommand_Should_ServeAndOpenBrowserByDefault', () => {
  assert.deepEqual(parseCommand([]), { ok: true, command: { action: 'serve', port: 7788, open: true, startMenu: false, palette: 'clay', publicAddresses: [], herdr: 'on', claudeCommand: 'claude', codexCommand: 'codex', agyCommand: 'agy', restartEnv: [], editor: undefined, vscode: undefined, csharpServer: undefined, browse: [] } });
});

test('parseCommand_Should_ReadActionPortAndBrowserFlag', () => {
  assert.deepEqual(parseCommand(['--background', '--port', '7800', '--no-open']), {
    ok: true,
    command: { action: 'background', port: 7800, open: false, startMenu: false, palette: 'clay', publicAddresses: [], herdr: 'on', claudeCommand: 'claude', codexCommand: 'codex', agyCommand: 'agy', restartEnv: [], editor: undefined, vscode: undefined, csharpServer: undefined, browse: [] },
  });
  assert.deepEqual(parseCommand(['--install-shortcut', '--start-menu']), {
    ok: true,
    command: { action: 'install-shortcut', port: 7788, open: true, startMenu: true, palette: 'clay', publicAddresses: [], herdr: 'on', claudeCommand: 'claude', codexCommand: 'codex', agyCommand: 'agy', restartEnv: [], editor: undefined, vscode: undefined, csharpServer: undefined, browse: [] },
  });
  assert.deepEqual(
    [parseCommand(['-v']), parseCommand(['--help'])].map((parsed) => parsed.ok && parsed.command.action),
    ['version', 'help'],
  );
});

test('parseCommand_Should_RejectInvalidPortConflictingActionsAndUnknownOptions', () => {
  assert.deepEqual(parseCommand(['--port', '99999']), { ok: false, error: 'Invalid --port value "99999": expected a number from 1 to 65535.' });
  assert.deepEqual(parseCommand(['--stop', '--restart']), { ok: false, error: 'Choose one action: --stop and --restart cannot be used together.' });
  assert.equal(parseCommand(['--colour']).ok, false);
});

test('parseCommand_Should_ReadPaletteThatTellsThisViewerFromAnotherOneAndRejectUnknownOnes', () => {
  const parsed = parseCommand(['--palette', 'sea']);

  assert.equal(parsed.ok && parsed.command.palette, 'sea');
  assert.deepEqual(parseCommand(['--palette', 'neon']), { ok: false, error: 'Invalid --palette value "neon": expected one of clay, sea, moss, plum.' });
});

// Behind a tunnel the page is opened at a public address, and its requests carry that Host and Origin
test('parseCommand_Should_ReadPublicAddressesThePageIsOpenedAt', () => {
  const parsed = parseCommand(['--public-url', 'https://viewer.example.com', '--public-url', 'https://old.example.com:8443/']);

  assert.deepEqual(parsed.ok && parsed.command.publicAddresses, [
    { origin: 'https://viewer.example.com', host: 'viewer.example.com' },
    { origin: 'https://old.example.com:8443', host: 'old.example.com:8443' },
  ]);
});

// The page is served from the root of the address, over http or https
test('parseCommand_Should_RejectPublicUrlThatIsNotJustAnAddress', () => {
  for (const value of ['https://viewer.example.com/viewer', 'https://viewer.example.com/?a=1', 'ftp://viewer.example.com', 'viewer.example.com']) {
    const parsed = parseCommand(['--public-url', value]);

    const told = parsed.ok ? 'accepted' : parsed.error;
    assert.ok(told.startsWith(`Invalid --public-url value "${value}"`), `${value}: ${told}`);
  }
});

// herdr is used when it is found; --no-herdr keeps the viewer read-only even then
test('parseCommand_Should_TurnHerdrOffOnRequest', () => {
  assert.deepEqual(
    [parseCommand([]), parseCommand(['--no-herdr'])].map((parsed) => parsed.ok && parsed.command.herdr),
    ['on', 'off'],
  );
});

// A file opens in the editor of the viewer's computer when the viewer is given the editor's command, with a place for
// the file; without one there is no editor
test('parseCommand_Should_ReadEditorCommand', () => {
  const given = parseCommand(['--editor-command', 'rider64.exe {project} --line {line} {path}']);
  const none = parseCommand([]);
  const blind = parseCommand(['--editor-command', 'rider64.exe --line {line}']);

  assert.deepEqual(
    [given.ok && given.command.editor, none.ok && none.command.editor, blind],
    [
      { text: 'rider64.exe {project} --line {line} {path}', command: { program: 'rider64.exe', args: ['{project}', '--line', '{line}', '{path}'] } },
      undefined,
      { ok: false, error: 'Invalid --editor-command value "rider64.exe --line {line}": expected the command of an editor with {path} for the file — and {line}, {project} if it takes them — such as "code --goto {path}:{line}".' },
    ],
  );
});

// VS Code in the browser runs when the viewer is given the VS Code CLI to start it with — a path with spaces as it is;
// a path of nothing is none
test('parseCommand_Should_ReadVsCodeCli', () => {
  const given = parseCommand(['--vscode', 'C:/Program Files/Microsoft VS Code/bin/code-tunnel.exe']);
  const blank = parseCommand(['--vscode', '  ']);
  const server = parseCommand(['--csharp-server', ' roslyn-language-server ']);
  const noServer = parseCommand(['--csharp-server', '']);

  assert.deepEqual(
    [given.ok && given.command.vscode, server.ok && server.command.csharpServer, noServer.ok, blank],
    ['C:/Program Files/Microsoft VS Code/bin/code-tunnel.exe', 'roslyn-language-server', false, { ok: false, error: 'Invalid --vscode value "  ": expected the VS Code CLI that runs its web server — code-tunnel.exe of VS Code on Windows, code elsewhere.' }],
  );
});

// A tab opened from the page starts Claude Code with "claude", or with the command the viewer is given — a wrapper of
// one's own; a command of nothing is no command
test('parseCommand_Should_ReadCommandThatStartsClaudeCode', () => {
  const given = parseCommand(['--claude-command', 'claude-fast']);
  const empty = parseCommand(['--claude-command', ' ']);

  assert.deepEqual(
    [given.ok && given.command.claudeCommand, empty],
    ['claude-fast', { ok: false, error: 'Invalid --claude-command value " ": expected the command that starts Claude Code in a terminal, such as claude.' }],
  );
});

test('parseCommand_Should_KeepSeparateGptLauncher_AndRejectMultilineCommands', () => {
  const given = parseCommand(['--claude-gpt-command', 'claude-via-gpt', '--chatgpt-usage-file', 'C:/agent/quota.json']);
  const multiline = parseCommand(['--claude-gpt-command', 'claude\nother']);

  assert.deepEqual([given.ok && given.command.claudeGptCommand, given.ok && given.command.chatgptUsageFile, multiline.ok], ['claude-via-gpt', 'C:/agent/quota.json', false]);
});

// A session restarted from the page starts again with the variables given, each NAME=VALUE: a name a shell takes, a
// value with nothing a shell would read otherwise than as written — no space, quote or $
test('parseCommand_Should_ReadVariablesSessionsRestartWith_AndRejectThoseAShellWouldReadOtherwise', () => {
  const given = parseCommand(['--restart-env', 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1', '--restart-env', 'SHOP_ENV=staging-2']);
  const refused = ['1ST=a', 'NAME', 'A=b c', "A='x'", 'A=$HOME'].map((variable) => parseCommand(['--restart-env', variable]).ok);

  assert.deepEqual(
    { variables: given.ok && given.command.restartEnv, refused },
    {
      variables: [
        { name: 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP', value: '1' },
        { name: 'SHOP_ENV', value: 'staging-2' },
      ],
      refused: [false, false, false, false, false],
    },
  );
});

// Antigravity CLI as well: "agy", or the command the viewer is given — with options of one's own; a command of nothing
// is no command
test('parseCommand_Should_ReadCommandThatStartsAgy', () => {
  const plain = parseCommand([]);
  const given = parseCommand(['--agy-command', 'agy --dangerously-skip-permissions']);
  const empty = parseCommand(['--agy-command', ' ']);

  assert.deepEqual(
    [plain.ok && plain.command.agyCommand, given.ok && given.command.agyCommand, empty],
    ['agy', 'agy --dangerously-skip-permissions', { ok: false, error: 'Invalid --agy-command value " ": expected the command that starts Antigravity CLI in a terminal, such as agy.' }],
  );
});

// Codex as well: "codex", or the command the viewer is given — with options of one's own; a command of nothing is no
// command
test('parseCommand_Should_ReadCommandThatStartsCodex', () => {
  const given = parseCommand(['--codex-command', 'codex --yolo']);
  const empty = parseCommand(['--codex-command', ' ']);

  assert.deepEqual(
    [given.ok && given.command.codexCommand, empty],
    ['codex --yolo', { ok: false, error: 'Invalid --codex-command value " ": expected the command that starts Codex in a terminal, such as codex.' }],
  );
});

// The folders whose files the page opens by their path: each a whole path — the viewer in the background works in no
// folder of its user's, and one from there would be another folder — or one from the home folder; none unless given
test('parseCommand_Should_ReadFoldersToBrowse_AndRejectOneNotWhole', () => {
  const none = parseCommand([]);
  const given = parseCommand(['--browse', '/srv/projects', '--browse', ' ~/projects ']);
  const refused = ['projects', '../projects', ' '].map((folder) => parseCommand(['--browse', folder]));

  assert.deepEqual(
    { none: none.ok && none.command.browse, given: given.ok && given.command.browse, refused: refused.map((parsed) => parsed.ok), told: refused[0] },
    { none: [], given: ['/srv/projects', '~/projects'], refused: [false, false, false], told: { ok: false, error: 'Invalid --browse value "projects": expected the whole path of a folder, such as /srv/projects or ~/projects.' } },
  );
});

test('parseCommand_Should_ReadFileOfOtherComputers_AndRejectOneNotWhole', () => {
  /** @param {readonly string[]} argv */
  const file = (argv) => {
    const parsed = parseCommand(argv);
    return parsed.ok ? parsed.command.computers : parsed.error;
  };
  const absolute = join(tempDir('cli-'), 'computers.json');

  assert.deepEqual([file([]), file(['--computers', absolute]), file(['--computers', ' ~/computers.json '])], [undefined, absolute, '~/computers.json']);
  assert.match(file(['--computers', 'computers.json']) ?? '', /--computers.*computers\.json/);
});

// Told in the terminal it was started from: in the background the mistake would be in the log alone, the viewer that ran
// stopped already
test('A mistake in the settings of the other computers starts no viewer, and stops none', async (t) => {
  const file = join(tempDir('cli-'), 'computers.json');
  await writeFile(file, '[{ "name": "PC" }]');
  let asked = 0;
  const running = http.createServer((_, response) => {
    asked++;
    response.writeHead(404).end();
  });
  await new Promise((done) => running.listen(0, '127.0.0.1', () => done(undefined)));
  t.after(() => running.close());
  const address = running.address();
  const port = String(typeof address === 'object' && address !== null ? address.port : 0);
  const told = t.mock.method(console, 'error', () => undefined);

  const exits = [];
  for (const action of [[], ['--background'], ['--restart']]) exits.push(await main([...action, '--no-open', '--port', port, '--computers', file]));

  assert.deepEqual({ exits, asked }, { exits: [2, 2, 2], asked: 0 });
  for (const { arguments: [line] } of told.mock.calls) assert.ok(String(line).includes(file), String(line));
});

/**
 * A viewer started by its command, in a process of its own, for a user with this home folder and no program installed: an
 * agent of whoever runs the tests is not to be started.
 * @param {import('node:test').TestContext} t
 * @param {string} home
 * @param {readonly string[]} options
 * @param {Readonly<Record<string, string>>} [more] - of the environment
 * @returns {Promise<string>} — its address
 */
async function startedFor(t, home, options, more) {
  const free = http.createServer();
  await new Promise((done) => free.listen(0, '127.0.0.1', () => done(undefined)));
  const address = free.address();
  const port = String(typeof address === 'object' && address !== null ? address.port : 0);
  await new Promise((done) => free.close(done));
  const env = { ...process.env, PATH: join(home, 'no-programs'), HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), CODEX_HOME: join(home, 'codex'), ...more };
  const viewer = spawn(process.execPath, [fileURLToPath(new URL('../bin/agent-lampboard.js', import.meta.url)), '--no-open', '--port', port, ...options], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => viewer.kill());
  for await (const said of viewer.stdout.iterator({ destroyOnReturn: false })) if (String(said).includes('Press Ctrl+C')) break;
  return `http://127.0.0.1:${port}`;
}

test('The viewer started by its command finds what each agent keeps, where that agent keeps it', async (t) => {
  const home = tempDir('cli-home-');
  const [claude, codex, agy] = ['3f2c9a50-1111-4222-8333-944455556666', '01a13634-a2b7-7c90-ae35-9f11f984db97', 'c2da1db1-1271-4baa-aac2-0f4026b2453a'];
  /** @param {string} path @param {string | object} content */
  const put = async (path, content) => {
    await mkdir(dirname(join(home, path)), { recursive: true });
    await writeFile(join(home, path), typeof content === 'string' ? content : JSON.stringify(content));
  };
  const at = '2026-11-09T09:00:00.000Z';
  await put(`claude/projects/shop/${claude}.jsonl`, { type: 'user', uuid: 'u1', timestamp: at, promptSource: 'typed', message: { role: 'user', content: 'Water the beans' } });
  await put('claude/skills/weed/SKILL.md', '---\nname: weed\n---\n');
  await put(`codex/sessions/2026/11/09/rollout-2026-11-09T09-00-00-${codex}.jsonl`, { timestamp: at, ordinal: 0, type: 'session_meta', payload: { id: codex, cwd: home, source: 'cli' } });
  await put('codex/prompts/prune.md', 'Prune them');
  await put('codex/models_cache.json', { models: [{ slug: 'gpt-6-luna', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }], default_reasoning_level: 'low' }] });
  await cp(await agyHome({ conversations: [{ id: agy, request: 'Pick the apples', summary: { title: 'Apples', folder: 'file:///home/ann/garden' } }], typedIn: [agy] }), join(home, '.gemini', 'antigravity-cli'), { recursive: true });
  await put('.gemini/config/skills/graft/SKILL.md', '---\nname: graft\n---\n');
  await put('claude/.claude.json', { cachedUsageUtilization: { fetchedAtMs: 1, utilization: { five_hour: { utilization: 41 } } } });
  await put('.agent-lampboard/agy-statusline.json', { model: { id: 'gemini-4' }, quota: { 'gemini-5h': { remaining_fraction: 0.65, reset_time: '2099-01-01T00:00:00.000Z' } } });
  await put('.agent-lampboard/agy-models.txt', 'gemini-4\tGemini 4\n');
  await put('quota.json', { at: 1, status: 200, limits: { five_hour: { used_percentage: 28, resets_at: 4_070_908_800 } } });

  const origin = await startedFor(t, home, ['--no-herdr', '--agy-command', 'no-such-program', '--chatgpt-usage-file', join(home, 'quota.json')]);
  /** @param {string} address */
  const ask = async (address) => (await fetch(origin + address)).json();

  const sessions = await ask('/api/sessions');
  assert.deepEqual(Object.fromEntries(sessions.map((/** @type {{ agent: string, id: string }} */ { agent, id }) => [agent, id])), { claude, codex, agy });
  const offered = await Promise.all([claude, codex, agy].map(async (session) => (await ask(`/api/commands?session=${session}`)).map((/** @type {{ name: string }} */ { name }) => name)));
  assert.deepEqual(offered.map((names) => ['/weed', '/prompts:prune', '/graft'].filter((name) => names.includes(name))), [['/weed'], ['/prompts:prune'], ['/graft']]);
  const used = await Promise.all(['/api/usage', '/api/usage/codex', '/api/usage/agy'].map(async (address) => (await ask(address)).fiveHour?.percent));
  assert.deepEqual(used, [41, 28, 35]);
  assert.deepEqual([(await ask('/api/codex/models')).models.length, (await ask('/api/agy/models')).models.length], [1, 1]);
});

test('A new tab starts each agent by the command that the command line gives for it, in the herdr that the environment names', async (t) => {
  const home = tempDir('cli-home-');
  await mkdir(join(home, '.gemini', 'antigravity-cli'), { recursive: true });
  const shell = { workspace_id: 'w1', tab_id: 'w1:t1', pane_id: 'w1:p1', terminal_id: 'terminal-1', cwd: home };
  const tab = { workspace_id: 'w1', tab_id: 'w1:t1', number: 1, label: 'beans', agent_status: 'unknown' };
  /** @type {Readonly<Record<string, object>>} */
  const results = {
    'session.snapshot': { snapshot: { workspaces: [{ workspace_id: 'w1', number: 1, label: 'garden' }], tabs: [tab], panes: [shell], agents: [], layouts: [] } },
    'tab.create': { tab: { tab_id: 'w1:t2' }, root_pane: { pane_id: 'w1:p2' } },
    'pane.read': { read: { text: '~ $' } },
  };
  const herdr = await listeningHerdr(t, ({ method }) => ({ result: results[method] ?? {} }));
  const commands = ['--claude-command', 'my-claude', '--claude-gpt-command', 'my-claude-gpt', '--codex-command', 'my-codex', '--agy-command', 'my-agy'];
  const origin = await startedFor(t, home, commands, { HERDR_BIN_PATH: 'no-herdr', HERDR_SOCKET_PATH: herdr.socketPath });

  const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Viewer': '1' };
  for (const start of ['claude', 'claude-gpt', 'codex', 'agy']) {
    await fetch(`${origin}/api/herdr/createTab`, { method: 'POST', headers, body: JSON.stringify({ tab: tab.tab_id, start }) });
  }

  const typed = herdr.requests.filter(({ method }) => method === 'pane.send_text').map(({ params }) => params);
  assert.deepEqual(typed, ['my-claude', 'my-claude-gpt', 'my-codex', 'my-agy'].map((text) => ({ pane_id: 'w1:p2', text })));
});

test('The viewer started by its command has what the command line tells of it', async (t) => {
  const home = tempDir('cli-home-');
  const others = join(home, 'others.json');
  await writeFile(others, JSON.stringify([{ name: 'Laptop', folders: ['/home/ben'], viewer: 'http://127.0.0.1:1' }]));

  const origin = await startedFor(t, home, ['--no-herdr', '--palette', 'moss', '--browse', home, '--computers', others, '--editor-command', 'no-such-editor {path}', '--public-url', 'https://garden.example.com']);

  const { browse, computers, editor } = await (await fetch(`${origin}/api/machine`)).json();
  assert.deepEqual({ browse, names: computers.map((/** @type {{ name: string }} */ { name }) => name), editor }, { browse: [home], names: ['Laptop'], editor: true });
  assert.match(await (await fetch(origin)).text(), /data-palette="moss"/);
  /** @type {http.IncomingMessage} */
  const outside = await new Promise((done) => http.get(origin, { headers: { Host: 'garden.example.com' } }, done));
  assert.equal(outside.resume().statusCode, 200);
});
