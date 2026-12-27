// @ts-check
// The notes of a session's desk, kept by the viewer with the desk (server/desks.js): every session at the desk, on every
// device, sees the same ones. A change belongs to the desk that showed as it was made, though its session is at another one
// by the time the viewer hears of it. The history of their changes is read from the viewer too; a step of it undone is a
// change as any other.
import { deskIn, deskWas, onDeskLeft } from '../model/desks.js';
import { isRecord } from '../model/narrow.js';
import { newId } from '../model/new-id.js';
import { changeNotes, joinNoteChanges, markOf, parseNotes, withName } from '../model/notes.js';
import { parseSteps, undoStep } from '../model/notes-history.js';
import { answerMs, askViewer, refusalIn, tellViewer } from './ask-viewer.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {import('../model/notes.js').Note} Note
 * @typedef {import('../model/notes.js').NoteChange} NoteChange
 * @typedef {import('../model/notes-history.js').NoteStep} NoteStep
 * @typedef {'moved' | 'unsaved' | 'refused' | 'viewer-failed' | 'no-answer'} NoteMoved — what came of putting a note on
 *   another desk; unsaved: what was written in it waits to be saved here; no-answer: it may have been moved all the same
 */

/**
 * Where words are that the viewer had to put somewhere else, or that were written at a desk the session has left.
 * @param {readonly Note[]} told
 * @param {NoteChange} change
 * @param {string | undefined} left — the desk, if it was left
 * @returns {string | undefined}
 */
function whereWritten(told, change, left) {
  if (change.action !== 'add' && !(change.action === 'edit' && 'apart' in change)) return undefined;
  /** @param {string} id */
  const isTold = (id) => told.some((note) => note.id === id);
  if (change.action === 'edit' && isTold(change.apart.id)) return 'The note was changed meanwhile: what you wrote is a note of its own.';
  // a desk that was moved has another file, and its notes
  const isHere = left === undefined || isTold(change.action === 'add' ? change.note.id : change.id);
  return isHere ? undefined : `What you wrote ${onDeskLeft(left)}`;
}

/** The notes of each desk, in common to the sessions at it. */
/** @satisfies {Omit<import('./viewer-store.js').Kept<readonly Note[], NoteChange>, 'session'>} */
const notesKept = {
  // a page loaded before asks for the notes without their desk (server/api/kept.js)
  address: '/api/notes?with=desk',
  isKept: (/** @type {unknown} */ answer) => isRecord(answer) && Array.isArray(answer.notes),
  nameIn: deskIn,
  namesBefore: deskWas,
  isInCommon: true,
  parse: (/** @type {unknown} */ answer, /** @type {readonly Note[]} */ before = []) => (isRecord(answer) && Array.isArray(answer.notes) ? parseNotes(answer.notes) : before),
  apply: changeNotes,
  join: joinNoteChanges,
  body: (/** @type {NoteChange} */ change, /** @type {string | undefined} */ desk) => ({ desk, change }),
  elsewhere: whereWritten,
};

/**
 * @param {string} sessionId — one at the desk
 * @param {(notes: readonly Note[]) => void} onChange — the notes as they stand, each time they change
 * @param {(desk: string | undefined) => void} onDesk — told at which desk the session is, by its file, as each answer names it: the
 *   first change makes one, and another may have been taken up since
 */
export function createNotesStore(sessionId, onChange, onDesk) {
  const notes = createViewerStore({ ...notesKept, session: sessionId });
  notes.onName(onDesk);
  /** The desk of each note as it was among them last: the last words typed in one may come once it is gone from there. */
  /** @type {Map<string, string | undefined>} */
  const lastDesks = new Map();
  notes.onChange((list) => {
    for (const { id } of list) lastDesks.set(id, notes.name());
    onChange(list);
  });
  /** The desk a note is on, or was on last. @param {string} id */
  const deskOf = (id) => (notes.now().some((note) => note.id === id) ? notes.name() : (lastDesks.get(id) ?? notes.name()));
  /** @param {Exclude<NoteChange, { note: Note }>} made */
  const change = (made) => notes.change(made, { name: deskOf(made.id) });
  /** The desk of each step of a history that was read. @type {WeakMap<NoteStep, string | undefined>} */
  const stepDesks = new WeakMap();
  return {
    /** The notes as they stand now, as far as the page knows. */
    now: notes.now,
    /** The desk that the session is at, by its file, as far as the notes know. */
    desk: notes.name,
    /** Told each time they change, though the store is let go of. */
    hearForGood: notes.hearForGood,
    /** What was changed told at once: whether the viewer has all of it. */
    flush: notes.flush,
    /** Read anew: something was put on their desk from another one, or the session is at another one from now on, by its file. */
    reload: notes.reload,
    /**
     * A note written, shown the way asked from the start, under a name — a blank one none: its id, to open it by.
     * @param {string} text @param {import('../model/notes.js').NoteShown} shown @param {string} name
     * @returns {string}
     */
    add(text, shown, name) {
      const id = newId();
      void notes.change({ action: 'add', note: withName({ id, text, at: new Date().toISOString(), shown }, name) });
      return id;
    },
    /**
     * Words written in a note. If it says something else by the time the viewer hears of them, or is gone, they are a note of
     * their own, shown and named as this one is.
     * @param {string} id @param {import('./save-as-typed.js').Written} written
     */
    edit(id, { text, over }) {
      const { shown, name } = notes.now().find((note) => note.id === id) ?? { shown: 'inline', name: undefined };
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
      // with the last words written in it
      if (!(await notes.flush(deskOf(id)))) return 'unsaved';
      // moved, it is answered with the notes that are left
      const error = refusalIn(await tellViewer('/api/notes/move', { session: sessionId, id, desk: deskOf(id), to }, { withinMs: answerMs }), Array.isArray);
      notes.reload();
      if (error === undefined) return 'moved';
      return error === 'no-answer' || error === 'viewer-failed' ? error : 'refused';
    },
    /** A step of the history undone at the desk that it is of: its note as it was before it. @param {NoteStep} step */
    undo(step) {
      void notes.change(undoStep(step), { name: stepDesks.get(step) });
    },
    /** @returns {Promise<readonly NoteStep[] | undefined>} — the desk's changes, the latest first; none if the server did not answer */
    async history() {
      const desk = notes.name();
      const answer = await askViewer('/api/notes/history', { session: sessionId, desk }, { withinMs: answerMs });
      if (refusalIn(answer, Array.isArray) !== undefined) return undefined;
      const steps = parseSteps(answer);
      for (const step of steps) stepDesks.set(step, desk);
      return steps;
    },
    dispose: notes.dispose,
  };
}
