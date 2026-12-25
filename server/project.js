// @ts-check
// A session's project in the file panel: its folders, one at a time as they open, and its text searched. The search
// is git's: in a repository its files and new ones, not what it ignores; outside one the folder's files, its ignore
// files minded all the same. A search stops at so many matches, and says there were more.
import { spawn } from 'node:child_process';
// realpath: by the system's own — as realpath.native — which knows a Windows short name for the long one, as git does
import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { builtFolders } from '../public/model/project.js';
import { git } from './git-command.js';

/**
 * @typedef {{ text: string, mode: 'text' | 'regex', caseSensitive: boolean, wholeWord: boolean }} SearchQuery
 * @typedef {{ name: string, kind: 'folder' | 'file' }} FolderEntry
 * @typedef {{ path: string, line: number, column: number, text: string }} Match — line, column: from 1; text: the
 *   line's, cut around the match when long
 * @typedef {'not-absolute' | 'not-found' | 'not-a-folder'} FolderRefusal
 * @typedef {{ ok: true, path: string, entries: FolderEntry[], more: boolean } | { ok: false, error: FolderRefusal }} FolderListing
 * @typedef {{ ok: true, root: string, matches: Match[], more: boolean } | { ok: false, error: FolderRefusal | 'bad-pattern' | 'no-git' }} SearchOutcome
 * @typedef {{ newestUnder: (folder: string) => Promise<(path: string) => number | undefined> }} FolderDates — the latest
 *   file's date under each folder in a folder, as found a while ago or now (createFolderDates); none for a folder with
 *   no file in it
 */

/** A match's line longer than this is cut around the match. */
const maxLineChars = 240;
/** How long a search may take: a big project is searched no longer. */
export const searchTimeoutMs = 20_000;
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * A folder's folders, then its files, each by name as a person sorts them — or by date modified, the latest first: a
 * folder by the latest file in it (dates), one with no file in it by its own date; git's own folder left out. Only so
 * many: the first as sorted.
 * @param {string} requested — an absolute path, or a path from the home folder (~/…)
 * @param {{ home: string, maxEntries: number, order: import('../public/model/project.js').FolderOrder, dates: FolderDates }} options
 * @returns {Promise<FolderListing>}
 */
export async function listFolder(requested, { home, maxEntries, order, dates }) {
  const folder = await folderAt(requested, home);
  if (!folder.ok) return folder;
  const dirents = await readdir(folder.path, { withFileTypes: true });
  const entries = await Promise.all(
    dirents
      .filter((dirent) => dirent.name !== '.git')
      .map(async (dirent) => {
        // a link is what it leads to; one that leads nowhere is left out
        const isFolder = dirent.isSymbolicLink() ? (await stat(join(folder.path, dirent.name)).catch(() => undefined))?.isDirectory() : dirent.isDirectory();
        return isFolder === undefined ? [] : [{ name: dirent.name, kind: isFolder ? /** @type {const} */ ('folder') : /** @type {const} */ ('file') }];
      }),
  );
  const sorted = order === 'modified' ? await latestFirstThere(folder.path, entries.flat(), dates) : entries.flat().sort((a, b) => foldersFirst(a, b) || names.compare(a.name, b.name));
  return { ok: true, path: folder.path, entries: sorted.slice(0, maxEntries), more: sorted.length > maxEntries };
}

/**
 * A folder's entries the latest changed first (latestFirst), the folder dated by its own path: the one git gives a
 * repository's top by, while the path asked for may be another — a link to it, as a temporary folder is on macOS, or a
 * short name of it on Windows — which the dates found under the top would not know.
 * @param {string} folder — as asked for
 * @param {readonly FolderEntry[]} entries — its
 * @param {FolderDates} dates
 * @returns {Promise<FolderEntry[]>}
 */
async function latestFirstThere(folder, entries, dates) {
  const own = await realpath(folder);
  return latestFirst(own, entries, await dates.newestUnder(own));
}

/**
 * A folder's entries, its folders first, each the latest changed first — a folder by the latest file in it, one with no
 * file in it by its own date — those changed at once by name; one gone from the disk meanwhile left out.
 * @param {string} folder
 * @param {readonly FolderEntry[]} entries — its
 * @param {(path: string) => number | undefined} newestIn — the latest file's date in a folder there
 * @returns {Promise<FolderEntry[]>}
 */
async function latestFirst(folder, entries, newestIn) {
  const dated = await Promise.all(
    entries.map(async (entry) => {
      const path = join(folder, entry.name);
      const found = await stat(path).catch(() => undefined);
      if (found === undefined) return [];
      const inside = entry.kind === 'folder' ? newestIn(path) : undefined;
      return [{ entry, modified: inside === undefined ? found.mtimeMs : inside }];
    }),
  );
  return dated
    .flat()
    .sort((a, b) => foldersFirst(a.entry, b.entry) || b.modified - a.modified || names.compare(a.entry.name, b.entry.name))
    .map(({ entry }) => entry);
}

/**
 * @param {FolderEntry} a
 * @param {FolderEntry} b
 * @returns {number} — a folder before a file, two of a kind as they are
 */
function foldersFirst(a, b) {
  return a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1;
}

/**
 * The latest file's date under each folder: in a repository, of the files git sees — its own and new ones, not those
 * it ignores — found for the whole repository at once; outside one, of the files under the folder asked about, but in
 * what is installed or built. Found once, then kept: gone stale they are given at once all the same while they are
 * found anew — a tree read folder by folder waits for the first look only; not asked about a long while, forgotten. So
 * many files at most — beyond, the dates are as far as they got.
 * @param {{ now: () => number, keptMs: number, forgetMs: number, maxFiles: number }} parts — keptMs: how long dates
 *   found stay good; forgetMs: how long dates not found anew are kept
 * @returns {FolderDates}
 */
export function createFolderDates({ now, keptMs, forgetMs, maxFiles }) {
  /**
   * What is known of the folders under a folder looked through — a repository's top, or a folder outside one, as given:
   * the dates found last, and when; the look finding them now, if one does.
   */
  /** @type {Map<string, { top: string, last: { at: number, newest: ReadonlyMap<string, number> } | undefined, looking: Promise<ReadonlyMap<string, number>> | undefined }>} */
  const known = new Map();
  /** @param {string} top @returns {Promise<ReadonlyMap<string, number>>} */
  const lookThrough = (top) => {
    const key = folderKey(top);
    const last = known.get(key)?.last;
    const looking = filesUnder(top, maxFiles).then((files) => newestByFolder(top, files));
    known.set(key, { top, last, looking });
    void looking.then(
      (newest) => known.set(key, { top, last: { at: now(), newest }, looking: undefined }),
      () => known.set(key, { top, last, looking: undefined }),
    );
    return looking;
  };
  return {
    async newestUnder(folder) {
      const key = folderKey(folder);
      for (const [under, { last, looking }] of known) if (looking === undefined && (last === undefined || now() - last.at >= forgetMs)) known.delete(under);
      // what is known under this folder, or under one it is in
      const kept = [...known.entries()].find(([under]) => key === under || key.startsWith(`${under}${sep(under)}`))?.[1];
      if (kept?.last !== undefined) {
        if (now() - kept.last.at >= keptMs && kept.looking === undefined) void lookThrough(kept.top);
        const newest = kept.last.newest;
        return (path) => newest.get(folderKey(path));
      }
      const newest = await (kept?.looking ?? lookThrough((await repositoryTop(folder)) ?? folder));
      return (path) => newest.get(folderKey(path));
    },
  };
}

/**
 * @param {string} path
 * @returns {string} — a folder's path as dates are kept by it: whole, its slashes as the system's, one case on Windows
 */
function folderKey(path) {
  const whole = resolve(path);
  return process.platform === 'win32' ? whole.toLowerCase() : whole;
}

/** @param {string} key @returns {string} — the separator in it */
function sep(key) {
  return key.includes('\\') ? '\\' : '/';
}

/**
 * The top of the repository a folder is in, by its own path — as a folder asked about is taken (latestFirstThere): the
 * dates found under it are kept by that path.
 * @param {string} folder
 * @returns {Promise<string | undefined>} — none outside one, or with no git
 */
async function repositoryTop(folder) {
  const said = await gitSays(folder, ['rev-parse', '--show-toplevel']);
  const top = said?.trim();
  return top === undefined || top === '' ? undefined : realpath(top);
}

/**
 * The files under a folder: in a repository those git sees, its own and new ones; outside one all, but in what is
 * installed or built; so many at most.
 * @param {string} top
 * @param {number} maxFiles
 * @returns {Promise<string[]>} — their whole paths
 */
async function filesUnder(top, maxFiles) {
  const listed = await gitSays(top, ['ls-files', '-co', '--exclude-standard', '-z']);
  if (listed !== undefined) return listed.split('\0').filter((path) => path !== '').slice(0, maxFiles).map((path) => join(top, path));
  /** @type {string[]} */
  const files = [];
  /** @param {string} folder */
  const walk = async (folder) => {
    const dirents = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const dirent of dirents) {
      if (files.length >= maxFiles) return;
      if (dirent.isDirectory()) {
        if (dirent.name !== '.git' && !builtFolders.has(dirent.name)) await walk(join(folder, dirent.name));
      } else if (dirent.isFile()) files.push(join(folder, dirent.name));
    }
  };
  await walk(top);
  return files;
}

/**
 * The latest file's date under each folder under the top, the top too.
 * @param {string} top
 * @param {readonly string[]} files — under it, whole paths
 * @returns {Promise<ReadonlyMap<string, number>>} — by folderKey
 */
async function newestByFolder(top, files) {
  /** @type {Map<string, number>} */
  const newest = new Map();
  const topKey = folderKey(top);
  for (let at = 0; at < files.length; at += statsAtOnce) {
    const dated = await Promise.all(files.slice(at, at + statsAtOnce).map(async (file) => ({ file, found: await stat(file).catch(() => undefined) })));
    for (const { file, found } of dated) {
      if (found === undefined) continue;
      // every folder it is in, up to the top
      for (let folder = dirname(file); ; folder = dirname(folder)) {
        const key = folderKey(folder);
        const known = newest.get(key);
        if (known === undefined || known < found.mtimeMs) newest.set(key, found.mtimeMs);
        if (key === topKey || relative(topKey, key).startsWith('..') || dirname(folder) === folder) break;
      }
    }
  }
  return newest;
}

/** How many files are looked at at once for their dates. */
const statsAtOnce = 2048;

/**
 * What git prints for a command in a folder.
 * @param {string} dir
 * @param {readonly string[]} args
 * @returns {Promise<string | undefined>} — none when it fails: not a repository, no git
 */
function gitSays(dir, args) {
  return new Promise((done) => {
    const child = spawn('git', ['-c', 'safe.directory=*', '-c', 'core.quotepath=off', '--no-optional-locks', ...args], { cwd: dir, windowsHide: true });
    /** @type {Buffer[]} */
    const out = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.on('error', () => done(undefined));
    child.on('close', (code) => done(code === 0 ? Buffer.concat(out).toString('utf8') : undefined));
  });
}

/**
 * The top of the repository a file is in, written as the file was asked by: git's own word for it may differ — a link
 * followed, a Windows short name made long — and the files found under it would not be known for the ones asked.
 * @param {string} file — an absolute path, or a path from the home folder (~/…)
 * @param {{ home: string }} options
 * @returns {Promise<string | undefined>} — none: it is in no repository, or there is no git
 */
export async function repositoryOf(file, { home }) {
  const folder = await folderAt(dirname(file), home);
  if (!folder.ok) return undefined;
  const up = await git(folder.path, ['rev-parse', '--show-cdup']);
  return up.ok ? resolve(folder.path, up.out.trim()) : undefined;
}

/**
 * The project's text searched: every match with its file, line and column.
 * @param {string} requested — the project's folder: an absolute path, or a path from the home folder (~/…)
 * @param {SearchQuery} query
 * @param {{ home: string, maxMatches: number, timeoutMs: number }} options — timeoutMs: how long it may take (searchTimeoutMs)
 * @returns {Promise<SearchOutcome>}
 */
export async function searchProject(requested, query, { home, maxMatches, timeoutMs }) {
  const folder = await folderAt(requested, home);
  if (!folder.ok) return folder;
  const how = [query.mode === 'regex' ? '-E' : '-F', ...(query.caseSensitive ? [] : ['-i']), ...(query.wholeWord ? ['-w'] : [])];
  const inRepository = await gitGrep(folder.path, ['--untracked', ...how, '-e', query.text], maxMatches, timeoutMs);
  // exit code 128: not a repository — its folder is searched as plain files
  const found = inRepository.ok || inRepository.error !== 'not-a-repository' ? inRepository : await gitGrep(folder.path, ['--no-index', '--exclude-standard', ...how, '-e', query.text], maxMatches, timeoutMs);
  if (!found.ok) return { ok: false, error: found.error === 'not-a-repository' ? 'bad-pattern' : found.error };
  return { ok: true, root: folder.path, matches: found.matches.map((match) => ({ ...match, path: join(folder.path, match.path) })), more: found.more };
}

/**
 * git grep in the folder, read as it prints, stopped once it found enough.
 * @param {string} dir
 * @param {readonly string[]} args — what to look for, and where
 * @param {number} maxMatches
 * @param {number} timeoutMs — how long it may take: stopped then, what it found so far, and more maybe
 * @returns {Promise<{ ok: true, matches: Match[], more: boolean } | { ok: false, error: 'not-a-repository' | 'bad-pattern' | 'no-git' }>}
 */
function gitGrep(dir, args, maxMatches, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn('git', ['-c', 'safe.directory=*', '-c', 'core.quotepath=off', '--no-optional-locks', 'grep', '-n', '--column', '-z', '-I', '--no-color', ...args, '--', '.'], {
      cwd: dir,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    /** @type {Match[]} */
    const matches = [];
    let more = false;
    let rest = '';
    let errors = '';
    // stopped by its time, what it found so far: there may be more
    const timer = setTimeout(() => {
      more = true;
      child.kill();
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (/** @type {string} */ chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        const match = matchOf(line);
        if (match === undefined) continue;
        if (matches.length === maxMatches) {
          more = true;
          child.kill();
          return;
        }
        matches.push(match);
      }
    });
    child.stderr.on('data', (/** @type {string} */ chunk) => {
      errors += chunk;
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ ok: false, error: 'no-git' });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      // 1: nothing found; 128: not a repository, or a pattern git could not read
      if (code === 128 && !more) resolve({ ok: false, error: /not a git repository/i.test(errors) ? 'not-a-repository' : 'bad-pattern' });
      else resolve({ ok: true, matches, more });
    });
  });
}

/**
 * @param {string} line — git grep's with -z: path, line, column and the text, NUL between them
 * @returns {Match | undefined}
 */
function matchOf(line) {
  const [path, lineNumber, column, ...text] = line.split('\0');
  const at = Number(lineNumber);
  const from = Number(column);
  if (path === undefined || !Number.isSafeInteger(at) || !Number.isSafeInteger(from)) return undefined;
  const whole = text.join('\0').replace(/\r$/, '');
  return { path, line: at, column: from, text: cutAround(whole, from - 1) };
}

/**
 * @param {string} text
 * @param {number} index — where the match starts, in UTF-8 bytes as git counts — near enough in characters
 */
export function cutAround(text, index) {
  if (text.length <= maxLineChars) return text;
  const start = Math.max(0, Math.min(index - 40, text.length - maxLineChars));
  return `${start > 0 ? '…' : ''}${text.slice(start, start + maxLineChars)}…`;
}

/**
 * @param {string} requested
 * @param {string} home
 * @returns {Promise<{ ok: true, path: string } | { ok: false, error: FolderRefusal }>}
 */
export async function folderAt(requested, home) {
  const path = /^~[\\/]/.test(requested) ? join(home, requested.slice(2)) : requested;
  if (!isAbsolute(path)) return { ok: false, error: 'not-absolute' };
  const info = await stat(path).catch(() => undefined);
  if (info === undefined) return { ok: false, error: 'not-found' };
  if (!info.isDirectory()) return { ok: false, error: 'not-a-folder' };
  return { ok: true, path };
}
