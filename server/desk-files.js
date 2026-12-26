// @ts-check
// A desk: the notes and the files pinned for a piece of work, in a file of its own — <folder>/.desks/<name>.json — that
// lives with the work: every herdr workspace, session and device that takes the desk up sees the same notes and files.
// The pinned files' paths are kept relative to the desk's folder, so the desk goes on naming them when the folder moves;
// here, read, they are whole. The file: { name, notes, pins, history } — the notes' changes, to undo them.
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isRecord, text } from '../public/model/narrow.js';
import { parseSteps } from '../public/model/notes-history.js';
import { parseNotes } from '../public/model/notes.js';
import { parsePins } from '../public/model/pins.js';
import { createStateFile } from './state-file.js';

/**
 * @typedef {import('../public/model/notes.js').Note} Note
 * @typedef {import('../public/model/pins.js').Pin} Pin
 * @typedef {import('../public/model/notes-history.js').NoteStep} NoteStep
 * @typedef {{ name: string, notes: readonly Note[], pins: readonly Pin[], history: readonly NoteStep[] }} Desk — the
 *   pins' paths whole
 * @typedef {{ ok: true, path: string } | { ok: false, error: 'exists' }} DeskMoved
 * @typedef {{ read: (path: string) => Promise<Desk | undefined>, change: (path: string, change: (desk: Desk) => Desk, name: string) => Promise<Desk>, inFolder: (folder: string) => Promise<readonly string[]>, move: (path: string, folder: string) => Promise<DeskMoved> }} DeskFiles
 *   — read: none for no file there; change: the desk changed — a new one, under this name, where there is none yet;
 *   inFolder: the desks in a folder's .desks, by their file names; move: the desk put in another folder's .desks, gone
 *   from its own — refused where that folder has a desk of its file's name
 */

/** The folder within a folder that holds its desks. */
const desksFolder = '.desks';

/**
 * The folder a desk is of: the one whose .desks holds it.
 * @param {string} path — the desk's file
 * @returns {string}
 */
export function deskFolder(path) {
  return dirname(dirname(path));
}

/**
 * Where a folder keeps a desk of this name: its file named by it, less what a file name cannot hold.
 * @param {string} folder
 * @param {string} name
 * @returns {string}
 */
export function deskPathIn(folder, name) {
  return join(folder, desksFolder, `${fileNameOf(name)}.json`);
}

/** @param {string} name @returns {string} */
function fileNameOf(name) {
  const fit = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '');
  // a name with nothing left that a file can be named by
  return fit === '' ? 'desk' : fit;
}

/** @returns {DeskFiles} */
export function createDeskFiles() {
  /** Each desk's file by its path, its changes made one after another there. The pins' paths are relative in it. */
  /** @type {Map<string, import('./state-file.js').StateFile<Desk | undefined>>} */
  const files = new Map();
  /** @param {string} path */
  const fileAt = (path) => {
    const known = files.get(path);
    if (known !== undefined) return known;
    const file = createStateFile(path, { what: 'desk', empty: undefined, parse: (json) => deskIn(json, basename(path, '.json')), startsOver: false });
    files.set(path, file);
    return file;
  };

  return {
    async read(path) {
      const held = await fileAt(path).read();
      return held === undefined ? undefined : withWholePaths(held, deskFolder(path));
    },
    async change(path, change, name) {
      const folder = deskFolder(path);
      /** @type {Desk} */
      let changed = { name, notes: [], pins: [], history: [] };
      await fileAt(path).change((held) => {
        changed = change(held === undefined ? changed : withWholePaths(held, folder));
        return withPathsWithin(changed, folder);
      });
      return changed;
    },
    async inFolder(folder) {
      const names = await readdir(join(folder, desksFolder)).catch((error) => {
        if (isRecord(error) && error.code === 'ENOENT') return [];
        throw new Error(`Cannot list the desks in ${folder}`, { cause: error });
      });
      return names
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => join(folder, desksFolder, name));
    },
    async move(path, folder) {
      const target = join(folder, desksFolder, basename(path));
      if (await isThere(target)) return { ok: false, error: 'exists' };
      await fileAt(path).change(async (held) => {
        if (held === undefined) throw new Error(`No desk to move at ${path}`);
        await fileAt(target).change((other) => {
          if (other !== undefined) throw new Error(`Another desk was put at ${target} meanwhile`);
          return withPathsWithin(withWholePaths(held, deskFolder(path)), folder);
        });
        return undefined; // gone from here once it is there
      });
      return { ok: true, path: target };
    },
  };
}

/** @param {string} path */
function isThere(path) {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/**
 * @param {unknown} json
 * @param {string} name — for a file that tells none
 * @returns {Desk | undefined}
 */
function deskIn(json, name) {
  if (!isRecord(json)) return undefined;
  return { name: text(json.name) ?? name, notes: parseNotes(json.notes), pins: parsePins(json.pins), history: parseSteps(json.history) };
}

/**
 * A desk as its file has it, its pins' paths made whole.
 * @param {Desk} desk
 * @param {string} folder — the desk's
 * @returns {Desk}
 */
function withWholePaths(desk, folder) {
  return { ...desk, pins: desk.pins.map((pin) => ({ ...pin, path: resolve(folder, pin.path) })) };
}

/**
 * A desk as its file is to have it: the pins' paths relative to its folder, with forward slashes, so that the file reads
 * alike on any computer — a file on another drive kept whole.
 * @param {Desk} desk
 * @param {string} folder
 * @returns {Desk}
 */
function withPathsWithin(desk, folder) {
  return { ...desk, pins: desk.pins.map((pin) => ({ ...pin, path: relative(folder, pin.path).split(sep).join('/') })) };
}
