import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { backgroundArguments, parseCommand, shortcutArguments } from '../cli/args.js';
import { main, viewerPidFromHealth } from '../cli/main.js';
import { chooseStateDir } from '../cli/serve.js';
import { commandLine, isTemporaryInstall } from '../cli/shortcut.js';
import { agyHome } from '../test-support/agy-home.js';
import { freePort } from '../test-support/free-port.js';
import { listeningHerdr } from '../test-support/listening-herdr.js';
import { programOf } from '../test-support/program.js';
import { tempDir } from '../test-support/temp-dir.js';

test('isTemporaryInstall_Should_RecognizeNpxCacheOnEverySystem', () => {
  assert.equal(isTemporaryInstall('C:\\Users\\a\\AppData\\Local\\npm-cache\\_npx\\1f2e\\node_modules\\agent-lampboard\\bin\\agent-lampboard.js'), true);
  assert.equal(isTemporaryInstall('/home/a/.npm/_npx/1f2e/node_modules/agent-lampboard/bin/agent-lampboard.js'), true);
  assert.equal(isTemporaryInstall('C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\agent-lampboard\\bin\\agent-lampboard.js'), false);
  assert.equal(isTemporaryInstall('D:\\dev\\agent-lampboard\\bin\\agent-lampboard.js'), false);
});

// By the rules of CommandLineToArgvW, which node.exe goes by too: a backslash is one wherever no quote follows, and before a
// quote two are one, so that one at the end of a quoted argument would take the closing quote for a letter
test('The arguments of a shortcut are written as Windows takes them apart again', () => {
  const written = {
    '--no-herdr': '--no-herdr',
    '--browse=D:\\garden\\': '--browse=D:\\garden\\',
    '--browse=D:\\my shed': '"--browse=D:\\my shed"',
    '--browse=D:\\my shed\\': '"--browse=D:\\my shed\\\\"',
    '--agy-command=agy --model "Gemini 4"': '"--agy-command=agy --model \\"Gemini 4\\""',
    '--agy-command="C:\\my agy\\"': '"--agy-command=\\"C:\\my agy\\\\\\""',
    '--agy-command="agy"': '"--agy-command=\\"agy\\""',
    '': '""',
  };

  assert.deepEqual(Object.keys(written).map((argument) => commandLine([argument])), Object.values(written));
  assert.equal(commandLine(Object.keys(written)), Object.values(written).join(' '));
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

/** What a command line says, one that is taken. @param {readonly string[]} argv */
function commandOf(argv) {
  const parsed = parseCommand(argv);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.command;
}

test('parseCommand_Should_ServeAndOpenBrowserByDefault', () => {
  assert.deepEqual(commandOf([]), {
    action: 'serve',
    port: 7788,
    open: true,
    startMenu: false,
    palette: 'clay',
    publicAddresses: [],
    herdr: 'on',
    claudeCommand: 'claude',
    chatgptUsageFile: undefined,
    claudeGptCommand: undefined,
    codexCommand: 'codex',
    agyCommand: 'agy',
    restartEnv: [],
    editor: undefined,
    vscode: undefined,
    csharpServer: undefined,
    browse: [],
    computers: undefined,
    nameRules: undefined,
  });
});

test('parseCommand_Should_ReadActionPortAndBrowserFlag', () => {
  const plain = commandOf([]);

  assert.deepEqual(commandOf(['--background', '--port', '7800', '--no-open']), { ...plain, action: 'background', port: 7800, open: false });
  assert.deepEqual(commandOf(['--install-shortcut', '--start-menu']), { ...plain, action: 'install-shortcut', startMenu: true });
  assert.deepEqual([commandOf(['-v']).action, commandOf(['--help']).action], ['version', 'help']);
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
      { program: 'rider64.exe', args: ['{project}', '--line', '{line}', '{path}'] },
      undefined,
      { ok: false, error: 'Invalid --editor-command value "rider64.exe --line {line}": expected the name or the whole path of an editor with {path} for the file — and {line}, {project} if it takes them — such as "code --goto {path}:{line}".' },
    ],
  );
});

// VS Code in the browser runs when the viewer is given the VS Code CLI to start it with — a path with spaces as it is;
// a path of nothing is none
test('parseCommand_Should_ReadVsCodeCli', () => {
  const program = resolve('/Program Files/Microsoft VS Code/bin/code-tunnel.exe');
  const given = parseCommand(['--vscode', program]);
  const blank = parseCommand(['--vscode', '  ']);
  const server = parseCommand(['--csharp-server', ' roslyn-language-server ']);
  const noServer = parseCommand(['--csharp-server', '']);

  assert.deepEqual(
    [given.ok && given.command.vscode, server.ok && server.command.csharpServer, noServer.ok, blank],
    [program, 'roslyn-language-server', false, { ok: false, error: 'Invalid --vscode value "  ": expected the name or the whole path of the VS Code CLI that runs its web server — code-tunnel.exe of VS Code on Windows, code elsewhere.' }],
  );
});

// The viewer starts these from the folder it works in, which is the home folder in the background: another path would lead to
// another program there, or to none
test('A program that the viewer starts itself is given by its name or by its whole path', () => {
  const programs = ['code', resolve('/opt/Some Editor/code'), './code', 'bin/code', '../code', '~/bin/code'];
  /** @param {readonly string[]} argv */
  const isTaken = (argv) => parseCommand(argv).ok;

  const taken = programs.map((program) => [isTaken(['--vscode', program]), isTaken(['--csharp-server', program]), isTaken(['--editor-command', `"${program}" {path}`])]);

  const [yes, no] = [[true, true, true], [false, false, false]];
  assert.deepEqual(taken, [yes, yes, no, no, no, no]);
  assert.deepEqual(parseCommand(['--vscode', 'bin/code']), { ok: false, error: 'Invalid --vscode value "bin/code": expected the name or the whole path of the VS Code CLI that runs its web server — code-tunnel.exe of VS Code on Windows, code elsewhere.' });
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
  const given = parseCommand(['--claude-gpt-command', 'claude-via-gpt', '--chatgpt-usage-file', '~/agent/quota.json']);
  const multiline = parseCommand(['--claude-gpt-command', 'claude\nother']);

  assert.deepEqual([given.ok && given.command.claudeGptCommand, given.ok && given.command.chatgptUsageFile, multiline.ok], ['claude-via-gpt', '~/agent/quota.json', false]);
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
  const projects = resolve('/srv/projects');
  const given = parseCommand(['--browse', projects, '--browse', ' ~/projects ']);
  const refused = ['projects', '../projects', ' '].map((folder) => parseCommand(['--browse', folder]));

  assert.deepEqual([none.ok && none.command.browse, given.ok && given.command.browse, refused.map((parsed) => parsed.ok)], [[], [projects, '~/projects'], [false, false, false]]);
  const [first] = refused;
  assert.match(first?.ok === false ? first.error : '', /^Invalid --browse value "projects": expected the whole path of a folder, such as \S+ or ~\/projects\.$/);
});

// The viewer in the background, and the one that a shortcut starts, may be on another drive than the command was given on
test('On Windows a whole path names its drive, or the computer that shares it', { skip: process.platform !== 'win32' }, () => {
  const paths = ['D:\\garden', 'D:/garden', '\\\\shed\\garden', '\\garden', '/garden', 'D:garden'];

  const taken = paths.map((path) => [parseCommand(['--browse', path]).ok, parseCommand(['--vscode', path]).ok]);

  const [yes, no] = [[true, true], [false, false]];
  assert.deepEqual(taken, [yes, yes, yes, no, no, no]);
});

test('parseCommand_Should_ReadFileOfChatGptUsage_AndRejectOneNotWhole', () => {
  /** @param {string} path */
  const file = (path) => {
    const parsed = parseCommand(['--chatgpt-usage-file', path]);
    return parsed.ok ? parsed.command.chatgptUsageFile : parsed.error;
  };
  const absolute = join(tempDir('cli-'), 'quota.json');

  assert.deepEqual([file(absolute), file(' ~/quota.json ')], [absolute, '~/quota.json']);
  assert.deepEqual(['quota.json', '../quota.json', ' '].map((path) => file(path)), [
    'Invalid --chatgpt-usage-file value "quota.json": expected the whole path of a file, such as ~/quota.json.',
    'Invalid --chatgpt-usage-file value "../quota.json": expected the whole path of a file, such as ~/quota.json.',
    'Invalid --chatgpt-usage-file value "": expected the whole path of a file, such as ~/quota.json.',
  ]);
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

test('The rules that sessions are named by are read from a whole path', () => {
  const rules = (/** @type {string} */ path) => {
    const parsed = parseCommand(['--name-rules', path]);
    return parsed.ok ? parsed.command.nameRules : parsed.error;
  };
  const absolute = join(tempDir('cli-'), 'rules.txt');

  assert.deepEqual([rules(absolute), rules(' ~/rules.txt ')], [absolute, '~/rules.txt']);
  assert.equal(rules('rules.txt'), 'Invalid --name-rules value "rules.txt": expected the whole path of a text file, such as ~/name-rules.txt.');
});

// However it was given: by its short name, together with another, in one word with its value — the only way for a value that
// begins with a dash — or more than once
test('The viewer in the background, and one that a shortcut starts, are given every option that the command was', () => {
  const options = [
    ...['--palette', 'moss', '--no-herdr', '--public-url', 'https://garden.example.com', '--public-url=https://shed.example.com:8443/'],
    ...['--claude-command', 'my-claude', '--claude-gpt-command', 'my-claude-gpt', '--codex-command', 'codex --yolo', '--agy-command=agy --model "Gemini 4"'],
    ...['--restart-env', 'GARDEN=beans', '--restart-env=SHED=', '--chatgpt-usage-file', '~/quota.json', '--vscode=-code', '--csharp-server', 'roslyn-language-server'],
    ...['--editor-command', `"${resolve('/opt/Some Editor/editor')}" {path} {line}`, '--browse', resolve('/srv/garden'), '--browse', '~/a shed', '--computers', '~/computers.json', '--name-rules', '~/rules.txt'],
  ];

  for (const given of [['--background', '--port', '7801'], ['-bp', '7801'], ['--restart', '-p7801', '--no-open']]) {
    const started = commandOf(backgroundArguments([...given, ...options]));
    assert.deepEqual(started, { ...commandOf([...given, ...options]), action: 'serve', open: false });
  }
  // a shortcut opens the browser, as this command does, unless it was told not to
  for (const given of [['--install-shortcut'], ['--install-shortcut', '--start-menu', '--no-open', '--port', '7801']]) {
    const started = commandOf(shortcutArguments([...given, ...options]));
    assert.deepEqual(started, { ...commandOf([...given, ...options]), action: 'background', startMenu: false });
  }
});

// Told in the terminal it was started from: in the background the mistake would be in the log alone, the viewer that ran
// stopped already, and the window that a shortcut starts in is closed before anyone reads it
for (const { what, option, content } of [
  { what: 'the settings of the other computers', option: 'computers', content: '[{ "name": "PC" }]' },
  // each question to the model would fail
  { what: 'the rules that sessions are named by, which are not there', option: 'name-rules', content: undefined },
]) {
  test(`A mistake in ${what} starts no viewer, stops none and makes no shortcut to one`, async (t) => {
    const folder = tempDir('cli-');
    const [file, noOthers] = [join(folder, 'settings'), join(folder, 'no-others.json')];
    if (content !== undefined) await writeFile(file, content);
    await writeFile(noOthers, '[]');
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
    for (const action of [[], ['--background'], ['--restart'], ['--install-shortcut']]) exits.push(await main([...action, '--no-open', '--port', port, '--computers', noOthers, `--${option}`, file]));

    assert.deepEqual({ exits, asked }, { exits: [2, 2, 2, 2], asked: 0 });
    for (const { arguments: [line] } of told.mock.calls) assert.ok(String(line).includes(file), String(line));
  });
}

const binPath = fileURLToPath(new URL('../bin/agent-lampboard.js', import.meta.url));

/**
 * What the environment tells the command of a user with this home folder and no program installed: an agent of whoever runs
 * the tests is not to be started.
 * @param {string} home
 */
const environmentAt = (home) => ({ ...process.env, PATH: join(home, 'no-programs'), HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), CODEX_HOME: join(home, 'codex') });

/**
 * A viewer started by its command, in a process of its own, for a user with this home folder.
 * @param {import('node:test').TestContext} t
 * @param {string} home
 * @param {readonly string[]} options
 * @param {Readonly<Record<string, string>>} [more] - of the environment
 * @returns {Promise<string>} — its address
 */
async function startedFor(t, home, options, more) {
  const port = String(await freePort());
  const env = { ...environmentAt(home), ...more };
  const viewer = spawn(process.execPath, [binPath, '--no-open', '--port', port, ...options], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => viewer.kill());
  for await (const said of viewer.stdout.iterator({ destroyOnReturn: false })) if (String(said).includes('Press Ctrl+C')) break;
  return `http://127.0.0.1:${port}`;
}

/**
 * Files put into a home, by their paths there.
 * @param {string} home
 * @returns {(path: string, content: string | object) => Promise<void>}
 */
const putInto = (home) => async (path, content) => {
  await mkdir(dirname(join(home, path)), { recursive: true });
  await writeFile(join(home, path), typeof content === 'string' ? content : JSON.stringify(content));
};

test('The viewer started by its command finds what each agent keeps, where that agent keeps it', async (t) => {
  const home = tempDir('cli-home-');
  const put = putInto(home);
  const [claude, codex, agy] = ['3f2c9a50-1111-4222-8333-944455556666', '01a13634-a2b7-7c90-ae35-9f11f984db97', 'c2da1db1-1271-4baa-aac2-0f4026b2453a'];
  const at = '2026-11-09T09:00:00.000Z';
  const garden = join(home, 'garden');
  // the user's own skills, and those of the project the sessions are in
  for (const skill of ['claude/skills/weed', 'garden/.claude/skills/rake', '.agents/skills/spade', 'garden/.agents/skills/hoe', '.gemini/config/skills/graft']) {
    await put(`${skill}/SKILL.md`, `---\nname: ${basename(skill)}\n---\n`);
  }
  await put(`claude/projects/shop/${claude}.jsonl`, { type: 'user', uuid: 'u1', timestamp: at, cwd: garden, promptSource: 'typed', message: { role: 'user', content: 'Water the beans' } });
  // Claude Code open before the viewer was started, with nothing said in it yet: this test's process stands for its own
  const silent = '7d4e1b20-2222-4333-8444-955566667777';
  await put(`claude/sessions/${process.pid}.json`, { pid: process.pid, sessionId: silent, cwd: garden, kind: 'interactive', status: 'idle', startedAt: Date.now() - 1000, updatedAt: 1 });
  await put(`codex/sessions/2026/11/09/rollout-2026-11-09T09-00-00-${codex}.jsonl`, { timestamp: at, ordinal: 0, type: 'session_meta', payload: { id: codex, cwd: garden, source: 'cli' } });
  await put('codex/prompts/prune.md', 'Prune them');
  await put('codex/models_cache.json', { models: [{ slug: 'gpt-6-luna', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }], default_reasoning_level: 'low' }] });
  await cp(await agyHome({ conversations: [{ id: agy, request: 'Pick the apples', summary: { title: 'Apples', folder: pathToFileURL(garden).href } }], typedIn: [agy] }), join(home, '.gemini', 'antigravity-cli'), { recursive: true });
  await put('claude/.claude.json', { cachedUsageUtilization: { fetchedAtMs: 1, utilization: { five_hour: { utilization: 41 } } } });
  await put('.agent-lampboard/agy-statusline.json', { model: { id: 'gemini-4' }, quota: { 'gemini-5h': { remaining_fraction: 0.65, reset_time: '2099-01-01T00:00:00.000Z' } } });
  await put('.agent-lampboard/agy-models.txt', 'gemini-4\tGemini 4\n');
  await put('quota.json', { at: 1, status: 200, limits: { five_hour: { used_percentage: 28, resets_at: 4_070_908_800 } } });

  const origin = await startedFor(t, home, ['--no-herdr', '--agy-command', 'no-such-program', '--chatgpt-usage-file', '~/quota.json']);
  /** @param {string} address */
  const ask = async (address) => (await fetch(origin + address)).json();

  const sessions = await ask('/api/sessions');
  assert.deepEqual(sessions.map((/** @type {{ agent: string, id: string }} */ { agent, id }) => `${agent} ${id}`).toSorted(), [`agy ${agy}`, `claude ${claude}`, `claude ${silent}`, `codex ${codex}`]);
  const kept = ['/weed', '/rake', '/prompts:prune', '$spade', '$hoe', '/graft', '/hoe'];
  /** @param {string} session */
  const offeredIn = async (session) => {
    const names = (await ask(`/api/commands?session=${session}`)).map((/** @type {{ name: string }} */ { name }) => name);
    return kept.filter((name) => names.includes(name));
  };
  assert.deepEqual([await offeredIn(claude), await offeredIn(codex), await offeredIn(agy)], [['/weed', '/rake'], ['/prompts:prune', '$spade', '$hoe'], ['/graft', '/hoe']]);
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

// Reading a C# project runs what its build files say
test('A name in C# is looked up by the language server that the command line gives, in a project that a session has worked in', async (t) => {
  const home = tempDir('cli-home-');
  const put = putInto(home);
  const garden = join(home, 'garden');
  await put('claude/projects/garden/3f2c9a50-1111-4222-8333-944455556666.jsonl', { type: 'user', uuid: 'u1', cwd: garden, promptSource: 'typed', message: { role: 'user', content: 'Water the beans' } });
  await put('garden/Garden.slnx', '<Solution><Project Path="Garden.csproj" /></Solution>');
  await put('garden/Garden.csproj', '<Project />');
  await put('garden/Plants.cs', 'class Beans {}\nclass Peas : Beans {}\n');
  const server = await programOf(fileURLToPath(new URL('../test-support/stand-in-language-server.mjs', import.meta.url)));
  const origin = await startedFor(t, home, ['--no-herdr', '--csharp-server', server]);

  const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Viewer': '1' };
  const question = JSON.stringify({ path: join(garden, 'Plants.cs'), name: 'Beans', line: 2, column: 14, intent: 'definition' });
  const lookUp = async () => (await fetch(`${origin}/api/names`, { method: 'POST', headers, body: question })).json();
  // it reads the project first
  let found = await lookUp();
  for (let looks = 0; found.error === 'loading' && looks < 200; looks++) {
    await delay(50);
    found = await lookUp();
  }

  assert.deepEqual({ error: found.error, lines: found.definitions?.map((/** @type {{ line: number }} */ { line }) => line) }, { error: undefined, lines: [1] });
});

test('The viewer started by its command has what the command line tells of it', async (t) => {
  const home = tempDir('cli-home-');
  const put = putInto(home);
  await put('others.json', [{ name: 'Laptop', folders: ['/home/ben'], viewer: 'http://127.0.0.1:1' }]);
  // an editor that writes down what it was to open
  await put('editor.mjs', "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('opened.txt', import.meta.url), process.argv.slice(2).join(' '));\n");
  await put('beans.txt', 'Water them');
  const editorCommand = `"${process.execPath}" "${join(home, 'editor.mjs')}" {path} {line}`;

  const origin = await startedFor(t, home, ['--no-herdr', '--palette', 'moss', '--browse', home, '--computers', join(home, 'others.json'), '--editor-command', editorCommand, '--public-url', 'https://garden.example.com']);

  const { browse, computers, editor } = await (await fetch(`${origin}/api/machine`)).json();
  assert.deepEqual({ browse, names: computers.map((/** @type {{ name: string }} */ { name }) => name), editor }, { browse: [home], names: ['Laptop'], editor: true });
  assert.match(await (await fetch(origin)).text(), /data-palette="moss"/);
  /** @type {http.IncomingMessage} */
  const outside = await new Promise((done) => http.get(origin, { headers: { Host: 'garden.example.com' } }, done));
  assert.equal(outside.resume().statusCode, 200);
  const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Viewer': '1' };
  const file = join(home, 'beans.txt');
  await fetch(`${origin}/api/open-in-editor`, { method: 'POST', headers, body: JSON.stringify({ path: file, line: 12 }) });
  const opened = () => readFile(join(home, 'opened.txt'), 'utf8').catch(() => '');
  for (let looks = 0; looks < 200 && (await opened()) === ''; looks++) await delay(50);
  assert.equal(await opened(), `${file} 12`);
});

// It has no window, and what it says goes to its log: nobody sees at once that it is not as it was asked to be
test('The viewer put in the background is the one that the command line asks for, until it is stopped', async (t) => {
  const home = tempDir('cli-home-');
  const port = String(await freePort());
  /** The command run to its end. @param {...string} options */
  const run = (...options) => promisify(execFile)(process.execPath, [binPath, ...options, '--no-open', '--port', port], { env: environmentAt(home) });
  t.after(() => run('--stop'));
  const shown = async () => {
    const page = await (await fetch(`http://127.0.0.1:${port}`)).text();
    const { browse } = await (await fetch(`http://127.0.0.1:${port}/api/machine`)).json();
    return { palette: /data-palette="(\w+)"/.exec(page)?.[1], browse };
  };

  await run('--background', '--no-herdr', '--palette', 'moss', '--browse', home);
  assert.deepEqual(await shown(), { palette: 'moss', browse: [home] });

  await run('--restart', '--no-herdr', '--palette', 'sea');
  assert.deepEqual(await shown(), { palette: 'sea', browse: [] });

  await run('--stop');
  await assert.rejects(fetch(`http://127.0.0.1:${port}`));
});
