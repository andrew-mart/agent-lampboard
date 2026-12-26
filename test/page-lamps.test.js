import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  const lamps = [];

  await page.press('Keep its lamp lit, to come back to later — again to let it go out (Ctrl+Q)');
  lamps.push(page.lamp(checkout));
  await page.press('tests', { in: '.herdr-tab-bar' });
  await page.press('Let its lamp go out: no need to come back');
  lamps.push(page.lamp(checkout));
  await page.open(checkout);
  await page.press('Keep its lamp lit, to come back to later (Ctrl+Q)', { in: '.herdr-tabs' });
  lamps.push(page.lamp(checkout));
  await page.open(checkout);
  await page.press('Let its lamp go out: no need to come back', { in: '.herdr-tabs' });
  lamps.push(page.lamp(checkout));

  assert.deepEqual(lamps, ['kept', 'idle', 'kept', 'idle']);
});
