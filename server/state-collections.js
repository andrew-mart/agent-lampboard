// @ts-check
// Values by their keys, and a set of ids. Each is kept in a file of its own (state-file.js).
import { recordOf } from '../public/model/narrow.js';
import { createStateFile } from './state-file.js';

/**
 * Keeps values by their keys, of a pane or a session, in the order they were set. A value set again goes last.
 * @template Value
 * @param {string} file
 * @param {object} kind
 * @param {string} kind.what - names the values, for the log and the errors
 * @param {(value: unknown) => Value | undefined} kind.valueOf - finds a value in what the file holds for a key; it tells
 *   undefined for what is none, and that is left out
 * @param {number} [kind.limit] - is how many are kept; the ones set earliest go
 * @param {boolean} kind.startsOver - is told in state-file.js
 */
export function createStateMap(file, { what, valueOf, limit = Infinity, startsOver }) {
  /** @type {import('./state-file.js').StateFile<Readonly<Record<string, Value>>>} */
  const values = createStateFile(file, { what, empty: {}, parse: (json) => recordOf(json, valueOf), startsOver });
  return {
    all: values.tryRead,
    /** @param {string} key */
    get: async (key) => (await values.tryRead())[key],
    /**
     * @param {string} key
     * @param {Value | undefined} value — undefined takes the key's value away
     */
    async set(key, value) {
      await values.change(({ [key]: _before, ...others }) => {
        if (value === undefined) return others;
        const all = Object.entries({ ...others, [key]: value });
        return Object.fromEntries(all.slice(-limit));
      });
    },
    async clear() {
      await values.change(() => ({}));
    },
  };
}

/**
 * Keeps ids, of workspaces or tabs. Each is in the set or not.
 * @param {string} file
 * @param {{ what: string, startsOver: boolean }} kind — is told at createStateMap
 */
export function createStateSet(file, { what, startsOver }) {
  const ids = createStateFile(file, { what, empty: [], parse: idsIn, startsOver });
  return {
    /** @returns {Promise<ReadonlySet<string>>} */
    all: async () => new Set(await ids.tryRead()),
    /** @param {string} id */
    async add(id) {
      await ids.change((kept) => (kept.includes(id) ? kept : [...kept, id]));
    },
    /** @param {string} id */
    async delete(id) {
      await ids.change((kept) => kept.filter((one) => one !== id));
    },
  };
}

/**
 * @param {unknown} json
 * @returns {readonly string[] | undefined}
 */
function idsIn(json) {
  return Array.isArray(json) ? json.filter((id) => typeof id === 'string') : undefined;
}
