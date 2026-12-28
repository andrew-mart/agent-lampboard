import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { keepPlace } from '../public/view/keep-place.js';

/** The view is as high as this: a third down it is 200. */
const viewHeight = 600;

/**
 * A document laid out as the test tells: jsdom lays nothing out. Each of its links, known by its word, a picture and a chart
 * stand so far down it at each width. A browser tells of a scroll once it is laid out, before those that watch its width hear of
 * that.
 * @param {{ [word: string]: { [width: number]: number } }} laid
 * @param {{ by?: 'window' | 'element', heights?: { [width: number]: number }, isOldBrowser?: boolean }} [how] - by: what scrolls
 *   it; heights: at each width, with no end to it otherwise; isOldBrowser: it tells what stands at a point as a range
 */
function documentOf(laid, { by = 'window', heights = {}, isOldBrowser = false } = {}) {
  /** @type {{ [word: string]: string }} */
  const drawn = { picture: '<img id="picture">', chart: '<svg id="chart"></svg>' };
  const pieces = Object.keys(laid).map((word) => drawn[word] ?? `<p id="${word}"><a href="src/${word}.ts">${word}</a></p>`);
  const { window } = new JSDOM(`<main><article>${pieces.join('')}</article></main><aside>A menu over the page</aside>`);
  const { document } = window;
  const [main, article, menu] = [document.querySelector('main'), document.querySelector('article'), document.querySelector('aside')];
  assert.ok(main && article && menu);
  const scroller = by === 'element' ? main : undefined;
  const layout = { width: 800, scrolled: 0, isCovered: false };
  /** @type {(() => void)[]} */
  const observers = [];
  let isScrollTold = true;
  const scrollTo = (/** @type {number} */ top) => {
    const next = Math.min(top, (heights[layout.width] ?? Infinity) - viewHeight);
    isScrollTold &&= next === layout.scrolled;
    layout.scrolled = next;
  };
  const tellOfScroll = () => {
    if (!isScrollTold) (scroller ?? window).dispatchEvent(new window.Event('scroll'));
    isScrollTold = true;
  };
  const down = (/** @type {string} */ word) => (laid[word]?.[layout.width] ?? 0) - layout.scrolled;
  const boxOf = (/** @type {Node} */ node) => {
    if (!node.isConnected || layout.width === 0) return new window.DOMRect();
    const word = (node instanceof window.Element ? node : node.parentElement)?.closest('[id]')?.id;
    return word === undefined ? new window.DOMRect(0, 0, layout.width, viewHeight) : new window.DOMRect(0, down(word), 90, 20);
  };
  /** Where the caret would go, pressed so far down the view: past a picture, into a chart with nothing in it. @returns {[Node, number]} */
  const caretAt = (/** @type {number} */ y) => {
    const far = (/** @type {Element} */ piece) => Math.abs(down(piece.id) - y);
    const standing = [...article.children];
    const [nearest = menu] = layout.isCovered ? [] : standing.toSorted((one, other) => far(one) - far(other));
    if (nearest.id === 'picture') return [article, standing.indexOf(nearest) + 1];
    return [nearest.querySelector('a')?.firstChild ?? nearest, 0];
  };

  Object.assign(window, {
    innerHeight: viewHeight,
    ResizeObserver: class { constructor(/** @type {() => void} */ told) { observers.push(told); } observe() {} disconnect() { observers.length = 0; } },
    scrollBy: (/** @type {{ top: number }} */ { top }) => scrollTo(layout.scrolled + top),
  });
  Object.defineProperty(window, 'scrollY', { get: () => layout.scrolled });
  Object.defineProperty(main, 'scrollTop', { get: () => layout.scrolled, set: scrollTo });
  window.Element.prototype.getBoundingClientRect = function () { return boxOf(this); };
  // a range with nothing in it has no box, as in a browser when it is in no text
  window.Range.prototype.getBoundingClientRect = function () {
    return this.collapsed ? new window.DOMRect() : boxOf(this.startContainer.childNodes[this.startOffset] ?? this.startContainer);
  };
  Object.assign(document, isOldBrowser ? {
    caretRangeFromPoint(/** @type {number} */ _, /** @type {number} */ y) {
      const range = document.createRange();
      range.setStart(...caretAt(y));
      return range;
    },
  } : {
    caretPositionFromPoint(/** @type {number} */ _, /** @type {number} */ y) {
      const [offsetNode, offset] = caretAt(y);
      return { offsetNode, offset };
    },
  });
  return {
    letGo: keepPlace(/** @type {any} */ (window), scroller),
    /** Its reader reads on. @param {number} top */
    readTo(top) {
      scrollTo(top);
      tellOfScroll();
    },
    /** A link is pressed: as wide as that the panel makes the document at once, for what it opens. @param {string} word @param {number} [width] */
    press(word, width = layout.width) {
      article.addEventListener('click', () => (layout.width = width), { once: true });
      document.getElementById(word)?.querySelector('a')?.click();
    },
    /** It is laid out anew. @param {number} [width] */
    laidOut(width = layout.width) {
      layout.width = width;
      scrollTo(layout.scrolled);
      tellOfScroll();
      for (const told of observers) told();
      tellOfScroll();
    },
    scrolledTo: () => layout.scrolled,
    /** Something is folded out above it all. @param {number} by */
    goesDown(by) {
      for (const at of Object.values(laid)) for (const width of Object.keys(at)) at[Number(width)] = (at[Number(width)] ?? 0) + by;
    },
    /** @param {string} word */
    remove: (word) => document.getElementById(word)?.remove(),
    /** What it opened lies over it, or a menu does. */
    cover: () => void (layout.isCovered = true),
  };
}

/** Two columns, which stand one under the other once there is no room for both. */
const inColumns = () => ({ left: { 800: 2380, 600: 2900 }, right: { 800: 2210, 600: 3500 }, below: { 800: 2600, 600: 3492 } });

for (const [scrolled, how] of /** @type {const} */ ([['its window', {}], ['the panel', { by: 'element' }], ['its window in an older browser', { isOldBrowser: true }]])) {
  test(`What is read stays where it is on the screen as a document is made narrower, and the document is where it was once it is as wide, scrolled by ${scrolled}`, () => {
    const page = documentOf(inColumns(), how);
    page.readTo(2000);

    page.laidOut(600);
    const narrow = page.scrolledTo();
    // something at its end is drawn late
    page.laidOut();
    page.laidOut(800);

    assert.deepEqual([narrow, page.scrolledTo()], [3290, 2000]);
  });
}

// What it opened is put beside it: that is where its reader looks
test('The link pressed stays where it was pressed, whatever stands in the middle', () => {
  for (const by of /** @type {const} */ (['window', 'element'])) {
    const page = documentOf(inColumns(), { by });
    page.readTo(2000);

    page.press('left', 600);
    page.laidOut();
    const narrow = page.scrolledTo();
    page.laidOut(800);

    assert.deepEqual([narrow, page.scrolledTo()], [2520, 2000], by);
  }
});

test('A link pressed with the document at its beginning stays too, and the beginning is come back to', () => {
  const page = documentOf({ link: { 800: 480, 600: 700 } });

  page.press('link', 600);
  page.laidOut();
  const narrow = page.scrolledTo();
  page.laidOut(800);

  assert.deepEqual([narrow, page.scrolledTo()], [220, 0]);
});

test('Once its reader goes on from a link they pressed, what they read then is what stays', () => {
  const page = documentOf(inColumns());
  page.readTo(2000);
  page.press('left');

  page.readTo(2010);
  page.laidOut(600);

  assert.equal(page.scrolledTo(), 3300);
});

test('A place that its reader went from and came back to stays as any other', () => {
  const page = documentOf(inColumns());
  page.readTo(2000);
  page.laidOut(600);
  page.laidOut(800);

  page.readTo(2500);
  page.readTo(2000);
  page.laidOut(600);

  assert.equal(page.scrolledTo(), 3290);
});

// Made wider it is shorter: the browser scrolls it back to its new end, and says so before it says that it is wider
test('What is read near the end of a document is come back to from where the document was longer', () => {
  const page = documentOf(inColumns(), { heights: { 800: 3000, 600: 4200 } });
  page.readTo(2000);

  page.laidOut(600);
  page.laidOut(800);

  assert.equal(page.scrolledTo(), 2000);
});

test('A picture, or a chart, stays in its place as words do', () => {
  for (const drawn of ['picture', 'chart']) {
    const page = documentOf({ [drawn]: { 800: 1900, 600: 2600 } });
    page.readTo(2000);

    page.laidOut(600);

    assert.equal(page.scrolledTo(), 2700, drawn);
  }
});

// Its reader folds a section out, and goes on reading where they are
test('What changes in a document as wide as before scrolls it nowhere, and what is read by then is what is kept', () => {
  const page = documentOf({ word: { 800: 2200, 600: 3100 } });
  page.readTo(2000);

  page.goesDown(150);
  page.laidOut();
  const folded = page.scrolledTo();
  page.laidOut(600);

  assert.deepEqual([folded, page.scrolledTo()], [2000, 2900]);
});

// A diagram above it is drawn only then
test('What changes in a document while something lies over it leaves its reader at the same words', () => {
  const page = documentOf({ word: { 800: 2200, 600: 3100 } }, { by: 'element' });
  page.readTo(2000);

  page.cover();
  page.goesDown(150);
  page.laidOut();
  page.laidOut(600);

  assert.equal(page.scrolledTo(), 2900);
});

// Its own scripts may draw a page anew
test('With what was read gone from the page, what stands there by then is kept; if nobody told of that, the page is scrolled nowhere', () => {
  const [told, untold] = [documentOf(inColumns()), documentOf(inColumns())];
  for (const page of [told, untold]) {
    page.readTo(2000);
    page.remove('right');
  }

  told.laidOut();
  for (const page of [told, untold]) page.laidOut(600);

  assert.deepEqual([told.scrolledTo(), untold.scrolledTo()], [2520, 2000]);
});

// Its title would be cut in two at the top of the view
test('A document at its beginning stays there', () => {
  for (const by of /** @type {const} */ (['window', 'element'])) {
    const page = documentOf({ word: { 800: 200, 600: 270 } }, { by });

    page.laidOut(600);

    assert.equal(page.scrolledTo(), 0, by);
  }
});

// It is scrolled nowhere then
test('A document out of sight, with no width at all, is come back to where it was read', () => {
  const page = documentOf({ word: { 800: 2200 } }, { by: 'element', heights: { 0: viewHeight } });
  page.readTo(2000);

  page.laidOut(0);
  page.laidOut(800);

  assert.equal(page.scrolledTo(), 2000);
});

test('A document let go of is scrolled no more', () => {
  const page = documentOf(inColumns(), { by: 'element' });
  page.readTo(2000);

  page.letGo();
  page.laidOut(600);

  assert.equal(page.scrolledTo(), 2000);
});
