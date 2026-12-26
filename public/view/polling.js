// @ts-check
// Polls of the viewer: each asks again only a while after its last answer came — on a slow link an answer can take
// longer than the poll's interval, and asks sent on a clock would pile up on the link, each slowing the others — and not
// while the page is out of sight: a phone's app put away, a tab behind others. In sight again, it asks at once.
// A phone loses requests under way as its browser is put away, and nothing comes of one, not even that it failed: an ask is
// given up in a while, or as the page is come back to, and the poll asks anew. That one is waited for longer, for on a slow
// line an answer may just take so long: given up as soon each time, it would be asked for without end.
import { answerMs } from './ask-viewer.js';

/** The longest an answer is waited for: once the viewer is back after a long while, the page is to notice it soon. */
const longestWaitMs = 60_000;

/**
 * The window a poll is of, as much of it as it needs.
 * @typedef {{
 *   document: {
 *     visibilityState: DocumentVisibilityState,
 *     addEventListener: (type: 'visibilitychange', listener: () => void) => void,
 *     removeEventListener: (type: 'visibilitychange', listener: () => void) => void,
 *   },
 *   setTimeout: (run: () => void, ms: number) => number,
 *   clearTimeout: (id: number) => void,
 * }} PollingPage
 */

/**
 * Asks the viewer, and gives its answer: undefined for none. signal: the answer is waited for no more.
 * @template Answer
 * @typedef {(signal: AbortSignal) => Promise<Answer | undefined>} Ask
 */

/**
 * @template Answer
 * @typedef {object} Polled
 * @property {Ask<Answer>} ask — one that fails is told on the console, and the poll goes on
 * @property {(answer: Answer | undefined) => void} [told] - does what follows of an answer, or of there being none. An
 *   answer waited for no more is not told
 * @property {number} everyMs — how long after an answer it asks again
 * @property {'now' | 'after-a-while'} first — the first ask at once, or everyMs after the poll starts: the page looks
 *   itself before that
 */

/**
 * @template Answer
 * @typedef {object} Poll
 * @property {(once?: Ask<Answer>) => void} poke — something changed: asks now, or once the ask on its way is answered. An
 *   ask of its own for this notice replaces that of a notice before, and is not asked by the clock
 * @property {() => Promise<void>} look — asks as when poked, the page out of sight too, and is done once the answer is told
 * @property {() => void} stop
 */

/**
 * Asks while the page is in sight, everyMs after each answer; stopped, asks no more.
 * @template Answer
 * @param {PollingPage} page
 * @param {Polled<Answer>} poll
 * @returns {Poll<Answer>}
 */
export function pollWhileShown(page, { ask, told = () => undefined, everyMs, first }) {
  /**
   * @typedef {{ givingUp: AbortController, limit: number, lookers: readonly (() => void)[] }} OnItsWay — limit: the timer of
   *   its giving up; lookers: those who wait until its answer is told
   */
  /** @type {OnItsWay | undefined} */
  let onItsWay;
  /** What is asked once that one is over, and those who look for its answer. */
  /** @type {Ask<Answer> | undefined} */
  let next;
  /** @type {(() => void)[]} */
  let lookers = [];
  /** @type {number | undefined} */
  let timer;
  let isStopped = false;
  /** How many asks were given up one after another. */
  let givenUp = 0;
  const isInSight = () => page.document.visibilityState !== 'hidden';
  const askInAWhile = () => {
    timer = page.setTimeout(() => isInSight() && start(ask), everyMs);
  };

  /** @param {Ask<Answer>} request */
  const start = (request) => {
    if (isStopped) return;
    if (timer !== undefined) page.clearTimeout(timer);
    timer = undefined;
    next = undefined;
    const givingUp = new AbortController();
    const waitMs = Math.min(answerMs * (1 + givenUp), longestWaitMs);
    /** @type {OnItsWay} */
    const started = { givingUp, lookers, limit: page.setTimeout(() => findLost(started), waitMs) };
    onItsWay = started;
    lookers = [];
    request(givingUp.signal).then(
      (answer) => end(started, () => told(answer)),
      (error) => end(started, () => console.error(error)),
    );
  };
  /** @param {OnItsWay} asked @param {() => void} tell — not called for one given up before */
  const end = (asked, tell) => {
    if (asked !== onItsWay) return;
    page.clearTimeout(asked.limit);
    givenUp = asked.givingUp.signal.aborted ? givenUp + 1 : 0;
    try {
      tell();
    } catch (error) {
      console.error(error);
    }
    if (asked !== onItsWay) return; // the poll was stopped by what it told
    onItsWay = undefined;
    for (const done of asked.lookers) done();
    if (next !== undefined && (isInSight() || lookers.length > 0)) start(next);
    else askInAWhile();
  };
  /** No answer came in so long. Out of sight that says nothing of the viewer. @param {OnItsWay} asked */
  const findLost = (asked) => {
    asked.givingUp.abort();
    next ??= ask;
    end(asked, () => isInSight() && told(undefined));
  };
  const letGo = () => {
    if (onItsWay === undefined) return;
    page.clearTimeout(onItsWay.limit);
    onItsWay.givingUp.abort();
    lookers.unshift(...onItsWay.lookers);
    onItsWay = undefined;
  };
  const onVisibility = () => {
    if (!isInSight()) return;
    // it may have been lost while the page was away, which says nothing of the line
    letGo();
    givenUp = 0;
    start(ask);
  };
  page.document.addEventListener('visibilitychange', onVisibility);
  if (first === 'after-a-while') askInAWhile();
  else if (isInSight()) start(ask);
  return {
    poke(once = ask) {
      if (onItsWay !== undefined) next = once;
      else if (isInSight()) start(once);
    },
    look: () =>
      new Promise((done) => {
        lookers.push(done);
        if (onItsWay === undefined) start(ask);
        else next = ask;
      }),
    stop() {
      isStopped = true;
      if (timer !== undefined) page.clearTimeout(timer);
      letGo();
      page.document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
