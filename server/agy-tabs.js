// @ts-check
// Antigravity CLI (agy) in herdr's tabs: which conversation each pane runs (agy-live.js), and how one is started, gone on
// with and ended there.
import { setTimeout as delay } from 'node:timers/promises';
import { agyPanes, isAgyProgram } from './agy-live.js';
import { foregroundPids, foregroundPrograms, succeeded } from './herdr.js';
import { paneShell, shellStepMs } from './pane-shell.js';

/**
 * @typedef {import('./herdr.js').Pane} Pane
 * @typedef {import('./agy-live.js').AgyRun} AgyRun
 */

/**
 * @typedef {object} AgyTabsDeps
 * @property {import('./composer.js').RunHerdr} herdr
 * @property {() => Promise<readonly AgyRun[]>} runs — agy's processes alive now
 * @property {(pids: readonly number[]) => void} seen — told the processes herdr names agy in agy panes: they are agy's,
 *   though the system's list of processes has not said so yet (agy-live.js createAgyCheck)
 * @property {string | undefined} command — none: the viewer starts no agy
 * @property {import('./viewer-state.js').ViewerState['agyCompact']} compact — where each conversation compacts, set in the page
 * @property {import('./herdr-view.js').Restarting} restart
 * @property {(pane: string) => void} trustFolder — the question whether to trust the folder answered yes, if it is asked
 */

/** The variable agy reads where to compact a conversation at (agy 1.5.15). */
const compactVariable = 'AGY_CLI_AUTO_COMPACT_OVERRIDE';

/**
 * @param {AgyTabsDeps} deps
 * @returns {import('./herdr-view.js').TabAgent}
 */
export function agyInTabs({ herdr, runs, seen, command, compact, restart, trustFolder }) {
  /**
   * The processes herdr told in each agy pane, by pane id: asked once for a pane while they hold an agy run's process —
   * a pane's process does not change while it runs — and asked again once they hold none: agy not logged its run yet,
   * quit there, or started anew.
   * @type {Map<string, readonly number[]>}
   */
  const told = new Map();

  /**
   * The processes in the agy panes, for agy's runs to be told apart by them (agy-live.js agyPanes).
   * @param {readonly Pane[]} panes
   * @param {readonly AgyRun[]} open
   * @returns {Promise<ReadonlyMap<string, readonly number[]>>}
   */
  async function processesIn(panes, open) {
    for (const pane of told.keys()) if (!panes.some((one) => one.paneId === pane)) told.delete(pane);
    for (const { paneId } of panes) {
      const known = told.get(paneId);
      if (known !== undefined && open.some((run) => known.includes(run.serverPid))) continue;
      const info = await herdr(['pane', 'process-info', '--pane', paneId]);
      if (!succeeded(info)) continue;
      told.set(paneId, foregroundPids(info.json));
      // herdr's word that agy runs there: the system's list of processes is slow to say so on Windows
      seen(foregroundPrograms(info.json).filter(({ program }) => isAgyProgram(program)).map(({ pid }) => pid));
    }
    return told;
  }

  return {
    name: 'agy',
    launchers: command === undefined ? [] : ['agy'],
    // agy goes on with a conversation by its id: it makes no copy of one
    forks: false,
    // what its pane's title holds is its shell's, a program's path
    titlesTerminal: false,
    async look(panes) {
      const agyOnes = panes.filter((pane) => pane.agent === 'agy');
      // agy's runs are looked at only while a pane runs agy
      if (agyOnes.length === 0) return { sessions: new Map() };
      const open = await runs();
      const { conversations, started } = agyPanes(panes, open, await processesIn(agyOnes, open));
      return { sessions: conversations, fresh: started };
    },
    hasOpen: async (conversation) => (await runs()).some((run) => run.conversation === conversation),
    async startOf({ goOn }) {
      if (command === undefined) return undefined;
      const line = goOn === undefined ? command : `${command} --conversation ${goOn.session}`;
      const compactAt = goOn === undefined ? undefined : await compact.get(goOn.session);
      return { line: compactAt === undefined ? line : compactingAt(compactAt, line, restart.shell), started: trustFolder };
    },
    async end(pane) {
      if (!(await paneShell(herdr, pane).clear(restart.endProcess))) return false;
      told.delete(pane);
      // Give the pane's shell a moment to take input again.
      await delay(shellStepMs);
      return true;
    },
  };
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
