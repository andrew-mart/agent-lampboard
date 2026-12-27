import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM, VirtualConsole } from 'jsdom';

const html = (await readFile(new URL('../public/index.html', import.meta.url), 'utf8')).replace(/\{\{\w+\}\}/g, '');

// A module of the page is not to be had: the viewer is gone, or was updated just as the page came. Nothing of the page's own
// runs then to say so, and an app on a phone's home screen has no way to load it anew
test('A page whose script does not come says so, and a press loads it anew', () => {
  /** What jsdom cannot do, and was asked to. @type {string[]} */
  const wanted = [];
  const virtualConsole = new VirtualConsole().on('jsdomError', (error) => wanted.push(error.message));
  const { document, Event } = new JSDOM(html, { url: 'http://localhost/#/1', runScripts: 'dangerously', virtualConsole }).window;
  const says = () => document.querySelector('[role="alert"]:not([hidden])')?.textContent?.replace(/\s+/g, ' ').trim();
  const before = says();

  document.querySelector('script[type="module"]')?.dispatchEvent(new Event('error'));
  const after = says();
  document.querySelector('button')?.click();

  assert.deepEqual([before, after], [undefined, 'The page did not load whole: the viewer is out of reach, or was updated meanwhile. Reload']);
  assert.match(wanted.join(), /navigation/);
});
