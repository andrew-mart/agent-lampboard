// @ts-check
// What Codex or agy sends next, once its turn is over, over the box: to be sent now, or taken back into the box. Claude
// Code's queue shows in its feed (waiting-bubble.js).
import { h } from './dom.js';

/**
 * @param {import('../model/box-offers.js').QueueOffer} offer
 * @param {{ sendNow: () => void, takeBack: () => void }} actions
 */
export function createQueuedList(offer, { sendNow, takeBack }) {
  const items = h('ul', { className: 'composer-queued-items' });
  const element = h('section', { className: 'composer-queued', attrs: { hidden: '', 'aria-label': 'Queued' } }, [
    h('div', { className: 'composer-queued-note', text: offer.note }),
    items,
  ]);
  /** @param {string} className @param {string} text @param {string} title @param {() => void} act */
  const button = (className, text, title, act) => {
    const made = h('button', { className, text, attrs: { type: 'button', title } });
    made.addEventListener('click', act);
    return made;
  };
  // the terminals take back, or send, from the last one on: it has the buttons
  const buttons = [
    button('composer-queued-edit', 'Edit', offer.takeBack, takeBack),
    button('composer-queued-now', 'Send now', offer.sendNow, sendNow),
  ];
  /** @type {readonly string[]} */
  let shown = [];
  return {
    element,
    /** @param {readonly string[]} queued @param {{ canUse: boolean }} how */
    show(queued, { canUse }) {
      for (const one of buttons) one.disabled = !canUse;
      // drawn anew only as it changes: the button focused and the words selected stay so
      if (queued.length === shown.length && queued.every((item, at) => item === shown[at])) return;
      shown = queued;
      element.hidden = queued.length === 0;
      const rows = queued.map((text) => h('li', {}, [h('span', { className: 'composer-queued-text', text })]));
      rows.at(-1)?.append(...buttons);
      items.replaceChildren(...rows);
    },
  };
}
