// @ts-check
// Starting the viewer server in this process.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { homedir, uptime } from 'node:os';
import { basename, join } from 'node:path';
import { csharpKind, typescriptKind } from '../server/language-kinds.js';
import { createLanguageServers, hasWorkedIn } from '../server/language-servers.js';
import { createVsCode, desktopVsCode } from '../server/vscode.js';
import { bringForward } from '../server/window-front.js';
import { startServer } from '../server/app.js';
import { createDeskFiles } from '../server/desk-files.js';
import { moveToDesks } from '../server/desk-migration.js';
import { createDesks } from '../server/desks.js';
import { createDiagnosticsLog } from '../server/diagnostics.js';
import { createUploads } from '../server/uploads.js';
import { openViewerState } from '../server/viewer-state.js';
import { createPromptFiles } from '../server/prompt-files.js';
import { createComposer } from '../server/composer.js';
import { createTurnsByPlace } from '../server/turns.js';
import { latestRecords, readSessionRecords, runningRecords, startedSessions } from '../server/registry.js';
import { createHerdrRunner, findHerdr, herdrTurnedOff, paneIoOf, pasteAsTyped } from '../server/herdr.js';
import { createHerdrSocket, socketRunner } from '../server/herdr-socket.js';
import { createHerdrView } from '../server/herdr-view.js';
import { createCodexThreads, lockHeld } from '../server/codex-live.js';
import { connectCodex } from '../server/codex-connection.js';
import { createCodexModels, createCodexScreenStatus } from '../server/codex-status.js';
import { createAgyConversations } from '../server/agy-conversations.js';
import { agyProcessesAmong, agyStartedSessions, createAgyCheck, createAgyProcesses, processAlive, readAgyQueuedMode } from '../server/agy-live.js';
import { createAgyModels, readAgyModelsOutput } from '../server/agy-models.js';
import { createSessionIndex } from '../server/sessions.js';
import { createTerminals } from '../server/terminal.js';
import { readUsage, readChatGptUsage, readAgyUsage } from '../server/usage.js';
import { createLocalSystemUsage } from '../server/system-usage.js';
import { createLocalProcesses } from '../server/processes.js';
import { createLocalTabMemory } from '../server/tab-memory.js';
import { readSessionStatus } from '../server/session-status.js';
import { openInEditor } from '../server/editor.js';
import { createSystemEditor, shellOpen, startApart, windowsHandlers } from '../server/system-editor.js';
import { openInFileManager } from '../server/file-manager.js';
import { agyCommands, claudeCommands, codexCommands } from '../server/commands.js';
import { endProcess } from '../server/end-process.js';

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
 * desks chosen (desks.json), the images attached to prompts (uploads/), the log of the background server (server.log), and
 * what statuslines drop in, as the README tells: the account's usage (rate-limits.json) and what Antigravity CLI gave its
 * own last (agy-statusline.json).
 */
export const stateDir = chooseStateDir(homedir(), existsSync);

/**
 * The Claude Code folder: CLAUDE_CONFIG_DIR if it was relocated, otherwise ~/.claude.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function claudeDir(env) {
  return env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
}

/**
 * Claude Code's own state, its reading of the account's usage among it: .claude.json beside the relocated folder,
 * otherwise in the home folder.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
function claudeStateFile(env) {
  return join(env.CLAUDE_CONFIG_DIR ?? homedir(), '.claude.json');
}

/** @type {Readonly<Record<import('../server/herdr.js').HerdrTarget['source'], string>>} */
const herdrSources = {
  env: 'from this herdr pane (remembered for launches outside herdr)',
  saved: 'remembered from a previous launch inside herdr',
  path: 'from PATH',
};

/**
 * Language servers hold whole projects in memory: stopped after 20 minutes unasked. An answer is waited for 20 s — the
 * first after a big solution was read takes the longest.
 */
const languageServerLimits = { idleMs: 20 * 60_000, answerMs: 20_000, retryMs: 60_000, mostUses: 1000 };
/** herdr is asked what it shows at most this often: each call starts a process. */
const herdrRefreshMs = 3_000;
/** Claude Code started from the page is watched this long for the question whether to trust its folder: 30 s. */
const claudeTrustPace = { looks: 60, stepMs: 500 };
/** A session restarted from the page: its Claude Code is waited for this long to end before it is started again. */
const claudeEndPace = { waitMs: 10_000, stepMs: 100 };

/**
 * @typedef {object} SessionAgent — what an agent alone can tell of a session of its
 * @property {import('../server/app.js').IsRunning} holds — whether it has the session open now
 * @property {import('../server/app.js').ReadSessionStatus} [statusOf] - the model and effort it is at, when no status line
 *   wrote them (session-status.js)
 * @property {(cwd: string | undefined) => Promise<readonly import('../server/commands.js').SlashCommand[]>} commands — what
 *   the session's "/" offers in its folder
 */

/**
 * @param {{ port: number, about: import('../server/app.js').About, power?: import('../server/app.js').Power | undefined, palette: import('../public/model/palettes.js').Palette, publicAddresses: readonly import('../server/app.js').PublicAddress[], herdr: 'on' | 'off', claudeCommand: string, claudeGptCommand?: string | undefined, chatgptUsageFile?: string | undefined, codexCommand: string, agyCommand: string, restartEnv: readonly import('../server/herdr-view.js').ShellVariable[], editor: import('../server/editor.js').EditorCommand | undefined, vscode: string | undefined, csharpServer: string | undefined, browse: readonly string[], computers: readonly import('../server/other-viewer.js').Computer[] }} options
 * @returns {Promise<{ url: string, close: () => void }>}
 */
export async function serve({ port, about, power, palette, publicAddresses, herdr, claudeCommand, claudeGptCommand, chatgptUsageFile, codexCommand, agyCommand, restartEnv, editor, vscode, csharpServer, browse, computers }) {
  await mkdir(stateDir, { recursive: true });
  const state = openViewerState(stateDir);
  const { run, via, note } = await herdrToUse(herdr, state.savedHerdr);
  const claude = claudeDir(process.env);
  // a record left behind by a Claude Code ended with the computer, or killed, is no session open
  const bootedAt = Date.now() - uptime() * 1000;
  const readRecords = async () => runningRecords(await readSessionRecords(join(claude, 'sessions')), { alive: processAlive, bootedAt });
  const usageFiles = { claudeState: claudeStateFile(process.env), rateLimits: join(stateDir, 'rate-limits.json') };
  // agy's usage: what it gave its status line last, if that drops it here
  const agyStatusLine = join(stateDir, 'agy-statusline.json');
  // Codex's sessions beside Claude Code's: none while it has never run here
  const codexHome = process.env.CODEX_HOME ?? join(homedir(), '.codex');
  // Antigravity CLI's conversations as well: none while it has never run here
  const agyHome = join(homedir(), '.gemini', 'antigravity-cli');
  // a new tab starts agy where it has run: its home is there
  const agyHere = await stat(agyHome).then((info) => info.isDirectory(), () => false);
  const agyCheck = createAgyCheck({ alive: processAlive, agyAmong: agyProcessesAmong, now: Date.now });
  const agyProcesses = createAgyProcesses({ home: agyHome, agyOnes: agyCheck.agyOnes });
  // agy's available models and their effort levels: cached in memory, pre-warmed asynchronously when agy is installed;
  // falls back to ~/.agent-lampboard/agy-models.txt when the viewer runs apart from agy (e.g. a separate container)
  const agyModelsFile = join(stateDir, 'agy-models.txt');
  const agyModels = agyHere ? createAgyModels({ read: () => readAgyModelsOutput(agyCommand), fallback: () => readFile(agyModelsFile, 'utf8').catch(() => '') }) : undefined;
  if (agyModels !== undefined) void agyModels.list().catch(() => undefined);
  // the sessions open with no transcript yet: Claude Code's, and agy's runs before their first message
  const started = async () => [...startedSessions(await readRecords()), ...agyStartedSessions(await agyProcesses.open())];
  const index = createSessionIndex(join(claude, 'projects'), { summaryBudgetMs: 1500, missRetryMs: 2000, codexRoot: join(codexHome, 'sessions'), agy: createAgyConversations(agyHome), started });
  const codexThreads = createCodexThreads({ home: codexHome, summaryOf: index.summaryOf, held: lockHeld });
  const turns = createTurnsByPlace();
  const herdrView = createHerdrView({
    herdr: run,
    turns,
    readRecords,
    codexThreads: codexThreads.open,
    codexPrompts: index.codexPrompts,
    state,
    refreshMs: herdrRefreshMs,
    trust: claudeTrustPace,
    claudeCommand,
    claudeGptCommand,
    claudeModelOf: index.claudeModelOf,
    hasTranscript: async (session) => (await index.find(session)) !== undefined,
    codexCommand,
    agyCommand: agyHere ? agyCommand : undefined,
    agyRuns: agyProcesses.open,
    agySeen: agyCheck.vouch,
    listed: () => index.list(),
    restart: { env: restartEnv, shell: process.platform === 'win32' ? 'powershell' : 'posix', endProcess: (pid, program) => endProcess(pid, claudeEndPace, program) },
  });
  // the notes and files pinned for a piece of work, on desks in the folders worked in (desks.js): a session's is its herdr
  // workspace's, else the one of the folder it started in — Codex's, the folder it runs in
  const deskFiles = createDeskFiles();
  const desks = createDesks({
    registry: join(stateDir, 'desks.json'),
    files: deskFiles,
    limit: 200,
    place: async (id) => {
      const session = await index.info(id);
      if (session === undefined) return undefined;
      const { sessions: workspaces } = await herdrView.workspacesOf([session]);
      return { startedIn: session.agent === 'codex' ? session.cwd : session.startedIn, workspace: workspaces[id] };
    },
  });
  await moveNotesOntoDesks({ index, herdrView, files: deskFiles, desks });
  const composer = createComposer({ herdr: run, turns, find: herdrView.find, agyQueuedMode: () => readAgyQueuedMode(agyHome) });
  // Read the current model even before a new turn records the change.
  const codexModels = createCodexModels(join(codexHome, 'models_cache.json'));
  const codexScreenStatus = createCodexScreenStatus({
    screenOf: async (id) => {
      const seen = await herdrView.seenIn(id);
      if (seen?.agent !== 'codex') return undefined;
      const reply = await run(['pane', 'read', seen.pane, '--source', 'visible', '--format', 'text']);
      return reply.ok ? reply.text : undefined;
    },
    models: codexModels,
    now: Date.now,
    rereadMs: 2000,
  });
  /** @type {Readonly<Record<import('../public/model/composer.js').Agent, SessionAgent>>} */
  const agents = {
    claude: {
      holds: async (id) => latestRecords(await readRecords()).has(id),
      commands: (cwd) => claudeCommands({ config: claude, cwd }),
    },
    agy: {
      holds: agyProcesses.holds,
      statusOf: agyProcesses.statusOf,
      commands: (cwd) => agyCommands({ config: join(homedir(), '.gemini', 'config'), cwd }),
    },
    codex: {
      holds: codexThreads.holds,
      statusOf: codexScreenStatus,
      commands: (cwd) => codexCommands({ home: codexHome, user: homedir(), cwd }),
    },
  };
  /** @type {import('../server/app.js').IsRunning} */
  const isRunning = async (id) => {
    for (const agent of Object.values(agents)) if (await agent.holds(id)) return true;
    return false;
  };
  /** @type {import('../server/app.js').ReadSessionStatus} */
  const sessionStatus = async (id) => {
    const written = await readSessionStatus(join(stateDir, 'session-status'), id);
    if (written !== undefined) return written;
    for (const agent of Object.values(agents)) {
      const told = await agent.statusOf?.(id);
      if (told !== undefined) return told;
    }
    return undefined;
  };
  // A terminal on the page: through herdr's socket a screen is read in a millisecond or two, so it is read every 40 ms
  // while typing; through the herdr program every call starts a process, a tenth of a second.
  const terminals = createTerminals({ io: paneIoOf(run), quickMs: via === 'socket' ? 40 : 200, slowMs: via === 'socket' ? 500 : 1000, quickForMs: 4000 });
  // VS Code in the browser, its token kept beside the viewer's other files — named by the port: another viewer on this
  // computer has a VS Code of its own
  // with no editor given, on Windows a file opens with the program set for its kind (system-editor.js); elsewhere the
  // viewer has no editor
  const systemEditor = process.platform === 'win32' ? createSystemEditor({ handlersOf: windowsHandlers, run: startApart, openAsShell: shellOpen, bringForward }) : undefined;
  // the computer's own VS Code, for a browser on it — on Windows, opened by the viewer in the background, it is brought
  // before the browser
  const desktopProgram = vscode === undefined ? undefined : desktopVsCode(vscode, process.platform);
  const vscodeServer =
    vscode === undefined
      ? undefined
      : createVsCode({
          command: [vscode],
          desktop: desktopProgram === undefined ? undefined : [desktopProgram],
          tokenFile: join(stateDir, `vscode-token-${port}`),
          bringForward: () => {
            if (process.platform === 'win32' && desktopProgram !== undefined) bringForward(basename(desktopProgram).replace(/\.exe$/i, ''));
          },
        });
  const kinds = [typescriptKind(), csharpServer === undefined ? undefined : csharpKind(csharpServer)].filter((kind) => kind !== undefined);
  const languageServers = createLanguageServers({ kinds, isWorkedIn: async (folder) => hasWorkedIn(folder, (await index.snapshot()).sessions), ...languageServerLimits });
  const server = await startServer({
    index,
    meetingFile: join(stateDir, 'meetings.sqlite'),
    power,
    host: '127.0.0.1',
    port,
    pollMs: 400,
    changesEveryMs: 2000,
    composer,
    bookmarks: state.bookmarks,
    checks: state.checks,
    later: state.later,
    desks,
    pins: state.pins,
    seen: state.seen,
    kept: state.kept,
    diagnostics: createDiagnosticsLog(join(stateDir, 'diagnostics.jsonl'), { maxBytes: 5_000_000 }),
    uploads: createUploads(join(stateDir, 'uploads')),
    promptFiles: createPromptFiles(join(stateDir, 'prompts')),
    about,
    palette,
    publicAddresses,
    herdrView,
    terminals,
    usage: () => readUsage(usageFiles),
    system: createLocalSystemUsage(),
    processes: createLocalProcesses(),
    tabMemory: createLocalTabMemory(run),
    chatgptUsage: () => readChatGptUsage(chatgptUsageFile, Date.now()),
    agyUsage: () => readAgyUsage(agyStatusLine, Date.now()),
    connectVoice: () => connectCodex(codexHome),
    codexModels: codexModels.choices,
    agyModels: agyModels === undefined ? async () => [] : agyModels.list,
    agyRewound: agyProcesses.rewound,
    phrases: state.phrases,
    agyCompact: state.agyCompact,
    sessionStatus,
    isRunning,
    browse,
    computers,
    editor: editor !== undefined ? (path, line) => openInEditor(editor, path, line) : systemEditor,
    fileManager: openInFileManager,
    commands: ({ agent, cwd }) => agents[agent].commands(cwd),
    vscode: vscodeServer,
    languageServers,
    codexInUse: async () => (await codexThreads.open()).length > 0,
  });
  const url = `http://127.0.0.1:${server.port}/`;
  console.log(`Agent Lampboard ${about.version}: ${url}`);
  for (const publicAddress of publicAddresses) console.log(`Also answers at ${publicAddress.origin}/ — keep it behind a login such as Cloudflare Access`);
  console.log(`Sessions: ${join(claude, 'projects')}`);
  console.log(note);
  if (vscode !== undefined) console.log(`VS Code: ${vscode} — in the browser at ${url}vscode/ once a page asks for it.`);
  if (csharpServer !== undefined) console.log(`C# language server: ${csharpServer} — started once a name is looked up in a C# file.`);
  if (browse.length > 0) console.log(`Files open by their path in: ${browse.join(', ')}`);
  for (const { name, folders, viewer } of computers) console.log(`Files of ${name} — ${folders.join(', ')} — open through the viewer there, ${viewer.origin}/`);
  return {
    url,
    close: () => {
      vscodeServer?.close();
      languageServers.close();
      server.close();
    },
  };
}

/**
 * The notes and files pinned per project folder before desks, moved onto desks once (desk-migration.js), with every
 * session's folder read first. The move going wrong is told and the viewer starts: the old files are as they were, and
 * the move runs again on the next start.
 * @param {{ index: ReturnType<typeof createSessionIndex>, herdrView: ReturnType<typeof createHerdrView>, files: import('../server/desk-files.js').DeskFiles, desks: import('../server/desks.js').Desks }} parts
 */
async function moveNotesOntoDesks({ index, herdrView, files, desks }) {
  const report = join(stateDir, 'desks-moved.json');
  if (await stat(report).then(() => true, () => false)) return;
  console.log('Moving the notes and pinned files onto desks, in the folders worked in…');
  try {
    const sessions = await everySummary(index);
    const { sessions: workspaces } = await herdrView.workspacesOf(sessions);
    const orphans = join(stateDir, 'orphaned');
    const moved = await moveToDesks({ notes: join(stateDir, 'notes.json'), history: join(stateDir, 'notes-history.json'), pins: join(stateDir, 'pins.json'), report, orphans, files, desks, sessions, workspaceOf: (id) => workspaces[id] });
    if (!moved.moved) return;
    const count = (/** @type {'notes' | 'pins'} */ what) => moved.desks.reduce((sum, desk) => sum + desk[what], 0);
    const kept = moved.desks.filter((desk) => desk.orphaned).length;
    console.log(`Moved onto ${moved.desks.length} desks: ${count('notes')} notes, ${count('pins')} files pinned${kept === 0 ? '' : ` — ${kept} of them kept in ${orphans}, their folders no longer known`}; what went where: ${report}`);
  } catch (error) {
    console.error('The notes and pinned files were not moved onto desks; the old files are as they were, and the move runs again on the next start', error);
  }
}

/**
 * The sessions, every one's summary made: the list makes them a while at a time, so it is asked again until no more come.
 * @param {ReturnType<typeof createSessionIndex>} index
 */
async function everySummary(index) {
  for (let unknown = Number.POSITIVE_INFINITY; ; ) {
    const sessions = await index.list();
    const left = sessions.filter((session) => session.startedIn === undefined && session.cwd === undefined).length;
    if (left === 0 || left >= unknown) return sessions;
    unknown = left;
  }
}

/**
 * The herdr the viewer types prompts and finds workspaces through, and the log line about it.
 * @param {'on' | 'off'} use
 * @param {import('../server/viewer-state.js').ViewerState['savedHerdr']} saved
 * @returns {Promise<{ run: import('../server/composer.js').RunHerdr, via: 'socket' | 'program', note: string }>} — via: how
 *   herdr is reached: its socket, when known — a millisecond or two a call — or its program, a tenth of a second
 */
async function herdrToUse(use, saved) {
  if (use === 'off') return { run: herdrTurnedOff, via: 'program', note: 'herdr: off (--no-herdr) — the viewer only reads sessions.' };
  const herdr = await findHerdr(process.env, saved);
  // the program pastes nothing: without the socket a text to paste goes in typed
  const program = pasteAsTyped(createHerdrRunner(herdr));
  const note = `herdr: ${herdr.bin} — ${herdrSources[herdr.source]}. Without herdr the viewer only reads sessions.`;
  if (herdr.socketPath === undefined) return { run: program, via: 'program', note };
  return { run: socketRunner(createHerdrSocket(herdr.socketPath), program), via: 'socket', note: `${note} Talks to it through its socket.` };
}

/** @param {string} url */
export function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true })
    .on('error', () => console.log(`Open ${url} in your browser.`))
    .unref();
}
