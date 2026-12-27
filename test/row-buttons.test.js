import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { keptLit } from '../public/model/lamps.js';
import { changingSidebar, clickOn, createHerdrSidebar, drawnFrom, escapes, failed, groupedSidebar, nameIn, page, partsOfViews, pressIn, settled, shownIn, web, webNotesUnlit, webWithIcon, window } from '../test-support/herdr-views.js';

beforeEach(() => window.document.body.replaceChildren());

// A click on the open workspace or the open session — a second click, the first opened it — shows its buttons, as an
// open tab has them: one names it — the box holding its name; an unnamed tab's is empty — the other closes it once the
// closing is confirmed; for a session that is its tab. A click on a row not open opens it, no buttons
test('A second click on the open workspace, or the open session, shows its buttons, which name it and close it', async () => {
  const { element, sidebar, asked } = changingSidebar();
  const settle = () => new Promise((done) => setTimeout(done, 0));
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  const elsewhere = { stays: clickOn(element, '.herdr-tab:not(.selected)'), buttons: element.querySelector('.herdr-row-actions') !== null };

  const stays = clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  const workspaceName = nameIn(element, 'shop');
  await settle();
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-close');
  pressIn(element, '.herdr-row-confirm-close');
  await settle();
  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-rename');
  const tabName = nameIn(element, 'checkout');
  await settle();
  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-close');
  pressIn(element, '.herdr-row-confirm-close');
  await settle();

  assert.deepEqual({ elsewhere, stays, workspaceName, tabName, asked }, {
    elsewhere: { stays: false, buttons: false },
    stays: true,
    workspaceName: 'web',
    tabName: '',
    asked: [['renameWorkspace', { workspace: 'w2', label: 'shop' }], ['closeWorkspace', { workspace: 'w2' }], ['renameTab', { tab: 'w2:t1', label: 'checkout' }], ['closeTab', { tab: 'w2:t1' }]],
  });
});

// The row's buttons stand in the place of its lamp, and the box of its name in theirs; the row keeps its workspace's colour
test("The open row's buttons take the place of its lamp, and its name's box that of its buttons", () => {
  const { element, sidebar } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  const row = () => {
    const shown = element.querySelector('.herdr-tab.selected');
    return { lamp: shown?.querySelector('.herdr-status') !== null, buttons: shown?.querySelector('.herdr-row-actions') !== null, box: shown?.querySelector('.herdr-row-name') !== null, colour: shown?.getAttribute('style') };
  };
  const before = row();

  clickOn(element, '.herdr-tab.selected');
  const dressed = row();
  pressIn(element, '.herdr-row-rename');

  const { colour } = before;
  assert.match(colour ?? '', /--workspace-hue/);
  assert.deepEqual([before, dressed, row()], [{ lamp: true, buttons: false, box: false, colour }, { lamp: false, buttons: true, box: false, colour }, { lamp: false, buttons: false, box: true, colour }]);
});

test('Another click on the open row puts its buttons away', () => {
  const { element, sidebar } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));

  for (let click = 0; click < 2; click++) clickOn(element, '.herdr-workspace.selected');

  assert.deepEqual([element.querySelector('.herdr-row-actions'), element.querySelectorAll('.herdr-workspace.selected').length], [null, 1]);
});

test('The question whether to close what a row is of stays in the row while herdr has news', () => {
  const { element, sidebar } = changingSidebar();
  const draw = (/** @type {'idle' | 'working'} */ status) => sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status }] }, { opened: { kind: 'session', id: 's1' } }));
  draw('idle');
  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-close');

  draw('working');

  assert.ok(shownIn(element, '.herdr-row-confirm-close'));
});

// The open session's buttons keep its agent's lamp lit to come back to: pressed while it is kept, a press takes the mark
// off; a workspace has none — its agents are kept one by one
test("The open session's buttons keep its agent's lamp lit and let it go out; a workspace's have none for that", () => {
  const { element, sidebar, asked } = changingSidebar();
  /** @param {import('../public/model/lamps.js').KeptPanes} kept */
  const draw = (kept) => sidebar.show(drawnFrom(keptLit({ herdr: true, workspaces: [web] }, kept), { opened: { kind: 'session', id: 's1' } }));
  draw(new Map());
  /** @returns {string | null | undefined} — none: no such button */
  const keepShown = () => element.querySelector('.herdr-row-keep')?.getAttribute('aria-pressed');

  clickOn(element, '.herdr-workspace.selected');
  const workspace = keepShown();
  clickOn(element, '.herdr-workspace.selected');
  clickOn(element, '.herdr-tab.selected');
  const notKept = keepShown();
  pressIn(element, '.herdr-row-keep');
  draw(new Map([['w2:p1', 5]]));
  clickOn(element, '.herdr-tab.selected');
  const keptNow = keepShown();
  pressIn(element, '.herdr-row-keep');

  assert.deepEqual({ workspace, notKept, keptNow, asked }, { workspace: undefined, notKept: 'false', keptNow: 'true', asked: [['keep', 'w2:p1'], ['keep', 'w2:p1']] });
});

// The session of a tab whose lamps are off is listed with its lamp out, and its buttons offer none to keep lit; at work,
// it is not offered to be hidden either: only an idle one is
test('A session whose tab has its lamps off is offered neither to be kept lit nor, at work, to be hidden', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom(webNotesUnlit, { opened: { kind: 'session', id: 's3' } }));
  const lamp = element.querySelector('.herdr-tab.selected .herdr-status')?.getAttribute('data-status');
  clickOn(element, '.herdr-tab.selected');
  const buttons = [...element.querySelectorAll('.herdr-row-actions button')].map((button) => button.className.replace('icon-button ', ''));

  assert.deepEqual({ lamp, buttons }, { lamp: 'idle', buttons: ['herdr-row-rename', 'herdr-row-close'] });
});

// The open session idle — its agent not at work, its answer seen — is hidden from the list from its buttons, shown on a
// second click, until its agent changes state; one at work has none to hide it
test('The open session is hidden from its buttons while its agent rests, not while it works', async () => {
  const { element, sidebar, asked } = changingSidebar();
  const working = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t2' ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) } : tab)) };
  sidebar.show(drawnFrom({ herdr: true, workspaces: [working] }, { opened: { kind: 'session', id: 's1' } }));

  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-hide');
  await new Promise((done) => setTimeout(done, 0));
  sidebar.show(drawnFrom({ herdr: true, workspaces: [working] }, { opened: { kind: 'pane', id: 'w2:p2' } }));
  clickOn(element, '.herdr-tab.selected');
  const atWork = element.querySelector('.herdr-row-hide') !== null;

  assert.deepEqual({ asked, atWork }, { asked: [['hidePane', { pane: 'w2:p1' }]], atWork: false });
});

// The open workspace's buttons, shown by a second click, have one for its group: the groups there are, a new one named, or
// none; Escape puts the choice away with nothing changed
test('A workspace is put in a group from its row, in one there is, in a new one or in none', async () => {
  const { element, asked, draw, type } = groupedSidebar();
  const choices = () => [...element.querySelectorAll('.herdr-group-choice')].map((one) => `${one.textContent}${one.getAttribute('aria-pressed') === 'true' ? ' (now)' : ''}`);
  const open = () => {
    draw('api:p1');
    clickOn(element, '.herdr-workspace.selected');
    pressIn(element, '.herdr-row-group');
  };

  open();
  assert.deepEqual(choices(), ['Home', 'Work (now)', 'No group']);
  pressIn(element, '.herdr-group-choice');
  await settled();
  assert.equal(element.querySelector('.herdr-group-pick'), null);
  open();
  pressIn(element, '.herdr-group-choice:last-of-type');
  await settled();
  open();
  await type('.herdr-group-new', 'Side projects', 'Enter');
  open();
  await type('.herdr-group-new', 'Not this', 'Escape');

  assert.equal(element.querySelector('.herdr-group-pick'), null);
  assert.deepEqual(asked, [['groupWorkspace', { workspace: 'api', group: 'Home' }], ['groupWorkspace', { workspace: 'api', group: null }], ['groupWorkspace', { workspace: 'api', group: 'Side projects' }]]);
});

test('A workspace in no group is offered none to leave, and the groups to pick from open once', () => {
  const { element, draw } = groupedSidebar();
  draw('notes:p1');
  clickOn(element, '.herdr-workspace.selected');

  // as by the key on it: a press puts the groups away as it lands
  for (let press = 0; press < 2; press++) pressIn(element, '.herdr-row-group');

  assert.deepEqual([...element.querySelectorAll('.herdr-group-choice')].map((choice) => choice.textContent), ['Home', 'Work']);
});

test('A group that a workspace was not put in is told of under its row, the groups there to pick from again', async () => {
  const { element, asked, draw, type } = groupedSidebar({ groupWorkspace: failed });
  const told = () => ({ picking: element.querySelector('.herdr-group-pick') !== null, failed: shownIn(element, '.herdr-group-pick .herdr-row-failed') });
  draw('api:p1');
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-group');
  await type('.herdr-group-new', '  ', 'Enter');
  const blank = { ...told(), asked: [...asked] };

  pressIn(element, '.herdr-group-choice');
  await settled();

  assert.deepEqual({ blank, refused: { ...told(), asked } }, { blank: { picking: true, failed: false, asked: [] }, refused: { picking: true, failed: true, asked: [['groupWorkspace', { workspace: 'api', group: 'Home' }]] } });
});

// The groups go with the row's buttons once one is picked, and the focus was on one of them: it goes to the row. A press among
// them is no press elsewhere
for (const [how, put] of /** @type {readonly [string, (sidebar: ReturnType<typeof groupedSidebar>) => unknown][]} */ ([
  ['picked', ({ element }) => page.press(element.querySelector('.herdr-group-choice'))],
  ['named in the box pressed', ({ element, type }) => {
    page.press(element.querySelector('.herdr-group-new'));
    return type('.herdr-group-new', 'Side projects', 'Enter');
  }],
])) {
  test(`The focus goes to a workspace's row once its group is ${how}`, async () => {
    const sidebar = groupedSidebar();
    sidebar.draw('api:p1');
    for (const selector of ['.herdr-workspace.selected', '.herdr-row-group']) page.press(sidebar.element.querySelector(selector));

    await put(sidebar);
    await settled();

    const row = sidebar.element.querySelector('.herdr-workspace.selected');
    assert.deepEqual({ groups: sidebar.element.querySelector('.herdr-group-pick'), focus: row !== null && window.document.activeElement === row }, { groups: null, focus: true });
  });
}

// herdr takes a moment to move a workspace, and the lists stand still until it has: buttons shown meanwhile would go with them
test('The open row pressed while a workspace is on its way to another place shows no buttons', async (t) => {
  const { element, draw, drag } = groupedSidebar({ moveWorkspace: () => new Promise(() => undefined) });
  draw('api:p1');
  await drag('web', 'api');
  // the click that a drag ends with is its own
  const [now, clickEnds] = [Date.now(), 1000];
  t.mock.method(Date, 'now', () => now + clickEnds);

  const stays = clickOn(element, '.herdr-workspace.selected');

  assert.deepEqual([stays, element.querySelector('.herdr-row-actions')], [true, null]);
});

// Whatever is open in the sidebar's rows closes on one Escape, wherever the focus is, and the page has nothing left to do:
// the agent at work goes on, a file open beside stays open. The focus goes back to the row, drawn anew by then
for (const [what, steps] of /** @type {const} */ ([
  ["the open row's buttons", ['.herdr-workspace.selected']],
  ["the question whether to close a session's tab", ['.herdr-tab.selected', '.herdr-row-close']],
  ["a workspace's name being typed", ['.herdr-workspace.selected', '.herdr-row-rename']],
  ['the groups to put a workspace in', ['.herdr-workspace.selected', '.herdr-row-group']],
])) {
  test(`Escape closes ${what} in the sidebar and leaves the page as it is`, () => {
    const { element, sidebar, asked } = changingSidebar();
    sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
    const isOpen = () => element.querySelector('.herdr-row-actions, .herdr-row-name, .herdr-group-pick') !== null;
    const open = () => {
      for (const step of steps) page.press(element.querySelector(step));
      return isOpen();
    };

    const opened = open();
    const inIt = escapes(1, () => ({ open: isOpen(), focus: window.document.activeElement === element.querySelector(steps[0]) }));
    open();
    const before = page.agentStopped();
    page.escape(window.document.body);

    assert.deepEqual(
      { opened, inIt, onPage: { open: isOpen(), leftToPage: page.agentStopped() - before }, asked },
      { opened: true, inIt: { seen: [{ open: false, focus: true }], leftToPage: 0 }, onPage: { open: false, leftToPage: 0 }, asked: [] },
    );
  });
}

test("The open row's buttons go as another session is opened, whose Escape is its own", () => {
  const { element, sidebar } = changingSidebar();
  const open = (/** @type {string} */ id) => sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id } }));
  open('s1');
  page.press(element.querySelector('.herdr-tab.selected'));
  const before = page.agentStopped();

  open('s3');
  page.escape(window.document.body);

  assert.deepEqual(
    { buttons: element.querySelector('.herdr-row-actions'), open: [...element.querySelectorAll('.herdr-tab.selected')].map((row) => row.getAttribute('href')), leftToPage: page.agentStopped() - before },
    { buttons: null, open: ['#/s3'], leftToPage: 1 },
  );
});

// While something is asked or typed in them the lists stand still, over the page gone elsewhere as well: what is asked of the row that
// was open goes first
for (const [what, steps] of /** @type {const} */ ([
  ["the question whether to close a session's tab", ['.herdr-tab.selected', '.herdr-row-close']],
  ["a workspace's name being typed", ['.herdr-workspace.selected', '.herdr-row-rename']],
  ['the groups to put a workspace in', ['.herdr-workspace.selected', '.herdr-row-group']],
  ["a workspace's icons", ['.herdr-workspace.selected .workspace-icon']],
])) {
  test(`The page gone to another tab closes ${what}, and the lists follow it`, () => {
    const { element, sidebar } = changingSidebar();
    const open = (/** @type {string} */ id) => sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIcon] }, { opened: { kind: 'session', id } }));
    const isAsking = () => window.document.querySelector('.herdr-row-dressed, .herdr-group-pick, .herdr-icon-palette') !== null;
    open('s1');
    for (const step of steps) page.press(element.querySelector(step));
    const before = isAsking();

    page.overlays.pageShows(['s3', 'w2:t3']);
    open('s3');

    assert.deepEqual([before, isAsking(), element.querySelector('.herdr-tab.selected')?.getAttribute('href')], [true, false, '#/s3']);
  });
}

test('A workspace put in a group late leaves the name typed since in the row of another session', async () => {
  /** @type {(reply: object) => void} */
  let answer = () => undefined;
  const { element, sidebar } = changingSidebar({ replies: { groupWorkspace: () => new Promise((resolve) => (answer = resolve)) } });
  const open = (/** @type {string} */ id) => sidebar.show(drawnFrom({ herdr: true, groups: ['Work'], workspaces: [web] }, { opened: { kind: 'session', id } }));
  open('s1');
  for (const step of ['.herdr-workspace.selected', '.herdr-row-group', '.herdr-group-choice']) page.press(element.querySelector(step));
  page.overlays.pageShows(['s3', 'w2:t3']);
  open('s3');
  for (const step of ['.herdr-tab.selected', '.herdr-row-rename']) page.press(element.querySelector(step));
  const box = element.querySelector('.herdr-row-name');
  assert.ok(box instanceof window.HTMLInputElement);
  box.value = 'half typed';

  answer({ ok: true });
  await settled();

  assert.deepEqual([box.isConnected, box.value], [true, 'half typed']);
});

// herdr is looked at every few seconds: with nothing new there the buttons stay
test("herdr's news put the open row's buttons away without taking the focus from the page", () => {
  const { element, sidebar } = changingSidebar();
  const draw = (/** @type {string} */ label) => sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, label }] }, { opened: { kind: 'session', id: 's1' } }));
  const areThere = () => element.querySelector('.herdr-row-actions') !== null;
  draw('web');
  page.press(element.querySelector('.herdr-tab.selected'));
  page.press(window.document.body);

  draw('web');
  const withNothingNew = areThere();
  draw('shop');

  assert.deepEqual({ withNothingNew, withNews: areThere(), focus: window.document.activeElement === window.document.body }, { withNothingNew: true, withNews: false, focus: true });
});

// What a row offers is a word on the way, not a menu over the page: a press elsewhere leaves it. The groups to put it in are
// a list as any other, and go
test("A press elsewhere leaves the open row's buttons and what they ask, and puts away the groups", () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  const seen = (/** @type {string} */ selector) => element.querySelector(selector) !== null;
  page.press(element.querySelector('.herdr-tab.selected'));
  page.press(window.document.body);
  const buttons = seen('.herdr-row-close');
  page.press(element.querySelector('.herdr-row-close'));
  page.press(window.document.body);
  const question = seen('.herdr-row-confirm-close');
  page.press(element.querySelector('.herdr-row-confirm-cancel'));
  const kept = !seen('.herdr-row-dressed');
  page.press(element.querySelector('.herdr-workspace.selected'));
  page.press(element.querySelector('.herdr-row-group'));
  const groups = seen('.herdr-group-pick');
  page.press(window.document.body);

  assert.deepEqual({ buttons, question, kept, groups, after: seen('.herdr-group-pick'), asked }, { buttons: true, question: true, kept: true, groups: true, after: false, asked: [] });
});

// The row's buttons are gone with the lists once one of them has done what it is for, or herdr's news have the lists drawn
// anew under them: the focus was on them, and goes to the row in its place
for (const [what, act] of /** @type {readonly [string, (row: { element: HTMLElement, news: () => void }) => void][]} */ ([
  ['its agent is kept lit', ({ element }) => page.press(element.querySelector('.herdr-row-keep'))],
  ['it is hidden', ({ element }) => page.press(element.querySelector('.herdr-row-hide'))],
  ['its tab is closed', ({ element }) => ['.herdr-row-close', '.herdr-row-confirm-close'].forEach((button) => page.press(element.querySelector(button)))],
  ['herdr has news', ({ element, news }) => {
    const button = element.querySelector('.herdr-row-rename');
    if (button instanceof window.HTMLElement) button.focus();
    news();
  }],
])) {
  test(`The focus goes from the open row's buttons to the row as ${what}`, async () => {
    const { element, sidebar } = changingSidebar();
    const draw = (/** @type {string} */ label) => sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, label }] }, { opened: { kind: 'session', id: 's1' } }));
    draw('web');
    page.press(element.querySelector('.herdr-tab.selected'));

    act({ element, news: () => draw('shop') });
    await settled();

    const row = element.querySelector('.herdr-tab.selected');
    assert.deepEqual({ buttons: element.querySelector('.herdr-row-actions'), focus: row !== null && window.document.activeElement === row }, { buttons: null, focus: true });
  });
}
