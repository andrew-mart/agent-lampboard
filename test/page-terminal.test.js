import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';

const server = { screen: '$ npm start' };
/**
 * A page opened at the terminal of a tab with a shell in it.
 * @param {import('node:test').TestContext} t @param {import('../test-support/browser.js').Device} [device]
 */
const openedAtTerminal = (t, device = 'computer') => openPage(t, { herdr: { shop: { server } } }, { at: '#/pane/w1:p1', device });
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

// A phone loses requests under way as its browser is put away: such a one neither ends nor fails
test('A key whose request is lost under way does not keep those pressed after it from their terminal', async (t) => {
  const page = await openedAtTerminal(t);
  page.viewer.hold('POST /api/pane/input', { times: 1 });
  await page.press('Esc');

  await page.press('Enter');
  await page.passes(10_000);

  assert.deepEqual(told(page).map(({ data }) => data), ['\u001b', '\r']);
});

/** What the terminal shows, and what is said under it. @param {Awaited<ReturnType<typeof openPage>>} page */
const terminal = (page) => ({ screen: page.texts('.xterm-rows').join(), says: page.texts('.terminal-notice').join() });
const isStill = 'The viewer is out of reach: the terminal stands still until it is back, and takes no keys.';

for (const { how, isBehindProxy } of [
  { how: 'Its viewer out of reach', isBehindProxy: false },
  { how: 'A proxy answering for its viewer', isBehindProxy: true },
]) {
  test(`${how}, a terminal says that it stands still; it goes on once the viewer is back`, async (t) => {
    const page = await openedAtTerminal(t);
    page.viewer.answers('GET /api/system', { cpu: 35, memory: { used: 8, total: 32 } });

    await page.viewer.leaves({ isBehindProxy });
    await page.viewer.tab('server', { screen: '$ npm start ready' });
    await page.passes(60_000);
    const away = terminal(page);
    await page.viewer.comesBack();
    await page.passes(3000);

    assert.deepEqual([away, terminal(page)], [{ screen: '$ npm start', says: isStill }, { screen: '$ npm start ready', says: '' }]);
  });
}

test('A terminal whose stream alone is refused opens it anew by itself, as soon each time', async (t) => {
  const page = await openedAtTerminal(t);
  /** @type {string[]} */
  const says = [];

  for (let time = 0; time < 2; time += 1) {
    await page.viewer.refusesStream('/api/pane/stream');
    says.push(terminal(page).says);
    await page.passes(2000);
    says.push(terminal(page).says);
  }

  assert.deepEqual(says, [isStill, '', isStill, '']);
});

test('A terminal whose pane is closed in herdr says so, its stream let go of', async (t) => {
  const page = await openedAtTerminal(t);

  await page.viewer.says('/api/pane/stream', 'gone', { missing: false });

  assert.equal(terminal(page).says, 'This pane is closed in herdr.');
  assert.deepEqual(page.viewer.streams(), ['/api/feeds']);
});

// A phone lets go of a page's connections as its browser is put away, and may not notice
test('A terminal on a phone shows what is on its screen now as the browser is come back to', async (t) => {
  const page = await openedAtTerminal(t, 'phone');
  await page.goesOutOfSight();
  page.viewer.dropsStreams();
  await page.viewer.tab('server', { screen: '$ npm start ready' });
  await page.passes(60_000);

  await page.comesIntoSight();

  assert.deepEqual(terminal(page), { screen: '$ npm start ready', says: '' });
  assert.deepEqual(page.viewer.streams().sort(), ['/api/feeds', '/api/pane/stream']);
});

test('A terminal left is followed no more, its viewer back or not', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server, logs: {} } } }, { at: '#/pane/w1:p1' });
  await page.viewer.leaves({ isBehindProxy: true });
  await page.press('logs', { in: '.herdr-tab-bar' });

  await page.viewer.comesBack();
  await page.passes(60_000);

  assert.deepEqual(page.viewer.streams().sort(), ['/api/feeds', '/api/pane/stream']);
});
