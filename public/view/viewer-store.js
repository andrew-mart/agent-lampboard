// @ts-check
// What the viewer keeps of a session, the same on every device — its notes, the files pinned beside it, the messages
// flagged, its desk — as the page shows and changes it. A change shows at once, and stays until the viewer has it or refuses
// it: changes are told one at a time, in their order, and one not answered is told again. The viewer's answer, all it keeps
// with the change made, takes the place of what it told before. What is changed on another device shows as the window is
// come back to. An answer to what was asked before the latest one answered comes too late, and is dropped.
//
// A change of a session that was left goes on being told, and one of those left last shows at once what it showed as it is
// come back to. Of any other session left the page holds nothing, unless somebody has its lists still: the side panel has
// its notes.
import { newId } from '../model/new-id.js';
import { answerMs, askViewer, refusalIn, tellViewer, viewerBackEvent } from './ask-viewer.js';
import { createRetry } from './retry.js';

/** Told on the window of what the viewer does not have, or has at last, its detail an Unsaved. */
export const unsavedEvent = 'viewer:unsaved';
/**
 * How the changes of one list, or of whatever else the viewer keeps, stand with it. They wait for an answer in vain, or the
 * viewer answers that it fails at them, or they are saved after all; or one of them is refused and gone from the page, and
 * why, or put somewhere else, and where, in words.
 * @typedef {{ state: 'waits' | 'fails' | 'saved' }
 *   | { state: 'refused', why: string }
 *   | { state: 'elsewhere', where: string }} Standing
 * @typedef {{ of: string } & Standing} Unsaved — of: which list
 */

/**
 * @template Value, Change
 * @typedef {object} Kept — what the viewer keeps of a session, and how it is changed. The functions are held as long as the list
 *   is: made within what shows it, they would hold all of that
 * @property {string} address — the viewer tells it there, and is told its changes
 * @property {string} session
 * @property {(answer: unknown) => boolean} [isKept] - whether an answer is what the viewer keeps there, and not of something
 *   that answers in its place: a list unless given
 * @property {(answer: unknown) => Value} parse — what the viewer answered, read; undefined, nothing answered yet: as when
 *   nothing is kept
 * @property {(value: Value, change: Change) => Value} [apply] - a change made on what shows, and nothing changed where it is
 *   made already: what the viewer told may have it. Without it a change shows once the viewer has made it, and one not
 *   answered is told once more and then given up: its reader has seen nothing come of it, and may have gone on
 * @property {(earlier: Change, later: Change) => Change | undefined} [join] - two changes that wait one behind the other told
 *   as one; undefined: each by itself, as they all are without it
 * @property {(change: Change, now: Value) => object} [body] - what the viewer is told of a change, beside the session: {
 *   change } unless given; now: what it told last
 * @property {Readonly<Record<string, string>>} [refusals] - why the viewer may refuse a change, by its own word: whoever made
 *   it says so where it was made. Any other refusal is said on the page, and so are these once the change was told in vain
 * @property {(change: Change) => boolean} [isSaidThere] - whether such a change is said to be refused where it was made,
 *   whatever the reason, as those of refusals are
 * @property {(told: Value, change: Change) => string | undefined} [elsewhere] - where what was changed is by the viewer's
 *   answer, if it had to put it somewhere else: said on the page, for its reader to find it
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
 * @property {() => Promise<boolean>} flush — what waits told at once: whether the viewer has all of it, or something waits on.
 *   What is to come after the changes made here waits for this
 * @property {() => void} reload — read anew: it is another desk's now, or was changed in some other way. An answer to what
 *   was asked for or told before is not shown
 * @property {(listener: (value: Value) => void) => () => void} onChange — the listener called with it soon, if it shows
 *   already, and each time it shows anew, until the function given back is called
 * @property {(listener: () => void) => void} hearForGood — the listener called each time it shows anew from now on, whether
 *   the store is let go of or not: it is held for good, and what it was made within
 * @property {() => void} dispose — it is shown here no more; what was changed is told to the viewer still
 */

/**
 * What this page has of what the viewer keeps, by its address and session: one for all that have it, as long as anyone does.
 * @type {Map<string, WeakRef<object>>}
 */
const held = new Map();
/** What was let go of last, the latest at the end: held for whoever comes back to it, the viewer out of reach too. */
/** @type {Set<object>} */
const leftLast = new Set();
/** The lists of some twenty sessions, as many as the page keeps the feeds of (feed-column.js). */
const leftAtMost = 100;
/** Who is told of something for good, by its address and session: meanwhile it may be held no more, and be read anew. */
/** @type {Map<string, readonly (() => void)[]>} */
const toldForGood = new Map();

/** @param {object} shared */
function holdAwhile(shared) {
  leftLast.delete(shared);
  leftLast.add(shared);
  const [first] = leftLast;
  if (leftLast.size > leftAtMost && first !== undefined) leftLast.delete(first);
}

/**
 * @template Value, Change
 * @param {Kept<Value, Change>} kept
 * @returns {ViewerStore<Value, Change>}
 */
export function createViewerStore(kept) {
  const key = `${kept.address} ${kept.session}`;
  // of one kind with this: what the viewer keeps at an address is changed by one module alone
  const known = /** @type {SharedValue<Value, Change> | undefined} */ (held.get(key)?.deref());
  const shared = known ?? createHeld(key, kept);
  if (known === undefined) held.set(key, new WeakRef(shared));
  /** What ends here with the store. @type {Set<() => void>} */
  const stops = new Set([shared.follow()]);
  return {
    now: shared.now,
    change: shared.change,
    flush: shared.flush,
    reload: shared.reload,
    onChange(listener) {
      const stopHearing = shared.onChange(listener);
      const stop = () => {
        stopHearing();
        stops.delete(stop);
      };
      stops.add(stop);
      return stop;
    },
    hearForGood: (listener) => void toldForGood.set(key, [...(toldForGood.get(key) ?? []), listener]),
    dispose() {
      for (const stop of stops) stop();
      holdAwhile(shared);
    },
  };
}

/**
 * What the viewer keeps at an address, asked for and told there, its reader told what they would not know of it.
 * @template Value, Change
 * @param {string} of
 * @param {Kept<Value, Change>} kept
 * @returns {SharedValue<Value, Change>}
 */
function createHeld(of, { address, session, isKept = Array.isArray, body = (change) => ({ change }), refusals = {}, isSaidThere, elsewhere, ...kind }) {
  /** The browser asks its user before it closes the page. @param {Event} event */
  const askBeforeClosing = (event) => event.preventDefault();
  const unsaved = createUnsavedTeller(of, refusals);
  /** @param {unknown} answer */
  const refusalOf = (answer) => refusalIn(answer, isKept);
  return createSharedValue({
    ...kind,
    refusalOf,
    ask: () => askViewer(address, { session }, { withinMs: answerMs }),
    async tell(change, id, now) {
      const answer = await tellViewer(address, { session, ...body(change, now) }, { withinMs: answerMs, changeId: id });
      const error = refusalOf(answer);
      // a change that does not show until it is made is its maker's to speak of
      if (kind.apply !== undefined) unsaved.answered(error, { isSaidThere: isSaidThere?.(change) === true });
      const where = error === undefined ? elsewhere?.(kind.parse(answer), change) : undefined;
      if (where !== undefined) unsaved.isElsewhere(where);
      return answer;
    },
    onShow() {
      for (const listener of toldForGood.get(of) ?? []) listener();
    },
    onWaiting: () => window.addEventListener('beforeunload', askBeforeClosing),
    onToldAll() {
      window.removeEventListener('beforeunload', askBeforeClosing);
      unsaved.toldAll();
    },
  });
}

/**
 * Whether what was told may be done yet, told again: nobody has refused it.
 * @param {string | undefined} refusal — as refusalIn gives it
 */
const isToCome = (refusal) => refusal === 'no-answer' || refusal === 'viewer-failed';

/**
 * Tells the page what its reader would not know: that changes wait in vain, that one is refused, or is somewhere else.
 * @param {string} of
 * @param {Readonly<Record<string, string>>} refusals — as in Kept
 */
function createUnsavedTeller(of, refusals) {
  /** How changes wait, as the page was told last; undefined: none does in vain. @type {'waits' | 'fails' | undefined} */
  let inVain;
  /** @param {Standing} how */
  const say = (how) => void window.dispatchEvent(new CustomEvent(unsavedEvent, { detail: { of, ...how } }));
  return {
    /**
     * @param {string | undefined} error — why a change was not made, undefined for one made
     * @param {{ isSaidThere: boolean }} how — whether that is said where the change was made, whatever it is
     */
    answered(error, { isSaidThere }) {
      if (isToCome(error)) {
        const state = error === 'no-answer' ? 'waits' : 'fails';
        if (state !== inVain) say({ state });
        inVain = state;
      } else if (error !== undefined && (inVain !== undefined || (!isSaidThere && refusals[error] === undefined))) {
        say({ state: 'refused', why: refusals[error] ?? error });
        inVain = undefined;
      }
    },
    /** @param {string} where */
    isElsewhere: (where) => say({ state: 'elsewhere', where }),
    toldAll() {
      if (inVain !== undefined) say({ state: 'saved' });
      inVain = undefined;
    },
  };
}

/**
 * @template Value, Change
 * @typedef {object} Shared — how it is asked for and changed; parse, apply, join: as in Kept
 * @property {() => Promise<unknown>} ask — the viewer's answer, undefined for none
 * @property {(change: Change, id: string, now: Value) => Promise<unknown>} tell — its answer to a change; id: the change's own,
 *   by which the viewer makes it once, however often it is told (server/told-once.js); now: what it told last
 * @property {(answer: unknown) => string | undefined} refusalOf — why an answer does not have what the viewer keeps (refusalIn)
 * @property {(answer: unknown) => Value} parse
 * @property {(value: Value, change: Change) => Value} [apply]
 * @property {(earlier: Change, later: Change) => Change | undefined} [join]
 * @property {() => void} onShow — it shows anew
 * @property {() => void} onWaiting — a change waits for the viewer's answer
 * @property {() => void} onToldAll — none does any more
 */

/**
 * @template Value, Change
 * @typedef {Pick<ViewerStore<Value, Change>, 'now' | 'change' | 'flush' | 'reload' | 'onChange'> & {
 *   follow: () => () => void,
 * }} SharedValue — follow: it is shown from now on, and read for that, until the function given back is called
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
function createSharedValue({ ask, tell, refusalOf, parse, apply, join, onShow, onWaiting, onToldAll }) {
  const untold = parse(undefined);
  /** What the viewer told last. */
  let told = untold;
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
    onShow();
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
  /** Those that show it, for whom it is read. @type {Set<object>} */
  const followers = new Set();
  const read = async () => {
    turns += 1;
    const turn = turns;
    const answer = await ask();
    if (refusalOf(answer) !== undefined) {
      // in vain, and nothing was asked or told since
      if (turn === turns) retry.later();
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
    const answer = await tell(change, id, told);
    return refusalOf(answer) === 'no-answer' && apply === undefined ? tell(change, id, told) : answer;
  };
  /**
   * What waits is told, or else the list read, if anybody shows it: read before the viewer has made a change on its way, it
   * would come without it, and the answer to the change brings it all.
   */
  const goOn = () => {
    if (waiting.length > 0) void tellFirst();
    else if (followers.size > 0) void read();
  };
  const retry = createRetry(goOn);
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
    const error = refusalOf(answer);
    if (isToCome(error) && apply !== undefined) {
      tellAsking(false);
      return retry.later();
    }
    // refused, it may be taken as it was before the latest change was joined to it
    const before = error === undefined ? undefined : first.before;
    waiting = before === undefined ? waiting.slice(1) : [before, ...waiting.slice(1)];
    const isToldAll = error === undefined && take(turn, answer);
    // made, and answered too late: it stands until the list is read, which has it
    if (isToldAll || error !== undefined) show();
    if (before === undefined) first.answered(error === undefined ? { ok: true } : { ok: false, error });
    if (waiting.length > 0) return tellFirst();
    if (!isToldAll) goOn();
    tellAsking(true);
    onToldAll();
    hearWindow();
  };
  const look = () => {
    retry.stop();
    goOn();
  };
  const lookIfBehind = () => {
    if (waiting.length > 0 || toldTurn < turns) look();
  };
  let isHearing = false;
  /** The window is heard as long as anybody shows the list, or something of it waits: it holds whoever hears it. */
  const hearWindow = () => {
    const isToHear = followers.size > 0 || waiting.length > 0;
    if (isToHear === isHearing) return;
    isHearing = isToHear;
    const change = isToHear ? 'addEventListener' : 'removeEventListener';
    window[change]('focus', look);
    window[change](viewerBackEvent, lookIfBehind);
  };

  return {
    now: () => value,
    change(change) {
      // the first was told, and may be made already
      const last = waiting.length > 1 ? waiting.at(-1) : undefined;
      const joined = last && join?.(last.change, change);
      const next = last && joined ? { ...last, change: joined, before: last } : waitingOf(change);
      waiting = [...(joined ? waiting.slice(0, -1) : waiting), next];
      onWaiting();
      hearWindow();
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
    follow() {
      const follower = {};
      followers.add(follower);
      hearWindow();
      look();
      return () => {
        followers.delete(follower);
        hearWindow();
      };
    },
    reload() {
      turns += 1;
      toldTurn = turns;
      void read();
    },
    onChange(listener) {
      listeners.add(listener);
      if (value !== untold) queueMicrotask(() => listeners.has(listener) && listener(value));
      return () => void listeners.delete(listener);
    },
  };
}
