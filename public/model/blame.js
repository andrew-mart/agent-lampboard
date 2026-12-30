// @ts-check
// Who last changed each line of a file: git blame's answer. The /api/file/blame contract, shared with the server.
import { diffRowsOf } from './diff-rows.js';
import { count, isRecord, text } from './narrow.js';

/**
 * @typedef {{ sha: string, author: string, time: number, subject: string, path: string, oldPath: string | undefined }} BlamedCommit
 *   — time: when its author made it, ms; path: the file's in that commit, from the repository's top; oldPath: before it
 *   — none for a commit the file is first in
 * @typedef {{ line: number, count: number, commit: string | undefined }} BlamedRun — lines one after another that one
 *   commit changed last: the first of them, how many, and the commit's sha — none for lines not committed yet
 * @typedef {'not-absolute' | 'not-found' | 'not-a-file' | 'no-git' | 'not-a-repository' | 'no-history' | 'too-slow'} BlameRefusal
 *   — no-history: git has no commit with the file; too-slow: it did not finish in time
 * @typedef {{ ok: true, commits: BlamedCommit[], runs: BlamedRun[] } | { ok: false, error: BlameRefusal }} FileBlame
 *   — commits: each once; runs: the file's lines from its first, in order
 * @typedef {{ ok: true, message: string, rows: import('./tool.js').DiffRow[], binary: boolean } | { ok: false, error: BlameRefusal }} FileCommit
 *   — a commit's whole message and what it changed in the file; binary: no lines to show
 */

/** @type {ReadonlySet<string>} */
const refusals = new Set(['not-absolute', 'not-found', 'not-a-file', 'no-git', 'not-a-repository', 'no-history', 'too-slow']);

/**
 * The /api/file/blame reply, whole or none: with a run missing, the ones after it would stand beside lines of others.
 * @param {unknown} json
 * @returns {FileBlame | undefined}
 */
export function parseFileBlame(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === false) return refusalOf(json);
  if (json.ok !== true || !Array.isArray(json.commits) || !Array.isArray(json.runs)) return undefined;
  const commits = json.commits.flatMap(commitOf);
  const runs = json.runs.flatMap(runOf);
  const known = new Set(commits.map((commit) => commit.sha));
  const whole = commits.length === json.commits.length && runs.length === json.runs.length && runs.every((run, index) => run.line === lineAfter(runs[index - 1]) && (run.commit === undefined || known.has(run.commit)));
  return whole ? { ok: true, commits, runs } : undefined;
}

/**
 * The run that a line is in.
 * @param {readonly BlamedRun[]} runs — in order
 * @param {number} line
 * @returns {BlamedRun | undefined} — none past the last one: after the break at its end a text has one more line, an empty one
 */
export function runAt(runs, line) {
  let [first, past] = [0, runs.length];
  while (first < past) {
    const middle = (first + past) >> 1;
    const run = runs[middle];
    if (run === undefined || line < run.line) past = middle;
    else if (line >= lineAfter(run)) first = middle + 1;
    else return run;
  }
  return undefined;
}

/**
 * The runs with none of them going on past the lines that something else stands before.
 * @param {readonly BlamedRun[]} runs — in order
 * @param {readonly number[]} starts — those lines, in order
 * @returns {readonly BlamedRun[]}
 */
export function cutRuns(runs, starts) {
  return runs.flatMap((run) => {
    const lines = [run.line, ...starts.filter((line) => line > run.line && line < lineAfter(run)), lineAfter(run)];
    return lines.slice(0, -1).map((line, at) => ({ ...run, line, count: (lines[at + 1] ?? line) - line }));
  });
}

/** The line a run is to start at. @param {BlamedRun | undefined} before — the run before it, none before the first */
function lineAfter(before) {
  return before === undefined ? 1 : before.line + before.count;
}

/**
 * @param {unknown} value
 * @returns {BlamedCommit[]} — none when it is no commit
 */
function commitOf(value) {
  if (!isRecord(value)) return [];
  const [sha, author, time, subject, path] = [text(value.sha), text(value.author), count(value.time), text(value.subject), text(value.path)];
  if (sha === undefined || author === undefined || time === undefined || subject === undefined || path === undefined) return [];
  return [{ sha, author, time, subject, path, oldPath: text(value.oldPath) }];
}

/**
 * @param {unknown} value
 * @returns {BlamedRun[]} — none when it is no run
 */
function runOf(value) {
  if (!isRecord(value)) return [];
  const [line, lines] = [count(value.line), count(value.count)];
  return line === undefined || lines === undefined ? [] : [{ line, count: lines, commit: text(value.commit) }];
}

/**
 * @param {string} value
 * @returns {value is BlameRefusal}
 */
function isRefusal(value) {
  return refusals.has(value);
}

/**
 * The /api/file/commit reply.
 * @param {unknown} json
 * @returns {FileCommit | undefined}
 */
export function parseFileCommit(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === false) return refusalOf(json);
  const message = text(json.message);
  if (json.ok !== true || message === undefined || typeof json.binary !== 'boolean') return undefined;
  return { ok: true, message, binary: json.binary, rows: diffRowsOf(json.rows) };
}

/**
 * @param {Record<string, unknown>} json
 * @returns {{ ok: false, error: BlameRefusal } | undefined} — none for a reason not known
 */
function refusalOf(json) {
  const error = text(json.error);
  return error !== undefined && isRefusal(error) ? { ok: false, error } : undefined;
}
