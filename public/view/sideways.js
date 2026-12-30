// @ts-check
// Sides that go sideways as one. Each is as tall as all of its text, so the scrollbar of its own is at the end of that, mostly out of
// sight: there is a bar for each at the bottom of the view instead.
import { h } from './dom.js';

/** @param {readonly { side: HTMLElement, lines: HTMLElement }[]} sides — lines: these scroll sideways, and what else is in the side does not */
export function createSideways(sides) {
  const ways = sides.map(({ side, lines }) => {
    const reach = h('div');
    return { side, lines, reach, bar: h('div', { className: 'diff-sideways-bar' }, [reach]) };
  });
  const element = h('div', { className: 'diff-sideways', attrs: { 'aria-hidden': 'true' } }, ways.map(({ bar }) => bar));
  scrollTogether(ways.flatMap(({ lines, bar }) => [lines, bar]));

  return {
    element,
    /** The bars are as long as the sides are wide now, and none are there with nothing out of sight. */
    place() {
      element.hidden = ways.every(({ lines }) => lines.scrollWidth <= lines.clientWidth);
      for (const { side, lines, reach, bar } of ways) {
        bar.style.paddingLeft = `${side.clientWidth - lines.clientWidth}px`;
        bar.style.width = `${lines.clientWidth}px`;
        reach.style.width = `${lines.scrollWidth}px`;
        bar.scrollLeft = lines.scrollLeft;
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
