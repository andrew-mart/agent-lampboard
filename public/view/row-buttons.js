// @ts-check
// The buttons of the open row in the sidebar, a workspace's or a session's: what they do to it is done in herdr.
import { whyNotDone } from '../model/herdr-commands.js';
import { askToClose } from './ask-to-close.js';
import { h, isEnterMeant } from './dom.js';
import { keepTitle } from './herdr-lamps.js';
import { askName } from './herdr-naming.js';
import { iconButton } from './icon-button.js';

/**
 * @typedef {import('../model/herdr-commands.js').Done} Done
 *
 * What a row stands for, to be changed from its buttons.
 * @typedef {object} RowSubject
 * @property {string} names — the title of the button that names it
 * @property {string} closes — and of the one that closes it: what that stops
 * @property {(box: HTMLInputElement) => { beside: readonly HTMLElement[], send: import('./herdr-naming.js').NameAsked['send'] }} naming —
 *   puts its name into a box, to be typed over: what stands beside the box, and what sends the name
 * @property {() => Promise<Done>} close
 * @property {Hiding} [hiding] - none: it is not hidden from the list
 * @property {{ isLit: boolean, toggle: () => void }} [keep] - its agent's lamp is kept lit; none: a row of no one agent
 * @property {Grouping} [grouping] - none: it is in no groups, a session
 */

/**
 * It is hidden from the list — an idle session until its agent changes state, a workspace until it is shown again — or, hidden,
 * shown there again.
 * @typedef {object} Hiding
 * @property {boolean} isHidden
 * @property {string} title
 * @property {() => Promise<Done>} change
 */

/**
 * @typedef {object} Grouping
 * @property {string | undefined} now — the group it is in; none: in none
 * @property {(group: string | undefined) => Promise<Done>} put
 */

/**
 * The lists the rows stand in.
 * @typedef {object} RowLists
 * @property {() => boolean} isHeld — whether something in them is being typed, asked or dragged, and they stay as they are
 * @property {() => void} hold
 * @property {() => void} drawAnew — whatever herdr has now, held no more
 * @property {() => readonly string[]} groups — those there are, to put a workspace in
 * @property {() => string | undefined} openTab — herdr's tab that the page shows, by its id: what is open in the lists goes with it
 */

/**
 * @param {RowLists} lists
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createRowButtons({ isHeld, hold, drawAnew, groups, openTab }, overlays) {
  /** What stands in the place of the open row while its buttons are shown. */
  /** @type {HTMLElement | undefined} */
  let openRow;

  /**
   * The row's name — its text part — turns into a box holding it; Enter names it, a click elsewhere leaves it.
   * @param {HTMLElement} dressed
   * @param {Element} text
   * @param {RowSubject} subject
   */
  const startNaming = (dressed, text, subject) => {
    hold();
    const box = h('input', { className: 'herdr-row-name', attrs: { type: 'text', maxlength: '60', 'aria-label': subject.names } });
    const { beside, send } = subject.naming(box);
    text.replaceWith(...beside, box);
    dressed.querySelector('.herdr-row-actions')?.remove();
    askName(box, { within: overlays.open(dressed, { closesOn: 'click' }), send, refused: 'herdr did not rename it.' });
  };

  /**
   * The row's buttons give way to the question whether to close what it stands for: ✓ closes — the title tells what
   * that stops — ✕ keeps it.
   * @param {HTMLElement} dressed
   * @param {RowSubject} subject
   */
  const startClosing = (dressed, subject) => {
    hold();
    const yes = iconButton('herdr-row-confirm-close', 'check', subject.closes);
    const no = iconButton('herdr-row-confirm-cancel', 'cross', 'Keep it');
    const failed = h('span', { className: 'herdr-row-failed', attrs: { hidden: '' } });
    askToClose({
      within: overlays.open(dressed, { closesOn: 'escape' }),
      yes,
      no,
      close: subject.close,
      onRefused: (outcome) => {
        failed.hidden = false;
        failed.textContent = whyNotDone(outcome, 'herdr did not close it.');
      },
    });
    dressed.querySelector('.herdr-row-actions')?.replaceChildren(yes, no, failed);
    yes.focus();
  };

  /**
   * The groups to put a workspace in, under its row: those there are, the one it is in marked, a new one to name, or none.
   * @param {HTMLElement} dressed
   * @param {Grouping} grouping
   */
  const startGrouping = (dressed, { now, put }) => {
    hold();
    const failed = h('div', { className: 'herdr-row-failed', attrs: { hidden: '' } });
    /** @param {string | undefined} group */
    const choose = (group) => {
      failed.hidden = true;
      void put(group).then((outcome) => {
        if (outcome.ok) return overlays.close(pick);
        failed.hidden = false;
        failed.textContent = whyNotDone(outcome, 'The group stayed as it was.');
      });
    };
    /** @param {string} text @param {string | undefined} group */
    const choice = (text, group) => {
      const button = h('button', { className: 'herdr-group-choice', text, attrs: { type: 'button', 'aria-pressed': String(group === now) } });
      button.addEventListener('click', () => choose(group));
      return button;
    };
    const box = h('input', { className: 'herdr-group-new', attrs: { type: 'text', maxlength: '60', placeholder: 'New group', 'aria-label': 'Name of a new group' } });
    box.addEventListener('keydown', (event) => {
      if (isEnterMeant(event) && box.value.trim() !== '') choose(box.value);
    });
    const pick = h('div', { className: 'herdr-group-pick' }, [...groups().map((name) => choice(name, name)), ...(now === undefined ? [] : [choice('No group', undefined)]), box, failed]);
    dressed.after(pick);
    const list = dressed.parentElement;
    overlays.open(pick, { of: openTab(), onClose: drawAnew, openerAnew: () => list?.querySelector('.selected') });
    box.focus();
  };

  /**
   * @param {HTMLElement} dressed
   * @param {string} textSelector
   * @param {RowSubject} subject
   */
  const buttonsOf = (dressed, textSelector, subject) => {
    const { hiding, keep, grouping } = subject;
    const naming = iconButton('herdr-row-rename', 'edit', subject.names);
    naming.addEventListener('click', () => {
      const text = dressed.querySelector(textSelector);
      if (text !== null) startNaming(dressed, text, subject);
    });
    const closing = iconButton('herdr-row-close', 'cross', subject.closes);
    closing.addEventListener('click', () => startClosing(dressed, subject));
    return [keep && keepButton(dressed, keep), naming, grouping && groupButton(dressed, grouping), hiding && hideButton(dressed, hiding), closing].filter((button) => button !== undefined);
  };
  /** Its lamp stays lit to come back to, until the mark is taken off or the agent changes state. @param {HTMLElement} dressed @param {NonNullable<RowSubject['keep']>} keep */
  const keepButton = (dressed, keep) => {
    const button = iconButton('herdr-row-keep', 'later', keepTitle(keep.isLit));
    button.setAttribute('aria-pressed', String(keep.isLit));
    button.addEventListener('click', () => {
      keep.toggle();
      overlays.close(dressed);
    });
    return button;
  };
  /** @param {HTMLElement} dressed @param {Grouping} grouping */
  const groupButton = (dressed, grouping) => {
    const button = iconButton('herdr-row-group', 'layers', 'Put this workspace in a group');
    button.addEventListener('click', () => {
      if (!isHeld()) startGrouping(dressed, grouping);
    });
    return button;
  };
  /** @param {HTMLElement} dressed @param {Hiding} hiding */
  const hideButton = (dressed, { isHidden, title, change }) => {
    const button = isHidden ? iconButton('herdr-row-show', 'eye', title) : iconButton('herdr-row-hide', 'hide', title);
    button.addEventListener('click', () => {
      button.disabled = true;
      void change().then(() => overlays.close(dressed));
    });
    return button;
  };

  /**
   * What the open row gives way to: the same, a link no more, with its buttons in the place of its lamp.
   * @param {HTMLElement} row
   * @param {string} textSelector
   * @param {RowSubject} subject
   */
  const dress = (row, textSelector, subject) => {
    const dressed = h('div', { className: `${row.className} herdr-row-dressed` });
    const style = row.getAttribute('style');
    if (style !== null) dressed.setAttribute('style', style);
    const lamp = row.querySelector(':scope > .herdr-status');
    dressed.append(...[...row.childNodes].filter((child) => child !== lamp));
    dressed.append(h('span', { className: 'herdr-row-actions' }, buttonsOf(dressed, textSelector, subject)));
    dressed.addEventListener('click', ({ target }) => {
      const on = target instanceof window.HTMLElement ? target.closest('button, input') : null;
      if (on === null && !isHeld()) overlays.close(dressed);
    });
    return dressed;
  };

  return {
    /**
     * A click on the row while it is the open one — a second click, the first opened it — shows its buttons; another click
     * on it puts them away. A click on a row not open opens it.
     * @param {HTMLElement} row
     * @param {string} textSelector — the row's name part, which naming turns into a box
     * @param {RowSubject} subject
     */
    offer(row, textSelector, subject) {
      row.addEventListener('click', (event) => {
        if (!row.classList.contains('selected')) return;
        event.preventDefault();
        if (isHeld()) return;
        const list = row.parentElement;
        const dressed = dress(row, textSelector, subject);
        openRow = dressed;
        overlays.open(dressed, {
          insteadOf: row,
          of: openTab(),
          closesOn: 'escape',
          onClose: () => {
            openRow = undefined;
            drawAnew();
          },
          openerAnew: () => list?.querySelector('.selected'),
        });
      });
    },
    /** Puts them away, the lists drawn anew then. @returns {boolean} whether they were shown */
    putAway() {
      if (openRow === undefined) return false;
      overlays.close(openRow);
      return true;
    },
  };
}
