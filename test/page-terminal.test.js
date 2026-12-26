import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';

const server = { screen: '$ npm start' };
/** A page opened at the terminal of a tab with a shell in it. @param {import('node:test').TestContext} t */
const openedAtTerminal = (t) => openPage(t, { herdr: { shop: { server } } }, { at: '#/pane/w1:p1' });
/** The keys the pane was told, a request each. @param {Awaited<ReturnType<typeof openPage>>} page */
const told = (page) => page.viewer.asked('POST /api/pane/input').map(({ body }) => body);

test('The keys pressed while others are on their way to a terminal wait for them and go together, in their order', async (t) => {
  const page = await openedAtTerminal(t);
  page.viewer.hold('POST /api/pane/input');

  await page.press('Esc');
  await page.press('Up');
  await page.press('Enter');
  const meanwhile = told(page);
  await page.viewer.release('POST /api/pane/input');

  assert.deepEqual(meanwhile, [{ pane: 'w1:p1', data: '\u001b' }]);
  assert.deepEqual(told(page), [...meanwhile, { pane: 'w1:p1', data: '\u001b[A\r' }]);
});
