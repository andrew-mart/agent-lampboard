// @ts-check
// A markdown file edited in the side panel as a note is — a live preview, as Obsidian has it, or blocks, as Notion has
// them (note-editor-cm.js, note-editor-blocks.js) — for the file panel's editor (file-editor.js): saved as files are,
// by Save or Ctrl+S, not as a note is, a second after the typing stops — the session may be writing the file too. It
// looks as a note open in the side panel does.
import { h } from './dom.js';
import { emptyNoteSays } from './note-editor.js';

/**
 * @param {HTMLElement} host
 * @param {import('./file-editor.js').EditorOptions} options
 * @param {{ mount: import('./note-editor.js').MountEditor, onOpen: (target: import('./note-editor.js').OpenTarget) => void }} engine
 *   — mount: the notes' editor, as the viewer's setting has it; onOpen: a link Ctrl+clicked
 * @returns {Promise<import('./file-editor.js').CodeEditor>}
 */
export async function mountMarkdownFileEditor(host, { text, onChange, onSave }, { mount, onOpen }) {
  // in a note editor's box, as a note's editor is: the notes' look
  const place = h('div', { className: 'note-editor-host preview' });
  const box = h('div', { className: 'note-editor markdown-file' }, [place]);
  // Ctrl+S saves, as it does in the code editor. It is heard in the box: the host stays, and has the next file's editor in it
  box.addEventListener('keydown', (event) => {
    if (!isCtrlS(event)) return;
    event.preventDefault();
    onSave();
  });
  host.replaceChildren(box);
  const mounted = await mount(place, { text, shown: 'preview', placeholder: emptyNoteSays, onChange, onBlur: () => undefined, onOpen });
  return {
    tools: 'prose',
    text: mounted.text,
    replace: mounted.replace,
    nameAtCursor: () => undefined,
    search: () => undefined,
    undo: mounted.undo,
    redo: mounted.redo,
    focus: mounted.focus,
    dispose: mounted.dispose,
  };
}

/**
 * Whether a key is Ctrl+S, ⌘S on a Mac: by the letter it writes, as the browser's own keys go, or, under a layout with other
 * letters than Latin ones, by its place: Ctrl+Ы. AltGr, which writes one more letter, comes as Ctrl and Alt on Windows.
 * @param {KeyboardEvent} event
 */
function isCtrlS({ ctrlKey, metaKey, altKey, key, code }) {
  if (altKey || !(ctrlKey || metaKey)) return false;
  return key.toLowerCase() === 's' || (code === 'KeyS' && !/^[a-z]$/i.test(key));
}
