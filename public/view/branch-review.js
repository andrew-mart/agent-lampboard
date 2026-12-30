// @ts-check
// A branch's changes as the page has them: how they are asked for, what the viewer answered last, and which of them were viewed. A
// mark shows at once and is taken back if the viewer does not keep it. Asked for in a way that is refused, the changes stay as they
// were: gone, they would take with them the fields to ask otherwise.
//
// A session may work in other work trees than the one it runs in (server/work-trees.js): the changes are those of the first that the
// viewer tells, or of the one that its reader chose there last.
import { samePath } from '../model/paths.js';
import { recall, remember } from './remembered.js';

/**
 * @typedef {import('../model/blame.js').BlamedCommit} BlamedCommit
 * @typedef {import('../model/blame.js').FileBlame} FileBlame
 * @typedef {import('../model/blame.js').FileCommit} FileCommit
 * @typedef {import('../model/branch-changes.js').BranchChanges} BranchChanges
 * @typedef {import('../model/branch-changes.js').ChangedFile} ChangedFile
 * @typedef {import('../model/branch-changes.js').ChangesMode} ChangesMode
 * @typedef {import('../model/branch-changes.js').ChangesRefusal} ChangesRefusal
 * @typedef {import('../model/branch-changes.js').FileVersions} FileVersions
 * @typedef {import('../model/branch-changes.js').VersionAsked} VersionAsked
 * @typedef {import('../model/work-trees.js').WorkTree} WorkTree
 */

/**
 * How the changes are to be counted.
 * @typedef {object} ChangesAsked
 * @property {ChangesMode} mode
 * @property {string | undefined} folder — of another work tree than the one that the session runs in
 * @property {string | undefined} branch — another than the one checked out there
 * @property {string | undefined} since — the branch from whose start: that one, unless told
 * @property {string | undefined} after — the commit after which, instead of a start
 */

/** A change of a file: one edit, or several that follow each other. */
/** @typedef {{ commit: string | undefined, path: string, from: string, to: string }} ChangeAsked */

/**
 * What the viewer is asked and told of the changes in one place.
 * @typedef {object} ChangesSource
 * @property {string} key — tells the place from any other: a session's, a terminal's, a folder's
 * @property {() => Promise<readonly WorkTree[] | undefined>} trees — those that are worked in there, the one to begin with first; none:
 *   the viewer did not say
 * @property {(asked: ChangesAsked) => Promise<BranchChanges | undefined>} load
 * @property {(asked: ChangesAsked, change: ChangeAsked) => Promise<FileVersions | undefined>} loadVersions
 * @property {(asked: ChangesAsked, version: VersionAsked, signal: AbortSignal) => Promise<FileBlame | undefined>} loadBlame — whose the lines of
 *   a version are; signal: aborted once nobody waits for it
 * @property {(asked: ChangesAsked, commit: BlamedCommit) => Promise<FileCommit | undefined>} loadCommit — the whole of the commit behind one
 *   of them
 * @property {(asked: ChangesAsked, marks: readonly string[], viewed: boolean) => Promise<boolean>} mark — whether the viewer keeps them so
 * @property {(asked: ChangesAsked, branch: string, parent: string | undefined) => Promise<boolean>} chooseParent — with none the branch
 *   finds it by itself
 */

/** @typedef {ReturnType<typeof createBranchReview>} BranchReview */

/** Where it is kept how the changes were counted last. */
const modeKey = 'viewer.changesMode';
/** @type {readonly ChangesMode[]} */
const modes = ['own', 'net', 'common', 'merges'];

/** @param {ChangesSource} source */
export function createBranchReview(source) {
  /** How the changes shown were counted. @type {ChangesAsked} */
  let asked = { mode: modes.find((mode) => mode === recall(modeKey)) ?? 'own', folder: undefined, branch: undefined, since: undefined, after: undefined };
  /** How they are to be counted, for all that was chosen: the same, once the viewer has answered. */
  let wanted = asked;
  /** @type {BranchChanges | 'unread' | 'unanswered'} */
  let answer = 'unread';
  /** Why they were not counted as they were asked for last; unanswered: the viewer did not say. @type {ChangesRefusal | 'unanswered' | undefined} */
  let trouble;
  /** The branch checked out in the place, once it is known. @type {string | undefined} */
  let checkedOut;
  /** Where the work tree chosen last is kept: for each place its own. */
  const treeKey = `viewer.changesTree.${source.key}`;
  /** Those that the viewer told last, and the one asked about. @type {readonly WorkTree[]} */
  let trees = [];
  /** Whether it is settled which of them is looked at. */
  let isPlaced = false;
  /** @type {Set<string>} */
  let viewed = new Set();
  /** The answers waited for: an earlier one that comes later is dropped. */
  let turns = 0;
  /** What is asked of the viewer now, over once the answer is shown, or dropped for that of what was asked since. @type {Promise<void> | undefined} */
  let underWay;
  /** @param {Promise<void>} work */
  const isUnderWay = (work) => {
    underWay = work;
    const isOver = () => {
      if (underWay === work) underWay = undefined;
    };
    // broken off, it is over too: the next one to come has it begun anew
    work.then(isOver, isOver);
    return work;
  };
  /** @type {Set<() => void>} */
  const watchers = new Set();
  const tell = () => {
    for (const watcher of watchers) watcher();
  };

  const areShown = () => typeof answer === 'object' && answer.ok;
  /** @param {ChangesAsked} way @param {BranchChanges | undefined} found — how it was answered */
  const show = (way, found) => {
    asked = way;
    answer = found ?? 'unanswered';
    viewed = new Set(found?.ok === true ? found.viewed : []);
    if (found?.ok !== true) return;
    if (way.branch === undefined) checkedOut = found.branch;
    remember(modeKey, way.mode);
  };
  /** All of a work tree's changes, counted as the ones before. @param {WorkTree | undefined} tree @returns {ChangesAsked} — none: of where the session runs */
  const allOf = (tree) => ({ mode: wanted.mode, folder: tree === undefined || tree.isOwn ? undefined : tree.folder, branch: undefined, since: undefined, after: undefined });
  /** The work tree to begin with. */
  const firstTree = () => {
    const chosen = recall(treeKey);
    return trees.find(({ folder }) => samePath(folder, chosen)) ?? trees[0];
  };
  /** The one whose changes are asked for so. @param {readonly WorkTree[]} among @param {ChangesAsked} way */
  const treeOf = (among, { folder: named }) => among.find(({ folder, isOwn }) => (named === undefined ? isOwn : samePath(folder, named)));
  /** The one asked about stays among them, told no more: it may be there all the same. @param {readonly WorkTree[]} now */
  const withWanted = (now) => {
    const kept = wanted.folder === undefined || treeOf(now, wanted) !== undefined ? undefined : treeOf(trees, wanted);
    return kept === undefined ? now : [...now, kept];
  };
  /** What is asked for once a work tree is not there. @param {string} gone — its folder */
  const withoutTree = (gone) => {
    trees = trees.filter(({ folder }) => !samePath(folder, gone));
    return allOf(firstTree());
  };
  /** @param {BranchChanges | undefined} found */
  const troubleIn = (found) => (found === undefined ? 'unanswered' : found.ok ? undefined : found.error);

  const readAnew = async () => {
    const turn = ++turns;
    if (answer === 'unanswered') {
      answer = 'unread';
      tell();
    }
    const told = source.trees().then((now) => {
      if (turn === turns && now !== undefined) trees = withWanted(now);
      return now !== undefined;
    });
    // where to look is not known before
    if (!isPlaced) {
      const areTold = await told;
      if (turn !== turns) return;
      if (areTold) wanted = allOf(firstTree());
      isPlaced = areTold;
    }
    let way = wanted;
    let [found] = await Promise.all([source.load(way), told]);
    if (turn !== turns) return;
    trouble = troubleIn(found);
    // what they were counted by is there no more: a branch removed since, say, or the whole work tree
    const rest = found?.ok !== false ? undefined : found.error === 'not-a-repository' && way.folder !== undefined ? withoutTree(way.folder) : withoutRefused(way, found.error);
    if (rest !== undefined) {
      way = rest;
      found = await source.load(way);
      if (turn !== turns) return;
    }
    if (found !== undefined || !areShown()) show(way, found);
    wanted = asked;
    tell();
  };
  const reload = () => isUnderWay(readAnew());
  /** @param {Partial<ChangesAsked>} how */
  const askAnew = async (how) => {
    const turn = ++turns;
    isPlaced = true;
    const before = wanted;
    let way = { ...before, ...how };
    wanted = way;
    let found = await source.load(way);
    if (turn !== turns) return;
    trouble = troubleIn(found);
    // that choice alone is taken back: one made before it, and not answered yet, holds
    if (trouble !== undefined && before !== asked) {
      way = before;
      found = await source.load(way);
      if (turn !== turns) return;
    }
    if (found?.ok === true || !areShown()) show(way, found);
    wanted = asked;
    tell();
  };
  /** @param {readonly string[]} marks @param {boolean} isViewed */
  const put = (marks, isViewed) => {
    for (const mark of marks) {
      if (isViewed) viewed.add(mark);
      else viewed.delete(mark);
    }
    tell();
  };

  return {
    asked: () => asked,
    answer: () => answer,
    checkedOut: () => checkedOut,
    trees: () => trees,
    /** The one whose changes are shown; none in a folder that is asked about alone. */
    tree: () => treeOf(trees, asked),
    /** From now on the changes are those of this work tree, and the next time too: none until they are read. @param {WorkTree} tree */
    choose(tree) {
      const before = wanted;
      remember(treeKey, tree.folder);
      isPlaced = true;
      wanted = allOf(tree);
      if (treeOf(trees, wanted) === undefined) trees = [...trees, tree];
      // what is under way was asked for otherwise
      if (JSON.stringify(wanted) !== JSON.stringify(before)) {
        turns++;
        underWay = undefined;
      }
      if (wanted.folder === asked.folder) return;
      answer = 'unread';
      tell();
    },
    reload,
    /** Reads them, unless that is under way: then it is waited for, and not begun again. */
    read: () => underWay ?? reload(),
    trouble: () => trouble,
    /** Counts anew. What is not told stays as it was. @param {Partial<ChangesAsked>} how */
    ask: (how) => isUnderWay(askAnew(how)),
    /** @param {string} branch @param {string | undefined} parent @returns {Promise<boolean>} — whether the viewer keeps it */
    async chooseParent(branch, parent) {
      const isKept = await source.chooseParent(asked, branch, parent);
      if (isKept) await reload();
      return isKept;
    },
    /** @param {ChangedFile} file */
    isViewed: (file) => viewed.has(file.mark),
    /** @param {readonly ChangedFile[]} files @param {boolean} isViewed @returns {Promise<boolean>} — whether the viewer keeps it */
    async setViewed(files, isViewed) {
      const marks = files.map(({ mark }) => mark).filter((mark) => viewed.has(mark) !== isViewed);
      if (marks.length === 0) return true;
      put(marks, isViewed);
      const isKept = await source.mark(asked, marks, isViewed);
      if (!isKept) put(marks, !isViewed);
      return isKept;
    },
    /** @param {ChangeAsked} change */
    versions: (change) => source.loadVersions(asked, change),
    /** @param {VersionAsked} version @param {AbortSignal} signal */
    blame: (version, signal) => source.loadBlame(asked, version, signal),
    /** @param {BlamedCommit} commit */
    commit: (commit) => source.loadCommit(asked, commit),
    /** @param {() => void} watcher — called once the answer or a mark is another @returns {() => void} — it is called no more */
    watch(watcher) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
  };
}

/**
 * A way of counting without what of it was refused.
 * @param {ChangesAsked} way
 * @param {ChangesRefusal} error
 * @returns {ChangesAsked | undefined} — none: it was not refused for anything that was chosen
 */
function withoutRefused(way, error) {
  if (error === 'no-branch' && way.branch !== undefined) return { ...way, branch: undefined, since: undefined, after: undefined };
  if (error === 'no-commit' && way.after !== undefined) return { ...way, after: undefined };
  if (error === 'refused' && way.mode !== 'own') return { ...way, mode: 'own' };
  return undefined;
}
