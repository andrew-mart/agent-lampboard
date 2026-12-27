// @ts-check
// The notes of a session's desk, kept by the viewer with the desk (server/desks.js): every session at the desk, on every
// device, sees the same ones. A change belongs to the desk that showed as it was made, though its session is at another one
// by the time the viewer hears of it. The history of their changes is read from the viewer too; a step of it undone is a
// change as any other.
import { isAtDesk, onDeskLeft } from '../model/desks.js';
import { isRecord } from '../model/narrow.js';
import { newId } from '../model/new-id.js';
import { changeNotes, joinNoteChanges, markOf, parseNotesOfDesk, withName } from '../model/notes.js';
import { parseSteps, undoStep } from '../model/notes-history.js';
import { answerMs, askViewer, refusalIn, tellViewer } from './ask-viewer.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {import('../model/notes.js').Note} Note
 * @typedef {import('../model/notes.js').NoteChange} NoteChange
 * @typedef {import('../model/notes.js').NotesOfDesk} NotesOfDesk
 * @typedef {{ desk: string | undefined, change: NoteChange }} ChangeAtDesk — desk: the file of the one it was made at, none where
 *   none was told
 * @typedef {import('../model/notes-history.js').NoteStep} NoteStep
 * @typedef {'moved' | 'unsaved' | 'refused' | 'viewer-failed' | 'no-answer'} NoteMoved — what came of putting a note on
 *   another desk; unsaved: what was written in it waits to be saved here; no-answer: it may have been moved all the same
 */

/**
 * Two changes that wait told as one (joinNoteChanges), if they were made at one desk.
 * @param {ChangeAtDesk} earlier
 * @param {ChangeAtDesk} later
 * @returns {ChangeAtDesk | undefined}
 */
function joined(earlier, later) {
  const change = earlier.desk === later.desk ? joinNoteChanges(earlier.change, later.change) : undefined;
  return change && { desk: later.desk, change };
}

/**
 * Where words are that the viewer had to put somewhere else, or that were written at a desk the session has left.
 * @param {NotesOfDesk} told
 * @param {ChangeAtDesk} made
 * @returns {string | undefined}
 */
function whereWritten(told, { desk, change }) {
  if (change.action !== 'add' && !(change.action === 'edit' && 'apart' in change)) return undefined;
  /** @param {string} id */
  const isTold = (id) => told.notes.some((note) => note.id === id);
  if (change.action === 'edit' && isTold(change.apart.id)) return 'The note was changed meanwhile: what you wrote is a note of its own.';
  // a desk that was moved has another file, and its notes
  const isHere = isAtDesk(desk, told.desk) || isTold(change.action === 'add' ? change.note.id : change.id);
  return desk === undefined || isHere ? undefined : `What you wrote ${onDeskLeft(desk)}`;
}

/** @satisfies {Omit<import('./viewer-store.js').Kept<NotesOfDesk, ChangeAtDesk>, 'session'>} */
const notesKept = {
  // a page loaded before asks for the notes without their desk (server/api/kept.js)
  address: '/api/notes?with=desk',
  isKept: (/** @type {unknown} */ answer) => isRecord(answer) && Array.isArray(answer.notes),
  parse: parseNotesOfDesk,
  apply: (/** @type {NotesOfDesk} */ now, /** @type {ChangeAtDesk} */ { desk, change }) => (isAtDesk(desk, now.desk) ? { ...now, notes: changeNotes(now.notes, change) } : now),
  join: joined,
  // one made before any desk was told belongs to the one that shows it by now
  body: (/** @type {ChangeAtDesk} */ { desk, change }, /** @type {NotesOfDesk} */ now) => ({ desk: desk ?? now.desk, change }),
  elsewhere: whereWritten,
};

/**
 * @param {string} sessionId — one at the desk
 * @param {(notes: readonly Note[]) => void} onChange — the notes as they stand, each time they change
 * @param {(desk: string | undefined) => void} onDeskWrite — a change was written to a desk; desk: the file of the session's own
 *   by then: the first change makes it, and it may be another one since
 */
export function createNotesStore(sessionId, onChange, onDeskWrite) {
  const notes = createViewerStore({ ...notesKept, session: sessionId });
  /** The desk of each note as it was among them last: the last words typed in one may come once it is gone from there. */
  /** @type {Map<string, string | undefined>} */
  const lastDesks = new Map();
  notes.onChange(({ desk, notes: list }) => {
    for (const { id } of list) lastDesks.set(id, desk);
    onChange(list);
  });
  /** The desk a note is on, or was on last. @param {string} id */
  const deskOf = (id) => {
    const { desk, notes: list } = notes.now();
    return list.some((note) => note.id === id) ? desk : (lastDesks.get(id) ?? desk);
  };
  /** @param {ChangeAtDesk} made */
  const make = async (made) => {
    const { ok } = await notes.change(made);
    if (ok) onDeskWrite(notes.now().desk);
  };
  /** @param {Exclude<NoteChange, { note: Note }>} change */
  const change = (change) => make({ desk: deskOf(change.id), change });
  return {
    /** The notes as they stand now, as far as the page knows. */
    now: () => notes.now().notes,
    /** Told each time they change, though the store is let go of. */
    hearForGood: notes.hearForGood,
    /** What was changed told at once: whether the viewer has all of it. */
    flush: notes.flush,
    /** The notes read anew: another desk taken up. */
    reload: notes.reload,
    /**
     * A note written, shown the way asked from the start, under a name — a blank one none: its id, to open it by.
     * @param {string} text @param {import('../model/notes.js').NoteShown} shown @param {string} name
     * @returns {string}
     */
    add(text, shown, name) {
      const id = newId();
      void make({ desk: notes.now().desk, change: { action: 'add', note: withName({ id, text, at: new Date().toISOString(), shown }, name) } });
      return id;
    },
    /**
     * Words written in a note. If it says something else by the time the viewer hears of them, or is gone, they are a note of
     * their own, shown and named as this one is.
     * @param {string} id @param {import('./save-as-typed.js').Written} written
     */
    edit(id, { text, over }) {
      const { shown, name } = notes.now().notes.find((note) => note.id === id) ?? { shown: 'inline', name: undefined };
      const apart = { id: newId(), at: new Date().toISOString(), shown, ...(name === undefined ? {} : { name }) };
      void change({ action: 'edit', id, text, over: markOf(over), apart });
    },
    /** A note's new name, a blank one none: its first line then names it. @param {string} id @param {string} name */
    rename(id, name) {
      void change({ action: 'name', id, name });
    },
    /** @param {string} id */
    remove(id) {
      void change({ action: 'remove', id });
    },
    /** A note set apart — listed by its name — or back inline. @param {string} id @param {import('../model/notes.js').NoteShown} shown */
    setShown(id, shown) {
      void change({ action: 'show', id, shown });
    },
    /**
     * A note put before another, the others staying in their order.
     * @param {string} id @param {string | undefined} before — the note it goes before; none, last
     */
    move(id, before) {
      void change({ action: 'move', id, ...(before === undefined ? {} : { before }) });
    },
    /**
     * A note put on another desk, gone from this one: the notes are read again whatever came of it.
     * @param {string} id @param {string} to — the other one's file
     * @returns {Promise<NoteMoved>}
     */
    async toDesk(id, to) {
      const desk = deskOf(id);
      // with the last words written in it
      if (!(await notes.flush())) return 'unsaved';
      // moved, it is answered with the notes that are left
      const error = refusalIn(await tellViewer('/api/notes/move', { session: sessionId, id, desk, to }, { withinMs: answerMs }), Array.isArray);
      notes.reload();
      if (error === undefined) return 'moved';
      return error === 'no-answer' || error === 'viewer-failed' ? error : 'refused';
    },
    /** A step of the history undone: its note as it was before it. @param {NoteStep} step */
    undo(step) {
      void make({ desk: notes.now().desk, change: undoStep(step) });
    },
    /** @returns {Promise<readonly NoteStep[] | undefined>} — the desk's changes, the latest first; none if the server did not answer */
    async history() {
      const steps = await askViewer('/api/notes/history', { session: sessionId, desk: notes.now().desk }, { withinMs: answerMs });
      return refusalIn(steps, Array.isArray) === undefined ? parseSteps(steps) : undefined;
    },
    dispose: notes.dispose,
  };
}
