// @ts-check
// What the reader changed and the viewer does not have, said over the page wherever its reader is by then: that it waits for
// the viewer to answer, or that the viewer refused it, and why, until that is closed.
import { h } from './dom.js';
import { icon } from './icons.js';
import { unsavedEvent } from './viewer-store.js';

/** Hears of it on the window (viewer-store.js) as long as the page is there. */
export function createUnsavedNotice() {
  const words = h('span');
  const close = h('button', { className: 'icon-button', title: 'Close the notice', attrs: { type: 'button', 'aria-label': 'Close the notice' } }, [icon('cross')]);
  const element = h('div', { className: 'unsaved-notice', attrs: { role: 'status', hidden: '' } }, [words, close]);
  document.body.append(element);

  /** Whose changes wait. @type {Set<string>} */
  const waiting = new Set();
  /** Why one was refused, the latest. @type {string | undefined} */
  let refusal;
  const draw = () => {
    element.hidden = refusal === undefined && waiting.size === 0;
    words.textContent = refusal === undefined ? 'Not saved yet: the viewer does not answer' : `Not saved: ${refusal}`;
    close.hidden = refusal === undefined;
  };
  window.addEventListener(unsavedEvent, (event) => {
    if (!(event instanceof CustomEvent)) return;
    /** @type {import('./viewer-store.js').Unsaved} */
    const told = event.detail;
    if (told.state === 'waits') waiting.add(told.of);
    else waiting.delete(told.of);
    if (told.state === 'refused') refusal = told.why;
    draw();
  });
  close.addEventListener('click', () => {
    refusal = undefined;
    draw();
  });
}
