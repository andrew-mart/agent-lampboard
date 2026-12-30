// @ts-check
// Codex in herdr's tabs: which thread each pane runs (codex-live.js), whether it is at work or done though herdr has it at
// rest, and how a thread is started, gone on with and ended there.
import { setTimeout as delay } from 'node:timers/promises';
import { isSessionId } from '../public/model/ids.js';
import { codexPanes, threadsFitting } from './codex-live.js';
import { showsWorking } from './codex-screen.js';
import { foregroundArguments, paneTitle, succeeded, terminalOf } from './herdr.js';
import { paneShell, shellLooks, shellStepMs } from './pane-shell.js';

/**
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {import('./codex-live.js').LiveThread} LiveThread
 * @typedef {import('./codex-live.js').StartedWith} StartedWith
 */

const program = 'codex';

/** How much of a terminal is read for its last prompt: all that herdr gives. */
const mostLines = 1000;

/**
 * @param {object} codex
 * @param {string} codex.command
 * @param {() => Promise<readonly LiveThread[]>} codex.threads — those it has open now
 * @param {import('./herdr-view.js').TabAgentDeps} deps
 * @returns {import('./herdr-view.js').TabAgent}
 */
export function codexInTabs({ command, threads }, { herdr, state, sessions: { codexPrompts }, restart }) {
  /**
   * When the page started Codex in a terminal, ms: before its first message Codex's thread names no folder, and the pane runs
   * the first one made after it started (codex-live.js).
   * @type {Map<string, number>}
   */
  const starts = new Map();
  /** The panes it was started in since the last look, by their ids: a look tells their terminals. @type {Map<string, number>} */
  const justStarted = new Map();

  /**
   * When the page started Codex in these panes, ms, by their ids as they are now.
   * @param {readonly import('./herdr.js').Pane[]} panes
   */
  function startsIn(panes) {
    const there = new Set(panes.map(terminalOf));
    for (const terminal of starts.keys()) if (!there.has(terminal)) starts.delete(terminal);
    /** @type {Map<string, number>} */
    const found = new Map();
    for (const pane of panes) {
      const at = justStarted.get(pane.paneId) ?? starts.get(terminalOf(pane));
      justStarted.delete(pane.paneId);
      if (at === undefined) continue;
      starts.set(terminalOf(pane), at);
      found.set(pane.paneId, at);
    }
    return found;
  }

  /** The panes at the last look, and what was known of the Codex in each. @type {{ panes: readonly Pane[], started: ReadonlyMap<string, number>, startedWith: ReadonlyMap<string, StartedWith> }} */
  let last = { panes: [], started: new Map(), startedWith: new Map() };

  /**
   * Which thread each pane runs. Where its title names several, its terminal is asked which it shows.
   * @param {readonly Pane[]} panes
   */
  async function threadsIn(panes) {
    const open = await threads();
    const known = { started: last.started, startedWith: last.startedWith, history: await state.history.all() };
    const { sessions, doubtful } = codexPanes(panes, open, known);
    if (doubtful.length === 0) return { open, sessions };
    /** @type {Map<string, readonly string[]>} */
    const mayShow = new Map();
    await Promise.all(doubtful.map(async ({ pane, threads: named }) => {
      const lately = await herdr(['pane', 'read', pane.paneId, '--source', 'recent', '--lines', String(mostLines), '--format', 'text']);
      mayShow.set(pane.paneId, await threadsFitting(lately.ok ? lately.text : '', named, codexPrompts));
    }));
    return { open, sessions: codexPanes(panes, open, { ...known, mayShow }).sessions };
  }

  /**
   * The panes where Codex still offers to interrupt a turn. The bottom of the terminal tells, even when it is scrolled up.
   * @param {readonly string[]} panes
   */
  async function workingAmong(panes) {
    const working = await Promise.all(panes.map(async (pane) => {
      const screen = await herdr(['pane', 'read', pane, '--source', 'detection', '--format', 'text']);
      return screen.ok && showsWorking(screen.text);
    }));
    return new Set(panes.filter((_, at) => working[at]));
  }

  return {
    name: 'codex',
    launchers: ['codex'],
    program,
    forks: true,
    titlesTerminal: true,
    async look(panes, fronts) {
      const started = startsIn(panes);
      const codexOnes = panes.filter((pane) => pane.agent === 'codex');
      /** @type {Map<string, StartedWith>} */
      const startedWith = new Map();
      for (const pane of codexOnes) {
        const how = startedBy(foregroundArguments((await fronts.of(pane))?.info));
        if (how !== undefined) startedWith.set(pane.paneId, how);
      }
      last = { panes, started, startedWith };
      // Codex's threads are looked at only while a pane runs Codex
      const { open, sessions } = codexOnes.length > 0 ? await threadsIn(panes) : { open: [], sessions: new Map() };
      const atRest = codexOnes.filter((pane) => pane.status !== 'working' && pane.status !== 'blocked').map((pane) => pane.paneId);
      return { sessions, sides: sidesIn(sessions, open), working: await workingAmong(atRest), done: doneAmong(atRest, sessions, open) };
    },
    // a closed thread may leave its lock behind, which only Windows tells from one held (codex-live.js lockHeld)
    tellsWhatIsOpen: false,
    // after /new, /fork or /resume its keys go to another thread, the old one's lock held on: its terminal's title tells, or what
    // the terminal shows
    async stillIn(session, pane) {
      const now = await herdr(['pane', 'get', pane.paneId]);
      if (!succeeded(now)) return undefined;
      const { open, sessions } = await threadsIn(last.panes.map((one) => (one.paneId === pane.paneId ? { ...one, title: paneTitle(now.json) } : one)));
      const thread = open.find(({ id }) => id === session)?.side ?? session;
      return sessions.get(pane.paneId) === thread ? {} : undefined;
    },
    open: async (session) => ((await threads()).some((thread) => thread.id === session) ? {} : undefined),
    async startOf({ goOn }) {
      // a thread names no folder before its first message, and Codex keeps nothing of it to go on with
      const isNew = goOn !== undefined && (await threads()).some((thread) => thread.id === goOn.session && thread.cwd === undefined);
      const from = isNew ? undefined : goOn;
      const chosen = from === undefined ? startingWith(await state.startChoices.get('codex')) : [];
      return {
        line: [command, ...goingOn(from), ...chosen].join(' '),
        started(pane, at) {
          justStarted.set(pane, at);
        },
      };
    },
    async end(pane) {
      const shell = paneShell(herdr, pane);
      const [client, ...others] = await shell.running();
      if (client === undefined || others.length > 0 || !(await restart.endProcess(client, program))) return false;
      // A launcher may still own the terminal while its Codex client is exiting.
      for (let look = 0; look < shellLooks; look++) {
        await delay(shellStepMs);
        const back = await shell.isAtPrompt();
        if (back !== false) return back === true;
      }
      return false;
    },
  };
}

/**
 * What a Codex was started with — `codex resume <id>`, `codex fork <id>` — by the arguments of what runs in front of its pane.
 * @param {readonly string[]} args
 * @returns {StartedWith | undefined} — none: with neither, or with no thread told, to pick one from a list
 */
function startedBy(args) {
  const at = args.findIndex((arg) => arg === 'resume' || arg === 'fork');
  const thread = args[at + 1];
  if (at === -1 || thread === undefined || !isSessionId(thread)) return undefined;
  return args[at] === 'resume' ? { resumed: thread } : { forked: thread };
}

/**
 * The side conversations open now, by pane: each — a /btw — runs in the pane of the thread it forks.
 * @param {ReadonlyMap<string, string>} sessions — the thread each pane runs
 * @param {readonly LiveThread[]} open
 * @returns {Map<string, string>}
 */
function sidesIn(sessions, open) {
  /** @type {Map<string, string>} */
  const sides = new Map();
  for (const [pane, thread] of sessions) {
    const side = open.findLast((one) => one.side === thread);
    if (side !== undefined) sides.set(pane, side.id);
  }
  return sides;
}

/**
 * When the thread each of the panes runs finished its answer, ms; a pane whose thread has none is left out.
 * @param {readonly string[]} panes
 * @param {ReadonlyMap<string, string>} sessions
 * @param {readonly LiveThread[]} open
 * @returns {Map<string, number>}
 */
function doneAmong(panes, sessions, open) {
  /** @type {Map<string, number>} */
  const done = new Map();
  for (const pane of panes) {
    const at = open.find((thread) => thread.id === sessions.get(pane))?.completedAt;
    if (at !== undefined) done.set(pane, at);
  }
  return done;
}

/**
 * What follows Codex's command to start a new thread with what was chosen for it. Codex has no option for the effort but -c, which
 * it calls deprecated in a warning of each start (Codex 0.179): with no effort chosen there is none.
 * @param {import('../public/model/start-choices.js').StartChoice | undefined} choice
 * @returns {string[]}
 */
function startingWith(choice) {
  if (choice === undefined) return [];
  return ['-m', choice.model, ...(choice.effort === undefined ? [] : ['-c', `model_reasoning_effort=${choice.effort}`])];
}

/**
 * What follows Codex's command to go on with a thread.
 * @param {import('./herdr-view.js').GoOn | undefined} goOn
 * @returns {string[]}
 */
function goingOn(goOn) {
  if (goOn === undefined) return [];
  return goOn.as === 'resume' ? ['resume', goOn.session] : ['fork', goOn.session];
}
