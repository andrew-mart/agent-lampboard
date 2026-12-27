import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, askedAtOnce, prompt, session } from '../test-support/memory-viewer.js';
import { checkout, icons } from '../test-support/sessions.js';

/**
 * How the page asked for the list, each time.
 * @param {Awaited<ReturnType<typeof openPage>>} page
 */
const timesAsked = (page) => page.viewer.asked('GET /api/sessions').map(({ query }) => (query.since === '' ? 'whole' : 'what changed'));

test('A session written to goes to the top of the list, it alone sent anew', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  const before = page.list();

  await page.viewer.writes(icons, answer('Drawn.'));

  assert.deepEqual([before, page.list()], [[checkout.title, icons.title], [icons.title, checkout.title]]);
  assert.deepEqual(timesAsked(page), ['whole', 'what changed']);
});

test('The list the browser saved shows at once, before the viewer answers anything; what changed since is asked for', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  for (const request of askedAtOnce) page.viewer.hold(request);
  await page.viewer.writes(icons, answer('Drawn.'));

  await page.reload();
  const saved = page.list();
  for (const request of askedAtOnce) await page.viewer.release(request);

  assert.deepEqual([saved, page.list()], [[checkout.title, icons.title], [icons.title, checkout.title]]);
  assert.equal(timesAsked(page).filter((how) => how === 'whole').length, 1);
});

test('A session deleted leaves the list: the count tells one is gone, and the whole list is asked for', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });

  await page.viewer.forgets(checkout);

  assert.deepEqual(page.list(), [icons.title]);
  assert.deepEqual(timesAsked(page), ['whole', 'what changed', 'whole']);
});

for (const { how, isBehindProxy } of [
  { how: 'Out of reach of the viewer', isBehindProxy: false },
  { how: 'A proxy answering for a viewer that is off', isBehindProxy: true },
]) {
  test(`${how}, the page says so and marks the sessions it has no copy of; back in reach it catches up`, async (t) => {
    const page = await openPage(t, { sessions: [checkout, icons] });
    /** What the page says of being out of reach, and the sessions marked. */
    const outOfReach = () => [page.texts('.offline-notice'), page.texts('.session-item.unavailable .session-title')];
    await page.open(checkout);

    await page.viewer.leaves({ isBehindProxy });
    await page.passes(60_000);
    const away = outOfReach();
    await page.viewer.writes(icons, answer('Drawn.'));
    await page.viewer.comesBack();
    await page.passes(5000);

    assert.deepEqual([away, outOfReach()], [[['Offline · reading saved copies'], [icons.title]], [[], []]]);
    assert.deepEqual(page.list(), [icons.title, checkout.title]);
  });
}

test('Opened out of reach of the viewer, the page is in reach again as soon as the viewer is', async (t) => {
  const page = await openPage(t, { sessions: [checkout] });
  await page.viewer.leaves();
  await page.reload();
  const away = page.texts('.offline-notice');

  await page.viewer.comesBack();

  assert.deepEqual([away, page.texts('.offline-notice')], [['Offline · reading saved copies'], []]);
});

for (const device of /** @type {const} */ (['computer', 'phone'])) {
  test(`Opened on a ${device} while a proxy answers for a viewer that is off, the page is in reach again soon after the viewer is`, async (t) => {
    const page = await openPage(t, { sessions: [checkout] }, { device });
    await page.viewer.leaves({ isBehindProxy: true });
    await page.reload();
    const away = page.texts('.offline-notice');
    await page.passes(3_600_000);

    await page.viewer.comesBack();
    await page.passes(5000);
    const back = page.texts('.offline-notice');
    await page.viewer.writes(icons, answer('Drawn.'));

    assert.deepEqual([away, back], [['Offline · reading saved copies'], []]);
    assert.deepEqual(page.list(), [icons.title, checkout.title], 'not told of what changed since');
  });
}

test('Out of sight the page asks for nothing; back in sight it brings its list up to date over the stream it has', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  const before = timesAsked(page).length;

  await page.goesOutOfSight();
  await page.viewer.writes(icons, answer('Drawn.'));
  await page.passes(180_000);
  const away = [page.list(), timesAsked(page).length - before];
  await page.comesIntoSight();

  assert.deepEqual([away, page.list()], [[[checkout.title, icons.title], 0], [icons.title, checkout.title]]);
  assert.equal(page.viewer.asked('GET /api/feeds').length, 1, 'the stream was opened anew');
});

test('A session a program drives is listed only once asked for', async (t) => {
  const driven = session({ title: 'Nightly triage', cwd: '/home/ann/shop', minutesAgo: 1, kind: 'sdk' });
  const page = await openPage(t, { sessions: [checkout, driven] });
  const before = page.list();

  await page.press('Options of the list');
  await page.press('Show SDK sessions');

  assert.deepEqual([before, page.list()], [[checkout.title], [driven.title, checkout.title]]);
});

/** @type {import('../test-support/memory-herdr.js').Workspaces} */
const herdr = { store: { tests: { session: checkout } }, site: { icons: { session: icons } } };

test('The list put away at its divider stays away over a reload, until its button brings it back, the cursor left in the box', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr }, { at: `#/${checkout.id}` });
  /** What stands beside the session, and where the cursor is. */
  const state = () => [page.texts('.layout:not(.sidebar-collapsed) .herdr-tab-title').length > 0 ? 'the list' : 'nothing', page.cursor()];

  await page.press('Session list width');
  await page.key('Enter');
  const putAway = state();
  await page.reload();
  const reloaded = state();
  await page.press('Show session list');

  const box = 'Prompt for Claude';
  assert.deepEqual([putAway, reloaded, state()], [['nothing', 'Show session list'], ['nothing', box], ['the list', box]]);
});

/** The way from herdr's own list, which the sidebar opens with, to the list of every session. */
const everySession = 'Every session, latest first';
const quit = { session: undefined, agent: undefined, status: /** @type {const} */ ('unknown') };

test('A row of the list tells where its session ran, when it was worked on, and that its tab is closed', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr });
  await page.press(everySession);
  const running = page.texts('.session-sub');

  await page.viewer.tab('icons', quit);

  assert.deepEqual(running, ['store tests shop 5m', 'icons site 1h']);
  assert.deepEqual(page.texts('.session-sub'), ['store tests shop 5m', 'icons site closed · 1h']);
});

test('How long ago a session was worked on goes on, with nothing changing in the list', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  const before = page.texts('.session-sub');

  await page.passes(60_000);

  assert.deepEqual([before, page.texts('.session-sub')], [['shop 5m', 'site 1h'], ['shop 6m', 'site 1h']]);
});

test('A session given another name has it in the list and over its feed', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] }, { at: `#/${checkout.id}` });
  const { said: _, ...listed } = checkout;
  page.viewer.answers('GET /api/sessions', { version: 1000, total: 2, sessions: [{ ...listed, title: 'Stop the clock' }] });

  await page.passes(60_000);

  assert.deepEqual([page.list(), page.title()], [['Stop the clock', icons.title], 'Stop the clock']);
});

test('A session at work has a robot in its row, unless the lamps of its tab are turned off', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr }, { at: `#/${checkout.id}` });
  await page.press(everySession);
  /** The sessions with a robot in their rows. */
  const atWork = () => page.texts('.session-item:has(.session-robot) .session-title');
  const before = atWork();

  await page.viewer.writes(checkout, prompt('Go on'));
  const working = atWork();
  await page.press('tests', { in: '.herdr-tab-bar' });
  await page.press('Turn its lamps off');
  const off = atWork();
  await page.passes(1000);
  // on again on another device
  await page.viewer.tab('tests', { lamps: 'on' });

  assert.deepEqual([before, working, off, atWork()], [[], [checkout.title], [], [checkout.title]]);
});

/** What the search of the list shown says it finds. @param {Awaited<ReturnType<typeof openPage>>} page */
async function searchHint(page) {
  await page.press("Search the sessions by title, folder or the start of a session's id");
  const hints = ['Search by title or folder', 'Search by title, folder or workspace', 'Search workspaces, sessions'];
  const said = hints.filter((words) => page.texts(`[placeholder="${words}"]`).length > 0);
  await page.press('Close the search');
  return said.join();
}

test('Without herdr the list offers nothing of what herdr has', async (t) => {
  const page = await openPage(t, { sessions: [checkout] });
  const hint = await searchHint(page);

  await page.press('Options of the list');

  assert.deepEqual([hint, page.texts('#session-options label')], ['Search by title or folder', ['Follow the active session', 'Show SDK sessions']]);
});

test('With herdr the list of every session goes by its workspaces too, and either list is searched by them', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr });
  const hints = [await searchHint(page)];
  await page.press(everySession);
  hints.push(await searchHint(page));

  await page.press('Options of the list');

  assert.deepEqual(hints, ['Search workspaces, sessions', 'Search by title, folder or workspace']);
  assert.deepEqual(page.texts('#session-options label'), ['Follow the active session', 'Show SDK sessions', 'Group by herdr workspace', 'Closed in herdr']);
});

test("In a browser that shows the list of every session the way to herdr's own is offered where herdr is, and there is what herdr has", async (t) => {
  const kept = { localStorage: { 'viewer.sidebar': 'sessions' } };
  const toHerdr = "herdr's workspaces and their tabs, as herdr shows them";
  const without = await openPage(t, { sessions: [checkout] }, { kept });
  const offered = [without.texts(`[title="${toHerdr}"]`).length];
  const page = await openPage(t, { sessions: [checkout], herdr }, { kept });
  offered.push(page.texts(`[title="${toHerdr}"]`).length);
  await page.press('Options of the list');
  const options = page.texts('#session-options label');
  const before = page.texts('.herdr-workspace').length;

  await page.press(toHerdr);

  assert.deepEqual([offered, before, page.texts('.herdr-workspace').length > 0], [[0, 1], 0, true]);
  assert.deepEqual(options, ['Follow the active session', 'Show SDK sessions', 'Group by herdr workspace', 'Closed in herdr']);
});

for (const option of ['Show SDK sessions', 'Group by herdr workspace', 'Closed in herdr']) {
  test(`The option of the list "${option}" holds as the page is loaded anew`, async (t) => {
    const driven = session({ title: 'Nightly triage', cwd: '/home/ann/shop', minutesAgo: 1, kind: 'sdk' });
    const page = await openPage(t, { sessions: [checkout, icons, driven], herdr: { shop: { tests: { session: checkout } } } }, { kept: { localStorage: { 'viewer.sidebar': 'sessions' } } });
    const listed = () => page.texts('#session-list .session-title, #session-list .session-group').join();
    const before = listed();
    await page.press('Options of the list');
    await page.press(option);
    const chosen = listed();

    await page.reload();

    assert.notEqual(chosen, before);
    assert.equal(listed(), chosen);
  });
}

test('The list of every session goes by workspaces, or holds the closed ones alone, as asked', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr });
  await page.viewer.tab('icons', quit);
  await page.press(everySession);
  await page.press('Options of the list');

  await page.press('Group by herdr workspace');
  const groups = page.texts('.session-group-name');
  await page.press('Closed in herdr');

  assert.deepEqual(groups, ['store', 'site']);
  assert.deepEqual([page.texts('.session-group-name'), page.list()], [['site'], [icons.title]]);
});

test('A session begun outside herdr stands in the workspace with a tab in its folder as soon as that is told', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], herdr });
  await page.press(everySession);
  await page.press('Options of the list');
  await page.press('Group by herdr workspace');
  /** The workspaces, and how many sessions stand in each. */
  const groups = () => page.texts('.session-group');
  page.viewer.hold('GET /api/workspaces');

  await page.viewer.writes(session({ title: 'Try the icons', cwd: icons.cwd, minutesAgo: 0 }), prompt('Try them'));
  const untold = groups();
  await page.viewer.release('GET /api/workspaces');

  assert.deepEqual([untold, groups()], [['store 1', 'site 1', 'No workspace 1'], ['site 2', 'store 1']]);
});
