// What the commands of an agent name from the folder that they ran in (server/named-paths.js). The whole paths that its tools name are
// tested with what is made of them, the work trees of a session (work-trees.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathsFrom } from '../server/named-paths.js';

/** @param {string} command @param {string} [cwd] */
const ran = (command, cwd = '/shop') => ({ type: 'assistant', cwd, message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command, description: 'Look into docs/plan' } }] } });
const linux = { platform: 'linux', home: '/home/ann' };

test('What a command names from the folder that it ran in is told from there, as the computer writes its paths', () => {
  assert.deepEqual(pathsFrom(ran('cat src/cart.js ./api/v1 && diff "../bank/a.js" src/cart.js'), linux), ['/shop/src/cart.js', '/shop/api/v1', '/bank/a.js']);
  assert.deepEqual(pathsFrom(ran('type src\\cart.js', 'D:\\shop'), { platform: 'win32', home: 'C:\\Users\\ann' }), ['D:\\shop\\src\\cart.js']);
});

test('A whole path, an address, and what a command writes into a file name nothing from there', () => {
  assert.deepEqual(pathsFrom(ran("cat /bank/src/b.js; curl https://shop.example/api/cart\ncat > notes.md <<'END'\nSee src/old.js\nEND\nls test/unit"), linux), ['/shop/test/unit']);
  assert.deepEqual(pathsFrom({ ...ran('ls src/cart'), cwd: undefined }, linux), []);
});
