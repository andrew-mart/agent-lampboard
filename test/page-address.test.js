import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPageAddress } from '../public/view/page-address.js';

const noDrawers = { shown: () => undefined };

/**
 * A page at session a.
 * @param {import('node:test').TestContext} t
 */
function pageAtSession(t) {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/#/a' });
  t.after(() => window.close());
  return window;
}

/**
 * Resolves once the page has heard the address change.
 * @param {import('jsdom').DOMWindow} window
 */
function arrival(window) {
  return new Promise((resolve) => window.addEventListener('hashchange', resolve, { once: true }));
}

// In the iPhone's home-screen app the swipe from the left edge is Back: WebKit slides in a picture of the page left and
// at times never takes it away, the page frozen under it. There the page goes to another session in place — nothing to
// go back to, no picture; elsewhere Back goes to the session before
test('pageAddress_Should_GoInPlace_OnlyWhereHistoryIsReplaced', async (t) => {
  /** @type {Record<string, { hash: string, entries: number }>} */
  const after = {};
  for (const history of /** @type {const} */ (['replaced', 'kept'])) {
    const window = pageAtSession(t);
    const address = createPageAddress({ page: window, history, drawers: noDrawers });
    address.go('#/b');
    await arrival(window);
    after[history] = { hash: window.location.hash, entries: window.history.length };
  }

  assert.deepEqual(after, { replaced: { hash: '#/b', entries: 1 }, kept: { hash: '#/b', entries: 2 } });
});

// The session list's links go as the page does: in place in the home-screen app, a page further elsewhere
test('pageAddress_Should_FollowLinksInPage_AsItGoes', async (t) => {
  /** @type {Record<string, { hash: string, entries: number }>} */
  const after = {};
  for (const history of /** @type {const} */ (['replaced', 'kept'])) {
    const window = pageAtSession(t);
    createPageAddress({ page: window, history, drawers: noDrawers }).followLinksIn(window.document);
    const link = window.document.createElement('a');
    link.href = '#/b';
    window.document.body.append(link);
    link.click();
    await arrival(window);
    after[history] = { hash: window.location.hash, entries: window.history.length };
  }

  assert.deepEqual(after, { replaced: { hash: '#/b', entries: 1 }, kept: { hash: '#/b', entries: 2 } });
});

// A click the page took for itself — the open tab touched again shows its buttons — goes nowhere
test('pageAddress_Should_LeaveLinkAlone_When_ItsClickIsTaken', async (t) => {
  const window = pageAtSession(t);
  createPageAddress({ page: window, history: 'replaced', drawers: noDrawers }).followLinksIn(window.document);
  const link = window.document.createElement('a');
  link.href = '#/b';
  link.addEventListener('click', (event) => event.preventDefault());
  window.document.body.append(link);

  link.click();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(window.location.hash, '#/a');
});

/**
 * A page at session a, with a prompt's box, a form over it, and a list to press in; what is asked for on it leads to a new tab.
 * @param {import('node:test').TestContext} t
 */
function pageAsking(t) {
  const window = pageAtSession(t);
  const { document } = window;
  document.body.innerHTML = '<textarea id="box"></textarea><form id="form"><input id="name"><button id="open">Open</button></form><input id="search"><textarea id="terminal"></textarea>';
  /** The drawer slid in over the page. @type {string | undefined} */
  let drawer;
  const address = createPageAddress({ page: window, history: 'kept', drawers: { shown: () => drawer } });
  /** @param {string} id */
  const field = (id) => {
    const found = document.getElementById(id);
    assert.ok(found instanceof window.HTMLElement);
    return found;
  };
  /** Another session opened by a link. @param {string} hash */
  const open = async (hash) => {
    window.location.hash = hash;
    await arrival(window);
  };
  /** @param {HTMLElement} element @param {string} key @param {KeyboardEventInit} [held] */
  const press = (element, key, held = {}) => void element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, ...held }));
  /** A word written in a field. @param {string} id */
  const writeIn = (id) => void field(id).dispatchEvent(new window.Event('input', { bubbles: true }));
  /** @param {string | undefined} name */
  const slideIn = (name) => {
    drawer = name;
  };
  return { window, address, open, field, press, writeIn, slideIn };
}
/** @typedef {ReturnType<typeof pageAsking>} Asking */

/** @type {Readonly<Record<string, { does: (page: Asking) => void | Promise<void>, isLed: boolean }>>} */
const meanwhile = {
  'waits for it': { does: () => undefined, isLed: true },
  'has opened another session': { does: ({ open }) => open('#/b'), isLed: false },
  'has opened another session, and is back': { does: async ({ open }) => { await open('#/b'); await open('#/a'); }, isLed: false },
  'writes on in the box': { does: ({ writeIn }) => writeIn('box'), isLed: false },
  'has gone to another field, nothing written in it yet': { does: ({ field }) => field('search').focus(), isLed: false },
  'has gone to a button': { does: ({ field }) => field('open').focus(), isLed: true },
  // a terminal's program gets the keys, and no field tells of them; neither does one, the box not being there yet
  'types on in a terminal': { does: ({ press, field }) => press(field('terminal'), 'l'), isLed: false },
  'types where no field is': { does: ({ press, window }) => press(window.document.body, 'l'), isLed: false },
  // following, or a tab that goes on with another session: it is none of the reader's doing
  'is shown another session by the page itself': { does: async ({ window, address }) => { address.goByItself('#/b', { withCursor: false }); await arrival(window); }, isLed: true },
  'has slid a drawer in': { does: ({ slideIn }) => slideIn('sessions'), isLed: false },
  'reads on by the keys': { does: ({ press, window }) => { for (const key of ['PageDown', 'ArrowUp', ' ', 'Shift']) press(window.document.body, key); }, isLed: true },
  'copies what is there': { does: ({ press, window }) => { press(window.document.body, 'c', { ctrlKey: true }); press(window.document.body, 'c', { metaKey: true }); }, isLed: true },
};
for (const [what, { does, isLed }] of Object.entries(meanwhile)) {
  test(`What was asked for ${isLed ? 'leads' : 'does not lead'} a reader who ${what}`, async (t) => {
    const page = pageAsking(t);
    page.field('box').focus();
    const lead = page.address.willLead();
    await does(page);
    const stood = page.window.location.hash;

    const isGoing = lead('#/pane/new');

    assert.deepEqual([isGoing, page.window.location.hash], isLed ? [true, '#/pane/new'] : [false, stood]);
  });
}

test('What is asked for in a form leads a reader who writes on there, and none who writes beside it', async (t) => {
  /** @param {(page: Asking) => void} does */
  const isLedOnceIt = (does) => {
    const page = pageAsking(t);
    page.field('open').focus();
    const lead = page.address.willLead(page.field('form'));
    does(page);
    return lead('#/pane/new');
  };

  const led = [
    isLedOnceIt(({ field, press, writeIn }) => { field('name').focus(); press(field('name'), 'r'); writeIn('name'); }),
    isLedOnceIt(({ writeIn }) => writeIn('box')),
    isLedOnceIt(({ field }) => field('box').focus()),
  ];

  assert.deepEqual(led, [true, false, false]);
});

test('What is asked for in a drawer leads with that open still, or put away, and not with the other slid in', (t) => {
  const page = pageAsking(t);
  /** @param {string | undefined} since */
  const isLedWith = (since) => {
    page.slideIn('sessions');
    const lead = page.address.willLead();
    page.slideIn(since);
    return lead('#/pane/new');
  };

  assert.deepEqual([isLedWith('sessions'), isLedWith(undefined), isLedWith('outline')], [true, true, false]);
});

test('What the page goes to may take the cursor while its reader writes nothing: what they open, and with leave what the page goes to by itself', async (t) => {
  const { window, address, open, press } = pageAsking(t);
  /** @param {boolean} withCursor */
  const goesByItself = async (withCursor) => {
    address.goByItself('#/b', { withCursor });
    await arrival(window);
  };
  /** Whether it may, and does still once a letter was typed. */
  const mayAtFirstAndThen = () => {
    const atFirst = address.mayTakeCursor();
    press(window.document.body, 'd');
    return [atFirst, address.mayTakeCursor()];
  };
  const asThePageOpened = mayAtFirstAndThen();

  await goesByItself(false);
  const withoutLeave = mayAtFirstAndThen();
  await open('#/a');
  const opened = mayAtFirstAndThen();
  await goesByItself(true);
  const withLeave = mayAtFirstAndThen();
  // gone to by the page itself before, and opened by its reader now
  await open('#/a');
  press(window.document.body, 'd');
  await open('#/b');
  const comeBackTo = mayAtFirstAndThen();

  const whileNothingIsWritten = [true, false];
  assert.deepEqual([asThePageOpened, withoutLeave, opened, withLeave, comeBackTo], [whileNothingIsWritten, [false, false], whileNothingIsWritten, whileNothingIsWritten, whileNothingIsWritten]);
});
