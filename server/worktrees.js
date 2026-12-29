// @ts-check
// The folders that a repository's branches are checked out in: git lets one repository have several, its worktrees.
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { git } from './git-command.js';

/**
 * The folder where a branch is checked out.
 * @param {string} root — a folder of the repository
 * @param {string} branch
 * @returns {Promise<string | undefined>} — none: it is checked out nowhere
 */
export async function folderOfBranch(root, branch) {
  // parted by NUL, as git 2.36 is the first to do it, they would be none for an older one
  const listed = await git(root, ['worktree', 'list', '--porcelain']);
  for (const worktree of listed.ok ? listed.out.split(/\r?\n\r?\n/) : []) {
    const facts = worktree.split(/\r?\n/);
    const folder = facts.find((fact) => fact.startsWith('worktree '))?.slice('worktree '.length);
    if (folder === undefined || !facts.includes(`branch refs/heads/${branch}`)) continue;
    // removed by hand, it is listed still
    return (await isFolder(folder)) ? folder : undefined;
  }
  return undefined;
}

/**
 * What tells a repository from any other: the folder that git keeps it in, one for all its worktrees.
 * @param {string} dir — a folder in it
 * @returns {Promise<string | undefined>}
 */
export async function repositoryKey(dir) {
  if (!(await isFolder(dir))) return undefined;
  const kept = await git(dir, ['rev-parse', '--git-common-dir']);
  return kept.ok ? resolve(dir, kept.out.trim()).replaceAll('\\', '/') : undefined;
}

/** @param {string} path */
export async function isFolder(path) {
  return (await stat(path).catch(() => undefined))?.isDirectory() === true;
}
