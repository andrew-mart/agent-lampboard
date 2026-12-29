// The branches worked on beside a session, in its outline (public/view/work-trees-view.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// the icons are drawn as their module loads: the DOM is set up first
Object.assign(globalThis, { window, document: window.document });
const { createWorkTreesView } = await import('../public/view/work-trees-view.js');

/** @typedef {import('../public/model/work-trees.js').WorkTree} WorkTree */

const now = Date.parse('2026-03-01T12:00:00.000Z');
/** @type {WorkTree} */
const feat = { folder: '/trees/feat', branch: 'feat', repository: 'shop', isOwn: false, at: now - 38 * 60_000 };
/** @type {WorkTree} */
const pinned = { folder: '/trees/old', branch: 'old', repository: 'shop', isOwn: false, at: undefined };
/** @type {WorkTree} */
const own = { folder: '/shop', branch: undefined, repository: 'shop', isOwn: true, at: now };

/** What is read in each row. @param {Element} list */
const rowsOf = (list) => [...list.querySelectorAll('button')].map((row) => [...row.querySelectorAll('span')].filter((part) => part.childElementCount === 0).map((part) => part.textContent).filter((text) => text !== '').join(' | '));

test('The branches that a session works on are listed with how long ago it did, and the one pressed is opened', () => {
  /** @type {WorkTree[]} */
  const opened = [];
  const view = createWorkTreesView((tree) => opened.push(tree));
  view.show([feat, pinned, own], now);
  const rows = view.element.querySelectorAll('button');
  rows[1]?.click();

  assert.deepEqual({ hidden: view.element.hidden, seen: rowsOf(view.element), title: rows[0]?.title, opened }, { hidden: false, seen: ['feat | 38m', 'old', 'no branch | runs here'], title: 'What feat changed — shop, /trees/feat', opened: [pinned] });
});

test('Of work trees of several repositories each is told with its own: their branches may have one name', () => {
  const view = createWorkTreesView(() => undefined);
  view.show([feat, { ...feat, folder: '/trees/bank', repository: 'bank' }], now);

  assert.deepEqual(rowsOf(view.element), ['feat | shop | 38m', 'feat | bank | 38m']);
});

test('A session that works where it runs alone has no list of branches', () => {
  const view = createWorkTreesView(() => undefined);
  const before = view.element.hidden;
  view.show([feat, own], now);
  view.show([own], now);

  assert.deepEqual([before, view.element.hidden], [true, true]);
});
