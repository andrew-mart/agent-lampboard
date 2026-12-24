import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldersToPick, isWithin, leftOut, markOutside, withoutOutside } from '../public/model/folder-filter.js';
import { sessionsByActivity, tabBeside } from '../public/model/herdr.js';
import { switcherEntries } from '../public/model/recent-tabs.js';

/**
 * A tab with one agent, its session named after it.
 * @param {string} id
 * @param {string} folder
 * @param {import('../public/model/herdr.js').AgentStatus} [status]
 * @returns {import('../public/model/herdr.js').HerdrTab}
 */
const agentTab = (id, folder, status = 'idle') => ({ id, number: 1, label: id, status, folder, panes: [{ id: `${id}:p`, agent: 'claude', status, title: undefined, session: `s-${id}`, size: undefined, activity: 1 }] });
/** @param {string} label @param {import('../public/model/herdr.js').AgentStatus} status @param {readonly import('../public/model/herdr.js').HerdrTab[]} tabs @returns {import('../public/model/herdr.js').HerdrWorkspace} */
const workspaceOf = (label, status, tabs) => ({ id: label, number: 1, label, status, activeTab: undefined, tabs });
/** Two workspaces, narrowed to /srv/shop: one of both folders, one wholly outside. */
const narrowed = markOutside(
  { herdr: true, workspaces: [workspaceOf('mixed', 'blocked', [agentTab('api', '/srv/shop'), agentTab('blog', '/srv/blog', 'blocked'), agentTab('web', '/srv/shop/web', 'working')]), workspaceOf('trips', 'done', [agentTab('may', '/srv/trips', 'done'), agentTab('june', '/srv/trips')])] },
  '/srv/shop',
);

// A folder holds itself and what is under it — a Windows path in any case, its slashes either way — not a neighbour whose
// name merely starts the same; a place of no known folder is in none
test('A path is within a folder and its subfolders only', () => {
  /** @type {readonly (readonly [string | undefined, string, boolean])[]} */
  const cases = [
    ['D:\\dev\\shop', 'D:\\dev\\shop', true],
    ['d:/DEV/Shop/api/', 'D:\\dev\\shop\\', true],
    ['D:\\dev\\shop-old', 'D:\\dev\\shop', false],
    ['D:\\dev', 'D:\\dev\\shop', false],
    ['D:\\dev\\shop', 'D:\\', true],
    ['/home/me/shop/api', '/home/me/shop', true],
    ['/home/me/Shop', '/home/me/shop', false],
    ['/home/me', '/', true],
    [undefined, '/home/me', false],
  ];
  for (const [path, folder, within] of cases) assert.equal(isWithin(path, folder), within, `${path} in ${folder}`);
});

// The folders to pick from are those the tabs are open in and the ones they share, as a tree: each named from the listed
// folder over it, with how many tabs it holds; one that holds every tab narrows nothing and is not offered
test('The folders offered are the open ones and those they share, as a tree with their counts', () => {
  const picked = foldersToPick(['D:\\dev\\shop\\api', 'D:\\dev\\shop\\api', 'd:\\dev\\shop', 'D:\\dev\\blog', 'D:\\notes\\trips\\may', 'D:\\dev\\shop\\web\\ui'], 20);

  assert.deepEqual(
    picked.map(({ folder, name, depth, count }) => [folder, name, depth, count]),
    [
      ['D:\\dev', 'D:\\dev', 0, 5],
      ['D:\\dev\\blog', 'blog', 1, 1],
      ['D:\\dev\\shop', 'shop', 1, 4],
      ['D:\\dev\\shop\\api', 'api', 2, 2],
      ['D:\\dev\\shop\\web\\ui', 'web\\ui', 2, 1],
      ['D:\\notes\\trips\\may', 'D:\\notes\\trips\\may', 0, 1],
    ],
  );
  assert.deepEqual(foldersToPick(['/srv/shop', '/srv/shop'], 20), []);
  assert.deepEqual(foldersToPick(['C:\\tools', 'D:\\dev', 'D:\\notes'], 20).map(({ folder }) => folder), ['C:\\tools', 'D:\\dev', 'D:\\notes'], 'a whole disk is no folder to narrow to');
});

test('Of too many folders those holding the most are offered', () => {
  const picked = foldersToPick(['/srv/a', '/srv/b', '/srv/b', '/srv/c', '/srv/c', '/srv/c'], 2);
  assert.deepEqual(picked.map(({ folder, count }) => [folder, count]), [['/srv/b', 2], ['/srv/c', 3]]);
});

// A tab outside the folder is marked, not taken out: a tab nobody named goes by its place among all of them. A split tab
// is in the folder when any of its panes is
test('The tabs outside the folder are marked, a split one only when all its panes are', () => {
  /** @param {string} id @param {string | undefined} folder @param {string[]} more @returns {import('../public/model/herdr.js').HerdrTab} */
  const tab = (id, folder, ...more) => ({ id, number: 1, label: id, status: 'idle', ...(folder === undefined ? {} : { folder }), panes: [undefined, ...more].map((own, at) => ({ id: `${id}:${at}`, agent: undefined, status: 'idle', title: undefined, session: undefined, size: undefined, activity: undefined, ...(own === undefined ? {} : { folder: own }) })) });
  /** @type {import('../public/model/herdr.js').HerdrLayout} */
  const layout = { herdr: true, workspaces: [{ id: 'w1', number: 1, label: 'shop', status: 'idle', activeTab: 'in', tabs: [tab('in', '/srv/shop/api'), tab('out', '/srv/blog'), tab('split', '/srv/blog', '/srv/shop'), tab('unknown', undefined)] }] };
  /** @param {import('../public/model/herdr.js').HerdrLayout} marked */
  const outside = (marked) => marked.workspaces.flatMap((workspace) => workspace.tabs.filter((one) => one.outside === true).map((one) => one.id));

  assert.deepEqual(outside(markOutside(layout, '/srv/shop')), ['out', 'unknown']);
  assert.equal(markOutside(layout, undefined), layout);
});

// A workspace keeps its tabs in the folder and their status alone — the agent waiting outside does not light it — and one
// with none in it is gone from the list; what is left out is told: how many tabs, how many of them wait for their user
test('A narrowed workspace shows the tabs and the status of the folder alone', () => {
  assert.deepEqual(withoutOutside(narrowed.workspaces).map(({ label, status, tabs }) => [label, status, tabs.map((tab) => tab.id)]), [['mixed', 'working', ['api', 'web']]]);
  assert.deepEqual(leftOut(narrowed, new Map()), { count: 3, waiting: 2 });
  assert.deepEqual(leftOut(narrowed, new Map([['may:p', 1]])), { count: 3, waiting: 1 });
});

test('The sessions, the neighbouring tabs and the recent ones skip the tabs outside the folder', () => {
  const session = (/** @type {string} */ id) => ({ kind: /** @type {const} */ ('session'), id });
  assert.deepEqual(sessionsByActivity(narrowed.workspaces, '', new Map(), 'activity').map(({ tab }) => tab.id), ['api', 'web']);
  assert.deepEqual([tabBeside(narrowed, session('s-api'), 'next'), tabBeside(narrowed, session('s-web'), 'previous'), tabBeside(narrowed, session('s-blog'), 'next')], ['#/s-web', '#/s-api', '#/s-web']);
  const recent = (/** @type {string[]} */ ...ids) => switcherEntries(ids.map(session), narrowed).map(({ tab }) => tab.id);
  assert.deepEqual(recent('s-api', 's-may', 's-web'), ['api', 'web']);
  assert.deepEqual(recent('s-blog', 's-may', 's-web'), ['blog', 'web'], 'the tab open now is there wherever it is');
});
