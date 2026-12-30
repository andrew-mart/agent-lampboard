// @ts-check
// Antigravity CLI (agy) in herdr's tabs: which conversation each pane runs (agy-live.js), and how one is started, gone on
// with and ended there.
import { setTimeout as delay } from 'node:timers/promises';
import { agyPanes, agyStartedId, isAgyProgram } from './agy-live.js';
import { foregroundPrograms } from './herdr.js';
import { paneShell, shellStepMs } from './pane-shell.js';

/**
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {import('./agy-live.js').AgyRun} AgyRun
 */

/** The variable agy reads where to compact a conversation at (agy 1.5.15). */
const compactVariable = 'AGY_CLI_AUTO_COMPACT_OVERRIDE';

/**
 * @param {object} agy
 * @param {string | undefined} agy.command — none: the viewer starts no agy
 * @param {() => Promise<readonly AgyRun[]>} agy.runs — its processes alive, as they were a moment ago at most
 * @param {() => Promise<readonly AgyRun[]>} agy.runsNow — as they are now
 * @param {(pids: readonly number[]) => void} agy.seen — told the processes herdr names agy in agy panes: they are agy's, though
 *   the system's list of processes has not said so yet (agy-live.js createAgyCheck)
 * @param {import('./herdr-view.js').TabAgentDeps} deps
 * @returns {import('./herdr-view.js').TabAgent}
 */
export function agyInTabs({ command, runs, runsNow, seen }, { herdr, state, restart }) {
  /** agy's runs open at the last look, each by its process and when it started. @type {ReadonlySet<string>} */
  let runsSeen = new Set();
  /** The run each pane had then, by the panes' ids. @type {ReadonlyMap<string, AgyRun>} */
  let runIn = new Map();
  /** The panes agy was ended in since the last look, by their ids. @type {Set<string>} */
  const justEnded = new Set();

  /**
   * The processes in front of the agy panes, for agy's runs to be told apart by them (agy-live.js agyPanes). They do not change
   * while the pane's agy runs; where they are no open run's, agy has not logged its run yet, quit there, or started anew.
   * @param {readonly Pane[]} panes
   * @param {readonly AgyRun[]} open
   * @param {import('./session-panes.js').Fronts} fronts
   */
  async function processesIn(panes, open, fronts) {
    const runsNow = new Set(open.map(({ serverPid, startedAt }) => `${serverPid}@${startedAt}`));
    // a run come since the last look may be in front where another was before
    if ([...runsNow].some((run) => !runsSeen.has(run))) fronts.doubt(panes);
    runsSeen = runsNow;
    /** @type {Map<string, readonly number[]>} */
    const told = new Map();
    for (const pane of panes) {
      const before = fronts.told(pane);
      // the run ended may be told alive a moment longer
      const wasEnded = justEnded.delete(pane.paneId);
      const front = await fronts.of(pane, ({ pids }) => !wasEnded && open.some((run) => pids.includes(run.serverPid)));
      if (front === undefined) continue;
      told.set(pane.paneId, front.pids);
      // herdr's word that agy runs there: the system's list of processes is slow to say so on Windows
      if (front !== before) seen(foregroundPrograms(front.info).filter(({ program }) => isAgyProgram(program)).map(({ pid }) => pid));
    }
    return told;
  }

  /**
   * The conversation a session is: a run goes by an id of its own till its first message, and there is none to go on with yet.
   * @param {string} session
   * @returns {Promise<string | undefined>}
   */
  async function conversationOf(session) {
    const run = (await runs()).find((one) => agyStartedId(one) === session);
    return run === undefined ? session : run.conversation;
  }

  return {
    name: 'agy',
    launchers: command === undefined ? [] : ['agy'],
    // agy goes on with a conversation by its id: it makes no copy of one
    forks: false,
    // what its pane's title holds is its shell's, a program's path
    titlesTerminal: false,
    async look(panes, fronts) {
      const agyOnes = panes.filter((pane) => pane.agent === 'agy');
      // agy's runs are looked at only while a pane runs agy
      if (agyOnes.length === 0) return { sessions: new Map() };
      const open = await runs();
      const found = agyPanes(panes, open, await processesIn(agyOnes, open, fronts));
      runIn = found.runs;
      return { sessions: found.conversations, fresh: found.started };
    },
    tellsWhatIsOpen: true,
    // after /resume the same process has another conversation, and this one may be open in another pane. A run goes by an id of
    // its own until its first message, and the page by that one a moment longer
    async stillIn(session, pane) {
      const before = runIn.get(pane.paneId);
      const run = (await runsNow()).find(({ serverPid }) => serverPid === before?.serverPid);
      return run !== undefined && (run.conversation === session || agyStartedId(run) === session) ? { pid: run.serverPid } : undefined;
    },
    open: async (session) => ((await runs()).some((run) => run.conversation === session) ? {} : undefined),
    async startOf({ goOn }) {
      if (command === undefined) return undefined;
      const conversation = goOn === undefined ? undefined : await conversationOf(goOn.session);
      const line = [command, ...(conversation === undefined ? startingWith(await state.startChoices.get('agy')) : ['--conversation', conversation])].join(' ');
      const compactAt = conversation === undefined ? undefined : await state.agyCompact.get(conversation);
      return { line: compactAt === undefined ? line : compactingAt(compactAt, line, restart.shell), trustsFolder: true };
    },
    async end(pane) {
      if (!(await paneShell(herdr, pane).clear(restart.endProcess))) return false;
      justEnded.add(pane);
      // Give the pane's shell a moment to take input again.
      await delay(shellStepMs);
      return true;
    },
  };
}

/**
 * What follows agy's command to start a new conversation with what was chosen for it.
 * @param {import('../public/model/start-choices.js').StartChoice | undefined} choice
 * @returns {string[]}
 */
function startingWith(choice) {
  if (choice === undefined) return [];
  return ['--model', choice.model, ...(choice.effort === undefined ? [] : ['--effort', choice.effort])];
}

/**
 * agy's command, for it to compact at a threshold for that start alone: in a POSIX shell the variable ahead of the
 * command; in PowerShell set ahead and taken away once agy is done — the tab's shell left as it was.
 * @param {string} at — a threshold (public/model/agy-compact.js): nothing a shell reads otherwise than as written
 * @param {string} line
 * @param {'powershell' | 'posix'} shell
 */
function compactingAt(at, line, shell) {
  return shell === 'powershell' ? `$env:${compactVariable}='${at}'; ${line}; Remove-Item Env:${compactVariable}` : `${compactVariable}=${at} ${line}`;
}
