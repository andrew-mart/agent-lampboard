import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createSidebarHead } = await import('../public/view/sidebar-head.js');
const { pageAround } = await import('../test-support/around-view.js');
const around = pageAround(window);

/**
 * The sidebar's head as the page has it — its row, the search's row under it, the sessions list's options, herdr's ＋ —
 * with the searches and the lists asked for recorded.
 */
function sidebarHead() {
  const { document } = window;
  const row = document.createElement('div');
  const searchRow = document.createElement('div');
  const search = document.createElement('input');
  searchRow.append(search);
  const options = document.createElement('div');
  options.append(document.createElement('input'));
  const newWorkspace = document.createElement('button');
  document.body.replaceChildren(row, searchRow, options);
  /** @type {string[]} */
  const told = [];
  search.addEventListener('input', () => told.push(`search: ${search.value}`));
  const summary = Object.assign(document.createElement('button'), { className: 'icon-button summary' });
  const head = createSidebarHead({ row, searchRow, search, options, newWorkspace, tools: [summary], onMode: (mode) => told.push(`list: ${mode}`) }, around.overlays);
  const buttons = row.nextElementSibling;
  assert.ok(buttons instanceof window.HTMLElement);
  /** @param {string} selector */
  const press = (selector) => {
    const button = buttons.querySelector(selector) ?? searchRow.querySelector(selector);
    assert.ok(button instanceof window.HTMLElement, `no ${selector}`);
    button.click();
  };
  return { head, row, buttons, searchRow, search, options, newWorkspace, told, press };
}

// The lists' buttons have a row of their own under the usage, which has its row to itself: search, the other list, what
// both lists have, and the list's own at the end — herdr's ＋, the sessions list's ⚙
test('sidebarHead_Should_KeepTheListsButtonsInOneRow_UnderTheUsage', () => {
  const page = sidebarHead();
  const shown = () => [...page.buttons.querySelectorAll('button')].filter((one) => !one.hidden).map((one) => (one === page.newWorkspace ? 'new workspace' : one.className.replace('icon-button ', '')));

  page.head.show({ mode: 'herdr', herdr: true });
  assert.deepEqual(shown(), ['sidebar-find', 'sidebar-switch', 'summary', 'new workspace']);
  page.head.show({ mode: 'sessions', herdr: true });
  assert.deepEqual(shown(), ['sidebar-find', 'sidebar-switch', 'summary', 'sidebar-options']);
  assert.equal(page.row.querySelector('button'), null);
});

// Search opens in place of the buttons, the usage staying over it, its box focused; ✕ — or Escape, which goes no further,
// not to the page's Escape that stops Claude — closes it, the search cleared
test('sidebarHead_Should_OpenSearchInPlaceOfTheButtons_And_CloseItCleared', () => {
  const page = sidebarHead();
  let escapesPast = 0;
  window.document.addEventListener('keydown', (event) => (escapesPast += event.key === 'Escape' ? 1 : 0));
  page.head.show({ mode: 'herdr', herdr: true });
  const shown = () => ({ usage: !page.row.hidden, buttons: !page.buttons.hidden, search: !page.searchRow.hidden });
  const before = shown();

  page.press('.sidebar-find');
  const opened = { ...shown(), focused: window.document.activeElement === page.search };
  page.search.value = 'shop';
  page.press('.search-close');
  const closed = shown();
  page.press('.sidebar-find');
  page.search.value = 'web';
  page.search.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  assert.deepEqual(
    { before, opened, closed, escaped: shown(), value: page.search.value, told: page.told, escapesPast },
    { before: { usage: true, buttons: true, search: false }, opened: { usage: true, buttons: false, search: true, focused: true }, closed: { usage: true, buttons: true, search: false }, escaped: { usage: true, buttons: true, search: false }, value: '', told: ['search: ', 'search: '], escapesPast: 0 },
  );
});

// The button of the other list — herdr's or every session's — is named for where it goes; without herdr there is no other
test('sidebarHead_Should_SwitchToTheOtherList_NamedForWhereItGoes', () => {
  const page = sidebarHead();
  const switching = () => page.buttons.querySelector('.sidebar-switch');

  page.head.show({ mode: 'herdr', herdr: true });
  const fromHerdr = switching()?.getAttribute('aria-label');
  page.press('.sidebar-switch');
  page.head.show({ mode: 'sessions', herdr: true });
  const fromSessions = switching()?.getAttribute('aria-label');
  page.press('.sidebar-switch');
  page.head.show({ mode: 'sessions', herdr: false });

  assert.deepEqual(
    { fromHerdr, fromSessions, told: page.told, withoutHerdr: switching()?.hasAttribute('hidden') },
    { fromHerdr: 'Every session, latest first', fromSessions: "herdr's workspaces and their tabs, as herdr shows them", told: ['list: sessions', 'list: herdr'], withoutHerdr: true },
  );
});

// Each list's own button ends the row: the sessions list's ⚙, or herdr's ＋ for a new workspace
test('sidebarHead_Should_GiveEachListItsOwnButton', () => {
  const page = sidebarHead();
  const own = () => ({ options: !page.buttons.querySelector('.sidebar-options')?.hasAttribute('hidden'), newWorkspace: !page.newWorkspace.hidden });

  page.head.show({ mode: 'herdr', herdr: true });
  const inHerdr = own();
  page.head.show({ mode: 'sessions', herdr: true });

  assert.deepEqual({ inHerdr, inSessions: own() }, { inHerdr: { options: false, newWorkspace: true }, inSessions: { options: true, newWorkspace: false } });
});

// ⚙ opens the sessions list's options over it: a box ticked in them leaves them open; a press outside closes them, and so
// does Escape — them alone, the agent at work going on — and the other list shown in this one's place
test('The options of the sessions list close on Escape, a press outside or the other list', () => {
  const page = sidebarHead();
  const opening = page.buttons.querySelector('.sidebar-options');
  const now = () => ({ open: !page.options.hidden, told: opening?.getAttribute('aria-expanded') });
  page.head.show({ mode: 'sessions', herdr: true });
  const atFirst = now();
  /** @param {() => void} act */
  const openedThen = (act) => {
    if (page.options.hidden) around.press(opening);
    act();
    return now();
  };

  const seen = {
    boxTicked: openedThen(() => around.press(page.options.querySelector('input'))),
    pressedOutside: openedThen(() => around.press(window.document.body)),
    escaped: openedThen(() => void around.escape()),
    otherList: openedThen(() => page.head.show({ mode: 'herdr', herdr: true })),
  };

  const closed = { open: false, told: 'false' };
  assert.deepEqual(
    { atFirst, ...seen, agentStopped: around.agentStopped() },
    { atFirst: closed, boxTicked: { open: true, told: 'true' }, pressedOutside: closed, escaped: closed, otherList: closed, agentStopped: 0 },
  );
});
