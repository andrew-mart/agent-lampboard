// @ts-check
// A session's project in the file panel: a folder's folders and files, the project's text searched, its files downloaded
// and uploaded. The /api/dir, /api/search and transfers' contract, shared with the server (project.js, transfer.js there).
import { count, isRecord, text } from './narrow.js';

/**
 * @typedef {{ text: string, mode: 'text' | 'regex', caseSensitive: boolean, wholeWord: boolean }} SearchQuery
 * @typedef {{ name: string, kind: 'folder' | 'file' }} FolderEntry
 * @typedef {{ path: string, line: number, column: number, text: string }} Match — path: the file's whole; line, column:
 *   from 1; text: the line's
 * @typedef {'not-absolute' | 'not-found' | 'not-a-folder'} FolderRefusal
 * @typedef {'name' | 'modified'} FolderOrder — how a folder's folders, then its files, are listed: by name, as a person
 *   sorts them, or by date modified, the latest first
 * @typedef {{ ok: true, path: string, entries: FolderEntry[], more: boolean } | { ok: false, error: FolderRefusal | import('./browse.js').BrowseRefusal }} FolderListing
 *   — more: the folder holds more than came; the last refusals are of a folder opened by its path
 * @typedef {{ ok: true } | { ok: false, error: 'exists', name: string } | { ok: false, error: 'too-large' | 'bad-name' | 'failed' }} UploadOutcome
 *   — a file uploaded into a folder: exists — one by its name is there, kept, name: the one it is there by, which may
 *   differ in case; failed — anything else the viewer did not do
 * @typedef {{ ok: true, root: string, matches: Match[], more: boolean } | { ok: false, error: FolderRefusal | 'bad-pattern' | 'no-git' }} SearchFound
 *   — more: the search stopped at its limit
 */

/** Folders of what is installed or built: holding very many, opened seldom, made anew by a build. */
export const builtFolders = new Set(['node_modules', 'bower_components', '.venv', 'venv', '__pycache__', 'obj', 'target', 'dist', 'build', '.next', '.gradle', '.idea', '.vs', 'coverage']);

/**
 * How a folder is asked to be listed: by date modified, or else by name.
 * @param {unknown} value — /api/dir's order
 * @returns {FolderOrder}
 */
export function folderOrderOf(value) {
  return value === 'modified' ? 'modified' : 'name';
}

/**
 * The /api/dir reply; an entry that cannot be read is left out, a reply of another shape is none.
 * @param {unknown} json
 * @returns {FolderListing | undefined}
 */
export function parseFolderListing(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === false) return isFolderRefusal(json.error) ? { ok: false, error: json.error } : undefined;
  const path = text(json.path);
  if (json.ok !== true || path === undefined || !Array.isArray(json.entries)) return undefined;
  const entries = json.entries.flatMap((entry) => {
    const name = isRecord(entry) ? text(entry.name) : undefined;
    const kind = isRecord(entry) ? kindOf(entry.kind) : undefined;
    return name === undefined || kind === undefined ? [] : [{ name, kind }];
  });
  return { ok: true, path, entries, more: json.more === true };
}

/**
 * The /api/search reply; a match that cannot be read is left out, a reply of another shape is none.
 * @param {unknown} json
 * @returns {SearchFound | undefined}
 */
export function parseSearchFound(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === false) return isFolderRefusal(json.error) || json.error === 'bad-pattern' || json.error === 'no-git' ? { ok: false, error: json.error } : undefined;
  const root = text(json.root);
  if (json.ok !== true || root === undefined || !Array.isArray(json.matches)) return undefined;
  return { ok: true, root, matches: parseMatches(json.matches), more: json.more === true };
}

/**
 * Lines found in files, as the viewer gives them; one that cannot be read is left out.
 * @param {unknown} matches
 * @returns {Match[]}
 */
export function parseMatches(matches) {
  if (!Array.isArray(matches)) return [];
  return matches.flatMap((match) => {
    if (!isRecord(match)) return [];
    const path = text(match.path);
    const line = count(match.line);
    const column = count(match.column);
    const said = text(match.text);
    return path === undefined || line === undefined || column === undefined || said === undefined ? [] : [{ path, line, column, text: said }];
  });
}

/**
 * The /api/file/upload reply; any refusal the panel does not tell apart, and a reply of another shape, is a failure.
 * @param {unknown} json
 * @returns {UploadOutcome}
 */
export function parseUploadOutcome(json) {
  if (!isRecord(json)) return { ok: false, error: 'failed' };
  if (json.ok === true) return { ok: true };
  const there = text(json.name);
  if (json.ok === false && json.error === 'exists' && there !== undefined) return { ok: false, error: 'exists', name: there };
  return json.ok === false && (json.error === 'too-large' || json.error === 'bad-name') ? { ok: false, error: json.error } : { ok: false, error: 'failed' };
}

/**
 * @param {unknown} value
 * @returns {value is FolderRefusal}
 */
function isFolderRefusal(value) {
  return value === 'not-absolute' || value === 'not-found' || value === 'not-a-folder';
}

/**
 * @param {unknown} value
 * @returns {FolderEntry['kind'] | undefined}
 */
function kindOf(value) {
  return value === 'folder' || value === 'file' ? value : undefined;
}

/**
 * A path to compare: one kind of slashes, none at the end, a Windows drive's in one case.
 * @param {string} path
 */
function plain(path) {
  const slashed = path.replaceAll('\\', '/').replace(/\/+$/, '');
  return /^[A-Za-z]:(?:\/|$)/.test(slashed) ? slashed.toLowerCase() : slashed;
}

/**
 * @param {string} one
 * @param {string} other
 * @returns {boolean} — whether both lead to one file, whichever slashes and case they are written with
 */
export function samePath(one, other) {
  return plain(one) === plain(other);
}

/**
 * @param {string} folder
 * @param {string} path
 * @returns {boolean} — whether the path is in the folder, at any depth, or is the folder itself
 */
export function holdsPath(folder, path) {
  return `${plain(path)}/`.startsWith(`${plain(folder)}/`);
}

/**
 * A path from the folder that holds it; whole, if that one does not.
 * @param {string} folder
 * @param {string} path — its slashes may lean otherwise than the folder's
 * @returns {string}
 */
export function pathFrom(folder, path) {
  return holdsPath(folder, path) ? path.slice(folder.length).replace(/^[\\/]/, '') : path;
}

/**
 * The project a file is searched in: the open session's folder when the file is in it, else the file's own folder.
 * @param {string} path — the file's, either kind of slashes
 * @param {string | undefined} folder — the open session's, none while no session is open
 * @returns {string}
 */
export function projectOfFile(path, folder) {
  if (folder !== undefined && holdsPath(folder, path)) return folder;
  return path.replace(/[\\/][^\\/]*$/, '');
}

/**
 * @typedef {{ line: number, spec: string, path: string | undefined }} FileImport — path: the file it leads to, none for
 *   a package or a file not there
 * @typedef {{ path: string, line: number, text: string }} FileImporter
 * @typedef {{ ok: true, imports: FileImport[], importedBy: FileImporter[], more: boolean } | { ok: false, error: 'not-absolute' | 'not-found' | 'too-large' | 'not-a-folder' }} FileLinks
 *   — the /api/links reply: what a file imports and what imports it; more: the search for its importers stopped short
 */

/**
 * The /api/links reply; a link that cannot be read is left out, a reply of another shape is none.
 * @param {unknown} json
 * @returns {FileLinks | undefined}
 */
export function parseFileLinks(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === false) return isFolderRefusal(json.error) || json.error === 'too-large' ? { ok: false, error: json.error } : undefined;
  if (json.ok !== true || !Array.isArray(json.imports) || !Array.isArray(json.importedBy)) return undefined;
  const imports = json.imports.flatMap((link) => {
    const line = isRecord(link) ? count(link.line) : undefined;
    const spec = isRecord(link) ? text(link.spec) : undefined;
    return line === undefined || spec === undefined || !isRecord(link) ? [] : [{ line, spec, path: text(link.path) }];
  });
  const importedBy = json.importedBy.flatMap((link) => {
    const path = isRecord(link) ? text(link.path) : undefined;
    const line = isRecord(link) ? count(link.line) : undefined;
    const said = isRecord(link) ? text(link.text) : undefined;
    return path === undefined || line === undefined || said === undefined ? [] : [{ path, line, text: said }];
  });
  return { ok: true, imports, importedBy, more: json.more === true };
}
