// @ts-check
// Finding in a document on a leaf of the side panel (shown-file.js): a field over the document, where every match is lit as
// the words are typed and one of them, the current one, is come to; the way from it to the next and to the one before; and
// the button for it in the panel's head. What is looked through is given to it once it is drawn, and is looked through again
// when it is drawn anew.
import { h, isCtrlWith, isEnterMeant } from './dom.js';
import { iconButton } from './icon-button.js';
import { panelButton } from './panel-button.js';

/**
 * A document drawn, as it is looked through.
 * @typedef {object} Searched
 * @property {(query: string) => Promise<number>} search — lights every match, and says how many there are: none for a blank query
 * @property {() => number} firstInView — the first match from the top of what is in view
 * @property {(index: number) => Promise<void>} show — has the match be the current one, and brings it into view
 * @property {() => void} clear — lights none
 * @property {{ get: () => number, set: (top: number) => void }} scroll — how far the document is scrolled
 * @property {() => string} selected — the text selected in it
 * @property {boolean} isLong — to look through it takes a while: that is not done at each letter
 */

/** A long document is looked through once nothing was typed for so long. */
const pauseMs = 300;

/**
 * @param {object} told
 * @param {() => void} told.onOpen — it is about to open
 * @param {() => void} told.onDone — closed with the cursor in it: that goes to the document
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createFindBar({ onOpen, onDone }, overlays) {
  const button = panelButton('search', 'Find in the document (Ctrl+F)', 'panel-find');
  button.hidden = true;
  const field = h('input', { className: 'find-field', attrs: { type: 'text', 'aria-label': 'Find in the document', placeholder: 'Find', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search' } });
  const status = h('span', { className: 'find-status', attrs: { role: 'status' } });
  const previous = iconButton('find-previous', 'down', 'Previous match (Shift+Enter)');
  const next = iconButton('find-next', 'down', 'Next match (Enter)');
  const closing = iconButton('find-close', 'cross', 'Close the search (Esc)');
  const element = h('div', { className: 'find-bar', attrs: { role: 'search', hidden: '' } }, [field, status, previous, next, closing]);

  /** What is looked through: none while nothing is drawn. @type {Searched | undefined} */
  let searched;
  /** The matches lit: how many, and which of them is the current one. */
  let matches = { count: 0, at: 0 };
  /**
   * Where the words are looked for from, and where the match shown last has brought the document. A match is brought to the middle of
   * the view, and one more letter looked for from there would find what stands over it.
   */
  let place = { from: 0, broughtTo: 0 };
  /** The look put off until the typing pauses. @type {ReturnType<typeof setTimeout> | undefined} */
  let putOff;
  const noneIsPutOff = () => {
    clearTimeout(putOff);
    putOff = undefined;
  };
  /** The looks begun, and given up: one overtaken by a later shows nothing once it is answered. */
  let looks = 0;

  /** @param {{ count: number, at: number }} found @param {string} [none] - what is told when there is no match */
  const tell = (found, none = '') => {
    matches = found;
    status.textContent = found.count === 0 ? none : `${found.at + 1} of ${found.count}`;
    for (const way of [previous, next]) way.disabled = found.count === 0;
  };
  tell({ count: 0, at: 0 });

  const look = async () => {
    noneIsPutOff();
    const turn = ++looks;
    const drawn = searched;
    if (drawn === undefined) return;
    const { scroll } = drawn;
    const query = field.value;
    const count = await drawn.search(query).catch((error) => void console.warn('A document was not looked through', error));
    if (turn !== looks) return;
    if (count === undefined) return tell({ count: 0, at: 0 }, 'Could not look');
    // its reader may have scrolled it since
    if (scroll.get() === place.broughtTo) scroll.set(place.from);
    else place = { from: scroll.get(), broughtTo: scroll.get() };
    tell({ count, at: count === 0 ? 0 : drawn.firstInView() }, query.trim() === '' ? '' : 'Not found');
    if (count === 0) return;
    await drawn.show(matches.at);
    if (turn === looks) place.broughtTo = scroll.get();
  };
  /** On to the next match, or back to the one before; to the first one of words not looked for yet. @param {1 | -1} way */
  const step = async (way) => {
    if (putOff !== undefined) return look();
    const drawn = searched;
    if (drawn === undefined || matches.count === 0) return;
    const { count, at } = matches;
    tell({ count, at: (at + way + count) % count });
    const turn = looks;
    await drawn.show(matches.at);
    // typed on, the words are looked for from here
    if (turn === looks) place = { from: drawn.scroll.get(), broughtTo: drawn.scroll.get() };
  };

  /** The words are looked for from where the document is read now. */
  const lookAnew = () => {
    const now = searched?.scroll.get() ?? 0;
    place = { from: now, broughtTo: now };
    void look();
  };
  /** The matches are let go of: what is still being looked for, too. */
  const forget = () => {
    noneIsPutOff();
    looks++;
    searched?.clear();
    tell({ count: 0, at: 0 });
  };
  const isOpen = () => !element.hidden;
  const close = () => overlays.close(element);
  const open = () => {
    const isWriting = isOpen() && document.activeElement === field;
    const selected = (isWriting ? undefined : searched?.selected().trim()) ?? '';
    const isAsked = selected !== '' && !selected.includes('\n') && selected !== field.value;
    if (isAsked) field.value = selected;
    if (!isOpen()) {
      onOpen();
      overlays.open(element, {
        opener: button,
        closesOn: 'escape',
        onClose: () => {
          forget();
          if (element.contains(document.activeElement)) onDone();
        },
      });
      lookAnew();
    } else if (isAsked) lookAnew();
    field.focus();
    field.select();
  };

  button.addEventListener('click', () => (isOpen() ? close() : open()));
  closing.addEventListener('click', close);
  field.addEventListener('input', () => {
    noneIsPutOff();
    if (searched?.isLong === true) putOff = setTimeout(() => void look(), pauseMs);
    else void look();
  });
  field.addEventListener('keydown', (event) => {
    if (!isEnterMeant(event)) return;
    event.preventDefault();
    void step(event.shiftKey ? -1 : 1);
  });
  previous.addEventListener('click', () => void step(-1));
  next.addEventListener('click', () => void step(1));

  return {
    button,
    element,
    /** Whether what is shown can be looked through at all: that is known before it is drawn. @param {boolean} isSearchable */
    offer(isSearchable) {
      button.hidden = !isSearchable;
      if (!isSearchable) close();
    },
    /** What is drawn now: none while it is let go of. @param {Searched | undefined} drawn */
    over(drawn) {
      if (isOpen()) forget();
      searched = drawn;
      if (isOpen()) lookAnew();
    },
    /** Opens it, or takes the cursor to it: what is selected in the document is looked for, or the words of before. */
    open,
    close,
    /**
     * The text drawn is in other pieces of the page than it was: what was lit in it is lit anew, and the document stays where it is
     * read.
     */
    async relight() {
      const drawn = searched;
      if (drawn === undefined || matches.count === 0) return;
      const turn = ++looks;
      const count = await drawn.search(field.value);
      if (turn !== looks) return;
      const readTo = drawn.scroll.get();
      tell({ count, at: matches.at });
      await drawn.show(matches.at);
      drawn.scroll.set(readTo);
      place = { from: readTo, broughtTo: readTo };
    },
    /**
     * A key pressed over the document, or in it: Ctrl+F, and F3 to the next match while it is open.
     * @param {KeyboardEvent} event
     * @returns {boolean} — whether it was for the search
     */
    hears(event) {
      if (isFindKey(event) && !button.hidden) open();
      else if (event.key === 'F3' && isOpen()) void step(event.shiftKey ? -1 : 1);
      else return false;
      return true;
    },
  };
}

/** Whether a key asks to find. @param {KeyboardEvent} event */
export function isFindKey(event) {
  return isCtrlWith(event, 'f') && !event.shiftKey;
}
