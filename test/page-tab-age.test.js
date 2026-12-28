import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opensAt } from '../test-support/clock.js';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

const [minute, hour] = [60_000, 3_600_000];
const herdr = { shop: { tests: { session: checkout }, server: { openedAt: opensAt - 3 * hour }, logs: {} }, site: { icons: { session: icons, openedAt: opensAt - 26 * hour } } };
const knows = { sessions: [checkout, icons], herdr };

test('The tabs and the workspaces tell when they were opened last; those not known to have been say nothing of it, nor does the open one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  assert.deepEqual(['server', 'logs', 'tests'].map(page.onHover), ['Opened 3h ago', '', checkout.title]);
  assert.deepEqual(['shop', 'site'].map(page.onHover), ['', 'Opened on Nov 9']);
});

test('A tab left was opened until then, however long its reader stayed, and is the older as time goes by', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('server', { in: '.herdr-tab-bar' });
  await page.passes(2 * hour);

  await page.press('tests', { in: '.herdr-tab-bar' });
  const left = page.onHover('server');
  await page.passes(40 * minute);

  assert.equal(left, 'Opened just now');
  // the words go on by whole minutes
  assert.match(page.onHover('server') ?? '', /^Opened (39|40)m ago$/);
});

test('A tab opened on another device was opened here too', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.viewer.isOpenedElsewhere('logs');
  await page.viewer.isOpenedElsewhere('icons');

  assert.deepEqual([page.onHover('logs'), page.onHover('site')], ['Opened just now', 'Opened just now']);
});

test('A page put out of sight leaves its tab, and opens it again as it is come back to', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const told = () => page.viewer.asked('POST /api/last-opened').map(({ body }) => [body.tab, Math.round((Number(body.at) - opensAt) / hour)]);
  await page.goesOutOfSight();
  const before = told();

  await page.passes(3 * hour);
  const away = told();
  await page.comesIntoSight();

  assert.deepEqual([before, away, told()], [[['w1:t1', 0], ['w1:t1', 0]], [['w1:t1', 0], ['w1:t1', 0]], [['w1:t1', 0], ['w1:t1', 0], ['w1:t1', 3]]]);
});

test('A tab whose opening the viewer has not heard of is told of again until it has', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/last-opened', undefined, { status: 500, times: 1 });

  await page.press('logs', { in: '.herdr-tab-bar' });
  await page.press('tests', { in: '.herdr-tab-bar' });
  const here = page.onHover('logs');
  await page.passes(2 * minute);
  await page.reload();

  assert.deepEqual([here, page.onHover('logs')], ['Opened just now', 'Opened 2m ago']);
});
