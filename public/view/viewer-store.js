// @ts-check
// What the viewer keeps of a session, the same on every device — its notes, the files pinned beside it, the messages
// flagged, its desk — as the page shows and changes it. A change shows at once, and stays until the viewer has it or refuses
// it: changes are told one at a time, in their order, and one not answered is told again. The viewer's answer, all it keeps
// with the change made, takes the place of what it told before. What is changed on another device shows as the window is
// come back to. An answer to what was asked before the latest one answered comes too late, and is dropped. A session left
// while a change of it waits, the change goes on being told, and shows again as the session is come back to.
import { newId } from '../model/new-id.js';
import { answerMs, askViewer, refusalIn, tellViewer, viewerBackEvent } from './ask-viewer.js';
import { createRetry } from './retry.js';

/**
 * @template Value, Change
 * @typedef {object} Kept — what the viewer keeps of a session, and how it is changed
 * @property {string} address — the viewer tells it there, and is told its changes
 * @property {string} session
 * @property {(answer: unknown) => Value} parse — what the viewer answered, read; undefined, nothing answered yet: as when
 *   nothing is kept
 * @property {(value: Value, change: Change) => Value} [apply] - a change made on what shows; without it a change shows once
 *   the viewer has made it, and one not answered is not told again: its reader has seen nothing come of it, and may have
 *   gone on
 * @property {(earlier: Change, later: Change) => Change | undefined} [join] - two changes that wait one behind the other told
 *   as one; undefined: each by itself, as they all are without it
 * @property {(change: Change) => object} [body] - what the viewer is told of a change, beside the session: { change } unless
 *   given
 */

/**
 * How a change went: the viewer made it, or why not (refusalIn).
 * @typedef {{ ok: true } | { ok: false, error: string }} ChangeOutcome
 */

/**
 * @template Value, Change
 * @typedef {object} ViewerStore
 * @property {() => Value} now — as it shows
 * @property {(change: Change) => Promise<ChangeOutcome>} change — made on what shows, and told to the viewer; how it went,
 *   once the viewer has answered
 * @property {() => Promise<boolean>} flush — what waits told at once: whether the viewer has all of it, or does not answer.
 *   What is to come after the changes made here waits for this
 * @property {() => void} reload — read anew: it is another desk's now, or was changed in some other way. An answer to what
 *   was asked for or told before is not shown
 * @property {(listener: (value: Value) => void) => () => void} onChange — the listener called with it each time it shows
 *   anew, until the function given back is called
 * @property {() => void} dispose — it is read no more, and nobody is told of it; what was changed is told to the viewer still
 */

/**
 * What was let go of with a change the viewer had not answered, by its address and session.
 * @type {Map<string, unknown>}
 */
const unfinished = new Map();

/**
 * @template Value, Change
 * @param {Kept<Value, Change>} kept
 * @returns {ViewerStore<Value, Change>}
 */
export function createViewerStore({ address, session, body = (change) => ({ change }), ...kind }) {
  const key = `${address} ${session}`;
  // of one kind with this: what the viewer keeps at an address is changed by one module alone
  const left = /** @type {SharedValue<Value, Change> | undefined} */ (unfinished.get(key));
  unfinished.delete(key);
  const shared = left ?? createSharedValue({
    ...kind,
    ask: () => askViewer(address, { session }, { withinMs: answerMs }),
    tell: (change, id) => tellViewer(address, { session, ...body(change) }, { withinMs: answerMs, changeId: id }),
    onToldAll: () => void unfinished.delete(key),
  });
  window.addEventListener('focus', shared.look);
  window.addEventListener(viewerBackEvent, shared.lookAgain);
  shared.look();
  /** @type {(() => void)[]} */
  const stops = [];
  let isLetGo = false;
  const keepUnfinished = () => {
    if (isLetGo && shared.isWaiting()) unfinished.set(key, shared);
  };
  return {
    now: shared.now,
    change(change) {
      const outcome = shared.change(change);
      // through a list let go of: a note goes on being written in the side panel as its session is left
      keepUnfinished();
      return outcome;
    },
    flush: shared.flush,
    reload: shared.reload,
    onChange(listener) {
      const stop = shared.onChange(listener);
      stops.push(stop);
      // come back to, it shows already
      if (left !== undefined) queueMicrotask(() => listener(shared.now()));
      return stop;
    },
    dispose() {
      window.removeEventListener('focus', shared.look);
      window.removeEventListener(viewerBackEvent, shared.lookAgain);
      for (const stop of stops) stop();
      isLetGo = true;
      keepUnfinished();
    },
  };
}

/**
 * @template Value, Change
 * @typedef {object} Shared — how it is asked for and changed; parse, apply, join: as in Kept
 * @property {() => Promise<unknown>} ask — the viewer's answer, undefined for none
 * @property {(change: Change, id: string) => Promise<unknown>} tell — its answer to a change; id: the change's own, by which
 *   the viewer makes it once, however often it is told (server/told-once.js)
 * @property {(answer: unknown) => Value} parse
 * @property {(value: Value, change: Change) => Value} [apply]
 * @property {(earlier: Change, later: Change) => Change | undefined} [join]
 * @property {() => void} onToldAll — no change waits any more
 */

/**
 * @template Value, Change
 * @typedef {Pick<ViewerStore<Value, Change>, 'now' | 'change' | 'flush' | 'reload' | 'onChange'> & {
 *   look: () => void,
 *   lookAgain: () => void,
 *   isWaiting: () => boolean,
 * }} SharedValue — look: read again, or a change that waits told at once; lookAgain: only if a change waits, or it was last
 *   read in vain; isWaiting: whether the viewer has not answered a change yet
 */

/**
 * @template Change
 * @typedef {object} Waiting — a change the viewer has not answered
 * @property {string} id
 * @property {Change} change
 * @property {Promise<ChangeOutcome>} outcome
 * @property {(outcome: ChangeOutcome) => void} answered — says how it went
 */

/**
 * @template Change
 * @param {Change} change
 * @returns {Waiting<Change>}
 */
function waitingOf(change) {
  /** @type {Waiting<Change>['answered']} */
  let answered = () => undefined;
  /** @type {Promise<ChangeOutcome>} */
  const outcome = new Promise((resolve) => {
    answered = resolve;
  });
  return { id: newId(), change, outcome, answered };
}

/**
 * What the viewer keeps for its pages, as this one shows and changes it.
 * @template Value, Change
 * @param {Shared<Value, Change>} shared
 * @returns {SharedValue<Value, Change>}
 */
function createSharedValue({ ask, tell, parse, apply, join, onToldAll }) {
  /** What the viewer told last. */
  let told = parse(undefined);
  /** What was changed here since, in its order: the first is on its way, or waits to be told again. */
  /** @type {readonly Waiting<Change>[]} */
  let waiting = [];
  let value = told;
  /** @type {Set<(value: Value) => void>} */
  const listeners = new Set();
  const show = () => {
    const next = apply === undefined ? told : waiting.reduce((list, { change }) => apply(list, change), told);
    if (next === value) return;
    value = next;
    for (const listener of listeners) listener(next);
  };

  /** What the viewer was asked and told, counted: each has its turn. */
  let turns = 0;
  /** The turn of what it told last: an answer to an earlier one comes too late. */
  let toldTurn = 0;
  /** @param {number} turn @param {unknown} answer @returns {boolean} — whether it comes in time */
  const take = (turn, answer) => {
    if (turn < toldTurn) return false;
    toldTurn = turn;
    told = parse(answer);
    return true;
  };
  const read = async () => {
    turns += 1;
    const turn = turns;
    const answer = await ask();
    if (refusalIn(answer) === undefined && take(turn, answer)) show();
  };

  /** Those to be told whether the viewer has all that was changed (flush). */
  /** @type {((hasAll: boolean) => void)[]} */
  let asking = [];
  /** @param {boolean} hasAll */
  const tellAsking = (hasAll) => {
    for (const tell of asking) tell(hasAll);
    asking = [];
  };

  const retry = createRetry(() => void tellFirst());
  let isTelling = false;
  /** The first change that waits told, and those after it in their turn. */
  const tellFirst = async () => {
    const [first] = waiting;
    if (first === undefined || isTelling) return;
    isTelling = true;
    turns += 1;
    const turn = turns;
    const answer = await tell(first.change, first.id);
    isTelling = false;
    const error = refusalIn(answer);
    if (error === 'no-answer' && apply !== undefined) {
      tellAsking(false);
      return retry.later();
    }
    waiting = waiting.slice(1);
    const isToldAll = error === undefined && take(turn, answer);
    // made, and answered too late: it stands until the list is read, which has it
    if (isToldAll || error !== undefined) show();
    first.answered(error === undefined ? { ok: true } : { ok: false, error });
    if (waiting.length > 0) return tellFirst();
    if (!isToldAll) void read();
    tellAsking(true);
    onToldAll();
  };
  const look = () => {
    // read before the viewer has made a change that waits, it would come without it; the answer to the change brings it all
    if (waiting.length === 0) void read();
    else retry.now();
  };

  return {
    now: () => value,
    isWaiting: () => waiting.length > 0,
    change(change) {
      // the first was told, and may be made already
      const last = waiting.length > 1 ? waiting.at(-1) : undefined;
      const joined = last === undefined ? undefined : join?.(last.change, change);
      const next = last === undefined || joined === undefined ? waitingOf(change) : { ...last, change: joined };
      waiting = [...waiting.filter((one) => one.id !== next.id), next];
      show();
      // one waiting to be told again is told now, its reader being there
      retry.stop();
      void tellFirst();
      return next.outcome;
    },
    flush() {
      retry.now();
      return new Promise((tell) => {
        if (waiting.length === 0) tell(true);
        else asking.push(tell);
      });
    },
    look,
    lookAgain() {
      if (waiting.length > 0 || toldTurn < turns) look();
    },
    reload() {
      turns += 1;
      toldTurn = turns;
      void read();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
