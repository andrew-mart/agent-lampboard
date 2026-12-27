// @ts-check
// An address of the page, which is the hash alone: #/<a session's id>, its feed; #/pane/<the id of a pane of herdr's>, its terminal; any
// other, the list of the sessions. The viewer gives the page one as well, for what it has opened in herdr (herdr-commands.js: NewTab).
import { isPaneId, isSessionId } from './ids.js';

/** @typedef {import('./herdr.js').Opened} Opened */

/** @param {string} id */
export const sessionAddress = (id) => `#/${id}`;

/** @param {string} id */
export const paneAddress = (id) => `#/pane/${id}`;

/** @param {Opened} opened */
export const addressOf = ({ kind, id }) => (kind === 'session' ? sessionAddress(id) : paneAddress(id));

/**
 * What an address opens.
 * @param {string} hash — location.hash
 * @returns {Opened | undefined} — none: the list
 */
export function openedAt(hash) {
  const pane = /^#\/pane\/(.+)$/.exec(hash)?.[1];
  if (isPaneId(pane)) return { kind: 'pane', id: pane };
  const session = /^#\/(.+)$/.exec(hash)?.[1];
  return isSessionId(session) ? { kind: 'session', id: session } : undefined;
}
