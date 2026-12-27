// @ts-check
// A note's editor, whichever does the editing (note-editor-cm.js): its markdown shown as it reads — or as its source,
// the fallback — always there to be typed in. What is typed is saved as it goes (save-as-typed.js), and at once when
// the note is left or let go of. The note coming again — changed on another device — shows its text unless it is being
// typed in: what is typed is not taken away, and what came shows once the note is left. Shown the other way — or another
// editor chosen — the editor is made anew with the text as it stands. Its ↶ and ↷ — wherever the note's buttons are —
// undo what was typed and do it again, as Ctrl+Z and Ctrl+Shift+Z do.
import { fileRefFromHref, findFileRefs } from '../model/file-ref.js';
import { actionLabel, nextChoice } from '../model/view-settings.js';
import { whyPartIsMissing } from './ask-viewer.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { renderMarkdown } from './markdown.js';
import { saveAsTyped } from './save-as-typed.js';

/**
 * @typedef {import('./save-as-typed.js').Written} Written
 * @typedef {'preview' | 'source'} NoteShownAs — preview: as it reads, its marks giving way where the cursor is; source:
 *   its markdown as typed
 * @typedef {{ path: string, line: number | undefined } | { href: string }} OpenTarget — a file's path in the note, or a
 *   link's address
 * @typedef {{ text: string, shown: NoteShownAs, placeholder: string, onChange: (text: string) => void, onBlur: () => void, onOpen: (target: OpenTarget) => void }} MountOptions
 * @typedef {{ text: () => string, replace: (text: string) => void, focus: () => void, hasFocus: () => boolean, undo: () => void, redo: () => void, canUndo: () => boolean, canRedo: () => boolean, destroy: () => void }} MountedEditor
 *   — undo, redo: what was typed undone, done again; canUndo, canRedo: whether there is something to
 * @typedef {(host: HTMLElement, options: MountOptions) => Promise<MountedEditor>} MountEditor — the editor itself, made
 *   in host
 * @typedef {object} NoteEditor
 * @property {HTMLElement} element
 * @property {{ undo: HTMLButtonElement, redo: HTMLButtonElement }} buttons — ↶ and ↷, for where the note's buttons are
 * @property {() => string} text — as typed by now, saved or not yet
 * @property {(text: string) => void} show — the note's text as it came again
 * @property {() => void} save — what was typed saved now: the note is about to leave its desk, and is gone from it a second
 *   later
 * @property {() => void} focus
 * @property {() => NoteShownAs} shown
 * @property {(shown: NoteShownAs) => void} setShown
 * @property {() => void} remake — the editor made anew, another one chosen in the settings
 * @property {() => void} dispose — let go of, what was typed saved
 */

/** What an empty note says, or a markdown file. */
export const emptyNoteSays = 'Markdown: # a heading, - a list, ``` code';

/** @typedef {(file: import('./file-links.js').FileTarget) => void} OpenFile */

/**
 * What the notes are written in, and the markdown files in the side panel, as the settings have it: a live preview, as
 * Obsidian has it — CodeMirror — or blocks, as Notion has them — Milkdown. A note's source is CodeMirror's either way.
 * @typedef {object} NotesEditing
 * @property {import('./file-editor.js').NotesEngine} engine — the editor chosen, and the other one
 * @property {(place: 'outline' | 'panel') => import('./notes-view.js').EditorOf} editorIn — the editor of a note where that
 *   stands: beside the session, or in the side panel
 * @property {import('./file-editor.js').MakeEditor} markdownFile — the editor of a markdown file in the side panel
 */

/**
 * @param {Pick<import('./settings.js').Settings, 'get' | 'set'>} settings
 * @param {{ open: OpenFile, follow: OpenFile }} files — a file a note names, opened in the side panel; follow: from what that
 *   shows, the way back to it kept
 * @returns {NotesEditing}
 */
export function createNotesEditing({ get, set }, { open, follow }) {
  /** @type {MountEditor} */
  const mount = async (host, options) =>
    options.shown === 'preview' && get('notes') === 'blocks'
      ? (await import('./note-editor-blocks.js')).mountBlocksEditor(host, options)
      : (await import('./note-editor-cm.js')).mountNoteEditor(host, options);
  return {
    engine: { title: () => actionLabel('notes', get('notes')), switch: () => set('notes', nextChoice('notes', get('notes'))) },
    editorIn: (place) => ({ text, save }) =>
      createNoteEditor({ text, shown: 'preview', placeholder: emptyNoteSays, save, onOpen: (target) => openLink(target, place === 'panel' ? follow : open), mount }),
    markdownFile: async (host, options) =>
      (await import('./markdown-file-editor.js')).mountMarkdownFileEditor(host, options, { mount, onOpen: (target) => openLink(target, follow) }),
  };
}

/**
 * What a link names opens: a file in the side panel at its line, a page on the web or a letter in a tab of its own, any other
 * address nowhere.
 * @param {OpenTarget} target
 * @param {OpenFile} openFile
 */
function openLink(target, openFile) {
  const file = fileNamed(target);
  if (file !== undefined) openFile({ path: file.path, line: file.line, endLine: undefined });
  else if ('href' in target && /^(?:https?:|mailto:)/i.test(target.href)) window.open(target.href, '_blank', 'noopener,noreferrer');
}

/** The file a link names, by a file: address or as a path alone. @param {OpenTarget} target */
function fileNamed(target) {
  if ('path' in target) return target;
  const [first] = findFileRefs(target.href);
  return fileRefFromHref(target.href) ?? (first?.text === target.href ? first : undefined);
}

/**
 * @param {{ text: string, shown: NoteShownAs, placeholder: string, save: (written: Written) => void, onOpen: (target: OpenTarget) => void, mount: MountEditor }} source
 *   — onOpen: a link Ctrl+clicked
 * @returns {NoteEditor}
 */
export function createNoteEditor({ text, shown, placeholder, save, onOpen, mount }) {
  // what the note says while the editor is being made: as it reads, not to jump when the editor comes
  const element = h('div', { className: 'note-editor' }, [h('div', { className: 'md note-editor-waiting' }, [renderMarkdown(text)])]);
  /** What the note says, as it came last or was saved here. */
  let noteSays = text;
  const words = saveAsTyped(text, (written) => {
    noteSays = written.text;
    save(written);
  });
  let shownAs = shown;
  /** @type {MountedEditor | undefined} */
  let mounted;
  let mountedAs = shown;
  let wantsFocus = false;
  let disposed = false;
  /** Each making of the editor after the one before it: shown the other way while it is made, it is made after. */
  /** @type {Promise<void>} */
  let made = Promise.resolve();
  const undo = h('button', { className: 'icon-button note-undo', title: 'Undo — Ctrl+Z', attrs: { type: 'button', 'aria-label': 'Undo' } }, [icon('undo')]);
  const redo = h('button', { className: 'icon-button note-redo', title: 'Redo — Ctrl+Shift+Z', attrs: { type: 'button', 'aria-label': 'Redo' } }, [icon('redo')]);
  /** ↶ and ↷ there to press only while there is something to undo, or to do again. */
  const showPressable = () => {
    undo.disabled = mounted === undefined || !mounted.canUndo();
    redo.disabled = mounted === undefined || !mounted.canRedo();
  };
  showPressable();

  /** @param {string} next */
  const changed = (next) => {
    words.typed(next);
    showPressable();
  };
  /** The note as it is, unless it is being typed in. */
  const showNote = () => {
    if (mounted?.hasFocus() === true || !words.isSaved() || noteSays === words.now()) return;
    words.cameAs(noteSays);
    mounted?.replace(noteSays);
    showPressable();
  };
  const left = () => {
    words.saveNow();
    showNote();
  };
  /**
   * What was typed undone, or done again, and what the note then says saved as what is typed is: the editor may not tell
   * of it — Milkdown does not, of a note not being typed in.
   * @param {(editor: MountedEditor) => void} step
   */
  const press = (step) => () => {
    if (mounted === undefined) return;
    step(mounted);
    changed(mounted.text());
  };
  undo.addEventListener('click', press((editor) => editor.undo()));
  redo.addEventListener('click', press((editor) => editor.redo()));
  // pressed, they take no focus: the cursor stays where it was in the note, on a phone the keyboard stays up
  for (const button of [undo, redo]) button.addEventListener('mousedown', (event) => event.preventDefault());
  const makeEditor = () => {
    made = made.then(async () => {
      if (disposed) return;
      const host = h('div', { className: `note-editor-host ${shownAs}` });
      const given = words.now();
      const editor = await mount(host, { text: given, shown: shownAs, placeholder, onChange: changed, onBlur: left, onOpen }).catch(() => undefined);
      if (disposed) {
        editor?.destroy();
        return;
      }
      if (editor === undefined) {
        // the one there is stays, to go on typing in
        if (mounted !== undefined) shownAs = mountedAs;
        else element.append(h('div', { className: 'note-editor-missing', text: `The editor could not load: ${whyPartIsMissing}.` }));
        return;
      }
      if (words.now() !== given) editor.replace(words.now());
      if (mounted?.hasFocus() === true) wantsFocus = true;
      mounted?.destroy();
      mounted = editor;
      mountedAs = shownAs;
      showPressable();
      element.replaceChildren(host);
      if (wantsFocus) editor.focus();
      wantsFocus = false;
    });
  };
  makeEditor();
  /** The editor made anew, what was typed saved first, the cursor kept in it if it is there. */
  const remake = () => {
    words.saveNow();
    makeEditor();
  };

  return {
    element,
    buttons: { undo, redo },
    show(next) {
      noteSays = next;
      showNote();
    },
    save: words.saveNow,
    focus() {
      if (mounted === undefined) wantsFocus = true;
      else mounted.focus();
    },
    text: words.now,
    shown: () => shownAs,
    setShown(next) {
      if (next === shownAs) return;
      shownAs = next;
      remake();
    },
    remake,
    dispose() {
      words.saveNow();
      disposed = true;
      mounted?.destroy();
      mounted = undefined;
      element.replaceChildren();
    },
  };
}
