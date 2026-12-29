// @ts-check
// A branch's changes as the page has them: how they are asked for, what the viewer answered last, and which of them were viewed. A
// mark shows at once and is taken back if the viewer does not keep it. Asked for in a way that is refused, the changes stay as they
// were: gone, they would take with them the fields to ask otherwise.
import { recall, remember } from './remembered.js';

/**
 * @typedef {import('../model/branch-changes.js').BranchChanges} BranchChanges
 * @typedef {import('../model/branch-changes.js').ChangedFile} ChangedFile
 * @typedef {import('../model/branch-changes.js').ChangesMode} ChangesMode
 * @typedef {import('../model/branch-changes.js').ChangesRefusal} ChangesRefusal
 * @typedef {import('../model/branch-changes.js').FileVersions} FileVersions
 */

/**
 * How the changes are to be counted.
 * @typedef {object} ChangesAsked
 * @property {ChangesMode} mode
 * @property {string | undefined} branch — another than the one checked out
 * @property {string | undefined} since — the branch from whose start: that one, unless told
 * @property {string | undefined} after — the commit after which, instead of a start
 */

/** A change of a file: one edit, or several that follow each other. */
/** @typedef {{ commit: string | undefined, path: string, from: string, to: string }} ChangeAsked */

/**
 * What the viewer is asked and told of the changes in one place.
 * @typedef {object} ChangesSource
 * @property {string} key — tells the place from any other: a session's, a terminal's
 * @property {(asked: ChangesAsked) => Promise<BranchChanges | undefined>} load
 * @property {(asked: ChangesAsked, change: ChangeAsked) => Promise<FileVersions | undefined>} loadVersions
 * @property {(marks: readonly string[], viewed: boolean) => Promise<boolean>} mark — whether the viewer keeps them so
 * @property {(branch: string, parent: string | undefined) => Promise<boolean>} chooseParent — with none the branch finds it by itself
 */

/** @typedef {ReturnType<typeof createBranchReview>} BranchReview */

/** Where it is kept how the changes were counted last. */
const modeKey = 'viewer.changesMode';
/** @type {readonly ChangesMode[]} */
const modes = ['own', 'net', 'common', 'merges'];

/** @param {ChangesSource} source */
export function createBranchReview(source) {
  /** How the changes shown were counted. @type {ChangesAsked} */
  let asked = { mode: modes.find((mode) => mode === recall(modeKey)) ?? 'own', branch: undefined, since: undefined, after: undefined };
  /** How they are to be counted, for all that was chosen: the same, once the viewer has answered. */
  let wanted = asked;
  /** @type {BranchChanges | 'unread' | 'unanswered'} */
  let answer = 'unread';
  /** Why they were not counted as they were asked for last; unanswered: the viewer did not say. @type {ChangesRefusal | 'unanswered' | undefined} */
  let trouble;
  /** The branch checked out in the place, once it is known. @type {string | undefined} */
  let checkedOut;
  /** @type {Set<string>} */
  let viewed = new Set();
  /** The answers waited for: an earlier one that comes later is dropped. */
  let turns = 0;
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
  /** @param {BranchChanges | undefined} found */
  const troubleIn = (found) => (found === undefined ? 'unanswered' : found.ok ? undefined : found.error);

  const reload = async () => {
    const turn = ++turns;
    let way = wanted;
    let found = await source.load(way);
    if (turn !== turns) return;
    trouble = troubleIn(found);
    // what they were counted by is there no more: a branch removed since, say
    const rest = found?.ok === false ? withoutRefused(way, found.error) : undefined;
    if (rest !== undefined) {
      way = rest;
      found = await source.load(way);
      if (turn !== turns) return;
    }
    if (found !== undefined || !areShown()) show(way, found);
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
    reload,
    trouble: () => trouble,
    /** Counts anew. What is not told stays as it was. @param {Partial<ChangesAsked>} how */
    async ask(how) {
      const turn = ++turns;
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
    },
    /** @param {string} branch @param {string | undefined} parent @returns {Promise<boolean>} — whether the viewer keeps it */
    async chooseParent(branch, parent) {
      const isKept = await source.chooseParent(branch, parent);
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
      const isKept = await source.mark(marks, isViewed);
      if (!isKept) put(marks, !isViewed);
      return isKept;
    },
    /** @param {ChangeAsked} change */
    versions: (change) => source.loadVersions(asked, change),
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
