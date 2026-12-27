// @ts-check
// The prompts that wait to be sent, over the box (outbox.js): each to be taken back into the box, or, refused, sent again.
import { h } from './dom.js';

/** @param {{ sendAgain: (id: string) => void, takeBack: (id: string) => void }} actions */
export function createWaitingList({ sendAgain, takeBack }) {
  const items = h('ul', { className: 'composer-waiting-items' });
  const element = h('section', { className: 'composer-waiting', attrs: { hidden: '', 'aria-label': 'Waiting to be sent' } }, [items]);
  /** @param {import('../model/box-state.js').Waiting} waiting */
  const row = ({ id, text, refused, isGoing = false }) => {
    const again = h('button', { className: 'composer-waiting-again', text: 'Send again', attrs: { type: 'button' } });
    again.hidden = refused === undefined;
    again.addEventListener('click', () => sendAgain(id));
    const back = h('button', {
      className: 'composer-waiting-back',
      text: 'Back to the box',
      title: 'Take it back into the box: it is not sent',
      attrs: { type: 'button' },
    });
    // on its way, it may be in the terminal by now
    back.disabled = isGoing;
    back.addEventListener('click', () => takeBack(id));
    const state = isGoing ? 'Goes now…' : (refused ?? 'Waits to be sent');
    return h('li', { className: `composer-waiting-row${refused === undefined ? '' : ' refused'}` }, [
      h('span', { className: 'composer-waiting-text', text }),
      h('span', { className: 'composer-waiting-state', text: state }),
      again,
      back,
    ]);
  };
  return {
    element,
    /** @param {readonly import('../model/box-state.js').Waiting[]} waiting */
    show(waiting) {
      element.hidden = waiting.length === 0;
      items.replaceChildren(...waiting.map(row));
    },
  };
}
