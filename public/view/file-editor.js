// @ts-check
// The file panel's editor: a file's text to change and save over the file, from the viewer's page. The text comes with
// the file's version, a save carries it, and the viewer saves only over the file as it was read: a file written
// meanwhile — by the session, by another editor — comes back as it is now, to take it or to save over it. Changes left
// unsaved when the panel shows something else are kept, and come back when the file is edited again. The name at the
// cursor is looked up in the project: its definition, what implements it, its uses.
import { isRecord, text } from '../model/narrow.js';
import { refusalIn, tellViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { createEditedText, editorIsMissing } from './edited-text.js';
import { icon } from './icons.js';
import { readFile } from './read-file.js';
import { unsavedEvent } from './viewer-store.js';

/**
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('../model/name-lookup.js').NameIntent} NameIntent
 * @typedef {(intent: NameIntent, place: import('../model/name-lookup.js').NamePlace) => void} OnName — a name looked up
 *   in the project
 * @typedef {{ text: string, path: string, line: number | undefined, onChange: () => void, onSave: () => void, onLook: (intent: NameIntent) => void }} EditorOptions
 *   — onSave: the editor's own key for it, Ctrl+S; onLook: its own keys for the name at the cursor
 * @typedef {(host: HTMLElement, options: EditorOptions) => Promise<CodeEditor>} MakeEditor
 * @typedef {{ title: () => string, switch: () => void }} NotesEngine — the notes' editor, a live preview or blocks: title
 *   names what a switch does; switch: the other one chosen — for the notes and the markdown files alike
 */

/**
 * @typedef {object} OfCodeEditor
 * @property {'code' | 'prose'} tools — code's: finding and replacing, a name's definition and uses; or prose's, a markdown file
 *   in the notes' editor, which has none of them
 * @property {() => import('../model/code-name.js').CodeName | undefined} nameAtCursor — the selection, or the word the cursor
 *   is in
 * @property {() => void} search
 * @property {() => void} undo
 * @property {() => void} redo
 * @property {() => void} focus
 * @typedef {import('./edited-text.js').TextEditor & OfCodeEditor} CodeEditor
 */

/**
 * A file as it is edited here. It stays so while the panel shows something else, for as long as something in it is not saved.
 * @typedef {object} FileEdited
 * @property {string} path
 * @property {import('./edited-text.js').EditedText<CodeEditor>} words
 * @property {string} version — the file's as the text was read or last saved
 * @property {string} saved — the text the file holds at that version
 * @property {Promise<void> | undefined} saving — until what was sent of it has been answered
 */

/** @typedef {ReturnType<typeof createEditedFiles>} EditedFiles */

/** Whether the file does not have all that was typed here: while a save is on its way nobody knows. @param {FileEdited} file */
const isUnsaved = (file) => file.saving !== undefined || file.words.now() !== file.saved;

/**
 * The files being edited, and those left with something unsaved in them, for all the editors of the panel: one left in the one is
 * gone on with in another.
 */
export function createEditedFiles() {
  /** By their paths. @type {Map<string, FileEdited>} */
  const files = new Map();
  /** Whether the page says which files are not saved: once its user was asked over them, or left one unsaved unawares. */
  let isSaid = false;
  const sayUnsaved = () => {
    const names = [...files.values()].filter(isUnsaved).map(({ path }) => path.split(/[\\/]/).at(-1));
    isSaid = names.length > 0;
    /** @type {import('./viewer-store.js').Unsaved} */
    const told = isSaid ? { of: 'files', state: 'left', what: names.join(', ') } : { of: 'files', state: 'saved' };
    window.dispatchEvent(new CustomEvent(unsavedEvent, { detail: told }));
  };
  /**
   * The browser asks its user before it closes the page, or loads it anew, as long as a file is not saved: in the editor, put
   * away, or on its way to the viewer. It does not say why it asks: the page does, to whoever stays. An iPhone's browser asks
   * nothing, and what was typed goes with the page there, but for the page's own button to load it anew (notices.js).
   * @param {Event} event
   */
  const askBeforeClosing = (event) => {
    if (![...files.values()].some(isUnsaved)) return;
    event.preventDefault();
    sayUnsaved();
  };
  return {
    /** @param {string} path */
    get: (path) => files.get(path),
    /** @param {FileEdited} file */
    add(file) {
      window.addEventListener('beforeunload', askBeforeClosing);
      files.set(file.path, file);
    },
    /** Something of them was typed or saved: what the page says of them, if it does, is as they are now. */
    changed() {
      if (isSaid) sayUnsaved();
    },
    sayUnsaved,
    /** A file that is in no editor any more is let go of once all of it is saved. @param {FileEdited} file */
    letGoOnceSaved(file) {
      if (file.words.editor() === undefined && !isUnsaved(file)) files.delete(file.path);
      if (isSaid) sayUnsaved();
    },
  };
}

/** A long text takes a while to be read from its editor: it is compared with the file's this long after the last key. */
const compareAfterMs = 200;

/** Why a save did not happen. */
/** @type {Readonly<Record<string, string>>} */
const saveRefusals = {
  'not-utf8': 'Not saved: the file is not in UTF-8, and saving would change its letters.',
  'read-only': 'Not saved: the viewer may not write this file.',
  'too-large': 'Not saved: the text is larger than 20 MB.',
  'not-found': 'Not saved: the file is gone — deleted or renamed.',
  'viewer-failed': 'Not saved: the viewer could not write it, its log says why.',
};

/**
 * @param {{ makeEditor: MakeEditor, onName: OnName, notesEngine: NotesEngine, files: EditedFiles }} deps — makeEditor:
 *   CodeMirror in the page, a stand-in in tests; onName: the name at the cursor looked up in the project; notesEngine:
 *   switched over a markdown file, the page makes it anew (remake)
 * @returns {{ element: HTMLElement, open: (target: FileTarget) => Promise<void>, leave: () => void, remake: () => Promise<void>, find: () => boolean, text: () => string | undefined }}
 *   — remake: the markdown file being edited made anew in the notes' editor chosen now; find: opens the editor's own search, and
 *   says whether it has one; text: the text being edited, saved or not; none while no file is
 */
export function createFileEditor({ makeEditor, onName, notesEngine, files }) {
  const save = h('button', { className: 'code-edit-save', text: 'Save', title: 'Save (Ctrl+S)', attrs: { type: 'button' } });
  const undo = barButton('undo', 'Undo');
  const redo = barButton('redo', 'Redo');
  const find = barButton('search', 'Find and replace (Ctrl+F)');
  const definition = barButton('definition', 'Go to definition (F12)');
  const implementations = barButton('implementations', 'Go to implementations (Ctrl+F12)');
  const uses = barButton('uses', 'Find uses (Shift+F12)');
  // a markdown file's: the notes' editor switched — a live preview, or blocks
  const notesSwitch = barButton('type', '');
  notesSwitch.hidden = true;
  const status = h('span', { className: 'code-edit-status', attrs: { role: 'status' } });
  const note = h('div', { className: 'code-edit-note' });
  note.hidden = true;
  let host = h('div', { className: 'code-edit-host' });
  const element = h('div', { className: 'code-edit' }, [h('div', { className: 'code-edit-bar' }, [save, undo, redo, find, definition, implementations, uses, notesSwitch, status]), note, host]);
  /** The file in the editor. @type {FileEdited | undefined} */
  let editing;
  /** The editor made for it here. It may have gone into another since, on the panel's other leaf. @type {CodeEditor | undefined} */
  let made;
  /** The opens begun, and left: one overtaken by a later — or by leaving — shows nothing once its file is read. */
  let opens = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let comparing;

  /** Whether there is something to save, as the text is by now. */
  const showChanged = () => {
    const isChanged = editing !== undefined && editing.words.now() !== editing.saved;
    save.disabled = !isChanged;
    if (isChanged) status.textContent = 'Unsaved changes';
    files.changed();
  };
  /** One more key: there is something to save, unless the typing stops at what the file says already. */
  const typed = () => {
    save.disabled = false;
    status.textContent = 'Unsaved changes';
    clearTimeout(comparing);
    comparing = setTimeout(() => {
      status.textContent = '';
      showChanged();
    }, compareAfterMs);
  };
  /**
   * @param {string} message
   * @param {readonly HTMLButtonElement[]} [actions]
   */
  const say = (message, actions = []) => {
    note.replaceChildren(h('span', { text: message }), ...actions);
    note.hidden = false;
  };
  const hush = () => {
    note.replaceChildren();
    note.hidden = true;
  };

  const leave = () => {
    opens += 1;
    clearTimeout(comparing);
    hush();
    const file = editing;
    if (file === undefined) return;
    editing = undefined;
    if (file.words.editor() === made) file.words.letGo();
    made = undefined;
    files.letGoOnceSaved(file);
    host.replaceChildren();
  };

  /** @param {FileTarget} target */
  const open = async (target) => {
    leave();
    const turn = opens;
    // looked for before the file is read: what is read may be older than what a save on its way makes of it
    const left = files.get(target.path);
    status.textContent = 'Opening…';
    save.disabled = true;
    const read = await readFile(target.path);
    if (turn !== opens) return;
    if (!read.ok) say(read.message);
    // words left unsaved are there to read and to copy though their file is gone, or out of reach
    const file = left ?? (read.ok ? fileRead(target.path, read) : undefined);
    if (file === undefined) {
      status.textContent = '';
      return;
    }
    files.add(file);
    editing = file;
    await edit(file, target.line);
  };

  /** The file's text in an editor made for it, at a line. @param {FileEdited} file @param {number | undefined} line */
  const edit = async (file, line) => {
    // in a place of its own until it has come: the reader goes on in the editor the file is in, or by then in another file
    const place = h('div', { className: 'code-edit-host' });
    const making = file.words.editIn((text) => makeEditor(place, { text, path: file.path, line, onChange: typed, onSave: () => void saveNow(), onLook: lookUp }));
    const editor = await making.catch(() => goOnWithout(file));
    if (editor === undefined) return;
    made = editor;
    host.replaceWith(place);
    host = place;
    dressFor(editor);
    status.textContent = '';
    showChanged();
  };

  /**
   * The editor cannot be made: the file goes on in the one it is in. In none yet, it is left, and what is not saved of it is
   * there the next time.
   * @param {FileEdited} file
   */
  const goOnWithout = (file) => {
    if (file.words.editor() === undefined) leave();
    status.textContent = '';
    showChanged();
    say(editorIsMissing);
    return undefined;
  };

  /** The bar's tools for what is edited: a code's, or a markdown file's switch of the notes' editor. @param {CodeEditor} editor */
  const dressFor = (editor) => {
    for (const button of [find, definition, implementations, uses]) button.hidden = editor.tools === 'prose';
    notesSwitch.hidden = editor.tools !== 'prose';
    notesSwitch.title = notesEngine.title();
    notesSwitch.setAttribute('aria-label', notesSwitch.title);
  };

  const remake = async () => {
    if (editing?.words.editor()?.tools === 'prose') await edit(editing, undefined);
  };

  /**
   * The file in the editor saved as it is now, once what was sent of it before is answered: each save goes over the version of
   * the last. What is typed meanwhile nobody has asked to save.
   */
  const saveNow = async () => {
    const file = editing;
    if (file === undefined) return;
    const content = file.words.now();
    const before = file.saving;
    const saving = (async () => {
      await before;
      await write(file, content);
    })();
    file.saving = saving;
    await saving;
    if (file.saving !== saving) return;
    file.saving = undefined;
    files.letGoOnceSaved(file);
  };
  /** @param {FileEdited} file @param {string} content */
  const write = async (file, content) => {
    if (content === file.saved) return;
    if (file === editing) {
      clearTimeout(comparing);
      status.textContent = 'Saving…';
      save.disabled = true;
    }
    const reply = await writeFile({ path: file.path, content, version: file.version });
    if (reply.ok) {
      file.version = reply.version;
      file.saved = content;
    }
    if (file !== editing) {
      // its reader has gone on, and takes it for saved
      if (!reply.ok) files.sayUnsaved();
      return;
    }
    status.textContent = reply.ok ? 'Saved' : 'Not saved';
    showChanged();
    if (reply.ok) hush();
    else if (reply.changed === undefined) say(reply.message);
    else askWhose(file, reply.changed);
  };
  /**
   * The file was written meanwhile, by the session or by another editor: its text taken, or this one saved over it.
   * @param {FileEdited} file
   * @param {{ content: string, version: string }} theirs
   */
  const askWhose = (file, theirs) => {
    const take = h('button', { className: 'code-edit-choice', text: 'Take the file’s', attrs: { type: 'button' } });
    const keep = h('button', { className: 'code-edit-choice', text: 'Keep mine', title: 'The next save writes this text over the file', attrs: { type: 'button' } });
    take.addEventListener('click', () => {
      file.version = theirs.version;
      file.saved = theirs.content;
      file.words.replace(theirs.content);
      hush();
      status.textContent = '';
      showChanged();
    });
    keep.addEventListener('click', () => {
      file.version = theirs.version;
      hush();
      showChanged();
    });
    say('The file changed since it was opened.', [take, keep]);
  };

  save.addEventListener('click', () => void saveNow());
  undo.addEventListener('click', () => editing?.words.editor()?.undo());
  redo.addEventListener('click', () => editing?.words.editor()?.redo());
  const findInText = () => {
    const editor = editing?.words.editor();
    if (editor?.tools !== 'code') return false;
    editor.search();
    return true;
  };
  find.addEventListener('click', findInText);
  /** @param {NameIntent} intent */
  const lookUp = (intent) => {
    if (editing === undefined) return;
    const found = editing.words.editor()?.nameAtCursor();
    if (found === undefined) {
      say('Put the cursor on a name first.');
      return;
    }
    hush();
    onName(intent, { name: found.name, path: editing.path, line: found.line, column: found.column, owner: found.owner, role: found.role, text: editing.words.now() });
  };
  definition.addEventListener('click', () => lookUp('definition'));
  implementations.addEventListener('click', () => lookUp('implementations'));
  uses.addEventListener('click', () => lookUp('uses'));
  notesSwitch.addEventListener('click', () => notesEngine.switch());
  return { element, open, leave, remake, find: findInText, text: () => editing?.words.now() };
}

/**
 * A file with nothing typed in it yet.
 * @param {string} path
 * @param {{ text: string, version: string }} read
 * @returns {FileEdited}
 */
function fileRead(path, { text, version }) {
  return { path, words: createEditedText(text), version, saved: text, saving: undefined };
}

/**
 * @param {{ path: string, content: string, version: string }} save
 * @returns {Promise<{ ok: true, version: string } | { ok: false, message: string, changed: { content: string, version: string } | undefined }>}
 *   — changed: what the file holds now, when it was written since it was read
 */
async function writeFile(save) {
  const answer = await tellViewer('/api/file/save', save);
  const refusal = refusalIn(answer);
  const file = isRecord(answer) ? answer : {};
  const [content, version] = [text(file.content), text(file.version)];
  if (refusal === undefined && version !== undefined) return { ok: true, version };
  return {
    ok: false,
    message: saveRefusals[refusal ?? 'no-answer'] ?? 'Not saved: the viewer did not answer.',
    changed: refusal === 'changed' && content !== undefined && version !== undefined ? { content, version } : undefined,
  };
}

/**
 * @param {string} iconName
 * @param {string} title
 * @returns {HTMLButtonElement}
 */
function barButton(iconName, title) {
  return h('button', { className: 'icon-button', title, attrs: { type: 'button', 'aria-label': title } }, [icon(iconName)]);
}
