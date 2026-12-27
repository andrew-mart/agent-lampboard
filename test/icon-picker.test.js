import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { workspaceIcons } from '../public/model/tab-icon.js';
import { barAboveSession, changingSidebar, clickOn, createHerdrSidebar, drawnFrom, escapes, nameIn, page, partsOfViews, pressIn, settled, shownIn, web, window } from '../test-support/herdr-views.js';

beforeEach(() => window.document.body.replaceChildren());

// The emoji at hand are those put on tabs and workspaces last, the latest first, ahead of the usual ones — a
// workspace's in the sidebar, a new tab's in the tab bar; Lucide's icons stay in their own tab
test('The icons used last are at hand first, the latest ahead', () => {
  const now = drawnFrom({ herdr: true, recentIcons: ['🍉', 'lucide:wallet@green', '🦊'], workspaces: [web] }, { opened: { kind: 'session', id: 's1' } });
  const element = window.document.createElement('div');
  createHerdrSidebar(element, partsOfViews(), page.overlays).show(now);
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  const { bar, click } = barAboveSession();
  bar.show(now);
  click('.herdr-tab-new');
  click('.herdr-icon-picker > button');
  /** The first ones at hand. @param {Element} root */
  const atHand = (root) => [...root.querySelectorAll('.herdr-icon-at-hand > button')].slice(0, 3).map((button) => button.textContent);

  assert.deepEqual({ workspace: atHand(element), tab: atHand(bar.element) }, { workspace: ['🍉', '🦊', '🐙'], tab: ['🍉', '🦊', '🚀'] });
});

// A tab's icon stands in its name in herdr, which holds no other
test("A tab's icon is picked among emoji alone, a workspace's among Lucide's icons too", () => {
  /** What a view's button of the icons is called, and the kinds of them it opens. @param {HTMLElement} view */
  const offeredIn = (view) => {
    pressIn(view, '.herdr-icon-picker > button');
    return [view.querySelector('.herdr-icon-picker > button')?.getAttribute('aria-label'), [...view.querySelectorAll('.herdr-icon-tab')].map((kind) => kind.textContent)];
  };
  const { bar } = barAboveSession();
  bar.addTabBeside();
  const tab = offeredIn(bar.element);
  const { element, sidebar } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  const workspace = offeredIn(element);

  assert.deepEqual({ tab, workspace }, { tab: ['Icon of the tab', []], workspace: ['Icon of the workspace', ['Emoji', 'Icons']] });
});

// A workspace's icon is picked by hand as it is named: kept ahead of its name in herdr
test("An emoji picked beside a workspace's name goes ahead of the name in herdr", async () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  pressIn(element, '.herdr-icon-at-hand > button');
  nameIn(element, 'shop');
  await new Promise((done) => setTimeout(done, 0));

  assert.deepEqual(asked, [['renameWorkspace', { workspace: 'w2', label: `${workspaceIcons[0]} shop` }]]);
});

// A tab gets an emoji icon ahead of its name — picked as it is named or opened — kept in its herdr label, so herdr
// shows it too
test("An emoji picked beside a tab's name goes ahead of the name in herdr, a new tab's too", async () => {
  const { bar, asked, click } = barAboveSession();
  /** @param {string} value */
  const type = (value) => {
    const box = bar.element.querySelector('input.herdr-tab-name');
    assert.ok(box instanceof window.HTMLInputElement);
    box.value = value;
    return box;
  };
  /** @param {string} icon */
  const pick = (icon) => {
    click('.herdr-tab-icon');
    const choice = [...bar.element.querySelectorAll('.herdr-icon-palette button')].find((button) => button.textContent === icon);
    assert.ok(choice instanceof window.HTMLElement, `no ${icon} to pick`);
    choice.click();
  };

  click('.herdr-chip.selected');
  click('.herdr-tab-rename');
  pick('🐞');
  type('checkout bug').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
  await settled();
  click('.herdr-tab-new');
  pick('🧪');
  type('tests');
  click('.herdr-tab-new-shell');
  await settled();

  assert.deepEqual(asked.filter(([what]) => what !== 'open'), [
    ['renameTab', { tab: 'w2:t1', label: '🐞 checkout bug' }],
    ['createTab', { tab: 'w2:t1', start: 'shell', label: '🧪 tests' }],
  ]);
});

// One of Lucide's icons is picked for a workspace as it is named, found by its words — "finance" finds a wallet — and
// kept for it by the viewer: herdr's name of it holds no emoji then
test("One of Lucide's icons is found for a workspace by its words, and kept by the viewer", async () => {
  const { element, sidebar, asked } = changingSidebar();
  const settle = () => new Promise((done) => setTimeout(done, 0));
  sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, label: '🦊 web', icon: '🦊' }] }, { opened: { kind: 'session', id: 's1' } }));

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  pressIn(element, '.herdr-icon-tab[data-tab="icons"]');
  await settle();
  const search = element.querySelector('.herdr-icon-search');
  assert.ok(search instanceof window.HTMLInputElement);
  search.value = 'finance';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  const found = [...element.querySelectorAll('.herdr-icon-grid > button')].filter((one) => !one.hasAttribute('hidden')).map((one) => one.getAttribute('data-name'));
  pressIn(element, '.herdr-icon-grid > button:not([hidden])');
  nameIn(element, 'shop');
  await settle();

  assert.deepEqual({ found, asked }, { found: ['wallet', 'coins'], asked: [['renameWorkspace', { workspace: 'w2', label: 'shop' }], ['setWorkspaceIcon', { workspace: 'w2', icon: 'lucide:wallet' }]] });
});

// The icons opened as a workspace or a tab is named, or a new tab filled in: Escape closes them alone, the focus back in
// the name's box, and the next one leaves the name or the form
for (const [what, open] of /** @type {readonly [string, () => { view: HTMLElement, name: string }][]} */ ([
  ["a workspace's name", () => {
    const { element, sidebar } = changingSidebar();
    sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
    clickOn(element, '.herdr-workspace.selected');
    pressIn(element, '.herdr-row-rename');
    return { view: element, name: '.herdr-row-name' };
  }],
  ["a tab's name", () => {
    const { bar } = barAboveSession('s3');
    bar.nameOpenTab();
    return { view: bar.element, name: '.herdr-tab-name' };
  }],
  ["a new tab's form", () => {
    const { bar } = barAboveSession('s3');
    bar.addTabBeside();
    return { view: bar.element, name: '.herdr-tab-new-name' };
  }],
])) {
  test(`Escape closes the icons opened from ${what} first, then the box`, () => {
    const { view, name } = open();
    const now = () => ({ icons: shownIn(view, '.herdr-icon-palette'), box: view.querySelector(name) !== null, focus: view.querySelector(name)?.contains(window.document.activeElement) ?? false });

    pressIn(view, '.herdr-icon-picker > button');
    const opened = now();
    const escaped = escapes(2, now);

    assert.deepEqual(
      { opened, escaped },
      { opened: { icons: true, box: true, focus: true }, escaped: { seen: [{ icons: false, box: true, focus: true }, { icons: false, box: false, focus: false }], leftToPage: 0 } },
    );
  });
}
