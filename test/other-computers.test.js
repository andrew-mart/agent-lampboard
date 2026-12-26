import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOtherComputers } from '../public/view/other-computers.js';

const viewer = { instance: '6f1c2a3b-0000-4000-8000-000000000001', port: 7788, editor: false, vscode: false, separator: /** @type {const} */ ('/'), browse: ['/srv'] };
const pc = { name: 'PC', folders: ['D:/'] };

/**
 * What the page knows of a viewer's other computers, and how many times it asked who of them answers.
 * @param {readonly import('../public/model/computers.js').OtherComputer[]} computers
 * @param {readonly import('../public/model/computers.js').ComputerNow[]} now
 */
function computersOf(computers, now) {
  let asked = 0;
  const known = createOtherComputers(Promise.resolve({ ...viewer, computers }), async () => {
    asked++;
    return now;
  });
  return { ...known, asked: () => asked };
}

test('A path is on the computer the viewer tells, which answers or not as it is asked', async () => {
  const awake = computersOf([pc], [{ name: 'PC', answers: true, browse: ['D:\\dev'] }]);
  const asleep = computersOf([pc], [{ name: 'PC', answers: false, browse: [] }]);
  await awake.browse;

  assert.deepEqual([awake.nameOf('D:/dev/app.ts'), awake.nameOf('/srv/app.ts')], ['PC', undefined]);
  assert.deepEqual([await awake.answers('PC'), await asleep.answers('PC')], [true, false]);
  assert.deepEqual([await awake.browse, await asleep.browse], [['D:\\dev'], []]);
});

// The viewer itself out of reach is told apart already: the computer is not to blame for it
test('A computer nothing is known of is not said to be silent', async () => {
  assert.equal(await computersOf([pc], []).answers('PC'), true);
});

test('A viewer with no other computers is not asked about them', async () => {
  const none = computersOf([], []);

  assert.deepEqual([await none.browse, none.asked()], [[], 0]);
});
