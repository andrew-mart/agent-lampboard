// @ts-check
// The branch checked out in a folder, and whose the work tree is, read from git's own files. The transcript records a branch too, but
// Claude Code does not update it after /cd or a checkout outside the session.
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

/**
 * @param {string} dir — a folder in the repository, at any depth
 * @returns {Promise<string | undefined>} — a detached head as its short commit; undefined outside a repository
 */
export async function readBranch(dir) {
  const gitDir = await findGitDir(dir);
  if (gitDir === undefined) return undefined;
  const { branch, commit } = await headOf(gitDir);
  return branch ?? commit?.slice(0, 7);
}

/** What is checked out by a git folder's HEAD: a branch, or a commit by itself. @param {string} gitDir */
async function headOf(gitDir) {
  const head = (await readFile(join(gitDir, 'HEAD'), 'utf8').catch(() => '')).trim();
  return { branch: /^ref: refs\/heads\/(.+)$/.exec(head)?.[1], commit: /^[0-9a-f]{40,64}$/.exec(head)?.[0] };
}

/** @typedef {{ branch: string | undefined, isMain: boolean, repository: string }} WorkTreeFacts — repository: its name, one for all its work trees */

/**
 * What is checked out in a work tree, and of which repository it is.
 * @param {string} top — its top folder
 * @returns {Promise<WorkTreeFacts | undefined>} — none: it is not there
 */
export async function aboutWorkTree(top) {
  const gitDir = await findGitDir(top);
  if (gitDir === undefined) return undefined;
  // a work tree's own git folder is in the repository's: it says where that is
  const common = resolve(gitDir, (await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => '.')).trim());
  const [{ branch }, remoteHead] = await Promise.all([headOf(gitDir), readFile(join(common, 'refs', 'remotes', 'origin', 'HEAD'), 'utf8').catch(() => '')]);
  const main = /^ref: refs\/remotes\/origin\/(.+)$/.exec(remoteHead.trim())?.[1];
  const isMain = main === undefined ? branch === 'main' || branch === 'master' : branch === main;
  return { branch, isMain, repository: basename(basename(common) === '.git' ? dirname(common) : common).replace(/\.git$/, '') };
}

/**
 * Whether a text is how git names a commit, the whole of its hash. A diff or a message is asked for by nothing else: it could
 * be an order to git.
 * @param {string} text
 */
export function isCommit(text) {
  return /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(text);
}

/**
 * The repository's work tree a folder is in: this folder or the nearest one above with .git — a folder, or a file in a
 * worktree or a submodule.
 * @param {string} dir
 * @returns {Promise<string | undefined>} — undefined outside a repository
 */
export async function workTreeOf(dir) {
  // a path that is not whole here, D:\shop on Linux say, would lead from the folder that the viewer runs in
  return isAbsolute(dir) ? createWorkTreeFinder()(resolve(dir)) : undefined;
}

/**
 * Finds the work trees that many folders are in, each folder above them looked at once.
 * @returns {(folder: string) => Promise<string | undefined>} — of a whole path, there or not
 */
export function createWorkTreeFinder() {
  /** @type {Map<string, Promise<string | undefined>>} */
  const found = new Map();
  /** @param {string} folder @returns {Promise<string | undefined>} */
  const find = (folder) => {
    const known = found.get(folder);
    if (known !== undefined) return known;
    const above = dirname(folder);
    const top = stat(join(folder, '.git')).then(() => folder, () => (above === folder ? undefined : find(above)));
    found.set(folder, top);
    return top;
  };
  return find;
}

/**
 * The repository's git folder: .git in this folder or the nearest one above. In a worktree or a submodule .git is a
 * file that points to it.
 * @param {string} dir
 * @returns {Promise<string | undefined>}
 */
async function findGitDir(dir) {
  const top = await workTreeOf(dir);
  if (top === undefined) return undefined;
  const dotGit = join(top, '.git');
  const found = await stat(dotGit).catch(() => undefined);
  if (found?.isDirectory()) return dotGit;
  const pointer = /^gitdir:\s*(.+)$/m.exec(await readFile(dotGit, 'utf8').catch(() => ''))?.[1];
  return pointer === undefined ? undefined : resolve(top, pointer.trim());
}
