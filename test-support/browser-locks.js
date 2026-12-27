// The locks a browser has for its pages, navigator.locks, as much of them as the page asks for. jsdom has none, nor has Node
// before 24; there one is given within the call that asks for it, in a browser never before the page is done with what it is at.

/**
 * What is done under a lock.
 * @template T
 * @typedef {(lock: { name: string } | null) => Promise<T>} Work — null: another one holds it
 */

const aTurn = () => new Promise((done) => setImmediate(done));

/** Those of one browser: a name is held by one at a time, by the others who ask for it after it in turn. */
export function createBrowserLocks() {
  /** For each name held, the last to ask for it: that it has let go. @type {Map<string, Promise<unknown>>} */
  const last = new Map();
  return {
    /**
     * @template T
     * @param {string} name
     * @param {[Work<T>] | [{ ifAvailable: true }, Work<T>]} asked — ifAvailable: not waited for
     * @returns {Promise<T>}
     */
    async request(name, ...asked) {
      const work = asked.length === 1 ? asked[0] : asked[1];
      const before = last.get(name);
      if (asked.length === 2 && before !== undefined) {
        await aTurn();
        return work(null);
      }
      const doing = Promise.all([aTurn(), before]).then(() => work({ name }));
      const isOver = doing.catch(() => undefined);
      last.set(name, isOver);
      try {
        return await doing;
      } finally {
        if (last.get(name) === isOver) last.delete(name);
      }
    },
  };
}
