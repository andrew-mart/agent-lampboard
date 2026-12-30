// @ts-check
// Who last changed each line of the file shown, beside its code: git blame's answer as a column left of the lines'
// numbers — for each run of lines one commit changed last, its author and when, as tall as those lines are.
import { parseFileBlame, parseFileCommit } from '../model/blame.js';
import { askViewer } from './ask-viewer.js';
import { createBlameRuns } from './blame-runs.js';
import { h } from './dom.js';
import { keepLineInPlace, linePositions } from './file-wrap.js';

/**
 * @typedef {import('../model/blame.js').BlamedCommit} BlamedCommit
 * @typedef {import('../model/blame.js').BlamedRun} BlamedRun
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {'shown' | 'left' | import('./blame-runs.js').NoBlame} BlameOutcome — left: the file was left, or the blame turned off,
 *   before git answered; else why there is none
 */

/** An answer that comes sooner is shown without a word that git is at work. */
const quickMs = 300;

/**
 * @param {{ body: HTMLElement }} parts — body: the panel's, the file's code drawn in it
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createFileBlame({ body }, overlays) {
  /** @typedef {{ run: BlamedRun, element: HTMLElement }} RunBeside */
  /** The column beside the code — none of its runs yet while git is at work; line: the one marked in the file. */
  /** @type {{ column: HTMLElement, code: HTMLElement, line: number | undefined, runs: readonly RunBeside[] } | undefined} */
  let shown;
  /** The answer waited for: given up — git with it — once the file is left or the blame turned off. */
  let asking = new AbortController();
  const blameRuns = createBlameRuns(overlays);
  /** The blame gone, with the file or before it. */
  const leave = () => {
    asking.abort();
    blameRuns.hideCard();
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
  return {
    /** Under the code: the commit behind the lines pressed. */
    card: blameRuns.card,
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
      const drawn = blameRuns.drawing(blame.commits, (commit) => readCommit(path, commit));
      put(line, blame.runs.map((run) => ({ run, element: drawn(run) })));
      return 'shown';
    },
  };
}

/**
 * @param {string} path
 * @param {AbortSignal} signal
 * @returns {Promise<import('../model/blame.js').FileBlame | undefined>} — none when the viewer did not answer
 */
async function readBlame(path, signal) {
  return parseFileBlame(await askViewer('/api/file/blame', { path }, { signal }));
}

/**
 * @param {string} file — by the path it has now
 * @param {BlamedCommit} commit
 * @returns {Promise<import('../model/blame.js').FileCommit | undefined>} — none when the viewer did not answer
 */
async function readCommit(file, { sha, path, oldPath }) {
  return parseFileCommit(await askViewer('/api/file/commit', { path: file, commit: sha, file: path, old: oldPath }));
}
