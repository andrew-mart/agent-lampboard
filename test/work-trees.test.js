// Where in git an agent works, by what its tools name (server/named-paths.js, server/work-trees.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { gitRepo } from '../test-support/git-repo.js';
import { tempDir } from '../test-support/temp-dir.js';
import { aboutWorkTree } from '../server/git.js';
import { pathsNamed } from '../server/named-paths.js';
import { createWorkTrees, workTreesOffered } from '../server/work-trees.js';

/** A record in which an agent calls a tool. @param {string} name @param {Record<string, unknown>} input @param {{ at?: string, cwd?: string }} [how] */
const call = (name, input, { at = '2026-03-01T10:00:00.000Z', cwd } = {}) => ({ type: 'assistant', timestamp: at, cwd, message: { role: 'assistant', content: [{ type: 'text', text: 'See /srv/told/of.js' }, { type: 'tool_use', id: 'c1', name, input }] } });

test("The files and folders that an agent's tools name are known by their whole paths, however a shell writes them, and not those that a text written by it tells of", () => {
  /** @param {'win32' | 'linux'} platform @param {string} name @param {Record<string, unknown>} input @param {string} [cwd] */
  const named = (platform, name, input, cwd) => pathsNamed(call(name, input, cwd === undefined ? {} : { cwd }), { platform, home: '/home/ann' }).map(({ path, isEdit }) => (isEdit ? `${path} edited` : path));

  assert.deepEqual(
    {
      command: named('linux', 'Bash', { command: "cd ~/shop && git -C /srv/shop/wt diff --stat | tail -3; cat 'my notes/a b.txt' \"/srv/my shop/a.js\" # https://example.com/x" }, '/home/ann'),
      windows: named('win32', 'Bash', { command: 'cd /d/dev/shop && type D:\\\\dev\\\\shop\\\\a.js; node "C:/My Tools/run.js" --at=9:30' }),
      written: named('linux', 'Write', { file_path: '/srv/shop/a.js', content: 'read("/etc/hosts")' }, '/home/ann'),
      asked: named('linux', 'Agent', { prompt: 'See /srv/shop, work in /srv/shop/wt.', description: 'x' }),
      ofAnotherSystem: named('linux', 'Bash', { command: 'dir D:\\dev\\shop' }, 'D:\\dev\\shop'),
      patched: named('linux', 'apply_patch', { file_path: 'a.js, src/b.js', patch: '*** Update File: a.js\n+/etc/hosts' }, '/srv/shop'),
      told: pathsNamed({ type: 'user', timestamp: '2026-03-01T10:00:00.000Z', cwd: '/srv/shop', message: { role: 'user', content: 'See /srv/x' } }, { platform: 'linux', home: '/home/ann' }),
    },
    {
      command: ['/home/ann', '/srv/my shop/a.js', '/home/ann/shop', '/srv/shop/wt'],
      windows: ['C:/My Tools/run.js', 'D:/dev/shop', 'D:\\dev\\shop\\a.js'],
      written: ['/home/ann', '/srv/shop/a.js edited'],
      asked: ['/srv/shop', '/srv/shop/wt'],
      ofAnotherSystem: [],
      patched: ['/srv/shop edited'],
      told: [],
    },
  );
});

/** A repository with a work tree of a branch beside it, both told by where they really are: a temporary folder may be a link. */
async function repoWithTree() {
  const repo = await gitRepo();
  const dir = await realpath(repo.dir);
  await repo.commit({ 'a.txt': 'a\n' }, 'start');
  const tree = `${dir}-feat`;
  await repo.git('worktree', 'add', '-q', '-b', 'feat', tree);
  return { ...repo, dir, tree };
}
/** The work trees of sessions kept in these files. @param {Readonly<Record<string, string>>} files @param {{ lookedThrough?: number }} [how] */
const treesOf = (files, { lookedThrough } = {}) =>
  createWorkTrees({
    find: async (session) => {
      const path = files[session];
      return path === undefined ? undefined : { agent: 'claude', parts: [{ path, end: undefined }] };
    },
    ...(lookedThrough === undefined ? {} : { lookedThrough }),
  });
/** @param {readonly unknown[]} records */
const lines = (records) => records.map((record) => `${JSON.stringify(record)}\n`).join('');
/** @param {string} time */
const at = (time) => Date.parse(`2026-03-01T${time}:00.000Z`);

test('A session works in the work trees that its tools touch, the last time of each told, and what it does since is told next', async () => {
  const repo = await repoWithTree();
  const file = join(tempDir('ccw-session-'), 's1.jsonl');
  await writeFile(file, lines([
    call('Bash', { command: `git -C ${repo.tree} status` }, { at: '2026-03-01T10:00:00.000Z', cwd: repo.dir }),
    call('Bash', { command: 'ls' }, { at: '2026-03-01T10:05:00.000Z', cwd: join(repo.dir, 'src') }),
    call('Read', { file_path: join(tempDir('ccw-none-'), 'x.txt') }, { at: '2026-03-01T10:06:00.000Z' }),
  ]));
  const trees = treesOf({ s1: file });
  const before = await trees.touchedBy('s1');
  await appendFile(file, lines([call('Edit', { file_path: join(repo.tree, 'a.txt'), old_string: 'a', new_string: 'b' }, { at: '2026-03-01T11:00:00.000Z' })]));
  const [after, again] = await Promise.all([trees.touchedBy('s1'), trees.touchedBy('s1')]);
  await appendFile(file, lines([call('Bash', { command: `ls ${repo.tree}` }, { at: '2026-03-01T11:10:00.000Z' })]));
  const later = await trees.touchedBy('s1');

  const seen = (/** @type {typeof before} */ touched) => touched.map(({ folder, at: time, isEdited }) => ({ folder: folder === repo.dir ? 'repo' : folder === repo.tree ? 'tree' : folder, time, isEdited }));
  assert.deepEqual(
    { before: seen(before), after: seen(after), again: seen(again), later: seen(later), unknown: await trees.touchedBy('s2') },
    {
      before: [{ folder: 'repo', time: at('10:05'), isEdited: false }, { folder: 'tree', time: at('10:00'), isEdited: false }],
      after: [{ folder: 'tree', time: at('11:00'), isEdited: true }, { folder: 'repo', time: at('10:05'), isEdited: false }],
      again: [{ folder: 'tree', time: at('11:00'), isEdited: true }, { folder: 'repo', time: at('10:05'), isEdited: false }],
      later: [{ folder: 'tree', time: at('11:10'), isEdited: true }, { folder: 'repo', time: at('10:05'), isEdited: false }],
      unknown: [],
    },
  );
});

test('A work tree that a link leads to as well is told once, whichever way one came to it', async () => {
  const repo = await repoWithTree();
  const link = join(tempDir('ccw-link-'), 'feat');
  await symlink(repo.tree, link, 'junction');
  const file = join(tempDir('ccw-session-'), 's1.jsonl');
  await writeFile(file, lines([
    call('Edit', { file_path: join(link, 'a.txt'), old_string: 'a', new_string: 'b' }, { at: '2026-03-01T10:00:00.000Z' }),
    call('Bash', { command: `ls "${repo.tree}"` }, { at: '2026-03-01T10:05:00.000Z' }),
  ]));
  const touched = await treesOf({ s1: file }).touchedBy('s1');
  const offered = await workTreesOffered({ own: link, touched, pinned: [repo.tree] });

  assert.deepEqual(
    { touched, offered: offered.map(({ branch, isOwn, at: time }) => ({ branch, isOwn, time })) },
    { touched: [{ folder: repo.tree, at: at('10:05'), isEdited: true }], offered: [{ branch: 'feat', isOwn: true, time: at('10:05') }] },
  );
});

test('Of a long transcript its end alone is looked through, and one written anew is read anew', async () => {
  const repo = await repoWithTree();
  const file = join(tempDir('ccw-session-'), 's1.jsonl');
  const [early, late] = [call('Bash', { command: 'ls' }, { cwd: repo.dir }), call('Bash', { command: 'ls' }, { cwd: repo.tree })];
  await writeFile(file, lines([early, { type: 'user', message: { role: 'user', content: 'x'.repeat(5000) } }, late]));
  const trees = treesOf({ s1: file }, { lookedThrough: 2000 });
  const end = await trees.touchedBy('s1');
  await writeFile(file, lines([early]));

  assert.deepEqual({ end: end.map(({ folder }) => folder), anew: (await trees.touchedBy('s1')).map(({ folder }) => folder) }, { end: [repo.tree], anew: [repo.dir] });
});

test('The tree to begin with is that of a branch where the session runs, or else the one it worked in last; on a main branch, only where it runs or edited files', async () => {
  /** What is checked out where: a main branch, one of its own, no branch. @type {Readonly<Record<string, string | undefined>>} */
  const branches = { '/docs': 'main', '/feat': 'feat', '/old': 'old', '/looked-up': 'main', '/edited': 'main', '/pinned': 'pinned', '/apart': undefined };
  const about = async (/** @type {string} */ folder) => (folder in branches ? { branch: branches[folder], isMain: branches[folder] === 'main', repository: 'shop' } : undefined);
  /** @param {string} folder @param {number} time @param {boolean} [isEdited] */
  const touch = (folder, time, isEdited = false) => ({ folder, at: time, isEdited });
  /** @param {Partial<Parameters<typeof workTreesOffered>[0]>} known */
  const offered = async (known) => (await workTreesOffered({ own: undefined, touched: [], pinned: [], ...known }, about)).map(({ folder, isOwn, at: time }) => `${folder}${isOwn ? ' own' : ''}${time === undefined ? '' : ` ${time}`}`);

  assert.deepEqual(
    {
      sentToWork: await offered({ own: '/docs', touched: [touch('/docs', 9), touch('/looked-up', 8), touch('/feat', 7), touch('/apart', 6), touch('/old', 5), touch('/gone', 4), touch('/edited', 3, true)], pinned: ['/pinned', '/old'] }),
      onItsBranch: await offered({ own: '/feat', touched: [touch('/old', 9), touch('/feat', 1)] }),
      nowhere: await offered({ own: undefined, touched: [touch('/looked-up', 9)] }),
    },
    {
      sentToWork: ['/feat 7', '/old 5', '/docs own 9', '/pinned', '/edited 3'],
      onItsBranch: ['/feat own 1', '/old 9'],
      nowhere: [],
    },
  );
});

test('A work tree is known by its branch and by the repository that it is of; the main branch is the one that the remote says', async () => {
  const repo = await repoWithTree();
  const facts = { here: await aboutWorkTree(repo.dir), tree: await aboutWorkTree(repo.tree) };
  await repo.git('update-ref', 'refs/remotes/origin/feat', 'HEAD');
  await repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feat');
  const told = { here: await aboutWorkTree(repo.dir), tree: await aboutWorkTree(repo.tree) };
  await repo.git('checkout', '-q', '--detach');

  const repository = basename(repo.dir);
  assert.deepEqual(
    { facts, told, apart: await aboutWorkTree(repo.dir), none: await aboutWorkTree(tempDir('ccw-none-')) },
    {
      facts: { here: { branch: 'main', isMain: true, repository }, tree: { branch: 'feat', isMain: false, repository } },
      told: { here: { branch: 'main', isMain: false, repository }, tree: { branch: 'feat', isMain: true, repository } },
      apart: { branch: undefined, isMain: false, repository },
      none: undefined,
    },
  );
});
