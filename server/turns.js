// @ts-check

/**
 * Makes a queue for work that is to be done one piece after another. A piece begins once the one before it is done, or has
 * failed.
 * @returns {<Done>(work: () => Promise<Done>) => Promise<Done>}
 */
export function createTurns() {
  /** @type {Promise<unknown>} */
  let last = Promise.resolve();
  return (work) => {
    const done = last.then(work);
    last = done.catch(() => undefined); // whoever asked for the work is told
    return done;
  };
}
