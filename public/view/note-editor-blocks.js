// @ts-check
// A note edited as Notion edits a page — Milkdown's Crepe (its bundle, public/lib/milkdown): blocks with a handle to drag
// them by and "/" to make one, a toolbar over the words selected, tables edited in place, code blocks coloured. What is
// saved is markdown, written anew from the blocks: a note typed into is saved as Milkdown writes it — its lists' marks,
// its escapes; a note only read is not saved. A link opens on Ctrl+click. Its source is the other editor's
// (note-editor-cm.js): this one has no source of its own.
import { blockEdit, codeMirror, CrepeBuilder, cursor, editorViewCtx, linkTooltip, listItem, placeholder, redo, redoDepth, replaceAll, table, toolbar, undo, undoDepth } from '../lib/milkdown/crepe.js';
import { withLinesOf } from './edited-text.js';

/**
 * @typedef {import('./note-editor.js').MountOptions} MountOptions
 * @typedef {import('./note-editor.js').MountedEditor} MountedEditor
 */

// Crepe's own styles, once: the viewer's colours over them (style.css: .milkdown)
const styles = document.createElement('link');
styles.rel = 'stylesheet';
styles.href = new URL('../lib/milkdown/crepe.css', import.meta.url).href;
document.head.prepend(styles);

/**
 * The note's editor in host, its markdown as blocks.
 * @param {HTMLElement} host
 * @param {MountOptions} options
 * @returns {Promise<MountedEditor>}
 */
export async function mountBlocksEditor(host, { text, placeholder: words, onChange, onBlur, onOpen }) {
  const crepe = new CrepeBuilder({ root: host, defaultValue: text })
    .addFeature(listItem)
    .addFeature(linkTooltip)
    .addFeature(cursor)
    .addFeature(blockEdit)
    .addFeature(toolbar)
    .addFeature(table)
    .addFeature(codeMirror)
    .addFeature(placeholder, { text: words, mode: 'doc' });
  await crepe.create();
  const view = crepe.editor.action((ctx) => ctx.get(editorViewCtx));
  view.setProps({
    // ProseMirror keeps every Escape from the browser, with no use for one, and the page leaves alone an Escape an editor took
    // (overlays.js): told that it is dealt with, it lets it by. The menus of the blocks hear theirs before it
    handleDOMEvents: { keydown: (_view, event) => event.key === 'Escape' },
    // what is typed is told of at once, wherever the cursor is: the code of a block has an editor of its own. Milkdown itself
    // tells a moment after the typing stops, and nothing any more once it is let go of
    dispatchTransaction(change) {
      view.updateState(view.state.apply(change));
      if (change.docChanged) onChange();
    },
  });
  /** The text given, and the same as Milkdown writes it: its own way, a list with other marks, a table drawn otherwise. */
  let given = { text, written: crepe.getMarkdown() };
  /** The text read last, and of which state of the note: a long one takes a while to be written out. */
  let read = { of: view.state.doc, text };
  /** As it was given, as long as Milkdown writes the same: a note only read is not to be saved as Milkdown writes it. */
  const textNow = () => {
    if (view.state.doc !== read.of) {
      const written = crepe.getMarkdown();
      read = { of: view.state.doc, text: written === given.written ? given.text : withLinesOf(given.text, written) };
    }
    return read.text;
  };
  // the cursor is in the note also while it is in the code of a block or in a menu over the blocks: ProseMirror itself leaves
  // those out
  /** @param {unknown} element */
  const isInNote = (element) => element instanceof window.Node && host.contains(element);
  host.addEventListener('focusout', ({ relatedTarget }) => {
    if (!isInNote(relatedTarget)) onBlur();
  });
  // a link Ctrl+clicked opens what it names; a plain click puts the cursor in it
  host.addEventListener(
    'mousedown',
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || !(event.target instanceof window.Element)) return;
      const link = event.target.closest('a[href]');
      const href = link?.getAttribute('href');
      if (href === undefined || href === null) return;
      event.preventDefault();
      event.stopPropagation();
      onOpen({ href });
    },
    true,
  );
  return {
    text: textNow,
    replace(next) {
      // the note as it came again, with nothing to undo — its state made anew: undone, this device's text would be put back
      // over the other's
      crepe.editor.action(replaceAll(next, true));
      given = { text: next, written: crepe.getMarkdown() };
    },
    focus: () => view.focus(),
    hasFocus: () => isInNote(document.activeElement),
    undo: () => void undo(view.state, view.dispatch),
    redo: () => void redo(view.state, view.dispatch),
    canUndo: () => undoDepth(view.state) > 0,
    canRedo: () => redoDepth(view.state) > 0,
    dispose: () => void crepe.destroy(),
  };
}
