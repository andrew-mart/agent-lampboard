// @ts-check
// The prompts sent from the box while the viewer is out of reach — or whose reply did not come back — waiting to go:
// kept by the browser, so that a page opened anew still has them, and sent in the order sent once the viewer answers,
// each gone only once the viewer says it went. One refused stops those behind it and says why, to be sent again or
// taken back to the box. The page's tabs send what the browser keeps one after another, under one of its locks, so each
// goes once — and the viewer types a prompt sent again under its id once as well (server/told-once.js). Where the
// browser keeps nothing — a private window — the page holds them.
import { isRecord, text } from '../model/narrow.js';

/**
 * @typedef {import('../model/box-state.js').Waiting} Waiting
 * @typedef {import('./send-prompt.js').Sent} Sent
 * @typedef {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} KeptStorage
 * @typedef {{ request: <T>(name: string, work: () => Promise<T>) => Promise<T> }} Locks — the browser's: one holder of a
 *   name at a time, across its tabs
 */

/**
 * @typedef {object} Outbox
 * @property {() => readonly Waiting[]} waiting — those in the line, the first to go first
 * @property {(id: string, words: string) => void} add — a prompt put in the line, kept before anything else is done with it
 * @property {() => Promise<void>} flush — those in the line sent, until one is refused, the agent asks something first or
 *   the viewer does not answer
 * @property {(id: string) => Promise<void>} sendAgain — a refused one sent again, those behind it after it
 * @property {(id: string, into: (words: string) => void) => void} takeBack — one given back to the box; not one gone
 *   meanwhile
 * @property {(id: string, words: string, send: () => Promise<Sent>) => Promise<Sent>} carry — a prompt sent on its
 *   own, past those in the line, kept meanwhile: a page opened after this one was gone sends it again under its id. Not
 *   answered, it is the first in the line
 */

/**
 * @param {string} sessionId
 * @param {{ storage: KeptStorage, locks: Locks, send: (waiting: Waiting) => Promise<Sent>, onChange: (waiting: readonly Waiting[]) => void }} parts
 *   — send: a prompt to the viewer; onChange: the line as it is now
 * @returns {Outbox}
 */
export function createOutbox(sessionId, { storage, locks, send, onChange }) {
  const key = `${keyStart}${sessionId}`;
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

  /** The ids of those sent on their own, kept here meanwhile. @type {Set<string>} */
  const carried = new Set();
  const waiting = () => read().filter(({ id }) => !carried.has(id));

  /**
   * The first of the line sent, and what came of it noted.
   * @param {Waiting} first
   * @returns {Promise<boolean>} — whether the next one may go
   */
  const sendFirst = async (first) => {
    const sent = await send(first);
    if (sent.kind === 'taken') remove(first.id);
    // else the viewer is out of reach still, or the agent asks something: they wait on
    else if (sent.kind === 'refused' && !sent.isAsking) {
      // it is not in the box, so not that it stays there
      const refused = sent.why.replace(/ The text stays in the box\.$/, '');
      write(read().map((one) => (one.id === first.id ? { ...one, refused } : one)));
    }
    return sent.kind === 'taken';
  };
  let isFlushing = false;
  const flush = async () => {
    if (isFlushing) return;
    isFlushing = true;
    try {
      await locks.request(key, async () => {
        /** The ones sent this time: one still there after it went is not sent round again. */
        const sentNow = new Set();
        // read anew before each: another tab may have sent some meanwhile
        for (let [next] = waiting(); next !== undefined && next.refused === undefined && !sentNow.has(next.id); [next] = waiting()) {
          sentNow.add(next.id);
          if (!(await sendFirst(next))) return;
        }
      });
    } finally {
      isFlushing = false;
    }
  };
  return {
    waiting,
    add(id, words) {
      write([...read(), { id, text: words, at: new Date().toISOString() }]);
    },
    flush,
    sendAgain(id) {
      write(read().map((one) => (one.id === id ? withoutRefusal(one) : one)));
      return flush();
    },
    takeBack(id, into) {
      const taken = waiting().find((one) => one.id === id);
      if (taken === undefined) return;
      // in the box first: the page may be closed in between
      into(taken.text);
      remove(id);
    },
    async carry(id, words, sendIt) {
      carried.add(id);
      // it goes past those that wait: first to be asked about again, should it not be answered
      write([{ id, text: words, at: new Date().toISOString() }, ...read()]);
      const sent = await sendIt();
      carried.delete(id);
      if (sent.kind === 'unanswered') onChange(waiting());
      else remove(id);
      return sent;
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
 * The browser's locks, one holder of a name across its tabs; a browser without them — a page not served securely — has
 * each tab send on its own, the viewer typing a prompt sent twice under its id once.
 * @returns {Locks}
 */
export function browserLocks() {
  return 'locks' in navigator ? { request: async (name, work) => await navigator.locks.request(name, work) } : { request: (_name, work) => work() };
}
