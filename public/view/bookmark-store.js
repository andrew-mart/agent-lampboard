// @ts-check
// The messages flagged in a session, kept by the viewer (~/.agent-lampboard/bookmarks.json).
import { changeBookmarks, parseBookmarks } from '../model/bookmarks.js';
import { tellViewer } from './ask-viewer.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {import('../model/bookmarks.js').Bookmark} Bookmark
 * @typedef {object} BookmarkStore
 * @property {() => readonly Bookmark[]} list
 * @property {(id: string) => boolean} has — whether a message is flagged, by its id
 * @property {(bookmark: Bookmark) => void} toggle
 * @property {(listener: () => void) => () => void} onChange — called each time they change, until the function given back is
 *   called
 * @property {() => void} dispose
 */

/**
 * @param {string} sessionId
 * @returns {BookmarkStore}
 */
export function createBookmarkStore(sessionId) {
  const bookmarks = createViewerStore({ address: '/api/bookmarks', session: sessionId, parse: parseBookmarks, apply: changeBookmarks });
  /** @param {string} id */
  const has = (id) => bookmarks.now().some((bookmark) => bookmark.id === id);
  return {
    list: bookmarks.now,
    has,
    toggle: (bookmark) => void bookmarks.change(has(bookmark.id) ? { action: 'remove', id: bookmark.id } : { action: 'add', bookmark }),
    onChange: bookmarks.onChange,
    dispose: bookmarks.dispose,
  };
}

/**
 * Bookmarks this browser kept itself before they moved to the server: each session's are sent to the server
 * and, once it has them, removed from the browser.
 * @returns {Promise<void>}
 */
export async function moveLocalBookmarksToServer() {
  for (const key of localKeys()) {
    const sessionId = /^viewer\.bookmarks\.(.+)$/.exec(key)?.[1];
    if (sessionId === undefined) continue;
    const changes = parseBookmarks(readJson(key)).map((bookmark) => ({ action: 'add', bookmark }));
    const answers = await Promise.all(changes.map((change) => tellViewer('/api/bookmarks', { session: sessionId, change })));
    // the viewer answers a change it made with the session's bookmarks
    if (answers.every(Array.isArray)) removeKey(key);
  }
}

/** @returns {string[]} */
function localKeys() {
  try {
    return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? '');
  } catch {
    return []; // storage is unavailable — nothing to move
  }
}

/**
 * @param {string} key
 * @returns {unknown}
 */
function readJson(key) {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? undefined : JSON.parse(stored);
  } catch {
    return undefined; // the record is corrupt — nothing to move
  }
}

/** @param {string} key */
function removeKey(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // storage is unavailable — the bookmarks are sent again next time, which changes nothing
  }
}
