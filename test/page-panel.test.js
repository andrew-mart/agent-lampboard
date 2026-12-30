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

test('The address over code quoted in an answer opens the file at the line where that code is, and tells of the other line', async (t) => {
  const quoting = session({ title: 'Raise the limits', cwd: '/home/ann/shop', minutesAgo: 200, said: [answer('### /home/ann/shop/src/limits.ts:12\n```ts\n12  export const perHour = 900;\n```')] });
  const page = await openPage(t, { sessions: [quoting], files }, { at: `#/${quoting.id}` });
  page.viewer.hold('GET /api/file');

  await page.press('/home/ann/shop/src/limits.ts:12');
  const waiting = page.texts('.panel-body');
  await page.viewer.release('GET /api/file');

  assert.deepEqual([waiting, page.texts('.panel-line'), page.viewer.asked('GET /api/file').length], [['Loading…'], ['line 2'], 1]);
  assert.match(page.texts('.panel-note').join(), /from line 12 is at line 2 /);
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

/** A review with a link to code, open in the side panel. @param {import('node:test').TestContext} t @param {import('../test-support/browser.js').Device} [device] */
async function reviewOpen(t, device = 'computer') {
  const files = { '/home/ann/shop/REVIEW.md': 'See [the limits](src/limits.ts)', '/home/ann/shop/src/limits.ts': 'export const perMinute = 60;\n' };
  const told = session({ title: 'Review the limits', cwd: '/home/ann/shop', minutesAgo: 200, said: [answer('It is in /home/ann/shop/REVIEW.md')] });
  const page = await openPage(t, { sessions: [told], files }, { at: `#/${told.id}`, device });
  await page.press('/home/ann/shop/REVIEW.md');
  /** What the side panel shows, and the documents put away under the feed. */
  const where = () => [page.texts('.panel-name'), page.texts('.doc-card')];
  return { page, where };
}

test('Escape puts away the code opened from a document, the document showing again, and the next one puts that away', async (t) => {
  const { page, where } = await reviewOpen(t);
  await page.press('the limits');
  const states = [where()];

  for (const _escape of [1, 2]) {
    await page.key('Escape');
    states.push(where());
  }

  assert.deepEqual(states, [
    [['limits.ts'], []],
    [['REVIEW.md'], ['limits.ts']],
    [[], ['REVIEW.md', 'limits.ts']],
  ]);
});

test('A document and the code opened from it, side by side, have no card under the feed, and stand so in a page opened anew', async (t) => {
  const { page, where } = await reviewOpen(t);
  await page.press('the limits');
  await page.press('Show the document beside it');
  const paired = where();
  await page.reload();
  await page.press('Open REVIEW.md');
  await page.press('the limits');

  assert.deepEqual([paired, where()], [[['limits.ts', 'REVIEW.md'], []], [['limits.ts', 'REVIEW.md'], []]]);
});

test('On a phone what a link in a document opened is pulled off it, the document there under it', async (t) => {
  const { page, where } = await reviewOpen(t, 'phone');
  await page.press('the limits');

  await page.pullDown();
  const once = where();
  await page.pullDown();

  assert.deepEqual([once, where()], [[['REVIEW.md'], ['limits.ts']], [[], ['REVIEW.md', 'limits.ts']]]);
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

test("What a session's branch changed opens in the side panel: its files, and what was changed in one of them, ticked as viewed; counted another way once that is chosen", async (t) => {
  const page = await openPage(t, { sessions: [limits] }, { at: `#/${limits.id}` });
  const [start, from, to] = ['1a2b3c4d', '2b3c4d5e', '3c4d5e6f'].map((part) => part.repeat(5));
  const mark = 'x'.repeat(22);
  const renamed = { path: 'src/limits.ts', oldPath: 'src/limit.ts', status: 'renamed', added: 1, removed: 1, mark, edits: [{ path: 'src/limits.ts', oldPath: 'src/limit.ts', from, to, isSubmodule: false }] };
  const made = { how: 'made-from', sha: start };
  page.viewer.answers('GET /api/changes', {
    ok: true, root: limits.cwd, branch: 'limits', isCheckedOut: true, mode: 'own', starts: [{ ...made, branch: 'limits', parent: 'main' }], since: 'limits', base: { ...made, name: 'main' },
    commits: [], files: [renamed], branches: ['limits', 'main'], viewed: [],
  });
  page.viewer.answers('GET /api/changes/versions', { ok: true, before: 'perHour = 60;\n', after: 'perHour = 900;\n', isNow: true });

  await page.press("The branch's changes");
  await page.press('src/limit.ts → src/limits.ts');
  const compared = page.texts('.change-host .cm-changedLine');
  await page.press('Viewed');
  await page.press('What is compared');
  await page.choose('net', { of: 'Changes to show' });

  const session = limits.id;
  assert.deepEqual(compared, ['perHour = 60;', 'perHour = 900;']);
  assert.deepEqual(page.viewer.asked('GET /api/changes').map(({ query }) => query), [{ session, mode: 'own' }, { session, mode: 'net' }]);
  assert.deepEqual(page.viewer.asked('GET /api/changes/versions').map(({ query }) => query), [{ session, mode: 'own', path: 'src/limits.ts', from, to }]);
  assert.deepEqual(page.viewer.asked('POST /api/changes/viewed').map(({ body }) => body), [{ marks: [mark], viewed: true }]);
});

test("A review is put away as a window is: it stands under the feed by the branch's name, and opens from there at the file it was left at, on a page opened anew too", async (t) => {
  const page = await openPage(t, { sessions: [limits] }, { at: `#/${limits.id}` });
  const [start, from, to] = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
  const changed = (/** @type {string} */ path) => ({ path, status: 'modified', added: 1, removed: 1, mark: path.padEnd(22, 'x'), edits: [{ path, oldPath: path, from, to, isSubmodule: false }] });
  page.viewer.answers('GET /api/changes', { ok: true, root: limits.cwd, branch: 'feat/limits', isCheckedOut: true, mode: 'own', starts: [], base: { name: 'main', sha: start, how: 'made-from' }, commits: [], files: [changed('src/clock.ts'), changed('src/rate.ts')], branches: [], viewed: [] });
  page.viewer.answers('GET /api/changes/versions', { ok: true, before: 'perHour = 60;\n', after: 'perHour = 900;\n', isNow: true });
  /** What the side panel shows, whether over the whole window, and what is put away under the feed. */
  const where = () => ({ panel: page.texts('.panel-name'), isWhole: page.texts('.file-panel.whole').length === 1, cards: page.texts('.doc-card') });

  await page.press("The branch's changes");
  await page.press('src/rate.ts');
  await page.press('Take the whole window');
  await page.press('Put away: kept under the feed, to open again');
  const away = where();
  await page.reload();
  const anew = where();
  await page.press('Open feat/limits');
  const opened = where();
  await page.press('Close');

  const put = { panel: [], isWhole: false, cards: ['feat/limits'] };
  assert.deepEqual({ away, anew, opened, closed: where() }, { away: put, anew: put, opened: { panel: ['rate.ts'], isWhole: true, cards: [] }, closed: { ...put, cards: [] } });
});

test('A review put away as the branch is being read is read on, and asked for once: its card says so, and then has the name of the branch, on a page opened anew too', async (t) => {
  const page = await openPage(t, { sessions: [limits] }, { at: `#/${limits.id}` });
  page.viewer.answers('GET /api/changes', { ok: true, root: limits.cwd, branch: 'feat/limits', isCheckedOut: true, mode: 'own', starts: [], base: { name: 'main', sha: 'a'.repeat(40), how: 'made-from' }, commits: [], files: [], branches: [], viewed: [] });
  page.viewer.hold('GET /api/changes');
  const cards = () => page.texts('.doc-card');
  const putAway = () => page.press('Put away (Esc): kept under the feed, to open again');

  await page.press("The branch's changes");
  await putAway();
  const reading = cards();
  await page.press('Open Branch changes');
  await putAway();
  const asked = page.viewer.asked('GET /api/changes').length;
  await page.viewer.release('GET /api/changes');
  const read = cards();
  await page.reload();

  assert.deepEqual({ reading, asked, read, anew: cards() }, { reading: ['Reading the branch…'], asked: 1, read: ['feat/limits'], anew: ['feat/limits'] });
});

test('The branches that a session works on, whichever folder it runs in, stand beside it, and the review is of the one it worked on last, or of the one pressed', async (t) => {
  const another = { ...limits, id: 'b1c2a10b-1111-4222-8333-000000000002', title: 'Another' };
  const page = await openPage(t, { sessions: [limits, another] });
  const tree = (/** @type {string} */ branch) => ({ folder: `/home/ann/shop-${branch}`, branch, repository: 'shop', isOwn: false });
  page.viewer.answers('GET /api/work-trees', { trees: [tree('fix'), tree('old'), { ...tree('main'), folder: limits.cwd, isOwn: true }] });
  const [from, to, mark] = ['b'.repeat(40), 'c'.repeat(40), 'x'.repeat(22)];
  const file = { path: 'rate.ts', status: 'modified', added: 1, removed: 0, mark, edits: [{ path: 'rate.ts', oldPath: 'rate.ts', from, to, isSubmodule: false }] };
  page.viewer.answers('GET /api/changes', { ok: true, root: '/home/ann/shop-fix', isCheckedOut: true, mode: 'own', starts: [], base: { name: 'main', sha: 'a'.repeat(40), how: 'made-from' }, commits: [], files: [file], branches: [], viewed: [] });
  await page.open(limits);
  const branches = page.texts('.work-tree-branch');
  // by this the styles show the button over a session whose own folder has no branch
  const isWorkingElsewhere = page.texts('.session-head.works-elsewhere').length === 1;
  await page.press("The branch's changes");
  await page.press('What old changed — shop, /home/ann/shop-old');
  await page.press('Viewed: rate.ts');
  // where the other one works is not known yet
  page.viewer.hold('GET /api/work-trees');
  await page.open(another);

  assert.deepEqual({ branches, isWorkingElsewhere, ofAnother: page.texts('.work-tree-branch') }, { branches: ['fix', 'old', 'main'], isWorkingElsewhere: true, ofAnother: [] });
  assert.deepEqual(page.viewer.asked('GET /api/changes').map(({ query }) => query), [{ folder: '/home/ann/shop-fix', mode: 'own' }, { folder: '/home/ann/shop-old', mode: 'own' }]);
  assert.deepEqual(page.viewer.asked('POST /api/changes/viewed').map(({ body }) => body), [{ folder: '/home/ann/shop-old', marks: [mark], viewed: true }]);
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

test('The page closed, its user is asked as long as a file has words not saved: in the editor, put away, or on their way to the viewer', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  /** Whether its user is asked, the page being closed now, each time. @type {Record<string, boolean>} */
  const isAsked = {};
  const edit = () => page.press('Edit the file here');
  const putAway = () => page.press('Put away (Esc): kept under the feed, to open again');

  await page.press('/home/ann/shop/src/limits.ts:2');
  await edit();
  isAsked.opened = await page.isAskedBeforeClosing();
  await page.press('export const perMinute = 60;', { in: '.panel-body' });
  await page.type('// ');
  isAsked.typed = await page.isAskedBeforeClosing();
  await putAway();
  isAsked.putAway = await page.isAskedBeforeClosing();
  await page.press('Open limits.ts');
  await edit();
  page.viewer.hold('POST /api/file/save');
  await page.press('Save');
  await putAway();
  isAsked.onTheirWay = await page.isAskedBeforeClosing();
  await page.viewer.release('POST /api/file/save');
  isAsked.saved = await page.isAskedBeforeClosing();

  assert.deepEqual(isAsked, { opened: false, typed: true, putAway: true, onTheirWay: true, saved: false });
});

test('Asked before the page is closed, and staying, its user is told which files are not saved, until they are or say the same again', async (t) => {
  const clock = '/home/ann/shop/src/clock.ts';
  const page = await openPage(t, { sessions: [limits], files: { ...files, [clock]: 'export const now = 0;' } }, { at: `#/${limits.id}` });
  await page.press("The project's files");
  await page.press('src');
  /** Whatever is not saved, by the word of the page, each time. @type {string[][]} */
  const said = [];
  const note = () => void said.push(page.texts('.unsaved-notice'));
  for (const [name, line] of [['limits.ts', 'export const perMinute = 60;'], ['clock.ts', 'export const now = 0;']]) {
    await page.press(name ?? '', { in: '.panel-side, .panel-body' });
    await page.press('Edit the file here');
    await page.press(line ?? '', { in: '.panel-main' });
    await page.type('// ');
  }
  note();

  await page.isAskedBeforeClosing();
  note();
  await page.press('Undo', { in: '.code-edit' });
  await page.passes(1000);
  note();
  await page.press('limits.ts', { in: '.panel-side' });
  await page.press('Edit the file here');
  await page.press('Save');
  note();

  assert.deepEqual(said, [[], ['Not saved yet: limits.ts, clock.ts'], ['Not saved yet: limits.ts'], []]);
});

test('A file put away as it is being saved, and refused then, is said not to be saved, until it is', async (t) => {
  const page = await openPage(t, { sessions: [limits], files }, { at: `#/${limits.id}` });
  await page.press('/home/ann/shop/src/limits.ts:2');
  await page.press('Edit the file here');
  await page.press('export const perMinute = 60;', { in: '.panel-body' });
  await page.type('// ');
  page.viewer.answers('POST /api/file/save', { ok: false, error: 'read-only' }, { status: 403, times: 1 });
  page.viewer.hold('POST /api/file/save');
  await page.press('Save');
  await page.press('Put away (Esc): kept under the feed, to open again');
  const onItsWay = page.texts('.unsaved-notice');

  await page.viewer.release('POST /api/file/save');
  const refused = page.texts('.unsaved-notice');
  await page.press('Open limits.ts');
  await page.press('Edit the file here');
  await page.press('Save');

  assert.deepEqual([onItsWay, refused, page.texts('.unsaved-notice')], [[], ['Not saved yet: limits.ts'], []]);
});

// A table is drawn as one while it is edited, and a cell of it written in a box in its place, until the cursor is elsewhere
test('A cell of a table being written in a markdown file is saved by Ctrl+S, and asked over before the page is closed until it is', async (t) => {
  const readme = { '/home/ann/shop/README.md': 'Prices\n\n| a | b |\n|---|---|\n| 1 | 2 |' };
  const page = await openPage(t, { sessions: [limits], files: readme }, { at: `#/${limits.id}` });
  await page.press("The project's files");
  await page.press('README.md');
  await page.press('Edit the file here');

  await page.press('1', { in: '.cm-lp-table' });
  const opened = await page.isAskedBeforeClosing();
  await page.type('9');
  const written = await page.isAskedBeforeClosing();
  await page.key('Ctrl+S');

  assert.deepEqual([opened, written, await page.isAskedBeforeClosing()], [false, true, false]);
  assert.deepEqual(page.viewer.asked('POST /api/file/save').map(({ body }) => body.content), ['Prices\n\n| a | b |\n|---|---|\n| 19 | 2 |']);
});

// Milkdown writes markdown its own way
test('The page is closed without a question over a markdown file only opened to be edited, whichever editor it is in', async (t) => {
  const readme = { '/home/ann/shop/README.md': 'A shop.\r\n\r\n- one\r\n- two\r\n' };
  const page = await openPage(t, { sessions: [limits], files: readme }, { at: `#/${limits.id}` });
  await page.press("The project's files");
  await page.press('README.md');

  await page.press('Edit the file here');
  const live = [await page.isAskedBeforeClosing(), page.texts('.code-edit-status')];
  await page.press('Edit notes as blocks, as Notion does (Milkdown)', { in: '.code-edit' });

  assert.deepEqual([live, [await page.isAskedBeforeClosing(), page.texts('.code-edit-status')]], [[false, ['']], [false, ['']]]);
});
