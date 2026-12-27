// @ts-check
// Codex in herdr's tabs: which thread each pane runs (codex-live.js), whether it is at work or done though herdr has it at
// rest, and how a thread is started, gone on with and ended there.
import { setTimeout as delay } from 'node:timers/promises';
import { codexPanes, threadInFront } from './codex-live.js';
import { showsWorking } from './codex-screen.js';
import { foregroundArguments, paneTitle, succeeded, terminalOf } from './herdr.js';
import { paneShell, shellLooks, shellStepMs } from './pane-shell.js';

/**
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {import('./codex-live.js').LiveThread} LiveThread
 */

/**
 * @typedef {object} CodexTabsDeps
 * @property {import('./composer.js').RunHerdr} herdr
 * @property {() => Promise<readonly LiveThread[]>} threads — those Codex has open now
 * @property {import('./codex-live.js').CodexPrompts} prompts
 * @property {string} command
 * @property {() => Promise<import('../public/model/history.js').History>} history
 * @property {import('./herdr-view.js').Restarting} restart
 */

const program = 'codex';

/** How much of a terminal is read for its last prompt: all that herdr gives. */
const mostLines = 1000;

/**
 * @param {CodexTabsDeps} deps
 * @returns {import('./herdr-view.js').TabAgent}
 */
export function codexInTabs({ herdr, threads, prompts, command, history, restart }) {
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

  /** The panes at the last look, and what was known of the Codex in each. @type {{ panes: readonly Pane[], started: ReadonlyMap<string, number>, resumed: ReadonlyMap<string, string> }} */
  let last = { panes: [], started: new Map(), resumed: new Map() };

  /**
   * Which thread each pane runs. Where its title names several that may be in front there, its terminal is asked.
   * @param {readonly Pane[]} panes
   */
  async function threadsIn(panes) {
    const open = await threads();
    const known = { started: last.started, resumed: last.resumed, history: await history() };
    const { sessions, doubtful } = codexPanes(panes, open, known);
    if (doubtful.length === 0) return { open, sessions };
    /** @type {Map<string, string>} */
    const inFront = new Map();
    await Promise.all(doubtful.map(async ({ pane, threads: possible }) => {
      const lately = await herdr(['pane', 'read', pane.paneId, '--source', 'recent', '--lines', String(mostLines), '--format', 'text']);
      const shown = lately.ok ? await threadInFront(lately.text, possible, prompts) : undefined;
      if (shown !== undefined) inFront.set(pane.paneId, shown);
    }));
    return { open, sessions: codexPanes(panes, open, { ...known, inFront }).sessions };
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
      /** @type {Map<string, string>} */
      const resumed = new Map();
      for (const pane of codexOnes) {
        const thread = resumedBy(foregroundArguments((await fronts.of(pane))?.info));
        if (thread !== undefined) resumed.set(pane.paneId, thread);
      }
      last = { panes, started, resumed };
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
      return {
        line: [command, ...goingOn(isNew ? undefined : goOn)].join(' '),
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
 * The thread a Codex was started to resume — `codex resume <id>` — by the arguments of what runs in front of its pane.
 * @param {readonly string[]} args
 * @returns {string | undefined}
 */
function resumedBy(args) {
  const at = args.indexOf('resume');
  return at === -1 ? undefined : args[at + 1];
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
 * What follows Codex's command to go on with a thread.
 * @param {import('./herdr-view.js').GoOn | undefined} goOn
 * @returns {string[]}
 */
function goingOn(goOn) {
  if (goOn === undefined) return [];
  return goOn.as === 'resume' ? ['resume', goOn.session] : ['fork', goOn.session];
}
