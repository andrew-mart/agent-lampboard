// @ts-check
// The files pinned beside a session, kept by the viewer: its desk's — every session at the desk shows them (server/desks.js)
// — and its own (~/.agent-lampboard/pins.json).
import { changePins, parseSessionPins, pinMoves, scopesOf } from '../model/pins.js';
import { createViewerStore } from './viewer-store.js';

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
 * @param {string} sessionId
 * @param {(pins: SessionPins) => void} onChange — the pins as they stand, each time they change
 * @param {() => void} onDeskWrite — a change was written to the desk: the first one makes it
 */
export function createPinsStore(sessionId, onChange, onDeskWrite) {
  const pins = createViewerStore({
    address: '/api/pins',
    session: sessionId,
    parse: parseSessionPins,
    /** @param {SessionPins} now @param {{ scope: PinScope, change: PinChange }} made @returns {SessionPins} */
    apply: (now, { scope, change }) => ({ ...now, [scope]: changePins(now[scope], change) }),
    body: (made) => made,
    refusals: pinRefusals,
  });
  pins.onChange(onChange);
  /** @param {PinScope} scope @param {PinChange} change @returns {Promise<PinOutcome>} */
  const change = async (scope, change) => {
    const outcome = await pins.change({ scope, change });
    if (!outcome.ok) return outcome.error === 'not-found' || outcome.error === 'not-absolute' ? outcome.error : 'failed';
    if (scope === 'folder') onDeskWrite();
    return 'pinned';
  };
  return {
    /** The pins as they stand now. */
    now: pins.now,
    /** What was changed told at once: whether the viewer has all of it. */
    flush: pins.flush,
    /** The pins read anew: another desk taken up. */
    reload: pins.reload,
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
      for (const scope of scopesOf(pins.now(), path)) void change(scope, { action: 'remove', path });
    },
    /** A pinned file named in the list — a blank name giving back the file's — wherever it is pinned. @param {string} path @param {string} name */
    rename(path, name) {
      for (const scope of scopesOf(pins.now(), path)) void change(scope, { action: 'name', path, name });
    },
    /**
     * A pin let go at another place in the list, as model/pins.js lists them: moved in each list it is in (pinMoves).
     * @param {string} path @param {number} place — between the pins as listed, 0 before the first
     */
    move(path, place) {
      for (const { scope, change: made } of pinMoves(pins.now(), path, place)) void change(scope, made);
    },
    dispose: pins.dispose,
  };
}
