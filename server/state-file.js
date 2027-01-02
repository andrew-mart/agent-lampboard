// @ts-check
// A value that the viewer keeps in a JSON file, to have it after a restart and on every device: a setting, a list, a desk.
//
// The changes made in one viewer go one after another, each on what the file holds at that moment. The new content is
// written beside the file and takes its place by a rename, so a viewer that is stopped at any moment leaves the old content
// or the new. Two viewers may share a file. Each reads it once more just before the rename, and makes its change anew when
// the other has changed the file meanwhile. That look and the rename are done at once, and a new file never takes the place of
// one that came meanwhile. There is no lock: what another program writes in the instant between the two is lost.
//
// A file that is there and cannot be read is never written over: another program may hold it, or a permission is missing.
// Nor is a broken file, which holds no JSON, or JSON that the viewer does not write. Its user made what was in it, so a change
// is refused until they fix or remove the file. Where the value fills up again by itself, it starts over: the broken file is
// put aside under another name, and a new one is begun.
import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, readlink, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isRecord } from '../public/model/narrow.js';
import { renameUnlessTaken } from './rename-unless-taken.js';
import { createTurns } from './turns.js';

/** A killed viewer may leave a new file beside the old one. After an hour nobody is writing it any more. */
const abandonedMs = 60 * 60_000;

/**
 * Windows lets nobody take the place of a file that another program has open, as a virus scanner has each new one for a moment, or
 * whoever reads it. It is tried again so often, after such a pause.
 */
export const whileOpen = { tries: 10, pauseMs: 50 };
/** @param {unknown} error */
export const isOpenElsewhere = (error) => isRecord(error) && ['EPERM', 'EACCES', 'EBUSY'].includes(String(error.code));

/** The file cannot be read or written, or it is broken. The log has been told of it. */
class Trouble extends Error {}

/**
 * Whether an error is such a trouble, of which the log need not be told once more.
 * @param {unknown} error
 */
export const isTrouble = (error) => error instanceof Trouble;

/**
 * Goes on in trouble, and only then: any other error is a mistake in our own code.
 * @template Told
 * @param {(why: string) => Told} tell — tells what to go on with; why: what is wrong, as the log has it
 * @returns {(error: unknown) => Told}
 */
export const inTrouble = (tell) => (error) => {
  if (isTrouble(error)) return tell(error.message);
  throw error;
};

/**
 * There is trouble with a file when it cannot be read or written, or is broken. The log is told once while it lasts.
 * @template T
 * @typedef {object} StateFile
 * @property {() => Promise<T>} read — tells what the file holds, and rejects in trouble
 * @property {() => Promise<T>} tryRead — does the same for what is to go on all the same: in trouble it tells what the file
 *   held last
 * @property {(change: (value: T) => T | Promise<T>) => Promise<T>} change — changes what the file holds, and tells the value
 *   once it is written. In trouble it rejects, and the file stays as it was. The function is called again when another viewer
 *   has changed the file meanwhile. It must not ask the same file for anything, for it would wait for itself
 * @property {(change: (value: T) => T | Promise<T>) => Promise<T | undefined>} tryChange — does the same for what is to go on
 *   all the same: in trouble it tells undefined
 */

/**
 * @template T — plain JSON
 * @param {string} file
 * @param {object} kind
 * @param {string} kind.what - names what the file holds, for the log and the errors: "bookmarks"
 * @param {T} kind.empty - is the value while there is no file; where that is undefined, a change to undefined removes the file
 * @param {(json: unknown) => T | undefined} kind.parse - finds the value in the file's JSON; it tells undefined for JSON of
 *   something else, or with something in it that is not to be lost and cannot be read
 * @param {boolean} kind.startsOver - tells what a change does to a broken file: true puts it aside, false refuses the change
 * @param {boolean} [kind.staysInMemory] - is false for what is too much to keep there: in trouble tryRead tells the empty value
 * @returns {StateFile<T>}
 */
export function createStateFile(file, { what, empty, parse, startsOver, staysInMemory = true }) {
  /** What the file held when it was read or written last. */
  let last = empty;
  /** Notes what the file holds now. @param {T} value */
  const noted = (value) => {
    if (staysInMemory) last = value;
    return value;
  };
  /** What the log was told last, of reading the file and of writing it. Every look at the file meets a lasting trouble again. */
  const told = { reading: '', writing: '' };
  /**
   * @param {'reading' | 'writing'} step
   * @param {string} message
   * @param {unknown} [cause]
   */
  const trouble = (step, message, cause) => {
    const error = new Trouble(message, cause === undefined ? {} : { cause });
    if (message !== told[step]) console.error(error);
    told[step] = message;
    return error;
  };

  /** Reads and changes wait for those asked before them. */
  const inTurn = createTurns();

  /** @returns {Promise<string | undefined>} — undefined when there is no file */
  const readText = async () => {
    try {
      return await readFile(file, 'utf8');
    } catch (cause) {
      if (isRecord(cause) && cause.code === 'ENOENT') return undefined;
      throw trouble('reading', `Cannot read the ${what} in ${file}`, cause);
    }
  };
  /** @param {string} text */
  const isStillThere = (text) => {
    try {
      return readFileSync(file, 'utf8') === text;
    } catch {
      return false; // the change is made anew then, and the file read for it: that tells what is wrong with it
    }
  };

  /**
   * @param {string} wrong
   * @param {unknown} [cause]
   */
  const broken = (wrong, cause) =>
    trouble('reading', `Cannot read the ${what} in ${file}: ${wrong}; ${startsOver ? 'the next change puts the file aside' : 'fix or remove the file'}`, cause);

  /** @param {string} text */
  const parsed = (text) => {
    /** @type {unknown} */
    let json;
    try {
      json = JSON.parse(text);
    } catch (cause) {
      throw broken('it is not valid JSON', cause);
    }
    const value = parse(json);
    if (value === undefined) throw broken(`it is JSON, but not such as the viewer writes for the ${what}`);
    return value;
  };

  /** @param {string | undefined} text — is what the file holds; undefined when there is none */
  const valueIn = (text) => {
    const value = noted(text === undefined ? empty : parsed(text));
    told.reading = '';
    return value;
  };

  /**
   * @template Done
   * @param {() => Done | Promise<Done>} step — is a step of writing the file
   */
  const written = async (step) => {
    try {
      return await step();
    } catch (cause) {
      throw trouble('writing', `Cannot write the ${what} to ${file}`, cause);
    }
  };
  /**
   * Takes the place of the file, as soon as no other program has it open: one that could not be written before is not waited for.
   * @param {string} text — what the file is to hold still
   * @param {() => void} take
   * @returns {Promise<boolean>} — whether it did; false: the file holds something else by now
   */
  const takePlace = async (text, take) => {
    for (let triesLeft = told.writing === '' ? whileOpen.tries : 1; ; triesLeft--) {
      // From this look to the rename nothing else is done: the viewer waits for the disk, as the files are small.
      // A file that looked broken may only have been cut short for a moment: viewers of older versions write into it
      if (!isStillThere(text)) return false;
      try {
        take();
        return true;
      } catch (error) {
        if (triesLeft === 1 || !isOpenElsewhere(error)) throw error;
      }
      await delay(whileOpen.pauseMs);
    }
  };

  /**
   * What a change is made on: the value, and the text that it was read from.
   * @returns {Promise<{ value: T, text: string | undefined, isBroken: boolean }>}
   */
  const readForChange = async () => {
    const text = await readText();
    try {
      return { value: valueIn(text), text, isBroken: false };
    } catch (error) {
      if (!startsOver || !isTrouble(error)) throw error;
      return { value: last, text, isBroken: true };
    }
  };

  /** @param {string} target — is the broken file */
  const putAside = (target) => {
    const aside = `${target}.broken-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`;
    renameSync(target, aside);
    console.error(`${file} was put aside as ${aside}, for the ${what} in it could not be read`);
  };

  /**
   * Puts a value in the file, unless the file was changed since it was read.
   * @param {{ text: string | undefined, isBroken: boolean }} before — is what was read
   * @param {T} value — undefined removes the file
   * @returns {Promise<boolean>} — whether it did
   */
  const replace = async (before, value) => {
    const content = value === undefined ? undefined : `${JSON.stringify(value, undefined, 2)}\n`;
    if (content === before.text) return true;
    const target = await fileBehind(file);
    const beside = `${target}.${randomUUID()}.tmp`;
    try {
      if (content !== undefined) await written(() => writeBeside(target, beside, content));
      if (before.text === undefined) {
        if (!(await written(() => renameUnlessTaken(beside, target)))) return false;
      } else {
        const { text, isBroken } = before;
        const take = () => {
          if (isBroken) putAside(target);
          if (content === undefined) rmSync(file, { force: true });
          else renameSync(beside, target);
        };
        if (!(await written(() => takePlace(text, take)))) return false;
      }
    } finally {
      await rm(beside, { force: true }).catch(() => undefined); // a later change clears it
    }
    told.writing = '';
    await clearAbandoned(target).catch(() => undefined); // a later change clears them
    return true;
  };

  /** @type {StateFile<T>} */
  const stateFile = {
    read: () => inTurn(async () => valueIn(await readText())),
    tryRead: () => stateFile.read().catch(inTrouble(() => last)),
    change: (change) =>
      inTurn(async () => {
        for (;;) {
          const held = await readForChange();
          const next = await change(held.value);
          if (await replace(held, next)) return noted(next);
        }
      }),
    tryChange: (change) => stateFile.change(change).catch(inTrouble(() => undefined)),
  };
  return stateFile;
}

/**
 * The file that a path leads to. People link their settings into the viewer's folder, and a link may lead to a file that is
 * not there yet.
 * @param {string} path
 * @returns {Promise<string>}
 */
export async function fileBehind(path) {
  const found = await realpath(path).catch(() => undefined);
  if (found !== undefined) return found;
  // no file is there, but the path may still be a link
  const leadsTo = await readlink(path).catch(() => undefined);
  return leadsTo === undefined ? path : fileBehind(resolve(await realpath(dirname(path)), leadsTo));
}

/**
 * Writes the new content beside the file that it is to take the place of, with the mode of that file.
 * @param {string} target
 * @param {string} beside
 * @param {string} content
 */
export async function writeBeside(target, beside, content) {
  await mkdir(dirname(target), { recursive: true });
  const mode = await modeOf(target);
  // the content reaches the disk before the rename does, or a power cut could leave the file there with nothing in it
  await writeFile(beside, content, { flush: true, mode: mode ?? 0o666 });
  // The system takes from the mode of a new file what its user has masked. A disk that keeps no modes gives every file the
  // same one, and may refuse to change it
  if (mode !== undefined && (await modeOf(beside)) !== mode) await chmod(beside, mode);
}

/**
 * @param {string} path
 * @returns {Promise<number | undefined>} — undefined where there is no file
 */
function modeOf(path) {
  return stat(path).then(
    (found) => found.mode & 0o777,
    () => undefined,
  );
}

/**
 * Removes the new files that killed viewers left beside a file.
 * @param {string} file
 */
async function clearAbandoned(file) {
  const folder = dirname(file);
  for (const name of await readdir(folder)) {
    if (!name.startsWith(`${basename(file)}.`) || !/\.[0-9a-f-]{36}\.tmp$/.test(name)) continue;
    const left = join(folder, name);
    if (Date.now() - (await stat(left)).mtimeMs > abandonedMs) await rm(left, { force: true });
  }
}
