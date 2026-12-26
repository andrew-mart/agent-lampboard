import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
const { openContextMenu } = await import('../public/view/context-menu.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

/** A menu of two commands open at a point of the page, what is run and how often it was told closed recorded. */
function menuOpen() {
  /** @type {string[]} */
  const run = [];
  let closed = 0;
  const command = (/** @type {string} */ name) => ({ name, glyph: 'copy', key: undefined, run: () => void run.push(name) });
  openContextMenu({ at: { x: 40, y: 60 }, label: 'load', groups: [[command('Go to definition')], [command('Copy')]], onClose: () => void (closed += 1) }, page.overlays);
  const menu = window.document.querySelector('.context-menu');
  assert.ok(menu instanceof window.HTMLElement);
  return { menu, run, closed: () => closed };
}

/** A key pressed where the focus is, and whether the menu kept it to itself. @param {string} key */
function keepsKey(key) {
  return !(window.document.activeElement ?? window.document.body).dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

// A menu under the pointer is of what is there: it goes as that moves, or as its user turns to something else
for (const [what, act] of /** @type {readonly [string, () => void][]} */ ([
  ['a press elsewhere', () => page.press(window.document.body)],
  ['Escape', () => void page.escape()],
  ['Tab', () => void keepsKey('Tab')],
  ['a scroll', () => void window.document.dispatchEvent(new window.Event('scroll'))],
  ['the window changing', () => void window.dispatchEvent(new window.Event('resize'))],
  ['the window left', () => void window.dispatchEvent(new window.Event('blur'))],
])) {
  test(`The menu at the pointer goes with ${what}, and who opened it is told once`, () => {
    const { menu, run, closed } = menuOpen();
    const opened = menu.isConnected;

    act();

    assert.deepEqual({ opened, after: menu.isConnected, closed: closed(), run }, { opened: true, after: false, closed: 1, run: [] });
  });
}

test('The menu opens at the pointer and has the arrows, Home and End while it is open, the page after it', () => {
  const { menu, run } = menuOpen();
  const at = [menu.style.left, menu.style.top];
  const items = [...menu.querySelectorAll('button')];
  const focused = ['End', 'ArrowDown', 'ArrowUp', 'Home'].map((key) => (keepsKey(key) ? items.findIndex((item) => item === window.document.activeElement) : 'left to the page'));

  items[1]?.click();

  assert.deepEqual(
    { at, focused, run, after: ['ArrowDown', 'Home', 'Tab'].map(keepsKey) },
    { at: ['40px', '70px'], focused: [1, 0, 1, 0], run: ['Copy'], after: [false, false, false] },
  );
});
