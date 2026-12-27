// @ts-check
// The folder the sidebar's lists are narrowed to (model/folder-filter.js): a button in the sidebar's head opens the
// folders to pick from, as a tree, each with how many tabs it holds; the one picked stands over the lists with how much
// is left out — and how many of it wait for their user — until ✕ lets it go.
import { foldersToPick } from '../model/folder-filter.js';
import { workspaceNameOf } from '../model/folders.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { createNarrowedBar, narrowedParts } from './narrowed-bar.js';

/** How many folders are offered at most: a list of every session's would go on for screens. */
const offeredAtMost = 30;

/**
 * @param {{ paths: () => readonly string[], choose: (folder: string | undefined) => void }} parts
 *   — paths: the folder of each tab, or session, listed now; choose: narrowed to another, or no more
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ button: HTMLButtonElement, choices: HTMLElement, now: HTMLElement, show: (folder: string | undefined, left: { count: number, waiting: number }) => void }}
 *   — button, and the choices it opens under it: for the sidebar's head; now: the folder picked, for over the lists; show:
 *   drawn for the folder the lists are narrowed to, none when they are not, with how many tabs are left out and how many of
 *   them wait for their user
 */
export function createFolderFilter({ paths, choose }, overlays) {
  /** The folder it was drawn for last. @type {string | undefined} */
  let chosen;
  const button = h('button', { className: 'icon-button folder-filter-open', title: 'Show only what is in one folder', attrs: { type: 'button', 'aria-label': 'Show only what is in one folder', 'aria-expanded': 'false' } }, [icon('filter')]);
  const choices = h('div', { className: 'folder-filter-choices', attrs: { hidden: '' } });
  const now = createNarrowedBar();

  /** @param {import('../model/folder-filter.js').FolderChoice} choice */
  const choiceOf = ({ folder, name, depth, count }) => {
    const picked = folder === chosen;
    const made = h('button', { className: 'folder-filter-choice', title: folder, attrs: { type: 'button', 'aria-pressed': String(picked) } }, [h('span', { className: 'folder-filter-name', text: name }), h('span', { className: 'folder-filter-count', text: String(count) })]);
    made.style.setProperty('--depth', String(depth));
    made.addEventListener('click', () => {
      overlays.close(choices);
      // the one picked already is let go by a second press
      choose(picked ? undefined : folder);
    });
    return made;
  };
  const offer = () => {
    const offered = foldersToPick(paths(), offeredAtMost).map(choiceOf);
    choices.replaceChildren(...(offered.length === 0 ? [h('div', { className: 'folder-filter-none', text: 'Everything is in one folder' })] : offered));
    overlays.open(choices, { opener: button });
    choices.querySelector('button')?.focus();
  };
  button.addEventListener('click', () => (choices.hidden ? offer() : overlays.close(choices)));

  return {
    button,
    choices,
    now,
    show(folder, left) {
      chosen = folder;
      button.setAttribute('aria-pressed', String(folder !== undefined));
      now.hidden = folder === undefined;
      if (folder === undefined) return;
      now.replaceChildren(
        ...narrowedParts({
          iconName: 'folder',
          names: [h('span', { className: 'lists-narrowed-name', text: workspaceNameOf(folder), title: folder })],
          left,
          leftTitle: 'The tabs open outside this folder: they stay open',
          showAll: { title: 'Show every folder again', press: () => choose(undefined) },
        }),
      );
    },
  };
}
