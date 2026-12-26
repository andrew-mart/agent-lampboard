import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { parseCommand } from '../cli/args.js';
import { main, viewerPidFromHealth } from '../cli/main.js';
import { chooseStateDir } from '../cli/serve.js';
import { isTemporaryInstall } from '../cli/shortcut.js';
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
