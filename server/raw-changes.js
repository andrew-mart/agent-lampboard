// @ts-check
// What git says changed, file by file: --raw tells what each file was and became, by git's hashes of it, --numstat how many
// lines were added and removed.
import { git } from './git-command.js';

/**
 * @typedef {import('../public/model/branch-changes.js').ChangeStatus} ChangeStatus
 * @typedef {import('../public/model/branch-changes.js').Edit} Edit
 */

/**
 * An edit, with what git tells of it besides.
 * @typedef {Edit & { status: ChangeStatus, added: number | undefined, removed: number | undefined }} RawChange — added, removed: its
 *   lines, none for a binary file
 */

/** @type {Readonly<Record<string, ChangeStatus>>} */
const statuses = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', T: 'type-changed', U: 'modified' };
const output = ['--raw', '--numstat', '-z', '--no-abbrev', '--no-textconv', '--no-ext-diff', '--no-color'];
/** What a commit's own line starts with, among what the commit changed. */
const commitSign = '\x01';
/** The mode of a repository in this one, among those of files. */
const submoduleMode = '160000';
/** A branch of hundreds of commits takes git a while. */
const timeoutMs = 60_000;

/** @typedef {{ ok: true, changes: readonly RawChange[] } | { ok: false }} RawReply */

/**
 * What the commits of a branch changed, one by one, the earliest first. What was merged into it is none of its own.
 * @param {string} root
 * @param {{ base: string, tip: string }} range — of the commits after base
 * @returns {Promise<RawReply>}
 */
export async function changesByCommits(root, { base, tip }) {
  return read(root, ['log', '--first-parent', '--no-merges', '--reverse', '--format=%x01%H', '--find-renames', ...output, `${base}..${tip}`, '--']);
}

/**
 * What was changed by hand as the branch's merges were made: how each differs from what git makes of the same merge by itself.
 * @param {string} root
 * @param {{ base: string, tip: string }} range
 * @returns {Promise<RawReply>}
 */
export async function changesByMerges(root, { base, tip }) {
  // git 2.43 tells of files that the merge left alone, when it is asked for the earliest first
  const reply = await read(root, ['log', '--first-parent', '--merges', '--remerge-diff', '--format=%x01%H', '--no-renames', ...output, `${base}..${tip}`, '--']);
  return reply.ok ? { ok: true, changes: reply.changes.toReversed() } : reply;
}

/**
 * How a commit differs from a later one, or from the files in the folder: git has no hash for one that is changed there.
 * @param {string} folder
 * @param {string} from
 * @param {string} [to] - none: the files in the folder
 * @returns {Promise<RawReply>}
 */
export async function changesBetween(folder, from, to) {
  // what is not committed in a repository inside this one changes nothing here
  return read(folder, ['diff', '--find-renames', '--ignore-submodules=dirty', ...output, from, ...(to === undefined ? [] : [to]), '--']);
}

/** @param {string} dir @param {readonly string[]} args @returns {Promise<RawReply>} */
async function read(dir, args) {
  const reply = await git(dir, args, { timeoutMs });
  return reply.ok ? { ok: true, changes: changesIn(reply.out) } : { ok: false };
}

/**
 * @param {string} out — fields parted by NUL: a commit's line, if there are commits; for each file ":<mode> <mode> <hash> <hash> <status>"
 *   and its path, or two paths for one renamed or copied; then "<added>\t<removed>\t<path>" for each, or without a path, and the two
 *   paths after it
 * @returns {RawChange[]}
 */
function changesIn(out) {
  const fields = out.split('\0');
  /** @type {RawChange[]} */
  const changes = [];
  /** Those of the commit being read, by their paths: their lines are counted after them. @type {Map<string, RawChange>} */
  let ofCommit = new Map();
  /** @type {string | undefined} */
  let commit;
  for (let at = 0; at < fields.length; at++) {
    const field = (fields[at] ?? '').replace(/^\n+/, '');
    if (field === '') continue;
    if (field.startsWith(commitSign)) {
      commit = field.slice(commitSign.length);
      ofCommit = new Map();
      continue;
    }
    const counted = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(field);
    if (counted !== null) {
      const isPair = counted[3] === '';
      const change = ofCommit.get(isPair ? (fields[at + 2] ?? '') : (counted[3] ?? ''));
      if (change !== undefined) Object.assign(change, { added: linesIn(counted[1]), removed: linesIn(counted[2]) });
      at += isPair ? 2 : 0;
      continue;
    }
    const [oldMode, newMode, from = '', to = '', code = ''] = field.slice(1).split(' ');
    const status = statuses[code.charAt(0)] ?? 'modified';
    const isPair = status === 'renamed' || status === 'copied';
    const oldPath = fields[at + 1] ?? '';
    const path = isPair ? (fields[at + 2] ?? '') : oldPath;
    at += isPair ? 2 : 1;
    const change = { commit, path, oldPath, from, to, isSubmodule: oldMode === submoduleMode || newMode === submoduleMode, status, added: undefined, removed: undefined };
    ofCommit.set(path, change);
    changes.push(change);
  }
  return changes;
}

/** @param {string | undefined} counted — "-" for a binary file */
function linesIn(counted) {
  return counted === undefined || counted === '-' ? undefined : Number(counted);
}
