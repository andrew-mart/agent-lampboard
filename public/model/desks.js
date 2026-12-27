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
 * @typedef {{ current: DeskRef | undefined, offered: readonly DeskRef[] }} DeskState — current: none before the first
 *   note or file pinned makes one
 * @typedef {'no-desk' | 'no-folder' | 'exists' | 'not-found' | 'not-a-folder' | 'not-absolute' | 'unsaved' | 'viewer-failed' | 'failed'} DeskRefusal
 *   — unsaved: what was changed at the desk the session is at waits to be saved there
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
  unsaved: 'What was changed at this desk is not saved yet. Try again once it is.',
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
  return { current: refOf(json.current), offered: Array.isArray(json.offered) ? json.offered.flatMap((one) => { const ref = refOf(one); return ref === undefined ? [] : [ref]; }) : [] };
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
 * Whether what was changed at a desk is among what is told of a desk by now: its session may have left it since.
 * @param {string | undefined} madeAt — the desk's file; undefined: there was none yet, or it was not told, and the viewer makes
 *   the change at whichever the session is at
 * @param {string | undefined} told — that of the one told of now
 */
export const isAtDesk = (madeAt, told) => madeAt === undefined || madeAt === told;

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
