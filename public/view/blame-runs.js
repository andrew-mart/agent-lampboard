// @ts-check
// What stands beside the lines of a code to tell whose they are: for each run of lines one commit changed last, its author and when, the
// colour as strong as the commit is fresh. Where one person made every commit, it is what the commit was for in place of the name. Pressed, the lines show the commit behind them under the code (blame-card.js). They stand
// beside a file (file-blame.js) and beside both versions of a changed one (change-blame.js).
import { formatAgo, formatDate } from '../model/format.js';
import { createBlameCard } from './blame-card.js';
import { h } from './dom.js';

/**
 * @typedef {import('../model/blame.js').BlamedCommit} BlamedCommit
 * @typedef {import('../model/blame.js').BlamedRun} BlamedRun
 * @typedef {'unanswered' | import('../model/blame.js').BlameRefusal} NoBlame — why there is none; unanswered: the viewer did not tell
 */

/** @type {Readonly<Record<NoBlame, string>>} */
export const whyNoBlame = {
  'no-history': 'git has no history of this file: it is not committed yet.',
  'not-a-repository': 'The file is not in a git repository.',
  'no-git': "git is not installed on the viewer's computer.",
  'too-slow': "git did not finish in a minute: the file's history is too long.",
  'not-found': 'The file is no longer there.',
  'not-a-file': 'This is a folder, not a file.',
  'not-absolute': 'The path is not absolute — it is unclear which folder it is relative to.',
  unanswered: 'Could not get the blame from the viewer.',
};

/** @param {import('./overlays.js').Overlays} overlays */
export function createBlameRuns(overlays) {
  /** The lines whose commit is shown under the code. */
  /** @type {HTMLElement | undefined} */
  let chosen;
  const card = createBlameCard({
    onClosed: () => {
      chosen?.classList.remove('chosen');
      chosen = undefined;
    },
  }, overlays);
  /**
   * Lines pressed show the commit behind them; pressed again, put it away.
   * @param {HTMLElement} run
   * @param {BlamedCommit} commit
   * @param {import('./blame-card.js').ReadCommit} read
   */
  const pressable = (run, commit, read) => {
    run.addEventListener('click', () => {
      const again = chosen === run;
      card.hide();
      if (again) return;
      chosen = run;
      run.classList.add('chosen');
      // the commit takes the panel's bottom, where the lines may be: their author's name is always in sight with them
      void card.show(commit, read).then(() => {
        if (chosen === run) run.firstElementChild?.scrollIntoView({ block: 'nearest' });
      });
    });
    return run;
  };
  return {
    /** Under the code: the commit behind the lines pressed. */
    card: card.element,
    hideCard: card.hide,
    /**
     * @param {readonly BlamedCommit[]} commits — all that the runs name, each once
     * @param {import('./blame-card.js').ReadCommit} read
     * @returns {(run: BlamedRun) => HTMLElement} — what stands beside the lines of a run
     */
    drawing(commits, read) {
      const known = new Map(byFreshness(commits).map((one) => [one.commit.sha, one]));
      // one name beside all lines would tell nothing
      const toldBy = new Set(commits.map(({ author }) => author)).size === 1 ? 'subject' : 'author';
      return (run) => {
        const by = run.commit === undefined ? undefined : known.get(run.commit);
        return by === undefined ? uncommittedRun(run) : pressable(committedRun(run, by, toldBy), by.commit, read);
      };
    },
  };
}

/**
 * How lately each commit was made among the others: 1 for the latest, 0 for the first.
 * @param {readonly BlamedCommit[]} commits
 * @returns {{ commit: BlamedCommit, fresh: number }[]}
 */
function byFreshness(commits) {
  const earlier = commits.toSorted((a, b) => a.time - b.time);
  return earlier.map((commit, index) => ({ commit, fresh: earlier.length === 1 ? 1 : index / (earlier.length - 1) }));
}

/**
 * As tall as its lines are, its colour as strong as its commit is fresh (style.css).
 * @param {BlamedRun} run
 * @param {{ commit: BlamedCommit, fresh: number }} by
 * @param {'author' | 'subject'} toldBy — what tells the commits from each other: who made them, or what for
 * @returns {HTMLButtonElement}
 */
function committedRun(run, { commit, fresh }, toldBy) {
  return h('button', { className: 'blame-run', title: `${commit.subject}\n${commit.author}, ${formatDate(new Date(commit.time))}`, attrs: { type: 'button', style: `--lines: ${run.count}; --fresh: ${fresh}` } }, [h('span', { className: `blame-${toldBy}`, text: commit[toldBy] }), h('span', { className: 'blame-date', text: formatAgo(commit.time, Date.now()) })]);
}

/** @param {BlamedRun} run @returns {HTMLElement} */
function uncommittedRun(run) {
  return h('div', { className: 'blame-run', attrs: { style: `--lines: ${run.count}` } }, [h('span', { className: 'blame-author', text: 'Not committed yet' })]);
}
