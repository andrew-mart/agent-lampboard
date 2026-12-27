// @ts-check
import { setTimeout as delay } from 'node:timers/promises';

/**
 * Makes a queue for work that is to be done one piece after another. A piece begins once the one before it is over: done, failed,
 * or given up. Work with patience for so many ms alone has all that is ahead of it told then to give up, by the signal each got.
 * @returns {<Done>(work: (signal: AbortSignal) => Promise<Done>, patienceMs?: number) => Promise<Done>}
 */
export function createTurns() {
  /** What tells each piece that is not over to give up. @type {Set<AbortController>} */
  const left = new Set();
  /** @type {Promise<unknown>} */
  let last = Promise.resolve();
  return (work, patienceMs) => {
    const ahead = [...left];
    const own = new AbortController();
    left.add(own);
    if (patienceMs !== undefined) void delay(patienceMs, undefined, { ref: false }).then(() => ahead.forEach((one) => one.abort()));
    const done = last.then(() => work(own.signal));
    // whoever asked for the work is told what came of it, and nothing of that is held here
    last = done.catch(() => undefined).then(() => void left.delete(own));
    return done;
  };
}

/** Such a queue for each place, whatever a place is named by. */
export function createTurnsByPlace() {
  /** The queues with work in them, and how much. @type {Map<string, { inTurn: ReturnType<typeof createTurns>, left: number }>} */
  const queues = new Map();
  /** How much work was asked for at a place, ever. @type {Map<string, number>} */
  const asked = new Map();
  /** @param {string} place */
  const askedAt = (place) => asked.get(place) ?? 0;
  return {
    /**
     * @template Done
     * @param {string} place
     * @param {(signal: AbortSignal) => Promise<Done>} work
     * @param {number} [patienceMs] - unless told it waits for as long as what was asked for before takes
     * @returns {Promise<Done>}
     */
    async take(place, work, patienceMs) {
      asked.set(place, askedAt(place) + 1);
      const queue = queues.get(place) ?? { inTurn: createTurns(), left: 0 };
      queues.set(place, queue);
      queue.left++;
      try {
        return await queue.inTurn(work, patienceMs);
      } finally {
        queue.left--;
        if (queue.left === 0) queues.delete(place);
      }
    },
    /** Whether work asked for there would begin at once. @param {string} place */
    isFree: (place) => !queues.has(place),
    /**
     * @param {string} place
     * @returns {() => boolean} — whether work has been under way there at any moment since
     */
    watch(place) {
      const underWay = queues.has(place);
      const before = askedAt(place);
      return () => underWay || askedAt(place) !== before;
    },
  };
}
