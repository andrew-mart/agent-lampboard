// @ts-check
// What the viewer keeps of a session, the same on every device — its notes, the files pinned beside it, the messages
// flagged, its desk — as the page shows and changes it. A change shows at once, and stays until the viewer has it or refuses
// it: changes are told one at a time, in their order, and one not answered is told again. The viewer's answer, all it keeps
// with the change made, takes the place of what it told before. What is changed on another device shows as the window is
// come back to. An answer to what was asked before the latest one answered comes too late, and is dropped. The page holds
// all of it as long as it is there: a session come back to shows at once what it showed, and a change of one that was left
// goes on being told. What several sessions have in common, the notes of the desk they are at, is one thing here too, whichever
// of them it is shown and changed beside.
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
 *   the store is let go of or not
 * @property {(name: string | undefined) => void} haveInCommon — the session has it in common with whichever others have it by this
 *   name, from now on, until another is told; none: it has its own. What was changed as this session's, and waits, goes along
 * @property {() => void} dispose — it is shown here no more; what was changed is told to the viewer still
 */

/** What this page has of what the viewer keeps, by its address and session: one for all that show it. @type {Map<string, unknown>} */
const ofSessions = new Map();
/** What sessions have in common, by its address and its name. @type {Map<string, unknown>} */
const inCommon = new Map();

/**
 * @template Value, Change
 * @param {Kept<Value, Change>} kept
 * @returns {ViewerStore<Value, Change>}
 */
export function createViewerStore(kept) {
  const key = `${kept.address} ${kept.session}`;
  // of one kind with this: what the viewer keeps at an address is changed by one module alone
  const known = /** @type {OfSession<Value, Change> | undefined} */ (ofSessions.get(key));
  const ofSession = known ?? createOfSession(key, kept);
  ofSessions.set(key, ofSession);
  /** What ends here with the store. @type {Set<() => void>} */
  const stops = new Set([ofSession.follow()]);
  return {
    now: ofSession.now,
    change: ofSession.change,
    flush: ofSession.flush,
    reload: ofSession.reload,
    haveInCommon: ofSession.haveInCommon,
    onChange(listener) {
      const stopHearing = ofSession.onChange(listener);
      const stop = () => {
        stopHearing();
        stops.delete(stop);
      };
      stops.add(stop);
      return stop;
    },
    hearForGood: ofSession.hearForGood,
    dispose() {
      for (const stop of stops) stop();
    },
  };
}

/**
 * @template Value, Change
 * @typedef {Omit<ViewerStore<Value, Change>, 'dispose'> & { follow: () => () => void }} OfSession — follow: it is shown from now on,
 *   and read for that, until the function given back is called
 */

/**
 * What a session has of what the viewer keeps: its own, or what it has in common with others.
 * @template Value, Change
 * @param {string} own — the name of its own
 * @param {Kept<Value, Change>} kept
 * @returns {OfSession<Value, Change>}
 */
function createOfSession(own, kept) {
  const { address, session } = kept;
  /** @type {Set<(value: Value) => void>} */
  const listeners = new Set();
  /** Those that show it, for whom it is read. @type {Set<object>} */
  const followers = new Set();
  /** @type {Holder} */
  const holder = {
    session,
    isShown: () => followers.size > 0,
    show() {
      // as it is by then: one of them may change it
      for (const listener of listeners) listener(shared.now());
    },
  };
  let shared = createHeld(own, kept);
  shared.add(holder, []);
  /** The name of what it has in common with others. @type {string | undefined} */
  let common;
  return {
    now: () => shared.now(),
    change: (change) => shared.change(change, session),
    flush: () => shared.flush(),
    reload: () => shared.reload(session),
    follow() {
      const follower = {};
      followers.add(follower);
      shared.look();
      return () => void followers.delete(follower);
    },
    onChange(listener) {
      listeners.add(listener);
      if (shared.isTold()) queueMicrotask(() => listeners.has(listener) && listener(shared.now()));
      return () => void listeners.delete(listener);
    },
    hearForGood: (listener) => void listeners.add(listener),
    haveInCommon(name) {
      const isItsOwn = common === undefined;
      common = name;
      const key = name === undefined ? own : `${address} ${name}`;
      const known = /** @type {SharedValue<Value, Change> | undefined} */ (inCommon.get(key));
      // the first there brings what it has, and the others have that
      const next = known ?? (isItsOwn ? shared : createHeld(key, kept));
      if (name !== undefined) inCommon.set(key, next);
      if (next === shared) return;
      const along = shared.remove(holder);
      shared = next;
      shared.add(holder, along);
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
function createHeld(of, { address, body = (change) => ({ change }), refusals = {}, isSaidThere, elsewhere, ...kind }) {
  /** The browser asks its user before it closes the page. @param {Event} event */
  const askBeforeClosing = (event) => event.preventDefault();
  const unsaved = createUnsavedTeller(of, refusals);
  return createSharedValue({
    ...kind,
    ask: (session) => askViewer(address, { session }, { withinMs: answerMs }),
    async tell({ change, id, session }) {
      const answer = await tellViewer(address, { session, ...body(change) }, { withinMs: answerMs, changeId: id });
      const error = refusalIn(answer);
      // a change that does not show until it is made is its maker's to speak of
      if (kind.apply !== undefined) unsaved.answered(error, { isSaidThere: isSaidThere?.(change) === true });
      const where = error === undefined ? elsewhere?.(kind.parse(answer), change) : undefined;
      if (where !== undefined) unsaved.isElsewhere(where);
      return answer;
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
 * @property {(session: string) => Promise<unknown>} ask — the viewer's answer, undefined for none; session: whose it is asked for as
 * @property {(told: Pick<Waiting<Change>, 'change' | 'id' | 'session'>) => Promise<unknown>} tell — its answer to a change
 * @property {(answer: unknown) => Value} parse
 * @property {(value: Value, change: Change) => Value} [apply]
 * @property {(earlier: Change, later: Change) => Change | undefined} [join]
 * @property {() => void} onWaiting — a change waits for the viewer's answer
 * @property {() => void} onToldAll — none does any more
 */

/**
 * @typedef {object} Holder — a session that has it
 * @property {string} session
 * @property {() => boolean} isShown — it is read for those shown
 * @property {() => void} show — it shows anew
 */

/**
 * @template Value, Change
 * @typedef {object} SharedValue
 * @property {() => Value} now
 * @property {() => boolean} isTold — whether it shows what the viewer told, or what was changed here
 * @property {(change: Change, session: string) => Promise<ChangeOutcome>} change — session: as whose it is told
 * @property {() => Promise<boolean>} flush
 * @property {(session: string) => void} reload
 * @property {() => void} look — what waits is told, or else it is read, if a session that has it is shown
 * @property {(holder: Holder, waiting: readonly Waiting<Change>[]) => void} add — a session has it from now on; waiting: what was
 *   changed as that one's, and is to be told yet
 * @property {(holder: Holder) => readonly Waiting<Change>[]} remove — a session has it no more, and takes along what was changed as
 *   that one's, and waits
 */

/**
 * @template Change
 * @typedef {object} Waiting — a change the viewer has not answered
 * @property {string} id — by which the viewer makes it once, however often it is told (server/told-once.js)
 * @property {string} session — as whose it is told
 * @property {Change} change
 * @property {Waiting<Change>} [before] - what it was before the latest change was joined to it
 * @property {Promise<ChangeOutcome>} outcome
 * @property {(outcome: ChangeOutcome) => void} answered — says how it went
 */

/**
 * @template Change
 * @param {Change} change
 * @param {string} session
 * @returns {Waiting<Change>}
 */
function waitingOf(change, session) {
  /** @type {Waiting<Change>['answered']} */
  let answered = () => undefined;
  /** @type {Promise<ChangeOutcome>} */
  const outcome = new Promise((resolve) => {
    answered = resolve;
  });
  return { id: newId(), session, change, outcome, answered };
}

/**
 * What the viewer keeps for its pages, as this one shows and changes it.
 * @template Value, Change
 * @param {Shared<Value, Change>} shared
 * @returns {SharedValue<Value, Change>}
 */
function createSharedValue({ ask, tell, parse, apply, join, onWaiting, onToldAll }) {
  const untold = parse(undefined);
  /** What the viewer told last. */
  let told = untold;
  /** What was changed here since, in its order: the first is on its way, or waits to be told again. */
  /** @type {readonly Waiting<Change>[]} */
  let waiting = [];
  let value = told;
  /** The sessions that have it. @type {Set<Holder>} */
  const holders = new Set();
  const show = () => {
    const next = apply === undefined ? told : waiting.reduce((list, { change }) => apply(list, change), told);
    if (next === value) return;
    value = next;
    for (const holder of holders) holder.show();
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
  /** @param {string} session */
  const read = async (session) => {
    turns += 1;
    const turn = turns;
    const answer = await ask(session);
    // that session has another one by now, and this may be of that
    if (![...holders].some((holder) => holder.session === session)) return goOn();
    if (refusalIn(answer) !== undefined) {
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
  const answerTo = async (one) => {
    const answer = await tell(one);
    return answer === undefined && apply === undefined ? tell(one) : answer;
  };
  /**
   * What waits is told, or else the list read, if anybody shows it: read before the viewer has made a change on its way, it
   * would come without it, and the answer to the change brings it all.
   */
  const goOn = () => {
    const shown = [...holders].find((holder) => holder.isShown());
    if (waiting.length > 0) void tellFirst();
    else if (shown !== undefined) void read(shown.session);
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
    // gone along with its session meanwhile, it is told again where that has it
    if (waiting[0] !== first) return goOn();
    const error = refusalIn(answer);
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
  };
  const look = () => {
    retry.stop();
    goOn();
  };
  const lookIfInVain = () => {
    if (waiting.length > 0 || toldTurn < turns) look();
  };

  return {
    now: () => value,
    isTold: () => value !== untold,
    look,
    add(holder, along) {
      if (holders.size === 0) {
        window.addEventListener('focus', look);
        window.addEventListener(viewerBackEvent, lookIfInVain);
      }
      const before = value;
      holders.add(holder);
      waiting = [...waiting, ...along];
      if (along.length > 0) onWaiting();
      show();
      if (value === before && value !== untold) holder.show();
      look();
    },
    remove(holder) {
      const along = waiting.filter(({ session }) => session === holder.session);
      holders.delete(holder);
      waiting = waiting.filter((one) => !along.includes(one));
      show();
      if (along.length > 0 && waiting.length === 0) {
        tellAsking(false);
        onToldAll();
      }
      if (holders.size === 0) {
        retry.stop();
        window.removeEventListener('focus', look);
        window.removeEventListener(viewerBackEvent, lookIfInVain);
      }
      return along;
    },
    change(change, session) {
      // the first was told, and may be made already
      const last = waiting.length > 1 ? waiting.at(-1) : undefined;
      const joined = last?.session === session ? join?.(last.change, change) : undefined;
      const next = last && joined ? { ...last, change: joined, before: last } : waitingOf(change, session);
      waiting = [...(joined ? waiting.slice(0, -1) : waiting), next];
      onWaiting();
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
    reload(session) {
      turns += 1;
      toldTurn = turns;
      void read(session);
    },
  };
}
