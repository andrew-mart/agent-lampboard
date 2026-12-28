import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

const herdr = { shop: { tests: { session: checkout }, server: {} }, site: { icons: { session: icons } }, blog: { posts: {} } };
const knows = { sessions: [checkout, icons], herdr };

/** What a row offers, a workspace's or a session's, once it is pressed while open. */
const closeWorkspace = 'Close the workspace: what runs in its tabs stops';
const hideWorkspace = 'Hide this workspace from the list, open as it is: it comes back while an agent of it waits for you';
const closeTab = 'Close its tab: what runs in it stops';

/** The workspaces in the sidebar, those of a group under its name. @param {Awaited<ReturnType<typeof openPage>>} page */
const workspaces = (page) => page.texts('.herdr-group-label, .herdr-workspace .herdr-name');

test('What is open is marked in the sidebar, and the workspace it is in', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const marked = () => page.texts('.herdr-workspace.selected .herdr-name, .herdr-tab.selected .herdr-tab-title');
  const before = marked();

  await page.open(icons);

  assert.deepEqual([before, marked()], [['shop', checkout.title], ['site', icons.title]]);
});

test('A workspace is named from its row in the sidebar', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('shop', { in: '.herdr-workspaces' });
  await page.press('Name this workspace');
  await page.type('store');
  await page.key('Enter');

  assert.deepEqual(workspaces(page), ['store', 'site', 'blog']);
});

test('A workspace is closed from its row, once a second press confirms it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('shop', { in: '.herdr-workspaces' });
  await page.press(closeWorkspace);
  const pressedOnce = workspaces(page);
  await page.press(closeWorkspace);

  assert.deepEqual([pressedOnce, workspaces(page), page.list()], [['shop', 'site', 'blog'], ['site', 'blog'], [icons.title]]);
});

test('A workspace put in a group stands under its name, and out of it again below the groups', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const group = async () => {
    await page.press('shop', { in: '.herdr-workspaces' });
    await page.press('Put this workspace in a group');
  };

  await group();
  await page.type('Work');
  await page.key('Enter');
  const grouped = workspaces(page);
  await group();
  await page.press('No group', { in: '.herdr-group-pick' });

  assert.deepEqual([grouped, workspaces(page)], [['Work', 'shop', 'No group', 'site', 'blog'], ['shop', 'site', 'blog']]);
});

test('A workspace hidden from the list is counted at its end, and shown again from there', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('shop', { in: '.herdr-workspaces' });
  await page.press(hideWorkspace);
  const hidden = workspaces(page);
  await page.press('1 hidden');
  await page.press('shop', { in: '.herdr-workspaces' });
  await page.press('Show this workspace in the list again');

  assert.deepEqual([hidden, workspaces(page)], [['site', 'blog'], ['shop', 'site', 'blog']]);
  assert.deepEqual(page.texts('.herdr-workspaces-hidden'), []);
});

test('A workspace dragged goes to the place it is let go at, into the group there; a group goes with what is in it', async (t) => {
  const page = await openPage(t, { ...knows, groups: { Work: ['shop'], Home: ['site', 'blog'] } });

  await page.dragWorkspace('site', { after: 'blog' });
  const moved = workspaces(page);
  await page.dragWorkspace('site', { after: 'shop' });
  const regrouped = workspaces(page);
  await page.dragWorkspace('Work', { after: 'blog' });

  assert.deepEqual(moved, ['Work', 'shop', 'Home', 'blog', 'site']);
  assert.deepEqual(regrouped, ['Work', 'shop', 'site', 'Home', 'blog']);
  assert.deepEqual(workspaces(page), ['Home', 'blog', 'Work', 'shop', 'site']);
});

test('A session hidden while its agent rests leaves the list, until the hidden ones are asked for', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.open(checkout);
  await page.press('Hide until its agent changes state');
  const hidden = page.list();
  await page.press('1 hidden');

  assert.deepEqual([hidden, page.list().toSorted()], [[icons.title], [icons.title, checkout.title]]);
});

test('A tab is named and closed from the row of its session', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.open(checkout);
  await page.press('Name its tab');
  await page.type('flaky');
  await page.key('Enter');
  const named = page.tabs();
  await page.open(checkout);
  await page.press(closeTab);
  await page.press(closeTab);

  assert.deepEqual([named, page.list()], [['flaky', 'server'], [icons.title]]);
});

test('The sessions stand with their lamps lit first, or the latest first once so chosen, over a reload too', async (t) => {
  const page = await openPage(t, { ...knows, herdr: { shop: { tests: { session: checkout, status: 'done' } }, site: { icons: { session: icons } } } });
  const byLamps = page.list();

  await page.press('Lamps first');
  const latest = page.list();
  await page.reload();

  assert.deepEqual([byLamps, latest, page.list()], [[checkout.title, icons.title], [icons.title, checkout.title], [icons.title, checkout.title]]);
});

test("Lucide's icons picked from out of reach of the viewer are there once it is back", async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  /** How many are offered for the workspace. */
  const offered = async () => {
    await page.press('shop', { in: '.herdr-workspaces' });
    await page.press('Name this workspace');
    await page.press('Icon of the workspace');
    await page.press('Icons');
    const { length } = page.texts('.herdr-icon-grid button');
    // the icons closed, then the name left as it is
    for (let press = 0; press < 2; press += 1) await page.key('Escape');
    return length;
  };

  await page.viewer.leaves();
  const outOfReach = await offered();
  await page.viewer.comesBack();

  assert.deepEqual([outOfReach, await offered()], [0, 1]);
});
