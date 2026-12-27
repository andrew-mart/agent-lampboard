// @ts-check
// Words that have left a session's box and are not known to be anywhere else yet: those of a prompt with pictures, which the
// browser cannot keep to send it again by itself, and of one being set aside. The browser keeps the words until that is
// known, under a lock of the page that is at it. Another tab leaves them to it; once that page is gone, the next one that
// shows the box has them in it again.
import { isRecord, text } from '../model/narrow.js';
import { recall, remember } from './remembered.js';

/** @typedef {{ id: string, text: string }} Words */

/**
 * @param {string} session
 * @param {import('./outbox.js').Locks} locks
 */
export function createLeaving(session, locks) {
  const key = `viewer.leaving.${session}`;
  /** @param {string} id */
  const lockOf = (id) => `${key}.${id}`;
  const read = () => parseWords(recall(key));
  /** @param {readonly Words[]} next */
  const write = (next) => void remember(key, next.length === 0 ? '' : JSON.stringify(next));
  /** The ids of those that this page is at. @type {Set<string>} */
  const ours = new Set();
  /** @param {string} id */
  const letGo = (id) => {
    ours.delete(id);
    write(read().filter((one) => one.id !== id));
  };

  return {
    /**
     * Words kept while something is done with them, until it is over: by then they are somewhere else, or in the box again.
     * @param {Words} words
     * @param {Promise<void>} doing
     */
    during({ id, text: words }, doing) {
      ours.add(id);
      // the lock is asked for before another tab can see them
      const isOver = locks.inTurn(lockOf(id), () => doing.finally(() => letGo(id)));
      write([...read(), { id, text: words }]);
      return isOver;
    },
    /** Whether they are kept still: the reader may have taken them back. @param {string} id */
    has: (id) => ours.has(id),
    letGo,
    /** Those that a page gone by now was at, the last of them first. @param {(words: string) => void} into */
    async takeLeft(into) {
      for (const { id, text: words } of read().toReversed()) {
        if (ours.has(id)) continue;
        await locks.ifFree(lockOf(id), async () => {
          // another tab may have taken them by now
          if (!read().some((one) => one.id === id)) return;
          // there first: the page may be closed in between
          into(words);
          letGo(id);
        });
      }
    },
  };
}

/** @param {string} kept @returns {readonly Words[]} */
function parseWords(kept) {
  try {
    /** @type {unknown} */
    const stored = JSON.parse(kept);
    return Array.isArray(stored) ? stored.filter(isWords) : [];
  } catch {
    return []; // nothing is kept
  }
}

/** @param {unknown} one @returns {one is Words} */
const isWords = (one) => isRecord(one) && text(one.id) !== undefined && text(one.text) !== undefined;
