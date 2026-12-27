// @ts-check
// The desk beside the session shown: its notes and the files pinned, first in the session's outline, under the name of the
// desk, by which another is taken up (desk-view.js). A note set apart is written in the side panel, and the history of the
// notes is there too. The panel has them still once their session is left: whatever becomes of a note, and wherever, shows
// there as long as the page is open.
import { deskRefusalOf, isDeskState, parseDeskState } from '../model/desks.js';
import { noteFilePath, parseFileCreated } from '../model/notes.js';
import { scopesOf } from '../model/pins.js';
import { tellViewer } from './ask-viewer.js';
import { createDeskView } from './desk-view.js';
import { createNotePanel } from './note-panel.js';
import { createNotesHistoryPanel } from './notes-history-view.js';
import { createNotesStore } from './notes-store.js';
import { createNotesView } from './notes-view.js';
import { createPinsStore } from './pins-store.js';
import { createPinsView } from './pins-view.js';
import { pathsOnDisk } from './viewer-files.js';
import { createViewerStore } from './viewer-store.js';

/**
 * @typedef {object} DeskParts
 * @property {() => import('./file-panel.js').FilePanel} panel — the side panel: it shows what is pinned at the desks, and is
 *   made after them
 * @property {import('./note-editor.js').NotesEditing} editing — what the notes are written in
 * @property {import('./file-icons.js').IconOf} iconOf
 * @property {() => import('../model/folders.js').PathSeparator} separator — how the viewer's computer parts a path
 * @property {(sessionId: string) => void} goTo — the page goes to a session
 */

/** @typedef {{ noteId: string, sessionId: string }} KeptNote — one the browser kept over a reload, by the session it was opened from */

/**
 * @param {DeskParts} parts
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createDesks({ panel, editing, iconOf, separator, goTo }, overlays) {
  /** The desk beside the session shown, none while the page shows no session. @type {ReturnType<typeof deskOf> | undefined} */
  let shown;
  /** A note the browser kept, asked for: to open once the notes it is among are read. @type {KeptNote | undefined} */
  let asked;
  /** The history opened in the side panel last. @type {{ sessionId: string, list: import('./file-panel.js').ShownList } | undefined} */
  let history;
  /** The sessions whose notes the side panel is told of. @type {Set<string>} */
  const told = new Set();

  /** The notes of a session that the side panel has, shown or put away. @param {string} sessionId */
  const inPanel = (sessionId) => panel().notes().filter(({ session }) => session === sessionId);
  /** For good: made here, it holds nothing of the visit that it is of. @param {string} sessionId */
  const tellPanel = (sessionId) => () => {
    for (const note of inPanel(sessionId)) void panel().listChanged(note);
    if (history?.sessionId === sessionId) void panel().listChanged(history.list);
  };

  /**
   * @param {string} sessionId
   * @param {() => string | undefined} folder — the session's, none while it is not known
   */
  const deskOf = (sessionId, folder) => {
    const desk = createViewerStore({
      address: '/api/desk',
      session: sessionId,
      isKept: isDeskState,
      parse: parseDeskState,
      body: asItIs,
    });
    /** Whether the desk was told: until then it is on its way. */
    let isDeskTold = false;
    /**
     * An answer of the notes, or of the pins, may be the first to say that the session is at another desk: the first note or file
     * pinned makes one, and another may have been taken up elsewhere. Then the desk is read anew, and so are the others of the two.
     * @param {string | undefined} at
     * @param {() => Pick<typeof notes | typeof pins, 'desk' | 'reload'>} others
     */
    const hearDesk = (at, others) => {
      if (!isDeskTold || desk.now().current?.path === at) return;
      desk.reload();
      if (others().desk() !== at) others().reload();
    };
    let areNotesRead = false;
    const notes = createNotesStore(sessionId, (list) => {
      areNotesRead = true;
      openAsked();
      notesView.show(list);
      // the notes of a desk that could not be read have come, if they are not those written here: it is told anew
      if (desk.now().current?.trouble !== undefined) desk.reload();
    }, (at) => hearDesk(at, () => pins));
    if (!told.has(sessionId)) {
      told.add(sessionId);
      notes.hearForGood(tellPanel(sessionId));
    }
    const pins = createPinsStore(sessionId, (now) => {
      pinsView.show(now);
      panel().pinsChanged();
    }, (at) => hearDesk(at, () => notes));

    /** A note opened in the side panel, to be read and written there. @param {string} id */
    const openNote = (id) => {
      const noteNow = () => notes.now().find((note) => note.id === id);
      const note = createNotePanel({
        toFile: {
          path() {
            const [now, where] = [noteNow(), folder()];
            return now === undefined || where === undefined ? '' : noteFilePath(where, now);
          },
          create: async (path, content, replace) => parseFileCreated(await tellViewer('/api/file/create', { path, content, replace })),
        },
        engine: editing.engine,
        note: noteNow,
        edit: notes.edit,
        rename: notes.rename,
        remove: notes.remove,
        // gone from its desk, removed or put on another one, it is left at once
        leave: () => panel().forgetDoc(`note:${id}`),
        toDesk: {
          others: () => desk.now().offered.filter(({ path }) => path !== desk.now().current?.path),
          async move(path) {
            const outcome = await notes.toDesk(id, path);
            // it may be at the desk of another session by now, and that be the one shown
            if (shown?.sessionId !== sessionId) shown?.notes.reload();
            return outcome;
          },
        },
        editorOf: editing.editorIn('panel'),
      }, overlays);
      panel().showNote({ ...note, id, session: sessionId });
      return note;
    };
    /** The note asked for, if it is here. Gone from the desk it was on, it has no card any more. */
    const openAsked = () => {
      if (asked === undefined) return;
      const { noteId } = asked;
      const isHere = notes.now().some(({ id }) => id === noteId);
      if (!isHere && (asked.sessionId !== sessionId || !areNotesRead)) return;
      asked = undefined;
      if (isHere) openNote(noteId);
      else panel().forgetDoc(`note:${noteId}`);
    };

    const deskView = createDeskView({
      async change(what) {
        // what was changed at this desk goes first. What the viewer does not take now waits for this one, wherever the session is
        notesView.save();
        for (const note of inPanel(sessionId)) note.save();
        await Promise.all([notes.flush(), pins.flush()]);
        const outcome = await desk.change(what);
        const { current, was } = desk.now();
        // another desk is taken up with what is written from now on, before its notes have come
        if (outcome.ok && what.action !== 'move') notes.reload(current?.path, was);
        // one the viewer did not answer may have been taken up all the same
        else notes.reload();
        pins.reload();
        return outcome.ok ? undefined : deskRefusalOf(outcome.error);
      },
      foldersOnDisk: pathsOnDisk,
    }, overlays);
    desk.onChange((now) => {
      isDeskTold = true;
      deskView.show(now);
      notesView.show(notes.now());
    });
    const notesView = createNotesView({
      desk: deskView,
      add: () => openNote(notes.add('', 'panel', '')).focus(),
      edit: notes.edit,
      remove: notes.remove,
      // those of the desk before stand until the notes of another one taken up have come
      open(id) {
        if (notes.now().some((note) => note.id === id)) openNote(id);
      },
      setShown: notes.setShown,
      move: notes.move,
      editorOf: editing.editorIn('outline'),
      showHistory() {
        const list = createNotesHistoryPanel({ steps: notes.history, undo: notes.undo });
        history = { sessionId, list };
        panel().showNotesHistory(list);
      },
    }, overlays);
    const pinsView = createPinsView({
      pathsOnDisk,
      open: (path) => panel().open({ path, line: undefined, endLine: undefined }),
      openFolder: (path) => panel().showFolder(path),
      unpin: pins.unpin,
      pinPath: pins.pin,
      rename: pins.rename,
      move: pins.move,
      iconOf: (name) => iconOf(name, 'file', false),
      startPath() {
        const where = desk.now().current?.folder ?? folder();
        return where === undefined ? undefined : `${where.replace(/[\\/]+$/, '')}${separator()}`;
      },
    }, overlays);

    return {
      sessionId,
      elements: [notesView.element, pinsView.element],
      notes,
      pins,
      openAsked,
      remakeEditors: notesView.remakeEditors,
      dispose() {
        notesView.dispose();
        notes.dispose();
        desk.dispose();
        pins.dispose();
      },
    };
  };

  return {
    /**
     * The desk of a session that is shown from now on, until it is let go of.
     * @param {string} sessionId
     * @param {() => string | undefined} folder — the session's, none while it is not known
     * @returns {{ elements: readonly HTMLElement[], dispose: () => void }} — elements: for the top of the session's outline
     */
    beside(sessionId, folder) {
      const desk = deskOf(sessionId, folder);
      shown = desk;
      return {
        elements: desk.elements,
        dispose() {
          desk.dispose();
          if (shown === desk) shown = undefined;
        },
      };
    },
    /** Whatever the side panel shows pinned beside the session shown, and unpinned. @type {import('./pin-button.js').PinFiles} */
    pins: {
      scopesOf: (path) => shown && scopesOf(shown.pins.now(), path),
      pin: async (path, scope) => shown?.pins.pin(scope, path) ?? 'failed',
      unpin: (path) => shown?.pins.unpin(path),
    },
    /**
     * Opens a note the browser kept over a reload: beside the session shown if its desk has it, else in the session it was
     * opened from.
     * @param {string} noteId
     * @param {string} sessionId
     */
    openNote(noteId, sessionId) {
      asked = { noteId, sessionId };
      shown?.openAsked();
      if (asked !== undefined && shown?.sessionId !== sessionId) goTo(sessionId);
    },
    /** Another editor was chosen for the notes: those open are made anew in it. */
    remakeEditors() {
      shown?.remakeEditors();
      for (const note of panel().notes()) note.remakeEditor();
    },
  };
}

/** What the viewer is told of a change of the desk. @param {import('../model/desks.js').DeskChange} what */
const asItIs = (what) => what;
