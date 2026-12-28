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
  const letGo = shown();
  await page.reload();

  const narrowed = [[checkout.title], ['shop 1 hidden']];
  assert.deepEqual([chosen, reloaded, sessions], [narrowed, narrowed, narrowed]);
  assert.deepEqual([letGo, shown()], Array(2).fill([[checkout.title, icons.title], []]));
  assert.equal(page.texts('.session-title').length, 2, 'the list of every session is the one shown still');
});

test('The folders to narrow the lists to are those of the list shown', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr: { shop: { tests: { session: checkout } }, blog: { posts: {} } } });
  /** What is offered to narrow the list shown to. */
  const offered = async () => {
    await page.press('Show only what is in one folder');
    const folders = page.texts('.folder-filter-name');
    await page.key('Escape');
    return folders;
  };
  const ofTabs = await offered();

  await page.press(everySession);

  assert.deepEqual([ofTabs, await offered()], [['/home/ann/shop'], ['/home/ann/shop', '/home/ann/site']]);
});

test('A group of workspaces shown alone stays so as it is renamed, over a reload too, until every group is shown again', async (t) => {
  const page = await openPage(t, knows);

  await page.press('Show only this group', { in: '[data-group="Work"]' });
  const alone = page.list();
  await page.press('Work');
  await page.type('Office');
  await page.key('Enter');
  const renamed = [page.list(), page.texts('.lists-narrowed')];
  await page.reload();
  const reloaded = [page.list(), page.texts('.lists-narrowed')];
  await page.press('Show every group again', { in: '.lists-narrowed' });

  assert.deepEqual(alone, [checkout.title]);
  assert.deepEqual([renamed, reloaded], [[[checkout.title], ['Office 1 hidden']], [[checkout.title], ['Office 1 hidden']]]);
  assert.deepEqual(page.list().toSorted(), [icons.title, checkout.title]);
});

test('The lists narrowed or ordered in one window of the browser, or one shown there in place of the other, are so in the others at once', async (t) => {
  const page = await openPage(t, knows);
  const lists = () => [page.texts('.herdr-tab-title').length, page.texts('.lists-narrowed'), page.texts('.herdr-order')].flat();
  const seen = [lists()];

  for (const [key, value] of [['viewer.folderFilter', '/home/ann/shop'], ['viewer.groupFilter', '{"kind":"only","group":"Work"}'], ['viewer.sessionOrder', 'activity']]) {
    await page.anotherWindowStores(String(key), String(value));
    seen.push(lists());
  }
  await page.anotherWindowStores('viewer.sidebar', 'sessions');

  assert.deepEqual(seen, [
    [2, 'Lamps first'],
    [1, 'shop 1 hidden', 'Lamps first'],
    [1, 'Work 1 hidden', 'shop 1 hidden', 'Lamps first'],
    [1, 'Work 1 hidden', 'shop 1 hidden', 'Latest first'],
  ]);
  assert.deepEqual([page.texts('.herdr-tab-title'), page.texts('.session-title')], [[], [checkout.title]]);
});

for (const { where, key, chosen, left } of [
  { where: 'in a group that is not shown', key: 'viewer.groupFilter', chosen: '{"kind":"only","group":"Work"}', left: 'Work 1 hidden' },
  { where: 'outside the folder the lists are narrowed to', key: 'viewer.folderFilter', chosen: '/home/ann/shop', left: 'shop 1 hidden' },
]) {
  test(`An agent ${where} is told of over the lists while it waits for its user, or has an answer not seen`, async (t) => {
    const page = await openPage(t, knows, { kept: { localStorage: { [key]: chosen } } });
    const told = [page.texts('.lists-narrowed')];

    for (const status of /** @type {const} */ (['blocked', 'working', 'done'])) {
      await page.viewer.tab('icons', { status });
      told.push(page.texts('.lists-narrowed'));
    }
    await page.viewer.isSeenElsewhere('icons');
    told.push(page.texts('.lists-narrowed'));

    assert.deepEqual(told, [[left], [`${left} · 1 waiting`], [left], [`${left} · 1 waiting`], [left]]);
  });
}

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
