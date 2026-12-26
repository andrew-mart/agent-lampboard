// @ts-check
// A file or folder opened by its path, typed or pasted into the page: any in the folders the viewer was given for that
// (--browse), at any depth, and nothing outside them — no .. out, no link in them that leads out. A folder comes with what
// is in it, listed as the project's tree lists one. What a conversation links to opens apart from this, wherever it is.
import { open, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { wholePath } from './files.js';
import { listFolder } from './project.js';

/**
 * @typedef {import('../public/model/browse.js').Browsed} Browsed
 * @typedef {{ folders: readonly string[], look: (asked: string, order: import('../public/model/project.js').FolderOrder) => Promise<Browsed> }} Browse
 *   — folders: those given, their whole paths; look: what is at a path — absolute, or from the home folder (~/…)
 */

/**
 * @param {readonly string[]} given — the folders: absolute paths, or from the home folder (~/…)
 * @param {{ home: string, maxEntries: number, dates: import('./project.js').FolderDates }} options — how a folder is listed
 * @returns {Browse}
 */
export function createBrowse(given, { home, maxEntries, dates }) {
  const folders = given.map((folder) => resolve(wholePath(folder, home)));
  return {
    folders,
    async look(asked, order) {
      const whole = wholePath(asked, home);
      if (!isAbsolute(whole)) return { ok: false, error: 'not-absolute' };
      const path = resolve(whole);
      const isInside = await insideOf(folders);
      const lead = await leadOf(path);
      // with no telling where it leads, its path tells
      if (lead.ok ? !isInside(lead.place) : !folders.some((folder) => holds(folder, path))) return { ok: false, error: 'outside' };
      if (!lead.ok) return lead;
      /** @param {string} link */
      const follows = async (link) => {
        const place = await placeOf(link);
        return place !== undefined && isInside(place);
      };
      return contentsAt(path, { home, maxEntries, order, dates, follows });
    },
  };
}

/**
 * A file that can be read, or a folder with what is in it.
 * @param {string} path
 * @param {Parameters<typeof listFolder>[1]} options
 * @returns {Promise<Browsed>}
 */
async function contentsAt(path, options) {
  try {
    if ((await stat(path)).isFile()) {
      // opened to know: on Windows nothing else tells whether it may be read
      await (await open(path)).close();
      return { ok: true, kind: 'file', path };
    }
    const listing = await listFolder(path, options);
    // neither a file nor a folder — a socket — or gone meanwhile
    return listing.ok ? { ok: true, kind: 'folder', path, entries: listing.entries, more: listing.more } : { ok: false, error: 'not-found' };
  } catch (error) {
    return { ok: false, error: refusalOf(error) };
  }
}

/**
 * Whether a place is in one of the folders: where they are themselves, one given by a link to it being the one it leads
 * to; one that is not there now holds nothing.
 * @param {readonly string[]} folders
 * @returns {Promise<(place: string) => boolean>}
 */
async function insideOf(folders) {
  const places = await Promise.all(folders.map(placeOf));
  return (place) => places.some((folder) => folder !== undefined && holds(folder, place));
}

/**
 * The place a path leads to: a path with no link in it.
 * @param {string} path
 * @returns {Promise<string | undefined>} — none when it leads nowhere the viewer can tell
 */
function placeOf(path) {
  return realpath(path).catch(() => undefined);
}

/**
 * The place a path leads to, or why there is no telling.
 * @param {string} path
 * @returns {Promise<{ ok: true, place: string } | { ok: false, error: 'not-found' | 'no-access' }>}
 */
async function leadOf(path) {
  try {
    return { ok: true, place: await realpath(path) };
  } catch (error) {
    return { ok: false, error: refusalOf(error) };
  }
}

/** What the system says of a path that leads nowhere: the last of them is Node's, of a name no file can have. */
const nothingThereCodes = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG', 'ERR_INVALID_ARG_VALUE']);
/** And of what the viewer may not read — or, on Windows, of a file another program holds. */
const noAccessCodes = new Set(['EACCES', 'EPERM', 'EBUSY']);

/**
 * @param {unknown} error — the file system's; any it does not say of a path is thrown on
 * @returns {'not-found' | 'no-access'}
 */
function refusalOf(error) {
  const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : '';
  if (nothingThereCodes.has(code)) return 'not-found';
  if (noAccessCodes.has(code)) return 'no-access';
  throw error;
}

/**
 * @param {string} folder
 * @param {string} path — whole, as the folder's is
 * @returns {boolean} — whether it is the folder, or in it at any depth
 */
function holds(folder, path) {
  const steps = relative(folder, path);
  return steps !== '..' && !steps.startsWith(`..${sep}`) && !isAbsolute(steps);
}
