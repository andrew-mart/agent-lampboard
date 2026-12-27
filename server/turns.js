// @ts-check
import { setTimeout as delay } from 'node:timers/promises';

/**
 * Makes a queue for work that is to be done one piece after another. A piece begins once the one before it is done, or has
 * failed; one with patience for so many ms alone begins then all the same, and what is asked for later waits for it.
 * @returns {<Done>(work: () => Promise<Done>, patienceMs?: number) => Promise<Done>}
 */
export function createTurns() {
  /** @type {Promise<unknown>} */
  let last = Promise.resolve();
  return (work, patienceMs) => {
    const before = patienceMs === undefined ? last : Promise.race([last, delay(patienceMs, undefined, { ref: false })]);
    const done = before.then(work);
    // whoever asked for the work is told what came of it, and nothing of that is held here
    last = done.then(() => undefined, () => undefined);
    return done;
  };
}

/** @typedef {ReturnType<typeof createTurnsByPlace>} TurnsByPlace */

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
     * @param {() => Promise<Done>} work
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
