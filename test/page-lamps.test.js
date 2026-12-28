import { test } from 'node:test';
import assert from 'node:assert/strict';
import { session } from '../test-support/memory-viewer.js';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

/** @type {import('../test-support/memory-herdr.js').Workspaces} */
const herdr = { shop: { tests: { session: checkout, status: 'done' } }, site: { icons: { session: icons } } };
const knows = { sessions: [checkout, icons], herdr };

test('An answer is seen as its session is opened: its lamp goes out, here and on the other devices', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });
  const before = page.lamp(checkout);

  await page.open(checkout);
  const opened = page.lamp(checkout);
  await page.open(icons);

  assert.deepEqual([before, opened, page.lamp(checkout)], ['ready', 'idle', 'idle']);
  assert.deepEqual(page.viewer.asked('POST /api/seen').map(({ body }) => body.pane), ['w1:p1']);
});

test('An answer seen on another device puts its lamp out here, until the next one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${icons.id}` });

  await page.viewer.isSeenElsewhere('tests');
  const seen = page.lamp(checkout);
  await page.viewer.tab('tests', { status: 'working' });
  await page.viewer.tab('tests', { status: 'done' });

  assert.deepEqual([seen, page.lamp(checkout)], ['idle', 'ready']);
});

test('An agent kept lit by Ctrl+Q stays lit though its answer is seen, on every device until let go on one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const seen = page.lamp(checkout);

  await page.key('Ctrl+Q');
  const kept = page.lamp(checkout);
  await page.reload();
  const reloaded = page.lamp(checkout);
  await page.viewer.isLetGoElsewhere('tests');

  assert.deepEqual([seen, kept, reloaded, page.lamp(checkout)], ['idle', 'kept', 'kept', 'idle']);
});

test('An agent is kept lit and let go from over its session, from its tab and from its row as well', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  /** Its lamp, each time, and whether the button over the session stands pressed. @type {unknown[]} */
  const lamps = [];
  const note = () => lamps.push([page.lamp(checkout), page.texts('.session-head [aria-pressed="true"].head-keep-lit').length === 1]);

  await page.press('Keep its lamp lit, to come back to later — again to let it go out (Ctrl+Q)');
  note();
  await page.press('tests', { in: '.herdr-tab-bar' });
  await page.press('Let its lamp go out: no need to come back');
  note();
  await page.open(checkout);
  await page.press('Keep its lamp lit, to come back to later (Ctrl+Q)', { in: '.herdr-tabs' });
  note();
  await page.open(checkout);
  await page.press('Let its lamp go out: no need to come back', { in: '.herdr-tabs' });
  await page.reload();
  note();

  assert.deepEqual(lamps, [['kept', true], ['idle', false], ['kept', true], ['idle', false]]);
});

test('The robot of a session in the list of every session goes out at once with the lamps of its tab, and comes back with them', async (t) => {
  const atWork = session({ title: 'Speed up the tests', cwd: '/home/ann/shop', minutesAgo: 0 });
  const page = await openPage(t, { sessions: [atWork], herdr: { shop: { speed: { session: atWork, status: 'working' } } } }, { at: `#/${atWork.id}` });
  await page.press('Every session, latest first');
  const robots = [page.texts('.session-robot').length];

  await page.press('speed', { in: '.herdr-tab-bar' });
  for (const turned of ['Turn its lamps off', 'Turn its lamps on']) {
    await page.press(turned);
    robots.push(page.texts('.session-robot').length);
  }

  assert.deepEqual(robots, [1, 0, 1]);
});

test('An agent with no session told yet is kept lit from over its terminal', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server: {}, review: { agent: 'codex' } } } }, { at: '#/pane/w1:p1' });
  await page.press('review', { in: '.herdr-tab-bar' });

  await page.press('Keep its lamp lit, to come back to later — again to let it go out (Ctrl+Q)');

  assert.equal(page.texts('.herdr-tab [data-status="kept"], .herdr-chip [data-status="kept"]').length, 2, 'its row and its tab');
});
