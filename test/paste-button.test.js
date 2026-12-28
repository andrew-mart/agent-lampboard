import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, matchMedia: () => ({ matches: false }) });
const { createPasteButton } = await import('../public/view/paste-button.js');

/** One thing on the clipboard, by the formats it is in. @param {Readonly<Record<string, string>>} formats */
const thing = (formats) => ({
  types: Object.keys(formats),
  async getType(/** @type {string} */ type) {
    const content = formats[type];
    if (content === undefined) throw new DOMException(`The type ${type} was not found`, 'NotFoundError');
    return new Blob([content], { type });
  },
});

/**
 * The button over a clipboard, and what the box gets of it.
 * @param {{ read?: () => Promise<ReturnType<typeof thing>[]>, readText?: () => Promise<string> }} clipboard
 */
function buttonOver(clipboard) {
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: clipboard });
  /** @type {(string | string[])[]} */
  const got = [];
  const button = createPasteButton({
    holdPlace: () => () => undefined,
    onWords: (words) => got.push(words),
    onPictures: (pictures) => got.push(pictures.map(({ name, type }) => `${name}, ${type}`)),
    onRefused: (why) => got.push(why),
  });
  return { ...button, got };
}
const settled = () => new Promise((done) => setTimeout(done, 5));

const [words, more] = [thing({ 'text/plain': 'Run the tests' }), thing({ 'text/plain': 'Then commit' })];
const [shot, photo] = [thing({ 'text/html': '<img src="shot.png">', 'text/plain': 'shot.png', 'image/png': 'png' }), thing({ 'image/jpeg': 'jpeg' })];
const clipboards = /** @type {const} */ ([
  ['words', { read: async () => [words] }, ['Run the tests']],
  ['a picture copied from a page, its address beside it', { read: async () => [shot] }, [['pasted.png, image/png']]],
  ['several things: the first words, and all the pictures', { read: async () => [shot, words, photo, more] }, ['Run the tests', ['pasted.png, image/png', 'pasted.jpeg, image/jpeg']]],
  ['nothing', { read: async () => [] }, ['The clipboard holds nothing to paste.']],
  ['words marked up alone, and plain ones after them', { read: async () => [thing({ 'text/html': '<b>Run</b>' }), words] }, ['Run the tests']],
  ['words, in a browser that hands over no more', { readText: async () => 'Run the tests' }, ['Run the tests']],
]);
for (const [what, clipboard, gets] of clipboards) {
  test(`A clipboard pressed into the box that holds ${what}`, async () => {
    const { element, got } = buttonOver(clipboard);

    element.click();
    await settled();

    assert.deepEqual(got, gets);
  });
}

test('A press on the button leaves the cursor, and what is selected, in the box', () => {
  const { element } = buttonOver({ read: async () => [words] });
  const press = new window.MouseEvent('mousedown', { bubbles: true, cancelable: true });

  element.dispatchEvent(press);

  assert.equal(press.defaultPrevented, true);
});

test('What the clipboard gives once the box is gone from the page goes nowhere', async () => {
  const { element, dispose, got } = buttonOver({ read: async () => [words, photo] });

  element.click();
  dispose();
  await settled();

  assert.deepEqual(got, []);
});

test('A clipboard that has come is waited for no more', async () => {
  const { element } = buttonOver({ read: async () => [words] });
  const running = () => process.getActiveResourcesInfo().filter((one) => one === 'Timeout').length;
  const before = running();

  element.click();
  await settled();

  assert.equal(running(), before);
});
