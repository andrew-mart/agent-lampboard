import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { workspaceHue } from '../public/model/workspace-color.js';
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
  state.watch(['listing', 'rowsAtOnce', 'shown', 'workspaces', 'history', 'names', 'layout', 'copies', 'minute'], list.show);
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

/** @type {import('../public/model/history.js').Place} */
const place = { workspace: 'shop', tab: 'tests', earlierTabs: [], terminal: undefined, folder: undefined, firstSeen: 1, lastSeen: 2, open: true, note: undefined };
/** @param {number} number @returns {import('../public/model/herdr.js').HerdrLayout} */
const shopAt = (number) => ({ herdr: true, workspaces: [{ id: 'w1', number, label: 'shop', status: 'idle', activeTab: undefined, tabs: [] }] });
/** What shows in a row, at first and once this is told, by what tells it. */
/** @type {readonly { what: string, told: Partial<import('../public/view/page-state.js').Told>, shows: (row: HTMLElement) => unknown, before: unknown, after: unknown }[]} */
const facts = [
  { what: 'whose it is', told: { sessions: [{ ...api, agent: 'codex' }] }, shows: (row) => row.querySelector('.session-agent')?.textContent, before: undefined, after: 'codex' },
  { what: 'the folder it goes on in', told: { sessions: [{ ...api, cwd: '/srv/blog' }] }, shows: (row) => row.querySelector('.session-folder')?.textContent, before: 'api', after: 'blog' },
  { what: 'the workspace it goes on in', told: { workspaces: { ...inHerdr.workspaces, of: new Map([['api', '🧭 site']]) } }, shows: (row) => row.querySelector('.session-workspace')?.textContent, before: 'shop', after: 'site' },
  { what: 'the colour of that', told: { workspaces: { ...inHerdr.workspaces, of: new Map([['api', 'site']]) } }, shows: (row) => row.style.getPropertyValue('--workspace-hue'), before: String(workspaceHue('shop')), after: String(workspaceHue('site')) },
  { what: 'the colour of the one it ran in, closed', told: { workspaces: { ...inHerdr.workspaces, of: new Map() }, history: { api: { ...place, workspace: 'site' } } }, shows: (row) => row.style.getPropertyValue('--workspace-hue'), before: String(workspaceHue('shop')), after: String(workspaceHue('site')) },
  { what: 'no workspace under a head that names it', told: { byWorkspace: true }, shows: (row) => row.querySelector('.session-workspace')?.textContent, before: 'shop', after: undefined },
  { what: 'the icon its workspace is given', told: { workspaces: { ...inHerdr.workspaces, icons: new Map([['api', '🧭']]) } }, shows: (row) => row.querySelector('.workspace-icon')?.textContent, before: undefined, after: '🧭' },
  { what: 'the new name of its tab', told: { history: { api: { ...place, tab: 'checks' } } }, shows: (row) => row.querySelector('.session-tab')?.textContent, before: 'tests', after: 'checks' },
  { what: 'its own short name before that of its tab', told: { names: { isOffered: true, of: new Map([['api', 'checkout']]) } }, shows: (row) => row.querySelector('.session-tab')?.textContent, before: 'tests', after: 'checkout' },
  { what: 'no name of a tab that has a number alone', told: { history: { api: { ...place, tab: '3' } } }, shows: (row) => row.querySelector('.session-tab')?.textContent, before: 'tests', after: undefined },
  { what: 'that its tab is closed', told: { history: { api: { ...place, open: false } } }, shows: (row) => row.querySelector('.session-sub > :last-child')?.textContent, before: '5m', after: 'closed · 5m' },
  { what: 'on hover what it is for', told: { history: { api: { ...place, note: 'The flaky one' } } }, shows: (row) => row.title, before: '', after: 'api\nThe flaky one' },
  { what: 'that it stands on the page', told: { shown: { kind: 'session', id: 'api', agent: 'claude' } }, shows: (row) => row.classList.contains('selected'), before: false, after: true },
];
for (const { what, told, shows, before, after } of facts) {
  test(`The row of a session tells ${what} as soon as that is told`, (t) => {
    const { element, changes } = listShown(t, { sessions: [api], history: { api: place }, byWorkspace: false });
    const row = () => {
      const shown = element.querySelector('.session-item');
      assert.ok(shown instanceof window.HTMLElement);
      return shown;
    };
    const first = shows(row());

    changes(told);

    assert.deepEqual([first, shows(row())], [before, after]);
  });
}

test("The robots of a session written to play the story of its workspace, another one once that has another number, and those at rest stay as they are", (t) => {
  const workspaces = { ...inHerdr.workspaces, of: new Map([['api', 'shop'], ['docs', 'shop']]) };
  const { element, changes } = listShown(t, { sessions: [listed('api', 0), docs], workspaces, layout: shopAt(1), byWorkspace: false });
  const rows = () => [...element.querySelectorAll('.session-item')];
  const story = () => rows()[0]?.querySelector('.robots')?.getAttribute('class');
  const [first, atRest] = [story(), rows()[1]];

  changes({ layout: shopAt(2) });

  assert.ok(first !== undefined && story() !== first, `${first}, then ${story()}`);
  assert.equal(rows()[1], atRest);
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
