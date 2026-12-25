// @ts-check
// A menu under the pointer: a few commands, each with its icon and the key that does the same. It takes the arrows, Enter
// and Esc while it is open, and goes with a press elsewhere, a scroll, the window left.
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {{ name: string, glyph: string, key: string | undefined, run: () => void }} MenuItem — glyph: an icon's name;
 *   key: as it is told in the menu
 */

/** The menu keeps this far from the window's edges, px. */
const edge = 8;
/** And this far under the pointer: what it is of stays in sight. */
const under = 10;

/**
 * @param {{ at: { x: number, y: number }, label: string, groups: readonly (readonly MenuItem[])[], onClose: () => void }} menu
 *   — at: the pointer, in the window; label: what the menu is of; groups: a line between them
 * @returns {{ close: () => void }}
 */
export function openContextMenu({ at, label, groups, onClose }) {
  const before = document.activeElement;
  const buttons = groups.map((items) =>
    items.map(({ name, glyph, key, run }) => {
      const button = h('button', { className: 'context-menu-item', attrs: { type: 'button', role: 'menuitem', tabindex: '-1' } }, [icon(glyph), h('span', { className: 'context-menu-name', text: name }), ...(key === undefined ? [] : [h('kbd', { className: 'context-menu-key', text: key })])]);
      button.addEventListener('click', () => {
        close();
        run();
      });
      return button;
    }),
  );
  const element = h('div', { className: 'context-menu', attrs: { role: 'menu', 'aria-label': label } }, buttons.flatMap((group, index) => [...(index === 0 ? [] : [h('div', { className: 'context-menu-line', attrs: { role: 'separator' } })]), ...group]));
  const all = buttons.flat();
  const leaving = new window.AbortController();
  const close = () => {
    if (leaving.signal.aborted) return;
    leaving.abort();
    const focused = element.contains(document.activeElement);
    element.remove();
    if (focused && before instanceof window.HTMLElement) before.focus({ preventScroll: true });
    onClose();
  };
  /** @param {KeyboardEvent} event */
  const onKey = (event) => {
    const now = all.findIndex((button) => button === document.activeElement);
    const goTo = { ArrowDown: now + 1, ArrowUp: now <= 0 ? all.length - 1 : now - 1, Home: 0, End: all.length - 1 }[event.key];
    if (goTo !== undefined) all[goTo % all.length]?.focus({ preventScroll: true });
    else if (event.key === 'Escape' || event.key === 'Tab') close();
    else return;
    // the page's own keys — Esc puts the panel away — are not for it now
    event.preventDefault();
    event.stopPropagation();
  };
  const during = { capture: true, signal: leaving.signal };
  document.addEventListener('keydown', onKey, during);
  document.addEventListener('pointerdown', (event) => (event.target instanceof window.Node && element.contains(event.target) ? undefined : close()), during);
  document.addEventListener('scroll', close, during);
  window.addEventListener('resize', close, during);
  // the window's own: caught on its way down, it would come from each item the focus leaves
  window.addEventListener('blur', close, { signal: leaving.signal });
  document.body.append(element);
  // under the pointer, or over it or left of it where the window ends
  const { width, height } = element.getBoundingClientRect();
  element.style.left = `${Math.max(edge, at.x + width + edge > window.innerWidth ? at.x - width : at.x)}px`;
  element.style.top = `${Math.max(edge, at.y + under + height + edge > window.innerHeight ? at.y - under - height : at.y + under)}px`;
  all[0]?.focus({ preventScroll: true });
  return { close };
}
