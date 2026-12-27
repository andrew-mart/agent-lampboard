import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// the icons are drawn as their module loads: the DOM is set up first
Object.assign(globalThis, { window, document: window.document });
const { createPathOpener } = await import('../public/view/path-opener.js');
const { pageAround } = await import('../test-support/around-view.js');
const around = pageAround(window);

/** @typedef {import('../public/model/browse.js').Browsed} Browsed */

/** @param {string} path @param {readonly string[]} names - a folder's ends with a slash @returns {Browsed} */
const folder = (path, names) => ({ ok: true, kind: 'folder', path, entries: names.map((name) => (name.endsWith('/') ? { name: name.slice(0, -1), kind: 'folder' } : { name, kind: 'file' })), more: false });

/** What the viewer finds on its disk, by the path asked for. @type {Readonly<Record<string, Browsed>>} */
const disk = {
  '/srv/projects/': folder('/srv/projects', ['shop/', 'web/', '.cache/', 'todo.md']),
  '/srv/projects/shop': folder('/srv/projects/shop', ['src/', 'README.md']),
  '/srv/projects/shop/': folder('/srv/projects/shop', ['src/', 'README.md']),
  '/srv/projects/shop/README.md': { ok: true, kind: 'file', path: '/srv/projects/shop/README.md' },
  '/srv/projects/database/': { ok: false, error: 'no-access' },
};

/** What the viewer says of a path nothing on its disk is at. @param {string} path @returns {Browsed} */
const refused = (path) => ({ ok: false, error: !path.startsWith('/') ? 'not-absolute' : path.startsWith('/srv/projects/') ? 'not-found' : 'outside' });

/**
 * The opener on a page of a viewer given these folders, what it opens and what it asks the viewer recorded.
 * @param {{ given?: readonly string[], elsewhere?: Promise<readonly string[]>, look?: (path: string) => Promise<Browsed | undefined>, byTouch?: boolean }} [parts]
 */
async function opener({ given = ['/srv/projects', '/srv/notes'], elsewhere = Promise.resolve([]), look = async (path) => disk[path] ?? refused(path), byTouch = false } = {}) {
  /** @type {string[]} */
  const asked = [];
  /** @type {unknown[]} */
  const opened = [];
  Object.assign(globalThis, { matchMedia: () => ({ matches: byTouch }) });
  const { button, element } = createPathOpener({
    folders: Promise.resolve(given),
    foldersElsewhere: elsewhere,
    look: (path) => {
      asked.push(path);
      return look(path);
    },
    openFile: (target) => void opened.push(target),
    openFolder: (path) => void opened.push(path),
    iconOf: () => window.document.createElement('span'),
  }, around.overlays);
  window.document.body.replaceChildren(button, element);
  await settled();
  const field = element.querySelector('input');
  assert.ok(field instanceof window.HTMLInputElement);
  const offers = () => [...element.querySelectorAll('.path-offer')].flatMap((row) => (row instanceof window.HTMLElement ? [row] : []));
  return {
    button,
    element,
    field,
    asked,
    opened,
    isOpen: () => element.closest('[hidden]') === null,
    offered: () => offers().map((row) => row.textContent),
    marked: () => offers().filter((row) => row.getAttribute('aria-selected') === 'true').map((row) => row.textContent),
    told: () => element.querySelector('.path-opener-told')?.textContent,
    /** @param {string} name */
    async pick(name) {
      const row = offers().find((one) => one.textContent === name);
      assert.ok(row, `${name} is not offered`);
      row.click();
      await settled();
    },
    /** @param {string} path */
    async type(path) {
      field.value = path;
      field.dispatchEvent(new window.Event('input', { bubbles: true }));
      await settled();
    },
    /** @param {string} key */
    async press(key) {
      const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      field.dispatchEvent(event);
      await settled();
      return event;
    },
  };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

test('From the folders given a file is gone to folder by folder, each shown with what is in it', async () => {
  const page = await opener();
  const before = page.isOpen();

  page.button.click();
  const start = page.offered();
  await page.pick('/srv/projects');
  const inProjects = [page.field.value, page.offered()];
  await page.pick('shop');
  const inShop = [page.field.value, page.offered()];
  await page.pick('README.md');

  assert.deepEqual(
    { before, start, inProjects, inShop, opened: page.opened, after: page.isOpen() },
    {
      before: false,
      start: ['/srv/projects', '/srv/notes'],
      // a hidden folder is offered once its dot is typed
      inProjects: ['/srv/projects/', ['shop', 'web', 'todo.md']],
      inShop: ['/srv/projects/shop/', ['src', 'README.md']],
      opened: [{ path: '/srv/projects/shop/README.md', line: undefined, endLine: undefined }],
      after: false,
    },
  );
});

test('Enter opens what the path typed leads to: a file at its line, a folder with its files', async () => {
  const page = await opener();

  page.button.click();
  await page.type(' "/srv/projects/shop/README.md:12-14" ');
  await page.press('Enter');
  const afterFile = page.isOpen();
  page.button.click();
  const anew = [page.field.value, page.offered()];
  await page.type('/srv/projects/shop');
  await page.press('Enter');

  assert.deepEqual(
    { opened: page.opened, afterFile, anew, afterFolder: page.isOpen() },
    { opened: [{ path: '/srv/projects/shop/README.md', line: 12, endLine: 14 }, '/srv/projects/shop'], afterFile: false, anew: ['', ['/srv/projects', '/srv/notes']], afterFolder: false },
  );
});

test('What does not open tells why, and so does a folder there is no going into', async () => {
  const page = await opener({ look: async (path) => (path === '/srv/projects/slow.md' ? undefined : (disk[path] ?? refused(path))) });
  /** @param {string} path */
  const enter = async (path) => {
    await page.type(path);
    await page.press('Enter');
    return page.told();
  };
  page.button.click();

  const nothingThere = await enter('/srv/projects/shop/nothing.md');
  // typed on, it is told of no more
  await page.type('/srv/projects/shop/README');
  const typedOn = page.told();
  const outside = await enter('/etc/passwd');
  const told = [nothingThere, outside, await enter('shop/README.md'), await enter('/srv/projects/slow.md')];
  await page.type('/srv/projects/database/');
  told.push(page.told());

  assert.deepEqual({ each: new Set(told).size, blank: told.filter((words) => words === '' || words === undefined), typedOn, opened: page.opened, open: page.isOpen(), kept: page.field.value }, { each: 5, blank: [], typedOn: '', opened: [], open: true, kept: '/srv/projects/database/' });
  // where files do open
  assert.match(outside ?? '', /\/srv\/projects.*\/srv\/notes/);
});

test('By the keys alone: ↓ and ↑ mark an offer, Enter takes it, Tab completes the path by it — or by the first', async () => {
  const page = await opener();
  page.button.click();

  await page.press('Tab');
  const completed = page.field.value;
  // past the last to the first again, and back
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp']) await page.press(key);
  const marked = page.marked();
  await page.press('ArrowDown');
  await page.press('Enter');
  const wentInto = [page.field.value, page.marked()];
  // in a folder come into nothing is marked: Enter opens the folder itself
  await page.press('Enter');

  assert.deepEqual({ completed, marked, wentInto, opened: page.opened }, { completed: '/srv/projects/', marked: ['todo.md'], wentInto: ['/srv/projects/shop/', []], opened: ['/srv/projects/shop'] });
});

test('A file completed by Tab waits for Enter; with nothing to complete Tab goes on through the page', async () => {
  const page = await opener();
  page.button.click();

  await page.type('/srv/projects/shop/R');
  await page.press('Tab');
  const completed = [page.field.value, page.opened.length];
  await page.press('Enter');
  page.button.click();
  await page.type('/srv/projects/x');
  const passed = !(await page.press('Tab')).defaultPrevented;

  assert.deepEqual({ completed, opened: page.opened, passed }, { completed: ['/srv/projects/shop/README.md', 0], opened: [{ path: '/srv/projects/shop/README.md', line: undefined, endLine: undefined }], passed: true });
});

// The page's own Escape stops the agent. Selecting the path by a mouse let go past the edge is no press beside it. In Safari a
// button has no focus as it is pressed, and gets it back all the same
test('Escape, × and a press beside it put it away, the focus going back and the agent at work as it was', async () => {
  const page = await opener();
  /** @param {() => void} act */
  const after = (act) => {
    around.press(page.button, { takesFocus: false });
    act();
    return { open: page.isOpen(), focus: window.document.activeElement === page.button ? 'button' : window.document.activeElement === page.field ? 'field' : 'lost' };
  };

  const states = {
    escape: after(() => around.escape()),
    escapeBehindIt: after(() => around.escape(window.document.body)),
    cross: after(() => around.press(page.element.querySelector('.path-opener-close'))),
    beside: after(() => around.press(page.element)),
    selecting: after(() => around.press(page.field, { letGoOn: page.element })),
  };

  const away = { open: false, focus: 'button' };
  assert.deepEqual({ ...states, agentStopped: around.agentStopped() }, { escape: away, escapeBehindIt: away, cross: away, beside: away, selecting: { open: true, focus: 'field' }, agentStopped: 0 });
});

test('A viewer given no folders has no button for it', async () => {
  assert.deepEqual([(await opener({ given: [] })).button.hidden, (await opener()).button.hidden], [true, false]);
});

// Over a slow link the answers come late, and not in turn
test('What was asked for before does not take the place of what is typed now, nor open once put away', async () => {
  /** @type {Map<string, (found: Browsed | undefined) => void>} */
  const waiting = new Map();
  const page = await opener({ look: (path) => new Promise((answer) => waiting.set(path, answer)) });
  /** @param {string} path */
  const answer = async (path) => {
    waiting.get(path)?.(disk[path]);
    await settled();
  };
  page.button.click();

  await page.type('/srv/projects/');
  await page.type('/srv/projects/shop/');
  await answer('/srv/projects/shop/');
  await answer('/srv/projects/');
  const offered = page.offered();
  await page.type('/srv/projects/shop');
  await page.press('Enter');
  await page.press('Escape');
  await answer('/srv/projects/shop');

  assert.deepEqual({ offered, opened: page.opened }, { offered: ['src', 'README.md'], opened: [] });
});

test('Typed on in a folder, what is offered goes by what came of it, the viewer not asked again', async () => {
  const page = await opener();
  page.button.click();

  await page.type('/srv/projects/');
  await page.type('/srv/projects/s');
  const narrowed = page.offered();
  await page.type('/srv/projects/.');

  assert.deepEqual({ narrowed, hidden: page.offered(), asked: page.asked }, { narrowed: ['shop'], hidden: ['.cache'], asked: ['/srv/projects/'] });
});

// By a finger there is no Enter: a button opens what the field has, as the keyboard's own key does
test('Open does what Enter does; by it a folder come into opens with its files', async () => {
  const page = await opener();
  page.button.click();

  await page.pick('/srv/projects');
  await page.pick('shop');
  page.element.querySelector('.path-opener-open')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await settled();

  assert.deepEqual({ opened: page.opened, open: page.isOpen() }, { opened: ['/srv/projects/shop'], open: false });
});

test('Of a folder of very many the first are offered, and how many more there are', async () => {
  const page = await opener({ look: async () => folder('/srv/projects', Array.from({ length: 250 }, (_, at) => `log-${at}.txt`)) });
  page.button.click();

  await page.type('/srv/projects/');
  const all = { offered: page.offered().length, more: page.element.querySelector('.path-opener-more')?.textContent };
  await page.type('/srv/projects/log-24');

  assert.equal(all.offered, 200);
  assert.match(all.more ?? '', /\b50\b/);
  assert.deepEqual([page.offered().length, page.element.querySelector('.path-opener-more')], [11, null]);
});

// By a finger the keyboard would take half the screen from what is offered: it comes up once the field is pressed
test('The path is typed at once where there is a keyboard, and once its field is pressed by a finger', async () => {
  const focused = async (/** @type {boolean} */ byTouch) => {
    const page = await opener({ byTouch });
    page.button.click();
    return window.document.activeElement === page.field;
  };

  assert.deepEqual([await focused(false), await focused(true)], [true, false]);
});

// By a finger there is no wiping the path's end: a button goes back a folder
test('Up goes back to the folder over the one come into, and over one given to the choice of them', async () => {
  const page = await opener();
  const up = page.element.querySelector('.path-opener-up');
  assert.ok(up instanceof window.HTMLButtonElement);
  const goUp = async () => {
    up.click();
    await settled();
    return [page.field.value, page.offered()];
  };
  page.button.click();
  const atStart = up.disabled;
  await page.pick('/srv/projects');
  await page.pick('shop');

  assert.deepEqual(
    { atStart, inShop: up.disabled, once: await goUp(), twice: await goUp(), atStartAgain: up.disabled },
    { atStart: true, inShop: false, once: ['/srv/projects/', ['shop', 'web', 'todo.md']], twice: ['', ['/srv/projects', '/srv/notes']], atStartAgain: true },
  );
});

// Over a slow link the keys do not wait for what is offered: until it comes, what was offered before is no more to take
test('A path completed opens by Enter at once, what it goes on to being on its way still', async () => {
  /** @type {Map<string, (found: Browsed | undefined) => void>} */
  const waiting = new Map();
  const page = await opener({ look: (path) => new Promise((answer) => waiting.set(path, answer)) });
  page.button.click();
  await page.type('/srv/projects/');
  waiting.get('/srv/projects/')?.(disk['/srv/projects/']);
  await settled();

  await page.press('ArrowDown');
  await page.press('Tab');
  const again = await page.press('Tab');
  const completed = [page.field.value, again.defaultPrevented];
  await page.press('Enter');
  waiting.get('/srv/projects/shop/')?.(disk['/srv/projects/shop/']);
  await settled();

  assert.deepEqual({ completed, opened: page.opened }, { completed: ['/srv/projects/shop/', true], opened: ['/srv/projects/shop'] });
});

// Told once their viewers answer: one asleep holds up nothing of what is here
test('The folders of other computers are offered after the viewer\'s own, as soon as they are told', async () => {
  /** @type {(folders: readonly string[]) => void} */
  let tell = () => undefined;
  const page = await opener({ given: [], elsewhere: new Promise((done) => (tell = done)), look: async () => folder('D:/dev/', ['shop/']) });
  const before = page.button.hidden;
  tell(['D:\\dev']);
  await settled();
  page.button.click();
  await settled();

  assert.deepEqual({ before, after: page.button.hidden, offered: page.offered() }, { before: true, after: false, offered: ['D:\\dev'] });
  await page.type('D:/dev/');
  assert.deepEqual(page.offered(), ['shop']);
});

test('A path on a computer that does not answer says so, and not that nothing is there', async () => {
  const page = await opener({ given: ['/srv/projects', 'D:\\dev'], look: async () => ({ ok: false, error: 'computer-away' }) });
  page.button.click();
  await page.type('D:\\dev\\app.ts');

  assert.match(page.told() ?? '', /computer.*not answer/);
});
