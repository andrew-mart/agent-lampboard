import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { parseHerdrLayout } from '../public/model/herdr.js';
import { parseSessions } from '../public/model/session-list.js';
import { createPageState } from '../public/view/page-state.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://viewer.example/' });
/** The screen: a wide one unless a test says so. */
const screen = { isNarrow: false };
/** Who is to hear what their user sees of the head: how busy the computer is, is asked for only while it is in view. @type {Set<(entries: { isIntersecting: boolean }[]) => void>} */
const watchers = new Set();
Object.assign(window, {
  matchMedia: (/** @type {string} */ query) => ({ matches: query.includes('max-width') && screen.isNarrow, addEventListener: () => undefined, removeEventListener: () => undefined }),
  IntersectionObserver: class {
    /** @param {(entries: { isIntersecting: boolean }[]) => void} seen */
    constructor(seen) {
      this.observe = () => void watchers.add(seen);
      this.disconnect = () => void watchers.delete(seen);
    }
  },
});
// the icons and what draws the tables look for the DOM as their modules load: it is set up first
Object.assign(globalThis, {
  window, document: window.document, location: window.location, localStorage: window.localStorage, matchMedia: window.matchMedia,
  NodeFilter: window.NodeFilter, HTMLElement: window.HTMLElement, HTMLButtonElement: window.HTMLButtonElement,
});
/** What the viewer was asked for. @type {string[]} */
const asked = [];
globalThis.fetch = async (/** @type {string | URL | Request} */ address) => (asked.push(String(address)), Response.json({}));
const { createComputer } = await import('../public/view/computer.js');
const { createHeads } = await import('../public/view/heads.js');
const { createOverlays } = await import('../public/view/overlays.js');

const id = '6f1c2a3b-5d4e-4f60-8a7b-9c0d1e2f3a4b';
/**
 * herdr with a workspace of two tabs: a shell, which it shows, and one with a pane — of the session, unless told.
 * @param {object} [pane]
 * @param {object} [tab]
 */
const herdrWith = (pane = { agent: 'claude', session: id }, tab = {}) => ({
  layout: parseHerdrLayout({
    herdr: true,
    workspaces: [{
      id: 'w2', number: 1, label: 'web', status: 'idle', activeTab: 'w2:t1',
      tabs: [
        { id: 'w2:t1', number: 1, label: 'shell', status: 'unknown', panes: [{ id: 'w2:p1', status: 'unknown' }] },
        { id: 'w2:t2', number: 2, label: 'tests', status: 'idle', panes: [{ id: 'w2:p2', status: 'idle', activity: 5, ...pane }], ...tab },
      ],
    }],
  }),
});
const noTab = { layout: parseHerdrLayout({ herdr: true, workspaces: [] }) };

const notHere = () => assert.fail('nothing here opens the side panel');

/** Lets what was asked for come, and what follows begin. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The heads of a page, and what they had done.
 * @param {import('node:test').TestContext} t
 */
function headsOf(t) {
  asked.length = 0;
  const state = createPageState();
  /** @type {unknown[]} */
  const done = [];
  const heads = createHeads({
    state,
    herdr: {
      carryOut: /** @type {import('../public/model/herdr-commands.js').CarryOut} */ (async (...command) => (done.push(command), { ok: true })),
      toggleKept: ({ id: pane }) => void done.push(['toggleKept', pane]),
      archiveSide: async () => ({ ok: true }),
      nameAnew: async () => ({ ok: true }),
    },
    settings: { controls: () => [], rareControls: () => [] },
    computer: createComputer(Promise.resolve({ instance: 'current', port: 7788, editor: false, vscode: true, separator: '/', browse: [], computers: [], sleep: 'Desk' })),
    panel: { showProject: notHere, showChanges: notHere, showHistory: notHere },
    history: { element: window.document.createElement('div'), reload: async () => undefined, summary: () => undefined },
    toggleDrawer: () => undefined,
    address: { go: () => undefined, willLead: () => () => true },
  }, createOverlays());
  const scroller = window.document.createElement('div');
  let kept = 0;
  /** The reader stays where they are in the feed as it changes. @param {() => void} change */
  const keepPlace = (change) => {
    kept += 1;
    change();
  };
  const over = {
    'a session': () => heads.overSession(id, { feed: { scroller, agent: 'claude', view: { keepPlace } }, typeCommand: async () => true, openers: [Object.assign(window.document.createElement('button'), { title: 'Clear the terminal' })], openHarness: () => void done.push(['harness']) }),
    'another session': () => heads.overSession('7a0e', { feed: { scroller, agent: 'claude', view: { keepPlace } }, typeCommand: async () => true, openers: [], openHarness: undefined }),
    'a terminal': () => heads.overTerminal('w2:p2'),
  };
  return {
    state,
    done,
    scroller,
    /** How often the reader was kept in their place. */
    keptPlace: () => kept,
    /** @param {keyof typeof over} what */
    head(what) {
      const { element, dispose } = over[what]();
      window.document.body.append(element);
      t.after(() => {
        dispose();
        element.remove();
      });
      /** @param {string} name */
      const button = (name) => [...element.querySelectorAll('button')].find((one) => one.title.startsWith(name)) ?? assert.fail(`no button ${name}`);
      /** @param {string} selector */
      const names = (selector) => [...element.querySelectorAll(selector)].map((one) => (one instanceof window.HTMLElement ? one.title : undefined));
      return { element, dispose, button, names };
    },
  };
}

for (const what of /** @type {const} */ (['a session', 'a terminal'])) {
  test(`Over ${what} the button to its tab in herdr is there while it runs in one, and takes herdr there`, (t) => {
    const { state, done, head } = headsOf(t);
    const toTab = head(what).button(what === 'a session' ? "Open the session's tab in herdr" : 'Open the tab in herdr');
    const isThere = [!toTab.hidden];

    for (const told of [herdrWith(), noTab]) {
      state.change(told);
      isThere.push(!toTab.hidden);
      toTab.click();
    }

    assert.deepEqual([isThere, done], [[false, true, false], [['focusTab', { tab: 'w2:t2' }]]]);
  });

  test(`Over ${what} the lamp of its agent is kept lit at a press, and let go at the next, unless its tab has the lamps off`, (t) => {
    const { state, done, head } = headsOf(t);
    const keepLit = head(what).button('Keep its lamp lit');
    const now = () => (keepLit.hidden ? 'none' : keepLit.getAttribute('aria-pressed'));
    const seen = [now()];

    // kept, the agent then at work again, its lamps turned off
    const workedOn = herdrWith({ agent: 'claude', session: id, activity: 6 });
    for (const told of [herdrWith(), { kept: new Map([['w2:p2', 5]]) }, workedOn, herdrWith(undefined, { lamps: 'off' }), noTab]) {
      state.change(told);
      seen.push(now());
      keepLit.click();
    }

    assert.deepEqual(seen, ['none', 'false', 'true', 'false', 'none', 'none']);
    assert.deepEqual(done, Array(3).fill(['toggleKept', 'w2:p2']));
  });

  test(`On a phone the buttons used less over ${what} fold into the view menu, with the words of what they do`, (t) => {
    t.after(() => void (screen.isNarrow = false));
    const wide = headsOf(t).head(what);
    screen.isNarrow = true;
    const narrow = headsOf(t).head(what);

    const folded = ["The tab's conversations, and the tabs closed", "The branch's changes", what === 'a session' ? "Open the session's tab in herdr" : 'Open the tab in herdr', "Open the session's folder in the computer's file manager"];
    assert.deepEqual([wide.names('.head-folded button'), narrow.names('.head-folded button')], [[], folded]);
    assert.deepEqual([...narrow.element.querySelectorAll('.head-folded .head-tool-label')].map((words) => words.textContent), folded);
    assert.deepEqual(narrow.names('.head-actions > .head-group button').map((name) => name?.split(',')[0]), [...(what === 'a session' ? ['Outline'] : []), "The project's files", 'Keep its lamp lit']);
  });

  test(`A head let go of asks for nothing over ${what}, and follows nothing`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { state, head } = headsOf(t);
    const { element, dispose, button } = head(what);
    for (const seen of watchers) seen([{ isIntersecting: true }]);
    await settled();
    const now = () => [element.querySelector('.title')?.textContent, ...asked];
    const before = now();

    dispose();
    state.change({ ...herdrWith(), sessions: parseSessions([{ id, project: 'shop', title: 'Ship the release', modifiedAt: 1, size: 1, activeAt: 1 }]) });
    t.mock.timers.tick(120_000);
    await settled();

    assert.deepEqual([now(), watchers.size], [before, 0]);
    assert.equal(button(what === 'a session' ? "Open the session's tab in herdr" : 'Open the tab in herdr').hidden, true, 'its buttons follow herdr');
    assert.ok(['/api/system', '/api/branch'].every((address) => asked.some((one) => one.startsWith(address))), asked.join());
  });
}

test("What is used rarely stands in the view menu with its words: VS Code, the session's harness, what its box gives, and what puts the computer to sleep", async (t) => {
  const { done, head } = headsOf(t);
  const { names, element, button } = head('a session');
  const { names: overTerminal } = headsOf(t).head('a terminal');
  await settled();
  button('Harness').click();

  assert.deepEqual(names('.head-rare button'), ["Open the session's folder in VS Code", 'Harness: context, rules, skills, MCP, hooks', 'Clear the terminal', 'Put Desk to sleep…']);
  assert.deepEqual(done, [['harness']]);
  assert.deepEqual(names('.head-rare [hidden], .head-rare [hidden] button'), [], 'none of them hidden');
  assert.deepEqual([...element.querySelectorAll('.head-rare .head-tool-label')].map((words) => words.textContent), names('.head-rare button'));
  assert.deepEqual(overTerminal('.head-rare button'), ["Open the session's folder in VS Code", 'Put Desk to sleep…']);
});

test('The details of a session end with its tables, its restart and the computer, those of a terminal with the computer', (t) => {
  /** @param {'a session' | 'a terminal'} what */
  const rows = (what) => [...headsOf(t).head(what).element.querySelectorAll('.head-details dt')].map((name) => name.textContent);

  assert.deepEqual([rows('a session').slice(-3), rows('a terminal').slice(-1)], [['Tables', 'Exit', 'Computer'], ['Computer']]);
});

test('The tables of a session are chosen in its details, the reader kept in their place, and another session has its own', (t) => {
  const { root, styled } = { root: window.document.documentElement, styled: globalThis.getComputedStyle };
  // the width of the tables as the styles give it, by the root of the page (style.css)
  Object.assign(globalThis, { getComputedStyle: () => ({ getPropertyValue: () => (root.dataset.sessionTables === 'wide' ? 'max-content' : '100%') }) });
  t.after(() => void Object.assign(globalThis, { getComputedStyle: styled }));
  const { head, scroller, keptPlace } = headsOf(t);
  scroller.innerHTML = '<div class="table-frame"><button class="table-width"></button></div>';
  window.document.body.append(scroller);
  t.after(() => scroller.remove());
  const { element } = head('a session');
  const button = scroller.querySelector('button');
  /** What is chosen, what a press on the button of a table does, and what the styles go by. */
  const now = () => [element.querySelector('[aria-label="Tables in this session"] [aria-pressed="true"]')?.textContent, button?.title, root.dataset.sessionTables];
  const asEverywhere = now();

  [...element.querySelectorAll('.segment')].find((one) => one.textContent === 'Wide')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const wide = now();
  head('another session');

  assert.deepEqual([asEverywhere, wide, keptPlace()], [['As everywhere', 'Widen this table, scrolling sideways', undefined], ['Wide', 'Fit this table to the width', 'wide'], 1]);
  assert.equal(root.dataset.sessionTables, undefined);
});

test('Over the terminal of a plain shell stands no status, and no lamp to keep lit', (t) => {
  const { state, head } = headsOf(t);
  const { element, button } = head('a terminal');
  const now = () => ({ status: element.querySelector('.status')?.hasAttribute('hidden') === false, lamp: !button('Keep its lamp lit').hidden });

  state.change(herdrWith({}));
  const ofShell = now();
  state.change(herdrWith());

  assert.deepEqual([ofShell, now()], [{ status: false, lamp: false }, { status: true, lamp: true }]);
});
