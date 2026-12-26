// @ts-check
// What the viewer keeps for its pages, the same on every device, as the page shows and changes it. Of a session: its notes,
// the files pinned beside it, the messages flagged, its desk (createViewerStore). Of herdr's agents: the answers seen, those
// kept lit (lamp-marks.js). A change shows at once; the viewer's answer, all it keeps with the change made, then takes the
// place of what shows. What is changed on another device shows as it is read again. An answer that may be without a change
// that shows — asked for before it, or before the viewer had made it — is dropped.
import { askViewer, refusalIn, tellViewer, viewerBackEvent } from './ask-viewer.js';

/**
 * How long the viewer's answer is waited for: a phone loses requests under way as its browser is put away, and nothing
 * comes of one, not even that it failed. A change waited for keeps the list from being read.
 */
export const answerMs = 20_000;

/**
 * How a change went: the viewer made it, or why not (refusalIn).
 * @typedef {{ ok: true } | { ok: false, error: string }} ChangeOutcome
 */

/**
 * @template Value, Change
 * @typedef {object} Shared — what the viewer keeps, and how it is asked for and changed
 * @property {Value} initial — until the viewer has answered
 * @property {() => Promise<unknown>} ask — the viewer's answer, undefined for none
 * @property {(change: Change) => Promise<unknown>} tell — its answer to a change
 * @property {(answer: unknown, now: Value) => Value | undefined} parse — what an answer tells is kept, the same object as
 *   now for no news; undefined: it does not tell, as when it says no more than that a change is made, and what shows stays
 * @property {(value: Value, change: Change) => Value} [apply] - a change made on what shows; without it, a change shows
 *   once the viewer has made it
 * @property {boolean} [isPolled] - looked at all the while by a poll of the page's, which tells in its time what became of
 *   changes not made, or told together; otherwise it is read at once after them
 */

/**
 * @template Value, Change
 * @typedef {object} SharedValue
 * @property {() => Value} now — as it shows
 * @property {(change: Change) => Promise<ChangeOutcome>} change — made on what shows, and told to the viewer
 * @property {() => Promise<void>} look — read again; not while a change is on its way
 * @property {() => void} lookAgain — read again if it was last read in vain, the viewer out of reach
 * @property {() => void} reload — read anew: it was changed in some other way. An answer to what was asked for or told
 *   before is not shown
 * @property {(listener: (value: Value) => void) => () => void} onChange — the listener called with it each time it shows
 *   anew, until the function given back is called
 */

/**
 * @template Value, Change
 * @param {Shared<Value, Change>} shared
 * @returns {SharedValue<Value, Change>}
 */
export function createSharedValue({ initial, ask, tell, parse, apply, isPolled = false }) {
  let value = initial;
  /** @type {Set<(value: Value) => void>} */
  const listeners = new Set();
  /** @param {Value | undefined} next — none: the answer does not tell */
  const show = (next) => {
    if (next === undefined || next === value) return;
    value = next;
    for (const listener of listeners) listener(next);
  };
  /** The readings and the changes, counted as the viewer is asked and told: each has its turn. */
  let turns = 0;
  /** The turn of what shows: the answer to an earlier one comes too late. */
  let shownTurn = 0;
  /** The changes on their way: told to the viewer, not answered yet. */
  let onTheirWay = 0;

  const read = async () => {
    turns += 1;
    const turn = turns;
    const answer = await ask();
    if (turn < shownTurn || refusalIn(answer) !== undefined) return;
    shownTurn = turn;
    show(parse(answer, value));
  };
  const look = async () => {
    // read before the viewer has made a change on its way, it would come without it; the answer to the change brings it all
    if (onTheirWay === 0) await read();
  };

  return {
    now: () => value,
    async change(change) {
      const isAlone = onTheirWay === 0;
      turns += 1;
      const turn = turns;
      shownTurn = turn;
      onTheirWay += 1;
      if (apply !== undefined) show(apply(value, change));
      const answer = await tell(change);
      onTheirWay -= 1;
      const error = refusalIn(answer);
      if (onTheirWay === 0) {
        // changes on their way together the viewer makes in any order: no answer to one is sure to have the others
        if (error === undefined && isAlone && turn === shownTurn) show(parse(answer, value));
        else if (!isPolled) void read();
      }
      return error === undefined ? { ok: true } : { ok: false, error };
    },
    look,
    lookAgain() {
      if (shownTurn < turns) void look();
    },
    reload() {
      turns += 1;
      shownTurn = turns;
      void read();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/**
 * @template Value, Change
 * @typedef {object} Kept — what the viewer keeps of a session, and how it is changed
 * @property {string} address — the viewer tells it there, and is told its changes
 * @property {string} session
 * @property {(answer: unknown) => Value} parse — what the viewer answered, read; undefined, nothing answered yet: as when
 *   nothing is kept
 * @property {(value: Value, change: Change) => Value} [apply] - as in Shared
 * @property {(change: Change) => object} [body] - what the viewer is told of a change, beside the session: { change } unless
 *   given
 */

/**
 * @template Value, Change
 * @typedef {Pick<SharedValue<Value, Change>, 'now' | 'change' | 'reload' | 'onChange'> & { dispose: () => void }} ViewerStore —
 *   reload: it is another desk's now, or was changed in some other way; dispose: it is read no more
 */

/**
 * What the viewer keeps of a session: read at once, and again as the window is come back to. What was asked for in vain, the
 * viewer out of reach, is asked for again once it is back.
 * @template Value, Change
 * @param {Kept<Value, Change>} kept
 * @returns {ViewerStore<Value, Change>}
 */
export function createViewerStore({ address, session, parse, apply, body = (change) => ({ change }) }) {
  const { now, change, look, lookAgain, reload, onChange } = createSharedValue({
    initial: parse(undefined),
    ask: () => askViewer(address, { session }, { withinMs: answerMs }),
    /** @param {Change} change */
    tell: (change) => tellViewer(address, { session, ...body(change) }, { withinMs: answerMs }),
    parse,
    ...(apply === undefined ? {} : { apply }),
  });
  const comeBack = () => void look();
  window.addEventListener('focus', comeBack);
  window.addEventListener(viewerBackEvent, lookAgain);
  void look();
  return {
    now,
    change,
    reload,
    onChange,
    dispose() {
      window.removeEventListener('focus', comeBack);
      window.removeEventListener(viewerBackEvent, lookAgain);
    },
  };
}
