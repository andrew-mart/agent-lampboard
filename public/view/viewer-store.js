// @ts-check
// A list the viewer keeps of a session, the same on every device — its notes, the files pinned beside it, the messages
// flagged — as the page shows and changes it. A change shows at once; the viewer's answer, the whole list with the change in
// it, then takes its place. What is changed on another device shows as the window is come back to. An answer asked for
// before the latest change comes without it, and is dropped.
import { isRecord, text } from '../model/narrow.js';
import { askViewer, tellViewer } from './ask-viewer.js';

/**
 * @template Value, Change
 * @typedef {object} Kept — what the viewer keeps, and how it is changed
 * @property {string} address — the viewer tells it there, and is told its changes
 * @property {string} session
 * @property {(answer: unknown) => Value} parse — of the viewer's answer; of undefined, nothing told yet, the list empty
 * @property {(value: Value, change: Change) => Value} apply — a change made on what shows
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
 * @property {() => void} dispose — it is read no more as the window is come back to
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
  /** The changes made, and the readings anew, counted: an answer to anything before the latest of them comes too late. */
  let turns = 0;

  const read = async () => {
    const turn = turns;
    const answer = await askViewer(address, { session });
    if (turn === turns && refusalIn(answer) === undefined) show(parse(answer));
  };
  window.addEventListener('focus', read);
  void read();

  return {
    now: () => value,
    async change(change) {
      turns += 1;
      const turn = turns;
      show(apply(value, change));
      const answer = await tellViewer(address, { session, ...body(change) });
      const error = refusalIn(answer);
      if (turn === turns) {
        if (error === undefined) show(parse(answer));
        else void read();
      }
      return error === undefined ? { ok: true } : { ok: false, error };
    },
    reload() {
      turns += 1;
      void read();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    dispose: () => window.removeEventListener('focus', read),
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
