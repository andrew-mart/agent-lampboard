// @ts-check
// The agents the viewer works with: Claude Code, Antigravity CLI (agy) and Codex. All that is one agent's own — where it keeps
// its files, which sessions it has open, what it does in herdr's tabs and in its terminal — is joined in its entry here, and
// the rest of the viewer goes by the entries. One more agent is one more entry, by its name in public/model/composer.js; how
// its transcripts are found and read is told apart from here, in sessions.js and formats.js.
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createAgyConversations } from './agy-conversations.js';
import { agyStartedSessions, createAgyCheck, createAgyProcesses, readAgyQueuedMode } from './agy-live.js';
import { createAgyModels, readAgyModelsOutput } from './agy-models.js';
import { agyInTabs } from './agy-tabs.js';
import { agySessions } from './agy-terminal.js';
import { claudeInTabs } from './claude-tabs.js';
import { claudeSession } from './claude-terminal.js';
import { createCodexThreads } from './codex-live.js';
import { createCodexModels, createCodexScreenStatus } from './codex-status.js';
import { codexInTabs } from './codex-tabs.js';
import { codexSessions } from './codex-terminal.js';
import { agyCommands, claudeCommands, codexCommands } from './commands.js';
import { latestRecords, readSessionRecords, runningRecords, startedSessions } from './registry.js';
import { createSessionIndex } from './sessions.js';
import { createTranscripts } from './transcripts.js';
import { acceptTrust } from './trust.js';
import { readAgyUsage, readChatGptUsage, readCodexUsage, readUsage } from './usage.js';

/**
 * An agent the viewer works with.
 * @typedef {object} Agent
 * @property {import('./herdr-view.js').TabAgent} inTabs Its sessions in herdr's tabs: which one a pane runs, and how one is
 *   started, gone on with and ended there.
 * @property {import('./composer.js').ComposedAgent} inPane A session in its pane: how what the page does there is done.
 * @property {(session: string) => Promise<boolean>} holds It tells whether it has a session open now.
 * @property {(session: string) => Promise<import('../public/model/session-status.js').SessionStatus | undefined>} [statusOf] It
 *   tells the model and the effort that a session is at, when no status line wrote them (session-status.js).
 * @property {(folder: string | undefined) => Promise<readonly import('./commands.js').SlashCommand[]>} commands It lists what
 *   "/" offers in a session of this folder.
 * @property {() => Promise<import('../public/model/usage.js').Usage | undefined>} usage It tells how much of its account is
 *   used, once that has been read.
 * @property {() => Promise<readonly Model[]>} [models] It lists the models to choose from in a session, with their efforts.
 *
 * @typedef {import('../public/model/codex-models.js').CodexChoice | import('../public/model/agy-models.js').AgyModel} Model
 * @typedef {Readonly<Record<import('../public/model/composer.js').Agent, Agent>>} Agents — in the order they are asked whose a
 *   session is
 *
 * Where an agent keeps its files, and what starts it in a new tab.
 * @typedef {object} AgentSettings
 * @property {ClaudeSettings} claude
 * @property {AgySettings} agy
 * @property {CodexSettings} codex
 *
 * @typedef {object} ClaudeSettings
 * @property {string} folder ~/.claude
 * @property {string} stateFile Claude Code's own state, ~/.claude.json. Its reading of the account's usage is in there.
 * @property {string} command
 * @property {string | undefined} gptCommand This one starts it through GPT, which is offered only when it is given.
 *
 * @typedef {object} AgySettings
 * @property {string} folder ~/.gemini
 * @property {string} command
 *
 * @typedef {object} CodexSettings
 * @property {string} folder ~/.codex
 * @property {string} command
 * @property {string | undefined} chatgptUsageFile The usage of the ChatGPT account, as a program of the user's reads it.
 *
 * What the agents are reached by.
 * @typedef {object} AgentsDeps
 * @property {import('./composer.js').RunHerdr} herdr
 * @property {(session: string) => Promise<{ agent: string | undefined, pane: string } | undefined>} seenIn It tells the pane
 *   that a session was last seen in (herdr-view.js).
 * @property {import('./viewer-state.js').ViewerState} state
 * @property {Pick<import('./this-computer.js').ThisComputer, 'isAlive' | 'bootedAt' | 'agyAmong' | 'isLockHeld'>} computer
 * @property {import('./herdr-view.js').Restarting} restart
 */

/** An agent started from the page is watched this long for the question whether to trust its folder: 30 s. */
const trustPace = { looks: 60, stepMs: 500 };
/** The screen that tells a Codex session's model is read again this often at most: its feed asks many times a second. */
const codexScreenMs = 2000;

/**
 * The agents, their sessions, and what is in the transcripts of those.
 * @param {AgentSettings} settings
 * @param {AgentsDeps} deps
 * @returns {Promise<{ agents: Agents, sessions: import('./sessions.js').SessionIndex, transcripts: import('./transcripts.js').Transcripts }>}
 */
export async function createAgents(settings, deps) {
  const agyHome = join(settings.agy.folder, 'antigravity-cli');
  const sessions = createSessionIndex(join(settings.claude.folder, 'projects'), {
    summaryBudgetMs: 1500,
    missRetryMs: 2000,
    codexRoot: join(settings.codex.folder, 'sessions'),
    agy: createAgyConversations(agyHome),
    // those open with no transcript yet: Claude Code's, and agy's runs before their first message
    started: async () => [...(await claude.started()), ...(await agy.started())],
  });
  const claude = claudeCode(settings.claude, sessions, deps);
  const agy = await antigravity(settings.agy, agyHome, deps);
  return {
    agents: { claude: claude.agent, agy: agy.agent, codex: codex(settings.codex, sessions, deps) },
    sessions,
    transcripts: createTranscripts({ index: sessions, forkedFrom: claude.forkedFrom, agyRewound: agy.rewound }),
  };
}

/**
 * Claude Code tells of its open sessions in a registry of its own (registry.js).
 * @param {ClaudeSettings} settings
 * @param {import('./sessions.js').SessionIndex} sessions
 * @param {AgentsDeps} deps
 */
function claudeCode({ folder, stateFile, command, gptCommand }, sessions, { herdr, state, computer, restart }) {
  // a record left behind by a Claude Code ended with the computer, or killed, is no session open
  const readRecords = async () => runningRecords(await readSessionRecords(join(folder, 'sessions')), { alive: computer.isAlive, bootedAt: computer.bootedAt });
  const inTabs = claudeInTabs({
    readRecords,
    command,
    gptCommand,
    answerOf: sessions.claudeModelOf,
    hasTranscript: async (session) => (await sessions.find(session)) !== undefined,
    history: state.history.all,
    restart,
    trustFolder: trustingIn(herdr),
  });
  /** @type {Agent} */
  const agent = {
    inTabs,
    inPane: claudeSession,
    holds: async (session) => latestRecords(await readRecords()).has(session),
    commands: (cwd) => claudeCommands({ config: folder, cwd }),
    usage: () => readUsage({ claudeState: stateFile, rateLimits: state.at('rate-limits.json') }),
  };
  return { agent, forkedFrom: inTabs.forkedFrom, started: async () => startedSessions(await readRecords()) };
}

/**
 * agy tells of its runs in their logs (agy-live.js). Where it has never run it has no folder, and the viewer offers no tab
 * with it.
 * @param {AgySettings} settings
 * @param {string} home — the folder agy keeps its own files in
 * @param {AgentsDeps} deps
 */
async function antigravity({ folder, command }, home, { herdr, state, computer, restart }) {
  const isInstalled = await stat(home).then((info) => info.isDirectory(), () => false);
  const check = createAgyCheck({ alive: computer.isAlive, agyAmong: computer.agyAmong, now: Date.now });
  const processes = createAgyProcesses({ home, agyOnes: check.agyOnes });
  // a viewer that runs apart from agy, in a container, is told its models by a file
  const savedModels = () => readFile(state.at('agy-models.txt'), 'utf8').catch(() => '');
  const models = isInstalled ? createAgyModels({ read: () => readAgyModelsOutput(command), fallback: savedModels }) : undefined;
  // asked ahead of the page: agy takes seconds to tell them
  void models?.list().catch(() => undefined);
  /** @type {Agent} */
  const agent = {
    inTabs: agyInTabs({
      herdr,
      runs: processes.open,
      seen: check.vouch,
      command: isInstalled ? command : undefined,
      compact: state.agyCompact,
      restart,
      trustFolder: trustingIn(herdr),
    }),
    inPane: agySessions(() => readAgyQueuedMode(home)),
    holds: processes.holds,
    statusOf: processes.statusOf,
    commands: (cwd) => agyCommands({ config: join(folder, 'config'), cwd }),
    usage: () => readAgyUsage(state.at('agy-statusline.json'), Date.now()),
    models: async () => models?.list() ?? [],
  };
  return { agent, rewound: processes.rewound, started: async () => agyStartedSessions(await processes.open()) };
}

/**
 * Codex locks the threads it has open (codex-live.js).
 * @param {CodexSettings} settings
 * @param {import('./sessions.js').SessionIndex} sessions
 * @param {AgentsDeps} deps
 * @returns {Agent}
 */
function codex({ folder, command, chatgptUsageFile }, sessions, { herdr, seenIn, state, computer, restart }) {
  const threads = createCodexThreads({ home: folder, summaryOf: sessions.summaryOf, held: computer.isLockHeld });
  const models = createCodexModels(join(folder, 'models_cache.json'));
  /** What the terminal of a session shows. @param {string} session */
  const screenOf = async (session) => {
    const seen = await seenIn(session);
    if (seen?.agent !== 'codex') return undefined;
    const reply = await herdr(['pane', 'read', seen.pane, '--source', 'visible', '--format', 'text']);
    return reply.ok ? reply.text : undefined;
  };
  return {
    inTabs: codexInTabs({ herdr, threads: threads.open, command, history: state.history.all, restart }),
    inPane: codexSessions(),
    holds: threads.holds,
    // read off its screen: a new model is told there at once, and in the transcript with the next turn
    statusOf: createCodexScreenStatus({ screenOf, models, now: Date.now, rereadMs: codexScreenMs }),
    commands: (cwd) => codexCommands({ home: folder, user: homedir(), cwd }),
    usage: () =>
      readCodexUsage({
        account: () => readChatGptUsage(chatgptUsageFile, Date.now()),
        isInUse: async () => (await threads.open()).length > 0,
        written: sessions.codexUsage,
      }),
    models: models.choices,
  };
}

/**
 * The question whether to trust the folder, which an agent started there may ask, answered yes: the user chose the folder.
 * @param {import('./composer.js').RunHerdr} herdr
 * @returns {(pane: string) => void}
 */
function trustingIn(herdr) {
  // herdr gone meanwhile: nothing to answer
  return (pane) => void acceptTrust(herdr, pane, trustPace).catch(() => undefined);
}
