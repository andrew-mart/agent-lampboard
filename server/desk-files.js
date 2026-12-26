// @ts-check
// A desk: the notes and the files pinned for a piece of work, in a file of its own — <folder>/.desks/<name>.json — that
// lives with the work: every herdr workspace, session and device that takes the desk up sees the same notes and files.
// The pinned files' paths are kept relative to the desk's folder, so the desk goes on naming them when the folder moves;
// here, read, they are whole. The file: { name, notes, pins, history } — the notes' changes, to undo them.
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isRecord, text } from '../public/model/narrow.js';
import { parseSteps } from '../public/model/notes-history.js';
import { parseNotes } from '../public/model/notes.js';
import { parsePins, pinKey } from '../public/model/pins.js';
import { createStateFile } from './state-file.js';
import { createTurns } from './turns.js';

/**
 * @typedef {import('../public/model/notes.js').Note} Note
 * @typedef {import('../public/model/pins.js').Pin} Pin
 * @typedef {import('../public/model/notes-history.js').NoteStep} NoteStep
 * @typedef {{ name: string, notes: readonly Note[], pins: readonly Pin[], history: readonly NoteStep[] }} Desk — the
 *   pins' paths whole
 * @typedef {{ ok: true, path: string } | { ok: false, error: 'exists' }} DeskMoved
 */

/**
 * Desks by their files' paths. A desk may be moved, or its file removed, between its being found and what is done with it:
 * each function tells undefined then, and makes no desk of its own accord.
 * @typedef {object} DeskFiles
 * @property {(path: string) => Promise<Desk | undefined>} read
 * @property {(path: string, change: (desk: Desk) => Desk) => Promise<Desk | undefined>} change — changes a desk and tells
 *   it as changed. The function is called again when another viewer has changed the desk meanwhile
 * @property {(path: string, name: string) => Promise<void>} make — makes an empty desk of this name, where there is none yet
 * @property {(folder: string) => Promise<readonly string[]>} inFolder — tells the desks in a folder's .desks, by their file
 *   names
 * @property {(path: string, folder: string, follow: FollowDesk) => Promise<DeskMoved | undefined>} move — puts a desk in
 *   another folder's .desks, and refuses where that folder has a desk of its file's name. What is changed on the desk
 *   meanwhile, at the old place or the new, goes with it. When it cannot go from the old place, it stays there
 *
 * @typedef {(from: string, to: string) => Promise<unknown>} FollowDesk — makes everyone who knows the desk by its path know
 *   the new one. It is called while the desk is at both places, and once more the other way when the desk has to stay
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
  /** The desks' files by their paths. Here the pins' paths are relative, as they are in the file. */
  /** @type {Map<string, import('./state-file.js').StateFile<Desk | undefined>>} */
  const files = new Map();
  /** @param {string} path */
  const fileAt = (path) => {
    const known = files.get(path);
    if (known !== undefined) return known;
    /** @type {import('./state-file.js').StateFile<Desk | undefined>} */
    const file = createStateFile(path, { what: 'desk', empty: undefined, parse: (json) => deskIn(json, basename(path, '.json')), startsOver: false });
    files.set(path, file);
    return file;
  };
  /**
   * Moves go one after another. Each holds the file that the desk leaves while it waits for the one it goes to, so two that
   * cross would wait for each other.
   */
  const inTurn = createTurns();

  return {
    async read(path) {
      const held = await fileAt(path).read();
      return held === undefined ? undefined : withWholePaths(held, deskFolder(path));
    },
    async change(path, change) {
      const folder = deskFolder(path);
      const changed = await fileAt(path).change((held) => (held === undefined ? undefined : withPathsWithin(change(withWholePaths(held, folder)), folder)));
      return changed === undefined ? undefined : withWholePaths(changed, folder);
    },
    async make(path, name) {
      await fileAt(path).change((held) => held ?? { name, notes: [], pins: [], history: [] });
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
    move: (path, folder, follow) =>
      inTurn(async () => {
        const target = join(folder, desksFolder, basename(path));
        if (await isThere(target)) return { ok: false, error: 'exists' };
        const there = fileAt(target);
        /** The desk as the move has put it at the new place. @type {Desk | undefined} */
        let copy;
        let isFollowed = false;

        /** @param {Desk} desk */
        const putThere = async (desk) => {
          copy = await there.change((now) => {
            if (now === undefined || isDeepStrictEqual(now, copy)) return desk;
            if (copy === undefined) throw new Error(`Another desk was put at ${target} meanwhile`);
            return withAdded(now, desk);
          });
        };
        const takeBack = async () => {
          if (isFollowed) await follow(target, path);
          await there.change((now) => (isDeepStrictEqual(now, copy) ? undefined : now));
        };

        try {
          // The whole move is one change of the desk at the old place. Any other in this viewer waits for it, and finds no desk
          // there then. It is made again when another viewer has changed the desk there meanwhile, and that goes along
          await fileAt(path).change(async (held) => {
            if (held === undefined) return undefined;
            await putThere(withPathsWithin(withWholePaths(held, deskFolder(path)), folder));
            if (!isFollowed) await follow(path, target);
            isFollowed = true;
            return undefined;
          });
        } catch (error) {
          await takeBack().catch(() => undefined); // the log has been told of the file that is in the way
          throw error;
        }
        return copy === undefined ? undefined : { ok: true, path: target };
      }),
  };
}

/**
 * Adds to a desk what another has more: the notes, the pinned files and the steps that are not on it yet.
 * @param {Desk} desk
 * @param {Pick<Desk, 'notes' | 'pins' | 'history'>} other
 * @returns {Desk}
 */
export function withAdded(desk, { notes, pins, history }) {
  return {
    ...desk,
    notes: [...desk.notes, ...notes.filter((note) => !desk.notes.some(({ id }) => id === note.id))],
    pins: [...desk.pins, ...pins.filter((pin) => !desk.pins.some(({ path }) => pinKey(path) === pinKey(pin.path)))],
    history: [...desk.history, ...history.filter((step) => !desk.history.some(({ id }) => id === step.id))],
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
 * alike on any computer — a file on another drive kept whole. The folder itself is a dot: a pin with no path is none.
 * @param {Desk} desk
 * @param {string} folder
 * @returns {Desk}
 */
function withPathsWithin(desk, folder) {
  return { ...desk, pins: desk.pins.map((pin) => ({ ...pin, path: relative(folder, pin.path).split(sep).join('/') || '.' })) };
}
