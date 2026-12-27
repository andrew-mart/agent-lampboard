import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { changingSidebar, clickOn, createHerdrSidebar, drawnFrom, escapes, failed, groupedSidebar, nameIn, narrowedShop, openOfHerdrs, page, paneFacts, paneOf, partsOfViews, pressIn, settled, shownIn, web, webWithIcon, webWithIdOf, window } from '../test-support/herdr-views.js';

beforeEach(() => window.document.body.replaceChildren());

// Many tabs are never named, so a session is told by its title: it is the row's first line, where it runs comes under it
test('herdrSidebar_Should_LeadSessionRowWithItsTitle_And_TellWorkspaceAndTabUnderIt', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [web] }));

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-tabs .herdr-tab-text')].map((text) => [...text.children].map((line) => line.textContent)),
    [
      ['Upgrade to Node 24', 'web · node-24 · codex'],
      ['Fix the flaky checkout test', 'web · s1'],
      ['notes', 'web'],
    ],
  );
});

// A workspace's rows take its colour — its own row and the rows of the sessions running in it — set apart from another
// workspace's
test('herdrSidebar_Should_TintWorkspaceAndItsSessions_WithWorkspaceColour', () => {
  const element = window.document.createElement('div');
  const api = { ...web, id: 'w3', number: 3, label: 'api', activeTab: 'w3:t1', tabs: [{ id: 'w3:t1', number: 1, label: '1', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w3:p1', title: 'Add the endpoint', session: 's9', activity: 3 })] }] };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [web, api] }));

  /** @param {Element} row */
  const hueOf = (row) => (row instanceof window.HTMLElement ? row.style.getPropertyValue('--workspace-hue') : '');
  const workspaces = new Map([...element.querySelectorAll('.herdr-workspace')].map((row) => [row.querySelector('.herdr-name')?.textContent, hueOf(row)]));
  const sessions = [...element.querySelectorAll('.herdr-tab')].map((row) => hueOf(row) === workspaces.get(row.querySelector('.herdr-tab-where')?.textContent?.split(' · ')[0]));
  assert.deepEqual({ apart: workspaces.get('web') !== workspaces.get('api') && workspaces.get('web') !== '', sessions }, { apart: true, sessions: [true, true, true, true] });
});

// The tab switcher's row is the list's own: its session's title, its workspace's colour, and its robots going on with
// their story from where the list's are — not from the start, as a row drawn anew would
test('herdrSidebar_Should_DrawSwitcherRow_WithRobotsGoingOnFromList', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const element = window.document.createElement('div');
  const [first, second, third] = web.tabs;
  assert.ok(first !== undefined && second !== undefined && third !== undefined);
  const atWork = { ...second, panes: second.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) };
  const busy = { ...web, tabs: [first, atWork, third] };
  const pane = atWork.panes[0];
  assert.ok(pane !== undefined);
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [busy] }));
  t.mock.timers.tick(4000);

  const row = sidebar.rowOf(paneFacts({ workspace: busy, tab: atWork, pane }, new Map()));

  const robots = row.querySelector('svg.robots');
  assert.deepEqual(
    { title: row.querySelector('.herdr-tab-title')?.textContent, tinted: row.classList.contains('tinted'), elapsed: robots instanceof window.SVGElement ? robots.style.getPropertyValue('--elapsed') : undefined },
    { title: 'Upgrade to Node 24', tinted: true, elapsed: '4000ms' },
  );
});

// The sessions' order is chosen at the head of their list: their lamps lit first, or the latest change first alone —
// the button names the order shown; a press goes to the other, and back, and the list follows it at once
test('herdrSidebar_Should_SwitchSessionsOrder_BetweenLampsFirstAndLatestChangeFirst', () => {
  /** @type {string[]} */
  const chosen = [];
  const element = window.document.createElement('div');
  const finished = { ...web, tabs: web.tabs.map((tab, index) => (index === 0 ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) } : tab)) };
  /** @type {import('../public/view/herdr-sidebar.js').ListsChosen['chooseOrder']} */
  const chooseOrder = (sessionOrder) => {
    chosen.push(sessionOrder);
    sidebar.show(drawnFrom({ herdr: true, workspaces: [finished] }, { sessionOrder }));
  };
  const sidebar = createHerdrSidebar(element, partsOfViews({ lists: { chooseOrder } }), page.overlays);
  const shown = () => ({ order: element.querySelector('.herdr-order')?.textContent, lamps: [...element.querySelectorAll('.herdr-tabs .herdr-status')].map((lamp) => lamp.getAttribute('data-status')) });

  sidebar.show(drawnFrom({ herdr: true, workspaces: [finished] }));
  const lampsFirst = shown();
  pressIn(element, '.herdr-order');
  const latestFirst = shown();
  pressIn(element, '.herdr-order');

  assert.deepEqual(
    { lampsFirst, latestFirst, chosen },
    {
      lampsFirst: { order: 'Lamps first', lamps: ['ready', 'idle', 'idle'] },
      latestFirst: { order: 'Latest first', lamps: ['idle', 'ready', 'idle'] },
      chosen: ['activity', 'lamps'],
    },
  );
});

// A workspace's icon is shown left of its name — the name without the emoji its user put ahead of it — and left of each
// session of it
test('herdrSidebar_Should_ShowWorkspacesIcon_LeftOfItsNameAndOfItsSessions', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [{ ...web, label: '🦊 web', icon: '🦊' }] }));

  assert.deepEqual(
    {
      workspace: [...(element.querySelector('.herdr-workspace')?.children ?? [])].slice(0, 3).map((part) => part.textContent),
      sessions: [...element.querySelectorAll('.herdr-tab')].map((row) => row.firstElementChild?.textContent),
      where: element.querySelector('.herdr-tab-where')?.textContent?.split(' · ')[0],
    },
    { workspace: ['2', '🦊', 'web'], sessions: ['🦊', '🦊', '🦊'], where: 'web' },
  );
});

// The bar has a button for the icon; here it is typed over with the name, the session's id kept between them
test("A tab's icon stands ahead of its name in the row's box, to be typed over with it", async () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIdOf('🐞 7d4e1b20 release')] }, { opened: { kind: 'session', id: '7d4e1b20-2222-4333-8444-955566667777' } }));

  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-rename');
  const before = nameIn(element, '🚀release 2');
  await settled();

  assert.deepEqual([before, asked], ['🐞 release', [['renameTab', { tab: 'w2:t1', label: '🚀 7d4e1b20 release 2' }]]]);
});

// A click on the open workspace's icon — a second click, the first opened it — opens the icon picker at once, no naming
// first, the page staying where it is; the icon picked there is the workspace's: an emoji goes ahead of its name in herdr
test('herdrSidebar_Should_PickOpenWorkspacesIcon_FromClickOnIt', async () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIcon] }));
  const first = { stays: clickOn(element, '.herdr-workspace .workspace-icon'), picker: shownIn(window.document, '.herdr-icon-palette') };
  sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIcon] }, { opened: { kind: 'session', id: 's1' } }));

  const stays = clickOn(element, '.herdr-workspace.selected .workspace-icon');
  pressIn(window.document.body, '.herdr-icon-at-hand > button');
  await new Promise((done) => setTimeout(done, 0));

  assert.deepEqual({ first, stays, asked }, { first: { stays: false, picker: false }, stays: true, asked: [['renameWorkspace', { workspace: 'w2', label: '🦊 web' }]] });
});

// The icons opened from a workspace's icon go away on Escape or on a press elsewhere, the workspace as it was; a press in
// them — a search being typed — keeps them
test('herdrSidebar_Should_PutIconsOpenedFromWorkspacesIconAway_OnEscapeOrPressElsewhere', () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIcon] }, { opened: { kind: 'session', id: 's1' } }));
  const opened = () => shownIn(window.document, '.herdr-icon-palette');

  clickOn(element, '.herdr-workspace.selected .workspace-icon');
  // the keys go to them
  const focus = window.document.querySelector('.herdr-icon-palette')?.contains(window.document.activeElement);
  const escaped = escapes(1, () => ({ opened: opened() }));
  clickOn(element, '.herdr-workspace.selected .workspace-icon');
  page.press(window.document.querySelector('.herdr-icon-at-hand'));
  const afterPressIn = opened();
  page.press(window.document.body);

  assert.deepEqual(
    { focus, escaped, afterPressIn, afterPressElsewhere: opened(), asked },
    { focus: true, escaped: { seen: [{ opened: false }], leftToPage: 0 }, afterPressIn: true, afterPressElsewhere: false, asked: [] },
  );
});

// The lists stand still while the icons are open, and herdr's news wait: another row pressed is a link all the same
test("Another row pressed over a workspace's icons leads to its session or terminal, though herdr has news", () => {
  const { element, sidebar } = changingSidebar();
  const draw = (/** @type {string} */ label) => sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...webWithIcon, label }] }, { opened: { kind: 'session', id: 's1' } }));
  /** @type {string | null | undefined} */
  let ledTo;
  draw('web');
  page.press(element.querySelector('.herdr-workspace.selected .workspace-icon'));
  draw('shop');
  window.document.addEventListener('click', ({ target }) => void (ledTo = target instanceof window.Element ? target.closest('a')?.getAttribute('href') : undefined), { once: true });

  page.press(element.querySelector('.herdr-tab:not(.selected)'));

  assert.deepEqual({ ledTo, icons: shownIn(window.document, '.herdr-icon-palette'), workspace: element.querySelector('.herdr-name')?.textContent }, { ledTo: '#/pane/w2:p2', icons: false, workspace: 'shop' });
});

// A workspace's icon from Lucide is drawn from Lucide's sprite, in its colour
test('herdrSidebar_Should_DrawWorkspacesLucideIcon_InItsColour', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [{ ...web, icon: 'lucide:wallet@green' }] }));

  const drawn = element.querySelector('.herdr-workspace .workspace-icon svg.lucide-icon');
  assert.deepEqual({ use: drawn?.querySelector('use')?.getAttribute('href'), color: drawn?.getAttribute('data-color') }, { use: '#lucide-wallet', color: 'green' });
});

/** The workspace shop: one tab, its session idle. */
const shop = {
  id: 'w3',
  number: 3,
  label: 'shop',
  status: /** @type {const} */ ('idle'),
  activeTab: 'w3:t1',
  tabs: [{ id: 'w3:t1', number: 1, label: 'cart', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w3:p1', session: 's9', activity: 2 })] }],
};

// The open workspace is hidden from the list from its buttons, shown on a second click, and stays open: the list's end
// tells how many are hidden, its press shows them under it, dimmed, and a hidden one's buttons show it in the list again
test('herdrSidebar_Should_HideOpenWorkspace_AndShowHiddenOnesUnderListsEnd', async () => {
  const { element, sidebar, asked } = changingSidebar();
  const settle = () => new Promise((done) => setTimeout(done, 0));
  const names = () => [...element.querySelectorAll('.herdr-workspace')].map((row) => `${row.querySelector('.herdr-name')?.textContent}${row.classList.contains('herdr-workspace-hidden') ? ' (hidden)' : ''}`);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web, shop] }, { opened: { kind: 'session', id: 's1' } }));
  const noneHidden = element.querySelector('.herdr-workspaces-hidden') === null;

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-hide');
  await settle();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, hidden: /** @type {const} */ (true) }, shop] }, { opened: { kind: 'session', id: 's1' } }));
  const listed = names();
  const told = element.querySelector('.herdr-workspaces-hidden')?.textContent;
  pressIn(element, '.herdr-workspaces-hidden');
  const opened = names();
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-show');
  await settle();

  assert.deepEqual({ noneHidden, listed, told, opened, asked }, { noneHidden: true, listed: ['shop'], told: '1 hidden', opened: ['shop', 'web (hidden)'], asked: [['hideWorkspace', { workspace: 'w2' }], ['showWorkspace', { workspace: 'w2' }]] });
});

// The sessions hidden are left out of the list; its head tells how many, and its button shows them again
test('herdrSidebar_Should_LeaveHiddenSessionsOut_And_ShowThemAgainFromListsHead', async () => {
  const { element, sidebar, asked } = changingSidebar();
  const noneHidden = element.querySelector('.herdr-hidden-show') === null;
  const hiding = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t3' ? { ...tab, panes: tab.panes.map((one) => ({ ...one, hidden: /** @type {const} */ (true) })) } : tab)) };
  sidebar.show(drawnFrom({ herdr: true, workspaces: [hiding] }));

  const listed = [...element.querySelectorAll('.herdr-tab')].map((row) => row.getAttribute('href'));
  const shown = element.querySelector('.herdr-hidden-show')?.textContent;
  pressIn(element, '.herdr-hidden-show');
  await new Promise((done) => setTimeout(done, 0));

  assert.deepEqual({ noneHidden, listed, shown, asked }, { noneHidden: true, listed: ['#/pane/w2:p2', '#/s1'], shown: '1 hidden', asked: [['showHiddenPanes', {}]] });
});

test('Hidden sessions that were not shown again can be asked for once more', async () => {
  const { element, sidebar, asked } = changingSidebar({ replies: { showHiddenPanes: failed } });
  const hiding = { ...web, tabs: web.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((one) => ({ ...one, hidden: /** @type {const} */ (true) })) })) };
  sidebar.show(drawnFrom({ herdr: true, workspaces: [hiding] }));

  // once at a time
  for (const presses of [2, 1]) {
    for (let press = 0; press < presses; press++) pressIn(element, '.herdr-hidden-show');
    await settled();
  }

  assert.deepEqual(asked, [['showHiddenPanes', {}], ['showHiddenPanes', {}]]);
});

// A session's row in the sidebar dragged onto another workspace takes its tab there; the sessions stay in their order,
// no place among them marked while it is over them. herdr's news wait until it is let go
test('herdrSidebar_Should_MoveSessionsTabDraggedOntoAnotherWorkspace', async () => {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  const recipes = { ...web, id: 'w3', number: 3, label: 'recipes', activeTab: 'w3:t1', tabs: [{ id: 'w3:t1', number: 1, label: 'soups', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: 'w3:p1', session: 's9' })] }] };
  const { asked, ...parts } = partsOfViews();
  const sidebar = createHerdrSidebar(element, parts, page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web, recipes] }));
  const recipesRow = element.querySelector('.herdr-workspace[data-workspace="w3"]');
  assert.ok(recipesRow instanceof window.HTMLElement, 'no row for recipes');
  window.document.elementFromPoint = (x) => (x >= 2000 ? recipesRow : null);
  const row = [...element.querySelectorAll('.herdr-tabs .herdr-tab')].find((one) => one.textContent?.includes('Fix the flaky checkout test'));
  assert.ok(row instanceof window.HTMLElement, 'no row for the session');
  const pointer = (/** @type {string} */ type, /** @type {EventTarget} */ at, /** @type {number} */ x) => at.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  const order = () => [...element.querySelectorAll('.herdr-tabs .herdr-tab')].map((one) => one.querySelector('.herdr-tab-title')?.textContent);
  const before = order();

  pointer('pointerdown', row, 50);
  pointer('pointermove', window, 70);
  const marked = element.querySelector('.drop-before, .drop-after') !== null;
  sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status: 'working' }, recipes] }));
  const inHand = element.contains(row);
  pointer('pointermove', window, 2100);
  const lit = recipesRow.classList.contains('drop-into');
  pointer('pointerup', window, 2100);
  await settled();

  assert.deepEqual({ marked, inHand, lit, asked, order: order() }, { marked: false, inHand: true, lit: true, asked: [['moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w3' }]], order: before });
});

// Another session opened: the rows stay as they are — their robots go on — only which one is open moves, and its
// workspace's row goes to its tab, the one opened there last
test('herdrSidebar_Should_MoveWhatIsOpen_AndTabItsWorkspaceGoesTo_KeepingRowsAsTheyAre', () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  /** @param {string} id @param {string} [last] - the one opened last, another than the one open */
  const open = (id, last = id) => sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id }, recentTabs: [{ kind: 'session', id: last }] }));
  /** Where the open workspace's row goes, and the open session's. */
  const openRows = () => [...element.querySelectorAll('.selected')].map((row) => row.getAttribute('href'));
  open('s1');
  const rowsBefore = [...element.querySelectorAll('.herdr-workspace, .herdr-tab')];

  open('s3');
  const another = openRows();
  open('s3', 's1');
  const rowsAfter = [...element.querySelectorAll('.herdr-workspace, .herdr-tab')];

  assert.deepEqual([another, openRows()], [['#/s3', '#/s3'], ['#/s1', '#/s3']]);
  assert.ok(rowsAfter.length === rowsBefore.length && rowsAfter.every((row, at) => row === rowsBefore[at]), 'rows made anew');
});

test('The row of the terminal the page shows is marked as the open one', () => {
  const { element, sidebar } = changingSidebar();

  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'pane', id: 'w2:p2' } }));

  assert.deepEqual([...element.querySelectorAll('.herdr-tab.selected')].map((row) => row.getAttribute('href')), ['#/pane/w2:p2']);
});

test('The sidebar narrowed to a folder lists its workspaces, their status in it, and its sessions alone', () => {
  const element = window.document.createElement('div');
  const trips = { ...web, id: 'w8', number: 8, label: 'trips', tabs: [{ id: 'w8:t1', number: 1, label: 'may', status: /** @type {const} */ ('blocked'), outside: /** @type {const} */ (true), panes: [paneOf({ id: 'w8:p1', status: 'blocked', session: 's-may' })] }] };
  const layout = { herdr: true, workspaces: [{ ...narrowedShop, status: /** @type {const} */ ('blocked') }, trips] };
  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom(layout, { recentTabs: [{ kind: 'session', id: 's-b' }, { kind: 'session', id: 's-c' }] }));

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-workspace')].map((row) => [row.querySelector('.herdr-name')?.textContent, row.getAttribute('href'), row.querySelector('.herdr-status')?.getAttribute('data-status')]),
    [['shop', '#/s-c', 'idle']],
  );
  assert.deepEqual([...element.querySelectorAll('.herdr-tab')].map((row) => row.getAttribute('href')), ['#/s-e', '#/s-c', '#/s-a']);
  assert.match(element.querySelector('.herdr-tabs-head')?.textContent ?? '', /^Sessions · 3/);
});

// A workspace dragged in the sidebar goes to another place among them: the place told to herdr counts the ones left out of
// the list too — hidden by their user, or with nothing in the folder the lists are narrowed to; the ones hidden, shown at
// the list's end, are not dragged themselves
test('A workspace dragged in the sidebar moves among all herdr has, those left out of the list counted', async () => {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  const { asked, ...parts } = partsOfViews();
  const sidebar = createHerdrSidebar(element, parts, page.overlays);
  /** @param {string} id @param {Partial<import('../public/model/herdr.js').HerdrWorkspace>} [more] */
  const workspace = (id, more = {}) => ({ ...web, id, label: id, tabs: [{ id: `${id}:t1`, number: 1, label: 'one', status: /** @type {const} */ ('idle'), panes: [paneOf({ id: `${id}:p1` })] }], ...more });
  sidebar.show(drawnFrom({ herdr: true, workspaces: [workspace('a'), workspace('b', { hidden: true }), workspace('c'), workspace('d', { hidden: true })] }));
  element.querySelector('.herdr-workspaces-hidden')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const rows = () => [...element.querySelectorAll('.herdr-workspace')].filter((row) => row instanceof window.HTMLElement);
  assert.deepEqual(rows().map((row) => row.dataset.workspace), ['a', 'c', 'b', 'd']);
  /** Drags a row to a height, each row 30px tall, one under another. @param {string} id @param {number} to */
  const drag = async (id, to) => {
    rows().forEach((row, at) => Object.defineProperty(row, 'getBoundingClientRect', { value: () => ({ top: 30 * at, height: 30, bottom: 30 * at + 30, left: 0, right: 200, width: 200 }), configurable: true }));
    const at = rows().findIndex((row) => row.dataset.workspace === id);
    /** @param {string} type @param {EventTarget | undefined} on @param {number} y */
    const pointer = (type, on, y) => on?.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: 50, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    pointer('pointerdown', rows()[at], 30 * at + 5);
    pointer('pointermove', window, (30 * at + 5 + to) / 2);
    pointer('pointermove', window, to);
    pointer('pointerup', window, to);
    await settled();
  };

  await drag('a', 200);
  await drag('c', 2);
  await drag('b', 2);

  element.remove();
  assert.deepEqual(asked, [['moveWorkspace', { workspace: 'a', place: 3 }], ['moveWorkspace', { workspace: 'c', place: 0 }]]);
});

test('The workspaces stand in the sidebar by their groups, each under its name', () => {
  assert.deepEqual(groupedSidebar().names(), ['[Home]', 'trips', '[Work]', 'api', 'web', '[No group]', 'notes']);
});

// The workspaces in no group are one more group here. Shown alone, a group has nothing to be hidden from: its button
// brings the others back
test("A group is shown alone from its head, and the others again by the same button", () => {
  const { element, names, pressOn, shown } = groupedSidebar();
  pressOn('[Work]', '.herdr-group-only');
  assert.deepEqual([names(), shown()], [['[Work]', 'api', 'web'], { kind: 'only', group: 'Work' }]);
  assert.deepEqual([element.querySelector('.herdr-group-only')?.getAttribute('aria-pressed'), element.querySelector('.herdr-group-hide')], ['true', null]);

  pressOn('[Work]', '.herdr-group-only');
  assert.deepEqual([names().length, shown()], [7, { kind: 'all' }]);

  pressOn('[No group]', '.herdr-group-only');
  assert.deepEqual(names(), ['[No group]', 'notes']);
});

// Every workspace is in it: no row comes or goes, only what its head's button does is another
test('The button of the only group there is stands pressed once it is shown alone', () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  /** @param {import('../public/model/group-filter.js').GroupsShown} groups */
  const pressedWith = (groups) => {
    sidebar.show(drawnFrom({ herdr: true, groups: ['Work'], workspaces: [{ ...web, group: 'Work' }] }, { groups }));
    return element.querySelector('.herdr-group-only')?.getAttribute('aria-pressed');
  };

  assert.deepEqual([pressedWith({ kind: 'all' }), pressedWith({ kind: 'only', group: 'Work' })], ['false', 'true']);
});

test('Groups are hidden from their heads, one after another', () => {
  const { asked, names, pressOn, shown } = groupedSidebar();
  pressOn('[Home]', '.herdr-group-hide');
  assert.deepEqual(names(), ['[Work]', 'api', 'web', '[No group]', 'notes']);
  pressOn('[No group]', '.herdr-group-hide');
  assert.deepEqual([names(), shown()], [['[Work]', 'api', 'web'], { kind: 'without', groups: ['Home', undefined] }]);
  assert.deepEqual(asked, [], 'herdr and the groups themselves stay as they are');
});

// A group shown alone goes by its new name from then on, as the viewer keeps it: on one line. Left, or cleared, it stays as it was
test("A group's name pressed is renamed in place", async () => {
  const { element, asked, names, type } = groupedSidebar();

  for (const [name, key] of [[' The  house ', 'Enter'], ['Other', 'Escape'], ['  ', 'Enter']]) {
    pressIn(element, '.herdr-group-label');
    await type('.herdr-group-name', name ?? '', key ?? '');
  }

  assert.deepEqual([asked, names()], [[['renameGroup', { group: 'Home', name: ' The  house ' }], ['rename the group shown', { from: 'Home', to: 'The house' }]], ['[Home]', 'trips', '[Work]', 'api', 'web', '[No group]', 'notes']]);
});

// herdr's order: api, notes, trips, web. A workspace let go under a group's name joins the group, and stands in herdr
// beside its neighbour there; let go in its own group it only moves; a group's name takes its group along, the head of
// those in none stays
test('Dragging puts a workspace in the group it is let go in, and moves a group by its name', async () => {
  const { asked, drag } = groupedSidebar();
  await drag('notes', 'trips');
  await drag('web', 'api');
  await drag('trips', 'notes');
  await drag('[No group]', '[Home]');
  await drag('[Work]', '[Home]');
  await drag('[Home]');

  assert.deepEqual(asked, [
    ['groupWorkspace', { workspace: 'notes', group: 'Home' }],
    ['moveWorkspace', { workspace: 'web', place: 0 }],
    ['moveWorkspace', { workspace: 'trips', place: 1 }],
    ['groupWorkspace', { workspace: 'trips', group: null }],
    ['moveGroup', { group: 'Work', before: 'Home' }],
    ['moveGroup', { group: 'Home', before: null }],
  ]);
});

test("Escape leaves a group's name as it was, and the page as it is", () => {
  const { element, names } = groupedSidebar();
  const before = names();

  page.press(element.querySelector('.herdr-group-label'));
  const typing = element.querySelector('.herdr-group-name') !== null;
  const escaped = escapes(1, () => ({ typing: element.querySelector('.herdr-group-name') !== null, focus: window.document.activeElement === element.querySelector('.herdr-group-label') }));

  assert.deepEqual({ typing, escaped, names: names() }, { typing: true, escaped: { seen: [{ typing: false, focus: true }], leftToPage: 0 }, names: before });
});

// The click that leaves a name has its list drawn anew on the way down, and goes on to a row, an icon or a group's name that
// is no more: nothing opens from it, the next Escape is the page's, and the lists follow herdr again
for (const [what, open, presses] of /** @type {const} */ ([
  ["a session's name", ['.herdr-tab.selected', '.herdr-row-rename'], { "the open workspace's row": '.herdr-workspace.selected', 'its icon': '.herdr-workspace.selected .workspace-icon', "a group's name": '.herdr-group-label' }],
  ["a workspace's name", ['.herdr-workspace.selected', '.herdr-row-rename'], { "the open session's row": '.herdr-tab.selected', "a group's name": '.herdr-group-label' }],
  ["a group's name", ['.herdr-group-label'], { "the open workspace's row": '.herdr-workspace.selected', 'its icon': '.herdr-workspace.selected .workspace-icon', "another group's name": '.herdr-group-label' }],
])) {
  for (const [on, pressed] of Object.entries(presses)) {
    test(`A press on ${on} leaves ${what}, and nothing opens`, () => {
      const element = window.document.createElement('div');
      window.document.body.append(element);
      const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
      const draw = (/** @type {string} */ label) => sidebar.show(drawnFrom({ herdr: true, groups: ['Home', 'Work'], workspaces: [{ ...webWithIcon, label, group: 'Work' }, { ...web, id: 'w3', label: 'trips', tabs: [], group: 'Home' }] }, { opened: { kind: 'session', id: 's1' } }));
      draw('🐙 web');
      for (const step of open) page.press(element.querySelector(step));
      const naming = openOfHerdrs();
      const before = page.agentStopped();

      page.press(element.querySelector(pressed));
      const left = openOfHerdrs();
      page.escape(window.document.body);
      draw('🐙 shop');

      assert.deepEqual(
        { naming, left, leftToPage: page.agentStopped() - before, follows: element.querySelector('.herdr-workspace.selected .herdr-name')?.textContent },
        { naming: 1, left: 0, leftToPage: 1, follows: 'shop' },
      );
    });
  }
}
