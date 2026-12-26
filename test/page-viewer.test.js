import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { opensAt } from '../test-support/clock.js';
import { askedAtOnce } from '../test-support/memory-viewer.js';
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

test('The page and the files it is made of are left with the browser, to open out of reach of the viewer', async (t) => {
  const page = await openPage(t, {});

  const left = page.leftToOpenOffline();
  assert.equal(left.page, true);
  assert.deepEqual(left.files.map((file) => file.replace(/^\/b\/\w+\//, '')), ['app.js', 'style.css']);
});

test('How busy the computer of the viewer is stands beside the tabs', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server: {} } } }, { at: '#/pane/w1:p1' });
  page.viewer.answers('GET /api/system', { cpu: 35, memory: { used: 8 * 2 ** 30, total: 32 * 2 ** 30 } });

  await page.passes(3000);

  assert.deepEqual(page.texts('.system-meter-name, .system-meter-short'), ['CPU', '35%', 'RAM', '25%']);
});
