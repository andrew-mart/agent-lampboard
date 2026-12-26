import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitRepo } from '../test-support/git-repo.js';
import { tempDir } from '../test-support/temp-dir.js';
import { createFolderDates, listFolder, repositoryOf, searchProject } from '../server/project.js';

const limits = { home: tmpdir(), maxEntries: 100, maxMatches: 100, timeoutMs: 20_000, order: /** @type {const} */ ('name'), dates: createFolderDates({ now: () => Date.now(), keptMs: 0, forgetMs: 0, maxFiles: 1000 }) };

/** A project folder of files by their paths from it. @param {Record<string, string>} files */
async function project(files) {
  const root = tempDir('csv-project-');
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

// A folder of the project shows its folders first, then its files, each by name as a person sorts them — 2 before 10
// — and not git's own folder
test('listFolder_Should_ListFoldersThenFilesByName_WithoutGitsOwnFolder', async () => {
  const root = await project({ 'src/a.ts': '', 'docs/x.md': '', '.git/HEAD': '', 'README.md': '', 'b10.txt': '', 'b2.txt': '', '.env': '' });

  const listed = await listFolder(root, limits);

  assert.deepEqual(listed.ok && listed.entries, [
    { name: 'docs', kind: 'folder' },
    { name: 'src', kind: 'folder' },
    { name: '.env', kind: 'file' },
    { name: 'b2.txt', kind: 'file' },
    { name: 'b10.txt', kind: 'file' },
    { name: 'README.md', kind: 'file' },
  ]);
});

// Sorted by date modified, a folder shows its folders first, then its files, each the latest changed first — a folder by
// the latest file anywhere in it, not by its own date; one with no file in it by its own — those changed at once by
// name, as a person sorts them; only so many of them, the latest
test('listFolder_Should_ListFoldersThenFiles_TheLatestChangedFirst_WhenSortedByDate', async () => {
  const root = await project({ 'old/a.ts': '', 'new/deep/b.ts': '', 'mid/c.ts': '', 'early.md': '', 'late.md': '', 'b2.txt': '', 'b10.txt': '' });
  await mkdir(join(root, 'empty'));
  /** @param {string} path @param {string} when */
  const changedAt = (path, when) => utimes(join(root, path), new Date(when), new Date(when));
  // the files first: a folder's own date set after them stays
  for (const [path, when] of /** @type {const} */ ([
    ['old/a.ts', '2026-01-01'],
    ['new/deep/b.ts', '2026-03-01'],
    ['mid/c.ts', '2026-02-01'],
    ['early.md', '2026-01-05'],
    ['late.md', '2026-03-05'],
    ['b2.txt', '2026-02-05'],
    ['b10.txt', '2026-02-05'],
    ['old', '2026-04-01'],
    ['new/deep', '2025-01-01'],
    ['new', '2025-01-01'],
    ['mid', '2025-01-01'],
    ['empty', '2026-02-15'],
  ])) await changedAt(path, when);

  const listed = await listFolder(root, { ...limits, order: 'modified' });
  const latest = await listFolder(root, { ...limits, order: 'modified', maxEntries: 4 });

  assert.deepEqual(
    { listed: listed.ok && listed.entries.map((entry) => entry.name), latest: latest.ok && [latest.entries.map((entry) => entry.name), latest.more] },
    { listed: ['new', 'empty', 'mid', 'old', 'late.md', 'b2.txt', 'b10.txt', 'early.md'], latest: [['new', 'empty', 'mid', 'old'], true] },
  );
});

// In a repository a folder is dated by the latest of the files git sees in it — its own and new ones — not by those it
// ignores: what is built there anew each time dates nothing; a folder of ignored files alone goes by its own date
test('listFolder_Should_DateFolderByFilesGitSees_NotIgnoredOnes', async () => {
  const root = await datedRepository();

  const listed = await listFolder(root, { ...limits, order: 'modified' });

  assert.deepEqual(listed.ok && listed.entries.map((entry) => entry.name), ['docs', 'src', 'build', '.gitignore']);
});

// A folder of projects, in no repository itself, dates each repository in it as the repository does: by the files git sees
// there. The dates found for all of them are the ones each goes by next
test('A folder of repositories is dated by the files git sees in each, and so is each of them after', async () => {
  const root = await project({ 'shop/.gitignore': 'data/\n', 'shop/src/a.ts': '', 'shop/docs/x.md': '', 'shop/data/new.csv': '', 'web/b.ts': '', 'notes/c.md': '' });
  execFileSync('git', ['init', '-q'], { cwd: join(root, 'shop') });
  for (const [path, when] of /** @type {const} */ ([
    ['shop/.gitignore', '2026-01-01'],
    ['shop/src/a.ts', '2026-02-01'],
    ['shop/docs/x.md', '2026-03-01'],
    ['shop/data/new.csv', '2026-09-01'],
    ['web/b.ts', '2026-04-01'],
    ['notes/c.md', '2026-05-01'],
    ['shop/data', '2025-01-01'],
  ])) await utimes(join(root, path), new Date(when), new Date(when));
  const dates = createFolderDates({ now: () => Date.now(), keptMs: 60_000, forgetMs: 60_000, maxFiles: 1000 });
  /** @param {string} folder */
  const byDate = async (folder) => {
    const listed = await listFolder(folder, { ...limits, order: 'modified', dates });
    return listed.ok && listed.entries.map((entry) => entry.name);
  };

  assert.deepEqual([await byDate(root), await byDate(join(root, 'shop'))], [['notes', 'web', 'shop'], ['docs', 'src', 'data', '.gitignore']]);
});

// A folder holding very many files in one of its folders still dates the others: the files nearest the top are looked at
// first. What was not looked at whole is no word on a folder under it: that is looked through itself
test('Of more files than are looked at, those nearest the top date a folder; a folder under it has a look of its own', async () => {
  const deep = Object.fromEntries(Array.from({ length: 20 }, (_, at) => [`archive/2020/${at}.log`, '']));
  const root = await project({ ...deep, 'shop/x/a.ts': '', 'shop/y/src/b.ts': '', 'web/c.ts': '' });
  for (const [path, when] of /** @type {const} */ ([
    ['shop/x/a.ts', '2026-02-01'],
    ['shop/y/src/b.ts', '2026-03-01'],
    ['web/c.ts', '2026-04-01'],
    ...Object.keys(deep).map((path) => /** @type {const} */ ([path, '2026-01-01'])),
    // the folders' own dates tell nothing
    ['archive', '2020-01-01'],
    ['shop', '2020-01-01'],
    ['shop/x', '2020-01-02'],
    ['shop/y', '2020-01-01'],
    ['web', '2020-01-01'],
  ])) await utimes(join(root, path), new Date(when), new Date(when));
  const dates = createFolderDates({ now: () => Date.now(), keptMs: 60_000, forgetMs: 60_000, maxFiles: 4 });
  /** @param {string} folder */
  const byDate = async (folder) => {
    const listed = await listFolder(folder, { ...limits, order: 'modified', dates });
    return listed.ok && listed.entries.map((entry) => entry.name);
  };

  assert.deepEqual({ root: await byDate(root), shop: await byDate(join(root, 'shop')) }, { root: ['web', 'archive', 'shop'], shop: ['y', 'x'] });
});

/**
 * A repository whose folders are dated by their files: src's file older than docs', build's — ignored — the newest of
 * all; the folders themselves older still, all of one date.
 * @returns {Promise<string>} — its path
 */
async function datedRepository() {
  const root = await project({ '.gitignore': 'build/\n', 'src/a.ts': '', 'docs/x.md': '', 'build/out.js': '' });
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [path, when] of /** @type {const} */ ([
    ['src/a.ts', '2026-01-01'],
    ['docs/x.md', '2026-02-01'],
    ['build/out.js', '2026-05-01'],
    ['.gitignore', '2026-01-02'],
    ['src', '2025-01-01'],
    ['docs', '2025-01-01'],
    ['build', '2025-01-01'],
  ])) await utimes(join(root, path), new Date(when), new Date(when));
  return root;
}

// A folder asked for by another path to it — a link to it, as a temporary folder is on macOS (/var for /private/var),
// or a short name on Windows (RUNNER~1) — is dated as by its own path, the one git gives the repository's top by; the
// listing keeps the path asked for
test('listFolder_Should_DateFolderByFilesGitSees_WhenAskedByAnotherPathToIt', async () => {
  const root = await datedRepository();
  const alias = join(tempDir('csv-alias-'), 'project');
  await symlink(root, alias, 'junction');

  const listed = await listFolder(alias, { ...limits, order: 'modified' });

  assert.deepEqual(listed.ok && { path: listed.path, names: listed.entries.map((entry) => entry.name) }, { path: alias, names: ['docs', 'src', 'build', '.gitignore'] });
});

// A folder's dates found are good a while; gone stale they are given at once all the same — a tree read folder by
// folder waits for none — while they are found anew, the new ones given then
test('createFolderDates_Should_GiveStaleDatesAtOnce_WhileFindingThemAnew', async () => {
  const root = await project({ 'src/a.ts': '' });
  const file = join(root, 'src', 'a.ts');
  await utimes(file, new Date('2026-01-01'), new Date('2026-01-01'));
  let clock = 0;
  const dates = createFolderDates({ now: () => clock, keptMs: 100, forgetMs: 60_000, maxFiles: 1000 });
  /** The date of src, as the dates give it now. */
  const dateOfSrc = async () => (await dates.newestUnder(root))(join(root, 'src'));

  const first = await dateOfSrc();
  await utimes(file, new Date('2026-03-01'), new Date('2026-03-01'));
  clock = 50;
  const good = await dateOfSrc();
  clock = 500;
  const stale = await dateOfSrc();
  let anew = stale;
  for (let tries = 0; tries < 100 && anew === stale; tries++) {
    await new Promise((done) => setTimeout(done, 20));
    anew = await dateOfSrc();
  }

  assert.deepEqual([first, good, stale, anew], [Date.parse('2026-01-01'), Date.parse('2026-01-01'), Date.parse('2026-01-01'), Date.parse('2026-03-01')]);
});

// The project's text is searched as git sees it — its files and new ones, not what it ignores — each match with its
// file, line, column and the line's text; the search tells words, case and patterns apart when asked
test('searchProject_Should_FindTextInProjectsFiles_ButNotIgnoredOnes_ByTheWayAsked', async () => {
  const root = await project({
    '.gitignore': 'node_modules\n',
    'src/limits.ts': 'export const perSecond = 10;\nconst perSecondMax = 20;\n',
    'docs/notes.md': 'PERSECOND is set in limits\n',
    'node_modules/lib/index.js': 'perSecond\n',
  });
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.gitignore', 'src/limits.ts'], { cwd: root });
  /** @param {Partial<import('../server/project.js').SearchQuery>} asked */
  const found = async (asked) => {
    const searched = await searchProject(root, { text: 'perSecond', mode: 'text', caseSensitive: false, wholeWord: false, ...asked }, limits);
    return searched.ok ? searched.matches.map(({ path, line, column, text }) => `${path.slice(root.length + 1).replaceAll('\\', '/')}:${line}:${column} ${text}`).sort() : searched;
  };

  assert.deepEqual(
    { any: await found({}), cased: await found({ caseSensitive: true }), word: await found({ wholeWord: true }), pattern: await found({ text: 'perSecond(Max)? =', mode: 'regex' }) },
    {
      any: ['docs/notes.md:1:1 PERSECOND is set in limits', 'src/limits.ts:1:14 export const perSecond = 10;', 'src/limits.ts:2:7 const perSecondMax = 20;'],
      cased: ['src/limits.ts:1:14 export const perSecond = 10;', 'src/limits.ts:2:7 const perSecondMax = 20;'],
      word: ['docs/notes.md:1:1 PERSECOND is set in limits', 'src/limits.ts:1:14 export const perSecond = 10;'],
      pattern: ['src/limits.ts:1:14 export const perSecond = 10;', 'src/limits.ts:2:7 const perSecondMax = 20;'],
    },
  );
});

// A folder git does not keep is searched too; a search stops at its limit and says there is more; a pattern that is
// none is refused
test('searchProject_Should_SearchFolderOutsideRepository_StopAtLimit_AndRefuseBrokenPattern', async () => {
  const root = await project({ 'a.md': 'limit one\nlimit two\n', 'b.md': 'limit three\n' });
  const limited = { ...limits, maxMatches: 2 };

  const all = await searchProject(root, { text: 'limit', mode: 'text', caseSensitive: false, wholeWord: false }, limits);
  const first = await searchProject(root, { text: 'limit', mode: 'text', caseSensitive: false, wholeWord: false }, limited);
  const broken = await searchProject(root, { text: 'limit(', mode: 'regex', caseSensitive: false, wholeWord: false }, limits);

  assert.deepEqual(
    { all: all.ok && { found: all.matches.length, more: all.more }, first: first.ok && { found: first.matches.length, more: first.more }, broken },
    { all: { found: 3, more: false }, first: { found: 2, more: true }, broken: { ok: false, error: 'bad-pattern' } },
  );
});

// A search cut short by its time — a big project — says there may be more, not that it found all there is
test('searchProject_Should_SayThereMayBeMore_When_CutShortByItsTime', async () => {
  const root = await project({ 'a.md': 'limit one\n' });

  const cut = await searchProject(root, { text: 'limit', mode: 'text', caseSensitive: false, wholeWord: false }, { ...limits, timeoutMs: 0 });

  assert.deepEqual(cut.ok && cut.more, true);
});

// A name in a file is looked for in the file's own repository, however deep in it the file is, by the path the file was
// asked by; a file in no repository has none
test('repositoryOf_Should_GiveTopOfFilesRepository_ByThePathAsked', async () => {
  const { dir } = await gitRepo();
  const deep = join(dir, 'src', 'orders');
  await mkdir(deep, { recursive: true });
  await writeFile(join(deep, 'save.ts'), 'export const save = 1;\n');

  assert.deepEqual([await repositoryOf(join(deep, 'save.ts'), limits), await repositoryOf(join(tempDir('ccw-plain-'), 'notes.txt'), limits), await repositoryOf('notes.txt', limits)], [dir, undefined, undefined]);
});
