// @ts-check
// A note in the side panel, the whole of it — opened from its name among the notes, or written new: its name in a field
// above it — its first line there, following it, while it has none — the note in its editor (note-editor.js), always there to be typed in — what is typed, and the name, saved as
// they go; its buttons in the panel's head, in one row with ↻ and ×: ↶ and ↷, the notes' editor switched — a live
// preview, as Obsidian has it, or blocks, as Notion has them — its source, the fallback, and the bin, which removes it
// once ✓ confirms; and the button that saves it to a file, in the session's folder under its name unless another path
// is typed — a file there already written over only once "Replace it" says so. The notes coming again — another device's change — show the note as it is now;
// what is being typed stays. A note removed — here or elsewhere — is left at once.
import { nameInList } from './desk-view.js';
import { h, isEnterMeant } from './dom.js';
import { icon } from './icons.js';
import { noteName, noteTitle } from '../model/notes.js';
import { saveAsTyped } from './save-as-typed.js';

/**
 * @typedef {import('../model/notes.js').Note} Note
 * @typedef {import('./notes-view.js').EditorOf} EditorOf
 */

/**
 * Where the note comes from, and where what is done with it goes.
 * @typedef {object} NoteSource
 * @property {() => Note | undefined} note — as the page has it now, none once it is removed
 * @property {(id: string, written: import('./save-as-typed.js').Written) => void} edit — its new text
 * @property {(id: string, name: string) => void} rename — a blank name is none
 * @property {(id: string) => void} remove
 * @property {() => void} leave — it is gone, removed here or elsewhere: the panel leaves it
 * @property {{
 *   path: () => string,
 *   create: (path: string, content: string, replace: boolean) => Promise<import('../model/notes.js').FileCreated>,
 * }} toFile — the note saved to a file; path: the one offered, in the session's folder under the note's name; create: one there
 *   already is written over only when told to replace it
 * @property {{
 *   others: () => readonly import('../model/desks.js').DeskRef[],
 *   move: (path: string) => Promise<import('./notes-store.js').NoteMoved>,
 * }} toDesk — the note put on another desk; others: the desks around but the session's; move: put on the one picked, and what
 *   came of it
 * @property {{ title: () => string, switch: () => void }} engine — the notes' editor, as the viewer's setting has it; title: what a
 *   press does; switch: to the other one, every note's editor made anew
 * @property {EditorOf} editorOf
 */

/**
 * @param {NoteSource} source
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {Omit<import('./file-panel.js').NoteShown, 'id' | 'session'> & { focus: () => void }} — the note as the side panel holds
 *   it; focus: the cursor in the note, to write it
 */
export function createNotePanel({ toFile, engine, note, edit, rename, remove, leave, toDesk, editorOf }, overlays) {
  const first = note();
  const element = h('div', { className: 'note-panel' });
  const actions = h('span', { className: 'note-panel-actions' });
  if (first === undefined) {
    element.replaceChildren(gone());
    return { element, actions, name: () => 'Note', reload: async () => undefined, summary: () => undefined, save: () => undefined, remakeEditor: () => undefined, focus: () => undefined, dispose: () => undefined };
  }
  const id = first.id;
  const field = h('input', { className: 'note-panel-name', attrs: { type: 'text', 'aria-label': 'Name — its first line names the note if none', autocomplete: 'off', spellcheck: 'false' } });
  /** The note's first line, which names it while it has no name (noteTitle): its first heading, as a note mostly starts. */
  let firstLine = noteTitle(first.text);
  /** The note's own name, as typed by now, empty for none. */
  let nameTyped = first.name ?? '';
  const ownName = saveAsTyped(() => nameTyped, ({ text }) => rename(id, text));
  /** Whether the note may have another name than the field says. */
  const isNameFree = () => window.document.activeElement !== field && ownName.isSaved();
  /** The field shows the note's name — its first line while it has none — unless it is being typed in. */
  const showName = () => {
    if (!isNameFree()) return;
    field.value = nameTyped === '' ? firstLine : nameTyped;
    field.placeholder = firstLine === '' ? 'Its first line, if no name' : '';
  };
  const editor = editorOf({
    text: first.text,
    save: (written) => {
      edit(id, written);
      firstLine = noteTitle(written.text);
      showName();
    },
  });
  /** The note saved to a file: the path, Save, and what came of it, between the name and the note while it is asked. */
  const filing = h('div', { className: 'note-file', attrs: { hidden: '' } });
  /** The note put on another desk: the desks around but the session's, under the name while they are asked. */
  const desking = h('div', { className: 'note-desks', attrs: { hidden: '' } });
  element.replaceChildren(field, filing, desking, editor.element);

  showName();
  field.addEventListener('input', () => {
    // the first line left as it stands, or nothing, is no name of the note's own: the first line goes on naming it
    const typed = field.value.trim();
    nameTyped = typed === firstLine ? '' : typed;
    ownName.typed();
  });
  field.addEventListener('blur', () => {
    ownName.saveNow();
    showName();
  });
  field.addEventListener('keydown', (event) => {
    if (!isEnterMeant(event)) return;
    // the name given, on to what the note says
    event.preventDefault();
    ownName.saveNow();
    editor.focus();
  });

  const source = h('button', { className: 'icon-button note-source', title: 'Show its markdown as typed', attrs: { type: 'button', 'aria-label': 'Show its markdown as typed', 'aria-pressed': 'false' } }, [icon('code')]);
  const removing = h('button', { className: 'icon-button note-panel-remove', title: 'Remove the note', attrs: { type: 'button', 'aria-label': 'Remove the note' } }, [icon('trash')]);
  const switching = h('button', { className: 'icon-button note-engine', attrs: { type: 'button' } }, [icon('type')]);
  const titleSwitching = () => {
    switching.title = engine.title();
    switching.setAttribute('aria-label', switching.title);
  };
  titleSwitching();
  switching.addEventListener('click', () => {
    engine.switch();
    titleSwitching();
  });
  const toFileButton = h('button', { className: 'icon-button note-to-file', title: "Save the note to a file — in the session's folder", attrs: { type: 'button', 'aria-label': 'Save the note to a file' } }, [icon('to-file')]);
  toFileButton.addEventListener('click', () => {
    if (filing.hidden) askForFile();
    else overlays.close(filing);
  });
  /** The path the note goes to, offered as the session's folder and the note's name, Enter or Save writing it. */
  const askForFile = () => {
    const path = h('input', { className: 'note-file-path', attrs: { type: 'text', 'aria-label': 'The file to save the note to', spellcheck: 'false', autocomplete: 'off' } });
    path.value = toFile.path();
    const saving = h('button', { className: 'note-file-save', text: 'Save', attrs: { type: 'button' } });
    const leaving = button('note-file-cancel', 'cross', 'Cancel (Esc)');
    const told = h('div', { className: 'note-file-told', attrs: { role: 'status' } });
    /** The saves asked for, and the paths typed since: what comes of one before the last is of another path. */
    let turn = 0;
    /**
     * @param {string} to — the file, from the press to the answer: the path in the field may be another by then
     * @param {{ replace: boolean }} how
     */
    const write = async (to, { replace }) => {
      turn += 1;
      const mine = turn;
      saving.disabled = true;
      told.replaceChildren();
      const outcome = await toFile.create(to, editor.text(), replace);
      if (mine === turn) saving.disabled = false;
      // a file that was made is told of, whatever path is in the field by now
      if (outcome.ok) told.replaceChildren(`Saved to ${outcome.path}`);
      if (outcome.ok || mine !== turn) return;
      if (outcome.error === 'exists') askWhetherToReplace(to);
      else told.replaceChildren(fileRefusals[outcome.error]);
    };
    /** @param {string} there — the file there already */
    const askWhetherToReplace = (there) => {
      const replacing = h('button', { className: 'note-file-replace', text: 'Replace it', attrs: { type: 'button' } });
      replacing.addEventListener('click', () => void write(there, { replace: true }));
      told.replaceChildren(h('span', { className: 'note-file-there', text: 'A file is there already.' }), replacing);
    };
    saving.addEventListener('click', () => void write(path.value.trim(), { replace: false }));
    leaving.addEventListener('click', () => overlays.close(filing));
    path.addEventListener('input', () => {
      turn += 1;
      saving.disabled = false;
      told.replaceChildren();
    });
    path.addEventListener('keydown', (event) => {
      if (!isEnterMeant(event)) return;
      event.preventDefault();
      saving.click();
    });
    filing.replaceChildren(h('div', { className: 'note-file-row' }, [path, saving, leaving]), told);
    // the note under it is written on meanwhile
    overlays.open(filing, { opener: toFileButton, closesOn: 'escape' });
    path.focus();
    path.select();
  };
  const toDeskButton = button('note-to-desk', 'desk', 'Move the note to another desk');
  toDeskButton.addEventListener('click', () => {
    if (desking.hidden) listDesks();
    else overlays.close(desking);
  });
  /** The desks the note can go to: the one picked takes it — gone from this desk, the panel leaves it then. */
  const listDesks = () => {
    const told = h('div', { className: 'note-desk-told', attrs: { role: 'status' } });
    const others = toDesk.others();
    const rows = others.map((desk) => {
      const row = h('button', { className: 'note-desk-row', title: desk.trouble ?? desk.path, attrs: { type: 'button' } }, [
        h('span', { className: 'note-desk-name' }, nameInList(desk)),
        h('span', { className: 'note-desk-folder', text: desk.folder }),
      ]);
      row.addEventListener('click', () => {
        told.textContent = desk.trouble ?? '';
        if (desk.trouble !== undefined) return;
        editor.save();
        void toDesk.move(desk.path).then((outcome) => {
          if (outcome !== 'moved') told.textContent = moveRefusals[outcome];
        });
      });
      return row;
    });
    if (others.length === 0) told.textContent = 'No other desk around: make one over the notes first.';
    desking.replaceChildren(...rows, told);
    overlays.open(desking, { opener: toDeskButton, closesOn: 'escape' });
  };
  const showButtons = () => actions.replaceChildren(editor.buttons.undo, editor.buttons.redo, switching, source, toFileButton, toDeskButton, removing);
  showButtons();
  source.addEventListener('click', () => {
    editor.setShown(editor.shown() === 'source' ? 'preview' : 'source');
    source.setAttribute('aria-pressed', String(editor.shown() === 'source'));
  });
  // the note's buttons give way to the question whether to remove it: ✓ removes it, ✕ keeps it
  removing.addEventListener('click', () => {
    const yes = button('note-confirm-remove', 'check', 'Remove the note');
    const no = button('note-keep', 'cross', 'Keep it');
    const answered = () => overlays.close(actions);
    yes.addEventListener('click', () => {
      answered();
      editor.save();
      remove(id);
    });
    no.addEventListener('click', answered);
    overlays.open(actions, { onClose: showButtons });
    actions.replaceChildren(yes, no);
    yes.focus();
  });

  let removed = false;
  return {
    element,
    actions,
    name() {
      const now = note();
      const named = now === undefined ? '' : noteName(now);
      return named === '' ? 'Note' : named;
    },
    async reload() {
      const now = note();
      if (removed) return;
      if (now === undefined) {
        removed = true;
        actions.replaceChildren();
        element.replaceChildren();
        leave();
        return;
      }
      editor.show(now.text);
      firstLine = noteTitle(now.text);
      if (isNameFree()) {
        nameTyped = now.name ?? '';
        ownName.cameAs(nameTyped);
      }
      showName();
    },
    summary() {
      const now = note();
      return now === undefined ? undefined : `Written ${new Date(now.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
    },
    save: editor.save,
    remakeEditor: editor.remake,
    focus: () => editor.focus(),
    dispose() {
      ownName.saveNow();
      editor.dispose();
    },
  };
}

/** Why the note is not known to be on the desk it was to go to. */
const moveRefusals = {
  unsaved: 'What was written in it is not saved yet. Try again once it is.',
  refused: 'The note was not moved: that desk may be gone.',
  'viewer-failed': 'The viewer could not do it: its log says why.',
  'no-answer': 'The viewer did not answer.',
};

/** Why the note was not saved to a file — a file there already is asked about instead. */
/** @type {Readonly<Record<Exclude<import('../model/notes.js').FileRefusal, 'exists'>, string>>} */
const fileRefusals = {
  'not-absolute': 'The whole path, please: from a drive, from /, or from ~/.',
  'no-folder': 'No folder there to save the file in.',
  'not-a-file': 'A folder is there, not a file.',
  'too-large': 'The note is too large to save here.',
  'read-only': 'The viewer may not write there.',
  failed: 'The viewer could not do it: its log says why.',
  'no-answer': 'The viewer did not answer: the file may be there all the same.',
};

/** A note opened that is gone already. @returns {HTMLElement} */
function gone() {
  return h('div', { className: 'note-panel-gone', text: 'This note was removed.' });
}

/**
 * @param {string} className @param {string} iconName @param {string} label
 * @returns {HTMLButtonElement}
 */
function button(className, iconName, label) {
  return h('button', { className: `icon-button ${className}`, title: label, attrs: { type: 'button', 'aria-label': label } }, [icon(iconName)]);
}
