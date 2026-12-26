import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { checkout } from '../test-support/sessions.js';

const server = { screen: '$ npm start' };
/**
 * A page opened at the terminal of a tab with a shell in it.
 * @param {import('node:test').TestContext} t @param {import('../test-support/browser.js').Device} [device]
 */
const openedAtTerminal = (t, device = 'computer') => openPage(t, { herdr: { shop: { server } } }, { at: '#/pane/w1:p1', device });
/** The keys the pane was told, a request each. @param {Awaited<ReturnType<typeof openPage>>} page */
const told = (page) => page.viewer.asked('POST /api/pane/input').map(({ body: { pane, data } }) => ({ pane, data }));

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

/** What the terminal shows, and what is said under it. @param {Awaited<ReturnType<typeof openPage>>} page */
const terminal = (page) => ({ screen: page.texts('.xterm-rows').join(), says: page.texts('.terminal-notice').join() });
const isStill = 'The viewer is out of reach: the terminal stands still until it is back.';
const isUnsure = 'The last keys may not have reached the terminal: look before you go on.';

// Without the key before them they would say something else: "s" and Enter in place of "ls" and Enter
for (const { how, becomes } of [
  // a phone loses requests under way as its browser is put away: such a one neither ends nor fails
  { how: 'its request lost under way', becomes: (/** @type {Awaited<ReturnType<typeof openPage>>['viewer']} */ viewer) => viewer.hold('POST /api/pane/input', { times: 1 }) },
  { how: 'its terminal not taking it', becomes: (/** @type {Awaited<ReturnType<typeof openPage>>['viewer']} */ viewer) => viewer.answers('POST /api/pane/input', { ok: false, error: 'herdr-missing' }, { times: 1 }) },
]) {
  test(`A key lost, ${how}, those that waited for it are dropped too, which is said; the ones pressed after go`, async (t) => {
    const page = await openedAtTerminal(t);
    becomes(page.viewer);
    await Promise.all([page.press('Esc'), page.press('Enter')]);

    await page.passes(11_000);
    const lost = [told(page).map(({ data }) => data), terminal(page).says];
    await page.press('Up');

    assert.deepEqual(lost, [['\u001b'], isUnsure]);
    assert.deepEqual([told(page).map(({ data }) => data), terminal(page).says], [['\u001b', '\u001b[A'], '']);
  });
}

// By that the viewer refuses the ones given up that come all the same, after those typed since
test('Each request with keys says where it stands among those of its terminal', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server, logs: {} } } }, { at: '#/pane/w1:p1' });

  await page.key('l');
  await page.key('s');
  await page.press('logs', { in: '.herdr-tab-bar' });
  await page.key('w');

  const orders = page.viewer.asked('POST /api/pane/input').map(({ body: { typist, turn } }) => ({ typist: String(typist), turn }));
  assert.deepEqual(orders.map(({ turn }) => turn), [1, 2, 1]);
  assert.equal(new Set(orders.map(({ typist }) => typist)).size, 2);
});

for (const { how, isBehindProxy } of [
  { how: 'Its viewer out of reach', isBehindProxy: false },
  { how: 'A proxy answering for its viewer', isBehindProxy: true },
]) {
  test(`${how}, a terminal says that it stands still; it goes on once the viewer is back`, async (t) => {
    const page = await openedAtTerminal(t);

    await page.viewer.leaves({ isBehindProxy });
    await page.viewer.tab('server', { screen: '$ npm start ready' });
    await page.passes(60_000);
    const away = terminal(page);
    await page.viewer.comesBack();
    await page.passes(5000);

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

test('The first terminal of a page, opened out of reach of the viewer, is there once that is back, and so are the ones after it', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: { tests: { session: checkout }, server, logs: { screen: '$ tail -f' } } } }, { at: `#/${checkout.id}` });
  await page.viewer.leaves();
  await page.press('server', { in: '.herdr-tab-bar' });
  await page.passes(60_000);
  const away = terminal(page);

  await page.viewer.comesBack();
  const back = terminal(page);
  await page.press('logs', { in: '.herdr-tab-bar' });

  assert.deepEqual([away, back], [{ screen: '', says: 'The terminal could not load: the viewer is out of reach.' }, { screen: '$ npm start', says: '' }]);
  assert.deepEqual(terminal(page), { screen: '$ tail -f', says: '' });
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
