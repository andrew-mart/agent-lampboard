import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opensAt } from '../test-support/clock.js';
import { openPage } from '../test-support/page.js';
import { answer, prompt, session } from '../test-support/memory-viewer.js';
import { checkout, icons } from '../test-support/sessions.js';

// What pages before left in a browser, word for word as it is stored. A page that looks for it under another key, or reads
// it another way, takes from everyone their settings, their drafts and the sessions they read out of reach

const herdr = { shop: { tests: { session: checkout } }, site: { icons: { session: icons, status: /** @type {const} */ ('done') } } };
const knows = { sessions: [checkout, icons], herdr, groups: { Work: ['shop'], Home: ['site'] } };

test('A page has the look, the widths and the lists its user left the one before with', async (t) => {
  const localStorage = {
    'viewer.theme': 'light',
    'viewer.sidebarCollapsed': 'yes',
    'viewer.sidebarWidth': '340',
    'viewer.outlineWidth': '260',
    'viewer.panelWidth': '700',
    'viewer.sessionOrder': 'activity',
    'viewer.folderFilter': '/home/ann/shop',
    'viewer.groupFilter': '{"kind":"only","group":"Work"}',
  };
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, kept: { localStorage } });

  const widths = ['--sidebar-width: 340px', '--outline-width: 260px', '--panel-width: 700px'];
  const looks = ['[data-theme="light"]', '.sidebar-collapsed', ...widths.map((width) => `[style*="${width}"]`)];
  assert.deepEqual(looks.filter((look) => page.texts(`${look} h1`).length === 0), [], 'left out');
  assert.deepEqual(page.texts('.herdr-order'), ['Latest first']);
  assert.deepEqual(page.texts('.lists-narrowed'), ['Work 1 hidden · 1 waiting', 'shop 1 hidden · 1 waiting']);
});

test('The list of every session is the one shown, with the options its user left the page before with', async (t) => {
  const localStorage = { 'viewer.sidebar': 'sessions', 'viewer.follow': 'on', 'viewer.sdk': 'shown', 'viewer.workspaces': 'grouped', 'viewer.closed': 'only' };
  const page = await openPage(t, knows, { kept: { localStorage } });

  await page.press('Options of the list');

  assert.deepEqual(page.texts('.sidebar-option input:checked + span'), ['Follow the active session', 'Show SDK sessions', 'Group by herdr workspace', 'Closed in herdr']);
});

test('A search the browser gives back as the page is loaded anew goes on', async (t) => {
  const page = await openPage(t, knows, { kept: { fields: { search: checkout.title } } });

  assert.deepEqual(page.list(), [checkout.title]);
});

test('What was begun on the page before goes on: the words in a box, what waits to be sent, the documents put away', async (t) => {
  const localStorage = {
    [`viewer.draft.${checkout.id}`]: 'half a prompt',
    [`viewer.outbox.${icons.id}`]: '[{"id":"mwan1c1s-jbqivm5n","text":"Run the tests","at":"2026-11-10T11:00:00.000Z"}]',
    'viewer.docs': '[{"key":"file:/home/ann/shop/a.md","kind":"file","name":"a.md","path":"/home/ann/shop/a.md","place":{"view":"document","scrollTop":0}}]',
    [`viewer.tables.${checkout.id}`]: 'wide',
    [`viewer.btw-answered.${checkout.id}`]: '[{"question":"Whose clock?","answer":"The one of the computer."}]',
  };
  const sessionStorage = { [`viewer.btw.${checkout.id}`]: '{"question":"Which clock?","answer":"The real one."}' };
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, kept: { localStorage, sessionStorage } });

  assert.equal(page.box().text, 'half a prompt');
  assert.deepEqual(page.viewer.asked('POST /api/send').map(({ body }) => [body.session, body.text]), [[icons.id, 'Run the tests']]);
  assert.deepEqual([page.texts('.doc-card'), page.texts('[data-session-tables="wide"] h1').length], [['a.md'], 1]);
  assert.match(page.texts('.side-answer').join(), /Which clock\?.*2\/2.*The real one\./);
});

// Before the viewer kept them, each browser did
test('The flags a browser kept itself go to the viewer, and stand beside the session', async (t) => {
  const flags = [{ id: 'a1', kind: 'answer', label: 'It waits for a real clock.', at: '2026-11-10T11:55:00.000Z' }];
  const localStorage = { [`viewer.bookmarks.${checkout.id}`]: JSON.stringify(flags) };
  const page = await openPage(t, knows, { at: `#/${checkout.id}`, kept: { localStorage } });
  const beside = () => page.texts('.outline-item.bookmark');
  const moved = beside();

  await page.reload();

  assert.deepEqual([moved, beside()], [['It waits for a real clock.'], ['It waits for a real clock.']]);
  assert.equal(page.viewer.asked('POST /api/bookmarks').length, 1, 'told anew by the next page');
});

test('What was done on the page before is known: the tabs opened last, the answers seen, the folders of new workspaces', async (t) => {
  const localStorage = {
    'viewer.recentTabs': `[{"kind":"session","id":"${icons.id}"},{"kind":"session","id":"${checkout.id}"}]`,
    'viewer.seenPanes': '[["w2:p1",2]]',
    'viewer.workspaceFolders': '["/home/ann/blog"]',
  };
  const page = await openPage(t, { ...knows, files: { '/home/ann/blog/index.md': '' } }, { at: `#/${checkout.id}`, kept: { localStorage } });

  await page.press('New workspace');
  const folders = page.texts('.herdr-new-folders button');
  const lamp = page.lamp(icons);
  await page.key('Ctrl+Tab');

  assert.deepEqual([folders, lamp, page.title()], [['/home/ann/blog', '/home/ann/shop', '/home/ann/site'], 'idle', icons.title]);
});

test('The side panel and the usage show as their user had them last: folders by date, lines wrapped, a meter folded', async (t) => {
  const localStorage = {
    'viewer.folderOrder': 'modified',
    'viewer.panelTree': 'hidden',
    'viewer.panelWrap': 'on',
    'viewer.panelBlame': 'on',
    'viewer.usageFolds': '{"flat":["7d"],"folded":["5h"]}',
  };
  const files = { '/home/ann/shop/limits.ts': 'export const perMinute = 60;\n' };
  const page = await openPage(t, { sessions: [checkout], files }, { at: `#/${checkout.id}`, kept: { localStorage } });
  page.viewer.answers('GET /api/usage', { fiveHour: { percent: 40, resetsAt: opensAt }, readAt: opensAt });
  await page.passes(60_000);

  await page.press("The project's files");
  const listed = page.texts('[aria-label="Listed by date modified, the latest first: list by name"]').length;
  await page.press('limits.ts');

  assert.deepEqual([listed, page.viewer.asked('GET /api/dir').at(0)?.query.order], [1, 'modified']);
  const ways = ['[aria-label="Show the files beside the file"]', '[title="Scroll long lines sideways"]', '[data-flat="7d"][data-folded="5h"]'];
  assert.deepEqual(ways.filter((way) => page.texts(way).length === 0), [], 'left out');
  assert.deepEqual(page.viewer.asked('GET /api/file/blame').map(({ query }) => query.path), ['/home/ann/shop/limits.ts']);
});

test('The list and the sessions saved on the page before are read out of reach of the viewer', async (t) => {
  const { said: _, ...listed } = checkout;
  const at = '2026-11-10T11:55:00.000Z';
  const entries = [{ uuid: 'a1', timestamp: at, ...prompt('Why is it flaky?') }, { uuid: 'a2', timestamp: at, ...answer('It waits for a real clock.') }];
  const mark = { lastActivity: Date.parse(at), savedAt: Date.parse(at) };
  const page = await openPage(t, {}, {
    at: `#/${checkout.id}`,
    isOutOfReach: true,
    kept: {
      databases: {
        'claude-code-webview': {
          list: {
            base: { sessions: [listed], version: 7, savedAt: Date.parse(at) },
            updates: { base: 7, version: 7, savedAt: Date.parse(at), sessions: [] },
          },
          feeds: { [checkout.id]: { entries, earlier: 0, token: '2', ...mark } },
          marks: { [checkout.id]: mark },
        },
      },
    },
  });

  assert.deepEqual([page.list(), page.title(), page.feed()], [[checkout.title], checkout.title, ['Why is it flaky?', 'It waits for a real clock.']]);
});

test('The home-screen app opens at the message the page before was at', async (t) => {
  const said = Array.from({ length: 9 }, (_, at) => ({ uuid: `q${at}`, ...prompt(`Question ${at}`) }));
  const questions = session({ title: 'Ask and ask', cwd: '/home/ann/shop', minutesAgo: 200, said });
  const localStorage = { 'viewer.readingPlace': `{"session":"${questions.id}","kind":"message","id":"q3","offset":0}` };

  const page = await openPage(t, { sessions: [questions] }, { at: `#/${questions.id}`, device: 'home-screen app', kept: { localStorage } });

  assert.deepEqual(page.inSight(), ['Question 3', 'Question 4', 'Question 5']);
});
