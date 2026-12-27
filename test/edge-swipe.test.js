import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { watchCloseSwipe, watchEdgeSwipe, watchFeedSwipe, watchPullDown, watchTableScroll } from '../public/view/edge-swipe.js';

/**
 * A phone's page, 400 CSS pixels wide, that counts the swipes from either edge.
 * @param {import('node:test').TestContext} t
 */
function phonePage(t) {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>');
  t.after(() => window.close());
  Object.defineProperty(window, 'innerWidth', { value: 400 });
  const seen = { fromLeft: 0, fromRight: 0 };
  watchEdgeSwipe(window, { fromLeft: () => seen.fromLeft++, fromRight: () => seen.fromRight++ });
  return { window, seen };
}

/**
 * A finger put down at the first point and drawn through the others, then lifted.
 * @param {import('jsdom').DOMWindow} window
 * @param {readonly (readonly [number, number])[]} path — [x, y] in CSS pixels
 */
function drag(window, path) {
  /**
   * @param {string} type
   * @param {readonly (readonly [number, number])[]} at
   */
  const fire = (type, at) => {
    const event = new window.Event(type, { bubbles: true });
    Object.defineProperty(event, 'touches', { value: at.map(([clientX, clientY]) => ({ clientX, clientY })) });
    window.document.body.dispatchEvent(event);
  };
  const [first, ...rest] = path;
  if (first !== undefined) fire('touchstart', [first]);
  for (const point of rest) fire('touchmove', [point]);
  fire('touchend', []);
}

// A finger drawn to the right from the screen's left edge is a swipe that opens the session list; drawn to the left
// from its right edge, one that opens the outline — the notes, the files pinned, the bookmarks, the prompts
test('edgeSwipe_Should_TellSwipeFromEachEdge_WhenFingerDrawnInward', (t) => {
  const { window, seen } = phonePage(t);

  drag(window, [
    [6, 400],
    [30, 404],
    [90, 410],
  ]);
  drag(window, [
    [394, 300],
    [370, 302],
    [310, 306],
  ]);
  // an edge is 40px wide: the feed's own sideways swipe starts past it
  drag(window, [
    [34, 400],
    [60, 404],
    [110, 410],
  ]);

  assert.deepEqual(seen, { fromLeft: 2, fromRight: 1 });
});

// The feed scrolled by a finger put down at an edge, a finger drawn in the middle of the screen, or one drawn outward
// from an edge is no swipe
test('edgeSwipe_Should_NotBeTold_When_FingerScrollsStartsAwayFromEdgeOrGoesOutward', (t) => {
  const { window, seen } = phonePage(t);

  drag(window, [
    [6, 400],
    [12, 470],
    [70, 560],
  ]);
  drag(window, [
    [120, 400],
    [220, 404],
  ]);
  drag(window, [
    [394, 300],
    [392, 380],
    [340, 460],
  ]);
  drag(window, [
    [380, 300],
    [399, 302],
  ]);

  assert.deepEqual(seen, { fromLeft: 0, fromRight: 0 });
});

/**
 * A phone's page with a drawer slid in from the side asked — or none — that counts the swipes closing it.
 * @param {import('node:test').TestContext} t
 * @param {'left' | 'right' | undefined} side — the edge the drawer came from
 */
function drawerOpen(t, side) {
  const { window } = new JSDOM('<!doctype html><html><body><div class="wide" style="overflow-x: auto"></div></body></html>');
  t.after(() => window.close());
  Object.defineProperty(window, 'innerWidth', { value: 400 });
  const seen = { closed: 0 };
  watchCloseSwipe(window, { side: () => side, close: () => seen.closed++ });
  return { window, seen };
}

/**
 * A finger put down on the element at the first point and drawn through the others, then lifted.
 * @param {import('jsdom').DOMWindow} window
 * @param {Element} on
 * @param {readonly (readonly [number, number])[]} path — [x, y] in CSS pixels
 */
function dragOn(window, on, path) {
  /** @param {string} type @param {readonly (readonly [number, number])[]} at */
  const fire = (type, at) => {
    const event = new window.Event(type, { bubbles: true });
    Object.defineProperty(event, 'touches', { value: at.map(([clientX, clientY]) => ({ clientX, clientY })) });
    on.dispatchEvent(event);
  };
  const [first, ...rest] = path;
  if (first !== undefined) fire('touchstart', [first]);
  for (const point of rest) fire('touchmove', [point]);
  fire('touchend', []);
}

// A drawer slid in is closed by a finger drawn back toward the edge it came from — the outline to the right, the session
// list to the left — wherever on the screen the finger comes down
test('closeSwipe_Should_CloseDrawer_WhenFingerDrawnTowardItsEdge', (t) => {
  const outline = drawerOpen(t, 'right');
  const sessions = drawerOpen(t, 'left');

  dragOn(outline.window, outline.window.document.body, [
    [200, 300],
    [230, 302],
    [280, 306],
  ]);
  dragOn(sessions.window, sessions.window.document.body, [
    [200, 300],
    [170, 302],
    [120, 306],
  ]);

  assert.deepEqual([outline.seen.closed, sessions.seen.closed], [1, 1]);
});

// No drawer is closed by a finger drawn away from its edge, by the drawer scrolled up or down, by one drawn across what
// scrolls sideways in it — a table, a code block — nor when no drawer is open
test('closeSwipe_Should_NotClose_WhenDrawnAwayScrolledAcrossSideScrollerOrNoneOpen', (t) => {
  const outline = drawerOpen(t, 'right');
  const wide = outline.window.document.querySelector('.wide');
  assert.ok(wide !== null);
  Object.defineProperty(wide, 'scrollWidth', { value: 900 });
  Object.defineProperty(wide, 'clientWidth', { value: 300 });
  const none = drawerOpen(t, undefined);

  dragOn(outline.window, outline.window.document.body, [
    [200, 300],
    [150, 302],
  ]);
  dragOn(outline.window, outline.window.document.body, [
    [200, 300],
    [205, 380],
    [260, 460],
  ]);
  dragOn(outline.window, wide, [
    [200, 300],
    [280, 302],
  ]);
  dragOn(none.window, none.window.document.body, [
    [200, 300],
    [280, 302],
  ]);

  assert.deepEqual([outline.seen.closed, none.seen.closed], [0, 0]);
});

// The side panel on a phone, a sheet over the session, pulled down by its top — its grip, its head — is put away once
// drawn far enough down; it follows the finger meanwhile, and goes back up when let go short of it; drawn sideways — the
// head's buttons scrolled — it stays where it is
test('pullDown_Should_PutSheetAway_WhenDrawnFarEnoughDown_FollowingTheFinger', (t) => {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>');
  t.after(() => window.close());
  const top = window.document.createElement('div');
  window.document.body.append(top);
  /** @type {{ pulled: number, followed: number[] }} */
  const seen = { pulled: 0, followed: [] };
  watchPullDown(top, { follow: (down) => void seen.followed.push(down), pulled: () => void seen.pulled++ });

  dragOn(window, top, [
    [200, 50],
    [202, 90],
    [204, 160],
  ]);
  dragOn(window, top, [
    [200, 50],
    [201, 80],
  ]);
  dragOn(window, top, [
    [200, 50],
    [260, 55],
    [320, 60],
  ]);

  assert.deepEqual(seen, { pulled: 1, followed: [40, 110, 0, 30, 0] });
});

/** @typedef {readonly [finger: number, y: number]} FingerDown — which it is, and how far down the screen */
// a browser does not promise to tell of the one put down first before the others
/** @type {readonly { what: string, touches: readonly (readonly [type: string, fingers: readonly FingerDown[]])[], comes: readonly (number | string)[] }[]} */
const fingersOnSheet = [
  {
    what: 'another put down beside it and lifted leaves a sheet to the one that pulls it, far down as it is',
    touches: [['touchstart', [[1, 100]]], ['touchmove', [[1, 195]]], ['touchstart', [[1, 195], [2, 110]]], ['touchend', [[1, 195]]], ['touchmove', [[1, 120]]], ['touchend', []]],
    comes: [95, 20, 0],
  },
  {
    what: 'a sheet is put away as the one that pulled it is lifted, whatever another does',
    touches: [['touchstart', [[1, 100]]], ['touchstart', [[1, 100], [2, 110]]], ['touchmove', [[2, 110], [1, 195]]], ['touchend', [[2, 110]]], ['touchmove', [[2, 300]]], ['touchend', []]],
    comes: [95, 'put away', 0],
  },
  {
    what: 'a sheet pulled down a little goes back up as the one that pulled it is lifted, another on it still',
    touches: [['touchstart', [[1, 100]]], ['touchmove', [[1, 160]]], ['touchstart', [[1, 160], [2, 170]]], ['touchend', [[2, 170]]]],
    comes: [60, 0],
  },
];
for (const { what, touches, comes } of fingersOnSheet) {
  test(`Of two fingers ${what}`, (t) => {
    const { window } = new JSDOM('<!doctype html><html><body></body></html>');
    t.after(() => window.close());
    const { body } = window.document;
    /** @type {(number | string)[]} */
    const came = [];
    watchPullDown(body, { follow: (down) => void came.push(down), pulled: () => void came.push('put away') });

    for (const [type, fingers] of touches) {
      const down = fingers.map(([identifier, clientY]) => ({ identifier, clientX: 100, clientY }));
      body.dispatchEvent(Object.assign(new window.Event(type), { touches: down }));
    }

    assert.deepEqual(came, comes);
  });
}

/**
 * A finger put down on the element at the first point and drawn through the others, then lifted — each point with when
 * it was there, in ms. What is told of each move: whether it was kept from scrolling the page.
 * @param {import('jsdom').DOMWindow} window
 * @param {Element} on
 * @param {readonly (readonly [number, number, number])[]} path — [x, y, ms]
 * @param {number} liftedAt — ms
 * @returns {boolean[]}
 */
function timedDragOn(window, on, path, liftedAt) {
  /** @param {string} type @param {readonly (readonly [number, number, number])[]} at @param {number} time */
  const fire = (type, at, time) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: at.map(([clientX, clientY]) => ({ clientX, clientY })) });
    Object.defineProperty(event, 'timeStamp', { value: time });
    on.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const [first, ...rest] = path;
  if (first !== undefined) fire('touchstart', [first], first[2]);
  const kept = rest.map((point) => fire('touchmove', [point], point[2]));
  fire('touchend', [], liftedAt);
  return kept;
}

// On a phone showing a session the feed is drawn sideways by a finger put down in its middle, the feed beside coming
// with it, as a pager's: it follows the finger once that goes sideways more than up or down — the page no longer
// scrolled by it — and, let go, settles on the tab beside — drawn left, the next one; drawn right, the one before — when
// drawn two fifths of the screen or flicked that way — a flick held still before the finger is lifted is none; else back
// in its place. A finger put down within an edge's 40px — the drawers' swipes — or off the feed is left alone; one on
// what scrolls sideways in it — a table, a code block, a terminal — is left to that scrolling while it can scroll that
// way, and is the swipe's once it is at its edge
test('feedSwipe_Should_SettleOnTheTabBeside_WhenDrawnFarOrFlicked_FollowingTheFinger', (t) => {
  const { window } = new JSDOM('<!doctype html><html><body><main class="feed"><pre class="wide" style="overflow-x: auto"></pre></main><div class="box"></div></body></html>');
  t.after(() => window.close());
  Object.defineProperty(window, 'innerWidth', { value: 400 });
  const feed = window.document.querySelector('.feed');
  const wide = window.document.querySelector('.wide');
  const box = window.document.querySelector('.box');
  assert.ok(feed !== null && wide !== null && box !== null);
  Object.defineProperty(wide, 'scrollWidth', { value: 900 });
  Object.defineProperty(wide, 'clientWidth', { value: 300 });
  /** @type {{ settled: string[], followed: number[] }} */
  const seen = { settled: [], followed: [] };
  watchFeedSwipe(window, window.document.body, { holds: (target) => target instanceof window.Node && feed.contains(target), follow: (across) => void seen.followed.push(across), settle: (direction) => void seen.settled.push(direction ?? 'back') });

  const keptFromScrolling = timedDragOn(window, feed, [[200, 300, 0], [180, 302, 50], [120, 305, 150], [30, 306, 400]], 400);
  timedDragOn(window, feed, [[150, 300, 0], [175, 301, 16], [215, 302, 40]], 40);
  timedDragOn(window, feed, [[200, 300, 0], [230, 301, 100], [260, 302, 300]], 300);
  timedDragOn(window, feed, [[300, 300, 0], [200, 300, 100], [150, 300, 200], [170, 300, 216]], 216);
  timedDragOn(window, feed, [[150, 300, 0], [175, 301, 16], [215, 302, 40]], 240);
  const scrolled = timedDragOn(window, feed, [[200, 300, 0], [203, 280, 16], [230, 200, 32]], 32);
  timedDragOn(window, box, [[200, 700, 0], [100, 700, 16], [20, 700, 32]], 32);
  timedDragOn(window, feed, [[34, 300, 0], [120, 300, 16], [200, 300, 32]], 32);
  timedDragOn(window, wide, [[200, 300, 0], [120, 300, 16], [40, 300, 32]], 32);
  timedDragOn(window, wide, [[200, 300, 0], [280, 300, 16], [360, 300, 32]], 32);

  assert.deepEqual(
    { ...seen, keptFromScrolling, scrolled },
    { settled: ['next', 'previous', 'back', 'back', 'back', 'previous'], followed: [-20, -80, -170, 25, 65, 30, 60, -100, -150, -130, 25, 65, 80, 160], keptFromScrolling: [true, true, true], scrolled: [false, false] },
  );
});

// A feed still loading draws itself anew under the finger: what the finger came down on leaves the page, the touch's
// moves and lift still going to it — a touch keeps the target it began on — and the swipe goes on all the same
test('feedSwipe_Should_GoOn_When_WhatTheFingerCameDownOnLeavesThePage', (t) => {
  const { window } = new JSDOM('<!doctype html><html><body><main class="feed"><p class="entry">Loading the conversation</p></main></body></html>');
  t.after(() => window.close());
  Object.defineProperty(window, 'innerWidth', { value: 400 });
  const feed = window.document.querySelector('.feed');
  const entry = window.document.querySelector('.entry');
  assert.ok(feed !== null && entry !== null);
  /** @type {{ settled: string[], followed: number[] }} */
  const seen = { settled: [], followed: [] };
  watchFeedSwipe(window, window.document.body, { holds: (target) => target instanceof window.Node && feed.contains(target), follow: (across) => void seen.followed.push(across), settle: (direction) => void seen.settled.push(direction ?? 'back') });
  /** @param {string} type @param {readonly (readonly [number, number])[]} at @param {number} time */
  const fire = (type, at, time) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: at.map(([clientX, clientY]) => ({ clientX, clientY })) });
    Object.defineProperty(event, 'timeStamp', { value: time });
    entry.dispatchEvent(event);
  };

  fire('touchstart', [[200, 300]], 0);
  entry.remove();
  fire('touchmove', [[180, 302]], 50);
  fire('touchmove', [[120, 305]], 150);
  fire('touchmove', [[30, 306]], 400);
  fire('touchend', [], 400);

  assert.deepEqual(seen, { settled: ['next'], followed: [-20, -80, -170] });
});

/** @typedef {readonly [finger: number, x: number]} Finger — which it is, and how far across the screen */
/** @type {readonly { what: string, touches: readonly (readonly [type: string, fingers: readonly Finger[]])[], comes: readonly (number | string)[] }[]} */
const twoFingers = [
  {
    what: 'one put down beside it and lifted leaves the feed to the finger that draws it',
    touches: [['touchstart', [[1, 300]]], ['touchmove', [[1, 200]]], ['touchstart', [[1, 200], [2, 350]]], ['touchmove', [[2, 350], [1, 150]]], ['touchend', [[1, 150]]], ['touchmove', [[1, 60]]], ['touchend', []]],
    comes: [-100, -150, -240, 'next'],
  },
  {
    what: 'the feed settles as the one that draws it is lifted, another on the screen still',
    touches: [['touchstart', [[1, 300]]], ['touchmove', [[1, 200]]], ['touchstart', [[1, 200], [2, 350]]], ['touchend', [[2, 350]]], ['touchmove', [[2, 100]]], ['touchend', []]],
    comes: [-100, 'back'],
  },
  {
    what: 'the feed of one that nobody told was lifted goes back as the next comes, which draws it anew',
    touches: [['touchstart', [[1, 300]]], ['touchmove', [[1, 200]]], ['touchstart', [[1, 150]]], ['touchmove', [[1, 200]]], ['touchend', []]],
    comes: [-100, 'back', 50, 'back'],
  },
];
for (const { what, touches, comes } of twoFingers) {
  test(`Of two fingers on a feed ${what}`, (t) => {
    const { window } = new JSDOM('<!doctype html><html><body><main></main></body></html>');
    t.after(() => window.close());
    Object.defineProperty(window, 'innerWidth', { value: 400 });
    const [feed] = window.document.getElementsByTagName('main');
    assert.ok(feed);
    /** @type {(number | string)[]} */
    const came = [];
    watchFeedSwipe(window, feed, { holds: () => true, follow: (across) => void came.push(across), settle: (direction) => void came.push(direction ?? 'back') });

    touches.forEach(([type, fingers], at) => {
      const event = new window.Event(type, { bubbles: true, cancelable: true });
      const down = fingers.map(([identifier, clientX]) => ({ identifier, clientX, clientY: 200 }));
      // slowly: none of them is flicked
      feed.dispatchEvent(Object.defineProperties(event, { touches: { value: down }, timeStamp: { value: at * 250 } }));
    });

    assert.deepEqual(came, comes);
  });
}

// Text being selected is no swipe: a drag begun while there is a selection — a finger on its handles — and a finger
// rested a while before it moves — a long press, to select — leave the feed where it is
test('feedSwipe_Should_LeaveTheFeed_When_TextIsSelectedOrTheFingerRestsFirst', (t) => {
  const { window } = new JSDOM('<!doctype html><html><body><main class="feed"><p class="said">Read https://example.org/report first</p></main></body></html>');
  t.after(() => window.close());
  Object.defineProperty(window, 'innerWidth', { value: 400 });
  const feed = window.document.querySelector('.feed');
  const said = window.document.querySelector('.said');
  assert.ok(feed !== null && said !== null && said.firstChild !== null);
  /** @type {number[]} */
  const followed = [];
  watchFeedSwipe(window, window.document.body, { holds: (target) => target instanceof window.Node && feed.contains(target), follow: (across) => void followed.push(across), settle: () => undefined });

  const range = window.document.createRange();
  range.setStart(said.firstChild, 5);
  range.setEnd(said.firstChild, 10);
  window.getSelection()?.addRange(range);
  timedDragOn(window, said, [[200, 300, 0], [150, 300, 16], [80, 300, 32]], 32);
  window.getSelection()?.removeAllRanges();
  const whileSelected = [...followed];
  timedDragOn(window, said, [[200, 300, 0], [198, 301, 600], [150, 300, 616], [80, 300, 632]], 632);

  assert.deepEqual({ whileSelected, afterRest: followed }, { whileSelected: [], afterRest: [] });
});

/** @param {import('node:test').TestContext} t */
function tablePage(t) {
  const { window } = new JSDOM('<main style="overflow-y:auto"><div class="table-scroll" style="overflow-x:auto"><table><tr><td>Cell</td></tr></table></div></main>');
  t.after(() => window.close());
  Object.defineProperty(window, 'innerWidth', { value: 390 });
  const feed = window.document.querySelector('main');
  const table = window.document.querySelector('div');
  const cell = window.document.querySelector('td');
  assert.ok(feed && table && cell);
  Object.defineProperties(table, { clientWidth: { value: 360 }, scrollWidth: { value: 960, configurable: true } });
  Object.defineProperties(feed, { clientHeight: { value: 700 }, scrollHeight: { value: 2200 } });
  const moves = { tabs: 0, drawers: 0 };
  watchTableScroll(window);
  watchFeedSwipe(window, feed, { holds: () => true, follow: () => moves.tabs++, settle: () => {} });
  watchEdgeSwipe(window, { fromLeft: () => moves.drawers++, fromRight: () => moves.drawers++ });
  /** @param {readonly (readonly [number, number, number])[]} path */
  const drag = (path) => timedDragOn(window, cell, path, 500);
  return { table, feed, cell, moves, drag, window };
}

test('A diagonal drag over a wide table scrolls the conversation even when its horizontal component is slightly larger', (t) => {
  const { table, feed, moves, drag } = tablePage(t);
  drag([[120, 400, 0], [141, 384, 20], [212, 324, 95]]);
  assert.deepEqual({ top: feed.scrollTop, left: table.scrollLeft, ...moves }, { top: 76, left: 0, tabs: 0, drawers: 0 });
});

test('A deliberate sideways drag in the table stays horizontal through vertical drift and stops at the last column', (t) => {
  const { table, feed, moves, drag } = tablePage(t);
  table.scrollLeft = 480;
  const prevented = drag([[250, 400, 0], [244, 398, 10], [221, 391, 25], [158, 299, 80], [50, 221, 150]]);
  assert.deepEqual({ left: table.scrollLeft, top: feed.scrollTop, prevented, ...moves }, {
    left: 600, top: 0, prevented: [false, true, true, true], tabs: 0, drawers: 0,
  });
});

test('A 45-degree start fixes the direction vertically even if the thumb later bends to the side', (t) => {
  const { table, feed, moves, drag } = tablePage(t);
  table.scrollLeft = 90;
  drag([[180, 400, 0], [163, 383, 20], [90, 358, 60]]);
  assert.deepEqual({ top: feed.scrollTop, left: table.scrollLeft, ...moves }, { top: 42, left: 90, tabs: 0, drawers: 0 });
});

test('Touching a table to select text or resting before a drag does not move the columns', (t) => {
  const { table, cell, window, moves, drag } = tablePage(t);
  table.scrollLeft = 240;
  const held = drag([[150, 300, 0], [220, 301, 520]]);
  const range = window.document.createRange();
  range.selectNodeContents(cell);
  window.getSelection()?.addRange(range);
  const selected = drag([[150, 300, 0], [205, 300, 20]]);
  assert.deepEqual({ held, selected, left: table.scrollLeft, ...moves }, {
    held: [false], selected: [false], left: 240, tabs: 0, drawers: 0,
  });
});

test('A quick horizontal flick coasts briefly until the next touch and a gesture held before release stops immediately', (t) => {
  const { table, cell, window, drag } = tablePage(t);
  /** @type {Map<number, FrameRequestCallback>} */
  const frames = new Map();
  window.requestAnimationFrame = (step) => { frames.set(1, step); return 1; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  const path = /** @type {const} */ ([[220, 300, 0], [191, 296, 20], [151, 295, 50]]);
  drag(path);
  assert.equal(frames.size, 0);
  table.scrollLeft = 0;
  timedDragOn(window, cell, path, 55);
  const released = table.scrollLeft;
  frames.get(1)?.(70);
  frames.get(1)?.(90);
  assert.ok(table.scrollLeft > released && table.scrollLeft < 300);
  drag([[190, 300, 100]]);
  assert.equal(frames.size, 0);
});

test('Once a vertical drag starts on a wide table it cannot open a drawer or turn a tab at the edge', (t) => {
  const { moves, drag, table } = tablePage(t);
  const fromEdge = drag([[18, 410, 0], [20, 400, 16], [95, 393, 64]]);
  const fromMiddle = drag([[135, 410, 0], [138, 400, 16], [203, 391, 64]]);
  assert.deepEqual({ fromEdge, fromMiddle, left: table.scrollLeft, ...moves }, {
    fromEdge: [false, false], fromMiddle: [false, false], left: 0, tabs: 0, drawers: 0,
  });
});

test('A diagonal reaches the scrollable page through an auto-overflow wrapper that fits its contents', (t) => {
  const { window, feed, table, drag } = tablePage(t);
  const wrapper = window.document.createElement('div');
  wrapper.style.overflowY = 'auto';
  feed.append(wrapper);
  wrapper.append(table);
  drag([[200, 400, 0], [175, 380, 20], [80, 310, 135]]);
  assert.equal(feed.scrollTop, 90);
});
