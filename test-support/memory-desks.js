// The desks sessions are at as a viewer in memory keeps them (memory-viewer.js, for server/desks.js): the notes, their
// history, and the files pinned on each. A session is at the first desk of its folder or one over it until it takes up
// another; the first note or file pinned where there is none makes one, named after its folder.
import { stepOf } from '../public/model/notes-history.js';
import { changeNotes, parseNoteChange } from '../public/model/notes.js';
import { changePins, parsePinChange } from '../public/model/pins.js';

/**
 * @typedef {import('./memory-line.js').Asked} Asked
 * @typedef {{ name: string, folder: string, notes?: readonly string[], pins?: readonly string[] }} DeskKnown — notes: what is
 *   written in each; pins: the paths of the files, and of folders, those ending with a slash
 * @typedef {{
 *   path: string,
 *   name: string,
 *   folder: string,
 *   notes: readonly import('../public/model/notes.js').Note[],
 *   steps: readonly import('../public/model/notes-history.js').NoteStep[],
 *   pins: readonly import('../public/model/pins.js').Pin[],
 * }} Desk — steps: the changes made of its notes, the latest first
 */

const writtenAt = '2026-11-09T09:00:00.000Z';

/** @param {DeskKnown} known @returns {Desk} */
function deskOf({ name, folder, notes = [], pins = [] }) {
  return {
    path: `${folder}/.desks/${name}.json`,
    name,
    folder,
    notes: notes.map((text, at) => ({ id: `${name}-${at}`, text, at: writtenAt, shown: 'panel' })),
    steps: [],
    pins: pins.map((path) => (path.endsWith('/') ? { path: path.slice(0, -1), at: writtenAt, kind: 'folder' } : { path, at: writtenAt })),
  };
}

/** A desk's notes changed, the step kept. @param {Desk} desk @param {import('../public/model/notes.js').NoteChange} change */
function changeNotesOf(desk, change) {
  const notes = changeNotes(desk.notes, change);
  const step = stepOf(desk.notes, notes, change, { id: `${desk.name}-step-${desk.steps.length}`, at: writtenAt });
  if (step !== undefined) desk.steps = [step, ...desk.steps];
  desk.notes = notes;
}

/**
 * @param {readonly DeskKnown[]} known
 * @param {(session: string) => string | undefined} folderOf — the folder a session runs in
 * @returns {Record<string, (asked: Asked) => unknown>} — the replies about desks, by the request
 */
export function createMemoryDesks(known, folderOf) {
  const desks = known.map(deskOf);
  /** The desks taken up, by the session. @type {Map<string, Desk>} */
  const taken = new Map();
  /** @param {string} session */
  const at = (session) => {
    const folder = folderOf(session) ?? '';
    return taken.get(session) ?? desks.find((desk) => `${folder}/`.startsWith(`${desk.folder}/`));
  };
  /** @param {string} session */
  const made = (session) => {
    const folder = folderOf(session) ?? '';
    const desk = deskOf({ name: folder.slice(folder.lastIndexOf('/') + 1), folder });
    desks.push(desk);
    return desk;
  };
  /** @param {string} session */
  const state = (session) => ({ current: at(session) ?? null, offered: desks });

  return {
    'GET /api/desk': ({ query }) => state(String(query.session)),
    'POST /api/desk': ({ body }) => {
      const session = String(body.session);
      const chosen = desks.find((desk) => desk.path === body.path);
      if (chosen !== undefined) taken.set(session, chosen);
      return { ok: true, ...state(session) };
    },
    'GET /api/notes': ({ query }) => at(String(query.session))?.notes ?? [],
    'POST /api/notes': ({ body }) => {
      const change = parseNoteChange(body.change);
      if (change === undefined) return undefined;
      const desk = at(String(body.session)) ?? made(String(body.session));
      changeNotesOf(desk, change);
      return desk.notes;
    },
    'POST /api/notes/move': ({ body }) => {
      const from = at(String(body.session));
      const to = desks.find((desk) => desk.path === body.to);
      const note = from?.notes.find(({ id }) => id === body.id);
      if (from === undefined || to === undefined || note === undefined) return undefined;
      changeNotesOf(from, { action: 'remove', id: note.id });
      changeNotesOf(to, { action: 'add', note });
      return { ok: true };
    },
    'GET /api/notes/history': ({ query }) => at(String(query.session))?.steps ?? [],
    'GET /api/pins': ({ query }) => ({ folder: at(String(query.session))?.pins ?? [], session: [] }),
    'POST /api/pins': ({ body }) => {
      const change = parsePinChange(body.change);
      if (change === undefined) return undefined;
      const desk = at(String(body.session)) ?? made(String(body.session));
      desk.pins = changePins(desk.pins, change);
      return { folder: desk.pins, session: [] };
    },
  };
}
