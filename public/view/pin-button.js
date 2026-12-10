// @ts-check
// The pin over a file in the side panel — or over a folder's files, the folder — pins it beside the open session — on the session's desk (desks.js), every
// session at the desk showing it, or to the session alone, chosen once it is pressed — and, pressed while it is pinned,
// unpins it from everywhere it is. A pin the viewer refused, or did not answer, says why under it. There over a file or
// a folder's files while a session is open, none otherwise.
import { h } from './dom.js';
import { icon } from './icons.js';
import { pinRefusals } from './pins-store.js';

/**
 * @typedef {import('../model/pins.js').PinScope} PinScope
 * @typedef {import('./pins-store.js').PinOutcome} PinOutcome
 * @typedef {{ scopesOf: (path: string) => readonly PinScope[] | undefined, pin: (path: string, scope: PinScope) => Promise<PinOutcome>, unpin: (path: string) => void }} PinFiles
 *   — scopesOf: where a file is pinned, none while no session is open to pin it beside; pin: a file pinned there, how
 *   it went; unpin: a file unpinned from everywhere
 */

/**
 * @param {PinFiles} pins
 * @returns {{ element: HTMLElement, show: (path: string | undefined, what?: 'file' | 'folder') => void, refresh: () => void }}
 *   — show: the file the panel shows now — or the folder whose files it lists — none for another list; refresh: drawn
 *   again for the pins as they stand
 */
export function createPinButton(pins) {
  const button = h('button', { className: 'icon-button panel-pin', attrs: { type: 'button' } }, [icon('pin')]);
  /** @param {PinScope} scope @param {string} words @param {string} title */
  const toward = (scope, words, title) => {
    const made = h('button', { className: `panel-pin-to-${scope}`, text: words, title, attrs: { type: 'button' } });
    made.addEventListener('click', () => {
      if (path !== undefined) void pins.pin(path, scope).then(tell);
      choice.hidden = true;
      draw();
    });
    return made;
  };
  const choice = h('div', { className: 'panel-pin-choice', attrs: { hidden: '', role: 'group', 'aria-label': 'Where to pin it' } }, [
    toward('folder', 'To the desk', "Pin it on the session's desk: every session at the desk shows it"),
    toward('session', 'To this session', 'Pin it beside this session alone'),
  ]);
  /** Why the file was not pinned, under the pin as the choice is. */
  const told = h('div', { className: 'panel-pin-choice panel-pin-told', attrs: { hidden: '', role: 'status' } });
  const element = h('span', { className: 'panel-pin-slot', attrs: { hidden: '' } }, [button, choice, told]);
  /**
   * What comes under the pin shown — the choice, why it was not pinned — hung leftward from it, or, where that would
   * take it off the screen's left edge, rightward: on a phone the pin stands at the left of the head's second row.
   * Placed on the screen by the pin's edges rather than inside the head: on a phone the head's buttons scroll
   * sideways, and a row that scrolls cuts off whatever hangs below it.
   * @param {HTMLElement} under
   */
  const unfold = (under) => {
    const pin = button.getBoundingClientRect();
    under.style.setProperty('--pin-bottom', `${pin.bottom}px`);
    under.style.setProperty('--pin-left', `${pin.left}px`);
    under.style.setProperty('--pin-right', `${pin.right}px`);
    under.classList.remove('rightward');
    under.hidden = false;
    under.classList.toggle('rightward', under.getBoundingClientRect().left < 0);
  };
  /** @param {PinOutcome} outcome */
  const tell = (outcome) => {
    if (outcome === 'pinned') return;
    told.textContent = pinRefusals[outcome];
    unfold(told);
  };
  /** What is under the pin gone: the choice, and why it was not pinned. */
  const fold = () => {
    choice.hidden = true;
    told.hidden = true;
  };
  /** The file shown in the panel, or the folder whose files it lists. */
  /** @type {string | undefined} */
  let path;
  /** @type {'file' | 'folder'} */
  let what = 'file';
  const draw = () => {
    const scopes = path === undefined ? undefined : pins.scopesOf(path);
    element.hidden = scopes === undefined;
    const pinned = scopes !== undefined && scopes.length > 0;
    const where = (scopes ?? []).map((scope) => (scope === 'folder' ? 'the desk' : 'this session')).join(' and ');
    const name = path?.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? '';
    button.title = pinned ? `Unpin the ${what} ${name} — pinned to ${where}` : `Pin the ${what} ${name} beside the session, in its outline`;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(pinned));
    if (element.hidden || pinned) choice.hidden = true;
  };
  button.addEventListener('click', () => {
    if (path === undefined) return;
    if (button.getAttribute('aria-pressed') === 'true') {
      pins.unpin(path);
      draw();
    } else if (choice.hidden) {
      told.hidden = true;
      unfold(choice);
    } else choice.hidden = true;
  });
  // what is under the pin goes on a press elsewhere, or Escape
  document.addEventListener('pointerdown', (event) => {
    if (event.target instanceof window.Node && !element.contains(event.target)) fold();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') fold();
  });
  draw();
  return {
    element,
    show(next, shownWhat = 'file') {
      path = next;
      what = shownWhat;
      fold();
      draw();
    },
    refresh: draw,
  };
}
