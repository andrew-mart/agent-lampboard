import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createResizer, restoreWidth } from '../public/view/resizer.js';

const { window } = new JSDOM('', { url: 'http://localhost/' });
Object.assign(globalThis, { document: window.document, localStorage: window.localStorage });

test('Double-click collapses the session list without losing its width, Shift-double-click still resets it', () => {
  const layout = document.createElement('main');
  const width = { property: '--sidebar-width', storageKey: 'viewer.sidebarWidth' };
  localStorage.setItem(width.storageKey, '360');
  restoreWidth(layout, width);
  const sidebar = document.createElement('aside');
  const handle = createResizer({
    layout, width, side: 'left', min: 200, max: () => 520, measure: () => 360,
    label: 'Session list width', className: 'sidebar-resizer',
    collapse: () => { sidebar.hidden = true; },
  });

  handle.dispatchEvent(new window.MouseEvent('dblclick'));
  assert.equal(sidebar.hidden, true);
  assert.equal(layout.style.getPropertyValue(width.property), '360px');
  assert.equal(localStorage.getItem(width.storageKey), '360');

  sidebar.hidden = false;
  handle.dispatchEvent(new window.MouseEvent('dblclick', { shiftKey: true }));
  assert.equal(sidebar.hidden, false);
  assert.equal(layout.style.getPropertyValue(width.property), '');
  assert.equal(localStorage.getItem(width.storageKey), null);
});

test('Enter collapses a focused splitter while the arrow keys keep resizing it', () => {
  const layout = document.createElement('main');
  const width = { property: '--sidebar-width', storageKey: 'viewer.sidebarWidth' };
  let collapsed = false;
  const handle = createResizer({
    layout, width, side: 'left', min: 200, max: () => 520, measure: () => 300,
    label: 'Session list width', className: 'sidebar-resizer',
    collapse: () => { collapsed = true; },
  });
  handle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' }));
  assert.equal(layout.style.getPropertyValue(width.property), '316px');
  assert.equal(collapsed, false);
  handle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  assert.equal(collapsed, true);
  assert.equal(localStorage.getItem(width.storageKey), '316');
});
