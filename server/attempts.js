// @ts-check
// The viewer puts together what several agents keep, in thousands of files. It asks for that piece by piece, and a piece that
// cannot be had, whatever the reason, is missing by itself: nothing of the others goes with it.

/**
 * Gives a way to ask for a piece. A page asks for the same again and again, so the log tells of a piece that cannot be had once,
 * until it can be had again.
 */
export function createAttempts() {
  /** The troubles that the log was told of and that last. @type {Set<string>} */
  const lasting = new Set();

  /**
   * @template T
   * @param {string} trouble What the log says when it fails.
   * @param {() => Promise<T>} ask
   * @param {T} otherwise What is given when it fails.
   * @returns {Promise<T>}
   */
  return async function attempt(trouble, ask, otherwise) {
    try {
      const told = await ask();
      lasting.delete(trouble);
      return told;
    } catch (error) {
      if (!lasting.has(trouble)) console.error(trouble, error);
      lasting.add(trouble);
      return otherwise;
    }
  };
}
