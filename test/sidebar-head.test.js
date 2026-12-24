import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createSidebarHead } = await import('../public/view/sidebar-head.js');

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
  const head = createSidebarHead({ row, searchRow, search, options, newWorkspace, tools: [summary], onMode: (mode) => told.push(`list: ${mode}`) });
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

// Each list's own button ends the row: the sessions list's ⚙ opens its options over it — a press in them, a box
// ticked, keeps them; a press elsewhere or Escape puts them away — herdr's ＋ opens a new workspace
test('sidebarHead_Should_OpenSessionsOptionsOverTheList_AndGiveHerdrItsNewWorkspace', () => {
  const page = sidebarHead();
  const options = () => page.buttons.querySelector('.sidebar-options');
  page.head.show({ mode: 'herdr', herdr: true });
  const inHerdr = { options: options()?.hasAttribute('hidden'), newWorkspace: page.newWorkspace.hidden };
  page.head.show({ mode: 'sessions', herdr: true });
  const inSessions = { options: options()?.hasAttribute('hidden'), newWorkspace: page.newWorkspace.hidden, open: !page.options.hidden };

  page.press('.sidebar-options');
  const opened = !page.options.hidden;
  page.options.querySelector('input')?.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
  const keptByPressInside = !page.options.hidden;
  window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
  const awayOnPressElsewhere = page.options.hidden;
  page.press('.sidebar-options');
  page.options.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  assert.deepEqual(
    { inHerdr, inSessions, opened, keptByPressInside, awayOnPressElsewhere, awayOnEscape: page.options.hidden },
    { inHerdr: { options: true, newWorkspace: false }, inSessions: { options: false, newWorkspace: true, open: false }, opened: true, keptByPressInside: true, awayOnPressElsewhere: true, awayOnEscape: true },
  );
});
