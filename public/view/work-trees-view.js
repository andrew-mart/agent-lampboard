// @ts-check
// The branches that the session works on, in its outline: those checked out in the work trees that it works in (server/work-trees.js),
// and in those pinned beside it. A press on one opens what it changed. With none but where the session runs there is no list: the button
// over the session is for that one.
import { formatAgo } from '../model/format.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/** @typedef {import('../model/work-trees.js').WorkTree} WorkTree */

/** @param {(tree: WorkTree) => void} open */
export function createWorkTreesView(open) {
  const count = h('span', { className: 'outline-count' });
  const list = h('div', { className: 'work-trees-list' });
  const element = h('section', { className: 'outline-section work-trees', attrs: { hidden: '' } }, [h('div', { className: 'outline-title' }, [h('span', { text: 'Branches' }), count]), list]);

  /** @param {WorkTree} tree @param {{ now: number, isOfSeveral: boolean }} among — isOfSeveral: repositories, each with a branch of this name maybe */
  const rowOf = (tree, { now, isOfSeveral }) => {
    const { folder, branch = 'no branch', repository, isOwn, at } = tree;
    const when = isOwn ? 'runs here' : at === undefined ? '' : formatAgo(at, now);
    const row = h('button', { className: 'work-tree', title: `What ${branch} changed — ${repository}, ${folder}`, attrs: { type: 'button' } }, [
      icon('branch'),
      h('span', { className: 'work-tree-name' }, [h('span', { className: 'work-tree-branch', text: branch }), ...(isOfSeveral ? [h('span', { className: 'work-tree-repository', text: repository })] : [])]),
      h('span', { className: 'work-tree-when', text: when }),
    ]);
    row.addEventListener('click', () => open(tree));
    return row;
  };

  return {
    element,
    /** @param {readonly WorkTree[]} trees @param {number} now — ms */
    show(trees, now) {
      element.hidden = trees.every(({ isOwn }) => isOwn);
      count.textContent = String(trees.length);
      const isOfSeveral = new Set(trees.map(({ repository }) => repository)).size > 1;
      list.replaceChildren(...trees.map((tree) => rowOf(tree, { now, isOfSeveral })));
    },
  };
}
