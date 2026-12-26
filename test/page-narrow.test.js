import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

const herdr = { shop: { tests: { session: checkout } }, site: { icons: { session: icons } } };
const knows = { sessions: [checkout, icons], herdr, groups: { Work: ['shop'], Home: ['site'] } };

/** The way from herdr's own list, which the sidebar opens with, to the list of every session. */
const everySession = 'Every session, latest first';
const search = "Search the sessions by title, folder or the start of a session's id";

test('The lists narrowed to a folder show what is in it alone, tell how much is left out, and stay so over a reload', async (t) => {
  const page = await openPage(t, knows);
  /** The sessions listed, and what the bar over them tells. */
  const shown = () => [page.list(), page.texts('.lists-narrowed')];

  await page.press('Show only what is in one folder');
  await page.press('/home/ann/shop');
  const chosen = shown();
  await page.reload();
  const reloaded = shown();
  await page.press(everySession);
  const sessions = shown();
  await page.press('Show every folder again');

  const narrowed = [[checkout.title], ['shop 1 hidden']];
  assert.deepEqual([chosen, reloaded, sessions], [narrowed, narrowed, narrowed]);
  assert.deepEqual(shown(), [[checkout.title, icons.title], []]);
});

test('A group of workspaces shown alone stays so as it is renamed, until every group is shown again', async (t) => {
  const page = await openPage(t, knows);

  await page.press('Show only this group', { in: '[data-group="Work"]' });
  const alone = page.list();
  await page.press('Work');
  await page.type('Office');
  await page.key('Enter');
  const renamed = [page.list(), page.texts('.lists-narrowed')];
  await page.press('Show every group again', { in: '.lists-narrowed' });

  assert.deepEqual(alone, [checkout.title]);
  assert.deepEqual(renamed, [[checkout.title], ['Office 1 hidden']]);
  assert.deepEqual(page.list().toSorted(), [icons.title, checkout.title]);
});

test('The lists narrowed or ordered in one window of the browser, or one shown there in place of the other, are so in the others at once', async (t) => {
  const page = await openPage(t, knows);

  await page.anotherWindowStores('viewer.folderFilter', '/home/ann/shop');
  await page.anotherWindowStores('viewer.groupFilter', '{"kind":"only","group":"Work"}');
  await page.anotherWindowStores('viewer.sessionOrder', 'activity');
  const chosen = [page.texts('.herdr-tab-title'), page.texts('.lists-narrowed'), page.texts('.herdr-order')];
  await page.anotherWindowStores('viewer.sidebar', 'sessions');

  assert.deepEqual(chosen, [[checkout.title], ['Work 1 hidden', 'shop 1 hidden'], ['Latest first']]);
  assert.deepEqual([page.texts('.herdr-tab-title'), page.texts('.session-title')], [[], [checkout.title]]);
});

test('The search leaves in either list what it finds, until it is closed', async (t) => {
  const page = await openPage(t, knows);

  await page.press(search);
  await page.type('icons');
  const found = page.list();
  await page.press('Close the search');
  await page.press(everySession);
  await page.press(search);
  await page.type('/site');
  const foundByFolder = page.list();
  await page.press('Close the search');

  assert.deepEqual([found, foundByFolder, page.list()], [[icons.title], [icons.title], [checkout.title, icons.title]]);
});
