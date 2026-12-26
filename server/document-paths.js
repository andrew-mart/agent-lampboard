// @ts-check
// The files a document names by paths from a folder it does not tell: src/app.ts:12 in a plan, a review, a spec. Each is
// looked for where such a path is counted from: the document's folder and those above it, the folders the document names
// by their whole paths, the folders beside it — a repository next to the papers about it.
import { readdir, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { builtFolders, holdsPath } from '../public/model/project.js';
import { wholePath } from './files.js';

/**
 * @typedef {{ path: string, file: string }} FileNamed — path: as the document has it; file: the file's whole path
 */

/** How many folders beside a document are looked in, in one folder at most: one of more holds data, not projects. */
const maxFoldersBeside = 1000;

/**
 * @param {string} document — its path: absolute, or from the home folder (~/…)
 * @param {{ paths: readonly string[], folders: readonly string[] }} named — folders: the whole paths in the document,
 *   those of files, and of what is not there, among them
 * @param {{ home: string }} options
 * @returns {Promise<FileNamed[]>} — those found
 */
export async function filesNamedIn(document, { paths, folders }, { home }) {
  const own = resolve(dirname(wholePath(document, home)));
  const named = folders.map((folder) => wholePath(folder, home)).filter((folder) => isAbsolute(folder));
  const holders = await holdersOf(paths, placesToLook(own, named, home));
  /** How many of the document's files each folder has. @type {Map<string, number>} */
  const held = new Map();
  for (const folder of [...holders.values()].flat()) held.set(folder, (held.get(folder) ?? 0) + 1);
  return [...holders].flatMap(([path, having]) => {
    const folder = folderMeant(having, held);
    return folder === undefined ? [] : [{ path, file: fileFrom(folder, path) }];
  });
}

/**
 * The folder a document speaks of, among those a path leads to a file from: the one with the most of the document's
 * files; of copies with as many — a repository and the worktrees of its branches — the one the others are named after,
 * as shop-refunds is after shop. None for unrelated ones: there is no telling which.
 * @param {readonly string[]} having
 * @param {ReadonlyMap<string, number>} held — how many of the document's files each has
 * @returns {string | undefined}
 */
function folderMeant(having, held) {
  const most = Math.max(...having.map((folder) => held.get(folder) ?? 0));
  const alike = having.filter((folder) => held.get(folder) === most);
  return alike.find((folder) => alike.every((other) => other.startsWith(folder)));
}

/**
 * The folders each path leads to a file from: all those of the first group where any does.
 * @param {readonly string[]} paths
 * @param {AsyncIterable<readonly string[]>} places — groups of folders, the likeliest first
 * @returns {Promise<ReadonlyMap<string, readonly string[]>>} — by path; one that leads to no file is not there
 */
async function holdersOf(paths, places) {
  /** @type {Map<string, readonly string[]>} */
  const holders = new Map();
  for await (const folders of places) {
    const missing = paths.filter((path) => !holders.has(path));
    if (missing.length === 0) break;
    const held = await Promise.all(folders.map(async (folder) => ({ folder, files: await filesFrom(folder, missing) })));
    for (const path of missing) {
      const having = held.filter(({ files }) => files.has(path)).map(({ folder }) => folder);
      if (having.length > 0) holders.set(path, having);
    }
  }
  return holders;
}

/**
 * Which of the paths lead to a file from the folder. Those that start with no name in it are told by one reading of it:
 * a long document's paths, each looked up in each folder, would keep the viewer busy for seconds.
 * @param {string} folder
 * @param {readonly string[]} paths
 * @returns {Promise<ReadonlySet<string>>} — none when it is no folder
 */
async function filesFrom(folder, paths) {
  const inside = await readdir(folder).catch(() => undefined);
  if (inside === undefined) return new Set();
  // in one case: whether it matters is up to the disk, asked next
  const names = new Set(['.', '..', ...inside].map((name) => name.toLowerCase()));
  const likely = paths.filter((path) => names.has((path.split(/[\\/]/)[0] ?? '').toLowerCase()));
  const there = await Promise.all(likely.map((path) => isFile(fileFrom(folder, path))));
  return new Set(likely.filter((_path, at) => there[at]));
}

/**
 * Where a document's files may be, the likeliest first: its folder and each above it, the folders it names, those
 * beside it.
 * @param {string} own — the document's folder
 * @param {readonly string[]} named
 * @param {string} home
 * @returns {AsyncGenerator<readonly string[]>} — groups of folders, those in one as likely as each other
 */
async function* placesToLook(own, named, home) {
  const up = upwards(own);
  for (const folder of up) yield [folder];
  yield named;
  for (const folder of await neighbourhood(up, home)) yield await foldersIn(folder);
}

/**
 * The folders whose own folders are beside the document: up to the top of its repository — the outermost, a workspace
 * kept as a repository around others — for it speaks of what is in there; in none, short of the home folder and the
 * root, where everything is.
 * @param {readonly string[]} up — the document's folder and each above it
 * @param {string} home
 * @returns {Promise<readonly string[]>}
 */
async function neighbourhood(up, home) {
  const near = up.filter((folder) => dirname(folder) !== folder && !holdsPath(folder, home));
  const repositories = await Promise.all(near.map((folder) => stat(join(folder, '.git')).then(() => true, () => false)));
  const top = repositories.lastIndexOf(true);
  return top === -1 ? near : near.slice(0, top + 1);
}

/**
 * @param {string} folder
 * @returns {string[]} — it and each folder above it, the nearest first
 */
function upwards(folder) {
  const above = dirname(folder);
  return above === folder ? [folder] : [folder, ...upwards(above)];
}

/**
 * @param {string} folder
 * @returns {Promise<string[]>} — the folders in it, but the hidden, and what is installed or built
 */
async function foldersIn(folder) {
  const dirents = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return dirents
    .filter((dirent) => dirent.isDirectory() && !dirent.name.startsWith('.') && !builtFolders.has(dirent.name))
    .slice(0, maxFoldersBeside)
    .map((dirent) => join(folder, dirent.name));
}

/**
 * @param {string} folder
 * @param {string} path — with either kind of slashes: a document may come from another system
 */
function fileFrom(folder, path) {
  return join(folder, path.replaceAll('\\', '/'));
}

/**
 * @param {string} path
 * @returns {Promise<boolean>}
 */
async function isFile(path) {
  return (await stat(path).catch(() => undefined))?.isFile() === true;
}
