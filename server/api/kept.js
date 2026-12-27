// @ts-check
// What the viewer keeps for its user, the same on every device: of a session the messages marked and checked, the prompts set
// aside for later, the files pinned beside it, the notes on its desk; of herdr's panes which answers were seen, and which are
// kept lit. A change is answered by what is kept after it.
import { homedir } from 'node:os';
import { parseBookmarkChange } from '../../public/model/bookmarks.js';
import { parseCheckChange } from '../../public/model/checks.js';
import { parseLaterChange } from '../../public/model/later.js';
import { text } from '../../public/model/narrow.js';
import { parseNoteChange } from '../../public/model/notes.js';
import { parsePinChange, pinAsFound } from '../../public/model/pins.js';
import { pinnableThere } from '../computers.js';
import { pinnableAt } from '../files.js';
import { fieldsOf, refuse, sendJson, sendRevalidated } from '../http.js';
import { folderAt } from '../project.js';

/**
 * @typedef {import('../http.js').Told} Told
 * @typedef {Told & import('../http.js').OfSession} ToldOfSession
 *
 * @typedef {object} KeptDeps
 * @property {Pick<import('../viewer-state.js').ViewerState, 'agyCompact' | 'bookmarks' | 'checks' | 'kept' | 'later' | 'pins' | 'seen'>} state
 * @property {import('../desks.js').Desks} desks
 * @property {(request: import('../http.js').IncomingMessage) => import('../computers.js').Computers} computersOf The other
 *   computers whose files open here, as a request has them: one of theirs may be pinned.
 */

const noDeskFolder = 'No folder known for the session to keep its desk in';
/** What HTTP says when a path to pin is refused. */
const statusOf = { 'not-absolute': 400, 'not-found': 404, 'computer-away': 502 };

/**
 * @param {KeptDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function keptAddresses({ state, desks, computersOf }) {
  return {
    get: {
      '/api/seen': async ({ response }) => sendRevalidated(response, await state.seen.all()),
      '/api/kept': async ({ response }) => sendRevalidated(response, await state.kept.all()),
    },
    topics: { seen: state.seen.all, kept: state.kept.all },
    post: {
      // an answer seen in a page: its lamp goes out on every device
      '/api/seen': async ({ body, response }) => {
        const { pane, count } = fieldsOf(body);
        if (!isPaneTold(pane) || !isCount(count)) return refuse(response, 400, 'Bad answer seen');
        await state.seen.set(pane, count);
        return sendJson(response, { ok: true });
      },
      // an agent kept lit to come back to, or with no count — null — its mark taken off
      '/api/kept': async ({ body, response }) => {
        const { pane, count } = fieldsOf(body);
        if (!isPaneTold(pane) || !(isCount(count) || count === null)) return refuse(response, 400, 'Bad mark to keep lit');
        await state.kept.set(pane, count ?? undefined);
        return sendJson(response, { ok: true });
      },
    },
    ofSession: {
      get: {
        '/api/bookmarks': async ({ session, response }) => sendJson(response, await state.bookmarks.list(session)),
        '/api/checks': async ({ session, response }) => sendJson(response, await state.checks.list(session)),
        '/api/later': async ({ session, response }) => sendJson(response, await state.later.list(session)),
        '/api/notes': async ({ session, response }) => sendJson(response, await desks.notes(session)),
        // the changes of the desk's notes, the latest first
        '/api/notes/history': async ({ session, response }) => sendJson(response, await desks.history(session)),
        '/api/pins': async ({ session, response }) => sendJson(response, await pinsOf(session)),
        '/api/desk': async ({ session, response }) => sendJson(response, await deskOf(session)),
        // where an agy session compacts: null where agy has it as it is
        '/api/agy-compact': async ({ session, response }) => sendJson(response, { compactAt: (await state.agyCompact.get(session)) ?? null }),
      },
      post: {
        '/api/bookmarks': changing(parseBookmarkChange, state.bookmarks.change, 'Bad bookmark change'),
        '/api/checks': changing(parseCheckChange, state.checks.change, 'Bad check change'),
        '/api/later': changing(parseLaterChange, state.later.change, 'Bad change of the prompts set aside'),
        '/api/notes': changing(parseNoteChange, desks.changeNotes, 'Bad change of the notes'),
        '/api/notes/move': moveNote,
        '/api/pins': changePins,
        '/api/desk': changeDesk,
      },
    },
  };

  /**
   * A change of a list told by a page.
   * @template Change
   * @param {(told: unknown) => Change | undefined} parse
   * @param {(session: string, change: Change) => Promise<readonly unknown[] | undefined>} change — gives the list after it; none:
   *   there is no desk for it, and no folder to make one in
   * @param {string} refusal
   * @returns {(told: ToldOfSession) => Promise<void>} — told: { change }
   */
  function changing(parse, change, refusal) {
    return async ({ session, body, response }) => {
      const asked = parse(fieldsOf(body).change);
      if (asked === undefined) return refuse(response, 400, refusal);
      const list = await change(session, asked);
      return list === undefined ? refuse(response, 404, noDeskFolder) : sendJson(response, list);
    };
  }

  /** A note of the session's desk put on another desk: the notes left. @param {ToldOfSession} told — { id, to: the other's file } */
  async function moveNote({ session, body, response }) {
    const { id, to } = fieldsOf(body);
    const left = typeof id === 'string' && typeof to === 'string' ? await desks.moveNote(session, id, to) : undefined;
    return left === undefined ? refuse(response, 404, "No such note on the session's desk, or no such desk to put it on") : sendJson(response, left);
  }

  /**
   * The files pinned beside a session: its desk's, and its own.
   * @param {string} session
   * @returns {Promise<import('../../public/model/pins.js').SessionPins>}
   */
  async function pinsOf(session) {
    return { folder: await desks.pins(session), session: await state.pins.list(session) };
  }

  /**
   * A file pinned beside the session, or unpinned: on its desk — folder — or for it alone.
   * @param {ToldOfSession} told — { scope: 'folder' | 'session', change }
   */
  async function changePins({ session, body, request, response }) {
    const fields = fieldsOf(body);
    const { scope } = fields;
    const asked = parsePinChange(fields.change);
    if ((scope !== 'folder' && scope !== 'session') || asked === undefined) return refuse(response, 400, 'Bad change of the pinned files');
    let change = asked;
    if (asked.action === 'add') {
      // a file or folder pinned is one there — a path typed by hand may name none — and pinned as what it is
      const found = await pinnable(asked.pin.path, request);
      if (!found.ok) return sendJson(response, { ok: false, error: found.error }, statusOf[found.error]);
      change = { ...asked, pin: pinAsFound(asked.pin, found.kind) };
    }
    const changed = await (scope === 'session' ? state.pins.change(session, change) : desks.changePins(session, change));
    return changed === undefined ? refuse(response, 404, noDeskFolder) : sendJson(response, await pinsOf(session));
  }

  /**
   * What is at a path to pin: on this computer, or on the other one it is on.
   * @param {string} path
   * @param {import('../http.js').IncomingMessage} request
   */
  async function pinnable(path, request) {
    const there = computersOf(request).holding([path]);
    return there === undefined ? pinnableAt(path, homedir()) : pinnableThere(there, path);
  }

  /** The session's desk — null for none yet — and the desks it can take up. @param {string} session */
  async function deskOf(session) {
    const { current, offered } = await desks.state(session);
    return { current: current ?? null, offered };
  }

  /**
   * Another desk taken up by the session, one made anew in the folder the session started in, or its desk put in another
   * folder, which is there.
   * @param {ToldOfSession} told — { action: 'choose', path: the desk's file }, { action: 'create', name } or
   *   { action: 'move', folder }
   */
  async function changeDesk({ session, body, response }) {
    const fields = fieldsOf(body);
    const [path, name, folder] = [fields.path, fields.name, fields.folder].map((value) => text(value)?.trim() || undefined);
    if (fields.action === 'choose' && path !== undefined) {
      if ((await desks.choose(session, path)) === undefined) return sendJson(response, { ok: false, error: 'no-desk' }, 404);
    } else if (fields.action === 'create' && name !== undefined) {
      if ((await desks.create(session, name)) === undefined) return sendJson(response, { ok: false, error: 'no-folder' }, 404);
    } else if (fields.action === 'move' && folder !== undefined) {
      const there = await folderAt(folder, homedir());
      if (!there.ok) return sendJson(response, { ok: false, error: there.error }, 404);
      const moved = await desks.move(session, there.path);
      if (!moved.ok) return sendJson(response, moved, moved.error === 'exists' ? 409 : 404);
    } else {
      return refuse(response, 400, 'Bad change of the desk');
    }
    return sendJson(response, { ok: true, ...(await deskOf(session)) });
  }
}

/** @param {unknown} pane — herdr's id of one @returns {pane is string} */
function isPaneTold(pane) {
  return typeof pane === 'string' && pane.length <= 100;
}

/** @param {unknown} count — herdr's, of the changes of an agent's state @returns {count is number} */
function isCount(count) {
  return typeof count === 'number' && Number.isSafeInteger(count);
}
