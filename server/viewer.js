// @ts-check
// A viewer put together: what it keeps, the agents, herdr and the computer it runs on, joined into the server that a page
// talks to. cli/serve.js starts one as the command line says. Whoever starts one with something made up — herdr, how busy the
// computer is — gives that in place of the real thing.
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { createAgents, holderOf } from './agents.js';
import { startServer } from './app.js';
import { claudeHarness, readsBothRules, settingsOf } from './claude-harness.js';
import { askingCodex } from './codex-asking.js';
import { connectCodex } from './codex-connection.js';
import { codexSetUps } from './codex-harness.js';
import { createComposer } from './composer.js';
import { createContextReading } from './context-reading.js';
import { createDeskFiles } from './desk-files.js';
import { moveNotesOntoDesks } from './desk-migration.js';
import { createDesks, workFolderOf } from './desks.js';
import { wholePath } from './files.js';
import { createHarnessSwitches } from './harness-switches.js';
import { createHarness } from './harness.js';
import { createHerdrView } from './herdr-view.js';
import { paneIoOf } from './herdr.js';
import { csharpKind, typescriptKind } from './language-kinds.js';
import { createLanguageServers, hasWorkedIn } from './language-servers.js';
import { createNaming } from './naming.js';
import { readStory } from './session-story.js';
import { createTabMemory } from './tab-memory.js';
import { createTerminals } from './terminal.js';
import { createLocalVsCode } from './vscode.js';

/**
 * What a viewer is made of.
 * @typedef {object} ViewerParts
 * @property {import('./viewer-state.js').ViewerState} state What it keeps, in its folder.
 * @property {import('./agents.js').AgentSettings} agentSettings Where each agent keeps its files, and what starts it.
 * @property {import('./herdr-socket.js').ReachedHerdr} herdr What carries out its commands.
 * @property {readonly import('./herdr-view.js').ShellVariable[]} restartEnv Claude Code starts again with these.
 * @property {import('./this-computer.js').ThisComputer} computer
 * @property {import('./editor.js').OpenEditor | undefined} openInEditor Without it the page offers no editor of the computer's.
 * @property {string | undefined} vscodeCli VS Code's command line, for VS Code in the browser and the computer's own.
 * @property {string | undefined} csharpServer Roslyn's language server. Without it names in C# are looked for as words.
 * @property {import('./naming.js').NamingParts['ask'] | undefined} nameModel It makes up names for the sessions. Without it they have none.
 * @property {import('./api/computer.js').Power | undefined} power
 * @property {readonly string[]} browse The folders whose files open by a path typed into the page.
 * @property {readonly import('./other-viewer.js').Computer[]} computers The other computers whose files open here.
 * @property {import('./api/computer.js').About} about
 * @property {import('../public/model/palettes.js').Palette} palette The page's colours.
 * @property {number} port 0 is any free one.
 * @property {readonly import('./app.js').PublicAddress[]} publicAddresses Where else the page is opened at.
 */

/** Only this computer reaches the viewer. What lets others in stands in front of it. */
const host = '127.0.0.1';
/** herdr is asked what it shows at most this often: each call may start a process. */
const herdrRefreshMs = 3000;
/** So long after it has named the new sessions, the viewer looks for others, whether a page is open or not. */
const namingPauseMs = 3000;
/** How often a transcript that a page follows is read, and what every page shows is looked at. */
const readPace = { pollMs: 400, changesEveryMs: 2000 };
/**
 * A terminal on the page is read quickly for a while after it changed or was typed into. Through herdr's socket a screen
 * comes in a millisecond or two; through the herdr program every call starts a process, a tenth of a second.
 */
const terminalPace = { bySocket: { quickMs: 40, slowMs: 500 }, byProgram: { quickMs: 200, slowMs: 1000 }, quickForMs: 4000 };
/**
 * Language servers hold whole projects in memory: stopped after 20 minutes unasked. An answer is waited for 20 s — the first
 * after a big solution was read takes the longest.
 */
const languageServerLimits = { idleMs: 20 * 60_000, answerMs: 20_000, retryMs: 60_000, mostUses: 1000 };

/**
 * @param {ViewerParts} parts
 * @returns {Promise<{ port: number, close: () => void }>}
 */
export async function startViewer({
  state,
  agentSettings,
  herdr: { run: herdr, isQuick },
  restartEnv,
  computer,
  openInEditor,
  vscodeCli,
  csharpServer,
  nameModel,
  power,
  browse,
  computers,
  about,
  palette,
  port,
  publicAddresses,
}) {
  /** @type {import('./herdr-view.js').Restarting} */
  const restart = { env: restartEnv, shell: process.platform === 'win32' ? 'powershell' : 'posix', endProcess: computer.endProcess };
  // herdr's view is made of the agents, and Codex asks it in turn where a session was seen
  const seenIn = (/** @type {string} */ session) => herdrView.seenIn(session);
  const { agents, sessions, transcripts } = await createAgents(agentSettings, { herdr, seenIn, state, computer, restart });
  const herdrView = createHerdrView({ herdr, agents, state, sessions, refreshMs: herdrRefreshMs, restart });

  const deskFiles = createDeskFiles();
  const desks = createDesks({ registry: state.at('desks.json'), files: deskFiles, place: deskPlaceIn({ sessions, herdrView }) });
  await moveNotesOntoDesks(state.at, { sessions, herdrView, files: deskFiles, desks });

  // its token is kept by the port: another viewer on this computer has a VS Code of its own
  const vscode = vscodeCli === undefined ? undefined : createLocalVsCode(vscodeCli, state.at(`vscode-token-${port}`));
  const languageServers = createLanguageServers({
    kinds: [typescriptKind(), csharpServer === undefined ? undefined : csharpKind(csharpServer)].filter((kind) => kind !== undefined),
    isWorkedIn: async (folder) => hasWorkedIn(folder, (await sessions.snapshot()).sessions),
    ...languageServerLimits,
  });

  const naming = nameModel === undefined ? undefined : createNaming({ ask: nameModel, sessions, storyOf: storiesOf({ sessions, agents }), herdrView, names: state.sessionNames, tabNames: state.tabNames, now: Date.now });

  const ofCodex = codexSetUps((talk) => askingCodex(() => connectCodex(agentSettings.codex.folder), talk), { now: Date.now });

  const server = await startServer({
    host,
    port,
    publicAddresses,
    palette,
    about,
    state,
    sessions,
    agents,
    transcripts,
    herdrView,
    composer: createComposer({ herdr, panes: herdrView.panes, agents }),
    terminals: createTerminals({ io: paneIoOf(herdr), commands: herdrView.panes, ...(isQuick ? terminalPace.bySocket : terminalPace.byProgram), quickForMs: terminalPace.quickForMs }),
    tabMemory: createTabMemory({ herdr, sample: computer.processTree }),
    desks,
    computer: { ...computer, openInEditor, vscode, power },
    languageServers,
    naming,
    browse: browse.map((folder) => resolve(wholePath(folder, homedir()))),
    computers,
    connectCodex: () => connectCodex(agentSettings.codex.folder),
    harness: harnessOf({ agentSettings, sessions, transcripts, agents, ofCodex, hooksOff: state.hooksOff }),
    harnessSwitches: createHarnessSwitches({ claudeFolder: agentSettings.claude.folder, hooksOff: state.hooksOff, askCodex: ofCodex.change }),
    ...readPace,
  });
  naming?.start(namingPauseMs);
  return {
    port: server.port,
    close() {
      naming?.close();
      vscode?.close();
      languageServers.close();
      server.close();
    },
  };
}

/**
 * Where a session's desk is looked for (desks.js).
 * @param {{ sessions: import('./sessions.js').SessionIndex, herdrView: import('./herdr-view.js').HerdrView }} known
 * @returns {(session: string) => Promise<import('./desks.js').SessionPlace | undefined>}
 */
function deskPlaceIn({ sessions, herdrView }) {
  return async (id) => {
    const session = await sessions.info(id);
    if (session === undefined) return undefined;
    const { sessions: workspaces } = await herdrView.workspacesOf([session]);
    return { startedIn: workFolderOf(session), workspace: workspaces[id] };
  };
}

/**
 * What the agents of the sessions work with (harness.js).
 * @param {object} known
 * @param {import('./agents.js').AgentSettings} known.agentSettings
 * @param {import('./sessions.js').SessionIndex} known.sessions
 * @param {import('./transcripts.js').Transcripts} known.transcripts
 * @param {import('./agents.js').Agents} known.agents
 * @param {ReturnType<typeof codexSetUps>} known.ofCodex
 * @param {import('./viewer-state.js').ViewerState['hooksOff']} known.hooksOff
 */
function harnessOf({ agentSettings: { claude, codex }, sessions, transcripts, agents, ofCodex, hooksOff }) {
  return createHarness({
    sessions,
    reading: createContextReading({ find: sessions.find, rewoundFrom: async (session) => (await transcripts.of(session).read())?.rewoundFrom, codexHome: codex.folder }),
    agents: {
      claude: {
        config: claude.folder,
        setUp: async (cwd) => claudeHarness({ config: claude.folder, stateFile: claude.stateFile, cwd, hooksOff: await hooksOff.tryRead() }),
        readsBoth: async (cwd) => readsBothRules(await settingsOf({ config: claude.folder, cwd })),
      },
      codex: { config: codex.folder, setUp: ofCodex.of, readsBoth: async () => false },
    },
    agentOf: async (session) => {
      const holder = await holderOf(agents, session);
      return holder === agents.codex ? 'codex' : holder === agents.agy ? 'agy' : 'claude';
    },
  });
}

/**
 * What a session is about, for its name: as its transcript tells it, its title as its agent does where that one does not.
 * @param {{ sessions: import('./sessions.js').SessionIndex, agents: import('./agents.js').Agents }} known
 * @returns {import('./naming.js').NamingParts['storyOf']}
 */
function storiesOf({ sessions, agents }) {
  return async (session) => {
    const file = await sessions.find(session);
    if (file === undefined) return undefined;
    const story = await readStory(file);
    return { ...story, title: story.title ?? (await agents[file.agent].titleOf?.(session)) };
  };
}
