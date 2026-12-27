import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
// CodeMirror looks for the DOM as it draws: it is set up first
Object.assign(globalThis, { window, document: window.document, MutationObserver: window.MutationObserver, Window: window.Window });
const { EditorView } = await import('@codemirror/view');
const { mountNoteEditor } = await import('../public/view/note-editor-cm.js');

/**
 * A note in CodeMirror, and what is typed at its end — as a key typed puts it there.
 * @param {string} text
 * @param {{ shown: 'source' | 'preview' }} [how] - as its source, unless told
 */
async function noteIn(text, { shown } = { shown: 'source' }) {
  const host = window.document.createElement('div');
  window.document.body.replaceChildren(host);
  const editor = await mountNoteEditor(host, { text, shown, placeholder: 'Write here', onChange: () => undefined, onBlur: () => undefined, onOpen: () => undefined });
  const view = EditorView.findFromDOM(host);
  if (view === null) throw new Error('no editor in its host');
  /** @param {string} words */
  const type = (words) => view.dispatch({ changes: { from: view.state.doc.length, insert: words }, userEvent: 'input.type' });
  return { editor, type, host };
}

// What is typed is undone and done again — what ↶ and ↷ press, and Ctrl+Z, Ctrl+Shift+Z — each there to do only while
// there is something to undo, or to do again
test('noteEditorCm_Should_UndoAndRedoWhatWasTyped', async () => {
  const { editor, type } = await noteIn('# Plan');
  const pressable = () => [editor.canUndo() ? 'undo' : '', editor.canRedo() ? 'redo' : ''].join('|');

  const opened = pressable();
  type('\n- one');
  const typed = pressable();
  editor.undo();
  const undone = { text: editor.text(), pressable: pressable() };
  editor.redo();
  const redone = { text: editor.text(), pressable: pressable() };
  editor.dispose();

  assert.deepEqual(
    { opened, typed, undone, redone },
    { opened: '|', typed: 'undo|', undone: { text: '# Plan', pressable: '|redo' }, redone: { text: '# Plan\n- one', pressable: 'undo|' } },
  );
});

// The note given as it came again — changed on another device — has nothing to undo: Ctrl+Z, or ↶, would put back what
// this device had, over the other's change
test('noteEditorCm_Should_HaveNothingToUndo_OnceGivenNoteAsItCameAgain', async () => {
  const { editor, type } = await noteIn('# Plan');

  type('- one');
  editor.replace('# Plan from the phone');
  const given = { text: editor.text(), undo: editor.canUndo() };
  editor.dispose();

  assert.deepEqual(given, { text: '# Plan from the phone', undo: false });
});

// A table is drawn as one, and a cell of it is written in its place. Enter keeps what is written there; one that an input method takes, to end the word being
// composed, does not yet
test('The words in a cell of a table are kept by Enter, once the last of them is composed', async () => {
  const { editor, host } = await noteIn('Prices\n\n| a | b |\n|---|---|\n| 1 | 2 |', { shown: 'preview' });
  host.querySelector('td')?.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  const box = host.querySelector('.cm-lp-cell-box');
  assert.ok(box instanceof window.HTMLInputElement);
  box.value = '円';
  const lastRow = () => editor.text().split('\n').at(-1);

  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }));
  const composed = [lastRow(), box.isConnected];
  box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
  const kept = lastRow();
  editor.dispose();

  assert.deepEqual([composed, kept], [['| 1 | 2 |', true], '| 円 | 2 |']);
});

// CodeMirror breaks lines its own way: a note only read would come back changed, and be saved so, and a file of Windows lines
// typed in would have every one of them changed
test('A note nobody has typed in reads as it was given, and so once more when what was typed is undone; typed in, it has lines as before', async () => {
  const given = '# Plan\r\n\r\n- one\r\n';
  const { editor, type } = await noteIn(given);

  const opened = editor.text();
  type('- two');
  const typed = editor.text();
  editor.undo();
  const undone = editor.text();
  editor.replace('from\r\nthe phone');
  const cameAgain = editor.text();
  editor.dispose();

  assert.deepEqual([opened, typed, undone, cameAgain], [given, '# Plan\r\n\r\n- one\r\n- two', given, 'from\r\nthe phone']);
});
