// @ts-check
// What the viewer keeps for its pages, the same on every device, as the page shows and changes it. Of a session: its notes,
// the files pinned beside it, the messages flagged, its desk (createViewerStore). Of herdr's agents: the answers seen, those
// kept lit (lamp-marks.js). A change shows at once, and stays until the viewer has it or refuses
// it: changes are told one at a time, in their order, and one not answered is told again. The viewer's answer, all it keeps
// with the change made, takes the place of what it told before. What is changed on another device shows as the window is
// come back to. An answer to what was asked before the latest one answered comes too late, and is dropped. A session left
// while a change of it waits, the change goes on being told, and shows again as the session is come back to.
import { newId } from '../model/new-id.js';
import { answerMs, askViewer, refusalIn, tellViewer, viewerBackEvent } from './ask-viewer.js';
import { createRetry } from './retry.js';

/** Told on the window of what the viewer does not have, or has at last, its detail an Unsaved. */
export const unsavedEvent = 'viewer:unsaved';
/**
 * How the changes of one list, or of whatever else the viewer keeps, stand with it; of: which. They wait for an answer in
 * vain, are saved after all, or one of them is refused and gone from the page, and why, in words.
 * @typedef {{ of: string } & ({ state: 'waits' | 'saved' } | { state: 'refused', why: string })} Unsaved
 */

/**
 * @template Value, Change
 * @typedef {object} Kept — what the viewer keeps of a session, and how it is changed
 * @property {string} address — the viewer tells it there, and is told its changes
 * @property {string} session
 * @property {(answer: unknown) => Value} parse — what the viewer answered, read; undefined, nothing answered yet: as when
 *   nothing is kept
 * @property {(value: Value, change: Change) => Value} [apply] - a change made on what shows, and nothing changed where it is
 *   made already: what the viewer told may have it. Without it a change shows once the viewer has made it, and one not
 *   answered is told once more and then given up: its reader has seen nothing come of it, and may have gone on
 * @property {(earlier: Change, later: Change) => Change | undefined} [join] - two changes that wait one behind the other told
 *   as one; undefined: each by itself, as they all are without it
 * @property {(change: Change) => object} [body] - what the viewer is told of a change, beside the session: { change } unless
 *   given
 * @property {Readonly<Record<string, string>>} [refusals] - why the viewer may refuse a change, by its own word: whoever made
 *   it says so where it was made. Any other refusal is said on the page, and so are these once the change was told in vain
 * @property {(told: Value, change: Change) => string | undefined} [lost] - why what was changed is not in what the viewer
 *   keeps after it, said on the page as a refusal is; undefined: it is there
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
 * What the viewer does not have all the changes of yet, by its address and session: a store made anew for the same goes on
 * with it.
 * @type {Map<string, unknown>}
 */
const untold = new Map();

/**
 * @template Value, Change
 * @param {Kept<Value, Change>} kept
 * @returns {ViewerStore<Value, Change>}
 */
export function createViewerStore({ address, session, body = (change) => ({ change }), refusals = {}, lost, ...kind }) {
  const key = `${address} ${session}`;
  // of one kind with this: what the viewer keeps at an address is changed by one module alone
  const left = /** @type {SharedValue<Value, Change> | undefined} */ (untold.get(key));
  /** The browser asks its user before it closes the page. @param {Event} event */
  const askBeforeClosing = (event) => event.preventDefault();
  const unsaved = createUnsavedTeller(key, refusals);
  /** @type {SharedValue<Value, Change>} */
  const shared = left ?? createSharedValue({
    ...kind,
    initial: kind.parse(undefined),
    ask: () => askViewer(address, { session }, { withinMs: answerMs }),
    async tell(change, id) {
      const answer = await tellViewer(address, { session, ...body(change) }, { withinMs: answerMs, changeId: id });
      // a change that does not show until it is made is its maker's to speak of
      if (kind.apply !== undefined) unsaved.answered(refusalIn(answer) ?? lost?.(kind.parse(answer), change));
      return answer;
    },
    onWaiting() {
      untold.set(key, shared);
      window.addEventListener('beforeunload', askBeforeClosing);
    },
    onToldAll() {
      untold.delete(key);
      window.removeEventListener('beforeunload', askBeforeClosing);
      unsaved.toldAll();
    },
  });
  const comeBack = () => void shared.look();
  window.addEventListener('focus', comeBack);
  window.addEventListener(viewerBackEvent, shared.lookAgain);
  comeBack();
  /** @type {(() => void)[]} */
  const stops = [];
  return {
    now: shared.now,
    change: shared.change,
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
      window.removeEventListener('focus', comeBack);
      window.removeEventListener(viewerBackEvent, shared.lookAgain);
      for (const stop of stops) stop();
      shared.letGo();
    },
  };
}

/**
 * Tells the page what its reader would not know: that changes wait in vain, or that one is refused.
 * @param {string} of
 * @param {Readonly<Record<string, string>>} refusals — as in Kept
 */
function createUnsavedTeller(of, refusals) {
  let isInVain = false;
  /** @param {{ state: 'waits' | 'saved' } | { state: 'refused', why: string }} how */
  const say = (how) => void window.dispatchEvent(new CustomEvent(unsavedEvent, { detail: { of, ...how } }));
  return {
    /** @param {string | undefined} error — why a change was not made, undefined for one made */
    answered(error) {
      if (error === 'no-answer') {
        if (!isInVain) say({ state: 'waits' });
        isInVain = true;
      } else if (error !== undefined && (isInVain || refusals[error] === undefined)) {
        say({ state: 'refused', why: refusals[error] ?? error });
        isInVain = false;
      }
    },
    toldAll() {
      if (isInVain) say({ state: 'saved' });
      isInVain = false;
    },
  };
}

/**
 * @template Value, Change
 * @typedef {object} Shared — how it is asked for and changed; apply, join: as in Kept
 * @property {Value} initial — until the viewer has answered
 * @property {(signal?: AbortSignal) => Promise<unknown>} ask — the viewer's answer, undefined for none; signal: it is
 *   waited for no more
 * @property {(change: Change, id: string) => Promise<unknown>} tell — its answer to a change; id: the change's own, by which
 *   the viewer makes it once, however often it is told (server/told-once.js)
 * @property {(answer: unknown, told: Value) => Value | undefined} parse — what an answer tells is kept, the same object as
 *   told last for no news; undefined: it does not tell, as when it says no more than that a change is made
 * @property {(value: Value, change: Change) => Value} [apply]
 * @property {(earlier: Change, later: Change) => Change | undefined} [join]
 * @property {boolean} [isPolled] - looked at all the while by a poll of the page's: in its time a change not answered is told
 *   again, what was asked for in vain asked again, and what became of a change refused is told
 * @property {() => void} [onWaiting] - a change waits for the viewer's answer
 * @property {() => void} [onToldAll] - none does any more
 */

/**
 * @template Value, Change
 * @typedef {Pick<ViewerStore<Value, Change>, 'now' | 'change' | 'flush' | 'reload' | 'onChange'> & {
 *   look: (signal?: AbortSignal) => Promise<void>,
 *   lookAgain: () => void,
 *   letGo: () => void,
 * }} SharedValue — look: read again, until the signal says to wait no more, or a change that waits told at once; lookAgain: only if a change waits, or it was last
 *   read in vain; letGo: read no more, until it is looked at again
 */

/**
 * @template Change
 * @typedef {object} Waiting — a change the viewer has not answered
 * @property {string} id
 * @property {Change} change
 * @property {Waiting<Change>} [before] - what it was before the latest change was joined to it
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
export function createSharedValue({ initial, ask, tell, parse, apply, join, isPolled = false, onWaiting, onToldAll }) {
  /** What the viewer told last. */
  let told = initial;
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
    // as it is by then: one of them may change it
    for (const listener of listeners) listener(value);
  };

  /** What the viewer was asked and told, counted: each has its turn. */
  let turns = 0;
  /** The turn of what it told last: an answer to an earlier one comes too late. */
  let toldTurn = 0;
  /** @param {number} turn @param {unknown} answer @returns {boolean} — whether it comes in time, and tells what is kept */
  const take = (turn, answer) => {
    const next = turn < toldTurn ? undefined : parse(answer, told);
    if (next === undefined) return false;
    toldTurn = turn;
    told = next;
    return true;
  };
  /** Whether it is read: until it is let go of. */
  let isFollowed = true;
  /** @param {AbortSignal} [signal] */
  const read = async (signal) => {
    turns += 1;
    const turn = turns;
    const answer = await ask(signal);
    if (refusalIn(answer) !== undefined) {
      // in vain, and nothing was asked or told since
      if (turn === turns && isFollowed && !isPolled) retry.later();
    } else if (take(turn, answer)) show();
  };

  /** Those to be told whether the viewer has all that was changed (flush). */
  /** @type {((hasAll: boolean) => void)[]} */
  let asking = [];
  /** @param {boolean} hasAll */
  const tellAsking = (hasAll) => {
    for (const tell of asking) tell(hasAll);
    asking = [];
  };

  /** The viewer's answer to a change. @param {Waiting<Change>} one */
  const answerTo = async ({ change, id }) => {
    const answer = await tell(change, id);
    return answer === undefined && apply === undefined ? tell(change, id) : answer;
  };
  /** What waits is told, or else the list read. @param {AbortSignal} [signal] */
  const goOn = (signal) => (waiting.length > 0 ? tellFirst() : read(signal));
  const retry = createRetry(() => void goOn());
  let isTelling = false;
  /** The first change that waits told, and those after it in their turn. */
  const tellFirst = async () => {
    const [first] = waiting;
    if (first === undefined || isTelling) return;
    isTelling = true;
    turns += 1;
    const turn = turns;
    const answer = await answerTo(first);
    isTelling = false;
    const error = refusalIn(answer);
    if (error === 'no-answer' && apply !== undefined) {
      tellAsking(false);
      if (!isPolled) retry.later();
      return;
    }
    // refused, it may be taken as it was before the latest change was joined to it
    const before = error === undefined ? undefined : first.before;
    waiting = before === undefined ? waiting.slice(1) : [before, ...waiting.slice(1)];
    const isToldAll = error === undefined && take(turn, answer);
    // made, and answered too late, or with no word of what is kept: it stands until that is read. So does one refused where
    // the page is to look in its time: it might make the change again at once, and so on
    if (error === undefined && turn >= toldTurn && !isToldAll && apply !== undefined) {
      toldTurn = turn;
      told = waiting.length === 0 ? value : apply(told, first.change);
    }
    if (isToldAll || (error !== undefined && !isPolled)) show();
    if (before === undefined) first.answered(error === undefined ? { ok: true } : { ok: false, error });
    if (waiting.length > 0) return tellFirst();
    if (!isToldAll && isFollowed && !isPolled) void read();
    tellAsking(true);
    onToldAll?.();
  };
  /** @param {AbortSignal} [signal] */
  const look = async (signal) => {
    isFollowed = true;
    // read before the viewer has made a change on its way, it would come without it; the answer to the change brings it all
    if (isTelling) return;
    retry.stop();
    await goOn(signal);
  };

  return {
    now: () => value,
    change(change) {
      // the first was told, and may be made already
      const last = waiting.length > 1 ? waiting.at(-1) : undefined;
      const joined = last && join?.(last.change, change);
      const next = last && joined ? { ...last, id: newId(), change: joined, before: last } : waitingOf(change);
      waiting = [...(joined ? waiting.slice(0, -1) : waiting), next];
      onWaiting?.();
      show();
      // whatever waits to be told or asked again: this is told now, its reader being there, and its answer has the list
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
      if (waiting.length > 0 || toldTurn < turns) void look();
    },
    letGo() {
      isFollowed = false;
      if (waiting.length === 0) retry.stop();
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
