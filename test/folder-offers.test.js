import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { barAboveSession, changingSidebar, createHerdrSidebar, drawnFrom, page, partsOfViews, pressIn, settled, web, window } from '../test-support/herdr-views.js';
import { parseHistory } from '../public/model/history.js';
import { createFolders } from '../public/view/folder-offers.js';

beforeEach(() => window.document.body.replaceChildren());

// The folder of a new workspace is picked from those the page offers — typed before, where sessions ran, the latest
// first — listed under its box, to tap on a phone too; what is typed there narrows them, however its slashes lean. A
// folder picked goes into the box, names the workspace while it has no name of its own, and leaves nothing more offered
test("The folders worked in are listed under a folder's box, narrowed by what is typed, and one picked goes into the box", async () => {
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
test('The folders worked in are offered as the page learns of them', async () => {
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
test('A folder worked in that is gone from the disk is not offered', async () => {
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
test('All the folders worked in are offered when the viewer cannot tell which are there', async () => {
  const element = window.document.createElement('div');
  const sidebar = createHerdrSidebar(element, partsOfViews({ folders: { workedIn: () => ['D:/dev/shop', 'D:/old/billing'], there: async () => undefined } }), page.overlays);
  sidebar.show(drawnFrom({ herdr: true, workspaces: [web] }));
  sidebar.newButton.click();
  await settled();

  assert.deepEqual([...element.querySelectorAll('.herdr-new-folders button')].map((one) => one.textContent), ['D:/dev/shop', 'D:/old/billing']);
});

// After the folders worked in, those found on the disk for what is typed are offered — as the viewer's computer writes
// paths, its example in the empty box too; an answer for what was typed before, coming later, is dropped
test('The folders found on the disk are offered after those worked in, and a late answer to what was typed before is dropped', async () => {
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

/** The forms with a folder to open in, over a computer that writes paths with backslashes. */
const forms = {
  'a new workspace': () => {
    const { element, sidebar, asked } = changingSidebar({ folders: { separator: () => '\\' } });
    sidebar.newButton.click();
    return { box: element.querySelector('.herdr-new-folder'), start: () => pressIn(element, '.herdr-new-shell'), asked };
  },
  'a new tab': () => {
    const { bar, asked, click } = barAboveSession('s1', web, { folders: { separator: () => '\\' } });
    click('.herdr-tab-new');
    click('.herdr-tab-new-folder');
    return { box: window.document.querySelector('.herdr-tab-folder input'), start: () => pressIn(bar.element, '.herdr-tab-new-shell'), asked };
  },
};

for (const [what, open] of Object.entries(forms)) {
  test(`The folder typed for ${what} goes to herdr as the computer writes paths, and is remembered so`, async () => {
    const { box, start, asked } = open();
    assert.ok(box instanceof window.HTMLInputElement);

    box.value = ' D:/dev//shop/ ';
    start();
    await settled();

    const [[, sent] = [], remembered] = asked;
    assert.deepEqual([Reflect.get(Object(sent), 'folder'), remembered], ['D:\\dev\\shop', ['remember', 'D:\\dev\\shop']]);
  });
}

test('The folders of a computer that parts its paths by backslashes are written so, once it has said that', async () => {
  const machine = { instance: 'current', port: 7788, editor: false, vscode: false, separator: /** @type {const} */ ('\\'), browse: [], computers: [] };
  const folders = createFolders(Promise.resolve(machine), () => parseHistory({ s1: { workspace: 'web', tab: 'tests', open: true, folder: 'D:/dev/shop', lastSeen: 1 } }));
  const before = folders.separator();
  await settled();

  assert.deepEqual([before, folders.separator(), folders.workedIn()], ['/', '\\', ['D:\\dev\\shop']]);
});
