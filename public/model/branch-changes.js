// @ts-check
// A branch's changes: what it changed since it was made from its parent branch — its commits and what is not committed
// yet — file by file, each with its diff. The /api/changes contract, shared with the server.
import { count, isRecord, text } from './narrow.js';

/**
 * What counts as a change.
 *   own — what each of the branch's own commits changed, and what is not committed yet. What came by a merge is left out.
 *   net — the difference between where the counting starts and the branch as it is now, whatever brought it.
 *   common — the same, but from the last commit the branch has in common with its parent: what was merged from there is no change.
 *   merges — what was changed by hand as the branch's merges were made.
 * @typedef {'own' | 'net' | 'common' | 'merges'} ChangesMode
 */

/**
 * Where a branch starts.
 *   made-from — where it left the branch it was made from, as git wrote it down.
 *   guessed — git wrote nothing down: where it left the one that its history tells of.
 *   chosen — where it left the parent chosen by hand.
 *   upstream — it is the main branch: where it was pushed last.
 *   head — it comes from nowhere: at its last commit.
 * @typedef {object} BranchStart
 * @property {string} branch
 * @property {string | undefined} parent — the branch it left
 * @property {string} sha — the commit it left it at
 * @property {'made-from' | 'guessed' | 'chosen' | 'upstream' | 'head'} how
 */

/**
 * What one commit changed in a file. In the modes that tell no commits apart it is the whole difference.
 * @typedef {object} Edit
 * @property {string | undefined} commit — none: it is not committed yet, or the whole difference
 * @property {string} path
 * @property {string} oldPath — its path before: the same, unless the file was renamed or copied
 * @property {string} from — what the file was before, by git's hash of it; zeros: there was none
 * @property {string} to — what it became; zeros: it was deleted
 * @property {boolean} isSubmodule — it is no file but a repository in this one, told by its commit
 */

/**
 * @typedef {'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'type-changed' | 'untracked'} ChangeStatus
 * @typedef {{ path: string, oldPath: string | undefined, status: ChangeStatus, added: number | undefined, removed: number | undefined, edits: readonly Edit[], mark: string }} ChangedFile
 *   — oldPath: a renamed or copied file's path before; added, removed: its lines, none for a binary file, and for one that a merge
 *   changed between the branch's own edits; edits: the earliest first; mark: names this change of this file: another once
 *   anything in it is
 * @typedef {'made-from' | 'main-branch' | 'upstream' | 'head' | 'chosen'} BaseHow — made-from: the branch it was made
 *   from, as git recorded it; main-branch: no such record, the repository's main branch; upstream: the main branch
 *   itself, against what it was pushed to; head: nothing to compare with but the last commit; chosen: the page's choice
 * @typedef {{ name: string, sha: string, how: BaseHow }} BranchBase — sha: the commit the branch left its base at
 * @typedef {{ sha: string, day: string, subject: string }} BranchCommit — day: when it was written, 2026-02-28
 * @typedef {'not-a-repository' | 'no-git' | 'no-branch' | 'no-commit' | 'refused'} ChangesRefusal — no-branch: there is no such one any
 *   more; no-commit: nor such a commit; refused: git could not do it
 */

/**
 * @typedef {object} BranchChangesFound
 * @property {true} ok
 * @property {string} root — the repository's folder where the branch is checked out, else the one asked in: the files' paths are from it
 * @property {string | undefined} branch — none while no branch is checked out
 * @property {boolean} isCheckedOut — the branch is, in that folder: what is not committed there yet is among the changes
 * @property {ChangesMode} mode
 * @property {readonly BranchStart[]} starts — where the branch starts, and after it each of those it goes back to
 * @property {string | undefined} since — the one of them that the changes are counted from the start of
 * @property {string | undefined} after — the commit they are counted after, instead
 * @property {BranchBase} base — the commit they are counted from
 * @property {readonly BranchCommit[]} commits — since that start, the newest first
 * @property {readonly ChangedFile[]} files — by path
 * @property {readonly string[]} branches — all there are, the one written to last first
 */

/**
 * A changed file before a change and after it, the ends of its lines all alike.
 * @typedef {object} FileVersionsFound
 * @property {true} ok
 * @property {string} before — empty: there was no file
 * @property {string} after
 * @property {boolean} isNow — after it the file is as it is in the folder now
 */

/**
 * One of the two, as it is asked for who last changed each line of it by then.
 * @typedef {object} VersionAsked
 * @property {string} path — the file's in that version, from the repository's top folder
 * @property {string | undefined} commit — the one that left the file so; none: it is as the folder has it now
 * @property {boolean} isBefore — it is as that commit found the file; with none, as the file was committed last
 */

/**
 * @typedef {FileVersionsFound | { ok: false, error: ChangesRefusal | 'binary' | 'too-large' | 'gone' }} FileVersions — gone: neither git
 *   nor the folder has it any more
 * @typedef {(BranchChangesFound & { viewed: readonly string[] }) | { ok: false, error: ChangesRefusal }} BranchChanges — viewed: the
 *   marks of those of the files that were viewed, on any device
 * @typedef {{ ok: true, rows: import('./tool.js').DiffRow[], binary: boolean } | { ok: false, error: 'not-a-repository' | 'no-git' | 'not-in-repository' }} FileDiff
 *   — one file's diff since the base; binary: a file with no lines to show
 */

/** @type {readonly ChangeStatus[]} */
const statuses = ['modified', 'added', 'deleted', 'renamed', 'copied', 'type-changed', 'untracked'];
/** @type {readonly ChangesMode[]} */
const modes = ['own', 'net', 'common', 'merges'];
/** @type {readonly BranchStart['how'][]} */
const startsHow = ['made-from', 'guessed', 'chosen', 'upstream', 'head'];
/** @type {readonly BaseHow[]} */
const basesHow = ['made-from', 'main-branch', 'upstream', 'head', 'chosen'];
/** @type {readonly ChangesRefusal[]} */
const refusals = ['not-a-repository', 'no-git', 'no-branch', 'no-commit', 'refused'];
/** @type {readonly Extract<FileVersions, { ok: false }>['error'][]} */
const versionRefusals = [...refusals, 'binary', 'too-large', 'gone'];

/**
 * The /api/changes reply: what cannot be read in it — a file of a status not known, a branch not named — is left out;
 * a reply of another shape is none.
 * @param {unknown} json
 * @returns {BranchChanges | undefined}
 */
export function parseBranchChanges(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === false) return refusalOf(json.error, refusals);
  const root = text(json.root);
  const base = baseOf(json.base);
  const mode = oneOf(modes, json.mode);
  if (json.ok !== true || root === undefined || base === undefined || mode === undefined || !Array.isArray(json.starts)) return undefined;
  return {
    ok: true,
    root,
    branch: text(json.branch),
    isCheckedOut: json.isCheckedOut === true,
    mode,
    starts: readAll(json.starts, startOf),
    since: text(json.since),
    after: text(json.after),
    base,
    commits: readAll(json.commits, commitOf),
    files: readAll(json.files, fileOf),
    branches: textsIn(json.branches),
    viewed: textsIn(json.viewed),
  };
}

/**
 * The /api/changes/versions reply; one of another shape is none.
 * @param {unknown} json
 * @returns {FileVersions | undefined}
 */
export function parseFileVersions(json) {
  if (!isRecord(json)) return undefined;
  if (json.ok === false) return refusalOf(json.error, versionRefusals);
  const [before, after] = [text(json.before), text(json.after)];
  if (json.ok !== true || before === undefined || after === undefined || typeof json.isNow !== 'boolean') return undefined;
  return { ok: true, before, after, isNow: json.isNow };
}

/** @param {Record<string, unknown>} value @returns {BranchStart | undefined} */
function startOf(value) {
  const [branch, sha, how] = [text(value.branch), text(value.sha), oneOf(startsHow, value.how)];
  return branch === undefined || sha === undefined || how === undefined ? undefined : { branch, parent: text(value.parent), sha, how };
}

/** @param {Record<string, unknown>} value @returns {BranchCommit | undefined} */
function commitOf(value) {
  const [sha, day, subject] = [text(value.sha), text(value.day), text(value.subject)];
  return sha === undefined || day === undefined || subject === undefined ? undefined : { sha, day, subject };
}

/** @param {Record<string, unknown>} value @returns {ChangedFile | undefined} */
function fileOf(value) {
  const [path, mark, status] = [text(value.path), text(value.mark), oneOf(statuses, value.status)];
  if (path === undefined || mark === undefined || status === undefined) return undefined;
  return { path, oldPath: text(value.oldPath), status, added: count(value.added), removed: count(value.removed), edits: readAll(value.edits, editOf), mark };
}

/** @param {Record<string, unknown>} value @returns {Edit | undefined} */
function editOf(value) {
  const [path, oldPath, from, to] = [text(value.path), text(value.oldPath), text(value.from), text(value.to)];
  if (path === undefined || oldPath === undefined || from === undefined || to === undefined) return undefined;
  return { commit: text(value.commit), path, oldPath, from, to, isSubmodule: value.isSubmodule === true };
}

/**
 * @param {unknown} value
 * @returns {BranchBase | undefined}
 */
function baseOf(value) {
  if (!isRecord(value)) return undefined;
  const [name, sha, how] = [text(value.name), text(value.sha), oneOf(basesHow, value.how)];
  return name === undefined || sha === undefined || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha) || how === undefined ? undefined : { name, sha, how };
}

/**
 * @template {string} Why
 * @param {unknown} error
 * @param {readonly Why[]} known
 * @returns {{ ok: false, error: Why } | undefined}
 */
function refusalOf(error, known) {
  const why = oneOf(known, error);
  return why === undefined ? undefined : { ok: false, error: why };
}

/**
 * @template {string} One
 * @param {readonly One[]} known
 * @param {unknown} value
 * @returns {One | undefined}
 */
function oneOf(known, value) {
  return known.find((one) => one === value);
}

/**
 * The records of a list that can be read; none when it is no list.
 * @template Read
 * @param {unknown} value
 * @param {(record: Record<string, unknown>) => Read | undefined} read
 * @returns {Read[]}
 */
function readAll(value, read) {
  return (Array.isArray(value) ? value : []).flatMap((one) => (isRecord(one) ? (read(one) ?? []) : []));
}

/** @param {unknown} value @returns {string[]} */
function textsIn(value) {
  return Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [];
}
