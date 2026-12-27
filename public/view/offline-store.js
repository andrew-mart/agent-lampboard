// @ts-check
// What the page keeps to read with the viewer out of reach: the session list and copies of sessions' feeds, in the
// browser's IndexedDB. Without IndexedDB (a private window) nothing is kept and nothing is found. And the page itself, for
// its service worker (sw.js).
import { listUpdates, listWrite, restoredList } from '../model/offline.js';

/**
 * @typedef {{ entries: unknown[], earlier: number, token?: string | undefined, lastActivity: number | undefined, savedAt: number }} SavedFeed
 *   entries — as the server sent them; earlier — how many came before them; token — where the viewer's reading stood
 *   when it sent them, to go on from (model/feed-copy.js): none in a copy from before tokens; lastActivity — the last
 *   prompt or answer
 * @typedef {{ lastActivity: number | undefined, savedAt: number }} SavedMark — that a session's feed is kept, and how fresh
 * @typedef {ReturnType<typeof restoredList>} SavedList
 * @typedef {import('../model/offline.js').ListDelta} ListDelta
 * @typedef {import('../model/offline.js').ListRow} ListRow
 * @typedef {{
 *   readList: () => Promise<SavedList>,
 *   saveList: (sessions: readonly ListRow[], cursor: import('../model/session-list.js').ListCursor, delta?: ListDelta) => Promise<void>,
 *   readFeed: (sessionId: string) => Promise<SavedFeed | undefined>,
 *   saveFeed: (sessionId: string, feed: SavedFeed) => Promise<void>,
 *   marks: () => Promise<Map<string, SavedMark>>,
 * }} OfflineStore
 */

const databaseName = 'claude-code-webview';
/** Feeds kept at most: the ones saved longest ago go first. */
const keptFeeds = 24;

/**
 * Has the page open from the browser's copy when the viewer is out of reach (sw.js), and asks the browser to keep the saved
 * copies rather than clear them to make room.
 */
export function keepPageToOpen() {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then(givePageToWorker)
      .catch(() => undefined);
  }
  void navigator.storage?.persist?.().catch(() => false);
}

/**
 * The first visit loads the page and its files before the worker runs, so the worker never sees them: the page hands them
 * over itself — its build's files as the browser loaded them, and the page as the viewer serves it now. The cache names are
 * the ones sw.js uses.
 */
async function givePageToWorker() {
  const files = performance
    .getEntriesByType('resource')
    .map((entry) => new URL(entry.name))
    .filter((url) => url.origin === location.origin && url.pathname.startsWith('/b/'))
    .map((url) => url.pathname);
  const pageNow = await fetch('/', { cache: 'no-store' }).catch(() => undefined);
  if (pageNow?.ok) await (await caches.open('viewer-page')).put('/', pageNow);
  await (await caches.open('viewer-files')).addAll([...new Set(files)]);
}

/** @returns {OfflineStore} */
export function openOfflineStore() {
  const database = openDatabase().catch(() => undefined);

  /**
   * @template T
   * @param {readonly string[]} stores
   * @param {'readonly' | 'readwrite'} mode
   * @param {(transaction: IDBTransaction) => Promise<T>} work
   * @param {T} otherwise — what there is without IndexedDB
   * @returns {Promise<T>}
   */
  const using = async (stores, mode, work, otherwise) => {
    const db = await database;
    if (db === undefined) return otherwise;
    try {
      return await work(db.transaction(stores, mode));
    } catch {
      return otherwise; // the browser refused (storage full, cleared meanwhile): the page goes on without the copy
    }
  };

  return {
    readList: () =>
      using(['list'], 'readonly', async (transaction) => {
        const store = transaction.objectStore('list');
        // Pages from older builds still replace 'sessions'. Use it only until the first new base is saved.
        const [base, updates] = await Promise.all([result(store.get('base')), result(store.get('updates'))]);
        if (base === undefined) return restoredList(await result(store.get('sessions')), undefined);
        return restoredList(base, listUpdates(updates));
      }, undefined),
    saveList: (sessions, cursor, delta) =>
      using(['list'], 'readwrite', async (transaction) => {
        // Check what the previous writer saved and save both records in the same transaction across tabs.
        const store = transaction.objectStore('list');
        const previous = listUpdates(await result(store.get('updates')));
        const write = listWrite({ sessions, ...cursor, savedAt: Date.now() }, delta, previous);
        if (write === undefined) return;
        if (write.full) await result(store.put(write.full, 'base'));
        await result(store.put(write.updates, 'updates'));
      }, undefined),
    readFeed: (sessionId) =>
      using(['feeds'], 'readonly', async (transaction) => {
        const value = await result(transaction.objectStore('feeds').get(sessionId));
        return isSavedFeed(value) ? value : undefined;
      }, undefined),
    saveFeed: (sessionId, feed) =>
      using(['feeds', 'marks'], 'readwrite', async (transaction) => {
        const feeds = transaction.objectStore('feeds');
        const marks = transaction.objectStore('marks');
        await result(feeds.put(feed, sessionId));
        await result(marks.put({ lastActivity: feed.lastActivity, savedAt: feed.savedAt }, sessionId));
        const kept = await readMarks(marks);
        const oldest = [...kept].sort(([, a], [, b]) => b.savedAt - a.savedAt).slice(keptFeeds);
        for (const [id] of oldest) {
          await result(feeds.delete(id));
          await result(marks.delete(id));
        }
      }, undefined),
    marks: () => using(['marks'], 'readonly', (transaction) => readMarks(transaction.objectStore('marks')), new Map()),
  };
}

/** @returns {Promise<IDBDatabase>} */
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of ['list', 'feeds', 'marks']) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(`IndexedDB ${databaseName} did not open`));
  });
}

/**
 * @param {IDBObjectStore} store
 * @returns {Promise<Map<string, SavedMark>>}
 */
async function readMarks(store) {
  const [keys, values] = await Promise.all([result(store.getAllKeys()), result(store.getAll())]);
  return new Map(keys.flatMap((key, index) => (typeof key === 'string' && isSavedMark(values[index]) ? [[key, values[index]]] : [])));
}

/**
 * @template T
 * @param {IDBRequest<T>} request
 * @returns {Promise<T>}
 */
function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('An IndexedDB request failed'));
  });
}

/**
 * @param {unknown} value
 * @returns {value is SavedFeed}
 */
function isSavedFeed(value) {
  return isSavedMark(value) && 'entries' in value && Array.isArray(value.entries) && 'earlier' in value && typeof value.earlier === 'number' && (!('token' in value) || value.token === undefined || typeof value.token === 'string');
}

/**
 * @param {unknown} value
 * @returns {value is SavedMark}
 */
function isSavedMark(value) {
  return typeof value === 'object' && value !== null && 'savedAt' in value && typeof value.savedAt === 'number' && 'lastActivity' in value && (value.lastActivity === undefined || typeof value.lastActivity === 'number');
}
