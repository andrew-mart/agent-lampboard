// @ts-check
// A changed file as it was before a change and as it became, its text whole: from git, by the hashes that the change is told by
// (branch-changes.js), or from the folder, when it is not committed yet.
import { lstat, readFile, readlink } from 'node:fs/promises';
import { isCommit } from './git.js';
import { git, repositoryTop } from './git-command.js';
import { fileInside, isNoFile } from './working-files.js';
import { folderOfBranch, isFolder } from './worktrees.js';

/**
 * @typedef {import('../public/model/branch-changes.js').ChangesMode} ChangesMode
 * @typedef {import('../public/model/branch-changes.js').Edit} Edit
 * @typedef {import('../public/model/branch-changes.js').FileVersions} FileVersions
 * @typedef {{ text: string } | { error: 'binary' | 'too-large' }} Version
 */

/** The longest text shown: beyond it the page would stand still comparing the two. */
const maxBytes = 4 * 1024 * 1024;

/**
 * @param {string} dir — a folder in the repository
 * @param {Pick<Edit, 'commit' | 'path' | 'from' | 'to'> & { mode: ChangesMode, branch?: string | undefined }} asked — a change of
 *   the file, or several that follow each other: from what was before the first to what the last left; branch: the one whose change
 *   it is, unless that is checked out in the folder
 * @returns {Promise<FileVersions>}
 */
export async function fileVersions(dir, { mode, branch, commit, path, from, to }) {
  if (!(await isFolder(dir))) return { ok: false, error: 'not-a-repository' };
  const top = await repositoryTop(dir);
  if (!top.ok) return top;
  const folder = branch === undefined ? top.root : await folderOfBranch(top.root, branch);
  const inGit = mode === 'merges' ? versionsOfMerge(top.root, commit, path) : Promise.all([versionBy(top.root, from), versionBy(top.root, to)]);
  const [[before, committed], now] = await Promise.all([inGit, folder === undefined ? undefined : versionNow(folder, path)]);
  const after = committed ?? now;
  if (before === undefined || after === undefined) return { ok: false, error: 'gone' };
  if ('error' in before) return { ok: false, error: before.error };
  if ('error' in after) return { ok: false, error: after.error };
  const isNow = isNoFile(to) ? now === undefined : now !== undefined && 'text' in now && now.text === after.text;
  return { ok: true, before: before.text, after: after.text, isNow };
}

/**
 * A version of a file by git's hash of it; an empty one of no file.
 * @param {string} root
 * @param {string} hash
 * @returns {Promise<Version | undefined>} — none: git does not have it, as of what is not committed
 */
async function versionBy(root, hash) {
  if (isNoFile(hash)) return { text: '' };
  if (!isCommit(hash)) return undefined;
  const blob = await git(root, ['cat-file', 'blob', hash]);
  if (blob.ok) return versionOf(blob.out);
  // git may have it, and more of it than it is let say
  const size = await git(root, ['cat-file', '-s', hash]);
  return size.ok && Number(size.out) > maxBytes ? { error: 'too-large' } : undefined;
}

/**
 * What git makes of a file in a merge by itself, and what the file was made in it. git throws the first away: it tells it only by
 * how the two differ, so both are put together out of that, told with every line of the file.
 * @param {string} root
 * @param {string | undefined} commit — the merge
 * @param {string} path
 * @returns {Promise<readonly [Version | undefined, Version | undefined]>}
 */
async function versionsOfMerge(root, commit, path) {
  if (commit === undefined || !isCommit(commit)) return [undefined, undefined];
  const whole = ['--unified=10000000', '--no-renames', '--no-textconv', '--no-ext-diff', '--no-color'];
  const shown = await git(root, ['show', '--format=', '--remerge-diff', ...whole, commit, '--', path]);
  const patch = shown.ok ? shown.out : '';
  if (/^Binary files .* differ$/m.test(patch)) return [{ error: 'binary' }, { error: 'binary' }];
  const head = /^@@ .*\n/m.exec(patch);
  if (head === null) return [undefined, undefined];
  let [before, after] = ['', ''];
  let last = ' ';
  for (const line of patch.slice(head.index + head[0].length).split(/(?<=\n)/)) {
    const sign = line.charAt(0);
    // "\ No newline at end of file" is said of the line before it
    if (sign === '\\') {
      if (last !== '+') before = before.slice(0, -1);
      if (last !== '-') after = after.slice(0, -1);
    }
    if (sign === ' ' || sign === '-') before += line.slice(1);
    if (sign === ' ' || sign === '+') after += line.slice(1);
    last = sign;
  }
  return [versionOf(before), versionOf(after)];
}

/**
 * A file as it is in the folder now. Of a link it is where it leads, as git keeps it.
 * @param {string} folder
 * @param {string} path
 * @returns {Promise<Version | undefined>}
 */
async function versionNow(folder, path) {
  const file = fileInside(folder, path);
  const info = file === undefined ? undefined : await lstat(file).catch(() => undefined);
  if (file === undefined || info === undefined) return undefined;
  if (info.size > maxBytes) return { error: 'too-large' };
  const read = info.isSymbolicLink() ? readlink(file) : info.isFile() ? readFile(file, 'utf8') : undefined;
  const text = await read?.catch(() => undefined);
  return text === undefined ? undefined : versionOf(text);
}

/** @param {string} text @returns {Version} */
function versionOf(text) {
  if (text.includes('\0')) return { error: 'binary' };
  // the ends of lines are none of a reader's concern, and git may turn them as it checks a file out
  return text.length > maxBytes ? { error: 'too-large' } : { text: text.replaceAll('\r\n', '\n') };
}
