import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdsPath, samePath } from '../public/model/paths.js';

test('Two ways to write a path are one, and two names that differ in case are one on Windows alone', () => {
  /** @type {[one: string, other: string, isSame: boolean][]} */
  const cases = [
    ['D:\\dev\\Shop\\', 'd:/DEV/shop', true],
    ['D:\\', 'd:', true],
    ['\\\\server\\Docs\\Plan.md', '//SERVER/docs/plan.md', true],
    ['/home/ann/shop/', '/home/ann/shop', true],
    ['/home/ann/App', '/home/ann/app', false],
    ['D:/dev/shop', 'D:/dev/shops', false],
    // on Linux a name may have a colon in it
    ['b:Side.md', 'b:side.md', false],
  ];
  for (const [one, other, isSame] of cases) assert.equal(samePath(one, other), isSame, `${one} and ${other}`);
});

// Not one whose name merely starts the same.
test('A folder holds itself and what is under it, at any depth', () => {
  /** @type {[folder: string, path: string, isHeld: boolean][]} */
  const cases = [
    ['D:\\dev\\shop\\', 'd:/DEV/Shop/api/', true],
    ['D:\\dev\\shop', 'D:\\dev\\shop', true],
    ['D:\\dev\\shop', 'D:\\dev\\shop-old', false],
    ['D:\\dev\\shop', 'D:\\dev', false],
    ['D:\\', 'D:\\dev\\shop', true],
    ['/home/ann/shop', '/home/ann/shop/api', true],
    ['/home/ann/shop', '/home/ann/Shop', false],
    ['/', '/home/ann', true],
  ];
  for (const [folder, path, isHeld] of cases) assert.equal(holdsPath(folder, path), isHeld, `${path} in ${folder}`);
});
