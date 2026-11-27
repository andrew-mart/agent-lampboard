// @ts-check
// Outline to the right of the feed: bookmarks and the user's prompts; a click jumps to the message.
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/bookmarks.js').Bookmark} Bookmark
 * @typedef {{ id: string, label: string, at: string }} PromptEntry
 * @typedef {{ addPrompt: (prompt: PromptEntry) => void, setEarlierPrompts: (prompts: readonly PromptEntry[]) => void, setBookmarks: (bookmarks: readonly Bookmark[]) => void, setCurrent: (index: number) => void, clear: () => void }} OutlineView
 *   — addPrompt: one of the entries loaded, after the others; setEarlierPrompts: those of the earlier entries the feed
 *   opened without, over them; setCurrent: the one of the entries loaded being read
 */

/** @type {Readonly<Record<Bookmark['kind'], string>>} */
const kindNames = { prompt: 'prompt', answer: 'answer', report: 'report' };

/**
 * @param {{ element: HTMLElement, onJump: (id: string) => void, onRemove: (bookmark: Bookmark) => void }} options
 * @returns {OutlineView}
 */
export function createOutline({ element, onJump, onRemove }) {
  const bookmarkCount = h('span', { className: 'outline-count' });
  const bookmarkList = h('div', { className: 'outline-list' });
  const promptCount = h('span', { className: 'outline-count' });
  const promptList = h('div', { className: 'outline-list' });
  element.replaceChildren(
    h('section', { className: 'outline-section' }, [h('div', { className: 'outline-title' }, [h('span', { text: 'Bookmarks' }), bookmarkCount]), bookmarkList]),
    h('section', { className: 'outline-section' }, [h('div', { className: 'outline-title' }, [h('span', { text: 'My prompts' }), promptCount]), promptList]),
  );
  /** The prompts of the entries loaded, in the feed's order. @type {HTMLElement[]} */
  const promptItems = [];
  /** The prompts of the earlier entries the feed opened without, listed over those. @type {HTMLElement[]} */
  let earlierItems = [];
  let current = -1;

  const jumpItem = (/** @type {string} */ id, /** @type {HTMLElement[]} */ children, /** @type {string} */ className) => {
    const item = h('div', { className: `outline-item ${className}`, attrs: { role: 'button', tabindex: '0' } }, children);
    item.addEventListener('click', () => onJump(id));
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') onJump(id);
    });
    return item;
  };

  /** @param {PromptEntry} prompt */
  const promptItem = (prompt) => {
    const time = new Date(prompt.at);
    return jumpItem(
      prompt.id,
      [
        h('span', { className: 'outline-number' }),
        h('span', { className: 'outline-label', text: prompt.label === '' ? 'Image only' : prompt.label, title: prompt.label }),
        h('span', { className: 'outline-time', text: time.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), title: time.toLocaleString() }),
      ],
      'prompt',
    );
  };
  /** The prompts numbered from the session's first, the earlier ones first; their count. */
  const renumber = () => {
    const all = [...earlierItems, ...promptItems];
    all.forEach((item, index) => {
      const number = item.querySelector('.outline-number');
      if (number !== null) number.textContent = String(index + 1);
    });
    promptCount.textContent = all.length === 0 ? '' : String(all.length);
  };

  const api = {
    /** @param {PromptEntry} prompt */
    addPrompt(prompt) {
      const item = promptItem(prompt);
      promptItems.push(item);
      promptList.append(item);
      renumber();
    },
    /** @param {readonly PromptEntry[]} prompts */
    setEarlierPrompts(prompts) {
      earlierItems = prompts.map(promptItem);
      promptList.replaceChildren(...earlierItems, ...promptItems);
      renumber();
    },
    /** @param {readonly Bookmark[]} bookmarks */
    setBookmarks(bookmarks) {
      bookmarkCount.textContent = bookmarks.length === 0 ? '' : String(bookmarks.length);
      if (bookmarks.length === 0) {
        bookmarkList.replaceChildren(h('div', { className: 'outline-empty', text: 'Hover a message in the feed and click the flag on its right to bookmark it.' }));
        return;
      }
      bookmarkList.replaceChildren(
        ...bookmarks.map((bookmark) => {
          const remove = h('button', { className: 'outline-remove', title: 'Remove bookmark', attrs: { type: 'button' } }, [icon('cross')]);
          remove.addEventListener('click', (event) => {
            event.stopPropagation();
            onRemove(bookmark);
          });
          const item = jumpItem(
            bookmark.id,
            [icon('bookmark'), h('span', { className: 'outline-label', text: bookmark.label, title: `${kindNames[bookmark.kind]}: ${bookmark.label}` }), remove],
            'bookmark',
          );
          item.dataset.kind = bookmark.kind;
          return item;
        }),
      );
    },
    /** @param {number} index — the prompt being read now; -1 means above the first one */
    setCurrent(index) {
      if (index === current) return;
      promptItems[current]?.classList.remove('current');
      current = index;
      const item = promptItems[current];
      item?.classList.add('current');
      item?.scrollIntoView({ block: 'nearest' });
    },
    clear() {
      promptItems.length = 0;
      earlierItems = [];
      current = -1;
      promptList.replaceChildren();
      promptCount.textContent = '';
    },
  };
  api.setBookmarks([]);
  return api;
}
