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

/** The list drawn from the state of a page, and drawn anew as that changes. @param {import('node:test').TestContext} t */
function listShown(t) {
  t.mock.timers.enable({ apis: ['Date'], now });
  const state = createPageState({ sessions: [api, docs, web], ...inHerdr });
  const element = document.createElement('nav');
  const list = createSessionList(element, { more: () => undefined });
  list.show(state.now());
  return {
    element,
    /** @param {Partial<import('../public/view/page-state.js').Told>} told */
    changes(told) {
      state.change(told);
      list.show(state.now());
    },
  };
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

  changes({ sessions: [{ ...api }, docs, web], history: {}, layout: { herdr: true, workspaces: [] }, listChosen: 'sessions', minute: 1 });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(touched, 0);
});
