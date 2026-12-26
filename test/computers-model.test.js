import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computerHolding, parseComputersNow, parseOtherComputers } from '../public/model/computers.js';

const computers = [
  { name: 'PC', folders: ['D:/', 'C:\\Users\\ann'] },
  { name: 'server', folders: ['/srv', '/home/deploy/'] },
];

// Windows tells no case apart and takes either slash; elsewhere a path is as it is written. A folder with a longer name
// is another folder
test("A path is on the computer whose folder holds it; one no folder holds is on the viewer's own", () => {
  /** @type {readonly (readonly [string, string | undefined])[]} */
  const cases = [
    ['D:/dev/shop/app.ts', 'PC'],
    ['d:\\dev\\shop\\app.ts', 'PC'],
    ['D:\\', 'PC'],
    ['c:/users/ANN/notes.md', 'PC'],
    ['C:/Users/anna/notes.md', undefined],
    ['E:/dev/shop/app.ts', undefined],
    ['/srv/shop/app.ts', 'server'],
    ['/home/deploy', 'server'],
    ['/home/deployer/app.ts', undefined],
    ['/SRV/shop/app.ts', undefined],
    ['~/notes.md', undefined],
    ['srv/shop/app.ts', undefined],
  ];

  for (const [path, name] of cases) assert.equal(computerHolding(computers, path)?.name, name, path);
});

// A viewer on Windows, whose own paths all start from a drive. What is no whole path is on no other computer: a request
// about something else than a file names none
test('All the paths of another system are on one computer, given its root', () => {
  const server = { name: 'server', folders: ['/'] };

  assert.deepEqual(['/etc/hosts', '/', 'D:/dev/shop', '~/notes.md', 'notes.md', ''].map((path) => computerHolding([server], path)), [server, server, undefined, undefined, undefined, undefined]);
});

// Where the steps back lead, on whichever system: past the root there is nothing
test('A path is where its steps back lead: out of a folder it is not in it', () => {
  const shop = [{ name: 'PC', folders: ['D:/dev/shop', '/srv/shop'] }];
  const isThere = (/** @type {string} */ path) => computerHolding(shop, path) !== undefined;

  assert.deepEqual(['D:/dev/shop/../keys/id', 'D:\\dev\\shop\\..\\keys\\id', '/srv/shop/src/../../keys/id', '/srv/shop/..'].map(isThere), [false, false, false, false]);
  assert.deepEqual(['D:/dev/web/../shop/a.ts', './D:/dev/shop', '/srv/./shop/src/../a.ts', '/../srv/shop/a.ts'].map(isThere), [true, false, true, true]);
});

test('What the viewer tells of the other computers is taken, one it tells wrong left out', () => {
  const now = [{ name: 'PC', answers: true, browse: ['D:\\dev'] }, { name: 'server', answers: false, browse: [] }];

  assert.deepEqual([parseOtherComputers([...computers, { name: 'nameless' }, 'PC']), parseOtherComputers(undefined)], [computers, []]);
  assert.deepEqual([parseComputersNow([...now, { name: 'PC' }, 7]), parseComputersNow('down')], [now, []]);
});
