// @ts-check
// Codex in herdr's tabs: which thread each pane runs (codex-live.js), whether it is at work or done though herdr has it at
// rest, and how a thread is started, gone on with and ended there.
import { setTimeout as delay } from 'node:timers/promises';
import { codexPanes } from './codex-live.js';
import { showsWorking } from './codex-screen.js';
import { paneShell, shellLooks, shellStepMs } from './pane-shell.js';

/**
 * @typedef {import('./codex-live.js').LiveThread} LiveThread
 */

/**
 * @typedef {object} CodexTabsDeps
 * @property {import('./composer.js').RunHerdr} herdr
 * @property {() => Promise<readonly LiveThread[]>} threads — those Codex has open now
 * @property {string} command
 * @property {() => Promise<import('../public/model/history.js').History>} history
 * @property {import('./herdr-view.js').Restarting} restart
 */

/**
 * @param {CodexTabsDeps} deps
 * @returns {import('./herdr-view.js').TabAgent}
 */
export function codexInTabs({ herdr, threads, command, history, restart }) {
  /**
   * When the page started Codex in a pane, ms, by pane id: before its first message Codex's thread names no folder,
   * and the pane runs the first one made after it started (codex-live.js).
   * @type {Map<string, number>}
   */
  const starts = new Map();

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
    forks: true,
    titlesTerminal: true,
    async look(panes) {
      // a pane gone forgets when Codex was started in it
      for (const pane of starts.keys()) if (!panes.some((one) => one.paneId === pane)) starts.delete(pane);
      const codexOnes = panes.filter((pane) => pane.agent === 'codex');
      // Codex's threads are looked at only while a pane runs Codex
      const open = codexOnes.length > 0 ? await threads() : [];
      const sessions = open.length > 0 ? codexPanes(panes, open, starts, await history()) : new Map();
      const atRest = codexOnes.filter((pane) => pane.status !== 'working' && pane.status !== 'blocked').map((pane) => pane.paneId);
      return { sessions, sides: sidesIn(sessions, open), working: await workingAmong(atRest), done: doneAmong(atRest, sessions, open) };
    },
    // whether it has a thread open now it cannot tell everywhere: a closed one leaves its lock behind, which only Windows
    // tells from one held (codex-live.js lockHeld)
    startOf: async ({ goOn }) => ({
      line: [command, ...goingOn(goOn)].join(' '),
      started(pane, at) {
        starts.set(pane, at);
      },
    }),
    async end(pane) {
      const shell = paneShell(herdr, pane);
      const [client, ...others] = await shell.running();
      if (client === undefined || others.length > 0 || !(await restart.endProcess(client, 'codex'))) return false;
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
