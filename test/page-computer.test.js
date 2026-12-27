import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from '../test-support/page.js';
import { answer, session } from '../test-support/memory-viewer.js';

// What the page has done on the computer of the viewer, opened in a browser there: the viewer has an editor and VS Code

const machine = { instance: '6f1c2a3b-0000-4000-8000-000000000001', port: 80, editor: true, vscode: true, separator: '/' };
const path = '/home/ann/shop/src/limits.ts';
const limits = session({ title: 'Raise the limits', cwd: '/home/ann/shop', minutesAgo: 200, said: [answer(`See ${path}:2`)] });
const files = { [path]: 'export const perMinute = 60;\nexport const perHour = 900;\n' };

/** @param {import('node:test').TestContext} t */
async function openedThere(t) {
  const page = await openPage(t, { sessions: [limits], files });
  page.viewer.answers('GET /api/machine', machine);
  await page.reload();
  await page.open(limits);
  /** What was told by a request, each time. @param {string} request */
  const told = (request) => page.viewer.asked(request).map(({ body }) => body);
  return { page, told };
}

/** @typedef {Awaited<ReturnType<typeof openPage>>} Page */
/** How the page comes to hear of the computer only later, and what has it hear then. @type {readonly { how: string, isGone: (page: Page) => Promise<void>, isBack: (page: Page) => Promise<void> }[]} */
const heardLater = [
  { how: 'Opened out of reach of the viewer', isGone: (page) => page.viewer.leaves(), isBack: (page) => page.viewer.comesBack() },
  { how: 'Its first request for that lost under way', isGone: async (page) => page.viewer.hold('GET /api/machine', { times: 1 }), isBack: (page) => page.passes(25_000) },
];
for (const { how, isGone, isBack } of heardLater) {
  test(`${how}, the page still learns what it can do on the computer, and how that parts a path`, async (t) => {
    const page = await openPage(t, { sessions: [limits], files, herdr: { shop: { limits: { session: limits } } } }, { at: `#/${limits.id}` });
    page.viewer.answers('GET /api/machine', { ...machine, separator: '\\', browse: ['D:\\dev'], sleep: 'Desk' });
    /** Those of the buttons for that which the page shows. */
    const offered = () => ["Open the session's folder in VS Code", "Open the session's folder in the computer's file manager", 'Put Desk to sleep…', 'Open a file or folder by its path'].filter((title) => page.texts(`[title="${title}"]`).length > 0);
    await isGone(page);
    await page.reload();
    const before = offered();

    await isBack(page);
    const after = offered();
    await page.press('New workspace');

    assert.deepEqual([before.length, after.length], [0, 4]);
    assert.equal(page.texts('[placeholder^="Folder: D:"]').length, 1);
  });
}

test('A file in the side panel opens in the editor of the computer at its line; one the editor does not open says why', async (t) => {
  const { page, told } = await openedThere(t);
  await page.press(`${path}:2`);

  page.viewer.answers('POST /api/open-in-editor', { ok: true });
  await page.press('Open in the editor at this line');
  const opened = page.texts('.panel-note');
  page.viewer.answers('POST /api/open-in-editor', { ok: false, error: 'not-a-file' });
  await page.press('Open in the editor at this line');
  const notThere = page.texts('.panel-note').join();
  // by a login in the place of the viewer
  page.viewer.answers('POST /api/open-in-editor', { error: 'login' });
  await page.press('Open in the editor at this line');

  assert.deepEqual(told('POST /api/open-in-editor'), Array(3).fill({ path, line: 2 }));
  assert.deepEqual(opened, []);
  assert.match(notThere, /The editor did not open it: the file is not there/);
  assert.match(page.texts('.panel-note').join(), /The viewer did not answer/);
});

test('The folder of a session, and a file in its own, show in the file manager of the computer', async (t) => {
  const { page, told } = await openedThere(t);

  await page.press("Open the session's folder in the computer's file manager");
  await page.press(`${path}:2`);
  await page.press("Show the file in its folder, in the computer's file manager");

  assert.deepEqual(told('POST /api/folder/open'), [{ folder: '/home/ann/shop' }, { path }]);
});

test('The folder of a session opens in the VS Code of the computer, or in the browser if that does not start', async (t) => {
  const { page, told } = await openedThere(t);
  const button = "Open the session's folder in VS Code";
  page.viewer.answers('POST /api/vscode/desktop', { ok: true }, { times: 1 });

  await page.press(button);
  const started = [...page.openedBeside()];
  await page.press(button);

  assert.deepEqual(told('POST /api/vscode/desktop'), Array(2).fill({ folder: '/home/ann/shop' }));
  assert.deepEqual([started, page.openedBeside()], [[], ['/vscode/?folder=%2Fhome%2Fann%2Fshop']]);
});

test('A meter pressed lists the processes that take the most of what it measures, or says that the viewer did not tell them', async (t) => {
  const page = await openPage(t, { herdr: { shop: { server: {} } } }, { at: '#/pane/w1:p1' });
  page.viewer.answers('GET /api/system', { cpu: 35, memory: { used: 8 * 2 ** 30, total: 32 * 2 ** 30 } });
  page.viewer.answers('GET /api/system/processes', undefined, { status: 500 });
  await page.passes(3000);

  await page.press('Processors: 35% busy');
  const untold = page.texts('.system-processes');
  await page.press('Processors: 35% busy');
  page.viewer.answers('GET /api/system/processes', { by: 'memory', processes: [{ pid: 7, name: 'node', cpu: 12, memory: 2 ** 30 }] });
  await page.press('Memory: 8.0 of 32.0 GB taken');

  assert.deepEqual(untold, ['The viewer did not tell its processes.']);
  assert.deepEqual(page.texts('.system-process-name'), ['node']);
  assert.deepEqual(page.viewer.asked('GET /api/system/processes').map(({ query }) => query), [{ by: 'cpu' }, { by: 'memory' }]);
});

test('A file opens by its path in the folders given for that, or says why it does not', async (t) => {
  const page = await openPage(t, { sessions: [limits], files });
  page.viewer.answers('GET /api/machine', { ...machine, browse: ['/home/ann'] });
  page.viewer.answers('GET /api/browse', { ok: false, error: 'not-found' }, { status: 404 });
  await page.reload();

  await page.press('Open a file or folder by its path');
  await page.type(path);
  await page.key('Enter');
  const refused = page.texts('.path-opener-told');
  page.viewer.answers('GET /api/browse', { ok: true, kind: 'file', path });
  await page.key('Enter');

  assert.deepEqual(refused, ['Nothing there: no file or folder.']);
  assert.deepEqual(page.viewer.asked('GET /api/browse').at(-1)?.query, { path, order: 'name' });
  assert.match(page.texts('.panel-body').join(), /perMinute = 60;/);
});

test('A folder opens by its path as a project of its own, its files listed as the viewer gives them', async (t) => {
  const page = await openPage(t, { sessions: [limits], files });
  page.viewer.answers('GET /api/machine', { ...machine, browse: ['/home/ann'] });
  page.viewer.answers('GET /api/browse', { ok: true, kind: 'folder', path: '/home/ann/shop/src', entries: [{ name: 'limits.ts', kind: 'file' }], more: false });
  await page.reload();

  await page.press('Open a file or folder by its path');
  await page.type('/home/ann/shop/src');
  await page.key('Enter');

  assert.deepEqual(page.texts('.panel-name'), ['Files']);
  assert.match(page.texts('.panel-body').join(), /limits\.ts/);
});

// The files of another computer (--computers) open here through the viewer there
const farther = '/srv/far/shop/src/limits.ts';
const farAway = session({ title: 'Raise the limits there', cwd: '/home/ann/shop', minutesAgo: 200, said: [answer(`See ${farther}:2`)] });

/** @param {import('node:test').TestContext} t @param {{ name: string, answers: boolean, browse: readonly string[] }} far - as it is now */
async function openedWithAnother(t, far) {
  const page = await openPage(t, { sessions: [farAway], files: { [farther]: files[path] } });
  page.viewer.answers('GET /api/machine', { ...machine, browse: [], computers: [{ name: far.name, folders: ['/srv/far'] }] });
  page.viewer.answers('GET /api/computers', [far]);
  await page.reload();
  return page;
}

test('A file on another computer opens in the side panel under the name of that computer, and nothing opens it on this one', async (t) => {
  const page = await openedWithAnother(t, { name: 'Big one', answers: true, browse: [] });
  await page.open(farAway);
  await page.press(`${farther}:2`);

  assert.match(page.texts('.panel-body').join(), /perMinute = 60;/);
  assert.deepEqual([page.texts('.panel-computer'), page.texts('.panel-away')], [['Big one'], []]);
  await assert.rejects(page.press('Open in the editor at this line'), /0 things to press/);
});

test('A computer that does not answer is told by its name over the file that did not come from it', async (t) => {
  const page = await openedWithAnother(t, { name: 'Big one', answers: false, browse: [] });
  await page.open(farAway);
  await page.press(`${farther}:2`);

  assert.match(page.texts('.panel-away').join(), /Big one does not answer/);
});

test('The folders another computer gives open by their paths, though the viewer has none of its own to give', async (t) => {
  const page = await openedWithAnother(t, { name: 'Big one', answers: true, browse: ['/srv/far'] });
  page.viewer.answers('GET /api/browse', { ok: true, kind: 'file', path: farther });

  await page.press('Open a file or folder by its path');
  await page.type(farther);
  await page.key('Enter');

  assert.match(page.texts('.panel-body').join(), /perMinute = 60;/);
});
