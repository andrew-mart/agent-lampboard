// @ts-check
// The bar over the sidebar's lists while they are narrowed — to one folder (folder-filter.js), to some groups of
// workspaces (group-filter.js): to what, how much is left out and how much of it waits for its user, and ✕ to show it all.
import { h } from './dom.js';
import { icon } from './icons.js';

/** @returns {HTMLElement} — the bar, put away until the lists are narrowed */
export function createNarrowedBar() {
  return h('div', { className: 'lists-narrowed', attrs: { hidden: '' } });
}

/**
 * What the bar holds.
 * @param {{ iconName: string, names: readonly HTMLElement[], left: { count: number, waiting: number }, leftTitle: string, showAll: { title: string, press: () => void } }} told
 *   — names: what the lists are narrowed to, or without; left: how many tabs are left out, and how many of them wait
 * @returns {Element[]}
 */
export function narrowedParts({ iconName, names, left: { count, waiting }, leftTitle, showAll }) {
  const left = [count === 0 ? undefined : `${count} hidden`, waiting === 0 ? undefined : `${waiting} waiting`].filter((part) => part !== undefined).join(' · ');
  const clear = h('button', { className: 'icon-button lists-show-all', title: showAll.title, attrs: { type: 'button', 'aria-label': showAll.title } }, [icon('cross')]);
  clear.addEventListener('click', showAll.press);
  return [icon(iconName), ...names, h('span', { className: 'lists-left-out', text: left, title: leftTitle }), clear];
}
