// Stand-ins for a file system at its worst. A file may be held by another program, as on Windows: it is there and cannot
// be read, or cannot be replaced. And something else may be done in the middle of what a module does with its files.
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** @typedef {'chmod' | 'mkdir' | 'readdir' | 'readFile' | 'readlink' | 'realpath' | 'rename' | 'rm' | 'stat' | 'writeFile'} FileCall */

/** @type {readonly FileCall[]} */
const fileCalls = ['chmod', 'mkdir', 'readdir', 'readFile', 'readlink', 'realpath', 'rename', 'rm', 'stat', 'writeFile'];

/**
 * Makes reads fail until the file is let go, at the end of the test at the latest. One lock is held at a time.
 * @param {import('node:test').TestContext} t
 * @param {string} path a file, or a folder for every file in it
 * @param {{ reads?: number }} [options] reads: how many fail before the file is let go by itself
 * @returns {() => void} lets it go
 */
export function lockForReading(t, path, { reads = Infinity } = {}) {
  const isLocked = isAt(path);
  let left = reads;
  return standIn(t, ['readFile'], (_call, [asked]) => {
    if (isLocked(asked) && left-- > 0) throw locked(`open '${asked}'`);
  });
}

/**
 * Makes a file impossible to replace, to rename or to remove until it is let go, at the end of the test at the latest. One
 * lock is held at a time. A file mode would lock it on other systems than Windows alone, and not for root.
 * @param {import('node:test').TestContext} t
 * @param {string} path a file, or a folder for every file in it
 * @returns {() => void} lets it go
 */
export function lockForReplacing(t, path) {
  const isLocked = isAt(path);
  return standIn(t, ['rename', 'rm'], (call, [from, to]) => {
    // the new content, written beside a file, may still be removed
    if (call === 'rm' ? from === path : isLocked(from) || isLocked(to)) throw locked(`${call} '${from}'`);
  });
}

/**
 * Does something else in the middle of what is done with files, at every moment of it in turn. Each time starts afresh:
 * the other begins as the file system is asked for the first time, then for the second, until the work asks no more. The
 * file system answers once the other is done, or has gone as far as it can while it waits for the work.
 * @template Left
 * @param {import('node:test').TestContext} t
 * @param {() => Promise<{ work: () => Promise<unknown>, other: () => Promise<unknown>, left: () => Promise<Left> }>} start
 *   makes a fresh start, and tells what the two have left in the end
 * @param {{ apart?: boolean }} [options] apart: the other never waits for the work, as in another viewer, and is always
 *   done before the file system answers
 * @returns {Promise<{ at: FileCall, left: Left }[]>} one for each moment, by what the file system was asked for
 */
export async function atEveryMoment(t, start, { apart = false } = {}) {
  const moments = [];
  for (let n = 0; ; n++) {
    const { work, other, left } = await start();
    /** @type {{ at: FileCall, done: Promise<unknown> }[]} */
    const steps = [];
    let calls = 0;
    const giveBack = standIn(t, fileCalls, async (at) => {
      if (calls++ !== n) return;
      const done = other();
      steps.push({ at, done });
      await (apart ? done : Promise.race([done, delay(8)]));
    });
    await work();
    const [step] = steps;
    await step?.done;
    giveBack();
    if (step === undefined) {
      if (n === 0) throw new Error('The work asks nothing of the file system');
      return moments;
    }
    moments.push({ at: step.at, left: await left() });
  }
}

/**
 * Tells whether a path that the file system is asked for is this one, or in this folder. The system may have another name for
 * it than the test: the temporary folder is behind a link on macOS, and has a short name on some Windows.
 * @param {string} path
 * @returns {(asked: unknown) => boolean}
 */
function isAt(path) {
  const names = [path, join(realpathSync.native(dirname(path)), basename(path))];
  return (asked) => typeof asked === 'string' && (names.includes(asked) || names.includes(dirname(asked)));
}

/** @param {string} what */
function locked(what) {
  return Object.assign(new Error(`EBUSY: resource busy or locked, ${what}`), { code: 'EBUSY' });
}

/**
 * Has something done before calls of the file system are answered. It may throw an error in place of the answer.
 * @param {import('node:test').TestContext} t
 * @param {readonly FileCall[]} calls
 * @param {(call: FileCall, asked: readonly unknown[]) => void | Promise<void>} before
 * @returns {() => void} gives the file system its own back
 */
function standIn(t, calls, before) {
  const mocked = calls.map((call) => {
    const real = fs[call];
    return t.mock.method(fs, call, async (/** @type {unknown[]} */ ...asked) => {
      await before(call, asked);
      return Reflect.apply(real, fs, asked);
    });
  });
  // the modules under test import the functions by their names
  syncBuiltinESMExports();
  const giveBack = () => {
    for (const one of mocked) one.mock.restore();
    syncBuiltinESMExports();
  };
  t.after(giveBack);
  return giveBack;
}
