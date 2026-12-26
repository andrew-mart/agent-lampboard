import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { createBrowse } from '../server/browse.js';

/** The folders here are listed by name. @type {import('../server/project.js').FolderDates} */
const noDates = { newestUnder: async () => () => undefined };

/**
 * A disk of made-up files, by their paths from its top, and what the viewer given some of its folders opens there.
 * @param {readonly string[]} files
 * @param {readonly string[]} given - the folders, from the top
 */
async function disk(files, given) {
  const top = tempDir('csv-browse-');
  for (const file of files) {
    await mkdir(dirname(join(top, file)), { recursive: true });
    await writeFile(join(top, file), '');
  }
  const browse = createBrowse(given.map((folder) => join(top, folder)), { home: join(top, 'home'), maxEntries: 100, dates: noDates });
  return { top, browse };
}

test('A file or a folder opens by its path in a folder given, a folder with what is in it', async () => {
  const { top, browse } = await disk(['dev/shop/src/app.ts', 'dev/shop/README.md'], ['dev']);

  assert.deepEqual(
    [await browse.look(join(top, 'dev', 'shop'), 'name'), await browse.look(join(top, 'dev', 'shop', 'README.md'), 'name')],
    [
      { ok: true, kind: 'folder', path: join(top, 'dev', 'shop'), entries: [{ name: 'src', kind: 'folder' }, { name: 'README.md', kind: 'file' }], more: false },
      { ok: true, kind: 'file', path: join(top, 'dev', 'shop', 'README.md') },
    ],
  );
});

// Told the same whether anything is there or not: what is outside is not for the page to learn
test('Nothing outside the folders given opens: not the folder over them, one beside with a longer name, or by .. out', async () => {
  const { top, browse } = await disk(['dev/app.ts', 'dev2/app.ts', 'secret.txt'], ['dev']);

  const asked = [top, join(top, 'dev2'), join(top, 'dev2', 'app.ts'), `${join(top, 'dev')}${sep}..${sep}secret.txt`, join(top, 'secret.txt'), join(top, 'not there')];

  assert.deepEqual(await Promise.all(asked.map((path) => browse.look(path, 'name'))), asked.map(() => ({ ok: false, error: 'outside' })));
});

// A link is what it leads to: out of the folders given it is not gone by, nor listed; into one of them it is
test('A link opens what it leads to only in the folders given; one that leads out of them is not listed either', async () => {
  const { top, browse } = await disk(['dev/shop/app.ts', 'services/web/compose.yml', 'secrets/key.txt'], ['dev', 'services', 'linked']);
  await symlink(join(top, 'services'), join(top, 'dev', 'services'), 'junction');
  await symlink(join(top, 'secrets'), join(top, 'dev', 'secrets'), 'junction');
  await mkdir(join(top, 'elsewhere'));
  await symlink(join(top, 'elsewhere'), join(top, 'linked'), 'junction');

  const inDev = await browse.look(join(top, 'dev'), 'name');
  const looks = await Promise.all([
    ['dev', 'services', 'web'],
    ['dev', 'secrets'],
    ['dev', 'secrets', 'key.txt'],
    // a folder given by a link to it
    ['linked'],
  ].map((steps) => browse.look(join(top, ...steps), 'name')));

  assert.deepEqual(
    { inDev: inDev.ok && inDev.kind === 'folder' && inDev.entries.map((entry) => entry.name), looks: looks.map((look) => (look.ok ? look.kind : look.error)) },
    { inDev: ['services', 'shop'], looks: ['folder', 'outside', 'outside', 'folder'] },
  );
});

test('What does not open tells why: nothing there, or a path from a folder not told', async () => {
  const { top, browse } = await disk(['dev/app.ts'], ['dev', 'taken away']);

  const looks = await Promise.all([join(top, 'dev', 'gone.ts'), join(top, 'dev', 'app.ts', 'deeper'), join(top, 'taken away'), join('dev', 'app.ts'), ''].map((path) => browse.look(path, 'name')));

  assert.deepEqual(looks.map((look) => (look.ok ? look.kind : look.error)), ['not-found', 'not-found', 'not-found', 'not-absolute', 'not-absolute']);
});

test('A path from the home folder is as good as a whole one, for a folder given and for what is asked', async () => {
  const { top } = await disk(['home/projects/shop/app.ts'], []);
  const browse = createBrowse(['~/projects/'], { home: join(top, 'home'), maxEntries: 100, dates: noDates });

  const looked = await browse.look('~/projects/shop', 'name');

  assert.deepEqual({ folders: browse.folders, looked: looked.ok && looked.path }, { folders: [join(top, 'home', 'projects')], looked: join(top, 'home', 'projects', 'shop') });
});

test('On Windows a path opens however its slashes lean and whatever case it is in', { skip: process.platform !== 'win32' }, async () => {
  const { top, browse } = await disk(['dev/Shop/app.ts', 'secret.txt'], ['dev']);
  const lower = top.toLowerCase();

  const looks = await Promise.all([`${lower}/DEV/shop/APP.TS`, `${lower}\\dev\\shop/`, `${lower}/Dev/../SECRET.txt`, `\\\\?\\${top}\\secret.txt`].map((path) => browse.look(path, 'name')));

  assert.deepEqual(looks.map((look) => (look.ok ? [look.kind, look.path] : look.error)), [['file', `${lower}\\DEV\\shop\\APP.TS`], ['folder', `${lower}\\dev\\shop`], 'outside', 'outside']);
});

// Another user's: a database's folder, a key; Windows has no such permissions to take away here
test('What the viewer may not read is told so: a folder, what is in it, a file', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const { top, browse } = await disk(['dev/database/base/1', 'dev/key.pem', 'dev/app.ts'], ['dev']);
  const [database, key] = [join(top, 'dev', 'database'), join(top, 'dev', 'key.pem')];
  await Promise.all([chmod(database, 0o000), chmod(key, 0o000)]);
  t.after(() => chmod(database, 0o700));

  const looks = await Promise.all([database, join(database, 'base'), key, join(top, 'dev')].map((path) => browse.look(path, 'name')));

  assert.deepEqual(looks.map((look) => (look.ok ? look.kind : look.error)), ['no-access', 'no-access', 'no-access', 'folder']);
});
