import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { iconButton } = await import('../public/view/icon-button.js');

test('A button that is an icon alone tells what it does on hover and to a screen reader, and sends no form', () => {
  const button = iconButton('head-files', 'folder', "The project's files");

  assert.deepEqual([button.title, button.getAttribute('aria-label'), button.getAttribute('type')], ["The project's files", "The project's files", 'button']);
  assert.deepEqual([button.className, button.querySelectorAll('svg').length], ['icon-button head-files', 1]);
});
