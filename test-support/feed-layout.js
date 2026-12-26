// The feeds of a page under test laid out: jsdom lays nothing out. The messages of a feed stand one under another, each as
// high, three of them fill the screen, and the feed scrolls no further than its last one.

const messagePx = 100;
const screenPx = 300;

/** @param {Element} element */
const isFeed = (element) => element.classList.contains('scroller');
/** @param {Element} feed */
const messagesOf = (feed) => [...feed.querySelectorAll('[data-anchor]')];

/** Gives the elements of a page's window the measures of a feed: nothing else on the page has any. @param {import('jsdom').DOMWindow} window */
export function layOutFeeds(window) {
  /** How far down each feed is scrolled, px. @type {WeakMap<Element, number>} */
  const scrolled = new WeakMap();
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
        return isFeed(this) ? Math.max(screenPx, messagePx * messagesOf(this).length) : 0;
      },
    },
    scrollTop: {
      /** @this {Element} */
      get() {
        return scrolled.get(this) ?? 0;
      },
      /** @this {Element} @param {number} top */
      set(top) {
        const to = Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight));
        if (to === this.scrollTop) return;
        scrolled.set(this, to);
        // told with the next frame, as a browser tells it
        window.requestAnimationFrame(() => this.dispatchEvent(new window.Event('scroll')));
      },
    },
    scrollTo: {
      /** @this {Element} @param {ScrollToOptions} to */
      value({ top = 0 }) {
        this.scrollTop = top;
      },
    },
    getBoundingClientRect: {
      /** @this {Element} */
      value() {
        const feed = this.closest('.scroller');
        const at = feed === null ? -1 : messagesOf(feed).indexOf(this);
        return feed === null || at === -1 ? new window.DOMRect() : new window.DOMRect(0, messagePx * at - feed.scrollTop, 600, messagePx);
      },
    },
  });
}
