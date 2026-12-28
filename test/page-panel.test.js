import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, session } from '../test-support/memory-viewer.js';

/** A session whose answer names a file, and the file. */
const limits = session({ title: 'Raise the limits', cwd: '/home/ann/shop', minutesAgo: 200, said: [answer('See /home/ann/shop/src/limits.ts:2')] });
const files = { '/home/ann/shop/src/limits.ts': 'export const perMinute = 60;\nexport const perHour = 900;\n' };

test('A file an answer names opens in the side panel, and put away stands under the feed to open again, until it is closed', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  /** The file in the side panel, and those put away. */
  const where = () => [page.texts('.panel-name'), page.texts('.doc-card')];

  await page.press('/home/ann/shop/src/limits.ts:2');
  const [opened, shows] = [where(), page.texts('.panel-body').join()];
  await page.key('Escape');
  const putAway = where();
  await page.press('Open limits.ts');
  const again = where();
  await page.key('Escape');
  await page.press('Close limits.ts');

  assert.match(shows, /perMinute = 60;.*perHour = 900;/);
  assert.deepEqual([opened, putAway, again], [[['limits.ts'], []], [[], ['limits.ts']], [['limits.ts'], []]]);
  assert.deepEqual(where(), [[], []], 'closed for good');
});

test('A file shown in the side panel is pinned beside the session by its pin, which tells it unpinned there too', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  await page.press('/home/ann/shop/src/limits.ts:2');

  /** The files pinned beside the session, and whether the pin of the one shown stands pressed. */
  const pins = () => [page.texts('.pin-name'), page.texts('.panel-pin[aria-pressed="true"]').length === 1];
  await page.press('Pin the file limits.ts beside the session, in its outline');
  await page.press('To the desk');
  const pinned = pins();
  await page.press('Unpin limits.ts', { in: '.pins' });

  assert.deepEqual([pinned, pins()], [[['limits.ts'], true], [[], false]]);
});

test('Over a terminal a file in the side panel has no pin: there is no session to pin it beside', async (t) => {
  const page = await openPage(t, { sessions: [limits], herdr: { shop: { tests: { session: limits }, server: { folder: '/home/ann/shop' } } }, files: { '/home/ann/shop/README.md': 'A shop.' } }, { at: `#/${limits.id}` });
  /** The pin over the file, its files listed from over what the page shows. */
  const pin = async () => {
    await page.press("The project's files");
    await page.press('README.md');
    return page.texts('.panel-pin-slot').length;
  };
  const beside = await pin();

  await page.press('server', { in: '.herdr-tab-bar' });

  assert.deepEqual([beside, await pin()], [1, 0]);
});

test('A link in a document of the side panel opens there, the document a step back', async (t) => {
  const files = { '/home/ann/shop/README.md': 'See [the plan](PLAN.md)', '/home/ann/shop/PLAN.md': 'Freeze on Friday.' };
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  await page.press("The project's files");
  await page.press('README.md');

  await page.press('the plan');

  assert.deepEqual([page.texts('.panel-name'), page.texts('.panel-back')], [['PLAN.md'], ['← README.md']]);
});

test('A link in a markdown file being edited opens by Ctrl+click, the file a step back', async (t) => {
  const files = { '/home/ann/shop/README.md': 'See /home/ann/shop/PLAN.txt', '/home/ann/shop/PLAN.txt': 'Freeze on Friday.' };
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  await page.press("The project's files");
  await page.press('README.md');
  await page.press('Edit the file here');

  await page.follow('/home/ann/shop/PLAN.txt', { in: '.panel-body' });

  assert.deepEqual([page.texts('.panel-name'), page.texts('.panel-back')], [['PLAN.txt'], ['← README.md']]);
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
  await page.press("The project's files");
  const inProject = page.texts('.project-entry');
  await page.press('Search the project');
  await page.type('perh');
  /** The numbers of the lines found, each time. @type {string[][]} */
  const found = [];
  const note = async () => {
    await page.passes(1000);
    found.push(page.texts('.project-line'));
  };

  await note();
  for (const way of ['Match case', 'Whole words']) {
    await page.press(way);
    await note();
    await page.press(way);
  }
  await note();
  await page.press('/home/ann/shop/src/limits.ts:2', { in: '.project' });

  assert.deepEqual([inProject, found], [['src'], [['2'], [], [], ['2']]]);
  assert.match(page.texts('.panel-body').join(), /perMinute = 60;.*perHour = 900;/);
});

test("The changes of a session's branch open in the side panel, those of a file under its name, since another branch once it is chosen", async (t) => {
  const page = await openPage(t, { sessions: [limits] }, { at: `#/${limits.id}` });
  const base = { name: 'main', sha: '1a2b3c4d'.repeat(5), how: 'made-from' };
  const renamed = { path: 'src/limits.ts', oldPath: 'src/limit.ts', status: 'renamed', added: 1, removed: 0 };
  page.viewer.answers('GET /api/changes', { ok: true, root: limits.cwd, branch: 'limits', base, commits: [], files: [renamed], branches: ['main', 'next'] });
  page.viewer.answers('GET /api/changes/file', { ok: true, binary: false, rows: [{ kind: 'add', newNo: 2, text: 'perHour = 900' }] });

  await page.press("The branch's changes");
  await page.press('src/limit.ts → src/limits.ts');
  const files = page.texts('.changes-files').join();
  await page.choose('next', { of: 'Compare with' });

  assert.match(files, /perHour = 900/);
  const session = limits.id;
  assert.deepEqual(page.viewer.asked('GET /api/changes').map(({ query }) => query), [{ session }, { session, base: 'next' }]);
  const file = { base: base.sha, path: 'src/limits.ts', status: 'renamed', old: 'src/limit.ts' };
  assert.deepEqual(page.viewer.asked('GET /api/changes/file').map(({ query }) => query), [{ session, ...file }]);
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

test('A name no language server knows is searched for in the files, and what defines it opens', async (t) => {
  const path = '/home/ann/shop/src/limits.ts';
  const using = { [path]: '\nnow();\n', '/home/ann/shop/src/clock.ts': 'export const now = () => 0;\n' };
  const page = await openPage(t, { sessions: [limits], files: using }, { at: `#/${limits.id}` });
  await page.press(`${path}:2`);
  await page.press('Edit the file here');

  await page.press('Go to definition (F12)');

  assert.deepEqual(page.texts('.panel-name'), ['clock.ts']);
  // of the repository the file is in, which need not be the project
  assert.deepEqual(page.viewer.asked('GET /api/search').map(({ query }) => query.file), [path]);
});
