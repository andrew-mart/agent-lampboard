import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { barAboveSession, failed, page, settled, shownIn, web, window } from '../test-support/herdr-views.js';

beforeEach(() => window.document.body.replaceChildren());

/** herdr's reply to a new tab asked for in a folder that is not there. @param {{ folder?: string }} parts */
const unlessInAFolder = ({ folder }) => (folder === undefined ? { ok: true, target: '#/pane/w2:p9' } : { ok: false, error: 'no-folder' });

// "+" opens a tab beside the open one, under the name typed for it — a terminal, or Claude Code — and the page goes to
// it; with no name herdr numbers it; Cancel opens nothing
test('A new tab opens beside the open one by the name typed, with a terminal, Claude Code or Codex, and the page goes to it', async () => {
  const { bar, asked, click } = barAboveSession();
  /** @param {string} value */
  const name = (value) => {
    const box = bar.element.querySelector('input.herdr-tab-new-name');
    assert.ok(box instanceof window.HTMLInputElement);
    box.value = value;
  };

  click('.herdr-tab-new');
  click('.herdr-tab-new-cancel');
  click('.herdr-tab-new');
  name('  slow  tests ');
  click('.herdr-tab-new-claude');
  await settled();
  click('.herdr-tab-new');
  name('');
  click('.herdr-tab-new-shell');
  await settled();
  click('.herdr-tab-new');
  name('review');
  click('.herdr-tab-new-codex');
  await settled();

  assert.deepEqual(asked, [['createTab', { tab: 'w2:t1', start: 'claude', label: 'slow tests' }], ['open', '#/pane/w2:p9'], ['createTab', { tab: 'w2:t1', start: 'shell' }], ['open', '#/pane/w2:p9'], ['createTab', { tab: 'w2:t1', start: 'codex', label: 'review' }], ['open', '#/pane/w2:p9']]);
});

/** web, its first tab in D:/dev/shop. */
const inShop = { ...web, tabs: web.tabs.map((tab) => (tab.id === 'w2:t1' ? { ...tab, folder: 'D:/dev/shop' } : tab)) };

/** The new tab's folder box, over the page — none while it is put away. */
const tabFolderBox = () => window.document.querySelector('.herdr-tab-folder input');

/** @param {string} value */
const typeTabFolder = (value) => {
  const box = tabFolderBox();
  assert.ok(box instanceof window.HTMLInputElement, 'no folder box');
  box.value = value;
  box.dispatchEvent(new window.Event('input', { bubbles: true }));
};

// The new tab's folder button opens a box over the page holding the open tab's folder, the folders worked in under it —
// those it holds; what is typed narrows them, one picked goes into the box; the tab opens in the folder picked, the box
// put away
test('A new tab opens in the folder picked under its folder button', async () => {
  const { bar, asked, click } = barAboveSession('s1', inShop, { folders: { workedIn: () => ['D:/dev/billing', 'D:/dev/shop/api'] } });
  const offered = () => [...window.document.querySelectorAll('.herdr-tab-folder .herdr-new-folders button')].map((one) => one.textContent);

  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  await settled();
  const openedBox = tabFolderBox();
  const opened = { folder: openedBox instanceof window.HTMLInputElement ? openedBox.value : undefined, offered: offered() };
  typeTabFolder('bill');
  const narrowed = offered();
  [...window.document.querySelectorAll('.herdr-tab-folder .herdr-new-folders button')].find((one) => one.textContent === 'D:/dev/billing')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  click('.herdr-tab-new-shell');
  await settled();

  assert.deepEqual(
    { opened, narrowed, asked, box: tabFolderBox() },
    { opened: { folder: 'D:/dev/shop', offered: ['D:/dev/shop/api'] }, narrowed: ['D:/dev/billing'], asked: [['createTab', { tab: 'w2:t1', start: 'shell', folder: 'D:/dev/billing' }], ['remember', 'D:/dev/billing'], ['open', '#/pane/w2:p9']], box: null },
  );
});

test('The folder typed for a new tab stands in its box as that is opened again, its button telling of it', () => {
  const { bar, click } = barAboveSession('s1', inShop);
  const told = () => {
    const button = bar.element.querySelector('.herdr-tab-new-folder');
    return [button?.getAttribute('aria-pressed'), button?.getAttribute('aria-label')];
  };
  click('.herdr-tab-new');
  const before = told();

  click('.herdr-tab-new-folder');
  typeTabFolder('D:/dev/billing');
  click('.herdr-tab-new-folder');
  const after = told();
  click('.herdr-tab-new-folder');

  const box = tabFolderBox();
  assert.deepEqual([before, after], [['false', "Opens in the open tab's folder, D:/dev/shop: another from here"], ['true', 'Opens in D:/dev/billing']]);
  assert.equal(box instanceof window.HTMLInputElement ? box.value : undefined, 'D:/dev/billing');
});

// The folder box left as it opened asks for no folder: the tab opens in the open one's; Escape there puts it away, what
// was typed dropped; a folder that is not there opens no tab — the bar says so, its choices kept to put it right
test("A new tab opens in the open tab's folder unless another is typed, and tells of one that is not there", async () => {
  const { bar, asked, click } = barAboveSession('s1', inShop, { replies: { createTab: unlessInAFolder } });

  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  click('.herdr-tab-new-shell');
  await settled();
  click('.herdr-tab-new');
  page.press(bar.element.querySelector('.herdr-tab-new-folder'));
  typeTabFolder('D:/dev/elsewhere');
  page.escape();
  const putAway = { box: tabFolderBox() === null, form: bar.element.querySelector('.herdr-tab-new-name') === window.document.activeElement };
  click('.herdr-tab-new-shell');
  await settled();
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/nowhere');
  click('.herdr-tab-new-claude');
  await settled();
  const failed = bar.element.querySelector('.herdr-tab-new-failed');

  assert.deepEqual(
    { asked, putAway, told: failed instanceof window.HTMLElement && !failed.hidden ? failed.textContent : undefined, choicesKept: bar.element.querySelector('.herdr-tab-new-claude') !== null },
    {
      asked: [['createTab', { tab: 'w2:t1', start: 'shell' }], ['open', '#/pane/w2:p9'], ['createTab', { tab: 'w2:t1', start: 'shell' }], ['open', '#/pane/w2:p9'], ['createTab', { tab: 'w2:t1', start: 'claude', folder: 'D:/nowhere' }]],
      putAway: { box: true, form: true },
      told: 'No folder D:/nowhere',
      choicesKept: true,
    },
  );
  click('.herdr-tab-new-cancel');
});

test("With the folder's box emptied a new tab opens in the open tab's folder", async () => {
  const { asked, click } = barAboveSession('s1', inShop);
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');

  typeTabFolder('');
  click('.herdr-tab-new-shell');
  await settled();

  assert.deepEqual(asked, [['createTab', { tab: 'w2:t1', start: 'shell' }], ['open', '#/pane/w2:p9']]);
});

test('That herdr did not open a tab is told as that, its folder not to blame', async () => {
  const { bar, click } = barAboveSession('s1', inShop, { replies: { createTab: failed } });
  click('.herdr-tab-new');

  click('.herdr-tab-new-shell');
  await settled();

  assert.equal(bar.element.querySelector('.herdr-tab-new-failed:not([hidden])')?.textContent, 'herdr did not open a tab.');
});

test('Clicking outside the new tab form dismisses it without creating a tab or closing it during folder and icon selection', () => {
  const { bar, asked, click } = barAboveSession('s3');
  const outside = window.document.createElement('main');
  window.document.body.replaceChildren(bar.element, outside);
  const openFromMenu = () => {
    click('.herdr-chip.selected');
    click('.herdr-tab-add');
  };
  const form = () => bar.element.querySelector('.herdr-tab-new-name');
  for (const open of [() => click('.herdr-tab-new'), () => bar.addTabBeside(), openFromMenu]) {
    open();
    const field = form();
    assert.ok(field instanceof window.HTMLInputElement);
    field.value = 'Review';
    field.click();
    click('.herdr-tab-icon');
    click('.herdr-icon-palette button');
    click('.herdr-tab-new-folder');
    const folder = tabFolderBox();
    assert.ok(folder instanceof window.HTMLInputElement);
    folder.click();
    assert.equal(form(), field);
    assert.equal(field.value, 'Review');

    page.press(outside);
    assert.equal(form(), null);
    assert.equal(tabFolderBox(), null);
    assert.equal(bar.element.querySelector('.herdr-tab-actions:not([hidden])'), null);
  }
  assert.deepEqual(asked, []);
  window.document.body.replaceChildren();
});

// A new tab's form keeps what is typed in it while the page is scrolled: a finger put down outside it, the scrollbar
// taken, come to no click. While herdr opens the tab a click outside leaves the form as well, none of its buttons to be
// pressed: it may say why it did not
test("A new tab's form stays while the page is scrolled and while the tab is being opened", async () => {
  const { bar, click } = barAboveSession('s1', web, { replies: { createTab: unlessInAFolder } });
  const form = () => bar.element.querySelector('.herdr-tab-new-name') !== null;
  const told = () => bar.element.querySelector('.herdr-tab-new-failed')?.textContent;
  const pressable = () => new Set([...bar.element.querySelectorAll('.herdr-tab-confirm button')].map((button) => !button.hasAttribute('disabled')));

  click('.herdr-tab-new');
  window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
  const scrolled = form();
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/nowhere');
  click('.herdr-tab-new-shell');
  page.press(window.document.body);
  const whileOpening = { form: form(), pressable: pressable() };
  await settled();
  const refused = { form: form(), pressable: pressable(), told: told() };
  page.press(window.document.body);

  assert.deepEqual(
    { scrolled, whileOpening, refused, pressedAfter: form() },
    { scrolled: true, whileOpening: { form: true, pressable: new Set([false]) }, refused: { form: true, pressable: new Set([true]), told: 'No folder D:/nowhere' }, pressedAfter: false },
  );
});

test('A form of a new tab left while herdr opens the tab is not come back to when it does not', async () => {
  const { bar, click } = barAboveSession('s1', web, { replies: { createTab: unlessInAFolder } });
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');
  typeTabFolder('D:/nowhere');
  click('.herdr-tab-new-shell');

  page.escape(window.document.body);
  await settled();

  assert.deepEqual({ popup: shownIn(bar.element, '.herdr-tab-actions'), form: bar.element.querySelector('.herdr-tab-new-name') }, { popup: false, form: null });
});

// F2 names the tab, Alt+T opens one: typed in the folder's box they are the box's
test('A key pressed in the box of a new tab\'s folder is not the page\'s, but for Escape', () => {
  const { click } = barAboveSession();
  /** @type {string[]} */
  const heard = [];
  const hear = (/** @type {KeyboardEvent} */ event) => void heard.push(event.key);
  window.document.addEventListener('keydown', hear);
  click('.herdr-tab-new');
  click('.herdr-tab-new-folder');

  for (const key of ['F2', 'Escape']) window.document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  window.document.removeEventListener('keydown', hear);

  assert.deepEqual(heard, ['Escape']);
});
