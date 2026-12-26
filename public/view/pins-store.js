// @ts-check
// The files pinned beside a session, kept by the viewer's server (~/.agent-lampboard/pins.json): its project
// folder's — every session in it shows them, on every device — and its own. A change shows at once; the server's reply
// then replaces them. Coming back to the window reloads them, so a file pinned elsewhere appears. A reply asked for
// before the latest change — the pins reloaded, an earlier change's — comes without it and is dropped.
import { changePins, parseSessionPins, pinMoves, scopesOf } from '../model/pins.js';
import { isRecord } from '../model/narrow.js';

/**
 * @typedef {import('../model/pins.js').SessionPins} SessionPins
 * @typedef {import('../model/pins.js').PinScope} PinScope
 * @typedef {import('../model/pins.js').PinChange} PinChange
 * @typedef {'pinned' | 'not-found' | 'not-absolute' | 'failed'} PinOutcome — how a change went: done, or refused — no
 *   file or folder at the path, a path not absolute — or the viewer not answering
 */

/** Why a file or folder was not pinned — a path typed in the outline, the one shown in the side panel. */
/** @type {Readonly<Record<Exclude<PinOutcome, 'pinned'>, string>>} */
export const pinRefusals = {
  'not-found': 'Nothing there: no file or folder.',
  'not-absolute': 'The whole path, please: from a drive, from /, or from ~/.',
  failed: 'The viewer did not answer.',
};

/**
 * @param {string} sessionId — the server knows its folder
 * @param {(pins: SessionPins) => void} onChange — the pins as they stand, each time they change
 * @param {() => void} [onDeskWrite]
 */
export function createPinsStore(sessionId, onChange, onDeskWrite = () => undefined) {
  /** @type {SessionPins} */
  let pins = { folder: [], session: [] };
  /** @param {SessionPins} next */
  const show = (next) => {
    pins = next;
    onChange(next);
  };
  /** The changes made: a reply asked for before the latest one would take it away. */
  let changes = 0;
  const load = async () => {
    const asked = changes;
    const response = await fetch(`/api/pins?session=${sessionId}`).catch(() => undefined);
    if (response?.ok && asked === changes) show(parseSessionPins(await response.json()));
  };
  /** @param {PinScope} scope @param {PinChange} change @returns {Promise<PinOutcome>} */
  const change = async (scope, change) => {
    const made = ++changes;
    show({ ...pins, [scope]: changePins(pins[scope], change) });
    const saved = await sendChange(sessionId, scope, change);
    if (made === changes) {
      if (saved.ok) {
        show(saved.pins);
        if (scope === 'folder') onDeskWrite();
      } else void load();
    }
    return saved.ok ? 'pinned' : saved.error;
  };
  const comeBack = () => void load();
  window.addEventListener('focus', comeBack);
  comeBack();
  return {
    /** The pins as they stand now. */
    now: () => pins,
    /** The pins read anew, another desk taken up: a reply asked for on the one before is dropped, as before a change. */
    reload() {
      changes += 1;
      void load();
    },
    /**
     * A file pinned to the session's project folder, or to the session alone: shown at once, gone again if the viewer
     * finds no file at the path — a path typed by hand.
     * @param {PinScope} scope @param {string} path
     * @returns {Promise<PinOutcome>}
     */
    pin(scope, path) {
      return change(scope, { action: 'add', pin: { path, at: new Date().toISOString() } });
    },
    /** A file unpinned from everywhere it is pinned. @param {string} path */
    unpin(path) {
      for (const scope of scopesOf(pins, path)) void change(scope, { action: 'remove', path });
    },
    /** A pinned file named in the list — a blank name giving back the file's — wherever it is pinned. @param {string} path @param {string} name */
    rename(path, name) {
      for (const scope of scopesOf(pins, path)) void change(scope, { action: 'name', path, name });
    },
    /**
     * A pin let go at another place in the list, as model/pins.js lists them: moved in each list it is in (pinMoves).
     * @param {string} path @param {number} place — between the pins as listed, 0 before the first
     */
    move(path, place) {
      for (const { scope, change: made } of pinMoves(pins, path, place)) void change(scope, made);
    },
    dispose() {
      window.removeEventListener('focus', comeBack);
    },
  };
}

/**
 * @param {string} sessionId
 * @param {PinScope} scope
 * @param {PinChange} change
 * @returns {Promise<{ ok: true, pins: SessionPins } | { ok: false, error: Exclude<PinOutcome, 'pinned'> }>} — the session's
 *   pins as the server keeps them now, or why the change was not made
 */
async function sendChange(sessionId, scope, change) {
  const response = await fetch('/api/pins', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Viewer': '1' },
    body: JSON.stringify({ session: sessionId, scope, change }),
  }).catch(() => undefined);
  /** @type {unknown} */
  const json = await response?.json().catch(() => undefined);
  if (response?.ok === true) return { ok: true, pins: parseSessionPins(json) };
  const error = isRecord(json) ? json.error : undefined;
  return { ok: false, error: error === 'not-found' || error === 'not-absolute' ? error : 'failed' };
}
