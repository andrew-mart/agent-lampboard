import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

const names = { [checkout.id]: 'checkout', [icons.id]: 'icon set' };
const herdr = { shop: { checkout: { session: checkout }, server: {} } };
/** The short names in the list of the sessions. @param {Awaited<ReturnType<typeof openPage>>} page */
const shortNames = (page) => page.texts('.session-tab');

test('The sessions are listed with their short names, and found by them, where herdr is not there', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons], names });

  assert.deepEqual([page.list(), shortNames(page)], [[checkout.title, icons.title], ['checkout', 'icon set']]);
  await page.press("Search the sessions by title, folder or the start of a session's id");
  await page.type('icon set');

  assert.deepEqual(page.list(), [icons.title]);
});

test('Another name is asked for in the details of a session, in no tab too', async (t) => {
  const page = await openPage(t, { sessions: [checkout], names }, { at: `#/${checkout.id}` });

  await page.press('Show session details');
  await page.press('Regenerate name');

  assert.deepEqual(page.viewer.asked('POST /api/session-names/another').map(({ body }) => body), [{ session: checkout.id }]);
  assert.deepEqual([page.texts('.head-name .head-name-now'), shortNames(page)], [['checkout anew'], ['checkout anew']]);
});

test('Another name is asked for in the menu of a tab, which has it at once', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr, names }, { at: `#/${checkout.id}` });

  await page.press('checkout', { in: '.herdr-tab-bar' });
  await page.press('Regenerate name', { in: '.herdr-tab-actions' });

  assert.deepEqual([page.tabs(), page.texts('.herdr-tab-actions button').length], [['checkout anew', 'server'], 0]);
});

test('It is told under the button why there is no other name', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr, names }, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/session-names/another', { ok: false, error: 'failed', why: 'No other name came to mind' });

  await page.press('checkout', { in: '.herdr-tab-bar' });
  await page.press('Regenerate name', { in: '.herdr-tab-actions' });
  const inMenu = page.texts('.herdr-tab-failed');
  await page.press('Show session details');
  await page.press('Regenerate name', { in: '.head-name' });

  assert.deepEqual([inMenu, page.texts('.head-name .head-name-failed'), page.tabs()], [['No other name came to mind'], ['No other name came to mind'], ['checkout', 'server']]);
});

test('A viewer that makes up no names offers none', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr }, { at: `#/${checkout.id}` });

  await page.press('checkout', { in: '.herdr-tab-bar' });

  assert.deepEqual(page.texts('.herdr-tab-actions button, .head-detail button').filter((text) => text.includes('Regenerate')), []);
});
