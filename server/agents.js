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
import { createAgyModels } from './agy-models.js';
import { agyInTabs } from './agy-tabs.js';
import { agySessions } from './agy-terminal.js';
import { createAttempts } from './attempts.js';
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
 * @property {() => Promise<readonly import('./sessions.js').StartedSession[]>} [started] It lists the sessions it has open, for
 *   those with no transcript yet to find them by. Codex does not: it names no folder for one before its first message.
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
 * @property {Pick<import('./this-computer.js').ThisComputer, 'isAlive' | 'bootedAt' | 'agyAmong' | 'agyModels' | 'isLockHeld'>} computer
 * @property {import('./herdr-view.js').Restarting} restart
 *
 * What they have in common: that, and their sessions.
 * @typedef {AgentsDeps & import('./herdr-view.js').TabAgentDeps & { sessions: import('./sessions.js').SessionIndex }} Shared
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
    started: async () => (await Promise.all(Object.values(agents).map((agent) => agent.started?.() ?? []))).flat(),
  });
  const shared = { ...deps, sessions, trustFolder: trustingIn(deps.herdr) };
  const { agent: claude, forkedFrom } = claudeCode(settings.claude, shared);
  const { agent: agy, rewound } = await antigravity(settings.agy, agyHome, shared);
  /** @type {Agents} */
  const agents = {
    claude: askedByItself('Claude Code', claude),
    agy: askedByItself('agy', agy),
    codex: askedByItself('Codex', codex(settings.codex, shared)),
  };
  return { agents, sessions, transcripts: createTranscripts({ index: sessions, forkedFrom, agyRewound: rewound }) };
}

/**
 * An agent as the viewer asks it along with the others: which sessions it has open, what one of them is at. If it fails to tell,
 * whatever the reason, it is taken for one that has nothing to tell, and the others are asked all the same.
 * @param {string} name
 * @param {Agent} agent
 * @returns {Agent}
 */
function askedByItself(name, agent) {
  const attempt = createAttempts();
  return {
    ...agent,
    holds: (session) => attempt(`${name} does not tell whether it has a session open`, () => agent.holds(session), false),
    started: () => attempt(`${name} does not tell which sessions it has open`, async () => agent.started?.() ?? [], []),
    statusOf: (session) => attempt(`${name} does not tell the model of a session`, async () => agent.statusOf?.(session), undefined),
  };
}

/**
 * The agent that has a session open now; none of them, unless it is open.
 * @template {Pick<Agent, 'holds'>} Known
 * @param {Readonly<Record<string, Known>>} agents
 * @param {string} session
 * @returns {Promise<Known | undefined>}
 */
export async function holderOf(agents, session) {
  for (const agent of Object.values(agents)) if (await agent.holds(session)) return agent;
  return undefined;
}

/**
 * Claude Code tells of its open sessions in a registry of its own (registry.js).
 * @param {ClaudeSettings} settings
 * @param {Shared} shared
 */
function claudeCode({ folder, stateFile, command, gptCommand }, shared) {
  const { state, computer } = shared;
  // a record left behind by a Claude Code ended with the computer, or killed, is no session open
  const readRecords = async () => runningRecords(await readSessionRecords(join(folder, 'sessions')), { alive: computer.isAlive, bootedAt: computer.bootedAt });
  const inTabs = claudeInTabs({ command, gptCommand, readRecords }, shared);
  /** @type {Agent} */
  const agent = {
    inTabs,
    inPane: claudeSession,
    holds: async (session) => latestRecords(await readRecords()).has(session),
    started: async () => startedSessions(await readRecords()),
    commands: (cwd) => claudeCommands({ config: folder, cwd }),
    usage: () => readUsage({ claudeState: stateFile, rateLimits: state.at('rate-limits.json') }),
  };
  return { agent, forkedFrom: inTabs.forkedFrom };
}

/**
 * agy tells of its runs in their logs (agy-live.js). Where it has never run it has no folder, and the viewer offers no tab
 * with it.
 * @param {AgySettings} settings
 * @param {string} home — the folder agy keeps its own files in
 * @param {Shared} shared
 */
async function antigravity({ folder, command }, home, shared) {
  const { state, computer } = shared;
  const isInstalled = await stat(home).then((info) => info.isDirectory(), () => false);
  const check = createAgyCheck({ alive: computer.isAlive, agyAmong: computer.agyAmong, now: Date.now });
  const processes = createAgyProcesses({ home, agyOnes: check.agyOnes });
  // a viewer that runs apart from agy, in a container, is told its models by a file
  const savedModels = () => readFile(state.at('agy-models.txt'), 'utf8').catch(() => '');
  const models = isInstalled ? createAgyModels({ read: () => computer.agyModels(command), fallback: savedModels }) : undefined;
  // asked ahead of the page: agy takes seconds to tell them
  void models?.list().catch(() => undefined);
  /** @type {Agent} */
  const agent = {
    inTabs: agyInTabs({ command: isInstalled ? command : undefined, runs: processes.open, runsNow: processes.openNow, seen: check.vouch }, shared),
    inPane: agySessions(() => readAgyQueuedMode(home)),
    holds: processes.holds,
    started: async () => agyStartedSessions(await processes.open()),
    statusOf: processes.statusOf,
    commands: (cwd) => agyCommands({ config: join(folder, 'config'), cwd }),
    usage: () => readAgyUsage(state.at('agy-statusline.json'), Date.now()),
    models: async () => models?.list() ?? [],
  };
  return { agent, rewound: processes.rewound };
}

/**
 * Codex locks the threads it has open (codex-live.js).
 * @param {CodexSettings} settings
 * @param {Shared} shared
 * @returns {Agent}
 */
function codex({ folder, command, chatgptUsageFile }, shared) {
  const { herdr, seenIn, sessions, computer } = shared;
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
    inTabs: codexInTabs({ command, threads: threads.open }, shared),
    // its file as it is now: a thread may have gone on in another one since the list was read
    inPane: codexSessions({ lengthOf: async (thread) => (await sessions.info(thread))?.size }),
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
