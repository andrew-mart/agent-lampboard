// @ts-check
// What the reader changed and the viewer does not have, or not where it was made, said over the page wherever its reader is by
// then: that it waits for the viewer to answer, or to be able to write it; or, until that is closed, that the viewer refused
// it, and why, or where it is.
import { h } from './dom.js';
import { icon } from './icons.js';
import { unsavedEvent } from './viewer-store.js';

/** Hears of it on the window (viewer-store.js) as long as the page is there. */
export function createUnsavedNotice() {
  const words = h('span');
  const close = h('button', { className: 'icon-button', title: 'Close the notice', attrs: { type: 'button', 'aria-label': 'Close the notice' } }, [icon('cross')]);
  const element = h('div', { className: 'unsaved-notice', attrs: { role: 'status', hidden: '' } }, [words, close]);
  document.body.append(element);

  /** Whose changes wait, and how. @type {Map<string, 'waits' | 'fails'>} */
  const waiting = new Map();
  /** Of one refused, or put elsewhere, the latest: its reader is to have read it. @type {string | undefined} */
  let toRead;
  const draw = () => {
    element.hidden = toRead === undefined && waiting.size === 0;
    const isFailing = [...waiting.values()].includes('fails');
    // nobody can close it then: it takes less room, and no presses (style.css)
    element.classList.toggle('waiting', toRead === undefined);
    words.textContent = toRead ?? (isFailing ? 'Not saved yet: the viewer cannot write it, its log says why' : 'Not saved yet: the viewer does not answer');
    close.hidden = toRead === undefined;
  };
  window.addEventListener(unsavedEvent, (event) => {
    if (!(event instanceof CustomEvent)) return;
    /** @type {import('./viewer-store.js').Unsaved} */
    const told = event.detail;
    if (told.state === 'waits' || told.state === 'fails') waiting.set(told.of, told.state);
    if (told.state === 'saved' || told.state === 'refused') waiting.delete(told.of);
    if (told.state === 'refused') toRead = `Not saved: ${told.why}`;
    if (told.state === 'elsewhere') toRead = told.where;
    draw();
  });
  close.addEventListener('click', () => {
    toRead = undefined;
    draw();
  });
}
