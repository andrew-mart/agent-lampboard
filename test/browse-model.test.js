import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asListing, folderOver, offersFrom, parseBrowsed, pathAsked } from '../public/model/browse.js';

// Pasted from an answer, a terminal, Explorer's "Copy as path", a browser's address
test('A path is taken as it was copied: in quotes, with its line, or as an address', () => {
  /** @type {readonly (readonly [string, string, number?, number?])[]} */
  const cases = [
    ['/srv/shop/README.md', '/srv/shop/README.md'],
    ['  "D:\\dev\\shop\\my notes.md"  ', 'D:\\dev\\shop\\my notes.md'],
    ['`~/shop/app.ts`', '~/shop/app.ts'],
    ['D:/dev/shop/Orders.cs:212', 'D:/dev/shop/Orders.cs', 212],
    ['D:/dev/shop/Orders.cs:212:9', 'D:/dev/shop/Orders.cs', 212],
    ['/srv/shop/app.ts:3-14', '/srv/shop/app.ts', 3, 14],
    ['file:///D:/dev/shop/my%20notes.md#L7', 'D:/dev/shop/my notes.md', 7],
    ['D:\\dev\\', 'D:\\dev\\'],
  ];

  for (const [typed, path, line, endLine] of cases) assert.deepEqual(pathAsked(typed), { path, line, endLine }, typed);
  assert.deepEqual([pathAsked(''), pathAsked('  '), pathAsked('""')], [undefined, undefined, undefined]);
});

const given = ['D:\\dev', 'D:\\notes', '/srv/projects'];

// Until the path typed is in one of the folders given, those it may go on to are offered, whichever way its slashes lean
test('The folders given are offered until the path typed is in one of them', () => {
  const offered = (/** @type {string} */ typed) => {
    const from = offersFrom(typed, given);
    return from.kind === 'given' ? from.offers.map((offer) => offer.path) : from;
  };

  assert.deepEqual([offered(''), offered('d:/'), offered('D:\\dev'), offered('/srv/pro'), offered('/etc/'), offered('projects')], [
    ['D:\\dev\\', 'D:\\notes\\', '/srv/projects/'],
    ['D:\\dev\\', 'D:\\notes\\'],
    ['D:\\dev\\'],
    ['/srv/projects/'],
    [],
    [],
  ]);
  assert.deepEqual(offersFrom('/srv/', given), { kind: 'given', offers: [{ path: '/srv/projects/', name: '/srv/projects', kind: 'folder' }] });
});

test('In a folder given the path goes on from the folder it is typed in, as it is on the disk', () => {
  const cases = /** @type {const} */ ([
    ['D:\\dev\\', 'D:\\dev\\', ''],
    ['d:/DEV/shop/re', 'd:/DEV/shop/', 're'],
    ['"D:\\notes\\notes.md"', 'D:\\notes\\', 'notes.md'],
    ['/srv/projects/shop/app.ts:12', '/srv/projects/shop/', 'app.ts'],
    // what the home folder is, the viewer alone knows
    ['~/projects/', '~/projects/', ''],
  ]);

  for (const [typed, folder, start] of cases) assert.deepEqual(offersFrom(typed, given), { kind: 'disk', where: { folder, start } }, typed);
});

test('What the viewer tells of a path is taken, one entry it tells wrong left out; a reply of another shape is none', () => {
  const folder = { ok: true, kind: 'folder', path: '/srv/projects', entries: [{ name: 'shop', kind: 'folder' }, { name: 'todo.md', kind: 'file' }], more: true };
  const file = { ok: true, kind: 'file', path: '/srv/projects/todo.md' };

  assert.deepEqual(
    [folder, file, { ok: false, error: 'no-access' }, { ok: false, error: 'computer-away' }, { ...folder, entries: [...folder.entries, { name: 7 }] }].map(parseBrowsed),
    [folder, file, { ok: false, error: 'no-access' }, { ok: false, error: 'computer-away' }, folder],
  );
  assert.deepEqual([undefined, 'down', { ok: false, error: 'melted' }, { ok: true, kind: 'file' }, { ok: true, kind: 'socket', path: '/run/x' }, { ok: true, kind: 'folder', path: '/srv' }].map(parseBrowsed), Array(6).fill(undefined));
});

test('A folder opened by its path is listed for the tree as any folder is; a file there, or a refusal, tells the tree why not', () => {
  const entries = [{ name: 'src', kind: /** @type {const} */ ('folder') }];

  assert.deepEqual(
    [
      asListing({ ok: true, kind: 'folder', path: '/srv/shop', entries, more: false }),
      asListing({ ok: true, kind: 'file', path: '/srv/shop/a.md' }),
      asListing({ ok: false, error: 'no-access' }),
      asListing(undefined),
    ],
    [{ ok: true, path: '/srv/shop', entries, more: false }, { ok: false, error: 'not-a-folder' }, { ok: false, error: 'no-access' }, undefined],
  );
});

test('Over a folder in one of those given is the folder it is in; over one given, the choice of them again', () => {
  const cases = /** @type {const} */ ([
    ['/srv/projects/shop/src/', '/srv/projects/shop/'],
    // a name being typed is in the folder gone up from
    ['/srv/projects/shop/src/ap', '/srv/projects/shop/'],
    ['D:\\dev\\shop\\', 'D:\\dev\\'],
    ['d:/dev/', ''],
    ['/srv/projects/', ''],
    // whether the home folder is in one given, the viewer alone knows
    ['~/projects/', '~/'],
    ['~/', ''],
    ['/etc/nginx/', ''],
    ['', ''],
  ]);

  for (const [typed, over] of cases) assert.equal(folderOver(typed, given), over, typed);
});
