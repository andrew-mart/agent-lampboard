// @ts-check
// Whose the lines of a file's change are, beside both versions of it (diff-blame.js): who had changed each line last by then. git is asked
// about each version by itself. What it told is kept while the same two are shown, however they are.
import { createBlameRuns } from './blame-runs.js';

/**
 * @typedef {import('../model/blame.js').BlamedCommit} BlamedCommit
 * @typedef {import('../model/blame.js').BlamedRun} BlamedRun
 * @typedef {import('../model/branch-changes.js').VersionAsked} VersionAsked
 * @typedef {import('./diff-marks.js').Side} Side
 */

/**
 * What is shown of a change, as git is asked about it.
 * @typedef {object} BlamedChange
 * @property {string} key — tells it from any other
 * @property {readonly { side: Side, text: string, version: VersionAsked }[]} versions — those shown that git can be asked about
 * @property {Pick<import('./branch-review.js').BranchReview, 'blame' | 'commit'>} review
 */

/**
 * Why git tells nothing of a version. unanswered: the viewer did not say; changed: the file is another by now than the one shown.
 * @typedef {import('./blame-runs.js').NoBlame | 'changed'} NoBlameOfVersion
 */

/**
 * What came of it.
 *   left — the change was left, or the blame turned off, before git answered.
 *   shown — it is beside the lines; but: why it is not beside those of one of the versions.
 *   none — why.
 * @typedef {{ kind: 'left' } | { kind: 'shown', but: NoBlameOfVersion | undefined } | { kind: 'none', why: NoBlameOfVersion }} ChangeBlameOutcome
 */

/** @typedef {{ side: Side, runs: readonly BlamedRun[], commits: readonly BlamedCommit[] }} Told */

/** @param {import('./overlays.js').Overlays} overlays */
export function createChangeBlame(overlays) {
  const blameRuns = createBlameRuns(overlays);
  /** The answers waited for: given up, git with them, once the change is left or the blame turned off. */
  let asking = new AbortController();
  /** What git told last, of all that was shown. @type {{ key: string, told: readonly Told[] } | undefined} */
  let known;

  const leave = () => {
    asking.abort();
    blameRuns.hideCard();
  };
  return {
    /** Under the two: the commit behind the lines pressed. */
    card: blameRuns.card,
    /** The change is shown no more, or its blame is not. */
    leave,
    /** The files are to be read again: git is to be asked anew. */
    forget: () => void (known = undefined),
    /**
     * @param {Pick<import('./diff-editor.js').DiffShown, 'showBlame'>} diff — of these versions
     * @param {BlamedChange} change
     * @returns {Promise<ChangeBlameOutcome>}
     */
    async show(diff, { key, versions, review }) {
      leave();
      const { signal } = (asking = new AbortController());
      /** @param {readonly Told[]} told */
      const draw = (told) => {
        /** @param {Side} side */
        const runsOf = (side) => told.find((one) => one.side === side)?.runs ?? [];
        // a commit that both versions have lines of is one, its colour the same beside either
        const commits = [...new Map(told.flatMap((one) => one.commits).map((commit) => [commit.sha, commit])).values()];
        // one name beside all lines would tell nothing
        const isByOne = new Set(commits.map(({ author }) => author)).size === 1;
        diff.showBlame({ before: runsOf('before'), after: runsOf('after'), draw: blameRuns.drawing(commits, review.commit, isByOne ? 'subject' : 'author') });
      };
      if (known?.key === key) {
        draw(known.told);
        return { kind: 'shown', but: undefined };
      }
      diff.showBlame('waiting');
      const answers = await Promise.all(versions.map(async ({ side, text, version }) => ({ side, answer: whoseLines(await review.blame(version, signal), version, text) })));
      if (signal.aborted) return { kind: 'left' };
      const told = answers.flatMap(({ side, answer }) => (typeof answer === 'string' ? [] : [{ side, ...answer }]));
      const [why] = answers.flatMap(({ answer }) => (typeof answer === 'string' ? [answer] : []));
      known = why === undefined ? { key, told } : undefined;
      if (why !== undefined && told.length === 0) {
        diff.showBlame(undefined);
        return { kind: 'none', why };
      }
      draw(told);
      return { kind: 'shown', but: why };
    },
  };
}

/**
 * What a blame tells of a version as it is shown.
 * @param {import('../model/blame.js').FileBlame | undefined} blame
 * @param {VersionAsked} version
 * @param {string} text
 * @returns {Omit<Told, 'side'> | NoBlameOfVersion}
 */
function whoseLines(blame, { commit, isBefore }, text) {
  if (blame === undefined) return 'unanswered';
  const lines = linesIn(text);
  // git has no history of a file that is not committed yet: none of its lines are
  if (!blame.ok) return blame.error === 'no-history' && commit === undefined && !isBefore ? { runs: [{ line: 1, count: lines, commit: undefined }], commits: [] } : blame.error;
  return blame.runs.reduce((sum, { count }) => sum + count, 0) === lines ? blame : 'changed';
}

/** How many lines git has in a text: a break at its end begins no other. @param {string} text */
function linesIn(text) {
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}
