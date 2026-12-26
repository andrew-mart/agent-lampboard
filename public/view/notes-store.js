// @ts-check
// The notes of a session's desk, kept by the viewer with the desk (server/desks.js): every session at the desk, on every
// device, sees the same ones. The history of their changes is read from the viewer too; a step of it undone is a change as
// any other.
import { changeNotes, parseNotes, withName } from '../model/notes.js';
import { parseSteps, undoStep } from '../model/notes-history.js';
import { askViewer } from './ask-viewer.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {import('../model/notes.js').Note} Note
 * @typedef {import('../model/notes.js').NoteChange} NoteChange
 * @typedef {import('../model/notes-history.js').NoteStep} NoteStep
 */

/**
 * @param {string} sessionId — one at the desk
 * @param {(notes: readonly Note[]) => void} onChange — the notes as they stand, each time they change
 * @param {() => void} [onDeskWrite] - a change was written to the desk: the first one makes it
 */
export function createNotesStore(sessionId, onChange, onDeskWrite = () => undefined) {
  const notes = createViewerStore({ address: '/api/notes', session: sessionId, parse: parseNotes, apply: changeNotes });
  notes.onChange(onChange);
  /** @param {NoteChange} change */
  const change = async (change) => {
    const { ok } = await notes.change(change);
    if (ok) onDeskWrite();
  };
  return {
    /** The notes read anew: another desk taken up, a note moved to another. */
    reload: notes.reload,
    /**
     * A note written, shown the way asked from the start, under a name — a blank one none: its id, to open it by.
     * @param {string} text @param {import('../model/notes.js').NoteShown} shown @param {string} name
     * @returns {string}
     */
    add(text, shown, name) {
      const at = new Date();
      // the time and a random tail: crypto.randomUUID is only there on https and on the viewer's own computer
      const id = `${at.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      void change({ action: 'add', note: withName({ id, text, at: at.toISOString(), shown }, name) });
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
    /** A step of the history undone: its note as it was before it. @param {NoteStep} step */
    undo(step) {
      void change(undoStep(step));
    },
    /** @returns {Promise<readonly NoteStep[] | undefined>} — the folder's changes, the latest first; none if the server did not answer */
    async history() {
      const steps = await askViewer('/api/notes/history', { session: sessionId });
      return steps === undefined ? undefined : parseSteps(steps);
    },
    dispose: notes.dispose,
  };
}
