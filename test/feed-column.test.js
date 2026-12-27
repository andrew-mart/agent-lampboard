import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createFeedColumn } from '../public/view/feed-column.js';

/** @typedef {import('../public/view/session-view.js').ReadingPlace} ReadingPlace */
/** @typedef {import('../public/model/composer.js').Agent} Agent */

/** What holds of each device's screen. */
const screens = { phone: ['(max-width: 820px)', '(pointer: coarse)'], tablet: ['(pointer: coarse)'], computer: /** @type {string[]} */ ([]) };

/** The shop's tabs in herdr, each with the session of its name; a tab named shell has a terminal alone. @param {readonly string[]} names */
const shopOf = (names) => ({
  herdr: true,
  workspaces: [{
    id: 'w1', number: 1, label: 'shop', status: /** @type {const} */ ('idle'), activeTab: undefined,
    tabs: names.map((name, at) => ({
      id: `t${at + 1}`, number: at + 1, label: name, status: /** @type {const} */ ('idle'), folder: '/home/ann/shop',
      panes: [{ id: `w1:p${at + 1}`, agent: name === 'shell' ? undefined : 'claude', status: /** @type {const} */ ('idle'), title: undefined, session: name === 'shell' ? undefined : idOf(name), size: undefined, activity: undefined }],
    })),
  }],
});
/** A session's id, told by its name. @param {string} name */
const idOf = (name) => `${Buffer.from(name.padEnd(4, '-')).toString('hex')}-0000-4000-8000-000000000000`;
/** @param {string} id */
const nameIn = (id) => Buffer.from(id.slice(0, 8), 'hex').toString().replace(/-+$/, '');

/**
 * A page's column over sessions told by their names: "one", "two", "far". What is done to a feed, and to the page, is told in
 * order; the clock is the test's.
 * @param {import('node:test').TestContext} t
 * @param {object} [how]
 * @param {keyof typeof screens} [how.device]
 * @param {readonly string[]} [how.tabs]
 * @param {readonly string[]} [how.heavy] - the sessions with a feed past all a phone keeps
 * @param {boolean} [how.isStuck] - the page does not come where it is sent
 * @param {string} [how.fingerOn] - the selector of what a finger is put down on: what is shown, unless told
 * @param {boolean} [how.isApp]
 * @param {string} [how.at] - the session the page is opened at
 * @param {unknown} [how.saved] - the place the browser kept
 */
function columnOf(t, { device = 'computer', tabs = ['one', 'two', 'six'], heavy = [], isStuck = false, fingerOn = ':is(.scroller:not(.parked), .terminal-pane)', isApp = false, at = 'one', saved } = {}) {
  const { window } = new JSDOM('<!doctype html><html><body><main></main></body></html>', { url: `http://localhost/#/${idOf(at)}`, pretendToBeVisual: true });
  if (saved !== undefined) window.localStorage.setItem('viewer.readingPlace', JSON.stringify(saved));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lent = {
    window, document: window.document, location: window.location, localStorage: window.localStorage, HTMLElement: window.HTMLElement, Node: window.Node,
    matchMedia: (/** @type {string} */ query) => ({ matches: screens[device].includes(query) }),
    requestAnimationFrame: (/** @type {() => void} */ draw) => void draw(),
  };
  const before = Object.fromEntries(Object.keys(lent).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(lent)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    for (const [name, descriptor] of Object.entries(before)) {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
      else Object.defineProperty(globalThis, name, descriptor);
    }
    window.close();
  });
  const { document } = window;
  const main = document.querySelector('main');
  assert.ok(main !== null);
  /** @param {string} className @param {string} [text] */
  const element = (className, text = '') => Object.assign(document.createElement('div'), { className, textContent: text });
  const row = element('herdr-tab-bar');
  row.innerHTML = `<span class="herdr-tab-strip">${tabs.map((name, at) => `<a class="herdr-chip" data-tab="t${at + 1}">${name}</a>`).join('')}</span>`;

  /** What was done, in order. @type {string[]} */
  const done = [];
  /** Whose each session is, unless Claude Code's. @type {Record<string, Agent>} */
  const agents = {};
  /** Where the reader of each session is. @type {Record<string, ReadingPlace>} */
  const readers = {};
  const page = { drawer: false };
  const now = () => ({
    sessions: [...tabs, 'far'].filter((name) => name !== 'shell').map((name) => ({ id: idOf(name), agent: agents[name] ?? 'claude', title: `Session ${name}`, project: '', cwd: undefined, branch: undefined, kind: /** @type {const} */ ('interactive'), modifiedAt: 0, size: 0, activeAt: 0 })),
    layout: shopOf(tabs),
    lit: shopOf(tabs),
  });
  const column = createFeedColumn({
    main,
    tabs: row,
    calls: element('voice-dock'),
    state: { now },
    mount(id, agent, startAt) {
      const name = nameIn(id);
      done.push(`${name} mounted for ${agent}${startAt?.kind === 'message' ? ` at ${startAt.id}` : ''}`);
      const scroller = element('scroller');
      scroller.append(element('session', name));
      if (heavy.includes(name)) scroller.innerHTML += '<i></i>'.repeat(8000);
      return {
        scroller,
        agent,
        view: {
          place: () => readers[name] ?? { kind: 'bottom' },
          restore: (place) => void done.push(`${name} taken to ${place.kind === 'bottom' ? 'its end' : place.id}`),
          keepPlace(change) {
            done.push(`${name} kept in place`);
            change();
          },
        },
        dispose() {
          done.push(`${name} let go of`);
          scroller.remove();
        },
      };
    },
    go(address) {
      done.push(`went to ${address}`);
      const [, pane, id] = /^#\/(?:pane\/(.+)|(.+))$/.exec(address) ?? [];
      if (pane !== undefined && !isStuck) openTerminal(pane);
      if (id !== undefined && !isStuck) open(nameIn(id));
    },
    hold() {
      done.push('feeds held');
      return () => void done.push('feeds go on');
    },
    canSwipe: () => device === 'phone' && !page.drawer,
    isApp,
  });
  const head = (/** @type {string} */ title) => {
    const made = element('session-head');
    made.innerHTML = `<h1 class="title">${title}</h1>`;
    return made;
  };
  /** @param {string} name */
  const open = (name) => {
    window.location.hash = `#/${idOf(name)}`;
    column.showFeed(idOf(name), column.take(idOf(name)), { head: head(name), under: [element('composer', `box of ${name}`)], beside: [element('outline', `outline of ${name}`)] });
  };
  /** @param {string} pane */
  const openTerminal = (pane) => {
    window.location.hash = `#/pane/${pane}`;
    column.showTerminal(element('terminal-pane', `terminal ${pane}`), head(pane));
  };
  return {
    window,
    page,
    agents,
    readers,
    column,
    open,
    openTerminal,
    passes: (/** @type {number} */ ms) => t.mock.timers.tick(ms),
    /** What was done since it was asked last. */
    done: () => done.splice(0),
    /** What the page has for its reader, from its top to its end: what stands in the column is told by how it is kept. */
    stands() {
      const inColumn = [...(main.querySelector('.feed-column')?.children ?? [])].map((one) => {
        const how = ['parked', 'beside', 'peeking'].filter((name) => one.classList.contains(name)).join(' and ');
        return `${one.className === 'voice-dock' ? 'calls' : (one.firstElementChild ?? one).textContent}${how === '' ? '' : ` (${how})`}`;
      });
      return [...main.children].flatMap((part) => (part.className === 'main-body' ? [inColumn, ...[...part.children].slice(1).map(({ textContent }) => textContent)] : [part === row ? 'tabs' : `head of ${part.textContent}`]));
    },
    /**
     * A finger put down and drawn across, so far by each move; it is lifted by what this gives back, at rest by then: no
     * flick.
     * @param {readonly number[]} across
     */
    drawAside(...across) {
      const target = main.querySelector(`.feed-column > ${fingerOn}`);
      assert.ok(target !== null);
      let timeStamp = 0;
      /** @param {string} type @param {number} [by] - none: lifted, the finger is on the screen no more */
      const touch = (type, by) => {
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, { touches: { value: by === undefined ? [] : [{ identifier: 0, clientX: 512 + by, clientY: 200 }] }, timeStamp: { value: timeStamp } });
        target.dispatchEvent(event);
        timeStamp += 200;
      };
      touch('touchstart', 0);
      for (const by of across) touch('touchmove', by);
      return () => touch('touchend');
    },
  };
}

test('A session shown has the tabs and its head over it, its box under it and its outline beside; the calls stay whatever is shown', (t) => {
  const { open, openTerminal, stands } = columnOf(t);

  open('one');
  const first = stands();
  open('two');
  const second = stands();
  openTerminal('w1:p9');

  assert.deepEqual(first, ['tabs', 'head of one', ['calls', 'one', 'box of one'], 'outline of one']);
  assert.deepEqual(second, ['tabs', 'head of two', ['calls', 'one (parked)', 'two', 'box of two'], 'outline of two']);
  assert.deepEqual(stands(), ['tabs', 'head of w1:p9', ['calls', 'one (parked)', 'two (parked)', 'terminal w1:p9']]);
});

// Taken out of the page and put back, a long feed is laid out anew: seconds on a phone
test('What is kept in the column stays in the page as other sessions and terminals are shown, and where it stood', (t) => {
  const { window, open, openTerminal } = columnOf(t);
  open('one');
  const body = window.document.querySelector('.main-body');
  const feed = window.document.querySelector('.scroller');
  /** What left the page, or moved in it. */
  const moves = new window.MutationObserver(() => undefined);
  moves.observe(window.document.body, { childList: true, subtree: true });

  open('two');
  openTerminal('w1:p9');
  open('one');

  const removed = moves.takeRecords().flatMap(({ removedNodes }) => [...removedNodes]);
  assert.deepEqual([removed.includes(/** @type {Element} */ (body)), removed.includes(/** @type {Element} */ (feed))], [false, false]);
});

test('A session nobody has told of yet is taken for one of Claude Code', (t) => {
  const { open, done } = columnOf(t);

  open('new');

  assert.equal(done()[0], 'new mounted for claude');
});

test('A session come back to is taken to where its reader left it, its feed as it was; one opened first is mounted at its end', (t) => {
  const { open, readers, done } = columnOf(t);
  open('one');
  readers.one = { kind: 'message', id: 'm7', offset: 12 };

  open('two');
  open('one');
  open('two');

  assert.deepEqual(done(), ['one mounted for claude', 'one taken to its end', 'two mounted for claude', 'two taken to its end', 'one taken to m7', 'two taken to its end']);
});

test('A session left for a terminal is come back to where its reader left it', (t) => {
  const { open, openTerminal, readers, done } = columnOf(t);
  open('one');
  readers.one = { kind: 'message', id: 'm7', offset: 12 };

  openTerminal('w1:p1');
  done();
  open('one');

  assert.deepEqual(done(), ['one taken to m7']);
});

// The head of a session has the page show its tables as was chosen for that one: another message is at the top of the feed left by then
test('A reader comes back to where they left a session, though the page was laid out another way for the one that came in its place', (t) => {
  const { column, done, open, readers, window } = columnOf(t);
  open('one');
  readers.one = { kind: 'message', id: 'm7', offset: 3 };

  const next = column.take(idOf('two'));
  readers.one = { kind: 'message', id: 'm9', offset: 0 };
  column.showFeed(idOf('two'), next, { head: window.document.createElement('div'), under: [], beside: [] });
  done();
  open('one');

  assert.deepEqual(done(), ['one taken to m7']);
});

test('A session shown, or kept, for the agent it was taken for is mounted anew for the one it is of, its reader where they were', (t) => {
  const { column, open, readers, agents, done } = columnOf(t);
  open('one');
  readers.one = { kind: 'message', id: 'm7', offset: 12 };
  done();

  agents.one = 'codex';
  open('one');
  const shown = done();
  open('two');
  agents.one = 'agy';
  open('one');

  assert.deepEqual(shown, ['one let go of', 'one mounted for codex at m7', 'one taken to m7']);
  assert.deepEqual(done(), ['two mounted for claude', 'two taken to its end', 'one let go of', 'one mounted for agy at m7', 'one taken to m7']);
  assert.equal(column.feedOf(idOf('one'))?.agent, 'agy');
});

for (const { device, goOn } of /** @type {const} */ ([
  { device: 'phone', goOn: ['six', 'ten'] },
  { device: 'tablet', goOn: ['two', 'six', 'ten'] },
  { device: 'computer', goOn: ['one', 'two', 'six', 'ten'] },
])) {
  test(`On a ${device} the feeds of ${goOn.length - 1} long sessions left go on, to be had as the one shown is`, (t) => {
    const names = ['one', 'two', 'six', 'ten'];
    const { column, open } = columnOf(t, { device, tabs: names, heavy: names });

    for (const name of names) open(name);

    assert.deepEqual(names.filter((name) => column.feedOf(idOf(name)) !== undefined), goOn);
  });
}

test('Twenty sessions left go on, however short: for one more the one left longest ago is let go of', (t) => {
  const names = Array.from({ length: 22 }, (_, at) => `s${at}`);
  const { open, done } = columnOf(t, { tabs: names });
  for (const name of names.slice(0, 21)) open(name);
  open('s0');
  done();

  open('s21');

  assert.deepEqual(done().filter((what) => what.endsWith('let go of')), ['s1 let go of'], 's0 was come back to since');
});

test('A feed that has grown long out of sight leaves less room for the others', (t) => {
  const { column, open, done } = columnOf(t, { device: 'phone' });
  for (const name of ['one', 'two', 'six']) open(name);
  const scroller = column.feedOf(idOf('two'))?.scroller;
  assert.ok(scroller);
  scroller.innerHTML += '<i></i>'.repeat(8000);
  done();

  open('far');

  assert.deepEqual(done().filter((what) => what.endsWith('let go of')), ['one let go of', 'two let go of']);
});

test('A change that resizes the feed is made with its reader kept in place; with a terminal shown it is just made', (t) => {
  const { column, open, openTerminal, done } = columnOf(t);
  let changes = 0;
  open('one');
  done();

  column.keepPlace(() => void (changes += 1));
  const over = done();
  openTerminal('w1:p9');
  column.keepPlace(() => void (changes += 1));

  assert.deepEqual([over, done(), changes], [['one kept in place'], [], 2]);
});

for (const { device, left } of /** @type {const} */ ([
  { device: 'phone', left: 'two (parked and beside)' },
  { device: 'computer', left: 'two (parked)' },
])) {
  test(`On a ${device} the feed left ${device === 'phone' ? 'stays laid out for a swipe back' : 'is not laid out'}, nor is any other`, (t) => {
    const { open, openTerminal, stands } = columnOf(t, { device, tabs: [] });
    open('one');
    open('two');

    openTerminal('w1:p9');
    const under = stands()[2];
    open('one');

    assert.deepEqual(under, ['calls', 'one (parked)', left, 'terminal w1:p9']);
    assert.deepEqual(stands()[2], ['calls', 'one', 'two (parked)', 'box of one']);
  });
}

// ---------- The feeds of the tabs beside, put together ahead

test('On a phone the feeds of the tabs beside are put together once a session has stood a while, laid out though unseen', (t) => {
  const { open, passes, done, stands } = columnOf(t, { device: 'phone', tabs: ['one', 'two', 'six', 'ten'] });
  open('two');
  done();

  passes(1499);
  const before = done();
  passes(1);

  assert.deepEqual([before, done()], [[], ['six mounted for claude', 'one mounted for claude']]);
  assert.deepEqual(stands()[2], ['one (parked and beside)', 'six (parked and beside)', 'calls', 'two', 'box of two']);
});

test('Another session shown meanwhile, the feeds beside that one are put together, once it has stood as long', (t) => {
  const { open, passes, done } = columnOf(t, { device: 'phone', tabs: ['one', 'two', 'six', 'ten'] });
  open('one');
  passes(1000);
  open('six');
  done();

  passes(1499);
  const before = done();
  passes(1);

  assert.deepEqual([before, done()], [[], ['ten mounted for claude', 'two mounted for claude']]);
});

// Swiped to, it is shown as it stands
test('A feed put together ahead has its reader where they left it', (t) => {
  const { open, passes, readers, done } = columnOf(t, { device: 'phone', tabs: ['one', 'two'], heavy: ['far'] });
  open('one');
  readers.one = { kind: 'message', id: 'm7', offset: 12 };
  // the first is let go of for the one after it
  open('far');
  open('two');
  done();

  passes(1500);

  assert.deepEqual(done().filter((what) => what.startsWith('one')), ['one mounted for claude at m7']);
});

for (const { where, device, drawer } of /** @type {const} */ ([
  { where: 'on a computer', device: 'computer', drawer: false },
  { where: 'under what is slid in over it', device: 'phone', drawer: true },
])) {
  test(`The feeds of the tabs beside are not put together ${where}`, (t) => {
    const { page, open, passes, done } = columnOf(t, { device });
    page.drawer = drawer;
    open('two');
    done();

    passes(10_000);

    assert.deepEqual(done(), []);
  });
}

test('As the feed is swiped nothing is put together, but once it is let go of', (t) => {
  const { open, passes, done, drawAside } = columnOf(t, { device: 'phone' });
  open('two');
  const lift = drawAside(-100);
  passes(5000);
  const meanwhile = done().filter((what) => what.includes('mounted'));

  lift();
  passes(3000);

  assert.deepEqual([meanwhile, done().filter((what) => what.includes('mounted'))], [['two mounted for claude'], ['six mounted for claude', 'one mounted for claude']]);
});

// ---------- The swipe

test('A swipe brings the feed of the tab beside, which is shown where it stands; gone to otherwise it is taken to its place', (t) => {
  const { open, passes, done, drawAside, stands } = columnOf(t, { device: 'phone' });
  open('one');
  passes(1500);
  done();

  const lift = drawAside(-500);
  const drawn = stands()[2];
  lift();
  passes(220);
  const swiped = done();
  open('one');
  open('two');

  assert.deepEqual(drawn, ['two (parked and beside and peeking)', 'calls', 'one', 'box of one']);
  assert.deepEqual(swiped, ['feeds held', `went to #/${idOf('two')}`, 'feeds go on']);
  assert.deepEqual(done(), ['one taken to its end', 'two taken to its end']);
  assert.deepEqual(stands()[2], ['two', 'calls', 'one (parked and beside)', 'box of two']);
});

for (const { to, tabs, card, address } of [
  { to: 'a terminal', tabs: ['one', 'shell'], card: ['tab-card pane', 'Terminal', 'shop · shell'], address: '#/pane/w1:p2' },
  { to: 'a session whose feed is not there yet', tabs: ['one', 'two'], card: ['tab-card session', 'Session', 'Session two'], address: `#/${idOf('two')}` },
]) {
  test(`A swipe to ${to} brings a card with its name, gone as it is shown or the next one comes`, (t) => {
    const { window, open, passes, done, drawAside } = columnOf(t, { device: 'phone', tabs });
    const cards = () => [...window.document.querySelectorAll('.tab-card')].map(({ className, children }) => [className.replace(' peeking', ''), ...[...children].map((part) => part.textContent)]);
    open('one');
    done();
    drawAside(-100)();
    passes(300);

    const lift = drawAside(-500);
    const drawn = cards();
    lift();
    passes(220);

    assert.deepEqual([drawn, cards()], [[card], []]);
    assert.ok(done().includes(`went to ${address}`));
  });
}

// A phone keeps few feeds out of sight, by how much there is in them: the one left goes among them as the other is shown
test('The feed a swipe brings stays, however long the one it was brought from', (t) => {
  const { open, passes, done, drawAside } = columnOf(t, { device: 'phone', tabs: ['one', 'two'], heavy: ['one'] });
  open('one');
  passes(1500);
  done();

  drawAside(-500)();
  passes(220);

  assert.deepEqual(done(), ['feeds held', `went to #/${idOf('two')}`, 'feeds go on']);
});

for (const { over, device, drawer, on } of /** @type {const} */ ([
  { over: 'the feed on a computer', device: 'computer', drawer: false, on: '.scroller' },
  { over: 'the feed under what is slid in over it', device: 'phone', drawer: true, on: '.scroller' },
  { over: 'the box under the feed', device: 'phone', drawer: false, on: '.composer' },
])) {
  test(`A finger drawn over ${over} moves nothing`, (t) => {
    const { page, open, passes, done, drawAside } = columnOf(t, { device, fingerOn: on });
    page.drawer = drawer;
    open('one');
    done();

    drawAside(-500)();
    passes(1000);

    assert.deepEqual(done(), []);
  });
}

test('With no tab beside a swipe goes nowhere', (t) => {
  const { open, passes, done, drawAside } = columnOf(t, { device: 'phone', tabs: ['one'] });
  open('one');
  done();

  drawAside(-500)();
  passes(3000);

  assert.deepEqual(done(), ['feeds held', 'feeds go on']);
});

test('The mark of the open tab and the title over the session go along with a swipe, to those beside', (t) => {
  const { window: { document }, open, passes, drawAside } = columnOf(t, { device: 'phone' });
  const goingAlong = () => [document.querySelectorAll('.herdr-tab-strip .herdr-chip-glide').length, document.querySelector('.title-beside')?.textContent];
  open('one');
  document.querySelector('[data-tab="t1"]')?.classList.add('selected');

  const lift = drawAside(-100);
  const drawn = goingAlong();
  lift();
  passes(220);

  assert.deepEqual([drawn, goingAlong()], [[1, 'Session two'], [0, undefined]]);
});

// A feed laid out as it comes would hold the page up under the finger
test('What the feeds are told waits from the first move of a finger until the tab beside is shown', (t) => {
  const { open, passes, done, drawAside } = columnOf(t, { device: 'phone' });
  open('one');
  done();

  const lift = drawAside(-100, -300, -500);
  const drawn = done();
  lift();
  passes(219);
  const sliding = done();
  passes(1);

  assert.deepEqual([drawn, sliding], [['feeds held'], []]);
  assert.deepEqual(done(), [`went to #/${idOf('two')}`, 'two mounted for claude', 'feeds go on']);
});

test('Let go of short of the tab beside, a feed slides back, and hears then what it was told', (t) => {
  const { open, passes, done, drawAside } = columnOf(t, { device: 'phone' });
  open('one');
  done();

  drawAside(-100)();
  passes(219);
  const slidingBack = done();
  passes(1);

  assert.deepEqual([slidingBack, done()], [['feeds held'], ['feeds go on']]);
});

test('The page not coming to the tab swiped to, the feeds wait no longer than two seconds after the finger is lifted', (t) => {
  const { open, passes, done, drawAside } = columnOf(t, { device: 'phone', isStuck: true });
  open('one');
  done();

  drawAside(-500)();
  passes(1999);
  const waiting = done();
  passes(1);

  assert.deepEqual([waiting, done()], [['feeds held', `went to #/${idOf('two')}`], ['feeds go on']]);
});

test('Swiped again soon after, the feeds wait for that finger, no longer than two seconds after it moved last: nobody may tell that it was lifted', (t) => {
  const { open, passes, done, drawAside } = columnOf(t, { device: 'phone' });
  open('one');
  drawAside(-100)();
  passes(300);
  done();

  drawAside(-100);
  passes(1999);
  const waiting = done();
  passes(1);

  assert.deepEqual([waiting, done()], [['feeds held'], ['feeds go on']]);
});

// ---------- An app, whose page a phone may discard while it is away

const left = { kind: /** @type {const} */ ('message'), id: 'm7', offset: 12 };

for (const { how, goes } of [
  {
    how: 'is hidden',
    goes: (/** @type {import('jsdom').DOMWindow} */ { document, Event }) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    },
  },
  { how: 'goes without having been hidden', goes: (/** @type {import('jsdom').DOMWindow} */ window) => void window.dispatchEvent(new window.Event('pagehide')) },
]) {
  test(`The browser keeps the place the reader of an app is at as its page ${how}, and none with a terminal shown`, (t) => {
    const { window, open, openTerminal, readers } = columnOf(t, { isApp: true });
    const kept = () => JSON.parse(window.localStorage.getItem('viewer.readingPlace') ?? 'null');
    open('one');
    readers.one = left;

    openTerminal('w1:p9');
    goes(window);
    const overTerminal = kept();
    open('one');
    goes(window);

    assert.deepEqual([overTerminal, kept()], [null, { session: idOf('one'), ...left }]);
  });
}

for (const { how, isApp, at, saved, mounted } of [
  { how: 'at the place its reader was at', isApp: true, at: 'one', saved: { session: idOf('one'), ...left }, mounted: 'one mounted for claude at m7' },
  { how: 'at its end, left there', isApp: true, at: 'one', saved: { session: idOf('one'), kind: 'bottom' }, mounted: 'one mounted for claude' },
  { how: 'at its end, another one named by the address', isApp: true, at: 'two', saved: { session: idOf('one'), ...left }, mounted: 'one mounted for claude' },
  { how: 'at its end in a browser', isApp: false, at: 'one', saved: { session: idOf('one'), ...left }, mounted: 'one mounted for claude' },
]) {
  test(`The session left with the page is opened anew ${how}`, (t) => {
    const { open, done } = columnOf(t, { isApp, at, saved });

    open('one');

    assert.equal(done()[0], mounted);
  });
}
