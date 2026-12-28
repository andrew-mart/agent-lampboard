// @ts-check
// What a page tells the viewer under an id of its own, a prompt or a change of what the viewer keeps, is done once. It may be
// told again: its answer was lost on the way, or two tabs tell what one of them had kept waiting. Then it has the outcome it
// had, and one that is being done is waited for. What was refused is let go: nothing was done, so it may be told again.
//
// The ids of what was done are kept in a file, for a page may come back after days, and the viewer is started anew with every
// update. An id is written down once the thing is done and not before: what a viewer was killed in the middle of is rather done
// twice than never. In trouble with the file a thing is done all the same, and its id is known as long as the viewer runs.
import { recordOf } from '../public/model/narrow.js';
import { createStateFile } from './state-file.js';

/**
 * @template {{ ok: boolean }} Outcome
 * @typedef {{ once: (session: string, id: string, act: () => Promise<Outcome>) => Promise<Outcome> }} ToldOnce
 */

/**
 * @template {{ ok: boolean }} Outcome — plain JSON
 * @param {string} file
 * @param {object} kind
 * @param {string} kind.what - names what is told, for the log
 * @param {(value: unknown) => Outcome | undefined} kind.outcomeOf - finds the outcome in what the file holds for an id
 * @param {number} kind.limit - is how many are kept, the latest
 * @param {boolean} kind.startsOver - is told in state-file.js
 * @returns {ToldOnce<Outcome>}
 */
export function createToldOnce(file, { what, outcomeOf, limit, startsOver }) {
  /** @type {import('./state-file.js').StateFile<Readonly<Record<string, Outcome>>>} */
  const written = createStateFile(file, { what, empty: {}, parse: (json) => recordOf(json, outcomeOf), startsOver });
  /** What is being done, and what was done and could not be written down. @type {Map<string, Promise<Outcome>>} */
  const held = new Map();

  /** @param {string} key @param {() => Promise<Outcome>} act */
  const doOnce = async (key, act) => {
    let isHeldOn = false;
    try {
      const { [key]: before } = await written.tryRead();
      if (before !== undefined) return before;
      const outcome = await act();
      if (outcome.ok) {
        const all = await written.tryChange((others) => Object.fromEntries(Object.entries({ ...others, [key]: outcome }).slice(-limit)));
        isHeldOn = all === undefined;
      }
      return outcome;
    } finally {
      if (!isHeldOn) held.delete(key);
    }
  };

  return {
    once(session, id, act) {
      const key = `${session} ${id}`;
      const doing = held.get(key) ?? doOnce(key, act);
      held.set(key, doing);
      return doing;
    },
  };
}
