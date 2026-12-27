// Where the page goes by itself, and whom it leaves where they are: what its reader types next goes to what is shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { session } from '../test-support/memory-viewer.js';
import { checkout, icons } from '../test-support/sessions.js';

/** @typedef {Awaited<ReturnType<typeof openPage>>} Page */

const thread = session({ title: 'Asked in Codex', cwd: '/home/ann/shop', minutesAgo: 20, agent: 'codex' });
const aside = session({ title: 'Asked aside', cwd: '/home/ann/shop', minutesAgo: 10, agent: 'codex' });
const herdr = { shop: { tests: { session: checkout }, server: {}, codex: { session: thread, side: aside.id } }, site: { icons: { session: icons } } };
const knows = { sessions: [checkout, icons, thread, aside], herdr, files: { '/home/ann/blog/index.md': '' } };

/** The things pressed one after another. @param {readonly string[]} names @returns {(page: Page) => Promise<void>} */
const pressing = (names) => async (page) => {
  for (const name of names) await page.press(name);
};
/** A tab closed, one of a conversation. @param {Page} page */
const closeTab = pressing(['tests', 'Close this tab', 'Close']);

/** Codex is asked aside. @param {Page} page */
const asksAside = async (page) => {
  page.viewer.answers('POST /api/btw', { ok: true, side: aside.id });
  await page.type('/btw Which clock?');
  await page.key('Enter');
};

/** What the page goes to once it is there: what it is asked for with, from where, and the request that takes its time. */
const ahead = [
  {
    what: 'the shell of an agent told to quit',
    from: checkout,
    ask: pressing(['Show session details', 'Exit to the terminal', 'Press again to exit']),
    request: 'POST /api/herdr/exitSession',
  },
  {
    what: 'a new tab',
    from: checkout,
    ask: async (/** @type {Page} */ page) => {
      await page.key('Alt+T');
      await page.key('Enter');
    },
    request: 'POST /api/herdr/createTab',
  },
  { what: 'the copy of a tab', from: checkout, ask: pressing(['tests', 'Duplicate this tab']), request: 'POST /api/herdr/duplicateTab' },
  { what: 'the tab beside one closed', from: checkout, ask: closeTab, request: 'POST /api/herdr/closeTab' },
  {
    what: 'a new workspace',
    from: checkout,
    ask: async (/** @type {Page} */ page) => {
      await page.press('New workspace');
      await page.type('/home/ann/blog');
      await page.key('Enter');
    },
    request: 'POST /api/herdr/createWorkspace',
  },
  {
    what: 'a tab opened again',
    from: checkout,
    ask: async (/** @type {Page} */ page) => {
      await closeTab(page);
      await page.passes(1000);
      await pressing(["The tab's conversations, and the tabs closed", 'Restore: open the tab again in herdr, its latest conversation resumed — the others along'])(page);
    },
    request: 'POST /api/herdr/reopenSession',
  },
  { what: 'the side conversation that Codex answers a question in', from: thread, ask: (/** @type {Page} */ page) => asksAside(page), request: 'POST /api/btw' },
  {
    what: 'the thread of a side conversation archived',
    from: aside,
    ask: pressing(['Archive this side conversation, as Codex does: press again', 'Press again to archive it']),
    request: 'POST /api/side/archive',
  },
];
for (const { what, from, ask, request } of ahead) {
  test(`The page does not go to ${what} once its reader has opened another session`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${from.id}` });
    page.viewer.hold(request);
    await ask(page);
    await page.open(icons);
    await page.type('Larger, ');

    await page.viewer.release(request);
    await page.type('and in one colour');

    assert.deepEqual([page.address(), page.box().text], [`#/${icons.id}`, 'Larger, and in one colour']);
  });
}

test('The page stays with a reader who writes their next prompt while Codex opens the side conversation that it answers in', async (t) => {
  const page = await openPage(t, knows, { at: `#/${thread.id}` });
  page.viewer.hold('POST /api/btw');
  await asksAside(page);
  await page.type('Then ');

  await page.viewer.release('POST /api/btw');
  await page.type('commit');

  assert.deepEqual([page.address(), page.box().text], [`#/${thread.id}`, 'Then commit']);
});

test('The page stays with a reader who writes on, or slides the list in, while an agent told to quit does', async (t) => {
  const exit = pressing(['Show session details', 'Exit to the terminal', 'Press again to exit']);
  /** @param {import('../test-support/browser.js').Device} device @param {(page: Page) => Promise<void>} does */
  const after = async (device, does) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}`, device });
    page.viewer.hold('POST /api/herdr/exitSession');
    await exit(page);
    await does(page);
    await page.viewer.release('POST /api/herdr/exitSession');
    return [page.address(), page.drawer()];
  };

  const writing = await after('computer', async (page) => {
    await page.press('Prompt for Claude');
    await page.type('And then');
  });
  const choosing = await after('phone', (page) => page.press('Sessions'));

  assert.deepEqual([writing, choosing], [[`#/${checkout.id}`, undefined], [`#/${checkout.id}`, 'sessions']]);
});

/** A form that what the page goes to is asked for in: how it is opened, and the request it sends. */
const forms = [
  { what: 'a new tab', opened: 'New tab beside this one (Alt+T)', words: 'review', request: 'POST /api/herdr/createTab' },
  { what: 'a new workspace', opened: 'New workspace', words: '/home/ann/blog', request: 'POST /api/herdr/createWorkspace' },
];
for (const { what, opened, words, request } of forms) {
  test(`The page goes to ${what} though its reader has typed on in the form for it`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    page.viewer.hold(request);
    await page.press(opened);
    await page.type(words);
    await page.key('Enter');
    await page.type('fix');

    await page.viewer.release(request);

    assert.match(page.address(), /^#\/pane\//);
    assert.equal(page.cursor(), 'Terminal input');
  });

  test(`The page does not go to ${what} once the form for it is put away`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    page.viewer.hold(request);
    await page.press(opened);
    await page.type(words);
    await page.key('Enter');
    await page.key('Escape');

    await page.viewer.release(request);

    assert.equal(page.address(), `#/${checkout.id}`);
  });
}

/** What Claude Code goes on with in a tab, or begins there. */
const next = session({ title: 'Begun just now', cwd: '/home/ann/shop', minutesAgo: 0 });
const typing = (/** @type {readonly string[]} */ ...keys) => async (/** @type {Page} */ page) => {
  for (const key of keys) await page.key(key);
};

for (const { what, goes, to } of [
  { what: 'a tab goes on with', goes: (/** @type {Page} */ page) => page.viewer.tab('tests', { session: next, status: 'idle' }), to: next },
  { what: 'its reader has opened', goes: (/** @type {Page} */ page) => page.open(icons), to: icons },
]) {
  test(`A word begun before the box of the session ${what} can be written in is not ended there`, async (t) => {
    const page = await openPage(t, knows, { at: `#/${checkout.id}` });
    page.viewer.hold('GET /api/live');
    await goes(page);
    await typing('D')(page);

    await page.viewer.release('GET /api/live');

    assert.deepEqual([page.address(), page.cursor()], [`#/${to.id}`, undefined]);
  });
}

const [inSession, inTerminal] = /** @type {const} */ ([{ at: `#/${checkout.id}`, tab: 'tests' }, { at: '#/pane/w1:p2', tab: 'server' }]);

/** @type {readonly { what: string, where: { at: string, tab: string }, does: (page: Page) => Promise<void>, isBegun: boolean }[]} */
const before = [
  { what: 'nothing written in the session before', where: inSession, does: async () => undefined, isBegun: false },
  { what: '/clear sent in the session before', where: inSession, does: async (page) => { await page.type('/clear'); await page.key('Enter'); }, isBegun: false },
  { what: 'a prompt half written in the session before', where: inSession, does: (page) => page.type('Do not '), isBegun: true },
  { what: 'pictures attached in the session before', where: inSession, does: (page) => page.attach(['drawn.png']), isBegun: true },
  { what: 'pictures picked there that the browser reads yet', where: inSession, does: (page) => page.attach(['drawn.png'], { readFor: 60_000 }), isBegun: true },
  { what: 'nothing typed in its terminal', where: inTerminal, does: async () => undefined, isBegun: false },
  { what: 'a command run in its terminal', where: inTerminal, does: typing('C', 'Enter'), isBegun: false },
  { what: 'a line begun in its terminal', where: inTerminal, does: typing('C', 'Enter', 'D'), isBegun: true },
];
for (const { what, where, does, isBegun } of before) {
  test(`The session a tab goes on with ${isBegun ? 'leaves the cursor out of its box' : 'has the cursor in its box'}, ${what}`, async (t) => {
    const page = await openPage(t, knows, { at: where.at });
    await does(page);

    await page.viewer.tab(where.tab, { session: next, status: 'idle' });

    assert.deepEqual([page.address(), page.cursor()], [`#/${next.id}`, isBegun ? undefined : 'Prompt for Claude']);
  });
}
