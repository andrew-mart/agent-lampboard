// @ts-check
// A desk: the notes and the files pinned for a piece of work, in a file of its own — <folder>/.desks/<name>.json — that
// lives with the work: every herdr workspace, session and device that takes the desk up sees the same notes and files.
// The pinned files' paths are kept relative to the desk's folder, so the desk goes on naming them when the folder moves;
// here, read, they are whole. The file: { name, notes, pins, history } — the notes' changes, to undo them.
import { randomUUID } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isRecord, text } from '../public/model/narrow.js';
import { parseSteps, recordStep, stepOf } from '../public/model/notes-history.js';
import { changeNotes, changesFrom, parseNotes } from '../public/model/notes.js';
import { samePath } from '../public/model/paths.js';
import { parsePins } from '../public/model/pins.js';
import { createStateFile, fileBehind, isTrouble } from './state-file.js';
import { createTurns } from './turns.js';

/**
 * @typedef {import('../public/model/notes.js').Note} Note
 * @typedef {import('../public/model/pins.js').Pin} Pin
 * @typedef {import('../public/model/notes-history.js').NoteStep} NoteStep
 * @typedef {{ name: string, notes: readonly Note[], pins: readonly Pin[], history: readonly NoteStep[] }} Desk — the
 *   pins' paths whole
 * @typedef {{ ok: true, path: string } | { ok: false, error: 'exists' }} DeskMoved
 * @typedef {{ left: readonly Note[] | undefined }} NoteMoved — left: the notes that stay on its desk; undefined where nothing
 *   was moved, for there is no such note, or no such desk to put it on
 */

/**
 * Desks by their files' paths. A desk may be moved, or its file removed, between its being found and what is done with it:
 * each function tells undefined then, and makes no desk of its own accord.
 * @typedef {object} DeskFiles
 * @property {(path: string) => Promise<Desk | undefined>} read — rejects where the desk is there and cannot be read: all of
 *   it, for what the viewer cannot read would be gone with the next change
 * @property {(path: string) => Promise<{ name: string, trouble?: string } | undefined>} about — tells the desk's name, or that
 *   of its file where the desk cannot be read, and the trouble with it then, as the log has it
 * @property {(path: string, change: (desk: Desk) => Desk) => Promise<Desk | undefined>} change — changes a desk and tells
 *   it as changed. The function is called again when another viewer has changed the desk meanwhile
 * @property {(path: string, name: string) => Promise<void>} make — makes an empty desk of this name, where there is none yet
 * @property {(folder: string) => Promise<readonly string[]>} inFolder — tells the desks in a folder's .desks, by their file
 *   names
 * @property {(path: string, folder: string, follow: FollowDesk) => Promise<DeskMoved | undefined>} move — puts a desk in
 *   another folder's .desks, and refuses where that folder has a desk of its file's name. What another viewer changes on it
 *   at the old place meanwhile goes with it, though it is changed at the new place as well; only the order of its notes and
 *   the names of its pins stay as they are there. When its file cannot go from the old place, the desk stays there, and
 *   nowhere else. But if someone has changed it at the new place already, it stays at the new one, and the old file is left
 *   behind
 * @property {(path: string, id: string, to: string) => Promise<NoteMoved | undefined>} moveNote — puts a note of a desk on
 *   another one. It is there before it goes from here, with what is written in it meanwhile. If the other desk has the note
 *   from an earlier time and it says something else there, both texts are kept
 *
 * @typedef {(from: string, to: string) => Promise<unknown>} FollowDesk — makes everyone who knows the desk by its path know
 *   the new one. It is called while the desk is at both places, and the other way round when the desk has to stay
 */

/** The folder within a folder that holds its desks. */
const desksFolder = '.desks';
/** How many changes of its notes a desk keeps. */
const keptSteps = 200;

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
    const file = createStateFile(path, {
      what: 'desk',
      empty: undefined,
      parse: (json) => deskIn(json, basename(path, '.json')),
      startsOver: false,
      // there are many, and one with a long history is some megabytes
      staysInMemory: false,
    });
    files.set(path, file);
    return file;
  };
  /**
   * Moves go one after another, of desks and of notes. Each holds the file that something leaves while it waits for the one it
   * goes to, so two that cross would wait for each other.
   */
  const inTurn = createTurns();

  return {
    async read(path) {
      const held = await fileAt(path).read();
      return held === undefined ? undefined : withWholePaths(held, deskFolder(path));
    },
    async about(path) {
      try {
        const desk = await fileAt(path).read();
        return desk === undefined ? undefined : { name: desk.name };
      } catch (error) {
        if (!isTrouble(error)) throw error;
        return { name: basename(path, '.json'), trouble: error.message };
      }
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
        /** The desk as it was taken from the old place last, with its paths as they are at the new one. @type {Desk | undefined} */
        let taken;
        /** Where those who know the desk by its path are led. */
        let ledTo = path;
        /** @param {string} place */
        const lead = async (place) => {
          if (place !== ledTo) await follow(ledTo, place);
          ledTo = place;
        };

        /**
         * @param {Desk} held — is the desk as its file at the old place has it
         * @returns {Promise<boolean>} — whether it is at the new one now: another of its name may have got there meanwhile
         */
        const putThere = async (held) => {
          const before = taken;
          const desk = withPathsWithin(withWholePaths(held, deskFolder(path)), folder);
          let isAnother = false;
          await there.change((now) => {
            isAnother = now !== undefined && before === undefined;
            if (now === undefined || isDeepStrictEqual(now, before)) return desk;
            return before === undefined ? now : withChangesFrom(now, { before, now: desk });
          });
          if (!isAnother) taken = desk;
          return !isAnother;
        };
        /** Whoever changes the desk at the new place now waits for this, and finds the desk where it is then. */
        const takeBack = () =>
          there.change(async (now) => {
            const isChangedThere = now !== undefined && !isDeepStrictEqual(now, taken);
            await lead(isChangedThere ? target : path);
            return isChangedThere ? now : undefined;
          });

        try {
          // The whole move is one change of the desk at the old place. Any other in this viewer waits for it, and finds no desk
          // there then. It is made again when another viewer has changed the desk there meanwhile, and that goes along
          const left = await fileAt(path).change(async (held) => {
            if (held === undefined || !(await putThere(held))) return held;
            await lead(target);
            return undefined;
          });
          if (left !== undefined) return { ok: false, error: 'exists' };
        } catch (error) {
          // the log has been told of a file that is in the way
          if (taken !== undefined) await takeBack().catch(() => undefined);
          if (ledTo === path) throw error;
          console.error(new Error(`The desk was moved to ${target}, and its old file stays at ${path}`, { cause: error }));
          // whatever waited to be put on the desk at the old place is in the old file now
          const left = await fileAt(path).tryRead();
          if (left !== undefined) await putThere(left).catch(() => undefined);
        }
        return taken === undefined ? undefined : { ok: true, path: target };
      }),
    moveNote: (path, id, to) =>
      inTurn(async () => {
        if ((await fileBehind(path)) === (await fileBehind(to))) return { left: undefined };
        /** The note as the other desk was given it last. @type {readonly Note[]} */
        let given = [];
        // One change of the desk that the note leaves, as the move of a desk is. It is made again when another viewer has changed
        // the desk meanwhile: so the note goes from here as it is there, and not otherwise
        const desk = await fileAt(path).change(async (held) => {
          const now = held?.notes.filter((note) => note.id === id) ?? [];
          if (held === undefined || now.length === 0) return held;
          const there = await fileAt(to).change((other) => (other === undefined ? undefined : withNotesFrom(other, { before: given, now })));
          if (there === undefined) return held;
          given = now;
          return withNoteChange(held, { action: 'remove', id });
        });
        if (desk === undefined) return undefined;
        // it may have been moved before, and the answer lost on the way
        const isThere = given.length > 0 || (await fileAt(to).read())?.notes.some((note) => note.id === id) === true;
        return { left: isThere ? desk.notes : undefined };
      }),
  };
}

/**
 * Changes the notes of a desk, and keeps the change among its steps.
 * @param {Desk} desk
 * @param {import('../public/model/notes.js').NoteChange} change
 * @returns {Desk}
 */
export function withNoteChange(desk, change) {
  const notes = changeNotes(desk.notes, change);
  const step = stepOf(desk.notes, notes, change, { id: randomUUID(), at: new Date().toISOString() });
  return { ...desk, notes, history: step === undefined ? desk.history : recordStep(desk.history, step, keptSteps) };
}

/**
 * Gives a desk what was changed of its notes on another one.
 * @param {Desk} desk
 * @param {{ before: readonly Note[], now: readonly Note[] }} other — is told at changesFrom
 * @returns {Desk}
 */
function withNotesFrom(desk, other) {
  return changesFrom(desk.notes, other).reduce(withNoteChange, desk);
}

/**
 * Gives a desk what was changed on it at another place where it was as well.
 * @param {Desk} desk
 * @param {{ before: Desk, now: Desk }} other — the desk there, as it was at both places, and as it is
 * @returns {Desk}
 */
function withChangesFrom(desk, { before, now }) {
  /** @param {readonly Pin[]} pins @param {Pin} pin */
  const isAmong = (pins, pin) => pins.some(({ path }) => samePath(path, pin.path));
  const pinnedThere = now.pins.filter((pin) => !isAmong(before.pins, pin) && !isAmong(desk.pins, pin));
  const left = desk.pins.filter((pin) => isAmong(now.pins, pin) || !isAmong(before.pins, pin));
  return { ...withNotesFrom(desk, { before: before.notes, now: now.notes }), pins: [...pinnedThere, ...left] };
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
 * @returns {Desk | undefined} — undefined where there is something in it that the viewer cannot read
 */
function deskIn(json, name) {
  if (!isRecord(json)) return undefined;
  const [notes, pins, history] = [allOf(json.notes, parseNotes), allOf(json.pins, pinsIn), allOf(json.history, parseSteps)];
  if (notes === undefined || pins === undefined || history === undefined) return undefined;
  return { name: text(json.name) ?? name, notes, pins, history };
}

/**
 * @template Item
 * @param {unknown} stored — is a list in the file of a desk, which may be left out there
 * @param {(stored: readonly unknown[]) => readonly Item[]} parse — leaves out what it cannot read
 * @returns {readonly Item[] | undefined} — undefined where there is something that it cannot read
 */
function allOf(stored, parse) {
  if (stored === undefined) return [];
  if (!Array.isArray(stored)) return undefined;
  const items = parse(stored);
  return items.length === stored.length ? items : undefined;
}

/**
 * The folder of the desk itself, pinned on it, had no path in the files of older versions.
 * @param {readonly unknown[]} stored
 */
function pinsIn(stored) {
  return parsePins(stored.map((pin) => (isRecord(pin) && pin.path === '' ? { ...pin, path: '.' } : pin)));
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
