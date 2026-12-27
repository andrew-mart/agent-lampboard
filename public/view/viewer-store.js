// @ts-check
// What the viewer keeps of a session, the same on every device — its notes, the files pinned beside it, the messages
// flagged, its desk — as the page shows and changes it. A change shows at once, and stays until the viewer has it or refuses
// it: changes are told one at a time, in their order, and one not answered is told again. The viewer's answer, all it keeps
// with the change made, takes the place of what it told before. What is changed on another device shows as the window is
// come back to. An answer to what was asked before the latest one answered comes too late, and is dropped.
//
// A list may have a name, as the notes have that of their desk. Every answer names the list that the session has by then, and
// is taken by that one, whichever was asked for: another desk may have been taken up meanwhile. One that cannot be read is
// named all the same, and what was changed is made then. What was changed in a list stays with it, and goes on being told
// though no session has it any more. Given another name, as a desk is that was moved, it is the same list. What sessions have
// in common is one list here, whichever of them it is shown and changed beside.
//
// A change of a session that was left goes on being told, and one of those left last shows at once what it showed as it is
// come back to. Of any other session left the page holds no list, unless somebody has it still: the side panel has the notes
// of those whose notes it shows.
import { newId } from '../model/new-id.js';
import { answerMs, askViewer, isToCome, refusalIn, tellViewer, viewerBackEvent } from './ask-viewer.js';
import { createRetry } from './retry.js';

/** Told on the window of what the viewer does not have, or has at last, its detail an Unsaved. */
export const unsavedEvent = 'viewer:unsaved';
/**
 * How the changes of one list, or of whatever else the viewer keeps, stand with it. They wait for an answer in vain, or the
 * viewer answers that it fails at them, or they are left unsaved here, and what is, or they are saved after all; or one of
 * them is refused and gone from the page, and why, or put somewhere else, and where, in words.
 * @typedef {{ state: 'waits' | 'fails' | 'saved' }
 *   | { state: 'left', what: string }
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
 * @property {(answer: unknown) => boolean} [isKept] - whether an answer is what the viewer keeps there, all of it, and not of
 *   something that answers in its place: a list unless given
 * @property {(answer: unknown) => string | undefined} [nameIn] - the name of the list that the session has, by an answer: one
 *   that the viewer cannot read is named too, and is asked for again soon. None: the session's own has no name, as no list has
 *   where this is not given
 * @property {(answer: unknown) => readonly string[]} [namesBefore] - the names that the list of an answer had before: it is the one
 *   that the page has by one of them, with all that was changed in it and whoever has it
 * @property {boolean} [isInCommon] - whether the sessions that have a list of one name have the same one: what each has by
 *   a name is its own unless told
 * @property {(change: Change) => boolean} [goesAlong] - whether such a change is of the session itself, and so of whichever list
 *   it has by the time the viewer hears of it: none is of a list in common. Any other stays with the list that it was made in
 * @property {(answer: unknown, before?: Value) => Value} parse — what the viewer answered, read; undefined, nothing answered yet:
 *   as when nothing is kept. before: what it told before, which stays of what it does not tell now, and is given back itself
 *   where it tells nothing
 * @property {(value: Value, change: Change) => Value} [apply] - a change made on what shows, and nothing changed where it is
 *   made already: what the viewer told may have it. Without it a change shows once the viewer has made it, and one not
 *   answered is told once more and then given up: its reader has seen nothing come of it, and may have gone on
 * @property {(earlier: Change, later: Change) => Change | undefined} [join] - two changes that wait one behind the other told
 *   as one; undefined: each by itself, as they all are without it
 * @property {(change: Change, name: string | undefined) => object} [body] - what the viewer is told of a change, beside the
 *   session: { change } unless given; name: that of the list it was made in
 * @property {Readonly<Record<string, string>>} [refusals] - why the viewer may refuse a change, by its own word: whoever made
 *   it says so where it was made. Any other refusal is said on the page, and so are these once the change was told in vain
 * @property {(change: Change) => boolean} [isSaidThere] - whether such a change is said to be refused where it was made,
 *   whatever the reason, as those of refusals are
 * @property {(told: Value, change: Change, left: string | undefined) => string | undefined} [elsewhere] - where what was
 *   changed is, if its reader would not find it: said on the page. told: the viewer's answer; left: the name of the list that
 *   it was changed in, if the session has another one by then, and nobody is shown that one
 */

/**
 * How a change went: the viewer made it, or why not (refusalIn).
 * @typedef {{ ok: true } | { ok: false, error: string }} ChangeOutcome
 */

/**
 * @template Value, Change
 * @typedef {object} ViewerStore
 * @property {() => string | undefined} name — that of the list the session has, as the viewer told it last
 * @property {() => Value} now — as it shows
 * @property {(change: Change, how?: { name?: string | undefined, id?: string }) => Promise<ChangeOutcome>} change — made on what
 *   shows, and told to the viewer; how it went, once the viewer has answered. name: one that the list to change has or had, if it is
 *   not the session's any more; id: the one it was told under before, by a page that is gone
 * @property {(name?: string) => Promise<boolean>} flush — what waits told at once: whether the viewer has all of it, or
 *   something waits on. What is to come after the changes made here waits for this. name: as for change
 * @property {(name?: string, before?: readonly string[]) => void} reload — read anew: it was changed in some other way. An answer
 *   to what was asked for or told before is not shown. name: that of the list which the session has from now on, whatever an
 *   earlier answer says; before: the names that it had before
 * @property {(listener: (value: Value) => void) => () => void} onChange — the listener called with it soon, if it shows
 *   already, and each time it shows anew, until the function given back is called
 * @property {(listener: (name: string | undefined) => void) => void} onName — the listener called with the name of the list that
 *   the session has, each time the viewer names it, until the store is let go of
 * @property {(listener: () => void) => void} hearForGood — the listener called each time it shows anew from now on, whether
 *   the store is let go of or not: it is held for good, and what it was made within
 * @property {() => void} dispose — it is shown here no more; what was changed is told to the viewer still
 */

/**
 * The sessions of which this page has something that the viewer keeps, by its address and the session: each is one for all that
 * have it here, as long as anyone does.
 * @type {Map<string, WeakRef<object>>}
 */
const allHolders = new Map();
/** The lists, by the address and whose each is, and the names that it has and had. @type {Map<string, WeakRef<object>>} */
const allLists = new Map();
/** What was let go of last, the latest at the end: held for whoever comes back to it, the viewer out of reach too. */
/** @type {Set<object>} */
const leftLast = new Set();
/** The lists of some twenty sessions, as many as the page keeps the feeds of (feed-column.js). */
const leftAtMost = 100;
/** Who is told of something for good, by its address and session: meanwhile it may be held no more, and be read anew. */
/** @type {Map<string, readonly (() => void)[]>} */
const toldForGood = new Map();
/** What the viewer was asked for and told, counted: each has its turn, by which an answer that comes too late is known. */
let turns = 0;

/** @param {object} holder */
function holdAwhile(holder) {
  leftLast.delete(holder);
  leftLast.add(holder);
  const [first] = leftLast;
  if (leftLast.size > leftAtMost && first !== undefined) leftLast.delete(first);
}

/**
 * Has these hear the window, or no more: it holds whoever hears it. Whoever hears it already does so once.
 * @param {boolean} isToHear
 * @param {Readonly<Record<string, (event: Event) => void>>} listeners — by what they hear of
 */
function hearWindow(isToHear, listeners) {
  const change = isToHear ? 'addEventListener' : 'removeEventListener';
  for (const [event, listener] of Object.entries(listeners)) window[change](event, listener);
}

/**
 * @template Value, Change
 * @param {Kept<Value, Change>} kept
 * @returns {ViewerStore<Value, Change>}
 */
export function createViewerStore(kept) {
  const key = `${kept.address} ${kept.session}`;
  // of one kind with this: what the viewer keeps at an address is changed by one module alone
  const known = /** @type {Holder<Value, Change> | undefined} */ (allHolders.get(key)?.deref());
  const holder = known ?? createHolder(key, kept);
  allHolders.set(key, new WeakRef(holder));
  /** What ends here with the store. @type {Set<() => void>} */
  const stops = new Set([holder.follow()]);
  return {
    name: holder.name,
    now: holder.now,
    change: holder.change,
    flush: holder.flush,
    reload: holder.reload,
    onChange(listener) {
      const stopHearing = holder.onChange(listener);
      const stop = () => {
        stopHearing();
        stops.delete(stop);
      };
      stops.add(stop);
      return stop;
    },
    onName: (listener) => void stops.add(holder.onName(listener)),
    hearForGood: (listener) => void toldForGood.set(key, [...(toldForGood.get(key) ?? []), listener]),
    dispose() {
      for (const stop of stops) stop();
      holdAwhile(holder);
    },
  };
}

/** @typedef {{ turn: number, answer: unknown }} Answered — what the viewer answered, and the turn of what it was asked or told */

/**
 * Why the viewer did not do as it was told (refusalIn). A list named is its word that it did, though it cannot read that one.
 * @param {Pick<Kept<never, never>, 'isKept' | 'nameIn'>} kept
 * @param {unknown} answer
 */
function refusalOf({ isKept = Array.isArray, nameIn }, answer) {
  return refusalIn(answer, (told) => isKept(told) || nameIn?.(told) !== undefined);
}

/**
 * @template Value, Change
 * @typedef {Omit<ViewerStore<Value, Change>, 'onName' | 'hearForGood' | 'dispose'> & {
 *   onName: (listener: (name: string | undefined) => void) => () => void,
 *   follow: () => () => void,
 *   isFollowed: () => boolean,
 *   show: () => void,
 *   read: () => Promise<void>,
 *   tell: (one: Pick<Waiting<Value, Change>, 'change' | 'id'>, name: string | undefined) => Promise<Answered>,
 *   hear: (answered: Answered) => List<Value, Change> | undefined,
 * }} Holder — onName: as in ViewerStore, until the function given back is called; follow: it is shown from now on, and read for
 *   that, until the function given back is called; isFollowed: whether it is; show: its list shows anew; tell: a change of the
 *   list of that name told as this session's; hear: what the answer to that says, of the list that the session has by then. It
 *   tells the one that took the answer, if any did
 */

/**
 * A session as one that has a list: the one that the viewer told of last, or could not read. Until either is known of the list
 * that it names, the session has the one before.
 * @template Value, Change
 * @param {string} key — the name of what is its own
 * @param {Kept<Value, Change>} kept
 * @returns {Holder<Value, Change>}
 */
function createHolder(key, kept) {
  const { address, session, isKept = Array.isArray, nameIn, namesBefore = () => [], isInCommon = false, body = (change) => ({ change }) } = kept;
  /** @param {string | undefined} name */
  const keyOf = (name) => (name === undefined ? key : `${isInCommon ? address : key} ${name}`);
  /** The list that had a name last, and may have another by now. @param {string | undefined} name */
  const listOnceBy = (name) => /** @type {List<Value, Change> | undefined} */ (allLists.get(keyOf(name))?.deref());
  /** The list that the page has by a name. @param {string | undefined} name */
  const listBy = (name) => {
    const known = listOnceBy(name);
    return known?.name === name ? known : undefined;
  };
  /**
   * The list of a name: the one that the page has by it, or by a name that it had before, or else a new one.
   * @param {string | undefined} name @param {readonly string[]} [before]
   */
  const listNamed = (name, before = []) => {
    const known = listBy(name);
    if (known !== undefined) return known;
    const named = before.map(listBy).find((one) => one !== undefined) ?? createList(keyOf(name), name, kept);
    named.name = name;
    allLists.set(keyOf(name), new WeakRef(named));
    return named;
  };
  let list = listNamed(undefined);
  /** The session's own, unless one is named. @param {string | undefined} name */
  const listToChange = (name) => (name === undefined ? list : (listOnceBy(name) ?? listNamed(name)));
  /** The one that is shown: that before stands until it is known what is in this. @type {List<Value, Change> | undefined} */
  let shown;
  /** @type {Set<(value: Value) => void>} */
  const listeners = new Set();
  /** @type {Set<(name: string | undefined) => void>} */
  const hearingName = new Set();
  /** Those that show it, for whom it is read. @type {Set<object>} */
  const followers = new Set();

  /** The turn of what was asked for or told as this session's last. */
  let askedTurn = 0;
  /** The turn of the answer that named its list: one to an earlier turn comes too late for that. */
  let namedTurn = 0;
  const takeTurn = () => {
    turns += 1;
    askedTurn = turns;
    return turns;
  };

  /** What is in the list by now, for those who show it. */
  const tellListeners = () => {
    shown = list;
    // as it is by then: one of them may change it
    for (const listener of listeners) listener(list.now());
  };
  /** The session has this list from now on. @param {List<Value, Change>} next */
  const goTo = (next) => {
    if (next === list) return;
    const along = list.remove(holder);
    list = next;
    list.add(holder, along);
    if (list.isTold()) holder.show();
    list.look();
  };

  /** Reads the list, if anybody shows it: unless a change is told as this session's next, whose answer tells as much. */
  const goOn = () => {
    if (followers.size > 0 && !list.tellsNextAs(holder)) void holder.read();
  };
  const retry = createRetry(goOn);
  const look = () => {
    retry.stop();
    list.look();
    goOn();
  };
  const lookIfBehind = () => {
    if (namedTurn < askedTurn) look();
  };
  const heard = { focus: look, [viewerBackEvent]: lookIfBehind };

  /**
   * Which list the session has, by an answer to what was asked for or told as this one's, and what is in that.
   * @param {Answered} answered
   * @returns {List<Value, Change> | undefined} — the one that took the answer, if any did
   */
  const learn = ({ turn, answer }) => {
    const name = nameIn?.(answer);
    if (!isKept(answer) && name === undefined) return undefined;
    // one that comes too late to name the list tells what is in one all the same, if the page has that
    const named = turn < namedTurn ? listBy(name) : listNamed(name, namesBefore(answer));
    const isTaken = named?.take({ turn, answer }) === true;
    if (named !== undefined && turn >= namedTurn) {
      namedTurn = turn;
      // the viewer failed at something, and only names it
      const isUnknown = refusalOf(kept, answer) !== undefined;
      if (!isUnknown || list.name === undefined) goTo(named);
      // it cannot be read: nothing of the one before is to stand in its place
      if (!isUnknown && shown !== undefined && shown !== list) tellListeners();
      if (isKept(answer) && turn === askedTurn) retry.stop();
      for (const listener of hearingName) listener(name);
    }
    return isTaken ? named : undefined;
  };

  /** @type {Holder<Value, Change>} */
  const holder = {
    name: () => list.name,
    now: () => list.now(),
    change: (change, { name, id } = {}) => listToChange(name).change(change, holder, id),
    flush: (name) => listToChange(name).flush(),
    reload(name, before) {
      namedTurn = takeTurn();
      if (name !== undefined) goTo(listNamed(name, before));
      list.takesFrom(namedTurn);
      void holder.read();
    },
    onChange(listener) {
      listeners.add(listener);
      if (list.isTold()) queueMicrotask(() => listeners.has(listener) && listener(list.now()));
      return () => void listeners.delete(listener);
    },
    onName(listener) {
      hearingName.add(listener);
      return () => void hearingName.delete(listener);
    },
    follow() {
      const follower = {};
      followers.add(follower);
      hearWindow(true, heard);
      look();
      return () => {
        followers.delete(follower);
        hearWindow(followers.size > 0, heard);
      };
    },
    isFollowed: () => followers.size > 0,
    show() {
      tellListeners();
      for (const listener of toldForGood.get(key) ?? []) listener();
    },
    async read() {
      const turn = takeTurn();
      const answer = await askViewer(address, { session }, { withinMs: answerMs });
      learn({ turn, answer });
      if (!isKept(answer)) retry.later();
    },
    async tell({ change, id }, name) {
      const turn = takeTurn();
      const answer = await tellViewer(address, { session, ...body(change, name) }, { withinMs: answerMs, changeId: id });
      return { turn, answer };
    },
    hear(answered) {
      const before = list;
      const taking = learn(answered);
      if (taking !== undefined) return taking;
      // there is another one by now, and it is not told what is in that
      const name = nameIn?.(answered.answer);
      if (list !== before) goOn();
      else if (name !== undefined && name !== list.name && followers.size > 0) void holder.read();
      return undefined;
    },
  };
  list.add(holder, []);
  return holder;
}

/**
 * @template Value, Change
 * @typedef {object} List
 * @property {string | undefined} name — the one that it has by now
 * @property {() => Value} now
 * @property {() => boolean} isTold — whether it shows what the viewer told, or what was changed here
 * @property {(change: Change, holder: Holder<Value, Change>, id?: string) => Promise<ChangeOutcome>} change — holder: the session it
 *   is told as; id: as in ViewerStore
 * @property {() => Promise<boolean>} flush
 * @property {(answered: Answered) => boolean} take — what the viewer answered takes the place of what it told before: whether
 *   it does, for it may come too late, or tell nothing of what is in the list
 * @property {(turn: number) => void} takesFrom — no answer to what was asked for or told before this turn takes that place
 * @property {() => void} look — what waits told at once
 * @property {(holder: Holder<Value, Change>) => boolean} tellsNextAs — whether the change on its way, or told next, is told as
 *   that session's
 * @property {(holder: Holder<Value, Change>, along: readonly Waiting<Value, Change>[]) => void} add — a session has it from now
 *   on; along: what was changed in the one it had before, and goes along
 * @property {(holder: Holder<Value, Change>) => readonly Waiting<Value, Change>[]} remove — a session has another one from now on:
 *   what goes along to that. It is all that was changed in this one, if nobody had told its name
 */

/**
 * @template Value, Change
 * @typedef {object} Waiting — a change the viewer has not answered
 * @property {string} id — by which the viewer makes it once, however often it is told (server/told-once.js)
 * @property {Holder<Value, Change>} holder — the session it is told as
 * @property {Change} change
 * @property {Waiting<Value, Change>} [before] - what it was before the latest change was joined to it
 * @property {Promise<ChangeOutcome>} outcome
 * @property {(outcome: ChangeOutcome) => void} answered — says how it went
 */

/**
 * @template Value, Change
 * @param {Change} change
 * @param {Holder<Value, Change>} holder
 * @param {string} [id]
 * @returns {Waiting<Value, Change>}
 */
function waitingOf(change, holder, id = newId()) {
  /** @type {(outcome: ChangeOutcome) => void} */
  let answered = () => undefined;
  /** @type {Promise<ChangeOutcome>} */
  const outcome = new Promise((resolve) => {
    answered = resolve;
  });
  return { id, holder, change, outcome, answered };
}

/**
 * A list as this page shows it: what the viewer told of it last, and what was changed here since.
 * @template Value, Change
 * @param {string} of — whose it is and its first name, for the page to be told of what is not saved
 * @param {string | undefined} name
 * @param {Kept<Value, Change>} kept — of any session that has it
 * @returns {List<Value, Change>}
 */
function createList(of, name, kept) {
  const { nameIn, goesAlong, parse, apply, join, refusals = {}, isSaidThere, elsewhere } = kept;
  const untold = parse(undefined);
  /** What the viewer told last, with what was changed here and made since. */
  let told = untold;
  /** The turn of that: an answer to an earlier one comes too late. */
  let toldTurn = 0;
  /** What was made lately, each with the last turn by then: an answer to that, or to an earlier one, may be without it. */
  /** @type {readonly { change: Change, turn: number }[]} */
  let made = [];
  /** What was changed here since, in its order: the first is on its way, or waits to be told again. */
  /** @type {readonly Waiting<Value, Change>[]} */
  let waiting = [];
  let value = told;
  /** The sessions that have it. @type {Set<Holder<Value, Change>>} */
  const holders = new Set();
  const isFollowed = () => [...holders].some((holder) => holder.isFollowed());
  /** With these changes made: one that the page cannot make by itself shows once the viewer has made it. */
  /** @param {Value} list @param {readonly { change: Change }[]} changes */
  const withMade = (list, changes) => (apply === undefined ? list : changes.reduce((now, { change }) => apply(now, change), list));
  const show = () => {
    const next = withMade(told, waiting);
    if (next === value) return;
    value = next;
    for (const holder of holders) holder.show();
  };

  /** Those to be told whether the viewer has all that was changed (flush). */
  /** @type {readonly ((hasAll: boolean) => void)[]} */
  let asking = [];
  /** @param {boolean} hasAll */
  const tellAsking = (hasAll) => {
    for (const tell of asking) tell(hasAll);
    asking = [];
  };

  const unsaved = createUnsavedTeller(of, refusals);
  /**
   * The page told what its reader would not know of a change.
   * @param {Change} change
   * @param {unknown} answer
   */
  const tellPage = (change, answer) => {
    const error = refusalOf(kept, answer);
    // one that does not show until it is made is its maker's to speak of
    if (apply !== undefined) unsaved.answered(error, { isSaidThere: isSaidThere?.(change) === true });
    if (error !== undefined) return;
    const isLeft = nameIn?.(answer) !== list.name && !isFollowed();
    const where = elsewhere?.(parse(answer), change, isLeft ? list.name : undefined);
    if (where !== undefined) unsaved.isElsewhere(where);
  };
  /** The browser asks its user before it closes the page. @param {Event} event */
  const askBeforeClosing = (event) => event.preventDefault();
  /** As long as something waits, the window tells when to tell it, and holds the list, though no session has it any more. */
  const holdOn = () => {
    const isWaiting = waiting.length > 0;
    hearWindow(isWaiting, { focus: look, [viewerBackEvent]: look, beforeunload: askBeforeClosing });
    if (!isWaiting) unsaved.toldAll();
  };

  /** The viewer's answer to a change. @param {Waiting<Value, Change>} one */
  const answerTo = async (one) => {
    const tell = () => one.holder.tell(one, list.name);
    const answered = await tell();
    return apply === undefined && refusalOf(kept, answered.answer) === 'no-answer' ? tell() : answered;
  };
  let isTelling = false;
  /** The first change that waits told, and those after it in their turn. */
  const tellFirst = async () => {
    const [first] = waiting;
    if (first === undefined || isTelling) return;
    isTelling = true;
    const answered = await answerTo(first);
    isTelling = false;
    const isAnswered = apply === undefined || !isToCome(refusalOf(kept, answered.answer));
    if (isAnswered && waiting[0] === first) return settle(first, answered);
    first.holder.hear(answered);
    // gone along with its session, it is told again where that has it now
    if (waiting[0] !== first) return look();
    tellPage(first.change, answered.answer);
    tellAsking(false);
    retry.later();
  };
  const retry = createRetry(() => void tellFirst());
  const look = () => {
    retry.stop();
    void tellFirst();
  };
  /**
   * A change that is made, or refused, waits no more.
   * @param {Waiting<Value, Change>} first
   * @param {Answered} answered
   */
  const settle = (first, answered) => {
    const error = refusalOf(kept, answered.answer);
    // refused, it may be taken as it was before the latest change was joined to it
    const before = error === undefined ? undefined : first.before;
    waiting = before === undefined ? waiting.slice(1) : [before, ...waiting.slice(1)];
    // made, it is in this list, though the answer comes too late, or has another one
    if (error === undefined) told = withMade(told, [first]);
    // in the answer it is as the viewer made it, and is not made once more in that
    const isTaken = first.holder.hear(answered) === list;
    if (error === undefined) made = [...made, { change: first.change, turn: turns }];
    else show();
    if (before === undefined) first.answered(error === undefined ? { ok: true } : { ok: false, error });
    tellPage(first.change, answered.answer);
    if (waiting.length > 0) return look();
    if (!isTaken) void [...holders].find((holder) => holder.isFollowed())?.read();
    tellAsking(true);
    holdOn();
  };

  /** @type {List<Value, Change>} */
  const list = {
    name,
    now: () => value,
    isTold: () => value !== untold,
    change(change, holder, id) {
      // the first was told, and may be made already
      const last = waiting.length > 1 ? waiting.at(-1) : undefined;
      const joined = last?.holder === holder ? join?.(last.change, change) : undefined;
      const next = last && joined ? { ...last, change: joined, before: last } : waitingOf(change, holder, id);
      waiting = [...(joined ? waiting.slice(0, -1) : waiting), next];
      holdOn();
      show();
      // whatever waits to be told again: this is told now, its reader being there
      look();
      return next.outcome;
    },
    flush() {
      retry.now();
      return new Promise((tell) => {
        if (waiting.length === 0) tell(true);
        else asking = [...asking, tell];
      });
    },
    take({ turn, answer }) {
      const next = turn < toldTurn ? told : parse(answer, told);
      if (next === told) return false;
      toldTurn = turn;
      made = made.filter((one) => one.turn >= turn);
      told = withMade(next, made);
      show();
      return true;
    },
    takesFrom(turn) {
      toldTurn = turn;
    },
    look,
    tellsNextAs: (holder) => waiting[0]?.holder === holder,
    add(holder, along) {
      if (along.length > 0) {
        waiting = [...waiting, ...along];
        show();
        holdOn();
      }
      holders.add(holder);
    },
    remove(holder) {
      holders.delete(holder);
      const along = waiting.filter(({ change }) => list.name === undefined || goesAlong?.(change) === true);
      if (along.length > 0) {
        waiting = waiting.filter((one) => !along.includes(one));
        tellAsking(false);
        holdOn();
      }
      return along;
    },
  };
  return list;
}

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
