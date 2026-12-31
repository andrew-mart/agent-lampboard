// @ts-check
// What is kept of the names of the sessions (naming.js), and of those that herdr's tabs were given by them: read here as they come
// from their files.
import { count, isRecord, text } from '../public/model/narrow.js';

/**
 * @typedef {object} SessionName
 * @property {string} name
 * @property {'viewer' | 'user'} by — user: it is that of its herdr tab, which its user named
 *
 * @typedef {{ namelessUpTo: number }} Nameless — the model found nothing to name a session by in what was written up to then, ms
 * @typedef {SessionName | Nameless} KeptName
 *
 * @typedef {{ name: string, session: string, pane: string }} TabName — the name that the viewer gave a tab, and the session in one of
 *   its panes that it is of
 */

/** @param {unknown} json @returns {KeptName | undefined} */
export function keptNameOf(json) {
  if (!isRecord(json)) return undefined;
  const [name, namelessUpTo] = [text(json.name), count(json.namelessUpTo)];
  if (name !== undefined) return { name, by: json.by === 'user' ? 'user' : 'viewer' };
  return namelessUpTo === undefined ? undefined : { namelessUpTo };
}

/** @param {unknown} json @returns {TabName | undefined} */
export function tabNameOf(json) {
  if (!isRecord(json)) return undefined;
  const [name, session, pane] = [text(json.name), text(json.session), text(json.pane)];
  return name === undefined || session === undefined || pane === undefined ? undefined : { name, session, pane };
}

/**
 * The names there are, by the sessions' ids.
 * @param {Readonly<Record<string, KeptName>>} kept
 * @returns {Record<string, string>}
 */
export function namesIn(kept) {
  return Object.fromEntries(Object.entries(kept).flatMap(([session, one]) => ('name' in one ? [[session, one.name]] : [])));
}
