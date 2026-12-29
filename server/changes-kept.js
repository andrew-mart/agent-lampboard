// @ts-check
// What the viewer keeps of the changes of branches (branch-changes.js): which of them were viewed, and the parents chosen by hand.
import { text } from '../public/model/narrow.js';
import { createStateMap } from './state-collections.js';
import { createStateFile } from './state-file.js';

/**
 * The marks of the changes viewed. A mark names one change of one file, and no other has it, in any repository: once the file is
 * changed again it is another, and to be viewed anew.
 * @param {string} file
 * @param {{ limit: number, startsOver: boolean }} how — limit: how many are kept; the ones viewed earliest go; startsOver: is told in
 *   state-file.js
 */
export function createViewedChanges(file, { limit, startsOver }) {
  const kept = createStateFile(file, { what: 'changes viewed', empty: [], parse: marksIn, startsOver });
  return {
    /** @returns {Promise<ReadonlySet<string>>} */
    all: async () => new Set(await kept.tryRead()),
    /** @param {readonly string[]} marks @param {boolean} viewed */
    async mark(marks, viewed) {
      const told = new Set(marks);
      await kept.change((before) => {
        const others = before.filter((mark) => !told.has(mark));
        return viewed ? [...others, ...told].slice(-limit) : others;
      });
    },
  };
}

/**
 * The parents chosen for branches, each branch by its name in its repository.
 * @param {string} file
 * @param {{ limit: number, startsOver: boolean }} how
 */
export function createBranchParents(file, { limit, startsOver }) {
  const parents = createStateMap(file, { what: 'parents of branches', valueOf: text, limit, startsOver });
  /** @param {string} repository @param {string} branch */
  const keyOf = (repository, branch) => `${repository}\n${branch}`;
  return {
    /** @param {string} repository @returns {Promise<ReadonlyMap<string, string>>} — by the branches */
    async of(repository) {
      const start = keyOf(repository, '');
      return new Map(Object.entries(await parents.all()).flatMap(([key, parent]) => (key.startsWith(start) ? [[key.slice(start.length), parent]] : [])));
    },
    /** @param {string} repository @param {string} branch @param {string | undefined} parent — none: the branch finds it by itself */
    choose: (repository, branch, parent) => parents.set(keyOf(repository, branch), parent),
  };
}

/** @param {unknown} json @returns {readonly string[] | undefined} */
function marksIn(json) {
  return Array.isArray(json) ? json.filter((mark) => typeof mark === 'string') : undefined;
}
