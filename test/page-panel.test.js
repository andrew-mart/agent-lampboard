import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, session } from '../test-support/memory-viewer.js';

/** A session whose answer names a file, and the file. */
const limits = session({ title: 'Raise the limits', cwd: '/home/ann/shop', minutesAgo: 200, said: [answer('See /home/ann/shop/src/limits.ts:2')] });
const files = { '/home/ann/shop/src/limits.ts': 'export const perMinute = 60;\nexport const perHour = 900;\n' };

test('A file an answer names opens in the side panel, and put away stands under the feed to open again', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  /** The file in the side panel, and those put away. */
  const where = () => [page.texts('.panel-name'), page.texts('.doc-card')];

  await page.press('/home/ann/shop/src/limits.ts:2');
  const [opened, shows] = [where(), page.texts('.panel-body').join()];
  await page.key('Escape');
  const putAway = where();
  await page.press('Open limits.ts');

  assert.match(shows, /perMinute = 60;.*perHour = 900;/);
  assert.deepEqual([opened, putAway, where()], [[['limits.ts'], []], [[], ['limits.ts']], [['limits.ts'], []]]);
});

test('A file shown in the side panel is pinned beside the session by its pin', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  await page.press('/home/ann/shop/src/limits.ts:2');

  await page.press('Pin the file limits.ts beside the session, in its outline');
  await page.press('To the desk');

  assert.deepEqual(page.texts('.pin-name'), ['limits.ts']);
});

test('Escape closes the choice of where to pin a file, and the next one puts the side panel away', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  await page.press('/home/ann/shop/src/limits.ts:2');
  await page.press('Pin the file limits.ts beside the session, in its outline');
  const shown = () => [page.texts('.panel-pin-choice').length, page.texts('.panel-name')];
  const choosing = shown();

  await page.key('Escape');
  const closed = shown();
  await page.key('Escape');

  assert.deepEqual([choosing, closed, shown()], [[1, ['limits.ts']], [0, ['limits.ts']], [0, []]]);
});

test('The project is searched from its files, open in the side panel, and a line found opens its file', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  const match = { path: '/home/ann/shop/src/limits.ts', line: 2, column: 14, text: 'export const perHour = 900;' };
  page.viewer.answers('GET /api/search', { ok: true, root: limits.cwd, matches: [match], more: false });

  await page.press("The project's files");
  const inProject = page.texts('.project-entry');
  await page.press('Search the project');
  await page.type('perHour');
  await page.passes(1000);
  await page.press('/home/ann/shop/src/limits.ts:2', { in: '.project' });

  assert.deepEqual(inProject, ['src']);
  assert.deepEqual(page.viewer.asked('GET /api/search').map(({ query }) => [query.root, query.q]), [[limits.cwd, 'perHour']]);
  assert.match(page.texts('.panel-body').join(), /perMinute = 60;.*perHour = 900;/);
});

test("The changes of a session's branch open in the side panel, those of a file under its name", async (t) => {
  const page = await openPage(t, { sessions: [limits] }, { at: `#/${limits.id}` });
  const base = { name: 'main', sha: '1a2b3c4d'.repeat(5), how: 'made-from' };
  const changed = [{ path: 'src/limits.ts', status: 'modified', added: 1, removed: 0 }];
  page.viewer.answers('GET /api/changes', { ok: true, root: limits.cwd, branch: 'limits', base, commits: [], files: changed, branches: ['main'] });
  page.viewer.answers('GET /api/changes/file', { ok: true, binary: false, rows: [{ kind: 'add', newNo: 2, text: 'perHour = 900' }] });

  await page.press("The branch's changes");
  await page.press('src/limits.ts');

  assert.match(page.texts('.changes-files').join(), /perHour = 900/);
  const asked = ['GET /api/changes', 'GET /api/changes/file'].flatMap(page.viewer.asked).map(({ query }) => [query.session, query.path]);
  assert.deepEqual(asked, [[limits.id, undefined], [limits.id, 'src/limits.ts']]);
});
