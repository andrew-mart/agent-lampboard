// @ts-check
// A text that its user writes by hand, such as an agent's settings, changed by the viewer.
//
// The new text takes the place of the old one at once, as that of the viewer's own files does (state-file.js): whoever reads it meanwhile
// has one of them whole, and a viewer that is stopped leaves no half of it. One that somebody changed since it was read is read and
// changed anew. One that is there and cannot be read is left alone.
import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { isRecord } from '../public/model/narrow.js';
import { fileBehind, isOpenElsewhere, whileOpen, writeBeside } from './state-file.js';

/**
 * @param {string} path
 * @param {(text: string) => string} change — what the text is to be: nothing is an empty one. It may be asked more than once
 * @returns {Promise<void>} — rejects with what the change threw, and where the file cannot be read or written
 */
export async function changeText(path, change) {
  for (;;) {
    const before = await readFile(path, 'utf8').catch(orNone);
    const after = change(before ?? '');
    if (after === (before ?? '')) return;
    const target = await fileBehind(path);
    const beside = `${target}.${randomUUID()}.tmp`;
    try {
      await writeBeside(target, beside, after);
      if (await takesPlace(beside, { target, before })) return;
    } finally {
      await rm(beside, { force: true }).catch(() => undefined); // where it took the place there is none
    }
  }
}

/**
 * Has the new file take the place of the old one, as soon as no other program has that open.
 * @param {string} beside
 * @param {{ target: string, before: string | undefined }} old — before: what is to be there still
 * @returns {Promise<boolean>} — whether it did; false: something else is there by now
 */
async function takesPlace(beside, { target, before }) {
  for (let triesLeft = whileOpen.tries; ; triesLeft--) {
    // from this look to the rename nothing else is done
    if (textNow(target) !== before) return false;
    try {
      renameSync(beside, target);
      return true;
    } catch (error) {
      if (triesLeft === 1 || !isOpenElsewhere(error)) throw error;
    }
    await delay(whileOpen.pauseMs);
  }
}

/** @param {string} path */
function textNow(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    return orNone(error);
  }
}

/** There is no such file; any other trouble with it is one. @param {unknown} error @returns {undefined} */
function orNone(error) {
  if (!isRecord(error) || error.code !== 'ENOENT') throw error;
  return undefined;
}
