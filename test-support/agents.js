// herdr's view and the composer over the agents as the viewer has them (server/agents.js), but for what a test tells of the
// agents itself: which sessions they have open, what starts them. Whatever a test has in herdr's place refuses the keys that herdr
// refuses.
import { agyInTabs } from '../server/agy-tabs.js';
import { agySessions } from '../server/agy-terminal.js';
import { claudeInTabs } from '../server/claude-tabs.js';
import { claudeSessions } from '../server/claude-terminal.js';
import { codexInTabs } from '../server/codex-tabs.js';
import { codexSessions } from '../server/codex-terminal.js';
import { createComposer } from '../server/composer.js';
import { createHerdrView } from '../server/herdr-view.js';
import { createPaneTurns } from '../server/pane-turns.js';
import { withKeysOfHerdr } from './herdr-keys.js';

/**
 * What a test tells of herdr and the agents in its tabs. An agent that nothing is told of has no session open.
 * @typedef {object} ToldOfTabs
 * @property {import('../server/composer.js').RunHerdr} herdr
 * @property {import('../server/viewer-state.js').ViewerState} state
 * @property {import('../server/herdr-view.js').KnownSessions} sessions
 * @property {number} [refreshMs] - herdr is asked at every look, unless told
 * @property {() => Promise<readonly unknown[]>} [readRecords] - what ~/.claude/sessions/*.json hold
 * @property {() => Promise<readonly import('../server/codex-live.js').LiveThread[]>} [codexThreads] - those Codex has open
 * @property {import('../server/codex-live.js').CodexPrompts} [codexPrompts] - what was said in them: nothing, unless told
 * @property {() => Promise<readonly import('../server/agy-live.js').AgyRun[]>} [agyRuns] - agy's processes that are alive
 * @property {() => Promise<readonly import('../server/agy-live.js').AgyRun[]>} [agyRunsNow] - the same asked anew, where agyRuns
 *   may tell them as they were a moment ago
 * @property {(pids: readonly number[]) => void} [agySeen] - is told the processes that herdr names agy
 * @property {string} [claudeCommand]
 * @property {string} [claudeGptCommand] - starts Claude Code through GPT, which is offered only when it is told
 * @property {string} [codexCommand]
 * @property {string | undefined} [agyCommand] - starts agy, which is offered only when it is told
 * @property {(session: string) => Promise<import('../server/claude-model.js').LastAnswer | undefined>} [claudeModelOf] - a
 *   session's last answer, for the model that it came from
 * @property {(session: string) => Promise<boolean>} [hasTranscript] - whether a Claude Code session has one to go on with
 * @property {import('../server/trust.js').TrustPace} [trust] - how long the question whether to trust a folder is waited for
 * @property {import('../server/herdr-view.js').Restarting} [restart] - no agent can be ended, unless told
 */

/** @param {ToldOfTabs} told */
export function herdrViewOver({
  herdr: run,
  state,
  sessions,
  refreshMs = 0,
  readRecords = async () => [],
  codexThreads = async () => [],
  codexPrompts = { last: async () => undefined, has: async () => false },
  agyRuns = async () => [],
  agyRunsNow = agyRuns,
  agySeen = () => undefined,
  claudeCommand = 'claude',
  claudeGptCommand,
  codexCommand = 'codex',
  agyCommand,
  claudeModelOf = async () => undefined,
  hasTranscript = async () => true,
  trust = { looks: 1, stepMs: 1 },
  restart = { env: [], shell: 'posix', endProcess: async () => false },
}) {
  const herdr = withKeysOfHerdr(run);
  /** @type {import('../server/sessions.js').SessionIndex['find']} */
  const find = async (session) => ((await hasTranscript(session)) ? { agent: 'claude', parts: [{ path: `${session}.jsonl`, end: undefined }] } : undefined);
  const shared = { herdr, state, sessions: { find, claudeModelOf, codexPrompts }, restart };
  const claude = claudeInTabs({ command: claudeCommand, gptCommand: claudeGptCommand, readRecords }, shared);
  const agy = agyInTabs({ command: agyCommand, runs: agyRuns, runsNow: agyRunsNow, seen: agySeen }, shared);
  const codex = codexInTabs({ command: codexCommand, threads: codexThreads }, shared);
  const agents = { claude: { inTabs: claude }, agy: { inTabs: agy }, codex: { inTabs: codex } };
  return { ...createHerdrView({ herdr, agents, state, sessions, refreshMs, restart, trustPace: trust }), forkedFrom: claude.forkedFrom };
}

/**
 * @typedef {object} ToldOfPanes
 * @property {import('../server/composer.js').RunHerdr} herdr
 * @property {import('../server/composer.js').Find} [find] - where a session runs: in no agent, unless told
 * @property {import('../server/pane-turns.js').Panes['isThere']} [isThere] - whether the agent has its pane's keys still: it has,
 *   unless told
 * @property {import('../server/pane-turns.js').PaneTurns} [panes] - those of a view of the same tabs, where a test has one: they
 *   tell both
 * @property {(session: string) => Promise<number | undefined>} [codexLength] - how long the file of a thread is: it stays as it is, unless told
 * @property {import('../server/codex-terminal.js').CtrlKeys | 'own'} [codexCtrlKeys] - as herdr sends keys, on every computer, unless told;
 *   own: as this one needs them
 * @property {() => Promise<import('../server/agy-terminal.js').QueuedMode>} [agyQueuedMode] - agy's own, unless told
 * @property {() => Promise<string | undefined>} [claudeStashKey] - by which Claude Code keeps a draft: Ctrl+S, unless told
 */

/** The stash of an agent that keeps no draft. @type {import('../server/stash.js').StashingTerminal['stash']} */
export const noStash = { makeRoom: async () => false };

/** @param {ToldOfPanes} told */
export function composerOver({ herdr, find = async () => ({ kind: 'offline' }), isThere = async () => true, panes = createPaneTurns({ find, startedIn: async () => ({ kind: 'offline' }), isThere }), codexLength = async () => 1, codexCtrlKeys = 'keys', agyQueuedMode = async () => 'queue', claudeStashKey = async () => 'ctrl+s' }) {
  const agents = {
    claude: { inPane: claudeSessions({ stashKey: claudeStashKey }) },
    agy: { inPane: agySessions(agyQueuedMode) },
    codex: { inPane: codexSessions({ lengthOf: codexLength, ...(codexCtrlKeys === 'own' ? {} : { ctrlKeys: codexCtrlKeys }) }) },
  };
  return createComposer({ herdr: withKeysOfHerdr(herdr), panes, agents });
}
