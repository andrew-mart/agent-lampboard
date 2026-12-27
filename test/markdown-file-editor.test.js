import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
const { mountMarkdownFileEditor } = await import('../public/view/markdown-file-editor.js');

/** The place in the side panel that one file after another is edited in. */
function panelPlace() {
  const host = window.document.createElement('div');
  window.document.body.replaceChildren(host);
  return host;
}

/**
 * A markdown file edited there, in place of the one before it, in an editor standing in for the notes' own: what the panel is
 * told, and what is done with the editor, recorded.
 * @param {HTMLElement} host
 */
async function fileIn(host) {
  /** @type {string[]} */
  const told = [];
  let text = '';
  const writing = window.document.createElement('textarea');
  const editor = await mountMarkdownFileEditor(
    host,
    { text: '# Plan\n', path: 'D:/dev/shop/plan.md', line: undefined, onChange: () => void told.push('changed'), onSave: () => void told.push('save'), onLook: () => undefined },
    {
      onOpen: () => undefined,
      mount: async (place, options) => {
        text = options.text;
        place.replaceChildren(writing);
        told.push(`mounted ${options.shown}`);
        const undo = () => {
          text = '# Plan\n';
          options.onChange();
        };
        return { text: () => text, replace: (next) => void (text = next), focus: () => undefined, hasFocus: () => false, undo, redo: () => undefined, canUndo: () => true, canRedo: () => false, dispose: () => void told.push('disposed') };
      },
    },
  );
  /** A key pressed in the text, Ctrl held. @param {KeyboardEventInit} key @returns {boolean} — whether it is kept from the browser */
  const press = (key) => !writing.dispatchEvent(new window.KeyboardEvent('keydown', { ctrlKey: true, bubbles: true, cancelable: true, ...key }));
  return { editor, told, press };
}
const ctrlS = { key: 's', code: 'KeyS' };

// A markdown file is edited in the side panel as a note is — in the note's editor, told nothing of it is a note's — and
// saved as a file is: Ctrl+S saves it; it is prose, with no code's tools
test('markdownFileEditor_Should_EditFileInNotesEditor_SavedOnCtrlS', async () => {
  const { editor, told, press } = await fileIn(panelPlace());

  const isKept = press(ctrlS);
  editor.undo();
  editor.dispose();

  assert.deepEqual({ isKept, tools: editor.tools, text: editor.text(), told }, { isKept: true, tools: 'prose', text: '# Plan\n', told: ['mounted preview', 'save', 'changed', 'disposed'] });
});

test('Ctrl+S saves the file being edited once, whatever was edited in its place before', async () => {
  const host = panelPlace();
  const before = [await fileIn(host), await fileIn(host)];
  for (const { editor } of before) editor.dispose();
  const { told, press } = await fileIn(host);

  press(ctrlS);

  assert.deepEqual([...before, { told }].map((one) => one.told.filter((what) => what === 'save').length), [0, 0, 1]);
});

// By the letter where the layout has it, as the browser's own keys go; by the place of its key where it has other letters
for (const { what, key, saves } of [
  { what: 'the key of S under a Russian layout, which writes ы', key: { key: 'ы', code: 'KeyS' }, saves: true },
  { what: 'the key that writes s under Dvorak', key: { key: 's', code: 'Semicolon' }, saves: true },
  { what: 'the key of S under Dvorak, which writes o', key: { key: 'o', code: 'KeyS' }, saves: false },
  { what: 'AltGr and the key of S under a Polish layout, which write ś', key: { key: 'ś', code: 'KeyS', altKey: true }, saves: false },
]) {
  test(`Ctrl with ${what}, ${saves ? 'saves the file' : 'is left to the browser'}`, async () => {
    const { told, press } = await fileIn(panelPlace());

    assert.deepEqual([press(key), told.includes('save')], [saves, saves]);
  });
}
