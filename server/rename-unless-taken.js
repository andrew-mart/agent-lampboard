// @ts-check
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { link, rm } from 'node:fs/promises';
import { isRecord } from '../public/model/narrow.js';

/**
 * Gives a file another name on its disk, unless something has that name, or gets it at that very moment: a plain rename would
 * put the file in its place.
 * @param {string} from
 * @param {string} to
 * @returns {Promise<boolean>} — whether it did
 */
export async function renameUnlessTaken(from, to) {
  try {
    await link(from, to);
  } catch {
    // something has the name, or the disk makes no links, as that of a memory stick
    return renameOverOwn(from, to);
  }
  // it has both names now; where another program holds the file the old one stays, and does no harm
  await rm(from, { force: true }).catch(() => undefined);
  return true;
}

/**
 * Does the same without a link: an empty file takes the name first. Both steps are done at once, for whoever reads the file
 * in between finds it empty.
 * @param {string} from
 * @param {string} to
 */
function renameOverOwn(from, to) {
  try {
    writeFileSync(to, '', { flag: 'wx' });
  } catch (error) {
    if (isRecord(error) && error.code === 'EEXIST') return false;
    throw error;
  }
  try {
    renameSync(from, to);
  } catch (error) {
    rmSync(to, { force: true });
    throw error;
  }
  return true;
}
