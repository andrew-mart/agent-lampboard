import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><head></head><body></body></html>', { pretendToBeVisual: true, url: 'https://notes.test/' });
// Milkdown looks for the DOM as its module loads and as it draws, as a page's own globals — its clock's events, the DOM's
// classes: they are set up first
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  const value = window[key];
  Reflect.set(globalThis, key, typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(window) : value);
}
/** Whatever is watched is in sight at once: a code block has its editor once it is. */
class SeenAtOnce {
  /** @param {(seen: { isIntersecting: boolean, target: Element }[]) => void} tell */
  constructor(tell) {
    this.tell = tell;
  }
  /** @param {Element} target */
  observe(target) {
    queueMicrotask(() => this.tell([{ isIntersecting: true, target }]));
  }
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { window, document: window.document, addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window), dispatchEvent: window.dispatchEvent.bind(window), Event: window.Event, CustomEvent: window.CustomEvent, IntersectionObserver: SeenAtOnce });
Object.assign(window, { IntersectionObserver: SeenAtOnce });
// jsdom has no layout: an editor that asks where its lines are is told nowhere
Object.assign(window.Range.prototype, { getClientRects: () => [], getBoundingClientRect: () => new window.DOMRect() });
const { mountBlocksEditor } = await import('../public/view/note-editor-blocks.js');
const { createNoteEditor } = await import('../public/view/note-editor.js');

/** Where the words of a note begin, and a line of code in it. */
const [firstBlock, codeLine] = ['.ProseMirror > :is(h1, p)', '.cm-line'];
/** Lets the editor read what was done to it: a turn of the event loop, far less than the pause after which Milkdown tells. */
const read = () => new Promise((done) => setTimeout(done, 0));

/** The cursor put at the end of a line of the note in the page. @param {string} place */
async function takeCursorTo(place) {
  const line = window.document.querySelector(place);
  const written = line?.closest('[contenteditable="true"]');
  if (!(line instanceof window.HTMLElement) || !(written instanceof window.HTMLElement)) throw new Error('no text in the note');
  written.focus();
  await read();
  window.document.getSelection()?.collapse(line, line.childNodes.length);
  await read();
  return line;
}

/**
 * A note in Milkdown's blocks, and words typed at the end of its first block, or of another place in it — as the browser
 * puts them where the cursor is, the editor reading them from there.
 * @param {string} text
 */
async function noteIn(text) {
  const host = window.document.createElement('div');
  window.document.body.replaceChildren(host);
  const told = { typed: 0 };
  const editor = await mountBlocksEditor(host, { text, shown: 'preview', placeholder: 'Write here', onChange: () => void (told.typed += 1), onOpen: () => undefined });
  /** @param {string} words @param {string} [place] - the text they are typed at the end of */
  const type = async (words, place = firstBlock) => {
    const line = await takeCursorTo(place);
    const cursor = window.document.createRange();
    cursor.selectNodeContents(line);
    cursor.collapse(false);
    cursor.insertNode(window.document.createTextNode(words));
    await read();
  };
  return { editor, told, type };
}

// What is typed is undone and done again — what ↶ and ↷ press, and Ctrl+Z, Ctrl+Shift+Z — each there to do only while
// there is something to undo, or to do again
test('noteEditorBlocks_Should_UndoAndRedoWhatWasTyped', async () => {
  const { editor, type } = await noteIn('# Plan');
  const pressable = () => [editor.canUndo() ? 'undo' : '', editor.canRedo() ? 'redo' : ''].join('|');

  const opened = pressable();
  await type(' for May');
  const typed = { text: editor.text().trim(), pressable: pressable() };
  editor.undo();
  const undone = { text: editor.text().trim(), pressable: pressable() };
  editor.redo();
  const redone = { text: editor.text().trim(), pressable: pressable() };
  editor.dispose();

  assert.deepEqual(
    { opened, typed, undone, redone },
    {
      opened: '|',
      typed: { text: '# Plan for May', pressable: 'undo|' },
      undone: { text: '# Plan', pressable: '|redo' },
      redone: { text: '# Plan for May', pressable: 'undo|' },
    },
  );
});

// The note given as it came again — changed on another device — has nothing to undo: Ctrl+Z, or ↶, would put back what
// this device had, over the other's change
test('noteEditorBlocks_Should_HaveNothingToUndo_OnceGivenNoteAsItCameAgain', async () => {
  const { editor, type } = await noteIn('# Plan');

  await type(' for May');
  editor.replace('# Plan from the phone');
  const given = { text: editor.text().trim(), undo: editor.canUndo() };
  editor.dispose();

  assert.deepEqual(given, { text: '# Plan from the phone', undo: false });
});

// ProseMirror keeps every Escape from the browser, and the page takes a key kept from it for one an editor had a use for: the
// side panel would never go away from a note. The blocks have none — but for their menus, which take the key themselves
test('Escape pressed in the blocks is left to the page, Enter is theirs', async () => {
  const { editor } = await noteIn('# Plan');
  const blocks = window.document.querySelector('.ProseMirror');
  /** Whether the editor kept a key from the browser. @param {string} key @param {number} keyCode */
  const keeps = (key, keyCode) => !blocks?.dispatchEvent(new window.KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true }));

  const kept = { Escape: keeps('Escape', 27), Enter: keeps('Enter', 13) };
  editor.dispose();

  assert.deepEqual(kept, { Escape: false, Enter: true });
});

// Milkdown writes markdown its own way: a note only read would come back changed, and be saved so. A file of Windows lines
// typed in keeps those
test('A note nobody has typed in reads as it was given, and so once more when what was typed is undone; typed in, it has lines as before', async () => {
  const given = 'Plan\r\n\r\n- one\r\n- two  \r\n\r\n3. three\r\n3. four\r\n\r\n| a | b |\r\n|---|:-:|\r\n| 1 | 2 |';
  const { editor, type } = await noteIn(given);

  const opened = editor.text();
  await type(' for May');
  const typed = editor.text();
  editor.undo();
  const undone = editor.text();
  editor.replace('From the phone\n\n- one');
  const cameAgain = editor.text();
  await type(', by Ann');
  editor.undo();
  const undoneAgain = editor.text();
  editor.dispose();

  assert.deepEqual([opened, undone, cameAgain, undoneAgain], [given, given, 'From the phone\n\n- one', 'From the phone\n\n- one']);
  assert.match(typed, /^Plan for May\r\n/);
  assert.doesNotMatch(typed, /[^\r]\n/);
});

const withCode = 'Run it\n\n```\nnpm test\n```';

// The code has an editor of its own there, and the cursor with it
for (const { where, place } of [
  { where: 'its words', place: firstBlock },
  { where: 'a code block', place: codeLine },
]) {
  test(`What is typed in ${where} is told of at once, not once the typing stops, and the cursor put there is no typing`, async () => {
    const { editor, told, type } = await noteIn(withCode);
    await read();
    await takeCursorTo(place);
    const cursorAlone = told.typed;

    await type(' now', place);
    const isToldOf = told.typed > 0;
    const text = editor.text();
    editor.dispose();

    assert.deepEqual([cursorAlone, isToldOf], [0, true]);
    assert.match(text, / now\n/);
  });
}

// The code has the focus then, not Milkdown's own text
test('A note come again while the cursor is in a code block of it waits until the cursor is out of all of the note', async () => {
  const editor = createNoteEditor({ text: withCode, shown: 'preview', placeholder: 'Write here', save: () => undefined, onOpen: () => undefined, mount: mountBlocksEditor });
  const elsewhere = window.document.createElement('input');
  window.document.body.replaceChildren(editor.element, elsewhere);
  while (window.document.querySelector(codeLine) === null) await read();
  await takeCursorTo(firstBlock);
  await takeCursorTo(codeLine);

  editor.show('Run it by hand');
  const waiting = editor.text();
  elsewhere.focus();
  await read();
  const left = editor.text();
  editor.dispose();

  assert.deepEqual([waiting, left], [withCode, 'Run it by hand']);
});
