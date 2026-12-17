// @ts-check
// The herdr tabs whose user turned their lamps off (public/model/lamps.js: withTabLampsOff): each by its id — herdr
// keeps a tab's id over its restarts and gives a closed tab's to no other — kept by the viewer in a file, so their lamps
// stay off over a restart of herdr or the viewer and on every device, until turned on again.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * @param {string} file — ~/.agent-lampboard/unlit-tabs.json
 */
export function createUnlitTabs(file) {
  /** The tabs whose lamps are off, by id: read from the file once, then kept here and written back. */
  /** @type {Promise<Set<string>> | undefined} */
  let kept;
  /** Changes run one after another, each written after the one before. */
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();

  /** @param {(unlit: Set<string>) => void} change */
  const changeUnlit = (change) => {
    const changed = queue.then(async () => {
      kept ??= readUnlit(file);
      const unlit = await kept;
      change(unlit);
      await writeUnlit(file, unlit);
    });
    queue = changed.catch(() => undefined);
    return changed;
  };

  return {
    /**
     * Turns the tab's lamps off.
     * @param {string} tabId
     */
    turnOff: (tabId) =>
      changeUnlit((unlit) => {
        unlit.add(tabId);
      }),
    /**
     * Turns the tab's lamps on again.
     * @param {string} tabId
     */
    turnOn: (tabId) =>
      changeUnlit((unlit) => {
        unlit.delete(tabId);
      }),
    /**
     * The tabs among these whose lamps are off.
     * @param {readonly string[]} tabIds
     * @returns {Promise<ReadonlySet<string>>}
     */
    async among(tabIds) {
      kept ??= readUnlit(file);
      const unlit = await kept;
      return new Set(tabIds.filter((id) => unlit.has(id)));
    },
  };
}

/**
 * The tabs as kept; none kept yet — or the file unreadable — none: a lamp lit again costs little.
 * @param {string} file
 * @returns {Promise<Set<string>>}
 */
async function readUnlit(file) {
  const text = await readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined) return new Set();
  /** @type {unknown} */
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return new Set();
  }
  return new Set(Array.isArray(json) ? json.filter((id) => typeof id === 'string') : []);
}

/**
 * @param {string} file
 * @param {ReadonlySet<string>} unlit
 */
async function writeUnlit(file, unlit) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify([...unlit]));
  await rename(temporary, file);
}
