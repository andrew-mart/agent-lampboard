import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { keptLit } from '../public/model/lamps.js';
import { workspaceIcons } from '../public/model/tab-icon.js';
import { changingSidebar, clickOn, createHerdrSidebar, drawnFrom, escapes, failed, groupedSidebar, nameIn, narrowedShop, openOfHerdrs, page, paneFacts, paneOf, partsOfViews, pressIn, settled, shownIn, web, webNotesUnlit, webWithIcon, webWithIdOf, window } from '../test-support/herdr-views.js';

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

// "+" beside the search is an icon, not a row of its own: it opens the form at the top of the panel, right under the
// search, above the workspaces; a second press puts the form away
test('herdrSidebar_Should_OpenNewWorkspaceForm_AboveWorkspaces_FromIconBesideSearch', () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  const form = () => element.querySelector('.herdr-new-workspace');
  const before = { panel: element.textContent?.includes('New workspace'), expanded: sidebar.newButton.getAttribute('aria-expanded') };

  sidebar.newButton.click();
  const open = { first: element.querySelector(':scope > :not([hidden])') === form()?.parentElement, expanded: sidebar.newButton.getAttribute('aria-expanded') };
  sidebar.newButton.click();

  assert.deepEqual(
    { words: sidebar.newButton.textContent, label: sidebar.newButton.getAttribute('aria-label'), before, open, closed: { form: form(), expanded: sidebar.newButton.getAttribute('aria-expanded') } },
    { words: '', label: 'New workspace', before: { panel: false, expanded: 'false' }, open: { first: true, expanded: 'true' }, closed: { form: null, expanded: 'false' } },
  );
});

// The form asks for the folder first — the name follows it — the focus in it; the name under it
test('herdrSidebar_Should_AskNewWorkspacesFolderFirst', () => {
  const element = window.document.createElement('div');
  window.document.body.append(element);
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));

  sidebar.newButton.click();

  const boxes = [...element.querySelectorAll('.herdr-new-workspace input')].map((box) => box.className);
  const focused = window.document.activeElement?.className;
  element.remove();
  assert.deepEqual({ boxes, focused }, { boxes: ['herdr-new-folder', 'herdr-new-name'], focused: 'herdr-new-folder' });
});

// What to start in the new workspace, and Cancel, are icons named on hover, as in the new tab's choices: they fit on
// one line in a narrow sidebar; Cancel puts the form away
test('herdrSidebar_Should_OfferNewWorkspacesStartsAsIconsNamedOnHover_CancelPuttingFormAway', () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  sidebar.newButton.click();
  const looks = [...element.querySelectorAll('.herdr-new-actions button')].map((button) => ({ text: button.textContent, icon: button.querySelector('svg') !== null, title: button.getAttribute('title') }));
  const cancel = element.querySelector('.herdr-new-cancel');
  assert.ok(cancel instanceof window.HTMLButtonElement);

  cancel.click();

  assert.deepEqual(
    { looks, form: element.querySelector('.herdr-new-workspace') },
    {
      looks: [
        { text: '', icon: true, title: 'Terminal' },
        { text: '', icon: true, title: 'Claude Code (Enter)' },
        { text: '', icon: true, title: 'Codex' },
        { text: '', icon: true, title: 'Cancel (Esc)' },
      ],
      form: null,
    },
  );
});

// "+" opens a workspace: its name, its folder, a terminal or Claude Code in it — and the page goes there.
// A folder that is not there is said so and the form stays to be put right; a fresh look at herdr leaves it as it is
test('herdrSidebar_Should_OpenNewWorkspace_FromItsNameAndFolder', async () => {
  const element = window.document.createElement('div');
  /** @param {{ folder: string }} parts */
  const createWorkspace = ({ folder }) => (folder === 'D:/nowhere' ? { ok: false, error: 'no-folder' } : { ok: true, target: '#/pane/w5:p1' });
  const { asked, ...parts } = partsOfViews({ replies: { createWorkspace } });
  const sidebar = createHerdrSidebar(element, parts, page.overlays);
  const layout = { herdr: true, workspaces: [web] };
  sidebar.show(drawnFrom(layout));
  /** @param {string} selector */
  const find = (selector) => {
    const found = element.querySelector(selector);
    assert.ok(found instanceof window.HTMLElement, selector);
    return found;
  };
  /** @param {string} selector @param {string} value */
  const fill = (selector, value) => {
    const box = find(selector);
    assert.ok(box instanceof window.HTMLInputElement);
    box.value = value;
  };
  const settle = () => new Promise((done) => setTimeout(done, 0));

  sidebar.newButton.click();
  fill('.herdr-new-name', 'billing');
  fill('.herdr-new-folder', 'D:/nowhere');
  find('.herdr-new-claude').click();
  await settle();
  const refused = find('.herdr-new-error').textContent;
  sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status: 'working' }] }));
  const kept = find('.herdr-new-name');
  fill('.herdr-new-folder', 'D:/dev/billing');
  find('.herdr-new-shell').click();
  await settle();
  const formGone = element.querySelector('.herdr-new-workspace') === null;
  sidebar.newButton.click();
  fill('.herdr-new-name', 'review');
  fill('.herdr-new-folder', 'D:/dev/review');
  find('.herdr-new-codex').click();
  await settle();

  assert.deepEqual(
    { asked, refused, kept: kept instanceof window.HTMLInputElement ? kept.value : undefined, formGone },
    {
      asked: [
        ['createWorkspace', { label: 'billing', folder: 'D:/nowhere', start: 'claude', create: false }],
        ['createWorkspace', { label: 'billing', folder: 'D:/dev/billing', start: 'shell', create: false }],
        ['remember', 'D:/dev/billing'],
        ['open', '#/pane/w5:p1'],
        ['createWorkspace', { label: 'review', folder: 'D:/dev/review', start: 'codex', create: false }],
        ['remember', 'D:/dev/review'],
        ['open', '#/pane/w5:p1'],
      ],
      refused: 'There is no such folder.',
      kept: 'billing',
      formGone: true,
    },
  );
});

// A folder that is not there is offered to be made: the press makes it and opens the workspace there as first asked —
// its name, what starts in it; one that cannot be made is said so; a folder typed anew takes the offer away
test('herdrSidebar_Should_OfferToMakeFolderThatIsNotThere_AndOpenWorkspaceInIt', async () => {
  const element = window.document.createElement('div');
  /** @param {{ folder: string, create: boolean }} parts */
  const createWorkspace = ({ folder, create }) => {
    if (!create) return { ok: false, error: 'no-folder' };
    return folder === 'D:/locked/notes' ? { ok: false, error: 'not-created' } : { ok: true, target: '#/pane/w5:p1' };
  };
  const { asked, ...parts } = partsOfViews({ replies: { createWorkspace } });
  const sidebar = createHerdrSidebar(element, parts, page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  /** @param {string} selector */
  const find = (selector) => {
    const found = element.querySelector(selector);
    assert.ok(found instanceof window.HTMLElement, selector);
    return found;
  };
  /** @param {string} name @param {string} folder @param {string} start */
  const ask = async (name, folder, start) => {
    if (element.querySelector('.herdr-new-workspace') === null) sidebar.newButton.click();
    for (const [selector, value] of /** @type {const} */ ([['.herdr-new-name', name], ['.herdr-new-folder', folder]])) {
      const box = find(selector);
      assert.ok(box instanceof window.HTMLInputElement);
      box.value = value;
    }
    find(start).click();
    await settled();
  };
  const offered = () => element.querySelector('.herdr-new-create:not([hidden])') !== null;
  const settled = () => new Promise((done) => setTimeout(done, 0));

  await ask('shop', 'D:/work/shop', '.herdr-new-claude');
  const offer = offered();
  find('.herdr-new-create').click();
  await settled();
  await ask('notes', 'D:/locked/notes', '.herdr-new-shell');
  find('.herdr-new-create').click();
  await settled();
  const notMade = { said: find('.herdr-new-error').textContent, offer: offered() };
  await ask('notes', 'D:/locked/notes', '.herdr-new-shell');
  const folder = find('.herdr-new-folder');
  assert.ok(folder instanceof window.HTMLInputElement);
  folder.value = 'D:/dev/notes';
  folder.dispatchEvent(new window.Event('input'));

  assert.deepEqual(
    { offer, notMade, offerAfterTyping: offered(), asked },
    {
      offer: true,
      notMade: { said: 'The folder could not be made.', offer: false },
      offerAfterTyping: false,
      asked: [
        ['createWorkspace', { label: 'shop', folder: 'D:/work/shop', start: 'claude', create: false }],
        ['createWorkspace', { label: 'shop', folder: 'D:/work/shop', start: 'claude', create: true }],
        ['remember', 'D:/work/shop'],
        ['open', '#/pane/w5:p1'],
        ['createWorkspace', { label: 'notes', folder: 'D:/locked/notes', start: 'shell', create: false }],
        ['createWorkspace', { label: 'notes', folder: 'D:/locked/notes', start: 'shell', create: true }],
        ['createWorkspace', { label: 'notes', folder: 'D:/locked/notes', start: 'shell', create: false }],
      ],
    },
  );
});

// A click on the open workspace or the open session — a second click, the first opened it — shows its buttons, as an
// open tab has them: one names it — the box holding its name; an unnamed tab's is empty — the other closes it once the
// closing is confirmed; for a session that is its tab. A click on a row not open opens it, no buttons
test('herdrSidebar_Should_NameAndCloseOpenWorkspaceAndSession_FromButtonsShownOnSecondClick', async () => {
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

// Naming the open session's tab in the sidebar, its id can go ahead of the name too, from the button with the id on it
test('herdrSidebar_Should_PutSessionsIdAheadOfTabsName_WhileItsButtonIsPressed', async () => {
  const { element, sidebar, asked } = changingSidebar();
  const workspace = webWithIdOf('1');
  sidebar.show(drawnFrom({ herdr: true, workspaces: [workspace] }, { opened: { kind: 'session', id: '7d4e1b20-2222-4333-8444-955566667777' } }));

  clickOn(element, '.herdr-tab.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-row-id-prefix');
  nameIn(element, 'release');
  await new Promise((done) => setTimeout(done, 0));

  assert.deepEqual(asked, [['renameTab', { tab: 'w2:t1', label: '7d4e1b20 release' }]]);
});

// The open session's buttons keep its agent's lamp lit to come back to: pressed while it is kept, a press takes the mark
// off; a workspace has none — its agents are kept one by one
test('herdrSidebar_Should_KeepSessionsAgentLit_FromItsButtons', () => {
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
test('herdrSidebar_Should_ShowSessionOfUnlitTabWithLampOut_And_OfferNeitherToKeepItLitNorToHideItAtWork', () => {
  const element = window.document.createElement('div');

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom(webNotesUnlit, { opened: { kind: 'session', id: 's3' } }));
  const lamp = element.querySelector('.herdr-tab.selected .herdr-status')?.getAttribute('data-status');
  clickOn(element, '.herdr-tab.selected');
  const buttons = [...element.querySelectorAll('.herdr-row-actions button')].map((button) => button.className.replace('icon-button ', ''));

  assert.deepEqual({ lamp, buttons }, { lamp: 'idle', buttons: ['herdr-row-rename', 'herdr-row-close'] });
});

// The buttons go on another click on the row; while a name is being typed, a fresh look at herdr leaves the box as it
// is; Escape leaves the name as it was
test('herdrSidebar_Should_HideButtonsOnClick_And_KeepNameBox_WhileHerdrIsLookedAtAgain', () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }, { opened: { kind: 'session', id: 's1' } }));
  clickOn(element, '.herdr-workspace.selected');
  clickOn(element, '.herdr-workspace.selected');
  const hidden = element.querySelector('.herdr-row-actions') === null;
  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');

  sidebar.show(drawnFrom({ herdr: true, workspaces: [{ ...web, status: 'working' }] }, { opened: { kind: 'session', id: 's1' } }));
  const kept = element.querySelector('input.herdr-row-name') !== null;
  element.querySelector('input.herdr-row-name')?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  assert.deepEqual({ hidden, kept, after: element.querySelector('input.herdr-row-name'), asked }, { hidden: true, kept: true, after: null, asked: [] });
});

// The folder of a new workspace is picked from those the page offers — typed before, where sessions ran, the latest
// first — listed under its box, to tap on a phone too; what is typed there narrows them, however its slashes lean. A
// folder picked goes into the box, names the workspace while it has no name of its own, and leaves nothing more offered
test('herdrSidebar_Should_OfferFoldersForNewWorkspace_ListedUnderItsBox', async () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews({ folders: { workedIn: () => ['D:/dev/billing', '/home/ann/notes', 'D:/dev/shop'] } }), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  sidebar.newButton.click();
  await settled();
  const folder = element.querySelector('.herdr-new-folder');
  const name = element.querySelector('.herdr-new-name');
  assert.ok(folder instanceof window.HTMLInputElement && name instanceof window.HTMLInputElement);
  const offered = () => [...element.querySelectorAll('.herdr-new-folders button:not([hidden])')].map((one) => one.textContent);

  const all = offered();
  folder.value = 'd:\\DEV';
  folder.dispatchEvent(new window.Event('input', { bubbles: true }));
  const narrowed = offered();
  [...element.querySelectorAll('.herdr-new-folders button')].find((one) => one.textContent === 'D:/dev/shop')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { all, narrowed, picked: { folder: folder.value, name: name.value }, after: offered() },
    { all: ['D:/dev/billing', '/home/ann/notes', 'D:/dev/shop'], narrowed: ['D:/dev/billing', 'D:/dev/shop'], picked: { folder: 'D:/dev/shop', name: 'shop' }, after: [] },
  );
});

// The folders worked in are read again as the box changes: those the page learns of while the form is open — the
// history of sessions come late — are offered too
test('herdrSidebar_Should_OfferFoldersWorkedIn_AsThePageLearnsOfThem', async () => {
  /** @type {readonly string[]} */
  let known = [];
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews({ folders: { workedIn: () => known } }), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  sidebar.newButton.click();
  await settled();
  const folder = element.querySelector('.herdr-new-folder');
  assert.ok(folder instanceof window.HTMLInputElement);

  known = ['D:/dev/shop', 'D:/dev/billing'];
  folder.value = 'shop';
  folder.dispatchEvent(new window.Event('input', { bubbles: true }));

  assert.deepEqual([...element.querySelectorAll('.herdr-new-folders button')].map((one) => one.textContent), ['D:/dev/shop']);
});

// The folders worked in that are gone from the disk — moved, deleted — are not offered: the viewer is asked which of
// them are there as the form opens, and they are offered once it has told — a list shifting under a finger as they
// went would have the wrong one tapped
test('herdrSidebar_Should_OfferOnlyFoldersWorkedInStillOnDisk', async () => {
  /** @type {(readonly string[])[]} */
  const asked = [];
  const element = window.document.createElement('div');
  /** @type {Partial<import('../public/view/folder-offers.js').Folders>} */
  const folders = {
    workedIn: () => ['D:/dev/shop', 'D:/old/billing', 'D:/dev/notes'],
    there: async (known) => {
      asked.push(known);
      return ['D:/dev/shop', 'D:/dev/notes'];
    },
  };
  const sidebar = createHerdrSidebar(element, partsOfViews({ folders }), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  sidebar.newButton.click();
  const offered = () => [...element.querySelectorAll('.herdr-new-folders button')].map((one) => one.textContent);

  const untold = offered();
  await settled();

  assert.deepEqual(
    { asked, untold, told: offered() },
    { asked: [['D:/dev/shop', 'D:/old/billing', 'D:/dev/notes']], untold: [], told: ['D:/dev/shop', 'D:/dev/notes'] },
  );
});

// The viewer out of reach cannot tell which of the folders worked in are there: they are all offered
test('herdrSidebar_Should_OfferAllFoldersWorkedIn_WhenViewerCannotTellWhichAreThere', async () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews({ folders: { workedIn: () => ['D:/dev/shop', 'D:/old/billing'], there: async () => undefined } }), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  sidebar.newButton.click();
  await settled();

  assert.deepEqual([...element.querySelectorAll('.herdr-new-folders button')].map((one) => one.textContent), ['D:/dev/shop', 'D:/old/billing']);
});

// After the folders worked in, those found on the disk for what is typed are offered — as the viewer's computer writes
// paths, its example in the empty box too; an answer for what was typed before, coming later, is dropped
test('herdrSidebar_Should_OfferFoldersFoundOnDisk_AfterThoseWorkedIn', async () => {
  /** @type {Map<string, (found: readonly string[]) => void>} */
  const answers = new Map();
  const element = window.document.createElement('div');
  /** @type {Partial<import('../public/view/folder-offers.js').Folders>} */
  const folders = {
    separator: () => '\\',
    workedIn: () => ['D:\\dev\\shop', 'D:\\dev\\billing'],
    onDisk: (typed) => new Promise((answer) => void answers.set(typed, answer)),
  };
  const sidebar = createHerdrSidebar(element, partsOfViews({ folders }), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  sidebar.newButton.click();
  const folder = element.querySelector('.herdr-new-folder');
  assert.ok(folder instanceof window.HTMLInputElement);
  const offered = () => [...element.querySelectorAll('.herdr-new-folders button:not([hidden])')].map((one) => one.textContent);
  /** @param {string} typed */
  const type = (typed) => {
    folder.value = typed;
    folder.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  type('D:/dev/s');
  type('D:/dev/sh');
  answers.get('D:/dev/sh')?.(['D:\\dev\\Shop', 'D:\\dev\\shopping']);
  await settled();
  const found = offered();
  answers.get('D:/dev/s')?.(['D:\\dev\\site']);
  await settled();

  assert.deepEqual(
    { example: folder.placeholder, found, late: offered() },
    { example: 'Folder: D:\\dev\\app or ~\\app', found: ['D:\\dev\\shop', 'D:\\dev\\shopping'], late: ['D:\\dev\\shop', 'D:\\dev\\shopping'] },
  );
});

/**
 * The new workspace's form, opened: its name and folder boxes, and choosing a folder as the page does — typed, or picked
 * from those offered.
 */
function newWorkspaceForm() {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  sidebar.newButton.click();
  const name = element.querySelector('.herdr-new-name');
  const folder = element.querySelector('.herdr-new-folder');
  assert.ok(name instanceof window.HTMLInputElement && folder instanceof window.HTMLInputElement);
  /** @param {HTMLInputElement} box @param {string} text */
  const type = (box, text) => {
    box.value = text;
    box.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return { name, choose: (/** @type {string} */ path) => type(folder, path), typeName: (/** @type {string} */ text) => type(name, text) };
}

// A new workspace given no name is named after its folder as the folder is chosen, however the path is written
test('herdrSidebar_Should_NameNewWorkspaceAfterItsFolder_WhenNoNameIsGiven', () => {
  const form = newWorkspaceForm();
  const namedAfter = (/** @type {string} */ path) => {
    form.choose(path);
    return form.name.value;
  };

  assert.deepEqual([namedAfter('D:/dev/billing'), namedAfter('/home/ann/notes/'), namedAfter('D:\\dev\\shop')], ['billing', 'notes', 'shop']);
});

// A name typed for the new workspace stays as typed whatever folder is chosen; cleared, it follows the folder again
test('herdrSidebar_Should_KeepNameTypedForNewWorkspace_WhenFolderIsChosen', () => {
  const form = newWorkspaceForm();

  form.typeName('review');
  form.choose('D:/dev/billing');
  const typed = form.name.value;
  form.typeName('');
  form.choose('D:/dev/shop');

  assert.deepEqual({ typed, cleared: form.name.value }, { typed: 'review', cleared: 'shop' });
});

// An agent idle — its answer seen, or nothing done yet — has no drawing beside it; one at work has its robots
test('herdrSidebar_Should_DrawNothing_ForIdleAgents', () => {
  const element = window.document.createElement('div');
  const working = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t2' ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) } : tab)) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [working] }));

  const drawn = [...element.querySelectorAll('.herdr-status')].map((lamp) => `${lamp.getAttribute('data-status')}: ${lamp.querySelector('svg') === null ? 'nothing' : 'drawn'}`);
  assert.deepEqual(drawn, ['idle: nothing', 'working: drawn', 'idle: nothing', 'idle: nothing']);
});

// An agent that finished shows its answer ready — its workspace too — until it is seen
test('herdrSidebar_Should_LightReadyAnswer_UntilSeen', () => {
  const element = window.document.createElement('div');
  const finished = { ...web, status: /** @type {const} */ ('done'), tabs: web.tabs.map((tab, index) => (index === 0 ? { ...tab, status: /** @type {const} */ ('done'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) } : tab)) };
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  const lamps = () => [...element.querySelectorAll('.herdr-status')].map((lamp) => lamp.getAttribute('data-status'));

  sidebar.show(drawnFrom({ herdr: true, workspaces: [finished] }));
  const unseen = lamps();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [finished] }, { seen: new Map([['w2:p1', 5]]) }));

  assert.deepEqual({ unseen, seen: lamps() }, { unseen: ['ready', 'ready', 'idle', 'idle'], seen: ['idle', 'idle', 'idle', 'idle'] });
});

// An agent at work shows its robots' story, not a lamp
test('herdrSidebar_Should_ShowRobotsStoryAtWork', () => {
  const element = window.document.createElement('div');
  const busy = { ...web, tabs: web.tabs.map((tab, index) => (index === 1 ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) } : tab)) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [busy] }));

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-tabs .herdr-status')].map((lamp) => `${lamp.getAttribute('data-status')}:${lamp.querySelector('svg.robots') === null ? 'lamp' : 'robot'}`),
    ['working:robot', 'idle:lamp', 'idle:lamp'],
  );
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

// A workspace's agents at work all show its story — the workspace's own, by its name — so a session tells its project
test('herdrSidebar_Should_ShowWorkspacesOwnStoryForEachOfItsAgents', () => {
  const element = window.document.createElement('div');
  const busy = { ...web, status: /** @type {const} */ ('working'), tabs: web.tabs.map((tab) => ({ ...tab, status: /** @type {const} */ ('working'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) })) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [busy] }));

  const stories = [...element.querySelectorAll('svg.robots')].map((robots) => [...robots.classList].find((name) => name.startsWith('story-')));
  assert.deepEqual({ count: stories.length, distinct: [...new Set(stories)].length }, { count: 4, distinct: 1 });
});

// An agent that finished, its answer not seen, shows a robot at rest rather than a lamp
// The sessions' order is chosen at the head of their list: their lamps lit first, or the latest change first alone —
// the button names the order shown; a press goes to the other, and the list follows it at once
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
  element.querySelector('.herdr-order')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { lampsFirst, latestFirst: shown(), chosen },
    {
      lampsFirst: { order: 'Lamps first', lamps: ['ready', 'idle', 'idle'] },
      latestFirst: { order: 'Latest first', lamps: ['idle', 'ready', 'idle'] },
      chosen: ['activity'],
    },
  );
});

test('herdrSidebar_Should_ShowRobotAtRest_WhenAnswerIsReady', () => {
  const element = window.document.createElement('div');
  const finished = { ...web, tabs: web.tabs.map((tab, index) => (index === 0 ? { ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) } : tab)) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [finished] }));

  assert.deepEqual(
    [...element.querySelectorAll('.herdr-tabs .herdr-status')].map((lamp) => `${lamp.getAttribute('data-status')}:${lamp.querySelector('svg.rests') === null ? 'lamp' : 'rest'}`),
    ['ready:rest', 'idle:lamp', 'idle:lamp'],
  );
});

// A finished agent's face has its workspace's joke beside it, by the workspace's number: the second's is a joint
test('herdrSidebar_Should_ShowWorkspacesJokeBesideFaceAtRest', () => {
  const element = window.document.createElement('div');
  /** @param {import('../public/model/herdr.js').HerdrWorkspace} workspace */
  const done = (workspace) => ({ ...workspace, status: /** @type {const} */ ('done'), tabs: workspace.tabs.map((tab) => ({ ...tab, status: /** @type {const} */ ('done'), panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('done') })) })) });
  const fourth = { ...web, id: 'w4', number: 4, label: 'api', tabs: web.tabs.map((tab) => ({ ...tab, id: tab.id.replace('w2', 'w4'), panes: tab.panes.map((one) => ({ ...one, id: one.id.replace('w2', 'w4'), session: undefined })) })) };

  createHerdrSidebar(element, partsOfViews(), page.overlays).show(drawnFrom({ herdr: true, workspaces: [done(web), done(fourth)] }));

  const jokes = [...element.querySelectorAll('.herdr-workspace svg.rests')].map((face) => [...face.classList].find((name) => name.startsWith('joke-')));
  assert.deepEqual(jokes, ['joke-joint', 'joke-popper']);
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

// A workspace's icon is picked by hand as it is named: kept ahead of its name in herdr
test('herdrSidebar_Should_PickWorkspacesIconByHand_AsItIsNamed', async () => {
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

test('A workspace named anew keeps the emoji ahead of its name, no icon picked', async () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIcon] }, { opened: { kind: 'session', id: 's1' } }));

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  const typedOver = nameIn(element, 'shop');
  await settled();

  assert.deepEqual({ typedOver, asked }, { typedOver: 'web', asked: [['renameWorkspace', { workspace: 'w2', label: '🐙 shop' }]] });
});

test("A workspace's name cleared stays as it was, an icon picked with it too", () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [webWithIcon] }, { opened: { kind: 'session', id: 's1' } }));

  clickOn(element, '.herdr-workspace.selected');
  pressIn(element, '.herdr-row-rename');
  pressIn(element, '.herdr-icon-picker > button');
  pressIn(element, '.herdr-icon-at-hand > button');
  nameIn(element, ' ');

  assert.deepEqual([element.querySelector('.herdr-row-name'), asked], [null, []]);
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

// Lamps at work waver each in its own time — its own pace and moment, the same for it each time it is drawn — not all
// at once
test('herdrSidebar_Should_GiveEachLampAtWorkItsOwnTime', () => {
  const element = window.document.createElement('div');
  const working = { ...web, tabs: web.tabs.map((tab) => ({ ...tab, panes: tab.panes.map((one) => ({ ...one, status: /** @type {const} */ ('working') })) })) };
  const sidebar = createHerdrSidebar(element, partsOfViews(), page.overlays);
  /** @returns {string[]} */
  const times = () => [...element.querySelectorAll('.herdr-tab .herdr-status[data-status="working"]')].map((lamp) => (lamp instanceof window.HTMLElement ? `${lamp.style.getPropertyValue('--waver-delay')} ${lamp.style.getPropertyValue('--waver-duration')}` : ''));

  sidebar.show(drawnFrom({ herdr: true, workspaces: [working] }));
  const first = times();
  sidebar.show(drawnFrom({ herdr: true, workspaces: [working] }, { search: 'x' }));
  sidebar.show(drawnFrom({ herdr: true, workspaces: [working] }));

  assert.deepEqual({ distinct: new Set(first).size, again: times(), set: first.every((time) => /^-[\d.]+s [\d.]+s$/.test(time)) }, { distinct: 3, again: first, set: true });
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

// One of Lucide's icons is picked for a workspace as it is named, found by its words — "finance" finds a wallet — and
// kept for it by the viewer: herdr's name of it holds no emoji then
test('herdrSidebar_Should_PickLucideIconForWorkspace_FoundByItsWords', async () => {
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

// The open session idle — its agent not at work, its answer seen — is hidden from the list from its buttons, shown on a
// second click, until its agent changes state; one at work has none to hide it
test('herdrSidebar_Should_HideOpenIdleSession_FromItsButtons', async () => {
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
// no place among them marked while it is over them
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
  pointer('pointermove', window, 2100);
  const lit = recipesRow.classList.contains('drop-into');
  pointer('pointerup', window, 2100);
  await settled();

  assert.deepEqual({ marked, lit, asked, order: order() }, { marked: false, lit: true, asked: [['moveTabToWorkspace', { tab: 'w2:t1', workspace: 'w3' }]], order: before });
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

test('Why a workspace was not opened is told until it is asked for again, the cursor where it is to be put right', async () => {
  /** @type {((reply: unknown) => void)[]} */
  const answers = [];
  const { element, sidebar } = changingSidebar({ replies: { createWorkspace: () => new Promise((resolve) => void answers.push(resolve)) } });
  const now = () => ({ told: element.querySelector('.herdr-new-error')?.textContent, waits: element.querySelector('.herdr-new-workspace.sending') !== null, cursor: window.document.activeElement?.getAttribute('aria-label') });
  sidebar.newButton.click();
  const seen = [];

  for (const error of ['empty', 'failed']) {
    pressIn(element, '.herdr-new-shell');
    seen.push(now());
    answers.at(-1)?.({ ok: false, error });
    await settled();
    seen.push(now());
  }

  const [name, folder] = ['Name of the new workspace', 'Folder of the new workspace'];
  assert.deepEqual(seen, [
    { told: '', waits: true, cursor: folder },
    { told: 'Name the workspace.', waits: false, cursor: name },
    { told: '', waits: true, cursor: name },
    { told: 'herdr did not open the workspace.', waits: false, cursor: folder },
  ]);
});

test("Enter on one of the new workspace's buttons is that button's, and starts nothing else", () => {
  const { element, sidebar, asked } = changingSidebar();
  sidebar.newButton.click();

  element.querySelector('.herdr-new-codex')?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  assert.deepEqual(asked, []);
});

test('Escape closes the form of a new workspace and leaves the page as it is, a press elsewhere leaves the form', () => {
  const { element, sidebar } = changingSidebar();
  window.document.body.append(sidebar.newButton);
  const now = () => ({ form: element.querySelector('.herdr-new-workspace') !== null, told: sidebar.newButton.getAttribute('aria-expanded') });

  page.press(sidebar.newButton);
  const escaped = escapes(1, now);
  const focus = window.document.activeElement === sidebar.newButton;
  page.press(sidebar.newButton);
  page.press(window.document.body);
  const pressedElsewhere = now();

  const away = { seen: [{ form: false, told: 'false' }], leftToPage: 0 };
  assert.deepEqual({ escaped, focus, pressedElsewhere, escapedThen: escapes(1, now) }, { escaped: away, focus: true, pressedElsewhere: { form: true, told: 'true' }, escapedThen: away });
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
