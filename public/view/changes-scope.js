// @ts-check
// What a branch's changes are counted from, over their list: a line that says it, and under it, once pressed, the fields to choose it
// by. The branch, its parent and the commit are chosen among hundreds: each has a field to type a part of the name in. Over the line,
// where the session works in several work trees, the one that is looked at, to choose another.
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('./branch-review.js').BranchReview} BranchReview
 * @typedef {import('../model/branch-changes.js').BranchChangesFound} BranchChangesFound
 * @typedef {import('../model/branch-changes.js').BranchStart} BranchStart
 * @typedef {import('../model/branch-changes.js').ChangesMode} ChangesMode
 * @typedef {import('../model/work-trees.js').WorkTree} WorkTree
 */

/** @type {readonly { mode: ChangesMode, name: string }[]} */
const ways = [
  { mode: 'own', name: "The branch's own commits" },
  { mode: 'net', name: 'All that differs from the start' },
  { mode: 'common', name: 'All but what came from the parent' },
  { mode: 'merges', name: 'What was edited by hand in merges' },
];
/** How the parent was found, after its name. @type {Readonly<Record<BranchStart['how'], string>>} */
const foundHow = { 'made-from': '', guessed: ' — guessed', chosen: ' — chosen', upstream: ' — as pushed', head: '' };

let fields = 0;

/**
 * @param {BranchReview} review
 * @param {{ say: (message: string) => void, openTree: (tree: WorkTree) => void }} to
 * @returns {{ element: HTMLElement, draw: (changes: BranchChangesFound) => void }}
 */
export function createChangesScope(review, { say, openTree }) {
  const name = h('span', { className: 'changes-branch' });
  const against = h('span', { className: 'changes-against' });
  const toggle = h('button', { className: 'changes-scope-toggle', title: 'What is compared', attrs: { type: 'button', 'aria-expanded': 'false' } }, [icon('branch'), name, against, icon('chevron')]);
  const tree = selectField('Work tree', (chosen) => {
    const found = review.trees().find(({ folder }) => folder === chosen);
    if (found !== undefined) openTree(found);
  });
  tree.element.classList.add('changes-tree-field');
  /** The branch whose changes are shown. @type {string | undefined} */
  let shown;
  /** @type {readonly string[]} */
  let branches = [];

  const branch = choiceField('Branch', 'Branch: the one checked out', {
    accepts: (typed) => branches.includes(typed),
    // of another branch neither the start nor the commit holds
    choose: (chosen) => void review.ask({ branch: chosen === review.checkedOut() ? undefined : chosen, since: undefined, after: undefined }),
  });
  const parent = choiceField('Parent', 'Parent: as the branch finds it by itself', {
    accepts: (typed) => branches.includes(typed) && typed !== shown,
    choose: async (chosen) => {
      if (shown !== undefined && !(await review.chooseParent(shown, chosen))) say('The viewer did not keep the parent.');
    },
  });
  const since = selectField('Count from the start of', (chosen) => void review.ask({ since: chosen, after: undefined }));
  const after = choiceField('After commit', 'After commit: from the start', {
    accepts: (typed) => /^[0-9a-f]{4,64}$/i.test(typed),
    choose: (chosen) => void review.ask({ after: chosen }),
  });
  const mode = selectField('Changes to show', (chosen) => {
    const way = ways.find((one) => one.mode === chosen);
    if (way !== undefined) void review.ask({ mode: way.mode });
  });
  const choices = h('div', { className: 'changes-choices', attrs: { hidden: '' } }, [branch.element, parent.element, since.element, after.element, mode.element]);
  toggle.addEventListener('click', () => {
    choices.hidden = !choices.hidden;
    toggle.setAttribute('aria-expanded', String(!choices.hidden));
  });

  const drawTrees = () => {
    const [trees, looked] = [review.trees(), review.tree()];
    tree.element.hidden = trees.length < 2;
    tree.draw(trees.map((one) => ({ value: one.folder, label: treeNamed(one) })), looked?.folder);
    tree.tell(looked?.folder ?? '');
  };

  return {
    element: h('div', { className: 'changes-scope' }, [tree.element, toggle, choices]),
    draw(changes) {
      drawTrees();
      const { starts, commits } = changes;
      const [own] = starts;
      const asked = review.asked();
      shown = changes.branch;
      branches = changes.branches;
      name.textContent = changes.branch ?? 'HEAD';
      // the work tree over it tells the branch that is checked out there
      name.hidden = !tree.element.hidden && asked.branch === undefined;
      against.textContent = countedFrom(changes);
      toggle.classList.toggle('narrowed', asked.branch !== undefined || asked.after !== undefined || own?.how === 'chosen');
      branch.draw(changes.branch ?? 'HEAD', branches.map((value) => ({ value, label: '' })), asked.branch !== undefined);
      parent.draw(own?.parent === undefined ? 'none' : `${own.parent}${foundHow[own.how]}`, branches.filter((one) => one !== changes.branch).map((value) => ({ value, label: '' })), own?.how === 'chosen');
      since.draw(starts.map((start) => ({ value: start.branch, label: `${start.branch}, off ${start.parent ?? 'nothing'}` })), changes.since);
      since.element.hidden = starts.length < 2;
      const commit = commits.find(({ sha }) => sha === changes.after);
      after.draw(changes.after === undefined ? 'from the start' : `${changes.after.slice(0, 9)} ${commit?.subject ?? ''}`, commits.map(({ sha, day, subject }) => ({ value: sha, label: `${day} ${subject}` })), changes.after !== undefined);
      after.element.hidden = changes.mode === 'common';
      mode.draw(ways.map((way) => ({ value: way.mode, label: way.name })), changes.mode);
    },
  };
}

/** @param {WorkTree} tree */
function treeNamed({ branch, repository, isOwn }) {
  return `${branch ?? 'no branch'} · ${repository}${isOwn ? ', where the session runs' : ''}`;
}

/** What the changes are counted from, after the branch's name: "since main". @param {BranchChangesFound} changes */
export function countedFrom({ starts, since, after, base }) {
  if (after !== undefined) return `after ${after.slice(0, 9)}`;
  return since === undefined || since === starts[0]?.branch ? `since ${base.name}` : `since the start of ${since}`;
}

/** @typedef {{ value: string, label: string }} Choice */

/**
 * A field to choose one of very many in: what is typed narrows them, and what is chosen stands in it as long as nothing is typed.
 * @param {string} label
 * @param {string} leaving — what the button does that takes the choice back
 * @param {{ accepts: (typed: string) => boolean, choose: (value: string | undefined) => void }} how — choose: undefined takes it back
 */
function choiceField(label, leaving, { accepts, choose }) {
  const id = `changes-choice-${++fields}`;
  const list = h('datalist', { attrs: { id } });
  const field = h('input', { className: 'changes-choice', attrs: { type: 'text', 'aria-label': label, list: id, autocomplete: 'off', spellcheck: 'false' } });
  const leave = h('button', { className: 'icon-button changes-choice-leave', title: leaving, attrs: { type: 'button', 'aria-label': leaving, hidden: '' } }, [icon('undo')]);
  field.addEventListener('change', () => {
    const typed = field.value.trim();
    field.value = '';
    if (accepts(typed)) choose(typed);
  });
  leave.addEventListener('click', () => choose(undefined));
  return {
    element: labelled(label, [field, list, leave]),
    /** @param {string} chosen @param {readonly Choice[]} all @param {boolean} isChosen — by hand */
    draw(chosen, all, isChosen) {
      field.placeholder = chosen;
      field.title = chosen;
      leave.hidden = !isChosen;
      list.replaceChildren(...all.map(({ value, label }) => h('option', { text: label, attrs: { value } })));
    },
  };
}

/** @param {string} label @param {(value: string) => void} choose */
function selectField(label, choose) {
  const field = h('select', { className: 'changes-choice', attrs: { 'aria-label': label } });
  field.addEventListener('change', () => choose(field.value));
  return {
    element: labelled(label, [field]),
    /** @param {readonly Choice[]} all @param {string | undefined} chosen */
    draw(all, chosen) {
      field.replaceChildren(...all.map(({ value, label }) => h('option', { text: label, attrs: { value } })));
      if (chosen !== undefined) field.value = chosen;
    },
    /** @param {string} title — what the choice stands for, in the field's tip */
    tell(title) {
      field.title = title;
    },
  };
}

/** @param {string} label @param {readonly HTMLElement[]} parts */
function labelled(label, parts) {
  return h('div', { className: 'changes-field' }, [h('span', { className: 'changes-field-name', text: label }), h('span', { className: 'changes-field-row' }, parts)]);
}
