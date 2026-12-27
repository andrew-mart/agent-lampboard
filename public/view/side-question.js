// @ts-check
// A session's side question (/btw) and its answer. The terminal no longer shows an answer once the viewer has read it, so
// it is kept until it is closed: over a reload of the tab too, and so is a question still being answered — the page opened
// anew asks for its answer again. The questions answered are kept besides, in the browser, to be read again.
import { parseBtwReply } from '../model/composer.js';
import { tellViewer, viewerBackEvent } from './ask-viewer.js';

/**
 * @typedef {import('../model/box-state.js').Aside} Aside
 * @typedef {import('../model/composer.js').BtwReply} BtwReply
 */

/**
 * The answer is asked for again so long after a request for it failed, and so many times at most: a viewer restarting takes
 * a few seconds, a network a while longer.
 */
const askAgainMs = 3000;
const failuresAtMost = 40;
/**
 * The viewer says every fifteen seconds that the question is being answered (server/api/prompts.js: askAside): a request that
 * nothing comes of for so long was lost.
 */
const lostMs = 45_000;
/** The questions answered kept for a session: the latest. */
const answeredKept = 20;

/**
 * @typedef {object} SideQuestion
 * @property {() => Aside | undefined} now — as it stands; none: closed, or none asked
 * @property {() => readonly Aside[]} answered — those answered, the earliest first
 * @property {(question: string) => Promise<BtwReply | undefined>} ask — how it was answered; none: the viewer did not answer
 * @property {() => string | undefined} leftAsking — a question that a page before this one left being answered: its request
 *   went with that page, and this one has not asked for the answer yet
 * @property {(question: string) => Promise<BtwReply | undefined>} askForAnswer — of a question asked before
 * @property {(question: string, why: string) => void} leaveRefused — one that got no answer stays, with the reason, to be asked
 *   again
 * @property {() => boolean} showLatest — the latest answer shown again; false: there is none
 * @property {() => void} close
 */

/**
 * @param {string} session
 * @param {{ onChange: () => void }} parts
 * @returns {SideQuestion}
 */
export function createSideQuestion(session, { onChange }) {
  let aside = keptAside(session);
  /** Whether it is as this page put it. */
  let isOurs = false;
  /** @param {Aside | undefined} next — none: closed */
  const put = (next) => {
    // an answer closed is kept to read again: one a page before this one showed may not be yet
    const answered = next ?? aside;
    if (answered?.answer !== undefined) keepAnswered(session, answered);
    if (aside?.refused !== undefined && aside.question !== next?.question) keepAnswered(session, asRead(aside.question, aside.refused));
    aside = next;
    isOurs = true;
    keep(session, next);
    onChange();
  };
  /**
   * How a question is answered, however many requests are lost on the way: the first reply counts. The viewer joins one that
   * asks for the answer again to the one that asked.
   * @param {string} question
   * @param {{ isAsked: boolean }} how — isAsked: the question was asked before, its answer alone is asked for
   * @returns {Promise<BtwReply | undefined>}
   */
  const replyTo = (question, { isAsked }) =>
    new Promise((resolve) => {
      let isOver = false;
      let requests = 0;
      let failures = 0;
      /** @param {{ resume?: true }} how */
      const request = async (how) => {
        requests += 1;
        const turn = requests;
        const reply = parseBtwReply(await tellViewer('/api/btw', { session, question, ...how }, { withinMs: lostMs }));
        if (reply === undefined) {
          // one made after it is under way: what becomes of that one counts
          if (turn !== requests) return;
          failures += 1;
          if (failures <= failuresAtMost) return void setTimeout(askForAnswer, askAgainMs);
        }
        isOver = true;
        window.removeEventListener(viewerBackEvent, askForAnswer);
        resolve(reply);
      };
      const askForAnswer = () => {
        if (!isOver) void request({ resume: true });
      };
      // a phone loses the requests under way as its browser is put away: such a one does not even fail
      window.addEventListener(viewerBackEvent, askForAnswer);
      void request(isAsked ? { resume: true } : {});
    });
  /** How many questions were asked: the reader may have closed one, and asked the next, before it was answered. */
  let asked = 0;
  /** @param {string} question @param {Promise<BtwReply | undefined>} replying */
  const answeredBy = async (question, replying) => {
    asked += 1;
    const turn = asked;
    const reply = await replying;
    // Codex answers in a side conversation, a session of its own: nothing to show here
    const answered = reply?.ok === true && 'answer' in reply ? { question, answer: reply.answer } : undefined;
    if (turn === asked) put(answered);
    else if (answered !== undefined) {
      keepAnswered(session, answered);
      onChange();
    }
    return reply;
  };

  return {
    now: () => aside,
    answered: () => keptAnswered(session),
    ask(question) {
      put({ question, answer: undefined });
      return answeredBy(question, replyTo(question, { isAsked: false }));
    },
    leftAsking: () => (!isOurs && aside !== undefined && aside.answer === undefined && aside.refused === undefined ? aside.question : undefined),
    askForAnswer(question) {
      isOurs = true;
      return answeredBy(question, replyTo(question, { isAsked: true }));
    },
    leaveRefused(question, why) {
      if (aside === undefined) return put({ question, answer: undefined, refused: why });
      // another one was asked since: it has the place
      keepAnswered(session, asRead(question, why));
      onChange();
    },
    showLatest() {
      const latest = keptAnswered(session).at(-1);
      if (latest !== undefined) put(latest);
      return latest !== undefined;
    },
    close: () => put(undefined),
  };
}

/** A question without an answer as it is kept among those answered: with the reason. @param {string} question @param {string} why */
const asRead = (question, why) => ({ question, answer: why });

/** Where the tab keeps a session's side question, and the browser those answered. */
const storageKey = (/** @type {string} */ session) => `viewer.btw.${session}`;
const answeredKey = (/** @type {string} */ session) => `viewer.btw-answered.${session}`;

/**
 * @param {string} session
 * @returns {Aside | undefined}
 */
function keptAside(session) {
  try {
    const kept = JSON.parse(sessionStorage.getItem(storageKey(session)) ?? 'null');
    if (typeof kept?.question !== 'string') return undefined;
    const { question, answer, refused } = kept;
    if (typeof answer === 'string') return { question, answer };
    return { question, answer: undefined, ...(typeof refused === 'string' ? { refused } : {}) };
  } catch {
    return undefined; // storage is unavailable or holds something else: nothing kept
  }
}

/**
 * @param {string} session
 * @param {Aside | undefined} aside — none to forget it
 */
function keep(session, aside) {
  try {
    if (aside === undefined) sessionStorage.removeItem(storageKey(session));
    else sessionStorage.setItem(storageKey(session), JSON.stringify(aside));
  } catch {
    // storage is unavailable: the answer lasts until the page reloads
  }
}

/**
 * @param {string} session
 * @returns {Aside[]}
 */
function keptAnswered(session) {
  try {
    /** @type {unknown} */
    const kept = JSON.parse(localStorage.getItem(answeredKey(session)) ?? '[]');
    return Array.isArray(kept) ? kept.filter((one) => typeof one?.question === 'string' && typeof one.answer === 'string') : [];
  } catch {
    return []; // storage is unavailable or holds something else: nothing kept
  }
}

/**
 * A side question answered kept with those before it — the latest shown again not twice — the earliest going past
 * the latest twenty.
 * @param {string} session
 * @param {Aside} aside
 */
function keepAnswered(session, aside) {
  const kept = keptAnswered(session);
  if (isSameAside(kept.at(-1), aside)) return;
  try {
    localStorage.setItem(answeredKey(session), JSON.stringify([...kept, aside].slice(-answeredKept)));
  } catch {
    // storage is unavailable: the answers before this one are not there to read again
  }
}

/** @param {Aside | undefined} one @param {Aside} other */
export function isSameAside(one, other) {
  return one !== undefined && one.question === other.question && one.answer === other.answer;
}
