// @ts-check
// A note's editor, whichever does the editing (note-editor-cm.js): its markdown shown as it reads — or as its source,
// the fallback — always there to be typed in. What is typed is saved as it goes (save-as-typed.js), and at once when
// the note is left or let go of. The note coming again — changed on another device — shows its text unless it is being
// typed in: what is typed is not taken away, and what came shows once the note is left. Shown the other way — or another
// editor chosen — the editor is made anew with the text as it stands. Its ↶ and ↷ — wherever the note's buttons are —
// undo what was typed and do it again, as Ctrl+Z and Ctrl+Shift+Z do.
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
      const editor = await mount(host, { text: words.now(), shown: shownAs, placeholder, onChange: changed, onBlur: left, onOpen });
      if (disposed) {
        editor.destroy();
        return;
      }
      mounted = editor;
      showPressable();
      element.replaceChildren(host);
      if (wantsFocus) editor.focus();
      wantsFocus = false;
    });
  };
  makeEditor();
  /** The editor made anew, what was typed saved first, the cursor kept in it if it was. */
  const remake = () => {
    words.saveNow();
    wantsFocus = mounted?.hasFocus() ?? wantsFocus;
    mounted?.destroy();
    mounted = undefined;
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
