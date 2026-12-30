// @ts-check
// A branch's changes in the side panel: what they are counted from (changes-scope.js), and the changed files as a tree
// (changes-tree.js), all of them, those whose path has what is typed, or those left to view, with how many there are of these. A file
// opens as its change (shown-change.js), beside the list where there is room.
import { filesInOrder, treeOf } from '../model/change-tree.js';
import { samePath } from '../model/paths.js';
import { createBranchReview } from './branch-review.js';
import { countedFrom, createChangesScope } from './changes-scope.js';
import { createChangesTree } from './changes-tree.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/branch-changes.js').BranchChangesFound} BranchChangesFound
 * @typedef {import('../model/branch-changes.js').ChangedFile} ChangedFile
 * @typedef {import('../model/branch-changes.js').ChangesMode} ChangesMode
 * @typedef {import('./branch-review.js').BranchReview} BranchReview
 * @typedef {import('./branch-review.js').ChangesAsked} ChangesAsked
 * @typedef {import('./branch-review.js').ChangesSource} ChangesSource
 * @typedef {ReturnType<typeof createChangesView>} ChangesView
 */

/** @type {Readonly<Record<import('../model/branch-changes.js').ChangesRefusal, string>>} */
const refusals = {
  'not-a-repository': "The session's folder is not in a git repository.",
  'no-git': "git is not installed on the viewer's computer.",
  'no-branch': 'There is no such branch any more.',
  'no-commit': 'There is no such commit in the repository.',
  refused: "git could not count the changes: the viewer's git may be too old for this way of counting.",
};
/** Said when the branch changed nothing. @type {Readonly<Record<ChangesMode, string>>} */
const nothingChanged = {
  own: 'The branch changed nothing since its start.',
  net: 'Nothing differs from the start of the branch.',
  common: 'Nothing differs from the parent, but for what is in it.',
  merges: "Nothing was edited by hand in the branch's merges.",
};
/** What is counted, when it is not the branch's own commits. @type {Readonly<Record<ChangesMode, string | undefined>>} */
const countedShort = { own: undefined, net: 'all that differs', common: "without the parent's", merges: 'edits in merges' };

/**
 * @param {object} parts
 * @param {ChangesSource} parts.source
 * @param {(file: ChangedFile) => void} parts.openChange — a file's change into the panel
 * @param {(tree: import('../model/work-trees.js').WorkTree) => void} parts.openTree — what the branch of another work tree changed
 * @param {import('./file-icons.js').IconOf} parts.iconOf
 */
export function createChangesView({ source, openChange, openTree, iconOf }) {
  const review = createBranchReview(source);
  const said = h('div', { className: 'panel-message changes-said', attrs: { role: 'status', hidden: '' } });
  /** @param {string | undefined} message */
  const say = (message) => {
    said.textContent = message ?? '';
    said.hidden = message === undefined;
  };
  /** @param {readonly ChangedFile[]} files @param {boolean} isViewed */
  const setViewed = async (files, isViewed) => {
    const isKept = await review.setViewed(files, isViewed);
    say(isKept ? undefined : 'The viewer did not keep the mark.');
  };

  const scope = createChangesScope(review, { say, openTree });
  const facts = h('div', { className: 'changes-facts' });
  const query = h('input', { className: 'changes-query', attrs: { type: 'search', placeholder: 'Filter by path', 'aria-label': 'Filter by path', autocomplete: 'off', spellcheck: 'false' } });
  const left = h('button', { className: 'changes-left', title: 'Show only what is left to view', attrs: { type: 'button', 'aria-pressed': 'false' } });
  const folds = h('button', { className: 'icon-button changes-folds', attrs: { type: 'button' } });
  const none = h('div', { className: 'panel-message changes-none', text: 'Reading the branch…' });
  const tree = createChangesTree({ open: openChange, isViewed: review.isViewed, setViewed: (files, isViewed) => void setViewed(files, isViewed), iconOf, folded: () => drawFolds() });
  const bar = h('progress', { className: 'changes-bar', attrs: { 'aria-hidden': 'true' } });
  const progress = h('span', { className: 'changes-progress' });
  const top = h('div', { className: 'changes-top' }, [scope.element, facts, h('div', { className: 'changes-find' }, [query, left, folds]), said]);
  const footer = h('div', { className: 'changes-footer' }, [progress, bar]);
  const element = h('div', { className: 'changes' }, [top, none, tree.element, footer]);

  /** @returns {BranchChangesFound | undefined} */
  const found = () => {
    const answer = review.answer();
    return typeof answer === 'object' && answer.ok ? answer : undefined;
  };
  /** @type {string | undefined} */
  let selected;
  const isLeftAlone = () => left.getAttribute('aria-pressed') === 'true';
  /** The files that the tree has. */
  const listed = () => {
    const words = query.value.trim().toLowerCase();
    return (found()?.files ?? []).filter((file) => file.path.toLowerCase().includes(words) && !(isLeftAlone() && review.isViewed(file)));
  };

  const drawFolds = () => {
    const hasUnfolded = tree.hasUnfolded();
    folds.replaceChildren(icon(hasUnfolded ? 'fold' : 'unfold'));
    folds.title = hasUnfolded ? 'Fold all folders' : 'Unfold all folders';
    folds.setAttribute('aria-label', folds.title);
  };
  const drawFiles = () => {
    const changes = found();
    const files = listed();
    tree.show(files, { isFound: query.value.trim() !== '' });
    none.textContent = changes === undefined ? whyNone(review.answer()) : whyEmpty(changes, query.value.trim() === '');
    none.hidden = files.length > 0;
    drawFolds();
  };
  const draw = () => {
    const changes = found();
    const trouble = review.trouble();
    // with none shown it is said in their place
    say(changes === undefined || trouble === undefined ? undefined : wordsOf(trouble));
    top.hidden = changes === undefined;
    footer.hidden = changes === undefined;
    if (changes !== undefined) {
      const viewed = changes.files.filter(review.isViewed).length;
      scope.draw(changes);
      facts.textContent = factsOf(changes);
      left.textContent = `Left ${changes.files.length - viewed}`;
      progress.textContent = `Viewed ${viewed} of ${changes.files.length}`;
      bar.max = Math.max(1, changes.files.length);
      bar.value = viewed;
      footer.hidden = changes.files.length === 0;
    }
    drawFiles();
  };
  review.watch(draw);
  query.addEventListener('input', drawFiles);
  left.addEventListener('click', () => {
    left.setAttribute('aria-pressed', String(!isLeftAlone()));
    drawFiles();
  });
  folds.addEventListener('click', () => {
    tree.foldAll(tree.hasUnfolded());
    drawFolds();
  });

  return {
    element,
    key: source.key,
    review,
    reload: review.reload,
    read: review.read,
    /** The branch and what its changes are counted from, for the panel's head. */
    summary: () => {
      const changes = found();
      return changes === undefined ? undefined : `${changes.branch ?? 'HEAD'} ${countedFrom(changes)}`;
    },
    /** @param {string} path @returns {ChangedFile | undefined} */
    file: (path) => found()?.files.find((file) => file.path === path),
    /** The changes as they were counted last; none while they are not. */
    changes: found,
    /** The file shown beside the list marked in it. @param {string | undefined} path */
    select(path) {
      selected = path;
      tree.select(path);
    },
    selected: () => selected,
    /** The file to begin with: the one shown last, the first that is left to view, or the first. @returns {string | undefined} */
    begin() {
      const files = filesInOrder(treeOf(listed()));
      const first = files.find(({ path }) => path === selected) ?? files.find((file) => !review.isViewed(file)) ?? files[0];
      return first?.path;
    },
    /** A changed file's path in the repository, by its whole one. @param {string} path @returns {string | undefined} — none: it is not among them */
    pathOf(path) {
      const changes = found();
      return changes?.files.find((file) => file.status !== 'deleted' && samePath(`${changes.root}/${file.path}`, path))?.path;
    },
    setViewed,
    /**
     * The file that the tree has before one, or after it. One that is not there any more — viewed, while only the rest is shown — has
     * neighbours all the same.
     * @param {string} path
     * @param {1 | -1} way
     * @returns {string | undefined}
     */
    neighbour(path, way) {
      const shown = new Set(listed());
      const all = filesInOrder(treeOf(found()?.files ?? []));
      for (let at = all.findIndex((file) => file.path === path) + way; at >= 0 && at < all.length; at += way) {
        const file = all[at];
        if (file !== undefined && shown.has(file)) return file.path;
      }
      return undefined;
    },
    /** Which of the tree's files it is, from 1; none for one that the tree does not have. @param {string} path */
    placeOf(path) {
      const files = filesInOrder(treeOf(listed()));
      const at = files.findIndex((file) => file.path === path);
      return { at: at === -1 ? undefined : at + 1, of: files.length };
    },
  };
}

/** @param {ReturnType<BranchReview['answer']>} answer */
function whyNone(answer) {
  if (answer === 'unread') return 'Reading the branch…';
  return wordsOf(typeof answer === 'object' && !answer.ok ? answer.error : 'unanswered');
}

/** @param {Exclude<ReturnType<BranchReview['trouble']>, undefined>} trouble */
function wordsOf(trouble) {
  return trouble === 'unanswered' ? "Could not get the branch's changes from the viewer." : refusals[trouble];
}

/** @param {BranchChangesFound} changes @param {boolean} isAll — nothing is looked for */
function whyEmpty({ files, mode, after }, isAll) {
  if (files.length > 0) return isAll ? 'All is viewed.' : 'No changed file has this in its path.';
  return after === undefined ? nothingChanged[mode] : 'Nothing changed after that commit.';
}

/**
 * "3 commits · 12 files · +120 −30"
 * @param {BranchChangesFound} changes
 */
function factsOf({ mode, commits, after, files }) {
  // the last is the first of them: those past the one they are counted after stand before it
  const past = after === undefined ? -1 : commits.findIndex(({ sha }) => sha === after);
  const added = files.reduce((sum, file) => sum + (file.added ?? 0), 0);
  const removed = files.reduce((sum, file) => sum + (file.removed ?? 0), 0);
  const counted = countedShort[mode];
  return [...(counted === undefined ? [] : [counted]), plural(past === -1 ? commits.length : past, 'commit'), plural(files.length, 'file'), `+${added} −${removed}`].join(' · ');
}

/**
 * @param {number} count
 * @param {string} noun
 */
function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
