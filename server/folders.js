// @ts-check
import { stat } from 'node:fs/promises';
import { pathKey } from '../public/model/paths.js';

/**
 * What a folder of this computer is known by, and what is kept for it is kept by (pathKey). To the disk of a Mac all cases are
 * one, as a rule, and the shape of its paths does not tell.
 * @param {string} path
 */
export function folderKey(path) {
  return process.platform === 'darwin' ? pathKey(path).toLowerCase() : pathKey(path);
}

/**
 * What is kept by folderKey, with that of these folders under their keys though an older version kept it. To it all cases were
 * one on every system: what it kept is the folder's still, unless another folder has that very path.
 * @template Kept
 * @param {Readonly<Record<string, Kept>>} byFolder
 * @param {readonly string[]} folders
 * @returns {Promise<Readonly<Record<string, Kept>>>}
 */
export async function withOlderKeysOf(byFolder, folders) {
  const now = { ...byFolder };
  for (const folder of folders) {
    const key = folderKey(folder);
    const olderKey = key.toLowerCase();
    const kept = byFolder[olderKey];
    if (kept === undefined || now[key] !== undefined || (await isAnother(olderKey, folder))) continue;
    delete now[olderKey];
    now[key] = kept;
  }
  return now;
}

/**
 * Whether a path leads to another folder than this one, and not to none.
 * @param {string} path
 * @param {string} folder
 */
async function isAnother(path, folder) {
  const [there, own] = await Promise.all([path, folder].map((one) => stat(one).catch(() => undefined)));
  return there !== undefined && (there.ino !== own?.ino || there.dev !== own.dev);
}
