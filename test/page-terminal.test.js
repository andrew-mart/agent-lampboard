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
/** @typedef {Awaited<ReturnType<typeof openPage>>} Page */
/** The keys the pane was told, by the request: one with none tells the viewer to go on. @param {Page} page */
const told = (page) => page.viewer.asked('POST /api/pane/input').map(({ body }) => String(body.data));
/** Those it was told since, all together. @param {Page} page @param {number} from — the requests before that */
const toldSince = (page, from) => told(page).slice(from).join('');

test('The keys pressed while others are on their way to a terminal wait for them and go together, in their order', async (t) => {
  const page = await openedAtTerminal(t);
  page.viewer.hold('POST /api/pane/input');

  await page.press('Esc');
  await page.press('Up');
  await page.press('Enter');
  const meanwhile = told(page);
  await page.viewer.release('POST /api/pane/input');

  assert.deepEqual([meanwhile, told(page)], [['\u001b'], ['\u001b', '\u001b[A\r']]);
});

/** What the terminal shows, and what is said under it. @param {Page} page */
const terminal = (page) => ({ screen: page.texts('.xterm-rows').join(), says: page.texts('.terminal-notice > div').join() });
const isStill = 'The viewer is out of reach: the terminal stands still until it is back.';
const areLost = 'The last keys may not have reached the terminal, and none go there now: look at it before you type on. Type on';
/** The first request with keys goes, and nothing ever comes of it: so a phone loses one under way. @param {Page['viewer']} viewer */
const losesNextKeys = (viewer) => viewer.hold('POST /api/pane/input', { times: 1 });
/** Keys typed one by one, a finger looking for each. @param {Page} page @param {readonly string[]} keys @param {number} everyMs */
const typesKeys = async (page, keys, everyMs) => {
  for (const key of keys) {
    await page.key(key);
    await page.passes(everyMs);
  }
};

/** What the browser has for a page that asks for the clipboard. @param {{ readText: () => Promise<string> } | undefined} clipboard */
const browserHas = (clipboard) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
/** A clipboard handed over a while after it was asked for: the browser may ask its reader first. @param {string} words @param {number} ms */
const comesAfter = (words, ms) => ({ readText: () => new Promise((resolve) => setTimeout(() => resolve(words), ms)) });

// The rest of a command, its beginning gone, is another command: "rm *" in place of "cd old && rm *". A pause is no sign that
// its reader has looked: at a phone they look at the keys, and a command read from elsewhere is typed with many
for (const { how, becomes } of [
  { how: 'its request lost under way', becomes: losesNextKeys },
  { how: 'its terminal not taking it', becomes: (/** @type {Page['viewer']} */ viewer) => viewer.answers('POST /api/pane/input', { ok: false, error: 'herdr-missing' }, { times: 1 }) },
  { how: 'the viewer failing at it', becomes: (/** @type {Page['viewer']} */ viewer) => viewer.answers('POST /api/pane/input', undefined, { status: 500, times: 1 }) },
  { how: 'a login answering in the place of the viewer', becomes: (/** @type {Page['viewer']} */ viewer) => viewer.answers('POST /api/pane/input', { error: 'login' }, { times: 1 }) },
]) {
  test(`A key lost, ${how}, none typed after it goes to the terminal, however long after, until its reader says that they have looked`, async (t) => {
    const page = await openedAtTerminal(t);
    becomes(page.viewer);

    await typesKeys(page, ['c', 'd', 'Enter', 'r', 'm', 'Enter'], 3000);
    const typedOn = [told(page), terminal(page).says];
    await page.passes(600_000);
    await typesKeys(page, ['r', 'm', 'Enter'], 0);
    const muchLater = [told(page), terminal(page).says];
    await page.press('Type on');
    await typesKeys(page, ['l', 's', 'Enter'], 0);

    assert.deepEqual([typedOn, muchLater], Array(2).fill([['c'], areLost]));
    assert.deepEqual([toldSince(page, 1), terminal(page).says], ['ls\r', '']);
  });
}

test('F2, Alt+T and Ctrl+Q are left to the terminal as long as the cursor is at it, on the button under its screen too', async (t) => {
  const page = await openPage(t, { herdr: { shop: { plan: { agent: 'claude' } } } }, { at: '#/pane/w1:p1' });
  losesNextKeys(page.viewer);
  await typesKeys(page, ['l'], 11_000);
  page.tabTo('Type on');

  for (const key of ['F2', 'Alt+T', 'Ctrl+Q']) await page.key(key);

  // each would have taken the cursor to a field, or had the agent's lamp kept lit
  assert.deepEqual([page.cursor(), page.viewer.asked('POST /api/kept')], [undefined, []]);
  assert.match(terminal(page).says, /Type on/);
});

test('A key lost, those under the terminal go nowhere either, nor is the browser asked for its clipboard', async (t) => {
  const page = await openedAtTerminal(t, 'phone');
  let timesAsked = 0;
  browserHas({
    async readText() {
      timesAsked += 1;
      return 'rm -rf *';
    },
  });
  losesNextKeys(page.viewer);
  await page.press('Esc');
  await page.passes(11_000);

  await page.press('Up');
  await page.press('Paste');
  await page.press('Enter');
  const lost = [told(page), timesAsked];
  await page.press('Type on');
  await page.press('Down');

  assert.deepEqual([lost, toldSince(page, 1)], [[['\u001b'], 0], '\u001b[B']);
});

test('A key lost with the viewer out of reach, its reader cannot type on before it is back', async (t) => {
  const page = await openedAtTerminal(t);
  await page.viewer.leaves();
  await typesKeys(page, ['c', 'd', 'Enter'], 0);
  const away = terminal(page).says;

  await page.press('Type on');
  await typesKeys(page, ['r', 'm', 'Enter'], 0);
  const stillAway = terminal(page).says;
  await page.viewer.comesBack();
  await page.passes(60_000);
  const back = [told(page), terminal(page).says];
  await page.press('Type on');
  await typesKeys(page, ['l', 's', 'Enter'], 0);

  assert.deepEqual([away, stillAway], Array(2).fill(`${isStill},${areLost}`));
  assert.deepEqual(back, [[], areLost]);
  assert.deepEqual([toldSince(page, 0), terminal(page).says], ['ls\r', '']);
});

// The first of them would be lost otherwise, and the rest say something else once more
test('Typed on over a slow line, the keys wait for the viewer to hear that, and go together', async (t) => {
  const page = await openedAtTerminal(t);
  losesNextKeys(page.viewer);
  await typesKeys(page, ['c', 'd'], 6000);
  losesNextKeys(page.viewer);
  await page.press('Type on');
  await typesKeys(page, ['l', 's', 'Enter'], 0);
  const waiting = told(page);

  await page.viewer.release('POST /api/pane/input');

  assert.deepEqual([waiting, told(page)], [['c', ''], ['c', '', 'ls\r']]);
});

// The Enter would send off the line that stands there
for (const { how, comes, pressed } of [
  { how: 'a moment later', comes: 800, pressed: 0 },
  { how: 'much later, a moment after the keys', comes: 5000, pressed: 4500 },
  { how: 'much later, the keys after it', comes: 5000, pressed: 5100 },
]) {
  test(`The keys pressed after Paste go to a terminal after what the clipboard holds, that coming ${how}`, async (t) => {
    const page = await openedAtTerminal(t, 'phone');
    browserHas(comesAfter('npm test\nnpm start', comes));

    await page.press('Paste');
    await page.passes(pressed);
    await page.press('Enter');
    await page.passes(5000);

    assert.deepEqual([told(page), terminal(page).says], [['npm test\rnpm start', '\r'], '']);
  });
}

// The program that has the terminal by then may be another than they were pressed for: an agent ended, its shell is there
test('The keys that waited for the clipboard longer than a second go nowhere, nor do any after them until their reader says that they have looked', async (t) => {
  const page = await openedAtTerminal(t, 'phone');
  browserHas(comesAfter('npm test', 5000));

  await page.press('Paste');
  await page.press('Enter');
  await page.passes(5000);
  await page.press('Enter');
  const late = [told(page), terminal(page).says];
  await page.press('Type on');
  await page.press('Down');

  assert.deepEqual(late, [['npm test'], 'The clipboard was a while in coming, and the keys pressed after Paste did not go to the terminal. None go there now: look at it before you type on. Type on']);
  assert.deepEqual([toldSince(page, 1), terminal(page).says], ['\u001b[B', '']);
});

test('What is pasted goes to its own terminal, after the keys pressed before it, though that is left meanwhile', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server, logs: {} } } }, { at: '#/pane/w1:p1', device: 'phone' });
  browserHas(comesAfter('npm test', 800));
  page.viewer.hold('POST /api/pane/input');

  await page.press('Ctrl+C');
  await page.press('Up');
  await page.press('Paste');
  await page.press('Enter');
  await page.press('logs', { in: '.herdr-tab-bar' });
  await page.passes(3000);
  await page.viewer.release('POST /api/pane/input');

  const typed = page.viewer.asked('POST /api/pane/input').map(({ body }) => [body.pane, body.data]);
  assert.deepEqual(typed, ['\u0003', '\u001b[A', 'npm test', '\r'].map((keys) => ['w1:p1', keys]));
});

const nothingPasted = 'Nothing was pasted: the clipboard holds no words, or the browser keeps it from the page. No keys go to the terminal now: look at it before you type on. Type on';
for (const { how, clipboard } of [
  { how: 'the browser keeping the clipboard from the page', clipboard: { readText: () => Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError')) } },
  { how: 'a page that is not secure having no clipboard', clipboard: undefined },
  { how: 'the clipboard holding no words', clipboard: { readText: async () => '' } },
  { how: 'the clipboard not coming for a minute', clipboard: { readText: () => new Promise(() => undefined) } },
]) {
  test(`Paste pressed, ${how}, no key pressed after it goes to the terminal until its reader says that they have looked`, async (t) => {
    const page = await openedAtTerminal(t, 'phone');
    browserHas(clipboard);

    await page.press('Paste');
    await page.press('Enter');
    await page.passes(61_000);
    await page.press('Enter');
    const kept = [told(page), terminal(page).says];
    await page.press('Type on');
    await page.press('Down');

    assert.deepEqual(kept, [[], nothingPasted]);
    assert.deepEqual([toldSince(page, 0), terminal(page).says], ['\u001b[B', '']);
  });
}

/** The terminal of another tab opened, and this one again. @param {Page} page */
const leavesAndComesBack = async (page) => {
  await page.press('logs', { in: '.herdr-tab-bar' });
  await page.press('server', { in: '.herdr-tab-bar' });
};

// What it shows may be old: the line that lost the key may have lost its stream as well, unnoticed
for (const { how, meanwhile } of [
  { how: 'A key lost', meanwhile: async () => {} },
  { how: 'A key lost, its terminal opened again meanwhile', meanwhile: leavesAndComesBack },
]) {
  test(`${how}, the terminal shows its screen anew for its reader to look at`, async (t) => {
    const page = await openPage(t, { herdr: { shop: { server, logs: {} } } }, { at: '#/pane/w1:p1' });
    losesNextKeys(page.viewer);
    await page.key('c');
    await meanwhile(page);
    page.viewer.dropsStreams();
    await page.viewer.tab('server', { screen: '$ npm start ready' });

    await page.passes(11_000);

    assert.deepEqual(terminal(page), { screen: '$ npm start ready', says: areLost });
  });
}

// The Enter would send off what is typed after it
test('The keys typed in a terminal that is opened again go to it after those typed before it was left', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server, logs: {} } } }, { at: '#/pane/w1:p1' });
  page.viewer.hold('POST /api/pane/input');

  await typesKeys(page, ['a', 'Enter'], 0);
  await leavesAndComesBack(page);
  await typesKeys(page, ['b'], 0);
  await page.viewer.release('POST /api/pane/input');

  assert.deepEqual(told(page), ['a', '\rb']);
});

test('A key lost once its terminal is left, none goes there as that is opened again, until its reader says that they have looked', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server, logs: {} } } }, { at: '#/pane/w1:p1' });
  losesNextKeys(page.viewer);
  await typesKeys(page, ['c', 'd'], 0);

  await page.press('logs', { in: '.herdr-tab-bar' });
  await page.passes(11_000);
  const elsewhere = terminal(page).says;
  await page.press('server', { in: '.herdr-tab-bar' });
  await typesKeys(page, ['r', 'm', 'Enter'], 0);
  const back = [told(page), terminal(page).says];
  await page.press('Type on');
  await typesKeys(page, ['l', 's', 'Enter'], 0);

  assert.deepEqual([elsewhere, back], ['', [['c'], areLost]]);
  assert.deepEqual([toldSince(page, 1), terminal(page).says], ['ls\r', '']);
});

// By that the viewer refuses the ones given up that come all the same, after those typed since
test('Each request with keys says where it stands among those of its pane, though its terminal is left meanwhile', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server, logs: {} } } }, { at: '#/pane/w1:p1' });

  await typesKeys(page, ['l', 's'], 0);
  await page.press('logs', { in: '.herdr-tab-bar' });
  await typesKeys(page, ['w'], 0);
  await page.press('server', { in: '.herdr-tab-bar' });
  await typesKeys(page, ['x'], 0);

  const orders = page.viewer.asked('POST /api/pane/input').map(({ body: { pane, typist, turn } }) => ({ pane, typist: String(typist), turn }));
  assert.deepEqual(orders.map(({ pane, turn }) => [pane, turn]), [['w1:p1', 1], ['w1:p1', 2], ['w1:p2', 1], ['w1:p1', 3]]);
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

  assert.deepEqual([away, back], [{ screen: '', says: 'The terminal could not load: the viewer is out of reach, or was updated since this page was opened.' }, { screen: '$ npm start', says: '' }]);
  assert.deepEqual(terminal(page), { screen: '$ tail -f', says: '' });
});

/** @param {Page} page */
const namesItsTab = async (page) => {
  await page.key('F2');
  await page.type('web');
};
// It comes with xterm.js, long after the press that opened it where the viewer is out of reach. What is typed at nothing before
// is lost, and the rest of a command is another command
for (const { how, meanwhile, cursor } of [
  { how: 'its reader waiting for it, has the cursor', meanwhile: async () => {}, cursor: 'Terminal input' },
  { how: 'a key under it pressed meanwhile, has the cursor', meanwhile: (/** @type {Page} */ page) => page.press('Esc'), cursor: 'Terminal input' },
  { how: 'its tab being named by then, leaves the cursor in the name', meanwhile: namesItsTab, cursor: 'Name of tab server' },
  { how: 'a command begun meanwhile, does not take the rest of it', meanwhile: (/** @type {Page} */ page) => typesKeys(page, ['c', 'd'], 0), cursor: undefined },
]) {
  test(`A terminal that comes once the viewer is back, ${how}`, async (t) => {
    const page = await openPage(t, { sessions: [checkout], herdr: { shop: { tests: { session: checkout }, server } } }, { at: `#/${checkout.id}` });
    await page.viewer.leaves();
    await page.press('server', { in: '.herdr-tab-bar' });

    await meanwhile(page);
    await page.viewer.comesBack();

    assert.deepEqual([terminal(page).screen, page.cursor()], ['$ npm start', cursor]);
  });
}

test('The terminal of the address, there before the viewer has told its list, stays as that comes', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: { server } } }, { at: '#/pane/w1:p1' });
  const streams = () => page.viewer.asked('GET /api/pane/stream').length;
  page.viewer.hold('GET /api/sessions');
  await page.reload();
  const [opened, before] = [terminal(page), streams()];

  await page.viewer.release('GET /api/sessions');

  assert.deepEqual(opened, { screen: '$ npm start', says: '' });
  assert.deepEqual([terminal(page), streams()], [opened, before]);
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

test('A terminal left is followed no more, its viewer back or not, a key of it lost or not', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server, logs: {} } } }, { at: '#/pane/w1:p1' });
  losesNextKeys(page.viewer);
  await page.key('l');
  await page.press('logs', { in: '.herdr-tab-bar' });
  await page.passes(11_000);
  const lost = page.viewer.streams().sort();
  await page.viewer.leaves({ isBehindProxy: true });
  await page.press('server', { in: '.herdr-tab-bar' });

  await page.viewer.comesBack();
  await page.passes(60_000);

  assert.deepEqual([lost, page.viewer.streams().sort()], Array(2).fill(['/api/feeds', '/api/pane/stream']));
});
