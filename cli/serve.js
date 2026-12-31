// @ts-check
// Starting the viewer in this process: what the command line and the environment say it is to be, and what it says of itself.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openInEditor } from '../server/editor.js';
import { wholePath } from '../server/files.js';
import { reachHerdr } from '../server/herdr-socket.js';
import { findHerdr, herdrTurnedOff } from '../server/herdr.js';
import { createNamingModel } from '../server/naming-model.js';
import { createLocalSystemEditor } from '../server/system-editor.js';
import { thisComputer } from '../server/this-computer.js';
import { openViewerState } from '../server/viewer-state.js';
import { startViewer } from '../server/viewer.js';

/**
 * The viewer's settings and log folder: ~/.agent-lampboard on a fresh machine, or an existing ~/.claude-code-webview
 * while one is still in place without ~/.agent-lampboard.
 * @param {string} home
 * @param {(path: string) => boolean} hasFolder
 * @returns {string}
 */
export function chooseStateDir(home, hasFolder) {
  const fresh = join(home, '.agent-lampboard');
  const legacy = join(home, '.claude-code-webview');
  return !hasFolder(fresh) && hasFolder(legacy) ? legacy : fresh;
}

/**
 * The folder with the viewer's settings and logs. It holds what the viewer keeps over its restarts (viewer-state.js), the
 * log of the background server (server.log), and what statuslines drop in, as the README tells: the account's usage
 * (rate-limits.json) and what Antigravity CLI gave its own last (agy-statusline.json).
 */
export const stateDir = chooseStateDir(homedir(), existsSync);

/** @type {Readonly<Record<import('../server/herdr.js').HerdrTarget['source'], string>>} */
const herdrSources = {
  env: 'from this herdr pane (remembered for launches outside herdr)',
  saved: 'remembered from a previous launch inside herdr',
  path: 'from PATH',
};

/**
 * @param {import('./args.js').Command} command
 * @param {Pick<import('../server/viewer.js').ViewerParts, 'about' | 'computers' | 'power'>} host — power: what puts this computer
 *   to sleep, from a launcher of its own
 * @returns {Promise<{ url: string, close: () => void }>}
 */
export async function serve(command, { about, computers, power }) {
  await mkdir(stateDir, { recursive: true });
  const state = openViewerState(stateDir);
  const { note, ...herdr } = await herdrToUse(command.herdr, state.savedHerdr);
  const agentSettings = agentSettingsOf(command, process.env);
  const { port, publicAddresses, editor, vscode, csharpServer, browse, nameRules } = command;
  const viewer = await startViewer({
    state,
    agentSettings,
    herdr,
    restartEnv: command.restartEnv,
    computer: thisComputer(),
    openInEditor: editor === undefined ? createLocalSystemEditor() : (path, line) => openInEditor(editor, path, line),
    vscodeCli: vscode,
    csharpServer,
    nameModel: nameRules === undefined ? undefined : createNamingModel({ rules: wholePath(nameRules, homedir()), env: process.env }),
    power,
    browse,
    computers,
    about,
    palette: command.palette,
    port,
    publicAddresses,
  });
  const url = `http://127.0.0.1:${viewer.port}/`;
  console.log(`Agent Lampboard ${about.version}: ${url}`);
  for (const publicAddress of publicAddresses) console.log(`Also answers at ${publicAddress.origin}/ — keep it behind a login such as Cloudflare Access`);
  console.log(`Sessions: ${join(agentSettings.claude.folder, 'projects')}`);
  console.log(note);
  if (vscode !== undefined) console.log(`VS Code: ${vscode} — in the browser at ${url}vscode/ once a page asks for it.`);
  if (csharpServer !== undefined) console.log(`C# language server: ${csharpServer} — started once a name is looked up in a C# file.`);
  if (nameRules !== undefined) console.log(`New sessions are named by Claude Haiku, through your Claude Code, by the rules in ${nameRules}`);
  if (browse.length > 0) console.log(`Files open by their path in: ${browse.join(', ')}`);
  for (const { name, folders, viewer: there } of computers) console.log(`Files of ${name} — ${folders.join(', ')} — open through the viewer there, ${there.origin}/`);
  return {
    url,
    close() {
      viewer.close();
      state.close();
    },
  };
}

/**
 * Where the agents keep their files — each in its own folder at home, unless the environment says that it was put elsewhere —
 * and what starts them.
 * @param {import('./args.js').Command} command
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {import('../server/agents.js').AgentSettings}
 */
function agentSettingsOf({ claudeCommand, claudeGptCommand, codexCommand, chatgptUsageFile, agyCommand }, env) {
  const home = homedir();
  const usageFile = chatgptUsageFile === undefined ? undefined : wholePath(chatgptUsageFile, home);
  return {
    claude: {
      folder: env.CLAUDE_CONFIG_DIR ?? join(home, '.claude'),
      stateFile: join(env.CLAUDE_CONFIG_DIR ?? home, '.claude.json'),
      command: claudeCommand,
      gptCommand: claudeGptCommand,
    },
    agy: { folder: join(home, '.gemini'), command: agyCommand },
    codex: { folder: env.CODEX_HOME ?? join(home, '.codex'), command: codexCommand, chatgptUsageFile: usageFile },
  };
}

/**
 * The herdr the viewer types prompts and finds workspaces through, and the log line about it.
 * @param {'on' | 'off'} use
 * @param {import('../server/viewer-state.js').ViewerState['savedHerdr']} saved
 * @returns {Promise<import('../server/herdr-socket.js').ReachedHerdr & { note: string }>}
 */
async function herdrToUse(use, saved) {
  if (use === 'off') return { run: herdrTurnedOff, isQuick: false, note: 'herdr: off (--no-herdr) — the viewer only reads sessions.' };
  const target = await findHerdr(process.env, saved);
  const herdr = reachHerdr(target);
  const note = `herdr: ${target.bin} — ${herdrSources[target.source]}. Without herdr the viewer only reads sessions.`;
  return { ...herdr, note: herdr.isQuick ? `${note} Talks to it through its socket.` : note };
}

/** @param {string} url */
export function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true })
    .on('error', () => console.log(`Open ${url} in your browser.`))
    .unref();
}
