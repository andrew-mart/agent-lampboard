import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPageState } from '../public/view/page-state.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement, IntersectionObserver: class { observe() {} } });
const { createSessionList } = await import('../public/view/session-list.js');

const now = Date.UTC(2026, 9, 20, 10, 0);
/** @param {string} id @param {number} minutesAgo @returns {import('../public/model/session-list.js').SessionInfo} */
const listed = (id, minutesAgo) => {
  const activeAt = now - minutesAgo * 60_000;
  return { id, title: id, project: 'shop', cwd: `/srv/${id}`, agent: 'claude', branch: undefined, kind: 'interactive', modifiedAt: activeAt, size: 1, activeAt };
};
const [api, docs, web] = [listed('api', 5), listed('docs', 10), listed('web', 20)];
const inHerdr = { workspaces: { herdr: true, of: new Map([['api', 'shop'], ['web', 'site']]), icons: new Map() }, byWorkspace: true };

/** How long ago the rows say their sessions were worked on. @param {HTMLElement} element */
const agos = (element) => [...element.querySelectorAll('.session-sub > :last-child')].map(({ textContent }) => textContent);

/**
 * The list drawn from the state of a page, and drawn anew as that changes.
 * @param {import('node:test').TestContext} t
 * @param {Partial<import('../public/view/page-state.js').Told>} [told]
 */
function listShown(t, told = {}) {
  t.mock.timers.enable({ apis: ['Date'], now });
  const state = createPageState({ sessions: [api, docs, web], listChosen: 'sessions', ...inHerdr, ...told });
  const element = document.createElement('nav');
  const list = createSessionList(element, { more: () => undefined });
  state.watch(['listing', 'rowsAtOnce', 'shown', 'workspaces', 'history', 'layout', 'copies', 'minute'], list.show);
  return { element, changes: state.change };
}

// A list of a thousand sessions is drawn every few seconds while an agent works
test('Only what shows something else in the list is made anew: a row given another title, the head of a group that counts one more', (t) => {
  const { element, changes } = listShown(t);
  const before = [...element.children];

  changes({ sessions: [api, { ...docs, title: 'Explain the billing' }, web, listed('site', 30)], workspaces: { ...inHerdr.workspaces, of: new Map([...inHerdr.workspaces.of, ['site', 'site']]) } });

  const rows = [...element.children].map((row) => [row.textContent, before.includes(row)]);
  assert.deepEqual(rows, [
    ['shop1', true], ['apiapi5m', true],
    ['site2', false], ['webweb20m', true], ['sitesite30m', false],
    ['No workspace1', true], ['Explain the billingdocs10m', false],
  ]);
});

test('Nothing in the list is touched while its rows show the same', async (t) => {
  const { element, changes } = listShown(t);
  let touched = 0;
  new window.MutationObserver(() => (touched += 1)).observe(element, { subtree: true, childList: true, attributes: true, characterData: true });

  changes({ sessions: [{ ...api }, docs, web], history: {}, layout: { herdr: true, workspaces: [] }, minute: 1 });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(touched, 0);
});

// While agents work herdr has news every few seconds, and each time one of a thousand sessions is a minute older
test('How long ago a session was worked on stands as it is while herdr alone has news, and goes on with anything else', (t) => {
  const { element, changes } = listShown(t);
  t.mock.timers.tick(60_000);

  changes({ layout: { herdr: true, workspaces: [] } });
  const before = agos(element);
  changes({ minute: 1 });

  assert.deepEqual([before, agos(element)], [['5m', '20m', '10m'], ['6m', '21m', '11m']]);
});

test("Come in the place of herdr's list, as herdr is gone, the list tells how long ago as of then", (t) => {
  const { element, changes } = listShown(t, { layout: { herdr: true, workspaces: [] }, listChosen: 'herdr' });
  const inItsPlace = agos(element);
  t.mock.timers.tick(60_000);

  changes({ layout: { herdr: false, workspaces: [] } });

  assert.deepEqual([inItsPlace, agos(element)], [[], ['6m', '21m', '11m']]);
  assert.equal(element.querySelectorAll('.session-robot').length, 0);
});
