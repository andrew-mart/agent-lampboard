// @ts-check
// The notes of a session's desk, kept by the viewer with the desk (server/desks.js): every session at the desk, on every
// device, sees the same ones. The history of their changes is read from the viewer too; a step of it undone is a change as
// any other.
import { newId } from '../model/new-id.js';
import { changeNotes, joinNoteChanges, parseNotes, withName } from '../model/notes.js';
import { parseSteps, undoStep } from '../model/notes-history.js';
import { answerMs, askViewer, refusalIn, tellViewer } from './ask-viewer.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {import('../model/notes.js').Note} Note
 * @typedef {import('../model/notes.js').NoteChange} NoteChange
 * @typedef {import('../model/notes-history.js').NoteStep} NoteStep
 * @typedef {'moved' | 'refused' | 'no-answer'} NoteMoved — what came of putting a note on another desk; no-answer: it may
 *   have been moved all the same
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
    // removed on another device, or another desk taken up there: the viewer keeps nothing of what is written in it
    lost: (list, change) => (change.action === 'edit' && !list.some(({ id }) => id === change.id) ? 'The note is not on this desk any more.' : undefined),
  });
  notes.onChange(onChange);
  /** @param {NoteChange} change */
  const change = async (change) => {
    const { ok } = await notes.change(change);
    if (ok) onDeskWrite();
  };
  return {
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
      void change({ action: 'add', note: withName({ id, text, at: new Date().toISOString(), shown }, name) });
      return id;
    },
    /**
     * A note's new text, and the name it has now — a blank one none, its first line then naming it; no name given, the
     * name as it was: the note was edited where its name is not shown.
     * @param {string} id @param {string} text @param {string} [name]
     */
    edit(id, text, name) {
      void change({ action: 'edit', id, text, ...(name === undefined ? {} : { name }) });
    },
    /**
     * A note's new name — a blank one none, its first line then naming it — its text as it stands; a note removed
     * meanwhile is renamed nothing.
     * @param {string} id @param {string} name
     */
    rename(id, name) {
      const note = notes.now().find((one) => one.id === id);
      if (note !== undefined) void change({ action: 'edit', id, text: note.text, name });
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
      if (!(await notes.flush())) return 'no-answer';
      const error = refusalIn(await tellViewer('/api/notes/move', { session: sessionId, id, to: desk }, { withinMs: answerMs }));
      notes.reload();
      if (error === undefined) return 'moved';
      return error === 'no-answer' ? error : 'refused';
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
