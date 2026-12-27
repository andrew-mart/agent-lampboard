import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://viewer.example/' });
/** The browser the page is in: on a phone, unless a test says so, where nothing opened shows on the viewer's computer. */
const browser = { hostname: 'viewer.example', isPhone: true };
Object.assign(globalThis, {
  window,
  document: window.document,
  location: { get hostname() { return browser.hostname; } },
  localStorage: window.localStorage,
  matchMedia: (/** @type {string} */ query) => ({ matches: browser.isPhone && query === '(pointer: coarse)' }),
});
beforeEach(() => {
  Object.assign(browser, { hostname: 'viewer.example', isPhone: true });
  window.localStorage.clear();
});
const { createComputer } = await import('../public/view/computer.js');

/** @typedef {import('../public/model/machine.js').Machine} Machine */

/** What a viewer tells of its computer that has nothing to offer. @satisfies {Machine} */
const plain = { instance: 'current', port: 7788, editor: false, vscode: false, separator: /** @type {const} */ ('/'), browse: [], computers: [] };
/** @param {Partial<Machine>} told */
const computerOf = (told) => createComputer(Promise.resolve({ ...plain, ...told }));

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

test('A viewer that does not run VS Code offers none, for a folder or for a file', async () => {
  const [withIt, without] = [computerOf({ vscode: true }), computerOf({ vscode: false })];
  const buttons = [withIt, without].map((computer) => computer.folderButtons(() => '/home/ann/shop').inVsCode);
  await settled();

  assert.deepEqual(buttons.map((button) => button.hidden), [false, true]);
  assert.deepEqual([typeof (await withIt.file.vscode), await without.file.vscode], ['function', undefined]);
});

const folder = '/home/ann/shop';
const [folderInBrowser, fileInBrowser] = ['web /vscode/?folder=%2Fhome%2Fann%2Fshop', 'web /api/vscode/open?path=%2Fhome%2Fann%2Fshop%2Fcart.js&line=12'];
const folderThere = `there ${JSON.stringify({ folder })}`;

/**
 * What a folder and then a file at its line open as, on the viewer's computer and in the browser, in order; and how often the
 * browser asked the viewer at its own 127.0.0.1 whether it is there.
 * @param {import('node:test').TestContext} t
 * @param {{ starts?: boolean, isThere?: boolean }} [viewer] - starts: the computer's own VS Code does; isThere: it answers there
 */
async function openedInVsCode(t, { starts = true, isThere = false } = {}) {
  /** @type {string[]} */
  const opened = [];
  let asked = 0;
  const [{ fetch }, { open }] = [globalThis, window];
  t.after(() => void (Object.assign(globalThis, { fetch }), Object.assign(window, { open })));
  globalThis.fetch = async (address, init) => {
    if (String(address).startsWith('http://127.0.0.1')) {
      asked += 1;
      if (!isThere) throw new TypeError('Failed to fetch');
      return Response.json(plain);
    }
    opened.push(`there ${String(init?.body)}`);
    return Response.json({ ok: starts });
  };
  window.open = (url) => (opened.push(`web ${String(url)}`), null);
  const computer = computerOf({ vscode: true });
  const { inVsCode } = computer.folderButtons(() => folder);
  const openFile = await computer.file.vscode;
  await settled();

  inVsCode.click();
  const atOnce = [...opened];
  await settled();
  openFile?.(`${folder}/cart.js`, 12);
  await settled();
  return { opened, atOnce, asked };
}

test('In a browser on the viewer\'s computer VS Code opens there, and in the browser if it does not start', async (t) => {
  browser.isPhone = false;
  browser.hostname = 'localhost';

  const fileThere = `there ${JSON.stringify({ path: `${folder}/cart.js`, line: 12 })}`;
  assert.deepEqual((await openedInVsCode(t)).opened, [folderThere, fileThere]);
  assert.deepEqual((await openedInVsCode(t, { starts: false })).opened, [folderThere, folderInBrowser, fileThere, fileInBrowser]);
});

// a browser lets a page open a tab only straight from a press
test('On a phone, and in a browser known to be elsewhere, VS Code opens in the browser at once', async (t) => {
  const onPhone = await openedInVsCode(t);
  browser.isPhone = false;
  window.localStorage.setItem('viewer.browserPlace', JSON.stringify({ instance: 'current', place: 'elsewhere' }));
  const elsewhere = await openedInVsCode(t);

  const inBrowser = { opened: [folderInBrowser, fileInBrowser], atOnce: [folderInBrowser], asked: 0 };
  assert.deepEqual([onPhone, elsewhere], [inBrowser, inBrowser]);
});

test('A browser that does not know where it is asks as something is opened, once, and opens what is for there', async (t) => {
  browser.isPhone = false;
  const there = await openedInVsCode(t, { isThere: true });
  window.localStorage.clear();
  // a browser that has no permission to give knows no such name
  Object.defineProperty(globalThis.navigator, 'permissions', { configurable: true, value: { query: async () => assert.fail('no such permission') } });
  t.after(() => void Reflect.deleteProperty(globalThis.navigator, 'permissions'));
  const elsewhere = await openedInVsCode(t);

  assert.deepEqual([there.asked, there.opened[0]], [1, folderThere]);
  assert.deepEqual([elsewhere.asked, elsewhere.opened], [1, [folderInBrowser, fileInBrowser]]);
});
