// The whole page under test: public/index.html in jsdom and public/app.js as it is, against a viewer that answers in memory
// (memory-viewer.js). A test says what the viewer knows and what changes; it presses, types and looks as the page's reader
// does (reader.js):
//
//   const page = await openPage(t, { sessions: [checkout], herdr: { shop: { tests: { session: checkout } } } });
//   await page.open(checkout);
//   await page.type('Run the tests');
//   await page.key('Enter');
//   await page.viewer.takes(checkout);
//   await page.viewer.writes(checkout, answer('All green.'));
//   assert.deepEqual(page.feed(), ['Run the tests', 'All green.']);
//
// What a test does with the viewer is told at the ends of memory-viewer.js, what changes there, and of memory-line.js: what
// the page asked of it, an answer held back or given by the test, the viewer out of reach.
//
// Whatever is done to the page or the viewer returns once the page has done with it: nothing is waited for by the clock.
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';
import { createBrowser, listenersOf } from './browser.js';
import { createClock } from './clock.js';
import { pingEveryMs } from './memory-line.js';
import { createMemoryViewer } from './memory-viewer.js';
import { lendNames, runScript } from './page-modules.js';
import { createReader } from './reader.js';

/** The page as the viewer sends it (server/page-files.js), but for the files a browser would load by its head. */
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/\{\{\w+\}\}/g, '');
/** What is due this soon is part of what the page does at once: its next frames, what it puts off until they are drawn. */
const soonMs = 50;
/** So many turns of the event loop with nothing asked for and nothing due, and the page is done. */
const quietTurns = 3;
/** So many turns, and it never will be: something in it is due again and again. A page takes a few dozen at most. */
const turnsAtMost = 300;

/**
 * Another order for the answers of the viewer: each test has one of its own, the same each time it runs, and with
 * PAGE_ORDER=7, say, every test has another.
 */
const { PAGE_ORDER: otherOrder = '' } = process.env;

let pagesOpened = 0;

/**
 * A page opened in a browser of its own, closed as the test ends: its timers, streams and listeners end with it. An error
 * in the page — thrown, or told on its console — fails the test.
 * @param {import('node:test').TestContext} t
 * @param {import('./memory-viewer.js').Knows} knows — what the viewer knows
 * @param {{
 *   at?: string,
 *   device?: import('./browser.js').Device,
 *   kept?: import('./browser.js').Kept,
 *   isOutOfReach?: boolean,
 *   isBehindOthers?: boolean,
 * }} [how] - at: the address it is opened at, a session's; kept: what its browser has from pages before; isOutOfReach: the
 *   viewer is, from before the page opens; isBehindOthers: it opens in a tab nobody looks at yet
 */
export async function openPage(t, knows, { at = '', device = 'computer', kept = {}, isOutOfReach = false, isBehindOthers = false } = {}) {
  const clock = createClock();
  const browser = createBrowser(device, kept);
  /** @type {unknown[]} */
  const errors = [];

  const settled = async () => {
    let quiet = 0;
    for (let turns = 0; quiet < quietTurns; turns += 1) {
      if (turns === turnsAtMost) throw new Error('The page never comes to rest: something in it is due again and again');
      await new Promise((resolve) => setImmediate(resolve));
      const isBusy = viewer.line.isAnswering() || clock.runNext(clock.now() + soonMs);
      quiet = isBusy ? 0 : quiet + 1;
    }
  };
  const viewer = createMemoryViewer(knows, { now: clock.now, settled, order: `${t.name} ${otherOrder}` });

  /** @param {string} hash @param {DocumentVisibilityState} [visibility] */
  const open = async (hash, visibility = 'visible') => {
    pagesOpened += 1;
    const build = pagesOpened.toString(16);
    const { window } = new JSDOM(html, { url: `http://localhost/${hash}`, pretendToBeVisual: true, virtualConsole: consoleTelling(errors) });
    browser.open(window, { now: clock.now });
    Object.assign(window, clock.globals, viewer.line.connect({ ofBuild: build }));
    setVisibility(window.document, visibility);
    const editors = listenersOf(window.document, 'selectionchange');
    clock.globals.setInterval(viewer.line.ping, pingEveryMs);
    const giveNamesBack = lendNames(window);
    const close = () => {
      browser.keep(window);
      viewer.line.disconnect();
      clock.stop();
      window.close();
      giveNamesBack();
    };
    try {
      await runScript(build, viewer.line.isInReach);
      await settled();
    } catch (error) {
      close();
      throw error;
    }
    return { window, editors, close };
  };
  if (isOutOfReach) await viewer.byTest.leaves();
  let opened = await open(at, isBehindOthers ? 'hidden' : 'visible');
  t.after(() => {
    opened.close();
    for (const slip of viewer.line.slips) errors.push(new Error(slip));
    const wrong = `The page went wrong: ${errors.map(String).join('; ')}`;
    // of a test that failed by itself the run tells that failure alone: what else went wrong is told beside it
    const isFailed = Reflect.get(t, 'passed') === false;
    if (errors.length > 0 && !isFailed) throw new AggregateError(errors, wrong);
    if (errors.length > 0) t.diagnostic(wrong);
    if (isFailed && otherOrder !== '') t.diagnostic(`The viewer answered in the order PAGE_ORDER=${otherOrder} gives this test`);
  });

  /** Time goes by, what the page does meanwhile done; the viewer looks for what changed, as it does every so often. @param {number} ms */
  const passes = async (ms) => {
    const until = clock.now() + ms;
    do await settled();
    while (clock.runNext(until));
    clock.goTo(until);
    viewer.look();
    await settled();
  };
  /** @param {DocumentVisibilityState} visibility */
  const becomes = async (visibility) => {
    const { document, Event } = opened.window;
    setVisibility(document, visibility);
    document.dispatchEvent(new Event('visibilitychange'));
    await settled();
  };

  return {
    ...createReader({ window: () => opened.window, device, settled, passes }),
    /** The viewer the page is of: what a test sees it asked, and does with it. */
    viewer: viewer.byTest,
    passes,
    /** The page closed and opened again in the same browser. */
    async reload() {
      const { hash } = opened.window.location;
      opened.close();
      opened = await open(hash);
    },
    /** Whether the browser asks its user first, the page being closed now, or loaded anew. */
    async isAskedBeforeClosing() {
      const { window } = opened;
      const isAsked = !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }));
      await settled();
      return isAsked;
    },
    /** The browser's Back. */
    async back() {
      opened.window.history.back();
      await settled();
    },
    /** And its Forward. */
    async forward() {
      opened.window.history.forward();
      await settled();
    },
    /** Another tab, another app comes over the page. */
    goesOutOfSight: () => becomes('hidden'),
    comesIntoSight: () => becomes('visible'),
    /** The window is come back to from another one, the page in sight all along. */
    async isComeBackTo() {
      const { window } = opened;
      window.dispatchEvent(new window.Event('focus'));
      await settled();
    },
    /** The window hears of something from the browser. @param {{ type: string, persisted?: boolean }} event - persisted: with a page kept as it was left */
    async hears({ type, ...how }) {
      const { window } = opened;
      window.dispatchEvent(Object.assign(new window.Event(type), how));
      await settled();
    },
    /** Another window of the browser stores something, and this one is told so. @param {string} key @param {string} value */
    async anotherWindowStores(key, value) {
      const { window } = opened;
      window.localStorage.setItem(key, value);
      window.dispatchEvent(new window.StorageEvent('storage', { key, newValue: value }));
      await settled();
    },
    /** How many in the page hear where the selection is: every editor does until it is let go of, shown or not. */
    editors: () => opened.editors(),
    /** How many sounds the page has made. */
    sounds: browser.sounds,
    /** The addresses it opened in other tabs of the browser. */
    openedBeside: browser.tabs,
    /** What the service worker of the browser was told, by this page and those before it. */
    toldWorker: browser.toldWorker,
  };
}

/** @param {Document} document @param {DocumentVisibilityState} visibility */
function setVisibility(document, visibility) {
  Object.defineProperties(document, {
    visibilityState: { configurable: true, value: visibility },
    hidden: { configurable: true, value: visibility === 'hidden' },
  });
}

/** The page's console: what is told there goes on to the test's own, and what is wrong into the errors. @param {unknown[]} errors */
function consoleTelling(errors) {
  const told = new VirtualConsole().forwardTo(console, { jsdomErrors: 'none' });
  told.on('jsdomError', (error) => errors.push(error.cause ?? error));
  told.on('error', (...given) => errors.push(...given));
  told.on('warn', (...given) => errors.push(...given));
  return told;
}
