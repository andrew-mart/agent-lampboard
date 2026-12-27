import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opensAt } from '../test-support/clock.js';
import { answer, askedAtOnce, session } from '../test-support/memory-viewer.js';
import { openPage } from '../test-support/page.js';
import { checkout, icons } from '../test-support/sessions.js';

// What the page does as its viewer comes back into reach, and when a request is lost on its way to it

const release = { name: 'Release', folder: '/home/ann/shop', notes: ['Freeze on Friday'], pins: ['/home/ann/shop/CHANGELOG.md'] };

test('Opened out of reach of the viewer, a session has all the viewer keeps of it once the viewer is back', async (t) => {
  const knows = { sessions: [checkout], herdr: { shop: { tests: { session: checkout } } }, desks: [release] };
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.type('Then commit');
  await page.press('Set aside for later');
  await page.press('Bookmark this message', { in: '.msg.user' });
  const kept = () => ['.desk-label', '.note-row-name', '.pin-name', '.outline-item.bookmark', '.later-text'].map((shown) => page.texts(shown).join());
  await page.viewer.leaves();
  await page.reload();
  const away = kept();

  await page.viewer.comesBack();

  assert.deepEqual(away, ['', '', '', '', '']);
  assert.deepEqual(kept(), ['Release', 'Freeze on Friday', 'CHANGELOG.md', 'Why is it flaky?', 'Then commit']);
});

const herdr = { shop: { tests: { session: checkout } }, site: { icons: { session: icons } } };
const outOfReach = ['Offline · reading saved copies'];

/** @typedef {Awaited<ReturnType<typeof openPage>>} Page */
/**
 * What the page asks for all the while: what changes it, and how it shows before and after.
 * @type {{ what: string, request: string, change: (page: Page) => Promise<void>, shown: (page: Page) => unknown, before: unknown, after: unknown }[]}
 */
const askedFor = [
  {
    what: 'The list of the sessions',
    request: 'GET /api/sessions',
    change: (page) => page.viewer.writes(icons, answer('Drawn.')),
    shown: (page) => page.list(),
    before: [checkout.title, icons.title],
    after: [icons.title, checkout.title],
  },
  {
    what: "What herdr's agents do",
    request: 'GET /api/herdr',
    change: (page) => page.viewer.tab('tests', { status: 'working' }),
    shown: (page) => page.lamp(checkout),
    before: 'idle',
    after: 'working',
  },
  {
    what: "The account's usage",
    request: 'GET /api/usage',
    async change(page) {
      page.viewer.answers('GET /api/usage', { sevenDay: { percent: 12, resetsAt: opensAt + 3_600_000 }, readAt: opensAt });
      await page.passes(60_000);
    },
    shown: (page) => page.texts('.usage-meter:not(.usage-absent)'),
    before: [],
    after: ['7d 12%'],
  },
];

// A phone loses requests under way as its browser is put away: such a one neither ends nor fails
for (const { what, request, change, shown, before, after } of askedFor) {
  test(`${what} is asked for anew once a request for it, lost under way, has not been answered in a while`, async (t) => {
    const page = await openPage(t, { sessions: [checkout, icons], ...(request === 'GET /api/sessions' ? {} : { herdr }) });
    page.viewer.hold(request, { times: 1 });
    await change(page);
    const lost = shown(page);

    await page.passes(20_000);

    assert.deepEqual([lost, shown(page)], [before, after]);
  });
}

test('The background work of a session is asked for anew once a request for it is lost under way', async (t) => {
  const page = await openPage(t, { sessions: [checkout] }, { at: `#/${checkout.id}` });
  const task = { id: 'toolu_1', kind: 'agent', title: 'Look for the clock', startedAt: '2026-11-10T11:59:00.000Z', state: 'running' };
  page.viewer.answers('GET /api/tasks', [task]);
  page.viewer.hold('GET /api/tasks', { times: 1 });
  await page.passes(60_000);
  const lost = page.texts('.tasks-chip');

  await page.passes(20_000 + 60_000);

  assert.deepEqual([lost, page.texts('.tasks-chip')], [[], ['Look for the clock']]);
});

/** A page whose reader has what a command puts out in the background open under the feed. @param {import('node:test').TestContext} t */
async function readingOutput(t) {
  const page = await openPage(t, { sessions: [checkout], herdr });
  const task = { id: 'toolu_2', kind: 'shell', title: 'Start the shop', detail: 'npm start', startedAt: '2026-11-10T11:59:00.000Z', state: 'running', taskId: 'b2', hasOutput: true };
  page.viewer.answers('GET /api/tasks', [task]);
  page.viewer.answers('GET /api/tasks/output', { text: '.', from: 0, size: 1 });
  await page.open(checkout);
  await page.press('Start the shop', { in: '.tasks-bar' });
  return { page, openRow: () => page.press('Start the shop', { in: '.tasks-list' }) };
}

test('What a command puts out is read anew once a request for it is lost under way, and not taken for gone', async (t) => {
  const { page, openRow } = await readingOutput(t);
  page.viewer.hold('GET /api/tasks/output', { times: 1 });
  await openRow();

  await page.passes(20_000);

  assert.deepEqual([page.texts('.task-output'), page.texts('.task-note')], [['.'], []]);
});

const threeTabs = { shop: { tests: { session: checkout }, server: {}, logs: {} } };

test('A tab moved, its answer lost and the news of it, stands in its new place once herdr is looked at, and the bar is taken up again', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr: threeTabs }, { at: `#/${checkout.id}` });
  page.viewer.dropsStreams();
  page.viewer.hold('POST /api/herdr/moveTab', { times: 1 });
  await page.dragTab('tests', { after: 'server' });

  await page.passes(20_000);
  const moved = page.tabs();
  await page.dragTab('tests', { after: 'logs' });

  assert.deepEqual([moved, page.tabs()], [['server', 'tests', 'logs'], ['server', 'logs', 'tests']]);
});

const inHerdr = { sessions: [checkout, icons], herdr: threeTabs, desks: [release] };
const unheard = 'The viewer did not answer: it may be done all the same.';
/** Presses, one after another. @param {readonly string[]} names @returns {(page: Page) => Promise<void>} */
const presses = (...names) => async (page) => {
  for (const name of names) await page.press(name);
};
/** What is asked from the row of the workspace open, in the sidebar. @param {string} name @returns {(page: Page) => Promise<void>} */
const inItsRow = (name) => async (page) => {
  await page.press('shop', { in: '.herdr-workspaces' });
  await page.press(name);
};
const closeWorkspace = 'Close the workspace: what runs in its tabs stops';
const restore = 'Restore: open the tab again in herdr, its latest conversation resumed — the others along';
const quit = { session: undefined, agent: undefined, status: /** @type {const} */ ('unknown') };
/**
 * What is done in herdr or in a terminal, and where its reader is told what came of that.
 * @type {{ what: string, request: string, at?: string, act: (page: Page) => Promise<void>, told: string, says?: string }[]}
 */
const orders = [
  { what: 'The tab closed', request: 'POST /api/herdr/closeTab', act: presses('tests', 'Close this tab', 'Close'), told: '[role="alertdialog"] .failed' },
  { what: 'A copy of the tab', request: 'POST /api/herdr/duplicateTab', act: presses('tests', 'Duplicate this tab'), told: '.herdr-tab-failed' },
  { what: 'An icon for the tab', request: 'POST /api/herdr/renameTab', act: presses('tests', 'Icon of this tab', '🐞'), told: '.herdr-tab-failed' },
  { what: 'The lamps of the tab turned off', request: 'POST /api/herdr/setTabLamps', act: presses('tests', 'Turn its lamps off'), told: '.herdr-tab-failed' },
  {
    what: 'A new tab',
    request: 'POST /api/herdr/createTab',
    async act(page) {
      await page.key('Alt+T');
      await page.key('Enter');
    },
    told: '.herdr-tab-new-failed',
  },
  {
    what: 'A new workspace',
    request: 'POST /api/herdr/createWorkspace',
    async act(page) {
      await page.press('New workspace');
      await page.type('/home/ann/shop');
      await page.key('Enter');
    },
    told: '.herdr-new-error:not(:empty)',
  },
  {
    what: 'The workspace closed',
    request: 'POST /api/herdr/closeWorkspace',
    async act(page) {
      await inItsRow(closeWorkspace)(page);
      await page.press(closeWorkspace);
    },
    told: '.herdr-row-failed',
  },
  {
    what: 'The workspace put in a group',
    request: 'POST /api/herdr/groupWorkspace',
    async act(page) {
      await inItsRow('Put this workspace in a group')(page);
      await page.type('Work');
      await page.key('Enter');
    },
    told: '.herdr-row-failed',
  },
  {
    what: 'A tab closed opened again',
    request: 'POST /api/herdr/reopenSession',
    at: '#/pane/w1:p2',
    async act(page) {
      await page.viewer.tab('tests', quit);
      await page.press("The tab's conversations, and the tabs closed");
      await page.press(restore);
    },
    told: '.history-error',
  },
  { what: 'A session that does not run opened again', request: 'POST /api/herdr/reopenSession', at: `#/${icons.id}`, act: presses('Open in herdr'), told: '.composer-status' },
  {
    what: 'The session restarted',
    request: 'POST /api/herdr/restartSession',
    act: presses('Show session details', 'Restart the session', 'Press again to restart'),
    told: '.head-restart.failed',
    says: 'No answer — it may have restarted',
  },
  {
    what: 'The agent quit',
    request: 'POST /api/herdr/exitSession',
    act: presses('Show session details', 'Exit to the terminal', 'Press again to exit'),
    told: '.head-restart.failed',
    says: 'No answer — it may have quit',
  },
  {
    what: 'The conversation of a tab gone on with',
    request: 'POST /api/herdr/continueTab',
    at: '#/pane/w1:p1',
    async act(page) {
      await page.viewer.tab('tests', quit);
      await page.press('Continue');
    },
    told: '.continue-tab-failed',
  },
  {
    what: 'A rewind',
    request: 'POST /api/rewind',
    act: presses('Rewind to before this message', 'Restore conversation'),
    told: '.rewind-status',
    says: 'The viewer did not answer: the session may be rewound all the same. Look at its terminal before you try again.',
  },
  {
    what: 'A note saved to a file',
    request: 'POST /api/file/create',
    async act(page) {
      await presses('Freeze on Friday', 'Save the note to a file')(page);
      await page.key('Enter');
    },
    told: '.note-file-told',
    says: 'The viewer did not answer: the file may be there all the same.',
  },
];
for (const { what, request, at = `#/${checkout.id}`, act, told, says = unheard } of orders) {
  test(`${what}: that nothing is heard of it is told after a while, and that it may be done all the same`, async (t) => {
    const page = await openPage(t, inHerdr, { at });
    page.viewer.answers(request, { ok: true });
    page.viewer.hold(request);
    await act(page);
    const meanwhile = page.texts(told);
    // nor is anything else, the viewer being out of reach by then
    page.viewer.hold('GET /api/herdr');

    // a little more than that for the words told
    await page.passes(21_000);

    assert.deepEqual([page.viewer.asked(request).length, meanwhile.includes(says), page.texts(told)], [1, false, [says]]);
  });
}

test('A side conversation archived, its answer lost, is gone from its thread once herdr is looked at; one that is not can be archived still', async (t) => {
  const thread = session({ title: 'Move the clock out', cwd: '/home/ann/shop', minutesAgo: 5, agent: 'codex' });
  const aside = session({ title: 'Which clock?', cwd: '/home/ann/shop', minutesAgo: 4, agent: 'codex' });
  const page = await openPage(t, { sessions: [thread, aside], herdr: { shop: { move: { session: thread, side: aside.id } } } }, { at: `#/${aside.id}` });
  const archive = presses('Archive this side conversation, as Codex does: press again', 'Press again to archive it');
  const canArchive = () => page.texts('.head-side-archive').length;
  page.viewer.dropsStreams();
  page.viewer.answers('POST /api/side/archive', { ok: true }, { times: 1 });
  page.viewer.hold('POST /api/side/archive', { times: 2 });

  await archive(page);
  await page.passes(20_000);
  const notDone = canArchive();
  await archive(page);
  await page.passes(20_000);

  assert.deepEqual([notDone, canArchive()], [1, 0]);
});

test('What was on its way as the page was put away is asked for anew at once as it is come back to', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  page.viewer.hold('GET /api/sessions', { times: 1 });
  await page.viewer.writes(icons, answer('Drawn.'));
  await page.goesOutOfSight();
  await page.passes(5000);

  await page.comesIntoSight();

  assert.deepEqual([page.list(), page.texts('.offline-notice')], [[icons.title, checkout.title], []]);
});

test('A viewer that takes requests and answers none is out of reach after a while, and back with its first answer', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  page.viewer.hold('GET /api/sessions');
  await page.viewer.writes(icons, answer('Drawn.'));
  const waiting = page.texts('.offline-notice');

  await page.passes(20_000);
  const away = page.texts('.offline-notice');
  await page.viewer.release('GET /api/sessions');
  await page.passes(20_000);

  assert.deepEqual([waiting, away, page.texts('.offline-notice')], [[], outOfReach, []]);
  assert.deepEqual(page.list(), [icons.title, checkout.title]);
});

test('A page whose first request for the list is lost under way keeps up with the list all the same', async (t) => {
  const page = await openPage(t, { sessions: [checkout, icons] });
  page.viewer.hold('GET /api/sessions', { times: 1 });
  await page.reload();
  const saved = page.list();
  await page.viewer.writes(icons, answer('Drawn.'));

  await page.passes(20_000);

  assert.deepEqual([saved, page.list()], [[checkout.title, icons.title], [icons.title, checkout.title]]);
});

/** What a page with a session open asks for again and again. */
const askedAllTheWhile = [...askedAtOnce, 'GET /api/usage', 'GET /api/usage/agy', 'GET /api/usage/codex', 'GET /api/system', 'GET /api/branch', 'GET /api/tasks'];

test('Out of sight the page asks for nothing, nor for what a command puts out; as it is come back to it asks for all of it', async (t) => {
  const { page, openRow } = await readingOutput(t);
  await openRow();
  const requests = [...askedAllTheWhile, 'GET /api/live', 'GET /api/tasks/output'];
  const asked = () => requests.map((request) => page.viewer.asked(request).length);
  await page.goesOutOfSight();
  const before = asked();

  await page.passes(5 * 60_000);
  const meanwhile = asked();
  await page.comesIntoSight();

  assert.deepEqual(meanwhile, before);
  assert.deepEqual(asked().map((times, at) => times > (before[at] ?? 0)), requests.map(() => true));
});

// A browser opens few connections to one viewer, and a request that never ends has one of them
test('However long the viewer answers nothing, the page waits for one answer to each thing it asks all the while', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr }, { at: `#/${checkout.id}` });
  for (const request of askedAllTheWhile) page.viewer.hold(request);

  await page.passes(5 * 60_000);
  const meanwhile = page.viewer.waitedFor();
  // come back to, it asks anew, and waits no more for what it asked before
  await page.goesOutOfSight();
  await page.comesIntoSight();

  assert.deepEqual([meanwhile, page.viewer.waitedFor()], [askedAllTheWhile.toSorted(), askedAllTheWhile.toSorted()]);
});

// On a slow line a list of a thousand sessions takes minutes: given up on the way, all that had come of it would come once more
test('However slowly an answer comes, the page waits for it as long as more of it does, and does not take the viewer for gone', async (t) => {
  const page = await openPage(t, { sessions: [checkout], herdr }, { at: `#/${checkout.id}` });
  /** How often each thing was asked for in the two minutes its answers came slowly, and what the page said of the viewer. */
  const slowly = async (/** @type {string} */ request) => {
    const before = page.viewer.asked(request).length;
    page.viewer.isSlow([request]);
    for (let quarters = 0; quarters < 8; quarters += 1) {
      await page.passes(15_000);
      await page.viewer.sendsMore();
    }
    const seen = [page.viewer.asked(request).length - before, ...page.texts('.offline-notice')];
    await page.viewer.isFastAgain();
    return seen;
  };
  /** @type {Record<string, unknown>} */
  const seen = {};

  for (const request of askedAllTheWhile) seen[request] = await slowly(request);

  assert.deepEqual(seen, Object.fromEntries(askedAllTheWhile.map((request) => [request, [1]])));
});

/** What the page says of changes not saved. @param {Awaited<ReturnType<typeof openPage>>} page */
const unsaved = (page) => page.texts('.unsaved-notice');
const atDesk = { sessions: [checkout], desks: [release] };

test('What is changed out of reach of the viewer is said not to be saved yet, until all of it is', async (t) => {
  const page = await openPage(t, atDesk, { at: `#/${checkout.id}` });
  await page.press('Write a note');
  const inReach = unsaved(page);

  await page.viewer.leaves();
  await page.press('Unpin CHANGELOG.md');
  await page.press('Bookmark this message', { in: '.msg.user' });
  const away = unsaved(page);
  await page.viewer.comesBack();

  assert.deepEqual([inReach, away, unsaved(page)], [[], ['Not saved yet: the viewer does not answer'], []]);
});

test('A change the viewer refuses goes from the page, which says so, and why, until that is closed', async (t) => {
  const page = await openPage(t, atDesk, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/notes', undefined, { status: 413, times: 1 });

  await page.press('Write a note');
  const said = [unsaved(page), page.texts('.note-row-name')];
  await page.press('Unpin CHANGELOG.md');
  const saidStill = unsaved(page);
  await page.press('Close the notice');

  assert.deepEqual(said, [['Not saved: Refused'], ['Freeze on Friday']]);
  assert.deepEqual([saidStill, unsaved(page)], [['Not saved: Refused'], []]);
});

test('A path pinned out of reach of the viewer that has nothing there is said not to be, wherever its reader is by then, and waits no more', async (t) => {
  const page = await openPage(t, atDesk, { at: `#/${checkout.id}` });
  await page.viewer.leaves();
  await page.press('Pin a file or folder by its path');
  await page.type('todo.txt');
  await page.press('To this session');
  const pinned = page.texts('.pin-name');
  await page.press('Pin nothing');

  await page.viewer.comesBack();

  const said = unsaved(page);
  await page.press('Close the notice');

  assert.deepEqual([pinned, page.texts('.pin-name')], [['todo.txt', 'CHANGELOG.md'], ['CHANGELOG.md']]);
  assert.deepEqual([said, unsaved(page)], [['Not saved: Nothing there: no file or folder.'], []]);
});
