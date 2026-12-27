// @ts-check
// A session's desk as the viewer tells it (server/desks.js): the notes and files pinned for a piece of work, in a file in
// a folder worked in — the one the session is at, and the others it can take up.
import { isRecord, text } from './narrow.js';

/**
 * @typedef {object} DeskRef
 * @property {string} path - its file
 * @property {string} name
 * @property {string} folder - the one it is of
 * @property {string} [trouble] - why it cannot be read, in the words of the viewer's log, which name the file. Its name is
 *   that of the file then
 *
 * @typedef {{ current: DeskRef | undefined, was?: readonly string[], offered: readonly DeskRef[] }} DeskState — current: none
 *   before the first note or file pinned makes one; was: the files where that was before it was moved
 * @typedef {'no-desk' | 'no-folder' | 'exists' | 'not-found' | 'not-a-folder' | 'not-absolute' | 'viewer-failed' | 'failed'} DeskRefusal
 * @typedef {{ action: 'choose', path: string } | { action: 'create', name: string } | { action: 'move', path: string | undefined, folder: string }} DeskChange
 *   — path: the file of the desk taken up, or of the one that is moved, as the page shows it
 */

/** Why a desk was not taken up, made or moved, as the page tells it. */
/** @type {Readonly<Record<DeskRefusal, string>>} */
export const deskRefusals = {
  'no-desk': 'That desk is gone.',
  'no-folder': 'The folder this session started in is not known: no desk can be made for it.',
  exists: 'That folder has a desk of this name already.',
  'not-found': 'There is no such folder.',
  'not-a-folder': 'That is a file, not a folder.',
  'not-absolute': 'Give the whole path of the folder, from its drive or from ~.',
  'viewer-failed': 'The viewer could not do it: its log says why.',
  failed: 'The viewer did not answer.',
};

/** Whether an answer is the /api/desk reply. @param {unknown} json */
export const isDeskState = (json) => isRecord(json) && Array.isArray(json.offered);

/**
 * The /api/desk reply; a desk of another shape is none, and left out of those offered.
 * @param {unknown} json
 * @returns {DeskState}
 */
export function parseDeskState(json) {
  if (!isRecord(json)) return { current: undefined, offered: [] };
  const offered = Array.isArray(json.offered) ? json.offered.map(refOf).filter((ref) => ref !== undefined) : [];
  return { current: refOf(json.current), ...(Array.isArray(json.was) ? { was: deskWas(json) } : {}), offered };
}

/**
 * Why the viewer did not change the desk; a reason the page does not know of is the viewer not answering as it should.
 * @param {string} error — its word for it
 * @returns {DeskRefusal}
 */
export function deskRefusalOf(error) {
  return refusalKinds.find((kind) => kind === error) ?? 'failed';
}

/**
 * The file of the desk that a session is at, by what the viewer answers of what is on it. It is told, too, of a desk that
 * cannot be read or changed. None: the session has no desk, or the answer is not the viewer's.
 * @param {unknown} answer
 */
export const deskIn = (answer) => (isRecord(answer) ? text(answer.desk) : undefined);

/**
 * The files where the desk that an answer tells of was before it was moved: a page may know it by one of them.
 * @param {unknown} answer
 * @returns {readonly string[]}
 */
export const deskWas = (answer) => (isRecord(answer) && Array.isArray(answer.was) ? answer.was.filter((path) => typeof path === 'string') : []);

/** Where something is that was changed at a desk which its session has left, for whoever looks for it. @param {string} desk */
export const onDeskLeft = (desk) => `is on the desk “${desk.split(/[\\/]/).at(-1)?.replace(/\.json$/i, '')}”, which this session has left.`;

/** @type {readonly DeskRefusal[]} */
const refusalKinds = ['no-desk', 'no-folder', 'exists', 'not-found', 'not-a-folder', 'not-absolute', 'viewer-failed', 'failed'];

/** @param {unknown} value @returns {DeskRef | undefined} */
function refOf(value) {
  if (!isRecord(value)) return undefined;
  const path = text(value.path);
  const name = text(value.name);
  const folder = text(value.folder);
  const trouble = text(value.trouble);
  if (path === undefined || name === undefined || folder === undefined) return undefined;
  return trouble === undefined ? { path, name, folder } : { path, name, folder, trouble };
}
