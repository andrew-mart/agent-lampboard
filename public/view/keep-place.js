// @ts-check
// The reader's place in a document, kept as the document is made wider or narrower: beside what it opened it has half of the
// panel. Its lines break elsewhere then, and what was read is a few screens away. A browser keeps the place itself only as
// something above it changes.

/**
 * What its reader is at stays where it is in the view: the link they pressed last, or, once they scroll on from it, what stands a
 * third down. As wide as it was the document is where it was, to the pixel. One read from its beginning stays there. It works in a
 * document of the viewer's page, and in a page in a frame: one with scripts, out of the viewer's reach, is sent this function by
 * its text (server/page-script.js), so it uses nothing from outside itself.
 * @param {Window & typeof globalThis} page — the window the document is in
 * @param {HTMLElement} [scroller] - what scrolls it, the document in it; left out, its window does
 * @returns {() => void} — lets go of the document
 */
export function keepPlace(page, scroller) {
  const { document } = page;
  const content = scroller?.firstElementChild ?? document.documentElement;
  const view = () => scroller?.getBoundingClientRect() ?? { left: 0, top: 0, width: page.innerWidth, height: page.innerHeight };
  const widthNow = () => content.getBoundingClientRect().width;
  const scrollNow = () => scroller?.scrollTop ?? page.scrollY;
  // As the document was left: by these its reader's scrolls are told from those that come of its width
  let width = widthNow();
  let scrolledTo = scrollNow();
  /** What its reader is at, and how far down the view that was as they came to it. @type {{ place: Range | Element, down: number } | undefined} */
  let read;

  /** @param {Range | Element} place */
  const hasBox = (place) => place.getBoundingClientRect().height > 0;
  /** @param {Range | Element} place */
  const downTheView = (place) => place.getBoundingClientRect().top - view().top;
  /** How far it has moved from there, unless it is gone from the document. */
  const movedBy = () => (read !== undefined && hasBox(read.place) ? downTheView(read.place) - read.down : undefined);
  /** @param {Range | Element | undefined} place */
  const hold = (place) => {
    read = place && { place, down: downTheView(place) };
    scrolledTo = scrollNow();
  };
  /** The words, or the picture, in the middle of the view: what stands at the side may stay there as the rest is scrolled. */
  const inTheMiddle = () => {
    const { left, top, width: across, height } = view();
    const [x, y] = [left + across / 2, top + height / 3];
    const caret = document.caretPositionFromPoint?.(x, y);
    const before = caret ? undefined : document.caretRangeFromPoint?.(x, y);
    const [node, at] = caret ? [caret.offsetNode, caret.offset] : [before?.startContainer, before?.startOffset ?? 0];
    if (node === undefined || !content.contains(node)) return undefined;
    const onwards = document.createRange();
    onwards.selectNodeContents(node);
    // past the last word, or the picture, nothing follows: it is that one then
    onwards.setStart(node, Math.max(0, Math.min(at, onwards.endOffset - 1)));
    return node instanceof page.Element && !hasBox(onwards) ? node : onwards;
  };
  // under what covers the document nothing is found: it is what was read before then, wherever that has got to
  const note = () => hold(scrollNow() === 0 ? undefined : (inTheMiddle() ?? read?.place));

  const scrolled = () => {
    // made shorter, it may be scrolled by the browser before laidOut hears of its width
    if (widthNow() === width && scrollNow() !== scrolledTo) note();
  };
  /** @param {{ target: EventTarget | null }} press */
  const pressed = ({ target }) => {
    const link = target instanceof page.Element ? target.closest('a[href]') : null;
    if (link !== null) hold(link);
  };
  const laidOut = () => {
    const now = widthNow();
    const moved = movedBy();
    if (now === width) {
      // something is folded out in it, or drawn late
      if (moved === undefined || Math.abs(moved) >= 1) note();
      return;
    }
    width = now;
    if (scroller === undefined) page.scrollBy({ top: moved ?? 0, behavior: 'instant' });
    else scroller.scrollTop += moved ?? 0;
    scrolledTo = scrollNow();
  };

  const layouts = new page.ResizeObserver(laidOut);
  layouts.observe(content);
  const scrolling = scroller ?? page;
  scrolling.addEventListener('scroll', scrolled, { passive: true });
  // before the panel hears of the press, and makes the document narrower
  scrolling.addEventListener('click', pressed, { capture: true });
  note();
  return () => {
    layouts.disconnect();
    scrolling.removeEventListener('scroll', scrolled);
    scrolling.removeEventListener('click', pressed, { capture: true });
  };
}
