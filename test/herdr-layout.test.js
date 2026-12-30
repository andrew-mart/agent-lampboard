import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressAfterMove, agentOfSession, paneTarget, parseHerdrLayout, placeOf, searchLayout, sessionsByActivity, sideLinks, tabBeside, tabTarget, workspacesShown } from '../public/model/herdr.js';
import { folderOf } from '../public/model/opened.js';
import { openedAt } from '../public/model/page-address.js';

const session = '7d4e1b20-2222-4333-8444-955566667777';

/** @type {import('../public/model/herdr.js').HerdrWorkspace} */
const tripPlans = {
  id: 'w2',
  number: 1,
  label: 'trip_plans',
  status: 'working',
  activeTab: 'w2:t3',
  tabs: [
    { id: 'w2:t1', number: 1, label: 'hotels', status: 'done', panes: [{ id: 'w2:p1', agent: 'claude', status: 'done', title: 'Packing list draft', session, size: undefined, activity: 40, hidden: true }] },
    { id: 'w2:t2', number: 2, label: 'visas', status: 'unknown', folder: 'D:/trips/visas', panes: [{ id: 'w2:p2', agent: undefined, status: 'unknown', title: 'powershell', session: undefined, size: { cols: 120, rows: 40 }, activity: undefined }] },
    { id: 'w2:t3', number: 3, label: 'search', status: 'working', panes: [{ id: 'w2:p3', agent: 'claude', status: 'working', title: 'Hostels across the EU', session: undefined, size: undefined, activity: 90 }] },
  ],
};
/** @type {import('../public/model/herdr.js').HerdrWorkspace} */
const notebook = {
  id: 'w3',
  number: 2,
  label: 'notebook',
  status: 'idle',
  activeTab: 'w3:t1',
  tabs: [{ id: 'w3:t1', number: 1, label: '1', status: 'idle', panes: [{ id: 'w3:p1', agent: 'codex', status: 'idle', title: 'Checklist', session: undefined, size: undefined, activity: 60 }] }],
};
const layout = { herdr: true, workspaces: [tripPlans, notebook] };

// A tab with Claude Code opens the session's feed; any other one — a shell, nvim, another agent, or Claude whose session
// is not known — opens the pane's terminal
test('tabTarget_Should_OpenSessionOfClaudeTab_AndTerminalOfAnyOther', () => {
  const [resume, apply, search] = tripPlans.tabs;
  const [checklist] = notebook.tabs;

  assert.deepEqual([resume, apply, search, checklist].map((tab) => tab && tabTarget(tab)), [`#/${session}`, '#/pane/w2:p2', '#/pane/w2:p3', '#/pane/w3:p1']);
});

// A swipe goes to the tab beside the one open, in herdr's order of its workspace's tabs — its session's feed, or the
// terminal of a tab with none — from a feed or a terminal alike; nowhere past the workspace's first or last
test('tabBeside_Should_GoToTheTabBeforeOrAfter_ItsFeedOrTerminal_WithinItsWorkspace', () => {
  const [first, second, third] = ['1a2b3c40-1111-4222-8333-944455550001', '1a2b3c40-1111-4222-8333-944455550002', '1a2b3c40-1111-4222-8333-944455550003'];
  /** @param {string} id @param {string | undefined} sessionId @returns {import('../public/model/herdr.js').HerdrTab} */
  const tab = (id, sessionId) => ({ id, number: 1, label: id, status: 'idle', panes: [{ id: `${id}:p`, agent: sessionId === undefined ? undefined : 'claude', status: 'idle', title: undefined, session: sessionId, size: undefined, activity: undefined }] });
  /** @type {import('../public/model/herdr.js').HerdrWorkspace[]} */
  const workspaces = [
    { id: 'w1', number: 1, label: 'shop', status: 'idle', activeTab: undefined, tabs: [tab('w1:t1', first), tab('w1:t2', undefined), tab('w1:t3', second)] },
    { id: 'w2', number: 2, label: 'trips', status: 'idle', activeTab: undefined, tabs: [tab('w2:t1', third)] },
  ];
  /** @type {[import('../public/model/herdr.js').Opened, 'previous' | 'next'][]} */
  const asked = [
    [{ kind: 'session', id: first }, 'previous'],
    [{ kind: 'session', id: first }, 'next'],
    [{ kind: 'pane', id: 'w1:t2:p' }, 'previous'],
    [{ kind: 'pane', id: 'w1:t2:p' }, 'next'],
    [{ kind: 'session', id: second }, 'next'],
    [{ kind: 'session', id: third }, 'previous'],
    [{ kind: 'session', id: session }, 'next'],
  ];

  assert.deepEqual(
    asked.map(([opened, direction]) => tabBeside({ herdr: true, workspaces }, opened, direction)),
    [undefined, '#/pane/w1:t2:p', `#/${first}`, `#/${second}`, undefined, undefined, undefined],
  );
});

// A tab split into panes opens the one with a Claude Code session, else its first pane
test('tabTarget_Should_PreferPaneWithSession_InSplitTab', () => {
  /** @type {import('../public/model/herdr.js').HerdrTab} */
  const split = {
    id: 'w2:t9',
    number: 9,
    label: 'split',
    status: 'working',
    panes: [
      { id: 'w2:p8', agent: undefined, status: 'unknown', title: 'shell', session: undefined, size: undefined, activity: undefined },
      { id: 'w2:p9', agent: 'claude', status: 'working', title: 'Work', session, size: undefined, activity: 95 },
    ],
  };

  assert.equal(tabTarget(split), `#/${session}`);
  assert.equal(tabTarget({ ...split, panes: [] }), undefined);
  assert.deepEqual(split.panes.map(paneTarget), ['#/pane/w2:p8', `#/${session}`]);
});

test('placeOf_Should_FindWorkspaceTabAndPaneOfOpenSessionOrPane', () => {
  const places = [
    placeOf(layout, { kind: 'session', id: session }),
    placeOf(layout, { kind: 'pane', id: 'w3:p1' }),
    placeOf(layout, { kind: 'session', id: 'not-in-herdr' }),
  ].map((place) => place && `${place.workspace.label} / ${place.tab.label} / ${place.pane.title}`);

  assert.deepEqual(places, ['trip_plans / hotels / Packing list draft', 'notebook / 1 / Checklist', undefined]);
});

test('In a split tab the place of a session, or of a terminal, is its own pane, not the one beside it', () => {
  const [tab] = notebook.tabs;
  const [pane] = tab?.panes ?? [];
  assert.ok(tab && pane);
  const beside = { ...pane, id: 'w3:p2', session: 'beside' };
  const split = { herdr: true, workspaces: [{ ...notebook, tabs: [{ ...tab, panes: [pane, beside] }] }] };

  assert.deepEqual([placeOf(split, { kind: 'session', id: 'beside' })?.pane, placeOf(split, { kind: 'pane', id: 'w3:p2' })?.pane], [beside, beside]);
});

// herdr's first pane of a tab has its folder told as the tab's, each other its own (server/herdr-view.js)
test('In a split tab the folder of a session not listed yet, or of a terminal, is that of its own pane', () => {
  const [tab] = notebook.tabs;
  const [first] = tab?.panes ?? [];
  assert.ok(tab && first);
  const panes = [{ ...first, session: 'first' }, { ...first, id: 'w3:p2', session: 'beside', folder: 'D:/notes/drafts' }];
  const split = { herdr: true, workspaces: [{ ...notebook, tabs: [{ ...tab, folder: 'D:/notes', panes }] }] };
  /** @type {import('../public/model/herdr.js').Opened[]} */
  const opened = [{ kind: 'session', id: 'first' }, { kind: 'pane', id: 'w3:p1' }, { kind: 'session', id: 'beside' }, { kind: 'pane', id: 'w3:p2' }, { kind: 'pane', id: 'w3:p3' }];

  assert.deepEqual(opened.map((one) => folderOf(one, { sessions: [], layout: split })), ['D:/notes', 'D:/notes', 'D:/notes/drafts', 'D:/notes/drafts', undefined]);
});

test('The folder of a session is the one it is listed with, wherever its terminal is', () => {
  const [tab] = tripPlans.tabs;
  assert.ok(tab);
  const running = { herdr: true, workspaces: [{ ...tripPlans, tabs: [{ ...tab, folder: 'D:/trips' }] }] };

  assert.equal(folderOf({ kind: 'session', id: session }, { sessions: [{ id: session, cwd: 'D:/trips/hotels' }], layout: running }), 'D:/trips/hotels');
});

// A workspace whose name matches keeps all its tabs; otherwise only the tabs whose name or terminal title match
test('searchLayout_Should_KeepMatchingWorkspacesAndTabs_IgnoringCase', () => {
  const found = (/** @type {string} */ text) => searchLayout(layout.workspaces, text).map((workspace) => `${workspace.label}: ${workspace.tabs.map((tab) => tab.label).join(', ')}`);

  assert.deepEqual(found(''), ['trip_plans: hotels, visas, search', 'notebook: 1']);
  assert.deepEqual(found('NOTEBOOK'), ['notebook: 1']);
  assert.deepEqual(found(' eu '), ['trip_plans: search']);
  assert.deepEqual(found('visas'), ['trip_plans: visas']);
});

// A tab is found by the id of the session running in it — by its start, as a tab nobody named shows it — not by a
// stretch from its middle
test('searchLayout_Should_FindTabBySessionIdStart_IgnoringCase', () => {
  const found = (/** @type {string} */ text) => searchLayout(layout.workspaces, text).map((workspace) => `${workspace.label}: ${workspace.tabs.map((tab) => tab.label).join(', ')}`);

  assert.deepEqual([found(' 7D4E1B20 '), found('1b20')], [['trip_plans: hotels'], []]);
});

/**
 * A workspace of one tab and one Claude pane, herdr telling them at the status given, the agent's changes counted 7.
 * @param {string} label
 * @param {import('../public/model/herdr.js').AgentStatus} status
 * @param {{ hidden?: true, kept?: true }} [marks] - hidden: its user hid it; kept: its agent kept lit to come back to
 * @returns {import('../public/model/herdr.js').HerdrWorkspace}
 */
const workspaceAt = (label, status, { hidden, kept } = {}) => ({
  id: label,
  number: 1,
  label,
  status,
  activeTab: `${label}:t1`,
  ...(hidden === undefined ? {} : { hidden }),
  tabs: [{ id: `${label}:t1`, number: 1, label: '1', status, panes: [{ id: `${label}:p1`, agent: 'claude', status, title: undefined, session: undefined, size: undefined, activity: 7, ...(kept === undefined ? {} : { kept }) }] }],
});

// A workspace its user hid is left out of the sidebar's list, under its button — but listed in its place again while one
// of its agents waits for its user: done with an answer not seen, asking, kept lit to come back to. At work, or done with
// its answer seen, it stays hidden
test('workspacesShown_Should_LeaveHiddenWorkspacesOut_UnlessOneOfTheirAgentsWaits', () => {
  const workspaces = [
    workspaceAt('shop', 'idle'),
    workspaceAt('drafts', 'idle', { hidden: true }),
    workspaceAt('answered', 'done', { hidden: true }),
    workspaceAt('asking', 'blocked', { hidden: true }),
    workspaceAt('busy', 'working', { hidden: true }),
    workspaceAt('read', 'done', { hidden: true }),
    workspaceAt('later', 'idle', { hidden: true, kept: true }),
  ];
  const seen = new Map([['read:p1', 7]]);

  const { listed, hidden } = workspacesShown(workspaces, seen);

  assert.deepEqual({ listed: listed.map((one) => one.label), hidden: hidden.map((one) => one.label) }, { listed: ['shop', 'answered', 'asking', 'later'], hidden: ['drafts', 'busy', 'read'] });
});

// The lamp of such a workspace tells of the one at work, and the other waits for its user all the same
test('workspacesShown_Should_ListHiddenWorkspace_WhoseAgentIsKeptLit_BesideOneAtWork', () => {
  const [later, busy] = [workspaceAt('later', 'done', { hidden: true, kept: true }), workspaceAt('busy', 'working')];
  const both = { ...later, tabs: [...later.tabs, ...busy.tabs] };

  assert.deepEqual(workspacesShown([both], new Map([['later:p1', 7]])), { listed: [both], hidden: [] });
});

// Over a Codex thread, its side conversation open beside it; over a side conversation, the thread it forks — the
// session list tells it of one closed too — and whether it is open in its pane now, to be archived from there
test('sideLinks_Should_TellThreadsSideConversation_AndSideConversationsThread', () => {
  /** @param {{ side?: string }} beside @returns {import('../public/model/herdr.js').HerdrLayout} */
  const garden = (beside) => ({ herdr: true, workspaces: [{ id: 'w4', number: 1, label: 'garden', status: 'idle', activeTab: 'w4:t1', tabs: [{ id: 'w4:t1', number: 1, label: '1', status: 'idle', panes: [{ id: 'w4:p1', agent: 'codex', status: 'idle', title: undefined, session: 'garden', size: undefined, activity: 1, ...beside }] }] }] });
  const layout = garden({ side: 'tomato' });
  const closed = garden({});

  assert.deepEqual(
    [sideLinks(layout, 'garden', undefined), sideLinks(layout, 'tomato', undefined), sideLinks(closed, 'tomato', 'garden'), sideLinks(closed, 'garden', undefined)],
    [
      { beside: 'tomato', thread: undefined, open: false },
      { beside: undefined, thread: 'garden', open: true },
      { beside: undefined, thread: 'garden', open: false },
      { beside: undefined, thread: undefined, open: false },
    ],
  );
});

// The page reads /api/herdr at its boundary: what does not fit the contract is left out, not guessed
test('parseHerdrLayout_Should_KeepWhatFitsContract_AndDropTheRest', () => {
  /** @type {import('../public/model/herdr.js').HerdrWorkspace} */
  const hiddenNotebook = { ...notebook, hidden: true, tabs: notebook.tabs.map((tab) => ({ ...tab, lamps: 'off' })) };
  const reply = JSON.parse(JSON.stringify({ herdr: true, workspaces: [tripPlans, hiddenNotebook, { id: 'broken' }] }));

  assert.deepEqual(parseHerdrLayout(reply), { herdr: true, workspaces: [tripPlans, hiddenNotebook] });
  assert.deepEqual(parseHerdrLayout({ herdr: false, workspaces: [] }), { herdr: false, workspaces: [] });
  assert.deepEqual(parseHerdrLayout('a proxy error page'), { herdr: false, workspaces: [] });
});

// What herdr's plugins have for a tab is offered by its title and asked for by its ids: one without them is left out
test('parseHerdrLayout_Should_KeepActionsOfPlugins', () => {
  const sort = { plugin: 'tab-tools', action: 'sort', title: 'Sort its panes' };

  assert.deepEqual([parseHerdrLayout({ herdr: true, tabActions: [{ ...sort, more: 1 }, { ...sort, title: undefined }, 7], workspaces: [] }), parseHerdrLayout({ herdr: true, tabActions: 'sort', workspaces: [] })], [
    { herdr: true, tabActions: [sort], workspaces: [] },
    { herdr: true, workspaces: [] },
  ]);
});

// Whether a new tab may start agy, as the viewer tells it — agy has run on its computer; anything else is no
test('parseHerdrLayout_Should_TellWhetherNewTabMayStartAgy', () => {
  assert.deepEqual([parseHerdrLayout({ herdr: true, agy: true, workspaces: [] }), parseHerdrLayout({ herdr: true, agy: 'yes', workspaces: [] })], [
    { herdr: true, agy: true, workspaces: [] },
    { herdr: true, workspaces: [] },
  ]);
});

// The variables a session restarted starts with, as the viewer tells them: each NAME=VALUE; anything else is left out
test('parseHerdrLayout_Should_KeepVariablesSessionsRestartWith', () => {
  assert.deepEqual(parseHerdrLayout({ herdr: true, restartEnv: ['CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1', 7], workspaces: [] }), {
    herdr: true,
    restartEnv: ['CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1'],
    workspaces: [],
  });
});

// The icons put on tabs and workspaces last, as the viewer tells them, the latest first; what is no icon is left out
test('parseHerdrLayout_Should_KeepIconsUsedLast', () => {
  assert.deepEqual([parseHerdrLayout({ herdr: true, recentIcons: ['🐞', 'lucide:wallet@green', 'shop', 7], workspaces: [] }), parseHerdrLayout({ herdr: true, workspaces: [] })], [
    { herdr: true, recentIcons: ['🐞', 'lucide:wallet@green'], workspaces: [] },
    { herdr: true, workspaces: [] },
  ]);
});

// Every session of every workspace, in the order asked: those with their lamp lit — at work, asking, done with an answer
// not seen, kept to come back to — above those idle, each part the one whose agent changed state last first, as herdr
// lists its agents; or by that alone, lamps or not. A pane without an agent — a shell, nvim — is no session
test('sessionsByActivity_Should_ListEverySessionOfEveryWorkspace_LitFirstOrLatestChangeFirst_AsAsked', () => {
  /** @param {string} text @param {import('../public/model/lamps.js').SeenPanes} seen @param {import('../public/model/herdr.js').SessionOrder} [order] */
  const found = (text, seen, order = 'lamps') => sessionsByActivity(layout.workspaces, text, seen, order).map(({ workspace, tab, pane }) => `${workspace.label}/${tab.label}/${pane.id}`);

  assert.deepEqual(
    {
      unseen: found('', new Map()),
      seen: found('', new Map([['w2:p1', 40]])),
      searched: [found('NOTEBOOK', new Map()), found(' eu ', new Map())],
      latestChange: found('', new Map(), 'activity'),
    },
    {
      // the finished agent's answer not seen yet — its lamp lit — goes above the idle one that changed later
      unseen: ['trip_plans/search/w2:p3', 'trip_plans/hotels/w2:p1', 'notebook/1/w3:p1'],
      seen: ['trip_plans/search/w2:p3', 'notebook/1/w3:p1', 'trip_plans/hotels/w2:p1'],
      searched: [['notebook/1/w3:p1'], ['trip_plans/search/w2:p3']],
      // lamps or not: the latest change first
      latestChange: ['trip_plans/search/w2:p3', 'notebook/1/w3:p1', 'trip_plans/hotels/w2:p1'],
    },
  );
});

// A session herdr runs is found by its id's start too, not by a stretch from its middle
test('sessionsByActivity_Should_FindSessionByItsIdStart_IgnoringCase', () => {
  const found = (/** @type {string} */ text) => sessionsByActivity(layout.workspaces, text, new Map(), 'lamps').map(({ pane }) => pane.id);

  assert.deepEqual([found(' 7D4E1B20 '), found('1b20')], [['w2:p1'], []]);
});

// The page on a terminal of a tab moved to another workspace goes on to it under its new id; on a session's feed — it
// follows its session — or on a terminal not moved, it stays where it is
test('addressAfterMove_Should_FollowTerminalShown_And_LeaveOthersBe', () => {
  const panes = [{ from: 'w2:p1', to: 'w3:p4' }, { from: 'w2:p2', to: 'w3:p5' }];

  assert.deepEqual(
    ['#/pane/w2:p2', '#/pane/w2:p9', `#/${session}`, ''].map((hash) => addressAfterMove(openedAt(hash), panes)),
    ['#/pane/w3:p5', undefined, undefined, undefined],
  );
});

// A session the list has no transcript of yet — Codex writes its thread's file only with the first message — is the
// agent's that herdr runs it in; of one in no pane herdr does not tell
test('agentOfSession_Should_TellAgentOfPaneRunningSession', () => {
  const thread = '01a18cb3-a5fe-7523-836f-de7520188f53';
  /** @type {import('../public/model/herdr.js').HerdrLayout} */
  const running = {
    herdr: true,
    workspaces: [
      {
        ...notebook,
        tabs: [
          { id: 'w3:t1', number: 1, label: '1', status: 'idle', panes: [{ id: 'w3:p1', agent: 'codex', status: 'idle', title: 'notebook', session: thread, size: undefined, activity: 60 }] },
          { id: 'w3:t2', number: 2, label: '2', status: 'idle', panes: [{ id: 'w3:p2', agent: 'claude', status: 'idle', title: 'notebook', session, size: undefined, activity: 61 }] },
        ],
      },
    ],
  };

  assert.deepEqual([agentOfSession(running, thread), agentOfSession(running, session), agentOfSession(running, 'nowhere')], ['codex', 'claude', undefined]);
});
