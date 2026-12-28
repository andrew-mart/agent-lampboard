// @ts-check
// A list for each session: its bookmarks, the checks on its messages, the prompts set aside for later, the files pinned
// beside it. Each kind has one file of its own (state-file.js), which holds { "<session id>": [item, …] }.
import { isRecord } from '../public/model/narrow.js';
import { createStateFile } from './state-file.js';

/**
 * @template Item, Change
 * @param {string} file
 * @param {object} kind
 * @param {string} kind.what - names the lists, for the log and the errors
 * @param {(stored: unknown) => readonly Item[]} kind.parse - finds a session's list in what the file holds for it, which
 *   is undefined when there is none
 * @param {(list: readonly Item[], change: Change) => readonly Item[]} kind.apply - makes a change to a list
 * @param {string} [kind.prefix] - goes ahead of a session's id in the file
 * @param {boolean} kind.startsOver - is told in state-file.js
 */
export function createSessionLists(file, { what, parse, apply, prefix = '', startsOver }) {
  /** @type {import('./state-file.js').StateFile<Readonly<Record<string, unknown>>>} */
  const lists = createStateFile(file, { what, empty: {}, parse: (json) => (isRecord(json) ? json : undefined), startsOver });
  return {
    /** @param {string} sessionId */
    list: async (sessionId) => parse((await lists.read())[prefix + sessionId]),
    /**
     * @param {string} sessionId
     * @param {Change} change
     * @returns {Promise<readonly Item[]>} — the session's list after it
     */
    async change(sessionId, change) {
      const key = prefix + sessionId;
      const changed = await lists.change(({ [key]: list, ...others }) => {
        const items = apply(parse(list), change);
        return items.length === 0 ? others : { ...others, [key]: items };
      });
      return parse(changed[key]);
    },
  };
}
