import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM, VirtualConsole } from 'jsdom';

const template = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const html = template
  .replace('{{modulePreloads}}', '<link rel="modulepreload" href="/b/1/view/list.js"><link rel="modulepreload" href="/b/1/view/feed.js">')
  .replaceAll('{{assets}}', '/b/1')
  .replace(/\{\{\w+\}\}/g, '');

// A module of the page is not to be had: the viewer is gone, or was updated just as the page came. Nothing of the page's own
// runs then to say so, and an app on a phone's home screen has no way to load it anew. Safari does not ask again for a module
// that failed once, however often the page is loaded anew, unless it was fetched meanwhile; and it does not tell of each
test('A page whose script does not come says so, and a press has all it starts with fetched and loads it anew', async () => {
  /** What jsdom cannot do, and was asked to. @type {string[]} */
  const wanted = [];
  const virtualConsole = new VirtualConsole().on('jsdomError', (error) => wanted.push(error.message));
  const { window } = new JSDOM(html, { url: 'http://localhost/#/1', runScripts: 'dangerously', virtualConsole });
  const { document } = window;
  /** @type {string[]} */
  const fetched = [];
  Object.assign(window, {
    fetch: async (/** @type {string} */ address) => {
      fetched.push(new URL(address).pathname);
      throw new TypeError('Failed to fetch');
    },
  });
  const says = () => document.querySelector('[role="alert"]:not([hidden])')?.textContent?.replace(/\s+/g, ' ').trim();
  const before = says();

  document.querySelector('script[type="module"]')?.dispatchEvent(new window.Event('error'));
  const after = says();
  document.querySelector('button')?.click();
  await delay(20);

  assert.deepEqual([before, after], [undefined, 'The page did not load whole: the viewer is out of reach, or was updated meanwhile. Reload']);
  assert.deepEqual(['/b/1/style.css', '/b/1/view/list.js', '/b/1/view/feed.js', '/b/1/app.js'].filter((file) => !fetched.includes(file)), []);
  assert.match(wanted.join(), /navigation/);
  window.close();
});
