// @ts-check
// A file or folder opened by its path, in one of the folders the viewer was given for that (--browse). The /api/browse
// contract, shared with the server (browse.js there).
import { fileRefFromHref } from './file-ref.js';
import { isRecord, text } from './narrow.js';
import { pathTyped } from './pins.js';
import { holdsPath } from './paths.js';
import { parseFolderListing } from './project.js';

/**
 * @typedef {'not-absolute' | 'outside' | 'not-found' | 'no-access' | 'computer-away'} BrowseRefusal — outside: in none of
 *   the folders given, by its path or by where a link in it leads; not-found: neither a file nor a folder there; no-access:
 *   the viewer may not read it; computer-away: it is on another computer (computers.js), and that one does not answer
 * @typedef {{ ok: true, kind: 'file', path: string } | { ok: true, kind: 'folder', path: string, entries: import('./project.js').FolderEntry[], more: boolean } | { ok: false, error: BrowseRefusal }} Browsed
 *   — path: whole, as the viewer's computer writes it; more: the folder holds more than came
 */

/** @type {readonly BrowseRefusal[]} */
const refusals = ['not-absolute', 'outside', 'not-found', 'no-access', 'computer-away'];

/**
 * The /api/browse reply; an entry of a folder that cannot be read is left out, a reply of another shape is none.
 * @param {unknown} json
 * @returns {Browsed | undefined}
 */
export function parseBrowsed(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === false) {
    const error = refusals.find((one) => one === json.error);
    return error === undefined ? undefined : { ok: false, error };
  }
  if (json.kind === 'folder') {
    const listing = parseFolderListing(json);
    return listing?.ok === true ? { ok: true, kind: 'folder', path: listing.path, entries: listing.entries, more: listing.more } : undefined;
  }
  const path = text(json.path);
  return json.ok === true && json.kind === 'file' && path !== undefined ? { ok: true, kind: 'file', path } : undefined;
}

/**
 * What is at a path, as the project's tree takes a folder it lists.
 * @param {Browsed | undefined} browsed — none when the viewer did not answer
 * @returns {import('./project.js').FolderListing | undefined}
 */
export function asListing(browsed) {
  if (browsed === undefined || !browsed.ok) return browsed;
  return browsed.kind === 'folder' ? { ok: true, path: browsed.path, entries: browsed.entries, more: browsed.more } : { ok: false, error: 'not-a-folder' };
}

/**
 * A path as it was copied — in quotes, as Explorer copies one, or in a code span's; with its line after it, as answers
 * give one; as a file:/// address — and the lines to show in the file there.
 * @param {string} typed
 * @returns {{ path: string, line: number | undefined, endLine: number | undefined } | undefined} — none for nothing typed
 */
export function pathAsked(typed) {
  const bare = typed.trim().replace(/^(["'`])(.*)\1$/, '$2').trim();
  if (bare === '') return undefined;
  const [, path = bare, line, endLine] = /^(.*?[^:]):(\d+)(?:-(\d+)|:\d+)?$/.exec(bare) ?? [];
  return fileRefFromHref(bare) ?? { path, line: lineOf(line), endLine: lineOf(endLine) };
}

/**
 * @param {string | undefined} digits
 * @returns {number | undefined}
 */
function lineOf(digits) {
  return digits === undefined ? undefined : Number(digits);
}

/**
 * What a path being typed may go on to: in one of the folders given, what is on the disk where it is typed; until it is in
 * one, those of them that go on from it.
 * @param {string} typed
 * @param {readonly string[]} given — the folders, their whole paths
 * @returns {{ kind: 'given', offers: import('./pins.js').PathOffer[] } | { kind: 'disk', where: import('./pins.js').PathTyped }}
 */
export function offersFrom(typed, given) {
  const path = pathAsked(typed)?.path ?? '';
  const where = pathTyped(path);
  if (where !== undefined && mayBeIn(given, where.folder)) return { kind: 'disk', where };
  return { kind: 'given', offers: given.map(folderOffer).filter((offer) => folded(offer.path).startsWith(folded(path))) };
}

/**
 * The folder over the one a path being typed is in; over one of those given, nothing: the choice of them again.
 * @param {string} typed
 * @param {readonly string[]} given
 * @returns {string} — ending with its slash
 */
export function folderOver(typed, given) {
  const folder = pathTyped(pathAsked(typed)?.path ?? '')?.folder ?? '';
  const over = folder.replace(/[^\\/]+[\\/]+$/, '');
  return mayBeIn(given, over) ? over : '';
}

/**
 * Whether a folder typed may be in one of those given. One from the home folder may: where that is, the viewer alone
 * knows.
 * @param {readonly string[]} given
 * @param {string} typed
 */
function mayBeIn(given, typed) {
  return typed.startsWith('~') || given.some((folder) => holdsPath(folder, typed));
}

/**
 * @param {string} folder — given, by its whole path
 * @returns {import('./pins.js').PathOffer}
 */
function folderOffer(folder) {
  const slash = folder.includes('\\') ? '\\' : '/';
  return { path: folder.endsWith(slash) ? folder : `${folder}${slash}`, name: folder, kind: 'folder' };
}

/**
 * A path as one typed is held against it: whichever way its slashes lean, in any case.
 * @param {string} path
 */
function folded(path) {
  return path.replaceAll('\\', '/').toLowerCase();
}
