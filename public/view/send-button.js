// @ts-check
// The button that sends the prompt, and tells how it goes in place of words taking a line under the box: a ring spinning
// in place of its arrow while it goes, a tick for a moment once the terminal took it, its arrow again after.
import { h } from './dom.js';
import { icon } from './icons.js';

const signs = {
  arrow: () => icon('send'),
  sending: () => h('span', { className: 'send-spinner', attrs: { 'aria-hidden': 'true' } }),
  sent: () => icon('check'),
};
/** What each says on hover, but the arrow. */
const said = { sending: 'Sending to the terminal…', sent: 'Sent to the terminal' };

/** @param {{ title: string }} how — on hover, while it shows its arrow */
export function createSendButton({ title }) {
  const element = h('button', { className: 'composer-send', title, attrs: { type: 'submit', 'aria-label': 'Send' } }, [icon('send')]);
  return {
    element,
    /** @param {'arrow' | 'sending' | 'sent'} sign */
    show(sign) {
      element.replaceChildren(signs[sign]());
      if (sign === 'arrow') {
        element.removeAttribute('data-state');
        element.title = title;
        element.setAttribute('aria-label', 'Send');
      } else {
        element.dataset.state = sign;
        element.title = said[sign];
        element.setAttribute('aria-label', said[sign]);
      }
    },
  };
}
