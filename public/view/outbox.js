// @ts-check
// The prompts sent from the box while the viewer is out of reach — or whose reply did not come back — waiting to go:
// kept by the browser, so that a page opened anew still has them, and sent in the order sent once the viewer answers,
// each gone only once the viewer says it went. One refused stops those behind it and says why, to be sent again or
// taken back to the box. The page's tabs send what the browser keeps one after another, under one of its locks, and a tab
// with a prompt on its way holds a lock of that prompt's own, so each goes once — and the viewer types a prompt sent again
// under its id once as well (server/told-once.js). Where the browser keeps nothing — a private window — the page holds them.
import { isRecord, text } from '../model/narrow.js';

/**
 * @typedef {import('../model/box-state.js').Waiting} Waiting
 * @typedef {import('./send-prompt.js').Sent} Sent
 * @typedef {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} KeptStorage
 */

/**
 * The browser's locks: one holder of a name at a time, across its tabs.
 * @typedef {object} Locks
 * @property {<T>(name: string, work: () => Promise<T>) => Promise<T>} inTurn — the work done once the name is free
 * @property {<T>(name: string, work: () => Promise<T>) => Promise<T | undefined>} ifFree — the work done now; none: another
 *   one holds the name
 */

/**
 * @typedef {object} Outbox
 * @property {() => readonly Waiting[]} waiting — those in the line, the first to go first
 * @property {(id: string, words: string) => void} add — a prompt put in the line, kept before anything else is done with it
 * @property {() => boolean} isToGo — whether one of the line may go: behind one refused none does, until the reader says what
 *   becomes of it
 * @property {() => Promise<void>} flush — those in the line sent, until one is refused, the agent asks something first or
 *   the viewer does not answer
 * @property {(id: string, why: string) => void} holdBack — one not to go by itself, as though it was refused
 * @property {(id: string) => Promise<void>} sendAgain — a refused one, or one held back, sent again, those behind it after it
 * @property {(id: string, into: (words: string) => void) => Promise<boolean>} takeBack — one given back to the box, and
 *   whether it was: not one on its way, from another tab too, or gone meanwhile
 * @property {(id: string, words: string, send: () => Promise<Sent>, settle: (sent: Sent) => void) => Promise<void>} carry — a
 *   prompt sent on its own, past those in the line, kept until what came of it is settled: a page opened after this one was
 *   gone sends it again under its id. Not answered, it is the first in the line
 */

/**
 * @param {string} sessionId
 * @param {{ storage: KeptStorage, locks: Locks, send: (waiting: Waiting) => Promise<Sent>, onChange: (waiting: readonly Waiting[]) => void }} parts
 *   — send: a prompt to the viewer; onChange: the line as it is now
 * @returns {Outbox}
 */
export function createOutbox(sessionId, { storage, locks, send, onChange }) {
  const key = `${keyStart}${sessionId}`;
  /**
   * Held by the tab that has a prompt on its way until it is known how that went: refused, it may be back in the box there.
   * @param {string} id
   */
  const lockOf = (id) => `${key}.${id}`;
  /** Whether the browser keeps them: once it refuses, the page holds them. */
  let browserKeeps = true;
  /** @type {readonly Waiting[]} */
  let inPage = [];
  /** @returns {readonly Waiting[]} */
  const read = () => {
    if (!browserKeeps) return inPage;
    try {
      return parseWaiting(JSON.parse(storage.getItem(key) ?? '[]'));
    } catch {
      return inPage;
    }
  };
  /** @param {readonly Waiting[]} next */
  const write = (next) => {
    inPage = next;
    if (browserKeeps) {
      try {
        if (next.length === 0) storage.removeItem(key);
        else storage.setItem(key, JSON.stringify(next));
      } catch {
        // the browser keeps nothing now: the page holds them from here on
        browserKeeps = false;
      }
    }
    onChange(waiting());
  };
  /** @param {string} id */
  const remove = (id) => write(read().filter((one) => one.id !== id));
  /** @param {string} id @param {string} why */
  const holdBack = (id, why) => write(read().map((one) => (one.id === id ? { ...one, refused: why } : one)));

  /** The ids of those sent on their own, kept here meanwhile. @type {Set<string>} */
  const carried = new Set();
  /** The id of the one of the line on its way now. @type {string | undefined} */
  let going;
  const waiting = () =>
    read()
      .filter(({ id }) => !carried.has(id))
      .map((one) => (one.id === going ? { ...one, isGoing: true } : one));

  /**
   * One of the line sent, and what came of it noted.
   * @param {Waiting} one
   * @returns {Promise<boolean>} — whether the next one may go
   */
  const sendOne = async (one) => {
    // another tab sent it meanwhile, or took it back
    if (!read().some(({ id }) => id === one.id)) return true;
    going = one.id;
    onChange(waiting());
    const sent = await send(one).finally(() => {
      going = undefined;
    });
    if (sent.kind === 'taken') remove(one.id);
    // else the viewer is out of reach still, or the agent asks something: they wait on
    else if (sent.kind === 'refused' && !sent.isAsking) holdBack(one.id, sent.why);
    return sent.kind === 'taken';
  };
  /** The next of the line, but for those tried; none behind one refused. @param {ReadonlySet<string>} tried */
  const nextBut = (tried) => {
    const next = waiting().find(({ id }) => !tried.has(id));
    return next?.refused === undefined ? next : undefined;
  };
  let isFlushing = false;
  const flush = async () => {
    if (isFlushing) return;
    isFlushing = true;
    try {
      await locks.inTurn(key, async () => {
        /** Those tried this time: one still there after it went is not sent round again. */
        const tried = new Set();
        // read anew before each: another tab may have sent some meanwhile
        for (let next = nextBut(tried); next !== undefined; next = nextBut(tried)) {
          const one = next;
          tried.add(one.id);
          const mayNextGo = await locks.ifFree(lockOf(one.id), () => sendOne(one));
          // one that another tab has on its way is left to it, and holds up none
          if (mayNextGo === false) return;
        }
      });
    } finally {
      isFlushing = false;
      onChange(waiting());
    }
  };
  return {
    waiting,
    isToGo: () => nextBut(new Set()) !== undefined,
    add(id, words) {
      write([...read(), { id, text: words, at: new Date().toISOString() }]);
    },
    flush,
    holdBack,
    sendAgain(id) {
      write(read().map((one) => (one.id === id ? withoutRefusal(one) : one)));
      return flush();
    },
    async takeBack(id, into) {
      const isBack = await locks.ifFree(lockOf(id), async () => {
        const taken = waiting().find((one) => one.id === id);
        if (taken === undefined || taken.isGoing) return false;
        // in the box first: the page may be closed in between
        into(taken.text);
        remove(id);
        return true;
      });
      return isBack === true;
    },
    carry(id, words, sendIt, settle) {
      carried.add(id);
      // its lock is asked for before another tab can see the prompt: none has it first
      const carrying = locks.inTurn(lockOf(id), async () => {
        const sent = await sendIt();
        try {
          // refused, it is in the box again before it is kept no more: the page may be closed in between
          settle(sent);
        } finally {
          carried.delete(id);
          if (sent.kind === 'unanswered') onChange(waiting());
          else remove(id);
        }
      });
      // it goes past those that wait: first to be asked about again, should it not be answered
      write([{ id, text: words, at: new Date().toISOString() }, ...read()]);
      return carrying;
    },
  };
}

/** @param {Waiting} waiting @returns {Waiting} */
function withoutRefusal({ refused: _was, ...waiting }) {
  return waiting;
}

/**
 * The prompts waiting as the browser keeps them; one of another shape left out.
 * @param {unknown} stored
 * @returns {readonly Waiting[]}
 */
function parseWaiting(stored) {
  if (!Array.isArray(stored)) return [];
  return stored.filter(isRecord).flatMap((item) => {
    const id = text(item.id);
    const words = text(item.text);
    const at = text(item.at);
    const refused = text(item.refused);
    if (id === undefined || words === undefined || at === undefined) return [];
    return [refused === undefined ? { id, text: words, at } : { id, text: words, at, refused }];
  });
}

/** Where the browser keeps a session's prompts waiting: under this and the session's id. */
const keyStart = 'viewer.outbox.';

/**
 * The sessions with prompts waiting, as the browser keeps them: for the page to send those of sessions not open too.
 * @param {Pick<Storage, 'length' | 'key'>} storage
 * @returns {string[]}
 */
export function waitingSessions(storage) {
  /** @type {string[]} */
  const sessions = [];
  try {
    for (let at = 0; at < storage.length; at++) {
      const key = storage.key(at);
      if (key !== null && key.startsWith(keyStart)) sessions.push(key.slice(keyStart.length));
    }
  } catch {
    // the browser keeps nothing: what waits is held by the page of its session
  }
  return sessions;
}

/** The browser's storage, reached only when asked: where it is refused the outbox holds its prompts in the page. */
/** @type {KeptStorage & Pick<Storage, 'length' | 'key'>} */
export const browserStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
  get length() {
    return localStorage.length;
  },
  key: (at) => localStorage.key(at),
};

/**
 * The browser's locks. Where it has none, the page not served securely, or refuses them along with its storage, all cookies
 * blocked, each tab goes on alone: the viewer types a prompt sent twice under its id once.
 * @returns {Locks}
 */
export function browserLocks() {
  return {
    inTurn: (name, work) => orAlone(work, async (begin) => await navigator.locks.request(name, begin)),
    ifFree: (name, work) => orAlone(work, async (begin) => await navigator.locks.request(name, { ifAvailable: true }, (lock) => (lock === null ? undefined : begin()))),
  };
}

/**
 * Work begun under a lock — or without it, where the browser gives none.
 * @template Done, Outcome
 * @param {() => Promise<Done>} work
 * @param {(begin: () => Promise<Done>) => Promise<Outcome>} underLock
 * @returns {Promise<Done | Outcome>}
 */
async function orAlone(work, underLock) {
  let isBegun = false;
  try {
    return await underLock(() => {
      isBegun = true;
      return work();
    });
  } catch (error) {
    if (isBegun) throw error;
    return work();
  }
}
