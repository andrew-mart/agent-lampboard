import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openPage } from '../test-support/page.js';

// Nothing the page shows need differ for either: an error a listener throws goes to the browser's console, and a question
// with no answer is one of a viewer out of reach
test('What goes wrong in a page fails the test it is open in: an error, a question that its viewer does not answer', () => {
  const script = `
    import { test } from 'node:test';
    import { openPage } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '..', 'test-support', 'page.js')).href)};
    test('an error', async (t) => {
      const page = await openPage(t, {});
      window.addEventListener('focus', () => { throw new Error('thrown by a listener'); });
      await page.isComeBackTo();
    });
    test('a question', async (t) => {
      const page = await openPage(t, {});
      void fetch('/api/machines');
      await page.isComeBackTo();
    });
    test('a test that fails by itself', async (t) => {
      await openPage(t, {});
      console.error('told on the console');
      throw new Error('its own');
    });
  `;

  // told as to a person, not as to the run of tests this one is in
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined };
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env });

  assert.match(run.stdout, /fail 3/);
  assert.match(run.stdout, /The page went wrong: Error: thrown by a listener/);
  assert.match(run.stdout, /The page went wrong: Error: It asked for GET \/api\/machines, which the viewer in memory does not answer/);
  assert.match(run.stdout, /The page went wrong: told on the console/);
});

test('A test that names a request its viewer does not answer is told so: nothing would ever come of it', async (t) => {
  const page = await openPage(t, {});

  assert.throws(() => page.viewer.answers('GET /api/machines', {}), /does not answer GET \/api\/machines/);
});

// A package measures its own work by the clock and warns of a slow one: a busy machine is not to fail a test
test('Time goes by for a page as its test lets it, whichever way it is read', async (t) => {
  const page = await openPage(t, {});
  const read = () => [Date.now(), performance.now()];
  const [date, sinceOpened] = read();

  await page.passes(1000);

  assert.deepEqual(read(), [Number(date) + 1000, Number(sinceOpened) + 1000]);
});

test('A page that never comes to rest fails its test, and does not keep it waiting', async (t) => {
  const page = await openPage(t, {});
  const draw = () => void requestAnimationFrame(draw);
  draw();

  await assert.rejects(page.isComeBackTo(), /never comes to rest/);
});

// Its clock among them: one that stands still would stop whatever else the process waits for. A storage of its own, by the
// name a browser has for one, comes with later versions of Node
test('The names a page lends to its scripts take the place of those Node has, and are gone with it', async (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: 'the storage of Node' });
  const read = () => [globalThis.setTimeout, globalThis.Date, globalThis.localStorage];
  const before = read();

  await t.test('a page', async (t) => {
    await openPage(t, {});
    read().forEach((lent, at) => assert.notEqual(lent, before[at]));
  });

  assert.deepEqual([...read(), typeof globalThis.document], [...before, 'undefined']);
  if (storage === undefined) Reflect.deleteProperty(globalThis, 'localStorage');
  else Object.defineProperty(globalThis, 'localStorage', storage);
});
