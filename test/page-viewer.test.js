import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { opensAt } from '../test-support/clock.js';
import { answer, askedAtOnce, session } from '../test-support/memory-viewer.js';
import { checkout } from '../test-support/sessions.js';

const hour = 3_600_000;

test('The usage of the account stands over the lists, whose it is told once another agent has its own beside it', async (t) => {
  const page = await openPage(t, {});
  const fiveHour = { percent: 40, resetsAt: opensAt + hour };
  page.viewer.answers('GET /api/usage', { fiveHour, sevenDay: { percent: 12, resetsAt: opensAt + 48 * hour }, readAt: opensAt });
  await page.passes(60_000);
  const alone = [page.texts('.usage-meter'), page.texts('.usage-agent').length];

  page.viewer.answers('GET /api/usage/codex', { sevenDay: { percent: 70, resetsAt: opensAt + 24 * hour }, readAt: opensAt });
  await page.passes(60_000);

  assert.deepEqual(alone, [['5h 40%', '7d 12%'], 0]);
  assert.deepEqual([page.texts('.usage-meter:not(.usage-absent)'), page.texts('.usage-agent').length], [['5h 40%', '7d 12%', '7d 70%'], 2]);
});

test('The page of a login in place of the answers of the viewer takes nothing from what shows', async (t) => {
  const page = await openPage(t, {});
  const sevenDay = { percent: 12, resetsAt: opensAt + 48 * hour };
  page.viewer.answers('GET /api/usage', { sevenDay, readAt: opensAt });
  await page.passes(60_000);
  const shows = () => page.texts('.usage-meter:not(.usage-absent)');
  const before = shows();

  page.viewer.signsOut();
  await page.passes(60_000);

  assert.deepEqual([before, shows()], [['7d 12%'], ['7d 12%']]);
});

test('With nothing changing the page asks for each thing once a minute', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: { tests: { session: checkout } } } }, { at: `#/${checkout.id}` });
  const asked = () => askedAtOnce.map((request) => page.viewer.asked(request).length);
  // that its tab was opened is news for every page, this one too
  await page.passes(60_000);
  const before = asked();

  await page.passes(5 * 60_000);

  assert.deepEqual(asked().map((times, at) => times - Number(before[at])), askedAtOnce.map(() => 5));
});

test('The page offers to load anew once the viewer has been updated', async (t) => {
  const page = await openPage(t, {});
  const before = page.texts('.update-notice');

  page.viewer.isUpdated();
  await page.passes(60_000);

  assert.deepEqual([before, page.texts('.update-notice')], [[], ['The viewer was updated Reload']]);
});

test('The page offers to load anew once the viewer has been put back to the version before, which names no run of its own', async (t) => {
  const page = await openPage(t, { sessions: [checkout] });
  const { said: _, ...listed } = checkout;

  page.viewer.isUpdated();
  page.viewer.answers('GET /api/sessions', { version: 5, total: 1, sessions: [listed] });
  await page.passes(60_000);

  assert.deepEqual([page.texts('.update-notice'), page.texts('.offline-notice'), page.list()], [['The viewer was updated Reload'], [], [checkout.title]]);
});

test('The page has its worker keep it, to open out of reach of the viewer, as it runs and again once the viewer is updated', async (t) => {
  const page = await openPage(t, {});
  const asked = () => page.toldWorker().splice(0);
  const first = asked();
  await page.passes(60_000);
  const quiet = asked();

  page.viewer.isUpdated();
  await page.passes(60_000);

  assert.deepEqual([first, quiet, asked()], [['keep the page'], [], ['keep the page']]);
});

test('Opened out of reach of the viewer, the page asks for nothing to be kept until the viewer is back', async (t) => {
  const page = await openPage(t, {}, { isOutOfReach: true });
  const away = page.toldWorker().splice(0);

  await page.viewer.comesBack();

  assert.deepEqual([away, page.toldWorker()], [[], ['keep the page']]);
});

test('How busy the computer of the viewer is stands beside the tabs', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server: {} } } }, { at: '#/pane/w1:p1' });
  page.viewer.answers('GET /api/system', { cpu: 35, memory: { used: 8 * 2 ** 30, total: 32 * 2 ** 30 } });

  await page.passes(3000);

  assert.deepEqual(page.texts('.system-meter-name, .system-meter-short'), ['CPU', '35%', 'RAM', '25%']);
});

test('How busy the computer is gives way to a document in the side panel, and is back once that is put away', async (t) => {
  const plan = session({ title: 'Plan the release', cwd: '/home/ann/shop', minutesAgo: 1, said: [answer('See /home/ann/shop/PLAN.md')] });
  const files = { '/home/ann/shop/PLAN.md': 'Freeze on Friday' };
  const page = await openPage(t, { sessions: [plan], files, herdr: { shop: { plan: { session: plan } } } }, { at: `#/${plan.id}` });
  page.viewer.answers('GET /api/system', { cpu: 35, memory: { used: 8 * 2 ** 30, total: 32 * 2 ** 30 } });
  await page.passes(3000);
  const meters = () => page.texts('.system-meter-short');
  const before = meters();

  await page.press('/home/ann/shop/PLAN.md');
  const beside = meters();
  await page.key('Escape');

  assert.deepEqual([before, beside, meters()], [['35%', '25%'], [], ['35%', '25%']]);
});

test('How busy the computer is is not asked for by a phone, whose screen has no room for it beside the tabs', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: { tests: { session: checkout } } } }, { at: `#/${checkout.id}`, device: 'phone' });

  await page.passes(60_000);

  assert.deepEqual(page.viewer.asked('GET /api/system'), []);
});

test('What keeps the page slow is told to the viewer while its user has that recorded, over a reload too', async (t) => {
  const page = await openPage(t, { sessions: [checkout] }, { at: `#/${checkout.id}` });
  const toldInAMinute = async () => {
    const before = page.viewer.asked('POST /api/diagnostics').length;
    await page.passes(60_000);
    return page.viewer.asked('POST /api/diagnostics').length - before;
  };
  const told = [await toldInAMinute()];

  await page.press('Record diagnostics for the viewer');
  told.push(await toldInAMinute());
  await page.reload();
  told.push(await toldInAMinute());
  await page.press('Stop recording diagnostics');
  told.push(await toldInAMinute());

  assert.deepEqual(told, [0, 4, 4, 0]);
});
