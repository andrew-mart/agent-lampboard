// @ts-check
// What a page tells the viewer under an id of its own — a prompt, a change of what the viewer keeps — done once: told again
// under it — its answer lost on the way while the page was out of reach, or two tabs telling what one kept waiting — it has
// the outcome it had, and one being done is waited for. What was refused is let go: nothing was done, so it may be told
// again. The latest are kept.

/**
 * @template {{ ok: boolean }} Outcome
 * @typedef {{ once: (session: string, id: string, act: () => Promise<Outcome>) => Promise<Outcome> }} ToldOnce
 */

/**
 * @template {{ ok: boolean }} Outcome
 * @param {number} [limit] - how many are kept, the oldest let go past it
 * @returns {ToldOnce<Outcome>}
 */
export function createToldOnce(limit = 500) {
  /** @type {Map<string, Promise<Outcome>>} */
  const kept = new Map();
  /** @param {string} key */
  const letGo = (key) => void kept.delete(key);
  return {
    once(session, id, act) {
      const key = `${session}\n${id}`;
      const known = kept.get(key);
      if (known !== undefined) return known;
      const doing = act().then(
        (outcome) => {
          if (!outcome.ok) letGo(key);
          return outcome;
        },
        (error) => {
          letGo(key);
          throw error;
        },
      );
      kept.set(key, doing);
      for (const old of kept.keys()) {
        if (kept.size <= limit) break;
        letGo(old);
      }
      return doing;
    },
  };
}
