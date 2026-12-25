// Git repositories of a test's own, in temporary folders.
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { tempDir } from './temp-dir.js';

const run = promisify(execFile);

/**
 * A git repository of its own in a temporary folder, on main.
 */
export async function gitRepo() {
  const dir = tempDir('ccw-git-');
  const git = async (/** @type {string[]} */ ...args) => (await run('git', args, { cwd: dir })).stdout;
  await git('init', '-q', '-b', 'main');
  await git('config', 'user.name', 'Ann');
  await git('config', 'user.email', 'ann@example.com');
  await git('config', 'core.autocrlf', 'false');
  /**
   * Files written and committed — by Ann, now, unless told whose the commit is and when it was made.
   * @param {Record<string, string>} files
   * @param {string} message
   * @param {{ author?: string, at?: string }} [by]
   */
  const commit = async (files, message, { author = 'Ann', at } = {}) => {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(dir, name)), { recursive: true });
      await writeFile(join(dir, name), content);
    }
    await git('add', '-A');
    await git('commit', '-q', '-m', message, '--author', `${author} <${author.toLowerCase()}@example.com>`, ...(at === undefined ? [] : ['--date', at]));
    return (await git('rev-parse', 'HEAD')).trim();
  };
  return { dir, git, commit };
}
