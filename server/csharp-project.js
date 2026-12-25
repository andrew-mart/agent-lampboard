// @ts-check
// What a C# language server is to read for a file: the solution with the file's project — or, in no solution, the project
// alone. A server told of neither knows the file by itself.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { samePath } from '../public/model/project.js';
import { git } from './git-command.js';

/**
 * @typedef {{ kind: 'solution' | 'project', path: string, projects: number }} CsharpProject — projects: how many C#
 *   projects the server is to read
 */

const solutionKinds = new Set(['.sln', '.slnx']);
/** A C# project in a solution: named in quotes, in its older form and in the newer, XML. */
const projectInSolution = /"([^"\r\n]+\.csproj)"/gi;

/**
 * @param {string} file — a C# file's whole path
 * @param {string | undefined} repository — the top of the repository it is in
 * @returns {Promise<CsharpProject | undefined>} — none: the file is in no project
 */
export async function csharpProjectOf(file, repository) {
  const above = await foldersAbove(dirname(file), repository);
  const own = above.flatMap(({ folder, names }) => names.filter((name) => extname(name).toLowerCase() === '.csproj').map((name) => join(folder, name)))[0];
  if (own === undefined) return undefined;
  const beside = above.flatMap(({ folder, names }) => names.filter((name) => solutionKinds.has(extname(name).toLowerCase())).map((name) => join(folder, name)));
  const solutions = [...new Set([...beside, ...(repository === undefined ? [] : await solutionsIn(repository))])];
  const read = await Promise.all(solutions.map(async (path) => ({ path, holds: await projectsOf(path) })));
  const holding = read.filter(({ holds }) => holds.some((project) => samePath(project, own))).toSorted((a, b) => b.holds.length - a.holds.length || a.path.length - b.path.length);
  const [fullest] = holding;
  return fullest === undefined ? { kind: 'project', path: own, projects: 1 } : { kind: 'solution', path: fullest.path, projects: fullest.holds.length };
}

/**
 * The folders from a file's up to its repository's top — or to the disk's — each with what is in it.
 * @param {string} folder
 * @param {string | undefined} top
 * @returns {Promise<{ folder: string, names: readonly string[] }[]>}
 */
async function foldersAbove(folder, top) {
  const names = await readdir(folder).catch(() => []);
  const parent = dirname(folder);
  const isLast = parent === folder || (top !== undefined && samePath(folder, top));
  return [{ folder, names }, ...(isLast ? [] : await foldersAbove(parent, top))];
}

/**
 * @param {string} repository
 * @returns {Promise<string[]>} — its solutions, at any depth
 */
async function solutionsIn(repository) {
  const listed = await git(repository, ['ls-files', '-co', '--exclude-standard', '-z']);
  return listed.ok ? listed.out.split('\0').filter((path) => solutionKinds.has(extname(path).toLowerCase())).map((path) => join(repository, path)) : [];
}

/**
 * @param {string} solution
 * @returns {Promise<string[]>} — the paths of its C# projects
 */
async function projectsOf(solution) {
  const text = await readFile(solution, 'utf8').catch(() => '');
  return [...text.matchAll(projectInSolution)].map(([, path = '']) => resolve(dirname(solution), path.replaceAll('\\', '/')));
}
