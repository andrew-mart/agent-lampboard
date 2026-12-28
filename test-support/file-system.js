// Stand-ins for a file system at its worst. A file may be held by another program, as on Windows: it is there and cannot
// be read, or cannot be replaced. A disk may make no links. And something else may be done in the middle of what a module does
// with its files.
import fsAtOnce, { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';
import timers from 'node:timers/promises';

/**
 * @typedef {'chmod' | 'link' | 'mkdir' | 'open' | 'readdir' | 'readFile' | 'readlink' | 'realpath' | 'rename' | 'rm' | 'stat' | 'writeFile'} FileCall
 *
 * @typedef {object} StandIn
 * @property {(call: FileCall, asked: readonly unknown[]) => void} [refuse] - throws an error in place of an answer
 * @property {(call: FileCall) => Promise<void>} [stepIn] - does something in the middle of a call, at its worst moment: just
 *   before something is changed, or once something was read, before the answer is told. It cannot where the answer comes at
 *   once, as that of readFileSync: nothing else is done meanwhile
 * @property {boolean} [isForGood] - what it refuses is waited for in vain: a pause ends at once, for no test to last as long
 */

/** @type {readonly FileCall[]} */
const fileCalls = ['chmod', 'link', 'mkdir', 'open', 'readdir', 'readFile', 'readlink', 'realpath', 'rename', 'rm', 'stat', 'writeFile'];
/** The calls that change something. @type {ReadonlySet<FileCall>} */
const changing = new Set(['chmod', 'link', 'mkdir', 'rename', 'rm', 'writeFile']);
/** The file system's own answers. */
const own = new Map(fileCalls.map((call) => [call, fs[call]]));
/** Its answers at once. */
const ownAtOnce = new Map(/** @type {const} */ (['readFile', 'rename', 'rm', 'writeFile']).map((call) => [call, fsAtOnce[`${call}Sync`]]));
const ownPause = timers.setTimeout;
/** Those that stand in now, in the order they came. @type {Set<StandIn>} */
const standing = new Set();
/** How many calls have no answer yet, while something stands in. */
let unanswered = 0;
/**
 * @template Answer
 * @param {() => Promise<Answer>} answer
 */
const counted = async (answer) => {
  unanswered += 1;
  try {
    return await answer();
  } finally {
    unanswered -= 1;
  }
};

/**
 * Makes reads fail until the file is let go, at the end of the test at the latest.
 * @param {import('node:test').TestContext} t
 * @param {string} path a file, or a folder for every file in it
 * @param {{ reads?: number }} [options] reads: how many fail before the file is let go by itself
 * @returns {() => void} lets it go
 */
export function lockForReading(t, path, { reads = Infinity } = {}) {
  const isLocked = isAt(path);
  let left = reads;
  return standIn(t, {
    refuse(call, [asked]) {
      if ((call === 'readFile' || call === 'open') && isLocked(asked) && left-- > 0) throw locked(`open '${asked}'`);
    },
  });
}

/**
 * Makes a file impossible to replace, to rename or to remove until it is let go, at the end of the test at the latest. A
 * file mode would lock it on other systems than Windows alone, and not for root.
 * @param {import('node:test').TestContext} t
 * @param {string} path a file, or a folder for every file in it
 * @param {{ times?: number, atLast?: () => void }} [options] times: how often it is refused before the file is let go by itself;
 *   atLast: what is done with the file right then
 * @returns {() => void} lets it go
 */
export function lockForReplacing(t, path, { times = Infinity, atLast } = {}) {
  const isLocked = isAt(path);
  let left = times;
  return standIn(t, {
    isForGood: times === Infinity,
    refuse(call, [from, to]) {
      // the new content, written beside a file, may still be removed
      const isRefused = ((call === 'rm' || call === 'writeFile') && from === path) || ((call === 'rename' || call === 'link') && (isLocked(from) || isLocked(to)));
      if (!isRefused || left <= 0) return;
      left -= 1;
      if (left === 0) atLast?.();
      throw locked(`${call} '${from}'`);
    },
  });
}

/**
 * Makes no links until the end of the test, as the disk of a memory stick does not.
 * @param {import('node:test').TestContext} t
 */
export function refuseLinks(t) {
  standIn(t, {
    refuse(call) {
      if (call === 'link') throw Object.assign(new Error('EPERM: operation not permitted, link'), { code: 'EPERM' });
    },
  });
}

/**
 * Does something else in the middle of what is done with files, at every moment of it in turn. Each time starts afresh: the
 * other begins in the first thing that is asked of the file system, then in the second, until the work asks no more. The work
 * goes on once the other is done, or has gone as far as it can while it waits for the work: that is told by what is still
 * asked of the file system, not by the clock, so that a slow computer tries the same as a fast one.
 * @template Left
 * @param {import('node:test').TestContext} t
 * @param {() => Promise<{ work: () => Promise<unknown>, other: () => Promise<unknown>, left: () => Promise<Left> }>} start
 *   makes a fresh start, and tells what the two have left in the end
 * @param {{ apart?: boolean }} [options] apart: the other never waits for the work, as in another viewer, and is always
 *   done before the work goes on
 * @returns {Promise<{ at: FileCall, left: Left }[]>} one for each moment, by what the file system was asked for
 */
export async function atEveryMoment(t, start, { apart = false } = {}) {
  const moments = [];
  for (let n = 0; ; n++) {
    const { work, other, left } = await start();
    /** @type {{ at: FileCall, done: Promise<unknown> }[]} */
    const steps = [];
    let calls = 0;
    const giveBack = standIn(t, {
      async stepIn(at) {
        if (calls++ !== n) return;
        const done = other();
        steps.push({ at, done });
        await (apart ? done : Promise.race([done, untilAllElseIsAnswered()]));
      },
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
 * Waits until every call is answered but the one that is held up meanwhile. Whoever is not done by then waits for the one that
 * asked for that: each answer has been gone on with, up to the next call.
 */
async function untilAllElseIsAnswered() {
  do await new Promise((resolve) => setImmediate(resolve));
  while (unanswered > 1);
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
 * @param {import('node:test').TestContext} t
 * @param {StandIn} one
 * @returns {() => void} gives the file system its own back
 */
function standIn(t, one) {
  standing.add(one);
  /** @param {FileCall} call @param {readonly unknown[]} asked */
  const refuse = (call, asked) => {
    // the one that came last is asked first
    for (const { refuse } of [...standing].reverse()) refuse?.(call, asked);
  };
  /** @param {FileCall} call */
  const stepIn = async (call) => {
    for (const { stepIn } of [...standing].reverse()) await stepIn?.(call);
  };
  for (const [call, answer] of own) {
    Reflect.set(fs, call, (/** @type {unknown[]} */ ...asked) =>
      counted(async () => {
        if (changing.has(call)) await stepIn(call);
        refuse(call, asked);
        try {
          return await Reflect.apply(answer, fs, asked);
        } finally {
          if (!changing.has(call)) await stepIn(call);
        }
      }),
    );
  }
  for (const [call, answer] of ownAtOnce) {
    Reflect.set(fsAtOnce, `${call}Sync`, (/** @type {unknown[]} */ ...asked) => {
      refuse(call, asked);
      return Reflect.apply(answer, fsAtOnce, asked);
    });
  }
  hastenPauses();
  // the modules under test import the functions by their names
  syncBuiltinESMExports();
  const giveBack = () => {
    standing.delete(one);
    hastenPauses();
    if (standing.size === 0) {
      for (const [call, answer] of own) Reflect.set(fs, call, answer);
      for (const [call, answer] of ownAtOnce) Reflect.set(fsAtOnce, `${call}Sync`, answer);
    }
    syncBuiltinESMExports();
  };
  t.after(giveBack);
  return giveBack;
}

/** Ends each pause at once as long as something is refused for good. */
function hastenPauses() {
  const isInVain = [...standing].some(({ isForGood }) => isForGood);
  timers.setTimeout = isInVain ? async (_ms, value) => ownPause(0, value) : ownPause;
}
