// @ts-check
// The short names of the sessions, as the viewer tells them (server/api/session-names.js): a word or two that its model made up of what
// a session is about, or that its user gave its herdr tab.
import { isRecord, recordOf, text } from './narrow.js';

/**
 * @typedef {object} SessionNames
 * @property {boolean} isOffered — whether the viewer makes up names: another one can be asked for
 * @property {ReadonlyMap<string, string>} of — by the sessions' ids
 */

/** @type {SessionNames} */
export const noNames = { isOffered: false, of: new Map() };

/** @param {unknown} json — the /api/session-names reply @returns {SessionNames} */
export function parseSessionNames(json) {
  if (!isRecord(json)) return noNames;
  return { isOffered: json.isOffered === true, of: new Map(Object.entries(recordOf(json.names, text) ?? {})) };
}
