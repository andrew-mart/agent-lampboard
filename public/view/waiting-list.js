// @ts-check
// The prompts that wait to be sent, over the box (outbox.js): each to be taken back into the box, or, waiting for the reader,
// sent again.
import { h } from './dom.js';

/** @typedef {import('../model/box-state.js').Waiting} Waiting */

/** @param {{ sendAgain: (id: string) => void, takeBack: (id: string) => void }} actions */
export function createWaitingList({ sendAgain, takeBack }) {
  const items = h('ul', { className: 'composer-waiting-items' });
  const element = h('section', { className: 'composer-waiting', attrs: { hidden: '', 'aria-label': 'Waiting to be sent' } }, [items]);
  /** @param {Waiting} prompt @param {boolean} isBehind — it goes after another one that is there still */
  const row = (prompt, isBehind) => {
    const { id, text, refused, uploads = [], picturesToCome = false, isGoing = false } = prompt;
    const isForReader = refused !== undefined || picturesToCome;
    const what = [...(text === '' ? [] : [text]), ...(uploads.length === 0 ? [] : [countOf(uploads)])].join(' · ');
    const again = h('button', { className: 'composer-waiting-again', text: 'Send again', attrs: { type: 'button' } });
    // of images alone that did not all come to the viewer nothing is left to send
    again.hidden = !isForReader || what === '';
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
    return h('li', { className: `composer-waiting-row${isForReader ? ' refused' : ''}` }, [
      h('span', { className: 'composer-waiting-text', text: what === '' ? 'Images' : what }),
      h('span', { className: 'composer-waiting-state', text: isGoing ? 'Goes now…' : (refused ?? stateOf(prompt, isBehind)) }),
      again,
      back,
    ]);
  };
  return {
    element,
    /** @param {readonly Waiting[]} waiting */
    show(waiting) {
      element.hidden = waiting.length === 0;
      items.replaceChildren(...waiting.map((one) => row(one, waiting.some(({ id }) => id === one.after))));
    },
  };
}

/** @param {readonly string[]} images */
const countOf = ({ length }) => (length === 1 ? '1 image' : `${length} images`);

/** What one waits for that was not refused. @param {Waiting} prompt @param {boolean} isBehind */
function stateOf({ told, picturesToCome }, isBehind) {
  if (picturesToCome === true) return 'Its images are not all with the viewer: they go up from another page, or went with it.';
  if (told !== undefined) return told.postponed ?? 'Sent, and not answered yet';
  return isBehind ? 'Goes after the one before it' : 'Waits to be sent';
}
