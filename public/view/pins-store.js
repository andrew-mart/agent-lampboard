// @ts-check
// The files pinned beside a session, kept by the viewer: its desk's — every session at the desk shows them (server/desks.js)
// — and its own (~/.agent-lampboard/pins.json). A change of its desk's belongs to the desk that showed as it was made, as one
// of the notes does (notes-store.js).
import { isAtDesk, onDeskLeft } from '../model/desks.js';
import { isRecord } from '../model/narrow.js';
import { changePins, parseSessionPins, pinMoves, scopesOf } from '../model/pins.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {import('../model/pins.js').SessionPins} SessionPins
 * @typedef {import('../model/pins.js').PinScope} PinScope
 * @typedef {import('../model/pins.js').PinChange} PinChange
 * @typedef {{ scope: PinScope, desk?: string | undefined, change: PinChange }} PinChangeMade — desk: the file of the one it was
 *   made at, for one of the desk's pins
 * @typedef {'not-found' | 'not-absolute' | 'computer-away' | 'failed'} PinRefusal — why a file or folder was not pinned:
 *   there is none at the path, the path is not absolute, the other computer it is on does not answer, or some other reason,
 *   which the page has been told
 * @typedef {'pinned' | PinRefusal} PinOutcome — how a change went
 */

/** Why a file or folder was not pinned, for whoever typed its path, or has it in the side panel. */
/** @type {Readonly<Record<PinRefusal, string>>} */
export const pinRefusals = {
  'not-found': 'Nothing there: no file or folder.',
  'not-absolute': 'The whole path, please: from a drive, from /, or from ~/.',
  'computer-away': 'The computer it is on does not answer.',
  failed: 'The viewer did not pin it.',
};
/** @param {string} error @returns {error is PinRefusal} */
const isPinRefusal = (error) => Object.hasOwn(pinRefusals, error);

/** @satisfies {Omit<import('./viewer-store.js').Kept<SessionPins, PinChangeMade>, 'session'>} */
const pinsKept = {
  address: '/api/pins',
  isKept: (/** @type {unknown} */ answer) => isRecord(answer) && Array.isArray(answer.folder),
  parse: parseSessionPins,
  /** @param {SessionPins} now @param {PinChangeMade} made @returns {SessionPins} */
  apply: (now, { scope, desk, change }) => (isAtDesk(desk, now.desk) ? { ...now, [scope]: changePins(now[scope], change, now.home) } : now),
  body: (/** @type {PinChangeMade} */ { scope, desk, change }, /** @type {SessionPins} */ now) => ({ scope, ...(scope === 'folder' ? { desk: desk ?? now.desk } : {}), change }),
  refusals: pinRefusals,
  /** @param {SessionPins} told @param {PinChangeMade} made */
  elsewhere(told, { desk, change }) {
    if (desk === undefined || isAtDesk(desk, told.desk) || change.action !== 'add') return undefined;
    // a desk that was moved has another file, and its pins
    return scopesOf(told, change.pin.path).includes('folder') ? undefined : `What you pinned ${onDeskLeft(desk)}`;
  },
};

/**
 * @param {string} sessionId
 * @param {(pins: SessionPins) => void} onChange — the pins as they stand, each time they change
 * @param {(desk: string | undefined) => void} onDeskWrite — a change was written to a desk; desk: the file of the session's own
 *   by then, as for createNotesStore
 */
export function createPinsStore(sessionId, onChange, onDeskWrite) {
  const pins = createViewerStore({ ...pinsKept, session: sessionId });
  pins.onChange(onChange);
  /** @param {PinScope} scope @param {PinChange} change @returns {Promise<PinOutcome>} */
  const change = async (scope, change) => {
    const outcome = await pins.change({ scope, ...(scope === 'folder' ? { desk: pins.now().desk } : {}), change });
    if (!outcome.ok) return isPinRefusal(outcome.error) ? outcome.error : 'failed';
    if (scope === 'folder') onDeskWrite(pins.now().desk);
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
