// @ts-check
// The notes of a session's desk, kept by the viewer with the desk (server/desks.js): every session at the desk, on every
// device, sees the same ones. The history of their changes is read from the viewer too; a step of it undone is a change as
// any other.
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
 * @param {string} sessionId — one at the desk
 * @param {(notes: readonly Note[]) => void} onChange — the notes as they stand, each time they change
 * @param {() => void} onDeskWrite — a change was written to the desk: the first one makes it
 */
export function createNotesStore(sessionId, onChange, onDeskWrite) {
  const notes = createViewerStore({
    address: '/api/notes',
    session: sessionId,
    parse: parseNotes,
    apply: changeNotes,
    join: joinNoteChanges,
    elsewhere: (list, change) =>
      change.action === 'edit' && 'apart' in change && list.some(({ id }) => id === change.apart.id) ? 'The note was changed meanwhile: what you wrote is a note of its own.' : undefined,
  });
  notes.onChange(onChange);
  /** @param {NoteChange} change */
  const change = async (change) => {
    const { ok } = await notes.change(change);
    if (ok) onDeskWrite();
  };
  return {
    /** The notes as they stand now, as far as the page knows. */
    now: notes.now,
    /** Told each time they change, though the store is let go of. */
    hearForGood: notes.hearForGood,
    /** The desk the session is at, by its file: its notes are those of the other sessions there. None: there is none yet. */
    areAt: notes.haveInCommon,
    /** What was changed told at once: whether the viewer has all of it. */
    flush: notes.flush,
    /** Read anew: something was put on their desk from another one. */
    reload: notes.reload,
    /**
     * A note written, shown the way asked from the start, under a name — a blank one none: its id, to open it by.
     * @param {string} text @param {import('../model/notes.js').NoteShown} shown @param {string} name
     * @returns {string}
     */
    add(text, shown, name) {
      const id = newId();
      void change({ action: 'add', note: withName({ id, text, at: new Date().toISOString(), shown }, name) });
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
     * @param {string} id @param {string} desk — the other one's file
     * @returns {Promise<NoteMoved>}
     */
    async toDesk(id, desk) {
      // with the last words written in it
      if (!(await notes.flush())) return 'unsaved';
      const error = refusalIn(await tellViewer('/api/notes/move', { session: sessionId, id, to: desk }, { withinMs: answerMs }));
      notes.reload();
      if (error === undefined) return 'moved';
      return error === 'no-answer' || error === 'viewer-failed' ? error : 'refused';
    },
    /** A step of the history undone: its note as it was before it. @param {NoteStep} step */
    undo(step) {
      void change(undoStep(step));
    },
    /** @returns {Promise<readonly NoteStep[] | undefined>} — the folder's changes, the latest first; none if the server did not answer */
    async history() {
      const steps = await askViewer('/api/notes/history', { session: sessionId }, { withinMs: answerMs });
      return steps === undefined ? undefined : parseSteps(steps);
    },
    dispose: notes.dispose,
  };
}
