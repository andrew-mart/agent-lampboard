// @ts-check
// Sides that go sideways as one. Each is as tall as all of its text, so the scrollbar of its own is at the end of that, mostly out of
// sight: there is a bar for each at the bottom of the view instead.
import { h } from './dom.js';

/** @param {readonly HTMLElement[]} sides — each scrolls sideways by itself */
export function createSideways(sides) {
  const ways = sides.map((side) => {
    const reach = h('div');
    return { side, reach, bar: h('div', { className: 'diff-sideways-bar' }, [reach]) };
  });
  const element = h('div', { className: 'diff-sideways', attrs: { 'aria-hidden': 'true' } }, ways.map(({ bar }) => bar));
  scrollTogether(ways.flatMap(({ side, bar }) => [side, bar]));

  return {
    element,
    /** The bars are as long as the sides are wide now, and none are there with nothing out of sight. */
    place() {
      element.hidden = sides.every((side) => side.scrollWidth <= side.clientWidth);
      for (const { side, reach, bar } of ways) {
        bar.style.width = `${side.clientWidth}px`;
        reach.style.width = `${side.scrollWidth}px`;
        bar.scrollLeft = side.scrollLeft;
      }
    },
  };
}

/**
 * As far as the reader takes one of them the others go too, those that can: one put as far as it goes is not taken for one that the
 * reader has moved, or it would hold the rest back.
 * @param {readonly HTMLElement[]} all
 */
function scrollTogether(all) {
  /** Where each was put last. @type {Map<HTMLElement, number>} */
  const put = new Map();
  for (const one of all) {
    one.addEventListener('scroll', () => {
      const to = one.scrollLeft;
      if (put.get(one) === to) return;
      for (const each of all) {
        if (each !== one) each.scrollLeft = to;
        put.set(each, each.scrollLeft);
      }
    }, { passive: true });
  }
}
