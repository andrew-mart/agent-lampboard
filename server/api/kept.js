// @ts-check
// What the viewer keeps for its user, the same on every device: of a session the messages marked and checked, the prompts set
// aside for later, the files pinned beside it, the notes on its desk; of herdr's panes which answers were seen, and which are
// kept lit; of its tabs when each was opened last; of each agent what its new sessions start with. A change is answered by what is
// kept after it.
import { homedir } from 'node:os';
import { parseBookmarkChange } from '../../public/model/bookmarks.js';
import { parseCheckChange } from '../../public/model/checks.js';
import { isPaneId, isTabId } from '../../public/model/ids.js';
import { parseLaterChange } from '../../public/model/later.js';
import { text } from '../../public/model/narrow.js';
import { parseNoteChange } from '../../public/model/notes.js';
import { parsePinChange, pinAsFound } from '../../public/model/pins.js';
import { startChangeOf } from '../../public/model/start-choices.js';
import { pinnableThere } from '../computers.js';
import { pinnableAt } from '../files.js';
import { fieldsOf, refuse, sendJson, sendRevalidated } from '../http.js';
import { folderAt } from '../project.js';
import { inTrouble, isTrouble } from '../state-file.js';

/**
 * @typedef {import('../http.js').Told} Told
 * @typedef {Told & import('../http.js').OfSession} ToldOfSession
 * @typedef {import('../desks.js').DeskShown | import('../desks.js').DeskUnread} DeskTold
 *
 * @typedef {object} KeptDeps
 * @property {Pick<import('../viewer-state.js').ViewerState, 'agyCompact' | 'bookmarks' | 'checks' | 'kept' | 'lastOpened' | 'later' | 'pins' | 'seen' | 'startChoices'>} state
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
      '/api/last-opened': async ({ response }) => sendRevalidated(response, await state.lastOpened.all()),
      '/api/start-choices': async ({ response }) => sendJson(response, { choices: await state.startChoices.all() }),
    },
    topics: { seen: state.seen.all, kept: state.kept.all, 'last-opened': state.lastOpened.all },
    post: {
      // an answer seen in a page: its lamp goes out on every device
      '/api/seen': async ({ body, response }) => {
        const { pane, count } = fieldsOf(body);
        if (!isPaneId(pane) || !isCount(count)) return refuse(response, 400, 'Bad answer seen');
        await state.seen.set(pane, count);
        return sendJson(response, { ok: true });
      },
      // an agent kept lit to come back to, or with no count — null — its mark taken off
      '/api/kept': async ({ body, response }) => {
        const { pane, count } = fieldsOf(body);
        if (!isPaneId(pane) || !(isCount(count) || count === null)) return refuse(response, 400, 'Bad mark to keep lit');
        await state.kept.set(pane, count ?? undefined);
        return sendJson(response, { ok: true });
      },
      // a tab opened in a page: at, by its clock, which may be ahead. It may be told again, after a later one of another device
      '/api/last-opened': async ({ body, response }) => {
        const { tab, at } = fieldsOf(body);
        if (!isTabId(tab) || !isCount(at)) return refuse(response, 400, 'Bad time of a tab opened');
        const time = Math.min(at, Date.now());
        if (time > ((await state.lastOpened.get(tab)) ?? 0)) await state.lastOpened.set(tab, time);
        return sendJson(response, { ok: true });
      },
      // the model and the effort that an agent's new sessions start with, or with null its own again
      '/api/start-choices': async ({ body, response }) => {
        const change = startChangeOf(fieldsOf(body));
        if (change === undefined) return refuse(response, 400, 'Bad choice of a model to start with');
        await state.startChoices.set(change.agent, change.choice);
        return sendJson(response, { ok: true });
      },
    },
    ofSession: {
      get: {
        '/api/bookmarks': async ({ session, response }) => sendJson(response, await state.bookmarks.list(session)),
        '/api/checks': async ({ session, response }) => sendJson(response, await state.checks.list(session)),
        '/api/later': async ({ session, response }) => sendJson(response, await state.later.list(session)),
        '/api/notes': onDesk(async ({ url, session, response }) => sendJson(response, notesFor(url, await (tellsDesk(url) ? desks.own(session) : desks.at(session))))),
        // the changes of a desk's notes, the latest first: ?desk= names the one, as the page was told it
        '/api/notes/history': async ({ url, session, response }) => sendJson(response, (await desks.at(session, url.searchParams.get('desk') ?? undefined)).history),
        '/api/pins': onDesk(async ({ session, response }) => sendJson(response, await pinsWith(session, await desks.own(session)))),
        '/api/desk': async ({ session, response }) => sendJson(response, await deskOf(session)),
        // where an agy session compacts: null where agy has it as it is
        '/api/agy-compact': async ({ session, response }) => sendJson(response, { compactAt: (await state.agyCompact.get(session)) ?? null }),
      },
      post: {
        '/api/bookmarks': changing(parseBookmarkChange, state.bookmarks.change, 'Bad bookmark change'),
        '/api/checks': changing(parseCheckChange, state.checks.change, 'Bad check change'),
        '/api/later': changing(parseLaterChange, state.later.change, 'Bad change of the prompts set aside'),
        '/api/notes': onDesk(changeNotes),
        '/api/notes/move': moveNote,
        '/api/pins': onDesk(changePins),
        '/api/desk': changeDesk,
      },
    },
  };

  /**
   * A change of a list told by a page.
   * @template Change
   * @param {(told: unknown) => Change | undefined} parse
   * @param {(session: string, change: Change) => Promise<readonly unknown[]>} change — gives the list after it
   * @param {string} refusal
   * @returns {(told: ToldOfSession) => Promise<void>} — told: { change }
   */
  function changing(parse, change, refusal) {
    return async ({ session, body, response }) => {
      const asked = parse(fieldsOf(body).change);
      return asked === undefined ? refuse(response, 400, refusal) : sendJson(response, await change(session, asked));
    };
  }

  /**
   * Answers what is on a desk, or a change of it. It fails only where nothing was done: the page goes on telling a change until it is
   * made. In trouble with the file of a desk, the page is told all the same at which one its session is by now: what is changed there
   * meanwhile waits for that one, and for no other that is taken up since.
   * @template {import('../http.js').Asked & import('../http.js').OfSession} Request
   * @param {(asked: Request) => Promise<void>} answer
   * @returns {(asked: Request) => Promise<void>}
   */
  function onDesk(answer) {
    return async (asked) => {
      try {
        await answer(asked);
      } catch (error) {
        if (!isTrouble(error)) throw error;
        await sendJson(asked.response, { ok: false, error: 'viewer-failed', ...placeOf(await desks.own(asked.session)), why: error.message }, 500);
      }
    };
  }

  /**
   * A change of the notes on a desk.
   * @param {ToldOfSession} told — { desk: the file of the one that the page showed as it was made, none from an older page, change }
   */
  async function changeNotes({ url, session, body, response }) {
    const fields = fieldsOf(body);
    const change = parseNoteChange(fields.change);
    if (change === undefined) return refuse(response, 400, 'Bad change of the notes');
    const desk = await desks.changeNotes(session, change, text(fields.desk));
    return desk === undefined ? refuse(response, 404, noDeskFolder) : sendJson(response, notesFor(url, desk));
  }

  /** A note put on another desk: the notes left. @param {ToldOfSession} told — { id, desk: the one it is on, as for a change, to: the other's file } */
  async function moveNote({ session, body, response }) {
    const { id, desk, to } = fieldsOf(body);
    const left = typeof id === 'string' && typeof to === 'string' ? await desks.moveNote(session, id, to, text(desk)) : undefined;
    return left === undefined ? refuse(response, 404, "No such note on the session's desk, or no such desk to put it on") : sendJson(response, left);
  }

  /**
   * The files pinned beside a session: its desk's, and its own; of what cannot be read, why. The page may know a file by its path from
   * the home folder.
   * @param {string} session
   * @param {DeskTold} desk
   */
  async function pinsWith(session, desk) {
    const ofDesk = 'why' in desk ? { why: desk.why } : { folder: desk.pins };
    const own = await state.pins.list(session).then((pins) => ({ session: pins }), inTrouble((why) => ({ why })));
    return { ...placeOf(desk), home: homedir(), ...ofDesk, ...own };
  }

  /**
   * A file pinned beside the session, or unpinned: on its desk — folder — or for it alone.
   * @param {ToldOfSession} told — { scope: 'folder' | 'session', desk: as for a change of the notes, change }
   */
  async function changePins({ session, body, request, response }) {
    const fields = fieldsOf(body);
    const { scope } = fields;
    const asked = parsePinChange(fields.change);
    if ((scope !== 'folder' && scope !== 'session') || asked === undefined) return refuse(response, 400, 'Bad change of the pinned files');
    let change = asked;
    if (asked.action === 'add') {
      // a file or folder pinned is one there — a path typed by hand may name none — and pinned as what it is, by its whole path
      const found = await pinnable(asked.pin.path, request);
      if (!found.ok) return sendJson(response, { ok: false, error: found.error }, statusOf[found.error]);
      change = { ...asked, pin: pinAsFound({ ...asked.pin, path: found.path }, found.kind) };
    }
    if (scope === 'session') await state.pins.change(session, change);
    const desk = await (scope === 'session' ? desks.own(session) : desks.changePins(session, change, text(fields.desk)));
    return desk === undefined ? refuse(response, 404, noDeskFolder) : sendJson(response, await pinsWith(session, desk));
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
    const { current, offered, was } = await desks.state(session);
    return { current: current ?? null, was, offered };
  }

  /**
   * Another desk taken up by the session, one made anew in the folder the session started in, or its desk put in another
   * folder, which is there.
   * @param {ToldOfSession} told — { action: 'choose', path: the desk's file }, { action: 'create', name } or
   *   { action: 'move', path: that of the desk the page shows, none from an older page, folder }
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
      const moved = await desks.move(session, there.path, path);
      if (!moved.ok) return sendJson(response, moved, moved.error === 'exists' ? 409 : 404);
    } else {
      return refuse(response, 400, 'Bad change of the desk');
    }
    return sendJson(response, { ok: true, ...(await deskOf(session)) });
  }
}

/**
 * The notes on a desk as a page takes them, or why they cannot be read.
 * @param {URL} url
 * @param {DeskTold} desk
 */
function notesFor(url, desk) {
  if ('why' in desk) return { ...placeOf(desk), why: desk.why };
  return tellsDesk(url) ? { ...placeOf(desk), notes: desk.notes } : desk.notes;
}

/** Which desk it is, and by what other names a page may know it. @param {DeskTold} desk */
function placeOf({ path, was }) {
  return { desk: path, was };
}

/** Whether a page is told which desk the notes are on: one loaded before they told that is told them alone. @param {URL} url */
function tellsDesk(url) {
  return url.searchParams.get('with') === 'desk';
}

/** @param {unknown} count — herdr's, of the changes of an agent's state, or a time, ms @returns {count is number} */
function isCount(count) {
  return typeof count === 'number' && Number.isSafeInteger(count);
}
