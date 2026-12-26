// @ts-check
// A clock for tests of what waits for a terminal: every pause ends in its order, at once, as soon as nothing else is left to
// do. Nothing real may be waited for meanwhile: a file or a process is not. Imported by a test file, it holds for the whole file.
import timers from 'node:timers/promises';
import { syncBuiltinESMExports } from 'node:module';

/** @type {{ due: number, act: () => void }[]} — the pauses, the one to end first first */
const pauses = [];
let now = Date.now();
let going = false;

/** Ends the next pause, and the one after it once what the first one let go on has been done. */
function goOn() {
  const next = pauses.shift();
  if (next === undefined) {
    going = false;
    return;
  }
  now = next.due;
  next.act();
  setImmediate(goOn);
}

/** @param {number | undefined} ms @param {() => void} act */
function pause(ms, act) {
  const due = now + Math.max(1, ms ?? 0);
  const later = pauses.findIndex((one) => one.due > due);
  pauses.splice(later === -1 ? pauses.length : later, 0, { due, act });
  if (!going) setImmediate(goOn);
  going = true;
}

Object.assign(timers, { setTimeout: (/** @type {number} */ ms) => new Promise((resolve) => pause(ms, () => resolve(undefined))) });
syncBuiltinESMExports();
Object.assign(globalThis, { setTimeout: (/** @type {() => void} */ act, /** @type {number} */ ms) => pause(ms, act) });
Date.now = () => now;
