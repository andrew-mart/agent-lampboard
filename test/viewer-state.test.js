import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lockForReading } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { findHerdr } from '../server/herdr.js';
import { openViewerState } from '../server/viewer-state.js';

const now = Date.UTC(2026, 9, 12, 10);
const at = '2026-10-12T10:00:00.000Z';

/**
 * @typedef {object} StateFileRow
 * @property {unknown} held — is in the file at first
 * @property {(state: import('../server/viewer-state.js').ViewerState, n: number) => Promise<unknown>} change — changes the
 *   file, in another way for each n
 * @property {unknown} changed — is in the file after the changes 1, 2 and 3
 * @property {'refused' | { startsOver: unknown }} overBroken — tells what becomes of the change 1 when the file is broken. It
 *   is refused where the user made what was in the file. Else it is made on a file that starts over, and this is in it then
 * @property {'refused' | 'let go'} overLocked — tells what becomes of it while the file cannot be read. The page tells its
 *   user of a change refused. It is let go where the user asked for something else, which is done: a prompt is sent
 * @property {(state: import('../server/viewer-state.js').ViewerState) => Promise<unknown>} [show] - asks for what is held, as
 *   a page or a look at herdr does. The lists of a session have none: they are refused while the file cannot be read, and the
 *   page keeps those it has
 * @property {unknown} [shown] - is told by show
 */

/**
 * Every file of the viewer's state, by its name, as a viewer of another version finds it and leaves it.
 * @type {Readonly<Record<string, StateFileRow>>}
 */
const files = {
  'bookmarks.json': {
    held: { s9: [{ id: 'u9', kind: 'prompt', label: 'Old', at }] },
    change: (state, n) => state.bookmarks.change(`s${n}`, { action: 'add', bookmark: { id: 'u1', kind: 'answer', label: 'New', at } }),
    changed: { s9: [{ id: 'u9', kind: 'prompt', label: 'Old', at }], s1: [{ id: 'u1', kind: 'answer', label: 'New', at }], s2: [{ id: 'u1', kind: 'answer', label: 'New', at }], s3: [{ id: 'u1', kind: 'answer', label: 'New', at }] },
    overBroken: 'refused',
    overLocked: 'refused',
  },
  'checks.json': {
    held: { s9: ['u9'] },
    change: (state, n) => state.checks.change('s1', { action: 'check', id: `u${n}` }),
    changed: { s9: ['u9'], s1: ['u1', 'u2', 'u3'] },
    overBroken: 'refused',
    overLocked: 'refused',
  },
  'later.json': {
    held: { s9: [{ id: 'l9', text: 'Old', at }] },
    change: (state, n) => state.later.change('s1', { action: 'add', prompt: { id: `l${n}`, text: 'New', at } }),
    changed: { s9: [{ id: 'l9', text: 'Old', at }], s1: [{ id: 'l1', text: 'New', at }, { id: 'l2', text: 'New', at }, { id: 'l3', text: 'New', at }] },
    overBroken: 'refused',
    overLocked: 'refused',
  },
  // the pins of folders were kept here before there were desks, and stay as they are
  'pins.json': {
    held: { 'folder:D--dev-shop': [{ path: 'D:/dev/shop/spec.md', at }], 'session:s9': [{ path: 'D:/dev/old.md', at }] },
    change: (state, n) => state.pins.change('s1', { action: 'add', pin: { path: `D:/dev/${n}.md`, at } }),
    changed: { 'folder:D--dev-shop': [{ path: 'D:/dev/shop/spec.md', at }], 'session:s9': [{ path: 'D:/dev/old.md', at }], 'session:s1': [{ path: 'D:/dev/3.md', at }, { path: 'D:/dev/2.md', at }, { path: 'D:/dev/1.md', at }] },
    overBroken: 'refused',
    overLocked: 'refused',
  },
  'agy-compact.json': {
    held: { s9: '800K' },
    change: (state, n) => state.agyCompact.set(`s${n}`, '50%'),
    changed: { s9: '800K', s1: '50%', s2: '50%', s3: '50%' },
    overBroken: 'refused',
    overLocked: 'refused',
    show: (state) => state.agyCompact.get('s9'),
    shown: '800K',
  },
  'start-choices.json': {
    held: { claude: { model: 'opus' } },
    change: (state, n) => state.startChoices.set('codex', { model: `gpt-test-${n}`, effort: 'high' }),
    changed: { claude: { model: 'opus' }, codex: { model: 'gpt-test-3', effort: 'high' } },
    overBroken: 'refused',
    overLocked: 'refused',
    show: (state) => state.startChoices.get('claude'),
    shown: { model: 'opus' },
  },
  'workspace-groups.json': {
    held: [{ name: 'Work', workspaces: ['w9'] }],
    change: (state, n) => state.workspaceGroups.put(`w${n}`, 'New'),
    changed: [{ name: 'Work', workspaces: ['w9'] }, { name: 'New', workspaces: ['w1', 'w2', 'w3'] }],
    overBroken: 'refused',
    overLocked: 'refused',
    show: (state) => state.workspaceGroups.all(),
    shown: [{ name: 'Work', workspaces: ['w9'] }],
  },
  'workspace-icons.json': {
    held: { 'd:/dev/shop': 'lucide:wallet@green' },
    change: (state, n) => state.workspaceIcons.setIcon(`D:/dev/${n}`, 'lucide:book'),
    changed: { 'd:/dev/shop': 'lucide:wallet@green', 'd:/dev/1': 'lucide:book', 'd:/dev/2': 'lucide:book', 'd:/dev/3': 'lucide:book' },
    overBroken: 'refused',
    overLocked: 'refused',
    show: (state) => state.workspaceIcons.iconsOf([{ id: 'w1', label: 'shop', folder: 'D:/dev/shop' }]),
    shown: new Map([['w1', 'lucide:wallet@green']]),
  },
  'seen.json': {
    held: { 'w1:p9': 9 },
    change: (state, n) => state.seen.set(`w1:p${n}`, n),
    changed: { 'w1:p9': 9, 'w1:p1': 1, 'w1:p2': 2, 'w1:p3': 3 },
    overBroken: { startsOver: { 'w1:p1': 1 } },
    overLocked: 'refused',
    show: (state) => state.seen.all(),
    shown: { 'w1:p9': 9 },
  },
  'kept.json': {
    held: { 'w1:p9': 9 },
    change: (state, n) => state.kept.set(`w1:p${n}`, n),
    changed: { 'w1:p9': 9, 'w1:p1': 1, 'w1:p2': 2, 'w1:p3': 3 },
    overBroken: { startsOver: { 'w1:p1': 1 } },
    overLocked: 'refused',
    show: (state) => state.kept.all(),
    shown: { 'w1:p9': 9 },
  },
  'last-opened.json': {
    held: { 'w1:t9': 9 },
    change: (state, n) => state.lastOpened.set(`w1:t${n}`, n),
    changed: { 'w1:t9': 9, 'w1:t1': 1, 'w1:t2': 2, 'w1:t3': 3 },
    overBroken: { startsOver: { 'w1:t1': 1 } },
    overLocked: 'refused',
    show: (state) => state.lastOpened.all(),
    shown: { 'w1:t9': 9 },
  },
  // herdr may tell no count, and null is kept then
  'hidden-panes.json': {
    held: { 'w1:p9': 9, 'w1:p8': null },
    change: (state, n) => state.hiddenPanes.set(`w1:p${n}`, n === 2 ? null : n),
    changed: { 'w1:p9': 9, 'w1:p8': null, 'w1:p1': 1, 'w1:p2': null, 'w1:p3': 3 },
    overBroken: { startsOver: { 'w1:p1': 1 } },
    overLocked: 'refused',
    show: (state) => state.hiddenPanes.all(),
    shown: { 'w1:p9': 9, 'w1:p8': null },
  },
  'hidden-workspaces.json': {
    held: ['w9'],
    change: (state, n) => state.hiddenWorkspaces.add(`w${n}`),
    changed: ['w9', 'w1', 'w2', 'w3'],
    overBroken: { startsOver: ['w1'] },
    overLocked: 'refused',
    show: (state) => state.hiddenWorkspaces.all(),
    shown: new Set(['w9']),
  },
  'unlit-tabs.json': {
    held: ['w1:t9'],
    change: (state, n) => state.unlitTabs.add(`w1:t${n}`),
    changed: ['w1:t9', 'w1:t1', 'w1:t2', 'w1:t3'],
    overBroken: { startsOver: ['w1:t1'] },
    overLocked: 'refused',
    show: (state) => state.unlitTabs.all(),
    shown: new Set(['w1:t9']),
  },
  'recent-icons.json': {
    held: ['🐞'],
    change: (state, n) => state.recentIcons.use(`lucide:book-${n}`),
    changed: ['lucide:book-3', 'lucide:book-2', 'lucide:book-1', '🐞'],
    overBroken: { startsOver: ['lucide:book-1'] },
    overLocked: 'let go',
    show: (state) => state.recentIcons.all(),
    shown: ['🐞'],
  },
  'phrases.json': {
    held: [{ text: '/clear', count: 40, at: 1 }],
    change: (state, n) => state.phrases.sent('go on', n),
    changed: [{ text: '/clear', count: 40, at: 1 }, { text: 'go on', count: 3, at: 3 }],
    overBroken: { startsOver: [{ text: 'go on', count: 1, at: 1 }] },
    overLocked: 'let go',
    show: (state) => state.phrases.top(10),
    shown: [{ text: '/clear', count: 40, at: 1 }],
  },
  // told again it is not done again, and the page has the outcome it had
  'cut-prompts.json': {
    held: { s9: ['c1', 'c2', 'c3', 'c9'].map((id) => ({ id, text: 'Old', cut: { lost: 2, after: 'O' } })) },
    change: (state, n) => state.cutPrompts.take('s9', `c${n}`),
    changed: { s9: [{ id: 'c9', text: 'Old', cut: { lost: 2, after: 'O' } }] },
    overBroken: { startsOver: {} },
    overLocked: 'let go',
    show: (state) => state.cutPrompts.first('s9'),
    shown: { id: 'c1', text: 'Old', cut: { lost: 2, after: 'O' } },
  },
  'prompts-sent.json': {
    held: { 's9 p9': { ok: true, pane: 'w1:p9' } },
    change: (state, n) => state.promptsSent.once('s1', `p${n}`, async () => ({ ok: true, pane: `w1:p${n}` })),
    changed: { 's9 p9': { ok: true, pane: 'w1:p9' }, 's1 p1': { ok: true, pane: 'w1:p1' }, 's1 p2': { ok: true, pane: 'w1:p2' }, 's1 p3': { ok: true, pane: 'w1:p3' } },
    overBroken: { startsOver: { 's1 p1': { ok: true, pane: 'w1:p1' } } },
    overLocked: 'let go',
    show: (state) => state.promptsSent.once('s9', 'p9', async () => ({ ok: false, error: 'offline' })),
    shown: { ok: true, pane: 'w1:p9' },
  },
  'changes-made.json': {
    held: { 's9 c9': { ok: true } },
    change: (state, n) => state.changesMade.once('s1', `c${n}`, async () => ({ ok: true })),
    changed: { 's9 c9': { ok: true }, 's1 c1': { ok: true }, 's1 c2': { ok: true }, 's1 c3': { ok: true } },
    overBroken: { startsOver: { 's1 c1': { ok: true } } },
    overLocked: 'let go',
    show: (state) => state.changesMade.once('s9', 'c9', async () => ({ ok: false })),
    shown: { ok: true },
  },
  // the viewer is started in a pane of another herdr each time
  'herdr.json': {
    held: { binPath: 'D:/old/herdr.exe', socketPath: 'D:/old/herdr.sock' },
    change: (state, n) => findHerdr({ HERDR_BIN_PATH: `D:/${n}/herdr.exe`, HERDR_SOCKET_PATH: `D:/${n}/herdr.sock` }, state.savedHerdr),
    changed: { binPath: 'D:/3/herdr.exe', socketPath: 'D:/3/herdr.sock' },
    overBroken: { startsOver: { binPath: 'D:/1/herdr.exe', socketPath: 'D:/1/herdr.sock' } },
    overLocked: 'let go',
    show: (state) => findHerdr({}, state.savedHerdr),
    shown: { bin: 'D:/old/herdr.exe', socketPath: 'D:/old/herdr.sock', source: 'saved' },
  },
  'workspaces.json': {
    held: { s9: { workspace: 'shop', earlierTabs: [], open: false } },
    change: (state, n) => state.history.saw([{ session: `s${n}`, workspace: 'shop', tab: undefined, terminal: undefined, folder: undefined }]),
    changed: {
      s9: { workspace: 'shop', earlierTabs: [], open: false },
      s1: { workspace: 'shop', earlierTabs: [], firstSeen: now, lastSeen: now, open: false },
      s2: { workspace: 'shop', earlierTabs: [], firstSeen: now, lastSeen: now, open: true },
      s3: { workspace: 'shop', earlierTabs: [], firstSeen: now, lastSeen: now, open: true },
    },
    overBroken: { startsOver: { s1: { workspace: 'shop', earlierTabs: [], firstSeen: now, lastSeen: now, open: true } } },
    overLocked: 'let go',
    show: async (state) => Object.keys(await state.history.all()),
    shown: ['s9'],
  },
};

/**
 * Does something with each file, in a folder of its own, and tells of them all at once.
 * @template Told
 * @param {(row: StateFileRow, file: string, folder: string) => Promise<Told>} act
 * @returns {Promise<Record<string, Told>>} what is told, by the file's name
 */
async function withEachFile(act) {
  /** @type {Record<string, Told>} */
  const told = {};
  for (const [name, row] of Object.entries(files)) {
    const folder = tempDir('viewer-state-');
    told[name] = await act(row, join(folder, name), folder);
  }
  return told;
}

/** @param {(row: StateFileRow) => unknown} expected */
const forEachFile = (expected) => Object.fromEntries(Object.entries(files).map(([name, row]) => [name, expected(row)]));

/** @param {string} file */
const jsonIn = async (file) => JSON.parse(await readFile(file, 'utf8'));

// If a viewer read a file once and kept it in memory, it would write over what the other has changed since.
test("Two viewers with one state folder keep each other's changes, in every file", async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });

  const left = await withEachFile(async ({ held, change }, file, folder) => {
    await writeFile(file, JSON.stringify(held));
    const [one, other] = [openViewerState(folder), openViewerState(folder)];
    await change(one, 1);
    await change(other, 2);
    await change(one, 3);
    return jsonIn(file);
  });

  assert.deepEqual(left, forEachFile(({ changed }) => changed));
});

test('No file is written over while it cannot be read', async (t) => {
  t.mock.method(console, 'error', () => undefined);

  const left = await withEachFile(async ({ held, change }, file, folder) => {
    await writeFile(file, JSON.stringify(held));
    const letGo = lockForReading(t, folder);
    const outcome = await change(openViewerState(folder), 1).then(() => 'let go', () => 'refused');
    letGo();
    return { outcome, holds: await jsonIn(file), files: (await readdir(folder)).length };
  });

  assert.deepEqual(left, forEachFile(({ held, overLocked }) => ({ outcome: overLocked, holds: held, files: 1 })));
});

test('What is shown of a file stays as it was while the file cannot be read', async (t) => {
  t.mock.method(console, 'error', () => undefined);

  const told = await withEachFile(async ({ held, show = async () => undefined }, file, folder) => {
    await writeFile(file, JSON.stringify(held));
    const state = openViewerState(folder);
    const before = await show(state);
    const letGo = lockForReading(t, folder);
    const locked = await show(state);
    letGo();
    return [before, locked];
  });

  assert.deepEqual(told, forEachFile(({ shown }) => [shown, shown]));
});

// A file may be cut short, or be whole and hold something else.
test('A broken file is left to its user where they made what was in it, and put aside where it fills up again', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  t.mock.timers.enable({ apis: ['Date'], now });
  for (const broken of ['{"s9":["u9"', '7']) {
    const left = await withEachFile(async ({ change }, file, folder) => {
      await writeFile(file, broken);
      const outcome = await change(openViewerState(folder), 1).then(() => 'made', () => 'refused');
      const beside = (await readdir(folder)).map((name) => join(folder, name)).filter((other) => other !== file);
      return { outcome, holds: outcome === 'made' ? await jsonIn(file) : await readFile(file, 'utf8'), beside: await Promise.all(beside.map((other) => readFile(other, 'utf8'))) };
    });

    assert.deepEqual(left, forEachFile(({ overBroken }) => (overBroken === 'refused' ? { outcome: 'refused', holds: broken, beside: [] } : { outcome: 'made', holds: overBroken.startsOver, beside: [broken] })));
  }
});
