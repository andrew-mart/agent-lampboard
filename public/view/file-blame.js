// @ts-check
// Who last changed each line of the file shown, beside its code: git blame's answer as a column left of the lines'
// numbers — for each run of lines one commit changed last, its author and when, as tall as those lines are.
import { parseFileBlame } from '../model/blame.js';
import { formatAgo, formatDate } from '../model/format.js';
import { createBlameCard } from './blame-card.js';
import { h } from './dom.js';
import { keepLineInPlace, linePositions } from './file-wrap.js';

/**
 * @typedef {import('../model/blame.js').BlamedCommit} BlamedCommit
 * @typedef {import('../model/blame.js').BlamedRun} BlamedRun
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {'shown' | 'left' | 'unanswered' | import('../model/blame.js').BlameRefusal} BlameOutcome — left: the file was
 *   left, or the blame turned off, before git answered; unanswered: the viewer did not tell; a refusal — why there is none
 */

/** An answer that comes sooner is shown without a word that git is at work. */
const quickMs = 300;

/**
 * @param {{ body: HTMLElement }} parts — body: the panel's, the file's code drawn in it
 */
export function createFileBlame({ body }) {
  /** @typedef {{ run: BlamedRun, element: HTMLElement }} RunBeside */
  /** The column beside the code — none of its runs yet while git is at work; line: the one marked in the file. */
  /** @type {{ column: HTMLElement, code: HTMLElement, line: number | undefined, runs: readonly RunBeside[] } | undefined} */
  let shown;
  /** The answer waited for: given up — git with it — once the file is left or the blame turned off. */
  let asking = new AbortController();
  /** The lines whose commit is shown under the code. */
  /** @type {HTMLElement | undefined} */
  let chosen;
  const card = createBlameCard({ onClose: () => closeCommit() });
  /** @returns {boolean} — whether there was a commit to put away */
  const closeCommit = () => {
    const open = chosen !== undefined;
    chosen?.classList.remove('chosen');
    chosen = undefined;
    card.hide();
    return open;
  };
  /** The blame gone, with the file or before it. */
  const leave = () => {
    asking.abort();
    closeCommit();
    resizes.disconnect();
    shown?.column.remove();
    shown = undefined;
    body.classList.remove('blamed');
  };
  /** Wrapped, a line may take rows; not wrapped, style.css has a run as tall as it has lines. */
  const align = () => {
    if (shown === undefined) return;
    const { code, runs } = shown;
    if (!body.classList.contains('wrap-lines')) {
      for (const { element } of runs) element.style.removeProperty('height');
      return;
    }
    const { top } = linePositions(code, parseFloat(window.getComputedStyle(code).lineHeight));
    // all measured first: a height set between two would have the page laid out anew for each
    const measured = runs.map(({ run, element }) => ({ element, end: top(run.line + run.count) }));
    let start = 0;
    for (const { element, end } of measured) {
      element.style.height = `${end - start}px`;
      start = end;
    }
  };
  // the code is laid out anew as its lines are wrapped, or the panel is made wider
  const resizes = new ResizeObserver(align);
  /**
   * The column beside the code of the file: these runs in it, or that git is at work.
   * @param {number | undefined} line — the one marked in the file
   * @param {readonly RunBeside[] | 'waiting'} what
   */
  const put = (line, what) => {
    const code = body.querySelector('.fv-code > code');
    if (!(code instanceof window.HTMLElement)) return;
    const column = shown?.column ?? h('div', { className: 'blame', attrs: { role: 'group', 'aria-label': 'Who last changed each line' } });
    column.replaceChildren(...(what === 'waiting' ? [h('div', { className: 'blame-wait', text: 'Reading…' })] : what.map(({ element }) => element)));
    if (shown === undefined) {
      keepLineInPlace(body, line, () => {
        code.parentElement?.prepend(column);
        body.classList.add('blamed');
      });
      resizes.observe(code);
    }
    shown = { column, code, line, runs: what === 'waiting' ? [] : what };
    align();
  };
  /** The blame gone, the file staying: the line read keeps its place. */
  const hide = () => keepLineInPlace(body, shown?.line, leave);
  /**
   * Lines pressed show the commit behind them; pressed again, put it away.
   * @param {HTMLElement} run
   * @param {string} path
   * @param {BlamedCommit} commit
   */
  const pressable = (run, path, commit) => {
    run.addEventListener('click', () => {
      const again = chosen === run;
      closeCommit();
      if (again) return;
      chosen = run;
      run.classList.add('chosen');
      // the commit takes the panel's bottom, where the lines may be: their author's name is always in sight with them
      void card.show(path, commit).then(() => {
        if (chosen === run) run.firstElementChild?.scrollIntoView({ block: 'nearest' });
      });
    });
    return run;
  };
  return {
    /** Under the code: the commit behind the lines pressed. */
    card: card.element,
    closeCommit,
    leave,
    hide,
    /**
     * @param {FileTarget} target — the file whose code is shown
     * @returns {Promise<BlameOutcome>}
     */
    async show({ path, line }) {
      leave();
      const { signal } = (asking = new AbortController());
      const waiting = setTimeout(() => put(line, 'waiting'), quickMs);
      signal.addEventListener('abort', () => clearTimeout(waiting));
      const blame = await readBlame(path, signal);
      clearTimeout(waiting);
      if (signal.aborted) return 'left';
      if (blame?.ok !== true) {
        hide();
        return blame === undefined ? 'unanswered' : blame.error;
      }
      const commits = new Map(byFreshness(blame.commits).map((one) => [one.commit.sha, one]));
      put(
        line,
        blame.runs.map((run) => {
          const by = run.commit === undefined ? undefined : commits.get(run.commit);
          return { run, element: by === undefined ? uncommittedRun(run) : pressable(committedRun(run, by), path, by.commit) };
        }),
      );
      return 'shown';
    },
  };
}

/**
 * How lately each commit was made among the file's: 1 for the latest, 0 for the first.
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
 * @returns {HTMLButtonElement}
 */
function committedRun(run, { commit, fresh }) {
  return h('button', { className: 'blame-run', title: `${commit.subject}\n${commit.author}, ${formatDate(new Date(commit.time))}`, attrs: { type: 'button', style: `--lines: ${run.count}; --fresh: ${fresh}` } }, [h('span', { className: 'blame-author', text: commit.author }), h('span', { className: 'blame-date', text: formatAgo(commit.time, Date.now()) })]);
}

/** @param {BlamedRun} run @returns {HTMLElement} */
function uncommittedRun(run) {
  return h('div', { className: 'blame-run', attrs: { style: `--lines: ${run.count}` } }, [h('span', { className: 'blame-author', text: 'Not committed yet' })]);
}

/**
 * @param {string} path
 * @param {AbortSignal} signal
 * @returns {Promise<import('../model/blame.js').FileBlame | undefined>} — none when the viewer did not answer
 */
async function readBlame(path, signal) {
  const response = await fetch(`/api/file/blame?path=${encodeURIComponent(path)}`, { signal }).catch(() => undefined);
  return parseFileBlame(await response?.json().catch(() => undefined));
}
