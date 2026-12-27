import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lockForReading } from '../test-support/file-system.js';
import { tempDir } from '../test-support/temp-dir.js';
import { createWorkspaceIcons } from '../server/workspace-icons.js';
import { workspaceIcons } from '../public/model/tab-icon.js';

/**
 * @param {string} dir
 * @param {() => number} [random]
 */
const iconsIn = (dir, random = () => 0) => createWorkspaceIcons(join(dir, 'workspace-icons.json'), { random, startsOver: false });

// A workspace's icon is the emoji its user put ahead of its name; it is remembered for its folder, so a workspace opened
// there later — named without one — gets it too, the folder's case and slashes aside. Another emoji takes its place
test('iconsOf_Should_GiveWorkspaceTheIconAheadOfItsName_AndTheOneItsFolderHad', async () => {
  const dir = tempDir('ccw-icons-');

  const named = await iconsIn(dir).iconsOf([{ id: 'w1', label: '🦊 shop', folder: 'D:\\dev\\shop' }]);
  const later = await iconsIn(dir).iconsOf([{ id: 'w9', label: 'shop again', folder: 'd:/dev/shop/' }]);
  const renamed = await iconsIn(dir).iconsOf([{ id: 'w1', label: '🐙 shop', folder: 'D:\\dev\\shop' }]);
  const last = await iconsIn(dir).iconsOf([{ id: 'w9', label: 'shop again', folder: 'd:/dev/shop/' }]);

  assert.deepEqual([...named, ...later, ...renamed, ...last], [['w1', '🦊'], ['w9', '🦊'], ['w1', '🐙'], ['w9', '🐙']]);
});

// A workspace with no icon of its own nor of its folder gets one at random — one no other workspace has — and keeps it
test('iconsOf_Should_GiveWorkspaceWithoutOneAnIconNoOtherHas_AndKeepIt', async () => {
  const dir = tempDir('ccw-icons-');
  const icons = iconsIn(dir);
  const first = workspaceIcons[0];
  const workspaces = [
    { id: 'w1', label: `${first} shop`, folder: 'D:/dev/shop' },
    { id: 'w2', label: 'blog', folder: 'D:/dev/blog' },
    { id: 'w3', label: 'notes', folder: 'D:/dev/notes' },
  ];

  const given = await icons.iconsOf(workspaces);
  const again = await iconsIn(dir).iconsOf(workspaces);

  assert.deepEqual({ distinct: new Set(given.values()).size, kept: [...again] }, { distinct: 3, kept: [...given] });
});

// On a Mac the two are one folder.
test('Of two folders whose names differ in case alone, each has its own icon', { skip: process.platform === 'darwin' }, async () => {
  const dir = tempDir('ccw-icons-');
  await iconsIn(dir).iconsOf([{ id: 'w1', label: '🦊 App', folder: '/srv/App' }, { id: 'w2', label: '🐙 app', folder: '/srv/app' }]);

  const later = await iconsIn(dir).iconsOf([{ id: 'w8', label: 'App', folder: '/srv/App' }, { id: 'w9', label: 'app', folder: '/srv/app' }]);

  assert.deepEqual([...later], [['w8', '🦊'], ['w9', '🐙']]);
});

// They kept it under the folder's path in one case, on Linux too.
test('The icon that an older version kept for a folder is found, until it is taken back or gives way to an emoji', async () => {
  for (const label of ['App', '🦊 App']) {
    const dir = tempDir('ccw-icons-');
    await writeFile(join(dir, 'workspace-icons.json'), JSON.stringify({ '/srv/none/app': 'lucide:wallet@green' }));
    const icons = iconsIn(dir);
    const app = [{ id: 'w1', label: 'App', folder: '/srv/none/App' }];

    const found = (await icons.iconsOf(app)).get('w1');
    await icons.iconsOf(app.map((workspace) => ({ ...workspace, label })));
    await icons.setIcon('/srv/none/App', undefined);
    const given = [(await icons.iconsOf(app)).get('w1'), (await iconsIn(dir).iconsOf(app)).get('w1')];

    assert.deepEqual([found, given], ['lucide:wallet@green', [workspaceIcons[0], workspaceIcons[0]]], label);
  }
});

// Workspaces in one folder have its one icon, from the first look at them
test('iconsOf_Should_GiveWorkspacesOfOneFolderOneIcon_FromTheFirstLook', async () => {
  const dir = tempDir('ccw-icons-');

  const icons = await iconsIn(dir).iconsOf([
    { id: 'w8', label: 'store', folder: 'D:/dev/store' },
    { id: 'w13', label: 'store', folder: 'd:\\dev\\store' },
  ]);

  assert.equal(icons.get('w8'), icons.get('w13'));
});

// An icon picked by hand that a workspace's name cannot hold — one of Lucide's — is kept for its folder; taken back,
// the folder gets one at random again. A random one taken back gives way to another
test('setIcon_Should_KeepIconPickedByHandForFolder_AndTakeItBack', async () => {
  const dir = tempDir('ccw-icons-');
  let picks = 0;
  const icons = iconsIn(dir, () => picks++ / 10);
  const shop = [{ id: 'w1', label: 'shop', folder: 'D:/dev/shop' }];

  await icons.setIcon('d:/dev/shop/', 'lucide:wallet@green');
  const picked = (await iconsIn(dir).iconsOf(shop)).get('w1');
  const given = [];
  for (const _time of [1, 2]) {
    await icons.setIcon('D:/dev/shop', undefined);
    given.push((await icons.iconsOf(shop)).get('w1'));
  }

  assert.deepEqual({ picked, given }, { picked: 'lucide:wallet@green', given: [workspaceIcons[0], workspaceIcons[2]] });
});

// The file waits for its user to put it right. An icon picked by hand meanwhile is refused rather than lost.
test('Workspaces have icons though the file is broken, each the same one at every look', async (t) => {
  const told = t.mock.method(console, 'error', () => undefined);
  const dir = tempDir('ccw-icons-');
  const cut = '{"d:/dev/blog":"lucide:wall';
  await writeFile(join(dir, 'workspace-icons.json'), cut);
  let picks = 0;
  const icons = iconsIn(dir, () => (picks++ % 7) / 7);
  const workspaces = [{ id: 'w1', label: '🦊 shop', folder: 'D:/dev/shop' }, { id: 'w2', label: 'blog', folder: 'D:/dev/blog' }, { id: 'w3', label: 'notes', folder: undefined }];

  const looks = [await icons.iconsOf(workspaces), await icons.iconsOf(workspaces)].map((given) => [...given]);
  await assert.rejects(icons.setIcon('D:/dev/shop', 'lucide:book'), /workspace-icons\.json/);

  assert.deepEqual(
    { same: looks[1], given: looks[0]?.length, lines: told.mock.callCount(), files: await readdir(dir), kept: await readFile(join(dir, 'workspace-icons.json'), 'utf8') },
    { same: looks[0], given: 3, lines: 1, files: ['workspace-icons.json'], kept: cut },
  );
});

// An icon is given at random at that look, and by the end of it the file can be written again.
test('A folder keeps its icon though the file could not be read at one look', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const dir = tempDir('ccw-icons-');
  const file = join(dir, 'workspace-icons.json');
  await writeFile(file, '{"d:/dev/blog":"lucide:wallet@green","d:/dev/notes":"🌵"}');
  lockForReading(t, file, { reads: 1 });
  const icons = iconsIn(dir);
  const workspaces = [{ id: 'w1', label: '🦊 shop', folder: 'D:/dev/shop' }, { id: 'w2', label: 'blog', folder: 'D:/dev/blog' }];

  await icons.iconsOf(workspaces);

  assert.deepEqual(
    { given: [...(await icons.iconsOf(workspaces))], kept: JSON.parse(await readFile(file, 'utf8')) },
    { given: [['w1', '🦊'], ['w2', 'lucide:wallet@green']], kept: { 'd:/dev/blog': 'lucide:wallet@green', 'd:/dev/notes': '🌵', 'd:/dev/shop': '🦊' } },
  );
});

// Another viewer has changed the folder's icon in between.
test('The icon ahead of the name is the one of the folder, though it was the one given at random before', async () => {
  const dir = tempDir('ccw-icons-');
  const [icons, other] = [iconsIn(dir), iconsIn(dir)];
  const random = (await icons.iconsOf([{ id: 'w1', label: 'shop', folder: 'D:/dev/shop' }])).get('w1');
  await other.setIcon('D:/dev/shop', 'lucide:book');

  await icons.iconsOf([{ id: 'w1', label: `${random} shop`, folder: 'D:/dev/shop' }]);

  assert.deepEqual([random, (await other.iconsOf([{ id: 'w9', label: 'shop again', folder: 'D:/dev/shop' }])).get('w9')], [workspaceIcons[0], workspaceIcons[0]]);
});
