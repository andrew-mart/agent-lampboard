// @ts-check
// Where each agy session compacts its conversation, set for it in the page (public/model/agy-compact.js): kept by the
// viewer by the session's id, in a file of their own over a restart — every start of the session from the page goes with
// it (herdr-view.js). What the file holds that is no threshold is none: what is kept is typed into a shell.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { compactAtOf } from '../public/model/agy-compact.js';

/**
 * @typedef {{ get: (session: string) => Promise<string | undefined>, set: (session: string, at: string | undefined) => Promise<void> }} AgyCompact
 *   — get: the session's threshold, none for agy's own; set: it kept — none: agy's own again
 */

/**
 * @param {string} file — ~/.agent-lampboard/agy-compact.json
 * @returns {AgyCompact}
 */
export function createAgyCompactFile(file) {
  /** Changes run one after another, each on what the one before wrote. */
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();
  return {
    get: (session) => queue.then(async () => (await readKept(file)).get(session)),
    set(session, at) {
      const changed = queue.then(async () => {
        const kept = await readKept(file);
        if (at === undefined) kept.delete(session);
        else kept.set(session, at);
        await mkdir(dirname(file), { recursive: true });
        const temporary = `${file}.${randomUUID()}.tmp`;
        await writeFile(temporary, JSON.stringify(Object.fromEntries(kept)));
        await rename(temporary, file);
      });
      queue = changed.catch(() => undefined);
      return changed;
    },
  };
}

/**
 * The thresholds kept, by session; no file, or one of anything else, none — a value that is no threshold left out.
 * @param {string} file
 * @returns {Promise<Map<string, string>>}
 */
async function readKept(file) {
  const text = await readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined) return new Map();
  /** @type {unknown} */
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return new Map();
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return new Map();
  return new Map(
    Object.entries(json).flatMap(([session, value]) => {
      const at = compactAtOf(value);
      return at === undefined ? [] : [[session, at]];
    }),
  );
}
