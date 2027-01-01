// @ts-check
// A document that file-views has drawn in the side panel, as the find bar (find-bar.js) looks through it. file-views finds and lights
// the matches; here is what it leaves out: a match far along a line is brought into view sideways, and in a long text the one to
// begin with is found without a look at each. It tells of its matches by the names they are lit under, and by nothing else.

/**
 * @typedef {import('file-views').Finder} Finder
 * @typedef {import('./find-bar.js').Searched} Searched
 */

/** What file-views has the matches lit as, and the current one of them. */
const lit = { all: 'fv-find', current: 'fv-find-current' };
/** From so many characters on a letter is in a text so often that to light it everywhere stops the page for a while. */
const longText = 1_000_000;
/** How much of a line is kept in view after a match, px: one nearer to the edge is brought to the middle. */
const roomAfterMatch = 24;

/**
 * @param {object} drawn
 * @param {Finder} drawn.finder
 * @param {typeof import('file-views').queryPattern} drawn.queryPattern — in any case, a space for any white space
 * @param {Element} drawn.root — what its text is in: in the page, or in a page of its own in a frame
 * @param {Searched['scroll']} drawn.scroll
 * @returns {Searched}
 */
export function searchedBy({ finder, queryPattern, root, scroll }) {
  return {
    async search(query) {
      const pattern = queryPattern(query);
      if (pattern !== undefined) return finder.search(pattern);
      finder.clear();
      return 0;
    },
    firstInView: finder.firstInView,
    async show(index) {
      await finder.show(index);
      showSideways(root);
    },
    clear: finder.clear,
    scroll,
    selected() {
      const selection = root.ownerDocument.getSelection();
      return selection !== null && root.contains(selection.anchorNode) ? selection.toString() : '';
    },
    isLong: (root.textContent?.length ?? 0) > longText,
  };
}

/**
 * The finder of a text that stands in the page itself: a file's code, a markdown document, a Word document.
 * @param {typeof import('file-views').domFinder} domFinder
 * @param {{ text: Element, scroller: Element }} drawn — scroller: what scrolls the text
 * @returns {Finder}
 */
export function textFinder(domFinder, { text, scroller }) {
  const viewTop = () => scroller.getBoundingClientRect().top;
  return { ...domFinder(text, { viewTop, scroller }), firstInView: () => firstUnder(viewTop(), rangesLit(text, lit.all)) };
}

/**
 * The first match that is not above a place in the view; the first of all if each is. They stand one under another, so it is found by
 * halves: to measure where one is takes a browser a millisecond in a log of some megabytes, and file-views measures one after another.
 * @param {number} top
 * @param {readonly Range[]} matches
 */
function firstUnder(top, matches) {
  let [from, to] = [0, matches.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    const match = matches[middle];
    if (match !== undefined && match.getBoundingClientRect().bottom <= top) from = middle + 1;
    else to = middle;
  }
  return from === matches.length ? 0 : from;
}

/**
 * The current match brought into view sideways, whatever scrolls so around it: a line that is not wrapped, a wide table. file-views
 * brings its line there alone. What scrolls stays at its beginning if the match is to be seen from there.
 * @param {Element} root
 */
function showSideways(root) {
  const [match] = rangesLit(root, lit.current);
  if (match === undefined) return;
  for (let element = match.startContainer.parentElement; element !== null && root.contains(element); element = element.parentElement) {
    const { clientWidth, scrollWidth } = element;
    if (scrollWidth <= clientWidth) continue;
    const { left, width } = match.getBoundingClientRect();
    const fromStart = left - element.getBoundingClientRect().left + element.scrollLeft;
    element.scrollLeft = fromStart + width + roomAfterMatch <= clientWidth ? 0 : fromStart + width / 2 - clientWidth / 2;
  }
}

/** What is lit under a name in the page that an element is in. @param {Element} element @param {string} name @returns {Range[]} */
function rangesLit({ ownerDocument: { defaultView: page } }, name) {
  if (page === null) return [];
  return [...(page.CSS.highlights.get(name) ?? [])].filter((range) => range instanceof page.Range);
}
