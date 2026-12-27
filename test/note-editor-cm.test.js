import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
// CodeMirror looks for the DOM as it draws: it is set up first
Object.assign(globalThis, {
  window,
  document: window.document,
  MutationObserver: window.MutationObserver,
  Window: window.Window,
  requestAnimationFrame: (/** @type {() => void} */ draw) => setTimeout(draw, 0),
});
// jsdom has no layout: an editor that asks where its lines are is told nowhere
Object.assign(window.Range.prototype, { getClientRects: () => [], getBoundingClientRect: () => new window.DOMRect() });
const { EditorView } = await import('@codemirror/view');
const { mountNoteEditor } = await import('../public/view/note-editor-cm.js');

/**
 * A note in CodeMirror, and what is typed at its end, or at another place in it — as a key typed puts it there.
 * @param {string} text
 * @param {{ shown: 'source' | 'preview' }} [how] - as its source, unless told
 */
async function noteIn(text, { shown } = { shown: 'source' }) {
  const host = window.document.createElement('div');
  window.document.body.replaceChildren(host);
  const told = { typed: 0 };
  const editor = await mountNoteEditor(host, { text, shown, placeholder: 'Write here', onChange: () => void (told.typed += 1), onOpen: () => undefined });
  const view = EditorView.findFromDOM(host);
  if (view === null) throw new Error('no editor in its host');
  /** @param {string} words @param {number} [at] */
  const type = (words, at = view.state.doc.length) => view.dispatch({ changes: { from: at, insert: words }, userEvent: 'input.type' });
  /** The note scrolled to a place in it: what is far from there is taken off the page. @param {number} at */
  const scrollTo = (at) => view.dispatch({ effects: EditorView.scrollIntoView(at) });
  return { editor, told, type, scrollTo, host };
}

/**
 * A table of prices in a note, its last row by now, and a cell of that opened to be edited: a box in its place, as a press on
 * the first of them brings up.
 * @param {string} [after] - what follows it in the note
 */
async function prices(after = '') {
  const { editor, told, type, scrollTo, host } = await noteIn(`Prices\n\n| a | b |\n|---|---|\n| 1 | 2 |${after}`, { shown: 'preview' });
  const cellOpen = () => {
    const box = host.querySelector('.cm-lp-cell-box');
    assert.ok(box instanceof window.HTMLInputElement);
    return {
      box,
      /** @param {string} words */
      write(words) {
        box.value = words;
        box.dispatchEvent(new window.Event('input', { bubbles: true }));
      },
      /** @param {KeyboardEventInit} key */
      press: (key) => void box.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...key })),
    };
  };
  const openCell = () => {
    host.querySelector('td')?.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    return cellOpen();
  };
  /** The table as it is drawn, none while it is off the page. */
  const drawn = () => [...host.querySelectorAll('.cm-lp-table td')].map(({ textContent }) => textContent);
  return { editor, told, type, scrollTo, drawn, openCell, cellOpen, lastRow: () => editor.text().split('\n').at(-1) };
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
  const { editor, openCell, lastRow } = await prices();
  const { box, write, press } = openCell();
  write('円');

  press({ key: 'Enter', keyCode: 229, isComposing: true });
  const composed = box.isConnected;
  press({ key: 'Enter', keyCode: 13 });
  const kept = [lastRow(), box.isConnected];
  editor.undo();
  const undone = [lastRow(), editor.canUndo()];
  editor.dispose();

  assert.deepEqual([composed, kept, undone], [true, ['| 円 | 2 |', false], ['| 1 | 2 |', false]]);
});

// The table is drawn anew with the words kept, and the next cell opened in that; with nothing written it stays as it is drawn
test('Tab goes on from a cell of a table to the one after it, the words kept, and Shift+Tab to the one before', async () => {
  const { editor, openCell, cellOpen, lastRow } = await prices();
  const first = openCell();
  first.write('90');

  first.press({ key: 'Tab' });
  await new Promise((drawn) => setTimeout(drawn, 0));
  const second = cellOpen();
  const goneOn = [second.box.value, lastRow()];
  second.press({ key: 'Tab', shiftKey: true });
  const goneBack = [cellOpen().box.value, lastRow()];
  editor.dispose();

  assert.deepEqual([goneOn, goneBack], [['2', '| 90 | 2 |'], ['90', '| 90 | 2 |']]);
});

// Whoever saves the note, or asks before the page is closed, does not know that a cell of it has a box of its own
test('What is written in a cell of a table is in the text and told of at once, and once; given up by Escape, it is not in it any more', async () => {
  const { editor, told, openCell, lastRow } = await prices();
  /** The last row and how often a change was told of so far, each time. @type {unknown[]} */
  const seen = [];
  const note = () => void seen.push([lastRow(), told.typed]);

  const given = openCell();
  given.write('90');
  note();
  given.press({ key: 'Escape' });
  note();
  const isOpen = given.box.isConnected;
  const kept = openCell();
  note();
  kept.write('90');
  note();
  kept.press({ key: 'Enter' });
  note();
  editor.dispose();

  assert.deepEqual(seen, [['| 90 | 2 |', 1], ['| 1 | 2 |', 2], ['| 1 | 2 |', 2], ['| 90 | 2 |', 3], ['| 90 | 2 |', 3]]);
  assert.equal(isOpen, false);
});

test('A cell of a table written back to what it said has nothing in it to undo', async () => {
  const { editor, openCell } = await prices();
  const { write } = openCell();

  write('90');
  write('1');
  const canUndo = editor.canUndo();
  editor.dispose();

  assert.equal(canUndo, false);
});

test('What is being written in a cell of a table is undone as what is typed around it is, and done again', async () => {
  const { editor, openCell, lastRow } = await prices();
  openCell().write('90');
  const canUndo = editor.canUndo();

  editor.undo();
  const undone = lastRow();
  editor.redo();
  const redone = lastRow();
  editor.dispose();

  assert.deepEqual([canUndo, undone, redone], [true, '| 1 | 2 |', '| 90 | 2 |']);
});

// The buttons for it leave the cursor where it is, in the box of the cell
for (const { how, isUndoneFirst, over } of [
  { how: 'undone before a key is pressed in it', isUndoneFirst: false, over: 'Prices' },
  { how: 'done again after that', isUndoneFirst: true, over: 'Prices of May' },
]) {
  test(`What is written in a cell of a table goes into that cell, the text over the table ${how}`, async () => {
    const { editor, type, openCell } = await prices();
    type(' of May', 'Prices'.length);
    if (isUndoneFirst) editor.undo();
    const { write, press } = openCell();

    if (!isUndoneFirst) editor.undo();
    write('90');
    if (isUndoneFirst) editor.redo();
    press({ key: 'Enter' });
    const text = editor.text();
    editor.dispose();

    assert.equal(text, `${over}\n\n| a | b |\n|---|---|\n| 90 | 2 |`);
  });
}

// Not every browser tells a box taken off the page that the cursor has left it
test('A table scrolled far out of sight while a cell of it is written has the words in it as it is come back to', async () => {
  const { editor, scrollTo, drawn, openCell } = await prices(`\n\n${'and so on\n'.repeat(2000)}`);
  openCell().write('90');

  scrollTo(editor.text().length);
  const away = drawn();
  scrollTo(0);
  const back = drawn();
  editor.dispose();

  assert.deepEqual([away, back], [[], ['90', '2']]);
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
