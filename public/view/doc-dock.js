// @ts-check
// The documents the side panel showed — files, notes, a branch's changes — put away under the feed, over the box, as cards, the
// latest first, in whichever session is open: a card opens its document again, its × closes it for good. Those the side panel has
// now, the one shown, one under it and the changes whose list stands beside it, have no card, the others stay to switch to; with
// none other kept there is no dock. Changes put away as they are being read are read on, and their card says so until they are there.
// Cards that do not fit are leafed through sideways — by the mouse wheel too; on a phone by a finger.
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @param {{ docs: () => readonly import('./file-panel.js').DocShown[], open: (key: string) => void, close: (key: string) => void, iconOf: (name: string) => HTMLElement }} parts
 *   — docs: the side panel's, the latest first; open: one shown in the side panel again; close: one closed for good;
 *   iconOf: a file's icon by its name
 * @returns {{ element: HTMLElement, show: (shown: readonly string[]) => void }} — show: drawn for the documents kept now, but
 *   those the side panel has
 */
export function createDocDock({ docs, open, close, iconOf }) {
  const element = h('nav', { className: 'doc-dock', attrs: { hidden: '', 'aria-label': 'Documents put away' } });
  // cards that do not fit scroll sideways under the mouse wheel, their scrollbar hidden; cards that fit leave the wheel to
  // the feed
  element.addEventListener(
    'wheel',
    (event) => {
      if (element.scrollWidth <= element.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      event.preventDefault();
      element.scrollLeft += event.deltaY;
    },
    { passive: false },
  );
  /** @param {import('./file-panel.js').DocShown} doc */
  const signOf = ({ kind, name, isReading }) => {
    if (isReading) return h('span', { className: 'doc-card-reading', attrs: { 'aria-hidden': 'true' } });
    return kind === 'file' ? iconOf(name) : icon(kind === 'note' ? 'note' : 'branch');
  };
  /** @param {import('./file-panel.js').DocShown} doc */
  const card = (doc) => {
    const name = h('span', { text: doc.isReading ? 'Reading the branch…' : doc.name });
    const opening = h('button', { className: 'doc-card-open', title: `Open ${doc.name}`, attrs: { type: 'button' } }, [signOf(doc), name]);
    const closing = h('button', { className: 'icon-button doc-card-close', title: 'Close it', attrs: { type: 'button', 'aria-label': `Close ${doc.name}` } }, [icon('cross')]);
    opening.addEventListener('click', () => open(doc.key));
    closing.addEventListener('click', () => close(doc.key));
    return h('div', { className: 'doc-card' }, [opening, closing]);
  };
  return {
    element,
    show(shown) {
      const kept = docs().filter((doc) => !shown.includes(doc.key));
      element.hidden = kept.length === 0;
      element.replaceChildren(...(element.hidden ? [] : kept.map(card)));
    },
  };
}
