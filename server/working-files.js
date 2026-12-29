// @ts-check
// The files in a folder of a repository as they are now, committed or not: what git would call each once it is committed, and how
// many lines a new one has.
import { readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { git } from './git-command.js';

/** @typedef {import('./raw-changes.js').RawChange} RawChange */

/** A larger file is not read to be hashed: it is known by its size and by when it was written. */
const maxHashedBytes = 20 * 1024 * 1024;
/** A new file larger than this is not read to count its lines. */
const maxCountedBytes = 2 * 1024 * 1024;

/**
 * A file's whole path by its path from the repository's top folder.
 * @param {string} folder
 * @param {string} path
 * @returns {string | undefined} — none: it leads out of there
 */
export function fileInside(folder, path) {
  const file = resolve(folder, path);
  const inside = relative(folder, file);
  return inside === '' || inside.startsWith('..') || resolve(folder, inside) !== file ? undefined : file;
}

/** git's hash of no file. @param {string} hash */
export function isNoFile(hash) {
  return /^0+$/.test(hash);
}

/**
 * The files in the folder that git does not know yet, as changes. A repository in it that is not a part of this one is none.
 * @param {string} folder — the repository's top one
 * @returns {Promise<readonly RawChange[]>}
 */
export async function untrackedFiles(folder) {
  const listed = await git(folder, ['ls-files', '--others', '--exclude-standard', '-z']);
  const paths = listed.ok ? listed.out.split('\0').filter((path) => path !== '' && !path.endsWith('/')) : [];
  const none = '0'.repeat(40);
  return Promise.all(
    paths.map(async (path) => ({ commit: undefined, path, oldPath: path, from: none, to: none, isSubmodule: false, status: /** @type {const} */ ('untracked'), added: await countLines(join(folder, path)), removed: 0 })),
  );
}

/**
 * The changes with what their files are in the folder now, by git's hashes: git does not tell it itself. The hash is the one that the
 * file has once it is committed as it is. A repository in this one is known by the commit that it is at.
 * @param {string} folder
 * @param {readonly RawChange[]} changes
 * @returns {Promise<readonly RawChange[]>}
 */
export async function hashedAsNow(folder, changes) {
  const unknown = changes.filter(({ to, status }) => isNoFile(to) && status !== 'deleted');
  if (unknown.length === 0) return changes;
  /** @param {boolean} areModules */
  const pathsOf = (areModules) => unknown.filter(({ isSubmodule }) => isSubmodule === areModules).map(({ path }) => path);
  const [files, modules] = await Promise.all([hashesOf(folder, pathsOf(false)), commitsOf(folder, pathsOf(true))]);
  return changes.map((change) => ({ ...change, to: files.get(change.path) ?? modules.get(change.path) ?? change.to }));
}

/** The commits that the repositories at these paths are at. @param {string} folder @param {readonly string[]} paths @returns {Promise<ReadonlyMap<string, string>>} */
async function commitsOf(folder, paths) {
  const heads = await Promise.all(paths.map(async (path) => /** @type {const} */ ([path, await git(join(folder, path), ['rev-parse', '--verify', '--quiet', 'HEAD'])])));
  return new Map(heads.flatMap(([path, head]) => (head.ok ? [[path, head.out.trim()]] : [])));
}

/** @param {string} folder @param {readonly string[]} paths @returns {Promise<ReadonlyMap<string, string>>} */
async function hashesOf(folder, paths) {
  const files = await Promise.all(paths.map(async (path) => ({ path, info: await stat(join(folder, path)).catch(() => undefined) })));
  const read = files.filter(({ path, info }) => info?.isFile() === true && info.size <= maxHashedBytes && !path.includes('\n')).map(({ path }) => path);
  // one of them gone meanwhile, git tells none: they are known by their sizes and dates then, too
  const reply = read.length === 0 ? undefined : await git(folder, ['hash-object', '--stdin-paths'], { input: `${read.join('\n')}\n` });
  const told = reply?.ok === true ? reply.out.trimEnd().split('\n') : [];
  /** @type {Map<string, string>} */
  const hashes = new Map();
  for (const { path, info } of files) if (info !== undefined) hashes.set(path, `${info.size}-${Math.trunc(info.mtimeMs)}`);
  read.forEach((path, at) => {
    const hash = told[at];
    if (hash !== undefined) hashes.set(path, hash.trim());
  });
  return hashes;
}

/**
 * A new file's lines; none for a binary or a large one.
 * @param {string} file
 * @returns {Promise<number | undefined>}
 */
async function countLines(file) {
  const info = await stat(file).catch(() => undefined);
  if (info === undefined || !info.isFile() || info.size > maxCountedBytes) return undefined;
  const bytes = await readFile(file).catch(() => undefined);
  if (bytes === undefined || bytes.includes(0)) return undefined;
  const text = bytes.toString('utf8');
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}
