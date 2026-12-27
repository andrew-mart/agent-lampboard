// @ts-check
// The outline, to the right of a session's feed: what its user has at the desk there, the messages flagged, and the prompts. A
// press on one of those goes to it in the feed; the prompt being read is marked, and those beside it are a key away.
import { currentIndex, stepTarget } from '../model/outline.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { createResizer, restoreWidth } from './resizer.js';
import { jumpMarginPx } from './session-view.js';

/** Reading line, px from the top of the feed: the prompt whose top is above it counts as the one being read. */
const readingLinePx = 80;
/** @type {import('./resizer.js').PanelWidth} */
const outlineWidth = { property: '--outline-width', storageKey: 'viewer.outlineWidth' };

/**
 * @typedef {import('../model/bookmarks.js').Bookmark} Bookmark
 * @typedef {import('./session-view.js').Anchor} Anchor
 */

/** @type {Readonly<Record<Bookmark['kind'], string>>} */
const kindNames = { prompt: 'prompt', answer: 'answer', report: 'report' };

/**
 * A session's feed, as far as the outline goes over it.
 * @typedef {object} Outlined
 * @property {HTMLElement} scroller
 * @property {Pick<import('./session-view.js').MountedSession, 'promptElements' | 'scrollToAnchor' | 'hasEarlier' | 'loadEarlier'>} view
 * @property {Pick<import('./bookmark-store.js').BookmarkStore, 'list' | 'toggle' | 'onChange'>} bookmarks
 */

/**
 * @param {object} page
 * @param {HTMLElement} page.layout — has the width of the outline, as its user left it
 * @param {() => void} page.onJump — the feed is about to go to what was pressed
 */
export function createOutlines({ layout, onJump }) {
  restoreWidth(layout, outlineWidth);
  return {
    /**
     * The outline of the session shown. It is told what the session's feed tells (session-relay.js).
     * @param {Outlined} feed
     * @param {readonly HTMLElement[]} above — what stands over the flags and the prompts
     */
    beside({ scroller, view, bookmarks }, above) {
      /** A message of the part not loaded yet: the parts before the one shown are loaded, one after another, until it is in. */
      const jumpTo = async (/** @type {string} */ id) => {
        onJump();
        while (!view.scrollToAnchor(id) && view.hasEarlier()) await view.loadEarlier();
      };
      const flags = createFlagList({ jumpTo, remove: bookmarks.toggle });
      const prompts = createPromptList(jumpTo);
      const element = h('aside', { className: 'outline', attrs: { 'aria-label': 'Outline' } }, [...above, flags.element, prompts.element]);
      const resizer = createResizer({
        layout,
        width: outlineWidth,
        side: 'right',
        min: 180,
        max: () => Math.min(480, window.innerWidth * 0.35),
        measure: () => element.getBoundingClientRect().width,
        label: 'Outline width',
        className: 'outline-resizer',
      });
      const showFlags = () => flags.show(bookmarks.list());
      showFlags();
      const stopHearing = bookmarks.onChange(showFlags);
      const reading = watchReading(scroller, view.promptElements, prompts.setCurrent);
      // while the feed loads, finding the prompt being read would have it laid out on every frame as it grows
      let hasLoaded = false;

      return {
        elements: [resizer, element],
        /** @param {import('./session-view.js').SessionStatus} status */
        onStatus(status) {
          if (hasLoaded || status === 'connecting') return;
          hasLoaded = true;
          reading.look();
        },
        /** @param {Anchor} prompt */
        onPrompt(prompt) {
          prompts.add(prompt);
          if (hasLoaded) reading.look();
        },
        onEarlierPrompts: prompts.setEarlier,
        onReset: prompts.clear,
        /** The feed goes to the prompt beside the one being read. @param {'previous' | 'next'} direction */
        step(direction) {
          const id = reading.beside(direction);
          if (id !== undefined) view.scrollToAnchor(id);
        },
        dispose() {
          stopHearing();
          reading.dispose();
        },
      };
    },
  };
}

/** @param {string} name */
function createSection(name) {
  const count = h('span', { className: 'outline-count' });
  const list = h('div', { className: 'outline-list' });
  const title = h('div', { className: 'outline-title' }, [h('span', { text: name }), count]);
  return {
    element: h('section', { className: 'outline-section' }, [title, list]),
    list,
    /** @param {number} many */
    tellCount: (many) => {
      count.textContent = many === 0 ? '' : String(many);
    },
  };
}

/**
 * A row that goes to its message.
 * @param {string} className
 * @param {readonly HTMLElement[]} children
 * @param {() => void} jump
 */
function jumpRow(className, children, jump) {
  const row = h('div', { className: `outline-item ${className}`, attrs: { role: 'button', tabindex: '0' } }, children);
  row.addEventListener('click', jump);
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') jump();
  });
  return row;
}

/** The messages flagged. @param {{ jumpTo: (id: string) => void, remove: (bookmark: Bookmark) => void }} actions */
function createFlagList({ jumpTo, remove }) {
  const { element, list, tellCount } = createSection('Bookmarks');
  /** @param {Bookmark} bookmark */
  const rowOf = (bookmark) => {
    const off = h('button', { className: 'outline-remove', title: 'Remove bookmark', attrs: { type: 'button' } }, [icon('cross')]);
    off.addEventListener('click', (event) => {
      event.stopPropagation();
      remove(bookmark);
    });
    const label = h('span', { className: 'outline-label', text: bookmark.label, title: `${kindNames[bookmark.kind]}: ${bookmark.label}` });
    const row = jumpRow('bookmark', [icon('bookmark'), label, off], () => jumpTo(bookmark.id));
    row.dataset.kind = bookmark.kind;
    return row;
  };
  return {
    element,
    /** @param {readonly Bookmark[]} bookmarks */
    show(bookmarks) {
      tellCount(bookmarks.length);
      const none = h('div', { className: 'outline-empty', text: 'Hover a message in the feed and click the flag on its right to bookmark it.' });
      list.replaceChildren(...(bookmarks.length === 0 ? [none] : bookmarks.map(rowOf)));
    },
  };
}

/** The prompts, numbered from the first of the session. @param {(id: string) => void} jumpTo */
function createPromptList(jumpTo) {
  const { element, list, tellCount } = createSection('My prompts');
  /** Those of the part of the feed loaded, in its order. @type {HTMLElement[]} */
  let loaded = [];
  /** Those of the part before, listed over them. @type {HTMLElement[]} */
  let earlier = [];
  /** Which of those loaded is marked, -1: none. */
  let current = -1;

  /** @param {Anchor} prompt */
  const rowOf = ({ id, label, at }) => {
    const time = new Date(at);
    return jumpRow('prompt', [
      h('span', { className: 'outline-number' }),
      h('span', { className: 'outline-label', text: label === '' ? 'Image only' : label, title: label }),
      h('span', { className: 'outline-time', text: time.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), title: time.toLocaleString() }),
    ], () => jumpTo(id));
  };
  const renumber = () => {
    const all = [...earlier, ...loaded];
    all.forEach((row, index) => {
      const number = row.querySelector('.outline-number');
      if (number !== null) number.textContent = String(index + 1);
    });
    tellCount(all.length);
  };
  return {
    element,
    /** One of the part loaded, after the others. @param {Anchor} prompt */
    add(prompt) {
      const row = rowOf(prompt);
      loaded.push(row);
      list.append(row);
      renumber();
    },
    /** @param {readonly Anchor[]} prompts */
    setEarlier(prompts) {
      earlier = prompts.map(rowOf);
      list.replaceChildren(...earlier, ...loaded);
      renumber();
    },
    /** @param {number} index — of those loaded, -1: above the first one */
    setCurrent(index) {
      if (index === current) return;
      loaded[current]?.classList.remove('current');
      current = index;
      const row = loaded[current];
      row?.classList.add('current');
      row?.scrollIntoView({ block: 'nearest' });
    },
    clear() {
      loaded = [];
      earlier = [];
      current = -1;
      list.replaceChildren();
      tellCount(0);
    },
  };
}

/**
 * Which prompt is being read, looked for as the feed is scrolled.
 * @param {HTMLElement} scroller
 * @param {() => readonly HTMLElement[]} prompts
 * @param {(index: number) => void} onCurrent
 */
function watchReading(scroller, prompts, onCurrent) {
  const tops = () => {
    const origin = scroller.getBoundingClientRect().top;
    return prompts().map((element) => element.getBoundingClientRect().top - origin);
  };
  let frame = 0;
  const look = () => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      onCurrent(currentIndex(tops(), readingLinePx));
    });
  };
  scroller.addEventListener('scroll', look, { passive: true });
  return {
    /** Looks for it with the next frame. */
    look,
    /**
     * @param {'previous' | 'next'} direction
     * @returns {string | undefined} — the id of the prompt to go to, none beyond the last and the first
     */
    beside(direction) {
      const index = stepTarget(tops(), { readingLine: readingLinePx, landing: jumpMarginPx }, direction);
      return index === undefined ? undefined : prompts()[index]?.dataset.anchor;
    },
    dispose() {
      scroller.removeEventListener('scroll', look);
      cancelAnimationFrame(frame);
    },
  };
}
