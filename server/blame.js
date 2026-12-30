// @ts-check
// Who last changed each line of a file, from git blame.
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { fileAt } from './files.js';
import { git, repositoryTop } from './git-command.js';
import { readUnifiedDiff } from './unified-diff.js';
import { fileInside } from './working-files.js';
import { folderOfBranch, isFolder } from './worktrees.js';

/**
 * @typedef {import('../public/model/blame.js').FileBlame} FileBlame
 * @typedef {import('../public/model/blame.js').FileCommit} FileCommit
 * @typedef {import('../public/model/blame.js').BlamedCommit} BlamedCommit
 * @typedef {import('../public/model/blame.js').BlamedRun} BlamedRun
 * @typedef {import('../public/model/branch-changes.js').VersionAsked} VersionAsked
 */

/** git's name for no commit: a line changed since the last one. */
const uncommitted = /^0+$/;
/** A long file with a long history takes git a while. */
const blameTimeoutMs = 60_000;

/**
 * @param {string} requested — an absolute path, or a path from the home folder (~/…)
 * @param {{ home: string, signal?: AbortSignal }} options — signal: aborted once nobody waits for the answer
 * @returns {Promise<FileBlame>}
 */
export async function fileBlame(requested, { home, signal }) {
  const file = await fileAt(requested, home);
  if (!file.ok) return file;
  // by its own name: Windows opens it named in another case, git does not know it by that
  const path = await realpath(file.path);
  return blameIn(dirname(path), { path: basename(path), signal });
}

/**
 * Who last changed each line of a version of a changed file, by then.
 * @param {string} dir — a folder in the repository
 * @param {VersionAsked & { branch?: string | undefined, signal?: AbortSignal }} asked - branch: the one that changed the file, unless that
 *   is checked out in the folder; signal: aborted once nobody waits for the answer
 * @returns {Promise<FileBlame>}
 */
export async function versionBlame(dir, { branch, path, commit, isBefore, signal }) {
  if (!(await isFolder(dir))) return { ok: false, error: 'not-a-repository' };
  const top = await repositoryTop(dir);
  if (!top.ok) return top;
  if (commit !== undefined) return blameIn(top.root, { path, at: isBefore ? `${commit}^` : commit, signal });
  const folder = branch === undefined ? top.root : await folderOfBranch(top.root, branch);
  if (folder === undefined) return { ok: false, error: 'not-found' };
  if (isBefore) return blameIn(folder, { path, at: 'HEAD', signal });
  return (await isThere(folder, path)) ? blameIn(folder, { path, signal }) : { ok: false, error: 'not-found' };
}

/** Whether the folder has something at a path from there: a link too, wherever it leads. @param {string} folder @param {string} path */
async function isThere(folder, path) {
  const file = fileInside(folder, path);
  return file !== undefined && (await lstat(file).catch(() => undefined)) !== undefined;
}

/**
 * @param {string} folder
 * @param {{ path: string, at?: string | undefined, signal?: AbortSignal | undefined }} asked - path: from the folder; at: the commit whose
 *   version of the file it is: the one that the folder has now, unless told
 * @returns {Promise<FileBlame>}
 */
async function blameIn(folder, { path, at, signal }) {
  // by the file's own bytes: a filter that shows it as text otherwise would count other lines
  const reply = await git(folder, ['blame', '--incremental', '--no-textconv', ...(at === undefined ? [] : [at]), '--', path], { timeoutMs: blameTimeoutMs, ...(signal && { signal }) });
  if (reply.ok) return { ok: true, ...readBlame(reply.out) };
  if (reply.why === 'no-git') return { ok: false, error: 'no-git' };
  if (reply.why === 'stopped') return { ok: false, error: 'too-slow' };
  const top = await repositoryTop(folder);
  return top.ok ? { ok: false, error: 'no-history' } : top;
}

/**
 * @param {string} out — of git blame --incremental
 * @returns {{ commits: BlamedCommit[], runs: BlamedRun[] }}
 */
function readBlame(out) {
  /** @type {Map<string, BlamedCommit>} */
  const commits = new Map();
  /** @type {BlamedRun[]} */
  const runs = [];
  for (const { sha, line, count, facts } of blocksOf(out)) {
    const made = !uncommitted.test(sha);
    runs.push({ line, count, commit: made ? sha : undefined });
    if (made && !commits.has(sha)) commits.set(sha, commitOf(sha, facts));
  }
  // git tells the runs as it finds their commits
  return { commits: [...commits.values()], runs: joined(runs.toSorted((a, b) => a.line - b.line)) };
}

/**
 * Neighbours of one commit made one run: git tells them as two where a line between them was taken out since.
 * @param {readonly BlamedRun[]} runs — all lines of the file, in order
 */
function joined(runs) {
  /** @type {BlamedRun[]} */
  const joint = [];
  for (const run of runs) {
    const last = joint.at(-1);
    if (last !== undefined && last.commit === run.commit) joint[joint.length - 1] = { ...last, count: last.count + run.count };
    else joint.push(run);
  }
  return joint;
}

/**
 * The runs as git writes them: "<sha> <line before> <line> <count>", facts by their names — all of the commit's under
 * its first run — and the file's name last.
 * @param {string} out
 * @returns {Generator<{ sha: string, line: number, count: number, facts: ReadonlyMap<string, string> }>}
 */
function* blocksOf(out) {
  /** @type {{ sha: string, line: number, count: number, facts: Map<string, string> } | undefined} */
  let block;
  for (const text of out.split('\n')) {
    if (block === undefined) {
      const [, sha, line, count] = /^([0-9a-f]{40,64}) \d+ (\d+) (\d+)$/.exec(text) ?? [];
      if (sha !== undefined) block = { sha, line: Number(line), count: Number(count), facts: new Map() };
      continue;
    }
    const [name = '', ...value] = text.split(' ');
    block.facts.set(name, value.join(' '));
    if (name !== 'filename') continue;
    yield block;
    block = undefined;
  }
}

/**
 * @param {string} sha
 * @param {ReadonlyMap<string, string>} facts
 * @returns {BlamedCommit}
 */
function commitOf(sha, facts) {
  const fact = (/** @type {string} */ name) => {
    const value = facts.get(name);
    if (value === undefined) throw new Error(`git blame told no ${name} of ${sha}`);
    return value;
  };
  // "previous <the commit before> <the file's path in it>"
  const oldPath = facts.get('previous')?.split(' ').slice(1).join(' ');
  return { sha, author: fact('author'), time: Number(fact('author-time')) * 1000, subject: fact('summary'), path: fact('filename'), oldPath };
}

/** @typedef {{ commit: string, path: string, oldPath: string | undefined }} CommitAsked — path, oldPath: what the blame tells of the file in that commit */

/**
 * The commit behind a line of a file that is there.
 * @param {string} requested — the file, by the path it has now
 * @param {CommitAsked & { home: string }} asked
 * @returns {Promise<FileCommit>}
 */
export async function fileCommit(requested, { home, commit, path, oldPath }) {
  const file = await fileAt(requested, home);
  return file.ok ? commitIn(dirname(file.path), { commit, path, oldPath }) : file;
}

/**
 * The commit behind a line: its whole message, and what it changed in the file, which may be gone since.
 * @param {string} dir — a folder in the repository
 * @param {CommitAsked} asked
 * @returns {Promise<FileCommit>}
 */
export async function commitIn(dir, { commit, path, oldPath }) {
  const top = await repositoryTop(dir);
  if (!top.ok) return top;
  // a merge — against the branch it was merged into; a file moved — by both its paths, or it would show whole as new
  const paths = oldPath === undefined ? [path] : [oldPath, path];
  const shown = await git(top.root, ['show', '--format=%B%x00', '--diff-merges=first-parent', '-M', '--no-textconv', '--no-ext-diff', commit, '--', ...paths]);
  if (!shown.ok) return { ok: false, error: shown.why === 'stopped' ? 'too-slow' : 'no-history' };
  const [message = '', diff = ''] = shown.out.split('\0', 2);
  return { ok: true, message: message.trimEnd(), ...readUnifiedDiff(diff) };
}
