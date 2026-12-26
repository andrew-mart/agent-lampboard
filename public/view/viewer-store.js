// @ts-check
// What the viewer keeps of a session, the same on every device — its notes, the files pinned beside it, the messages
// flagged, its desk — as the page shows and changes it. A change shows at once; the viewer's answer, all it keeps with the
// change made, then takes the place of what shows. What is changed on another device shows as the window is come back to. An
// answer that may be without a change that shows — asked for before it, or before the viewer had made it — is dropped. What
// was asked for in vain, the viewer out of reach, is asked for again once it is back.
import { isRecord, text } from '../model/narrow.js';
import { askViewer, tellViewer, viewerBackEvent } from './ask-viewer.js';

/**
 * How long the viewer's answer is waited for: a phone loses requests under way as its browser is put away, and nothing
 * comes of one, not even that it failed. A change waited for keeps the list from being read.
 */
const answerMs = 20_000;

/**
 * @template Value, Change
 * @typedef {object} Kept — what the viewer keeps, and how it is changed
 * @property {string} address — the viewer tells it there, and is told its changes
 * @property {string} session
 * @property {(answer: unknown) => Value} parse — what the viewer answered, read; undefined, nothing answered yet: as when
 *   nothing is kept
 * @property {(value: Value, change: Change) => Value} [apply] - a change made on what shows; without it, a change shows
 *   once the viewer has made it
 * @property {(change: Change) => object} [body] - what the viewer is told of a change, beside the session: { change } unless
 *   given
 */

/**
 * How a change went: the viewer made it, or why not, in its own word — "failed": it did not answer.
 * @typedef {{ ok: true } | { ok: false, error: string }} ChangeOutcome
 */

/**
 * @template Value, Change
 * @typedef {object} ViewerStore
 * @property {() => Value} now — as it shows
 * @property {(change: Change) => Promise<ChangeOutcome>} change — made on what shows, and told to the viewer
 * @property {() => void} reload — read anew: it is another desk's now, or was changed in some other way. An answer to what
 *   was asked for or told before is not shown
 * @property {(listener: (value: Value) => void) => () => void} onChange — the listener called with it each time it shows
 *   anew, until the function given back is called
 * @property {() => void} dispose — it is read no more
 */

/**
 * @template Value, Change
 * @param {Kept<Value, Change>} kept
 * @returns {ViewerStore<Value, Change>}
 */
export function createViewerStore({ address, session, parse, apply, body = (change) => ({ change }) }) {
  let value = parse(undefined);
  /** @type {Set<(value: Value) => void>} */
  const listeners = new Set();
  /** @param {Value} next */
  const show = (next) => {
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
    const answer = await askViewer(address, { session }, { withinMs: answerMs });
    if (turn < shownTurn || refusalIn(answer) !== undefined) return;
    shownTurn = turn;
    show(parse(answer));
  };
  const comeBack = () => {
    // read before the viewer has made a change on its way, it would come without it; the answer to the change brings it all
    if (onTheirWay === 0) void read();
  };
  const askAgain = () => {
    // the latest reading was not answered: the page was opened out of reach of the viewer, or came back too early
    if (shownTurn < turns) comeBack();
  };
  window.addEventListener('focus', comeBack);
  window.addEventListener(viewerBackEvent, askAgain);
  void read();

  return {
    now: () => value,
    async change(change) {
      const isAlone = onTheirWay === 0;
      turns += 1;
      const turn = turns;
      shownTurn = turn;
      onTheirWay += 1;
      if (apply !== undefined) show(apply(value, change));
      const answer = await tellViewer(address, { session, ...body(change) }, { withinMs: answerMs });
      onTheirWay -= 1;
      const error = refusalIn(answer);
      if (onTheirWay === 0) {
        // changes on their way together the viewer makes in any order: no answer to one is sure to have the others
        if (error === undefined && isAlone && turn === shownTurn) show(parse(answer));
        else void read();
      }
      return error === undefined ? { ok: true } : { ok: false, error };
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
    dispose() {
      window.removeEventListener('focus', comeBack);
      window.removeEventListener(viewerBackEvent, askAgain);
    },
  };
}

/**
 * Why the viewer did not do as asked.
 * @param {unknown} answer
 * @returns {string | undefined} — none: it did
 */
function refusalIn(answer) {
  if (answer === undefined) return 'failed';
  return isRecord(answer) && answer.ok === false ? (text(answer.error) ?? 'failed') : undefined;
}
