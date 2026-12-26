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

test('What a file imports and what imports it are listed over it, and one of them opens', async (t) => {
  const clock = '/home/ann/shop/src/clock.ts';
  const page = await openPage(t, { sessions: [limits], files: { ...files, [clock]: 'export const now = () => 0;\n' } }, { at: `#/${limits.id}` });
  page.viewer.answers('GET /api/links', { ok: true, imports: [{ line: 1, spec: './clock', path: clock }], importedBy: [] });
  await page.press('/home/ann/shop/src/limits.ts:2');

  await page.press('Links: what the file imports, and what imports it');
  await page.press('./clock');

  assert.deepEqual(page.viewer.asked('GET /api/links').map(({ query }) => query), [{ path: '/home/ann/shop/src/limits.ts', root: limits.cwd }]);
  assert.match(page.texts('.panel-body').join(), /now = \(\) => 0;/);
});

test('A name in a file edited is looked up by the language servers of the viewer, and its definition opens', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  await page.press('/home/ann/shop/src/limits.ts:2');
  await page.press('Edit the file here');
  const definition = { path: '/home/ann/shop/src/clock.ts', line: 1, column: 14, text: 'export const now = () => 0;' };
  page.viewer.answers('POST /api/names', { ok: true, root: limits.cwd, definitions: [definition] });

  await page.press('Go to definition (F12)');

  const asked = { name: 'export', path: '/home/ann/shop/src/limits.ts', line: 2, column: 1, intent: 'definition' };
  assert.deepEqual(page.viewer.asked('POST /api/names').map(({ body }) => body), [asked]);
  assert.deepEqual(page.texts('.panel-name'), ['clock.ts']);
});
