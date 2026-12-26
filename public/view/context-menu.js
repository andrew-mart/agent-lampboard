// @ts-check
// A menu under the pointer: a few commands, each with its icon and the key that does the same. It takes the arrows and
// Enter while it is open, and goes with a scroll and with the window left too.
import { h } from './dom.js';
import { icon } from './icons.js';
import { atPointer } from './placing.js';

/**
 * @typedef {{ name: string, glyph: string, key: string | undefined, run: () => void }} MenuItem — glyph: an icon's name;
 *   key: as it is told in the menu
 */

/**
 * @param {{ at: { x: number, y: number }, label: string, groups: readonly (readonly MenuItem[])[], onClose: () => void }} menu
 *   — at: the pointer, in the window; label: what the menu is of; groups: a line between them
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ close: () => void }}
 */
export function openContextMenu({ at, label, groups, onClose }, overlays) {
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
  const close = () => overlays.close(element);
  /** @param {KeyboardEvent} event */
  const onKey = (event) => {
    const now = all.findIndex((button) => button === document.activeElement);
    const goTo = { ArrowDown: now + 1, ArrowUp: now <= 0 ? all.length - 1 : now - 1, Home: 0, End: all.length - 1 }[event.key];
    if (goTo !== undefined) all[goTo % all.length]?.focus({ preventScroll: true });
    else if (event.key === 'Tab') close();
    else return;
    // the page's own keys are not for it now
    event.preventDefault();
    event.stopPropagation();
  };
  const leaving = new window.AbortController();
  const during = { capture: true, signal: leaving.signal };
  document.addEventListener('keydown', onKey, during);
  document.addEventListener('scroll', close, during);
  window.addEventListener('resize', close, during);
  // the window's own: caught on its way down, it would come from each item the focus leaves
  window.addEventListener('blur', close, { signal: leaving.signal });
  overlays.open(element, {
    ...atPointer(at),
    onClose: () => {
      leaving.abort();
      onClose();
    },
  });
  all[0]?.focus({ preventScroll: true });
  return { close };
}
