// @ts-check
// The folder the sidebar's lists are narrowed to (model/folder-filter.js): a button in the sidebar's head opens the
// folders to pick from, as a tree, each with how many tabs it holds; the one picked stands over the lists with how much
// is left out — and how many of it wait for their user — until ✕ lets it go.
import { foldersToPick } from '../model/folder-filter.js';
import { workspaceNameOf } from '../model/folders.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/** How many folders are offered at most: a list of every session's would go on for screens. */
const offeredAtMost = 30;

/**
 * @param {{ paths: () => readonly string[], chosen: () => string | undefined, choose: (folder: string | undefined) => void }} parts
 *   — paths: the folder of each tab, or session, listed now; chosen: the folder the lists are narrowed to, none: they are
 *   not; choose: narrowed to another, or no more
 * @returns {{ button: HTMLButtonElement, choices: HTMLElement, now: HTMLElement, show: (left: { count: number, waiting: number }) => void }}
 *   — button, and the choices it opens under it: for the sidebar's head; now: the folder picked, for over the lists; show:
 *   drawn for the folder chosen now, with how many tabs are left out and how many of them wait for their user
 */
export function createFolderFilter({ paths, chosen, choose }) {
  const button = h('button', { className: 'icon-button folder-filter-open', title: 'Show only what is in one folder', attrs: { type: 'button', 'aria-label': 'Show only what is in one folder', 'aria-expanded': 'false' } }, [icon('filter')]);
  const choices = h('div', { className: 'folder-filter-choices', attrs: { hidden: '' } });
  const now = h('div', { className: 'folder-filter-now', attrs: { hidden: '' } });

  /** @param {Event} press */
  const onPress = (press) => {
    if (press.target instanceof window.Node && (choices.contains(press.target) || button.contains(press.target))) return;
    putAway();
  };
  const putAway = () => {
    window.document.removeEventListener('pointerdown', onPress, true);
    choices.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  /** @param {import('../model/folder-filter.js').FolderChoice} choice */
  const choiceOf = ({ folder, name, depth, count }) => {
    const picked = folder === chosen();
    const made = h('button', { className: 'folder-filter-choice', title: folder, attrs: { type: 'button', 'aria-pressed': String(picked) } }, [h('span', { className: 'folder-filter-name', text: name }), h('span', { className: 'folder-filter-count', text: String(count) })]);
    made.style.setProperty('--depth', String(depth));
    made.addEventListener('click', () => {
      putAway();
      // the one picked already is let go by a second press
      choose(picked ? undefined : folder);
    });
    return made;
  };
  const offer = () => {
    const offered = foldersToPick(paths(), offeredAtMost).map(choiceOf);
    choices.replaceChildren(...(offered.length === 0 ? [h('div', { className: 'folder-filter-none', text: 'Everything is in one folder' })] : offered));
    choices.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    window.document.addEventListener('pointerdown', onPress, true);
    choices.querySelector('button')?.focus();
  };
  button.addEventListener('click', () => (choices.hidden ? offer() : putAway()));
  choices.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    // not the page's Escape, which stops Claude
    event.stopPropagation();
    putAway();
    button.focus();
  });

  return {
    button,
    choices,
    now,
    show({ count, waiting }) {
      const folder = chosen();
      button.setAttribute('aria-pressed', String(folder !== undefined));
      now.hidden = folder === undefined;
      if (folder === undefined) return;
      const left = [count === 0 ? undefined : `${count} hidden`, waiting === 0 ? undefined : `${waiting} waiting`].filter((part) => part !== undefined).join(' · ');
      const clear = h('button', { className: 'icon-button folder-filter-clear', title: 'Show everything again', attrs: { type: 'button', 'aria-label': 'Show everything again' } }, [icon('cross')]);
      clear.addEventListener('click', () => choose(undefined));
      now.replaceChildren(icon('folder'), h('span', { className: 'folder-filter-name', text: workspaceNameOf(folder), title: folder }), h('span', { className: 'folder-filter-left', text: left, title: 'The tabs open outside this folder: they stay open' }), clear);
    },
  };
}
