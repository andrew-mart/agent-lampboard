import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, session } from '../test-support/memory-viewer.js';
import { checkout, icons } from '../test-support/sessions.js';

const herdr = { shop: { tests: { session: checkout }, server: {}, logs: {} }, site: { icons: { session: icons } } };
const knows = { sessions: [checkout, icons], herdr, files: { '/home/ann/blog/index.md': '' } };

/** What the terminal open on the page shows. @param {Awaited<ReturnType<typeof openPage>>} page */
const screen = (page) => page.texts('.xterm-rows').join();

test('A tab with a shell in it opens as its terminal, with what its screen shows, as large as it is in herdr', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server: { screen: '$ npm start' } } } }, { at: '#/pane/w1:p1' });

  assert.equal(page.title(), 'shop · server');
  assert.deepEqual([screen(page), page.texts('.xterm-rows > div').length], ['$ npm start', 30]);
});

test('A session and a terminal gone between, again and again, each stand in the place of the other alone', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const shown = [];

  for (const tab of ['server', 'tests', 'server']) {
    await page.press(tab, { in: '.herdr-tab-bar' });
    shown.push([page.title(), page.parts()]);
  }

  const terminal = ['shop · server', ['terminal']];
  assert.deepEqual(shown, [terminal, [checkout.title, ['feed', 'box', 'outline']], terminal]);
  assert.equal(page.viewer.asked('POST /api/feeds/watch').length, 1, 'the feed of the session was asked for anew');
});

test('A terminal left, for another one or for a session, lets go of its stream and asks for nothing more', async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2' });
  const asked = () => page.viewer.asked('GET /api/branch').filter(({ query }) => query.pane === 'w1:p2').length;
  const streams = [page.viewer.streams()];

  await page.press('logs', { in: '.herdr-tab-bar' });
  streams.push(page.viewer.streams());
  const before = asked();
  await page.press('tests', { in: '.herdr-tab-bar' });
  streams.push(page.viewer.streams());
  await page.passes(120_000);

  const withTerminal = ['/api/feeds', '/api/pane/stream'];
  assert.deepEqual(streams, [withTerminal, withTerminal, ['/api/feeds']]);
  assert.equal(asked(), before);
});

test("The browser's tab is named by what is open, whatever becomes of the terminal and the session left", async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2' });
  await page.press('tests', { in: '.herdr-tab-bar' });

  await page.viewer.tab('server', { status: 'working' });
  const terminalLeft = page.texts('title');
  await page.open(icons);
  await page.viewer.isNamed(checkout, 'Stop the clock');
  // its feed goes on out of sight, and tells what it is called there
  await page.viewer.writes(checkout, { type: 'custom-title', customTitle: 'Stop the clock' });

  assert.deepEqual([terminalLeft, page.texts('title')], [[`${checkout.title} — Agent Lampboard`], [`${icons.title} — Agent Lampboard`]]);
});

test('Over a terminal stand its tab, its folder and branch, and that its agent works', async (t) => {
  /** @type {Record<string, import('../test-support/memory-herdr.js').TabKnown>} */
  const tabs = { tests: { session: checkout }, review: { agent: 'codex', status: 'working', folder: '/home/ann/shop/api' } };
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: tabs } }, { at: `#/${checkout.id}` });
  page.viewer.answers('GET /api/branch', { branch: 'fake-clock' });

  await page.press('review', { in: '.herdr-tab-bar' });
  const over = page.texts('.pane-head > .title, .pane-head .fact');
  const working = page.texts('.pane-head [data-status="working"]').length;

  assert.deepEqual([over, working], [['shop · review', 'api', 'fake-clock'], 1]);
  assert.ok(page.viewer.asked('GET /api/branch').some(({ query }) => query.pane === 'w1:p2'), 'another branch told');
});

test('What herdr tells of the session or the terminal open comes as soon as herdr is heard from', async (t) => {
  // one with nothing written yet: herdr alone knows its folder
  const started = session({ title: 'Just started', cwd: '/home/ann/shop/api', minutesAgo: 0 });
  const tabs = { tests: { session: checkout }, server: {}, api: { session: started } };
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: tabs } }, { at: `#/${started.id}` });
  const button = "Open the session's tab in herdr";
  const over = () => [page.texts('.fact-folder'), page.texts(`[aria-label="${button}"]`).length];
  page.viewer.hold('GET /api/herdr');

  await page.reload();
  const unheard = over();
  await page.viewer.release('GET /api/herdr');
  const heard = over();
  await page.press('server', { in: '.herdr-tab-bar' });
  page.viewer.hold('GET /api/herdr');
  await page.reload();
  // its name, and how many rows it has: as many as herdr has it, once that is known
  const terminal = () => [page.title(), page.texts('.xterm-rows > div').length];
  const unnamed = terminal();
  await page.viewer.release('GET /api/herdr');

  assert.deepEqual([unheard, heard], [[[], 0], [['api'], 1]]);
  assert.deepEqual([unnamed, terminal()], [['w1:p2', 40], ['shop · server', 30]]);
});

test('A tab named from the bar gives its new name to the terminal open in it', async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2' });

  await page.press('server', { in: '.herdr-tab-bar' });
  await page.press('Name this tab');
  await page.type('api');
  await page.key('Enter');

  assert.deepEqual([page.title(), page.tabs()], ['shop · api', ['tests', 'api', 'logs']]);
});

test('A tab named by F2 stands in the bar under its new name', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const before = page.tabs();

  await page.key('F2');
  await page.type('checkout');
  await page.key('Enter');

  assert.deepEqual([before, page.tabs()], [['tests', 'server', 'logs'], ['checkout', 'server', 'logs']]);
});

test('A tab closed leaves the bar, the page going on to the one beside it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('tests');
  await page.press('Close this tab');
  await page.press('Close');

  assert.deepEqual([page.tabs(), page.address()], [['server', 'logs'], '#/pane/w1:p2']);
});

test('A tab herdr does not close stays open, the page saying so', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/herdr/closeTab', { ok: false, error: 'failed' });
  await page.press('tests');
  await page.press('Close this tab');
  const looks = page.viewer.asked('GET /api/herdr').length;

  await page.press('Close');

  assert.match(page.texts('[role="alertdialog"]').join(), /herdr did not close the tab/);
  assert.deepEqual([page.tabs(), page.address()], [['tests', 'server', 'logs'], `#/${checkout.id}`]);
  assert.equal(page.viewer.asked('GET /api/herdr').length, looks, 'nothing changed in herdr, and it was looked at again');
});

test('A tab dragged along the bar goes to the place it is let go at', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.dragTab('tests', { after: 'logs' });

  assert.deepEqual(page.tabs(), ['server', 'logs', 'tests']);
});

test('A tab dragged onto another workspace goes there, the page following its terminal to the new id', async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2' });

  await page.dragTab('server', { ontoWorkspace: 'site' });

  assert.deepEqual([page.address(), page.title(), page.tabs()], ['#/pane/w2:p2', 'site · server', ['icons', 'server']]);
});

test('A tab opened by Alt+T stands beside the open one, Claude Code in it, and the page goes to it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.key('Alt+T');
  await page.type('review');
  await page.key('Enter');

  assert.deepEqual([page.tabs(), page.title(), screen(page)], [['tests', 'review', 'server', 'logs'], 'shop · review', '$ claude']);
});

test('Alt+T with another key held is left to the browser', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.key('Alt+Shift+T');
  const left = page.cursor();
  await page.key('Alt+T');

  assert.deepEqual([left, page.cursor()], ['Prompt for Claude', 'Name of the new tab']);
});

test('A tab opens in the folder chosen for it, and not in one that is not there', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.key('Alt+T');
  /** @param {string} folder @param {string} from — the name of the button that has the folder now */
  const openIn = async (folder, from) => {
    await page.press(from);
    await page.type(folder);
    await page.key('Enter');
  };

  await openIn('/home/ann/none', "Opens in the open tab's folder, /home/ann/shop: another from here");
  const refused = [page.texts('.herdr-tab-new-failed'), page.tabs().length];
  await openIn('/home/ann/blog', 'Opens in /home/ann/none');

  assert.deepEqual(refused, [['No folder /home/ann/none'], 3]);
  assert.deepEqual(page.texts('.pane-head .fact-folder'), ['blog']);
});

test('A tab duplicated has its copy beside it, and the page goes to the copy', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('tests');
  await page.press('Duplicate this tab');

  assert.deepEqual([page.tabs(), page.address()], [['tests', 'tests::1', 'server', 'logs'], '#/pane/w1:p4']);
});

test('An agent is restarted from the page once a second press confirms it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const asked = () => page.viewer.asked('POST /api/herdr/restartSession').map(({ body }) => body);

  await page.press('Show session details');
  await page.press('Restart the session');
  const pressedOnce = asked();
  await page.press('Press again to restart');

  assert.deepEqual([pressedOnce, asked()], [[], [{ session: checkout.id, variables: 'none', launcher: 'as-it-ran' }]]);
});

test('A session is restarted in the other launcher than the one it runs in, once that is told', async (t) => {
  const tabs = { tests: { session: checkout, isThroughGpt: false } };
  const page = await openPage(t, { sessions: [checkout], herdr: { shop: tabs } }, { at: `#/${checkout.id}` });
  await page.press('Show session details');
  const other = () => page.texts('.head-restart').filter((words) => words.startsWith('Restart in'));
  const before = other();

  await page.viewer.tab('tests', { isThroughGpt: true });

  assert.deepEqual([before, other()], [['Restart in Claude GPT'], ['Restart in Claude Code']]);
});

test('A tab with nothing running in it goes on with the conversation that ran there last', async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2' });
  // its agent gone with a restart of the computer, herdr bringing the tab back
  await page.viewer.tab('tests', { session: undefined, agent: undefined, status: 'unknown' });
  await page.press('tests', { in: '.herdr-tab-bar' });
  const terminal = page.title();

  await page.press('Claude Code resumes “Fix the flaky checkout test”, the conversation that ran here last');

  assert.deepEqual([terminal, page.address()], ['shop · tests', `#/${checkout.id}`]);
});

test('A terminal an agent was quit to offers to go on with its conversation as soon as the history tells it ended', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const offers = () => page.texts('.continue-tab');
  page.viewer.hold('GET /api/history');
  await page.press('Show session details');
  await page.press('Exit to the terminal');
  await page.press('Press again to exit');
  await page.passes(1000);
  const untold = [page.title(), offers()];

  await page.viewer.release('GET /api/history');

  assert.deepEqual([untold, offers()], [['shop · tests', []], ['Continue']]);
});

test('A terminal an agent was quit to offers to go on with its conversation once herdr tells that it is gone, the history having told it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  // done, and herdr tells the agent in its tab for some seconds yet
  page.viewer.answers('POST /api/herdr/exitSession', { ok: true });
  await page.press('Show session details');
  await page.press('Exit to the terminal');
  await page.press('Press again to exit');
  page.viewer.hold('GET /api/herdr');
  await page.viewer.tab('tests', { session: undefined, agent: undefined, status: 'unknown' });
  const untold = page.texts('.continue-tab');

  await page.viewer.release('GET /api/herdr');

  assert.deepEqual([untold, page.texts('.continue-tab')], [[], ['Continue']]);
});

test('An agent quit from the page, which herdr tells only later, has its feed again as its conversation goes on', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  // done, and herdr tells the agent in its tab for some seconds yet
  page.viewer.answers('POST /api/herdr/exitSession', { ok: true });
  await page.press('Show session details');
  await page.press('Exit to the terminal');
  await page.press('Press again to exit');
  const quit = page.address();
  await page.viewer.tab('tests', { session: undefined, agent: undefined, status: 'unknown' });

  await page.press('Continue');

  assert.deepEqual([quit, page.address()], ['#/pane/w1:p1', `#/${checkout.id}`]);
});

test('A tab closed opens again from the history, its conversation going on in it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('tests');
  await page.press('Close this tab');
  await page.press('Close');
  const closed = page.tabs();
  await page.passes(1000);

  await page.press("The tab's conversations, and the tabs closed");
  await page.press('Restore: open the tab again in herdr, its latest conversation resumed — the others along');

  assert.deepEqual([closed, page.tabs(), page.address()], [['server', 'logs'], ['server', 'logs', 'tests'], `#/${checkout.id}`]);
});

test('A tab herdr does not open again leaves the page where it is, on a phone the history too; one opened again shows, the history gone', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, device: 'phone' });
  const restore = () => page.press('Restore: open the tab again in herdr, its latest conversation resumed — the others along');
  await page.press('tests');
  await page.press('Close this tab');
  await page.press('Close');
  await page.passes(1000);
  await page.press("The tab's conversations, and the tabs closed");
  page.viewer.answers('POST /api/herdr/reopenSession', { ok: false, error: 'failed' }, { times: 1 });
  const seen = () => [page.address(), page.texts('.history-error').join(), page.texts('.history-restore').length];

  await restore();
  const refused = seen();
  await restore();

  assert.deepEqual(refused, ['#/pane/w1:p2', 'herdr did not open the tab.', 1]);
  assert.deepEqual(seen(), [`#/${checkout.id}`, '', 0]);
});

test('The open tabs are summed up in a table, what each ended with and the memory it takes, and one pressed there opens', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('GET /api/tabs/memory', { 'w1:t1': 512 * 2 ** 20, 'w2:t1': 256 * 2 ** 20 });

  await page.press('Sum up the open tabs');
  const rows = page.texts('.open-tabs-row');
  await page.press(icons.title, { in: '.open-tabs-table' });

  assert.deepEqual(rows, [
    'Fix the flaky checkout test shop · tests It waits for a real clock. /home/ann/shop 5m 512 MB',
    'Draw the icons anew site · icons Which size? /home/ann/site 1h 256 MB',
    'server shop /home/ann',
    'logs shop /home/ann',
  ]);
  assert.deepEqual([page.title(), page.texts('.open-tabs-table')], [icons.title, []]);
});

test('The table of the open tabs follows herdr while it is open: a tab whose agent has quit goes to those without one', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Sum up the open tabs');
  const groups = () => page.texts('.open-tabs-group').map((group) => [group.split(' ', 3).join(' '), group.includes('icons')]);
  const before = groups();

  await page.viewer.tab('icons', { session: undefined, agent: undefined, status: 'unknown' });

  assert.deepEqual([before, groups()], [[['In use 2', true], ['No agent 2', false]], [['In use 1', false], ['No agent 3', true]]]);
});

test('The table of the open tabs tells how long ago a session was active as the list does, while it is open', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.press('Sum up the open tabs');
  const active = () => page.texts('.open-tabs-active').filter((ago) => ago !== '');
  const before = active();

  await page.viewer.writes(icons, answer('Drawn.'));

  assert.deepEqual([before, active()], [['5m', '1h'], ['now', '5m']]);
});

test('The button over a session, and over a terminal, takes herdr to its tab', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press("Open the session's tab in herdr");
  await page.press('server', { in: '.herdr-tab-bar' });
  await page.press('Open the tab in herdr');

  assert.deepEqual(page.viewer.asked('POST /api/herdr/focusTab').map(({ body }) => body), [{ tab: 'w1:t1' }, { tab: 'w1:t2' }]);
});

// Of two answers on their way the older may come last, and take the place of the newer
test('The history is asked for once at a time, whatever has the page ask for it', async (t) => {
  const next = session({ title: 'Test the clock', cwd: '/home/ann/shop', minutesAgo: 1, said: [answer('It stands.')] });
  const page = await openPage(t, { ...knows, sessions: [...knows.sessions, next] }, { at: `#/${checkout.id}` });
  page.viewer.hold('GET /api/history');
  await page.viewer.tab('icons', { session: undefined, status: 'unknown' });

  // the page goes on with it, and has it told that the one before ran there
  await page.viewer.tab('tests', { session: next });
  const asked = page.viewer.waitedFor().filter((request) => request === 'GET /api/history');
  await page.viewer.release('GET /api/history');

  assert.deepEqual([asked.length, page.title(), page.texts('.tab-earlier-title')], [1, next.title, [checkout.title]]);
});

test('The history in the side panel follows the tabs as they close and as another is opened; a conversation chosen there opens', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  const history = () => page.texts('.history-heading, .history-conversation .herdr-tab-title');

  await page.press("The tab's conversations, and the tabs closed");
  const opened = history();
  await page.viewer.tab('icons', { session: undefined, agent: undefined, status: 'unknown' });
  const closed = history();
  const others = [];
  for (const tab of ['server', 'tests']) {
    await page.press(tab, { in: '.herdr-tab-bar' });
    others.push(history());
  }
  await page.press(icons.title, { in: '.history' });

  const [ofTests, ofClosed] = [['This tab', checkout.title], ['Closed tabs', icons.title]];
  assert.deepEqual([opened, closed, others], [ofTests, [...ofTests, ...ofClosed], [ofClosed, [...ofTests, ...ofClosed]]]);
  assert.equal(page.title(), icons.title);
});

test('How long ago something was goes on with the minutes, nothing else changing: in the table, the history, the link to the conversation before', async (t) => {
  const stock = session({ title: 'Count the stock', cwd: '/home/ann/site', minutesAgo: 10 });
  const page = await openPage(t, { sessions: [checkout, stock], herdr: { shop: { tests: { session: checkout } }, site: { stock: { session: stock } } } }, { at: `#/${checkout.id}` });
  await page.viewer.tab('tests', { session: session({ title: 'After /clear', cwd: '/home/ann/shop', minutesAgo: 0 }), status: 'idle' });
  await page.press("The tab's conversations, and the tabs closed");
  await page.press('Sum up the open tabs');
  const told = () => ['.open-tabs-active', '.history-ago', '.tab-earlier-ago'].map((where) => page.texts(where).join(''));
  const before = told();

  await page.passes(60_000);

  assert.deepEqual([before, told()], [['10m', '5m', '5m'], ['11m', '6m', '6m']]);
});

for (const { where, known, times } of [
  { where: 'Where herdr is', known: { sessions: [checkout], herdr }, times: 1 },
  { where: 'Without herdr', known: { sessions: [checkout] }, times: 0 },
]) {
  test(`${where} the history of the tabs and the table of those open are ${times === 0 ? 'not ' : ''}offered`, async (t) => {
    const page = await openPage(t, known, { at: `#/${checkout.id}` });

    // the style sheet shows the button of the history by the mark on the root alone
    assert.deepEqual([page.texts(':root[data-herdr] .head-history').length, page.texts('.open-tabs-open').length], [times, times]);
  });
}

test('Ctrl+Tab goes back to a terminal as to a session', async (t) => {
  const page = await openPage(t, knows, { at: '#/pane/w1:p2' });
  await page.open(checkout);

  await page.key('Ctrl+Tab');

  assert.equal(page.address(), '#/pane/w1:p2');
});

test('Ctrl+Tab goes back to the tab opened before, though the page was loaded anew since', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  await page.open(icons);
  const titles = [page.title()];

  await page.key('Ctrl+Tab');
  titles.push(page.title());
  await page.reload();
  await page.key('Ctrl+Tab');

  assert.deepEqual([...titles, page.title()], [icons.title, checkout.title, icons.title]);
});

test('An agent quit from the page leaves its tab at the shell, and the page goes on to it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('Show session details');
  await page.press('Exit to the terminal');
  await page.press('Press again to exit');

  assert.deepEqual([page.address(), page.title(), page.tabs()], ['#/pane/w1:p1', 'shop · tests', ['tests', 'server', 'logs']]);
  assert.deepEqual(page.viewer.asked('POST /api/herdr/exitSession').map(({ body }) => body), [{ session: checkout.id }]);
});

test('The folders worked in lately are offered for a new workspace, the one opened last first, those gone left out', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });
  page.viewer.answers('POST /api/folders/existing', { existing: ['/home/ann/blog', '/home/ann/shop'] });

  await page.press('New workspace');
  const offered = page.texts('.herdr-new-folders button');
  await page.type('/home/ann/blog');
  await page.key('Enter');
  await page.press('New workspace');

  assert.deepEqual([offered, page.texts('.herdr-new-folders button')], [['/home/ann/shop'], ['/home/ann/blog', '/home/ann/shop']]);
});

test('A workspace opened from the sidebar stands among the others, and the page goes to it', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('New workspace');
  await page.type('/home/ann/blog');
  await page.key('Enter');

  assert.deepEqual([page.texts('.herdr-name'), page.title(), screen(page)], [['shop', 'site', 'blog'], 'blog · 1', '$ claude']);
  assert.deepEqual(page.texts('.pane-head .fact-folder'), ['blog']);
});

test('A workspace in a folder that is not there opens once its user has the folder made', async (t) => {
  const page = await openPage(t, knows, { at: `#/${checkout.id}` });

  await page.press('New workspace');
  await page.type('/home/ann/ideas');
  await page.key('Enter');
  const refused = [page.texts('.herdr-new-error'), page.texts('.herdr-name')];
  await page.press('Create the folder');

  assert.deepEqual(refused, [['There is no such folder.'], ['shop', 'site']]);
  assert.deepEqual([page.texts('.herdr-name'), page.title()], [['shop', 'site', 'ideas'], 'ideas · 1']);
});
