import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://viewer.example/' });
Object.assign(globalThis, { window, document: window.document, location: window.location, localStorage: window.localStorage });
// a phone's browser: what is opened from there does not show on the viewer's computer
globalThis.matchMedia = /** @type {typeof matchMedia} */ (/** @type {unknown} */ ((/** @type {string} */ query) => ({ matches: query === '(pointer: coarse)' })));
const { createComputer } = await import('../public/view/computer.js');

/** @typedef {import('../public/model/machine.js').Machine} Machine */

/** The computer as its viewer tells of it. @param {Partial<Machine>} told */
const computerOf = (told) => createComputer(Promise.resolve({ instance: 'current', port: 7788, editor: false, vscode: false, separator: /** @type {const} */ ('/'), browse: [], computers: [], ...told }));

/** Lets what was started on its own come to its end. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The computer's power buttons in a menu, with the browser's dialogs and requests in the test's hands.
 * @param {import('node:test').TestContext} t
 * @param {Partial<Machine>} offered
 * @param {() => Promise<Response>} answer
 */
async function powerMenu(t, offered, answer) {
  const menu = window.document.createElement('div');
  menu.append(computerOf(offered).powerButtons());
  /** @type {unknown[]} */
  const requests = [];
  /** @type {string[]} */
  const alerts = [];
  const { confirm, alert } = window;
  const { fetch } = globalThis;
  t.after(() => { globalThis.fetch = fetch; Object.assign(window, { confirm, alert }); });
  globalThis.fetch = async (url, init) => {
    requests.push([url, init?.method, new Headers(init?.headers).get('X-Viewer'), JSON.parse(String(init?.body))]);
    return answer();
  };
  window.alert = (text) => void alerts.push(String(text));
  await settled();
  return { requests, alerts, buttons: [...menu.querySelectorAll('button')], menu };
}

test('The menu offers only what the viewer may do with its computer', async (t) => {
  const answer = async () => new Response('{"ok":true}');
  const labels = async (/** @type {Partial<Machine>} */ offered) => (await powerMenu(t, offered, answer)).buttons.map((one) => one.textContent);
  assert.deepEqual(await labels({ sleep: 'Desk', hibernate: 'Desk' }), ['Put Desk to sleep…', 'Hibernate Desk…']);
  assert.deepEqual(await labels({ hibernate: 'Desk' }), ['Hibernate Desk…']);
  assert.equal((await powerMenu(t, {}, answer)).menu.childElementCount, 0);
});

for (const [index, action] of ['sleep', 'hibernate'].entries()) {
  test(`The menu asks before the single request to ${action}`, async (t) => {
    const { buttons, requests } = await powerMenu(t, { sleep: 'Desk', hibernate: 'Desk' }, async () => new Response('{"ok":true}'));
    window.confirm = () => false;
    buttons[index]?.click();
    assert.deepEqual(requests, []);
    window.confirm = (text) => String(text).includes('Desk');
    buttons[index]?.click();
    buttons[index]?.click();
    assert.deepEqual(requests, [[`/api/${action}`, 'POST', '1', { instance: 'current', confirm: true }]]);
  });
}

// A computer that fell asleep takes the connection with it: the request then ends in nothing, or in the gateway's error page
test('The menu tells only of a computer that stayed awake, not of the connection lost with one that fell asleep', async (t) => {
  /** @type {readonly (readonly [string, () => Promise<Response>, number])[]} */
  const ends = [
    ['refused', async () => new Response('{"ok":false}', { status: 503 }), 1],
    ['connection lost', async () => { throw new TypeError('Failed to fetch'); }, 0],
    ['gateway timeout', async () => new Response('<h1>A timeout occurred</h1>', { status: 524 }), 0],
    ['woken up', async () => new Response('{"ok":true}'), 0],
  ];
  for (const [name, answer, told] of ends) {
    const { buttons, alerts } = await powerMenu(t, { sleep: 'Desk' }, answer);
    window.confirm = () => true;
    buttons[0]?.click();
    await settled();
    assert.equal(alerts.length, told, name);
    assert.equal(buttons[0]?.disabled, false, name);
  }
});

test('On a phone a folder, and a file at its line, open in VS Code in the browser, if the viewer runs it', async (t) => {
  const { open } = window;
  t.after(() => void (window.open = open));
  /** @type {string[]} */
  const opened = [];
  window.open = (url) => (opened.push(String(url)), null);
  const [withIt, without] = [computerOf({ vscode: true }), computerOf({ vscode: false })];
  const [button, noButton] = [withIt, without].map((computer) => computer.folderButtons(() => '/home/ann/shop').inVsCode);
  await settled();

  button?.click();
  (await withIt.file.vscode)?.('/home/ann/shop/src/cart.js', 12);
  await settled();

  assert.deepEqual([button?.hidden, noButton?.hidden, await without.file.vscode], [false, true, undefined]);
  assert.deepEqual(opened, ['/vscode/?folder=%2Fhome%2Fann%2Fshop', '/api/vscode/open?path=%2Fhome%2Fann%2Fshop%2Fsrc%2Fcart.js&line=12']);
});
