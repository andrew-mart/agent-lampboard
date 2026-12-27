// @ts-check
// Files pinned beside a session — in the outline, under its notes — opened in the side panel at a click: pinned to the
// session's project folder, every session in it showing them, or to the session alone; the last pinned first. The
// /api/pins contract, shared with the server.
import { isRecord, text } from './narrow.js';

/**
 * @typedef {'folder' | 'session'} PinScope — the session's project folder, or the session alone
 * @typedef {{ path: string, at: string, name?: string, kind?: 'folder' }} Pin — path: the file's or folder's, as the side
 *   panel opened it, or as typed, whole though it was typed from the home folder; at: when it was pinned; name: given it in
 *   the list by hand, the file's own unchanged; kind: a folder pinned — none for a file
 * @typedef {{ action: 'add', pin: Pin } | { action: 'remove', path: string } | { action: 'name', path: string, name: string } | { action: 'move', path: string, before: string | undefined }} PinChange
 *   — name: the pin named so, a blank name giving back the file's; move: the pin put before the one at before, or —
 *   none, or one not in the list — at its end
 * @typedef {{ desk?: string, home?: string, folder: readonly Pin[], session: readonly Pin[] }} SessionPins — a session's pins:
 *   its desk's, its own; desk: the desk's file, none where the session has no desk; home: the home folder of the viewer's
 *   computer, not known until the viewer has told it
 */

/**
 * A path as pins are compared: whole though it is written from the home folder, if that is known; with forward slashes, and
 * without the one that a folder's may end in; a Windows path in one case.
 * @param {string} path
 * @param {string} [home] - the home folder
 */
export function pinKey(path, home) {
  const whole = home === undefined ? path : path.replace(/^~(?=[\\/])/, () => home.replace(/[\\/]+$/, ''));
  const slashed = withoutEndSlash(whole).replaceAll('\\', '/');
  return /^[a-z]:\//i.test(slashed) ? slashed.toLowerCase() : slashed;
}

/** A folder's path without the slash it may end in — a root's kept, ~/ too. @param {string} path */
const withoutEndSlash = (path) => path.replace(/(?<=[^\\/:~])[\\/]+$/, '');

/**
 * A file pinned goes first, once however its path is written; unpinned, it is gone however it is written; moved, it goes
 * where it is put, among the others as they are.
 * @param {readonly Pin[]} list
 * @param {PinChange} change
 * @param {string} [home] - the home folder, for paths written from there (pinKey)
 * @returns {readonly Pin[]}
 */
export function changePins(list, change, home) {
  /** @param {string} path @returns {(pin: Pin) => boolean} */
  const isAt = (path) => (pin) => pinKey(pin.path, home) === pinKey(path, home);
  switch (change.action) {
    case 'add':
      return list.some(isAt(change.pin.path)) ? list : [change.pin, ...list];
    case 'remove':
      return list.filter((pin) => !isAt(change.path)(pin));
    case 'name':
      return list.map((pin) => (isAt(change.path)(pin) ? named(pin, change.name) : pin));
    case 'move':
      return moved(list, isAt(change.path), change.before === undefined ? undefined : isAt(change.before));
    default:
      return exhaustive(change);
  }
}

/**
 * The list with a pin put before another — none, or one not in the list: at its end; a pin not in the list moves nothing.
 * @param {readonly Pin[]} list
 * @param {(pin: Pin) => boolean} isIt
 * @param {((pin: Pin) => boolean) | undefined} isBefore
 * @returns {readonly Pin[]}
 */
function moved(list, isIt, isBefore) {
  const pin = list.find(isIt);
  if (pin === undefined) return list;
  const rest = list.filter((one) => one !== pin);
  const at = isBefore === undefined ? -1 : rest.findIndex(isBefore);
  return at === -1 ? [...rest, pin] : [...rest.slice(0, at), pin, ...rest.slice(at)];
}

/**
 * What a pinned file is listed by: the name given it, else its file's name.
 * @param {Pin} pin
 * @returns {string}
 */
export function pinLabel(pin) {
  return pin.name ?? pin.path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? pin.path;
}

/**
 * The pin under a name — its words, without the spaces around them — or under none, a blank name being none.
 * @param {Pin} pin
 * @param {string | undefined} name
 * @returns {Pin}
 */
function named({ name: _was, ...pin }, name) {
  const words = name?.trim() ?? '';
  return words === '' ? pin : { ...pin, name: words };
}

/**
 * Where a file is pinned.
 * @param {SessionPins} pins
 * @param {string} path
 * @returns {PinScope[]}
 */
export function scopesOf(pins, path) {
  /** @type {readonly PinScope[]} */
  const scopes = ['folder', 'session'];
  return scopes.filter((scope) => pins[scope].some((pin) => pinKey(pin.path, pins.home) === pinKey(path, pins.home)));
}

/**
 * Pins from stored JSON — the server's file — a pin of any other shape left out.
 * @param {unknown} stored
 * @returns {readonly Pin[]}
 */
export function parsePins(stored) {
  if (!Array.isArray(stored)) return [];
  return stored.filter(isRecord).flatMap((item) => {
    const path = text(item.path);
    const at = text(item.at);
    if (path === undefined || path.trim() === '' || at === undefined) return [];
    return [named(item.kind === 'folder' ? { path, at, kind: 'folder' } : { path, at }, text(item.name))];
  });
}

/**
 * A pin as what is at its path: a folder's marked so, its path without the slash it may end in — a root's kept, ~/
 * too; a file's unmarked, whatever the page said.
 * @param {Pin} pin
 * @param {'file' | 'folder'} kind — what the viewer found there
 * @returns {Pin}
 */
export function pinAsFound({ kind: _said, ...pin }, kind) {
  return kind === 'folder' ? { ...pin, path: withoutEndSlash(pin.path), kind: 'folder' } : pin;
}

/**
 * The /api/pins reply: a session's pins, its desk's and its own; a reply of another shape is none of either.
 * @param {unknown} json
 * @returns {SessionPins}
 */
export function parseSessionPins(json) {
  if (!isRecord(json)) return { folder: [], session: [] };
  const [desk, home] = [text(json.desk), text(json.home)];
  return { ...(desk === undefined ? {} : { desk }), ...(home === undefined ? {} : { home }), folder: parsePins(json.folder), session: parsePins(json.session) };
}

/**
 * A change the page sends; anything of another shape — undefined.
 * @param {unknown} value
 * @returns {PinChange | undefined}
 */
export function parsePinChange(value) {
  if (!isRecord(value)) return undefined;
  const path = text(value.path);
  if (value.action === 'remove' && path !== undefined) return { action: 'remove', path };
  if (value.action === 'name' && path !== undefined && typeof value.name === 'string') return { action: 'name', path, name: value.name };
  if (value.action === 'move' && path !== undefined) return { action: 'move', path, before: text(value.before) };
  const [pin] = value.action === 'add' ? parsePins([value.pin]) : [];
  return pin === undefined ? undefined : { action: 'add', pin };
}

/**
 * @param {never} value
 * @returns {never}
 */
function exhaustive(value) {
  throw new Error(`Unexpected change of the pins ${JSON.stringify(value)}`);
}

/**
 * @typedef {{ folder: string, start: string }} PathTyped — a path being typed: the folder it is typed in, up to its last
 *   slash, and the start of the name after it
 * @typedef {{ path: string, name: string, kind: 'folder' | 'file' }} PathOffer — a folder's path ends with a slash, to go
 *   on into it
 */

/**
 * Where a path being typed to pin goes on from: the folder up to its last slash, the name's start after it; none for a
 * path not whole yet — no drive, no / or ~/ — which no folder is listed for.
 * @param {string} typed
 * @returns {PathTyped | undefined}
 */
export function pathTyped(typed) {
  const at = Math.max(typed.lastIndexOf('/'), typed.lastIndexOf('\\'));
  const folder = typed.slice(0, at + 1);
  return at === -1 || !/^(?:[a-zA-Z]:[\\/]|[\\/]|~[\\/])/.test(folder) ? undefined : { folder, start: typed.slice(at + 1) };
}

/**
 * The paths offered for one being typed: the folder's entries whose names start as typed, in any case, the folders
 * first — each ending with the slash typed, to go on into it — and hidden ones only for a dot typed.
 * @param {PathTyped} where
 * @param {readonly import('./project.js').FolderEntry[]} entries — the folder's
 * @returns {PathOffer[]}
 */
export function pathOffers({ folder, start }, entries) {
  const slash = folder.slice(-1);
  const wanted = start.toLowerCase();
  const fitting = entries.filter((entry) => entry.name.toLowerCase().startsWith(wanted) && (!entry.name.startsWith('.') || start.startsWith('.')));
  return [...fitting.filter((entry) => entry.kind === 'folder'), ...fitting.filter((entry) => entry.kind === 'file')].map((entry) => ({
    path: `${folder}${entry.name}${entry.kind === 'folder' ? slash : ''}`,
    name: entry.name,
    kind: entry.kind,
  }));
}

/**
 * The pins as listed beside the session: those pinned to it first, then its desk's, each once — one pinned to both with
 * the session's — with where each is pinned.
 * @param {SessionPins} pins
 * @returns {readonly { pin: Pin, scopes: readonly PinScope[] }[]}
 */
export function pinsListed(pins) {
  /** @type {Map<string, { pin: Pin, scopes: PinScope[] }>} */
  const listed = new Map();
  for (const [scope, pinned] of /** @type {const} */ ([['session', pins.session], ['folder', pins.folder]])) {
    for (const pin of pinned) {
      const key = pinKey(pin.path, pins.home);
      const known = listed.get(key);
      listed.set(key, known === undefined ? { pin, scopes: [scope] } : { ...known, scopes: [...known.scopes, scope] });
    }
  }
  return [...listed.values()];
}

/**
 * A pin let go at a place among the pins as listed: in each list it is in, it goes before the first pin of that list
 * listed after the place — none such, to that list's end. It stays in its lists: one of the session's let go among the
 * desk's goes to the end of the session's, one of the desk's let go among the session's to the start of the desk's.
 * @param {SessionPins} pins
 * @param {string} path — the pin's
 * @param {number} place — between the pins as listed, the one moved among them: 0 before the first
 * @returns {readonly { scope: PinScope, change: PinChange }[]}
 */
export function pinMoves(pins, path, place) {
  const after = pinsListed(pins)
    .slice(place)
    .filter(({ pin }) => pinKey(pin.path, pins.home) !== pinKey(path, pins.home));
  return scopesOf(pins, path).map((scope) => ({ scope, change: { action: 'move', path, before: after.find(({ scopes }) => scopes.includes(scope))?.pin.path } }));
}
