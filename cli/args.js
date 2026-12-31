// @ts-check
// Arguments of the agent-lampboard command.
import { basename, isAbsolute, parse } from 'node:path';
import { parseArgs } from 'node:util';
import { paletteNamed, palettes } from '../public/model/palettes.js';
import { parseEditorCommand } from '../server/editor.js';

/**
 * @typedef {'serve' | 'background' | 'stop' | 'restart' | 'install-shortcut' | 'help' | 'version'} Action
 *
 * @typedef {object} Command
 * @property {Action} action
 * @property {number} port
 * @property {boolean} open A browser is opened at the page.
 * @property {boolean} startMenu The shortcut goes to the Start menu, not to the desktop.
 * @property {import('../public/model/palettes.js').Palette} palette
 * @property {readonly import('../server/app.js').PublicAddress[]} publicAddresses
 * @property {'on' | 'off'} herdr Off: it is not used even when found, the page only reads sessions.
 * @property {string} claudeCommand What starts Claude Code in a tab opened from the page.
 * @property {string | undefined} chatgptUsageFile The usage of the ChatGPT account, as a program of the user's reads it.
 * @property {string | undefined} claudeGptCommand What starts Claude Code through a GPT gateway.
 * @property {string} codexCommand
 * @property {string} agyCommand
 * @property {readonly import('../server/herdr-view.js').ShellVariable[]} restartEnv What a session restarted from the page
 *   starts with.
 * @property {import('../server/editor.js').EditorCommand | undefined} editor What opens a file of the file panel in an editor.
 * @property {string | undefined} vscode The VS Code CLI that runs VS Code in the browser at /vscode/.
 * @property {string | undefined} csharpServer The C# language server that looks names up in the file panel.
 * @property {readonly string[]} browse The folders whose files the page opens by their path.
 * @property {string | undefined} computers The settings file of the other computers whose files open here (computers.js), if not
 *   the one looked for.
 * @property {string | undefined} nameRules The file with the rules that a model names new sessions by. Without it they get no names.
 */

/** Flags that each select the action of the same name; with none of them — serve. */
const actionFlags = /** @type {const} */ (['background', 'stop', 'restart', 'install-shortcut', 'help', 'version']);

/** @satisfies {import('node:util').ParseArgsOptionsConfig} */
const options = {
  port: { type: 'string', short: 'p', default: '7788' },
  palette: { type: 'string', default: 'clay' },
  'public-url': { type: 'string', multiple: true, default: [] },
  'no-open': { type: 'boolean', default: false },
  'no-herdr': { type: 'boolean', default: false },
  'claude-command': { type: 'string', default: 'claude' },
  'claude-gpt-command': { type: 'string' },
  'chatgpt-usage-file': { type: 'string' },
  'codex-command': { type: 'string', default: 'codex' },
  'agy-command': { type: 'string', default: 'agy' },
  'restart-env': { type: 'string', multiple: true, default: [] },
  'editor-command': { type: 'string' },
  vscode: { type: 'string' },
  'csharp-server': { type: 'string' },
  browse: { type: 'string', multiple: true, default: [] },
  computers: { type: 'string' },
  'name-rules': { type: 'string' },
  background: { type: 'boolean', short: 'b', default: false },
  stop: { type: 'boolean', default: false },
  restart: { type: 'boolean', default: false },
  'install-shortcut': { type: 'boolean', default: false },
  'start-menu': { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
};

/** What an option expects, for who gave it something else. */
const expected = {
  port: 'a number from 1 to 65535',
  palette: `one of ${palettes.join(', ')}`,
  'public-url': 'the address the page is opened at from outside, such as https://viewer.example.com',
  'claude-command': 'the command that starts Claude Code in a terminal, such as claude',
  'chatgpt-usage-file': 'the whole path of a file, such as ~/quota.json',
  'claude-gpt-command': 'a command on one line',
  'codex-command': 'the command that starts Codex in a terminal, such as codex',
  'agy-command': 'the command that starts Antigravity CLI in a terminal, such as agy',
  'restart-env': 'NAME=VALUE, the value with no space, quote or $ in it',
  'editor-command': 'the name or the whole path of an editor with {path} for the file — and {line}, {project} if it takes them — such as "code --goto {path}:{line}"',
  vscode: 'the name or the whole path of the VS Code CLI that runs its web server — code-tunnel.exe of VS Code on Windows, code elsewhere',
  'csharp-server': "the name or the whole path of the C# language server's program — roslyn-language-server",
  browse: `the whole path of a folder, such as ${process.platform === 'win32' ? 'D:/projects' : '/srv/projects'} or ~/projects`,
  computers: 'the whole path of a settings file, such as ~/computers.json',
  'name-rules': 'the whole path of a text file, such as ~/name-rules.txt',
};

/** A command line that is not carried out; its message says why. */
class Refusal extends Error {}

/**
 * @param {readonly string[]} argv — arguments after the command name
 * @returns {{ ok: true, command: Command } | { ok: false, error: string }}
 */
export function parseCommand(argv) {
  try {
    return { ok: true, command: commandOf(optionsIn(argv).values) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, error: error.message };
    throw error;
  }
}

/** @param {readonly string[]} argv */
function optionsIn(argv) {
  try {
    return parseArgs({ args: [...argv], strict: true, tokens: true, options });
  } catch (error) {
    // an option there is none of, one without its value, and the like
    throw new Refusal(error instanceof Error ? error.message : String(error), { cause: error });
  }
}

/**
 * @param {ReturnType<typeof optionsIn>['values']} values
 * @returns {Command}
 */
function commandOf(values) {
  return {
    action: actionOf(values),
    port: portOf(values.port) ?? refuse('port', values.port),
    open: !values['no-open'],
    startMenu: values['start-menu'],
    palette: paletteNamed(values.palette) ?? refuse('palette', values.palette),
    publicAddresses: values['public-url'].map((url) => pageAddressOf(url) ?? refuse('public-url', url)),
    herdr: values['no-herdr'] ? 'off' : 'on',
    claudeCommand: oneLine(values['claude-command']) ?? refuse('claude-command', values['claude-command']),
    chatgptUsageFile: ifGiven(values['chatgpt-usage-file'], (file) => wholePathIn(file) ?? refuse('chatgpt-usage-file', file.trim())),
    claudeGptCommand: ifGiven(values['claude-gpt-command'], (command) => oneLine(command) ?? refuse('claude-gpt-command')),
    codexCommand: oneLine(values['codex-command']) ?? refuse('codex-command', values['codex-command']),
    agyCommand: oneLine(values['agy-command']) ?? refuse('agy-command', values['agy-command']),
    restartEnv: values['restart-env'].map((variable) => shellVariableOf(variable) ?? refuse('restart-env', variable)),
    editor: ifGiven(values['editor-command'], (command) => editorIn(command) ?? refuse('editor-command', command)),
    vscode: ifGiven(values.vscode, (program) => programIn(program) ?? refuse('vscode', program)),
    csharpServer: ifGiven(values['csharp-server'], (program) => programIn(program) ?? refuse('csharp-server', program)),
    browse: values.browse.map((folder) => wholePathIn(folder) ?? refuse('browse', folder.trim())),
    computers: ifGiven(values.computers, (file) => wholePathIn(file) ?? refuse('computers', file.trim())),
    nameRules: ifGiven(values['name-rules'], (file) => wholePathIn(file) ?? refuse('name-rules', file.trim())),
  };
}

/**
 * @param {keyof typeof expected} option
 * @param {string} [value] - if it is to be told
 * @returns {never}
 */
function refuse(option, value) {
  throw new Refusal(`Invalid --${option}${value === undefined ? '' : ` value "${value}"`}: expected ${expected[option]}.`);
}

/**
 * @template Value
 * @param {string | undefined} given
 * @param {(given: string) => Value} read
 * @returns {Value | undefined}
 */
function ifGiven(given, read) {
  return given === undefined ? undefined : read(given);
}

/**
 * @param {ReturnType<typeof optionsIn>['values']} values
 * @returns {Action}
 */
function actionOf(values) {
  const chosen = actionFlags.filter((flag) => values[flag]);
  if (chosen.length > 1) throw new Refusal(`Choose one action: ${chosen.map((flag) => `--${flag}`).join(' and ')} cannot be used together.`);
  return chosen[0] ?? 'serve';
}

/** @param {string} text */
function portOf(text) {
  const port = Number(text);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : undefined;
}

/** @param {string} text */
function notBlank(text) {
  return text.trim() || undefined;
}

/**
 * A command typed into a terminal and run with Enter: one line.
 * @param {string} text
 */
function oneLine(text) {
  const command = notBlank(text);
  return command === undefined || /[\r\n]/.test(command) ? undefined : command;
}

/**
 * A path that leads to the same place from any folder: a whole one, or one from the home folder (~/…). In the background the
 * viewer works in the home folder, where another one leads elsewhere.
 * @param {string} text
 */
function wholePathIn(text) {
  const path = text.trim();
  return isWhole(path) || /^~[\\/]/.test(path) ? path : undefined;
}

/**
 * On Windows a path from the root alone, \projects, is on whichever drive one works on: a whole one names it.
 * @param {string} path
 */
function isWhole(path) {
  return isAbsolute(path) && (process.platform !== 'win32' || parse(path).root.length > 1);
}

/**
 * A program that the viewer starts itself: its name, to be found among the programs there are, or its whole path, for the
 * same reason.
 * @param {string} text
 */
function programIn(text) {
  const program = notBlank(text);
  return program !== undefined && (isWhole(program) || basename(program) === program) ? program : undefined;
}

/** @param {string} text */
function editorIn(text) {
  const editor = parseEditorCommand(text.trim());
  return editor !== undefined && programIn(editor.program) !== undefined ? editor : undefined;
}

/**
 * The arguments for the process that is the viewer in the background: it just serves, and the browser is this one's to open.
 * @param {readonly string[]} argv — what parseCommand has taken
 * @returns {string[]}
 */
export function backgroundArguments(argv) {
  return ['--no-open', ...viewerOptions(argv)];
}

/**
 * The arguments for a shortcut to this command: it starts the viewer in the background.
 * @param {readonly string[]} argv — what parseCommand has taken
 * @returns {string[]}
 */
export function shortcutArguments(argv) {
  return ['--background', ...viewerOptions(argv)];
}

/**
 * What a command tells of the viewer: each option as it was given, so that a new one cannot be forgotten where the same viewer
 * is started another way. What is to be done now is not among it: the action, and where a shortcut goes.
 * @param {readonly string[]} argv
 * @returns {string[]}
 */
function viewerOptions(argv) {
  const given = optionsIn(argv).tokens.filter((token) => token.kind === 'option');
  const ofViewer = given.filter(({ name }) => name !== 'start-menu' && !actionFlags.some((flag) => flag === name));
  // a value in one word with its option: it may begin with a dash
  return ofViewer.map(({ name, value }) => (value === undefined ? `--${name}` : `--${name}=${value}`));
}

/**
 * A variable a session restarted starts with, typed into a shell ahead of its command: a name a shell takes, and a
 * value with nothing in it a shell would read otherwise than as written.
 * @param {string} text — a --restart-env value, NAME=VALUE
 * @returns {import('../server/herdr-view.js').ShellVariable | undefined}
 */
function shellVariableOf(text) {
  const parts = /^([A-Za-z_][A-Za-z0-9_]*)=([A-Za-z0-9_.,:\/@%+=-]*)$/.exec(text);
  return parts === null ? undefined : { name: parts[1] ?? '', value: parts[2] ?? '' };
}

/**
 * The address a viewer's page is opened at.
 * @param {string} text
 * @returns {import('../server/app.js').PublicAddress | undefined} — none for anything but http(s)://host[:port][/]: the
 *   page is served from the root
 */
export function pageAddressOf(text) {
  if (!URL.canParse(text)) return undefined;
  const url = new URL(text);
  const bare = url.pathname === '/' && url.search === '' && url.hash === '' && url.username === '' && url.password === '';
  return bare && (url.protocol === 'https:' || url.protocol === 'http:') ? { origin: url.origin, host: url.host } : undefined;
}
