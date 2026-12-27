import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteOpened, parseRecent, switcherEntries, workspaceTab } from '../public/model/recent-tabs.js';

/** @typedef {import('../public/model/herdr.js').Opened} Opened */

/** @param {string} id @returns {Opened} */
const session = (id) => ({ kind: 'session', id });
/** @param {string} id @returns {Opened} */
const pane = (id) => ({ kind: 'pane', id });

// The tabs opened in the page, the latest first: one opened again moves to the front, once; the oldest go past the limit
test('What is opened goes first, once, and forty are kept', () => {
  /** @param {readonly Opened[]} places */
  const opened = (places) => places.reduce((recent, place) => noteOpened(recent, place), /** @type {readonly Opened[]} */ ([]));
  const many = Array.from({ length: 41 }, (_, index) => session(`s${index}`));

  assert.deepEqual(opened([session('s1'), pane('w1:p2'), session('s1')]), [session('s1'), pane('w1:p2')]);
  assert.deepEqual([opened(many).length, opened(many).at(-1)], [40, session('s1')]);
});

// What the browser kept: places of another shape are left out
test('parseRecent_Should_ReadPlacesKept_LeavingOutOthers', () => {
  assert.deepEqual(parseRecent(JSON.stringify([session('s1'), { kind: 'pane', id: 7 }, { kind: 'tab', id: 'x' }, pane('w1:p2'), 'session'])), [session('s1'), pane('w1:p2')]);
  assert.deepEqual(['', '[', '{}', '"[]"'].map(parseRecent), [[], [], [], []]);
});

// A workspace opens where its user left it: on its tab opened in the page last. None opened yet, or closed since — on the
// tab whose agent is at work, else on the one whose agent changed state last; with no agent in it, on herdr's active one
test('workspaceTab_Should_GoToTabOpenedLast_ElseToAgentAtWork_ElseToLatestActive_ElseToHerdrsActive', () => {
  /** @param {string} id @param {Partial<import('../public/model/herdr.js').HerdrPane>} pane @returns {import('../public/model/herdr.js').HerdrTab} */
  const tab = (id, pane) => ({ id, number: 1, label: id, status: 'unknown', panes: [{ id: `${id}:p`, agent: undefined, status: 'unknown', title: undefined, session: undefined, size: undefined, activity: undefined, ...pane }] });
  /** @param {readonly import('../public/model/herdr.js').HerdrTab[]} tabs @returns {import('../public/model/herdr.js').HerdrWorkspace} */
  const workspace = (tabs) => ({ id: 'w1', number: 1, label: 'shop-api', status: 'idle', activeTab: 'shell', tabs });
  const plain = tab('notes', {});
  const shell = tab('shell', {});
  const early = tab('early', { agent: 'claude', status: 'idle', session: 's1', activity: 3 });
  const late = tab('late', { agent: 'codex', status: 'done', session: 's2', activity: 9 });
  const working = tab('working', { agent: 'claude', status: 'working', session: 's3', activity: 5 });
  const resting = workspace([plain, shell, early, late]);

  assert.deepEqual(
    [
      workspaceTab(resting, [session('elsewhere'), session('s1'), pane('notes:p')])?.id,
      workspaceTab(resting, [pane('closed'), pane('notes:p')])?.id,
      workspaceTab(workspace([plain, shell, early, late, working]), [])?.id,
      workspaceTab(resting, [])?.id,
      workspaceTab(workspace([plain, shell]), [])?.id,
      workspaceTab(workspace([plain]), [])?.id,
      workspaceTab(workspace([]), []),
    ],
    ['early', 'notes', 'working', 'late', 'shell', 'notes', undefined],
  );
});

// The switcher lists herdr's tabs in the order they were opened in the page — each with its workspace, and the pane the
// session runs in, to be drawn as the session list draws it: a session and its pane's terminal are one tab, its latest
// opening counting; a tab herdr no longer has is left out
test('switcherEntries_Should_ListHerdrTabsInOrderOpened_OnceEach', () => {
  /** @type {import('../public/model/herdr.js').HerdrLayout} */
  const layout = {
    herdr: true,
    workspaces: [
      {
        id: 'w1',
        number: 1,
        label: 'shop-api',
        status: 'idle',
        activeTab: 'w1:t1',
        tabs: [
          { id: 'w1:t1', number: 1, label: 'rate-limit', status: 'working', panes: [{ id: 'w1:p1', agent: 'claude', status: 'working', title: undefined, session: 's1', size: undefined, activity: 3 }] },
          { id: 'w1:t2', number: 2, label: 'tests', status: 'idle', panes: [{ id: 'w1:p2', agent: undefined, status: 'unknown', title: 'pwsh', session: undefined, size: undefined, activity: undefined }] },
        ],
      },
      { id: 'w2', number: 2, label: 'web', status: 'idle', activeTab: 'w2:t1', tabs: [{ id: 'w2:t1', number: 1, label: 'node-24', status: 'done', panes: [{ id: 'w2:p1', agent: 'claude', status: 'done', title: undefined, session: 's2', size: undefined, activity: 5 }] }] },
    ],
  };

  const entries = switcherEntries([pane('w1:p2'), session('s2'), pane('w1:p1'), session('gone'), session('s1')], layout);

  assert.deepEqual(
    entries.map(({ place, workspace, tab, pane }) => [place.id, workspace.label, tab.label, pane.id]),
    [
      ['w1:p2', 'shop-api', 'tests', 'w1:p2'],
      ['s2', 'web', 'node-24', 'w2:p1'],
      ['w1:p1', 'shop-api', 'rate-limit', 'w1:p1'],
    ],
  );
});
