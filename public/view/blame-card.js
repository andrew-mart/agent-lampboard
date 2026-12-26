// @ts-check
// The commit behind a line, under the file's code: why the line is as it is — who made the commit and when, its whole
// message, and what it changed in the file.
import { parseFileCommit } from '../model/blame.js';
import { formatDate } from '../model/format.js';
import { copyTicked } from './copy-ticked.js';
import { diffTable } from './diff-table.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { languageOfPath } from './markdown.js';

/**
 * @typedef {import('../model/blame.js').BlamedCommit} BlamedCommit
 */

/** The file's diff drawn at most this many rows: a larger one is cut and says so. */
const drawnRows = 3000;

/**
 * @param {{ onClosed: () => void }} parts — onClosed: the commit was put away
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createBlameCard({ onClosed }, overlays) {
  const element = h('section', { className: 'blame-card', attrs: { 'aria-label': 'Commit', hidden: '' } });
  /** What it was asked to show last: the answer about a commit shown before is not put under this one. */
  let asked = 0;
  const hide = () => overlays.close(element);
  return {
    element,
    hide,
    /**
     * @param {string} path — of the file shown
     * @param {BlamedCommit} commit
     */
    async show(path, commit) {
      const now = ++asked;
      // what the blame told, at once; the whole message and the diff once they come
      const rest = h('div', { className: 'blame-card-rest', attrs: { hidden: '' } });
      const change = h('div', { className: 'blame-card-change' }, [message('Loading…')]);
      element.replaceChildren(head(commit, hide), h('div', { className: 'blame-card-body' }, [h('div', { className: 'blame-card-subject', text: commit.subject }), rest, change]));
      overlays.open(element, {
        // it is read with the code over it
        closesOn: 'escape',
        onClose: () => {
          asked++;
          element.replaceChildren();
          onClosed();
        },
      });
      const told = await readCommit(path, commit);
      if (now !== asked) return;
      if (told?.ok !== true) {
        change.replaceChildren(message('Could not get the commit from the viewer.'));
        return;
      }
      // the subject is the message's first line
      const [, ...lines] = told.message.split('\n');
      rest.textContent = lines.join('\n').trim();
      rest.hidden = rest.textContent === '';
      change.replaceChildren(...changeOf(told, commit.path));
    },
  };
}

/**
 * @param {BlamedCommit} commit
 * @param {() => void} onClose
 */
function head(commit, onClose) {
  const copy = h('button', { className: 'icon-button blame-card-copy', title: "Copy the commit's hash", attrs: { type: 'button', 'aria-label': "Copy the commit's hash" } }, [icon('copy')]);
  copy.addEventListener('click', () => void copyTicked(copy, commit.sha));
  const close = h('button', { className: 'icon-button blame-card-close', title: 'Close', attrs: { type: 'button', 'aria-label': 'Close the commit' } }, [icon('cross')]);
  close.addEventListener('click', onClose);
  const at = new Date(commit.time);
  return h('header', { className: 'blame-card-head' }, [
    h('code', { className: 'blame-card-sha', text: commit.sha.slice(0, 7), title: commit.sha }),
    copy,
    h('span', { className: 'blame-card-author', text: commit.author }),
    h('time', { className: 'blame-card-time', text: formatDate(at), attrs: { datetime: at.toISOString() } }),
    close,
  ]);
}

/**
 * @param {Extract<import('../model/blame.js').FileCommit, { ok: true }>} told
 * @param {string} path
 * @returns {HTMLElement[]}
 */
function changeOf({ rows, binary }, path) {
  if (binary) return [message('A binary file: no lines to show.')];
  if (rows.length === 0) return [message('No lines changed.')];
  const table = diffTable(rows, languageOfPath(path), drawnRows);
  return rows.length > drawnRows ? [table, message(`${rows.length - drawnRows} more lines are not shown.`)] : [table];
}

/** @param {string} text */
function message(text) {
  return h('div', { className: 'panel-message', text });
}

/**
 * @param {string} file — by the path it has now
 * @param {BlamedCommit} commit
 * @returns {Promise<import('../model/blame.js').FileCommit | undefined>} — none when the viewer did not answer
 */
async function readCommit(file, { sha, path, oldPath }) {
  const query = new URLSearchParams({ path: file, commit: sha, file: path, ...(oldPath === undefined ? {} : { old: oldPath }) });
  const response = await fetch(`/api/file/commit?${query}`).catch(() => undefined);
  return parseFileCommit(await response?.json().catch(() => undefined));
}
