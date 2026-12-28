// The feeds of a page under test laid out: jsdom lays nothing out. The messages of a feed stand one under another, each as
// high, three of them fill the screen — six at full width, where words take fewer lines — and the feed scrolls no further
// than its last one. A feed put out of sight is not laid out (style.css: .scroller.parked) and loses its place — but for
// those a phone has laid out beside the one shown.

const screenPx = 300;
/** So far a feed scrolled smoothly goes with each frame. */
const framePx = 100;
/** @param {Element} feed */
const messagePxIn = (feed) => (feed.ownerDocument.documentElement.dataset.width === 'full' ? 50 : 100);

/** @param {Element} element */
const isFeed = (element) => element.classList.contains('scroller');
/** @param {Element} feed */
const isLaidOut = (feed) => feed.matches(':not(.parked), .beside, .peeking');
/** @param {Element} feed */
const messagesOf = (feed) => [...feed.querySelectorAll('[data-anchor]')];

/** Gives the elements of a page's window the places and measures of a feed: nothing else on the page has any. @param {import('jsdom').DOMWindow} window */
export function layOutFeeds(window) {
  /** How far down each feed is scrolled, px. @type {WeakMap<Element, number>} */
  const scrolled = new WeakMap();
  /** The smooth scroll each feed is on, if it is on one. @type {WeakMap<Element, object>} */
  const smooth = new WeakMap();
  /** @param {Element} feed @param {number} top */
  const put = (feed, top) => {
    const to = Math.max(0, Math.min(top, feed.scrollHeight - feed.clientHeight));
    if (to === feed.scrollTop) return;
    scrolled.set(feed, to);
    // told with the next frame, as a browser tells it
    window.requestAnimationFrame(() => feed.dispatchEvent(new window.Event('scroll')));
  };
  new window.MutationObserver((changes) => {
    for (const { target } of changes) if (target instanceof window.Element && isFeed(target) && !isLaidOut(target)) scrolled.delete(target);
  }).observe(window.document, { subtree: true, attributes: true, attributeFilter: ['class'] });
  Object.defineProperties(window.Element.prototype, {
    clientHeight: {
      /** @this {Element} */
      get() {
        return isFeed(this) ? screenPx : 0;
      },
    },
    scrollHeight: {
      /** @this {Element} */
      get() {
        if (!isFeed(this)) return 0;
        return isLaidOut(this) ? Math.max(screenPx, messagePxIn(this) * messagesOf(this).length) : screenPx;
      },
    },
    scrollTop: {
      /** @this {Element} */
      get() {
        return scrolled.get(this) ?? 0;
      },
      /** @this {Element} @param {number} top */
      set(top) {
        // one scrolled smoothly stops where it is put
        smooth.delete(this);
        put(this, top);
      },
    },
    scrollTo: {
      /** @this {Element} @param {ScrollToOptions} to */
      value({ top = 0, behavior = 'auto' }) {
        if (behavior !== 'smooth') return void (this.scrollTop = top);
        const way = {};
        smooth.set(this, way);
        const go = () => {
          if (smooth.get(this) !== way) return;
          const before = this.scrollTop;
          put(this, before + Math.max(-framePx, Math.min(top - before, framePx)));
          if (this.scrollTop !== before) window.requestAnimationFrame(go);
        };
        go();
      },
    },
    getBoundingClientRect: {
      /** @this {Element} */
      value() {
        const feed = this.closest('.scroller');
        const at = feed === null || !isLaidOut(feed) ? -1 : messagesOf(feed).indexOf(this);
        if (feed === null || at === -1) return new window.DOMRect();
        const height = messagePxIn(feed);
        return new window.DOMRect(0, height * at - feed.scrollTop, 600, height);
      },
    },
  });
  window.document.elementFromPoint = (_, down) => {
    const feed = window.document.querySelector('.scroller:not(.parked)');
    const at = feed === null ? -1 : Math.floor((feed.scrollTop + down) / messagePxIn(feed));
    return feed === null ? null : (messagesOf(feed)[at] ?? null);
  };
}
