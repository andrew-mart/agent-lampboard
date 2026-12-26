// The clock of a page under test. It stands still: time goes by only as the test lets it, and the page's timers run then,
// each at its own time — what the page does a minute on costs a test nothing, and a slow machine fires nothing early.

/** When a page under test opens: the time its clock starts at. */
export const opensAt = Date.parse('2026-11-10T12:00:00Z');

/** How often a page draws, ms. */
const frameMs = 16;

/**
 * @typedef {{ at: number, every: number | undefined, run: () => void }} Timer — at: when it is due; every: again so long
 *   after, none for a timer that runs once
 */

export function createClock() {
  let now = opensAt;
  let lastId = 0;
  /** @type {Map<number, Timer>} */
  const timers = new Map();
  /** @param {() => void} run @param {number} ms @param {{ repeats: boolean }} how */
  const add = (run, ms, { repeats }) => {
    const delay = Math.max(0, Number(ms) || 0);
    lastId += 1;
    timers.set(lastId, { at: now + delay, every: repeats ? Math.max(1, delay) : undefined, run });
    return lastId;
  };
  /** @param {number} id */
  const clear = (id) => void timers.delete(id);
  /** @param {number} until @returns {[number, Timer] | undefined} — of timers due at the same time, the one set first */
  const nextDue = (until) => [...timers].filter(([, timer]) => timer.at <= until).sort(([, one], [, other]) => one.at - other.at)[0];

  return {
    now: () => now,
    /** The names a browser has for the time, going by this clock. */
    globals: {
      Date: new Proxy(Date, {
        construct: (target, given) => Reflect.construct(target, given.length === 0 ? [now] : given),
        get: (target, name) => (name === 'now' ? () => now : Reflect.get(target, name)),
      }),
      /** @param {(...given: unknown[]) => void} run @param {number} [ms] @param {unknown[]} given */
      setTimeout: (run, ms = 0, ...given) => add(() => run(...given), ms, { repeats: false }),
      /** @param {(...given: unknown[]) => void} run @param {number} [ms] @param {unknown[]} given */
      setInterval: (run, ms = 0, ...given) => add(() => run(...given), ms, { repeats: true }),
      /** @param {(at: number) => void} draw */
      requestAnimationFrame: (draw) => add(() => draw(now), frameMs, { repeats: false }),
      clearTimeout: clear,
      clearInterval: clear,
      cancelAnimationFrame: clear,
    },
    /**
     * Goes on to the next timer due by then and runs it.
     * @param {number} until
     * @returns {boolean} — whether there was one
     */
    runNext(until) {
      const due = nextDue(until);
      if (due === undefined) return false;
      const [id, timer] = due;
      now = Math.max(now, timer.at);
      if (timer.every === undefined) timers.delete(id);
      else timer.at = now + timer.every;
      timer.run();
      return true;
    },
    /** Goes on to a time, no timer due before it left. @param {number} time */
    goTo(time) {
      now = Math.max(now, time);
    },
    /** Lets go of every timer: the page that set them is gone. */
    stop: () => timers.clear(),
  };
}
