// @ts-check
// Ctrl+Tab over the page, as an editor's: herdr's tabs in the order they were opened (model/recent-tabs.js), each drawn
// as the session list draws it — its session's title, its workspace and tab, its lamp — the one opened before this one
// marked. Tab with Ctrl held goes on down the list — round to the first past the last —
// Shift+Tab back, the arrows too, and the wheel a tab a notch — Ctrl held, it would zoom the page, not scroll the
// list; letting go of Ctrl opens the tab marked, as Enter or a click on a tab does; Escape
// leaves the tab open as it was. A browser keeps Ctrl+Tab to itself in its tabs: the page has it in a window of its own —
// installed as an app — or in full screen. On a phone it slides up from the bottom of the screen, from the strip under the
// box: a tap on a tab opens it, a tap beside the list leaves the tab open as it was.
import { h } from './dom.js';

/** A notch of a mouse's wheel, in pixels — a step of the mark; a line and a page of it, where the wheel counts those. */
const wheelNotch = 100;
const wheelLine = 40;
const wheelPage = 800;

/**
 * @typedef {import('../model/recent-tabs.js').SwitcherEntry} SwitcherEntry
 * @typedef {import('../model/herdr.js').Opened} Opened
 */

/**
 * @param {{ entries: () => readonly SwitcherEntry[], open: (place: Opened) => void, rowOf: (entry: SwitcherEntry) => HTMLElement }} parts
 *   — entries: the tabs as they were opened, the latest first — the one open now first; open: a tab switched to; rowOf:
 *   a tab's row as the session list draws it
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ element: HTMLElement, grip: HTMLElement }} — element: the switcher and, slid up from the bottom, the shade over
 *   the page beside it; grip: for a phone, the strip under the box, in the space it leaves there, which slides it up
 */
export function createTabSwitcher({ entries, open, rowOf }, overlays) {
  const list = h('ol', { className: 'tab-switcher-list', attrs: { role: 'listbox', 'aria-label': 'Recent tabs' } });
  const shade = h('div', { className: 'tab-switcher-shade' });
  const panel = h('div', { className: 'tab-switcher', attrs: { role: 'dialog', 'aria-label': 'Switch tabs' } }, [h('div', { className: 'tab-switcher-title', text: 'Recent tabs' }), list]);
  const element = h('div', { className: 'tab-switcher-layer', attrs: { hidden: '' } }, [shade, panel]);
  /** The tabs shown, while the switcher is: the marked one's place among them. */
  /** @type {{ tabs: readonly SwitcherEntry[], marked: number } | undefined} */
  let showing;
  /** How far the wheel has turned toward its next step, in pixels: a touchpad's strokes are small. */
  let wheeled = 0;

  const draw = () => {
    if (showing === undefined) return;
    const { tabs, marked } = showing;
    list.replaceChildren(
      ...tabs.map((entry, at) => {
        const item = h('li', { className: `tab-switcher-item${at === marked ? ' selected' : ''}`, attrs: { role: 'option', 'aria-selected': String(at === marked) } }, [rowOf(entry)]);
        item.addEventListener('click', () => choose(at));
        return item;
      }),
    );
    list.children[marked]?.scrollIntoView?.({ block: 'nearest' });
  };
  const hide = () => overlays.close(element);
  /** @param {readonly SwitcherEntry[]} tabs @param {number} marked */
  const show = (tabs, marked) => {
    showing = { tabs, marked };
    wheeled = 0;
    overlays.open(element, {
      onClose: () => {
        showing = undefined;
        element.classList.remove('from-bottom');
        list.replaceChildren();
      },
    });
    draw();
  };
  shade.addEventListener('click', hide);
  const grip = h('button', { className: 'tabs-grip', title: 'Recent tabs', attrs: { type: 'button', 'aria-label': 'Recent tabs' } }, [h('span', { className: 'tabs-grip-bar' })]);
  // the tabs as they were opened, the one opened before marked
  grip.addEventListener('click', () => {
    const tabs = entries();
    element.classList.add('from-bottom');
    show(tabs, Math.min(1, tabs.length - 1));
  });
  /** @param {number} at */
  const choose = (at) => {
    const entry = showing?.tabs[at];
    hide();
    if (entry !== undefined) open(entry.place);
  };
  /** @param {number} step */
  const move = (step) => {
    if (showing === undefined) return;
    const count = showing.tabs.length;
    showing = { ...showing, marked: (showing.marked + step + count) % count };
    draw();
  };

  window.addEventListener(
    'keydown',
    (event) => {
      if (showing === undefined) {
        if (!(event.ctrlKey && event.key === 'Tab')) return;
        const tabs = entries();
        // a tab to switch to besides the one open
        if (tabs.length < 2) return;
        event.preventDefault();
        event.stopPropagation();
        show(tabs, event.shiftKey ? tabs.length - 1 : 1);
        return;
      }
      /** @type {Readonly<Record<string, () => void>>} */
      const keys = {
        Tab: () => move(event.shiftKey ? -1 : 1),
        ArrowDown: () => move(1),
        ArrowUp: () => move(-1),
        Enter: () => choose(showing?.marked ?? 0),
      };
      const action = keys[event.key];
      if (action === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (event) => {
      if (showing !== undefined && event.key === 'Control') choose(showing.marked);
    },
    true,
  );
  // the wheel moves the mark a tab a notch, down or up, as the arrows do — not the page's zoom, Ctrl being held
  window.addEventListener(
    'wheel',
    (event) => {
      if (showing === undefined) return;
      event.preventDefault();
      wheeled += event.deltaY * (event.deltaMode === window.WheelEvent.DOM_DELTA_LINE ? wheelLine : event.deltaMode === window.WheelEvent.DOM_DELTA_PAGE ? wheelPage : 1);
      const steps = Math.trunc(wheeled / wheelNotch);
      if (steps === 0) return;
      wheeled -= steps * wheelNotch;
      move(steps);
    },
    { capture: true, passive: false },
  );
  // the window left — another app, another tab — the switcher goes: Ctrl let go there is not heard here
  window.addEventListener('blur', hide);
  return { element, grip };
}
