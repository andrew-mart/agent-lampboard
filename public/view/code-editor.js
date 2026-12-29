// @ts-check
// CodeMirror in the file panel: a file's text with its lines numbered and coloured by its language — loaded when a file
// of it opens — brackets matched and closed, folding, completion from the words around, find and replace, undo. The
// file's line breaks stay as they were: a file of CRLF lines is saved with CRLF lines. Colours are the viewer's own, by
// its light or dark theme.
import { closeBrackets, closeBracketsKeymap, completionKeymap, autocompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from '@codemirror/language';
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from '@codemirror/search';
import { EditorSelection, EditorState } from '@codemirror/state';
import { crosshairCursor, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from '@codemirror/view';
import { languageOfPath } from '../model/code-language.js';
import { nameAt, nameBetween } from '../model/code-name.js';
import { codeLook } from './code-look.js';
import { languageSupport } from './language-support.js';

/**
 * @typedef {import('./file-editor.js').CodeEditor} CodeEditor
 * @typedef {import('./file-editor.js').EditorOptions} EditorOptions
 */

/**
 * @param {HTMLElement} host
 * @param {EditorOptions} options
 * @returns {Promise<CodeEditor>}
 */
export async function createCodeEditor(host, { text, path, line, onChange, onSave, onLook }) {
  const language = languageOfPath(path);
  /** @param {import('../model/name-lookup.js').NameIntent} intent */
  const looking = (intent) => () => (onLook(intent), true);
  const extensions = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    // Ctrl and a click — ⌘ on a Mac — go to a name's definition; another cursor is Alt's
    EditorView.clickAddsSelectionRange.of((event) => event.altKey),
    EditorView.domEventHandlers({
      mousedown: (event, view) => {
        if (event.button !== 0 || !(/Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey)) return false;
        const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (at === null || nameAt(view.state.doc.toString(), at) === undefined) return false;
        event.preventDefault();
        view.dispatch({ selection: EditorSelection.cursor(at) });
        onLook('definition');
        return true;
      },
    }),
    keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (onSave(), true) }, { key: 'F12', run: looking('definition'), shift: looking('uses') }, { key: 'Mod-F12', run: looking('implementations') }, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
    // a file of CRLF lines keeps them: the editor joins its lines with what split them
    ...(text.includes('\r\n') ? [EditorState.lineSeparator.of('\r\n')] : []),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) onChange();
    }),
    codeLook,
    ...(language === undefined ? [] : [await languageSupport(language)]),
  ];
  const view = new EditorView({ parent: host, state: EditorState.create({ doc: text, extensions }) });
  if (line !== undefined && line >= 1 && line <= view.state.doc.lines) {
    const at = view.state.doc.line(line).from;
    view.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: 'center' }) });
  }
  return {
    tools: 'code',
    // joined with the file's own line breaks: the document's toString joins with LF always
    text: () => view.state.sliceDoc(),
    replace: (next) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } }),
    nameAtCursor: () => {
      const { from, to, head } = view.state.selection.main;
      // its line breaks one sign each, as the cursor's place counts them
      const shown = view.state.doc.toString();
      const selected = shown.slice(from, to);
      const word = selected.trim();
      // what is selected, on one line; else the word the cursor is in
      if (word === '' || word.includes('\n')) return nameAt(shown, head);
      const start = from + selected.indexOf(word);
      return nameBetween(shown, start, start + word.length);
    },
    search: () => void openSearchPanel(view),
    undo: () => void undo(view),
    redo: () => void redo(view),
    focus: () => view.focus(),
    dispose: () => view.destroy(),
  };
}
