// @ts-check
// What the viewer does in the panes of the sessions — a prompt typed, a question answered, an agent ended — one piece of work
// after another: the keys of a prompt typed while a side panel or the /rewind menu is open would be the panel's or the menu's. By
// session, and by pane as well: two sessions may have one terminal between them, as a Codex thread and its side conversation do.
//
// A piece of work holds what it began with: the pane its session was in as its turn came, and the agent's process in front of that
// one. An agent may be gone from there at any moment, quit or ended, and leave a shell in front, which runs what is typed. So
// before each key it is asked whether they are there still.
import { setTimeout as delay } from 'node:timers/promises';
import { createTurnsByPlace } from './turns.js';

/**
 * @typedef {import('./session-panes.js').PanePlace} PanePlace
 * @typedef {import('./session-panes.js').SessionPlace} SessionPlace
 * @typedef {import('./session-panes.js').NoPlace} NoPlace
 */

/**
 * A pane as a piece of work has it.
 * @template {PanePlace} [Place=SessionPlace]
 * @typedef {object} HeldPane
 * @property {Place} place
 * @property {() => Promise<boolean>} isHeld — whether a key may go there now
 * @property {AbortSignal} signal — tells the work to give up: it types nothing from then on, and is waited for
 */

/**
 * @typedef {object} Panes — as session-panes.js tells of them
 * @property {(session: string) => Promise<SessionPlace | NoPlace>} find — where a session runs now
 * @property {(pane: string) => Promise<PanePlace | NoPlace>} startedIn — where an agent runs now that was just started in a pane
 * @property {(place: PanePlace) => Promise<boolean>} isThere — whether the process found there has the pane's keys still
 */

/** @typedef {ReturnType<typeof createPaneTurns>} PaneTurns */

/** @param {Panes} panes */
export function createPaneTurns({ find, startedIn, isThere }) {
  const turns = createTurnsByPlace();

  /**
   * @template {PanePlace} Place
   * @template Done
   * @param {() => Promise<Place | NoPlace>} findNow — which pane it is
   * @param {(pane: HeldPane<Place>) => Promise<Done>} work
   * @param {readonly AbortSignal[]} signals — that tell the work to give up, beside the one of the pane's turn
   * @param {number} [patienceMs]
   * @returns {Promise<Done | { ok: false, error: NoPlace['kind'] }>}
   */
  async function inItsPane(findNow, work, signals, patienceMs) {
    const place = await findNow();
    if (place.kind !== 'pane') return { ok: false, error: place.kind };
    const hasToWait = !turns.isFree(place.pane);
    const outcome = await turns.take(place.pane, async (inPane) => {
      // what the other session of a terminal has going on there may take minutes
      const now = hasToWait ? await findNow() : place;
      if (now.kind !== 'pane' || now.pane !== place.pane) return undefined;
      const signal = AbortSignal.any([...signals, inPane]);
      const isHeld = async () => !signal.aborted && (await isThere(now)) && !signal.aborted;
      return { of: await work({ place: now, isHeld, signal }) };
    }, patienceMs);
    return outcome === undefined ? inItsPane(findNow, work, signals, patienceMs) : outcome.of;
  }

  return {
    find,
    /**
     * Work in the pane a session runs in, in its turn; refused when it runs in none.
     * @template Done
     * @param {string} session
     * @param {(pane: HeldPane) => Promise<Done>} work
     * @param {number} [patienceMs] - what is under way there is told to give up then; unless told it takes as long as it does
     * @returns {Promise<Done | { ok: false, error: NoPlace['kind'] }>}
     */
    take: (session, work, patienceMs) => turns.take(session, (signal) => inItsPane(() => find(session), work, [signal], patienceMs), patienceMs),
    /**
     * Work in a pane that an agent was just started in, which tells no session yet, in the pane's turn; refused when nothing runs there.
     * @template Done
     * @param {string} pane
     * @param {(pane: HeldPane<PanePlace>) => Promise<Done>} work
     * @returns {Promise<Done | { ok: false, error: NoPlace['kind'] }>}
     */
    takeIn: (pane, work) => inItsPane(() => startedIn(pane), work, []),
    watch: turns.watch,
    /** Whether nothing is under way in a pane, by its id. */
    isFree: turns.isFree,
    /**
     * Once nothing is under way in a pane any more; or after so many ms, for that may take minutes.
     * @param {string} pane @param {number} atMostMs
     */
    async whenFree(pane, atMostMs) {
      await Promise.race([turns.take(pane, async () => undefined), delay(atMostMs, undefined, { ref: false })]);
    },
  };
}
